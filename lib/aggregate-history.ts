import type {PortfolioSnapshot} from "./portfolio-history";
import {shanghaiCalendarDay} from "./position-change";
/** Only complete common Beijing days are emitted. No carry-forward or mixing different days. */
export function aggregateCompleteHistory(snapshots:PortfolioSnapshot[],addresses:string[]):PortfolioSnapshot[]{
 const wanted=new Set(addresses.map(a=>a.toLowerCase()));
 if(!wanted.size)return [];
 const days=new Map<string,Map<string,PortfolioSnapshot>>();
 for(const item of snapshots){
   const address=item.address.toLowerCase(),time=Date.parse(item.recordedAt);
   if(!wanted.has(address)||!Number.isFinite(time)||![item.totalBalance,item.positionsValue,item.availableBalance,item.positionCount].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0))continue;
   const date=shanghaiCalendarDay(new Date(time));
   const entries=days.get(date)??new Map<string,PortfolioSnapshot>();
   const previous=entries.get(address);
   if(!previous||Date.parse(previous.recordedAt)<time)entries.set(address,item);
   days.set(date,entries);
 }
 return [...days.values()].filter(day=>day.size===wanted.size).map(day=>{
   const items=[...day.values()];
   const sum=(pick:(s:PortfolioSnapshot)=>number)=>items.reduce((s,p)=>s+pick(p),0);
   return {address:"all",recordedAt:new Date(Math.max(...items.map(p=>Date.parse(p.recordedAt)))).toISOString(),
     totalBalance:sum(p=>p.totalBalance),positionsValue:sum(p=>p.positionsValue),
     availableBalance:sum(p=>p.availableBalance),positionCount:sum(p=>p.positionCount)};
 }).sort((a,b)=>Date.parse(a.recordedAt)-Date.parse(b.recordedAt));
}
