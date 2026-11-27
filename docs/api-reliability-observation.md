# API reliability observation — V2.9
Use Vercel runtime logs for actual traffic; filter by exact deployment ID, environment, and prefix `polyyield.reliability.v1`. The passive /api/api-health endpoint only describes its own warm process. No extra Polymarket requests are needed to measure reliability.

## Metrics and denominators
| Metric | Calculation | Initial target (not measured) |
|---|---|---|
| Portfolio usable-response rate | portfolio_query status=200 / all portfolio_query events | >=99.5% |
| Fully verified portfolio rate | portfolio_query outcome=ok / all portfolio_query events | report separately |
| Actual upstream HTTP 429 rate | upstream_attempt status=429 / all upstream_attempt events | <0.1% |
| Upstream timeout rate | upstream_attempt outcome=timeout / all upstream_attempt events | <0.5% |
| End-to-end successful portfolio P95 | nearest-rank P95 durationMs for portfolio_query status=200 | <5000ms |
| Cache/coalescing share | successful public_read source=cache or shared / all public_read events | track, not an SLO |
| Business degradation | portfolio_query outcome=partial, cashAvailable=false, valuationComplete=false, or rewardKnown<rewardTotal | report counts separately |
| Cooldown deferrals | public_read outcome=cooldown | not upstream 429s |

The portfolio denominator covers valid-wallet requests entering the handler, not pre-handler failures or client-side cancellations, and uses returned HTTP status rather than assuming 200 means complete. Upstream attempts measure actual fetch invocations even if a later retry succeeds; never count logical cooldown as a second upstream 429. Filter endpoint=positions, pnl, book, profile, reward-event, market-metadata separately when diagnosing. ageMs is local elapsed time since observation began, not upstream exchange quote age. No claim of error-free data based only on HTTP success.

## 72-hour release check
- Start at the READY production deployment containing the merged PR. Record exact deployment/commit and UTC start. Exclude Preview and previous deployments. Keep windows nonoverlapping or deduplicate by platform log ID. Use the actual available retention; Vercel plans may retain less than 72 hours. If retention is short, inspect shorter nonoverlapping windows before expiry. If a window is truncated, narrow until complete; otherwise report incomplete coverage. Do not extrapolate an incomplete window or missing logs as zero. Do not provision paid drains or persistent storage automatically.
- For low traffic, report counts with denominators; only judge percentage targets with at least 100 portfolio queries / 1000 upstream attempts and latency with at least 20 successful queries. With smaller samples, flag repeated failures (>=3 actual 429s or >=3 timeouts in a window), any confirmed wallet/data integrity failure, or >=3 consecutive failed portfolio queries when chronological completeness is known. No routine "all normal" notifications. A single failure is evidence, not an incident by default.
- The logs do not contain wallet identifiers, market identifiers, API tokens, raw URLs, or raw exception text. Do not copy platform request metadata containing addresses into reports. A missing or inaccessible log window is unknown, not success. Baseline comparisons need comparable traffic and a pre-release baseline; V2.9 alone cannot establish a causal reduction in 429.
- This runbook sets observation policy; it does not create a scheduled task or guarantee retention. Start a finite monitor only once production is released, using the available retention and authorized tooling.
