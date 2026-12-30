> **ESTIMATE DIFF** -- one or both plans lack ANALYZE; verdict is based on root_total_cost only.

# pgclot Diff: estimate_a vs analyzed_b

**Verdict:** `IMPROVED`

## Diff Summary

| Metric | A | B | Delta | Delta % |
| --- | --- | --- | --- | --- |
| Total Cost | 1500 | 84.12 | -1415.88 | -94.4% |
| Planning Time | 0.00 ms | 0.41 ms | +0.41 ms | n/a |
| Root Rows (planned) | 120 | 120 | 0 | 0.0% |

## Shape Changes

- orders: Seq Scan -> Index Scan (idx_orders_uid)

## Advice Changes

None.

## Top Regressions

None.

## Node Diffs

| Match | Node A | Node B | Delta Cost | Status |
| --- | --- | --- | --- | --- |
| exact | #0 Limit | #0 Limit | -1415.88 | improved |
| operator_changed | #1 Seq Scan on orders | #1 Index Scan on orders (idx_orders_uid) | -1415.88 | improved |
