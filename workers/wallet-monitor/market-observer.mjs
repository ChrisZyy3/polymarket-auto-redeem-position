import { retryAfterMs } from "./data-client.mjs";
const conditionId=/^0x[0-9a-f]{64}$/i,tokenId=/^[0-9]{1,78}$/;
const list=value=>Array.isArray(value)?value:typeof value==="string"?JSON.parse(value):null;
const mark=value=>value!==null&&value!==undefined&&value!==""&&
  (typeof value==="number"||typeof value==="string")&&Number.isFinite(Number(value))&&Number(value)>=0&&Number(value)<=1;
function parseMarket(row,expected){
  const id=String(row?.conditionId||"").toLowerCase();
  if(!expected.has(id)||typeof row.closed!=="boolean")throw Error("Unexpected market identity or status");
  const tokens=list(row.clobTokenIds);
  if(!Array.isArray(tokens)||!tokens.length||tokens.some(t=>typeof t!=="string"||!tokenId.test(t))||
      new Set(tokens).size!==tokens.length)throw Error("Unverified market token map");
  const closed=row.closed===true||String(row.umaResolutionStatus||"").toLowerCase()==="resolved";
  const prices=closed?null:list(row.outcomePrices);
  if(!closed&&(!Array.isArray(prices)||prices.length!==tokens.length||prices.some(p=>!mark(p))))
    throw Error("Unverified market outcome prices");
  return {id,tokens,prices,closed,endDate:typeof row.endDate==="string"&&Number.isFinite(Date.parse(row.endDate))?row.endDate:null};
}
// Gamma's default is closed=false. Query closed=true only for IDs absent from
// the open result; neither an omitted market nor a closed market proves payout.
export async function readHeldMarkets(holdings,fetcher=fetch){
  const ids=[...new Set(holdings.map(p=>String(p.conditionId||"").toLowerCase()))];
  if(ids.some(id=>!conditionId.test(id))||ids.length>300)throw Error("Invalid or oversized condition set");
  const rows=new Map();
  const get=async(batch,closed)=>{
    if(!batch.length)return;
    const url=new URL("https://gamma-api.polymarket.com/markets");
    url.searchParams.set("limit",String(batch.length));url.searchParams.set("closed",String(closed));
    for(const id of batch)url.searchParams.append("condition_ids",id);
    const r=await fetcher(url.href,{headers:{accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(8000)});
    // Workers cannot construct a redirect:"error" request. Manual mode
    // prevents following redirects; any non-2xx is rejected below.
    if(!r.ok){const e=Error("Gamma HTTP "+r.status);e.status=r.status;e.retryAfterMs=retryAfterMs(r.headers);throw e;}
    const payload=await r.json();
    if(!Array.isArray(payload)||payload.length>batch.length)throw Error("Incomplete or oversized market result");
    const expected=new Set(batch);
    for(const row of payload){const market=parseMarket(row,expected);
      if(rows.has(market.id))throw Error("Duplicate market result");
      rows.set(market.id,market);
    }
  };
  for(let i=0;i<ids.length;i+=20){
    const batch=ids.slice(i,i+20);await get(batch,false);await get(batch.filter(id=>!rows.has(id)),true);
  }
  if(rows.size!==ids.length)throw Error("Incomplete market coverage");
  const positions=[],closed=[];
  for(const p of holdings){
    const market=rows.get(String(p.conditionId).toLowerCase()),idx=market.tokens.indexOf(String(p.asset));
    if(idx<0)throw Error("Held token not found in matching market");
    if(market.closed){closed.push(String(p.asset));continue;}
    if(p.redeemable===true)continue; // never downgrade a real wallet settlement
    const price=Number(market.prices[idx]);
    positions.push({...p,curPrice:price,currentValue:Number(p.size)*price,endDate:market.endDate??p.endDate});
  }
  return {positions,closed:[...new Set(closed)],markets:rows.size};
}
