import assert from "node:assert/strict";
import test from "node:test";
import {createMonitorCashFlowHandler,nativeCashFlowPoints} from "../lib/monitor-cash-flow-reader";
import {PNL_FIELDS,type NativePnlPoint} from "../lib/native-pnl";
const a="0x"+"1".repeat(40),b="0x"+"2".repeat(40),token="a".repeat(64),end=Date.parse("2026-12-05T00:20:00Z"),start=end-86400000;
test("fixed authenticated read uses allowed wallet and explicit or historical window",async()=>{
 let reads=0,initials=0;
 const handler=createMonitorCashFlowHandler({token,wallets:a},{
  clock:()=>end,initialStart:async()=>{initials++;return start;},
  read:async(address,s,e)=>{reads++;return {address,start:s,end:e,flows:[]};},
  native:async()=>{throw Error("unavailable");}
 });
 const req=(body:unknown,key=token)=>new Request("https://internal/api/internal/monitor-cash-flow",{method:"POST",headers:{authorization:"Bearer "+key},body:JSON.stringify(body)});
 assert.equal((await handler(req({user:a,start,end},"b".repeat(64)))).status,401);
 assert.equal((await handler(req({user:b,start,end}))).status,403);
 assert.equal((await handler(req({user:a,start,end:end+100000}))).status,400);
 assert.equal((await handler(req({user:a,start,end,url:"https://evil.example"}))).status,400);
 assert.equal(reads,0);
 const response=await handler(req({user:a,start:null,end}));
 assert.equal(response.status,200);assert.equal(response.headers.get("x-cash-flow-reader"),"vercel-v1");
 const result=await response.json();assert.equal(result.coverage.start,start);assert.deepEqual(result.native,[]);assert.equal(result.nativeDiagnostic,"native_unexpected_error");
 assert.equal(initials,1);assert.equal(reads,1);
 assert.equal((await handler(req({user:a,start,end}))).status,200);assert.equal(initials,1);assert.equal(reads,2);
});

test("official null cash flow atoms are distinguished from zero and economic PnL",()=>{
 const base={timestamp:Math.floor(end/86400000)*86400,...Object.fromEntries(PNL_FIELDS.map(k=>[k,null])),economic_pnl:123} as NativePnlPoint;
 assert.throws(()=>nativeCashFlowPoints([base]),/native_cashflow_fields_missing/);
 assert.deepEqual(nativeCashFlowPoints([{...base,cashflow_net:0}]),[{timestamp:base.timestamp*1000,net:0}]);
 assert.deepEqual(nativeCashFlowPoints([{...base,deposits:12,withdrawals:4}]),[{timestamp:base.timestamp*1000,net:null}]);
});
