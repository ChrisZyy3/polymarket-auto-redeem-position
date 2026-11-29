import "dotenv/config";

import { appendSnapshot } from "../lib/portfolio-history";
import { readPortfolioHistory, writePortfolioHistory } from "../lib/portfolio-history-file";
import { parsePortfolioAddresses } from "../lib/portfolio-addresses";
import { capturePortfolioSnapshotWithPositions, type PortfolioCapture } from "../lib/portfolio-snapshot";
import { mergeDailyPositionHistory, shanghaiCalendarDay } from "../lib/position-change";
import { missingSnapshotWallets } from "../lib/snapshot-coverage";
import { readDailyPositionHistoryLocal, writeDailyPositionHistoryLocal } from "../lib/position-history-file";

async function main(): Promise<void> {
  const addresses = parsePortfolioAddresses(
    process.env.POLYMARKET_USER_ADDRESSES || process.env.POLYMARKET_USER_ADDRESS,
  );
  const day = shanghaiCalendarDay(new Date());
  const [history, daily] = await Promise.all([
    readPortfolioHistory(), readDailyPositionHistoryLocal(day),
  ]);
  const missing = missingSnapshotWallets(addresses, day, history, daily);
  if (!missing.length) {
    console.log(`Beijing-day ${day}: all ${addresses.length} configured wallets already captured; no API requests.`);
    return;
  }
  if (process.argv.includes("--verify-only")) {
    throw new Error(`Beijing-day ${day}: ${missing.length} configured wallet snapshot(s) missing or inconsistent`);
  }

  // Capture only missing wallets, sequentially, to avoid bursting the Data API.
  // A successful first capture remains the fixed reference for the Beijing day.
  const captured: PortfolioCapture[] = [];
  for (const address of missing) {
    const recordedAt = new Date();
    if (shanghaiCalendarDay(recordedAt) !== day) break;
    try {
      const item = await capturePortfolioSnapshotWithPositions(address, recordedAt);
      // Validate each wallet before merging it, so a malformed wallet cannot
      // discard the valid captures from other wallets.
      mergeDailyPositionHistory(null, day, [item.walletPositions]);
      captured.push(item);
      console.log(`Recorded ${item.portfolio.recordedAt} for ${address}: positions=${item.walletPositions.positions.length}`);
    } catch (error) {
      console.error(`Snapshot failed for wallet ${address}: ${error instanceof Error ? error.name : "Unknown error"}`);
    }
  }
  if (!captured.length) throw new Error("No missing wallet snapshots were recorded");
  const updatedHistory = captured.reduce((current, item) => appendSnapshot(current, item.portfolio), history);
  const updatedPositions = mergeDailyPositionHistory(daily, day, captured.map(item => item.walletPositions));
  await writePortfolioHistory(updatedHistory);
  await writeDailyPositionHistoryLocal(updatedPositions);

  const stillMissing = missingSnapshotWallets(addresses, day, updatedHistory, updatedPositions);
  if (stillMissing.length) {
    // The workflow commits successful wallets but remains red until full coverage.
    throw new Error(`${stillMissing.length} wallet snapshot(s) still missing; valid wallets saved for the next catch-up`);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
