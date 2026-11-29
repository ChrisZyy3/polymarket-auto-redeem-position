// Opt-in only. A configured reader is the primary source; never rotate to
// the direct Data API on 429, auth errors, timeouts or malformed responses.
const READER = "https://polymarket-position-dashboard.vercel.app/api/internal/monitor-positions";
export function hybridPositionReaderEnabled(env) {
  return typeof env?.POSITION_READER_TOKEN === "string";
}
export function positionReaderFetch(env, fetcher) {
  if (!hybridPositionReaderEnabled(env)) return fetcher;
  return async (input, init={}) => {
    const token=env.POSITION_READER_TOKEN;
    if(!/^[0-9a-f]{64}$/.test(token)) throw Error("Invalid position reader binding");
    const url=new URL(input);
    if(url.origin!=="https://data-api.polymarket.com" || url.pathname!=="/v2/positions" ||
       url.searchParams.get("status")!=="OPEN" || url.searchParams.get("filter_type")!=="TOKENS" ||
       url.searchParams.get("filter_amount")!=="0" || url.searchParams.get("limit")!=="500" ||
       [...url.searchParams.keys()].some(k=>!["user","status","filter_type","filter_amount","limit","cursor"].includes(k)))
      throw Error("Unsupported position reader request");
    const user=url.searchParams.get("user"),cursor=url.searchParams.get("cursor");
    if(!/^0x[0-9a-f]{40}$/.test(user||""))throw Error("Invalid position reader wallet");
    const started=Date.now();
    let response;
    try {
      response=await fetcher(READER,{
        method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token},
        body:JSON.stringify({user,...(cursor?{cursor}:{})}),redirect:"manual",signal:init.signal
      });
    }catch(error){
      const type=error instanceof TypeError?"TypeError":error?.name==="AbortError"||error?.name==="TimeoutError"?"timeout":"network";
      console.info("position_reader_vercel",JSON.stringify({status:null,elapsedMs:Date.now()-started,type}));
      throw error;
    }
    console.info("position_reader_vercel",JSON.stringify({status:response.status,elapsedMs:Date.now()-started,
      reader:response.headers?.get("x-position-reader")==="vercel-v1"}));
    // Cloudflare Workers supports manual/follow, not redirect:"error".
    // Do not follow any 3xx with the Bearer credential; fail the read closed.
    if(response.status>=300&&response.status<400)throw Error("Position reader redirect refused");
    if(response.ok){
      const age=Date.now()-Date.parse(response.headers?.get("x-position-observed-at")||"");
      if(response.headers?.get("x-position-reader")!=="vercel-v1" || !Number.isFinite(age) || age < -5000 || age > 60000)
        throw Error("Position reader freshness not verified");
    }
    return response;
  };
}
