import type { OrderBook } from "./poly-yield/types";

export type PositionMarketActivity = {
  volume24h: number | null;
  volumeObservedAt: string | null;
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  bookObservedAt: string | null;
};

/** Reject missing/invalid fields, and verify the token and condition before attributing volume. */
export function marketVolume24h(data: unknown, tokenId: string, conditionId: string): number | null {
  if (!Array.isArray(data)) return null;
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const market = item as Record<string, unknown>;
    if (typeof market.conditionId !== "string" || market.conditionId.toLowerCase() !== conditionId.toLowerCase()) continue;
    let tokens: unknown = market.clobTokenIds;
    try { if (typeof tokens === "string") tokens = JSON.parse(tokens); } catch { continue; }
    if (!Array.isArray(tokens) || !tokens.includes(tokenId)) continue;
    const value = market.volume24hr;
    if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
    const amount = Number(value);
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
  }
  return null;
}

export function bookSpread(book: OrderBook): { bestBid: number | null; bestAsk: number | null; spread: number | null } {
  const bestBid = book.bids.length ? Math.max(...book.bids.map(level => Number(level.price))) : null;
  const bestAsk = book.asks.length ? Math.min(...book.asks.map(level => Number(level.price))) : null;
  return { bestBid, bestAsk, spread: bestBid !== null && bestAsk !== null && bestAsk >= bestBid ? bestAsk - bestBid : null };
}
