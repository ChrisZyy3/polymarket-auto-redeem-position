import test from "node:test";
import assert from "node:assert/strict";
import {PUSD,TRANSFER,walletTopic,receiptEvidence,amountAtoms,scanTransactionHashes,canonicalReceiptBlock,sampleAcross,createReceiptFallback,readTransferWindow,readBoundedTransferRange} from "../lib/polygon-cash-flow-shadow";
import type {CashFlow} from "../lib/cash-flow";
const a="0x"+"1".repeat(40),b="0x"+"2".repeat(40),h="0x"+"a".repeat(64),bh="0x"+"b".repeat(64);
const word=(n:bigint)=>"0x"+n.toString(16).padStart(64,"0");
const log=(from=b,to=a,n=10000000n,index="0x0")=>({address:PUSD,topics:[TRANSFER,walletTopic(from),walletTopic(to)],data:word(n),transactionHash:h,blockHash:bh,blockNumber:"0x10",logIndex:index,removed:false});
const row:CashFlow={address:a,timestamp:0,type:"DEPOSIT",amount:10,transactionHash:h};
const receipt=(logs:unknown[])=>({transactionHash:h,blockHash:bh,blockNumber:"0x10",status:"0x1",logs});
test("receipt proves pUSD amount only, not capital semantics",()=>{
 assert.equal(receiptEvidence(a,h,[row],receipt([log()]),16n),"amount_corroborated");
 assert.equal(receiptEvidence(a,h,[row],receipt([log(a,b)]),16n),"amount_not_corroborated");
 assert.equal(receiptEvidence(a,h,[row],receipt([log(b,a,15000000n),log(a,b,5000000n,"0x1")]),16n),"amount_corroborated");
 assert.equal(receiptEvidence(a,h,[row,{...row,type:"WITHDRAWAL",amount:1}],receipt([log()]),16n),"unavailable");
 assert.equal(receiptEvidence(a,h,[row],receipt([log()]),15n),"unavailable");
 assert.equal(receiptEvidence(a,h,[row],receipt([log(),log()]),16n),"unavailable");
 assert.equal(receiptEvidence(a,h,[row],receipt([{...log(),address:b}]),16n),"amount_not_corroborated");
 assert.equal(receiptEvidence(a,h,[row],{...receipt([log()]),status:"0x0"},16n),"unavailable");
 assert.equal(amountAtoms(0.0000001),null);
 assert.equal(amountAtoms(0.123456),123456n);
});
test("bounded independent transfer scan deduplicates hashes and rejects invalid scope",()=>{
 assert.deepEqual([...scanTransactionHashes([log(),log(a,b,1n,"0x1")],a,15n,17n)],[h]);
 assert.throws(()=>scanTransactionHashes([log()],a,17n,18n),/Out of range/);
 assert.throws(()=>scanTransactionHashes([log(b,b)],a,15n,17n),/Invalid transfer/);
 assert.throws(()=>scanTransactionHashes([{...log(),removed:true}],a,15n,17n),/Invalid transfer/);
});

test("sample covers oldest and latest evidence; canonical block validates exact observation time",()=>{
 assert.deepEqual(sampleAcross([0,1,2,3,4,5,6,7,8,9],4),[0,3,6,9]);
 assert.deepEqual(sampleAcross([1],2),[1]);
 const b={number:"0x10",hash:bh,timestamp:"0x64"},r=receipt([log()]),f={...row,timestamp:100000};
 assert.equal(canonicalReceiptBlock(r,b,[f],16n),true);
 assert.equal(canonicalReceiptBlock(r,{...b,hash:h},[f],16n),false);
 assert.equal(canonicalReceiptBlock(r,b,[row],16n),false);
 assert.equal(canonicalReceiptBlock(r,b,[f],15n),false);
 assert.equal(receiptEvidence(a,h,[row],receipt([{...log(),blockNumber:"0x11"}]),16n),"unavailable");
 assert.throws(()=>scanTransactionHashes(Array.from({length:2000},()=>log()),a,15n,17n),/capped/);
});

