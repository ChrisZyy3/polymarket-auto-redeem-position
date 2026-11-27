import {NextRequest,NextResponse} from "next/server";
import {fetchCurrentPositions,fetchCashBalance,isValidEvmAddress} from "@/lib/polymarket";
import {makeMaturitySnapshot} from "@/lib/portfolio-maturity";
import {fetchNativePnl} from "@/lib/native-pnl-client";
import type {MaturityResponse} from "@/lib/maturity-response";
import {PublicApiError} from "@/lib/public-api-reader";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const address=request.nextUrl.searchParams.get("address")?.trim()??"";
 const headers:Record<string,string>={"Cache-Control":"no-store, max-age=0"};
 if(!isValidEvmAddress(address))return NextResponse.json({error:"Invalid wallet address"},{status:400,headers});
 const portfolioRequest=async()=>{
  const observedAt=new Date().toISOString();
  const [positions,cash]=await Promise.all([fetchCurrentPositions(address,0),fetchCashBalance(address).catch(()=>null)]);
  return makeMaturitySnapshot(address,positions,cash,observedAt);
 };
 const [portfolio,pnl]=await Promise.allSettled([portfolioRequest(),fetchNativePnl(address)]);
 const result:MaturityResponse={address:address.toLowerCase(),portfolio:portfolio.status==="fulfilled"?portfolio.value:null,pnl:pnl.status==="fulfilled"?pnl.value:null,issues:[]};
 if(!result.portfolio)result.issues.push("positions_unavailable");
 else if(result.portfolio.cash===null)result.issues.push("cash_unavailable");
 if(!result.pnl||result.pnl.points.length===0)result.issues.push("pnl_unavailable");
 const failures=[portfolio,pnl].flatMap(r=>r.status==="rejected"&&r.reason instanceof PublicApiError?[r.reason]:[]);
 const wait=Math.max(0,...failures.map(e=>e.retryAfterMs??0));
 if(wait>0){result.retryAfterMs=wait;headers["Retry-After"]=String(Math.ceil(wait/1000));}
 if(failures.some(e=>e.status===429))result.rateLimited=true;
 return NextResponse.json(result,{status:!result.portfolio&&!result.pnl?(result.rateLimited?429:503):200,headers});
}
