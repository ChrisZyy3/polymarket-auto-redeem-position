import { valuationWindowValid,type PortfolioHistory } from "./portfolio-history";
import { mergeDailyPositionHistory, shanghaiCalendarDay, type DailyPositionHistory } from "./position-change";

// A wallet is complete only when both history files describe the same real capture.
// An empty but successfully captured positions list is valid.
export function missingSnapshotWallets(
  addresses: string[], day: string, history: PortfolioHistory, daily: DailyPositionHistory | null,
): string[] {
  if (history.version !== 1 || !Array.isArray(history.snapshots)) {
    throw new Error("Invalid portfolio history");
  }
  if (!daily || daily.date !== day || daily.version !== 1 || !Array.isArray(daily.wallets)) {
    return [...addresses];
  }
  return addresses.filter(address => {
    const key = address.toLowerCase();
    const entry = daily.wallets.find(wallet => wallet.address.toLowerCase() === key);
    if (!entry || !Array.isArray(entry.positions) || !Number.isFinite(Date.parse(entry.recordedAt))) return true;
    if (shanghaiCalendarDay(new Date(entry.recordedAt)) !== day) return true;
    try {
      mergeDailyPositionHistory(null, day, [entry]);
    } catch {
      return true;
    }
    return !history.snapshots.some(snapshot =>
      snapshot.address.toLowerCase() === key &&
      snapshot.recordedAt === entry.recordedAt &&
      valuationWindowValid(snapshot) &&
      Number.isFinite(snapshot.totalBalance) &&
      Number.isFinite(snapshot.positionsValue) &&
      Number.isFinite(snapshot.availableBalance) &&
      Number.isInteger(snapshot.positionCount) && snapshot.positionCount >= 0
    );
  });
}
