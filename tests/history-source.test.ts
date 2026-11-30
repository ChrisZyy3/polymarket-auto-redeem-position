import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveHistorySource } from "../lib/history-source";
import { readPortfolioHistoryFromRawUrl } from "../lib/github-history-store";
import { readPortfolioHistoryFromCloudflare, readDailyPositionHistoryFromCloudflare } from "../lib/cloudflare-history-store";

const expected = {kind:"github",repository:"ChrisZyy3/polymarket-auto-redeem-position",branch:"main"};
test("preview and production use current main without custom environment variables",()=>{
  assert.deepEqual(resolveHistorySource({VERCEL:"1",VERCEL_ENV:"preview"}),expected);
  assert.deepEqual(resolveHistorySource({NODE_ENV:"production"}),expected);
  assert.deepEqual(resolveHistorySource({VERCEL_ENV:"production"}),expected);
  assert.deepEqual(resolveHistorySource({NODE_ENV:"development"}),{kind:"local"});
  assert.deepEqual(resolveHistorySource({GITHUB_REPOSITORY:"org/another",GITHUB_HISTORY_BRANCH:"archive"}),{kind:"github",repository:"org/another",branch:"archive"});
  assert.throws(()=>resolveHistorySource({GITHUB_REPOSITORY:"https://invalid"}),/Invalid history repository/);
});
test("both history APIs use shared source resolution; no fallback after remote error",()=>{
  for (const path of ["app/api/portfolio-history/route.ts","app/api/position-change/route.ts"]) {
    const source=readFileSync(path,"utf8");
    assert.match(source,/resolveHistorySource\(\)/);
    assert.match(source,/source.kind === "github"/);
  }
  const api=readFileSync("app/api/portfolio-history/route.ts","utf8");
  assert.match(api,/status: 503/);
  const page=readFileSync("app/page.tsx","utf8");
  assert.match(page,/历史资产数据读取失败/);
  assert.match(page,/快照：\$\{historyReference\}/);
});
test("remote history rejects HTTP failures and malformed responses",async()=>{
  const original=globalThis.fetch;
  const options={repository:expected.repository,branch:expected.branch};
  try {
    globalThis.fetch=async(url,init)=>{
      assert.equal(String(url),"https://raw.githubusercontent.com/ChrisZyy3/polymarket-auto-redeem-position/main/data/portfolio-history.json");
      assert.equal(init?.next?.revalidate,300);
      return Response.json({version:1,snapshots:[]});
    };
    assert.deepEqual(await readPortfolioHistoryFromRawUrl(options),{version:1,snapshots:[]});
    globalThis.fetch=async()=>new Response("",{status:503});
    await assert.rejects(readPortfolioHistoryFromRawUrl(options),/read failed/);
    globalThis.fetch=async()=>Response.json({version:1});
    await assert.rejects(readPortfolioHistoryFromRawUrl(options),/Invalid GitHub portfolio history/);
  } finally { globalThis.fetch=original; }
});

test("Cloudflare history API reads are validated and redirects fail closed", async () => {
  const address="0x1111111111111111111111111111111111111111";
  const portfolio={version:1,snapshots:[{address,recordedAt:"2026-11-30T00:00:00.000Z",totalBalance:100,positionsValue:90,availableBalance:10,positionCount:1}]};
  const daily={version:1,date:"2026-11-30",wallets:[{address,recordedAt:"2026-11-30T00:00:00.000Z",positions:[{tokenId:"1",price:.9,size:100,value:90}]}]};
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async(url,init)=>{
      assert.equal(init?.redirect,"manual");
      assert.match(String(url),/polymarket-wallet-monitor.*history/);
      return Response.json(String(url).includes("/portfolio")?portfolio:daily);
    };
    assert.deepEqual(await readPortfolioHistoryFromCloudflare(address),portfolio);
    assert.deepEqual(await readDailyPositionHistoryFromCloudflare("2026-11-30"),daily);
    globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:"https://example.com"}});
    await assert.rejects(readPortfolioHistoryFromCloudflare(address),/redirect refused/);
    globalThis.fetch=async()=>Response.json({version:1,snapshots:[{address}]});
    await assert.rejects(readPortfolioHistoryFromCloudflare(address),/Invalid Cloudflare portfolio history/);
    globalThis.fetch=async()=>new Response("",{status:404});
    assert.equal(await readDailyPositionHistoryFromCloudflare("2026-11-30"),null);
  } finally { globalThis.fetch=original; }
});
