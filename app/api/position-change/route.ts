import { NextRequest, NextResponse } from "next/server";

import { readDailyPositionHistoryFromRawUrl } from "@/lib/github-history-store";
import { readDailyPositionHistoryFromCloudflare } from "@/lib/cloudflare-history-store";
import { resolveHistorySource } from "@/lib/history-source";
import {
  mergeDailyPositionHistory,
  previousShanghaiCalendarDay,
} from "@/lib/position-change";
import { selectPositionBaseline } from "@/lib/position-baseline";
import { readDailyPositionHistoryLocal } from "@/lib/position-history-file";
import { isValidEvmAddress } from "@/lib/polymarket";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address")?.trim();
  if (!address || !isValidEvmAddress(address)) {
    return NextResponse.json({ error: "Invalid or missing address" }, { status: 400 });
  }

  const now = new Date();
  const expectedDate = previousShanghaiCalendarDay(now);
  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    const source = resolveHistorySource();
    const readBackup = source.kind === "github"
      ? (date: string) => readDailyPositionHistoryFromRawUrl(source, date)
      : (date: string) => readDailyPositionHistoryLocal(date);
    const read = async (date: string) => {
      const [backup, primary] = await Promise.allSettled([
        readBackup(date),
        readDailyPositionHistoryFromCloudflare(date),
      ]);
      if (backup.status === "rejected" && primary.status === "rejected") throw backup.reason;
      const backupValue = backup.status === "fulfilled" ? backup.value : null;
      const primaryValue = primary.status === "fulfilled" ? primary.value : null;
      if (primaryValue && backupValue) {
        return mergeDailyPositionHistory(backupValue, date, primaryValue.wallets);
      }
      return primaryValue || backupValue;
    };
    return NextResponse.json(
      await selectPositionBaseline(address, now, read),
      { headers },
    );
  } catch (error) {
    console.warn("Position history reference unavailable", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({
      status: "unavailable",
      expectedDate,
      baselineDate: expectedDate,
      referenceKind: null,
      recordedAt: null,
      positions: [],
    }, { headers });
  }
}
