import { config } from "./config";
import { readPublicJson, type PublicRead } from "./public-api-reader";
export type CashFlow={address:string;timestamp:number;amount:number;type:"DEPOSIT"|"WITHDRAWAL";transactionHash:string};
export type CashFlowCoverage={address:string;start:number;end:number;flows:CashFlow[]};
type Reader=(url:URL)=>Promise<PublicRead<unknown>>;
const WALLET=/^0x[0-9a-f]{40}$/i,HASH=/^0x[0-9a-f]{64}$/i;
const PAGE=500, MAX_OFFSET=5000;
/** A complete documented filtered activity window or an error. Never treat
 * malformed/truncated responses, unsupported types or HTTP errors as zero flows. */
export async function fetchCashFlowCoverage(address:string,start:number,end:number,
 read:Reader=url=>readPublicJson("cash-flow",url,{timeoutMs:6000})):Promise<CashFlowCoverage>{
 address=address.toLowerCase();
 if(!WALLET.test(address)||!Number.isFinite(start)||!Number.isFinite(end)||start<1000||end<start)throw Error("Invalid cash flow window");
 const lower=Math.floor(start/1000),upper=Math.ceil(end/1000),flows:CashFlow[]=[],seen=new Set<string>(),deadline=Date.now()+15000;
 let last=lower;
 for(let offset=0;offset<=MAX_OFFSET;offset+=PAGE){
  if(Date.now()>deadline)throw Error("Cash flow deadline");
  const url=new URL("/activity",config.polymarketDataApiBaseUrl);
  url.search=new URLSearchParams({user:address,type:"DEPOSIT,WITHDRAWAL",excludeDepositsWithdrawals:"false",
    start:String(lower),end:String(upper),sortBy:"TIMESTAMP",sortDirection:"ASC",limit:String(PAGE),offset:String(offset)}).toString();
  const result=await read(url),rows=result.data;
  if(result.source!=="network"&&result.source!=="shared")throw Error("Stale cash flow page");
  if(!Array.isArray(rows)||rows.length>PAGE)throw Error("Invalid cash flow page");
  for(const row of rows){
   if(!row||typeof row!=="object"||String(row.proxyWallet??"").toLowerCase()!==address||
     (row.type!=="DEPOSIT"&&row.type!=="WITHDRAWAL")||!Number.isSafeInteger(row.timestamp)||
     row.timestamp<lower||row.timestamp>upper||row.timestamp<last||typeof row.usdcSize!=="number"||
     !Number.isFinite(row.usdcSize)||row.usdcSize<=0||typeof row.transactionHash!=="string"||!HASH.test(row.transactionHash))
     throw Error("Unverified cash flow row");
   last=row.timestamp;
   const f:CashFlow={address,timestamp:row.timestamp*1000,amount:row.usdcSize,type:row.type,transactionHash:row.transactionHash.toLowerCase()};
   const key=[f.timestamp,f.type,f.transactionHash,f.amount].join(":");
   if(seen.has(key))throw Error("Ambiguous duplicate cash flow");
   seen.add(key);flows.push(f);
  }
  if(rows.length<PAGE)return {address,start,end,flows};
 }
 throw Error("Cash flow pagination incomplete");
}
// Only successful results; same snapshot range coalesced in the warm process.
// Short TTL allows late provider indexing to be corrected.
const cache=new Map<string,{value:CashFlowCoverage;expires:number}>(),inflight=new Map<string,Promise<CashFlowCoverage>>();
export async function readCashFlowCoverage(address:string,start:number,end:number):Promise<CashFlowCoverage>{
 const key=address.toLowerCase()+":"+start+":"+end,now=Date.now(),hit=cache.get(key);
 if(hit&&hit.expires>now)return hit.value;
 const pending=inflight.get(key);if(pending)return pending;
 const run=fetchCashFlowCoverage(address,start,end).then(value=>{
  for(const [k,v] of cache)if(v.expires<=Date.now())cache.delete(k);
  while(cache.size>=48)cache.delete(cache.keys().next().value!);
  cache.set(key,{value,expires:Date.now()+300000});return value;
 });
 inflight.set(key,run);try{return await run;}finally{inflight.delete(key);}
}
