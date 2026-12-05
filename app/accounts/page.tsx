"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {SummaryCard} from "@/app/components/summary-card";
import {CollapsibleCard} from "@/app/components/collapsible-card";
import {ThemeSwitch} from "@/app/components/theme-switch";
import {PositionFilters} from "@/app/components/position-filters";
import {PortfolioRiskPanel} from "@/app/components/portfolio-risk-panel";
import {PortfolioHistoryChart} from "@/app/components/portfolio-history-chart";
import {fetchPortfolio,PortfolioRequestError,portfolioErrorMessage} from "@/lib/dashboard-data";
import {aggregatePortfolios,filterPortfolioPositions,type PortfolioResponse,type PositionFilter} from "@/lib/portfolio-intelligence";
import {formatUsd,formatPercent,shortenAddress} from "@/lib/dashboard-format";
import type {PortfolioSnapshot,PortfolioHistoryMetrics} from "@/lib/portfolio-history";

type Account={address:string;portfolio:PortfolioResponse|null;error?:unknown;skipped?:boolean};
type Registry={addresses:string[];history:{snapshots:PortfolioSnapshot[];metrics:PortfolioHistoryMetrics}|null};
export default function AllAccountsPage(){
 const [language,setLanguage]=useState<"zh"|"en">("zh"),en=language==="en";
 const [threshold,setThreshold]=useState(10);
 const [registry,setRegistry]=useState<Registry|null>(null);
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [loading,setLoading]=useState(false),[error,setError]=useState("");
 const [search,setSearch]=useState(""),[filter,setFilter]=useState<PositionFilter>("all");
 const controller=useRef<AbortController|null>(null);
 const complete=!!registry&&accounts.length===registry.addresses.length&&accounts.every(a=>a.portfolio!==null);
 const successful=accounts.filter(a=>a.portfolio!==null);
 const summary=complete?aggregatePortfolios(successful.map(a=>a.portfolio!.summary)):null;
 const positions=useMemo(()=>accounts.flatMap(a=>a.portfolio?.positions??[]),[accounts]);
 const visible=useMemo(()=>filterPortfolioPositions(positions,search,filter,threshold).sort((a,b)=>b.currentValue-a.currentValue),[positions,search,filter,threshold]);
 async function load(rate:number){
   controller.current?.abort();const current=new AbortController();controller.current=current;
   setLoading(true);setError("");setRegistry(null);setAccounts([]);
   try{
     const response=await fetch("/api/portfolio-accounts?registry=1",{cache:"no-store",signal:current.signal});
     if(!response.ok)throw Error("Tracked accounts unavailable");
     const list=await response.json() as Registry;
     if(!Array.isArray(list.addresses)||!list.addresses.length||list.addresses.length>10||list.addresses.some(a=>typeof a!=="string"||!/^0x[0-9a-f]{40}$/i.test(a))||new Set(list.addresses.map(a=>a.toLowerCase())).size!==list.addresses.length)throw Error("Invalid accounts");
     if(current.signal.aborted)return;
     setRegistry(list);
     // Historical accounting must not delay live position reads.
     void fetch("/api/portfolio-accounts",{cache:"no-store",signal:AbortSignal.any([current.signal,AbortSignal.timeout(25000)])})
       .then(async response=>response.ok?await response.json() as Registry:null)
       .then(result=>{if(!current.signal.aborted&&result&&JSON.stringify(result.addresses)===JSON.stringify(list.addresses))setRegistry(result);})
       .catch(()=>{/* history remains unavailable, live positions continue */});
     // Sequential reads deliberately avoid multiplying upstream rate-limit pressure.
     const results:Account[]=[];
     for(const [index,address] of list.addresses.entries()){
       if(current.signal.aborted)return;
       try{const portfolio=await fetchPortfolio(address,rate,1,current.signal);results.push({address,portfolio});}
       catch(e){
        if(current.signal.aborted)return;results.push({address,portfolio:null,error:e});
        if(e instanceof PortfolioRequestError&&(e.status===429||(e.retryAfterMs??0)>0)){
         for(const skipped of list.addresses.slice(index+1))results.push({address:skipped,portfolio:null,skipped:true});
         setAccounts([...results]);break;
        }
       }
       if(!current.signal.aborted)setAccounts([...results]);
     }
   }catch(e){if(!current.signal.aborted)setError(e instanceof Error?e.message:"Unavailable");}
   finally{if(!current.signal.aborted)setLoading(false);}
 }
 useEffect(()=>{
   let rate=10;
   try{
     setLanguage(localStorage.getItem("polymarket-dashboard-language")==="en"?"en":"zh");
     const raw=localStorage.getItem("polymarket-dashboard-hold-apr-threshold");
     if(raw!==null&&Number.isFinite(Number(raw))&&Number(raw)>=0)rate=Number(raw);
   }catch{}
   setThreshold(rate);void load(rate);
   return()=>controller.current?.abort();
 },[]);
 function changeLanguage(next:"zh"|"en"){setLanguage(next);try{localStorage.setItem("polymarket-dashboard-language",next);}catch{}}
 const metrics=registry?.history?.metrics;
 const rewardIncomplete=successful.some(a=>a.portfolio?.freshness&&a.portfolio.freshness.rewardKnownMarkets<a.portfolio.freshness.rewardTotalMarkets);
 const deferred=accounts.some(a=>a.skipped);
 const moneyChange=(amount:number|null|undefined,rate:number|null|undefined)=>amount==null?"—":(amount>=0?"+":"−")+formatUsd(Math.abs(amount))+" ("+formatPercent(rate,2)+")";
 return <main id="main-content" className="ui-main ui-workspace relative z-10 mx-auto w-full">
  <header className="ui-hero ui-page-header flex flex-wrap items-center justify-between gap-3">
   <div><p className="ui-eyebrow">PolyYield · Portfolio</p><h1 className="ui-page-title">{en?"All Accounts":"全部账户"}</h1><p className="ui-page-description mt-1">{en?"Read-only combined portfolio. Switch to a single wallet for trading.":"只读组合汇总，交易请进入单钱包工作台。"}</p></div>
   <div className="flex flex-wrap items-center gap-2"><a href="/" className="ui-button-secondary px-3 py-2 text-xs">{en?"Single account":"单钱包"}</a><a href="/maturity" className="ui-button-secondary px-3 py-2 text-xs">{en?"Maturity & P/L":"资金日历"}</a><ThemeSwitch language={language}/><button className="ui-button-secondary px-3 py-2 text-xs" onClick={()=>changeLanguage(en?"zh":"en")}>{en?"中文":"EN"}</button><button className="ui-button-primary px-3 py-2 text-xs" disabled={loading} onClick={()=>void load(threshold)}>{loading?(en?"Loading…":"读取中…"):(en?"Refresh":"刷新")}</button></div>
  </header>
  <p role="status" className="ui-risk-note mt-3">{en?"Accounts loaded":"已读取账户"}：{successful.length}/{registry?.addresses.length??"—"} · {complete?(en?"Complete":"完整"):(en?"Combined totals unavailable until all wallets succeed":"未全部读取成功，组合总计暂不可用")}</p>
  {error&&<p role="alert" className="ui-balance-notice">{en?"Unable to read tracked accounts. Refresh to retry.":"预设账户读取失败，请刷新重试。"}</p>}
  {!loading&&registry&&!complete&&<p role="alert" className="ui-balance-notice">{deferred?(en?"Rate limit or cooldown: remaining wallets were not queried. Refresh after the indicated wait.":"API 限流或冷却：已暂停剩余钱包查询，请在提示的等待时间后刷新。"):(en?"Partial results only. Combined totals are unavailable.":"仅展示已成功读取的仓位，组合总计暂不可用。")}</p>}
  {rewardIncomplete&&<p role="status" className="ui-balance-notice">{en?"Some holding rewards are unverified. Combined APR excludes unknown rewards.":"部分持有奖励未核实，综合 APR 暂不包含未知奖励。"}</p>}
  <CollapsibleCard cardId="accounts.assets" title={en?"Asset summary":"资产概览"} language={language} summary={formatUsd(summary?.totalBalance)+" · APR "+formatPercent(summary?.avgHoldApr)} className="ui-card-kpis">
  <section className="ui-kpi-grid" aria-label={en?"Combined assets":"组合资产"}>
    <SummaryCard primary label={en?"Total portfolio value":"资产总价值"} value={formatUsd(summary?.totalBalance)}/>
    <SummaryCard label={en?"On-chain cash":"链上可用余额"} value={formatUsd(summary?.availableBalance)}/>
    <SummaryCard label={en?"Position value":"当前持仓市值"} value={formatUsd(summary?.totalValue)}/>
    <SummaryCard primary label={en?"Weighted combined hold APR":"加权综合持有 APR"} value={formatPercent(summary?.avgHoldApr)}/>
  </section>
  </CollapsibleCard>
  {summary?.balanceStatus==="unavailable"&&<p role="alert" className="ui-balance-notice">{en?"At least one wallet's cash balance is unavailable.":"至少一个钱包余额读取失败，组合现金和总资产暂不可用。"}</p>}
  {summary&&summary.totalValue===null&&<p role="alert" className="ui-balance-notice">{en?"At least one wallet has incomplete position valuation.":"至少一个钱包的仓位估值不完整，组合资产暂不可用。"}</p>}
  <CollapsibleCard cardId="accounts.wallets" title={en?"Wallet breakdown":"钱包分布"} language={language} summary={successful.length+"/"+(registry?.addresses.length??"—")} className="mt-3 ui-card-padded">
   <div className="ui-account-breakdown mt-3">
    {registry?.addresses.map(address=>{
      const a=accounts.find(item=>item.address===address),s=a?.portfolio?.summary;
      return <div className="ui-account-item" key={address}><div className="flex items-center justify-between gap-2"><a className="font-mono text-sm font-semibold underline underline-offset-4" href={"/?address="+encodeURIComponent(address)} title={address}>{shortenAddress(address)}</a><span className="text-xs text-slate-400">{a?.portfolio?(en?"Ready":"已读取"):a?.skipped?(en?"Deferred":"已暂停"):a?.error?(en?"Failed":"失败"):"…"}</span></div>
       <p className="ui-risk-value mt-2">{formatUsd(s?.totalBalance)}</p><p className="ui-risk-note">{en?"Cash":"现金"} {formatUsd(s?.availableBalance)} · APR {formatPercent(s?.avgHoldApr)}</p>
       {a?.portfolio&&<p className="ui-risk-note">{en?"Read started":"持仓读取始于"} {new Date(a.portfolio.fetchedAt).toLocaleString(en?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",hour12:false})} {en?"BJT":"北京时间"}</p>}
       {a?.error!=null&&<p role="status" className="ui-risk-note ui-api-warning break-words">{portfolioErrorMessage(a.error,en)}</p>}
      </div>;
    })}
   </div>
  </CollapsibleCard>
  <section className="ui-history-grid" aria-label={en?"Combined history":"组合历史表现"}>
   <CollapsibleCard cardId="accounts.performance" title={en?"Performance":"收益表现"} language={language} summary={(en?"Yesterday ":"较昨日 ")+moneyChange(metrics?.balanceChange1d,metrics?.change1d)} className="ui-card-performance">
   <div className="ui-history-metrics">
    {[[en?"Since first common day":"共同记录以来",metrics?.balanceChangeSinceStart,metrics?.changeSinceStart],[en?"Yesterday":"较昨日变化",metrics?.balanceChange1d,metrics?.change1d],[en?"7 days":"7日变化",metrics?.balanceChange7d,metrics?.change7d],[en?"30 days":"30日变化",metrics?.balanceChange30d,metrics?.change30d]].map(([label,amount,rate])=><div className="ui-history-metric" key={String(label)}><p className="ui-metric-label">{label}</p><p className="ui-number ui-history-value mt-1.5">{moneyChange(amount as number|null|undefined,rate as number|null|undefined)}</p></div>)}
   </div>
   <p className="ui-risk-note">{en?"Only common snapshot days; investment P/L excludes reported cash flows. Linked Modified Dietz uses actual per-wallet times; asynchronous valuations are approximate.":"仅汇总共同快照日；投资盈亏扣除官方入出金，按各钱包实际快照时间估算链式 Modified Dietz；错峰估值为近似。"} {metrics?.latestRecordedAt?new Date(metrics.latestRecordedAt).toLocaleString("en-GB",{timeZone:"Asia/Shanghai"}):"—"}</p>
   {metrics?.cashFlow&&<p className="ui-risk-note">{en?"Indexed activity estimates, not independently reconciled. Gross flows exclude only uniquely matched internal pairs.":"官方索引估算，尚未独立对账。总入出金仅扣除唯一配对的内部划转。"} {metrics.cashFlow.matchedInternalTransfers!=null?(en?"Matched transfers: ":"已配对内部划转：")+formatUsd(metrics.cashFlow.matchedInternalTransfers):""}</p>}
   {metrics?.cashFlow?.ledger&&<p className="ui-risk-note">{en?"Durable ledger":"持久化账本"} {metrics.cashFlow.ledger.wallets}/{metrics.cashFlow.ledger.requested} · {en?"Official matched / mismatch / unavailable":"官方交叉核对：匹配 / 差异 / 不可用"} {metrics.cashFlow.ledger.matched}/{metrics.cashFlow.ledger.mismatch}/{metrics.cashFlow.ledger.unavailable}</p>}
   {metrics?.cashFlow?.ledger&&metrics.cashFlow.ledger.mismatch>0&&<p className="ui-balance-notice" role="status">{en?"Official sources disagree; affected periods withheld.":"官方两源资金流存在差异，相关收益区间暂不展示。"}</p>}
   {metrics?.cashFlow?.periods&&<p className="ui-risk-note">{(["d7","d30"] as const).map(k=>metrics.cashFlow?.periods?.[k]?k.slice(1)+"D: "+metrics.cashFlow.periods[k]!.elapsedDays.toFixed(2)+(en?" days":" 天"):"").filter(Boolean).join(" · ")}</p>}
   {metrics?.cashFlow?.nav&&<p className="ui-risk-note">{en?"Estimated net value (base 100)":"估算净值（基准100）"} {metrics.cashFlow.nav.points.at(-1)?.index.toFixed(3)} · {en?"Max observed drawdown":"最大观测回撤"} {(metrics.cashFlow.nav.maxDrawdown*100).toFixed(2)}%</p>}
   {metrics?.cashFlow&&<p className="ui-risk-note" role="status">{metrics.cashFlow.status==="complete"?(en?"Net deposits since first common day: ":"共同记录以来净入金：")+formatUsd(metrics.cashFlow.netDepositSinceStart):(en?"Cash-flow history incomplete; unverified returns hidden.":"资金流水不完整；未核实收益已隐藏。")}</p>}
   </CollapsibleCard>
   <PortfolioHistoryChart snapshots={registry?.history?.snapshots??[]} language={language} cardId="accounts.history-chart"/>
  </section>
  {summary&&<PortfolioRiskPanel summary={summary} positions={positions} language={language} aggregate/>}
  <CollapsibleCard cardId="accounts.positions" title={en?"Positions across accounts":"全部仓位"} language={language} summary={positions.length+" "+(en?"positions":"个仓位")} className="ui-position-workspace mt-3 overflow-hidden">
    <header className="ui-section-toolbar flex flex-wrap items-center justify-between gap-2"><span className="ui-risk-note">{positions.length} · {en?"Read only · wallet-scoped rows":"只读 · 保留钱包归属"}</span></header>
    <PositionFilters positions={positions} search={search} filter={filter} threshold={threshold} language={language} onSearch={setSearch} onFilter={setFilter}/>
    <div className="ui-table-viewport overflow-auto" role="region" aria-label={en?"Combined holdings":"组合持仓"} tabIndex={0}>
     <table className="ui-table ui-positions-table ui-all-accounts-table w-full text-sm"><thead><tr>{[en?"Market / outcome":"市场 / 方向",en?"Wallet":"钱包",en?"Mark":"市价",en?"Value":"市值",en?"Hold APR":"持有 APR",en?"Days":"天数",en?"P/L":"浮盈亏"].map(label=><th key={label} scope="col" className="px-3 py-3 text-left whitespace-nowrap">{label}</th>)}</tr></thead>
     <tbody>{visible.map(p=><tr key={p.proxyWallet.toLowerCase()+":"+p.asset} className="border-b border-slate-800/50"><td className="min-w-[220px] px-3 py-3"><span className="font-medium break-words">{p.title}</span><p className="text-xs text-slate-400">{p.outcome}</p></td><td className="px-3 py-3 whitespace-nowrap"><a className="font-mono underline underline-offset-2" href={"/?address="+encodeURIComponent(p.proxyWallet)}>{shortenAddress(p.proxyWallet)}</a></td><td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatPercent(p.curPrice,2)}</td><td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatUsd(p.currentValue)}</td><td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatPercent(p.holdApr)}</td><td className="ui-number px-3 py-3 text-right whitespace-nowrap">{Number.isFinite(p.daysToSettle)?p.daysToSettle.toFixed(1):"—"}</td><td className="ui-number px-3 py-3 text-right whitespace-nowrap">{formatUsd(p.cashPnl)}</td></tr>)}
       {!visible.length&&<tr><td colSpan={7} className="p-8 text-center text-slate-400">{loading?(en?"Loading…":"读取中…"):!complete?(en?"No verified matching rows; some accounts are unavailable.":"暂无已核实的匹配仓位；部分账户不可用。"):(en?"No matching positions":"无匹配仓位")}</td></tr>}
     </tbody></table>
    </div>
  </CollapsibleCard>
 </main>;
}
