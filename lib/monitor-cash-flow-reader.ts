import {timingSafeEqual} from "node:crypto";
import {fetchCashFlowCoverage,type CashFlowCoverage} from "./cash-flow";
import {PublicApiError,readPublicJson} from "./public-api-reader";
import {config} from "./config";
import {parseNativePnl,recentDailyPnl,type NativePnlPoint} from "./native-pnl";
import {readPortfolioHistory} from "./portfolio-history-file";
import {readPortfolioHistoryFromRawUrl} from "./github-history-store";
import {resolveHistorySource} from "./history-source";

type Options={token?:string;wallets?:string};
export type NativeCashFlowPoint={timestamp:number;net:number|null};
type Dependencies={
 read:(address:string,start:number,end:number)=>Promise<CashFlowCoverage>;
 initialStart:(wallets:Set<string>,end:number)=>Promise<number>;
 native:(address:string)=>Promise<NativeCashFlowPoint[]>;
 clock:()=>number;
};
const WALLET=/^0x[0-9a-f]{40}$/, TOKEN=/^[0-9a-f]{64}$/;
const EARLIEST=Date.UTC(2020,0,1),headers={"cache-control":"no-store, max-age=0","x-cash-flow-reader":"vercel-v1"};
const failure=(status:number,code:string,retryAfterMs?:number|null)=>Response.json({code},{status,headers:{...headers,...(retryAfterMs!=null&&Number.isFinite(retryAfterMs)?{"retry-after":String(Math.max(0,Math.ceil(retryAfterMs/1000)))}:{})}});

async function initialStart(wallets:Set<string>,end:number){
 const source=resolveHistorySource(),history=source.kind==="github"?await readPortfolioHistoryFromRawUrl(source):await readPortfolioHistory();
 const dates=history.snapshots.filter(s=>wallets.has(s.address.toLowerCase())).map(s=>Date.parse(s.recordedAt)).filter(t=>Number.isFinite(t)&&t>=EARLIEST&&t<=end);
 if(!dates.length)throw Error("No historical valuation baseline");
 return Math.floor(Math.min(...dates)/1000)*1000;
}
class NativeDiagnosticError extends Error {
 constructor(readonly reason:"native_no_series"|"native_no_daily_points"|"native_invalid_payload"|"native_cashflow_fields_missing"){super(reason);}
}
/** Never turn nullable official cash-flow atoms into zero or use economic PnL as a cash-flow substitute. */
export function nativeCashFlowPoints(points:NativePnlPoint[]):NativeCashFlowPoint[]{
 if(!points.length)throw new NativeDiagnosticError("native_no_daily_points");
 if(points.every(p=>p.cashflow_net===null&&p.deposits===null&&p.withdrawals===null))throw new NativeDiagnosticError("native_cashflow_fields_missing");
 return points.map(p=>({timestamp:p.timestamp*1000,net:p.cashflow_net}));
}
async function native(address:string):Promise<NativeCashFlowPoint[]>{
 const url=new URL("/v2/user-pnl",config.polymarketDataApiBaseUrl);
 url.search=new URLSearchParams({user:address,interval:"all",fidelity:"1d"}).toString();
 const result=await readPublicJson("pnl",url,{timeoutMs:3000});
 let series:ReturnType<typeof parseNativePnl>;
 try{series=parseNativePnl(result.data,address);}catch{throw new NativeDiagnosticError("native_invalid_payload");}
 if(!series)throw new NativeDiagnosticError("native_no_series");
 const points=recentDailyPnl(series).points;
 return nativeCashFlowPoints(points);
}
/** The existing reader credential remains read-only. Only the worker may
 * schedule and persist the indexed ledger; this route never writes upstream. */
export function createMonitorCashFlowHandler(options:Options,deps:Dependencies={
 read:(a,s,e)=>fetchCashFlowCoverage(a,s,e,undefined,8000),initialStart,native,clock:Date.now
}){
 return async(request:Request):Promise<Response>=>{
  const token=options.token??"",wallets=new Set((options.wallets??"").split(",").map(s=>s.trim().toLowerCase()).filter(s=>WALLET.test(s)));
  if(!TOKEN.test(token)||!wallets.size)return failure(503,"reader_unconfigured");
  const match=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("authorization")??"");
  if(!match||!timingSafeEqual(Buffer.from(match[1],"hex"),Buffer.from(token,"hex")))return failure(401,"unauthorized");
  if(request.method!=="POST")return failure(405,"method_not_allowed");
  let body:Record<string,unknown>;
  try{
   if(Number(request.headers.get("content-length")??0)>2048)return failure(413,"body_too_large");
   const raw=await request.text();if(raw.length>2048)return failure(413,"body_too_large");
   body=JSON.parse(raw);
   if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!["user","start","end"].includes(k)))return failure(400,"invalid_params");
  }catch{return failure(400,"invalid_body");}
  const user=typeof body.user==="string"?body.user.toLowerCase():"";
  if(!wallets.has(user))return failure(403,"wallet_not_allowed");
  const end=body.end,start=body.start,now=deps.clock();
  if(typeof end!=="number"||!Number.isSafeInteger(end)||end%1000!==0||end<EARLIEST||end>now+60000||
     (start!==null&&(typeof start!=="number"||!Number.isSafeInteger(start)||start%1000!==0||start<EARLIEST||start>end)))
   return failure(400,"invalid_window");
  try{
   const from=start===null?await deps.initialStart(wallets,end):start as number;
   if(!Number.isSafeInteger(from)||from%1000!==0||from<EARLIEST||from>end)return failure(502,"invalid_baseline");
   const coverage=await deps.read(user,from,end);
   if(coverage.address!==user||coverage.start!==from||coverage.end!==end)return failure(502,"invalid_coverage");
   const observedAt=deps.clock();
   // Independent official accounting endpoint is an optional cross-check, not
   // independent chain proof; failure must not erase successfully read flows.
   let points:NativeCashFlowPoint[]=[],nativeRetryAfterMs=0,nativeDiagnostic:string|null=null;
   try{points=await deps.native(user);if(!points.length)nativeDiagnostic="native_points_empty";}catch(error){
    if(error instanceof NativeDiagnosticError)nativeDiagnostic=error.reason;
    else if(error instanceof PublicApiError){
     const limited=error.status===429||(error.retryAfterMs??0)>0;
     nativeDiagnostic=limited?"native_api_rate_limited":"native_api_error";
     if(limited)nativeRetryAfterMs=Math.max(1800000,error.retryAfterMs??0);
    }else nativeDiagnostic="native_unexpected_error";
   }
   return Response.json({version:1,coverage,observedAt,native:points,nativeRetryAfterMs,nativeDiagnostic},{headers});
  }catch(error){
   if(error instanceof PublicApiError)return failure(error.status===429?429:503,error.kind,error.retryAfterMs);
   return failure(503,"cash_flow_unavailable");
  }
 };
}
