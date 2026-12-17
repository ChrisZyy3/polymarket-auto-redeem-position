import { previousShanghaiCalendarDay, shanghaiCalendarDay } from "./position-change";

export interface PortfolioSnapshot {
  recordedAt: string;
  /** Acquisition interval, not an atomic valuation; absent on legacy rows. */
  captureWindow?: {startedAt:string;endedAt:string};
  address: string;
  totalBalance: number;
  positionsValue: number;
  availableBalance: number;
  positionCount: number;
}

export interface PortfolioHistory {
  version: 1;
  snapshots: PortfolioSnapshot[];
}

export interface CashFlowPerformanceInfo {
  method: "modified-dietz-linked";
  status: "complete" | "partial" | "unavailable";
  source: "polymarket-activity-v2";
  depositsSinceStart: number | null;
  withdrawalsSinceStart: number | null;
  netDepositSinceStart: number | null;
  moneyWeightedAnnualizedSinceStart: number | null;
  verification?: "indexed-only";
  legacySnapshotCount?: number;
  valuation?: {latestSnapshotAt:string|null;performanceThrough:string|null;excludedDays:number;latestRejected:boolean;longWindowDays?:number;activityCheckedDays?:number;activityUncertainDays?:number};
  matchedInternalTransfers?: number | null;
  ledger?: {wallets:number;requested:number;matched:number;mismatch:number;unavailable:number;providerMissing?:number;oldestObservedAt:string|null};
  periods?: Record<"d1"|"d7"|"d30"|"sinceStart",{from:string;to:string;elapsedDays:number;calendarDays?:number}|null>;
  periodIssues?: Partial<Record<"d7"|"d30","missing_baseline"|"unverified_return">>;
  nav?: {points:{recordedAt:string;index:number;drawdown:number}[];maxDrawdown:number} | null;
}
export interface PortfolioHistoryMetrics {
  cashFlow?: CashFlowPerformanceInfo;
  firstRecordedAt: string | null;
  latestRecordedAt: string | null;
  yesterdayRecordedAt: string | null;
  change1d: number | null;
  balanceChange1d: number | null;
  changeSinceStart: number | null;
  balanceChangeSinceStart: number | null;
  annualizedSinceStart: number | null;
  annualized7d: number | null;
  change7d: number | null;
  balanceChange7d: number | null;
  annualized30d: number | null;
  change30d: number | null;
  balanceChange30d: number | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function snapshotDay(snapshot: PortfolioSnapshot): string {
  return shanghaiCalendarDay(new Date(snapshot.recordedAt));
}

function annualizedChange(start: PortfolioSnapshot, end: PortfolioSnapshot): number | null {
  const startMs = Date.parse(start.recordedAt);
  const endMs = Date.parse(end.recordedAt);
  const elapsedDays = (endMs - startMs) / MS_PER_DAY;

  if (elapsedDays <= 0 || start.totalBalance <= 0 || end.totalBalance < 0) return null;
  return Math.pow(end.totalBalance / start.totalBalance, 365 / elapsedDays) - 1;
}

function lookbackSnapshot(
  snapshots: PortfolioSnapshot[],
  latest: PortfolioSnapshot,
  lookbackDays: number,
): PortfolioSnapshot | undefined {
  const targetMs = Date.parse(latest.recordedAt) - lookbackDays * MS_PER_DAY;
  for (let index = snapshots.length - 1; index >= 0; index -= 1) {
    if (Date.parse(snapshots[index].recordedAt) <= targetMs) {
      return snapshots[index];
    }
  }
  return undefined;
}

/** Structural validity only. Long but complete captures remain stored; the
 * return engine separately checks activity for non-atomic valuation windows. */
export function valuationWindowValid(snapshot:PortfolioSnapshot):boolean {
 const recorded=Date.parse(snapshot.recordedAt);
 if(!Number.isFinite(recorded))return false;
 if(!Object.hasOwn(snapshot,"captureWindow"))return true;
 const a=Date.parse(snapshot.captureWindow?.startedAt??""),b=Date.parse(snapshot.captureWindow?.endedAt??"");
 return Number.isFinite(a)&&Number.isFinite(b)&&a===recorded&&b>=a&&
  shanghaiCalendarDay(new Date(a))===shanghaiCalendarDay(new Date(b));
}
/** Cloudflare wins unless its valuation is explicitly rejected and the
 * archive holds an eligible same-day fallback. Never downgrade a good row. */
export const ACTIVITY_CHECK_WINDOW_MS=120000;
export function valuationWindowNeedsActivityCheck(snapshot:PortfolioSnapshot):boolean{
 return valuationWindowValid(snapshot)&&!!snapshot.captureWindow&&Date.parse(snapshot.captureWindow.endedAt)-Date.parse(snapshot.captureWindow.startedAt)>ACTIVITY_CHECK_WINDOW_MS;
}
export function mergePrimarySnapshot(history:PortfolioHistory,primary:PortfolioSnapshot):PortfolioHistory {
 const backup=history.snapshots.find(s=>s.address.toLowerCase()===primary.address.toLowerCase()&&snapshotDay(s)===snapshotDay(primary));
 if(backup&&valuationWindowValid(backup)&&!valuationWindowValid(primary))return history;
 return appendSnapshot(history,primary);
}

export function appendSnapshot(
  history: PortfolioHistory,
  nextSnapshot: PortfolioSnapshot,
): PortfolioHistory {
  const address = nextSnapshot.address.toLowerCase();
  const day = snapshotDay(nextSnapshot);
  const snapshots = history.snapshots.filter(
    (snapshot) =>
      snapshot.address.toLowerCase() !== address || snapshotDay(snapshot) !== day,
  );

  snapshots.push(nextSnapshot);
  snapshots.sort((left, right) => left.recordedAt.localeCompare(right.recordedAt));
  return { version: 1, snapshots };
}

export function calculateHistoryMetrics(
  input: PortfolioSnapshot[],
  at = new Date(),
): PortfolioHistoryMetrics {
  const snapshots = input.filter(snapshot => Number.isFinite(Date.parse(snapshot.recordedAt)) &&
    Number.isFinite(snapshot.totalBalance) && snapshot.totalBalance >= 0
  ).sort((left, right) => Date.parse(left.recordedAt) - Date.parse(right.recordedAt));
  const first = snapshots[0];
  const latest = snapshots.at(-1);
  // A strict Beijing calendar-day comparison. Do not silently reuse older
  // snapshots or label yesterday's stale portfolio as today's.
  const validClock = Number.isFinite(at.getTime());
  const today = validClock ? shanghaiCalendarDay(at) : null;
  const yesterday = validClock ? previousShanghaiCalendarDay(at) : null;
  const todaySnapshot = latest && today && Date.parse(latest.recordedAt) <= at.getTime() &&
    shanghaiCalendarDay(new Date(latest.recordedAt)) === today ? latest : undefined;
  const yesterdaySnapshot = yesterday ? [...snapshots].reverse().find(snapshot =>
    shanghaiCalendarDay(new Date(snapshot.recordedAt)) === yesterday
  ) : undefined;
  const daily = {
    firstRecordedAt: first?.recordedAt ?? null,
    latestRecordedAt: latest?.recordedAt ?? null,
    yesterdayRecordedAt: yesterdaySnapshot?.recordedAt ?? null,
    change1d: todaySnapshot && yesterdaySnapshot && yesterdaySnapshot.totalBalance > 0
      ? todaySnapshot.totalBalance / yesterdaySnapshot.totalBalance - 1 : null,
    balanceChange1d: todaySnapshot && yesterdaySnapshot
      ? todaySnapshot.totalBalance - yesterdaySnapshot.totalBalance : null,
  };

  if (!first || !latest || first.totalBalance <= 0) {
    return {
      ...daily,
      changeSinceStart: null,
      balanceChangeSinceStart: null,
      annualizedSinceStart: null,
      annualized7d: null,
      change7d: null,
      balanceChange7d: null,
      annualized30d: null,
      change30d: null,
      balanceChange30d: null,
    };
  }

  const baseline7d = lookbackSnapshot(snapshots, latest, 7);
  const baseline30d = lookbackSnapshot(snapshots, latest, 30);

  return {
    ...daily,
    changeSinceStart: latest.totalBalance / first.totalBalance - 1,
    balanceChangeSinceStart: latest.totalBalance - first.totalBalance,
    annualizedSinceStart: annualizedChange(first, latest),
    annualized7d: baseline7d ? annualizedChange(baseline7d, latest) : null,
    change7d: baseline7d ? latest.totalBalance / baseline7d.totalBalance - 1 : null,
    balanceChange7d: baseline7d ? latest.totalBalance - baseline7d.totalBalance : null,
    annualized30d: baseline30d ? annualizedChange(baseline30d, latest) : null,
    change30d: baseline30d ? latest.totalBalance / baseline30d.totalBalance - 1 : null,
    balanceChange30d: baseline30d ? latest.totalBalance - baseline30d.totalBalance : null,
  };
}

export function snapshotsForAddress(
  history: PortfolioHistory,
  address: string,
): PortfolioSnapshot[] {
  const normalizedAddress = address.toLowerCase();
  return history.snapshots.filter(
    (snapshot) => snapshot.address.toLowerCase() === normalizedAddress,
  );
}
