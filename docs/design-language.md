# Dashboard design language — V2.6 Portfolio Intelligence

## Visual system
- Light/dark semantic CSS tokens; monochrome primary actions, color reserved for profit/loss or warning.
- Shared KPI typography, equal width, tabular numbers, APR rightmost; 4/8/12/16/24/32 spacing scale.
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
