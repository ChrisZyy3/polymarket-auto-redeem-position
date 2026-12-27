# Dashboard design language — V2.6 Portfolio Intelligence

## Visual system
- Light/dark semantic CSS tokens; monochrome primary actions, color reserved for profit/loss or warning.
- Shared KPI typography, tabular numbers, APR rightmost; 4/8/12/16/24/32 spacing scale. Single-wallet and all-accounts dashboards emphasize total assets and holding APR with larger type and wider desktop cells; mobile keeps a two-column scan.
- One main single-wallet table with comfortable/compact density and sticky desktop context; search/filter controls only in the yield view so SELL batch selection cannot include hidden filtered positions.
- All Accounts is a separate read-only view with wallet-attributed rows, shared metric cards, and two-column mobile risk tiles. No wallet signing or order management in this view.
- Respect reduced motion, keyboard focus, accessible names, explicit unavailable states.

## Data semantics
- Asset totals include every returned position before display thresholds. Position counts distinguish visible vs full.
- All Accounts tracks the three public addresses already in daily history (optional explicit PUBLIC_TRACKED_PORTFOLIO_ADDRESSES override for intentionally public addresses). Fetch sequentially, show account failures; do not sum a partial portfolio as complete.
- Historical aggregates include only days where all tracked wallets have valid snapshots. Asset change is not flow-adjusted P&L.
- ROI = (1-price)/price; simple APR = ROI*365/days; compound APY = (1+ROI)^(365/days)-1. Rates are decimals internally. Conditional remaining gain = shares*(1-price), before fees/rewards, not statistical expected value. Mutually exclusive Outcomes cannot all pay $1.
- Missing/invalid economics remain unavailable. Combined Hold APR uses known Mark APR and verified eligible rewards; weight only known active-position rates and display known-value coverage. Existing end-date estimates are not settlement guarantees.
- Risk: gross event exposure, no netting of opposing Outcomes, divided by total assets; missing totals mean unknown. SELL coverage uses verified fresh (under 5 min) authenticated LIVE SELL shares, capped per visible active Position and weighted by mark value; no claim of actual fill. All Accounts coverage unavailable until separate wallet authentication.

## Safety
- Existing single-account SELL manual review, Safe checks, GTD/Post-Only, post-sign recheck and readback remain.
- Rebalance remains read-only; existing explicit targetApy policy keeps APY semantics; reports both APR and APY. No automatic trade, cancellation, new dependency or credential storage.

## V2.7 Smart Order Center
- Verified LIVE snapshots expire for diagnostics after five minutes; holding comparisons require a matching queried wallet and positions under ten minutes old. Stale data remains labeled last observed, never zero.
- SELL proceeds and BUY notional sum remaining shares × limit price, before fees, not guaranteed fills or spendable balance. Coverage is mark-value weighted for valid visible active positions; uncovered shares are indicative, not executable quantity.
- GTD deadline uses the official expiration field (Unix seconds) only, 24-hour warning; missing metadata is unknown. An elapsed deadline in a LIVE snapshot is a discrepancy, never proof of a terminal lifecycle state.
- Mark APR at the limit is recalculated from the existing estimated settlement date. Compare SELL limit to the unrounded current target floor; target changes are known only for local matching verified receipts. A theoretical floor is not an executable quote.
- Record an optional wallet-scoped local receipt only after the existing exact LIVE readback and successful pending guard clear. Unknown order origin is never classified as external. No receipt affects permissions, reconciliation or transaction actions. Read-only filters and diagnostics; no new cancel, sign, post or automatic execution path.

## V2.8 Maturity & Analytics
- Independent read-only /maturity workspace; all tracked wallets or the explicitly selected single wallet. Sequential GET reads, abort on account scope change. Partial accounts do not produce combined totals. Existing trade workspaces remain unchanged.
- Use the existing OPEN base-position pagination with zero share floor; include returned small positions. This is the returned API scope, not an assertion of all archived/inactive/combo assets.
- Maturity uses validated date-only end_date and the same estimated New York end-of-day assumption as APR. Rolling 7/14/30/60-day buckets are mutually exclusive; KPI 7/14/30 are overlapping cumulative mark values. Past estimate, unknown date and API redeemable are separate. No date is a guarantee of resolution or payout.
- Cash is on-chain pUSD before BUY order reservations. Redeemable mark value is not actual redemption or available cash. No sum of hypothetical mutually exclusive winning payouts.
- Native P/L uses public GET /v2/user-pnl with interval=all and fidelity=1d. Validate wallet, point timestamps and numeric fields. Keep only the latest 40 days of UTC daily grid observations for exact 30-day baselines; discard irregular intraday trailing points. Null remains unavailable. Across wallets align exact observation timestamps, with complete selected wallet coverage, and compute 1/7/30-day changes only on exact matching baselines. Display actual source timestamps and stale observations; do not double count overlapping components, derive investment returns from raw asset change, or claim audited accounting/TWR.
- No new dependency, wallet auth, order signing, cancellation or automated trade. Manual refresh only; the clock updates displayed time windows locally.

