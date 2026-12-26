import assert from "node:assert/strict";
import { fullSnapshotDue,marketScanDue,eventHealth,eventHealthSummary,closedNeedsConfirmation,activitySuccessPatch } from "./event-schedule.mjs";
import { readHeldMarkets } from "./market-observer.mjs";
import { validDailySnapshots,summarizeWalletPositions } from "./asset-digest.mjs";
import { poll,activityKey } from "./monitor.mjs";
import { healthTransition } from "./monitor-health.mjs";
const now=Date.parse("2026-11-30T00:00:00Z")/1000, wallet="0x"+"1".repeat(40),
  condition="0x"+"a".repeat(64), token="123", token2="456";
const p={asset:token,conditionId:condition,size:100,curPrice:.98,avgPrice:.9,initialValue:90,currentValue:98,
  redeemable:false,title:"fixture",outcome:"Yes",eventSlug:"fixture",endDate:"2026-12-31"};
const snap=summarizeWalletPositions([p],now);
const baseline={eventHoldings:[p],lastSuccessAt:now,dailySnapshot:snap,lastActivitySuccessAt:now,
  eventBaselineAt:now,marketLastSuccessAt:now,eventActivitySuccesses:3};
assert.equal(fullSnapshotDue(baseline,now+300),null);
assert.equal(fullSnapshotDue(baseline,now+300,{historyPending:true}),"history_catchup");
assert.equal(fullSnapshotDue(baseline,now+30,{historyPending:true}),null);
assert.equal(fullSnapshotDue(baseline,now+3600),null);
assert.equal(fullSnapshotDue(baseline,now+3600,{dailyPending:true}),"daily_catchup");
assert.equal(fullSnapshotDue(baseline,now+86400),"daily");
assert.equal(fullSnapshotDue(baseline,now+300,{newActivity:true}),"activity");
assert.equal(fullSnapshotDue({...baseline,positionRefreshNeededAt:now,positionRefreshNotBefore:now+300},now+1),null);
assert.equal(fullSnapshotDue({...baseline,positionRefreshNeededAt:now,positionRefreshNotBefore:now+300},now+300),"reconcile");
assert.equal(marketScanDue({...baseline,marketLastAttemptAt:now},now+899),false);
assert.equal(marketScanDue({...baseline,marketLastAttemptAt:now},now+900),true);
assert.equal(marketScanDue({...baseline,positionRefreshNeededAt:now},now+900),false);
assert.deepEqual(eventHealth({...baseline,lastActivitySuccessAt:now+3600,marketLastSuccessAt:now+3600},now+3600),{activity:true,position:true,market:true});
assert.equal(eventHealth(baseline,now+86400+1800).position,false);
assert.equal(eventHealth({...baseline,eventActivityFailures:1},now+300).activity,true);
assert.equal(eventHealth({...baseline,eventActivityFailures:3},now+300).activity,false);
assert.equal(eventHealth({...baseline,lastActivitySuccessAt:now},now+1201).activity,false);
assert.equal(eventHealth({...baseline,positionRefreshNeededAt:now},now+1201).position,false);
assert.equal(eventHealthSummary([{ok:true,initialized:true,eventHealth:{activity:true,position:true,market:false}}]).ok,false);
assert.equal(closedNeedsConfirmation([token],[],now,now+1),true);
assert.equal(closedNeedsConfirmation([token],[token],now,now+3599),false);
assert.equal(closedNeedsConfirmation([token],[token],now,now+3600),true);
assert.equal(validDailySnapshots([{snapshot:snap,lastSuccessAt:now}],now+300,1200,true),true);
assert.equal(validDailySnapshots([{snapshot:snap,lastSuccessAt:now,positionRefreshNeededAt:now+1}],now+300,1200,true),false);
assert.equal(validDailySnapshots([{snapshot:snap,lastSuccessAt:now}],now+86400,90000,true),false);
const market=(closed=false,prices=["0.91","0.09"])=>({conditionId:condition,closed,clobTokenIds:JSON.stringify([token,token2]),outcomePrices:JSON.stringify(prices)});
let queryCount=0;
const read=await readHeldMarkets([p],async (input,init)=>{queryCount++;assert.equal(init.redirect,"manual");const u=new URL(input);assert.equal(u.searchParams.get("condition_ids"),condition);assert.equal(u.searchParams.get("closed"),"false");return Response.json([market()]);});
assert.equal(queryCount,1);assert.equal(read.positions[0].curPrice,.91);assert.equal(read.positions[0].size,100);
assert.equal(read.positions[0].currentValue,91);assert.equal(p.curPrice,.98);
const closed=await readHeldMarkets([p],async input=>Response.json(new URL(input).searchParams.get("closed")==="true"?[market(true)]:[]));
assert.deepEqual(closed.closed,[token]);assert.equal(closed.positions.length,0);
await assert.rejects(readHeldMarkets([p],async()=>Response.json([])),/Incomplete market coverage/);
await assert.rejects(readHeldMarkets([p],async()=>new Response(null,{status:302,headers:{location:"https://example.com"}})),/Gamma HTTP 302/);
await assert.rejects(readHeldMarkets([p],async()=>Response.json([market(false,["", "1"])])),/Unverified market outcome prices/);
await assert.rejects(readHeldMarkets([{...p,asset:"777"}],async()=>Response.json([market()])),/Held token not found/);
const split=healthTransition(null,[{wallet,initialized:true,lastSuccessAt:now,eventActivitySuccesses:3,eventHealth:{activity:true,position:true,market:true}}],now+3600);
assert.equal(split.event,null);
const splitBad=[{wallet,initialized:true,eventActivitySuccesses:3,eventHealth:{activity:true,position:false,market:true}}];
const splitPending=healthTransition(split.state,splitBad,now+3900);
assert.equal(splitPending.event,null);
assert.equal(healthTransition(splitPending.state,splitBad,now+7499).event,null);
assert.equal(healthTransition(splitPending.state,splitBad,now+7500).event,"warning");

