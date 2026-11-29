import { createMonitorPositionsHandler } from "@/lib/monitor-positions-reader";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;
export async function POST(request: Request) {
  return createMonitorPositionsHandler({
    token: process.env.POLYMARKET_MONITOR_READER_TOKEN,
    wallets: process.env.POLYMARKET_MONITOR_READER_WALLETS
  })(request);
}
