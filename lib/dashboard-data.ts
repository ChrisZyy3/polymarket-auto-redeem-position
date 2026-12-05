import type {PortfolioResponse} from "./portfolio-intelligence";
export class PortfolioRequestError extends Error {
 constructor(readonly status:number,readonly retryAfterMs:number|null=null){super("HTTP "+status);this.name="PortfolioRequestError";}
}
export function portfolioErrorMessage(error:unknown,en:boolean):string {
 if(error instanceof PortfolioRequestError){
  const wait=error.retryAfterMs!==null&&error.retryAfterMs>0?Math.ceil(error.retryAfterMs/1000):null;
  if(error.status===429)return en?"API rate limited. "+(wait===null?"Retry later.":"Retry in "+wait+"s or later."):"API 请求受限，"+(wait===null?"请稍后重试。":"请至少等待 "+wait+" 秒后重试。");
  return (en?"Portfolio unavailable":"持仓暂不可用")+" (HTTP "+error.status+")"+(wait===null?"":en?". Retry in "+wait+"s or later.":"，请至少等待 "+wait+" 秒后重试。");
 }
 return en?"Unable to read portfolio. Please retry.":"读取资产失败，请重试。";
}
export function retryAfterMs(response:Response,data:unknown):number|null {
 const value=(data as {retryAfterMs?:unknown}|null)?.retryAfterMs;
 if(typeof value==="number"&&Number.isFinite(value)&&value>=0)return value;
 const raw=response.headers.get("retry-after");if(!raw)return null;
 const ms=/^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now();
 return Number.isFinite(ms)?Math.max(0,ms):null;
}
function boundedSignal(signal:AbortSignal|undefined,ms:number){return signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);}
export async function fetchPortfolio(address:string,threshold:number,minValue=1,signal?:AbortSignal):Promise<PortfolioResponse>{
 const query=new URLSearchParams({address,aprThreshold:String(threshold),minValue:String(minValue)});
 const response=await fetch("/api/positions?"+query,{cache:"no-store",signal:boundedSignal(signal,25000)});
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw new PortfolioRequestError(response.status,retryAfterMs(response,data));
 if(!data?.summary||!Array.isArray(data.positions)||!Number.isFinite(Date.parse(data.fetchedAt))||
  data.positions.some((p:unknown)=>!p||typeof (p as {proxyWallet?:unknown}).proxyWallet!=="string"||(p as {proxyWallet:string}).proxyWallet.toLowerCase()!==address.toLowerCase()))throw Error("Invalid portfolio response");
 return data as PortfolioResponse;
}
async function auxiliary<T>(url:string,signal?:AbortSignal,timeout=8000):Promise<T|null>{
 try{const response=await fetch(url,{cache:"no-store",signal:boundedSignal(signal,timeout)});return response.ok?await response.json() as T:null;}
 catch{return null;}
}
export async function fetchDashboardPortfolio<H,C>(address:string,threshold:number,minValue:number,signal?:AbortSignal){
 const query="?address="+encodeURIComponent(address);
 const [portfolio,history,change]=await Promise.all([
  fetchPortfolio(address,threshold,minValue,signal),
  auxiliary<H>("/api/portfolio-history"+query,signal,24000),
  auxiliary<C>("/api/position-change"+query,signal),
 ]);
 return {portfolio,history,change};
}
