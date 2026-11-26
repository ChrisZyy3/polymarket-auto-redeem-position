import type {ClobOrder} from "./browser-clob";
/** Provenance hint only; never used for authorization or reconciliation. */
export type LocalOrderReceipt={id:string;asset:string;funder:string;price:number;size:number;verifiedAt:number;targetAprPercent:number};
type Store=Pick<Storage,"getItem"|"setItem">;
const key=(funder:string)=>"poly:verified-sell-receipts:v1:"+funder.toLowerCase();
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
function isReceipt(v:unknown,funder:string):v is LocalOrderReceipt{
 if(!v||typeof v!=="object")return false;
 const r=v as Partial<LocalOrderReceipt>;
 return typeof r.id==="string"&&!!r.id&&r.id.length<=256&&typeof r.asset==="string"&&!!r.asset&&r.funder===funder.toLowerCase()&&finite(r.price)&&r.price>0&&r.price<1&&finite(r.size)&&r.size>0&&finite(r.verifiedAt)&&r.verifiedAt>0&&finite(r.targetAprPercent)&&r.targetAprPercent>0&&r.targetAprPercent<=10000;
}
export function readLocalOrderReceipts(store:Store,funder:string):LocalOrderReceipt[]{
 if(!/^0x[0-9a-f]{40}$/i.test(funder))return [];
 try{const value:unknown=JSON.parse(store.getItem(key(funder))??"[]");return Array.isArray(value)?value.filter(v=>isReceipt(v,funder)).slice(0,500):[];}catch{return [];}
}
export function rememberVerifiedSell(store:Store,order:ClobOrder,targetAprPercent:number,verifiedAt=Date.now()):boolean{
 if(order.side!=="SELL"||order.status!=="LIVE"||!/^0x[0-9a-f]{40}$/i.test(order.maker_address))return false;
 const funder=order.maker_address.toLowerCase();
 const row={id:order.id.toLowerCase(),asset:order.asset_id,funder,price:Number(order.price),size:Number(order.original_size),verifiedAt,targetAprPercent};
 if(!isReceipt(row,funder)||!finite(Number(order.size_matched))||Number(order.size_matched)<0||Number(order.size_matched)>=row.size)return false;
 try{store.setItem(key(funder),JSON.stringify([row,...readLocalOrderReceipts(store,funder).filter(r=>r.id!==row.id)].slice(0,500)));return true;}catch{return false;}
}
export function matchingLocalReceipt(order:ClobOrder,receipts:LocalOrderReceipt[]):LocalOrderReceipt|null{
 if(order.side!=="SELL"||order.status!=="LIVE")return null;
 return receipts.find(r=>r.id===order.id.toLowerCase()&&r.asset===order.asset_id&&r.funder===order.maker_address.toLowerCase()&&Math.abs(r.price-Number(order.price))<1e-10&&Math.abs(r.size-Number(order.original_size))<1e-8)??null;
}
