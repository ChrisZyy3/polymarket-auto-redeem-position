import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import type {ClobOrder} from "../lib/browser-clob";
import type {EnrichedPosition} from "../lib/types";
import {analyzeOrders,filterOrderInsights} from "../lib/order-intelligence";
import {rememberVerifiedSell,readLocalOrderReceipts,matchingLocalReceipt} from "../lib/local-order-receipts";
const wallet="0x1111111111111111111111111111111111111111",other="0x2222222222222222222222222222222222222222",now=Date.parse("2026-11-26T12:00:00Z");
const sell:ClobOrder={id:"ABC",asset_id:"1",maker_address:wallet,side:"SELL",status:"LIVE",original_size:"100",size_matched:"25",price:".98",order_type:"GTD",expiration:String((now+3600000)/1000)};
const buy:ClobOrder={...sell,id:"buy",asset_id:"2",side:"BUY",original_size:"10",size_matched:"0",price:".9",order_type:"GTC",expiration:"0"};
const p={proxyWallet:wallet,asset:"1",size:100,currentValue:98,title:"Example",outcome:"YES",redeemable:false,endDate:"2026-12-01"} as EnrichedPosition;
const input={orders:[sell,buy],ordersReady:true,ordersAsOf:now,positions:[p],positionsAsOf:now,positionsWallet:wallet,wallet,now,targets:{},defaultTargetAprPercent:10,receipts:[]};
test("remaining amounts, partial fill, expiry, target floor and unreserved coverage are diagnostic only",()=>{
 const result=analyzeOrders(input);assert.equal(result.ready,true);assert.equal(result.positionReady,true);
 assert.equal(result.coverage,.75);assert.equal(result.gaps[0].shares,25);
 assert.ok(Math.abs(result.sellGross!-73.5)<1e-9);assert.equal(result.buyGross,9);
 assert.equal(result.partialCount,1);assert.equal(result.expiringCount,1);
 assert.ok(result.orders[0].issues.includes("below_floor"));assert.ok(result.orders[0].issues.includes("expiring"));
 assert.equal(result.orders[0].source,"unknown");assert.equal(filterOrderInsights(result.orders,"partial").length,1);
 assert.equal(filterOrderInsights(result.orders,"expiring").length,1);
});
test("stale or wrong-wallet data stays unknown; never assume zero or terminal status",()=>{
 assert.equal(analyzeOrders({...input,ordersAsOf:now-300001}).sellGross,null);
 assert.equal(analyzeOrders({...input,ordersReady:false}).ready,false);
 assert.equal(analyzeOrders({...input,orders:[{...sell,maker_address:other}]}).ready,false);
 assert.equal(analyzeOrders({...input,orders:[sell,{...sell,id:"abc"}]}).ready,false);
 const old=analyzeOrders({...input,positionsWallet:other});assert.equal(old.positionReady,false);assert.equal(old.coverage,null);assert.equal(old.sellGross,73.5);assert.equal(old.gaps.length,0);
 const expired=analyzeOrders({...input,orders:[{...sell,expiration:String((now-1000)/1000)}]});
 assert.ok(expired.orders[0].issues.includes("deadline_elapsed"));assert.equal(expired.orders[0].remaining,75);
 assert.ok(analyzeOrders({...input,orders:[{...sell,expiration:undefined}]}).orders[0].issues.includes("expiry_unknown"));
 assert.ok(analyzeOrders({...input,orders:[{...sell,size_matched:"100"}]}).orders[0].issues.includes("live_size_exhausted"));
 const over=analyzeOrders({...input,positions:[{...p,size:50}]});assert.equal(over.gaps[0].kind,"oversubscribed");assert.equal(over.coverage,1);
});
test("receipt provenance is exact, wallet scoped and not an external-source inference",()=>{
 const values=new Map<string,string>(),store={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
 assert.equal(rememberVerifiedSell(store,sell,12,now),true);const receipts=readLocalOrderReceipts(store,wallet);
 assert.equal(receipts.length,1);assert.equal(readLocalOrderReceipts(store,other).length,0);
 assert.equal(matchingLocalReceipt({...sell,price:".99"},receipts),null);assert.equal(matchingLocalReceipt({...sell,asset_id:"other"},receipts),null);
 const result=analyzeOrders({...input,receipts});assert.equal(result.orders[0].source,"local_verified");assert.ok(result.orders[0].issues.includes("target_changed"));
 assert.equal(result.orders[1].source,"unknown");assert.equal(filterOrderInsights(result.orders,"local").length,1);
});
test("receipt writes only after exact verified readback, with existing signature guards",()=>{
 const review=readFileSync("app/components/manual-sell-review.tsx","utf8");
 assert.equal((review.match(/client\.sign\(/g)??[]).length,1);assert.equal((review.match(/client\.post\(/g)??[]).length,1);
 assert.ok(review.indexOf("rememberVerifiedSell(localStorage,matched")>review.indexOf("if(matched && clearPending())"));
 assert.match(review,/disabled=\{!signReady\}/);
});