test("receipt fallback is bounded, verifies backup once, and never replaces present evidence",async()=>{
 let primary=0,backup=0,verification=0;
 const read=createReceiptFallback(async()=>{primary++;throw Error("RPC HTTP 403");},async()=>{backup++;return receipt([log()]);},async()=>{verification++;});
 assert.equal((await read(h)).source,"backup");
 assert.equal((await read(h)).source,"backup");
 assert.deepEqual([primary,backup,verification],[2,2,1]);
 const present=createReceiptFallback(async()=>receipt([log(a,b)]),async()=>{throw Error("unexpected backup");},async()=>{throw Error("unexpected verification");});
 assert.equal((await present(h)).source,"primary");
 const nullPrimary=createReceiptFallback(async()=>null,async()=>null,async()=>{});
 await assert.rejects(nullPrimary(h),/Receipt unavailable/);
 const wrongChain=createReceiptFallback(async()=>null,async()=>{throw Error("must not read receipt");},async()=>{throw Error("Backup network mismatch");});
 await assert.rejects(wrongChain(h),/Backup network mismatch/);
 await assert.rejects(read("bad"),/Invalid transaction hash/);
});

test("window fallback discards partial primary evidence and requires verified backup",async()=>{
 let checks=0,reads=0;
 const read=await readTransferWindow(async()=>{throw Error("second directional RPC 403");},async()=>{reads++;return [[log()],[]];},async()=>{checks++;},a,15n,17n);
 assert.equal(read.source,"backup");assert.deepEqual([...read.hashes],[h]);assert.deepEqual([checks,reads],[1,1]);
 const empty=await readTransferWindow(async()=>[[],[]],async()=>{throw Error("must not retry empty");},async()=>{throw Error("must not verify");},a,15n,17n);
 assert.equal(empty.source,"primary");assert.equal(empty.hashes.size,0);
 await assert.rejects(readTransferWindow(async()=>[[log(b,b)],[]],async()=>{throw Error("must not replace malformed evidence");},async()=>{},a,15n,17n),/Invalid transfer/);
 await assert.rejects(readTransferWindow(async()=>{throw Error("403");},async()=>{throw Error("must not query wrong chain");},async()=>{throw Error("Backup scan boundary mismatch");},a,15n,17n),/Backup scan boundary mismatch/);
});

test("range splitting covers exact bounds without gaps and deduplicates hashes",async()=>{
 const seen:string[]=[];
 const r=await readBoundedTransferRange(1n,300n,async(a,b)=>{
  seen.push(a+":"+b);
  if(b-a>=100n)throw Error("RPC HTTP 400");
  return {hashes:new Set([h]),source:a===1n?"backup":"primary"};
 });
 assert.equal(r.chunks,4);assert.equal(r.backupUsed,true);assert.deepEqual([...r.hashes],[h]);
 assert.deepEqual(seen,["1:300","1:150","1:75","76:150","151:300","151:225","226:300"]);
});
test("range splitting stays bounded, rejects partial reads and never hides invalid evidence",async()=>{
 let attempts=0;
 await assert.rejects(readBoundedTransferRange(1n,300n,async(a,b)=>{
  attempts++;
  if(b-a>=150n||a>150n)throw Error("RPC HTTP 403");
  return {hashes:new Set([h]),source:"primary"};
 }),/RPC HTTP 403/);
 assert.ok(attempts<=7);
 for(const error of ["Invalid transfer log","RPC HTTP 429","RPC budget exhausted"]){
  attempts=0;
  await assert.rejects(readBoundedTransferRange(1n,300n,async()=>{attempts++;throw Error(error);}),new RegExp(error));
  assert.equal(attempts,1);
 }
 await assert.rejects(readBoundedTransferRange(1n,301n,async()=>({hashes:new Set(),source:"primary"})),/Invalid scan range/);
});
