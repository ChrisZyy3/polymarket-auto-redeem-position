import assert from "node:assert/strict";
import { buildDailyHistoryCapture, makePositionHistorySnapshot, validateDailyHistoryCapture, historyWindowValid, historyRepairAllowed } from "./history-snapshot.mjs";
import { runDailyHistorySnapshot, WalletMonitor } from "./worker.mjs";
import walletWorker from "./worker.mjs";

const wallets=[
  "0x"+"1".repeat(40),
  "0x"+"2".repeat(40),
  "0x"+"3".repeat(40)
];
const now=Date.parse("2026-11-30T00:10:00.000Z");
const checkedAt=Math.floor(now/1000)-60;
const positions=[
  {asset:"101",size:10,curPrice:.9,currentValue:9,avgPrice:.8},
  {asset:"102",size:20,curPrice:null,currentValue:12,avgPrice:.5},
  {asset:"103",size:0,curPrice:0,currentValue:0,avgPrice:0}
];
const snapshot=makePositionHistorySnapshot(positions,checkedAt);
assert.equal(snapshot.positionCount,3);
assert.equal(snapshot.positions.length,2);
assert.equal(snapshot.positions[1].price,null);
assert.equal(snapshot.positionsValue,21);
const capture=buildDailyHistoryCapture("2026-11-30",wallets[0],checkedAt,snapshot,"1,234.56 pUSD");
assert.equal(capture.portfolio.totalBalance,1255.56);
assert.equal(capture.portfolio.positionCount,3);
assert.equal(capture.walletPositions.positions.length,2);
assert.equal(validateDailyHistoryCapture(capture),true);
const timed=buildDailyHistoryCapture("2026-11-30",wallets[0],checkedAt,snapshot,"100.00 pUSD",now);
assert.equal(timed.portfolio.captureWindow.endedAt,new Date(now).toISOString());
assert.equal(validateDailyHistoryCapture(timed),true);
assert.equal(validateDailyHistoryCapture({...timed,portfolio:{...timed.portfolio,captureWindow:{startedAt:timed.portfolio.recordedAt,endedAt:"2026-11-29T00:00:00Z"}}}),false);
assert.equal(validateDailyHistoryCapture({...capture,day:"2026-11-29"}),false);
assert.equal(validateDailyHistoryCapture({...capture,portfolio:{...capture.portfolio,totalBalance:0}}),false);
assert.throws(()=>buildDailyHistoryCapture("2026-11-30",wallets[0],checkedAt,snapshot,null));
assert.equal(makePositionHistorySnapshot([{asset:"x",size:1,curPrice:.5,currentValue:null}],checkedAt).positionsValue,null);
assert.throws(()=>buildDailyHistoryCapture("2026-11-30",wallets[0],checkedAt,
  makePositionHistorySnapshot([{asset:"x",size:1,curPrice:.5,currentValue:null}],checkedAt),"1.00 pUSD"));

