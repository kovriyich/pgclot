#!/usr/bin/env bash
set -euo pipefail

TAG="v2.0.2"
TARGET=""
OUT_DIR="dist"
SKIP_BUILD=0

usage() {
    cat <<'EOF' >&2
usage: ./scripts/package-release.sh [--tag vX.Y.Z] [--target macos-arm64|linux-x86_64|linux-arm64] [--out-dir dist] [--skip-build]
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --tag)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            TAG="$2"
            shift 2
            ;;
        --target)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            TARGET="$2"
            shift 2
            ;;
        --out-dir)
            [ "$#" -ge 2 ] || { usage; exit 1; }
            OUT_DIR="$2"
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
            echo "package-release: unknown option: $1" >&2
            usage
            exit 1
            ;;
    esac
done

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

detect_target() {
    local os arch
    os="$(uname -s)"
    arch="$(uname -m)"
    case "${os}:${arch}" in
        Darwin:arm64)
            echo "macos-arm64"
            ;;
        Linux:x86_64|Linux:amd64)
            echo "linux-x86_64"
            ;;
        Linux:aarch64|Linux:arm64)
            echo "linux-arm64"
            ;;
        *)
            echo "package-release: unsupported host platform '${os}:${arch}' (supported: macos-arm64, linux-x86_64, linux-arm64)" >&2
            exit 1
            ;;
    esac
}

if [ -z "$TARGET" ]; then
    TARGET="$(detect_target)"
fi

case "$TARGET" in
    macos-arm64|linux-x86_64|linux-arm64) ;;
    *)
        echo "package-release: unsupported --target '$TARGET' (expected macos-arm64, linux-x86_64, or linux-arm64)" >&2
        exit 1
        ;;
esac

if [ -n "${PGCLOT_BIN:-}" ] && [ "$SKIP_BUILD" -eq 0 ]; then
    echo "package-release: PGCLOT_BIN is set; pass --skip-build to package a prebuilt binary" >&2
    exit 1
fi

BLOOD_BIN="${BLOOD_BIN:-}"
if [ -z "$BLOOD_BIN" ]; then
    if command -v blood >/dev/null 2>&1; then
        BLOOD_BIN="$(command -v blood)"
    elif [ -x "$HOME/.blood/toolchains/v0.0.30/blood" ]; then
        BLOOD_BIN="$HOME/.blood/toolchains/v0.0.30/blood"
    elif [ -x "$HOME/.blood/bin/blood" ]; then
        BLOOD_BIN="$HOME/.blood/bin/blood"
    else
        echo "package-release: blood toolchain v0.0.30 not found (set BLOOD_BIN or add blood to PATH)" >&2
        exit 1
    fi
fi
export BLOOD_BIN

if [ "$SKIP_BUILD" -eq 0 ]; then
    BLOOD_VER="$("$BLOOD_BIN" --version 2>&1 || true)"
    case "$BLOOD_VER" in
        *0.0.30*) ;;
        *)
            echo "package-release: expected blood v0.0.30, got: $BLOOD_VER" >&2
            exit 1
            ;;
    esac
    echo "package-release: building pgclot with --opt 3 --lto full..." >&2
    "$BLOOD_BIN" build --opt 3 --lto full
    echo "package-release: running blood check..." >&2
    "$BLOOD_BIN" check
else
    echo "package-release: warming store with blood check before guardrails..." >&2
    "$BLOOD_BIN" check
fi

BIN=""
if [ "$SKIP_BUILD" -eq 1 ] && [ -n "${PGCLOT_BIN:-}" ]; then
    BIN="$PGCLOT_BIN"
else
    for cand in "./pgclot" "./target/pgclot"; do
        if [ -f "$cand" ] && [ -x "$cand" ]; then
            BIN="$cand"
            break
        fi
    done
fi

if [ -z "$BIN" ] || [ ! -f "$BIN" ] || [ ! -x "$BIN" ]; then
    echo "package-release: executable binary not found: ${BIN:-./pgclot}" >&2
    exit 1
fi

FILE_DESC="$(file "$BIN")"
case "$TARGET" in
    macos-arm64)
        printf '%s\n' "$FILE_DESC" | grep -Eq 'Mach-O 64-bit executable arm64' || {
            echo "package-release: binary format mismatch for $TARGET: $FILE_DESC" >&2
            exit 1
        }
        codesign -v "$BIN"
        ;;
    linux-x86_64)
        printf '%s\n' "$FILE_DESC" | grep -Eq 'ELF 64-bit.*x86-64' || {
            echo "package-release: binary format mismatch for $TARGET: $FILE_DESC" >&2
            exit 1
        }
        ;;
    linux-arm64)
        printf '%s\n' "$FILE_DESC" | grep -Eq 'ELF 64-bit.*(aarch64|ARM aarch64)' || {
            echo "package-release: binary format mismatch for $TARGET: $FILE_DESC" >&2
            exit 1
        }
        ;;
esac

./scripts/guardrails.sh "$BIN"

for required in LICENSE README.md; do
    if [ ! -f "$required" ]; then
        echo "package-release: missing required release file: $required" >&2
        exit 1
    fi
done

mkdir -p "$OUT_DIR"
STAGE_DIR="$(mktemp -d -t pgclot-release-stage-XXXXXX)"
cleanup() {
    rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

cp "$BIN" "$STAGE_DIR/pgclot"
chmod 0755 "$STAGE_DIR/pgclot"
cp LICENSE README.md "$STAGE_DIR/"

ARCHIVE_NAME="pgclot-${TAG}-${TARGET}.tar.gz"
ARCHIVE_PATH="${OUT_DIR}/${ARCHIVE_NAME}"

COPYFILE_DISABLE=1 tar -czf "$ARCHIVE_PATH" -C "$STAGE_DIR" pgclot LICENSE README.md

sha256_line() {
    local dir="$1"
    local file="$2"
    if command -v shasum >/dev/null 2>&1; then
        (cd "$dir" && shasum -a 256 "$file")
    elif command -v sha256sum >/dev/null 2>&1; then
        (cd "$dir" && sha256sum "$file")
    else
        echo "package-release: neither shasum nor sha256sum is available" >&2
        exit 1
    fi
}

HASH_LINE="$(sha256_line "$OUT_DIR" "$ARCHIVE_NAME")"
HASH_ONLY="$(printf '%s\n' "$HASH_LINE" | awk '{print $1}')"
SUMS_FILE="${OUT_DIR}/SHA256SUMS.txt"
SUMS_TMP="${STAGE_DIR}/SHA256SUMS.tmp"

if [ -f "$SUMS_FILE" ]; then
    awk -v f="$ARCHIVE_NAME" '$2 != f' "$SUMS_FILE" > "$SUMS_TMP"
else
    : > "$SUMS_TMP"
fi
printf '%s\n' "$HASH_LINE" >> "$SUMS_TMP"
LC_ALL=C sort -k2,2 "$SUMS_TMP" > "$SUMS_FILE"

cat <<EOF

Packaged release archive:
  ${ARCHIVE_PATH}
  ${SUMS_FILE}

SHA-256 for kovriyich/homebrew-tap (Formula/pgclot.rb):
  sha256 "${HASH_ONLY}"

Publish commands:
  git tag ${TAG} && git push origin ${TAG}
  gh release create "${TAG}" ${OUT_DIR}/pgclot-${TAG}-*.tar.gz ${OUT_DIR}/SHA256SUMS.txt --title "pgclot ${TAG}"
EOF
