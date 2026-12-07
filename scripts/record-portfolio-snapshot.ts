import "dotenv/config";
import { appendFile } from "node:fs/promises";
import { archiveCapturePhase } from "../lib/archive-capture-window";

import { appendSnapshot,mergePrimarySnapshot } from "../lib/portfolio-history";
import { readPortfolioHistory, writePortfolioHistory } from "../lib/portfolio-history-file";
import { readPortfolioHistoryFromCloudflare, readDailyPositionHistoryFromCloudflare } from "../lib/cloudflare-history-store";
import { parsePortfolioAddresses } from "../lib/portfolio-addresses";
import { capturePortfolioSnapshotWithPositions, type PortfolioCapture } from "../lib/portfolio-snapshot";
import { mergeDailyPositionHistory, shanghaiCalendarDay } from "../lib/position-change";
import { missingSnapshotWallets } from "../lib/snapshot-coverage";
import { readDailyPositionHistoryLocal, writeDailyPositionHistoryLocal } from "../lib/position-history-file";

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

async function main(): Promise<void> {
  const addresses = parsePortfolioAddresses(
    process.env.POLYMARKET_USER_ADDRESSES || process.env.POLYMARKET_USER_ADDRESS,
  );
  const day = shanghaiCalendarDay(new Date());
  const verifyOnly = process.argv.includes("--verify-only");
  // Delayed schedules can start before the intended Beijing capture window.
  const pending=async()=>{if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,"pending=true\n");};
  if(!verifyOnly&&archiveCapturePhase(new Date())==="not_due"){await pending();console.log("Before 08:00 Beijing; daily capture not due.");return;}
  const [diskHistory, diskDaily] = await Promise.all([
    readPortfolioHistory(), readDailyPositionHistoryLocal(day),
  ]);
  let history = diskHistory;
  let daily = diskDaily;

  // Cloudflare Durable Objects are the primary daily source. GitHub Actions
  // mirrors their exact timestamps into the versioned JSON archive. If the
  // Cloudflare snapshot is unavailable or partial, the old direct capture path
  // remains a safe fallback for only the missing wallets.
  if (!verifyOnly) {
    try {
      const [primaryHistory, primaryDaily] = await Promise.all([
        readPortfolioHistoryFromCloudflare(),
        readDailyPositionHistoryFromCloudflare(day),
      ]);
      for (const snapshot of primaryHistory.snapshots) history = mergePrimarySnapshot(history, snapshot);
      if (primaryDaily) {
        // Mirror only the position rows that belong to the selected valuation.
        const chosen=primaryDaily.wallets.filter(w=>history.snapshots.some(s=>s.address.toLowerCase()===w.address.toLowerCase()&&s.recordedAt===w.recordedAt));
        daily = mergeDailyPositionHistory(daily, day, chosen);
      }
      console.log("Cloudflare history sync: portfolio=" + primaryHistory.snapshots.length +
        ", dailyWallets=" + (primaryDaily?.wallets.length ?? 0));
    } catch (error) {
      console.warn("Cloudflare history unavailable; using direct capture fallback: " +
        (error instanceof Error ? error.name : "Unknown error"));
    }
  }

  const missing = missingSnapshotWallets(addresses, day, history, daily);
  if (verifyOnly) {
    if (missing.length) throw new Error("Beijing-day " + day + ": " + missing.length + " wallet snapshot(s) missing or inconsistent");
    return;
  }

  if (!missing.length) {
    if (!sameJson(history, diskHistory)) await writePortfolioHistory(history);
    if (!sameJson(daily, diskDaily)) await writeDailyPositionHistoryLocal(daily!);
    console.log("Beijing-day " + day + ": all " + addresses.length +
      " configured wallets mirrored; no Polymarket API requests.");
    return;
  }

  if(archiveCapturePhase(new Date())!=="fallback"){
    if(!sameJson(history,diskHistory))await writePortfolioHistory(history);
    if(daily&&!sameJson(daily,diskDaily))await writeDailyPositionHistoryLocal(daily);
    await pending();
    console.log("Cloudflare morning capture still pending; no direct fallback before 09:30 Beijing.");
    return;
  }
  // Capture only wallets missing from both the Cloudflare primary and GitHub
  // archive. Sequential requests avoid an upstream burst during backup.
  const captured: PortfolioCapture[] = [];
  for (const address of missing) {
    const recordedAt = new Date();
    if (shanghaiCalendarDay(recordedAt) !== day) break;
    try {
      const item = await capturePortfolioSnapshotWithPositions(address, recordedAt);
      mergeDailyPositionHistory(null, day, [item.walletPositions]);
      captured.push(item);
      console.log("Direct fallback recorded " + item.portfolio.recordedAt +
        ": positions=" + item.walletPositions.positions.length);
    } catch (error) {
      console.error("Snapshot fallback failed: " + (error instanceof Error ? error.name : "Unknown error"));
    }
  }
  const updatedHistory = captured.reduce((current, item) => appendSnapshot(current, item.portfolio), history);
  const updatedPositions = mergeDailyPositionHistory(daily, day, captured.map(item => item.walletPositions));
  await writePortfolioHistory(updatedHistory);
  await writeDailyPositionHistoryLocal(updatedPositions);

  const stillMissing = missingSnapshotWallets(addresses, day, updatedHistory, updatedPositions);
  if (stillMissing.length) {
    throw new Error(stillMissing.length + " wallet snapshot(s) still missing; valid wallets saved for the next catch-up");
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
