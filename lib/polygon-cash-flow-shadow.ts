// Read-only Polygon receipt evidence. Amount corroboration is NOT proof of
// external-capital classification or completeness of the Activity index.
import {config} from "./config";
import type {CashFlow} from "./cash-flow";
const ADDRESS=/^0x[0-9a-f]{40}$/,HASH=/^0x[0-9a-f]{64}$/,WORD=/^0x[0-9a-f]{64}$/;
export const TRANSFER="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const PUSD=config.pusdAddress.toLowerCase();
const uint=(v:unknown)=>typeof v==="string"&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(v)?BigInt(v):null;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export type ReceiptEvidence="amount_corroborated"|"amount_not_corroborated"|"unavailable";
export function amountAtoms(value:number):bigint|null{
 const scaled=value*1e6, rounded=Math.round(scaled);
 return value>0&&Number.isSafeInteger(rounded)&&Math.abs(scaled-rounded)<1e-5?BigInt(rounded):null;
}
export function walletTopic(address:string){
 if(!ADDRESS.test(address))throw Error("Invalid wallet");
 return "0x"+"0".repeat(24)+address.slice(2);
}
/** A receipt's block must match the canonical finalized chain and the indexed
 * observation second. Timing disagreement is evidence unavailable, not an
 * inferred deposit/withdrawal discrepancy. */
export function canonicalReceiptBlock(receipt:unknown,block:unknown,flows:CashFlow[],finalized:bigint):boolean{
 if(!object(receipt)||!object(block)||!HASH.test(String(block.hash))||block.hash!==receipt.blockHash||block.number!==receipt.blockNumber)return false;
 const n=uint(block.number),t=uint(block.timestamp);
 if(n===null||n>finalized||t===null||t>BigInt(Math.floor(Number.MAX_SAFE_INTEGER/1000))||!flows.length)return false;
 return flows.every(f=>Number.isSafeInteger(f.timestamp)&&f.timestamp===Number(t)*1000);
}
export function sampleAcross<T>(rows:T[],limit:number):T[]{
 if(!Number.isSafeInteger(limit)||limit<2)throw Error("Invalid sample cap");
 if(rows.length<=limit)return rows.slice();
 return Array.from({length:limit},(_,i)=>rows[Math.floor(i*(rows.length-1)/(limit-1))]);
}
export function receiptEvidence(address:string,hash:string,flows:CashFlow[],receipt:unknown,finalizedBlock:bigint):ReceiptEvidence{
 if(!ADDRESS.test(address)||!HASH.test(hash)||!flows.length||!object(receipt)||receipt.transactionHash!==hash||receipt.status!=="0x1"||!Array.isArray(receipt.logs)||!HASH.test(String(receipt.blockHash)))return "unavailable";
 const block=uint(receipt.blockNumber);
 if(block===null||block>finalizedBlock||receipt.logs.length>4096)return "unavailable";
 let expected=0n;
 for(const f of flows){
  const n=amountAtoms(f.amount);
  if(f.address!==address||f.transactionHash!==hash||n===null||(f.type!=="DEPOSIT"&&f.type!=="WITHDRAWAL"))return "unavailable";
  expected+=f.type==="DEPOSIT"?n:-n;
 }
 // Mixed-direction or net-zero indexed entries cannot prove individual flows.
 if(expected===0n||new Set(flows.map(f=>f.type)).size!==1)return "unavailable";
 const topic=walletTopic(address),seen=new Set<string>();let observed=0n,legs=0;
 for(const l of receipt.logs){
  if(!object(l)||String(l.address).toLowerCase()!==PUSD)continue;
  if(!Array.isArray(l.topics))return "unavailable";
  if(l.topics[0]!==TRANSFER)continue;
  if(l.topics.length!==3||!WORD.test(String(l.topics[1]))||!WORD.test(String(l.topics[2]))||!WORD.test(String(l.data))||
    l.removed!==false||l.transactionHash!==hash||l.blockHash!==receipt.blockHash||l.blockNumber!==receipt.blockNumber||uint(l.logIndex)===null||seen.has(String(l.logIndex)))return "unavailable";
  seen.add(String(l.logIndex));
  const from=l.topics[1]===topic,to=l.topics[2]===topic;
  if(from===to)continue;
  legs++;observed+=(to?1n:-1n)*BigInt(String(l.data));
 }
 return legs>0&&observed===expected?"amount_corroborated":"amount_not_corroborated";
}
export function scanTransactionHashes(logs:unknown,address:string,from:bigint,to:bigint):Set<string>{
 if(!Array.isArray(logs)||logs.length>=2000)throw Error("Invalid or capped logs");
 const hashes=new Set<string>(),topic=walletTopic(address);
 for(const l of logs){
  if(!object(l)||String(l.address).toLowerCase()!==PUSD||!Array.isArray(l.topics)||l.topics.length!==3||l.topics[0]!==TRANSFER||
    !WORD.test(String(l.topics[1]))||!WORD.test(String(l.topics[2]))||!WORD.test(String(l.data))||
    (l.topics[1]!==topic&&l.topics[2]!==topic)||!HASH.test(String(l.transactionHash))||!HASH.test(String(l.blockHash))||uint(l.logIndex)===null||l.removed!==false)throw Error("Invalid transfer log");
  const b=uint(l.blockNumber);if(b===null||b<from||b>to)throw Error("Out of range log");
  hashes.add(String(l.transactionHash));
 }
 return hashes;
}

