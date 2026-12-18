const ROOT="https://gamma-api.polymarket.com";
// Manually verified 2026-12-18: https://docs.polymarket.com/concepts/positions-tokens#holding-rewards
// Variable; this is configured, not a live API observation.
export const HOLDING_REWARD_APR=0.05;
function flag(obj) {
  if (!obj || typeof obj!=="object") return null;
  return obj.holdingRewardsEnabled===true?true:obj.holdingRewardsEnabled===false?false:null;
}
export function rewardEligibility(payload,conditionId) {
  const rows=Array.isArray(payload)?payload:[payload];
  const markets=rows.flatMap(e=>Array.isArray(e?.markets)?e.markets:[]);
  const matched=conditionId?markets.find(m=>String(m?.conditionId||"").toLowerCase()===String(conditionId).toLowerCase()):null;
  if(matched)return flag(matched);
  if(conditionId && markets.length)return null;
  const flags=rows.map(flag).filter(x=>x!==null);
  return flags.includes(true)?true:flags.includes(false)?false:null;
}
export async function holdingRewardForSlug(slug,fetcher=fetch,annualRate=HOLDING_REWARD_APR,conditionId=null) {
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||"")))return {eligible:null,apr:0};
  try{
    const r=await fetcher(ROOT+"/events/slug/"+encodeURIComponent(slug),{
      headers:{accept:"application/json"},signal:AbortSignal.timeout(7500)
    });
    if(!r.ok)return {eligible:null,apr:0};
    const eligible=rewardEligibility(await r.json(),conditionId);
    return {eligible,apr:eligible===true?annualRate:0};
  }catch{return {eligible:null,apr:0};}
}
export const rewardPositionKey=p=>JSON.stringify([p?.eventSlug??"",String(p?.conditionId??"").toLowerCase()]);
export async function rewardMapForPositions(positions,fetcher=fetch,annualRate=HOLDING_REWARD_APR) {
  const slugs=[...new Set((positions||[]).map(p=>p.eventSlug).filter(Boolean))];
  const payloads=new Map(await Promise.all(slugs.map(async slug=>{
    if(!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug)))return [slug,null];
    try{
      const r=await fetcher(ROOT+"/events/slug/"+encodeURIComponent(slug),{
        headers:{accept:"application/json"},signal:AbortSignal.timeout(7500)
      });
      return [slug,r.ok?await r.json():null];
    }catch{return [slug,null];}
  })));
  return new Map((positions||[]).map(p=>{
    const eligible=rewardEligibility(payloads.get(p.eventSlug),p.conditionId);
    return [rewardPositionKey(p),{eligible,apr:eligible===true?annualRate:0}];
  }));
}
