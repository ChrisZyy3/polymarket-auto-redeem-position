import { poll, push, auditSnapshot, deliverPending, recordPollFailure, walletLabel } from "./monitor.mjs";
import { lowApyMessage } from "./low-apy.mjs";
import { walletPusdBalance } from "./notification.mjs";
import { digestDate, digestWindow, composeDailyDigest,
  validDailySnapshots, enqueueDigest } from "./asset-digest.mjs";
import { healthSummary, HEALTH_STALE_SECONDS } from "./health.mjs";
import { eventDrivenEnabled,eventHealth,eventHealthSummary } from "./event-schedule.mjs";
import { healthTransition, healthNotification } from "./monitor-health.mjs";
import { positionCircuitGate, positionCircuitUpdate } from "./position-circuit.mjs";
import { DATA_API_CIRCUIT_ID, dataApiCircuitGate, dataApiCircuitUpdate } from "./data-api-circuit.mjs";
import { buildDailyHistoryCapture, validateDailyHistoryCapture, historyWindowValid, historyRepairAllowed, completedHistoryWallets } from "./history-snapshot.mjs";
import {initializeLedgerSql,ledgerAuthorized,ledgerInstance,ledgerDoRoute,runDailyIndexedLedgerSync} from "./cash-flow-ledger.mjs";

// One configured wallet per Durable Object. Preserve the legacy address as a fallback.
export function walletAddresses(env) {
  const raw = String(env.WALLET_ADDRESSES ?? "").trim();
  const values = raw ? (raw.startsWith("[") ? JSON.parse(raw) : raw.split(/[\s,;，、；]+/)) : [env.WALLET_ADDRESS];
  if (!Array.isArray(values) || values.length === 0 || values.length > 20) {
    throw new Error("WALLET_ADDRESSES must contain 1-20 wallet addresses");
  }
  const unique = [];
  const seen = new Set();
  for (const value of values) {
    const address = String(value ?? "").trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error("Invalid wallet address in WALLET_ADDRESSES");
    if (!seen.has(address)) {
      seen.add(address);
      unique.push(address);
    }
  }
  return unique;
}

