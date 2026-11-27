"use client";
import {useEffect,useMemo,useState} from "react";
import {ThemeSwitch} from "@/app/components/theme-switch";
import {SummaryCard} from "@/app/components/summary-card";
import {CollapsibleCard} from "@/app/components/collapsible-card";
import {MaturityLadder} from "@/app/components/maturity-ladder";
import {NativePnlPanel} from "@/app/components/native-pnl-panel";
import {formatUsd,shortenAddress} from "@/lib/dashboard-format";
import {summarizeMaturity,type MaturitySnapshot} from "@/lib/portfolio-maturity";
import type {NativePnlSeries} from "@/lib/native-pnl";
import type {MaturityResponse} from "@/lib/maturity-response";
import {PortfolioRequestError,portfolioErrorMessage,retryAfterMs} from "@/lib/dashboard-data";
type Result={address:string;data:MaturityResponse|null;error?:unknown;skipped?:boolean};
type Load={key:string;loading:boolean;results:Result[]};
const validAddress=(v:string)=>/^0x[0-9a-f]{40}$/i.test(v);
export function MaturityWorkspace({addresses,initialAddress}:{addresses:string[];initialAddress:string|null}){
 const [language,setLanguage]=useState<"zh"|"en">("zh"),en=language==="en";
 const [scope,setScope]=useState(initialAddress??"all"),[revision,setRevision]=useState(0),[clock,setClock]=useState(Date.now);
 const [load,setLoad]=useState<Load>({key:"",loading:true,results:[]});
 const registry=useMemo(()=>[...new Set(addresses.filter(validAddress).map(a=>a.toLowerCase()))],[addresses]);
 const options=useMemo(()=>initialAddress&&!registry.includes(initialAddress)?[...registry,initialAddress]:registry,[registry,initialAddress]);
 const requested=useMemo(()=>scope==="all"?registry:validAddress(scope)?[scope]:[],[scope,registry]);
 const key=scope+":"+revision;
 const results=load.key===key?load.results:[];
 const loading=load.key!==key||load.loading;
 const portfolios=results.flatMap(r=>r.data?.portfolio?[r.data.portfolio]:[]) as MaturitySnapshot[];
 const pnl=results.flatMap(r=>r.data?.pnl?[r.data.pnl]:[]) as NativePnlSeries[];
 const complete=requested.length>0&&portfolios.length===requested.length;
 const summary=complete?summarizeMaturity(portfolios,clock):null;
 const rows=portfolios.flatMap(p=>p.rows);
 const times=portfolios.map(s=>Date.parse(s.fetchedAt)).filter(Number.isFinite);
 const oldest=times.length?Math.min(...times):null;
 const latest=times.length?Math.max(...times):null;
 const stale=oldest!==null&&clock-oldest>600000;
 const timestamp=(ms:number)=>new Date(ms).toLocaleString(en?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
 useEffect(()=>{
  try{setLanguage(localStorage.getItem("polymarket-dashboard-language")==="en"?"en":"zh");}catch{}
  const timer=window.setInterval(()=>setClock(Date.now()),60000);
  return()=>window.clearInterval(timer);
 },[]);
 useEffect(()=>{
  const controller=new AbortController();
  setLoad({key,loading:true,results:[]});
  async function run(){
   const observed:Result[]=[];
   for(const [index,address] of requested.entries()){
    if(controller.signal.aborted)return;
    try{
     const response=await fetch("/api/portfolio-maturity?address="+encodeURIComponent(address),{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])});
     const data=await response.json().catch(()=>null) as MaturityResponse|null;
     if(!response.ok)throw new PortfolioRequestError(response.status,retryAfterMs(response,data));
     if(!data)throw Error("Invalid response");
     if(data.address!==address||!Array.isArray(data.issues)||(data.portfolio&&(data.portfolio.address!==address||!Array.isArray(data.portfolio.rows)))||(data.pnl&&(data.pnl.address!==address||!Array.isArray(data.pnl.points))))throw Error("Invalid account scope");
     observed.push({address,data});
     if(data.rateLimited||(data.retryAfterMs??0)>0){for(const skipped of requested.slice(index+1))observed.push({address:skipped,data:null,skipped:true});break;}
    }catch(e){
     if(controller.signal.aborted)return;
     observed.push({address,data:null,error:e});
     if(e instanceof PortfolioRequestError&&(e.status===429||(e.retryAfterMs??0)>0)){for(const skipped of requested.slice(index+1))observed.push({address:skipped,data:null,skipped:true});break;}
    }
    if(!controller.signal.aborted){setLoad({key,loading:true,results:[...observed]});setClock(Date.now());}
   }
   if(!controller.signal.aborted){setLoad({key,loading:false,results:[...observed]});setClock(Date.now());}
  }
  void run();return()=>controller.abort();
 },[key,requested]);
 function changeLanguage(){const next=en?"zh":"en";setLanguage(next);try{localStorage.setItem("polymarket-dashboard-language",next);}catch{}}
 return <main id="main-content" className="ui-main ui-workspace relative z-10 mx-auto w-full">
  <header className="ui-hero ui-page-header flex flex-wrap items-center justify-between gap-3">
   <div><p className="ui-eyebrow">PolyYield · Maturity & Analytics</p><h1 className="ui-page-title">{en?"Maturity & investment P/L":"资金日历与投资收益"}</h1><p className="ui-page-description mt-1">{en?"Read-only capital scheduling and native P/L.":"只读资金期限管理与原生收益分析。"}</p></div>
   <div className="flex flex-wrap items-center gap-2"><a className="ui-button-secondary px-3 py-2 text-xs" href={scope==="all"?"/accounts":"/?address="+encodeURIComponent(scope)}>{en?"Portfolio":"资产管理"}</a><ThemeSwitch language={language}/><button type="button" className="ui-button-secondary px-3 py-2 text-xs" onClick={changeLanguage}>{en?"中文":"EN"}</button><button type="button" className="ui-button-primary px-3 py-2 text-xs" disabled={loading||!requested.length} onClick={()=>setRevision(n=>n+1)}>{loading?(en?"Loading…":"读取中…"):(en?"Refresh":"刷新数据")}</button></div>
  </header>
  <CollapsibleCard cardId="maturity.accounts" title={en?"Account scope & data status":"账户范围与数据状态"} language={language} summary={(scope==="all"?(en?"All Accounts":"全部账户"):shortenAddress(scope))+" · "+portfolios.length+"/"+requested.length} className="ui-maturity-section ui-card-padded">
   <div className="flex flex-wrap items-center justify-between gap-3"><label className="ui-metric-label flex flex-wrap items-center gap-2">{en?"Account scope":"账户范围"}<select className="ui-input min-w-[150px] px-3 py-2 text-sm" value={scope} onChange={e=>setScope(e.target.value)}><option value="all">{en?"All Accounts":"全部账户"}</option>{options.map(a=><option key={a} value={a}>{shortenAddress(a)}</option>)}</select></label><p role="status" className="ui-risk-note">{en?"Positions":"持仓"} {portfolios.length}/{requested.length} · P/L {pnl.filter(s=>s.points.length>0).length}/{requested.length}</p></div>
   {requested.length===0&&<p className="ui-balance-notice" role="status">{en?"No tracked wallets are configured.":"未能读取预设钱包，请从单钱包 Dashboard 进入。"}</p>}
   {requested.length>0&&<div className="ui-maturity-account-status mt-3">{requested.map(a=>{
    const result=results.find(r=>r.address===a),data=result?.data;
    return <div key={a} className="ui-account-item"><a href={"/?address="+encodeURIComponent(a)} title={a} className="font-mono text-xs underline underline-offset-2">{shortenAddress(a)}</a><p className="ui-risk-note mt-1">{en?"Positions":"持仓"}：{data?.portfolio?(en?"Ready":"成功"):result?(en?"Unavailable":"不可用"):"…"} · P/L：{data?.pnl?.points.length?(en?"Ready":"成功"):result?(en?"Unavailable":"不可用"):"…"}</p>{data?.portfolio?.cash===null&&<p className="ui-risk-note">{en?"Cash unavailable":"现金不可用"}</p>}{result?.error!=null&&<p className="ui-risk-note ui-api-warning">{portfolioErrorMessage(result.error,en)}</p>}{result?.skipped&&<p className="ui-risk-note ui-api-warning">{en?"Deferred due to API cooldown":"API 冷却，已暂停查询"}</p>}{data&&(data.rateLimited||(data.retryAfterMs??0)>0)&&<p className="ui-risk-note ui-api-warning">{portfolioErrorMessage(new PortfolioRequestError(data.rateLimited?429:503,data.retryAfterMs??null),en)}</p>}</div>;
   })}</div>}
   {!complete&&!loading&&requested.length>0&&<p role="status" className="ui-balance-notice">{en?"At least one portfolio failed; combined maturity totals are unavailable. Individual verified rows remain visible.":"至少一个账户持仓读取失败，组合期限总额暂不可用；仍可查看成功读取的仓位。"}</p>}
   {oldest!==null&&latest!==null&&<p className="ui-risk-note mt-3">{en?"Position retrieval window":"持仓读取时间"}：{timestamp(oldest)}{oldest!==latest?" → "+timestamp(latest):""} {en?"BJT":"北京时间"} · {en?"Sequential snapshots, not atomic":"顺序查询，非同一原子快照"}</p>}
   {stale&&<p role="status" className="ui-balance-notice">{en?"Some holdings were retrieved over 10 minutes ago; refresh before using the estimates.":"部分持仓快照超过10分钟，请刷新后再使用期限估算。"}</p>}
  </CollapsibleCard>
  <CollapsibleCard cardId="maturity.assets" title={en?"Estimated maturity exposure":"预计到期概览"} language={language} summary={(en?"7d ":"7天内 ")+formatUsd(summary?.due7)} className="ui-card-kpis">
  <section className="ui-kpi-grid" aria-label={en?"Estimated maturity exposure":"预计期限市值"}>
   <SummaryCard primary label={en?"Due within 7d · mark":"7天内预计到期市值"} value={formatUsd(summary?.due7)} tooltip={en?"Mark value of positions with estimated end times in the next rolling 7 days. Not cash.":"未来滚动7天内预计日期的当前仓位市值，不是到账资金。"}/>
   <SummaryCard label={en?"Due within 14d · mark":"14天内预计到期市值"} value={formatUsd(summary?.due14)}/>
   <SummaryCard label={en?"Due within 30d · mark":"30天内预计到期市值"} value={formatUsd(summary?.due30)}/>
   <SummaryCard label={en?"API redeemable · mark":"API可赎回仓位市值"} value={formatUsd(summary?.redeemableMark)} tooltip={en?"API flag and marked value only; actual redemption is not verified.":"仅按API可赎回标记及当前估值统计，未核实实际赎回到账。"} />
  </section>
  </CollapsibleCard>
  <p className="ui-risk-note mt-2">{en?"7 / 14 / 30-day tiles are cumulative and overlap. Redeemable is separate. Archived/inactive and combo positions outside the existing OPEN endpoint are not included.":"7 / 14 / 30天卡片为累计区间，不能相加；可赎回单列。沿用 OPEN 基础仓位接口范围，不含接口未返回的归档、非活跃市场或组合仓位。"}</p>
  <MaturityLadder summary={summary} rows={rows} now={clock} language={language} partial={!complete}/>
  <NativePnlPanel series={pnl} requested={requested.length} language={language} now={clock}/>
 </main>;
}
