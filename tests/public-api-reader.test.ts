import test from "node:test";
import assert from "node:assert/strict";
import {PublicApiReader,PublicApiError,PUBLIC_API_USER_AGENT,parseRetryAfter} from "../lib/public-api-reader";
const event="https://gamma-api.polymarket.com/events/slug/example";
const book="https://clob.polymarket.com/book?token_id=123";
const positions="https://data-api.polymarket.com/v2/positions?user=0x1111111111111111111111111111111111111111";
const json=()=>Response.json({data:[]});
test("metadata uses an honest user agent, one in-flight read, bounded cache and preserved observation time",async()=>{
 let calls=0;
 const r=new PublicApiReader(async(_url,init)=>{calls++;assert.equal(init?.method,"GET");assert.equal(new Headers(init?.headers).get("user-agent"),PUBLIC_API_USER_AGENT);assert.equal(init?.credentials,"omit");assert.equal(init?.redirect,"error");return json();});
 const [a,b]=await Promise.all([r.read("reward-event",event),r.read("reward-event",event)]);
 assert.equal(a.source,"network");assert.equal(b.source,"shared");assert.equal(calls,1);
 const c=await r.read("reward-event",event);assert.equal(c.source,"cache");assert.equal(c.observedAt,a.observedAt);
 const s=r.snapshot().endpoints.find(x=>x.endpoint==="reward-event")!;assert.equal(s.cacheHits,1);assert.equal(s.sharedHits,1);assert.equal(s.attempts,1);
});
test("positions, profile and books never reuse a prior observation",async()=>{
 let calls=0;const r=new PublicApiReader(async()=>{calls++;return json();});
 await Promise.all([r.read("positions",positions),r.read("positions",positions)]);
 await r.read("book",book);await r.read("book",book);
 await r.read("profile","https://gamma-api.polymarket.com/public-profile?address=abc");
 await r.read("profile","https://gamma-api.polymarket.com/public-profile?address=abc");
 assert.equal(calls,6);
 assert.ok(!JSON.stringify(r.snapshot()).includes("0x111111"));
 assert.ok(!JSON.stringify(r.snapshot()).includes("token_id"));
});
test("429 honors Retry-After across same origin and never retries inline",async()=>{
 let calls=0;const r=new PublicApiReader(async()=>{calls++;return new Response("",{status:429,headers:{"Retry-After":"120"}});});
 await assert.rejects(r.read("positions",positions),(e:unknown)=>e instanceof PublicApiError&&e.kind==="rate_limit"&&e.retryAfterMs===120000);
 await assert.rejects(r.read("pnl","https://data-api.polymarket.com/v2/user-pnl?user=abc"),(e:unknown)=>e instanceof PublicApiError&&e.kind==="cooldown");
 assert.equal(calls,1);assert.ok(r.snapshot().endpoints.find(x=>x.endpoint==="pnl")?.blockedUntil);
 assert.equal(parseRetryAfter(new Headers({"Retry-After":"Wed, 21 Oct 2015 07:28:00 GMT"}),Date.parse("Wed, 21 Oct 2015 07:27:00 GMT")),60000);
 assert.equal(parseRetryAfter(new Headers({"Retry-After":"invalid"})),null);
});
test("bounded retry and timeout, nonretryable HTTP and invalid JSON fail closed",async()=>{
 let calls=0;const r=new PublicApiReader(async()=>++calls===1?new Response("",{status:502}):json());
 await r.read("book",book);assert.equal(calls,2);
 const bad=new PublicApiReader(async()=>new Response("not json",{status:200}));
 await assert.rejects(bad.read("book",book),(e:unknown)=>e instanceof PublicApiError&&e.kind==="invalid-response");
 let denied=0;const no=new PublicApiReader(async()=>{denied++;return new Response("",{status:403});});
 await assert.rejects(no.read("book",book),/403/);assert.equal(denied,1);
 const slow=new PublicApiReader(async()=>new Promise<Response>(()=>{}));
 await assert.rejects(slow.read("book",book,{timeoutMs:10}),/timeout/);
});
test("limits concurrency, rejects unknown hosts and write paths, never exposes query data",async()=>{
 let running=0,max=0;const r=new PublicApiReader(async()=>{running++;max=Math.max(max,running);await new Promise(resolve=>setTimeout(resolve,15));running--;return json();});
 await Promise.all(Array.from({length:9},(_,i)=>r.read("book",book+i)));
 assert.equal(max,3);
 await assert.rejects(r.read("book","https://evil.example/book"),/Unsupported/);
 await assert.rejects(r.read("book","https://clob.polymarket.com/order"),/Unsupported/);
 await assert.rejects(r.read("book","https://user:pass@clob.polymarket.com/book"),/Unsupported/);
});

test("503 Retry-After defers without claiming a 429; passive diagnostics never read upstream",async()=>{
 let calls=0;const r=new PublicApiReader(async()=>{calls++;return new Response("",{status:503,headers:{"Retry-After":"60"}});});
 await assert.rejects(r.read("positions",positions),(e:unknown)=>e instanceof PublicApiError&&e.status===503);
 await assert.rejects(r.read("pnl","https://data-api.polymarket.com/v2/user-pnl"),(e:unknown)=>e instanceof PublicApiError&&e.kind==="cooldown"&&e.status===503);
 r.snapshot();assert.equal(calls,1);
});