export class WalletMonitor {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.running = null;
    // WalletMonitor is already SQLite-backed in production. Unit-test
    // doubles may omit blockConcurrencyWhile/sql; production history DOs do not.
    if(typeof ctx.blockConcurrencyWhile==="function" && typeof ctx.storage?.sql?.exec==="function"){
      ctx.blockConcurrencyWhile(async () => {
        ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS daily_portfolio_history (day TEXT NOT NULL, address TEXT NOT NULL, recorded_at TEXT NOT NULL, portfolio_json TEXT NOT NULL, positions_json TEXT NOT NULL, PRIMARY KEY(day,address))");
        ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS daily_portfolio_history_address_date ON daily_portfolio_history(address,day)");
        ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS daily_portfolio_history_rejected (day TEXT NOT NULL, address TEXT NOT NULL, recorded_at TEXT NOT NULL, portfolio_json TEXT NOT NULL, positions_json TEXT NOT NULL, replaced_at TEXT NOT NULL, PRIMARY KEY(day,address,recorded_at))");
      initializeLedgerSql(ctx.storage.sql);
      });
    }
  }

  async alarm() {
    // Alarm is a separate delivery channel. Existing pending messages are
    // retried independently of Polymarket Data API availability.
    if (this.running) await this.running;
    if (!this.running) {
      this.running = deliverPending(this.ctx.storage, this.env, fetch, undefined, "alarm")
        .finally(() => { this.running = null; });
    }
    await this.running;
    const collected=await this.ctx.storage.get("low-apr-collected");
    if(Array.isArray(collected)&&collected.length){
      const response=await this.fetch(new Request("https://internal/low-apr-aggregate",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({phase:"flush"})
      }));
      if(!response.ok)throw new Error("LOW APR alarm flush failed");
      const result=await response.json();
      if(result.ok!==true)throw new Error("LOW APR alarm flush rejected");
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    // These endpoints are reachable only through this Worker binding, not the
    // public HTTP router. Use a dedicated DO name, never a monitored wallet ID.
    if(["/cash-flow-status","/cash-flow-ledger","/cash-flow-sync"].includes(url.pathname)){
      const address=url.searchParams.get("wallet")??"";
      if(!walletAddresses(this.env).includes(address))return Response.json({error:"Wallet not allowed"},{status:403});
      if(url.pathname==="/cash-flow-sync"){
        if(request.method!=="POST")return Response.json({error:"Method not allowed"},{status:405});
        if(!this.running)this.running=Promise.resolve(ledgerDoRoute(this.ctx.storage.sql,url.pathname,address,this.env,Date.now())).finally(()=>{this.running=null});
        return this.running;
      }
      if(request.method!=="GET")return Response.json({error:"Method not allowed"},{status:405});
      return ledgerDoRoute(this.ctx.storage.sql,url.pathname,address,this.env,Date.now());
    }
    if(url.pathname==="/history-status" && request.method==="GET"){
      const day=url.searchParams.get("date")||"";
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day))
        return Response.json({ok:false,error:"Invalid Beijing day"},{status:400});
      const rows=this.ctx.storage.sql.exec(
        "SELECT address,recorded_at,portfolio_json FROM daily_portfolio_history WHERE day=? ORDER BY address",day
      ).toArray();
      const wallets=rows.map(row=>({address:row.address,recorded_at:row.recorded_at,eligible:historyWindowValid(JSON.parse(row.portfolio_json))}));
      return Response.json({ok:true,date:day,wallets});
    }
    if(url.pathname==="/history-save" && request.method==="POST"){
      try{
        const body=await request.json();
        if(!validateDailyHistoryCapture(body) ||
           !historyWindowValid(body?.portfolio) ||
           !walletAddresses(this.env).includes(String(body?.portfolio?.address||"").toLowerCase()))
          return Response.json({ok:false,error:"Invalid daily history capture"},{status:400});
        const existing=this.ctx.storage.sql.exec(
          "SELECT recorded_at,portfolio_json,positions_json FROM daily_portfolio_history WHERE day=? AND address=?",
          body.day,body.portfolio.address
        ).toArray();
        if(existing.length){
          const old=existing[0],previous=JSON.parse(old.portfolio_json);
          if(historyWindowValid(previous))
            return Response.json({ok:true,stored:false,duplicate:true,recordedAt:old.recorded_at});
          const now=Date.now();
          if(!historyRepairAllowed(previous,body.portfolio,body.day,now))
            return Response.json({ok:true,stored:false,duplicate:false,reason:"invalid_repair"});
          // Synchronous atomic transaction: archive both old payloads before
          // switching the active same-day valuation and position baseline.
          this.ctx.storage.transactionSync(()=>{
            this.ctx.storage.sql.exec(
              "INSERT INTO daily_portfolio_history_rejected(day,address,recorded_at,portfolio_json,positions_json,replaced_at) VALUES(?,?,?,?,?,?)",
              body.day,body.portfolio.address,old.recorded_at,old.portfolio_json,old.positions_json,new Date(now).toISOString());
            this.ctx.storage.sql.exec(
              "UPDATE daily_portfolio_history SET recorded_at=?,portfolio_json=?,positions_json=? WHERE day=? AND address=?",
              body.portfolio.recordedAt,JSON.stringify(body.portfolio),JSON.stringify(body.walletPositions),body.day,body.portfolio.address);
          });
          console.info("wallet_history_snapshot_repaired",JSON.stringify({day:body.day,wallet:walletLabel(body.portfolio.address),previousAt:old.recorded_at,recordedAt:body.portfolio.recordedAt}));
          return Response.json({ok:true,stored:true,repaired:true});
        }
        this.ctx.storage.sql.exec(
          "INSERT INTO daily_portfolio_history(day,address,recorded_at,portfolio_json,positions_json) VALUES(?,?,?,?,?)",
          body.day,body.portfolio.address,body.portfolio.recordedAt,
          JSON.stringify(body.portfolio),JSON.stringify(body.walletPositions)
        );
        return Response.json({ok:true,stored:true});
      }catch(error){
        console.error("wallet_history_store_failed",String(error?.message||"error").slice(0,120));
        return Response.json({ok:false,error:"History storage failed"},{status:502});
      }
    }
    if(url.pathname==="/history-portfolio" && request.method==="GET"){
      const address=url.searchParams.get("address")?.toLowerCase();
      if(address && !/^0x[a-f0-9]{40}$/.test(address))
        return Response.json({ok:false,error:"Invalid wallet"},{status:400});
      const rows=address
        ? this.ctx.storage.sql.exec("SELECT portfolio_json FROM daily_portfolio_history WHERE address=? ORDER BY day",address).toArray()
        : this.ctx.storage.sql.exec("SELECT portfolio_json FROM daily_portfolio_history ORDER BY day,address").toArray();
      return Response.json({version:1,snapshots:rows.map(row=>JSON.parse(row.portfolio_json))});
    }
    if(url.pathname==="/history-positions" && request.method==="GET"){
      const day=url.searchParams.get("date")||"";
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day))
        return Response.json({ok:false,error:"Invalid Beijing day"},{status:400});
      const rows=this.ctx.storage.sql.exec(
        "SELECT positions_json FROM daily_portfolio_history WHERE day=? ORDER BY address",day
      ).toArray();
      return Response.json({version:1,date:day,wallets:rows.map(row=>JSON.parse(row.positions_json))});
    }
    if(url.pathname==="/digest-state"){
      const state=await this.ctx.storage.get("monitor");
      return Response.json({ok:true,date:state?.lastDailyDate??null});
    }
    if(url.pathname==="/digest-enqueue" && request.method==="POST"){
      try{
        const body=await request.json();
        // The balance lookups may finish after midnight even if the tick began
        // before it. This guard belongs at the point that persists the outbox.
        if(body.day!==digestDate(Date.now()))
          return Response.json({ok:true,queued:false,skipped:"outside_window"});
        const queued=await enqueueDigest(this.ctx.storage,body.day,body.item,body.now);
        if(queued.queued){
          // All writes happen before the push. Alarm retries deferred messages.
          const sent=await deliverPending(this.ctx.storage,this.env,fetch,body.now,"digest");
          return Response.json({...queued,accepted:sent.accepted,pending:sent.pending});
        }
        return Response.json({...queued,accepted:0});
      }catch(error){
        console.error("wallet_digest_queue_failed",String(error?.message||"error").slice(0,140));
        return Response.json({ok:false,error:"Digest enqueue failure"},{status:502});
      }
    }
    // Shared LOW APR coordinator collects wallet alerts, merges identical outcome
    // tokens, applies a portfolio-wide cooldown, and owns a durable push outbox.
    if(url.pathname==="/low-apr-aggregate" && request.method==="POST"){
      if(this.running)await this.running;
      const job=(async()=>{
        try{
          const body=await request.json();
          const phase=String(body.phase||"");
          if(phase==="collect"){
            const wallet=String(body.wallet||"").toLowerCase();
            const configured=new Set(walletAddresses(this.env));
            if(!configured.has(wallet)||!Array.isArray(body.alerts)||body.alerts.length>50)
              return Response.json({ok:false,error:"Invalid LOW APR collection"},{status:400});
            const saved=await this.ctx.storage.get("low-apr-collected")||[];
            const rows=new Map(saved.map(row=>[
              String(row.wallet||"").toLowerCase()+":"+String(row.position?.id||""),row
            ]));
            let added=0;
            for(const alert of body.alerts){
              for(const position of alert?.positions||[]){
                const id=String(position?.id||"");
                if(!/^\d{1,120}$/.test(id))continue;
                rows.set(wallet+":"+id,{wallet,position});
                added++;
              }
            }
            await this.ctx.storage.put("low-apr-collected",[...rows.values()]);
            if(typeof this.ctx.storage.setAlarm==="function"){
              const when=Date.now()+10*60*1000;
              const existing=typeof this.ctx.storage.getAlarm==="function"
                ?await this.ctx.storage.getAlarm():null;
              if(existing===null||existing===undefined||existing>when)
                await this.ctx.storage.setAlarm(when);
            }
            return Response.json({ok:true,queued:added});
          }
          if(phase!=="flush")
            return Response.json({ok:false,error:"Invalid LOW APR phase"},{status:400});
          const now=Math.floor(Date.now()/1000);
          const collected=await this.ctx.storage.get("low-apr-collected")||[];
          if(!collected.length)return Response.json({ok:true,queued:0,suppressed:0});
          const byWallet=new Map();
          for(const row of collected){
            let group=byWallet.get(row.wallet);
            if(!group){group={wallet:row.wallet,positions:[]};byWallet.set(row.wallet,group);}
            group.positions.push(row.position);
          }
          const merged=mergeLowAprPositions([...byWallet.values()]);
          const cooldownHours=Number(this.env.LOW_APR_COOLDOWN_HOURS??this.env.LOW_APY_COOLDOWN_HOURS??24);
          const cooldownSeconds=(Number.isFinite(cooldownHours)&&cooldownHours>=0?cooldownHours:24)*3600;
          const previous=await this.ctx.storage.get("low-apr-cooldowns")||{};
          const cooldowns={},accepted=[];
          let suppressed=0;
          for(const position of merged){
            const last=Number(previous[position.id]||0);
            if(last>0&&now-last<cooldownSeconds){suppressed++;cooldowns[position.id]=last;continue;}
            accepted.push(position);
            cooldowns[position.id]=now;
          }
          if(!accepted.length){
            await this.ctx.storage.put("low-apr-cooldowns",cooldowns);
            await this.ctx.storage.delete("low-apr-collected");
            return Response.json({ok:true,queued:0,suppressed});
          }
          const labels=[...new Set(accepted.flatMap(position=>
            position.walletPositions.map(row=>row.label)))];
          const walletHeader=labels.length>1?"多钱包（"+labels.length+"个）":labels[0]||"钱包";
          const threshold=Number(this.env.LOW_APR_THRESHOLD_PCT??this.env.LOW_APY_THRESHOLD_PCT??10);
          const item=lowApyMessage(walletHeader,accepted,threshold,now);
          if(!item)return Response.json({ok:true,queued:0,suppressed});
          item.skipBalanceFooter=true;
          let monitor=await this.ctx.storage.get("monitor");
          if(!monitor)monitor={user:"_system_low_apr_v1",pending:[],audit:{pushCount:0,pushFailureCount:0}};
          monitor.pending??=[];
          monitor.pending.push(item);
          monitor.audit??={};
          monitor.audit.alertsDetectedCount=Number(monitor.audit.alertsDetectedCount||0)+1;
          monitor.audit.lastAlertAt=now;
          monitor.audit.lastAlertType="LOW COMBINED APR";
          await this.ctx.storage.put("monitor",monitor);
          await this.ctx.storage.put("low-apr-cooldowns",cooldowns);
          await this.ctx.storage.delete("low-apr-collected");
          const delivery=await deliverPending(this.ctx.storage,this.env,fetch,now,"low_apr_aggregate");
          console.info("wallet_low_apr_aggregate",JSON.stringify({
            at:now,wallets:labels.length,positions:accepted.length,suppressed,
            accepted:delivery.accepted,pending:delivery.pending
          }));
          return Response.json({ok:true,queued:accepted.length,suppressed,
            accepted:delivery.accepted,pending:delivery.pending});
        }catch(error){
          console.error("wallet_low_apr_aggregate_failed",String(error?.message||"error").slice(0,140));
          return Response.json({ok:false,error:"LOW APR aggregation failed"},{status:502});
        }
      })();
      this.running=job.finally(()=>{this.running=null});
      return this.running;
    }

    // Dedicated account-wide health coordinator uses its own DO ID and
    // independently persisted outbox. It must not share per-wallet checkpoints
    // or the daily-digest coordinator's storage.
    if (url.pathname==="/monitor-health-batch" && request.method==="POST") {
      if(this.running) await this.running;
      const job=(async()=>{
        const {tick,wallets}=await request.json();
        const now=Number(tick);
        if(!Number.isFinite(now)||now<=0||!Array.isArray(wallets)||
           wallets.length<1||wallets.length>20)
          return Response.json({ok:false,error:"Invalid health batch"},{status:400});
        let saved=await this.ctx.storage.get("monitor");
        if(!saved) saved={user:"_system_monitor_health_v1",pending:[],
          audit:{pushCount:0,pushFailureCount:0}};
        const transition=healthTransition(saved.healthState,wallets,now,{
          rateLimitFailures:Number(this.env.MONITOR_429_FAILURE_ROUNDS??12),
          otherFailures:Number(this.env.MONITOR_OTHER_FAILURE_ROUNDS??6),
          rateLimitSeconds:Number(this.env.MONITOR_429_ALERT_MINUTES??60)*60,
          recoverSuccesses:Number(this.env.MONITOR_RECOVERY_SUCCESS_ROUNDS??3),
          cooldownSeconds:Number(this.env.MONITOR_ALERT_COOLDOWN_HOURS??6)*3600
        });
        saved.healthState=transition.state;
        let queued=0;
        const note=healthNotification(transition.event,transition.affected,now);
        if(note){
          saved.pending??=[];
          saved.pending.push(note);
          queued=1;
        }
        await this.ctx.storage.put("monitor",saved);
        // The outbox alarm owns retries. A duplicate/unchanged Cron tick
        // must not re-send a failed MONITOR notification.
        const delivery=queued
          ? await deliverPending(this.ctx.storage,this.env,fetch,now,"health")
          : {accepted:0,pending:saved.pending?.length||0};
        console.info("wallet_health_aggregate",JSON.stringify({
          at:now,event:transition.event||"none",
          affected:transition.affected?.length||0,
          queued,accepted:delivery.accepted,pending:delivery.pending
        }));
        return Response.json({ok:true,event:transition.event,
          queued,accepted:delivery.accepted,pending:delivery.pending});
      })();
      this.running=job.finally(()=>{this.running=null});
      try{return await this.running;}
      catch(error){
        console.error("wallet_health_aggregate_failed",String(error?.message||"error").slice(0,150));
        return Response.json({ok:false,error:"Health coordinator failed"},{status:502});
      }
    }
    if(url.pathname==="/monitor-health-status" && request.method==="GET"){
      const saved=await this.ctx.storage.get("monitor");
      return Response.json({ok:true,state:saved?.healthState||null,
        pending:saved?.pending?.length||0,
        sent:saved?.audit?.pushCount||0});
    }

    // Dedicated rate limiter DO. Wallets retain separate state/checkpoints.
    // GET is internal only; the public proxy requires MONITOR_SECRET.
    if(url.pathname==="/position-circuit-status" && request.method==="GET"){
      return Response.json({ok:true,state:await this.ctx.storage.get("position-circuit")||null});
    }
    if((url.pathname==="/position-circuit-check" ||
        url.pathname==="/position-circuit-report") && request.method==="POST"){
      if(this.running)await this.running;
      const work=(async()=>{
        const body=await request.json();
        const now=Number(body.now);
        if(!Number.isFinite(now)||now<=0)
          return Response.json({ok:false,error:"Invalid timestamp"},{status:400});
        const old=await this.ctx.storage.get("position-circuit");
        if(url.pathname==="/position-circuit-check"){
          const gate=positionCircuitGate(old,now,Math.random,typeof this.env.POSITION_READER_TOKEN==="string");
          await this.ctx.storage.put("position-circuit",gate.state);
          return Response.json({ok:true,allowed:gate.allowed,reason:gate.reason,
            nextAllowedAt:gate.nextAllowedAt});
        }
        if(!["429","ok","other"].includes(body.event))
          return Response.json({ok:false,error:"Invalid result"},{status:400});
        const next=positionCircuitUpdate(old,body.event,now,{
          retryAfterMs:body.retryAfterMs
        });
        await this.ctx.storage.put("position-circuit",next);
        console.info("position_circuit_result",JSON.stringify({
          at:now,event:body.event,consecutive429:next.consecutive429,
          blockedUntil:next.blockedUntil,
          reader:typeof this.env.POSITION_READER_TOKEN==="string"?"vercel":"direct"
        }));
        return Response.json({ok:true,blockedUntil:next.blockedUntil,
          consecutive429:next.consecutive429});
      })();
      this.running=work.finally(()=>{this.running=null});
      return this.running;
    }
    // Account-wide Data API limiter. Every wallet DO calls the same internal
    // coordinator, so a 429 from one wallet pauses all direct Data API reads.
    if(url.pathname==="/data-api-circuit-status" && request.method==="GET") {
      return Response.json({ok:true,state:await this.ctx.storage.get("data-api-circuit")||null});
    }
    if((url.pathname==="/data-api-circuit-check" ||
        url.pathname==="/data-api-circuit-report") && request.method==="POST") {
      if(this.running) await this.running;
      const work=(async()=>{
        const body=await request.json();
        const now=Number(body.now);
        if(!Number.isFinite(now)||now<=0)
          return Response.json({ok:false,error:"Invalid timestamp"},{status:400});
        const interval=Number(this.env.DATA_API_MIN_INTERVAL_MS??2000);
        const old=await this.ctx.storage.get("data-api-circuit");
        if(url.pathname==="/data-api-circuit-check") {
          const gate=dataApiCircuitGate(old,now,Math.random,interval,body.endpoint);
          await this.ctx.storage.put("data-api-circuit",gate.state);
          return Response.json({ok:true,allowed:gate.allowed,reason:gate.reason,
            nextAllowedAt:gate.nextAllowedAt});
        }
        if(!["429","ok","other"].includes(body.event))
          return Response.json({ok:false,error:"Invalid event"},{status:400});
        const next=dataApiCircuitUpdate(old,body.event,now,{
          retryAfterMs:body.retryAfterMs,intervalMs:interval,endpoint:body.endpoint,
          status:body.status
        });
        await this.ctx.storage.put("data-api-circuit",next);
        console.info("data_api_circuit_result",JSON.stringify({
          at:now,event:body.event,endpoint:body.endpoint??null,
          consecutive429:next.consecutive429,blockedUntilMs:next.blockedUntilMs
        }));
        return Response.json({ok:true,blockedUntilMs:next.blockedUntilMs,
          nextRequestAtMs:next.nextRequestAtMs,consecutive429:next.consecutive429});
      })();
      this.running=work.finally(()=>{this.running=null});
      return this.running;
    }
    const wallet = url.searchParams.get("wallet");
    if (!wallet || !/^0x[a-f0-9]{40}$/.test(wallet)) {
      return Response.json({ ok: false, error: "Invalid wallet" }, { status: 400 });
    }
    if (url.pathname === "/health") {
      const s = await this.ctx.storage.get("monitor");
      return Response.json({ ok: true, initialized: Boolean(s),
        lastSuccessAt: s?.lastSuccessAt ?? null,
        ...(eventDrivenEnabled(this.env)?{eventHealth:eventHealth(s,Math.floor(Date.now()/1000))}:{}),
        // Internal-only scheduling hint. Public /health still returns only aggregate status.
        lastPositionAttemptAt: Math.max(Number(s?.lastSuccessAt)||0,
          Number(s?.audit?.lastPollFailureAt)||0) });
    }
    if (url.pathname === "/digest-snapshot" && request.method === "GET") {
      const state=await this.ctx.storage.get("monitor");
      return Response.json({ok:Boolean(state?.dailySnapshot),
        lastSuccessAt:state?.lastSuccessAt??null,
        snapshot:state?.dailySnapshot??null,
        ...(eventDrivenEnabled(this.env)?{positionRefreshNeededAt:state?.positionRefreshNeededAt??null}:{})});
    }
    if (url.pathname === "/history-snapshot" && request.method === "GET") {
      const state=await this.ctx.storage.get("monitor");
      return Response.json({ok:Boolean(state?.positionHistorySnapshot),
        lastSuccessAt:state?.lastSuccessAt??null,
        positionRefreshNeededAt:state?.positionRefreshNeededAt??null,
        snapshot:state?.positionHistorySnapshot??null});
    }
    if (url.pathname === "/auto-sell-plans" && request.method === "GET") {
      const saved=await this.ctx.storage.get("monitor");
      return Response.json({
        initialized:Boolean(saved),
        mode:saved?.autoSellPlan?.mode??"not_initialized",
        basis:saved?.autoSellPlan?.basis??"mark-apr-dry-run-v1",
        checkedAt:saved?.autoSellPlan?.checkedAt??null,
        lastFullPositionsAt:saved?.lastSuccessAt??null,
        targetAprPct:saved?.autoSellPlan?.targetAprPct??null,
        summary:saved?.autoSellPlan?.summary??null,
        plans:saved?.autoSellPlan?.plans??{}
      },{headers:{"cache-control":"no-store"}});
    }
    if (url.pathname === "/status") {
      const s = await this.ctx.storage.get("monitor");
      return Response.json({
        initialized: !!s,
        checkpoint: s?.checkpoint,
        lastSuccessAt: s?.lastSuccessAt,
        pending: s?.pending?.length ?? 0,
        ...auditSnapshot(s)
      });
    }
    if (url.pathname !== "/poll") return new Response("Not found", { status: 404 });
    // Each wallet has its own DO and checkpoint; overlapping invocations coalesce.
    if (!this.running) {
      this.running = poll(this.ctx.storage, this.env, fetch, undefined, wallet,
        {dailyPending:url.searchParams.get("dailyPending")==="true",historyPending:url.searchParams.get("historyPending")==="true"})
        .finally(() => { this.running = null; });
    }
    try {
      return Response.json({ ok: true, ...await this.running });
    } catch (error) {
      // Best-effort health tracking must not obscure the original failure.
      let diagnosis=null;
      try {
        diagnosis=await recordPollFailure(this.ctx.storage,this.env,fetch,
          Math.floor(Date.now()/1000),error);
      } catch (healthError) {
        console.error("Wallet health bookkeeping failed for " + wallet,
          healthError?.message || "Unknown error");
      }
      // Do not log request URLs: PUSH_URL contains the send key.
      console.error("Wallet poll failed for " + wallet, error?.message || "Unknown error");
      return Response.json({ok:false,
        error:"Poll failed; check Worker logs",
        initialized:diagnosis?.initialized??false,
        lastSuccessAt:diagnosis?.lastSuccessAt??null,
        consecutivePollFailures:diagnosis?.consecutivePollFailures??0,
        consecutivePollSuccesses:0,
        firstPollFailureAt:diagnosis?.firstPollFailureAt??null,
        lastPollFailureAt:diagnosis?.lastPollFailureAt??null,
        lastPollErrorKind:diagnosis?.lastPollErrorKind??"other",
        lastPollErrorStatus:diagnosis?.lastPollErrorStatus??null,
        lastPollErrorEndpoint:diagnosis?.lastPollErrorEndpoint??null,
        lastPollTraceId:diagnosis?.lastPollTraceId??null,
        lastPollRetryAfterSeconds:diagnosis?.lastPollRetryAfterSeconds??null,
        nextAllowedPollAt:diagnosis?.nextAllowedPollAt??null
      },{status:502});
    }
  }
}

