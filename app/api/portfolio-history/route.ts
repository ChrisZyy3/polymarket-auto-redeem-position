import { NextRequest, NextResponse } from "next/server";

import { readPortfolioHistory } from "@/lib/portfolio-history-file";
import { readPortfolioHistoryFromRawUrl } from "@/lib/github-history-store";
import { resolveHistorySource } from "@/lib/history-source";
import {
  calculateHistoryMetrics,
  snapshotsForAddress,
  type PortfolioHistory,
} from "@/lib/portfolio-history";
import { isValidEvmAddress } from "@/lib/polymarket";

export const dynamic = "force-dynamic";

async function readLatestHistory(): Promise<PortfolioHistory> {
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
    const history = await readLatestHistory();
    const snapshots = snapshotsForAddress(history, address);
    return NextResponse.json({ snapshots, metrics: calculateHistoryMetrics(snapshots) }, { headers });
  } catch (error) {
    console.warn("Portfolio history unavailable", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Portfolio history temporarily unavailable" }, { status: 503, headers });
  }
}
