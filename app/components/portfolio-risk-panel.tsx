"use client";
import {useEffect,useState} from "react";
import type {PortfolioSummary} from "@/lib/portfolio-intelligence";
import {sellCoverage} from "@/lib/portfolio-intelligence";
import type {EnrichedPosition} from "@/lib/types";
import type {ClobOrder} from "@/lib/browser-clob";
import {formatPercent,formatUsd} from "@/lib/dashboard-format";
import {CollapsibleCard} from "./collapsible-card";
export function PortfolioRiskPanel({summary,positions,orders=null,ordersReady=false,observedAt,wallet="",language,aggregate=false}:{
 summary:PortfolioSummary;positions:EnrichedPosition[];orders?:ClobOrder[]|null;ordersReady?:boolean;observedAt?:number;wallet?:string;language:"zh"|"en";aggregate?:boolean;
}){
 const en=language==="en";
 const [clock,setClock]=useState(Date.now);
 useEffect(()=>{setClock(Date.now());const timer=window.setInterval(()=>setClock(Date.now()),15000);return()=>window.clearInterval(timer);},[observedAt]);
 const fresh=ordersReady&&typeof observedAt==="number"&&clock-observedAt<300000&&observedAt<=clock;
 const coverage=aggregate?null:sellCoverage(positions,orders,fresh,wallet);
 const top=summary.eventExposures[0],total=summary.totalBalance;
 const weight=(value:number)=>total!==null&&total>0&&summary.activeValue!==null?value/total:null;
 const aprCoverage=summary.activeValue!==null&&summary.activeValue>0?summary.aprKnownValue/summary.activeValue:null;
 return <CollapsibleCard cardId={aggregate?"accounts.risk":"portfolio.risk"} title={en?"Risk & coverage":"风险与覆盖率"} language={language} summary={(en?"Largest event ":"最大事件 ")+formatPercent(top?weight(top.value):weight(0))+" · APR "+formatPercent(aprCoverage)} className="ui-risk-panel ui-card-padded">
   <p className="ui-risk-note">{en?"Gross event exposure · not a probability estimate":"按事件合计的名义风险敞口 · 非胜率预测"}</p>
   <div className="ui-risk-grid">
     <div><p className="ui-metric-label">{en?"Largest event / assets":"最大事件 / 总资产"}</p><p className="ui-risk-value">{formatPercent(top?weight(top.value):weight(0))}</p><p className="ui-risk-note break-words" title={top?.label}>{top?.label??"—"}</p></div>
     <div><p className="ui-metric-label">{en?"Top 3 events / assets":"前三事件 / 总资产"}</p><p className="ui-risk-value">{formatPercent(weight(summary.eventExposures.slice(0,3).reduce((s,p)=>s+p.value,0)))}</p><p className="ui-risk-note">{en?"Includes small positions":"包含小额仓位"}</p></div>
     <div><p className="ui-metric-label">{en?"Known APR coverage":"APR 数据覆盖率"}</p><p className="ui-risk-value">{formatPercent(aprCoverage)}</p><p className="ui-risk-note">{formatUsd(summary.aprKnownValue)} / {formatUsd(summary.activeValue)}</p></div>
     <div><p className="ui-metric-label">{en?"SELL coverage":"SELL 挂单覆盖率"}</p><p className="ui-risk-value">{formatPercent(coverage)}</p><p className="ui-risk-note">{aggregate?(en?"Authenticate each wallet separately":"请逐钱包认证挂单"):(coverage===null?(en?"Read or refresh CLOB orders":"请读取或刷新 CLOB 挂单"):(en?"Visible positions, mark-value weighted":"可见仓位 · 按市值加权"))}</p></div>
   </div>
   <p className="ui-risk-note mt-2">{en?"Sum of conditional position gains (before fees/rewards): ":"单仓位条件剩余收益加总（未扣费用、不含奖励）："}<strong className="ui-number text-slate-100">{formatUsd(summary.conditionalRemainingProfit)}</strong> · {en?"Assumes each Outcome pays $1; not guaranteed or additive for mutually exclusive Outcomes.":"假设各方向均兑付 $1；非保证收益，互斥方向不能同时兑现。"}</p>
 </CollapsibleCard>;
}
