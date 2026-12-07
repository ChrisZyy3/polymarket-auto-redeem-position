// Manual/CI shadow probe only. No keys, no production writes, no amounts in logs.
import {readFile} from "node:fs/promises";
import {config} from "../lib/config";
import {fetchCashFlowCoverage,type CashFlow} from "../lib/cash-flow";
import {PUSD,TRANSFER,walletTopic,receiptEvidence,scanTransactionHashes} from "../lib/polygon-cash-flow-shadow";
const history=JSON.parse(await readFile(new URL("../data/portfolio-history.json",import.meta.url),"utf8"));
const addresses=[...new Set<string>(history.snapshots.slice().reverse().map((s:{address:string})=>s.address.toLowerCase()))].slice(0,3);
if(addresses.length!==3||addresses.some(a=>!/^0x[0-9a-f]{40}$/.test(a)))throw Error("Expected three history wallets");
let calls=0;
async function rpc(method:string,params:unknown[]){
 if(++calls>60)throw Error("RPC request budget");
 const response=await fetch(config.polygonRpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:calls,method,params}),signal:AbortSignal.timeout(6000),redirect:"error"});
 if(!response.ok)throw Error("RPC HTTP "+response.status);
 const j=await response.json();
 if(j.error||!("result" in j))throw Error("RPC response unavailable");
 return j.result;
}
const hex=(n:bigint)=>"0x"+n.toString(16);
if(await rpc("eth_chainId",[])!=="0x89")throw Error("Unexpected RPC network");
if(await rpc("eth_call",[{to:PUSD,data:"0x313ce567"},"latest"])!=="0x"+"0".repeat(63)+"6")throw Error("Unexpected collateral decimals");
const finalized=await rpc("eth_getBlockByNumber",["finalized",false]);
if(!finalized||!/^0x[0-9a-f]+$/.test(finalized.number)||!/^0x[0-9a-f]+$/.test(finalized.timestamp))throw Error("Finalized block unavailable");
const endBlock=BigInt(finalized.number),startBlock=endBlock-299n;
const start=await rpc("eth_getBlockByNumber",[hex(startBlock),false]);
if(!start||!/^0x[0-9a-f]+$/.test(start.timestamp))throw Error("Scan start unavailable");
const endMs=Number(BigInt(finalized.timestamp))*1000,startMs=Number(BigInt(start.timestamp))*1000;
for(const [i,address] of addresses.entries()){
 const result={wallet:i+1,indexedTransactions:0,amountCorroborated:0,amountNotCorroborated:0,unavailable:0,sampled:0,scanBlocks:300,scanTransactions:0,scanIndexed:0,scanUnclassified:0,scanComplete:false,classification:"not_verified"};
 try{
  const recent=await fetchCashFlowCoverage(address,endMs-7*86400000,endMs,undefined,12000);
  const groups=new Map<string,CashFlow[]>();
  for(const f of recent.flows){const g=groups.get(f.transactionHash)??[];g.push(f);groups.set(f.transactionHash,g);}
  result.indexedTransactions=groups.size;
  for(const [hash,rows] of [...groups].slice(-8)){
   result.sampled++;
   let status="unavailable";
   try{status=receiptEvidence(address,hash,rows,await rpc("eth_getTransactionReceipt",[hash]),endBlock);}catch{}
   if(status==="amount_corroborated")result.amountCorroborated++;
   else if(status==="amount_not_corroborated")result.amountNotCorroborated++;
   else result.unavailable++;
  }
  const common={address:PUSD,fromBlock:hex(startBlock),toBlock:hex(endBlock)};
  const topic=walletTopic(address),hashes=new Set<string>();
  for(const topics of [[TRANSFER,topic],[TRANSFER,null,topic]]){
   const logs=await rpc("eth_getLogs",[{...common,topics}]);
   for(const h of scanTransactionHashes(logs,address,startBlock,endBlock))hashes.add(h);
  }
  result.scanTransactions=hashes.size;
  result.scanIndexed=[...hashes].filter(h=>groups.has(h)).length;
  result.scanUnclassified=result.scanTransactions-result.scanIndexed;
  result.scanComplete=true;
 }catch(e){console.log(JSON.stringify({wallet:i+1,probeError:e instanceof Error&&/^RPC HTTP [0-9]+$/.test(e.message)?e.message:"read_or_validation_unavailable"}));}
 console.log(JSON.stringify(result));
}
console.log(JSON.stringify({rpcCalls:calls,scanSeconds:(endMs-startMs)/1000,scope:"bounded_shadow_only"}));
