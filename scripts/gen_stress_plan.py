#!/usr/bin/env python3
"""Deterministic synthetic PostgreSQL EXPLAIN JSON stress-plan generator."""

import argparse
import json
import sys

BUF_KEYS = (
    "Shared Hit Blocks",
    "Shared Read Blocks",
    "Shared Dirtied Blocks",
    "Shared Written Blocks",
    "Local Hit Blocks",
    "Local Read Blocks",
    "Local Dirtied Blocks",
    "Local Written Blocks",
    "Temp Read Blocks",
    "Temp Written Blocks",
)


def empty_buffers():
    return {k: 0 for k in BUF_KEYS}


def add_buffers(dst, src):
    for k in BUF_KEYS:
        dst[k] = dst.get(k, 0) + src.get(k, 0)


def base_node(node_type, *, parent_rel=None, relation=None, alias=None, index_name=None, index_cond=None, filter_expr=None, actual_rows=1000.0, plan_rows=1000.0, actual_total=0.1, loops=1, buffers=None, extra=None):
    n = {
        "Node Type": node_type,
        "Parallel Aware": False,
        "Async Capable": False,
        "Startup Cost": 0.0,
        "Total Cost": 100.0,
        "Plan Rows": plan_rows,
        "Plan Width": 32,
        "Actual Startup Time": 0.01,
        "Actual Total Time": actual_total,
        "Actual Rows": actual_rows,
        "Actual Loops": loops,
    }
    if parent_rel is not None:
        n["Parent Relationship"] = parent_rel
    if relation is not None:
        n["Relation Name"] = relation
        n["Schema"] = "public"
        n["Alias"] = alias if alias is not None else relation
    if index_name is not None:
        n["Index Name"] = index_name
    if index_cond is not None:
        n["Index Cond"] = index_cond
    if filter_expr is not None:
        n["Filter"] = filter_expr
        n["Rows Removed by Filter"] = 0
    b = empty_buffers()
    if buffers:
        b.update(buffers)
    n.update(b)
    if extra:
        n.update(extra)
    return n


