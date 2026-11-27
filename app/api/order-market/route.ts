import { NextRequest, NextResponse } from 'next/server';
import { parseOrderMarketMetadata } from '@/lib/order-market';
import {readPublicJson} from '@/lib/public-api-reader';
export async function GET(request:NextRequest){
 const tokenId=request.nextUrl.searchParams.get('tokenId')??'';
 if(!/^\d{1,100}$/.test(tokenId))return NextResponse.json({error:'invalid_asset'},{status:400});
 try{
  const url=new URL('https://gamma-api.polymarket.com/markets');
  url.searchParams.set('clob_token_ids',tokenId);url.searchParams.set('limit','5');
  const result=await readPublicJson("market-metadata",url,{timeoutMs:12000});
  const market=parseOrderMarketMetadata(tokenId,result.data);
  return NextResponse.json({market,observedAt:result.observedAt,source:result.source},{headers:{'Cache-Control':'no-store'}});
 }catch{return NextResponse.json({market:null,reason:'market_lookup_failed'},{status:502});}
}
