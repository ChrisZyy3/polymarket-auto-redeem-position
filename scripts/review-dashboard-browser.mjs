// Real Chromium UI regression against local production build; synthetic wallets only.
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.REVIEW_PLAYWRIGHT_MODULE).href);
const base="http://127.0.0.1:3100";
const A="0x1111111111111111111111111111111111111111",B="0x2222222222222222222222222222222222222222",C="0x3333333333333333333333333333333333333333";
const title="Fixture market A: a deliberately long question about a hypothetical event that will not take place during the next thirty calendar days";
const position=(wallet)=>({proxyWallet:wallet,asset:wallet===A?"123":"456",conditionId:"0x"+"a".repeat(64),size:100,avgPrice:.9,initialValue:90,currentValue:95,cashPnl:5,percentPnl:5.55,totalBought:100,realizedPnl:0,percentRealizedPnl:0,curPrice:.95,redeemable:false,mergeable:false,title:wallet===A?title:"Fixture market B",slug:"fixture",icon:"",eventSlug:"fixture",outcome:"No",outcomeIndex:1,oppositeOutcome:"Yes",oppositeAsset:"789",endDate:new Date(Date.now()+5*86400000).toISOString().slice(0,10),negativeRisk:false,holdRoi:1/.95-1,costRoi:1/.9-1,holdApr:.12,markApr:.12,holdingRewardApr:0,holdingRewardEligible:null,costApr:.2,daysToSettle:5,status:"good",expectedProfit:5,markApy:.13});
const portfolio=(wallet,unknownReward=true)=>{
 const p=position(wallet),stamp=new Date().toISOString(),cash=wallet===A?5:15;
 p.holdingRewardEligible=unknownReward?null:false;
 return {fetchedAt:stamp,completedAt:stamp,freshness:{positionsReadCompletedAt:stamp,rewardKnownMarkets:unknownReward?0:1,rewardTotalMarkets:1,rewardOldestObservedAt:unknownReward?null:stamp,rewardCacheHits:0},
 summary:{totalPositions:1,visiblePositions:1,totalValue:95,totalBalance:95+cash,availableBalance:cash,balanceStatus:"ok",avgHoldApr:.12,avgCostApr:.2,activeValue:95,aprKnownValue:95,costAprKnownValue:95,conditionalRemainingProfit:5,eventExposures:[{key:"fixture",label:"fixture",value:95}],marketExposures:[{key:p.conditionId,label:p.title,value:95}]},positions:[p]};
};
const browser=await chromium.launch({headless:true});
const wait=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,colorScheme:"light"});
  await context.addInitScript(()=>{if(!localStorage.getItem("polymarket-dashboard-language"))localStorage.setItem("polymarket-dashboard-language","zh");if(!localStorage.getItem("poly:dashboard:theme:v1"))localStorage.setItem("poly:dashboard:theme:v1","light");});
  const page=await context.newPage(),errors=[],requests=[];
  page.on("pageerror",error=>errors.push(error.message));
  let mode="single",delayA=false,unknownReward=true;
  await page.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.origin!==base)return route.abort();
   if(!u.pathname.startsWith("/api/"))return route.continue();
   assert.equal(route.request().method(),"GET","No write requests in browser review");
   const wallet=u.searchParams.get("address");
   if(u.pathname==="/api/positions"){
    requests.push(wallet);
    if((mode==="accounts"||mode==="limited")&&wallet===B)return route.fulfill({status:429,headers:{"Retry-After":"60"},json:{retryAfterMs:60000}});
    if(delayA&&wallet===A)await wait(600);
    try{return await route.fulfill({json:portfolio(wallet,unknownReward)});}catch{return;}
   }
   if(u.pathname==="/api/portfolio-accounts")return route.fulfill({json:{addresses:[A,B,C],history:null}});
   if(u.pathname==="/api/position-market-activity")return route.fulfill({json:{volume24h:59224.22,volumeObservedAt:new Date().toISOString(),bestBid:.996,bestAsk:.997,spread:.001,bookObservedAt:new Date().toISOString()}});
   if(u.pathname==="/api/portfolio-maturity"){
    const p=position(wallet),stamp=new Date().toISOString();
    return route.fulfill({json:{address:wallet,portfolio:{address:wallet,fetchedAt:stamp,cash:5,rows:[{wallet,asset:p.asset,conditionId:p.conditionId,title:p.title,outcome:p.outcome,slug:p.slug,size:p.size,markValue:p.currentValue,markPrice:p.curPrice,endDate:p.endDate,estimatedEndMs:Date.now()+5*86400000,redeemable:false}]},pnl:null,issues:["pnl_unavailable"]}});
   }
   return route.fulfill({status:503,json:{error:"fixture unavailable"}});
  });
  async function kpis(value){await page.waitForFunction(v=>document.querySelector(".ui-kpi-grid .ui-kpi-value")?.textContent===v,value);}
  async function layout(columns,primaryHierarchy=true){
   const metrics=await page.evaluate(()=>{
    const grid=document.querySelector(".ui-kpi-grid"),main=document.querySelector("main");
    return {columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length,fonts:[...grid.querySelectorAll(".ui-kpi-value")].map(x=>getComputedStyle(x).fontSize),width:innerWidth,mainWidth:main.getBoundingClientRect().width,docWidth:document.documentElement.scrollWidth};
   });
   assert.equal(metrics.columns,columns);
   const sizes=metrics.fonts.map(parseFloat);
   if(primaryHierarchy){
    assert.equal(sizes[0],sizes[3]);
    assert.equal(sizes[1],sizes[2]);
    assert.ok(sizes[0]>sizes[1],JSON.stringify(metrics));
   }else assert.equal(new Set(metrics.fonts).size,1);
   assert.ok(metrics.docWidth<=metrics.width+1&&metrics.mainWidth<=metrics.width+1,JSON.stringify(metrics));
  }
  await page.goto(base+"/?address="+A+"&holdAprThreshold=12");
  await kpis("$100.00");
  assert.deepEqual(await page.locator(".ui-kpi-grid .ui-kpi-value").allTextContents(),["$100.00","$5.00","$95.00","12.0%"]);
  await layout(viewport.width>=768?4:2);
  const settings=page.locator(".ui-setting-details");
  assert.equal(await settings.getAttribute("open"),null);
  await settings.locator("summary").click();
  await settings.getByText(/Cloudflare 独立阈值为 10%/).waitFor();
  await settings.locator("summary").click();
  const headers=await page.locator(".ui-positions-table thead th").allTextContents();
  assert.deepEqual(headers.slice(-2).map(s=>s.trim()),["24h 成交量","买卖价差"]);
  const volume=page.locator('td[data-column="volume24h"]').first(),spread=page.locator('td[data-column="spread"]').first();
  await volume.getByText("$59,224.22",{exact:true}).waitFor();
  await spread.getByText("0.10¢",{exact:true}).waitFor();
  const tableViewport=page.locator("#positions-table-content");
  await tableViewport.evaluate(element=>{element.scrollLeft=element.scrollWidth;});
  const geometry=await page.evaluate(()=>{
   const viewport=document.querySelector("#positions-table-content").getBoundingClientRect();
   const sticky=document.querySelector('tbody td[data-column="title"]').getBoundingClientRect();
   const volume=document.querySelector('tbody td[data-column="volume24h"]').getBoundingClientRect();
   const spread=document.querySelector('tbody td[data-column="spread"]').getBoundingClientRect();
   return {viewport:{left:viewport.left,right:viewport.right},sticky:{right:sticky.right},volume:{left:volume.left,right:volume.right},spread:{left:spread.left,right:spread.right}};
  });
  assert.ok(geometry.volume.left>=Math.max(geometry.viewport.left,geometry.sticky.right)-1&&geometry.spread.right<=geometry.viewport.right+1,JSON.stringify(geometry));
  await page.getByText("部分奖励资格未核实，综合 APR 暂不包含未知奖励。",{exact:true}).waitFor();
  assert.equal(await page.getByText("API 健康与数据新鲜度",{exact:true}).count(),0);
  await page.getByText(/持仓读取始于/).waitFor();
  const collapse=page.getByRole("button",{name:"收起 资产概览",exact:true});
  await collapse.click();
  await page.getByRole("button",{name:"展开 资产概览",exact:true}).waitFor();
  await page.getByRole("button",{name:"深色主题",exact:true}).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
  await page.reload();await kpis("$100.00");
  await page.getByRole("button",{name:"展开 资产概览",exact:true}).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
  await page.getByRole("button",{name:"展开 资产概览",exact:true}).click();
  await layout(viewport.width>=768?4:2);
  await page.getByRole("button",{name:"浅色主题",exact:true}).click();
  const search=page.getByRole("textbox",{name:"搜索仓位",exact:true});
  await search.fill("nonexistent fixture");
  await page.getByText("没有符合筛选条件的仓位，请清除筛选。",{exact:true}).waitFor();
  await page.getByRole("button",{name:"重置",exact:true}).click();
  await page.locator(".ui-market-title").first().waitFor();
  const address=page.locator("#wallet-address");
  unknownReward=false;
  await address.fill(B);await kpis("—");
  await page.getByRole("button",{name:"查询分析",exact:true}).click();await kpis("$110.00");
  assert.equal(await page.getByText("部分奖励资格未核实，综合 APR 暂不包含未知奖励。",{exact:true}).count(),0);
  mode="limited";
  await page.getByRole("button",{name:"查询分析",exact:true}).click();
  await page.getByText(/API 请求受限.*60 秒/).waitFor();await kpis("—");
  mode="single";
  delayA=true;
  await address.fill(A);await page.getByRole("button",{name:"查询分析",exact:true}).click();
  await address.fill(B);await wait(850);await kpis("—");
  await page.getByRole("button",{name:"查询分析",exact:true}).click();await kpis("$110.00");
  mode="accounts";requests.length=0;
  await page.goto(base+"/accounts");
  await page.getByText("API 限流或冷却：已暂停剩余钱包查询，请在提示的等待时间后刷新。",{exact:true}).waitFor();
  assert.deepEqual(requests,[A,B]);await page.getByText("已暂停",{exact:true}).waitFor();
  await kpis("—");await layout(viewport.width>=768?4:2);
  await page.goto(base+"/maturity?address="+A);
  await kpis("$95.00");await layout(viewport.width>=768?4:2,false);
  assert.deepEqual(errors,[],"Unexpected browser errors");
  console.log(JSON.stringify({viewport,passed:["KPI order and typography hierarchy","responsive grid and viewport","no API health card","read timestamp","reward warning only when unknown","single wallet rate-limit warning","collapse persistence","theme persistence","search/reset","wallet switch and stale request","429 deferred wallets","maturity page","no browser errors"]}));
  await context.close();
 }
}finally{await browser.close();}
