import assert from "node:assert/strict";
import { DataApiRequestError, dataApiJson } from "./data-client.mjs";
import { WalletMonitor } from "./worker.mjs";
import {
  DATA_API_CIRCUIT_ID, DEFAULT_BACKOFF_MS, dataApiCircuitGate,
  dataApiCircuitUpdate, beforeDataApiQuery, afterDataApiQuery,
  createDataApiFetcher
} from "./data-api-circuit.mjs";

const t=1_000_000;
const first=dataApiCircuitGate(null,t,()=>0,2000,"/v2/activity");
assert.equal(first.allowed,true);
assert.equal(first.state.lastEndpoint,"/v2/activity");
const paced=dataApiCircuitGate(first.state,t+1,()=>0,2000,"/v2/positions");
assert.equal(paced.allowed,false);
assert.equal(paced.reason,"in_flight");
const ok=dataApiCircuitUpdate(first.state,"ok",t+100,{
  random:()=>0,intervalMs:2000,endpoint:"/v2/activity",status:200
});
assert.equal(ok.nextRequestAtMs,t+2100);
assert.equal(dataApiCircuitGate(ok,t+2099,()=>0,2000).allowed,false);
assert.equal(dataApiCircuitGate(ok,t+2100,()=>0,2000).allowed,true);
const limited=dataApiCircuitUpdate(ok,"429",t+2200,{
  retryAfterMs:120_000,random:()=>0,intervalMs:2000,endpoint:"/v2/activity",status:429
});
assert.equal(limited.consecutive429,1);
assert.equal(limited.blockedUntilMs,t+DEFAULT_BACKOFF_MS+2200);
assert.equal(dataApiCircuitGate(limited,t+DEFAULT_BACKOFF_MS+2199,()=>0,2000).allowed,false);
const probe=dataApiCircuitGate(limited,t+DEFAULT_BACKOFF_MS+2200,()=>0,2000);
assert.equal(probe.allowed,true);
assert.equal(probe.reason,"recovery_probe");
assert.equal(dataApiCircuitGate(probe.state,t+DEFAULT_BACKOFF_MS+2201,()=>0,2000).allowed,false);
const fallback=dataApiCircuitUpdate(ok,"429",t+2200,{random:()=>0,intervalMs:2000});
assert.equal(fallback.blockedUntilMs,t+2200+DEFAULT_BACKOFF_MS);

// The Worker DO persists the shared state under its own ID and never touches
// a wallet's monitor checkpoint.
const circuitStore=new Map();
const context={storage:{
  get:async key=>structuredClone(circuitStore.get(key)),
  put:async(key,value)=>circuitStore.set(key,structuredClone(value))
}};
const circuitDO=new WalletMonitor(context,{DATA_API_CIRCUIT_ENABLED:"true",DATA_API_MIN_INTERVAL_MS:"2000"});
const stub={
  idFromName:name=>name,
  get:id=>{
    assert.equal(id,DATA_API_CIRCUIT_ID);
    return {fetch:(url,options)=>circuitDO.fetch(new Request(url,options))};
  }
};
const env={MONITOR:stub,DATA_API_CIRCUIT_ENABLED:"true",DATA_API_MIN_INTERVAL_MS:"2000"};
assert.equal((await beforeDataApiQuery(env,t,"/v2/activity")).allowed,true);
await afterDataApiQuery(env,t,"429",120_000,"/v2/activity",429);
const blocked=await beforeDataApiQuery(env,t+1000,"/v2/positions");
assert.equal(blocked.allowed,false);
assert.equal(blocked.reason,"backoff");
assert(circuitStore.has("data-api-circuit"));
assert.equal(circuitStore.has("monitor"),false);

// Re-arm the circuit relative to wall-clock time before testing the wrapper.
circuitStore.delete("data-api-circuit");
await afterDataApiQuery(env,Date.now(),"429",120_000,"/v2/activity",429);
let upstreamCalls=0;
const gated=createDataApiFetcher(env,async()=>{
  upstreamCalls++;
  return Response.json({data:[]});
});
await assert.rejects(
  gated("https://data-api.polymarket.com/v2/activity?user=0x111"),
  error=>error instanceof DataApiRequestError && error.status===429
);
assert.equal(upstreamCalls,0,"a global backoff must stop the upstream request");
await assert.rejects(
  dataApiJson(async()=>{throw new DataApiRequestError({status:429,endpoint:"/v2/activity",retryAfterMs:60_000})},
    "https://data-api.polymarket.com/v2/activity",{retries:2}),
  error=>error.status===429 && error.retryAfterMs===60_000
);
let direct429Calls=0;
await assert.rejects(
  dataApiJson(async()=>{
    direct429Calls++;
    return {ok:false,status:429,headers:{get:()=>null},json:async()=>({code:"rate_limited"})};
  },"https://data-api.polymarket.com/v2/activity",{retries:2,retry429:false}),
  error=>error.status===429
);
assert.equal(direct429Calls,1,"production 429 paths must not retry inside one request");
console.log("Passed: account-wide Data API pacing, Retry-After circuit, recovery lease, and fail-closed gate");
