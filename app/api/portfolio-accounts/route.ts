import {NextRequest,NextResponse} from "next/server";
import {trackedPortfolioAccounts} from "@/lib/tracked-accounts";
import {resolveHistorySource} from "@/lib/history-source";
import {readPortfolioHistoryFromRawUrl} from "@/lib/github-history-store";
import {readPortfolioHistory} from "@/lib/portfolio-history-file";
import {aggregateCompleteHistory} from "@/lib/aggregate-history";
import {mergePrimarySnapshot,type PortfolioHistory} from "@/lib/portfolio-history";
import {readPortfolioHistoryFromCloudflare} from "@/lib/cloudflare-history-store";
import {loadAdjustedHistoryMetrics} from "@/lib/cash-flow-performance";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const headers={"Cache-Control":"no-store, max-age=0"};
 try{
  const addresses=trackedPortfolioAccounts();
  if(request.nextUrl.searchParams.get("registry")==="1")return NextResponse.json({addresses,history:null},{headers});
  try{
   const source=resolveHistorySource();
   const [backup,primary]=await Promise.allSettled([source.kind==="github"?readPortfolioHistoryFromRawUrl(source):readPortfolioHistory(),readPortfolioHistoryFromCloudflare()]);
   if(backup.status==="rejected"&&primary.status==="rejected")throw backup.reason;
   let history:PortfolioHistory=backup.status==="fulfilled"?backup.value:{version:1,snapshots:[]};
   if(primary.status==="fulfilled")for(const row of primary.value.snapshots)history=mergePrimarySnapshot(history,row);
   const snapshots=aggregateCompleteHistory(history.snapshots,addresses);
   const metrics=await loadAdjustedHistoryMetrics(snapshots,history.snapshots,addresses);
   return NextResponse.json({addresses,history:{snapshots,metrics}},{headers});
  }catch{
   return NextResponse.json({addresses,history:null},{headers});
  }
 }catch{return NextResponse.json({error:"Tracked accounts unavailable"},{status:503,headers});}
}
