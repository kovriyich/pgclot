#!/usr/bin/env bash
set -euo pipefail

MAX_BYTES=4194304
MANIFEST_DIR="."
BIN=""
COMPANION=""

usage() {
    echo "usage: $0 [BINARY_PATH] [--max-bytes N] [--manifest-dir DIR] [--companion BIN_PATH]" >&2
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --max-bytes)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            MAX_BYTES="$2"
            shift 2
            ;;
        --manifest-dir)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            MANIFEST_DIR="$2"
            shift 2
            ;;
        --companion)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            COMPANION="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        -*)
            echo "guardrails: unknown option $1" >&2
            usage
            exit 1
            ;;
        *)
            if [ -z "$BIN" ]; then
                BIN="$1"
            else
                echo "guardrails: unexpected argument $1" >&2
                usage
                exit 1
            fi
            shift
            ;;
    esac
done

if [ -z "$BIN" ]; then
    for cand in "$MANIFEST_DIR/target/pgclot" "$MANIFEST_DIR/pgclot"; do
        if [ -f "$cand" ]; then
            BIN="$cand"
            break
        fi
    done
fi

if [ -z "$BIN" ] || [ ! -f "$BIN" ]; then
    echo "guardrails: binary not found: ${BIN:-<auto>}" >&2
    exit 1
fi

if [ -z "$COMPANION" ] && [ -f "$MANIFEST_DIR/pgclot-tui/package.blood" ]; then
    for cand in "$MANIFEST_DIR/target/pgclot-tui" "$MANIFEST_DIR/pgclot-tui"; do
        if [ -f "$cand" ]; then
            COMPANION="$cand"
            break
        fi
    done
    if [ -z "$COMPANION" ]; then
        echo "guardrails: pgclot-tui manifest exists but companion binary was not found" >&2
        exit 1
    fi
fi

check_size() {
    local path="$1"
    local size
    size=$(wc -c < "$path" | tr -d '[:space:]')
    if [ "$size" -gt "$MAX_BYTES" ]; then
        echo "guardrails: $path is $size bytes, exceeds limit $MAX_BYTES" >&2
        exit 1
    fi
    echo "$size"
}

check_symbols() {
    local path="$1"
    local matches
    matches=$(
        {
            nm "$path" 2>/dev/null || true
            strings "$path" 2>/dev/null || true
        } | grep -Fi \
            -e 'http.Client.Reactor' \
            -e 'pkg/tls' \
            -e 'std.crypto' \
            -e 'bsqlite' \
            | head -n 10 || true
    )
    if [ -n "$matches" ]; then
        echo "guardrails: forbidden symbol/string found in $path:" >&2
        printf '%s\n' "$matches" >&2
        exit 1
    fi
}

strip_comments() {
    sed 's|//.*$||' "$1"
}

check_binary_manifest() {
    local file="$1"
    local body
    body=$(strip_comments "$file")
    local bad
    bad=$(printf '%s\n' "$body" | grep -F \
        -e '.Net' \
        -e 'std.crypto' \
        -e 'pkg/http' \
        -e 'pkg/tls' \
        -e 'pkg/pg' \
        -e 'pkg/ui' \
        -e 'batatui' || true)
    if [ -n "$bad" ]; then
        echo "guardrails: forbidden dependency/capability in $file:" >&2
        printf '%s\n' "$bad" >&2
        exit 1
    fi
    bad=$(printf '%s\n' "$body" | grep -E 'name:[[:space:]]*"(http|tls|pg|ui|ui\.web|batatui|bsqlite)"' || true)
    if [ -n "$bad" ]; then
        echo "guardrails: forbidden bare dependency name in $file:" >&2
        printf '%s\n' "$bad" >&2
        exit 1
    fi
}

ROOT_MANIFEST="$MANIFEST_DIR/package.blood"
CORE_MANIFEST="$MANIFEST_DIR/core/package.blood"
TUI_MANIFEST="$MANIFEST_DIR/pgclot-tui/package.blood"

[ -f "$ROOT_MANIFEST" ] || { echo "guardrails: missing $ROOT_MANIFEST" >&2; exit 1; }
[ -f "$CORE_MANIFEST" ] || { echo "guardrails: missing $CORE_MANIFEST" >&2; exit 1; }

