import { config } from "./config";
import { readPublicJson, type PublicRead } from "./public-api-reader";
export type CashFlow={address:string;timestamp:number;amount:number;type:"DEPOSIT"|"WITHDRAWAL";transactionHash:string};
export type CashFlowMismatch={from:number;to:number;difference:number};
export type CashFlowReconciliation={status:"unavailable";reason?:string}|({status:"matched"}&CashFlowMismatch)|({status:"mismatch";unresolved?:CashFlowMismatch[];conservativeRange?:{from:number;to:number}}&CashFlowMismatch);
export type CashFlowCoverage={address:string;start:number;end:number;flows:CashFlow[];storage?:"durable"|"live";observedAt?:number;reconciliation?:CashFlowReconciliation};
type Reader=(url:URL)=>Promise<PublicRead<unknown>>;
const WALLET=/^0x[0-9a-f]{40}$/i,HASH=/^0x[0-9a-f]{64}$/i;
const PAGE=300,MAX_PAGES=24;
const amount=(value:unknown):number|null=>{
 if(typeof value!=="number"&&typeof value!=="string"||value==="")return null;
 if(typeof value==="string"&&!/^[0-9]+(?:\.[0-9]+)?$/.test(value))return null;
 const n=Number(value);return Number.isFinite(n)&&n>0?n:null;
};
/** Use the current documented v2 cursor feed, not the retired v1 /activity.
 * TIP is a non-trade user-to-user pUSD transfer; classify IN/OUT as external
 * capital flows at wallet level. Platform rewards and rebates are not flows. */
export async function fetchCashFlowCoverage(address:string,start:number,end:number,
 read?:Reader,maxTimeMs=6000):Promise<CashFlowCoverage>{
 address=address.toLowerCase();
 if(!WALLET.test(address)||!Number.isFinite(start)||!Number.isFinite(end)||start<1000||end<start)throw Error("Invalid cash flow window");
 const lower=Math.floor(start/1000),upper=Math.ceil(end/1000),flows:CashFlow[]=[],seen=new Set<string>(),cursors=new Set<string>(),deadline=Date.now()+Math.min(15000,Math.max(1,maxTimeMs));
 let last=lower,cursor:string|null=null;
 for(let page=0;page<MAX_PAGES;page++){
  const remaining=deadline-Date.now();if(remaining<=0)throw Error("Cash flow deadline");
  const url=new URL("/v2/activity",config.polymarketDataApiBaseUrl);
  url.search=new URLSearchParams({user:address,type:"DEPOSIT,WITHDRAWAL,TIP",exclude_deposits_withdrawals:"false",
    start:String(lower),end:String(upper),sort_by:"TIMESTAMP",sort_direction:"ASC",limit:String(PAGE)}).toString();
  if(cursor)url.searchParams.set("cursor",cursor);
  const result=await (read?read(url):readPublicJson("cash-flow",url,{timeoutMs:remaining}));
  if(Date.now()>deadline)throw Error("Cash flow deadline");
  if(result.source!=="network"&&result.source!=="shared")throw Error("Stale cash flow page");
  const envelope=result.data as {data?:unknown;pagination?:{has_more?:unknown;next_cursor?:unknown}}|null;
  if(!envelope||!Array.isArray(envelope.data)||envelope.data.length>PAGE||
     !envelope.pagination||typeof envelope.pagination.has_more!=="boolean")
    throw Error("Invalid cash flow envelope");
  for(const row of envelope.data){
   const type=row?.type==="TIP"?(row.side==="IN"?"DEPOSIT":row.side==="OUT"?"WITHDRAWAL":null):row?.type;
   const n=amount(row?.type==="TIP"?row.size:row?.usdc_size);
   if(!row||typeof row!=="object"||(row.proxy_wallet!=null&&String(row.proxy_wallet).toLowerCase()!==address)||
     (type!=="DEPOSIT"&&type!=="WITHDRAWAL")||!Number.isSafeInteger(Number(row.timestamp))||row.timestamp==null||
     Number(row.timestamp)<lower||Number(row.timestamp)>upper||Number(row.timestamp)<last||n===null||
     typeof row.transaction_hash!=="string"||!HASH.test(row.transaction_hash))
     throw Error("Unverified cash flow row");
   last=Number(row.timestamp);
   const f:CashFlow={address,timestamp:last*1000,amount:n,type,transactionHash:row.transaction_hash.toLowerCase()};
   const key=[f.timestamp,f.type,f.transactionHash,f.amount].join(":");
   if(seen.has(key))throw Error("Ambiguous duplicate cash flow");
   seen.add(key);flows.push(f);
  }
  const next=envelope.pagination.next_cursor;
  if(envelope.pagination.has_more===false&&next===null)return {address,start,end,flows};
  if(envelope.pagination.has_more!==true||typeof next!=="string"||!next||cursors.has(next)||!envelope.data.length)
   throw Error("Incomplete cash flow cursor");
  cursors.add(next);cursor=next;
 }
 throw Error("Cash flow pagination incomplete");
}
// Only successful results; same snapshot range coalesced in the warm process.
// Short TTL allows late provider indexing to be corrected.
const cache=new Map<string,{value:CashFlowCoverage;expires:number}>(),inflight=new Map<string,Promise<CashFlowCoverage>>();
export async function readCashFlowCoverage(address:string,start:number,end:number,maxTimeMs=6000):Promise<CashFlowCoverage>{
 const key=address.toLowerCase()+":"+start+":"+end,now=Date.now(),hit=cache.get(key);
 if(hit&&hit.expires>now)return hit.value;
 const pending=inflight.get(key);if(pending)return pending;
 const run=fetchCashFlowCoverage(address,start,end,undefined,maxTimeMs).then(value=>{
  for(const [k,v] of cache)if(v.expires<=Date.now())cache.delete(k);
  while(cache.size>=48)cache.delete(cache.keys().next().value!);
  cache.set(key,{value,expires:Date.now()+300000});return value;
 });
 inflight.set(key,run);try{return await run;}finally{inflight.delete(key);}
}
