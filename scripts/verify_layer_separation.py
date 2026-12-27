#!/usr/bin/env python3
"""Layer-separation cross-check — scans the published split build (`site/<layer>/**`) end to end.

Checks:
  1. odbl/**: after gunzip, zero occurrences of the Seoul KOGL seeds (`pub:seoul-ssm:`, `pub:seoul-oa22586:`)
  2. public-seoul/**: zero `osm:` refs anywhere
  3. no facility id appears in both layers (and no id/ref prefix crosses layers)
  4. every pack's SHA-256, size, JSON, item count and coordinates are valid
  5. nearest-facility and grid-boundary parity against the working merged layer
     (data/layers/<layer>/facilities.jsonl.gz — only when that local working file exists)
  6. layer manifests carry separate layer / dataset / license / attribution fields

Usage: python3 scripts/verify_layer_separation.py [--dist site] [--report reports/layer_separation_verification.json]
Exit code 0 when there are zero failures, 1 otherwise.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from toiletnav import config, coord_gate, layers  # noqa: E402
from toiletnav.geo import haversine_m, valid_latlon  # noqa: E402
from toiletnav.verify import PackClient, brute_force, load_merged_by_region  # noqa: E402

KST = timezone(timedelta(hours=9))

EXPECTED = {
    layers.LAYER_ODBL: {"layer": "odbl", "dataset": "toilet-nav", "license": "ODbL-1.0"},
    layers.LAYER_PUBLIC_SEOUL: {"layer": "public-seoul", "dataset": "toilet-nav-seoul", "license": "KOGL-1.0-Attribution"},
}

NEAREST = {
    layers.LAYER_ODBL: [
        ("부산역", "kr", 35.1152, 129.0422),
        ("서면역", "kr", 35.1578, 129.0594),
        ("해운대역", "kr", 35.1631, 129.1636),
        ("tokyo", "jp", 35.6812, 139.7671),
        ("paris", "fr", 48.8566, 2.3522),
        ("newyork", "us", 40.7128, -74.0060),
        ("sydney", "au", -33.8688, 151.2093),
    ],
    layers.LAYER_PUBLIC_SEOUL: [
        ("광화문", "kr", 37.5759, 126.9769),
        ("서울역", "kr", 37.5547, 126.9707),
        ("강남역", "kr", 37.4979, 127.0276),
    ],
}

BOUNDARY = {
    layers.LAYER_ODBL: {
        "region": "kr",
        "path": (35.1700, 129.0700, 0.0100),
        "lat_lines": (35.15, 35.16, 35.17, 35.18, 35.19, 35.20),
        "lon_lines": (129.05, 129.06, 129.07, 129.08, 129.09, 129.10, 129.11, 129.12, 129.13, 129.14),
        "corners": ((35.16, 129.06), (35.18, 129.08), (35.16, 129.10)),
    },
    layers.LAYER_PUBLIC_SEOUL: {
        "region": "kr",
        "path": (37.5500, 126.9500, 0.0100),
        "lat_lines": (37.52, 37.53, 37.54, 37.55, 37.56, 37.57, 37.58),
        "lon_lines": (126.94, 126.95, 126.96, 126.97, 126.98, 126.99, 127.00, 127.01, 127.02, 127.03),
        "corners": ((37.54, 126.96), (37.56, 126.98), (37.58, 127.00)),
    },
}


def scan_layer_tree(dist_root: Path, layer: str) -> dict:
    """dist/<layer>/** 의 모든 파일을(gzip 은 해제해) 금지 토큰 검사."""
    files = 0
    gz_files = 0
    raw_bytes = 0
    text_bytes = 0
    total = {}
    offending = []
    for p in sorted(dist_root.rglob("*")):
        if not p.is_file():
            continue
        files += 1
        blob = p.read_bytes()
        raw_bytes += len(blob)
        if p.suffix == ".gz":
            gz_files += 1
            try:
                text = gzip.decompress(blob).decode("utf-8", errors="replace")
            except Exception as exc:  # noqa: BLE001
                offending.append({"file": str(p.relative_to(dist_root)), "error": f"gzip: {exc}"})
                continue
        else:
            text = blob.decode("utf-8", errors="replace")
        text_bytes += len(text.encode("utf-8"))
        counts = layers.check_text(layer, text)
        for k, n in counts.items():
            total[k] = total.get(k, 0) + n
            offending.append({"file": str(p.relative_to(dist_root)), "token": k, "count": n})
    return {
        "files": files, "gz_files": gz_files, "raw_bytes": raw_bytes, "decompressed_bytes": text_bytes,
        "hits": total, "hit_total": sum(total.values()), "offending_files": offending[:20],
        "offending_count": len(offending),
    }


def check_manifest(dist_root: Path, layer: str) -> dict:
    path = dist_root / "manifest.json"
    res = {"ok": True, "checks": {}}
    if not path.exists():
        return {"ok": False, "error": "manifest.json missing"}
    m = json.loads(path.read_text(encoding="utf-8"))
    exp = EXPECTED[layer]
    for k, v in exp.items():
        ok = m.get(k) == v
        res["checks"][k] = {"expected": v, "actual": m.get(k), "ok": ok}
        res["ok"] &= ok
    attr = m.get("attribution")
    ok_attr = isinstance(attr, dict) and len(attr) >= 2 and all(isinstance(x, str) and x for x in attr.values())
    res["checks"]["attribution"] = {"ok": ok_attr, "keys": list(attr.keys()) if isinstance(attr, dict) else None}
    res["ok"] &= ok_attr
    # manifest.json.gz 이 같은 바이트인지
    gz_path = dist_root / "manifest.json.gz"
    same = gz_path.exists() and gzip.decompress(gz_path.read_bytes()) == path.read_bytes()
    res["checks"]["manifest_gz_matches"] = {"ok": same}
    res["ok"] &= same
    # 레이어 금지 토큰이 manifest 본문에 없는지
    hits = layers.check_text(layer, path.read_text(encoding="utf-8"))
    res["checks"]["no_forbidden_tokens"] = {"ok": not hits, "hits": hits}
    res["ok"] &= not hits
    res["version"] = m.get("version")
    res["stats"] = m.get("stats")
    res["attribution_keys"] = list(attr.keys()) if isinstance(attr, dict) else None
    return res


def check_packs(dist_root: Path, layer: str) -> dict:
    """팩 무결성·item 수집·id 검사. 모든 팩을 gzip 해제해 JSON 파싱."""
    manifest = json.loads((dist_root / "manifest.json").read_text(encoding="utf-8"))
    problems: list[str] = []
    ids: set[str] = set()
    dup: set[str] = set()
    n_packs = 0
    n_items = 0
    n_bytes = 0
    n_regions = 0
    forbidden_id = 0
    coord_gate_violations = 0
    coord_gate_examples: list[dict] = []
    index_by_region: dict[str, dict] = {}
    for region, rm in manifest["regions"].items():
        n_regions += 1
        idx_path = dist_root / rm["index"]
        if not idx_path.exists():
            problems.append(f"{region}: index missing")
            continue
        idx = json.loads(idx_path.read_text(encoding="utf-8"))
        index_by_region[region] = idx
        if idx.get("data_version") != rm["data_version"]:
            problems.append(f"{region}: index data_version != manifest")
        if idx.get("count") != rm["items"]:
            problems.append(f"{region}: index count {idx.get('count')} != manifest {rm['items']}")
        region_items = 0
        for p in idx["packs"]:
            n_packs += 1
            path = dist_root / "regions" / region / p["f"]
            if not path.exists():
                problems.append(f"{region}/{p['f']}: missing")
                continue
            blob = path.read_bytes()
            n_bytes += len(blob)
            if len(blob) != p["b"]:
                problems.append(f"{region}/{p['f']}: size {len(blob)} != {p['b']}")
            sha = hashlib.sha256(blob).hexdigest()[:12]
            if sha != p["f"].split(".")[1]:
                problems.append(f"{region}/{p['f']}: sha {sha} mismatch")
            try:
                d = json.loads(gzip.decompress(blob))
            except Exception as exc:  # noqa: BLE001
                problems.append(f"{region}/{p['f']}: gzip/json {exc}")
                continue
            if d.get("p") != p["p"]:
                problems.append(f"{region}/{p['p']}: pack id mismatch")
            if d.get("v") != rm["data_version"]:
                problems.append(f"{region}/{p['p']}: pack v {d.get('v')} != {rm['data_version']}")
            items = d.get("items") or []
            if len(items) != p["n"]:
                problems.append(f"{region}/{p['p']}: item count {len(items)} != {p['n']}")
            region_items += len(items)
            n_items += len(items)
            for row in items:
                if len(row) != 13:
                    problems.append(f"{region}/{p['p']}: row len {len(row)}")
                    continue
                if not valid_latlon(row[1], row[2]):
                    problems.append(f"{region}/{p['p']}: bad latlon {row[0]}")
                iid = row[0]
                if iid in ids:
                    dup.add(iid)
                ids.add(iid)
                if layers.record_violations(layer, {"id": iid, "source_refs": row[10] or []}):
                    forbidden_id += 1
                # coordinate / timezone gate: Korean public source prefixes must sit in their box & Asia/Seoul
                reasons = coord_gate.check_record({"id": iid, "lat": row[1], "lon": row[2],
                                                    "timezone": row[6], "source_refs": row[10] or []})
                if reasons:
                    coord_gate_violations += 1
                    if len(coord_gate_examples) < 10:
                        coord_gate_examples.append({"id": iid, "reasons": reasons})
        if region_items != rm["items"]:
            problems.append(f"{region}: items {region_items} != manifest {rm['items']}")
    if dup:
        problems.append(f"duplicate ids within layer: {len(dup)} e.g. {sorted(dup)[:5]}")
    if forbidden_id:
        problems.append(f"forbidden ref/id tokens in items: {forbidden_id}")
    if coord_gate_violations:
        problems.append(f"coordinate/timezone gate violations: {coord_gate_violations}")
    bbox_issues = coord_gate.check_region_bboxes(index_by_region)
    if bbox_issues:
        problems.append(f"region bbox area cap exceeded: {[x['region'] for x in bbox_issues]}")
    return {
        "ok": not problems, "problems": problems[:30], "problem_count": len(problems),
        "regions": n_regions, "packs": n_packs, "items": n_items, "bytes": n_bytes, "ids": ids,
        "coord_gate": {"violations": coord_gate_violations, "examples": coord_gate_examples,
                       "bbox_cap_issues": bbox_issues},
    }


def check_layer_records(layer: str, facilities_path: Path) -> dict:
    """레이어 병합 파일(data/layers/<layer>/facilities.jsonl.gz)의 refs/id 교차 혼입 점검."""
    n = 0
    bad = 0
    examples = []
    moe_refs = 0
    with gzip.open(facilities_path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            n += 1
            v = layers.record_violations(layer, rec)
            if v:
                bad += 1
                if len(examples) < 5:
                    examples.append({"id": rec.get("id"), "violations": v})
            if any(str(r).startswith("moe:") for r in (rec.get("source_refs") or [])):
                moe_refs += 1
    return {"ok": bad == 0, "records": n, "violations": bad, "examples": examples, "records_with_moe_refs": moe_refs}


def check_nearest(dist_root: Path, layer: str, facilities_path: Path) -> dict:
    client = PackClient(dist_root)
    out = []
    ok_all = True
    by_region: dict[str, list] = {}
    for name, reg, lat, lon in NEAREST[layer]:
        if reg not in by_region:
            by_region[reg] = load_merged_by_region(facilities_path, {reg}).get(reg, [])
        got = client.nearest(reg, lat, lon, k=5)
        exp = brute_force(by_region[reg], lat, lon, k=5)
        same = [r[0] for r in got] == [r[0] for r in exp]
        ok_all &= same
        out.append({
            "sample": name, "region": reg, "lat": lat, "lon": lon, "match_bruteforce": same,
            "top1": ({"id": got[0][1][0], "name": got[0][1][3], "distance_m": round(got[0][0], 1)} if got else None),
            "top5_ids": [r[1][0] for r in got],
        })
    return {"ok": ok_all, "samples": out}


def check_boundary(dist_root: Path, layer: str, facilities_path: Path) -> dict:
    client = PackClient(dist_root)
    cfg = BOUNDARY[layer]
    reg = cfg["region"]
    rows = load_merged_by_region(facilities_path, {reg}).get(reg, [])
    mismatch = 0
    details = []
    n_path = 0
    n_grid = 0

    def cmp(lat, lon):
        got = client.nearest(reg, lat, lon, k=5)
        exp = brute_force(rows, lat, lon, k=5)
        return [r[0] for r in got] == [r[0] for r in exp]

    lat0, lon0, span = cfg["path"]
    for i in range(151):
        lat = lat0 + span * i / 150
        lon = lon0 + span * i / 150
        n_path += 1
        if not cmp(lat, lon):
            mismatch += 1
            if len(details) < 5:
                details.append({"lat": lat, "lon": lon})
    for la in cfg["lat_lines"]:
        for lo in cfg["lon_lines"]:
            n_grid += 1
            if not cmp(la, lo):
                mismatch += 1
                if len(details) < 5:
                    details.append({"lat": la, "lon": lo})
    for la, lo in cfg["corners"]:
        n_grid += 1
        if not cmp(la, lo):
            mismatch += 1
    return {"ok": mismatch == 0, "path_points": n_path, "gridline_points": n_grid, "mismatch": mismatch,
            "details": details}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", default=str(ROOT / "site"), help="published site root (default: toilet-nav/site)")
    ap.add_argument("--report", default=str(config.REPORTS / "layer_separation_verification.json"))
    args = ap.parse_args(argv)

    t0 = time.time()
    dist = Path(args.dist)
    failures: list[str] = []
    try:
        dist_label = str(dist.resolve().relative_to(ROOT))
    except ValueError:
        dist_label = str(dist)
    report: dict = {"generated_at": datetime.now(KST).isoformat(timespec="seconds"), "dist": dist_label, "layers": {}}
    ids_by_layer: dict[str, set[str]] = {}

    for layer in layers.LAYERS:
        root = dist / layer
        entry: dict = {"dist_root": f"{dist_label}/{layer}"}
        if not root.exists():
            failures.append(f"{layer}: dist root missing ({root})")
            entry["ok"] = False
            report["layers"][layer] = entry
            continue
        scan = scan_layer_tree(root, layer)
        entry["tree_scan"] = {k: v for k, v in scan.items() if k != "offending_files"}
        entry["tree_scan"]["offending_files"] = scan["offending_files"]
        if scan["hit_total"] != 0:
            failures.append(f"{layer}: forbidden token hits {scan['hits']} in {scan['offending_count']} files")
        man = check_manifest(root, layer)
        entry["manifest"] = man
        if not man["ok"]:
            failures.append(f"{layer}: manifest check failed")
        packs = check_packs(root, layer)
        ids_by_layer[layer] = packs.pop("ids")
        entry["packs"] = packs
        if not packs["ok"]:
            failures.append(f"{layer}: pack problems {packs['problem_count']}")
        fac = layers.layer_dir(layer) / "facilities.jsonl.gz"
        if fac.exists():
            recs = check_layer_records(layer, fac)
            entry["layer_records"] = recs
            if not recs["ok"]:
                failures.append(f"{layer}: layer record violations {recs['violations']}")
            near = check_nearest(root, layer, fac)
            entry["nearest"] = near
            if not near["ok"]:
                failures.append(f"{layer}: nearest mismatch")
            bnd = check_boundary(root, layer, fac)
            entry["boundary"] = bnd
            if not bnd["ok"]:
                failures.append(f"{layer}: boundary mismatch {bnd['mismatch']}")
        else:
            # The working merged layer (data/layers/**) is a local build input, not published.
            # CI runs without it: tree scan, manifest, pack integrity and cross-layer id checks still apply.
            entry["layer_records"] = {"skipped": f"working layer not present: data/layers/{layer}/facilities.jsonl.gz"}
        entry["ok"] = not any(f.startswith(layer + ":") for f in failures)
        report["layers"][layer] = entry
        print(f"[layer-sep] {layer}: files={scan['files']} gz={scan['gz_files']} forbidden_hits={scan['hit_total']} "
              f"items={packs['items']} packs={packs['packs']} problems={packs['problem_count']} "
              f"nearest_ok={entry.get('nearest', {}).get('ok')} boundary_mismatch={entry.get('boundary', {}).get('mismatch')}",
              flush=True)

    # 레이어 간 id 교집합
    a = ids_by_layer.get(layers.LAYER_ODBL, set())
    b = ids_by_layer.get(layers.LAYER_PUBLIC_SEOUL, set())
    inter = a & b
    report["cross_layer"] = {"odbl_ids": len(a), "public_seoul_ids": len(b), "id_intersection": len(inter),
                             "intersection_sample": sorted(inter)[:10]}
    if inter:
        failures.append(f"id intersection between layers: {len(inter)}")
    print(f"[layer-sep] id intersection={len(inter)} (odbl={len(a)}, public-seoul={len(b)})", flush=True)

    report["failures"] = failures
    report["elapsed_s"] = round(time.time() - t0, 1)
    report["ok"] = not failures
    rp = Path(args.report)
    rp.parent.mkdir(parents=True, exist_ok=True)
    rp.write_text(json.dumps(report, ensure_ascii=False, indent=1, default=list), encoding="utf-8")
    print(json.dumps({"ok": report["ok"], "failures": failures, "elapsed_s": report["elapsed_s"]}, ensure_ascii=False))
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
