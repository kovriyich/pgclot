# pgclot Analysis

fingerprint: `946a90069b34a80b` (relations)

## Summary

| Metric | Value |
| --- | --- |
| Execution Time | 482.50 ms |
| Planning Time | 0.38 ms |
| Buffers | hit=4200, read=1800, hit_ratio=70.0% |
| Nodes / Depth | 3 / 2 |
| Root Rows (actual / planned) | 120 / 120 |
| Total Cost | 94210 |

## Top Bottlenecks

| Node | Target | Exclusive | % Time | Excl. Buffers |
| --- | --- | --- | --- | --- |
| #2 Seq Scan | orders | 480.00 ms | 99.5% | 6000 |
| #1 Sort |  | 2.10 ms | 0.4% | 0 |
| #0 Limit |  | 0.30 ms | 0.1% | 0 |

## Advice

- **[CRIT]** `SEQ_SCAN_LARGE` (#2) -- Large sequential scan discards most rows: The scan filters out most rows. Check for a selective or partial index on the Filter columns.
- **[WARN]** `LOW_BUFFER_CACHE_HIT` (plan) -- Low buffer cache hit ratio: A high share of blocks is read from outside shared_buffers.
- **[WARN]** `LOW_BUFFER_CACHE_HIT` (#2) -- Low buffer cache hit ratio on node: A large share of blocks is read from outside shared_buffers. Consider a more selective access path or more shared_buffers.
