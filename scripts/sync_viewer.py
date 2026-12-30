#!/usr/bin/env python3
"""Sync and validate assets/viewer.html <-> adapters/html_export.blood VIEWER_HTML."""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VIEWER_PATH = ROOT / "assets" / "viewer.html"
EXPORT_PATH = ROOT / "adapters" / "html_export.blood"
PLACEHOLDER_TAG = '<script id="pgclot-data" type="application/json">__PGCLOT_DATA__</script>'
MAX_BYTES = 98304  # 96 KiB

MARKER_START = 'pub const VIEWER_HTML: str = r##"'
MARKER_END = '"##\n\npub const DATA_PLACEHOLDER_TAG:'


def validate_viewer(html: str) -> None:
    raw_len = len(html.encode("utf-8"))
    if raw_len > MAX_BYTES:
        raise SystemExit(f"ERROR: assets/viewer.html is {raw_len} bytes (limit {MAX_BYTES})")
    if PLACEHOLDER_TAG not in html:
        raise SystemExit("ERROR: missing DATA_PLACEHOLDER_TAG in assets/viewer.html")
    if "<canvas" not in html:
        raise SystemExit("ERROR: missing literal '<canvas' marker in assets/viewer.html")
    for forbidden in (
        "http://",
        "https://",
        "innerHTML",
        "outerHTML",
        "insertAdjacentHTML",
        "document.write",
        "eval(",
        '"##',
    ):
        if forbidden in html:
            raise SystemExit(f"ERROR: forbidden token {forbidden!r} found in assets/viewer.html")
    scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
    if not scripts:
        raise SystemExit("ERROR: no inline <script> found in assets/viewer.html")
    for i, js in enumerate(scripts):
        res = subprocess.run(["node", "--check"], input=js, text=True, capture_output=True)
        if res.returncode != 0:
            raise SystemExit(f"ERROR: node --check failed on script #{i}:\n{res.stderr}")


def main() -> int:
    check_only = "--check" in sys.argv[1:]
    html = VIEWER_PATH.read_text(encoding="utf-8")
    validate_viewer(html)

    export_src = EXPORT_PATH.read_text(encoding="utf-8")
    start_idx = export_src.find(MARKER_START)
    if start_idx == -1:
        raise SystemExit("ERROR: VIEWER_HTML start marker not found in adapters/html_export.blood")
    body_start = start_idx + len(MARKER_START)
    end_idx = export_src.find(MARKER_END, body_start)
    if end_idx == -1:
        raise SystemExit("ERROR: VIEWER_HTML end marker not found in adapters/html_export.blood")

    current_embedded = export_src[body_start:end_idx]
    if check_only:
        if current_embedded != html:
            raise SystemExit(
                f"ERROR: VIEWER_HTML out of sync (assets={len(html.encode('utf-8'))}B, "
                f"embedded={len(current_embedded.encode('utf-8'))}B). Run: python3 scripts/sync_viewer.py"
            )
        print(f"OK: viewer synced ({len(html.encode('utf-8'))}B / {MAX_BYTES}B)")
        return 0

    updated = export_src[:body_start] + html + export_src[end_idx:]
    EXPORT_PATH.write_text(updated, encoding="utf-8")
    print(f"SYNCED: {VIEWER_PATH.name} ({len(html.encode('utf-8'))}B / {MAX_BYTES}B) -> {EXPORT_PATH.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
