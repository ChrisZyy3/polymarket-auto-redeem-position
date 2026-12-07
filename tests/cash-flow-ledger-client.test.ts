import assert from "node:assert/strict";
import test from "node:test";
import {createLedgerCashFlowReader,parseIndexedLedger} from "../lib/cash-flow-ledger-client";
import {dietzSegment} from "../lib/cash-flow-performance";
import type {PortfolioSnapshot} from "../lib/portfolio-history";
const a="0x"+"1".repeat(40),b="0x"+"2".repeat(40),token="a".repeat(64),DAY=86400000;
const start=Date.parse("2026-12-01T00:00:00Z"),end=start+DAY;
const data={version:1,coverage:{address:a,start,end,flows:[]},observedAt:end,reconciliation:{status:"matched",from:start,to:end,difference:0}};
test("durable coverage avoids upstream calls; absent or out-of-range ledger uses live",async()=>{
 let liveCalls=0,fetchCalls=0;
 const live=async(address:string,s:number,e:number)=>{liveCalls++;return {address,start:s,end:e,flows:[]};};
 const read=createLedgerCashFlowReader({token,wallets:a},async(url,init)=>{
  fetchCalls++;assert.match(String(url),/^https:\/\/polymarket-wallet-monitor\.chriszyy3\.workers\.dev\/internal\/cash-flow-ledger/);
  assert.equal(init?.redirect,"manual");assert.equal((init?.headers as Record<string,string>).authorization,"Bearer "+token);
  return Response.json(data);
 },live,()=>end+1000);
 assert.equal((await read(a,start,end)).storage,"durable");assert.equal(liveCalls,0);
 assert.equal((await read(a,start,end+1000)).storage,"live");assert.equal(liveCalls,1);
 assert.equal((await read(b,start,end)).storage,"live");assert.equal(fetchCalls,2);
 assert.throws(()=>parseIndexedLedger({...data,coverage:{...data.coverage,address:b}},a,end),/Invalid durable ledger/);
});
test("known cooldown does not trigger live fallback; mismatch suppresses intersecting valuation",async()=>{
 const read=createLedgerCashFlowReader({token,wallets:a},async()=>new Response(null,{status:429}),async()=>{throw Error("unexpected live read");},()=>end);
 await assert.rejects(read(a,start,end),/provider cooldown/);
 const mismatch={...data,reconciliation:{status:"mismatch",from:start,to:end,difference:1}};
 const mismatchReader=createLedgerCashFlowReader({token,wallets:a},async()=>Response.json(mismatch),async(address,s,e)=>({address,start:s,end:e,flows:[]}),()=>end);
 const c=await mismatchReader(a,start,end);
 const s=(at:number,totalBalance:number):PortfolioSnapshot=>({address:a,recordedAt:new Date(at).toISOString(),totalBalance,positionsValue:totalBalance,availableBalance:0,positionCount:1});
 assert.equal(dietzSegment(s(start,100),s(end,101),c),null);
});

test("durable missing-provider reason is preserved, malformed reason is rejected",()=>{
 const missing={...data,reconciliation:{status:"unavailable",reason:"native_cashflow_fields_missing"}};
 assert.deepEqual(parseIndexedLedger(missing,a,end).reconciliation,missing.reconciliation);
 assert.throws(()=>parseIndexedLedger({...missing,reconciliation:{status:"unavailable",reason:"bad reason!"}},a,end),/Invalid reconciliation reason/);
});

test("multiple unresolved ranges survive durable and live reads; malformed ledger fails closed",async()=>{
 const r={status:"mismatch",from:start+2*DAY,to:start+3*DAY,difference:2,unresolved:[{from:start,to:end,difference:1},{from:start+2*DAY,to:start+3*DAY,difference:2}]};
 const row={...data,coverage:{...data.coverage,end:start+3*DAY},observedAt:start+3*DAY,reconciliation:r};
 const now=start+3*DAY;
 assert.deepEqual(parseIndexedLedger(row,a,now).reconciliation,r);
 const live=async(address:string,s:number,e:number)=>({address,start:s,end:e,flows:[]});
 const read=createLedgerCashFlowReader({token,wallets:a},async()=>Response.json(row),live,()=>now);
 assert.deepEqual((await read(a,start,now)).reconciliation,r);
 assert.deepEqual((await read(a,start,now+1000)).reconciliation,r);
 const invalid={...row,reconciliation:{...r,unresolved:[r.unresolved[0]]}};
 assert.throws(()=>parseIndexedLedger(invalid,a,now),/Invalid unresolved/);
 const bad=createLedgerCashFlowReader({token,wallets:a},async()=>Response.json(invalid),async()=>{throw Error("must not fall back");},()=>now);
 await assert.rejects(bad(a,start,now),/Invalid durable reconciliation/);
 const overflow={...r,unresolved:undefined,conservativeRange:{from:start,to:now}};
 assert.deepEqual(parseIndexedLedger({...row,reconciliation:overflow},a,now).reconciliation,overflow);
 assert.throws(()=>parseIndexedLedger({...row,reconciliation:{...overflow,conservativeRange:{from:start,to:end}}},a,now),/Invalid conservative/);
});
