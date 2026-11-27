import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fetchPortfolio,PortfolioRequestError,portfolioErrorMessage} from "../lib/dashboard-data";
import {getOrderBook,OrderBookRequestError} from "../lib/poly-yield/polymarket";
const address="0x1111111111111111111111111111111111111111";
test("portfolio reader preserves 429 and cooldown, rejects mismatched wallet",async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>new Response("rate limited",{status:429,headers:{"Retry-After":"30"}});
  await assert.rejects(fetchPortfolio(address,10),(e:unknown)=>e instanceof PortfolioRequestError&&e.status===429&&e.retryAfterMs===30000&&portfolioErrorMessage(e,false).includes("30 秒"));
  globalThis.fetch=async()=>Response.json({summary:{},fetchedAt:new Date().toISOString(),positions:[{proxyWallet:"wrong"}]});
  await assert.rejects(fetchPortfolio(address,10),/Invalid portfolio/);
 }finally{globalThis.fetch=original;}
});
test("live book must belong to the requested token and contain valid levels",async()=>{
 const original=globalThis.fetch;
 try{
  const book={asset_id:"123",bids:[{price:"0.98",size:"100"}],asks:[{price:"0.99",size:"100"}],tick_size:"0.001"};
  globalThis.fetch=async()=>Response.json({...book,asset_id:"456"});
  await assert.rejects(getOrderBook("123"),(e:unknown)=>e instanceof OrderBookRequestError&&e.kind==="invalid-response");
  globalThis.fetch=async()=>Response.json({...book,bids:[{price:"0.98",size:"bad"}]});
  await assert.rejects(getOrderBook("123"),/invalid price levels/);
  globalThis.fetch=async()=>Response.json(book);
  assert.equal((await getOrderBook("123")).bids[0].price,"0.98");
 }finally{globalThis.fetch=original;}
});
test("reviewed UX guards: cancel stale query, stop hidden quote polling and defer remaining wallets",()=>{
 const read=(p:string)=>readFileSync(p,"utf8"),page=read("app/page.tsx"),accounts=read("app/accounts/page.tsx"),maturity=read("app/components/maturity-workspace.tsx");
 assert.match(page,/queryController.current\?\.abort\(\)/);assert.match(page,/setLoadedPortfolioAddress\(null\)/);
 assert.match(page,/onChange=\{\(e\) => editAddress\(e.target.value\)\}/);
 assert.match(page,/if \(!positionsExpanded\|\|!expandedPositionKey\) return/);
 assert.match(accounts,/list.addresses.slice\(index\+1\)/);assert.match(maturity,/requested.slice\(index\+1\)/);
 assert.match(page,/rewardKnownMarkets<data.freshness.rewardTotalMarkets&&<p role="status"/);
 assert.match(read("app/components/collapsible-card.tsx"),/state.cardId!==cardId/);
});
