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
