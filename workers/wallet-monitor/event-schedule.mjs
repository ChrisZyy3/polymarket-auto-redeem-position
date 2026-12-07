// Separate expensive wallet snapshots from activity and public market observations.
import { digestWindow } from "./asset-digest.mjs";
export const MARKET_INTERVAL=15*60, MARKET_STALE=35*60, ACTIVITY_STALE=20*60;
export const DIGEST_MAX_AGE=20*60, DIGEST_GRACE=30*60, CLOSED_RECHECK=60*60;
const finite=n=>n!==null&&n!==undefined&&n!==""&&Number.isFinite(Number(n));
const validTime=n=>finite(n)&&Number(n)>0;
const fresh=(at,now,max)=>validTime(at)&&Number(at)<=now+60&&now-Number(at)<=max;
export const eventDrivenEnabled=env=>typeof env?.POSITION_READER_TOKEN==="string"&&
  String(env?.DATA_API_PRIMARY||"v1")==="v2"&&String(env?.EVENT_DRIVEN_MONITOR_ENABLED??"true")==="true";
// 08:00 Asia/Shanghai is exactly 00:00 UTC. Before the next morning the prior
// morning remains the required snapshot, including local midnight to 08:00.
export const morningAnchor=now=>Math.floor(now/86400)*86400;
export function fullSnapshotDue(state,now,{newActivity=false,dailyPending=false,historyPending=false}={}){
  if(!state||!Array.isArray(state.eventHoldings))return "baseline";
  if(newActivity)return "activity";
  if(state.positionRefreshNeededAt && now>=Number(state.positionRefreshNotBefore||0))return "reconcile";
  if(digestWindow(now*1000)){
    if(!validTime(state.lastSuccessAt)||state.lastSuccessAt<morningAnchor(now)||
       state.dailySnapshot?.checkedAt!==state.lastSuccessAt)return "daily";
    if(historyPending&&(!validTime(state.lastSuccessAt)||now-Number(state.lastSuccessAt)>90))return "history_catchup";
    if(dailyPending&&!fresh(state.lastSuccessAt,now,DIGEST_MAX_AGE-5*60))return "daily_catchup";
  }
  return null;
}
export function marketScanDue(state,now){
  return Array.isArray(state?.eventHoldings)&&!state.positionRefreshNeededAt&&
    now>=Number(state.marketNextAllowedAt||0)&&
    (!validTime(state.marketLastAttemptAt)||now-state.marketLastAttemptAt>=MARKET_INTERVAL);
}
export function activitySuccessPatch(state,now){
  return {lastActivitySuccessAt:now,eventActivitySuccesses:
    (fresh(state?.lastActivitySuccessAt,now,ACTIVITY_STALE)?Number(state.eventActivitySuccesses||0):0)+1,
    eventActivityFailures:0,eventActivityNextAllowedAt:null};
}
export function eventHealth(state,now){
  const activity=fresh(state?.lastActivitySuccessAt,now,ACTIVITY_STALE)&&Number(state?.eventActivityFailures||0)<3;
  const required=morningAnchor(now-DIGEST_GRACE);
  const position=Array.isArray(state?.eventHoldings)&&validTime(state?.lastSuccessAt)&&
    state.lastSuccessAt>=required&&state.lastSuccessAt<=now+60&&
    state.dailySnapshot?.checkedAt===state.lastSuccessAt&&
    (!state.positionRefreshNeededAt||fresh(state.positionRefreshNeededAt,now,ACTIVITY_STALE));
  const market=Array.isArray(state?.eventHoldings)&&
    fresh(state.marketLastSuccessAt||state.eventBaselineAt,now,MARKET_STALE)&&!state.marketProcessingFailed;
  return {activity:Boolean(activity),position:Boolean(position),market:Boolean(market)};
}
export function eventHealthSummary(rows){
  const valid=Array.isArray(rows)&&rows.length>0;
  const count=key=>valid?rows.filter(r=>r.ok===true&&r.initialized===true&&r.eventHealth?.[key]===true).length:0;
  const checked=valid?rows.length:0,activity=count("activity"),position=count("position"),market=count("market");
  return {ok:checked>0&&activity===checked&&position===checked&&market===checked,checked,activity,position,market};
}
export function closedNeedsConfirmation(closed,previous,lastFullAt,now){
  return closed.some(id=>!previous?.includes(id)||!validTime(lastFullAt)||now-lastFullAt>=CLOSED_RECHECK);
}
export function cacheHoldings(positions,minimum,tracked={}){
  return positions.filter(p=>p?.asset!=null&&Number(p.size)>0&&
    Math.max(Number(p.currentValue)||0,Number(p.initialValue)||0,Number(p.grossInitialValue)||0,
      Number(p.size)*(Number(p.avgPrice)||0),Number(tracked[String(p.asset)]?.exposure)||0)>=minimum&&
    (p.redeemable!==true||(Number(p.curPrice)>0&&Number(p.curPrice)<0.999999)));
}
