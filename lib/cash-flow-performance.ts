import {calculateHistoryMetrics,valuationWindowValid,valuationWindowNeedsActivityCheck,type PortfolioSnapshot,type PortfolioHistoryMetrics} from "./portfolio-history";
import {shanghaiCalendarDay} from "./position-change";
import {type CashFlowCoverage,type CashFlow} from "./cash-flow";
import {readLedgerCashFlowCoverage} from "./cash-flow-ledger-client";
import {readValuationActivity,valuationActivityKey,type WindowActivityEvidence,type WindowActivityStatus} from "./valuation-activity";
const LOOKBACK_GRACE_DAYS=3;
const DAY=86400000, at=(s:PortfolioSnapshot)=>Date.parse(s.recordedAt);
const day=(s:PortfolioSnapshot)=>shanghaiCalendarDay(new Date(s.recordedAt));
const signed=(f:CashFlow)=>f.type==="DEPOSIT"?f.amount:-f.amount;
type Period={rate:number|null;pnl:number|null;annual:number|null;deposits:number|null;withdrawals:number|null;flows:CashFlow[];internal:number|null;reference:{from:string;to:string;elapsedDays:number;calendarDays:number}|null;nav:NonNullable<NonNullable<PortfolioHistoryMetrics["cashFlow"]>["nav"]>|null};
const missing=():Period=>({rate:null,pnl:null,annual:null,deposits:null,withdrawals:null,flows:[],internal:null,reference:null,nav:null});
const flowKey=(f:CashFlow)=>[f.address.toLowerCase(),f.timestamp,f.type,f.transactionHash,f.amount].join(":");
/** Pair only unambiguous two-leg same-transaction indexed transfers. */
export function pairInternalTransfers(flows:CashFlow[]):Map<string,CashFlow>{
 const groups=new Map<string,CashFlow[]>(),pairs=new Map<string,CashFlow>();
 for(const f of flows){const k=[f.transactionHash,f.timestamp,f.amount].join(":");const group=groups.get(k)??[];group.push(f);groups.set(k,group);}
 for(const group of groups.values()){
  if(group.length!==2)continue;
  const [a,b]=group;if(a.type===b.type||a.address.toLowerCase()===b.address.toLowerCase())continue;
  pairs.set(flowKey(a),b);pairs.set(flowKey(b),a);
 }
 return pairs;
}
const windowEnd=(s:PortfolioSnapshot)=>Object.hasOwn(s,"captureWindow")?Date.parse(s.captureWindow?.endedAt??""):at(s);
const windowValid=valuationWindowValid;
const activityEligible=(s:PortfolioSnapshot,evidence:WindowActivityEvidence)=>!valuationWindowNeedsActivityCheck(s)||evidence.get(valuationActivityKey(s))==="clear";
function boundaryAmbiguous(s:PortfolioSnapshot,flows:CashFlow[]){
 const a=Math.floor(at(s)/1000)*1000,b=Math.floor(windowEnd(s)/1000)*1000;
 return flows.some(f=>f.timestamp>=a&&f.timestamp<=b);
}
export function dietzSegment(start:PortfolioSnapshot,end:PortfolioSnapshot,c:CashFlowCoverage|undefined,evidence:WindowActivityEvidence=new Map()){
 const a=at(start),b=at(end);
 if(!c||c.address!==start.address.toLowerCase()||c.address!==end.address.toLowerCase()||
   !Number.isFinite(a)||!Number.isFinite(b)||b<=a||!windowValid(start)||!windowValid(end)||!activityEligible(start,evidence)||!activityEligible(end,evidence)||c.start>a||c.end<windowEnd(end))return null;
 // Second-resolution timestamps cannot establish order relative to a
 // subsecond snapshot in the same second. Suppress ambiguous windows.
 if(boundaryAmbiguous(start,c.flows)||boundaryAmbiguous(end,c.flows))return null;
 const check=c.reconciliation;
 if(check?.status==="mismatch"){
  const blocked=check.conservativeRange?[check.conservativeRange]:check.unresolved??[check];
  if(blocked.some(range=>range.from<windowEnd(end)&&range.to>at(start)))return null;
 }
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
export function adjustedHistoryMetrics(snapshots:PortfolioSnapshot[],walletSnapshots:PortfolioSnapshot[],addresses:string[],coverages:CashFlowCoverage[],now=new Date(),evidence:WindowActivityEvidence=new Map()):PortfolioHistoryMetrics{
 const allOrdered=snapshots.filter(s=>Number.isFinite(at(s))&&Number.isFinite(s.totalBalance)&&s.totalBalance>=0&&at(s)<=now.getTime()).sort((a,b)=>at(a)-at(b));
 const raw=calculateHistoryMetrics(allOrdered,now);
 const accounts=[...new Set(addresses.map(a=>a.toLowerCase()))],byDay=new Map<string,PortfolioSnapshot>();
 for(const row of walletSnapshots){if(!Number.isFinite(at(row)))continue;const k=row.address.toLowerCase()+":"+day(row),old=byDay.get(k);if(!old||at(row)>at(old))byDay.set(k,row);}
 // Use the most recent actual wallet snapshots for a common day. Invalid
 // observations stay in the asset chart but cannot act as return endpoints.
 const ordered=allOrdered.filter(s=>accounts.length>0&&accounts.every(address=>{
  const row=byDay.get(address+":"+day(s));
  return !!row&&windowValid(row)&&windowEnd(row)<=now.getTime()&&activityEligible(row,evidence);
 }));
 const first=ordered[0],latest=ordered.at(-1),rawLatest=allOrdered.at(-1);
 const longDays=allOrdered.filter(s=>accounts.some(address=>{
  const row=byDay.get(address+":"+day(s));return !!row&&valuationWindowNeedsActivityCheck(row);
 }));
 const checkedDays=longDays.filter(s=>accounts.every(address=>{
  const row=byDay.get(address+":"+day(s));return !!row&&activityEligible(row,evidence);
 }));
 const valuation={latestSnapshotAt:rawLatest?.recordedAt??null,performanceThrough:latest?.recordedAt??null,
  excludedDays:allOrdered.length-ordered.length,latestRejected:!!rawLatest&&rawLatest!==latest,
  longWindowDays:longDays.length,activityCheckedDays:checkedDays.length,activityUncertainDays:longDays.length-checkedDays.length};
 const coverageFor=(address:string,a:PortfolioSnapshot,b:PortfolioSnapshot)=>coverages.find(c=>c.address===address&&c.start<=at(a)&&c.end>=windowEnd(b));
 const uniqueFlows=[...new Map(coverages.flatMap(c=>c.flows).filter(f=>accounts.includes(f.address.toLowerCase())).map(f=>[flowKey(f),f])).values()];
 const pairs=pairInternalTransfers(uniqueFlows);
 const period=(start:PortfolioSnapshot|undefined,end:PortfolioSnapshot|undefined):Period=>{
  if(!start||!end||!accounts.length||at(end)<=at(start))return missing();
  const rows=ordered.filter(s=>at(s)>=at(start)&&at(s)<=at(end));
  let pnl=0,deposits=0,withdrawals=0,factor=1,rateKnown=true,internal=0,peak=100,maxDrawdown=0;
  const points=[{recordedAt:start.recordedAt,index:100,drawdown:0}];
  const flows:CashFlow[]=[];
  for(let i=1;i<rows.length;i++){
   let stepPnl=0,capital=0;
   const stepFlows:CashFlow[]=[];
   const weights=new Map<string,number>();
   for(const address of accounts){
    const a=byDay.get(address+":"+day(rows[i-1])),b=byDay.get(address+":"+day(rows[i]));
    if(!a||!b)return missing();
    const s=dietzSegment(a,b,coverageFor(address,a,b),evidence);if(!s)return missing();
    stepPnl+=s.pnl;capital+=s.capital;deposits+=s.deposits;withdrawals+=s.withdrawals;flows.push(...s.flows);stepFlows.push(...s.flows);
    for(const f of s.flows)weights.set(flowKey(f),signed(f)*(at(b)-f.timestamp)/(at(b)-at(a)));
   }
   const stepKeys=new Set(stepFlows.map(flowKey));
   for(const f of stepFlows){const other=pairs.get(flowKey(f));if(other&&!stepKeys.has(flowKey(other)))return missing();
    if(other){capital-=weights.get(flowKey(f))??0;
     if(f.type==="DEPOSIT"){internal+=f.amount;deposits-=f.amount;withdrawals-=f.amount;}}}
   pnl+=stepPnl;
   const f=1+stepPnl/capital;
   if(!Number.isFinite(capital)||capital<=0||!Number.isFinite(f)||f<0)rateKnown=false;else factor*=f;
   if(rateKnown&&Number.isFinite(100*factor)){
    const index=100*factor;peak=Math.max(peak,index);
    const drawdown=peak>0?index/peak-1:0;maxDrawdown=Math.min(maxDrawdown,drawdown);
    points.push({recordedAt:rows[i].recordedAt,index,drawdown});
   }
  }
  if(![pnl,deposits,withdrawals].every(Number.isFinite))return missing();
  const rate=rateKnown&&Number.isFinite(factor)?factor-1:null,elapsed=(at(end)-at(start))/DAY;
  const annual=rate!==null&&elapsed>0?Math.pow(1+rate,365/elapsed)-1:null;
  return {rate,pnl,annual:annual!==null&&Number.isFinite(annual)?annual:null,deposits,withdrawals,flows,internal,reference:{from:start.recordedAt,to:end.recordedAt,elapsedDays:elapsed,calendarDays:(Date.parse(day(end))-Date.parse(day(start)))/DAY},nav:rate!==null&&points.length===rows.length?{points,maxDrawdown}:null};
 };
 // Prefer exact Beijing calendar day; only extend to an older eligible day.
 const lookback=(n:number)=>{
  if(!latest)return undefined;
  for(let extra=0;extra<=LOOKBACK_GRACE_DAYS;extra++){
   const target=shanghaiCalendarDay(new Date(at(latest)-(n+extra)*DAY));
   const baseline=ordered.find(s=>day(s)===target);
   if(baseline)return baseline;
  }
  return undefined;
 };
 const one=period(ordered.find(s=>s.recordedAt===raw.yesterdayRecordedAt),latest&&day(latest)===shanghaiCalendarDay(now)?latest:undefined);
 const baseline7=lookback(7),baseline30=lookback(30);
 const seven=period(baseline7,latest),thirty=period(baseline30,latest),all=period(first,latest);
 const periodIssues:NonNullable<NonNullable<PortfolioHistoryMetrics["cashFlow"]>["periodIssues"]>={};
 if(seven.rate===null)periodIssues.d7=baseline7?"unverified_return":"missing_baseline";
 if(thirty.rate===null)periodIssues.d30=baseline30?"unverified_return":"missing_baseline";
 const status=all.pnl!==null?"complete":one.pnl!==null||seven.pnl!==null||thirty.pnl!==null?"partial":"unavailable";
 const observed=coverages.filter(c=>c.storage==="durable"&&Number.isFinite(c.observedAt)).map(c=>c.observedAt!);
 const byWallet=new Map(coverages.map(c=>[c.address,c]));
 const ledger={wallets:accounts.filter(a=>byWallet.get(a)?.storage==="durable").length,requested:accounts.length,
  matched:accounts.filter(a=>byWallet.get(a)?.reconciliation?.status==="matched").length,
  mismatch:accounts.filter(a=>byWallet.get(a)?.reconciliation?.status==="mismatch").length,
  unavailable:accounts.filter(a=>!["matched","mismatch"].includes(byWallet.get(a)?.reconciliation?.status??"")).length,
  providerMissing:accounts.filter(a=>{const r=byWallet.get(a)?.reconciliation;return r?.status==="unavailable"&&(r.reason==="native_cashflow_fields_missing"||r.reason==="native_missing_cashflow_net");}).length,
  oldestObservedAt:observed.length?new Date(Math.min(...observed)).toISOString():null};
 return {...raw,change1d:one.rate,balanceChange1d:one.pnl,change7d:seven.rate,balanceChange7d:seven.pnl,annualized7d:seven.annual,
  change30d:thirty.rate,balanceChange30d:thirty.pnl,annualized30d:thirty.annual,
  changeSinceStart:all.rate,balanceChangeSinceStart:all.pnl,annualizedSinceStart:all.annual,
  cashFlow:{method:"modified-dietz-linked",status,source:"polymarket-activity-v2",verification:"indexed-only",valuation,
   legacySnapshotCount:walletSnapshots.filter(s=>accounts.includes(s.address.toLowerCase())&&!s.captureWindow).length,
   matchedInternalTransfers:all.internal,ledger,periods:{d1:one.reference,d7:seven.reference,d30:thirty.reference,sinceStart:all.reference},periodIssues,nav:all.nav,
   depositsSinceStart:all.deposits,withdrawalsSinceStart:all.withdrawals,
   netDepositSinceStart:all.deposits!==null&&all.withdrawals!==null?all.deposits-all.withdrawals:null,
   moneyWeightedAnnualizedSinceStart:accounts.length===1&&first&&latest&&all.pnl!==null?moneyWeightedAnnualized(first,latest,all.flows):null}};
}
export async function loadAdjustedHistoryMetrics(snapshots:PortfolioSnapshot[],walletSnapshots:PortfolioSnapshot[],addresses:string[],now=new Date(),read=readLedgerCashFlowCoverage,readActivity=readValuationActivity):Promise<PortfolioHistoryMetrics>{
 const coverages:CashFlowCoverage[]=[],deadline=Date.now()+12000;
 const valid=snapshots.filter(s=>Number.isFinite(at(s))&&at(s)<=now.getTime()).sort((a,b)=>at(a)-at(b));
 if(valid.length>=2){
  const first=day(valid[0]),last=day(valid.at(-1)!);
  const relevant=walletSnapshots.filter(s=>addresses.some(a=>a.toLowerCase()===s.address.toLowerCase())&&Number.isFinite(at(s))&&day(s)>=first&&day(s)<=last);
  const commonStart=Math.min(...relevant.map(at)),commonEnd=Math.max(...relevant.map(windowEnd).filter(Number.isFinite));
  for(const address of addresses){
   const rows=walletSnapshots.filter(s=>s.address.toLowerCase()===address.toLowerCase()&&Number.isFinite(at(s))&&day(s)>=first&&day(s)<=last).sort((a,b)=>at(a)-at(b));
   if(rows.length<2||Date.now()>=deadline||!Number.isFinite(commonStart)||!Number.isFinite(commonEnd))continue;
   // Shared outer bounds let the aggregate identify both transfer legs even
   // when only one is inside a particular wallet's staggered interval.
   try{coverages.push(await read(address,commonStart,commonEnd,Math.min(6000,Math.max(1,deadline-Date.now()))));}
   catch(error){
    const msg=error instanceof Error?error.message:"unknown";
    console.warn("cash_flow_coverage_unavailable",["Invalid cash flow envelope","Unverified cash flow row","Ambiguous duplicate cash flow","Incomplete cash flow cursor","Cash flow pagination incomplete","Cash flow deadline"].includes(msg)?msg:"upstream_unavailable");
    // Never retry upstream cooldown/rate-limit failures immediately.
    if(["Unverified cash flow row","Ambiguous duplicate cash flow","Incomplete cash flow cursor","Cash flow pagination incomplete"].includes(msg)&&Date.now()<deadline){
     const recentDay=shanghaiCalendarDay(new Date(at(valid.at(-1)!)-(30+LOOKBACK_GRACE_DAYS)*DAY));
      const recentStart=Math.min(...relevant.filter(s=>day(s)>=recentDay).map(at));
     if(Number.isFinite(recentStart)&&recentStart>commonStart&&recentStart<at(rows.at(-1)!)){
      try{coverages.push(await read(address,recentStart,commonEnd,Math.min(4000,Math.max(1,deadline-Date.now()))));}catch{/* unknown remains unknown */}
     }
    }
   }
  }
 }
 // Rare extended windows only: latest first, at most six checks, a shared
 // four-second additional budget. No extra activity requests for normal days.
 const evidence=new Map<string,WindowActivityStatus>(),activityDeadline=Date.now()+4000;
 const wanted=new Set(addresses.map(a=>a.toLowerCase()));
 const slow=walletSnapshots.filter(s=>wanted.has(s.address.toLowerCase())&&at(s)<=now.getTime()&&valuationWindowNeedsActivityCheck(s)).sort((a,b)=>at(b)-at(a));
 for(const row of slow.slice(0,6)){
  const remaining=activityDeadline-Date.now();if(remaining<=0)break;
  try{evidence.set(valuationActivityKey(row),await readActivity(row,Math.min(2500,remaining)));}catch{/* uncertain remains unavailable */}
 }
 return adjustedHistoryMetrics(snapshots,walletSnapshots,addresses,coverages,now,evidence);
}