BIN_SIZE=$(check_size "$BIN")
COMPANION_DESC="none"
if [ -n "$COMPANION" ]; then
    [ -f "$COMPANION" ] || { echo "guardrails: companion binary not found: $COMPANION" >&2; exit 1; }
    C_SIZE=$(check_size "$COMPANION")
    check_symbols "$COMPANION"
    check_binary_manifest "$TUI_MANIFEST"
    COMPANION_DESC="$COMPANION($C_SIZE)"
fi
check_symbols "$BIN"

check_binary_manifest "$ROOT_MANIFEST"

if [ -f "$MANIFEST_DIR/package.lock" ] && grep -Fi 'bsqlite' "$MANIFEST_DIR/package.lock" >/dev/null 2>&1; then
    echo "guardrails: forbidden bsqlite reference found in $MANIFEST_DIR/package.lock" >&2
    exit 1
fi

if [ -f "$TUI_MANIFEST" ]; then
    ROOT_BODY=$(strip_comments "$ROOT_MANIFEST")
    if printf '%s\n' "$ROOT_BODY" | grep -F 'ffi' >/dev/null 2>&1; then
        echo "guardrails: root package.blood must not use ffi when pgclot-tui/package.blood exists" >&2
        exit 1
    fi
    BAD_TUI=$(printf '%s\n' "$ROOT_BODY" | grep -E 'name:[[:space:]]*"(tui|terminal|ui\.tokens|fuzzy)"' || true)
    if [ -n "$BAD_TUI" ]; then
        echo "guardrails: root package.blood must not depend on TUI packages when pgclot-tui exists" >&2
        printf '%s\n' "$BAD_TUI" >&2
        exit 1
    fi
fi

CORE_BODY=$(strip_comments "$CORE_MANIFEST")
if ! printf '%s\n' "$CORE_BODY" | grep -E 'caps:[[:space:]]*\[\]' >/dev/null 2>&1; then
    echo "guardrails: core/package.blood must declare caps: []" >&2
    exit 1
fi
BAD_CORE=$(printf '%s\n' "$CORE_BODY" | grep -F \
    -e 'ffi' \
    -e 'deps' \
    -e 'std.crypto' \
    -e '.Stdio' \
    -e '.Fs' \
    -e '.Env' \
    -e '.Clock' \
    -e '.Process' \
    -e '.Net' || true)
if [ -n "$BAD_CORE" ]; then
    echo "guardrails: core/package.blood contains forbidden core declarations:" >&2
    printf '%s\n' "$BAD_CORE" >&2
    exit 1
fi

BAD_CORE_SRC=""
for core_dir in "$MANIFEST_DIR/core/src" "$MANIFEST_DIR/core/tests"; do
    if [ -d "$core_dir" ]; then
        while IFS= read -r f; do
            [ -n "$f" ] || continue
            hit=$(sed 's|//.*$||' "$f" | grep -n -E 'std\.crypto|(^|[^[:alnum:]_])ffi([^[:alnum:]_]|$)|(^|[^[:alnum:]_])extern[[:space:]]+service([^[:alnum:]_]|$)' || true)
            if [ -n "$hit" ]; then
                BAD_CORE_SRC="${BAD_CORE_SRC}${f}:${hit}"$'\n'
            fi
        done < <(find "$core_dir" -type f -name '*.blood' | sort)
    fi
done
if [ -n "$BAD_CORE_SRC" ]; then
    echo "guardrails: forbidden tokens in core/src or core/tests:" >&2
    printf '%s\n' "$BAD_CORE_SRC" >&2
    exit 1
fi

BLOOD_BIN="${BLOOD_BIN:-}"
if [ -z "$BLOOD_BIN" ]; then
    if command -v blood >/dev/null 2>&1; then
        BLOOD_BIN="$(command -v blood)"
    elif [ -x "$HOME/.blood/toolchains/v0.0.30/blood" ]; then
        BLOOD_BIN="$HOME/.blood/toolchains/v0.0.30/blood"
    else
        echo "guardrails: blood toolchain not found (set BLOOD_BIN or add blood to PATH)" >&2
        exit 1
    fi
fi

(
    cd "$MANIFEST_DIR"
    "$BLOOD_BIN" lint --read-only-store
    "$BLOOD_BIN" lint --dead --read-only-store
    python3 scripts/sync_viewer.py --check
    node scripts/test_viewer.mjs
    python3 scripts/validate_fixtures.py
)

echo "PASS guardrails: binary=$BIN size=${BIN_SIZE}B (limit=${MAX_BYTES}B), companion=$COMPANION_DESC, forbidden_symbols=0, manifests=ok, gates=ok"