function instance(env, wallet) {
  // Same ID as the original single-wallet worker: keeps its existing state.
  return env.MONITOR.get(env.MONITOR.idFromName(wallet));
}

function mergeLowAprPositions(walletRows) {
  const grouped=new Map();
  for(const row of walletRows||[]){
    const wallet=String(row.wallet||"").toLowerCase();
    const label=walletLabel(wallet);
    for(const position of row.positions||[]){
      const id=String(position?.id||"");
      const size=Number(position?.size);
      if(!/^\d{1,120}$/.test(id)||!Number.isFinite(size)||size<=0)continue;
      let item=grouped.get(id);
      if(!item){
        item={...position,id,_wallets:new Map()};
        grouped.set(id,item);
      }
      let detail=item._wallets.get(wallet);
      if(!detail){
        detail={wallet,label,size:0,markPositionValueUsd:0,cost:0,costSize:0};
        item._wallets.set(wallet,detail);
      }
      detail.size+=size;
      const value=Number(position.markPositionValueUsd);
      detail.markPositionValueUsd+=Number.isFinite(value)&&value>=0
        ?value:size*Number(position.markPrice||0);
      const avg=Number(position.avgPrice);
      if(position.avgPrice!==null&&position.avgPrice!==undefined&&Number.isFinite(avg)){
        detail.cost+=size*avg;
        detail.costSize+=size;
      }
    }
  }
  return [...grouped.values()].map(item=>{
    const walletPositions=[...item._wallets.values()].map(row=>({
      label:row.label,size:row.size,markPositionValueUsd:row.markPositionValueUsd,
      avgPrice:row.costSize>0?row.cost/row.costSize:null
    }));
    const size=walletPositions.reduce((sum,row)=>sum+row.size,0);
    const positionValue=walletPositions.reduce((sum,row)=>sum+row.markPositionValueUsd,0);
    const costRows=[...item._wallets.values()];
    const cost=costRows.reduce((sum,row)=>sum+row.cost,0);
    const costSize=costRows.reduce((sum,row)=>sum+row.costSize,0);
    const {_wallets,...position}=item;
    return {...position,size,markPositionValueUsd:positionValue,
      avgPrice:costSize>0?cost/costSize:null,walletPositions};
  }).sort((a,b)=>a.combinedAprPct-b.combinedAprPct);
}

