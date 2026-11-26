import test from "node:test";
import assert from "node:assert/strict";
import type {Position} from "../lib/types";
import {makeMaturitySnapshot,estimatedMaturity,maturityBucket,summarizeMaturity} from "../lib/portfolio-maturity";
import {parseNativePnl,recentDailyPnl,combineNativePnl,nativePnlPeriod} from "../lib/native-pnl";
import {fetchNativePnl} from "../lib/native-pnl-client";
const a="0x1111111111111111111111111111111111111111",b="0x2222222222222222222222222222222222222222";
const now=Date.parse("2026-11-26T12:00:00Z"),sec=now/1000;
const row=(fields:Partial<Position>={}):Position=>({proxyWallet:a,asset:"123",conditionId:"c",title:"Example",outcome:"Yes",eventSlug:"example",slug:"example",size:100,curPrice:.98,currentValue:98,endDate:"2026-12-01",redeemable:false,...fields} as Position);
const payload=(address:string,points:unknown[])=>({data:{proxy_wallet:address,interval:"all",fidelity:"1d",source_fidelity:"1d",points}});
test("maturity buckets separate estimated end dates from redeemable and unknown",()=>{
 const rows=[row(),row({asset:"small",size:.05,currentValue:.04,endDate:"2026-12-07"}),row({asset:"later",endDate:"2027-01-01",currentValue:10}),
 row({asset:"overdue",endDate:"2026-11-20",currentValue:20}),row({asset:"unknown",endDate:"2026-02-30",currentValue:30}),
 row({asset:"ready",redeemable:true,endDate:"2027-01-01",currentValue:40})];
 const s=makeMaturitySnapshot(a,rows,100,new Date(now).toISOString());
 assert.deepEqual(s.rows.map(p=>maturityBucket(p,now)),["d7","d14","d60","past","unknown","redeemable"]);
 assert.equal(estimatedMaturity("2026-02-30"),null);assert.equal(estimatedMaturity("2026-12-01T00:00:00Z"),null);
 const summary=summarizeMaturity([s],now)!;
 assert.equal(summary.count,6);assert.equal(summary.due7,98);assert.equal(summary.due14,98.04);assert.equal(summary.due30,98.04);
 assert.equal(summary.redeemableMark,40);assert.ok(Math.abs(summary.totalMark!-198.04)<1e-9);
 assert.equal(summary.buckets.reduce((n,v)=>n+v.count,0),6);
 assert.equal(summarizeMaturity([s,s],now),null);
});
test("unknown valuations and missing cash never become zero, duplicate assets rejected",()=>{
 const s=makeMaturitySnapshot(a,[row({currentValue:NaN})],null,new Date(now).toISOString());
 const t=summarizeMaturity([s],now)!;
 assert.equal(t.cash,null);assert.equal(t.totalAssets,null);assert.equal(t.totalMark,null);assert.equal(t.due7,null);
 assert.throws(()=>makeMaturitySnapshot(a,[row(),row()],0),/duplicate/);
 assert.throws(()=>makeMaturitySnapshot(a,[row({proxyWallet:b})],0),/wallet/);
 const ready=makeMaturitySnapshot(b,[row({proxyWallet:b,asset:"123",redeemable:true})],0,new Date(now).toISOString());
 assert.equal(summarizeMaturity([s,ready],now)!.count,2);
});
test("native cumulative P&L aligns on exact timestamps and propagates unknown",()=>{
 const seriesA=parseNativePnl(payload(a,[{timestamp:sec-7*86400,economic_pnl:100,realized_pnl:80,cashflow_net:500},{timestamp:sec,economic_pnl:120,realized_pnl:95,cashflow_net:1000,reward_income:5}]),a,now)!;
 const seriesB=parseNativePnl(payload(b,[{timestamp:sec-7*86400,economic_pnl:50,realized_pnl:20,cashflow_net:200},{timestamp:sec,economic_pnl:55,realized_pnl:25,cashflow_net:100,reward_income:null},{timestamp:sec-86400,economic_pnl:54}]),b,now)!;
 const points=combineNativePnl([seriesA,seriesB]);
 assert.equal(points.length,2);assert.equal(points.at(-1)!.economic_pnl,175);assert.equal(points.at(-1)!.reward_income,null);
 const period=nativePnlPeriod(points,7)!;assert.equal(period.values.economic_pnl,25);assert.equal(period.values.realized_pnl,20);assert.equal(period.values.cashflow_net,400);
 assert.equal(nativePnlPeriod(points,1),null);assert.equal(nativePnlPeriod(points,30),null);
 assert.deepEqual(combineNativePnl([seriesA,seriesA]),[]);
 assert.equal(combineNativePnl([seriesA,{...seriesB,points:seriesB.points.filter(p=>p.timestamp!==sec&&p.timestamp!==sec-7*86400)}]).length,0);
});
test("PnL rejects wrong scope, duplicate/future timestamps and malformed envelopes",()=>{
 assert.equal(parseNativePnl({data:null},a,now),null);
 assert.throws(()=>parseNativePnl(payload(b,[]),a,now),/mismatched/);
 assert.throws(()=>parseNativePnl(payload(a,[{timestamp:sec},{timestamp:sec}]),a,now),/timestamp/);
 assert.throws(()=>parseNativePnl(payload(a,[{timestamp:sec+1000}]),a,now),/timestamp/);
 assert.throws(()=>parseNativePnl({},a,now),/envelope/);
 const s=parseNativePnl(payload(a,[{timestamp:sec,economic_pnl:"12",realized_pnl:0}]),a,now)!;
 assert.equal(s.points[0].economic_pnl,null);assert.equal(s.points[0].realized_pnl,0);
});
test("official PnL client is GET only and surfaces HTTP errors",async()=>{
 const mock:typeof fetch=async(url,init)=>{
  const u=new URL(String(url));assert.equal(u.pathname,"/v2/user-pnl");assert.equal(u.searchParams.get("user"),a);assert.equal(u.searchParams.get("interval"),"all");assert.equal(u.searchParams.get("fidelity"),"1d");assert.equal(init?.method,"GET");
  return Response.json(payload(a,[{timestamp:Math.floor(Date.now()/86400000)*86400,economic_pnl:0}]));
 };
 assert.equal((await fetchNativePnl(a,mock))!.points[0].economic_pnl,0);
 await assert.rejects(fetchNativePnl(a,async()=>new Response("",{status:429})),/429/);
 await assert.rejects(fetchNativePnl("bad",mock),/wallet/);
});

test("retain the exact 30-day UTC baseline and ignore irregular latest intraday point",()=>{
 const grid=Math.floor(now/86400000)*86400;
 const source=parseNativePnl(payload(a,[{timestamp:grid-41*86400,economic_pnl:1},{timestamp:grid-30*86400,economic_pnl:100},{timestamp:grid,economic_pnl:135},{timestamp:sec,economic_pnl:140}]),a,now)!;
 const daily=recentDailyPnl(source,now);
 assert.equal(daily.points.length,2);
 assert.equal(nativePnlPeriod(daily.points,30)?.values.economic_pnl,35);
 assert.equal(daily.points.at(-1)?.timestamp,grid);
 assert.equal(nativePnlPeriod(daily.points,1),null);
});
