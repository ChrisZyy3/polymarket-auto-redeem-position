"use client";
import {useMemo,useState} from "react";
import {combineNativePnl,nativePnlPeriod,type NativePnlSeries,type PnlField,type PnlPeriod} from "@/lib/native-pnl";
import {formatUsd} from "@/lib/dashboard-format";
import {CollapsibleCard} from "./collapsible-card";
type Lang="zh"|"en";
const labels:Record<PnlField,[string,string]>={economic_pnl:["经济盈亏","Economic P/L"],realized_pnl:["已实现盈亏","Realized P/L"],unrealized_pnl:["未实现盈亏","Unrealized P/L"],cashflow_net:["净资金流","Net cash flow"],deposits:["充值","Deposits"],withdrawals:["提现","Withdrawals"],reward_income:["奖励收入","Reward income"],yield_income:["收益收入","Yield income"],maker_rebate:["Maker 返佣","Maker rebate"],taker_rebate:["Taker 返佣","Taker rebate"],fees_paid:["净费用（退费减收费）","Net fees (refunds − charges)"]};
const stamp=(ts:number,lang:Lang)=>new Date(ts*1000).toLocaleString(lang==="en"?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const signed=(value:number|null|undefined)=>value===null||value===undefined||!Number.isFinite(value)?"—":(value>0?"+":value<0?"−":"")+formatUsd(Math.abs(value));
export function NativePnlPanel({series,requested,language,now}:{series:NativePnlSeries[];requested:number;language:Lang;now:number}){
 const en=language==="en",[days,setDays]=useState<PnlPeriod>(7),[expanded,setExpanded]=useState(false);
 const complete=requested>0&&series.length===requested&&series.every(s=>s.points.length>0);
 const points=useMemo(()=>complete?combineNativePnl(series):[],[series,complete]);
 const latest=points.at(-1),period=nativePnlPeriod(points,days);
 const rows:PnlField[]=expanded?["economic_pnl","realized_pnl","unrealized_pnl","cashflow_net","reward_income","yield_income","maker_rebate","taker_rebate","fees_paid","deposits","withdrawals"]:["economic_pnl","realized_pnl","unrealized_pnl","cashflow_net","reward_income","yield_income","maker_rebate"];
 const stale=latest&&now-latest.timestamp*1000>48*3600000;
 return <CollapsibleCard cardId="maturity.pnl" title={en?"Investment P/L · native accounting":"投资收益 · 原生会计数据"} language={language} summary={(en?days+"d economic P/L ":days+"日经济盈亏 ")+signed(period?.values.economic_pnl)} className="ui-maturity-section ui-card-padded">
  <header className="flex flex-wrap items-start justify-between gap-3">
   <div><p className="ui-risk-note mt-1">{en?"Polymarket Data API v2 /user-pnl · UTC daily grid":"Polymarket Data API V2 /user-pnl · UTC 日频累计观察值"}</p></div>
   <div role="group" aria-label={en?"P/L period":"收益周期"} className="ui-segmented">{([1,7,30] as const).map(d=><button key={d} type="button" className="px-3 py-2 text-xs" aria-pressed={days===d} onClick={()=>setDays(d)}>{d}{en?"d":"日"}</button>)}</div>
  </header>
  <p className="ui-risk-note mt-3">{en?"Available wallet series":"已读取有效钱包序列"}：{series.filter(s=>s.points.length>0).length}/{requested} · {en?"Common observations":"共同时间点"}：{points.length}</p>
  {!latest&&<p role="status" className="ui-balance-notice">{en?"No complete common P/L observation. Missing account or fields are not treated as zero.":"没有完整共同盈亏时间点；账户或字段缺失不按零计算。"}</p>}
  {latest&&latest.cashflow_net===null&&<p role="status" className="ui-balance-notice">{en?"The source does not cover net cash flow at this common observation. Deposits/withdrawals and flow-adjusted return cannot be verified from this series.":"官方共同观察点未覆盖净资金流，充值提现及资金流校正收益率暂无法核实。"}</p>}
  {stale&&<p role="status" className="ui-balance-notice">{en?"Latest common P/L point is more than 48 hours old. Not live P/L.":"最新共同盈亏观察点已超过48小时，并非实时收益。"}</p>}
  {latest&&<p className="ui-risk-note mt-2">{en?"Latest observation":"最新观察时间"}：{stamp(latest.timestamp,language)} {en?"BJT":"北京时间"}{period?" · "+stamp(period.from,language)+" → "+stamp(period.to,language):en?" · Exact period baseline unavailable":" · 该周期精确基准缺失"}</p>}
  <div className="ui-native-pnl-grid mt-3">
   {(["economic_pnl","realized_pnl","reward_income"] as const).map(key=><div className="ui-native-pnl-cell" key={key}><p className="ui-metric-label">{en?days+"d "+labels[key][1]:days+"日 "+labels[key][0]}</p><p className="ui-risk-value">{signed(period?.values[key])}</p><p className="ui-risk-note">{en?"Cumulative":"累计"} {signed(latest?.[key])}</p></div>)}
  </div>
  <div className="mt-3 overflow-auto" role="region" aria-label={en?"P/L component table":"盈亏构成表"} tabIndex={0}>
   <table className="ui-table w-full min-w-[360px] text-sm"><thead><tr><th scope="col" className="px-3 py-2 text-left">{en?"Native field":"原生字段"}</th><th scope="col" className="px-3 py-2 text-right">{en?"Cumulative":"累计"}</th><th scope="col" className="px-3 py-2 text-right">{days}{en?"d change":"日变化"}</th></tr></thead><tbody>
    {rows.map(key=><tr key={key} className="border-b border-slate-800/50"><td className="px-3 py-2 text-xs">{labels[key][en?1:0]}</td><td className="ui-number px-3 py-2 text-right whitespace-nowrap">{signed(latest?.[key])}</td><td className="ui-number px-3 py-2 text-right whitespace-nowrap">{signed(period?.values[key])}</td></tr>)}
   </tbody></table>
  </div>
  <button type="button" className="ui-button-quiet mt-3 px-3 py-2 text-xs" aria-expanded={expanded} onClick={()=>setExpanded(x=>!x)}>{expanded?(en?"Fewer fields":"收起明细"):(en?"All accounting fields":"查看全部会计明细")}</button>
  <p className="ui-risk-note mt-3">{en?"Period values use exact UTC daily grid observations; trailing irregular intraday points are excluded; no interpolation or guessed flow adjustment. Components may overlap; do not add them to economic P/L. Native data is not an audited statement or a time-weighted return.":"周期变化取 UTC 日频累计观察值的差，排除不规则的日内尾点；不插值、不猜测充值提现调整。各盈亏字段可能重叠，不与经济盈亏重复加总；原生数据不是审计报表，也不是时间加权收益率。"}</p>
 </CollapsibleCard>;
}
