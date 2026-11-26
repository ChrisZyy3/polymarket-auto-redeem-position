/** Official Data API v2 cumulative P&L fields. Do not reconstruct economic P&L
 * by adding potentially overlapping components, or equate balance changes to P&L.
 */
export const PNL_FIELDS=["economic_pnl","realized_pnl","unrealized_pnl","cashflow_net","deposits","withdrawals","reward_income","yield_income","maker_rebate","taker_rebate","fees_paid"] as const;
export type PnlField=typeof PNL_FIELDS[number];
export type PnlValues=Record<PnlField,number|null>;
export type NativePnlPoint=PnlValues&{timestamp:number};
export type NativePnlSeries={address:string;interval:string;fidelity:string;sourceFidelity:string|null;points:NativePnlPoint[]};
export type PnlPeriod=1|7|30;
export type NativePnlPeriod={from:number;to:number;values:PnlValues};
const number=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const record=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const fields=(fn:(field:PnlField)=>number|null)=>Object.fromEntries(PNL_FIELDS.map(key=>[key,fn(key)])) as PnlValues;
export function parseNativePnl(payload:unknown,address:string,nowMs=Date.now()):NativePnlSeries|null{
 if(!record(payload)||!Object.hasOwn(payload,"data"))throw Error("Invalid PnL envelope");
 const data=payload.data;
 if(data===null)return null;
 if(!record(data)||typeof data.proxy_wallet!=="string"||data.proxy_wallet.toLowerCase()!==address.toLowerCase()||!Array.isArray(data.points)||data.points.length>5000||data.interval!=="all"||data.fidelity!=="1d")throw Error("Invalid or mismatched PnL series");
 const seen=new Set<number>(),points:NativePnlPoint[]=[];
 for(const p of data.points){
  if(!record(p)||!number(p.timestamp)||!Number.isSafeInteger(p.timestamp)||p.timestamp<=0||p.timestamp*1000>nowMs+60000||seen.has(p.timestamp))throw Error("Invalid PnL observation timestamp");
  seen.add(p.timestamp);
  points.push({timestamp:p.timestamp,...fields(key=>number(p[key])?p[key] as number:null)});
 }
 return {address:address.toLowerCase(),interval:"all",fidelity:"1d",sourceFidelity:typeof data.source_fidelity==="string"?data.source_fidelity:null,points:points.sort((a,b)=>a.timestamp-b.timestamp)};
}
/** Keep only completed UTC daily grid observations for consistent single/multi-wallet
 * periods. The trailing intraday observation varies by account and is not a daily close.
 * Full history is fetched to avoid a rolling one-month window losing the 30d baseline;
 * only the last 40 days are sent to the browser.
 */
export function recentDailyPnl(series:NativePnlSeries,nowMs=Date.now()):NativePnlSeries{
 const today=Math.floor(nowMs/86400000)*86400;
 return {...series,points:series.points.filter(p=>p.timestamp%86400===0&&p.timestamp<=today&&p.timestamp>=today-40*86400)};
}
/** Align on exact API observation timestamps across ALL selected wallets. */
export function combineNativePnl(series:NativePnlSeries[]):NativePnlPoint[]{
 if(!series.length||new Set(series.map(s=>s.address.toLowerCase())).size!==series.length)return [];
 const maps=series.map(s=>new Map(s.points.map(p=>[p.timestamp,p])));
 return series[0].points.filter(p=>maps.every(m=>m.has(p.timestamp))).map(p=>{
  const points=maps.map(m=>m.get(p.timestamp)!);
  return {timestamp:p.timestamp,...fields(key=>{
    const values=points.map(point=>point[key]);
    if(!values.every(number))return null;
    const sum=(values as number[]).reduce((a,b)=>a+b,0);
    return number(sum)?sum:null;
  })};
 }).sort((a,b)=>a.timestamp-b.timestamp);
}
/** Exact 24h, 7d or 30d grid difference. Missing baseline => unavailable;
 * never select a nearby snapshot and call it the requested period.
 */
export function nativePnlPeriod(points:NativePnlPoint[],days:PnlPeriod):NativePnlPeriod|null{
 const latest=points.at(-1);
 if(!latest)return null;
 const previous=points.find(p=>p.timestamp===latest.timestamp-days*86400);
 if(!previous)return null;
 return {from:previous.timestamp,to:latest.timestamp,values:fields(key=>{
  const a=previous[key],b=latest[key];
  if(!number(a)||!number(b))return null;
  const delta=b-a;return number(delta)?delta:null;
 })};
}