// Oldest attempt first, rotating ties. A permanently limited wallet must not
// monopolize all recovery probes; activity-only deferrals do not count as attempts.
export function orderWalletPolls(wallets, health, tickMs=Date.now()) {
  if (!wallets.length) return [];
  const offset=Math.floor(tickMs/300000)%wallets.length;
  const rotated=[...wallets.slice(offset),...wallets.slice(0,offset)];
  const attempts=new Map(health.map(row=>[row.wallet,
    row.ok===true ? Math.max(0,Number(row.lastPositionAttemptAt)||0) : 0]));
  return rotated.sort((a,b)=>(attempts.get(a)||0)-(attempts.get(b)||0));
}
async function runAll(env, route, tickMs=Date.now()) {
  const wallets = walletAddresses(env);
  let dailyPending=false,historyPending=new Set();
  if(route==="poll"&&eventDrivenEnabled(env)&&String(env.DAILY_REPORT_ENABLED??"true")==="true"&&digestWindow(tickMs)){
    // Only local coordinator state; no upstream call. A missing state permits
    // catch-up, while an already queued daily report stops scheduled refreshes.
    dailyPending=true;
    try{
      const r=await env.MONITOR.get(env.MONITOR.idFromName("_system_daily_digest_v1")).fetch("https://internal/digest-state");
      if(r.ok){const s=await r.json();dailyPending=!(typeof s.date==="string"&&s.date>=digestDate(tickMs));}
    }catch{}
  }
  if(route==="poll"&&eventDrivenEnabled(env)&&digestWindow(tickMs)&&(new Date(tickMs).getUTCHours()<2||new Date(tickMs).getUTCMinutes()%15===0)){
    try{
      const r=await env.MONITOR.get(env.MONITOR.idFromName("_system_portfolio_history_v1")).fetch("https://internal/history-status?date="+digestDate(tickMs));
      if(r.ok){const s=await r.json(),saved=completedHistoryWallets(s.wallets);historyPending=new Set(wallets.filter(w=>!saved.has(w)));}
    }catch{/* existing scheduled path retries status */}
  }
  let lowAprCollected=false;
  const runWallet = async (wallet, requestedRoute=route) => {
    try {
      const response = await instance(env, wallet).fetch(
        "https://internal/" + requestedRoute + "?wallet=" + wallet +
          (requestedRoute==="poll"&&dailyPending?"&dailyPending=true":"")+
          (requestedRoute==="poll"&&historyPending.has(wallet)?"&historyPending=true":""),
        { method: ["status","health","auto-sell-plans"].includes(requestedRoute) ? "GET" : "POST" }
      );
      const body = await response.json();
      if(requestedRoute==="poll"&&Array.isArray(body.lowAprAlerts)&&body.lowAprAlerts.length){
        try{
          const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_low_apr_v1"));
          const collected=await coordinator.fetch("https://internal/low-apr-aggregate",{
            method:"POST",headers:{"content-type":"application/json"},
            body:JSON.stringify({phase:"collect",wallet,alerts:body.lowAprAlerts})
          });
          if(!collected.ok)throw new Error("LOW APR collection failed");
          const result=await collected.json();
          if(result.ok!==true)throw new Error("LOW APR collection rejected");
          lowAprCollected=true;
          delete body.lowAprAlerts;
        }catch(error){
          console.error("wallet_low_apr_collect_deferred",String(error?.message||"error").slice(0,140));
        }
      }
      return { wallet, ...body, ok: response.ok && body.ok !== false };
    } catch (error) {
      console.error("Wallet " + route + " request failed for " + wallet,
        error?.message || "Unknown error");
      return {wallet,ok:false,error:"Worker request failed"};
    }
  };
  // Sequential polls are deliberate: the first wallet can trip the shared
  // 429 circuit before the next wallet attempts the costly positions query.
  // Status/health reads remain concurrent and don't call Polymarket APIs.
  let results;
  if(route==="poll"){
    results=[];
    const health=await Promise.all(wallets.map(wallet=>runWallet(wallet,"health")));
    const ordered=orderWalletPolls(wallets,health,tickMs);
    for (const [index,wallet] of ordered.entries()){
      if(index>0)await new Promise(resolve=>setTimeout(resolve,300+
        Math.floor(Math.random()*450)));
      results.push(await runWallet(wallet));
      // Capture a pending wallet immediately after its own poll rather than
      // waiting for every other wallet and notification/health work.
      if(historyPending.has(wallet)){
        try{await runDailyHistorySnapshot(env,fetch,tickMs,Date.now(),{onlyWallet:wallet});}
        catch{console.error("wallet_history_inline_deferred");}
      }
    }
  } else results=await Promise.all(wallets.map(wallet=>runWallet(wallet)));
  if(route==="poll"){
    const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_low_apr_v1"));
    for(const row of results){
      if(Array.isArray(row.lowAprAlerts)&&row.lowAprAlerts.length){
        try{
          const collected=await coordinator.fetch("https://internal/low-apr-aggregate",{
            method:"POST",headers:{"content-type":"application/json"},
            body:JSON.stringify({phase:"collect",wallet:row.wallet,alerts:row.lowAprAlerts})
          });
          if(!collected.ok)throw new Error("LOW APR collection failed");
          const result=await collected.json();
          if(result.ok!==true)throw new Error("LOW APR collection rejected");
          lowAprCollected=true;
        }catch(error){
          console.error("wallet_low_apr_collect_deferred",String(error?.message||"error").slice(0,140));
        }
      }
      delete row.lowAprAlerts;
    }
    if(lowAprCollected){
      try{
        const flushed=await coordinator.fetch("https://internal/low-apr-aggregate",{
          method:"POST",headers:{"content-type":"application/json"},
          body:JSON.stringify({phase:"flush"})
        });
        if(!flushed.ok)throw new Error("LOW APR flush failed");
        const result=await flushed.json();
        if(result.ok!==true)throw new Error("LOW APR flush rejected");
      }catch(error){
        console.error("wallet_low_apr_flush_deferred",String(error?.message||"error").slice(0,140));
      }
    }
  }
  return {ok:results.every(r=>r.ok),wallets:results};
}


