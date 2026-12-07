# Polygon cash-flow shadow verification

This is a read-only developer diagnostic, not a production accounting source.
It never writes portfolio history, changes PnL, places orders, or requests
wallet credentials. The production indexed cash-flow ledger is unchanged.

## Run

- Deterministic tests: `npx tsx --test tests/polygon-cash-flow-shadow.test.ts`.
- Live diagnostic: `npx tsx scripts/probe-polygon-cash-flow.ts` or the
  **Polygon cash-flow live diagnostic** workflow (manual dispatch after merge).
- The deterministic **Polygon cash-flow shadow tests** check is independent of
  RPC availability. Do not make the live diagnostic a required merge check.
  Live failures are intentionally visible, not converted into successful
  accounting verification.

## Interpret results

The current scope is 90 days of indexed external-flow records for the three
tracked wallets, up to 12 receipts per wallet, and a few 300-block windows.
Receipts check pUSD amount and direction, canonical finalized block and exact
timestamp. A successful receipt is amount corroboration, not proof that a
transfer is external capital. A zero-transaction sample is not proof that the
wallet had zero cash flows. A failed range may be split into smaller contiguous
ranges, with at most two split levels and a shared 150-request/150-second budget.
Any unsuccessful child invalidates that entire sampled window.

`receiptStatus` and `scanStatus` are separate; `historyCompleteness` and
`classification` remain not_verified. A live diagnostic failure may be due to
provider access, missing evidence, or a genuine amount discrepancy; consult
the individual counters. No automatic production reconciliation is enabled.
