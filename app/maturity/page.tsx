import {MaturityWorkspace} from "@/app/components/maturity-workspace";
import {trackedPortfolioAccounts} from "@/lib/tracked-accounts";
export const dynamic="force-dynamic";
export default async function MaturityPage({searchParams}:{searchParams:Promise<{address?:string|string[]}>}){
 const query=await searchParams;
 const selected=typeof query.address==="string"&&/^0x[0-9a-f]{40}$/i.test(query.address)?query.address.toLowerCase():null;
 let addresses:string[]=[];
 try{addresses=[...new Set(trackedPortfolioAccounts().map(a=>a.toLowerCase()))];}catch{/* An explicit valid address still works. */}
 return <MaturityWorkspace addresses={addresses} initialAddress={selected}/>;
}