// One coordinator DO combines all three wallets' health transitions per
// scheduled tick. It owns the only MONITOR alert/recovery outbox.
export async function coordinateMonitorHealth(env, pollResult, tickMs=Date.now()) {
  const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_monitor_health_v1"));
  const now=Math.floor(tickMs/1000);
  const body={tick:now,wallets:pollResult.wallets.map(row=>({
    wallet:row.wallet,
    label:walletLabel(row.wallet),
    // The poll() return field "initialized:false" means "not a baseline
    // initialization run", NOT "this wallet has no durable monitor state".
    initialized:row.initialized===true || row.paused===true ||
      (Number.isFinite(Number(row.lastSuccessAt)) && Number(row.lastSuccessAt)>0),
    lastSuccessAt:row.lastSuccessAt??null,
    consecutivePollFailures:row.consecutivePollFailures??0,
    consecutivePollSuccesses:row.consecutivePollSuccesses??0,
    firstPollFailureAt:row.firstPollFailureAt??null,
    lastPollFailureAt:row.lastPollFailureAt??null,
    lastPollErrorKind:row.lastPollErrorKind??null,
    lastPollErrorStatus:row.lastPollErrorStatus??null,
    lastPollErrorEndpoint:row.lastPollErrorEndpoint??null,
    lastPollErrorCode:row.lastPollErrorCode??null,
    positionsStale:row.positionsStale===true,
    activitySynced:row.activitySynced===true,
    lastActivitySuccessAt:row.lastActivitySuccessAt??null,
    ...(eventDrivenEnabled(env)?{eventHealth:row.eventHealth??{activity:false,position:false,market:false},
      eventActivitySuccesses:row.eventActivitySuccesses??0}:{}),
    lastPollTraceId:row.lastPollTraceId??null,
    lastPollRetryAfterSeconds:row.lastPollRetryAfterSeconds??null,
    nextAllowedPollAt:row.nextAllowedPollAt??null
  }))};
  const r=await coordinator.fetch("https://internal/monitor-health-batch",{
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify(body)
  });
  if(!r.ok)throw new Error("MONITOR coordinator request failed");
  return r.json();
}

