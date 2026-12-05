import assert from "node:assert/strict";
import test from "node:test";
import {fetchCashFlowCoverage,type CashFlowCoverage,type CashFlow} from "../lib/cash-flow";
import {adjustedHistoryMetrics,dietzSegment,moneyWeightedAnnualized,loadAdjustedHistoryMetrics} from "../lib/cash-flow-performance";
import {aggregateCompleteHistory} from "../lib/aggregate-history";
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
