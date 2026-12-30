#!/usr/bin/env python3
"""Deterministic validator for the pgclot Stage 0 PostgreSQL 14-18 fixture corpus."""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
PAIRS = FIX / "11_diff_pairs"
GEN = ROOT / "scripts" / "gen_stress_plan.py"

BUFS = [
    "Shared Hit Blocks", "Shared Read Blocks", "Shared Dirtied Blocks", "Shared Written Blocks",
    "Local Hit Blocks", "Local Read Blocks", "Local Dirtied Blocks", "Local Written Blocks",
    "Temp Read Blocks", "Temp Written Blocks",
]
IO6 = [
    "Shared I/O Read Time", "Shared I/O Write Time",
    "Local I/O Read Time", "Local I/O Write Time",
    "Temp I/O Read Time", "Temp I/O Write Time",
]
IO_LEGACY = ["I/O Read Time", "I/O Write Time"]
IO_ALL = IO6 + IO_LEGACY


def unwrap_psql(raw):
    lines = []
    for line in raw.splitlines():
        s = line.strip()
        if not s:
            continue
        if "QUERY PLAN" in s:
            continue
        if re.fullmatch(r"[+\-|\s]+", s):
            continue
        if s.startswith("|"):
            s = s[1:]
        if s.endswith("|"):
            s = s[:-1]
        s = s.rstrip()
        if s.endswith("+"):
            s = s[:-1]
        t = s.strip()
        if not t:
            continue
        if t.startswith("(1 row)") or t.startswith("Time:"):
            continue
        lines.append(s)
    return "\n".join(lines)


def fail(msg):
    raise AssertionError(msg)