export async function runDailyHistorySnapshot(env,fetcher=fetch,ms=Date.now(),observedAtMs=ms,{balanceReader=walletPusdBalance,clock=Date.now,onlyWallet=null}={}){
  if(!eventDrivenEnabled(env))return {skipped:"hybrid_reader_disabled"};
  if(!digestWindow(ms)||digestDate(ms)!==digestDate(observedAtMs))return {skipped:"outside_window"};
  const day=digestDate(observedAtMs),now=Math.floor(observedAtMs/1000);
  const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_portfolio_history_v1"));
  const readStatus=async()=>{
    const response=await coordinator.fetch("https://internal/history-status?date="+day);
    if(!response.ok)throw Error("History coordinator unavailable");
    return response.json();
  };
  const initial=await readStatus();
  const saved=completedHistoryWallets(initial.wallets);
  const wasComplete=walletAddresses(env).every(wallet=>saved.has(wallet));
  let stored=0,deferred=0;
  for(const wallet of walletAddresses(env)){
    if(saved.has(wallet)||(onlyWallet&&wallet!==onlyWallet))continue;
    try{
      const response=await instance(env,wallet).fetch("https://internal/history-snapshot?wallet="+wallet,{method:"GET"});
      if(!response.ok)throw Error("Wallet history snapshot unavailable");
      const row=await response.json();
      const checked=Number(row.lastSuccessAt);
      if(row.ok!==true||row.positionRefreshNeededAt||!row.snapshot||
         !Number.isFinite(checked)||checked<=0||checked>now||observedAtMs-checked*1000>20*60*1000||
         digestDate(checked*1000)!==day||Number(row.snapshot.checkedAt)!==checked){
        deferred++;continue;
      }
      const balanceStarted=clock();
      const balance=await balanceReader(fetcher,wallet);
      const finished=clock();
      if(!Number.isFinite(finished)||finished<checked*1000){deferred++;continue;}
      console.info("wallet_history_capture_timing",JSON.stringify({day,wallet:walletLabel(wallet),
        positionAgeBeforeBalanceMs:Math.max(0,balanceStarted-checked*1000),
        balanceReadMs:Math.max(0,finished-balanceStarted),captureWindowMs:finished-checked*1000}));
      const capture=buildDailyHistoryCapture(day,wallet,checked,row.snapshot,balance,finished);
      const responseSave=await coordinator.fetch("https://internal/history-save",{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(capture)
      });
      if(!responseSave.ok)throw Error("History snapshot persistence failed");
      const result=await responseSave.json();
      if(result.stored===true){stored++;saved.add(wallet);}
      else if(result.duplicate===true)saved.add(wallet);
      else deferred++;
    }catch(error){
      deferred++;
      console.error("wallet_history_snapshot_deferred",JSON.stringify({
        day,wallet:walletLabel(wallet),reason:error?.name||"error"
      }));
    }
  }
  const final=await readStatus();
  const completed=completedHistoryWallets(final.wallets);
  const complete=walletAddresses(env).every(wallet=>completed.has(wallet));
  if(stored||(complete&&!wasComplete))console.info("wallet_history_snapshot",JSON.stringify({
    day,stored,complete,deferred,coverage:completed.size
  }));
  return {day,stored,complete,deferred};
}

