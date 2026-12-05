import { config } from "./config";
import {emitReliabilityEvent,safelyLog,type ReliabilitySink} from "./api-reliability-log";
/** Public server-side GET only. Never use for signing, orders, approvals,
 * cancellation, identity/session credentials or RPC writes. Limits are process-local. */
export const PUBLIC_API_USER_AGENT="PolyYield/2.9 (public market data)";
export const PUBLIC_ENDPOINTS=["positions","pnl","cash-flow","reward-event","market-metadata","profile","book"] as const;
export type PublicEndpoint=typeof PUBLIC_ENDPOINTS[number];
export type ReadSource="network"|"shared"|"cache";
export type ReadErrorKind="http"|"rate_limit"|"cooldown"|"timeout"|"network"|"invalid-response"|"busy";
export type PublicRead<T=unknown>={data:T;observedAt:string;source:ReadSource};
export class PublicApiError extends Error {
 constructor(readonly endpoint:PublicEndpoint,readonly kind:ReadErrorKind,readonly status:number|null=null,readonly retryAfterMs:number|null=null,readonly safeCode:string|null=null){
  super("Public API "+endpoint+": "+(status===null?kind:"HTTP "+status)+(kind==="cooldown"?" (cooldown)":""));this.name="PublicApiError";
 }
}
const TTL=30000,LIMIT=96,MAX_BYTES=512000,CONCURRENCY=3,QUEUE=24;
const RETRYABLE=new Set([502,503,504]);
const SAFE_CODES=new Set(["ECONNRESET","ETIMEDOUT","ENOTFOUND","EAI_AGAIN","ECONNREFUSED","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET","UND_ERR_HEADERS_TIMEOUT"]);
function originFor(endpoint:PublicEndpoint){
 return endpoint==="positions"||endpoint==="pnl"||endpoint==="cash-flow"?new URL(config.polymarketDataApiBaseUrl).origin:endpoint==="book"?"https://clob.polymarket.com":"https://gamma-api.polymarket.com";
}
function validPath(e:PublicEndpoint,p:string){
 switch(e){case "positions":return p==="/v2/positions";case "pnl":return p==="/v2/user-pnl";case "cash-flow":return p==="/v2/activity";case "reward-event":return /^\/events\/slug\/[a-zA-Z0-9_-]{1,180}$/.test(p);case "market-metadata":return p==="/markets";case "profile":return p==="/public-profile";case "book":return p==="/book";}
}
export function parseRetryAfter(headers:Pick<Headers,"get">|null|undefined,now=Date.now()):number|null{
 const raw=headers?.get("retry-after")?.trim();if(!raw)return null;
 const ms=/^\d+(?:\.\d+)?$/.test(raw)?Number(raw)*1000:Date.parse(raw)-now;
 return Number.isFinite(ms)?Math.max(0,ms):null;
}
function safeCode(e:unknown):string|null{
 const error=e as {code?:unknown;cause?:{code?:unknown;message?:unknown}};
 for(const v of [error?.code,error?.cause?.code,error?.cause?.message])if(typeof v==="string"&&SAFE_CODES.has(v))return v;
 return null;
}
const iso=(ms:number)=>new Date(ms).toISOString();
type Host={active:number;blockedUntil:number;blockedStatus:429|503;strikes:number;queue:{start:()=>void}[]};
type Cached={result:PublicRead;expiresAt:number};
function blank(endpoint:PublicEndpoint){
 return {endpoint,host:new URL(originFor(endpoint)).host,requests:0,attempts:0,successes:0,failures:0,cacheHits:0,sharedHits:0,rateLimits:0,lastStatus:null as number|null,lastError:null as ReadErrorKind|null,lastSuccessAt:null as string|null,lastFailureAt:null as string|null,lastLatencyMs:null as number|null};
}
type Counters=ReturnType<typeof blank>;
export class PublicApiReader {
 private hosts=new Map<string,Host>();private counters=new Map<PublicEndpoint,Counters>();
 private cache=new Map<string,Cached>();private inflight=new Map<string,Promise<PublicRead>>();
 private started=Date.now();
 constructor(private fetcher:typeof fetch=(input,init)=>fetch(input,init),private readonly telemetry:ReliabilitySink=()=>{}){}
 private host(origin:string){
  let h=this.hosts.get(origin);if(!h){h={active:0,blockedUntil:0,blockedStatus:429,strikes:0,queue:[]};this.hosts.set(origin,h);}return h;
 }
 private stats(e:PublicEndpoint){let s=this.counters.get(e);if(!s){s=blank(e);this.counters.set(e,s);}return s;}
 snapshot(now=Date.now()){
  return {scope:"warm-process" as const,startedAt:iso(this.started),observedAt:iso(now),userAgent:PUBLIC_API_USER_AGENT,
   policy:{concurrencyPerOrigin:CONCURRENCY,queuePerOrigin:QUEUE,metadataTtlMs:TTL,inline429Retry:false},
   endpoints:PUBLIC_ENDPOINTS.map(e=>{const s=this.counters.get(e)??blank(e),h=this.hosts.get(originFor(e));return {...s,blockedUntil:h&&h.blockedUntil>now?iso(h.blockedUntil):null};})};
 }
 private gate(e:PublicEndpoint,h:Host){const remaining=h.blockedUntil-Date.now();if(remaining>0)throw new PublicApiError(e,"cooldown",h.blockedStatus,remaining);}
 private release(h:Host){const next=h.queue.shift();if(next)next.start();else h.active--;}
 private async acquire(e:PublicEndpoint,h:Host,deadline:number):Promise<()=>void>{
  this.gate(e,h);if(deadline<=Date.now())throw new PublicApiError(e,"timeout");
  if(h.active<CONCURRENCY){h.active++;return ()=>this.release(h);}
  if(h.queue.length>=QUEUE)throw new PublicApiError(e,"busy");
  await new Promise<void>((resolve,reject)=>{
   const item={start:()=>{clearTimeout(timer);resolve();}};
   const timer=setTimeout(()=>{const i=h.queue.indexOf(item);if(i>=0)h.queue.splice(i,1);reject(new PublicApiError(e,"timeout"));},Math.max(1,deadline-Date.now()));
   h.queue.push(item);
  });return ()=>this.release(h);
 }
 private block(h:Host,retryAfter:number|null,rateLimited:boolean){
  if(rateLimited)h.strikes=Math.min(5,h.strikes+1);
  const wait=Math.max(rateLimited?Math.min(60000,5000*2**Math.max(0,h.strikes-1)):1000,retryAfter??0);
  const until=Math.min(8e15,Date.now()+wait);
  if(until>=h.blockedUntil){h.blockedUntil=until;h.blockedStatus=rateLimited?429:503;}
  return Math.max(wait,h.blockedUntil-Date.now());
 }
 private async attempt(e:PublicEndpoint,url:URL,deadline:number,s:Counters){
  const h=this.host(url.origin),release=await this.acquire(e,h,deadline);
  try{
   this.gate(e,h);const remaining=deadline-Date.now();if(remaining<=0)throw new PublicApiError(e,"timeout");
   const started=Date.now(),controller=new AbortController();s.attempts++;
   let timer:ReturnType<typeof setTimeout>|undefined;
   let statusSeen:number|null=null,outcome:ReadErrorKind|"json_ok"="network";
   try{
    const work=(async()=>{
     const res=await this.fetcher(url,{method:"GET",headers:{accept:"application/json","user-agent":PUBLIC_API_USER_AGENT},cache:"no-store",credentials:"omit",redirect:"error",signal:controller.signal});
     if(controller.signal.aborted)throw new PublicApiError(e,"timeout");
     const status=Number.isInteger(res.status)?res.status:res.ok?200:0;
     statusSeen=status;
     if(!res.ok){
      const after=parseRetryAfter(res.headers);
      const effective=status===429?this.block(h,after,true):status===503&&after!==null&&after>0?this.block(h,after,false):after;
      try{void res.body?.cancel().catch(()=>{});}catch{}
      throw new PublicApiError(e,status===429?"rate_limit":"http",status,effective);
     }
     let data:unknown;try{data=await res.json();}catch{throw new PublicApiError(e,"invalid-response",status);}
     if(controller.signal.aborted)throw new PublicApiError(e,"timeout");
     if(started>=h.blockedUntil)h.strikes=0;
     return {data,status,observedAt:iso(started)};
    })();
    const timed=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new PublicApiError(e,"timeout"));},remaining);});
    const result=await Promise.race([work,timed]);outcome="json_ok";return result;
   }catch(error){
    const failure=controller.signal.aborted?new PublicApiError(e,"timeout"):error instanceof PublicApiError?error:new PublicApiError(e,"network",null,null,safeCode(error));
    outcome=failure.kind;throw failure;
   }finally{
    if(timer!==undefined)clearTimeout(timer);
    safelyLog(this.telemetry,{event:"upstream_attempt",endpoint:e,status:statusSeen,outcome,durationMs:Math.max(0,Date.now()-started)});
   }
  }finally{release();}
 }
 async read<T=unknown>(endpoint:PublicEndpoint,input:URL|string,options:{timeoutMs?:number}={}):Promise<PublicRead<T>>{
  const url=new URL(input);
  if(url.origin!==originFor(endpoint)||url.username||url.password||url.hash||!validPath(endpoint,url.pathname))throw Error("Unsupported public API endpoint");
  const timeout=options.timeoutMs??15000;if(!Number.isFinite(timeout)||timeout<=0||timeout>30000)throw Error("Invalid public API timeout");
  const start=Date.now(),deadline=start+timeout,s=this.stats(endpoint);s.requests++;
  const cacheable=endpoint==="reward-event"||endpoint==="market-metadata",key=endpoint+":"+url.href;
  const logRead=(source:ReadSource,result:PublicRead|null,error:PublicApiError|null,status:number|null=null)=>safelyLog(this.telemetry,{event:"public_read",endpoint,source,outcome:error?.kind??"ok",status:error?.status??status,durationMs:Math.max(0,Date.now()-start),ageMs:result?Math.max(0,Date.now()-Date.parse(result.observedAt)):null});
  // Include the requested timeout in the in-flight key to respect each caller's deadline.
  const inflightKey=key+":"+timeout;
  if(cacheable){
   const cached=this.cache.get(key);
   if(cached&&cached.expiresAt>start){s.cacheHits++;const result={...structuredClone(cached.result),source:"cache" as const};logRead("cache",result,null);return result as PublicRead<T>;}
   if(cached)this.cache.delete(key);
   const pending=this.inflight.get(inflightKey);
   if(pending){s.sharedHits++;try{const result={...structuredClone(await pending),source:"shared" as const};logRead("shared",result,null);return result as PublicRead<T>;}catch(error){const failure=error instanceof PublicApiError?error:new PublicApiError(endpoint,"network");logRead("shared",null,failure);throw failure;}}
  }
  const run=(async():Promise<PublicRead>=>{
   try{
    let result:Awaited<ReturnType<PublicApiReader["attempt"]>>;
    try{result=await this.attempt(endpoint,url,deadline,s);}
    catch(error){
     // Only a bounded gateway retry; never retry 429, 4xx, or timeout inline.
     if(!(error instanceof PublicApiError)||error.status===null||!RETRYABLE.has(error.status))throw error;
     if(error.status===503&&error.retryAfterMs!==null&&error.retryAfterMs>0)throw error;
     const wait=Math.max(350+Math.floor(Math.random()*150),error.retryAfterMs??0);
     if(wait>2000||Date.now()+wait+250>=deadline)throw error;
     await new Promise<void>(resolve=>setTimeout(resolve,wait));
     result=await this.attempt(endpoint,url,deadline,s);
    }
    const read:PublicRead={data:result.data,observedAt:result.observedAt,source:"network"};
    s.successes++;s.lastStatus=result.status;s.lastError=null;s.lastSuccessAt=iso(Date.now());s.lastLatencyMs=Date.now()-start;
    if(cacheable&&read.data!==null&&typeof read.data==="object"){
     try{if(JSON.stringify(read.data).length<=MAX_BYTES){
      for(const [k,v] of this.cache)if(v.expiresAt<=Date.now())this.cache.delete(k);
      while(this.cache.size>=LIMIT)this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key,{result:structuredClone(read),expiresAt:Date.parse(read.observedAt)+TTL});
     }}catch{/* optional cache */}
    }
    logRead("network",read,null,result.status);return read;
   }catch(error){
    const e=error instanceof PublicApiError?error:new PublicApiError(endpoint,"network");
    s.failures++;if(e.kind==="rate_limit")s.rateLimits++;
    s.lastError=e.kind;s.lastStatus=e.status;s.lastFailureAt=iso(Date.now());s.lastLatencyMs=Date.now()-start;logRead("network",null,e);throw e;
   }
  })();
  if(cacheable)this.inflight.set(inflightKey,run);
  try{return await run as PublicRead<T>;}
  finally{if(cacheable&&this.inflight.get(inflightKey)===run)this.inflight.delete(inflightKey);}
 }
}
const sharedReader=new PublicApiReader(undefined,emitReliabilityEvent);
export function readPublicJson<T=unknown>(endpoint:PublicEndpoint,url:URL|string,options:{timeoutMs?:number;fetcher?:typeof fetch}={}){
 return (options.fetcher?new PublicApiReader(options.fetcher):sharedReader).read<T>(endpoint,url,{timeoutMs:options.timeoutMs});
}
export function publicApiHealth(){return sharedReader.snapshot();}
