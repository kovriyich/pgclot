#!/usr/bin/env bash
set -euo pipefail

REPORT_ONLY=0
ITERS=25
SKIP_BUILD=0

usage() {
    cat <<'EOF' >&2
usage: ./scripts/bench_dod.sh [--report-only] [--iters N] [--skip-build]
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --report-only)
            REPORT_ONLY=1
            shift
            ;;
        --iters)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            ITERS="$2"
            shift 2
            ;;
        --skip-build)
            SKIP_BUILD=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "bench_dod: unknown option: $1" >&2
            usage
            exit 1
            ;;
    esac
done

case "$ITERS" in
    ''|*[!0-9]*)
        echo "bench_dod: --iters must be an integer >= 5, got '$ITERS'" >&2
        exit 1
        ;;
esac
if [ "$ITERS" -lt 5 ]; then
    echo "bench_dod: --iters must be >= 5, got $ITERS" >&2
    exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if [ -n "${PGCLOT_BIN:-}" ]; then
    if [ "$SKIP_BUILD" -eq 0 ]; then
        echo "bench_dod: PGCLOT_BIN is set; pass --skip-build to benchmark an override binary" >&2
        exit 1
    fi
    if [ ! -f "$PGCLOT_BIN" ] || [ ! -x "$PGCLOT_BIN" ]; then
        echo "bench_dod: PGCLOT_BIN is not an executable regular file: $PGCLOT_BIN" >&2
        exit 1
    fi
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
    BLOOD_BIN=""
    if command -v blood >/dev/null 2>&1; then
        BLOOD_BIN="$(command -v blood)"
    elif [ -x "$HOME/.blood/toolchains/v0.0.30/blood" ]; then
        BLOOD_BIN="$HOME/.blood/toolchains/v0.0.30/blood"
    else
        echo "bench_dod: blood toolchain v0.0.30 not found" >&2
        exit 1
    fi
    BLOOD_VER="$("$BLOOD_BIN" --version 2>&1 || true)"
    case "$BLOOD_VER" in
        *0.0.30*) ;;
        *)
            echo "bench_dod: expected blood 0.0.30, got: $BLOOD_VER" >&2
            exit 1
            ;;
    esac
    echo "bench_dod: building release binary with --opt 3 --lto full..." >&2
    "$BLOOD_BIN" build --opt 3 --lto full >&2
fi

BIN=""
if [ -n "${PGCLOT_BIN:-}" ]; then
    BIN="$PGCLOT_BIN"
else
    for cand in "./pgclot" "./target/pgclot"; do
        if [ -f "$cand" ] && [ -x "$cand" ]; then
            BIN="$cand"
            break
        fi
    done
fi
if [ -z "$BIN" ]; then
    echo "bench_dod: binary not found (tried ./pgclot, ./target/pgclot)" >&2
    exit 1
fi

GUARDRAILS_RC=0
GUARDRAILS_OUT=""
GUARDRAILS_OUT="$(./scripts/guardrails.sh "$BIN" 2>&1)" || GUARDRAILS_RC=$?
echo "$GUARDRAILS_OUT" >&2

TMP_DIR="$(mktemp -d -t pgclot-bench-dod-XXXXXX)"
cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

python3 "$REPO_ROOT/scripts/gen_stress_plan.py" --nodes 500 --variant a --out "$TMP_DIR/plan_500_a.json"
python3 "$REPO_ROOT/scripts/gen_stress_plan.py" --nodes 500 --variant b --out "$TMP_DIR/plan_500_b.json"
python3 "$REPO_ROOT/scripts/gen_stress_plan.py" --nodes 2000 --out "$TMP_DIR/plan_2000.json"

python3 - "$BIN" "$TMP_DIR" "$ITERS" "$GUARDRAILS_RC" "$REPORT_ONLY" <<'PY'
import fcntl
import math
import os
import pty
import select
import struct
import subprocess
import sys
import termios
import time

bin_path = os.path.abspath(sys.argv[1])
tmp_dir = sys.argv[2]
iters = int(sys.argv[3])
guardrails_rc = int(sys.argv[4])
report_only = sys.argv[5] == "1"

