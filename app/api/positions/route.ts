import { NextRequest, NextResponse } from 'next/server';
import { fetchCurrentPositions, fetchCashBalance, filterPositionsByMinimumValue,isValidEvmAddress } from '@/lib/polymarket';
import {PublicApiError} from '@/lib/public-api-reader';
import {emitReliabilityEvent} from '@/lib/api-reliability-log';
import { calcApr, isLosing } from '@/lib/apr';
import type { EnrichedPosition } from '@/lib/types';
import { holdingRewardForSlug, combinedHoldingApr } from '@/lib/holding-rewards';
import { conditionalApy, conditionalRemainingProfit } from '@/lib/yield-math';
import { summarizePortfolio } from '@/lib/portfolio-intelligence';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const address = searchParams.get('address');
  const aprThreshold = parseFloat(searchParams.get('aprThreshold') || '8');
  const minSize = parseFloat(searchParams.get('minSize') || '0.1');
  const minValue = parseFloat(searchParams.get('minValue') || '1');
  if (!address||!isValidEvmAddress(address)) return NextResponse.json({error:'Invalid wallet address'},{status:400,headers:{'Cache-Control':'no-store'}});
  const queryStarted=Date.now();
  try {
    // Use the same unfiltered source as the daily portfolio recorder.
    const positionsReadStartedAt=new Date().toISOString();
    const [allPositions, availableBalance] = await Promise.all([
      fetchCurrentPositions(address, 0),
      fetchCashBalance(address).then(v=>Number.isFinite(v)&&v>=0?v:null).catch(()=>null),
    ]);
    const holding=allPositions.filter(p=>!p.redeemable);
    // Short-lived shared metadata; independent reward eligibility per condition.
    const positionsReadCompletedAt=new Date().toISOString();
    const rewardKey=(p:typeof holding[number])=>JSON.stringify([p.eventSlug||p.slug,p.conditionId]);
    const unique=[...new Map(holding.map(p=>[rewardKey(p),p])).values()];
    const rewards=new Map<string,Awaited<ReturnType<typeof holdingRewardForSlug>>>();
    const rewardDeadline=Math.min(Date.now()+6000,Date.parse(positionsReadStartedAt)+16000);
    for(let i=0;i<unique.length;i+=3){
      const remaining=rewardDeadline-Date.now();
      if(remaining<=0)break;
      await Promise.all(unique.slice(i,i+3).map(async p=>{
        rewards.set(rewardKey(p),await holdingRewardForSlug(p.eventSlug||p.slug,undefined,undefined,p.conditionId,remaining));
      }));
    }
    const now=new Date();
    const allEnriched:EnrichedPosition[]=allPositions.map(p=>{
      if(p.redeemable)return {...p,holdRoi:0,costRoi:0,holdApr:null,markApr:null,holdingRewardApr:0,
        holdingRewardEligible:null,costApr:null,daysToSettle:0,status:'redeemable',expectedProfit:0,markApy:null};
      const result=calcApr(p,now);
      const reward=rewards.get(rewardKey(p))??{eligible:null,apr:0};
      const holdApr=combinedHoldingApr(result.holdApr,reward.apr);
      return {...p,holdRoi:result.holdRoi,costRoi:result.costRoi,markApr:result.holdApr,
        markApy:conditionalApy(p.curPrice,result.daysToSettle),holdingRewardApr:reward.apr,
        holdingRewardEligible:reward.eligible,holdApr,costApr:result.costApr,daysToSettle:result.daysToSettle,
        status:(Number.isFinite(p.cashPnl)&&p.cashPnl<0)||isLosing(result,.5)?'losing':holdApr===null||holdApr*100<=aprThreshold?'attention':'good',
        expectedProfit:conditionalRemainingProfit(p.size,p.curPrice),note:result.note};
    });
    const minimumValue=Number.isFinite(minValue)&&minValue>=0?minValue:1;
    const minimumSize=Number.isFinite(minSize)&&minSize>=0?minSize:.1;
    const positions=filterPositionsByMinimumValue(allEnriched.filter(p=>p.size>=minimumSize),minimumValue);
    const observations=[...rewards.values()],known=observations.filter(r=>r.eligible!==null);
    const times=known.flatMap(r=>r.observedAt?[r.observedAt]:[]).sort();
    const summary=summarizePortfolio(allEnriched,availableBalance,positions.length);
    const completedAt=new Date().toISOString();
    const response=NextResponse.json({fetchedAt:positionsReadStartedAt,completedAt,
      freshness:{positionsReadCompletedAt,rewardKnownMarkets:known.length,rewardTotalMarkets:unique.length,
        rewardOldestObservedAt:times[0]??null,rewardCacheHits:observations.filter(r=>r.source==="cache"||r.source==="shared").length},
      summary,positions},
      {headers:{"Cache-Control":"no-store, max-age=0"}});
    emitReliabilityEvent({event:"portfolio_query",outcome:availableBalance!==null&&summary.totalValue!==null&&known.length===unique.length?"ok":"partial",status:200,durationMs:Math.max(0,Date.now()-queryStarted),errorKind:null,cashAvailable:availableBalance!==null,valuationComplete:summary.totalValue!==null,rewardKnown:known.length,rewardTotal:unique.length});
    return response;
  } catch(error) {
    const headers:Record<string,string>={"Cache-Control":"no-store, max-age=0"};
    if(error instanceof PublicApiError){
      const limited=error.status===429;
      if(error.retryAfterMs!==null)headers["Retry-After"]=String(Math.ceil(error.retryAfterMs/1000));
      emitReliabilityEvent({event:"portfolio_query",outcome:"failed",status:limited?429:503,durationMs:Math.max(0,Date.now()-queryStarted),errorKind:error.kind,cashAvailable:null,valuationComplete:null,rewardKnown:null,rewardTotal:null});
      return NextResponse.json({error:limited?"Polymarket API is rate limited; retry later.":"Polymarket positions unavailable.",
       kind:error.kind,upstreamStatus:error.status,retryAfterMs:error.retryAfterMs},{status:limited?429:503,headers});
    }
    emitReliabilityEvent({event:"portfolio_query",outcome:"failed",status:502,durationMs:Math.max(0,Date.now()-queryStarted),errorKind:"invalid-response",cashAvailable:null,valuationComplete:null,rewardKnown:null,rewardTotal:null});
    return NextResponse.json({error:"Polymarket positions unavailable.",kind:"invalid-response"},{status:502,headers});
  }
}
