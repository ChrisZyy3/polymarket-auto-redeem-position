import {config} from "./config";
import {parseNativePnl,recentDailyPnl} from "./native-pnl";
export async function fetchNativePnl(address:string,fetcher:typeof fetch=fetch){
 if(!/^0x[0-9a-f]{40}$/i.test(address))throw Error("Invalid wallet");
 const url=new URL("/v2/user-pnl",config.polymarketDataApiBaseUrl);
 url.searchParams.set("user",address);
 url.searchParams.set("interval","all");
 url.searchParams.set("fidelity","1d");
 const response=await fetcher(url,{method:"GET",cache:"no-store",signal:AbortSignal.timeout(15000),redirect:"error"});
 if(!response.ok)throw Error("PnL API HTTP "+response.status);
 const now=Date.now(),series=parseNativePnl(await response.json(),address,now);
 return series?recentDailyPnl(series,now):null;
}
