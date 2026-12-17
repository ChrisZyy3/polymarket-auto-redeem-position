import assert from "node:assert/strict";
import test from "node:test";
import {fetchCashFlowCoverage,type CashFlowCoverage,type CashFlow} from "../lib/cash-flow";
import {adjustedHistoryMetrics,dietzSegment,moneyWeightedAnnualized,loadAdjustedHistoryMetrics} from "../lib/cash-flow-performance";
import {valuationActivityKey,checkValuationActivity} from "../lib/valuation-activity";
import {aggregateCompleteHistory} from "../lib/aggregate-history";
import {historyPeriodDisplay} from "../lib/dashboard-format";
import type {PortfolioSnapshot} from "../lib/portfolio-history";
const A="0x"+"1".repeat(40),B="0x"+"2".repeat(40),hash="0x"+"a".repeat(64),DAY=86400000;
const start=Date.parse("2026-12-01T00:00:00Z"),end=start+DAY;
const snap=(t:number,total:number,address=A):PortfolioSnapshot=>({address,recordedAt:new Date(t).toISOString(),totalBalance:total,positionsValue:total,availableBalance:0,positionCount:1});
const flow=(amount:number,type:CashFlow["type"],timestamp=start+DAY/2,address=A):CashFlow=>({address,amount,type,timestamp,transactionHash:hash});
const cover=(flows:CashFlow[],address=A,a=start,b=end):CashFlowCoverage=>({address,start:a,end:b,flows});
const nearly=(a:number|null,b:number)=>assert.ok(a!==null&&Math.abs(a-b)<1e-9);
test("deposit and withdrawal excluded from PnL; weighted denominator",()=>{
 const s=snap(start,20000),e=snap(end,24050),c=cover([flow(5000,"DEPOSIT"),flow(1000,"WITHDRAWAL")]);
 const m=adjustedHistoryMetrics([s,e],[s,e],[A],[c],new Date(end+1000));
 assert.equal(m.balanceChange1d,50);nearly(m.change1d,50/22000);
 assert.equal(m.cashFlow?.netDepositSinceStart,4000);assert.equal(m.cashFlow?.status,"complete");assert.equal(m.balanceChangeSinceStart,50);
});
test("pure transfer has zero PnL; failed reads and ambiguous boundary hide returns",async()=>{
 const s=snap(start,100),e=snap(end,150);
 const m=adjustedHistoryMetrics([s,e],[s,e],[A],[cover([flow(50,"DEPOSIT")])],new Date(end+1));
 assert.equal(m.balanceChange1d,0);assert.equal(m.change1d,0);
 const failed=await loadAdjustedHistoryMetrics([s,e],[s,e],[A],new Date(end+1),async()=>{throw Error("429")});
 assert.equal(failed.change1d,null);assert.equal(failed.balanceChangeSinceStart,null);assert.equal(failed.cashFlow?.status,"unavailable");
 assert.equal(dietzSegment(s,e,cover([flow(50,"DEPOSIT",start)])),null);
 assert.equal(dietzSegment(s,e,cover([flow(50,"DEPOSIT",end)])),null);
});
test("internal transfer cancels combined dollar PnL at actual wallet times",()=>{
 const raw=[snap(start,100),snap(start+300000,100,B),snap(end,70),snap(end+300000,130,B)];
 const agg=aggregateCompleteHistory(raw,[A,B]);
 const m=adjustedHistoryMetrics(agg,raw,[A,B],[cover([flow(30,"WITHDRAWAL")]),cover([flow(30,"DEPOSIT",start+DAY/2,B)],B,start+300000,end+300000)],new Date(end+600000));
 assert.equal(m.balanceChange1d,0);assert.equal(m.change1d,0);assert.equal(m.cashFlow?.netDepositSinceStart,0);
});
test("linked returns retain investment gains and XIRR no-flow case",()=>{
 const s=snap(start,100),e=snap(end,101),x=snap(end+DAY,202);
 nearly(moneyWeightedAnnualized(s,e,[]),Math.pow(1.01,365)-1);
 const m=adjustedHistoryMetrics([s,e,x],[s,e,x],[A],[cover([flow(100,"DEPOSIT",end+DAY/2)],A,start,end+DAY)],new Date(end+DAY+1));
 assert.equal(m.balanceChangeSinceStart,2);nearly(m.changeSinceStart,1.01*(1+1/151)-1);
});
test("official v2 activity query disables exclusion, walks cursors and classifies tips",async()=>{
 let calls=0;
 const result=await fetchCashFlowCoverage(A,start,end,async url=>{
  calls++;
  assert.equal(url.pathname,"/v2/activity");assert.equal(url.searchParams.get("type"),"DEPOSIT,WITHDRAWAL,TIP");
  assert.equal(url.searchParams.get("exclude_deposits_withdrawals"),"false");assert.equal(url.searchParams.get("sort_direction"),"ASC");
  assert.equal(url.searchParams.get("cursor"),calls===1?null:"next");
  const row=calls===1?{proxy_wallet:A,type:"DEPOSIT",timestamp:(start+1000)/1000,usdc_size:25,transaction_hash:hash}:
   {proxy_wallet:A,type:"TIP",side:"OUT",timestamp:(start+2000)/1000,size:5,transaction_hash:"0x"+"b".repeat(64)};
  return {data:{data:[row],pagination:{has_more:calls===1,next_cursor:calls===1?"next":null}},source:"network",observedAt:new Date().toISOString()};
 });
 assert.equal(calls,2);assert.equal(result.flows[0].amount,25);assert.equal(result.flows[1].type,"WITHDRAWAL");
 await assert.rejects(fetchCashFlowCoverage(A,start,end,async()=>({data:{data:[{type:"REWARD"}],pagination:{has_more:false,next_cursor:null}},source:"network",observedAt:new Date().toISOString()})),/Unverified/);
 await assert.rejects(fetchCashFlowCoverage(A,start,end,async()=>({data:{data:[],pagination:{has_more:true,next_cursor:null}},source:"network",observedAt:new Date().toISOString()})),/Incomplete/);
 await assert.rejects(fetchCashFlowCoverage(A,start,end,async()=>{throw Error("rate limited")}),/rate limited/);
});

