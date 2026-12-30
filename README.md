<div align="center">

# pgclot

Local PostgreSQL `EXPLAIN` plan analyzer in a `~4.3 MiB` native binary with zero runtime dependencies.
Terminal reports, interactive TUI, offline HTML graphs, and budgeted JSON that cuts raw plans by 96%+ tokens for AI agents.

[Install](#install) · [Work with an agent](#work-with-an-agent) · [Command line](#command-line) · [Performance](#performance) · [Build from source](#build-from-source) · [Report an issue](https://github.com/kovriyich/pgclot/issues/new/choose)

<br />

<img src="docs/screenshots/05b-web-viewer-spill.webp" alt="pgclot standalone HTML viewer highlighting disk spill and bottlenecks" width="100%" />

</div>

`pgclot` is a single native executable (`4.31 MiB`, zero runtime dependencies, millisecond startup) for diagnosing PostgreSQL 14–18 query plans without uploading production queries to a third-party website. It parses both `EXPLAIN (FORMAT JSON)` and plain-text `EXPLAIN`, handles parallel workers, `loops`, disk spills, and plan diffs deterministically, and keeps history in a local SQLite database. Roughly 90% of the repository is written in [Blood](https://github.com/anomalyco/blood) (~28k production lines, ~40k with tests).

## One binary, four ways to inspect plans

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/01-cli-analyze.webp" alt="CLI plan tree, bottlenecks, and advices" width="100%" />
      <br />
      <strong>CLI &amp; quick analysis</strong> — instant tree view, top bottlenecks, heuristic advices, and clipboard piping (<code>pbpaste | pgclot analyze</code>).
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/03b-tui-plan-spill.webp" alt="Interactive TUI with heatbars and node inspector" width="100%" />
      <br />
      <strong>Interactive TUI</strong> — heatbar tree, node inspector, advice pane, diff view, and saved run history right in the terminal.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/06-web-diff.webp" alt="Offline standalone HTML side-by-side plan diff" width="100%" />
      <br />
      <strong>Standalone HTML graph</strong> — self-contained offline Canvas2D graph and synchronized side-by-side diff in one HTML file with no CDN calls.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/02-cli-diff-improved.webp" alt="CLI plan diff comparing before and after" width="100%" />
      <br />
      <strong>Plan diffs &amp; regression gates</strong> — compare <code>@before</code> vs <code>@after</code>, track operator and buffer deltas, and fail CI with exit code <code>1</code> via <code>--ci</code>.
    </td>
  </tr>
</table>

<details>
<summary>More screenshots</summary>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/02b-cli-diff-ci-gate.webp" alt="CLI diff with CI regression gate failure" width="100%" />
      <br />
      CI gate failure output (<code>--ci</code>).
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/03-tui-plan.webp" alt="TUI plan view" width="100%" />
      <br />
      TUI plan view.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/04-tui-diff.webp" alt="TUI side-by-side diff" width="100%" />
      <br />
      TUI diff view (<code>pgclot open @before @after</code>).
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/05-web-viewer.webp" alt="Standalone HTML single-plan graph" width="100%" />
      <br />
      Standalone HTML viewer (<code>--web</code>).
    </td>
  </tr>
</table>

</details>

| | |
|---|---|
| **PostgreSQL** | 14, 15, 16, 17, 18 (including PG 17/18 memory, serialization, and split I/O timing) |
| **Inputs** | `EXPLAIN (FORMAT JSON)` and plain-text `EXPLAIN` (file, stdin `-`, or `pgclot run` via `psql`) |
| **Outputs** | Terminal table, interactive TUI, offline HTML graph, budgeted JSON, Markdown |
| **Local history** | SQLite WAL database (`@tag`, `#id`, `latest`, `prev`, query fingerprints) |
| **Binary size** | `4.31 MiB` (`--opt z --lto full`, zero runtime dependencies) |

## Work with an agent

Raw `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)` plans easily grow to tens of thousands of tokens, and LLMs routinely make arithmetic mistakes subtracting child times for `exclusive_ms`, multiplying by `loops`, or accounting for parallel workers.

`pgclot` computes every metric deterministically and trims the JSON output to a strict token budget (`--budget 300`, minimum `200`), keeping the summary, top bottlenecks, and `advices[]` intact. On the 250–2,000 node plans in this repo, `--budget 300` shrinks raw JSON by **99.3%–99.9%** (~40k–320k tokens down to ~262 tokens).

```bash
# Compact, deterministic summary for an AI coding agent (~260 tokens)
pgclot analyze plan.json --format json --budget 300

# Compare before/after and check regressions in one call
pgclot diff @before @after --ci --format json --budget 400
```

```json
{"schema_version":"1.0","kind":"plan","is_analyzed":true,"has_buffers":true,"truncated":true,"omitted_nodes":1,"summary":{"execution_ms":482.5,"planning_ms":0.38,"node_count":3,"buffers":{"shared_hit":4200,"shared_read":1800,"shared_hit_ratio":0.7}},"top_bottlenecks":[{"node_id":2,"node_type":"Seq Scan","target":"orders","exclusive_ms":480,"time_pct":99.5,"exclusive_buffers":6000}],"advices":[{"code":"SEQ_SCAN_LARGE","severity":"critical","node_id":2}]}
```

Ready-to-use agent instructions (including preflight install, safe `psql` workflow, and exact JSON schema): [`skills/pgclot/SKILL.md`](skills/pgclot/SKILL.md).

## Install

### Let your AI agent install it

Or paste this prompt into your coding agent:

```text
Install pgclot from https://github.com/kovriyich/pgclot and read skills/pgclot/SKILL.md.
```

### Homebrew (macOS Apple Silicon & Linux)

Installs the pre-built release tarball (`macos-arm64`, `linux-x86_64`, `linux-arm64`) — no Blood compiler needed:

```bash
brew install kovriyich/tap/pgclot
```

### GitHub Releases

Download the tarball for your platform (`macos-arm64`, `linux-x86_64`, or `linux-arm64`) and `SHA256SUMS.txt` from [GitHub Releases](https://github.com/kovriyich/pgclot/releases), then verify the checksum:

```bash
shasum -a 256 -c SHA256SUMS.txt   # Linux: sha256sum -c SHA256SUMS.txt
tar -xzf pgclot-v1.0.0-macos-arm64.tar.gz
```

Linux pre-built binaries require glibc 2.34+ (Ubuntu 22.04+, Debian 12+, Fedora 35+, RHEL 9+); `linux-x86_64` also requires an `x86-64-v3` (AVX2) CPU. On older Linux distributions, build from source below.

If you downloaded the archive with a browser on macOS and Gatekeeper blocks the ad-hoc signed binary, clear the quarantine attribute:

```bash
xattr -cr /path/to/pgclot
```

### Build from source

To compile directly from source (including on older Linux distros), see [Build from source](#build-from-source) below.

## Command line

### From clipboard (quickest way)

```bash
pbpaste | pgclot analyze                            # terminal tree + bottlenecks + advices
pbpaste | pgclot                                    # open piped plan in the interactive TUI
pbpaste | pgclot analyze --web                      # open offline HTML graph in your browser
pbpaste | pgclot analyze --format json --budget 300 # budgeted JSON for an AI agent
pbpaste | pgclot analyze --redact-all --web         # strip identifiers & literals before opening
```

On Linux, replace `pbpaste` with `wl-paste` (Wayland) or `xclip -o -selection clipboard` (X11).

### Everyday workflows

```bash
pgclot plan.json                                            # open a plan in the TUI
pgclot run --file query.sql --save --tag before             # run via local psql & save to history
pgclot diff @before @after --ci                             # regression check (exit 1 on failure)
pgclot open @before @after                                  # inspect a diff in the TUI
pgclot export plan.json --format html --out report.html     # write a standalone HTML file
pgclot analyze plan.json --web                              # render HTML and launch browser
pgclot history list                                         # list saved runs in local history.db
pgclot analyze plan.json --redact                           # mask SQL literals
pgclot diff a.json b.json --redact-all --format md          # mask identifiers + literals consistently
```

Both `FORMAT JSON` and plain-text `EXPLAIN` are supported; `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)` gives full buffer, I/O timing, and exact node attribution.

## Your plans stay with you

- **Offline by design.** The `core/` package declares `caps: []`, and the root `package.blood` requests no `.Net` capability — there is no HTTP, TLS, or network client compiled into `pgclot` (FFI is limited to terminal/TUI handling). `./scripts/guardrails.sh` verifies both manifests and compiled binary symbols against `http.Client.Reactor`, `pkg/tls`, and `std.crypto`. The only database interaction is `pgclot run`, which executes your local `psql` directly without a shell and wraps queries in `BEGIN TRANSACTION READ ONLY` by default.
- **Local storage and temp files.** Run history (`history.db`, SQLite WAL) stays on disk inside a `0700` directory with `0600` permissions on `history.db`, `-wal`, and `-shm`. `--web` writes standalone HTML through an atomic `0600` temporary file.
- **Redaction.** `--redact` masks SQL literals; `--redact-all` masks identifiers and literals with consistent placeholder mapping across `diff`. `--save --redact-all` is rejected so redacted plans never pollute history.
- **Credentials.** Use `~/.pgpass`, `pg_service.conf`, or `DATABASE_URL` instead of putting passwords in `--dsn` — command-line arguments are visible in `ps` and shell history.
- **`--allow-dml` warning.** Running `EXPLAIN ANALYZE` on `INSERT`, `UPDATE`, `DELETE`, or `MERGE` — even inside `BEGIN; ... ROLLBACK;` — holds exclusive row/table locks until completion, generates WAL and dead-tuple bloat, and does **not** roll back non-transactional side effects (`nextval()`/`setval()`, `dblink`/`postgres_fdw`, `pg_advisory_lock`). Never run `--allow-dml` against production.

## Performance

Measured on Apple Silicon (`macOS arm64`) with `./scripts/bench_dod.sh` (`25` iterations, startup floor `1.92 ms` CPU / `11.73 ms` wall):

| Metric | Measured | Target |
|---|---|---|
| Analyze 500 nodes (compute CPU p95) | `10.45 ms` (cold wall p50/p95: `19.61 / 23.05 ms`) | `<= 15 ms` |
| Analyze 2,000 nodes (compute CPU p95) | `29.15 ms` (cold wall p50/p95: `50.36 / 52.32 ms`) | `<= 60 ms` |
| Diff 500 nodes (compute CPU p95) | `27.60 ms` (cold wall p50/p95: `50.73 / 52.23 ms`) | `<= 30 ms` |
| Peak RSS — CLI (`analyze 500`) | `7.94 MiB` | `<= 15 MiB` |
| Peak RSS — TUI (`open 500`) | `6.16 MiB` | `<= 25 MiB` |
| Release binary (`--opt z --lto full`) | `4,521,427 B` (`4.31 MiB`) | `<= 6.0 MiB` |

Verified on Linux (`Debian 12`, glibc 2.36) as well: `linux-arm64` runs 500 nodes in `6.83 ms`, 2,000 nodes in `27.27 ms`, diff 500 in `27.38 ms` (binary `4.44 MiB`; `linux-x86_64` binary `5.32 MiB`; dynamic deps limited to `libc.so.6` and `libm.so.6`, max symbol `GLIBC_2.34`).

Reproducible token compression (`--format json --budget 300`, ~4 bytes/token):

| Plan | Raw EXPLAIN JSON | `--budget 300` output | Saved |
|---|---|---|---|
| `tests/fixtures/07_partitions_250_nodes.json` (250 nodes) | `160,999 B` (~40,250 tok) | `1,048 B` (~262 tok) | `99.3%` |
| `scripts/gen_stress_plan.py --nodes 500` | `319,542 B` (~79,886 tok) | `1,044 B` (~261 tok) | `99.7%` |
| `scripts/gen_stress_plan.py --nodes 2000` | `1,278,670 B` (~319,668 tok) | `1,050 B` (~262 tok) | `99.9%` |

## Build from source

Install Blood `v0.0.26`:

```bash
curl -fsSL https://blood-lang.org/install.sh | sh -s -- --version 0.0.26
export PATH="$HOME/.blood/bin:$PATH"
```

Prerequisites: macOS 15+ Apple Silicon with Xcode Command Line Tools, or Linux with glibc 2.27+ and Clang 16+ (`python3` and `node` are also required if you want to run `./scripts/guardrails.sh`).

Build, verify, and run tests:

```bash
blood pkg fetch
blood build --opt z --lto full
blood check
./scripts/guardrails.sh ./pgclot
blood test
```

Always build with `--opt z --lto full`: it keeps the release binary compact (`~4.3 MiB`) and avoids a known codegen/size issue in Blood `v0.0.26` under `--opt 3`/`--release`.

## What's in the repo

```text
pgclot/
├── src/                    entry point (`pgclot.main`)
├── core/                   capability-free plan parser, metrics, advice, diff, redaction, budgeted JSON
├── adapters/               CLI, psql runner, SQLite history store, CI gate, HTML export, TUI
├── assets/viewer.html      standalone offline Canvas2D viewer embedded in the binary
├── skills/pgclot/SKILL.md  agent skill and JSON contract
├── packaging/homebrew/     Homebrew formula for `kovriyich/homebrew-tap`
├── scripts/                guardrails, DoD benchmark, viewer checks, release packager
├── docs/screenshots/       WebP screenshots
└── tests/                  unit, E2E, golden, and PG 14-18 fixture tests
```

## Issues and ideas

Bug reports and feature ideas go in [GitHub Issues](https://github.com/kovriyich/pgclot/issues/new/choose). External pull requests are turned off. [CONTRIBUTING.md](CONTRIBUTING.md) has the details.

## License

[MIT](LICENSE).
