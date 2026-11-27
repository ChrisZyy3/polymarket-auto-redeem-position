import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { config } from "../lib/config";

const address = "0x052f4191cd324A348835A846d34dF5b0061e53fb";
const row = {
  proxy_wallet: address, token_id: "123", condition_id: "0xabc",
  current_size: 10, avg_price: 0.8, entry_cost_usdc: 8,
  current_value: 9, unrealized_pnl: 1, percent_pnl: 12.5,
  total_size: 15, realized_pnl: -2, total_pnl: -1,
  percent_realized_pnl: -20, current_price: 0.9,
  redeemable: false, mergeable: false, title: "Example", slug: "example",
  icon: "icon", event_slug: "event", outcome: "Yes", outcome_index: 0,
  opposite_outcome: "No", opposite_token_id: "456", end_date: "2027-01-01",
  negative_risk: false,
};
let requests: URL[] = [];
let pages: unknown[] = [];
let rpcBalanceResponse: unknown = { result: "0xf4240" };
const server = createServer((req, res) => {
  const url = new URL(req.url!, "http://localhost");
  res.setHeader("content-type", "application/json");
  if (req.method === "POST") {
    res.end(JSON.stringify(rpcBalanceResponse));
    return;
  }
  requests.push(url);
  if (url.pathname !== "/v2/positions") {
    res.statusCode = 410;
    res.end(JSON.stringify({ error: "Data API v1 has been retired" }));
    return;
  }
  res.end(JSON.stringify(pages.shift()));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
config.polymarketDataApiBaseUrl = `http://127.0.0.1:${port}`;
config.polygonRpcUrl = config.polymarketDataApiBaseUrl;
const { fetchCurrentPositions, fetchRedeemablePositions } = await import("../lib/polymarket");
const { GET } = await import("../app/api/positions/route");
const { NextRequest } = await import("next/server");
after(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));

function setup(data: unknown[], next_cursor: string | null = null) {
  return { data, pagination: { has_more: next_cursor !== null, next_cursor } };
}

test("v2 cursor pages preserve position fields and apply the existing share threshold", async () => {
  requests = [];
  pages = [setup([row, { ...row, token_id:"dust", current_size: 0.09 }], "opaque+cursor="),
    setup([{ ...row, token_id: "789", redeemable: true }])];
  const positions = await fetchCurrentPositions(address);
  assert.equal(positions.length, 2);
  assert.deepEqual(positions[0], {
    proxyWallet: address, asset: "123", conditionId: "0xabc", size: 10,
    avgPrice: 0.8, initialValue: 8, currentValue: 9, cashPnl: 1,
    percentPnl: 12.5, totalBought: 15, realizedPnl: -2, percentRealizedPnl: -20,
    curPrice: 0.9, redeemable: false, mergeable: false, title: "Example",
    slug: "example", icon: "icon", eventSlug: "event", outcome: "Yes",
    outcomeIndex: 0, oppositeOutcome: "No", oppositeAsset: "456",
    endDate: "2027-01-01", negativeRisk: false,
  });
  assert.equal(positions[1].redeemable, true);
  assert.equal(requests.length, 2); // A short page still has a next cursor.
  assert.equal(requests[1].searchParams.get("cursor"), "opaque+cursor=");
  for (const url of requests) {
    assert.equal(url.searchParams.get("user"), address);
    assert.equal(url.searchParams.get("status"), "OPEN");
    assert.equal(url.searchParams.get("filter_amount"), "0");
    assert.equal(url.searchParams.has("offset"), false);
    assert.equal(url.searchParams.has("sizeThreshold"), false);
  }
});

test("redeemable lookup uses v2 status and follows every cursor", async () => {
  requests = [];
  pages = [setup([{ ...row, redeemable: true }], "next"),
    setup([{ ...row, token_id: "789", redeemable: true }])];
  assert.equal((await fetchRedeemablePositions(address)).length, 2);
  assert.equal(requests[0].searchParams.get("status"), "REDEEMABLE");
});

test("an empty wallet succeeds and unavailable numbers are not invented as zero", async () => {
  pages = [setup([])];
  assert.deepEqual(await fetchCurrentPositions(address), []);
  pages = [setup([{ ...row, unrealized_pnl: null }])];
  assert.ok(Number.isNaN((await fetchCurrentPositions(address))[0].cashPnl));
});

test("invalid pages and repeated cursors fail instead of returning partial portfolios", async () => {
  pages = [{ data: [] }];
  await assert.rejects(fetchCurrentPositions(address), /invalid positions page/);
  pages = [setup([row], "same"), setup([{...row,token_id:"other"}], "same")];
  await assert.rejects(fetchCurrentPositions(address), /repeated a positions cursor/);
});

test("the reported route returns 200 on v2 even when Gamma is unavailable", async () => {
  pages = [setup([row, { ...row, token_id: "dust", current_value: 0.99 }])];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input,init) => { if(String(input).startsWith(config.polymarketDataApiBaseUrl))return originalFetch(input,init);throw new Error("Gamma unavailable"); };
  try {
    const response = await GET(new NextRequest(`http://localhost/api/positions?address=${address}&aprThreshold=12&minValue=1`));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.positions.length, 1);
    assert.equal(body.summary.availableBalance, 1);
    assert.equal(body.summary.totalBalance, 10.99);
    assert.equal(body.summary.totalValue, 9.99);
    assert.equal(body.summary.totalPositions, 2);
    assert.equal(body.summary.visiblePositions, 1);
    assert.ok(Math.abs(body.positions[0].expectedProfit - 1)<1e-12);
    assert.equal(body.summary.balanceStatus, "ok");
    assert.equal(body.positions[0].holdingRewardEligible, null);
    assert.equal(body.positions[0].holdingRewardApr, 0);
    assert.equal(body.positions[0].holdApr, body.positions[0].markApr);
    assert.equal(body.positions[0].cashPnl, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cash RPC failure is unknown rather than zero, without losing position metrics", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input,init) => { if(String(input).startsWith(config.polymarketDataApiBaseUrl))return originalFetch(input,init);throw new Error("Gamma unavailable"); };
  try {
    for (const failure of [{error:{code:-32000,message:"RPC unavailable"}},{result:"0x"},{result:null}]) {
      pages = [setup([row])];
      rpcBalanceResponse = failure;
      const response = await GET(new NextRequest("http://localhost/api/positions?address=" + address));
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.summary.availableBalance, null);
      assert.equal(body.summary.totalBalance, null);
      assert.equal(body.summary.balanceStatus, "unavailable");
      assert.equal(body.summary.totalValue, 9);
      assert.ok(Number.isFinite(body.summary.avgHoldApr));
      assert.equal(body.positions.length, 1);
    }
    pages = [setup([row])];
    rpcBalanceResponse = {result:"0x0"};
    const response = await GET(new NextRequest("http://localhost/api/positions?address=" + address));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.summary.availableBalance, 0);
    assert.equal(body.summary.totalBalance, 9);
    assert.equal(body.summary.balanceStatus, "ok");
  } finally {
    globalThis.fetch = originalFetch;
    rpcBalanceResponse = {result:"0xf4240"};
  }
});

