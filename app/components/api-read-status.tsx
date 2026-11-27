"use client";
import type {PortfolioResponse} from "@/lib/portfolio-intelligence";
import {CollapsibleCard} from "./collapsible-card";
type Lang="zh"|"en";
const stamp=(value:string|null|undefined,en:boolean)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(en?"en-GB":"zh-CN",{timeZone:"Asia/Shanghai",hour12:false}):"—";
export function ApiReadStatus({data,language}:{data:PortfolioResponse;language:Lang}){
 const en=language==="en",fresh=data.freshness,health=data.apiHealth;
 if(!fresh&&!health)return null;
 const known=fresh?fresh.rewardKnownMarkets+"/"+fresh.rewardTotalMarkets:"—";
 const incomplete=!!fresh&&fresh.rewardKnownMarkets<fresh.rewardTotalMarkets;
 return <>
 {incomplete&&<p role="status" className="ui-balance-notice">{en?"Some reward eligibility is unknown. Combined APR excludes unverified rewards.":"部分奖励资格未核实，综合 APR 暂不包含未知奖励。"}</p>}
 <CollapsibleCard cardId="portfolio.api-health" title={en?"API health & data freshness":"API 健康与数据新鲜度"} language={language} defaultExpanded={false} summary={<span className={incomplete?"ui-api-warning":undefined}>{(en?"Reward checks ":"奖励资格 ")+known}</span>} className="ui-card-padded">
  <div className="ui-api-status-grid" aria-label={en?"Read timestamps (Beijing time)":"读取时间（北京时间）"}>
   <div><p className="ui-metric-label">{en?"Position read started":"持仓读取开始"}</p><p className="ui-number text-xs font-semibold">{stamp(data.fetchedAt,en)}</p></div>
   <div><p className="ui-metric-label">{en?"Read finished":"查询完成"}</p><p className="ui-number text-xs font-semibold">{stamp(data.completedAt,en)}</p></div>
   <div><p className="ui-metric-label">{en?"Reward eligibility verified":"奖励资格已核实"}</p><p className="ui-risk-value">{known}</p><p className="ui-risk-note">{en?"Cache/shared hits":"缓存/合并命中"} {fresh?.rewardCacheHits??"—"}</p></div>
   <div><p className="ui-metric-label">{en?"Oldest known reward observation":"最早奖励核验时间"}</p><p className="ui-number text-xs font-semibold">{stamp(fresh?.rewardOldestObservedAt,en)}</p></div>
  </div>
  {fresh&&fresh.rewardKnownMarkets<fresh.rewardTotalMarkets&&<p role="status" className="ui-risk-note ui-api-warning mt-2">{en?"Some reward eligibility is unknown. Those rewards are excluded, not confirmed absent.":"部分奖励资格未核实，未知奖励不计入综合 APR，并非确认没有奖励。"}</p>}
  {health&&<div className="mt-3 overflow-auto" role="region" tabIndex={0} aria-label={en?"API observations":"API 观察记录"}>
   <table className="ui-table ui-api-health-table w-full text-xs"><thead><tr>{[en?"Endpoint":"接口",en?"Network attempts":"网络请求",en?"Successful JSON reads":"JSON 读取成功",en?"Failed reads":"读取失败","429",en?"Cache / shared":"缓存/合并",en?"Last read (ms)":"最近耗时(ms)",en?"Cooldown until (BJT)":"冷却至（北京）"].map((t,i)=><th key={i} scope="col" className="px-2 py-2 whitespace-nowrap text-left">{t}</th>)}</tr></thead>
    <tbody>{health.endpoints.map(r=><tr key={r.endpoint} className="border-b border-slate-800/50"><td className="px-2 py-2 font-medium whitespace-nowrap">{r.endpoint}<p className="ui-risk-note">{r.lastError??(r.lastSuccessAt?"OK":"—")}{r.lastStatus!==null?" · "+r.lastStatus:""}</p></td><td className="px-2 py-2 ui-number">{r.attempts}</td><td className="px-2 py-2 ui-number">{r.successes}</td><td className="px-2 py-2 ui-number">{r.failures}</td><td className="px-2 py-2 ui-number">{r.rateLimits}</td><td className="px-2 py-2 ui-number">{r.cacheHits} / {r.sharedHits}</td><td className="px-2 py-2 ui-number">{r.lastLatencyMs??"—"}</td><td className="px-2 py-2 whitespace-nowrap ui-number">{stamp(r.blockedUntil,en)}</td></tr>)}</tbody>
   </table>
  </div>}
  <p className="ui-risk-note mt-3">{en?"Counters are from the serving warm process at query completion, not global or a health probe. Successful JSON reads do not guarantee domain validation. Zero attempts means no observations. Timestamps describe local reads, not exchange-provided quote timestamps. No stale portfolio or book cache is used.":"计数来自本次查询所在的运行实例，并非全局统计或主动探测。JSON 读取成功不等于业务校验成功。0次表示未观察；时间为本地读取时间，不是交易所报价时间。实时持仓与订单簿不使用旧缓存。"}</p>
 </CollapsibleCard></>;
}
