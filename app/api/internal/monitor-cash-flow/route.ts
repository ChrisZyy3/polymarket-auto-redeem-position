import {createMonitorCashFlowHandler} from "@/lib/monitor-cash-flow-reader";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
export async function POST(request:Request){
 return createMonitorCashFlowHandler({token:process.env.POLYMARKET_MONITOR_READER_TOKEN,wallets:process.env.POLYMARKET_MONITOR_READER_WALLETS})(request);
}