def make_leaf(name, idx, variant, mutated=False, with_index=False, partitions=False):
    rel = name
    alias = name
    hit = 100 + (idx % 13)
    read = 10 + (idx % 7)
    total = 0.1 + ((idx % 17) * 0.01)
    if with_index:
        n = base_node(
            "Index Scan",
            relation=rel,
            alias=alias,
            index_name=f"{rel}_pkey",
            index_cond=f"(id = {(idx % 97) + 1})",
            actual_rows=50.0,
            plan_rows=50.0,
            actual_total=total * 0.4,
            buffers={"Shared Hit Blocks": max(1, hit // 4), "Shared Read Blocks": max(1, read // 4)},
            extra={"Parent Relationship": "Member"} if partitions else {"Parent Relationship": "Member"},
        )
    else:
        n = base_node(
            "Seq Scan",
            relation=rel,
            alias=alias,
            filter_expr=f"(status = 'ok'::text)",
            actual_rows=1000.0,
            plan_rows=1100.0,
            actual_total=total,
            buffers={"Shared Hit Blocks": hit, "Shared Read Blocks": read},
            extra={"Rows Removed by Filter": 100},
        )
        n["Parent Relationship"] = "Member"
    if mutated and not with_index:
        n["Rows Removed by Filter"] = 500
        n["Shared Hit Blocks"] = n["Shared Hit Blocks"] + 7
        n["Shared Read Blocks"] = n["Shared Read Blocks"] + 3
        n["Actual Total Time"] = round(total * 1.9, 6)
    return n


def make_sort_wrapper(child, idx):
    b = empty_buffers()
    add_buffers(b, child)
    b["Temp Written Blocks"] = 512
    b["Temp Read Blocks"] = 512
    n = base_node(
        "Sort",
        actual_rows=child["Actual Rows"],
        plan_rows=child["Plan Rows"],
        actual_total=round(child["Actual Total Time"] + 5.0, 6),
        buffers=b,
        extra={
            "Parent Relationship": "Member",
            "Sort Key": ["id"],
            "Sort Method": "external merge",
            "Sort Space Type": "Disk",
            "Sort Space Used": 8192,
        },
    )
    child["Parent Relationship"] = "Outer"
    n["Plans"] = [child]
    return n


def build_nodes_plan(total_nodes, partitions, variant, table_prefix="events"):
    if total_nodes < 2:
        raise ValueError("--nodes must be at least 2")
    budget = total_nodes - 2
    leaves = []
    if variant == "b":
        wrappers = max(1, budget // 18) if budget >= 2 else 0
        if wrappers * 2 > budget:
            wrappers = budget // 2
        plain_count = budget - wrappers * 2
        branch_idx = 0
        for w in range(wrappers):
            idx = branch_idx
            branch_idx += 1
            rel = f"events_2025_{(idx + 1):02d}" if partitions else f"{table_prefix}_{idx + 1:05d}"
            scan = make_leaf(rel, idx, variant, mutated=(idx % 6 == 0), with_index=False)
            leaves.append(make_sort_wrapper(scan, idx))
        for j in range(plain_count):
            idx = branch_idx
            branch_idx += 1
            rel = f"events_2025_{(idx + 1):02d}" if partitions else f"{table_prefix}_{idx + 1:05d}"
            with_index = idx % 12 == 0
            leaves.append(make_leaf(rel, idx, variant, mutated=(idx % 6 == 0), with_index=with_index))
    else:
        for idx in range(budget):
            rel = f"events_2025_{(idx + 1):02d}" if partitions else f"{table_prefix}_{idx + 1:05d}"
            leaves.append(make_leaf(rel, idx, variant))

    append_b = empty_buffers()
    child_time = 0.0
    for lf in leaves:
        add_buffers(append_b, lf)
        child_time += lf["Actual Total Time"]
    append_extra = {
        "Parent Relationship": "Outer",
        "Subplans Removed": 12,
    } if partitions else {"Parent Relationship": "Outer"}
    append = base_node(
        "Append",
        actual_rows=sum(lf["Actual Rows"] for lf in leaves),
        plan_rows=sum(lf["Plan Rows"] for lf in leaves),
        actual_total=round(child_time + 0.5, 6),
        buffers=append_b,
        extra=append_extra,
    )
    append["Plans"] = leaves

    agg = base_node(
        "Aggregate",
        actual_rows=1.0,
        plan_rows=1.0,
        actual_total=round(child_time + 1.0, 6),
        buffers=append_b,
        extra={
            "Strategy": "Plain",
            "Partial Mode": "Simple",
            "Output": ["count(*)"],
            "Plans": [append],
        },
    )
    execution = round(child_time + 2.0, 6)
    plan = {"Plan": agg, "Planning Time": 0.5, "Execution Time": execution}
    return [plan]


def build_depth_plan(depth):
    if depth < 1:
        raise ValueError("--depth must be at least 1")
    child = None
    for level in range(depth - 1, -1, -1):
        node_type = "Result" if level == 0 else "Subquery Scan"
        b = {"Shared Hit Blocks": 10, "Shared Read Blocks": 2}
        n = base_node(
            node_type,
            actual_rows=1.0,
            plan_rows=1.0,
            actual_total=round(float(depth - level) * 1.5, 6),
            buffers=b,
            extra={"Parent Relationship": "Outer"} if level > 0 else {},
        )
        if child is not None:
            add_buffers(n, child)  # child is cumulative
            n["Shared Hit Blocks"] = child["Shared Hit Blocks"] + 10
            n["Shared Read Blocks"] = child["Shared Read Blocks"] + 2
            n["Actual Total Time"] = round(child["Actual Total Time"] + 1.5, 6)
            n["Plans"] = [child]
        child = n
    plan = {"Plan": child, "Planning Time": 0.1, "Execution Time": round(float(depth) * 1.5 + 1.0, 6)}
    return [plan]


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--nodes", type=int)
    p.add_argument("--depth", type=int)
    p.add_argument("--partitions", action="store_true")
    p.add_argument("--variant", choices=("a", "b"), default="a")
    p.add_argument("--out", default="-")
    args = p.parse_args(argv)
    if args.depth is not None and args.nodes is not None:
        p.error("use either --nodes or --depth")
    if args.depth is not None:
        doc = build_depth_plan(args.depth)
    else:
        nodes = args.nodes if args.nodes is not None else 250
        doc = build_nodes_plan(nodes, args.partitions, args.variant)
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
    if args.out in (None, "", "-"):
        sys.stdout.write(text)
    else:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)


if __name__ == "__main__":
    main()