export async function runDailyDigest(env, fetcher=fetch, ms=Date.now(), observedAtMs=ms) {
  if(String(env.DAILY_REPORT_ENABLED??"true")!=="true")
    return {skipped:"disabled"};
  if(!digestWindow(ms))return {skipped:"outside_window"};
  const day=digestDate(ms),now=Math.floor(observedAtMs/1000);
  if(digestDate(observedAtMs)!==day)return {skipped:"outside_window"};
  const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_daily_digest_v1"));
  const statusResp=await coordinator.fetch("https://internal/digest-state");
  if(!statusResp.ok)throw Error("Daily digest coordinator unavailable");
  const status=await statusResp.json();
  if(typeof status.date==="string" && status.date>=day)return {skipped:"already_queued",day};
  const rows=await Promise.all(walletAddresses(env).map(async wallet=>{
    const response=await instance(env,wallet).fetch(
      "https://internal/digest-snapshot?wallet="+wallet,{method:"GET"});
    if(!response.ok)throw Error("Daily digest wallet snapshot request failed");
    const row=await response.json();
    return {...row,label:walletLabel(wallet),balance:null,wallet};
  }));
  if(!validDailySnapshots(rows,now,20*60,eventDrivenEnabled(env)))
    throw Error("Daily digest wallet data incomplete or stale; retry next five-minute tick");
  // Balances do NOT determine whether the report is sent. A failed RPC shows
  // unavailable, never a fabricated zero.
  await Promise.all(rows.map(async row=>{
    row.balance=await walletPusdBalance(fetcher,row.wallet);
  }));
  const item=composeDailyDigest(day,rows,observedAtMs);
  const done=await coordinator.fetch("https://internal/digest-enqueue",{
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({day,item,now})
  });
  if(!done.ok)throw Error("Daily digest coordinator failed to queue report");
  const result=await done.json();
  console.info("wallet_daily_digest",JSON.stringify({
    day,queued:result.queued===true,wallets:rows.length,
    accepted:result.accepted??0,pending:result.pending??0
  }));
  return result;
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      const result = await runAll(env,"poll",
        Number.isFinite(_event?.scheduledTime)?_event.scheduledTime:Date.now());
      try {
        await coordinateMonitorHealth(env,result,
          Number.isFinite(_event?.scheduledTime)?_event.scheduledTime:Date.now());
      } catch (error) {
        // A coordinator outage must not erase the successful wallet checkpoint.
        // Next scheduled tick retries from persistent per-wallet audits.
        console.error("wallet_health_coordinator_deferred",
          String(error?.message||"error").slice(0,150));
      }
      // The daily history writer reuses the exact full-position snapshots
      // already stored by each wallet DO. It never issues a second positions read.
      let historyReady=false;
      try {
        const observedAtMs=Date.now();
        const historyResult=await runDailyHistorySnapshot(env,fetch,
          Number.isFinite(_event?.scheduledTime)?_event.scheduledTime:observedAtMs,
          observedAtMs);
        historyReady=historyResult.complete===true;
      } catch(error) {
        console.error("wallet_history_snapshot_deferred",
          String(error?.message||"error").slice(0,140));
      }
      if (!result.ok) {
        const failed = result.wallets.filter(r => !r.ok).map(r => r.wallet);
        throw new Error("Wallet monitor poll failed for: " + failed.join(", "));
      }
      // Reuse the existing five-minute polls for same-day digest catch-up.
      // A singleton coordinator DO makes every tick safely idempotent.
      try {
        const observedAtMs=Date.now();
        await runDailyDigest(env,fetch,Number.isFinite(_event?.scheduledTime)
          ? _event.scheduledTime : observedAtMs, observedAtMs);
      } catch {
        // Retry on a later tick of the same Beijing day.
        // Never fail healthy wallet polling because of a digest/RPC outage.
        console.error("wallet_daily_digest_deferred",JSON.stringify({
          at:Math.floor(Date.now()/1000),reason:"snapshot_or_provider_unavailable"
        }));
      }
      // Ledger sync runs only after daily notifications and complete history.
      // Failure never changes wallet health or digest state.
      try{await runDailyIndexedLedgerSync(env,walletAddresses(env),historyReady);}
      catch{console.error("wallet_cash_flow_ledger_deferred");}
    })());
  },

  async fetch(request, env) {
    const url=new URL(request.url);
    const path = url.pathname;
    // Dedicated reader credential is still read-only. Writes are internal to
    // scheduled Durable Objects; no external POST/PUT ledger route exists.
    if(path==="/internal/cash-flow-ledger"){
      if(!ledgerAuthorized(request,env))return Response.json({error:"Unauthorized"},{status:401,headers:{"cache-control":"no-store"}});
      if(request.method!=="GET")return Response.json({error:"Method not allowed"},{status:405});
      const address=url.searchParams.get("address")?.toLowerCase()??"";
      if(!walletAddresses(env).includes(address))return Response.json({error:"Wallet not allowed"},{status:403});
      return ledgerInstance(env,address).fetch("https://internal/cash-flow-ledger?wallet="+address,{method:"GET"});
    }
    // Public, read-only history mirrors contain only the same public wallet
    // snapshots already archived in the public GitHub repository.
    if(request.method==="GET"&&["/history/portfolio","/history/positions"].includes(path)){
      const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_portfolio_history_v1"));
      let internal;
      if(path==="/history/portfolio"){
        const address=url.searchParams.get("address")?.toLowerCase();
        if(address&&!walletAddresses(env).includes(address))
          return Response.json({error:"Wallet not found"},{status:404});
        internal=await coordinator.fetch("https://internal/history-portfolio"+
          (address?"?address="+address:""),{method:"GET"});
      }else{
        const date=url.searchParams.get("date")||"";
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date))
          return Response.json({error:"Invalid Beijing day"},{status:400});
        internal=await coordinator.fetch("https://internal/history-positions?date="+date,{method:"GET"});
      }
      const headers=new Headers(internal.headers);
      headers.set("cache-control","public, max-age=60, stale-while-revalidate=300");
      headers.set("x-history-source","cloudflare-durable-object");
      return new Response(internal.body,{status:internal.status,headers});
    }
    // Independent external watchdog: intentionally exposes only aggregate
    // health and count. All other routes remain fully authenticated.
    if (request.method === "GET" && path === "/health") {
      try {
        const result = await runAll(env, "health");
        const publicHealth = eventDrivenEnabled(env)?eventHealthSummary(result.wallets):healthSummary(result.wallets);
        return Response.json(publicHealth, {
          status: publicHealth.ok ? 200 : 503,
          headers: { "cache-control": "no-store" }
        });
      } catch {
        return Response.json({ ok: false, checked: 0 }, {
          status: 503,
          headers: { "cache-control": "no-store" }
        });
      }
    }
    if (!env.MONITOR_SECRET ||
        request.headers.get("authorization") !== "Bearer " + env.MONITOR_SECRET) {
      return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    if(path==="/position-circuit-status" && request.method==="GET"){
      const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_position_circuit_v1"));
      return coordinator.fetch("https://internal/position-circuit-status",{method:"GET"});
    }
    if(path==="/monitor-health-status" && request.method==="GET"){
      const coordinator=env.MONITOR.get(env.MONITOR.idFromName("_system_monitor_health_v1"));
      return coordinator.fetch("https://internal/monitor-health-status",{method:"GET"});
    }
    if(path==="/data-api-circuit-status" && request.method==="GET"){
      const coordinator=env.MONITOR.get(env.MONITOR.idFromName(DATA_API_CIRCUIT_ID));
      return coordinator.fetch("https://internal/data-api-circuit-status",{method:"GET"});
    }
    if (path === "/auto-sell-plans" && request.method === "GET") {
      return Response.json(await runAll(env,"auto-sell-plans"),{
        headers:{"cache-control":"no-store"}
      });
    }
    if (path === "/status" && request.method === "GET") {
      return Response.json(await runAll(env, "status"));
    }
    if (path === "/poll" && request.method === "POST") {
      const result = await runAll(env, "poll");
      return Response.json(result, { status: result.ok ? 200 : 502 });
    }
    if (path === "/test" && request.method === "POST") {
      try {
        await push(env, fetch, "Polymarket · 推送测试", "多钱包地址监控通知通道测试成功。");
        console.info("push_accepted", JSON.stringify({ kind: "test", provider: "serverchan",
          at: Math.floor(Date.now() / 1000) }));
        return Response.json({ ok: true });
      } catch {
        return Response.json({ ok: false, error: "Push failed" }, { status: 502 });
      }
    }
    return new Response("Not found", { status: 404 });
  }
};
