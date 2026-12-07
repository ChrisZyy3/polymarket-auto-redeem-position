import test from "node:test";
import assert from "node:assert/strict";
import { missingSnapshotWallets } from "../lib/snapshot-coverage";
import type { PortfolioHistory } from "../lib/portfolio-history";
import type { DailyPositionHistory } from "../lib/position-change";
const a = "0x" + "1".repeat(40), b = "0x" + "2".repeat(40), day = "2026-11-29";
const recordedAt = "2026-11-29T01:10:00.000Z";
const history: PortfolioHistory = {version: 1, snapshots: [
  {address: a, recordedAt, totalBalance: 0, positionsValue: 0, availableBalance: 0, positionCount: 0},
  {address: b, recordedAt, totalBalance: 100, positionsValue: 100, availableBalance: 0, positionCount: 1},
]};
const daily: DailyPositionHistory = {version: 1, date: day, wallets: [
  {address: a, recordedAt, positions: []},
  {address: b, recordedAt, positions: [{tokenId: "no", size: 100, price: 1, value: 100}]},
]};
test("complete coverage needs no more requests including a truly empty wallet", () => {
  assert.deepEqual(missingSnapshotWallets([a, b], day, history, daily), []);
});
test("partial coverage fetches only missing or inconsistent wallets", () => {
  assert.deepEqual(missingSnapshotWallets([a,b], day, history, {...daily, wallets:[daily.wallets[0]]}), [b]);
  assert.deepEqual(missingSnapshotWallets([a,b], day, {...history, snapshots:[history.snapshots[1]]}, daily), [a]);
  assert.deepEqual(missingSnapshotWallets([a,b], day, history, {...daily, wallets:[daily.wallets[0], {...daily.wallets[1], recordedAt:"2026-11-29T02:00:00Z"}]}), [b]);
  assert.deepEqual(missingSnapshotWallets([a,b], day, history, null), [a,b]);
});
test("invalid values and wrong-day captures are not accepted", () => {
  assert.deepEqual(missingSnapshotWallets([a,b], day, history, {...daily, wallets:[daily.wallets[0], {...daily.wallets[1], positions:[{tokenId:"bad",size:100,price:1.1,value:110}]}]}), [b]);
  assert.deepEqual(missingSnapshotWallets([a,b], day, history, {...daily, wallets:[{...daily.wallets[0], recordedAt:"2026-11-28T01:10:00Z"},daily.wallets[1]]}), [a]);
});

test("extended complete capture is retained; malformed valuation remains missing",()=>{
 const bad={...history.snapshots[1],captureWindow:{startedAt:recordedAt,endedAt:"2026-11-29T01:15:05.000Z"}};
 assert.deepEqual(missingSnapshotWallets([a,b],day,{version:1,snapshots:[history.snapshots[0],bad]},daily),[]);
 const malformed={...bad,captureWindow:{...bad.captureWindow,endedAt:"2026-11-29T01:09:59.000Z"}};
 assert.deepEqual(missingSnapshotWallets([a,b],day,{version:1,snapshots:[history.snapshots[0],malformed]},daily),[b]);
});
