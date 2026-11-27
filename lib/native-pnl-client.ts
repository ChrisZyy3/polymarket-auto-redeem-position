import {config} from "./config";
import {readPublicJson} from "./public-api-reader";
import {parseNativePnl,recentDailyPnl} from "./native-pnl";
export async function fetchNativePnl(address:string,fetcher?:typeof fetch){
 if(!/^0x[0-9a-f]{40}$/i.test(address))throw Error("Invalid wallet");
 const url=new URL("/v2/user-pnl",config.polymarketDataApiBaseUrl);
 url.searchParams.set("user",address);
 url.searchParams.set("interval","all");
 url.searchParams.set("fidelity","1d");
 const result=await readPublicJson("pnl",url,{fetcher});
 const now=Date.now(),series=parseNativePnl(result.data,address,now);
 return series?recentDailyPnl(series,now):null;
}
