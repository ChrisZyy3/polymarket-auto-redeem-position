import type {ClobOrder} from "./browser-clob";
import type {EnrichedPosition} from "./types";
import {daysUntilSettlement} from "./apr";
import {conditionalApr,priceForApr} from "./yield-math";
import {resolveSellTargetAprInput} from "./position-apr-strategy";
import {matchingLocalReceipt,type LocalOrderReceipt} from "./local-order-receipts";
export const ORDER_SNAPSHOT_MAX_MS=300000;
export const POSITION_SNAPSHOT_MAX_MS=600000;
export const EXPIRING_WINDOW_MS=86400000;
export type OrderIssue="expiring"|"deadline_elapsed"|"expiry_unknown"|"target_changed"|"below_floor"|"position_unavailable"|"settlement_unknown"|"live_size_exhausted";
export type OrderInsight={id:string;asset:string;side:"BUY"|"SELL";remaining:number;gross:number;partial:boolean;source:"local_verified"|"unknown";kind:"GTC"|"GTD"|"unknown";expirationMs:number|null;markApr:number|null;targetAprPercent:number|null;targetPrice:number|null;issues:OrderIssue[]};
export type OrderGap={asset:string;title:string;outcome:string;shares:number;uncoveredValue:number|null;kind:"uncovered"|"oversubscribed"};
export type OrderIntelligence={ready:boolean;positionReady:boolean;orders:OrderInsight[];sellGross:number|null;buyGross:number|null;coverage:number|null;gaps:OrderGap[];partialCount:number;expiringCount:number;reviewCount:number};
export type OrderFilter="all"|"review"|"partial"|"expiring"|"local"|"unknown";
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const fresh=(at:number|null|undefined,now:number,max:number)=>finite(at)&&at<=now&&now-at<=max;
function decimal(v:unknown):number|null{
 if((typeof v!=="string"&&typeof v!=="number")||String(v).trim()==="")return null;
 const n=Number(v);return Number.isFinite(n)&&n>=0?n:null;
}
function expiration(order:ClobOrder):number|null{
 if(order.order_type!=="GTD"||typeof order.expiration!=="string"||!/^\d{1,12}$/.test(order.expiration))return null;
 const ms=Number(order.expiration)*1000;
 return Number.isSafeInteger(ms)&&ms>0&&ms<=8640000000000000?ms:null;
}
/** Fresh, complete, wallet-scoped diagnostics only. No actions or side effects. */
export function analyzeOrders(input:{
 orders:ClobOrder[]|null;ordersReady:boolean;ordersAsOf:number|null;positions:EnrichedPosition[];
 positionsAsOf:number|null;positionsWallet:string|null;wallet:string;now:number;targets:Readonly<Record<string,string>>;
 defaultTargetAprPercent:number;receipts:LocalOrderReceipt[];
}):OrderIntelligence{
 const {orders,ordersReady,ordersAsOf,positions,positionsAsOf,positionsWallet,wallet,now,targets,defaultTargetAprPercent,receipts}=input;
 const empty:OrderIntelligence={ready:false,positionReady:false,orders:[],sellGross:null,buyGross:null,coverage:null,gaps:[],partialCount:0,expiringCount:0,reviewCount:0};
 if(!ordersReady||!orders||!/^0x[0-9a-f]{40}$/i.test(wallet)||!finite(now)||!fresh(ordersAsOf,now,ORDER_SNAPSHOT_MAX_MS))return empty;
 const scope=wallet.toLowerCase(),ids=new Set<string>(),reserved=new Map<string,number>(),byAsset=new Map<string,EnrichedPosition>();
 let positionReady=positionsWallet?.toLowerCase()===scope&&fresh(positionsAsOf,now,POSITION_SNAPSHOT_MAX_MS);
 if(positionReady)for(const p of positions){
   if(typeof p.proxyWallet!=="string"||p.proxyWallet.toLowerCase()!==scope||!p.asset||byAsset.has(p.asset)||(!p.redeemable&&(!finite(p.size)||p.size<=0))){positionReady=false;break;}
   byAsset.set(p.asset,p);
 }
 if(!positionReady)byAsset.clear();
 const result:OrderIntelligence={...empty,ready:true,positionReady,orders:[],sellGross:0,buyGross:0,gaps:[]};
 let sellGross=0,buyGross=0;
 for(const o of orders){
   const id=o.id?.toLowerCase(),original=decimal(o.original_size),matched=decimal(o.size_matched),price=decimal(o.price);
   if(!id||ids.has(id)||!o.asset_id||o.maker_address?.toLowerCase()!==scope||o.status!=="LIVE"||
      (o.side!=="BUY"&&o.side!=="SELL")||original===null||original<=0||matched===null||matched>original||price===null||price<=0||price>=1)return empty;
   ids.add(id);
   const remaining=original-matched,gross=remaining*price,kind=o.order_type==="GTD"?"GTD":o.order_type==="GTC"?"GTC":"unknown";
   if(!finite(gross))return empty;
   const issues:OrderIssue[]=[],expirationMs=expiration(o);
   if(remaining===0)issues.push("live_size_exhausted");
   if(kind==="GTD"){
     if(expirationMs===null)issues.push("expiry_unknown");
     else if(expirationMs<=now)issues.push("deadline_elapsed");
     else if(expirationMs-now<=EXPIRING_WINDOW_MS)issues.push("expiring");
   }else if(kind==="unknown")issues.push("expiry_unknown");
   const p=byAsset.get(o.asset_id),receipt=matchingLocalReceipt(o,receipts);
   const rawDays=p&&!p.redeemable?daysUntilSettlement(p.endDate,new Date(now)):NaN;
   const days=finite(rawDays)&&rawDays>0?rawDays:null;
   const markApr=days===null?null:conditionalApr(price,days);
   let targetAprPercent:number|null=null,targetPrice:number|null=null;
   if(o.side==="SELL"){
     sellGross+=gross;reserved.set(o.asset_id,(reserved.get(o.asset_id)??0)+remaining);
     const target=resolveSellTargetAprInput(o.asset_id,targets,defaultTargetAprPercent).value;
     const n=target.trim()===""?NaN:Number(target);
     targetAprPercent=finite(n)&&n>0&&n<=10000?n:null;
     if(receipt&&targetAprPercent!==null&&Math.abs(receipt.targetAprPercent-targetAprPercent)>1e-8)issues.push("target_changed");
     if(positionReady&&!p)issues.push("position_unavailable");
     if(p&&days===null)issues.push("settlement_unknown");
     if(days!==null&&targetAprPercent!==null){
       targetPrice=priceForApr(targetAprPercent/100,days);
       if(targetPrice!==null&&price+1e-10<targetPrice)issues.push("below_floor");
     }
   }else buyGross+=gross;
   result.orders.push({id:o.id,asset:o.asset_id,side:o.side,remaining,gross,partial:matched>0&&remaining>0,source:receipt?"local_verified":"unknown",kind,expirationMs,markApr,targetAprPercent,targetPrice,issues});
 }
 if(!finite(sellGross)||!finite(buyGross))return empty;
 result.sellGross=sellGross;result.buyGross=buyGross;
 if(positionReady){
   const active=positions.filter(p=>!p.redeemable),allValued=active.every(p=>finite(p.currentValue)&&p.currentValue>=0);
   let total=0,covered=0;
   for(const p of active){
     const held=p.size,open=reserved.get(p.asset)??0,uncovered=Math.max(0,held-open);
     if(finite(p.currentValue)&&p.currentValue>=0){total+=p.currentValue;covered+=p.currentValue*Math.min(1,open/held);}
     if(open>held+1e-6)result.gaps.push({asset:p.asset,title:p.title,outcome:p.outcome,shares:open-held,uncoveredValue:null,kind:"oversubscribed"});
     else if(uncovered>=0.01)result.gaps.push({asset:p.asset,title:p.title,outcome:p.outcome,shares:uncovered,uncoveredValue:finite(p.currentValue)&&p.currentValue>=0?p.currentValue*uncovered/held:null,kind:"uncovered"});
   }
   if(allValued&&total>0&&finite(total)&&finite(covered))result.coverage=covered/total;
   result.gaps.sort((a,b)=>a.kind!==b.kind?(a.kind==="oversubscribed"?-1:1):(b.uncoveredValue??0)-(a.uncoveredValue??0));
 }
 result.partialCount=result.orders.filter(o=>o.partial).length;
 result.expiringCount=result.orders.filter(o=>o.issues.includes("expiring")).length;
 result.reviewCount=result.orders.filter(o=>o.issues.length>0).length;
 return result;
}
export function filterOrderInsights(rows:OrderInsight[],filter:OrderFilter):OrderInsight[]{
 switch(filter){case "review":return rows.filter(o=>o.issues.length>0);case "partial":return rows.filter(o=>o.partial);
 case "expiring":return rows.filter(o=>o.issues.includes("expiring")||o.issues.includes("deadline_elapsed"));
 case "local":return rows.filter(o=>o.source==="local_verified");case "unknown":return rows.filter(o=>o.source==="unknown");default:return rows;}
}
