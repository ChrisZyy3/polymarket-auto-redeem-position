import assert from "node:assert/strict";
import { buildDailyHistoryCapture, makePositionHistorySnapshot, validateDailyHistoryCapture } from "./history-snapshot.mjs";
import { runDailyHistorySnapshot } from "./worker.mjs";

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
const before=await runDailyHistorySnapshot(env,fetch,Date.parse("2026-11-30T07:55:00Z"),now,{balanceReader});
assert.equal(before.skipped,"outside_window");
assert.equal(records.size,0);
const result=await runDailyHistorySnapshot(env,fetch,now,now,{balanceReader});
assert.equal(result.stored,3);
assert.equal(result.complete,true);
assert.equal(records.size,3);
assert.equal(balanceCalls,3);
const duplicate=await runDailyHistorySnapshot(env,fetch,now+300000,now+300000,{balanceReader});
assert.equal(duplicate.stored,0);
assert.equal(balanceCalls,3,"completed Beijing-day snapshots are immutable and never re-read");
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
const partial=await runDailyHistorySnapshot(partialEnv,fetch,now,now,{balanceReader});
assert.equal(partial.stored,2);
assert.equal(partial.complete,false);
console.log("Passed Cloudflare daily history capture, idempotency, same-day validation and no-extra-positions-read tests");