// The scheduled history writer reuses existing wallet DO snapshots and never
// performs another positions API request. Its only external read is pUSD RPC.
const records=new Map();
const snapshots=new Map(wallets.map((wallet,index)=>[wallet,{
  ok:true,lastSuccessAt:checkedAt,positionRefreshNeededAt:null,
  snapshot:makePositionHistorySnapshot(positions,checkedAt)
}]));
let balanceCalls=0;
let rpcUnavailable=false;
const env={
  POSITION_READER_TOKEN:"a".repeat(64),
  DATA_API_PRIMARY:"v2",
  WALLET_ADDRESSES:wallets.join(","),
  MONITOR:{
    idFromName:name=>name,
    get:id=>({
      fetch:async(input,init={})=>{
        const url=new URL(input);
        if(id==="_system_portfolio_history_v1"&&url.pathname==="/history-status"){
          return Response.json({ok:true,wallets:[...records.values()].map(x=>({address:x.portfolio.address,recorded_at:x.portfolio.recordedAt}))});
        }
        if(id==="_system_portfolio_history_v1"&&url.pathname==="/history-save"){
          const body=JSON.parse(init.body);
          assert.equal(validateDailyHistoryCapture(body),true);
          if(records.has(body.portfolio.address))return Response.json({ok:true,stored:false,duplicate:true});
          records.set(body.portfolio.address,body);
          return Response.json({ok:true,stored:true});
        }
        if(id!=="_system_portfolio_history_v1"&&url.pathname==="/history-snapshot"){
          const row=snapshots.get(id);
          return Response.json(row??{ok:false});
        }
        return new Response("not found",{status:404});
      }
    })
  }
};
const balanceReader=async(_fetcher,_wallet)=>{
  balanceCalls++;
  return rpcUnavailable?null:"100.00 pUSD";
};
const before=await runDailyHistorySnapshot(env,fetch,Date.parse("2026-11-29T23:55:00Z"),now,{balanceReader,clock:()=>now});
assert.equal(before.skipped,"outside_window");
assert.equal(records.size,0);
const result=await runDailyHistorySnapshot(env,fetch,now,now,{balanceReader,clock:()=>now});
assert.equal(result.stored,3);
assert.equal(result.complete,true);
assert.equal(records.size,3);
assert.equal(balanceCalls,3);
const duplicate=await runDailyHistorySnapshot(env,fetch,now+300000,now+300000,{balanceReader,clock:()=>now});
assert.equal(duplicate.stored,0);
assert.equal(balanceCalls,3,"completed Beijing-day snapshots are immutable and never re-read");
// A late balance must never persist a capture the investment reader rejects.
const savedBefore=records.size;
records.clear();
const delayed=await runDailyHistorySnapshot(env,fetch,now,now,{balanceReader,clock:()=>now+121000});
assert.equal(delayed.stored,3);assert.equal(records.size,3);assert.equal(delayed.complete,true);
const recovered=await runDailyHistorySnapshot(env,fetch,now,now,{balanceReader,clock:()=>now});
assert.equal(recovered.stored,0);assert.equal(records.size,savedBefore);
const partialRecords=new Map();
const partialEnv={...env,MONITOR:{...env.MONITOR,get:id=>({
  fetch:async(input,init={})=>{
    const url=new URL(input);
    if(id==="_system_portfolio_history_v1"&&url.pathname==="/history-status")
      return Response.json({ok:true,wallets:[...partialRecords.values()].map(x=>({address:x.portfolio.address}))});
    if(id==="_system_portfolio_history_v1"&&url.pathname==="/history-save"){
      const body=JSON.parse(init.body);partialRecords.set(body.portfolio.address,body);return Response.json({ok:true,stored:true});
    }
    if(id===wallets[1]&&url.pathname==="/history-snapshot")
      return Response.json({ok:true,lastSuccessAt:checkedAt,positionRefreshNeededAt:checkedAt,snapshot:snapshot});
    return Response.json(snapshots.get(id)??{ok:false});
  }
})}};
const partial=await runDailyHistorySnapshot(partialEnv,fetch,now,now,{balanceReader,clock:()=>now});
assert.equal(partial.stored,2);
assert.equal(partial.complete,false);
console.log("Passed Cloudflare daily history capture, idempotency, same-day validation and no-extra-positions-read tests");

// Exercise the actual Durable Object SQL-backed routes with a deterministic
// SQLite cursor double. This verifies immutable per-wallet/day writes and
// the public read-only Worker mirror without relying on a live account.
const sqlRows=[],rejectedRows=[];
const sql={
  exec:(query,...args)=>{
    if(query.startsWith("CREATE "))return {toArray:()=>[]};
    if(query.startsWith("SELECT address,recorded_at")){
      return {toArray:()=>sqlRows.filter(x=>x.day===args[0]).map(x=>({address:x.address,recorded_at:x.recorded_at,portfolio_json:x.portfolio_json}))};
    }
    if(query.startsWith("SELECT recorded_at")){
      return {toArray:()=>sqlRows.filter(x=>x.day===args[0]&&x.address===args[1]).map(x=>({recorded_at:x.recorded_at,portfolio_json:x.portfolio_json,positions_json:x.positions_json}))};
    }
    if(query.startsWith("INSERT INTO daily_portfolio_history_rejected(")){
      rejectedRows.push({day:args[0],address:args[1],recorded_at:args[2],portfolio_json:args[3],positions_json:args[4],replaced_at:args[5]});
      return {toArray:()=>[]};
    }
    if(query.startsWith("UPDATE daily_portfolio_history SET")){
      const row=sqlRows.find(x=>x.day===args[3]&&x.address===args[4]);assert.ok(row);
      Object.assign(row,{recorded_at:args[0],portfolio_json:args[1],positions_json:args[2]});
      return {toArray:()=>[]};
    }
    if(query.startsWith("INSERT INTO daily_portfolio_history(")){
      sqlRows.push({day:args[0],address:args[1],recorded_at:args[2],portfolio_json:args[3],positions_json:args[4]});
      return {toArray:()=>[]};
    }
    if(query.startsWith("SELECT portfolio_json FROM daily_portfolio_history WHERE address")){
      return {toArray:()=>sqlRows.filter(x=>x.address===args[0]).sort((a,b)=>a.day.localeCompare(b.day)).map(x=>({portfolio_json:x.portfolio_json}))};
    }
    if(query.startsWith("SELECT portfolio_json FROM daily_portfolio_history ORDER BY")){
      return {toArray:()=>sqlRows.slice().sort((a,b)=>a.day.localeCompare(b.day)).map(x=>({portfolio_json:x.portfolio_json}))};
    }
    if(query.startsWith("SELECT positions_json FROM daily_portfolio_history")){
      return {toArray:()=>sqlRows.filter(x=>x.day===args[0]).map(x=>({positions_json:x.positions_json}))};
    }
    throw Error("Unexpected SQL in test: "+query);
  }
};
const ctx={id:{toString:()=>"history-test"},blockConcurrencyWhile:fn=>fn(),
  storage:{sql,transactionSync:fn=>fn(),get:async()=>undefined,put:async()=>{}}};
