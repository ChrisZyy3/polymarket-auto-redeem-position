"use client";
import {ChevronDown,Info,AlertTriangle} from "lucide-react";
import type {CashFlowPerformanceInfo} from "@/lib/portfolio-history";
import {formatUsd,formatPercent} from "@/lib/dashboard-format";
const date=(value:string|null|undefined,en:boolean)=>value?new Date(value).toLocaleDateString(en?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"short",day:"numeric"}):"—";
export function CashFlowDetails({info,isEnglish:en,aggregate=false}:{info:CashFlowPerformanceInfo;isEnglish:boolean;aggregate?:boolean}){
 const v=info.valuation,ledger=info.ledger;
 const warning=v?.latestRejected?(en?"Latest valuation rejected; returns through ":"最新快照未通过校验；收益截至 ")+date(v.performanceThrough,en):null;
 const mismatch=!!ledger?.mismatch;
 const incomplete=info.status!=="complete";
 const alert=warning??(mismatch?(en?"Cash-flow discrepancy; affected returns unavailable.":"资金流水存在差异，相关收益不可用。"):incomplete?(en?"Some returns unavailable; cash-flow coverage incomplete.":"部分收益不可用，资金流水覆盖不足。"):null);
 const rows:[string,string][]=[
  [en?"Deposits":"入金",formatUsd(info.depositsSinceStart)],
  [en?"Withdrawals":"出金",formatUsd(info.withdrawalsSinceStart)],
  [en?"Net deposits":"净入金",formatUsd(info.netDepositSinceStart)],
 ];
 if(info.moneyWeightedAnnualizedSinceStart!=null)rows.push([en?"Money-weighted annualized (XIRR)":"资金加权年化（XIRR）",formatPercent(info.moneyWeightedAnnualizedSinceStart,2)]);
 if(info.nav)rows.push([en?"Estimated NAV (base 100)":"估算净值（基准100）",info.nav.points.at(-1)?.index.toFixed(3)??"—"],[en?"Max observed drawdown":"最大观测回撤",formatPercent(info.nav.maxDrawdown,2)]);
 if(aggregate&&info.matchedInternalTransfers!=null)rows.push([en?"Matched internal transfers":"已配对内部划转",formatUsd(info.matchedInternalTransfers)]);
 if(ledger)rows.push([en?"Durable ledger":"持久化账本",ledger.wallets+"/"+ledger.requested],[en?"Official match / mismatch / unavailable":"官方匹配 / 差异 / 不可用",ledger.matched+"/"+ledger.mismatch+"/"+ledger.unavailable]);
 if(v)rows.push([en?"Performance through":"收益参考日期",date(v.performanceThrough,en)],[en?"Excluded valuation days":"排除的快照日",String(v.excludedDays)],[en?"Extended / activity-screened days":"较长窗口 / 活动核查通过",String(v.longWindowDays??0)+" / "+String(v.activityCheckedDays??0)]);
 if(info.legacySnapshotCount!==undefined)rows.push([en?"Legacy snapshots":"旧版快照",String(info.legacySnapshotCount)]);
 return <div className="ui-performance-footer">
  {alert&&<p role="status" className="ui-performance-alert"><AlertTriangle size={14} aria-hidden="true"/><span>{alert}{warning&&mismatch?(en?" · Cash-flow discrepancy.":" · 存在资金流水差异。"):""}</span></p>}
  <details className="ui-performance-details">
   <summary><Info size={14} aria-hidden="true"/><span>{en?"Cash-flow details":"资金流与计算详情"}</span><ChevronDown size={14} className="ui-performance-chevron" aria-hidden="true"/></summary>
   <dl className="ui-performance-detail-grid">{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd className="ui-number">{value}</dd></div>)}</dl>
   <p className="ui-risk-note">{en?"Investment P/L excludes reported deposits and withdrawals. Linked Modified Dietz is an estimate, not exact TWR. Indexed flows are not independently reconciled.":"投资盈亏扣除记录的入金、加回出金；链式 Modified Dietz 为估算，并非精确 TWR。索引流水尚未独立对账。"}</p>
   {(v?.longWindowDays??0)>0&&<p className="ui-risk-note">{en?"Extended windows use indexed activity screening, not atomic valuations. Missing or conflicting evidence is excluded from return endpoints.":"较长采集窗口依据索引活动核查，仍是非原子估值；证据缺失或存在冲突时不用于收益计算端点。"}</p>}
   {aggregate&&<p className="ui-risk-note">{en?"Common snapshot days only; staggered wallet valuations are approximate.":"仅汇总共同快照日，错峰估值为近似。"}</p>}
   {(ledger?.providerMissing??0)>0&&<p className="ui-risk-note">{en?"Official cash-flow fields unavailable for ":"官方资金流字段不可用："}{ledger!.providerMissing}/{ledger!.requested}{en?" wallets.":" 个钱包。"}</p>}
   {info.periods&&<p className="ui-risk-note">{(["d7","d30"] as const).map(k=>info.periods?.[k]?(info.periods[k]!.calendarDays??Number(k.slice(1)))+"D: "+info.periods[k]!.elapsedDays.toFixed(2)+(en?" days":" 天"):"").filter(Boolean).join(" · ")}</p>}
  </details>
 </div>;
}