test("capture window containing cash flow or stale mark suppresses affected period",()=>{
 const s=snap(start,100),e={...snap(end,150),captureWindow:{startedAt:new Date(end).toISOString(),endedAt:new Date(end+10000).toISOString()}};
 assert.equal(dietzSegment(s,e,cover([flow(50,"DEPOSIT",end+5000)],A,start,end+10000)),null);
 assert.equal(dietzSegment(s,e,cover([],A,start,end)),null);
 assert.equal(dietzSegment(s,{...e,captureWindow:{...e.captureWindow,endedAt:new Date(end+121000).toISOString()}},cover([],A,start,end+121000)),null);
 assert.ok(dietzSegment(s,e,cover([],A,start,end+10000)));
});
test("invalid latest valuation preserves prior cumulative/7/30 day returns, never yesterday",()=>{
 const rows=Array.from({length:32},(_,i)=>snap(start+i*DAY,100+i));
 const last=rows.at(-1)!;
 last.captureWindow={startedAt:last.recordedAt,endedAt:new Date(Date.parse(last.recordedAt)+305000).toISOString()};
 const c=cover([],A,start,start+31*DAY+305000);
 const m=adjustedHistoryMetrics(rows,rows,[A],[c],new Date(start+31*DAY+306000));
 assert.equal(m.balanceChange1d,null);
 assert.equal(m.balanceChangeSinceStart,30);
 assert.equal(m.balanceChange7d,7);assert.equal(m.balanceChange30d,30);
 assert.equal(m.latestRecordedAt,last.recordedAt);
 assert.equal(m.cashFlow?.valuation?.performanceThrough,rows[30].recordedAt);
 assert.equal(m.cashFlow?.valuation?.latestRejected,true);assert.equal(m.cashFlow?.valuation?.excludedDays,1);
});
test("invalid intermediate valuation is skipped without losing intervening cash flows or mismatch protection",()=>{
 const rows=[snap(start,100),snap(start+DAY,150),snap(start+2*DAY,155)];
 rows[1].captureWindow={startedAt:rows[1].recordedAt,endedAt:new Date(start+DAY+305000).toISOString()};
 const c=cover([flow(50,"DEPOSIT")],A,start,start+2*DAY);
 const m=adjustedHistoryMetrics(rows,rows,[A],[c],new Date(start+2*DAY+1000));
 assert.equal(m.balanceChangeSinceStart,5);assert.equal(m.balanceChange1d,null);assert.equal(m.cashFlow?.valuation?.excludedDays,1);
 const mismatch={...c,reconciliation:{status:"mismatch" as const,from:start,to:start+DAY,difference:1}};
 assert.equal(adjustedHistoryMetrics(rows,rows,[A],[mismatch],new Date(start+2*DAY+1000)).balanceChangeSinceStart,null);
});
test("aggregate excludes a day if any constituent valuation is rejected",()=>{
 const rows=[snap(start,100),snap(start+1000,100,B),snap(end,105),snap(end+1000,105,B),snap(end+DAY,110),snap(end+DAY+1000,110,B)];
 rows[5].captureWindow={startedAt:rows[5].recordedAt,endedAt:new Date(end+DAY+306000).toISOString()};
 const agg=aggregateCompleteHistory(rows,[A,B]);
 const m=adjustedHistoryMetrics(agg,rows,[A,B],[cover([],A,start,end+DAY+306000),cover([],B,start,end+DAY+306000)],new Date(end+DAY+307000));
 assert.equal(m.balanceChangeSinceStart,10);assert.equal(m.balanceChange1d,null);assert.equal(m.cashFlow?.valuation?.latestRejected,true);
});
test("Beijing dates, bounded lookback and observed NAV drawdown",()=>{
 const a=snap(start,100),b=snap(start+DAY,110),c=snap(start+2*DAY,105);
 const m=adjustedHistoryMetrics([a,b,c],[a,b,c],[A],[cover([],A,start,start+2*DAY)],new Date(start+2*DAY+1000));
 nearly(m.cashFlow?.nav?.maxDrawdown??null,105/110-1);
 assert.equal(m.cashFlow?.verification,"indexed-only");assert.equal(m.cashFlow?.legacySnapshotCount,3);
 const x=snap(start+8*DAY,120);
 const fallback=adjustedHistoryMetrics([a,x],[a,x],[A],[cover([],A,start,start+8*DAY)],new Date(start+8*DAY+1));
 nearly(fallback.change7d,0.2);assert.equal(fallback.cashFlow?.periods?.d7?.calendarDays,8);
 assert.equal(historyPeriodDisplay(fallback,7,true).days,8);
 const y=snap(start+7*DAY-60000,120);
 const exact=adjustedHistoryMetrics([a,y],[a,y],[A],[cover([],A,start,start+7*DAY)],new Date(start+7*DAY+1));
 nearly(exact.change7d,0.2);assert.ok(exact.cashFlow!.periods!.d7!.elapsedDays<7);
});
test("matched internal pair removed from gross flows and capital; staggered boundary suppressed",()=>{
 const t=start+DAY/2,raw=[snap(start,100),snap(start+300000,100,B),snap(end,71),snap(end+300000,130,B)];
 const agg=aggregateCompleteHistory(raw,[A,B]);
 const m=adjustedHistoryMetrics(agg,raw,[A,B],[cover([flow(30,"WITHDRAWAL",t)]),cover([flow(30,"DEPOSIT",t,B)],B,start+300000,end+300000)],new Date(end+600000));
 assert.equal(m.cashFlow?.depositsSinceStart,0);assert.equal(m.cashFlow?.withdrawalsSinceStart,0);assert.equal(m.cashFlow?.matchedInternalTransfers,30);
 nearly(m.change1d,1/200);
 const late=end+120000;
 const bad=adjustedHistoryMetrics(agg,raw,[A,B],[cover([flow(30,"WITHDRAWAL",late)],A,start,end+300000),cover([flow(30,"DEPOSIT",late,B)],B,start+300000,end+300000)],new Date(end+600000));
 assert.equal(bad.balanceChange1d,null);
});
test("recent returns survive deterministic older-history rejection",async()=>{
 const first=snap(start,100),recent=snap(start+39*DAY,110),latest=snap(start+40*DAY,111);
 const m=await loadAdjustedHistoryMetrics([first,recent,latest],[first,recent,latest],[A],new Date(start+40*DAY+1000),async(address,a,b)=>{
  if(a===start)throw Error("Unverified cash flow row");
  return cover([],address,a,b);
 });
 assert.equal(m.balanceChange1d,1);assert.equal(m.balanceChangeSinceStart,null);assert.equal(m.cashFlow?.status,"partial");
});