test("same-event markets receive independent holding reward flags and share one Gamma read",async()=>{
  const originalFetch=globalThis.fetch;
  let gammaReads=0;
  pages=[setup([row,{...row,token_id:"789",condition_id:"0xdef"}])];
  globalThis.fetch=async(input,init)=>{
    if(String(input).startsWith(config.polymarketDataApiBaseUrl))return originalFetch(input,init);
    gammaReads++;
    return Response.json({markets:[{conditionId:"0xabc",holdingRewardsEnabled:true},{conditionId:"0xdef",holdingRewardsEnabled:false}]});
  };
  try{
    const response=await GET(new NextRequest("http://localhost/api/positions?address="+address));
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(gammaReads,1);
    assert.equal(body.freshness.rewardKnownMarkets,2);
    assert.equal(body.freshness.rewardCacheHits,1);
    assert.ok(Date.parse(body.fetchedAt)<=Date.parse(body.completedAt));
    assert.equal(body.positions[0].holdingRewardEligible,true);
    assert.equal(body.positions[1].holdingRewardEligible,false);
    assert.equal(body.positions[1].holdingRewardApr,0);
  }finally{globalThis.fetch=originalFetch;}
});

test("wrong wallet, duplicate assets and unavailable size never return partial holdings",async()=>{
 pages=[setup([{...row,proxy_wallet:"0x1111111111111111111111111111111111111111"}])];
 await assert.rejects(fetchCurrentPositions(address),/mismatched/);
 pages=[setup([row,row])];await assert.rejects(fetchCurrentPositions(address),/duplicate/);
 pages=[setup([{...row,current_size:null}])];await assert.rejects(fetchCurrentPositions(address),/invalid/);
});

