import assert from "node:assert/strict";
import test from "node:test";

import {
  appendSnapshot,
  mergePrimarySnapshot,valuationWindowValid,
  calculateHistoryMetrics,
  type PortfolioHistory,
  type PortfolioSnapshot,
} from "../lib/portfolio-history";
import { parsePortfolioAddresses } from "../lib/portfolio-addresses";

const ADDRESS = "0x1111111111111111111111111111111111111111";

function snapshot(recordedAt: string, totalBalance: number): PortfolioSnapshot {
  return {
    recordedAt,
    address: ADDRESS,
    totalBalance,
    positionsValue: totalBalance - 10,
    availableBalance: 10,
    positionCount: 2,
  };
}

test("appendSnapshot replaces an existing snapshot from the same Beijing day", () => {
  const history: PortfolioHistory = {
    version: 1,
    snapshots: [snapshot("2026-07-15T01:00:00.000Z", 100)],
  };

  const updated = appendSnapshot(history, snapshot("2026-07-15T12:00:00.000Z", 105));

  assert.equal(updated.snapshots.length, 1);
  assert.equal(updated.snapshots[0]?.totalBalance, 105);
  assert.equal(updated.snapshots[0]?.recordedAt, "2026-07-15T12:00:00.000Z");
});

test("appendSnapshot keeps different wallets and orders snapshots chronologically", () => {
  const anotherWallet = {
    ...snapshot("2026-07-16T01:00:00.000Z", 90),
    address: "0x2222222222222222222222222222222222222222",
  };
  const history: PortfolioHistory = { version: 1, snapshots: [anotherWallet] };

  const updated = appendSnapshot(history, snapshot("2026-07-14T01:00:00.000Z", 80));

  assert.deepEqual(updated.snapshots.map((item) => item.recordedAt), [
    "2026-07-14T01:00:00.000Z",
    "2026-07-16T01:00:00.000Z",
  ]);
});

test("calculateHistoryMetrics uses the nearest snapshot at or before each lookback", () => {
  const snapshots = [
    snapshot("2026-06-14T00:00:00.000Z", 100),
    snapshot("2026-07-07T00:00:00.000Z", 108),
    snapshot("2026-07-14T00:00:00.000Z", 110),
  ];

  const metrics = calculateHistoryMetrics(snapshots);

  assert.ok(metrics.changeSinceStart !== null);
  assert.ok(Math.abs(metrics.changeSinceStart - 0.1) < 1e-12);
  assert.equal(metrics.balanceChangeSinceStart, 10);
  assert.ok(metrics.annualized7d !== null);
  assert.ok(Math.abs(metrics.annualized7d - 1.603291266635761) < 1e-10);
  assert.ok(metrics.change7d !== null);
  assert.ok(Math.abs(metrics.change7d - 2 / 108) < 1e-12);
  assert.equal(metrics.balanceChange7d, 2);
  assert.ok(metrics.annualized30d !== null);
  assert.ok(Math.abs(metrics.annualized30d - 2.188680476905306) < 1e-10);
  assert.ok(metrics.change30d !== null);
  assert.ok(Math.abs(metrics.change30d - 0.1) < 1e-12);
  assert.equal(metrics.balanceChange30d, 10);
});

test("calculateHistoryMetrics returns null rates when history is too short", () => {
  const metrics = calculateHistoryMetrics([snapshot("2026-07-14T00:00:00.000Z", 110)]);

  assert.equal(metrics.changeSinceStart, 0);
  assert.equal(metrics.balanceChangeSinceStart, 0);
  assert.equal(metrics.annualized7d, null);
  assert.equal(metrics.change7d, null);
  assert.equal(metrics.balanceChange7d, null);
  assert.equal(metrics.annualized30d, null);
  assert.equal(metrics.change30d, null);
  assert.equal(metrics.balanceChange30d, null);
});

test("parsePortfolioAddresses accepts, normalizes, and deduplicates wallet addresses", () => {
  const addresses = parsePortfolioAddresses(
    "0x1111111111111111111111111111111111111111,\n0x2222222222222222222222222222222222222222,0X1111111111111111111111111111111111111111",
  );

  assert.deepEqual(addresses, [
    "0x1111111111111111111111111111111111111111",
    "0x2222222222222222222222222222222222222222",
  ]);
});

test("parsePortfolioAddresses rejects missing or invalid addresses", () => {
  assert.throws(() => parsePortfolioAddresses(undefined), /POLYMARKET_USER_ADDRESSES/);
  assert.throws(() => parsePortfolioAddresses("0xinvalid"), /Invalid EVM address/);
});

test("daily performance uses actual Beijing calendar days and reports the first record", () => {
  const at = new Date("2026-11-26T10:00:00Z");
  const first = snapshot("2026-08-10T16:30:00Z",100);
  const prior = snapshot("2026-11-24T16:30:00Z",120); // Nov 25 Beijing
  const today = snapshot("2026-11-25T16:30:00Z",123); // Nov 26 Beijing
  const metrics = calculateHistoryMetrics([today,first,prior],at);
  assert.equal(metrics.firstRecordedAt,first.recordedAt);
  assert.equal(metrics.latestRecordedAt,today.recordedAt);
  assert.equal(metrics.yesterdayRecordedAt,prior.recordedAt);
  assert.equal(metrics.balanceChange1d,3);
  assert.ok(Math.abs(metrics.change1d! - 0.025)<1e-12);
  for(const incomplete of [[first,today],[first,prior],[first,prior,snapshot("2026-11-27T00:00:00Z",200)]]) {
    const result=calculateHistoryMetrics(incomplete,at);
    assert.equal(result.change1d,null);
    assert.equal(result.balanceChange1d,null);
  }
  const zero=calculateHistoryMetrics([snapshot(prior.recordedAt,0),today],at);
  assert.equal(zero.change1d,null);
  assert.equal(zero.balanceChange1d,123);
  const empty=calculateHistoryMetrics([],at);
  assert.equal(empty.firstRecordedAt,null);
  assert.equal(empty.change1d,null);
});

test("appendSnapshot preserves adjacent Beijing days across UTC midnight and deduplicates the same Beijing day", () => {
  const first = snapshot("2026-11-28T08:00:00.000Z", 100);
  const next = snapshot("2026-11-28T16:30:00.000Z", 110);
  const third = snapshot("2026-11-29T01:10:00.000Z", 111);
  const both = appendSnapshot({version: 1, snapshots: [first]}, next);
  assert.equal(both.snapshots.length, 2);
  const updated = appendSnapshot(both, third);
  assert.deepEqual(updated.snapshots.map(row => row.totalBalance), [100, 111]);
});

test("an invalid primary cannot overwrite a valid same-day repaired archive, and a valid primary can replace rejected history",()=>{
 const bad={...snapshot("2026-12-06T23:55:44.000Z",100),captureWindow:{startedAt:"2026-12-06T23:55:44.000Z",endedAt:"2026-12-07T00:00:49.505Z"}};
 const good={...snapshot("2026-12-07T02:15:00.000Z",110),captureWindow:{startedAt:"2026-12-07T02:15:00.000Z",endedAt:"2026-12-07T02:15:06.000Z"}};
 assert.equal(valuationWindowValid(bad),true);assert.equal(valuationWindowValid(good),true);
 const malformed={...bad,captureWindow:{...bad.captureWindow,endedAt:"2026-12-06T23:55:43.000Z"}};
 assert.deepEqual(mergePrimarySnapshot({version:1,snapshots:[good]},malformed).snapshots,[good]);
 assert.deepEqual(mergePrimarySnapshot({version:1,snapshots:[malformed]},good).snapshots,[good]);
});
