import {calculateHistoryMetrics,type PortfolioSnapshot,type PortfolioHistoryMetrics} from "./portfolio-history";
import {shanghaiCalendarDay} from "./position-change";
import {readCashFlowCoverage,type CashFlowCoverage,type CashFlow} from "./cash-flow";
const DAY=86400000, at=(s:PortfolioSnapshot)=>Date.parse(s.recordedAt);
const day=(s:PortfolioSnapshot)=>shanghaiCalendarDay(new Date(s.recordedAt));
const signed=(f:CashFlow)=>f.type==="DEPOSIT"?f.amount:-f.amount;
type Period={rate:number|null;pnl:number|null;annual:number|null;deposits:number|null;withdrawals:number|null;flows:CashFlow[]};
const missing=():Period=>({rate:null,pnl:null,annual:null,deposits:null,withdrawals:null,flows:[]});
export function dietzSegment(start:PortfolioSnapshot,end:PortfolioSnapshot,c:CashFlowCoverage|undefined){
 const a=at(start),b=at(end);
 if(!c||c.address!==start.address.toLowerCase()||c.address!==end.address.toLowerCase()||
   !Number.isFinite(a)||!Number.isFinite(b)||b<=a||c.start>a||c.end<b)return null;
 // Second-resolution timestamps cannot establish order relative to a
 // subsecond snapshot in the same second. Suppress ambiguous windows.
 if(c.flows.some(f=>f.timestamp===Math.floor(a/1000)*1000||f.timestamp===Math.floor(b/1000)*1000))return null;
 const flows=c.flows.filter(f=>f.timestamp>a&&f.timestamp<b);
 const deposits=flows.reduce((n,f)=>n+(f.type==="DEPOSIT"?f.amount:0),0);
 const withdrawals=flows.reduce((n,f)=>n+(f.type==="WITHDRAWAL"?f.amount:0),0);
 return {deposits,withdrawals,flows,pnl:end.totalBalance-start.totalBalance-deposits+withdrawals,
  capital:start.totalBalance+flows.reduce((n,f)=>n+signed(f)*(b-f.timestamp)/(b-a),0)};
}
/** Annualized money-weighted return; only report a unique-sign-change root. */
export function moneyWeightedAnnualized(start:PortfolioSnapshot,end:PortfolioSnapshot,flows:CashFlow[]):number|null{
 const a=at(start),b=at(end);if(b-a<DAY||start.totalBalance<=0||end.totalBalance<0)return null;
 const entries=[{t:a,v:-start.totalBalance},...flows.map(f=>({t:f.timestamp,v:-signed(f)})),{t:b,v:end.totalBalance}].sort((x,y)=>x.t-y.t);
 const grouped=new Map<number,number>();for(const e of entries)grouped.set(e.t,(grouped.get(e.t)??0)+e.v);
 const seq=[...grouped].map(([t,v])=>({t,v})).filter(e=>e.v!==0);
 if(seq.filter((e,i)=>i>0&&Math.sign(e.v)!==Math.sign(seq[i-1].v)).length!==1)return null;
 const npv=(x:number)=>seq.reduce((n,e)=>n+e.v*Math.exp(-x*(e.t-a)/(365*DAY)),0);
 let lo=-20,hi=20,fl=npv(lo),fh=npv(hi);
 if(!Number.isFinite(fl)||!Number.isFinite(fh)||Math.sign(fl)===Math.sign(fh))return null;
 for(let i=0;i<120;i++){const mid=(lo+hi)/2,f=npv(mid);if(!Number.isFinite(f))return null;
  if(Math.sign(f)===Math.sign(fl)){lo=mid;fl=f;}else hi=mid;}
 const result=Math.expm1((lo+hi)/2);return Number.isFinite(result)?result:null;
}
export function adjustedHistoryMetrics(snapshots:PortfolioSnapshot[],walletSnapshots:PortfolioSnapshot[],addresses:string[],coverages:CashFlowCoverage[],now=new Date()):PortfolioHistoryMetrics{
 const ordered=snapshots.filter(s=>Number.isFinite(at(s))&&Number.isFinite(s.totalBalance)&&s.totalBalance>=0&&at(s)<=now.getTime()).sort((a,b)=>at(a)-at(b));
 const raw=calculateHistoryMetrics(ordered,now),first=ordered[0],latest=ordered.at(-1);
 const accounts=[...new Set(addresses.map(a=>a.toLowerCase()))],byDay=new Map<string,PortfolioSnapshot>();
 for(const row of walletSnapshots){if(!Number.isFinite(at(row)))continue;const k=row.address.toLowerCase()+":"+day(row),old=byDay.get(k);if(!old||at(row)>at(old))byDay.set(k,row);}
 const coverageMap=new Map(coverages.map(c=>[c.address,c]));
 const period=(start:PortfolioSnapshot|undefined,end:PortfolioSnapshot|undefined):Period=>{
  if(!start||!end||!accounts.length||at(end)<=at(start))return missing();
  const rows=ordered.filter(s=>at(s)>=at(start)&&at(s)<=at(end));
  let pnl=0,deposits=0,withdrawals=0,factor=1,rateKnown=true;
  const flows:CashFlow[]=[];
  for(let i=1;i<rows.length;i++){
   let stepPnl=0,capital=0;
   for(const address of accounts){
    const a=byDay.get(address+":"+day(rows[i-1])),b=byDay.get(address+":"+day(rows[i]));
    if(!a||!b)return missing();
    const s=dietzSegment(a,b,coverageMap.get(address));if(!s)return missing();
    stepPnl+=s.pnl;capital+=s.capital;deposits+=s.deposits;withdrawals+=s.withdrawals;flows.push(...s.flows);
   }
   pnl+=stepPnl;
   const f=1+stepPnl/capital;
   if(!Number.isFinite(capital)||capital<=0||!Number.isFinite(f)||f<0)rateKnown=false;else factor*=f;
  }
  if(![pnl,deposits,withdrawals].every(Number.isFinite))return missing();
  const rate=rateKnown&&Number.isFinite(factor)?factor-1:null,elapsed=(at(end)-at(start))/DAY;
  const annual=rate!==null&&elapsed>0?Math.pow(1+rate,365/elapsed)-1:null;
  return {rate,pnl,annual:annual!==null&&Number.isFinite(annual)?annual:null,deposits,withdrawals,flows};
 };
 const lookback=(n:number)=>latest?[...ordered].reverse().find(s=>at(s)<=at(latest)-n*DAY):undefined;
 const one=period(ordered.find(s=>s.recordedAt===raw.yesterdayRecordedAt),latest&&day(latest)===shanghaiCalendarDay(now)?latest:undefined);
 const seven=period(lookback(7),latest),thirty=period(lookback(30),latest),all=period(first,latest);
 const status=all.pnl!==null?"complete":one.pnl!==null||seven.pnl!==null||thirty.pnl!==null?"partial":"unavailable";
 return {...raw,change1d:one.rate,balanceChange1d:one.pnl,change7d:seven.rate,balanceChange7d:seven.pnl,annualized7d:seven.annual,
  change30d:thirty.rate,balanceChange30d:thirty.pnl,annualized30d:thirty.annual,
  changeSinceStart:all.rate,balanceChangeSinceStart:all.pnl,annualizedSinceStart:all.annual,
  cashFlow:{method:"modified-dietz-linked",status,source:"polymarket-activity-v2",
   depositsSinceStart:all.deposits,withdrawalsSinceStart:all.withdrawals,
   netDepositSinceStart:all.deposits!==null&&all.withdrawals!==null?all.deposits-all.withdrawals:null,
   moneyWeightedAnnualizedSinceStart:accounts.length===1&&first&&latest&&all.pnl!==null?moneyWeightedAnnualized(first,latest,all.flows):null}};
}
export async function loadAdjustedHistoryMetrics(snapshots:PortfolioSnapshot[],walletSnapshots:PortfolioSnapshot[],addresses:string[],now=new Date(),read=readCashFlowCoverage):Promise<PortfolioHistoryMetrics>{
 const coverages:CashFlowCoverage[]=[];
 const valid=snapshots.filter(s=>Number.isFinite(at(s))&&at(s)<=now.getTime()).sort((a,b)=>at(a)-at(b));
 if(valid.length>=2){
  const first=day(valid[0]),last=day(valid.at(-1)!);
  for(const address of addresses){
   const rows=walletSnapshots.filter(s=>s.address.toLowerCase()===address.toLowerCase()&&Number.isFinite(at(s))&&day(s)>=first&&day(s)<=last).sort((a,b)=>at(a)-at(b));
   if(rows.length<2)continue;
   try{coverages.push(await read(address,at(rows[0]),at(rows.at(-1)!)));}catch(error){console.warn("cash_flow_coverage_unavailable",error instanceof Error&&["Invalid cash flow envelope","Unverified cash flow row","Ambiguous duplicate cash flow","Incomplete cash flow cursor","Cash flow pagination incomplete","Cash flow deadline"].includes(error.message)?error.message:"upstream_unavailable");/* unavailable is not zero */}
  }
 }
 return adjustedHistoryMetrics(snapshots,walletSnapshots,addresses,coverages,now);
}
