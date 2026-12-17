import type {PortfolioHistoryMetrics} from "./portfolio-history";

export function formatPercent(value:number|null|undefined,digits=1):string {
  return typeof value==="number"&&Number.isFinite(value)?(value*100).toFixed(digits)+"%":"—";
}
export function formatNumber(value:number|null|undefined,digits=2):string {
  return typeof value==="number"&&Number.isFinite(value)?value.toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits}):"—";
}
export function formatUsd(value:number|null|undefined):string {
  return typeof value==="number"&&Number.isFinite(value)?"$"+formatNumber(value):"—";
}
export function shortenAddress(address:string):string {
  return address.length>12?address.slice(0,6)+"..."+address.slice(-4):address;
}

/** Keep labels honest when the exact reference date is missing. */
export function historyPeriodDisplay(metrics:PortfolioHistoryMetrics|null|undefined,days:7|30,en:boolean){
  const key=days===7?"d7":"d30";
  const reference=metrics?.cashFlow?.periods?.[key];
  const actualDays=reference?.calendarDays??days;
  const issue=metrics?.cashFlow?.periodIssues?.[key];
  const note=reference&&actualDays!==days
    ? (en?`Actual span: ${reference.elapsedDays.toFixed(2)} days`:`实际间隔：${reference.elapsedDays.toFixed(2)} 天`)
    : issue==="missing_baseline"?(en?"No eligible baseline within 3 extra days":"基准日及前3日无有效快照")
    : issue==="unverified_return"?(en?"Return inputs incomplete or unverified":"收益计算数据不足或未通过校验"):undefined;
  return {days:actualDays,note,reference};
}
