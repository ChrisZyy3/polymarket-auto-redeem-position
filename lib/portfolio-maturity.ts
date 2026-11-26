import type {Position} from "./types";
import {daysUntilSettlement} from "./apr";
const DAY=86400000;
export const MATURITY_BUCKETS=["d7","d14","d30","d60","later","past","unknown","redeemable"] as const;
export type MaturityBucket=typeof MATURITY_BUCKETS[number];
export type MaturityRow={wallet:string;asset:string;conditionId:string;title:string;outcome:string;slug:string;size:number;markValue:number|null;markPrice:number|null;endDate:string|null;estimatedEndMs:number|null;redeemable:boolean};
export type MaturitySnapshot={address:string;fetchedAt:string;cash:number|null;rows:MaturityRow[]};
export type BucketValue={key:MaturityBucket;count:number;markValue:number|null};
export type MaturitySummary={count:number;totalMark:number|null;cash:number|null;cashShare:number|null;totalAssets:number|null;due7:number|null;due14:number|null;due30:number|null;redeemableMark:number|null;buckets:BucketValue[]};
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const nonnegative=(v:unknown):v is number=>finite(v)&&v>=0;
function sum(values:(number|null)[]):number|null{
 if(!values.every(nonnegative))return null;
 const total=(values as number[]).reduce((s,v)=>s+v,0);
 return finite(total)?total:null;
}
/** Same date-only ET end-of-day estimate as dashboard APR. Never a payout deadline.
 * Reject invalid calendar dates rather than Date's automatic rollover.
 */
export function estimatedMaturity(endDate:string|null):number|null{
 if(typeof endDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(endDate))return null;
 const parsed=Date.parse(endDate+"T00:00:00.000Z");
 if(!finite(parsed)||new Date(parsed).toISOString().slice(0,10)!==endDate)return null;
 const estimate=daysUntilSettlement(endDate,new Date(0))*DAY;
 return finite(estimate)?Math.round(estimate):null;
}
export function makeMaturitySnapshot(address:string,positions:Position[],cash:number|null,fetchedAt=new Date().toISOString()):MaturitySnapshot{
 if(!/^0x[0-9a-f]{40}$/i.test(address)||!finite(Date.parse(fetchedAt)))throw Error("Invalid maturity snapshot");
 const wallet=address.toLowerCase(),seen=new Set<string>();
 const rows:MaturityRow[]=[];
 for(const p of positions){
  if(typeof p.proxyWallet!=="string"||p.proxyWallet.toLowerCase()!==wallet||typeof p.asset!=="string"||!p.asset||seen.has(p.asset)||!nonnegative(p.size)||typeof p.redeemable!=="boolean")throw Error("Invalid or duplicate wallet position");
  seen.add(p.asset);
  if(p.size===0)continue;
  rows.push({wallet,asset:p.asset,conditionId:p.conditionId||"",title:p.title||p.asset,outcome:p.outcome||"",slug:p.eventSlug||p.slug||"",size:p.size,
   markValue:nonnegative(p.currentValue)?p.currentValue:null,markPrice:nonnegative(p.curPrice)&&p.curPrice<=1?p.curPrice:null,
   endDate:typeof p.endDate==="string"?p.endDate:null,estimatedEndMs:estimatedMaturity(p.endDate),redeemable:p.redeemable});
 }
 return {address:wallet,fetchedAt,cash:nonnegative(cash)?cash:null,rows};
}
export function maturityBucket(row:MaturityRow,now:number):MaturityBucket{
 if(row.redeemable)return "redeemable";
 if(!finite(row.estimatedEndMs)||!finite(now))return "unknown";
 const days=(row.estimatedEndMs-now)/DAY;
 if(days<=0)return "past";
 if(days<=7)return "d7";
 if(days<=14)return "d14";
 if(days<=30)return "d30";
 if(days<=60)return "d60";
 return "later";
}
/** Caller must supply all requested account snapshots, or show unknown totals. */
export function summarizeMaturity(snapshots:MaturitySnapshot[],now:number):MaturitySummary|null{
 if(!snapshots.length||!finite(now)||new Set(snapshots.map(s=>s.address.toLowerCase())).size!==snapshots.length)return null;
 const rows=snapshots.flatMap(s=>s.rows);
 const buckets=MATURITY_BUCKETS.map(key=>{
  const subset=rows.filter(p=>maturityBucket(p,now)===key);
  return {key,count:subset.length,markValue:sum(subset.map(p=>p.markValue))};
 });
 const cumulative=(keys:MaturityBucket[])=>sum(buckets.filter(b=>keys.includes(b.key)).map(b=>b.markValue));
 const cash=sum(snapshots.map(s=>s.cash)),totalMark=sum(rows.map(p=>p.markValue));
 const totalAssets=cash!==null&&totalMark!==null?sum([cash,totalMark]):null;
 return {count:rows.length,totalMark,cash,totalAssets,cashShare:cash!==null&&totalAssets!==null&&totalAssets>0?cash/totalAssets:null,
  due7:cumulative(["d7"]),due14:cumulative(["d7","d14"]),due30:cumulative(["d7","d14","d30"]),
  redeemableMark:cumulative(["redeemable"]),buckets};
}
