import { NextRequest, NextResponse } from "next/server";

import { readDailyPositionHistoryFromRawUrl,readPortfolioHistoryFromRawUrl } from "@/lib/github-history-store";
import { readDailyPositionHistoryFromCloudflare,readPortfolioHistoryFromCloudflare } from "@/lib/cloudflare-history-store";
import { resolveHistorySource } from "@/lib/history-source";
import {
  mergeDailyPositionHistory,
  previousShanghaiCalendarDay,
} from "@/lib/position-change";
import { readPortfolioHistory } from "@/lib/portfolio-history-file";
import { mergePrimarySnapshot,type PortfolioHistory } from "@/lib/portfolio-history";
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
    // Only read valuations when the same wallet has conflicting position
    // timestamps across sources (normally zero additional requests).
    let selectedHistory:Promise<PortfolioHistory>|undefined;
    const readSelected=()=>selectedHistory??=(async()=>{
      const [backup,primary]=await Promise.allSettled([
        source.kind==="github"?readPortfolioHistoryFromRawUrl(source):readPortfolioHistory(),
        readPortfolioHistoryFromCloudflare(address),
      ]);
      if(backup.status==="rejected"||primary.status==="rejected")throw Error("Conflicting position baseline cannot be verified");
      return primary.value.snapshots.reduce(mergePrimarySnapshot,backup.value);
    })();
    const read = async (date: string) => {
      const [backup, primary] = await Promise.allSettled([
        readBackup(date),
        readDailyPositionHistoryFromCloudflare(date),
      ]);
      if (backup.status === "rejected" && primary.status === "rejected") throw backup.reason;
      const backupValue = backup.status === "fulfilled" ? backup.value : null;
      const primaryValue = primary.status === "fulfilled" ? primary.value : null;
      if (primaryValue && backupValue) {
        const key=address.toLowerCase();
        const a=backupValue.wallets.find(w=>w.address.toLowerCase()===key),b=primaryValue.wallets.find(w=>w.address.toLowerCase()===key);
        if(a&&b&&a.recordedAt!==b.recordedAt){
          const h=await readSelected();
          const selected=h.snapshots.find(s=>s.address.toLowerCase()===key&&(s.recordedAt===a.recordedAt||s.recordedAt===b.recordedAt));
          if(!selected)throw Error("Conflicting position baseline cannot be verified");
          return mergeDailyPositionHistory(null,date,[selected.recordedAt===b.recordedAt?b:a]);
        }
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
