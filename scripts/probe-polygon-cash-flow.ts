// PR-only bounded feasibility check. No credentials, amounts or tx hashes in logs.
// Never call a successful sampled window a complete historical reconciliation.
import {config} from "../lib/config";
import {trackedPortfolioAccounts} from "../lib/tracked-accounts";
import {fetchCashFlowCoverage,type CashFlow} from "../lib/cash-flow";
import {PUSD,TRANSFER,walletTopic,receiptEvidence,canonicalReceiptBlock,sampleAcross,amountAtoms,createReceiptFallback,readTransferWindow,readBoundedTransferRange} from "../lib/polygon-cash-flow-shadow";
const addresses=trackedPortfolioAccounts("").map(a=>a.toLowerCase());
if(addresses.length!==3||new Set(addresses).size!==3||addresses.some(a=>!/^0x[0-9a-f]{40}$/.test(a)))throw Error("Expected three tracked wallets");
let calls=0;
const deadline=Date.now()+150000, budget=150;
const BACKUP_RPC="https://polygon.drpc.org/";
async function rpcAt(endpoint:string,method:string,params:unknown[]){
 const remaining=deadline-Date.now();
 if(calls>=budget||remaining<=0)throw Error("RPC budget exhausted");
 const id=++calls;
 const response=await fetch(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id,method,params}),signal:AbortSignal.timeout(Math.min(6000,remaining)),redirect:"error"});
 if(!response.ok)throw Error("RPC HTTP "+response.status);
 const j=await response.json();
 if(j.jsonrpc!=="2.0"||j.id!==id||j.error||!("result" in j))throw Error("RPC response unavailable");
 return j.result;
}
const rpc=(method:string,params:unknown[])=>rpcAt(config.polygonRpcUrl,method,params);
const backupRpc=(method:string,params:unknown[])=>rpcAt(BACKUP_RPC,method,params);
const hex=(n:bigint)=>"0x"+n.toString(16);
const quantity=(v:unknown)=>typeof v==="string"&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(v)?BigInt(v):null;
type Block={number:string;timestamp:string;hash:string};
const blocks=new Map<string,Block>();
function validBlock(v:unknown):v is Block{
 if(!v||typeof v!=="object")return false;
 const b=v as Block;
 return quantity(b.number)!==null&&quantity(b.timestamp)!==null&&/^0x[0-9a-f]{64}$/.test(b.hash);
}
async function readBlock(n:bigint):Promise<Block>{
 const key=hex(n),hit=blocks.get(key);if(hit)return hit;
 const b=await rpc("eth_getBlockByNumber",[key,false]);
 if(!validBlock(b)||b.number!==key)throw Error("Block unavailable");
 blocks.set(key,b);return b;
}
if(await rpc("eth_chainId",[])!=="0x89")throw Error("Unexpected RPC network");
const finalized=await rpc("eth_getBlockByNumber",["finalized",false]);
if(!validBlock(finalized))throw Error("Finalized block unavailable");
const endBlock=BigInt(finalized.number),endMs=Number(BigInt(finalized.timestamp))*1000;
blocks.set(finalized.number,finalized);
if(await rpc("eth_call",[{to:PUSD,data:"0x313ce567"},finalized.number])!=="0x"+"0".repeat(63)+"6")throw Error("Unexpected collateral decimals");
// Verify backup network and canonical finalized anchor once before use.
// Keep primary block/time checks for historical receipts; never fall back
// after a genuine amount discrepancy.
let backupVerification:Promise<void>|undefined;
const verifyBackup=()=>backupVerification??=(async()=>{
 if(await backupRpc("eth_chainId",[])!=="0x89")throw Error("Backup network mismatch");
 const anchor=await backupRpc("eth_getBlockByNumber",[finalized.number,false]);
 const tip=await backupRpc("eth_getBlockByNumber",["finalized",false]);
 if(!validBlock(anchor)||!validBlock(tip)||anchor.number!==finalized.number||anchor.hash!==finalized.hash||anchor.timestamp!==finalized.timestamp||BigInt(tip.number)<endBlock)throw Error("Backup finalized anchor mismatch");
})();
const readReceipt=createReceiptFallback(
 hash=>rpc("eth_getTransactionReceipt",[hash]),
 hash=>backupRpc("eth_getTransactionReceipt",[hash]),
 verifyBackup
);
const checkedBackupBlocks=new Set<string>();
async function verifyBackupWindow(a:Block,b:Block){
 await verifyBackup();
 for(const expected of [a,b]){
  if(checkedBackupBlocks.has(expected.number))continue;
  const actual=await backupRpc("eth_getBlockByNumber",[expected.number,false]);
  if(!validBlock(actual)||actual.number!==expected.number||actual.hash!==expected.hash||actual.timestamp!==expected.timestamp)throw Error("Backup scan boundary mismatch");
  checkedBackupBlocks.add(expected.number);
 }
}
// Independently chosen, separated block windows; offsets are block counts,
// not an assertion about exact days. Scan actual timestamps reported below.
const independentEnds=[endBlock,endBlock-57600n,endBlock-403200n];
const historyStart=endMs-90*86400000;
let incomplete=false;
for(const [i,address] of addresses.entries()){
 const result={wallet:i+1,indexedDays:90,indexedReadComplete:false,indexedTransactions:0,amountCorroborated:0,amountNotCorroborated:0,unavailable:0,sampled:0,canonicalTimeUnavailable:0,backupReceipts:0,backupWindows:0,splitWindows:0,scanChunks:0,scanWindows:0,scanFailures:0,scanTransactions:0,scanIndexed:0,scanUnclassified:0,targetHashes:0,targetHashesFound:0,classification:"not_verified"};
 const groups=new Map<string,CashFlow[]>(),targetBlocks=new Map<string,bigint>();
 try{
  const recent=await fetchCashFlowCoverage(address,historyStart,endMs,undefined,12000);
  for(const f of recent.flows){const g=groups.get(f.transactionHash)??[];g.push(f);groups.set(f.transactionHash,g);}
  result.indexedReadComplete=true;
  result.indexedTransactions=groups.size;
  const sampled=sampleAcross([...groups],12);
  for(const [hash,rows] of sampled){
   result.sampled++;
   let status="unavailable",stage="receipt_rpc";
   try{
    const evidence=await readReceipt(hash),receipt=evidence.receipt as any;
    if(evidence.source==="backup")result.backupReceipts++;
    stage="block_rpc";
    const n=quantity(receipt?.blockNumber);
    if(n!==null&&n<=endBlock&&canonicalReceiptBlock(receipt,await readBlock(n),rows,endBlock)){
     stage="receipt_evidence";
     status=receiptEvidence(address,hash,rows,receipt,endBlock);
     if(status==="amount_corroborated")targetBlocks.set(hash,n);
     else{
      const ls=Array.isArray(receipt?.logs)?receipt.logs:[];
      const pusd=ls.filter((l:Record<string,unknown>)=>String(l?.address).toLowerCase()===PUSD&&Array.isArray(l.topics)&&l.topics[0]===TRANSFER);
      console.log(JSON.stringify({wallet:i+1,diagnostic:"receipt_evidence",status,types:[...new Set(rows.map(r=>r.type))],sameDirection:new Set(rows.map(r=>r.type)).size===1,atomPrecision:rows.every(r=>amountAtoms(r.amount)!==null),receiptStatus:receipt?.status==="0x1"?"success":"other",logCount:ls.length,pusdTransfers:pusd.length,removedTypes:[...new Set(pusd.map((l:Record<string,unknown>)=>typeof l.removed))],blockNumberMatches:pusd.every((l:Record<string,unknown>)=>l.blockNumber===receipt.blockNumber),blockHashMatches:pusd.every((l:Record<string,unknown>)=>l.blockHash===receipt.blockHash),txHashMatches:pusd.every((l:Record<string,unknown>)=>l.transactionHash===hash),topicLengths:[...new Set(pusd.map((l:{topics:unknown[]})=>l.topics.length))],transferTokenCounts:Object.fromEntries([...new Set(ls.filter((l:{topics?:unknown[]})=>l?.topics?.[0]===TRANSFER).map((l:{address:string})=>l.address.toLowerCase()))].map(t=>[t,ls.filter((l:{address:string;topics?:unknown[]})=>l?.topics?.[0]===TRANSFER&&l.address.toLowerCase()===t).length]))}));
     }
    }else{result.canonicalTimeUnavailable++;console.log(JSON.stringify({wallet:i+1,diagnostic:"canonical_block_or_time_unavailable",receiptPresent:!!receipt,blockQuantityValid:n!==null,withinFinalized:n!==null&&n<=endBlock}));}
   }catch(e){console.log(JSON.stringify({wallet:i+1,diagnostic:stage,error:e instanceof Error&&/^RPC HTTP [0-9]+$/.test(e.message)?e.message:"read_or_validation_failed"}));}
   if(status==="amount_corroborated")result.amountCorroborated++;
   else if(status==="amount_not_corroborated")result.amountNotCorroborated++;
   else result.unavailable++;
  }
 }catch{incomplete=true;console.log(JSON.stringify({wallet:i+1,probeError:"indexed_read_unavailable"}));}
 const target=sampleAcross([...targetBlocks],2);
 result.targetHashes=target.length;
 const windows=new Map<string,{from:bigint;to:bigint;kind:"independent"|"target"}>();
 for(const to of independentEnds)windows.set(String(to-299n)+":"+to,{from:to-299n,to,kind:"independent"});
 for(const [,n] of target){
  const from=n>149n?n-149n:0n,to=n+150n>endBlock?endBlock:n+150n;
  windows.set(String(from)+":"+to,{from,to,kind:"target"});
 }
 const hashes=new Set<string>();
 for(const w of windows.values()){
  let stage="window_blocks";
  try{
   const [a,b]=[await readBlock(w.from),await readBlock(w.to)];
   const startMs=Number(BigInt(a.timestamp))*1000,stopMs=Number(BigInt(b.timestamp))*1000;
   if(startMs>stopMs||stopMs>endMs)throw Error("Scan time invalid");
   const topic=walletTopic(address);
   stage="window_logs";
   const {hashes:local,backupUsed,chunks}=await readBoundedTransferRange(w.from,w.to,async(from,to)=>{
    const common={address:PUSD,fromBlock:hex(from),toBlock:hex(to)};
    const pair=async(read:typeof rpc):Promise<[unknown,unknown]>=>[
     await read("eth_getLogs",[{...common,topics:[TRANSFER,topic]}]),
     await read("eth_getLogs",[{...common,topics:[TRANSFER,null,topic]}])
    ];
    return readTransferWindow(()=>pair(rpc),()=>pair(backupRpc),async()=>verifyBackupWindow(await readBlock(from),await readBlock(to)),address,from,to);
   });
   if(backupUsed)result.backupWindows++;
   if(chunks>1)result.splitWindows++;
   result.scanChunks+=chunks;
   result.scanWindows++;
   for(const h of local)hashes.add(h);
   console.log(JSON.stringify({wallet:i+1,window:w.kind,backupUsed,chunks,from:new Date(startMs).toISOString(),to:new Date(stopMs).toISOString(),blocks:Number(w.to-w.from+1n),transactions:local.size}));
  }catch(e){
   result.scanFailures++;incomplete=true;
   const reason=e instanceof Error&&/^(RPC HTTP [0-9]+|RPC budget exhausted|RPC response unavailable|Backup network mismatch|Backup finalized anchor mismatch|Backup scan boundary mismatch|Invalid or capped logs|Invalid transfer log|Out of range log|Block unavailable|Scan time invalid)$/.test(e.message)?e.message:"read_or_validation_failed";
   console.log(JSON.stringify({wallet:i+1,window:w.kind,diagnostic:stage,error:reason}));
  }
 }
 result.scanTransactions=hashes.size;
 // "Unclassified" explicitly includes trades, rewards and conversions; it is
 // not an estimate of missing capital flow. Do not classify when read failed.
 if(result.indexedReadComplete){
  result.scanIndexed=[...hashes].filter(h=>groups.has(h)).length;
  result.scanUnclassified=result.scanTransactions-result.scanIndexed;
 }
 result.targetHashesFound=target.filter(([h])=>hashes.has(h)).length;
 if(result.targetHashesFound!==result.targetHashes||result.unavailable>0||result.amountNotCorroborated>0)incomplete=true;
 // A complete receipt sample and successful windows are still not a full
 // historical classification/completeness check. Report them separately.
 const receiptStatus=!result.indexedReadComplete?"unavailable":result.amountNotCorroborated>0?"amount_discrepancy":result.unavailable>0?"incomplete":result.sampled===0?"no_indexed_transactions":"sample_corroborated";
 const scanStatus=result.scanFailures>0||result.targetHashesFound!==result.targetHashes?"incomplete":"sample_windows_read";
 console.log(JSON.stringify({...result,receiptStatus,scanStatus,historyCompleteness:"not_verified"}));
}
console.log(JSON.stringify({rpcCalls:calls,scope:"bounded_shadow_only",historyCompleteness:"not_verified",incomplete}));
if(incomplete)process.exitCode=1;
