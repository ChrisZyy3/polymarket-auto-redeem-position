import {readCashFlowCoverage,type CashFlowCoverage,type CashFlowReconciliation} from "./cash-flow";
const ROOT="https://polymarket-wallet-monitor.chriszyy3.workers.dev/internal/cash-flow-ledger";
const WALLET=/^0x[0-9a-f]{40}$/,TOKEN=/^[0-9a-f]{64}$/,HASH=/^0x[0-9a-f]{64}$/;
const TTL=36*3600000;
type Config={token?:string;wallets?:string};
type Ledger={version:1;coverage:CashFlowCoverage;observedAt:number;reconciliation:CashFlowReconciliation;blockedUntil?:number};
type LiveReader=typeof readCashFlowCoverage;
const epoch=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=Date.UTC(2020,0,1)&&n%1000===0;
export function parseIndexedLedger(value:unknown,address:string,now:number):Ledger{
 const v=value as Ledger,c=v?.coverage,r=v?.reconciliation;
 if(v?.version!==1||!Number.isSafeInteger(v.observedAt)||v.observedAt>now+60000||!c||c.address!==address||
  !epoch(c.start)||!epoch(c.end)||c.start>c.end||c.end>v.observedAt+60000||!Array.isArray(c.flows)||c.flows.length>10000)throw Error("Invalid durable ledger");
 let last=c.start;const seen=new Set<string>();
 for(const f of c.flows){
  if(!f||f.address!==address||!epoch(f.timestamp)||f.timestamp<last||f.timestamp>c.end||
   (f.type!=="DEPOSIT"&&f.type!=="WITHDRAWAL")||typeof f.amount!=="number"||!Number.isFinite(f.amount)||f.amount<=0||
   typeof f.transactionHash!=="string"||!HASH.test(f.transactionHash))throw Error("Invalid durable ledger flow");
  const key=[f.timestamp,f.type,f.transactionHash,f.amount].join(":");if(seen.has(key))throw Error("Duplicate durable ledger flow");seen.add(key);last=f.timestamp;
 }
 if(!r||!["unavailable","matched","mismatch"].includes(r.status))throw Error("Invalid reconciliation");
 if(r.status==="unavailable"&&r.reason!==undefined&&!(typeof r.reason==="string"&&/^[a-z_]{1,64}$/.test(r.reason)))throw Error("Invalid reconciliation reason");
 if(r.status!=="unavailable"&&(!epoch(r.from)||!epoch(r.to)||r.from<c.start||r.to>c.end||r.from>=r.to||
   r.from%86400000!==0||r.to%86400000!==0||!Number.isFinite(r.difference)||
   (r.status==="matched")!==(Math.abs(r.difference)<=0.01)))throw Error("Invalid reconciliation interval");
 if(r.status==="mismatch"){
  const validRange=(x:{from:number;to:number})=>!!x&&epoch(x.from)&&epoch(x.to)&&x.from>=c.start&&x.to<=c.end&&x.from<x.to&&x.from%86400000===0&&x.to%86400000===0;
  if(r.unresolved!==undefined){
   if(r.conservativeRange!==undefined||!Array.isArray(r.unresolved)||!r.unresolved.length||r.unresolved.length>128||
     r.unresolved.some(x=>!validRange(x)||!Number.isFinite(x.difference)||Math.abs(x.difference)<=0.01)||
     new Set(r.unresolved.map(x=>x.from+":"+x.to)).size!==r.unresolved.length||
     !r.unresolved.some(x=>x.from===r.from&&x.to===r.to&&x.difference===r.difference))throw Error("Invalid unresolved reconciliation");
  }
  if(r.conservativeRange!==undefined&&(!validRange(r.conservativeRange)||r.conservativeRange.from>r.from||r.conservativeRange.to<r.to))throw Error("Invalid conservative reconciliation range");
 }
 if(v.blockedUntil!==undefined&&(!Number.isSafeInteger(v.blockedUntil)||v.blockedUntil<0))throw Error("Invalid ledger cooldown");
 return {version:1,coverage:c,observedAt:v.observedAt,reconciliation:r,blockedUntil:v.blockedUntil};
}
/** Read-only secret-scoped ledger. Missing/stale data falls back to the bounded
 * live reader without claiming durable or reconciled coverage. Never send a
 * credential to an environment-configured or redirected destination. */
export function createLedgerCashFlowReader(config:Config,fetcher:typeof fetch=fetch,live:LiveReader=readCashFlowCoverage,clock=Date.now):LiveReader{
 const wallets=new Set((config.wallets??"").split(",").map(x=>x.trim().toLowerCase()).filter(x=>WALLET.test(x))),token=config.token??"";
 return async(address,start,end,maxTimeMs=6000)=>{
  address=address.toLowerCase();const deadline=clock()+maxTimeMs;
  let ledger:Ledger|null=null,blocked=false,invalidLedger=false;
  if(TOKEN.test(token)&&wallets.has(address)){
   try{
    const response=await fetcher(ROOT+"?address="+address,{method:"GET",headers:{authorization:"Bearer "+token},cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(Math.max(1,Math.min(2000,maxTimeMs)))});
    if(response.status===429)blocked=true;
    if(response.ok){
     // Malformed successful responses may hide a known mismatch. Fail closed.
     try{ledger=parseIndexedLedger(await response.json(),address,clock());}
     catch{invalidLedger=true;}
    }
   }catch{/* unavailable; no credential redirect */}
  if(invalidLedger)throw Error("Invalid durable reconciliation");
  }
  if(ledger&&ledger.coverage.start<=start&&ledger.coverage.end>=end&&clock()-ledger.observedAt<=TTL){
   return {...ledger.coverage,storage:"durable",observedAt:ledger.observedAt,reconciliation:ledger.reconciliation};
  }
  if(blocked||(ledger?.blockedUntil??0)>clock())throw Error("Cash flow ledger provider cooldown");
  const remaining=deadline-clock();if(remaining<=0)throw Error("Cash flow deadline");
  const result=await live(address,start,end,remaining);
  // A known unresolved mismatch must not disappear simply because the ledger
  // is stale or its range is shorter than a newly requested snapshot window.
  const previous=ledger?.reconciliation;
  const unresolved=previous?.status==="mismatch"||previous?.status==="unavailable"?previous:undefined;
  return {...result,storage:"live",reconciliation:unresolved??{status:"unavailable"}};
 };
}
export const readLedgerCashFlowCoverage:LiveReader=(address,start,end,maxTimeMs)=>createLedgerCashFlowReader({
 token:process.env.POLYMARKET_MONITOR_READER_TOKEN,wallets:process.env.POLYMARKET_MONITOR_READER_WALLETS
})(address,start,end,maxTimeMs);