// A fallback is permitted only for unavailable read-only receipt evidence,
// not for an amount mismatch or an invalid canonical-chain comparison.
export function createReceiptFallback(primary:(hash:string)=>Promise<unknown>,backup:(hash:string)=>Promise<unknown>,verifyBackup:()=>Promise<void>){
 let verified:Promise<void>|undefined;
 return async(hash:string)=>{
  if(!HASH.test(hash))throw Error("Invalid transaction hash");
  try{
   const result=await primary(hash);
   if(result!==null&&result!==undefined)return {receipt:result,source:"primary" as const};
  }catch{/* unavailable; alternate public provider, no primary retry */}
  verified??=verifyBackup();
  await verified;
  const receipt=await backup(hash);
  if(receipt===null||receipt===undefined)throw Error("Receipt unavailable on both providers");
  return {receipt,source:"backup" as const};
 };
}

/** Read both directional filters atomically from one provider. If either
 * transport read fails, discard the partial window and retry both on the
 * verified backup. Validation happens AFTER provider selection; malformed or
 * contradictory successful evidence is not hidden by fallback. */
export async function readTransferWindow(
 primary:()=>Promise<[unknown,unknown]>,backup:()=>Promise<[unknown,unknown]>,
 verifyBackupWindow:()=>Promise<void>,address:string,from:bigint,to:bigint
){
 let pair:[unknown,unknown],source:"primary"|"backup"="primary";
 try{pair=await primary();}catch{
  await verifyBackupWindow();
  pair=await backup();
  source="backup";
 }
 const hashes=new Set<string>();
 for(const logs of pair)for(const hash of scanTransactionHashes(logs,address,from,to))hashes.add(hash);
 return {hashes,source};
}

/** Split a rejected range into two contiguous non-overlapping child ranges.
 * No partial result is returned when a child fails. Depth is capped at two
 * (at most seven range attempts); the caller also enforces a global RPC budget.
 * Validation errors and rate limits are not treated as range-size failures. */
export async function readBoundedTransferRange(from:bigint,to:bigint,
 read:(a:bigint,b:bigint)=>Promise<{hashes:Set<string>;source:"primary"|"backup"}>){
 if(from<0n||from>to||to-from>=300n)throw Error("Invalid scan range");
 async function visit(a:bigint,b:bigint,depth:number):Promise<{hashes:Set<string>;backupUsed:boolean;chunks:number}>{
  try{
   const r=await read(a,b);
   return {hashes:r.hashes,backupUsed:r.source==="backup",chunks:1};
  }catch(e){
   if(depth>=2||a===b||!(e instanceof Error)||!/^RPC HTTP (400|403|413)$/.test(e.message))throw e;
   const mid=(a+b)/2n;
   const left=await visit(a,mid,depth+1);
   const right=await visit(mid+1n,b,depth+1);
   return {hashes:new Set([...left.hashes,...right.hashes]),backupUsed:left.backupUsed||right.backupUsed,chunks:left.chunks+right.chunks};
  }
 }
 return visit(from,to,0);
}