plan_500_a = os.path.join(tmp_dir, "plan_500_a.json")
plan_500_b = os.path.join(tmp_dir, "plan_500_b.json")
plan_2000 = os.path.join(tmp_dir, "plan_2000.json")

WARMUP = 2
IS_DARWIN = sys.platform == "darwin"

def rss_to_mib(ru_maxrss):
    if IS_DARWIN:
        return ru_maxrss / (1024.0 * 1024.0)
    return ru_maxrss / 1024.0

def percentile(values, p):
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return float(s[int(k)])
    return float(s[f]) * (c - k) + float(s[c]) * (k - f)

def run_once(args):
    t0 = time.perf_counter_ns()
    proc = subprocess.Popen(
        [bin_path] + args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    _, status, rusage = os.wait4(proc.pid, 0)
    wall_ms = (time.perf_counter_ns() - t0) / 1_000_000.0
    stderr = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
    if proc.stderr:
        proc.stderr.close()
    rc = os.waitstatus_to_exitcode(status)
    proc.returncode = rc
    if rc != 0:
        raise RuntimeError(f"command failed rc={rc}: {args}\n{stderr}")
    cpu_ms = (rusage.ru_utime + rusage.ru_stime) * 1000.0
    rss_mib = rss_to_mib(rusage.ru_maxrss)
    return wall_ms, cpu_ms, rss_mib

def bench(args):
    for _ in range(WARMUP):
        run_once(args)
    walls = []
    cpus = []
    max_rss = 0.0
    for _ in range(iters):
        w, c, r = run_once(args)
        walls.append(w)
        cpus.append(c)
        if r > max_rss:
            max_rss = r
    return {
        "wall_p50": percentile(walls, 50),
        "wall_p95": percentile(walls, 95),
        "cpu_p50": percentile(cpus, 50),
        "cpu_p95": percentile(cpus, 95),
        "max_rss_mib": max_rss,
    }

def set_winsize(fd, rows, cols):
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)

def bench_tui_rss(plan_path):
    master_fd, slave_fd = pty.openpty()
    try:
        set_winsize(slave_fd, 40, 120)
        env = os.environ.copy()
        env.setdefault("TERM", "xterm-256color")
        proc = subprocess.Popen(
            [bin_path, "open", plan_path],
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            close_fds=True,
            start_new_session=True,
            env=env,
        )
        os.close(slave_fd)
        slave_fd = -1

        buf = bytearray()
        rusage = None
        exit_rc = None
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            r, _, _ = select.select([master_fd], [], [], 0.1)
            if r:
                try:
                    chunk = os.read(master_fd, 65536)
                    if not chunk:
                        break
                    buf.extend(chunk)
                    if len(buf) > 128:
                        break
                except OSError:
                    break
            else:
                pid, status, ru = os.wait4(proc.pid, os.WNOHANG)
                if pid == proc.pid:
                    exit_rc = os.waitstatus_to_exitcode(status)
                    proc.returncode = exit_rc
                    rusage = ru
                    break

        if rusage is None:
            for key in (b"j", b"k", b"m", b"q"):
                try:
                    os.write(master_fd, key)
                except OSError:
                    break
                drain_until = time.monotonic() + 0.08
                while time.monotonic() < drain_until:
                    r, _, _ = select.select([master_fd], [], [], 0.02)
                    if not r:
                        break
                    try:
                        chunk = os.read(master_fd, 65536)
                        if not chunk:
                            break
                        buf.extend(chunk)
                    except OSError:
                        break

        wait_deadline = time.monotonic() + 5.0
        while rusage is None and time.monotonic() < wait_deadline:
            r, _, _ = select.select([master_fd], [], [], 0.05)
            if r:
                try:
                    chunk = os.read(master_fd, 65536)
                    if chunk:
                        buf.extend(chunk)
                except OSError:
                    pass
            pid, status, ru = os.wait4(proc.pid, os.WNOHANG)
            if pid == proc.pid:
                exit_rc = os.waitstatus_to_exitcode(status)
                proc.returncode = exit_rc
                rusage = ru
                break

        if rusage is None:
            proc.kill()
            _, status, rusage = os.wait4(proc.pid, 0)
            exit_rc = os.waitstatus_to_exitcode(status)
            proc.returncode = exit_rc

        out_bytes = bytes(buf)
        mouse_seqs = (b"\x1b[?1000h", b"\x1b[?1002h", b"\x1b[?1003h", b"\x1b[?1006h")
        mouse_found = [s.decode("ascii") for s in mouse_seqs if s in out_bytes]
        return {
            "rc": exit_rc,
            "rss_mib": rss_to_mib(rusage.ru_maxrss),
            "mouse_found": mouse_found,
            "rendered_bytes": len(out_bytes),
        }
    finally:
        if slave_fd != -1:
            os.close(slave_fd)
        os.close(master_fd)