test("empty or invalid numeric rows never masquerade as a successful coverage",async()=>{
 for(const value of ["0x10","1e3"," ",true,null]){
  await assert.rejects(fetchCashFlowCoverage(A,start,end,async()=>({data:{data:[{proxy_wallet:A,type:"DEPOSIT",timestamp:(start+1000)/1000,usdc_size:value,transaction_hash:hash}],pagination:{has_more:false,next_cursor:null}},source:"network",observedAt:new Date().toISOString()})),/Unverified/);
 }
});

test("provider-null diagnosis is not counted as an official match",()=>{
 const a=snap(start,100),b=snap(start+DAY,110);
 const c={...cover([],A,start,start+DAY),storage:"durable" as const,reconciliation:{status:"unavailable" as const,reason:"native_cashflow_fields_missing"}};
 const m=adjustedHistoryMetrics([a,b],[a,b],[A],[c],new Date(start+DAY+1000));
 assert.equal(m.cashFlow?.ledger?.providerMissing,1);assert.equal(m.cashFlow?.ledger?.matched,0);assert.equal(m.cashFlow?.ledger?.unavailable,1);
});

test("all unresolved ranges block only intersecting return intervals",()=>{
 const c:CashFlowCoverage={...cover([],A,start,start+4*DAY),reconciliation:{status:"mismatch",from:start+2*DAY,to:start+3*DAY,difference:2,unresolved:[{from:start,to:end,difference:1},{from:start+2*DAY,to:start+3*DAY,difference:2}]}};
 const rows=[0,1,2,3,4].map(i=>snap(start+i*DAY,100+i));
 assert.equal(dietzSegment(rows[0],rows[1],c),null);
 assert.ok(dietzSegment(rows[1],rows[2],c));
 assert.equal(dietzSegment(rows[2],rows[3],c),null);
 assert.ok(dietzSegment(rows[3],rows[4],c));
 const m=adjustedHistoryMetrics(rows,rows,[A],[c],new Date(start+4*DAY+1000));
 assert.equal(m.balanceChangeSinceStart,null);assert.equal(m.balanceChange1d,1);
 const overflow:CashFlowCoverage={...c,reconciliation:{status:"mismatch",from:start+2*DAY,to:start+3*DAY,difference:2,conservativeRange:{from:start,to:start+3*DAY}}};
 assert.equal(dietzSegment(rows[1],rows[2],overflow),null);
});

