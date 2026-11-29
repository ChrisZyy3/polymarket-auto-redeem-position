import assert from "node:assert/strict";
import { positionReaderFetch, hybridPositionReaderEnabled } from "./position-reader.mjs";
import { primaryV2Positions } from "./data-api-v2-primary.mjs";
import { positionCircuitGate, positionCircuitUpdate, beforePositionQuery } from "./position-circuit.mjs";
const token="a".repeat(64),wallet="0x"+"1".repeat(40),env={POSITION_READER_TOKEN:token};
let reads=0;
const upstream=async(input,init)=>{
  reads++;
  assert.equal(input,"https://polymarket-position-dashboard.vercel.app/api/internal/monitor-positions");
  assert.equal(init.method,"POST");
  assert.equal(init.redirect,"manual","Workers-compatible redirect mode");
  assert.equal(init.headers.authorization,"Bearer "+token);
  assert.equal(JSON.parse(init.body).user,wallet);
  return Response.json({data:[],pagination:{has_more:false,next_cursor:null}},
    {headers:{"x-position-reader":"vercel-v1","x-position-observed-at":new Date().toISOString()}});
};
assert.equal(hybridPositionReaderEnabled({}),false);
assert.equal(positionReaderFetch({},upstream),upstream);
assert.deepEqual(await primaryV2Positions(positionReaderFetch(env,upstream),wallet,{retries:0}),[]);
assert.equal(reads,1);
let errors=0;
await assert.rejects(primaryV2Positions(positionReaderFetch(env,async()=>{
  errors++;return Response.json({code:"rate_limit"},{status:429,headers:{"retry-after":"120"}});
}),wallet,{retries:0}),e=>e.status===429&&e.retryAfterMs===120000);
assert.equal(errors,1);
await assert.rejects(primaryV2Positions(positionReaderFetch(env,async()=>Response.json({data:[],pagination:{}})),wallet,{retries:0}));
assert.equal((await beforePositionQuery(env,1000)).allowed,false);
const first=positionCircuitGate(null,1000,()=>0,true);
assert.equal(first.allowed,true);
assert.equal(positionCircuitGate(first.state,1001,()=>0,true).allowed,false);
const ok=positionCircuitUpdate(first.state,"ok",1000);
assert.equal(positionCircuitGate(ok,1239,()=>0,true).reason,"scheduled_spacing");
assert.equal(positionCircuitGate(ok,1300,()=>0,true).allowed,true);
const other=positionCircuitUpdate(first.state,"other",1001);
assert.equal(positionCircuitGate(other,1002,()=>0,true).allowed,false);
const limited=positionCircuitUpdate(first.state,"429",1001,{retryAfterMs:900000,random:()=>0});
assert.equal(positionCircuitGate(limited,1900,()=>0,true).allowed,false);
assert.equal(positionCircuitGate(limited,1901,()=>0,true).reason,"recovery_probe");
console.log("Passed hybrid reader authentication, freshness, no fallback, and paced circuit");

let redirects=0;
await assert.rejects(primaryV2Positions(positionReaderFetch(env,async(input,init)=>{
  redirects++;assert.equal(init.redirect,"manual");
  return new Response(null,{status:302,headers:{location:"https://example.com/untrusted"}});
}),wallet,{retries:0}));
assert.equal(redirects,1,"never follow or retry redirect with authentication");