def load_json(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        fail(f"{path}: invalid JSON: {exc}")
    if not isinstance(data, list) or not data or not isinstance(data[0], dict) or "Plan" not in data[0]:
        fail(f"{path}: expected [ {{ \"Plan\": ... }} ]")
    return data


def iter_nodes(node):
    yield node
    for ch in node.get("Plans", []) or []:
        yield from iter_nodes(ch)


def count_nodes(plan):
    return sum(1 for _ in iter_nodes(plan))


def max_depth(plan, depth=0):
    best = depth
    for ch in plan.get("Plans", []) or []:
        best = max(best, max_depth(ch, depth + 1))
    return best


def is_cte_initplan(node):
    return node.get("Parent Relationship") == "InitPlan" and str(node.get("Subplan Name", "")).startswith("CTE ")


def check_cumulative(plan, path):
    children = plan.get("Plans", []) or []
    for ch in children:
        check_cumulative(ch, path)
    included = [
        ch for ch in children
        if ch.get("Actual Loops", 1) != 0 and not is_cte_initplan(ch)
    ]
    for key in BUFS + IO_ALL:
        total = sum(ch.get(key, 0) for ch in included)
        have = plan.get(key, 0)
        if have + 1e-9 < total:
            fail(f"{path}: node {plan.get('Node Type')!r} {key} {have} < children sum {total}")


def find_nodes(plan, node_type=None):
    out = []
    for n in iter_nodes(plan):
        if node_type is None or n.get("Node Type") == node_type:
            out.append(n)
    return out


def gen(*args):
    proc = subprocess.run(
        [sys.executable, str(GEN), *args],
        cwd=str(ROOT), check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    return proc.stdout


def main():
    # 1. counts and validity
    root_jsons = sorted(FIX.glob("*.json"))
    pair_jsons = sorted(PAIRS.glob("*.json"))
    all_jsons = sorted(p for p in FIX.rglob("*.json") if "golden" not in p.relative_to(FIX).parts)
    if len(root_jsons) != 11:
        fail(f"expected 11 root JSON fixtures, found {len(root_jsons)}")
    if len(pair_jsons) != 14:
        fail(f"expected 14 diff-pair JSON fixtures, found {len(pair_jsons)}")
    if len(all_jsons) != 25:
        fail(f"expected 25 JSON fixtures total, found {len(all_jsons)}")

    txts = sorted(FIX.glob("*.txt"))
    if len(txts) != 2:
        fail(f"expected exactly 2 TXT fixtures, found {len(txts)}")
    psql_txt = (FIX / "10_psql_wrapped_json.txt").read_text(encoding="utf-8")
    for needle in ("QUERY PLAN", "|", "(1 row)"):
        if needle not in psql_txt:
            fail(f"10_psql_wrapped_json.txt missing {needle!r}")
    if not any(line.rstrip().endswith("+") for line in psql_txt.splitlines()):
        fail("10_psql_wrapped_json.txt missing trailing '+' continuation")
    unwrapped = unwrap_psql(psql_txt)
    try:
        wrapped_doc = json.loads(unwrapped)
    except Exception as exc:
        fail(f"10_psql_wrapped_json.txt does not unwrap to valid JSON: {exc}: {unwrapped!r}")
    if not isinstance(wrapped_doc, list) or len(wrapped_doc) != 1 or "Plan" not in wrapped_doc[0] or "Execution Time" not in wrapped_doc[0]:
        fail("10_psql_wrapped_json.txt must unwrap to a 1-element [{\"Plan\": ..., \"Execution Time\": ...}] array")
    plain_txt = (FIX / "10b_plain_text_rejected.txt").read_text(encoding="utf-8").lstrip()
    if plain_txt.startswith("[") or plain_txt.startswith("{"):
        fail("10b_plain_text_rejected.txt must not start with JSON delimiter")

    docs = {}
    for path in all_jsons:
        doc = load_json(path)
        docs[path.relative_to(FIX).as_posix()] = doc
        if "Parent_Relationship" in json.dumps(doc):
            fail(f"{path.name}: underscore key typo Parent_Relationship")
        root_node = doc[0]["Plan"]
        if "Parent Relationship" in root_node:
            fail(f"{path.name}: root Plan must not carry Parent Relationship")
        for n in iter_nodes(root_node):
            if n.get("Node Type") in ("InitPlan", "SubPlan"):
                fail(f"{path.name}: synthetic Node Type {n.get('Node Type')} is not a PostgreSQL executor node type")
        check_cumulative(root_node, path.name)

    # 02 estimate-only invariants
    doc02 = docs["02_estimate_only.json"]
    root02_text = json.dumps(doc02)
    for bad in ("Execution Time", "Actual Startup Time", "Actual Total Time", "Actual Rows", "Actual Loops", "Shared Hit Blocks", "Shared Read Blocks"):
        if bad in root02_text:
            fail(f"02_estimate_only.json unexpectedly contains {bad}")
    for n in iter_nodes(doc02[0]["Plan"]):
        for key in ("Startup Cost", "Total Cost", "Plan Rows", "Plan Width", "Output"):
            if key not in n:
                fail(f"02_estimate_only.json node missing {key}")

    # 03 parallel gather invariants
    doc03 = docs["03_parallel_gather.json"]
    root03 = doc03[0]["Plan"]
    if root03.get("Node Type") != "Append":
        fail("03 root must be Append")
    if abs(root03.get("Shared I/O Read Time", 0.0) - 30.0) > 1e-9:
        fail("03 root must have Shared I/O Read Time == 30.0")
    exec03 = doc03[0].get("Execution Time", 0.0)
    if not (10.0 <= exec03 <= 25.0):
        fail(f"03 Execution Time {exec03} outside [10,25]")
    gather_nodes = [n for n in find_nodes(root03, "Gather")]
    gather_merges = [n for n in find_nodes(root03, "Gather Merge")]
    if not gather_nodes or not gather_merges:
        fail("03 must contain Gather and Gather Merge")
    for g in gather_nodes + gather_merges:
        if g.get("Workers Planned") != 2 or g.get("Workers Launched") != 2:
            fail("03 Gather/Gather Merge workers must be 2/2")
    gm = gather_merges[0]
    for n in iter_nodes(gm):
        for key in IO_ALL:
            if n.get(key, 0.0) != 0:
                fail(f"03 Gather Merge subtree must have zero {key}")
    pss03 = [n for n in find_nodes(gather_nodes[0], "Parallel Seq Scan")]
    if not pss03:
        fail("03 Gather branch missing Parallel Seq Scan")
    p = pss03[0]
    if p.get("Actual Loops") != 3:
        fail("03 Parallel Seq Scan Actual Loops must be 3")
    ws = p.get("Workers", [])
    if len(ws) != 2 or any(w.get("Actual Loops") != 1 for w in ws):
        fail("03 Parallel Seq Scan must have 2 workers with Actual Loops 1")
    if abs(p.get("Shared I/O Read Time", 0.0) - 30.0) > 1e-9:
        fail("03 Parallel Seq Scan Shared I/O Read Time must be 30.0")

    # 04 parallel edge cases invariants
    doc04 = docs["04_parallel_edge_cases.json"]
    root04 = doc04[0]["Plan"]
    if root04.get("Node Type") != "Append":
        fail("04 root must be Append")
    g04 = find_nodes(root04, "Gather")
    if not any(g.get("Workers Planned") == 4 and g.get("Workers Launched") == 0 for g in g04):
        fail("04 missing starved Gather")
    off_g = None
    for g in g04:
        for n in iter_nodes(g):
            if n.get("Node Type") == "Nested Loop" and n.get("Actual Loops") == 200:
                off_g = g
                ws = n.get("Workers", [])
                if len(ws) != 2 or sum(w.get("Actual Loops", 0) for w in ws) != 200:
                    fail("04 parallel_leader_participation case workers mismatch")
    if off_g is None:
        fail("04 missing parallel_leader_participation=off case")
    if not any(g.get("Single Copy") is True for g in g04):
        fail("04 missing Single Copy Gather")

    # 05 nested loop + parallel NL invariants
    doc05 = docs["05_nested_loop_and_parallel_nl.json"]
    root05 = doc05[0]["Plan"]
    if root05.get("Node Type") != "Append" or doc05[0].get("Execution Time") != 250.0:
        fail("05 root must be Append with Execution Time 250.0")
    found = False
    for g in find_nodes(root05, "Gather"):
        for pss in find_nodes(g, "Parallel Seq Scan"):
            if pss.get("Actual Loops") != 3:
                continue
            ws = pss.get("Workers", [])
            if len(ws) != 2 or any(w.get("Actual Loops") != 1 for w in ws):
                continue
            sub = [c for c in pss.get("Plans", []) if c.get("Parent Relationship") == "SubPlan"]
            if not sub:
                continue
            sp = sub[0]
            if sp.get("Actual Loops") != 1:
                continue
            worker_cpu_pss = pss["Actual Total Time"] * pss["Actual Loops"]
            worker_cpu_sub = sp["Actual Total Time"] * sp["Actual Loops"]
            inclusive_pss = worker_cpu_pss / 3.0
            if not (inclusive_pss < worker_cpu_sub < worker_cpu_pss):
                fail("05 SubPlan inequality not satisfied")
            found = True
    if not found:
        fail("05 missing Parallel Seq Scan with direct SubPlan child and required timings")


    # 06 CTE / InitPlan / SubPlan / never-executed invariants
    doc06 = docs["06_cte_initplan_subplan.json"]
    root06 = doc06[0]["Plan"]
    cte_nodes = []
    cte_scans = []
    scalar_inits = []
    subplans = []
    never_nodes = []
    for n in iter_nodes(root06):
        sp_name = str(n.get("Subplan Name", ""))
        if n.get("Parent Relationship") == "InitPlan" and sp_name.startswith("CTE "):
            cte_nodes.append(n)
        if n.get("Node Type") == "CTE Scan":
            cte_scans.append(n)
        if n.get("Parent Relationship") == "InitPlan" and sp_name.startswith("InitPlan "):
            scalar_inits.append(n)
        if n.get("Parent Relationship") == "SubPlan":
            subplans.append(n)
        if n.get("Actual Loops") == 0:
            never_nodes.append(n)
    if not cte_nodes or not cte_scans or len(cte_scans) < 2:
        fail("06 missing CTE InitPlan or two CTE Scans")
    cte = cte_nodes[0]
    if cte.get("Node Type") != "Sort" or cte.get("Sort Space Type") != "Disk":
        fail("06 CTE must be a disk Sort")
    if cte.get("Temp Written Blocks") != 256 or cte.get("Shared Read Blocks") != 2000 or cte.get("Shared Hit Blocks") != 100:
        fail("06 CTE Sort buffer counters mismatch")
    if abs(cte.get("Shared I/O Read Time", 0) - 12.0) > 1e-9:
        fail("06 CTE Sort I/O timing mismatch")
    first_scan, second_scan = cte_scans[0], cte_scans[1]
    if first_scan.get("Actual Loops") != 1 or second_scan.get("Actual Loops") != 1:
        fail("06 CTE Scans must have Actual Loops 1")
    if first_scan.get("Temp Written Blocks") != 256 or second_scan.get("Temp Written Blocks") != 0:
        fail("06 CTE Scan temp written blocks mismatch")
    if first_scan.get("Shared Hit Blocks") != 120 or second_scan.get("Temp Read Blocks") != 256:
        fail("06 CTE Scan inclusive buffers mismatch")
    init_by_name = {str(n.get("Subplan Name", "")): n for n in scalar_inits}
    for key in ("InitPlan 1 (returns $0)", "InitPlan 2 (returns $1)", "InitPlan 3 (returns $2)", "InitPlan 4 (returns $3)"):
        if key not in init_by_name:
            fail(f"06 missing {key}")
    # evaluate parent relationships by traversing parent->children
    def parent_of(plan, target):
        for ch in plan.get("Plans", []) or []:
            if ch is target:
                return plan
            got = parent_of(ch, target)
            if got is not None:
                return got
        return None
    in1 = init_by_name["InitPlan 1 (returns $0)"]
    par1 = parent_of(root06, in1)
    if par1 is None:
        fail("06 InitPlan 1 missing parent")
    desc_filters = []
    for n in iter_nodes(par1):
        if n is par1 or n is in1:
            continue
        if n.get("Parent Relationship") == "InitPlan":
            continue
        if "$0" in str(n.get("Filter", "")):
            desc_filters.append(n)
    if not desc_filters:
        fail("06 InitPlan 1 $0 must be referenced in a descendant Filter")
    in2 = init_by_name["InitPlan 2 (returns $1)"]
    par2 = parent_of(root06, in2)
    if par2 is None or "$1" not in str(par2.get("Filter", "")):
        fail("06 InitPlan 2 must be referenced by parent Filter")
    in3 = init_by_name["InitPlan 3 (returns $2)"]
    par3 = parent_of(root06, in3)
    if par3 is None or "Filter" in par3 or "Output" in par3:
        fail("06 InitPlan 3 parent must be a leaf without Output/Filter")
    in4 = init_by_name["InitPlan 4 (returns $3)"]
    par4 = parent_of(root06, in4)
    if par4 is None:
        fail("06 InitPlan 4 missing parent")
    par4_children = [c for c in par4.get("Plans", []) or [] if not (c.get("Parent Relationship") == "InitPlan")]
    if not par4_children or "$3" in json.dumps(par4_children):
        fail("06 InitPlan 4 must be unverified with non-InitPlan descendants")
    if not any(n.get("Subplan Name") == "SubPlan 1" and n.get("Actual Loops") == 250 for n in subplans):
        fail("06 missing correlated SubPlan 1 with Actual Loops 250")
    sp = next(n for n in subplans if n.get("Subplan Name") == "SubPlan 1")
    exec06 = doc06[0]["Execution Time"]
    if sp["Actual Total Time"] * sp["Actual Loops"] / exec06 < 0.10:
        fail("06 correlated SubPlan must cover >=10% inclusive time")
    if not any(n.get("Actual Loops") == 0 and n.get("Actual Rows") == 0 and n.get("Plan Rows") == 50000 for n in never_nodes):
        fail("06 missing never-executed branch")

    # 09 / 09b invariants
    doc09 = docs["09_pg17_pg18_features.json"][0]
    for key in ("Planning", "Serialization", "JIT", "Triggers", "Settings", "WAL Records", "WAL FPI", "WAL Bytes", "Query Identifier"):
        if key not in doc09:
            fail(f"09 missing {key}")
    if "Memory" not in doc09.get("Planning", {}):
        fail("09 Planning.Memory missing")
    frac = [n for n in iter_nodes(doc09["Plan"]) if n.get("Actual Rows") == 12.75 and n.get("Actual Loops") == 4]
    if not frac:
        fail("09 missing fractional Actual Rows with loops 4")
    if "Shared I/O Read Time" not in json.dumps(doc09["Plan"]):
        fail("09 missing Shared I/O Read Time")
    doc09b = docs["09b_pg15_legacy_io.json"][0]
    txt09b = json.dumps(doc09b)
    if "I/O Read Time" not in txt09b:
        fail("09b missing I/O Read Time")
    if "Shared I/O Read Time" in txt09b:
        fail("09b must not contain Shared I/O Read Time")

    # 07 and generator determinism
    p07 = FIX / "07_partitions_250_nodes.json"
    d07 = docs["07_partitions_250_nodes.json"]
    if count_nodes(d07[0]["Plan"]) != 250:
        fail("07 must contain exactly 250 nodes")
    generated_07 = gen("--nodes", "250", "--partitions")
    if generated_07 != p07.read_bytes():
        fail("07_partitions_250_nodes.json differs from gen_stress_plan.py output")
    for n in (500, 2000, 20001):
        d = json.loads(gen("--nodes", str(n)))
        if count_nodes(d[0]["Plan"]) != n:
            fail(f"generator --nodes {n} produced wrong node count")
    for depth, want_nodes, want_depth in ((128, 128, 127), (129, 129, 128)):
        d = json.loads(gen("--depth", str(depth)))
        root = d[0]["Plan"]
        if count_nodes(root) != want_nodes or max_depth(root) != want_depth:
            fail(f"generator --depth {depth} mismatch: nodes={count_nodes(root)} depth={max_depth(root)}")
    a500 = gen("--nodes", "500", "--variant", "a")
    b500 = gen("--nodes", "500", "--variant", "b")
    if a500 == b500:
        fail("generator --variant a and b produced identical plans")

    print("PASS validate_fixtures: 25 JSON + 2 TXT, cumulative buffers/IO, 03/04/05/06/09 invariants, generator determinism")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        sys.stderr.write(f"FAIL validate_fixtures: {exc}\n")
        sys.exit(1)