test("305-second complete capture is usable with indexed no-activity evidence, not by duration alone",()=>{
 const s=snap(start,100),e={...snap(end,101),captureWindow:{startedAt:new Date(end).toISOString(),endedAt:new Date(end+305505).toISOString()}};
 const c=cover([],A,start,end+306000),now=new Date(end+3600000);
 const evidence=new Map([[valuationActivityKey(e),"clear" as const]]);
 const m=adjustedHistoryMetrics([s,e],[s,e],[A],[c],now,evidence);
 assert.equal(m.balanceChange1d,1);assert.equal(m.cashFlow?.valuation?.activityCheckedDays,1);
 assert.equal(adjustedHistoryMetrics([s,e],[s,e],[A],[c],now).balanceChange1d,null);
 assert.equal(adjustedHistoryMetrics([s,e],[s,e],[A],[c],now,new Map([[valuationActivityKey(e),"activity"]])).balanceChange1d,null);
 const ambiguous=cover([flow(10,"DEPOSIT",end+1000)],A,start,end+306000);
 assert.equal(adjustedHistoryMetrics([s,e],[s,e],[A],[ambiguous],now,evidence).balanceChange1d,null);
});
test("activity evidence checks full exact inclusive window and rejects ambiguous or stale responses",async()=>{
 const e={...snap(end,101),captureWindow:{startedAt:new Date(end).toISOString(),endedAt:new Date(end+305505).toISOString()}};
 const response=(data:unknown,source:"network"|"cache"="network")=>({data,source,observedAt:new Date(end+3600000).toISOString()});
 const none={data:[],pagination:{has_more:false,next_cursor:null}};
 const now=end+3600000;
 assert.equal(await checkValuationActivity(e,2500,async u=>{
  assert.equal(u.pathname,"/v2/activity");assert.equal(u.searchParams.get("exclude_deposits_withdrawals"),"false");
  assert.equal(u.searchParams.get("start"),String(end/1000));assert.equal(u.searchParams.get("end"),String(Math.ceil((end+305505)/1000)));
  assert.equal(u.searchParams.get("type"),null);
  return response(none);
 },now),"clear");
 for(const type of ["TRADE","REDEEM","REWARD","SPLIT","MERGE","CONVERSION","DEPOSIT","WITHDRAWAL"]){
  assert.equal(await checkValuationActivity(e,2500,async()=>response({data:[{type,timestamp:end/1000,proxy_wallet:A}],pagination:{has_more:true,next_cursor:"next"}}),now),"activity");
 }
 assert.equal(await checkValuationActivity(e,2500,async()=>response(none,"cache"),now),"unavailable");
 assert.equal(await checkValuationActivity(e,2500,async()=>response({data:[],pagination:{has_more:true,next_cursor:"next"}}),now),"unavailable");
 assert.equal(await checkValuationActivity(e,2500,async()=>response(none),end+306000),"unavailable");
});