## Collapsible dashboard cards
- Every top-level content card has an independent, keyboard-accessible collapse control and compact summary where useful. Related four-cell KPI and performance grids are treated as one card each, to retain aligned values rather than attach controls to every number.
- Remember expanded/collapsed preferences per card and page in browser localStorage; default open for content cards, default closed for the existing history chart. Storage failure does not affect the dashboard.
- Collapsed content uses hidden (with explicit CSS) rather than unmounting forms/tables. Searches, account selection, periods and drafts remain intact. No new API read, wallet signature, order or permission change is initiated by toggles.
- Positions keep the existing trading drawer mounted and outside hidden content; collapse hides the controls/table only, not an active review/order dialog. Modal verification and status warnings are not collapsible safety checks.

## V2.9 API Reliability
- One server-side reader for six allowlisted Polymarket public GET endpoints; honest PolyYield User-Agent and JSON accept header. No cookies, auth headers, generic forwarding or redirects. Browser-authenticated CLOB, signed SELL guards, on-chain RPC and notifications remain unchanged.
- Per warm process / origin: 3 concurrent requests, bounded 24-entry queue, request deadline includes waiting and retries; at most one retry for transient 502/503/504 when budget allows. A 429 never retries inline; honor Retry-After seconds/date plus a conservative local backoff. 503 with Retry-After also defers. These are local protections, not distributed quota guarantees.
- Only Gamma reward-event and display-only market metadata use 30-second bounded in-memory caching and in-flight coalescing. No stale-on-error, no cache/coalescing for positions, profile, P/L or order books. Observation time is preserved. Position pages have a 15-second overall budget and max 40 pages; repeated cursor, duplicate token, wrong wallet or invalid size fails without partial totals.
- Reward enrichment has bounded concurrency and a six-second optional budget; missed or unavailable eligibility stays unknown, contributes no reward. Position response records read start (conservative freshness for SELL), completion and reward coverage. The normal Dashboard shows the conservative read timestamp; unknown rewards and query failures trigger visible warnings. No technical diagnostics card or health payload in portfolio responses. /api/api-health is passive (no upstream requests), may run in an isolated process with no observations. Structured runtime logs are separate from the UI.
- Controlled User-Agent experiment: two sequential low-load GET requests to the same public positions endpoint on one GitHub runner, limit=1, default vs explicit honest User-Agent; stop after the first failure or throttle. Never bypass 429. Result is a diagnostic, not evidence of causality or production rate-limit reduction.

### V2.9 release review
- Changing/clearing the wallet invalidates prior results and aborts browser requests; previous account data cannot be displayed as the newly entered wallet. New queries also clear old trading drafts; no signing or order paths changed. Query deadlines bound auxiliary history requests. Collapsed positions stop quote polling; bulk quote refresh stops when the query generation changes.
- All Accounts and Maturity stop subsequent sequential reads on 429 or explicit Retry-After, preserve verified rows, and mark remaining wallets deferred. Incomplete results and unknown rewards are visible outside collapsed cards. JSON transport success is not a business validation guarantee.
- Reject contradictory pagination flags and wrong-token or malformed live order books; unknown reward eligibility is searchable via Unknown. Card preference persistence is scoped to the current card ID. Theme-aware errors and wrapping use existing design tokens.

### V2.9 observability without dashboard clutter
- Runtime logs use the stable prefix polyyield.reliability.v1; emit per actual upstream fetch attempt (including retries), per logical public read (network path/cache/shared, including cooldown failures), and per valid-wallet portfolio query (ok/partial/failed). JSON transport success is distinct from validated portfolio success. No user addresses, token IDs, request URLs, payloads, financial values, raw exceptions or secrets in these custom messages. Logging is best-effort and active in Vercel Preview/Production only; no additional upstream polling, storage, dependencies or D1 writes.
- The 72-hour observation starts only after production release. See docs/api-reliability-observation.md. Log retention and result truncation must be checked; do not infer zero errors from missing logs. Never sum cumulative per-process health counters across calls.

## Quiet finance UI
- Separate the wallet/settings and portfolio analytics with spacing and rules rather than repeated rounded cards; maintain independent collapse controls, status warnings, keyboard focus and both themes.
- Remove decorative title badges and metric icons. Ordinary counts are inline text; warning badges remain meaningful. Preserve settlement/reference disclosures, tooltip definitions, transaction review requirements, full market titles and existing table scrolling.
- Keep settings explanations discoverable via an explicit native disclosure. No new calculations, data sources, calls to external APIs or changes to trading actions.
