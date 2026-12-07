// Indexed cash-flow ledger. No trading methods, new credentials or public write route.
const DAY=86400000, MAX_FLOWS=10000, MAX_BYTES=1000000;
const WALLET=/^0x[0-9a-f]{40}$/,HASH=/^0x[0-9a-f]{64}$/,TOKEN=/^[0-9a-f]{64}$/;
const READER="https://polymarket-position-dashboard.vercel.app/api/internal/monitor-cash-flow";
const HEADERS={"cache-control":"no-store, max-age=0"};
const bjtDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const epoch=n=>Number.isSafeInteger(n)&&n>=Date.UTC(2020,0,1)&&n%1000===0;
const key=f=>[f.timestamp,f.type,f.transactionHash,f.amount].join(":");
export function ledgerAuthorized(request,env){
 const token=env.POSITION_READER_TOKEN??"",match=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("authorization")??"");
 if(!TOKEN.test(token)||!match)return false;
 let diff=0;for(let i=0;i<64;i++)diff|=token.charCodeAt(i)^match[1].charCodeAt(i);
 return diff===0;
}
export function validIndexedCoverage(c,address){
 if(!c||c.address!==address||!WALLET.test(address)||!epoch(c.start)||!epoch(c.end)||c.start>c.end||
   !Array.isArray(c.flows)||c.flows.length>MAX_FLOWS)return false;
 const seen=new Set();let previous=c.start;
 for(const f of c.flows){
  if(!f||f.address!==address||!epoch(f.timestamp)||f.timestamp<previous||f.timestamp>c.end||
    (f.type!=="DEPOSIT"&&f.type!=="WITHDRAWAL")||typeof f.amount!=="number"||!Number.isFinite(f.amount)||f.amount<=0||
    typeof f.transactionHash!=="string"||!HASH.test(f.transactionHash)||seen.has(key(f)))return false;
  seen.add(key(f));previous=f.timestamp;
 }
 return true;
}
export function mergeIndexedCoverage(old,next,address){
 if(!validIndexedCoverage(next,address))throw Error("Invalid indexed coverage");
 if(!old)return next;
 if(!validIndexedCoverage(old,address)||next.start<old.start||next.start>old.end||next.end<old.end)throw Error("Non-contiguous ledger update");
 // Replace the entire overlap, including deletions/corrections. Do not append
 // duplicate or revised indexer records to an earlier authoritative prefix.
 const result={address,start:old.start,end:next.end,flows:[...old.flows.filter(f=>f.timestamp<next.start),...next.flows]};
 if(!validIndexedCoverage(result,address))throw Error("Invalid merged coverage");
 return result;
}
const NATIVE_REASONS=new Set(["native_no_series","native_no_daily_points","native_invalid_payload","native_api_rate_limited","native_api_error","native_unexpected_error","native_points_empty","native_cashflow_fields_missing"]);
export function reconcileIndexedCoverage(coverage,points,nativeDiagnostic){
 const unavailable=reason=>({status:"unavailable",reason});
 if(NATIVE_REASONS.has(nativeDiagnostic))return unavailable(nativeDiagnostic);
 if(!Array.isArray(points)||points.length>45)return unavailable("native_invalid_points");
 if(!points.length)return unavailable("native_points_empty");
 const seen=new Set(),usable=[];
 let inRange=0;
 for(const p of points){
  if(!p||!epoch(p.timestamp)||(p.net!==null&&(typeof p.net!=="number"||!Number.isFinite(p.net))))return unavailable("native_invalid_point");
  if(p.timestamp%DAY!==0)return unavailable("native_off_grid");
  if(seen.has(p.timestamp))return unavailable("native_duplicate_timestamp");
  seen.add(p.timestamp);
  if(p.timestamp>=coverage.start&&p.timestamp<=coverage.end){
   inRange++;
   if(p.net!==null)usable.push(p);
  }
 }
 usable.sort((a,b)=>a.timestamp-b.timestamp);
 if(usable.length<2)return unavailable(inRange>=2?"native_missing_cashflow_net":"native_insufficient_in_range");
 const a=usable[0],b=usable.at(-1);
 if(coverage.flows.some(f=>f.timestamp===a.timestamp||f.timestamp===b.timestamp))return unavailable("flow_on_boundary");
 const indexed=coverage.flows.filter(f=>f.timestamp>a.timestamp&&f.timestamp<b.timestamp).reduce((n,f)=>n+(f.type==="DEPOSIT"?f.amount:-f.amount),0);
 const native=b.net-a.net,difference=indexed-native;
 if(![indexed,native,difference].every(Number.isFinite))return unavailable("nonfinite_difference");
 return {status:Math.abs(difference)<=0.01?"matched":"mismatch",from:a.timestamp,to:b.timestamp,difference};
}
// A wider net match may hide offsetting discrepancies. Retain each
// independent mismatch until its exact endpoints are verified.
const MAX_UNRESOLVED=128;
const witness=r=>({from:r.from,to:r.to,difference:r.difference});
const sameRange=(a,b)=>a.from===b.from&&a.to===b.to;
export function retainUnresolvedReconciliation(prior,fresh,coverage,points,nativeDiagnostic){
 if(prior?.status!=="mismatch"){
  return fresh.status==="mismatch"?{...fresh,unresolved:[witness(fresh)]}:fresh;
 }
 if(prior.conservativeRange){
  // An overflow guard cannot safely be cleared by an aggregate match.
  if(fresh.status!=="mismatch")return prior;
  return {...fresh,conservativeRange:{from:Math.min(prior.conservativeRange.from,fresh.from),to:Math.max(prior.conservativeRange.to,fresh.to)}};
 }
 let unresolved=(prior.unresolved??[witness(prior)]).map(witness);
 if(fresh.status!=="unavailable"){
  // Reuse already fetched exact endpoints; no additional API requests.
  unresolved=unresolved.flatMap(old=>{
   const current=sameRange(old,fresh)?fresh:reconcileIndexedCoverage(coverage,points.filter(p=>p.timestamp===old.from||p.timestamp===old.to),nativeDiagnostic);
   return current.status==="matched"&&sameRange(old,current)?[]:[current.status==="mismatch"&&sameRange(old,current)?witness(current):old];
  });
 }
 if(fresh.status==="mismatch"){
  unresolved=unresolved.filter(old=>!sameRange(old,fresh));
  unresolved.push(witness(fresh));
 }
 if(!unresolved.length)return fresh;
 const latest=unresolved.at(-1);
 if(unresolved.length>MAX_UNRESOLVED){
  return {status:"mismatch",...latest,conservativeRange:{from:Math.min(...unresolved.map(x=>x.from)),to:Math.max(...unresolved.map(x=>x.to))}};
 }
 return {status:"mismatch",...latest,unresolved};
}
export function initializeLedgerSql(sql){
 sql.exec("CREATE TABLE IF NOT EXISTS indexed_cash_flow_ledger (id INTEGER PRIMARY KEY, payload TEXT, attempt_day TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, shared_blocked_until INTEGER NOT NULL DEFAULT 0, success_day TEXT)");
}
function meta(sql){
 return sql.exec("SELECT attempt_day,attempts,next_attempt_at,shared_blocked_until,success_day FROM indexed_cash_flow_ledger WHERE id=1").toArray()[0]??{attempt_day:null,attempts:0,next_attempt_at:0,shared_blocked_until:0,success_day:null};
}
function stored(sql){
 const row=sql.exec("SELECT payload FROM indexed_cash_flow_ledger WHERE id=1").toArray()[0];
 if(!row?.payload)return null;
 return JSON.parse(row.payload);
}
export function ledgerEligible(m,day,now){
 return m.success_day!==day&&Number(m.next_attempt_at??0)<=now&&(m.attempt_day!==day||Number(m.attempts??0)<2);
}
function retryAfter(response,now){
 const raw=response.headers.get("retry-after");if(!raw)return 0;
 const n=/^[0-9]+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-now;
 return Number.isFinite(n)&&n>0?n:0;
}
export async function syncIndexedLedger(sql,env,address,now,fetcher=fetch,clock=Date.now){
 const day=bjtDay(now),status=meta(sql);
 if(!ledgerEligible(status,day,now))return {skipped:true};
 const token=env.POSITION_READER_TOKEN??"";
 if(!TOKEN.test(token)||!WALLET.test(address))return {skipped:true};
 const old=stored(sql);
 if(old&&!validIndexedCoverage(old.coverage,address))throw Error("Stored cash flow ledger invalid");
 const end=Math.floor(now/1000)*1000;
 if(old&&old.coverage.end>end)return {skipped:true};
 const start=old?Math.max(old.coverage.start,old.coverage.end-3*DAY):null;
 const attempts=status.attempt_day===day?Number(status.attempts)+1:1;
 // Durable attempt lease before I/O prevents per-tick retries after a crash.
 sql.exec("INSERT INTO indexed_cash_flow_ledger(id,attempt_day,attempts,next_attempt_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET attempt_day=excluded.attempt_day,attempts=excluded.attempts,next_attempt_at=excluded.next_attempt_at",day,attempts,now+30*60000);
 try{
  const response=await fetcher(READER,{method:"POST",headers:{"authorization":"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({user:address,start,end}),redirect:"manual",signal:AbortSignal.timeout(25000)});
  if(!response.ok){
   const wait=retryAfter(response,clock());
   const until=Math.max(now+30*60000,clock()+wait);
   if(response.status===429||wait>0)sql.exec("UPDATE indexed_cash_flow_ledger SET next_attempt_at=?,shared_blocked_until=? WHERE id=1",until,until);
   return {ok:false,status:response.status};
  }
  if(response.headers.get("x-cash-flow-reader")!=="vercel-v1")throw Error("Invalid reader marker");
  const body=await response.json(),observedAt=Number(body?.observedAt),age=clock()-observedAt;
  if(body?.version!==1||!Number.isSafeInteger(observedAt)||age< -5000||age>120000||observedAt<end-60000||
    !validIndexedCoverage(body.coverage,address)||body.coverage.end!==end||(start!==null&&body.coverage.start!==start))
   throw Error("Invalid indexed reader envelope");
  const coverage=mergeIndexedCoverage(old?.coverage??null,body.coverage,address);
  const fresh=reconcileIndexedCoverage(coverage,body.native,body.nativeDiagnostic);
  const reconciliation=retainUnresolvedReconciliation(old?.reconciliation,fresh,coverage,body.native,body.nativeDiagnostic);
  const payload=JSON.stringify({version:1,coverage,observedAt,reconciliation});
  if(new TextEncoder().encode(payload).length>MAX_BYTES)throw Error("Ledger size cap exceeded");
  // One SQL statement atomically publishes coverage, metadata and daily success.
  const nativeWait=typeof body.nativeRetryAfterMs==="number"&&Number.isFinite(body.nativeRetryAfterMs)&&body.nativeRetryAfterMs>0?body.nativeRetryAfterMs:0;
  sql.exec("UPDATE indexed_cash_flow_ledger SET payload=?,success_day=?,next_attempt_at=0,shared_blocked_until=? WHERE id=1",payload,day,nativeWait?clock()+Math.max(nativeWait,30*60000):0);
  return {ok:true,flows:coverage.flows.length,reconciliation:reconciliation.status,reconciliationReason:fresh.reason??null};
 }catch{return {ok:false,status:null};}
}
export function ledgerDoRoute(sql,path,address,env,now,fetcher=fetch,clock=Date.now){
 if(path==="/cash-flow-status")return Response.json(meta(sql),{headers:HEADERS});
 if(path==="/cash-flow-ledger"){
  const value=stored(sql),state=meta(sql),blockedUntil=Number(state.shared_blocked_until??0);
  if(!value&&blockedUntil>now)return Response.json({error:"Ledger cooldown"},{status:429,headers:{...HEADERS,"retry-after":String(Math.ceil((blockedUntil-now)/1000))}});
  if(!value)return Response.json({error:"Ledger not initialized"},{status:404,headers:HEADERS});
  if(!validIndexedCoverage(value.coverage,address))return Response.json({error:"Invalid stored coverage"},{status:503,headers:HEADERS});
  return Response.json({...value,blockedUntil},{headers:HEADERS});
 }
 if(path==="/cash-flow-sync")return syncIndexedLedger(sql,env,address,now,fetcher,clock).then(x=>Response.json(x,{headers:HEADERS}));
 return Response.json({error:"Unknown ledger route"},{status:404,headers:HEADERS});
}
export const ledgerInstance=(env,address)=>env.MONITOR.get(env.MONITOR.idFromName("_system_cash_flow_ledger_v1_"+address));
export function ledgerSyncWindow(now){
 const t=new Date(now+8*3600000),minute=t.getUTCHours()*60+t.getUTCMinutes();
 // Morning after the 08:00 history cycle, and an evening catch-up window.
 return minute>=500&&minute<600||minute>=1200&&minute<1320;
}
/** At most one eligible wallet per existing five-minute Cron. Two attempts
 * per wallet/day, >=30 minute backoff, no retry across an upstream Retry-After. */
export async function runDailyIndexedLedgerSync(env,addresses,historyReady,now=Date.now()){
 if(!historyReady||!ledgerSyncWindow(now)||!TOKEN.test(env.POSITION_READER_TOKEN??""))return {skipped:true};
 const day=bjtDay(now);
 const statuses=[];
 for(const address of addresses){
  const stub=ledgerInstance(env,address);
  const status=await stub.fetch("https://internal/cash-flow-status?wallet="+address);
  if(!status.ok)return {skipped:"ledger_status_unavailable"};
  statuses.push({address,stub,meta:await status.json()});
 }
 // A provider cooldown reported by any wallet applies across ledger reads.
 if(statuses.some(s=>Number(s.meta.shared_blocked_until??0)>now))return {skipped:"shared_retry_after"};
 for(const {address,stub,meta} of statuses){
  if(!ledgerEligible(meta,day,now))continue;
  const result=await stub.fetch("https://internal/cash-flow-sync?wallet="+address,{method:"POST"});
  if(!result.ok)return {ok:false,status:result.status};
  const row=await result.json();
  console.info("wallet_cash_flow_ledger_sync",JSON.stringify({day,ok:row.ok===true,skipped:row.skipped===true,status:row.status??null,reconciliation:row.reconciliation??null,reconciliationReason:row.reconciliationReason??null}));
  return row;
 }
 return {skipped:true};
}
