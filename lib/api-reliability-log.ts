import type {PublicEndpoint,ReadErrorKind,ReadSource} from "./public-api-reader";

/** Only bounded, explicitly enumerated metrics. Never include addresses, token IDs,
 * URLs, query parameters, payloads, error messages, credentials or financial values.
 * Attempt = actual fetch invocation; read = logical reader call (including cache).
 * HTTP 2xx + JSON success is not business validation. Portfolio query is separate.
 */
type AttemptEvent={event:"upstream_attempt";endpoint:PublicEndpoint;status:number|null;outcome:"json_ok"|ReadErrorKind;durationMs:number};
type ReadEvent={event:"public_read";endpoint:PublicEndpoint;source:ReadSource;outcome:"ok"|ReadErrorKind;status:number|null;durationMs:number;ageMs:number|null};
type PortfolioEvent={event:"portfolio_query";outcome:"ok"|"partial"|"failed";status:200|429|503|502;durationMs:number;errorKind:ReadErrorKind|null;cashAvailable:boolean|null;valuationComplete:boolean|null;rewardKnown:number|null;rewardTotal:number|null};
export type ReliabilityEvent=AttemptEvent|ReadEvent|PortfolioEvent;
export type ReliabilitySink=(event:ReliabilityEvent)=>void;
export const RELIABILITY_LOG_PREFIX="polyyield.reliability.v1 ";
/** Observability must never change the result of a data read. */
export function safelyLog(sink:ReliabilitySink,event:ReliabilityEvent):void{try{sink(event);}catch{/* best-effort logging */}}
export function emitReliabilityEvent(event:ReliabilityEvent):void{
 if(process.env.VERCEL!=="1"&&process.env.VERCEL_ENV!=="production"&&process.env.VERCEL_ENV!=="preview")return;
 // No arbitrary spreading of source objects. Explicitly project the allowed fields.
 const record=event.event==="upstream_attempt"?{event:event.event,endpoint:event.endpoint,status:event.status,outcome:event.outcome,durationMs:event.durationMs}:
  event.event==="public_read"?{event:event.event,endpoint:event.endpoint,source:event.source,outcome:event.outcome,status:event.status,durationMs:event.durationMs,ageMs:event.ageMs}:
  {event:event.event,outcome:event.outcome,status:event.status,durationMs:event.durationMs,errorKind:event.errorKind,cashAvailable:event.cashAvailable,valuationComplete:event.valuationComplete,rewardKnown:event.rewardKnown,rewardTotal:event.rewardTotal};
 try{console.info(RELIABILITY_LOG_PREFIX+JSON.stringify({schema:1,at:new Date().toISOString(),...record}));}catch{/* no interruption */}
}