const doEnv={WALLET_ADDRESSES:wallets.join(",")};
const historyDo=new WalletMonitor(ctx,doEnv);
const saveRequest=()=>new Request("https://internal/history-save",{method:"POST",
  headers:{"content-type":"application/json"},body:JSON.stringify(capture)});
const firstSave=await historyDo.fetch(saveRequest());
assert.equal(firstSave.status,200);
assert.equal((await firstSave.json()).stored,true);
const duplicateSave=await historyDo.fetch(saveRequest());
assert.equal((await duplicateSave.json()).duplicate,true);
const statusResponse=await historyDo.fetch(new Request("https://internal/history-status?date=2026-11-30"));
assert.deepEqual((await statusResponse.json()).wallets.map(x=>x.address),[wallets[0]]);
const portfolioResponse=await historyDo.fetch(new Request("https://internal/history-portfolio?address="+wallets[0]));
assert.equal((await portfolioResponse.json()).snapshots.length,1);
const dailyResponse=await historyDo.fetch(new Request("https://internal/history-positions?date=2026-11-30"));
assert.equal((await dailyResponse.json()).wallets.length,1);
const publicEnv={...doEnv,MONITOR:{idFromName:name=>name,get:()=>({
  fetch:(input,init)=>historyDo.fetch(input instanceof Request?input:new Request(input,init))
})}};
const publicResponse=await walletWorker.fetch(new Request("https://monitor.example/history/portfolio?address="+wallets[0]),publicEnv,{});
assert.equal(publicResponse.status,200);
assert.equal(publicResponse.headers.get("cache-control"),"public, max-age=60, stale-while-revalidate=300");
assert.equal((await publicResponse.json()).snapshots.length,1);
const denied=await walletWorker.fetch(new Request("https://monitor.example/history/portfolio?address=0x"+"4".repeat(40)),publicEnv,{});
assert.equal(denied.status,404);

console.log("Passed SQLite Durable Object immutable writes, daily export and public read-only history API");

const lateStart=checkedAt-360;
const long=buildDailyHistoryCapture("2026-11-30",wallets[1],lateStart,makePositionHistorySnapshot(positions,lateStart),"100.00 pUSD",lateStart*1000+305505);
assert.equal(historyWindowValid(long.portfolio),true);
const old={...long,portfolio:{...long.portfolio,captureWindow:{...long.portfolio.captureWindow,endedAt:new Date(lateStart*1000-1).toISOString()}}};
const fresh=buildDailyHistoryCapture("2026-11-30",wallets[1],checkedAt,makePositionHistorySnapshot(positions,checkedAt),"100.00 pUSD",now);
assert.equal(historyWindowValid(old.portfolio),false);
assert.equal(historyRepairAllowed(old.portfolio,fresh.portfolio,"2026-11-30",now),true);
assert.equal(historyRepairAllowed(long.portfolio,fresh.portfolio,"2026-11-30",now),false);
assert.equal(historyRepairAllowed(old.portfolio,fresh.portfolio,"2026-11-30",now+86400000),false);
assert.equal(historyRepairAllowed(fresh.portfolio,old.portfolio,"2026-11-30",now),false);
sqlRows.push({day:old.day,address:old.portfolio.address,recorded_at:old.portfolio.recordedAt,portfolio_json:JSON.stringify(old.portfolio),positions_json:JSON.stringify(old.walletPositions)});
const send=body=>historyDo.fetch(new Request("https://internal/history-save",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}));
const actualClock=Date.now;
try{
 Date.now=()=>now;
 const status=await (await historyDo.fetch(new Request("https://internal/history-status?date="+old.day))).json();
 assert.equal(status.wallets.find(w=>w.address===wallets[1]).eligible,false);
 assert.equal((await send(old)).status,400);
 const repaired=await (await send(fresh)).json();assert.equal(repaired.repaired,true);
 assert.equal(rejectedRows.length,1);assert.deepEqual(JSON.parse(rejectedRows[0].portfolio_json),old.portfolio);
 assert.deepEqual(JSON.parse(rejectedRows[0].positions_json),old.walletPositions);
 const nextStatus=await (await historyDo.fetch(new Request("https://internal/history-status?date="+old.day))).json();
 assert.equal(nextStatus.wallets.find(w=>w.address===wallets[1]).eligible,true);
 assert.equal((await (await send(fresh)).json()).duplicate,true);assert.equal(rejectedRows.length,1);
 assert.equal(sqlRows.find(w=>w.address===wallets[0]).recorded_at,capture.portfolio.recordedAt);
}finally{Date.now=actualClock;}
console.log("Passed same-day rejected snapshot repair, original audit, and valid wallet immutability");
