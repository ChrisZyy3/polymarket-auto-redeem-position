import test from "node:test";
import assert from "node:assert/strict";
import { createMonitorPositionsHandler } from "../lib/monitor-positions-reader";
import { PublicApiError } from "../lib/public-api-reader";
const token="a".repeat(64), user="0x"+"1".repeat(40);
const config={token,wallets:user};
function req(body:unknown,auth=token) {return new Request("https://example.com/api/internal/monitor-positions",{method:"POST",headers:{"authorization":"Bearer "+auth},body:JSON.stringify(body)});}
test("reader rejects unauthorized requests, other wallets, URLs and malformed cursors before upstream",async()=>{
  let calls=0;const handler=createMonitorPositionsHandler(config,async()=>{calls++;throw Error("must not read")});
  assert.equal((await handler(req({user},"b".repeat(64)))).status,401);
  assert.equal((await handler(req({user:"0x"+"2".repeat(40)}))).status,403);
  assert.equal((await handler(req({user,url:"https://example.com"}))).status,400);
  assert.equal((await handler(req({user,cursor:""}))).status,400);
  assert.equal(calls,0);
});
test("reader preserves exact position query, raw cursor and freshness",async()=>{
  const payload={data:[],pagination:{has_more:true,next_cursor:"opaque"}};
  const handler=createMonitorPositionsHandler(config,async url=>{
    assert.equal(url.origin,"https://data-api.polymarket.com");
    assert.equal(url.pathname,"/v2/positions");
    assert.equal(url.searchParams.get("user"),user);
    assert.equal(url.searchParams.get("limit"),"500");
    assert.equal(url.searchParams.get("status"),"OPEN");
    assert.equal(url.searchParams.get("filter_type"),"TOKENS");
    assert.equal(url.searchParams.get("filter_amount"),"0");
    assert.equal(url.searchParams.get("cursor"),"a+b=");
    return {data:payload,observedAt:new Date().toISOString(),source:"network"};
  });
  const result=await handler(req({user,cursor:"a+b="}));
  assert.equal(result.status,200);assert.deepEqual(await result.json(),payload);
  assert.equal(result.headers.get("x-position-reader"),"vercel-v1");
  assert.ok(result.headers.get("x-position-observed-at"));
  assert.match(result.headers.get("cache-control")||"",/no-store/);
});
test("reader refuses cached or incomplete data and propagates rate limits",async()=>{
  const stale=createMonitorPositionsHandler(config,async()=>({data:{data:[],pagination:{}},source:"cache",observedAt:new Date().toISOString()}));
  assert.equal((await stale(req({user}))).status,502);
  const malformed=createMonitorPositionsHandler(config,async()=>({data:{data:[],pagination:{has_more:true}},source:"network",observedAt:new Date().toISOString()}));
  assert.equal((await malformed(req({user}))).status,502);
  const limited=createMonitorPositionsHandler(config,async()=>{throw new PublicApiError("positions","rate_limit",429,120000);});
  const response=await limited(req({user}));assert.equal(response.status,429);assert.equal(response.headers.get("retry-after"),"120");
});
