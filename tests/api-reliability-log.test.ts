import test from "node:test";
import assert from "node:assert/strict";
import {PublicApiReader,PublicApiError} from "../lib/public-api-reader";
import {emitReliabilityEvent,RELIABILITY_LOG_PREFIX,type ReliabilityEvent} from "../lib/api-reliability-log";
const event="https://gamma-api.polymarket.com/events/slug/private-fixture";
const book="https://clob.polymarket.com/book?token_id=123456789";
const wallet="0x1111111111111111111111111111111111111111";
const positions="https://data-api.polymarket.com/v2/positions?user="+wallet;
test("actual attempts separate retries, cache hits, logical reads and cooldown",async()=>{
 const rows:ReliabilityEvent[]=[];let calls=0;
 const reader=new PublicApiReader(async()=>{calls++;return calls===1?new Response("",{status:502}):Response.json({fixture:true});},row=>rows.push(row));
 await reader.read("reward-event",event);
 await reader.read("reward-event",event);
 assert.equal(calls,2);
 assert.deepEqual(rows.filter(x=>x.event==="upstream_attempt").map(x=>[x.status,x.outcome]),[[502,"http"],[200,"json_ok"]]);
 assert.deepEqual(rows.filter(x=>x.event==="public_read").map(x=>[x.source,x.outcome]),[["network","ok"],["cache","ok"]]);
 const limited=new PublicApiReader(async()=>new Response("",{status:429,headers:{"Retry-After":"60"}}),row=>rows.push(row));
 await assert.rejects(limited.read("positions",positions),/429/);
 await assert.rejects(limited.read("pnl","https://data-api.polymarket.com/v2/user-pnl?user="+wallet),(e:unknown)=>e instanceof PublicApiError&&e.kind==="cooldown");
 assert.equal(rows.filter(x=>x.event==="upstream_attempt"&&x.status===429).length,1);
 assert.equal(rows.filter(x=>x.event==="public_read"&&x.outcome==="cooldown").length,1);
 assert.doesNotMatch(JSON.stringify(rows),/private-fixture|0x111111|token_id|https:/);
});
test("expired cache is not served on network failure; telemetry never interrupts reads",async()=>{
 const rows:ReliabilityEvent[]=[];let calls=0;const originalNow=Date.now;let now=originalNow();
 try{
  Date.now=()=>now;
  const reader=new PublicApiReader(async()=>{calls++;if(calls===1)return Response.json({fixture:true});throw Error("secret raw failure");},row=>{rows.push(row);throw Error("logger unavailable");});
  await reader.read("reward-event",event);now+=29999;
  assert.equal((await reader.read("reward-event",event)).source,"cache");
  now+=2;await assert.rejects(reader.read("reward-event",event),/network/);assert.equal(calls,2);
  assert.equal(rows.filter(x=>x.event==="upstream_attempt").length,2);
  assert.doesNotMatch(JSON.stringify(rows),/secret raw failure/);
 }finally{Date.now=originalNow;}
});
test("shared failures are counted without inventing more fetch attempts",async()=>{
 const rows:ReliabilityEvent[]=[];
 const reader=new PublicApiReader(async()=>{await Promise.resolve();return new Response("",{status:429});},row=>rows.push(row));
 await Promise.allSettled([reader.read("reward-event",event),reader.read("reward-event",event)]);
 assert.equal(rows.filter(x=>x.event==="upstream_attempt").length,1);
 assert.equal(rows.filter(x=>x.event==="public_read"&&x.outcome==="rate_limit").length,2);
 assert.equal(rows.filter(x=>x.event==="public_read"&&x.source==="shared").length,1);
});
test("runtime logger projects only allowed fields and is disabled locally",()=>{
 const env=process.env.VERCEL,venv=process.env.VERCEL_ENV,info=console.info;const logs:string[]=[];
 try{
  console.info=(line:unknown)=>{logs.push(String(line));};
  delete process.env.VERCEL;delete process.env.VERCEL_ENV;
  const record={event:"upstream_attempt" as const,endpoint:"book" as const,status:200,outcome:"json_ok" as const,durationMs:8,url:book,secret:wallet};
  emitReliabilityEvent(record);assert.equal(logs.length,0);
  process.env.VERCEL="1";emitReliabilityEvent(record);
  assert.equal(logs.length,1);assert.ok(logs[0].startsWith(RELIABILITY_LOG_PREFIX));assert.doesNotMatch(logs[0],/123456789|0x111111|secret|url/);
  const parsed=JSON.parse(logs[0].slice(RELIABILITY_LOG_PREFIX.length));assert.equal(parsed.schema,1);assert.equal(parsed.event,"upstream_attempt");assert.equal(parsed.status,200);
 }finally{console.info=info;if(env===undefined)delete process.env.VERCEL;else process.env.VERCEL=env;if(venv===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=venv;}
});
