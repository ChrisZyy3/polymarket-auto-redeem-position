"use client";
import { Search, X } from "lucide-react";
import type {EnrichedPosition} from "@/lib/types";
import {filterPortfolioPositions,type PositionFilter} from "@/lib/portfolio-intelligence";
const options: {key:PositionFilter;zh:string;en:string}[]=[
 {key:"all",zh:"全部",en:"All"},{key:"lowApr",zh:"低 APR",en:"Low APR"},
 {key:"soon",zh:"7日内到期",en:"Due in 7d"},{key:"loss",zh:"亏损",en:"Loss"},
 {key:"redeemable",zh:"可赎回",en:"Redeemable"},{key:"unknown",zh:"待核实",en:"Unknown"}
];
export function PositionFilters({positions,search,filter,threshold,language,onSearch,onFilter}:{
 positions:EnrichedPosition[];search:string;filter:PositionFilter;threshold:number;language:"zh"|"en";
 onSearch:(v:string)=>void;onFilter:(v:PositionFilter)=>void;
}){
 const en=language==="en";
 return <div className="ui-position-filters">
   <div className="relative min-w-0 flex-1">
     <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/>
     <input className="ui-input h-10 w-full pl-9 pr-10 text-sm" aria-label={en?"Search positions":"搜索仓位"} placeholder={en?"Market, outcome or wallet":"搜索市场、方向或钱包"} value={search} onChange={e=>onSearch(e.target.value)}/>
     {search&&<button type="button" aria-label={en?"Clear search":"清除搜索"} onClick={()=>onSearch("")} className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center"><X className="h-4 w-4"/></button>}
   </div>
   <div role="group" aria-label={en?"Position filters":"仓位快捷筛选"} className="ui-filter-options">
     {options.map(option=><button type="button" key={option.key} aria-pressed={filter===option.key} onClick={()=>onFilter(option.key)} className="ui-filter-chip">
       {en?option.en:option.zh} <span className="ui-number">{filterPortfolioPositions(positions,search,option.key,threshold).length}</span>
     </button>)}
   </div>
   {(search||filter!=="all")&&<button type="button" className="ui-button-quiet px-3 py-2 text-xs" onClick={()=>{onSearch("");onFilter("all");}}>{en?"Reset":"重置"}</button>}
 </div>;
}
