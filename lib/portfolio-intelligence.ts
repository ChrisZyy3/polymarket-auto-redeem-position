import type { EnrichedPosition } from "./types";
import type { ClobOrder } from "./browser-clob";
import type {publicApiHealth} from "./public-api-reader";

export type Exposure = { key: string; label: string; value: number };
export type PortfolioSummary = {
  totalPositions: number; visiblePositions: number; totalValue: number | null;
  totalBalance: number | null; availableBalance: number | null;
  balanceStatus: "ok" | "unavailable"; avgHoldApr: number | null; avgCostApr: number | null;
  activeValue: number | null; aprKnownValue: number; costAprKnownValue: number;
  conditionalRemainingProfit: number | null; eventExposures: Exposure[]; marketExposures: Exposure[];
};
export type PortfolioResponse = {fetchedAt:string;completedAt?:string;freshness?:{positionsReadCompletedAt:string;rewardKnownMarkets:number;rewardTotalMarkets:number;rewardOldestObservedAt:string|null;rewardCacheHits:number};apiHealth?:ReturnType<typeof publicApiHealth>;summary:PortfolioSummary;positions:EnrichedPosition[]};
const validValue = (n:unknown): n is number => typeof n==="number" && Number.isFinite(n) && n>=0;
const validRate = (n:unknown): n is number => typeof n==="number" && Number.isFinite(n);
function sumOrNull(values:(number|null)[]):number|null {
  return values.every(validValue) ? (values as number[]).reduce((a,b)=>a+b,0) : null;
}
function exposures(positions:EnrichedPosition[],event:boolean):Exposure[] {
  return mergeExposures(positions.filter(p=>validValue(p.currentValue)).map(p=>({
    key:event?(p.eventSlug||p.conditionId||p.asset):(p.conditionId||p.asset),
    label:event?(p.eventSlug||p.title):p.title,value:p.currentValue
  })));
}
export function mergeExposures(rows:Exposure[]):Exposure[] {
  const map=new Map<string,Exposure>();
  for(const item of rows) {
    const previous=map.get(item.key);
    map.set(item.key,{...item,value:(previous?.value??0)+item.value});
  }
  return [...map.values()].sort((a,b)=>b.value-a.value);
}
export function summarizePortfolio(positions:EnrichedPosition[],cash:number|null,visibleCount:number):PortfolioSummary {
  const active=positions.filter(p=>!p.redeemable);
  const totalValue=sumOrNull(positions.map(p=>p.currentValue));
  const activeValue=sumOrNull(active.map(p=>p.currentValue));
  const weighted=(field:"holdApr"|"costApr")=>{
    const known=active.filter(p=>validValue(p.currentValue)&&validRate(p[field]));
    const value=known.reduce((s,p)=>s+p.currentValue,0);
    return {value,rate:value>0?known.reduce((s,p)=>s+p.currentValue*p[field]!,0)/value:null};
  };
  const hold=weighted("holdApr"),cost=weighted("costApr");
  return {
    totalPositions:positions.length,visiblePositions:visibleCount,totalValue,
    availableBalance:cash,totalBalance:totalValue!==null&&cash!==null?totalValue+cash:null,
    balanceStatus:cash===null?"unavailable":"ok",
    activeValue,aprKnownValue:hold.value,costAprKnownValue:cost.value,
    avgHoldApr:hold.rate,avgCostApr:cost.rate,
    conditionalRemainingProfit:sumOrNull(active.map(p=>p.expectedProfit)),
    eventExposures:exposures(active,true),marketExposures:exposures(positions,false)
  };
}
export function aggregatePortfolios(summaries:PortfolioSummary[]):PortfolioSummary {
  if(!summaries.length)throw Error("No accounts");
  const sum=(pick:(s:PortfolioSummary)=>number)=>summaries.reduce((a,s)=>a+pick(s),0);
  const total=(pick:(s:PortfolioSummary)=>number|null)=>sumOrNull(summaries.map(pick));
  const known=sum(s=>s.aprKnownValue),costKnown=sum(s=>s.costAprKnownValue);
  const cash=total(s=>s.availableBalance),totalValue=total(s=>s.totalValue);
  return {
    totalPositions:sum(s=>s.totalPositions),visiblePositions:sum(s=>s.visiblePositions),
    totalValue,availableBalance:cash,totalBalance:cash!==null&&totalValue!==null?cash+totalValue:null,
    balanceStatus:cash===null?"unavailable":"ok",activeValue:total(s=>s.activeValue),
    aprKnownValue:known,costAprKnownValue:costKnown,
    avgHoldApr:known>0?sum(s=>(s.avgHoldApr??0)*s.aprKnownValue)/known:null,
    avgCostApr:costKnown>0?sum(s=>(s.avgCostApr??0)*s.costAprKnownValue)/costKnown:null,
    conditionalRemainingProfit:total(s=>s.conditionalRemainingProfit),
    eventExposures:mergeExposures(summaries.flatMap(s=>s.eventExposures)),
    marketExposures:mergeExposures(summaries.flatMap(s=>s.marketExposures))
  };
}
export type PositionFilter="all"|"lowApr"|"soon"|"loss"|"redeemable"|"unknown";
export function filterPortfolioPositions(positions:EnrichedPosition[],search:string,filter:PositionFilter,threshold:number):EnrichedPosition[] {
  const term=search.trim().toLowerCase();
  return positions.filter(p=>{
    if(term && ![p.title,p.outcome,p.eventSlug,p.slug,p.asset,p.proxyWallet].some(s=>typeof s==="string"&&s.toLowerCase().includes(term)))return false;
    switch(filter){
      case "lowApr":return !p.redeemable&&validRate(p.holdApr)&&p.holdApr*100<=threshold;
      case "soon":return !p.redeemable&&validRate(p.daysToSettle)&&p.daysToSettle>0&&p.daysToSettle<=7;
      case "loss":return !p.redeemable&&validRate(p.cashPnl)&&p.cashPnl<0;
      case "redeemable":return p.redeemable;
      case "unknown":return !p.redeemable&&(p.holdingRewardEligible===null||!validRate(p.holdApr)||!validRate(p.daysToSettle)||p.daysToSettle<=0);
      default:return true;
    }
  });
}
/** Value-weighted coverage of DISPLAYED active positions only. Not a funding/safety check. */
export function sellCoverage(positions:EnrichedPosition[],orders:ClobOrder[]|null,verified:boolean,wallet:string):number|null {
  if(!verified||!orders||!wallet)return null;
  if(orders.some(o=>o.maker_address.toLowerCase()!==wallet.toLowerCase()||o.status.toUpperCase()!=="LIVE"))return null;
  const active=positions.filter(p=>!p.redeemable);
  if(active.some(p=>p.proxyWallet.toLowerCase()!==wallet.toLowerCase()||!validValue(p.currentValue)||!validValue(p.size)||p.size<=0))return null;
  const total=active.reduce((s,p)=>s+p.currentValue,0);
  if(total<=0)return null;
  const reserved=new Map<string,number>();
  for(const o of orders.filter(o=>o.side==="SELL")){
    const original=Number(o.original_size),matched=Number(o.size_matched);
    if(!validValue(original)||!validValue(matched)||matched>original)return null;
    const remaining=original-matched;
    reserved.set(o.asset_id,(reserved.get(o.asset_id)??0)+remaining);
  }
  return active.reduce((s,p)=>s+p.currentValue*Math.min(1,(reserved.get(p.asset)??0)/p.size),0)/total;
}
