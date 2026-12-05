/** Beijing uses UTC+08:00 year-round; use actual execution time, not delayed Cron label. */
export function archiveCapturePhase(now:Date):"not_due"|"mirror_only"|"fallback" {
 if(!Number.isFinite(now.getTime()))throw Error("Invalid archive clock");
 const local=new Date(now.getTime()+8*3600000);
 const minute=local.getUTCHours()*60+local.getUTCMinutes();
 return minute<480?"not_due":minute<570?"mirror_only":"fallback";
}
