import type { PortfolioHistory, PortfolioSnapshot } from "./portfolio-history";
import type { DailyPositionHistory } from "./position-change";

const DEFAULT_BASE = "https://polymarket-wallet-monitor.chriszyy3.workers.dev/history";
const baseUrl = () => (process.env.CLOUDFLARE_HISTORY_BASE_URL?.trim() || DEFAULT_BASE).replace(/\/+$/, "");
type Fetcher = typeof fetch;
const addressPattern = /^0x[a-fA-F0-9]{40}$/;

async function readJson(url: string, fetcher: Fetcher): Promise<unknown> {
  const response = await fetcher(url, {
    method: "GET",
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return null;
  if (response.status >= 300 && response.status < 400) throw new Error("Cloudflare history redirect refused");
  if (!response.ok) throw new Error("Cloudflare history read failed (" + response.status + ")");
  return response.json();
}

function validCaptureWindow(value:unknown,recordedAt:string):boolean{
 if(!value||typeof value!=="object")return false;
 const v=value as {startedAt?:unknown;endedAt?:unknown};
 return typeof v.startedAt==="string"&&typeof v.endedAt==="string"&&
  Date.parse(v.startedAt)===Date.parse(recordedAt)&&Number.isFinite(Date.parse(v.endedAt))&&Date.parse(v.endedAt)>=Date.parse(v.startedAt);
}

function validPortfolioSnapshot(value: unknown): value is PortfolioSnapshot {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.address === "string" && addressPattern.test(row.address) &&
    typeof row.recordedAt === "string" && Number.isFinite(Date.parse(row.recordedAt)) &&
    ["totalBalance", "positionsValue", "availableBalance"].every(key =>
      typeof row[key] === "number" && Number.isFinite(row[key]) && Number(row[key]) >= 0) &&
    Number.isInteger(row.positionCount) && Number(row.positionCount) >= 0 &&
    (!Object.hasOwn(row,"captureWindow")||validCaptureWindow(row.captureWindow,row.recordedAt));
}

export async function readPortfolioHistoryFromCloudflare(
  address?: string,
  fetcher: Fetcher = fetch,
): Promise<PortfolioHistory> {
  if (address && !addressPattern.test(address)) throw new Error("Invalid Cloudflare history wallet");
  const url = baseUrl() + "/portfolio" + (address ? "?address=" + encodeURIComponent(address.toLowerCase()) : "");
  const payload = await readJson(url, fetcher) as { version?: unknown; snapshots?: unknown } | null;
  if (!payload || payload.version !== 1 || !Array.isArray(payload.snapshots) ||
      !payload.snapshots.every(validPortfolioSnapshot)) {
    throw new Error("Invalid Cloudflare portfolio history");
  }
  return { version: 1, snapshots: payload.snapshots };
}

export async function readDailyPositionHistoryFromCloudflare(
  date: string,
  fetcher: Fetcher = fetch,
): Promise<DailyPositionHistory | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid Cloudflare history date");
  const payload = await readJson(baseUrl() + "/positions?date=" + encodeURIComponent(date), fetcher) as
    { version?: unknown; date?: unknown; wallets?: unknown } | null;
  if (payload === null) return null;
  if (payload.version !== 1 || payload.date !== date || !Array.isArray(payload.wallets)) {
    throw new Error("Invalid Cloudflare daily position history");
  }
  const wallets = payload.wallets as DailyPositionHistory["wallets"];
  for (const wallet of wallets) {
    if (!wallet || !addressPattern.test(wallet.address) ||
        typeof wallet.recordedAt !== "string" || !Number.isFinite(Date.parse(wallet.recordedAt)) ||
        !Array.isArray(wallet.positions)) throw new Error("Invalid Cloudflare daily wallet snapshot");
    const tokens = new Set<string>();
    for (const point of wallet.positions) {
      if (!point || typeof point.tokenId !== "string" || !point.tokenId || tokens.has(point.tokenId) ||
          typeof point.size !== "number" || !Number.isFinite(point.size) || point.size <= 0 ||
          (point.price !== null && (typeof point.price !== "number" || !Number.isFinite(point.price) || point.price < 0 || point.price > 1)) ||
          (point.value !== null && (typeof point.value !== "number" || !Number.isFinite(point.value) || point.value < 0))) {
        throw new Error("Invalid Cloudflare daily position point");
      }
      tokens.add(point.tokenId);
    }
  }
  return { version: 1, date, wallets };
}
