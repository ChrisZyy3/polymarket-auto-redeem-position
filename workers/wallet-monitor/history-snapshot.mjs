const finite=value=>value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value));
const round=value=>Math.round(Number(value)*1e6)/1e6;
const dayAt=ms=>new Date(ms+8*3600*1000).toISOString().slice(0,10);
const addressPattern=/^0x[a-f0-9]{40}$/;
export function makePositionHistorySnapshot(positions,checkedAt){
  if(!Array.isArray(positions)||!finite(checkedAt)||Number(checkedAt)<=0)return null;
  const rows=[];
  for(const p of positions){
    if(p?.asset==null||!finite(p.size)||Number(p.size)<=0)continue;
    const price=finite(p.curPrice)&&Number(p.curPrice)>=0&&Number(p.curPrice)<=1
      ?round(p.curPrice):null;
    const value=finite(p.currentValue)&&Number(p.currentValue)>=0
      ?round(p.currentValue):null;
    rows.push({tokenId:String(p.asset),price,size:round(p.size),value});
  }
  if(new Set(rows.map(p=>p.tokenId)).size!==rows.length)return null;
  const positionsValue=positions.every(p=>finite(p.currentValue)&&Number(p.currentValue)>=0)
    ?round(positions.reduce((sum,p)=>sum+Number(p.currentValue),0)):null;
  return {checkedAt:Number(checkedAt),positionCount:positions.length,positionsValue,positions:rows};
}
export function walletBalanceAmount(balance){
  if(typeof balance!=="string")return null;
  const match=/^([0-9][0-9,]*\.[0-9]{2}) pUSD$/.exec(balance);
  if(!match)return null;
  const amount=Number(match[1].replace(/,/g,""));
  return Number.isFinite(amount)&&amount>=0?round(amount):null;
}
export function buildDailyHistoryCapture(day,address,lastSuccessAt,snapshot,balance,balanceObservedAtMs){
  const wallet=String(address||"").toLowerCase();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(day))||!addressPattern.test(wallet)||
     !finite(lastSuccessAt)||Number(lastSuccessAt)<=0||!snapshot||
     Number(snapshot.checkedAt)!==Number(lastSuccessAt)||dayAt(Number(lastSuccessAt)*1000)!==day)
    throw Error("Daily wallet snapshot is not aligned to the Beijing day");
  const availableBalance=walletBalanceAmount(balance);
  if(availableBalance===null||!finite(snapshot.positionsValue)||Number(snapshot.positionsValue)<0||
     !Number.isInteger(snapshot.positionCount)||snapshot.positionCount<0||
     !Array.isArray(snapshot.positions))throw Error("Daily wallet economics are incomplete");
  const tokens=new Set();
  for(const p of snapshot.positions){
    if(!p||typeof p.tokenId!=="string"||!p.tokenId||tokens.has(p.tokenId)||
       !finite(p.size)||Number(p.size)<=0||
       (p.price!==null&&(!finite(p.price)||Number(p.price)<0||Number(p.price)>1))||
       !finite(p.value)||Number(p.value)<0)throw Error("Invalid daily position point");
    tokens.add(p.tokenId);
  }
  const positionsValue=round(snapshot.positionsValue);
  const recordedAt=new Date(Number(lastSuccessAt)*1000).toISOString();
  const portfolio={
    recordedAt,address:wallet,totalBalance:round(positionsValue+availableBalance),
    ...(balanceObservedAtMs===undefined?{}:{captureWindow:{startedAt:recordedAt,endedAt:new Date(balanceObservedAtMs).toISOString()}}),
    positionsValue,availableBalance,positionCount:Number(snapshot.positionCount)
  };
  const walletPositions={recordedAt,address:wallet,positions:snapshot.positions};
  const capture={day,portfolio,walletPositions};
  if(!validateDailyHistoryCapture(capture))throw Error("Daily history capture failed validation");
  return capture;
}
export function validateDailyHistoryCapture(body){
  try{
    const {day,portfolio,walletPositions}=body||{};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(day))||
       !portfolio||!walletPositions||!addressPattern.test(String(portfolio.address||"").toLowerCase())||
       String(portfolio.address).toLowerCase()!==String(walletPositions.address||"").toLowerCase()||
       !Number.isFinite(Date.parse(portfolio.recordedAt))||portfolio.recordedAt!==walletPositions.recordedAt||
       dayAt(Date.parse(portfolio.recordedAt))!==day||
       !["totalBalance","positionsValue","availableBalance"].every(k=>finite(portfolio[k])&&Number(portfolio[k])>=0)||
       !Number.isInteger(portfolio.positionCount)||portfolio.positionCount<walletPositions.positions?.length||
       !Array.isArray(walletPositions.positions)||walletPositions.positions.length>10000)return false;
    if(Object.hasOwn(portfolio,"captureWindow")){
      const a=Date.parse(portfolio.captureWindow?.startedAt),b=Date.parse(portfolio.captureWindow?.endedAt);
      if(!Number.isFinite(a)||!Number.isFinite(b)||a!==Date.parse(portfolio.recordedAt)||b<a||dayAt(b)!==day)return false;
    }
    const tokens=new Set();
    for(const p of walletPositions.positions){
      if(!p||typeof p.tokenId!=="string"||!p.tokenId||tokens.has(p.tokenId)||
         !finite(p.size)||Number(p.size)<=0||
         (p.price!==null&&(!finite(p.price)||Number(p.price)<0||Number(p.price)>1))||
         (p.value!==null&&(!finite(p.value)||Number(p.value)<0)))return false;
      tokens.add(p.tokenId);
    }
    const pointValue=walletPositions.positions.reduce((sum,p)=>sum+Number(p.value),0);
    return Math.abs(pointValue-Number(portfolio.positionsValue))<0.01 &&
      Math.abs(Number(portfolio.totalBalance)-Number(portfolio.positionsValue)-Number(portfolio.availableBalance))<0.00001;
  }catch{return false;}
}

/** Legacy captures remain readable, but cannot be silently replaced. */
export function historyWindowValid(portfolio){
 if(!portfolio||!Number.isFinite(Date.parse(portfolio.recordedAt)))return false;
 if(!Object.hasOwn(portfolio,"captureWindow"))return true;
 const a=Date.parse(portfolio.captureWindow?.startedAt),b=Date.parse(portfolio.captureWindow?.endedAt);
 return Number.isFinite(a)&&Number.isFinite(b)&&a===Date.parse(portfolio.recordedAt)&&b>=a&&b-a<=120000&&dayAt(a)===dayAt(b);
}
export function historyRepairAllowed(previous,next,day,now){
 if(!previous||!next||!Object.hasOwn(previous,"captureWindow")||historyWindowValid(previous)||
   !Object.hasOwn(next,"captureWindow")||!historyWindowValid(next)||!Number.isFinite(now))return false;
 const a=Date.parse(previous.recordedAt),b=Date.parse(next.recordedAt),end=Date.parse(next.captureWindow.endedAt);
 return previous.address===next.address&&dayAt(a)===day&&dayAt(b)===day&&dayAt(now)===day&&
  b>a&&end<=now;
}
export function completedHistoryWallets(rows){
 return new Set((rows||[]).filter(row=>row?.eligible!==false).map(row=>String(row.address).toLowerCase()));
}
