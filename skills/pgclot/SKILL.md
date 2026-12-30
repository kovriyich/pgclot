---
name: pgclot
description: Analyze, diff, and CI-gate PostgreSQL EXPLAIN / EXPLAIN ANALYZE plans locally with pgclot. Use when diagnosing slow SQL queries, inspecting execution plans, comparing before/after index or query changes, checking plan regressions, or installing and configuring pgclot.
---

# pgclot

Local native PostgreSQL `EXPLAIN` plan analyzer (PostgreSQL 14-18). Produces budgeted JSON with exact `exclusive_ms`, `loops`, parallel worker accounting, buffer stats, heuristics, and plan diffs.

## Setup / Preflight

Check whether `pgclot` is installed first:

```bash
command -v pgclot && pgclot --version
```

If `pgclot` is missing:

| Platform | Preferred install |
|---|---|
| macOS Apple Silicon | `brew install kovriyich/tap/pgclot` (or download `pgclot-<tag>-macos-arm64.tar.gz` + `SHA256SUMS.txt` from `https://github.com/kovriyich/pgclot/releases`, verify with `shasum -a 256 -c SHA256SUMS.txt`, and run `xattr -cr /path/to/pgclot` if Gatekeeper blocks it) |
| Linux (`x86_64` / `arm64`, glibc 2.34+) | `brew install kovriyich/tap/pgclot` (or download `pgclot-<tag>-linux-x86_64.tar.gz` / `pgclot-<tag>-linux-arm64.tar.gz` + `SHA256SUMS.txt` from `https://github.com/kovriyich/pgclot/releases` and verify with `sha256sum -c SHA256SUMS.txt`) |
| Build from source | Install Blood `0.0.26`: `curl -fsSL https://blood-lang.org/install.sh \| sh -s -- --version 0.0.26`, add `$HOME/.blood/bin` to `PATH`, clone `https://github.com/kovriyich/pgclot`, then run `blood pkg fetch && blood build --opt z --lto full` |

## Hard Rules

- **Never read raw plan files into context.** Do not run `cat` or `read_file` on raw `EXPLAIN` JSON/text files. Pass the file directly to `pgclot analyze <file> --format json --budget 300` (minimum `--budget 200`) to cut token usage by 96%+ and avoid hand-calculating `exclusive_ms`, `loops`, or parallel workers.
- **Input formats and telemetry.** `pgclot` accepts both `FORMAT JSON` and plain-text `EXPLAIN` (as well as `-` for stdin). Recommend `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)` whenever possible. Missing `ANALYZE` or `BUFFERS` in either JSON or plain-text input triggers `INCOMPLETE_TELEMETRY`.
- **Credential safety.** Never ask the user to paste database passwords or raw DSNs into chat, and never pass passwords via `--dsn`. Use already configured `DATABASE_URL`, `~/.pgpass`, or `pg_service.conf`.
- **DML safety.** Never pass `--allow-dml` without explicitly warning the user and receiving confirmation — and never run `--allow-dml` against production. Even inside `BEGIN; ... ROLLBACK;`, `EXPLAIN ANALYZE` on DML holds exclusive row/table locks, generates WAL and dead-tuple bloat, and does not roll back `nextval`/`setval`, `dblink`/`postgres_fdw`, or `pg_advisory_lock`.
- **Redaction and privacy.** Use `--redact` (literals) or `--redact-all` (identifiers + literals) before sharing plans externally. `--save --redact-all` is rejected (`exit 2`).

## When the user has SQL but no EXPLAIN yet

1. **`SELECT` with configured DB (`DATABASE_URL`, `pg_service.conf`, or local dev DB):**
   - First ask the user which database the environment points to and confirm it is **not** production.
   - After confirmation, run:
     ```bash
     pgclot run --file query.sql --save --tag before --format json --budget 300
     ```
   - For potentially expensive queries, start with `--no-analyze`. Defaults enforce `--timeout 30000` (ms) and `--lock-timeout 5000` (ms) inside `BEGIN TRANSACTION READ ONLY`.
2. **No DB access, production DB, or user prefers not to grant agent DB access:**
   - Do not ask for credentials. Provide a copy-paste statement:
     ```sql
     EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)
     <sql>;
     ```
   - Ask the user to save the output (`plan.json` or `pbpaste > plan.json`), then run `pgclot analyze plan.json --format json --budget 300`.
3. **DML (`INSERT`, `UPDATE`, `DELETE`, `MERGE`):**
   - Offer `--no-analyze` first.
   - Use `--allow-dml` only on a non-production database after explicitly stating lock, WAL/bloat, and non-transactional side-effect risks and getting user confirmation.

## Core Workflows

| Task | Command |
|---|---|
| Analyze plan (agent JSON) | `pgclot analyze <file\|-> --format json --budget 300` |
| Run SQL via `psql` & save | `pgclot run --file query.sql --save --tag before --format json --budget 300` |
| Diff two plans (agent JSON) | `pgclot diff @before @after --format json --budget 400` |
| CI regression gate | `pgclot diff A B --ci` |
| Manage local history | `pgclot history list\|show\|save\|diff\|tag\|prune` |
| Export standalone HTML report | `pgclot export <plan> --format html --out report.html` |
| Open interactive HTML in browser | `pgclot analyze <plan> --web` or `pgclot diff A B --web` |
| Open interactive TUI | `pgclot open <plan>` or `pgclot open @before @after` |

- **Plan refs:** `<file>`, `-` (stdin), `@tag`, `@fp:tag`, `#id`, `latest`, `prev` (filterable with `--fp <FP>`).
- **Important CLI distinction:** `export` writes a file or stdout (`--format html|md|json --out <file>`) and does **not** accept `--web`. Use `analyze --web`, `run --web`, `diff --web`, or `history show --web` to launch a browser.
- **CI gate flags (require `--ci`):** `--max-time-regression <PCT>` (default `15`), `--max-buffer-regression <PCT>` (default `25`), `--max-cost-regression <PCT>` (default `15`), `--min-ms <MS>` (default `1.0`), `--min-buffer-blocks <N>` (default `128`), `--fail-on-spill`, `--fail-on-seq-scan`, `--fail-on-critical`, `--fail-on-shape-change`.

## Exit Code & JSON Contract

| Exit code | Meaning |
|---|---|
| `0` | Success (or CI gate passed) |
| `1` | CI gate failed (`diff --ci`) |
| `2` | Invalid input, unsupported format, or invalid flags |

Key JSON fields (`schema_version`: `"1.0"`):

| Field | Scope | Notes |
|---|---|---|
| `advices[]` | `analyze` | **Plural** (`advices`, not `advice`). Each item has `code`, `severity`, `node_id`, `title`, `detail`, `metric_value`. |
| `advice_added[]`, `advice_resolved[]` | `diff` | Advice items introduced or resolved between plan A and plan B. |
| `verdict` | `diff` | One of `improved`, `regressed`, `mixed`, `neutral`. |
| `diff_mode` | `diff` | `analyzed` (both plans have `ANALYZE`) or `estimate` (cost-based comparison). |
| `attribution` | `nodes[]` | `"exact"` or `"unverified"` (e.g., partial/plain-text or ambiguous parallel timing). |
| `delta_pct` | `diff_summary.*` | `null` when baseline `a` is `0` and `b` is non-zero (avoid dividing by zero). |
| `truncated`, `omitted_nodes` | `analyze`, `diff` | Indicates whether `--budget` trimmed lower-priority nodes while keeping summary, bottlenecks, and advices. |