test("7d and 30d use closest earlier eligible baseline within 3 extra days",()=>{
 const rows=Array.from({length:34},(_,i)=>snap(start+i*DAY,100+i)).filter((_,i)=>i!==3&&i!==26);
 const latest=start+33*DAY,c=cover([],A,start,latest);
 const m=adjustedHistoryMetrics(rows,rows,[A],[c],new Date(latest+1000));
 assert.equal(m.balanceChange7d,8);assert.equal(m.balanceChange30d,31);
 assert.equal(m.cashFlow?.periods?.d7?.calendarDays,8);assert.equal(m.cashFlow?.periods?.d30?.calendarDays,31);
 nearly(m.annualized30d,Math.pow(133/102,365/31)-1);
 assert.equal(historyPeriodDisplay(m,30,false).days,31);
 assert.match(historyPeriodDisplay(m,30,true).note??"",/31.00/);
 const exact=snap(start+3*DAY,103),withExact=[...rows,exact];
 const preferred=adjustedHistoryMetrics(withExact,withExact,[A],[c],new Date(latest+1000));
 assert.equal(preferred.cashFlow?.periods?.d30?.calendarDays,30);
 const tooFar=[snap(start,100),snap(start+34*DAY,134)];
 const missing=adjustedHistoryMetrics(tooFar,tooFar,[A],[cover([],A,start,start+34*DAY)],new Date(start+34*DAY+1000));
 assert.equal(missing.change30d,null);assert.equal(missing.cashFlow?.periodIssues?.d30,"missing_baseline");
 const uncovered=adjustedHistoryMetrics(rows,rows,[A],[cover([],A,start+3*DAY,latest)],new Date(latest+1000));
 assert.equal(uncovered.change30d,null);assert.equal(uncovered.cashFlow?.periodIssues?.d30,"unverified_return");
});
test("fallback requires common valid wallet dates and cash-flow coverage",()=>{
 const raw=[snap(start,100),snap(start,100,B),snap(start+DAY,100),snap(start+8*DAY,110),snap(start+8*DAY,110,B)];
 const agg=aggregateCompleteHistory(raw,[A,B]);
 const m=adjustedHistoryMetrics(agg,raw,[A,B],[cover([],A,start,start+8*DAY),cover([],B,start,start+8*DAY)],new Date(start+8*DAY+1000));
 assert.equal(m.balanceChange7d,20);assert.equal(m.cashFlow?.periods?.d7?.calendarDays,8);
 const bad=adjustedHistoryMetrics(agg,raw,[A,B],[cover([],A,start,start+8*DAY)],new Date(start+8*DAY+1000));
 assert.equal(bad.change7d,null);
});
test("recent coverage retry includes the full 33-day fallback",async()=>{
 const rows=[snap(start,100),snap(start+7*DAY,107),snap(start+40*DAY,140)];
 const m=await loadAdjustedHistoryMetrics(rows,rows,[A],new Date(start+40*DAY+1000),async(address,a,b)=>{
  if(a===start)throw Error("Unverified cash flow row");return cover([],address,a,b);
 });
 assert.equal(m.balanceChange30d,33);assert.equal(m.cashFlow?.periods?.d30?.calendarDays,33);
});