test("contradictory pagination flags fail instead of silently truncating positions",async()=>{
 pages=[{data:[row],pagination:{has_more:true,next_cursor:null}}];
 await assert.rejects(fetchCurrentPositions(address),/invalid positions page/);
 pages=[{data:[row],pagination:{has_more:false,next_cursor:"next"}}];
 await assert.rejects(fetchCurrentPositions(address),/invalid positions page/);
});

test("portfolio query telemetry distinguishes partial business data and omits diagnostics payload",async()=>{
 const originalFetch=globalThis.fetch,info=console.info,env=process.env.VERCEL,venv=process.env.VERCEL_ENV;const logs:string[]=[];
 try{
  process.env.VERCEL="1";console.info=(line:unknown)=>{logs.push(String(line));};
  globalThis.fetch=async(input,init)=>{if(String(input).startsWith(config.polymarketDataApiBaseUrl))return originalFetch(input,init);throw Error("Gamma fixture unavailable");};
  // A distinct slug avoids any earlier cache entries.
  pages=[setup([{...row,event_slug:"uncached-telemetry-fixture"}])];
  rpcBalanceResponse={result:"0xf4240"};
  const response=await GET(new NextRequest("http://localhost/api/positions?address="+address));
  assert.equal(response.status,200);const body=await response.json();assert.equal(body.apiHealth,undefined);assert.equal(body.freshness.rewardKnownMarkets,0);
  const events=logs.filter(l=>l.startsWith("polyyield.reliability.v1 ")).map(l=>JSON.parse(l.slice("polyyield.reliability.v1 ".length)));
  const query=events.filter(e=>e.event==="portfolio_query");assert.equal(query.length,1);assert.equal(query[0].outcome,"partial");assert.equal(query[0].status,200);assert.equal(query[0].rewardTotal,1);assert.equal(query[0].rewardKnown,0);
  assert.doesNotMatch(JSON.stringify(events),/0x052f|uncached-telemetry-fixture|Gamma fixture unavailable/);
 }finally{globalThis.fetch=originalFetch;console.info=info;if(env===undefined)delete process.env.VERCEL;else process.env.VERCEL=env;if(venv===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=venv;}
});

test("portfolio 429 is logged as a failed query and preserves the retry hint",async()=>{
 const original=globalThis.fetch,info=console.info,env=process.env.VERCEL;const logs:string[]=[];
 try{
  process.env.VERCEL="1";console.info=(line:unknown)=>{logs.push(String(line));};
  globalThis.fetch=async()=>new Response("",{status:429,headers:{"Retry-After":"60"}});
  const response=await GET(new NextRequest("http://localhost/api/positions?address="+address));
  assert.equal(response.status,429);assert.ok(Number(response.headers.get("Retry-After"))>=60);
  const body=await response.json();assert.equal(body.apiHealth,undefined);
  const events=logs.filter(l=>l.startsWith("polyyield.reliability.v1 ")).map(l=>JSON.parse(l.slice("polyyield.reliability.v1 ".length)));
  assert.equal(events.filter(e=>e.event==="upstream_attempt"&&e.status===429).length,1);
  const q=events.filter(e=>e.event==="portfolio_query");assert.equal(q.length,1);assert.equal(q[0].outcome,"failed");assert.equal(q[0].status,429);assert.equal(q[0].errorKind,"rate_limit");
 }finally{globalThis.fetch=original;console.info=info;if(env===undefined)delete process.env.VERCEL;else process.env.VERCEL=env;}
});
