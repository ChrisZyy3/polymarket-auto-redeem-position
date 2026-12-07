import { NextRequest, NextResponse } from "next/server";

import { readPortfolioHistory } from "@/lib/portfolio-history-file";
import { readPortfolioHistoryFromRawUrl } from "@/lib/github-history-store";
import { readPortfolioHistoryFromCloudflare } from "@/lib/cloudflare-history-store";
import { resolveHistorySource } from "@/lib/history-source";
import {
  mergePrimarySnapshot,
  snapshotsForAddress,
  type PortfolioHistory,
} from "@/lib/portfolio-history";
import { loadAdjustedHistoryMetrics } from "@/lib/cash-flow-performance";
import { isValidEvmAddress } from "@/lib/polymarket";

export const dynamic = "force-dynamic";

async function readBackupHistory(): Promise<PortfolioHistory> {
  const source = resolveHistorySource();
  return source.kind === "github"
    ? readPortfolioHistoryFromRawUrl(source)
    : readPortfolioHistory();
}

export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address")?.trim();
  if (!address || !isValidEvmAddress(address)) {
    return NextResponse.json({ error: "Invalid or missing address" }, { status: 400 });
  }

  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    const [backup, primary] = await Promise.allSettled([
      readBackupHistory(),
      readPortfolioHistoryFromCloudflare(address),
    ]);
    if (backup.status === "rejected" && primary.status === "rejected") throw backup.reason;
    let history: PortfolioHistory = backup.status === "fulfilled"
      ? backup.value : { version: 1, snapshots: [] };
    // Cloudflare is authoritative for dates it has captured. GitHub remains the
    // long-term archive and fallback for dates before the migration.
    if (primary.status === "fulfilled") {
      for (const snapshot of primary.value.snapshots) history = mergePrimarySnapshot(history, snapshot);
    }
    const snapshots = snapshotsForAddress(history, address);
    const metrics = await loadAdjustedHistoryMetrics(snapshots, snapshots, [address]);
    return NextResponse.json({ snapshots, metrics }, { headers });
  } catch (error) {
    console.warn("Portfolio history unavailable", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Portfolio history temporarily unavailable" }, { status: 503, headers });
  }
}
