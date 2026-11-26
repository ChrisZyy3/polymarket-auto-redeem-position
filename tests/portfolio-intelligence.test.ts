import test from "node:test";
import assert from "node:assert/strict";
import {conditionalRoi,conditionalApr,conditionalApy,priceForApr,priceForApy,conditionalRemainingProfit} from "../lib/yield-math";
import {summarizePortfolio,aggregatePortfolios,filterPortfolioPositions,sellCoverage} from "../lib/portfolio-intelligence";
import type {EnrichedPosition} from "../lib/types";
import type {ClobOrder} from "../lib/browser-clob";
const a="0x1111111111111111111111111111111111111111",b="0x2222222222222222222222222222222222222222";
const p=(overrides:Partial<EnrichedPosition>={}):EnrichedPosition=>({proxyWallet:a,asset:"123",conditionId:"m",eventSlug:"event",title:"Example",slug:"market",outcome:"Yes",currentValue:90,size:100,curPrice:.9,holdApr:.12,costApr:.2,daysToSettle:5,expectedProfit:10,cashPnl:-1,redeemable:false,...overrides} as EnrichedPosition);
test("conditional math shares one decimal convention, explicit APY and APR inverses",()=>{
 assert.ok(Math.abs(conditionalRoi(.99)!-1/99)<1e-12);
 assert.ok(Math.abs(conditionalApr(.99,30)!-365/2970)<1e-12);
 assert.ok(Math.abs(priceForApr(conditionalApr(.99,30)!,30)!-.99)<1e-12);
 assert.ok(Math.abs(priceForApy(conditionalApy(.99,30)!,30)!-.99)<1e-12);
 assert.ok(Math.abs(conditionalRemainingProfit(100,.99)!-1)<1e-12);
 assert.equal(conditionalRoi(0),null);assert.equal(conditionalApr(1,30),0);
 assert.equal(conditionalApr(.99,0),null);assert.equal(conditionalApy(.99,NaN),null);
});
test("all positions affect assets, known APR weights only known values, and accounts sum by event",()=>{
 const first=summarizePortfolio([p(),p({asset:"dust",currentValue:.5,holdApr:null,expectedProfit:.1})],10,1);
 assert.equal(first.totalBalance,100.5);assert.ok(Math.abs(first.avgHoldApr!-.12)<1e-12);assert.equal(first.aprKnownValue,90);assert.equal(first.visiblePositions,1);
 const second=summarizePortfolio([p({proxyWallet:b,currentValue:30,holdApr:.24})],20,1);
 const combined=aggregatePortfolios([first,second]);assert.equal(combined.totalBalance,150.5);
 assert.ok(Math.abs(combined.avgHoldApr!-.15)<1e-12);assert.equal(combined.eventExposures[0].value,120.5);
 assert.equal(aggregatePortfolios([first,{...second,availableBalance:null,totalBalance:null}]).totalBalance,null);
 assert.equal(summarizePortfolio([p({currentValue:NaN})],1,0).totalValue,null);
});
test("filters are independent of accounting; coverage is weighted, wallet-scoped and unknown if unverified",()=>{
 const rows=[p(),p({asset:"456",title:"Other",holdApr:.03,currentValue:10,cashPnl:2,daysToSettle:15})];
 assert.deepEqual(filterPortfolioPositions(rows,"other","lowApr",10).map(p=>p.asset),["456"]);
 assert.equal(filterPortfolioPositions(rows,"","soon",10).length,1);
 assert.equal(filterPortfolioPositions(rows,"","loss",10).length,1);
 const order={id:"x",asset_id:"123",maker_address:a,side:"SELL",status:"LIVE",price:".99",original_size:"60",size_matched:"10"} as ClobOrder;
 assert.equal(sellCoverage(rows,[order],true,a),.45);
 assert.equal(sellCoverage(rows,[],true,a),0);
 assert.equal(sellCoverage(rows,[],false,a),null);
 assert.equal(sellCoverage(rows,[{...order,maker_address:b}],true,a),null);
});
