"use client";
import {useState} from "react";
import type {OrderIntelligence,OrderFilter} from "@/lib/order-intelligence";
import {formatUsd,formatPercent,formatNumber} from "@/lib/dashboard-format";
export function OrderIntelligencePanel({data,language,filter,onFilter}:{data:OrderIntelligence;language:"zh"|"en";filter:OrderFilter;onFilter:(v:OrderFilter)=>void}){
 const en=language==="en",[showAll,setShowAll]=useState(false);
 const items=[
  {label:en?"SELL coverage":"SELL 挂单覆盖率",value:formatPercent(data.coverage),hint:en?"Visible active holdings":"可见未赎回仓位"},
  {label:en?"Potential SELL proceeds":"待成交 SELL 回款",value:formatUsd(data.sellGross),hint:en?"Full fill, before fees":"按全部成交估算，未扣费用"},
  {label:en?"Open BUY notional":"未成交 BUY 金额",value:formatUsd(data.buyGross),hint:en?"Not an on-chain cash balance":"限价名义金额，非链上余额"},
  {label:en?"Orders to review":"待核对订单",value:data.ready?String(data.reviewCount):"—",hint:data.ready?(en?data.expiringCount+" expiring · "+data.partialCount+" partial":data.expiringCount+" 笔即将过期 · "+data.partialCount+" 笔部分成交"):"—"}
 ];
 const filters:{key:OrderFilter;zh:string;en:string;count:number}[]=[
 {key:"all",zh:"全部",en:"All",count:data.orders.length},{key:"review",zh:"待核对",en:"Review",count:data.reviewCount},
 {key:"partial",zh:"部分成交",en:"Partial",count:data.partialCount},{key:"expiring",zh:"到期提醒",en:"Expiry",count:data.orders.filter(o=>o.issues.includes("expiring")||o.issues.includes("deadline_elapsed")).length},
 {key:"local",zh:"本机记录",en:"Local receipts",count:data.orders.filter(o=>o.source==="local_verified").length},{key:"unknown",zh:"来源未核实",en:"Unverified origin",count:data.orders.filter(o=>o.source==="unknown").length}];
 return <section className="ui-order-insights" aria-label={en?"Order diagnostics":"订单诊断"}>
   <div className="ui-order-insight-grid">{items.map(item=><div key={item.label} className="ui-order-insight-cell">
    <p className="ui-metric-label">{item.label}</p><p className="ui-risk-value">{item.value}</p><p className="ui-risk-note">{item.hint}</p>
   </div>)}</div>
   {data.ready&&!data.positionReady&&<p role="status" className="ui-balance-notice">{en?"Refresh the matching wallet's positions (within 10 min) for coverage, target prices and uncovered shares. Order-only totals remain available.":"请重新查询当前钱包的持仓（10 分钟内），以计算覆盖率、目标价及未覆盖份额。挂单金额仍可查看。"}</p>}
   {data.ready&&data.positionReady&&<div className="ui-order-gaps">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="ui-section-label">{en?"Position coverage check":"仓位覆盖检查"} · {data.gaps.length}</h4><span className="ui-risk-note">{en?"Snapshot only, not executable quantity":"仅快照差额，非可执行份额"}</span></div>
    {data.gaps.length===0?<p className="ui-risk-note mt-2">{en?"No uncovered amount ≥ 0.01 shares among valid visible positions.":"有效可见仓位中未发现 ≥0.01 份的未覆盖份额。"}</p>:<div className="mt-2 space-y-2">{(showAll?data.gaps:data.gaps.slice(0,3)).map(g=><div key={g.asset} className="ui-order-gap-row">
     <div className="min-w-0"><p className="break-words text-xs font-medium">{g.title} · {g.outcome}</p><p className="ui-risk-note">{g.kind==="oversubscribed"?(en?"Reservations exceed position; verify manually":"挂单份额超过持仓，需人工核对"):(en?"Not covered by observed SELL orders":"未被已读取的 SELL 挂单覆盖")}</p></div>
     <div className="shrink-0 text-right"><p className="ui-number text-sm font-semibold">{formatNumber(g.shares,2)}</p><p className="ui-risk-note">{formatUsd(g.uncoveredValue)}</p></div>
    </div>)}</div>}
    {data.gaps.length>3&&<button type="button" className="ui-button-quiet mt-2 px-2 py-1.5 text-xs" onClick={()=>setShowAll(v=>!v)}>{showAll?(en?"Show less":"收起"):(en?"Show all":"查看全部")}</button>}
   </div>}
   <div role="group" aria-label={en?"Order filters":"订单筛选"} className="ui-filter-options mt-3">
    {filters.map(o=><button type="button" className="ui-filter-chip" aria-pressed={filter===o.key} key={o.key} disabled={!data.ready} onClick={()=>onFilter(o.key)}>{en?o.en:o.zh} <span>{data.ready?o.count:"—"}</span></button>)}
   </div>
   <p className="ui-risk-note mt-2">{en?"Read-only diagnostics. Local receipt means a matching order was verified in this browser, not proof of external origin for other orders. No cancel or replacement is triggered.":"只读诊断。本机记录仅代表此浏览器曾精确回读该订单，其余来源未核实。不触发撤单或重新挂单。"}</p>
 </section>;
}
