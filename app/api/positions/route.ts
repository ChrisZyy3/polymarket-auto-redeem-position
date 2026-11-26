import { NextRequest, NextResponse } from 'next/server';
import { fetchCurrentPositions, fetchCashBalance, filterPositionsByMinimumValue } from '@/lib/polymarket';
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
  if (!address) return NextResponse.json({error:'Missing address'},{status:400});
  try {
    // Use the same unfiltered source as the daily portfolio recorder.
    const [allPositions, availableBalance] = await Promise.all([
      fetchCurrentPositions(address, 0),
      fetchCashBalance(address).then(v=>Number.isFinite(v)&&v>=0?v:null).catch(()=>null),
    ]);
    const holding=allPositions.filter(p=>!p.redeemable);
    // Cache a single Gamma response per event for this request, but evaluate
    // reward eligibility against EACH condition ID (not the first market).
    const requests=new Map<string,Promise<Response>>();
    const eventFetch:typeof fetch=async (input,init)=>{
      const key=String(input);
      let pending=requests.get(key);
      if(!pending){pending=fetch(input,init);requests.set(key,pending);}
      return (await pending).clone();
    };
    const rewardKey=(p:typeof holding[number])=>JSON.stringify([p.eventSlug||p.slug,p.conditionId]);
    const unique=[...new Map(holding.map(p=>[rewardKey(p),p])).values()];
    const rewards=new Map<string,Awaited<ReturnType<typeof holdingRewardForSlug>>>();
    for(let i=0;i<unique.length;i+=12){
      await Promise.all(unique.slice(i,i+12).map(async p=>{
        rewards.set(rewardKey(p),await holdingRewardForSlug(p.eventSlug||p.slug,eventFetch,undefined,p.conditionId));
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
    return NextResponse.json({fetchedAt:new Date().toISOString(),summary:summarizePortfolio(allEnriched,availableBalance,positions.length),positions},
      {headers:{"Cache-Control":"no-store, max-age=0"}});
  } catch(error) {
    return NextResponse.json({error:error instanceof Error?error.message:'Failed to fetch'},{status:500});
  }
}
