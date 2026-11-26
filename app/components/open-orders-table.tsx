"use client";
import { useEffect, useMemo, useState } from 'react';
import type { ClobOrder } from '@/lib/browser-clob';
import type { EnrichedPosition } from '@/lib/types';
import type { OrderMarketMetadata } from '@/lib/order-market';
import { groupOpenOrders } from '@/lib/open-order-groups';
import { openOrderStatus } from '@/lib/order-review-status';
import type {OrderInsight,OrderIssue} from '@/lib/order-intelligence';
import {formatPercent} from '@/lib/dashboard-format';
const reasons:Record<OrderIssue,[string,string]>={expiring:['24小时内到期','Expires within 24h'],deadline_elapsed:['截止时间已过，核对官网','Deadline passed; verify'],expiry_unknown:['到期信息未核实','Expiry unverified'],target_changed:['目标 APR 已变化','Target APR changed'],below_floor:['限价低于当前目标价','Price below target floor'],position_unavailable:['不在可见持仓中','Not in visible holdings'],settlement_unknown:['结算日期待核实','Settlement date unverified'],live_size_exhausted:['LIVE 份额已耗尽，核对官网','LIVE with no remainder; verify']};

export function OpenOrdersTable({orders,positions,language,insights,snapshotReady,filtered=false}:{orders:ClobOrder[];positions:EnrichedPosition[];language:'zh'|'en';insights?:OrderInsight[];snapshotReady?:boolean;filtered?:boolean}){
 const en=language==='en';
 const insightById=useMemo(()=>new Map((insights??[]).map(row=>[row.id,row])),[insights]);
 const [metadata,setMetadata]=useState<Record<string,OrderMarketMetadata>>({});
 const orphanAssets=useMemo(()=>{
  const known=new Set(positions.map(p=>p.asset));
  return [...new Set(orders.map(o=>o.asset_id))].filter(token=>!known.has(token)).sort().slice(0,25);
 },[orders,positions]);
 const orphanKey=JSON.stringify(orphanAssets);
 useEffect(()=>{
  const tokens=JSON.parse(orphanKey) as string[];
  if(tokens.length===0)return;
  const abort=new AbortController();let disposed=false;
  setMetadata({});
  async function resolve(){
   for(let i=0;i<tokens.length;i+=4){
    if(disposed)break;
    await Promise.all(tokens.slice(i,i+4).map(async token=>{
     try{const r=await fetch('/api/order-market?tokenId='+encodeURIComponent(token),{signal:abort.signal});if(!r.ok)return;
      const body:unknown=await r.json();
      if(body&&typeof body==='object'&&'market' in body){
       const market=(body as {market?:OrderMarketMetadata}).market;
       if(market&&market.conditionId&&market.title&&!disposed)setMetadata(old=>({...old,[token]:market}));
      }
     }catch{/* Keep unresolved token legible rather than inventing a question. */}
    }));
   }
  }
  void resolve();return ()=>{disposed=true;abort.abort();};
 },[orphanKey]);
 const groups=useMemo(()=>groupOpenOrders(orders,positions,metadata),[orders,positions,metadata]);
 const shares=(n:number)=>n.toLocaleString(undefined,{maximumFractionDigits:6});
 return <div className="mt-3 space-y-2">
  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
   <span>{en?orders.length+' open orders in '+groups.length+' markets':orders.length+' 笔未成交订单 · '+groups.length+' 个市场'}</span>
   {orphanAssets.length>0&&<span>{en?'Unheld orders are matched using verified Gamma token IDs.':'未持仓的挂单通过 Gamma Token ID 精确匹配市场标题。'}</span>}
  </div>
  {groups.map(g=><div key={g.key} className="ui-order-group overflow-hidden">
   <div className="flex items-center justify-between gap-2 border-b border-slate-700/30 bg-slate-800/20 px-4 py-3 text-sm font-semibold text-slate-100">
    {g.slug?<a href={'https://polymarket.com/event/'+encodeURIComponent(g.slug)} target="_blank" rel="noreferrer" className="min-w-0 break-words hover:text-cyan-300">{g.title}</a>:<span className="min-w-0 break-words">{g.title==='Unidentified market'?(en?'Unidentified market':'市场暂未识别'):g.title}</span>}
    <span className="shrink-0 text-xs font-normal text-slate-400">{g.items.length} {en?'orders':'笔'}</span>
   </div>
   <div className="overflow-x-auto"><table className="ui-table ui-orders-table w-full min-w-[580px] text-left tabular-nums">
    <thead className="bg-slate-950/30 text-slate-400"><tr><th className="px-3 py-2">{en?'Action / outcome':'方向 / 结果'}</th><th className="px-3 py-2">{en?'Limit price':'限价'}</th><th className="px-3 py-2">{en?'Filled / total':'已成交 / 总份额'}</th><th className="px-3 py-2">{en?'Remaining':'未成交'}</th><th className="px-3 py-2">{en?'Status':'状态'}</th><th className="px-3 py-2">Mark APR / {en?'target':'目标'}</th><th className="px-3 py-2">{en?'Expiry / origin':'到期 / 来源'}</th></tr></thead>
    <tbody>{g.items.map(({order,outcome,tokenLabel})=>{const filled=Number(order.size_matched),total=Number(order.original_size),partial=openOrderStatus(order)==='partially_filled',insight=insightById.get(order.id);
     return <tr key={order.id} className="border-t border-slate-800/90 text-slate-200">
      <td className="px-3 py-2"><span className={order.side==='SELL'?'font-semibold text-rose-300':'font-semibold text-cyan-300'}>{order.side}</span> <span className="ml-1 text-slate-300">{outcome||tokenLabel}</span>
       {!outcome&&<div title={order.asset_id} className="text-[11px] text-slate-500">Token: {tokenLabel}</div>}
      </td>
      <td className="px-3 py-2">{order.price}</td>
      <td className="px-3 py-2">{shares(filled)} / {shares(total)}</td>
      <td className="px-3 py-2 font-semibold">{shares(total-filled)}</td>
      <td className="px-3 py-2"><p>{snapshotReady?(partial?(en?'Partially filled':'部分成交'):(en?'Open':'未成交')):(en?'Last observed':'上次记录')}</p>{insight?.issues.map(reason=><p key={reason} className="ui-risk-note text-amber-400 mt-1">{reasons[reason][en?1:0]}</p>)}</td>
      <td className="px-3 py-2 whitespace-nowrap"><p className="ui-number">{formatPercent(insight?.markApr,2)}</p>{insight?.targetAprPercent!=null&&<p className="ui-risk-note">{en?'Target':'目标'} {insight.targetAprPercent}%{insight.targetPrice!==null?' · '+(en?'theory ':'理论价 ')+(insight.targetPrice*100).toFixed(3)+'¢':''}</p>}</td>
      <td className="px-3 py-2"><p className="text-xs whitespace-nowrap">{insight?.kind==='GTC'?'GTC':insight?.kind==='GTD'?'GTD · '+(insight.expirationMs?new Date(insight.expirationMs).toLocaleString(en?'en-GB':'zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})+(en?' BJT':' 北京时间'):'—'):'—'}</p><p className="ui-risk-note mt-1">{insight?.source==='local_verified'?(en?'Local verified receipt':'本机已回读'):(en?'Origin unverified':'来源未核实')}</p></td>
     </tr>;
    })}</tbody>
   </table></div>
  </div>)}
  {orders.length===0&&<p className="p-3 text-xs text-slate-400">{filtered?(en?'No matching orders.':'无符合筛选条件的订单。'):snapshotReady?(en?'Verified snapshot contains no LIVE orders.':'已核实快照中无 LIVE 挂单。'):(en?'No verified order snapshot.':'暂无已核实挂单快照。')}</p>}
 </div>;
}
