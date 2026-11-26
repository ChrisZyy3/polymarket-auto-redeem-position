"use client";
import {useMemo,useState} from "react";
import {formatUsd,formatNumber,formatPercent,shortenAddress} from "@/lib/dashboard-format";
import {CollapsibleCard} from "./collapsible-card";
import {MATURITY_BUCKETS,maturityBucket,type MaturityBucket,type MaturityRow,type MaturitySummary} from "@/lib/portfolio-maturity";
type Lang="zh"|"en";
const labels:Record<MaturityBucket,[string,string]>={d7:["7天内","Within 7d"],d14:["7–14天","7–14d"],d30:["14–30天","14–30d"],d60:["30–60天","30–60d"],later:["60天以上","Over 60d"],past:["已过预计日期","Past estimated date"],unknown:["日期待核实","Date unknown"],redeemable:["API标记可赎回","API redeemable"]};
const time=(ms:number,lang:Lang)=>new Date(ms).toLocaleString(lang==="en"?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
export function MaturityLadder({summary,rows,now,language,partial}:{summary:MaturitySummary|null;rows:MaturityRow[];now:number;language:Lang;partial:boolean}){
 const en=language==="en";
 const [filter,setFilter]=useState<MaturityBucket|"all">("all"),[search,setSearch]=useState("");
 const visible=useMemo(()=>{
  const term=search.trim().toLowerCase();
  return rows.filter(row=>(filter==="all"||maturityBucket(row,now)===filter)&&(!term||[row.title,row.outcome,row.wallet,row.slug].some(s=>s.toLowerCase().includes(term))))
    .sort((a,b)=>{
      const rank=(row:MaturityRow)=>{const k=maturityBucket(row,now);return k==="redeemable"?0:k==="past"?1:k==="unknown"?3:2;};
      return rank(a)-rank(b)||(a.estimatedEndMs??Infinity)-(b.estimatedEndMs??Infinity)||(b.markValue??0)-(a.markValue??0);
    });
 },[rows,filter,search,now]);
 const max=Math.max(0,...(summary?.buckets??[]).map(b=>b.markValue??0));
 return <>
  <CollapsibleCard cardId="maturity.ladder" title={en?"Maturity ladder":"资金到期分布"} language={language} summary={(en?"30d ":"30天内 ")+formatUsd(summary?.due30)} className="ui-maturity-section ui-card-padded">
   <header className="flex flex-wrap items-start justify-between gap-2"><div><p className="ui-risk-note mt-1">{en?"Disjoint rolling windows · current marked exposure, not cash proceeds":"不重叠的滚动期限区间 · 以当前市值计，并非预计到账金额"}</p></div><span className="ui-pill">{en?"Estimated dates":"预计日期"}</span></header>
   <div className="ui-maturity-bars mt-4" role="group" aria-label={en?"Filter positions by maturity":"按期限筛选仓位"}>
    {MATURITY_BUCKETS.map(key=>{
     const b=summary?.buckets.find(item=>item.key===key),value=b?.markValue??null;
     const ratio=max>0&&value!==null?Math.max(0,Math.min(100,value/max*100)):0;
     return <button type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(old=>old===key?"all":key)} className="ui-maturity-bar-row">
       <span className="text-xs font-medium">{labels[key][en?1:0]}</span>
       <span className="ui-maturity-track" aria-hidden="true"><span className={"ui-maturity-fill "+(key==="past"||key==="unknown"?"ui-maturity-fill-muted":"")} style={{width:ratio+"%"}}/></span>
       <span className="text-right ui-number text-xs font-semibold">{formatUsd(value)} <span className="ui-risk-note">({b?.count??"—"})</span></span>
     </button>;
    })}
   </div>
   <div className="ui-maturity-cash mt-4">
     <div><p className="ui-metric-label">{en?"On-chain cash":"链上现金"}</p><p className="ui-risk-value">{formatUsd(summary?.cash)}</p><p className="ui-risk-note">{en?"Before BUY reservations":"尚未扣除 BUY 挂单"}</p></div>
     <div><p className="ui-metric-label">{en?"Cash / total assets":"现金 / 总资产"}</p><p className="ui-risk-value">{formatPercent(summary?.cashShare)}</p><p className="ui-risk-note">{en?"Cash utilization reference":"资金利用率参考"}</p></div>
     <div><p className="ui-metric-label">{en?"Position mark value":"持仓总市值"}</p><p className="ui-risk-value">{formatUsd(summary?.totalMark)}</p><p className="ui-risk-note">{en?"All returned open positions, including dust":"API 返回的全部 OPEN 仓位（含小额）"}</p></div>
   </div>
   <p className="ui-risk-note mt-3">{en?"An expired estimate is not a resolution. Redeemable mark value is not verified cash; outcome, oracle disputes and redemption may delay or reduce proceeds. Market end-date estimates use ET end of day; dates displayed in Beijing time.":"超过预计日期不等于已经结算；可赎回市值不是已到账现金。结果、预言机争议及赎回均可能影响到账时间或金额。市场日期按美东当日结束估算，展示为北京时间。"}</p>
  </CollapsibleCard>
  <CollapsibleCard cardId="maturity.schedule" title={en?"Position maturity schedule":"仓位到期日历"} language={language} summary={visible.length+" / "+rows.length+" "+(en?"positions":"个仓位")} className="ui-maturity-section ui-card-padded overflow-hidden">
   <header className="flex flex-wrap items-center justify-between gap-3"><div><p className="ui-risk-note mt-1">{partial?(en?"Partial data: available wallets only":"部分账户数据，仅展示成功读取的仓位"):(en?"Wallet-attributed, includes small positions":"保留钱包归属，包含小额仓位")}</p></div>
    <div className="flex flex-wrap items-center gap-2"><select className="ui-input px-2 py-2 text-xs" aria-label={en?"Maturity filter":"期限筛选"} value={filter} onChange={e=>setFilter(e.target.value as MaturityBucket|"all")}><option value="all">{en?"All maturities":"全部期限"}</option>{MATURITY_BUCKETS.map(k=><option key={k} value={k}>{labels[k][en?1:0]}</option>)}</select><input className="ui-input px-3 py-2 text-xs" aria-label={en?"Search positions":"搜索仓位"} placeholder={en?"Search market or wallet":"搜索市场或钱包"} value={search} onChange={e=>setSearch(e.target.value)}/></div>
   </header>
   <div className="ui-table-viewport overflow-auto mt-3" role="region" aria-label={en?"Position maturity table":"仓位到期表"} tabIndex={0}>
    <table className="ui-table ui-maturity-table w-full text-sm"><thead><tr>{[en?"Market / outcome":"市场 / 方向",en?"Wallet":"钱包",en?"Estimated end (BJT)":"预计日期（北京）",en?"Days":"剩余天数",en?"Mark value":"市值",en?"Shares":"份额",en?"Status":"状态"].map((h,i)=><th scope="col" className={"px-3 py-3 whitespace-nowrap "+(i>=3&&i<=5?"text-right":"text-left")} key={h}>{h}</th>)}</tr></thead>
     <tbody>{visible.map(row=>{
      const bucket=maturityBucket(row,now);
      return <tr key={row.wallet+":"+row.asset} className="border-b border-slate-800/50">
       <td className="min-w-[230px] px-3 py-3 break-words">{row.slug?<a href={"https://polymarket.com/event/"+encodeURIComponent(row.slug)} target="_blank" rel="noreferrer" className="font-medium hover:underline">{row.title}</a>:<span className="font-medium">{row.title}</span>}<p className="ui-risk-note">{row.outcome||"—"}</p></td>
       <td className="px-3 py-3 whitespace-nowrap"><a href={"/?address="+encodeURIComponent(row.wallet)} title={row.wallet} className="font-mono text-xs underline underline-offset-2">{shortenAddress(row.wallet)}</a></td>
       <td className="px-3 py-3 whitespace-nowrap text-xs" title={row.endDate??undefined}>{row.estimatedEndMs===null?"—":time(row.estimatedEndMs,language)}</td>
       <td className="ui-number px-3 py-3 text-right whitespace-nowrap">{row.redeemable||row.estimatedEndMs===null?"—":formatNumber((row.estimatedEndMs-now)/86400000,1)}</td>
       <td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatUsd(row.markValue)}</td>
       <td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatNumber(row.size,2)}</td>
       <td className="px-3 py-3 whitespace-nowrap"><span className={"ui-pill "+(bucket==="past"||bucket==="unknown"?"ui-maturity-warning":"")}>{labels[bucket][en?1:0]}</span></td>
      </tr>;
     })}{!visible.length&&<tr><td colSpan={7} className="p-8 text-center ui-risk-note">{partial?(en?"No verified matching positions yet":"暂无已核实的匹配仓位"):(en?"No matching positions":"没有匹配的仓位")}</td></tr>}</tbody>
    </table>
   </div>
  </CollapsibleCard>
 </>;
}