// End-to-end monitor using in-memory Durable Objects and controlled upstream
// responses. No wallet credentials, live provider requests, or real pushes.
const db=new Map(), storage={get:async k=>structuredClone(db.get(k)),put:async(k,v)=>db.set(k,structuredClone(v))};
let gate=true,activity=[],positions=[],counts={activity:0,positions:0,gamma:0,push:0},limit=false;
const env={WALLET_ADDRESS:wallet,PUSH_URL:"https://1234.push.ft07.com/send/test.send",DATA_API_PRIMARY:"v2",
  POSITION_READER_TOKEN:"a".repeat(64),MIN_ACTIVITY_ALERT_USD:"100",LOW_APR_ALERT_ENABLED:"false",
  MONITOR:{idFromName:n=>n,get:()=>({fetch:async(url)=>Response.json(url.endsWith("/position-circuit-check")?{allowed:gate,reason:"backoff"}:{ok:true})})}};
const v2pos=(size=100,redeemable=false,price=.98)=>({token_id:token,condition_id:condition,current_size:size,current_price:price,
  current_value:size*price,avg_price:.9,entry_cost_usdc:size*.9,redeemable,title:"fixture",outcome:"Yes",event_slug:"fixture",end_date:"2026-12-31"});
positions=[v2pos()];
const envelope=data=>({data,pagination:{has_more:false,next_cursor:null}});
let actFailure=false,activityLimited=false,gammaClosed=false,markPrices=["0.91","0.09"];
const fetcher=async(input,init={})=>{
  const u=new URL(input);
  if(u.hostname==="polymarket-position-dashboard.vercel.app"){counts.positions++;
    if(limit)return Response.json({code:"rate_limit"},{status:429,headers:{"retry-after":"120"}});
    return Response.json(envelope(positions),{headers:{"x-position-reader":"vercel-v1","x-position-observed-at":new Date().toISOString()}});}
  if(u.pathname==="/v2/activity"){counts.activity++;if(activityLimited)return Response.json({code:"rate_limit"},{status:429,headers:{"retry-after":"900"}});if(actFailure)throw Error("fixture unavailable");return Response.json(envelope(activity));}
  if(u.hostname==="gamma-api.polymarket.com"){counts.gamma++;return Response.json(gammaClosed?
    (u.searchParams.get("closed")==="true"?[market(true)]:[]):[market(false,markPrices)]);}
  if(u.hostname.endsWith(".push.ft07.com")){counts.push++;return Response.json({code:0});}
  if(u.hostname==="data-api.polymarket.com")return Response.json(envelope([]));
  return Response.json({result:"0x0"});
};
await poll(storage,env,fetcher,now,wallet);
assert.equal(counts.positions,1);
await poll(storage,env,fetcher,now+300,wallet);
assert.equal(counts.positions,1,"idle reads activity and Gamma, not positions");
assert.equal(counts.activity,1);
assert.equal(counts.gamma,1);
await poll(storage,env,fetcher,now+600,wallet);
assert.equal(counts.positions,1);assert.equal(counts.gamma,1);
activity=[{transaction_hash:"0xabc",type:"TRADE",token_id:token,condition_id:condition,side:"BUY",
  timestamp:now+600,size:5,usdc_size:4.9,price:.98,title:"fixture"}];
