import {config} from "./config";
import {readPublicJson,type PublicRead} from "./public-api-reader";
import type {PortfolioSnapshot} from "./portfolio-history";
export type WindowActivityStatus="clear"|"activity"|"unavailable";
export type WindowActivityEvidence=ReadonlyMap<string,WindowActivityStatus>;
export const valuationActivityKey=(s:PortfolioSnapshot)=>[s.address.toLowerCase(),s.recordedAt,s.captureWindow?.endedAt??""].join(":");
type Reader=(url:URL)=>Promise<PublicRead<unknown>>;
const WALLET=/^0x[0-9a-f]{40}$/i;
// Only the default activity feed plus explicit inclusion of deposits/withdrawals.
// TIP is separately checked by the existing external-capital coverage reader,
// which explicitly opts into TIP. Any returned activity is conservative evidence
// of ambiguity, not proof of a wrong dollar amount.
export async function checkValuationActivity(snapshot:PortfolioSnapshot,timeoutMs=2500,read?:Reader,now=Date.now()):Promise<WindowActivityStatus>{
 const address=snapshot.address.toLowerCase(),start=Date.parse(snapshot.captureWindow?.startedAt??""),end=Date.parse(snapshot.captureWindow?.endedAt??"");
 // Give the index time to ingest. Empty responses immediately after capture
 // are not evidence that an asynchronous valuation is safe.
 if(!WALLET.test(address)||!Number.isFinite(start)||!Number.isFinite(end)||end<start||now-end<600000)return "unavailable";
 const lower=Math.floor(start/1000),upper=Math.ceil(end/1000);
 const url=new URL("/v2/activity",config.polymarketDataApiBaseUrl);
 url.search=new URLSearchParams({user:address,exclude_deposits_withdrawals:"false",start:String(lower),end:String(upper),sort_by:"TIMESTAMP",sort_direction:"ASC",limit:"1"}).toString();
 try{
  const res=await (read?read(url):readPublicJson("cash-flow",url,{timeoutMs}));
  if(res.source!=="network"&&res.source!=="shared")return "unavailable";
  const payload=res.data as {data?:unknown;pagination?:{has_more?:unknown;next_cursor?:unknown}}|null;
  if(!payload||!Array.isArray(payload.data)||payload.data.length>1||typeof payload.pagination?.has_more!=="boolean")return "unavailable";
  if(payload.data.length===1){
   const row=payload.data[0];
   if(!row||typeof row!=="object"||typeof row.type!=="string"||!row.type||
     (row.proxy_wallet!=null&&String(row.proxy_wallet).toLowerCase()!==address)||
     !Number.isSafeInteger(Number(row.timestamp))||row.timestamp==null||Number(row.timestamp)<lower||Number(row.timestamp)>upper)return "unavailable";
   return "activity";
  }
  return payload.pagination.has_more===false&&payload.pagination.next_cursor===null?"clear":"unavailable";
 }catch{return "unavailable";}
}
const cache=new Map<string,{status:WindowActivityStatus;expires:number}>();
export async function readValuationActivity(snapshot:PortfolioSnapshot,timeoutMs:number):Promise<WindowActivityStatus>{
 const key=valuationActivityKey(snapshot),now=Date.now(),hit=cache.get(key);
 if(hit&&hit.expires>now)return hit.status;
 const status=await checkValuationActivity(snapshot,timeoutMs);
 if(status!=="unavailable"){
  for(const [k,v] of cache)if(v.expires<=Date.now())cache.delete(k);
  while(cache.size>=128)cache.delete(cache.keys().next().value!);
  cache.set(key,{status,expires:Date.now()+300000});
 }
 return status;
}
