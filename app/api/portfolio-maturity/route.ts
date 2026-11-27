import {NextRequest,NextResponse} from "next/server";
import {fetchCurrentPositions,fetchCashBalance,isValidEvmAddress} from "@/lib/polymarket";
import {makeMaturitySnapshot} from "@/lib/portfolio-maturity";
import {fetchNativePnl} from "@/lib/native-pnl-client";
import type {MaturityResponse} from "@/lib/maturity-response";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const address=request.nextUrl.searchParams.get("address")?.trim()??"";
 const headers={"Cache-Control":"no-store, max-age=0"};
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
 return NextResponse.json(result,{status:!result.portfolio&&!result.pnl?503:200,headers});
}