positions=[v2pos(105)];gate=false;
await poll(storage,env,fetcher,now+900,wallet);
assert.equal(counts.positions,1);
assert.ok(db.get("monitor").positionRefreshNeededAt,"small fill still persists dirty marker");
assert.equal(db.get("monitor").activityCheckpoint,now+900);
assert.equal(db.get("monitor").lastSuccessAt,now);
gate=true;await poll(storage,env,fetcher,now+1200,wallet);
assert.equal(counts.positions,2);assert.equal(db.get("monitor").positionRefreshNeededAt,null);
assert.equal(db.get("monitor").eventHoldings[0].size,105);
await poll(storage,env,fetcher,now+1500,wallet);
assert.equal(counts.positions,2,"deduped activity cannot trigger another heavy read");
actFailure=true;const checkpoint=db.get("monitor").activityCheckpoint;
await poll(storage,env,fetcher,now+1800,wallet);
assert.equal(db.get("monitor").activityCheckpoint,checkpoint);assert.equal(counts.positions,2);
actFailure=false;gammaClosed=true;
await poll(storage,env,fetcher,now+2400,wallet);
assert.equal(counts.positions,3,"closed signal requests actual wallet confirmation");
assert.equal(db.get("monitor").positions[token].status,"open","market closure alone never settles wallet");
await poll(storage,env,fetcher,now+3300,wallet);
assert.equal(counts.positions,3,"unconfirmed closed market is not hammered every 15 minutes");
positions=[v2pos(105,true,1)];await poll(storage,env,fetcher,now+6000,wallet);
assert.equal(db.get("monitor").positions[token].status,"redeemable");
assert.equal(counts.positions,4);
assert.equal(db.get("monitor").eventHoldings.length,0);
// Verify a true daily refresh occurs even without activities, and stops after
// a completed report; price/quantity state must remain separate.
const beforeDaily=counts.positions;
await poll(storage,env,fetcher,now+86400,wallet,{dailyPending:true});
assert.equal(counts.positions,beforeDaily+1);
await poll(storage,env,fetcher,now+86400+300,wallet,{dailyPending:false});
await poll(storage,env,fetcher,now+86400+1800,wallet,{dailyPending:false});
assert.equal(counts.positions,beforeDaily+1);
activityLimited=true;
const activityCheckpoint=db.get("monitor").activityCheckpoint;
await poll(storage,env,fetcher,now+86400+2100,wallet);
assert.equal(db.get("monitor").activityCheckpoint,activityCheckpoint);
assert.ok(db.get("monitor").eventActivityNextAllowedAt>=now+86400+3000);
const attempts=counts.activity;
await poll(storage,env,fetcher,now+86400+2400,wallet);
assert.equal(counts.activity,attempts,"activity Retry-After persists across ticks");
activityLimited=false;
await poll(storage,env,fetcher,now+86400+3000,wallet);
assert.equal(db.get("monitor").eventActivityNextAllowedAt,null);
assert.equal(db.get("monitor").activityCheckpoint,now+86400+3000);
// No settlement should be sent for market-only or malformed prices.
console.log("Passed V3.1 daily/event schedule, activity checkpoint, market identity, settlement confirmation and split health");
