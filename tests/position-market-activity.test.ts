import test from "node:test";
import assert from "node:assert/strict";
import { marketVolume24h, bookSpread } from "../lib/position-market-activity";

const condition = "0x" + "a".repeat(64);
const market = { conditionId: condition, clobTokenIds: '["123","456"]', volume24hr: 1234.5 };
test("volume is attributed only to the matching binary market and token", () => {
  assert.equal(marketVolume24h([market], "456", condition), 1234.5);
  assert.equal(marketVolume24h([market], "999", condition), null);
  assert.equal(marketVolume24h([market], "456", "0x" + "b".repeat(64)), null);
  assert.equal(marketVolume24h([{ ...market, volume24hr: 0 }], "123", condition), 0);
  for (const value of [null, "", -1, "NaN"]) assert.equal(marketVolume24h([{ ...market, volume24hr: value }], "123", condition), null);
});
test("spread uses actual best levels, and missing or crossed books stay unavailable", () => {
  const level = (price: string) => ({ price, size: "1" });
  const book = { bids: [level("0.9"), level("0.95")], asks: [level("0.98"), level("0.97")], tick_size: "0.01" };
  const result = bookSpread(book);
  assert.equal(result.bestBid, 0.95); assert.equal(result.bestAsk, 0.97);
  assert.ok(Math.abs(result.spread! - 0.02) < 1e-10);
  assert.equal(bookSpread({ ...book, asks: [] }).spread, null);
  assert.equal(bookSpread({ ...book, asks: [level("0.94")] }).spread, null);
});
