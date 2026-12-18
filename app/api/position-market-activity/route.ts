import { NextRequest, NextResponse } from "next/server";
import { marketVolume24h, bookSpread, type PositionMarketActivity } from "@/lib/position-market-activity";
import { readPublicJson } from "@/lib/public-api-reader";
import { getOrderBook } from "@/lib/poly-yield/polymarket";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const tokenId = request.nextUrl.searchParams.get("tokenId") ?? "";
  const conditionId = request.nextUrl.searchParams.get("conditionId") ?? "";
  if (!/^\d{1,100}$/.test(tokenId) || !/^0x[0-9a-f]{64}$/i.test(conditionId)) {
    return NextResponse.json({ error: "invalid_market" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL("https://gamma-api.polymarket.com/markets");
  url.searchParams.set("clob_token_ids", tokenId);
  url.searchParams.set("limit", "5");
  const [market, book] = await Promise.allSettled([
    readPublicJson("market-metadata", url, { timeoutMs: 12000 }),
    getOrderBook(tokenId, { timeoutMs: 12000 }).then(value => ({ value, observedAt: new Date().toISOString() })),
  ]);
  const volume24h = market.status === "fulfilled" ? marketVolume24h(market.value.data, tokenId, conditionId) : null;
  const spread = book.status === "fulfilled" ? bookSpread(book.value.value) : { bestBid: null, bestAsk: null, spread: null };
  const result: PositionMarketActivity = {
    volume24h, volumeObservedAt: volume24h !== null && market.status === "fulfilled" ? market.value.observedAt : null,
    ...spread, bookObservedAt: book.status === "fulfilled" ? book.value.observedAt : null,
  };
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
