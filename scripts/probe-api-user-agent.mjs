// Controlled read-only diagnostic, no secrets, no retry or bypass.
const url=new URL("https://data-api.polymarket.com/v2/positions");
// Already public example wallet used by the repository's position tests.
url.search=new URLSearchParams({user:"0x052f4191cd324A348835A846d34dF5b0061e53fb",status:"OPEN",limit:"1",filter_type:"TOKENS",filter_amount:"0"}).toString();
async function probe(label,explicit){
 const start=Date.now();
 try{
  const headers={accept:"application/json",...(explicit?{"user-agent":"PolyYield/2.9 (public market data)"}:{})};
  const response=await fetch(url,{method:"GET",headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
  let validEnvelope=false;
  if(response.ok){try{const body=await response.json();validEnvelope=Array.isArray(body?.data)&&typeof body?.pagination==="object"&&body.pagination!==null;}catch{}}
  else {try{await response.body?.cancel();}catch{}}
  const retryAfter=response.headers.get("retry-after");
  const result={label,status:response.status,elapsedMs:Date.now()-start,validEnvelope,retryAfterPresent:retryAfter!==null};
  console.log(JSON.stringify(result));return response.ok&&validEnvelope&&retryAfter===null;
 }catch{console.log(JSON.stringify({label,status:null,elapsedMs:Date.now()-start,error:"network_or_timeout"}));return false;}
}
if(await probe("runtime-default",false)){
 await new Promise(resolve=>setTimeout(resolve,2000));
 await probe("explicit-polyyield",true);
}else console.log(JSON.stringify({label:"explicit-polyyield",skipped:"first read failed or requested backoff"}));
