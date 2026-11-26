import type {PortfolioResponse} from "./portfolio-intelligence";
export async function fetchPortfolio(address:string,threshold:number,minValue=1,signal?:AbortSignal):Promise<PortfolioResponse>{
  const query=new URLSearchParams({address,aprThreshold:String(threshold),minValue:String(minValue)});
  const response=await fetch("/api/positions?"+query,{cache:"no-store",signal});
  const data=await response.json();
  if(!response.ok)throw new Error(typeof data.error==="string"?data.error:"Portfolio request failed");
  if(!data.summary||!Array.isArray(data.positions))throw new Error("Invalid portfolio response");
  return data as PortfolioResponse;
}
async function auxiliary<T>(url:string,signal?:AbortSignal):Promise<T|null>{
  try{const response=await fetch(url,{cache:"no-store",signal});return response.ok?await response.json() as T:null;}
  catch{return null;}
}
export async function fetchDashboardPortfolio<H,C>(address:string,threshold:number,minValue:number,signal?:AbortSignal){
  const query="?address="+encodeURIComponent(address);
  const [portfolio,history,change]=await Promise.all([
    fetchPortfolio(address,threshold,minValue,signal),
    auxiliary<H>("/api/portfolio-history"+query,signal),
    auxiliary<C>("/api/position-change"+query,signal),
  ]);
  return {portfolio,history,change};
}
