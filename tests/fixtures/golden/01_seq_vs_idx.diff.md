# pgclot Diff: before vs after

**Verdict:** `IMPROVED`

## Diff Summary

| Metric | A | B | Delta | Delta % |
| --- | --- | --- | --- | --- |
| Execution Time | 482.50 ms | 14.82 ms | -467.68 ms | -96.9% |
| Planning Time | 0.38 ms | 0.41 ms | +0.03 ms | +7.9% |
| Total Buffers | 6000 | 430 | -5570 | -92.8% |
| Shared Read | 1800 | 18 | -1782 | -99.0% |
| Temp Written | 0 | 0 | 0 | 0.0% |
| Local Blocks | 0 | 0 | 0 | 0.0% |
| Root Rows | 120 | 120 | 0 | 0.0% |
| Total Cost | 94210 | 84.12 | -94125.88 | -99.9% |

## Shape Changes

- \- Sort (A#1)
- orders: Seq Scan -> Index Scan (idx_orders_uid)

## Advice Changes

- **- [CRIT]** SEQ_SCAN_LARGE (#2)
- **- [WARN]** LOW_BUFFER_CACHE_HIT (plan)
- **- [WARN]** LOW_BUFFER_CACHE_HIT (#2)

## Top Regressions

None.

## Node Diffs

| Match | Node A | Node B | Delta Excl ms | Delta Buffers | Status |
| --- | --- | --- | --- | --- | --- |
| exact | #0 Limit | #0 Limit | -0.20 ms | 0 | unchanged |
| removed | #1 Sort | - | -2.10 ms | 0 | removed |
| operator_changed | #2 Seq Scan on orders | #1 Index Scan on orders (idx_orders_uid) | -465.30 ms | -5570 | improved |
