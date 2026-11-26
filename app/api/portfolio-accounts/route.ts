import {NextResponse} from "next/server";
import {trackedPortfolioAccounts} from "@/lib/tracked-accounts";
import {resolveHistorySource} from "@/lib/history-source";
import {readPortfolioHistoryFromRawUrl} from "@/lib/github-history-store";
import {readPortfolioHistory} from "@/lib/portfolio-history-file";
import {aggregateCompleteHistory} from "@/lib/aggregate-history";
import {calculateHistoryMetrics} from "@/lib/portfolio-history";
export const dynamic="force-dynamic";
export async function GET(){
 const headers={"Cache-Control":"no-store, max-age=0"};
 try{
  const addresses=trackedPortfolioAccounts();
  try{
   const source=resolveHistorySource();
   const history=source.kind==="github"?await readPortfolioHistoryFromRawUrl(source):await readPortfolioHistory();
   const snapshots=aggregateCompleteHistory(history.snapshots,addresses);
   return NextResponse.json({addresses,history:{snapshots,metrics:calculateHistoryMetrics(snapshots)}},{headers});
  }catch{
   return NextResponse.json({addresses,history:null},{headers});
  }
 }catch{return NextResponse.json({error:"Tracked accounts unavailable"},{status:503,headers});}
}