# Measure startup floor
floor = bench(["--version"])
startup_cpu_p50 = floor["cpu_p50"]
startup_wall_p50 = floor["wall_p50"]

a500 = bench(["analyze", plan_500_a, "--format", "json"])
a2000 = bench(["analyze", plan_2000, "--format", "json"])
d500 = bench(["diff", plan_500_a, plan_500_b, "--format", "json"])
tui = bench_tui_rss(plan_500_a)

a500_compute = max(0.0, a500["cpu_p95"] - startup_cpu_p50)
a2000_compute = max(0.0, a2000["cpu_p95"] - startup_cpu_p50)
d500_compute = max(0.0, d500["cpu_p95"] - startup_cpu_p50)

bin_bytes = os.path.getsize(bin_path)
bin_mib = bin_bytes / (1024.0 * 1024.0)

MAX_BIN_BYTES = 4_194_304
size_ok = bin_bytes <= MAX_BIN_BYTES
checks = [
    ("Analyze 500 nodes (compute CPU p95)", f"{a500_compute:.2f} ms (cold wall p50/p95: {a500['wall_p50']:.2f}/{a500['wall_p95']:.2f} ms)", "<= 10 ms", a500_compute <= 10.0),
    ("Analyze 2 000 nodes (compute CPU p95)", f"{a2000_compute:.2f} ms (cold wall p50/p95: {a2000['wall_p50']:.2f}/{a2000['wall_p95']:.2f} ms)", "<= 25 ms", a2000_compute <= 25.0),
    ("Diff 500 nodes (compute CPU p95)", f"{d500_compute:.2f} ms (cold wall p50/p95: {d500['wall_p50']:.2f}/{d500['wall_p95']:.2f} ms)", "<= 15 ms", d500_compute <= 15.0),
    ("Peak RSS CLI (`analyze 500`)", f"{a500['max_rss_mib']:.2f} MiB", "<= 12 MiB", a500["max_rss_mib"] <= 12.0),
    ("Peak RSS TUI (`open 500`)", f"{tui['rss_mib']:.2f} MiB (rc={tui['rc']}, bytes={tui['rendered_bytes']}, mouse={len(tui['mouse_found'])})", "<= 15 MiB", tui["rc"] == 0 and len(tui["mouse_found"]) == 0 and tui["rss_mib"] <= 15.0),
    ("Release binary size (`--opt 3 --lto full`)", f"{bin_bytes:,} B ({bin_mib:.2f} MiB)", "guardrails.sh (<= 4.0 MiB)", size_ok),
    ("Guardrail #2 (guardrails.sh)", "PASS" if guardrails_rc == 0 else f"FAILED (rc={guardrails_rc})", "guardrails.sh exit 0", guardrails_rc == 0),
]

print(f"### DoD Benchmark (`{os.path.basename(bin_path)}`, iters={iters}, startup floor cpu p50={startup_cpu_p50:.2f} ms / wall p50={startup_wall_p50:.2f} ms)")
print()
print("| Metric | Measured | Threshold | Status |")
print("|---|---|---|---|")
failed = False
for name, measured, thresh, ok in checks:
    status = "PASS" if ok else "FAIL"
    if not ok:
        failed = True
    print(f"| {name} | {measured} | {thresh} | {status} |")

print()
print(f"_Info RSS: `analyze 2000` = {a2000['max_rss_mib']:.2f} MiB, `diff 500` = {d500['max_rss_mib']:.2f} MiB_")

if failed and not report_only:
    sys.exit(1)
PY
