"""검증: 최근접 검색·격자 경계·팩 무결성·좌표 유효성·중복 제거 전후·opening_hours 테스트.

결과: reports/validation_report.json + reports/validation_report.md
"""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import os
import random
import subprocess
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config, layers  # noqa: E402
from toiletnav.geo import bearing_deg, cardinal8, cell_key, haversine_m, valid_latlon  # noqa: E402
from toiletnav.opening_hours import evaluate  # noqa: E402

KST = timezone(timedelta(hours=9))


# --------------------------------------------------------------------------- pack client
class PackClient:
    def __init__(self, dist: Path, version: str | None = None):
        self.dist = dist
        m = json.loads((dist / "manifest.json").read_text(encoding="utf-8"))
        self.manifest = m
        self.version = version or m["version"]
        if version and version != m["version"]:
            self.manifest = json.loads((dist / "versions" / version / "manifest.json").read_text(encoding="utf-8"))
        self.indexes: dict[str, dict] = {}
        self._pack_cache: dict[str, list] = {}
        self.pack_loads = 0

    def index(self, region: str) -> dict:
        if region not in self.indexes:
            self.indexes[region] = json.loads((self.dist / "regions" / region / "index.json").read_text(encoding="utf-8"))
        return self.indexes[region]

    def load_pack(self, region: str, pack: dict) -> list:
        key = region + "/" + pack["f"]
        if key not in self._pack_cache:
            path = self.dist / "regions" / region / pack["f"]
            d = json.loads(gzip.open(path, "rb").read())
            self._pack_cache[key] = d["items"]
            self.pack_loads += 1
        return self._pack_cache[key]

    @staticmethod
    def _bbox_dist(lat: float, lon: float, bb: list[float]) -> float:
        clat = min(max(lat, bb[0]), bb[2])
        clon = min(max(lon, bb[1]), bb[3])
        return haversine_m(lat, lon, clat, clon)

    def nearest(self, region: str, lat: float, lon: float, k: int = 5, max_packs: int = 200):
        idx = self.index(region)
        packs = sorted(idx["packs"], key=lambda p: self._bbox_dist(lat, lon, p["bb"]))
        best: list[tuple[float, list]] = []
        for p in packs[:max_packs]:
            if len(best) >= k and self._bbox_dist(lat, lon, p["bb"]) > best[k - 1][0]:
                break
            for row in self.load_pack(region, p):
                d = haversine_m(lat, lon, row[1], row[2])
                if len(best) < k or d < best[-1][0]:
                    best.append((d, row))
                    best.sort(key=lambda x: x[0])
                    if len(best) > k:
                        best.pop()
        return best


def brute_force(items: list, lat: float, lon: float, k: int = 5):
    ds = []
    for row in items:
        d = haversine_m(lat, lon, row[1], row[2])
        if len(ds) < k or d < ds[-1][0]:
            ds.append((d, row))
            ds.sort(key=lambda x: x[0])
            if len(ds) > k:
                ds.pop()
    return ds


def load_merged_by_region(path: Path, regions: set[str] | None = None) -> dict[str, list]:
    out: dict[str, list] = defaultdict(list)
    cols = None
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            it = json.loads(line)
            r = it.get("region")
            if regions is not None and r not in regions:
                continue
            out[r].append([it.get(c) for c in
                           ["id", "lat", "lon", "name", "access", "opening_hours", "timezone", "fee",
                            "wheelchair", "changing_table", "source_refs", "source_updated_at", "location_confidence"]])
    return out


def main(argv=None) -> int:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--layer", choices=list(layers.LAYERS), default=None,
                    help="라이선스 레이어 검증(odbl / public-seoul). 생략 시 기존 혼합 dist 검증(레거시)")
    ap.add_argument("--dist-dir", default=None, help="검증할 배포 루트(기본 dist 또는 dist/<layer>)")
    ap.add_argument("--merged", default=None, help="검증 기준 병합 파일(기본 data/merged 또는 data/layers/<layer>/facilities.jsonl.gz)")
    ap.add_argument("--report", default=None, help="검증 리포트 경로")
    args = ap.parse_args(argv)

    layer = args.layer
    dist_dir = Path(args.dist_dir) if args.dist_dir else (layers.layer_dist_dir(layer) if layer else config.DIST)
    merged_path = Path(args.merged) if args.merged else (
        layers.layer_dir(layer) / "facilities.jsonl.gz" if layer else config.MERGED / "facilities.jsonl.gz")
    report_path = Path(args.report) if args.report else (
        config.REPORTS / f"validation_report_{layer}.json" if layer else config.REPORTS / "validation_report.json")
    merge_report_path = config.REPORTS / (f"merge_report_{layer}.json" if layer else "merge_report.json")

    t0 = time.time()
    report: dict = {"generated_at": datetime.now(KST).isoformat(timespec="seconds")}
    if layer:
        report["layer"] = layer
        report["dist_dir"] = str(dist_dir.relative_to(config.ROOT)) if str(dist_dir).startswith(str(config.ROOT)) else str(dist_dir)
        report["merged"] = str(merged_path.relative_to(config.ROOT)) if str(merged_path).startswith(str(config.ROOT)) else str(merged_path)
    client = PackClient(dist_dir)
    manifest = client.manifest
    report["version"] = manifest["version"]
    report["manifest_sha256"] = hashlib.sha256((dist_dir / "manifest.json").read_bytes()).hexdigest()
    failures: list[str] = []

    # ---------------------------------------------------------------- 1) 팩 무결성
    integrity = {"packs": 0, "bytes": 0, "items": 0, "regions": 0, "all_ids_unique": True,
                 "bad_hash": [], "bad_gzip_json": [], "bad_count": [], "bad_coord": [], "bad_version": [], "dup_ids": []}
    all_ids: set[str] = set()
    seen_twice: set[str] = set()
    for region, rm in manifest["regions"].items():
        integrity["regions"] += 1
        idx = client.index(region)
        if idx["data_version"] != rm["data_version"]:
            integrity["bad_version"].append(f"{region}: index {idx['data_version']} != manifest {rm['data_version']}")
        for p in idx["packs"]:
            integrity["packs"] += 1
            path = dist_dir / "regions" / region / p["f"]
            if not path.exists():
                integrity["bad_hash"].append(f"{region}/{p['f']} missing")
                failures.append(f"missing pack {region}/{p['f']}")
                continue
            blob = path.read_bytes()
            integrity["bytes"] += len(blob)
            sha = hashlib.sha256(blob).hexdigest()[:12]
            expect_sha = p["f"].split(".")[1]
            if sha != expect_sha or len(blob) != p["b"]:
                integrity["bad_hash"].append(f"{region}/{p['f']}")
            try:
                d = json.loads(gzip.decompress(blob))
            except Exception as exc:  # noqa: BLE001
                integrity["bad_gzip_json"].append(f"{region}/{p['f']}: {exc}")
                continue
            if d.get("p") != p["p"] or d.get("v") != rm["data_version"]:
                integrity["bad_version"].append(f"{region}/{p['p']} pack.v={d.get('v')} vs {rm['data_version']}")
            items = d.get("items", [])
            if len(items) != p["n"]:
                integrity["bad_count"].append(f"{region}/{p['p']} {len(items)} != {p['n']}")
            integrity["items"] += len(items)
            for row in items:
                if len(row) != 13:
                    integrity["bad_coord"].append(f"{region}/{p['p']} row len {len(row)}")
                    continue
                if not valid_latlon(row[1], row[2]):
                    integrity["bad_coord"].append(f"{region}/{p['p']} {row[0]} {row[1]},{row[2]}")
                iid = row[0]
                if iid in all_ids:
                    seen_twice.add(iid)
                all_ids.add(iid)
    if seen_twice:
        integrity["all_ids_unique"] = False
        integrity["dup_ids"] = list(seen_twice)[:20]
        failures.append(f"duplicate ids: {len(seen_twice)}")
    for k in ("bad_hash", "bad_gzip_json", "bad_count", "bad_coord"):
        if integrity[k]:
            failures.append(f"{k}: {len(integrity[k])}")
    if integrity["bad_version"]:
        failures.append(f"bad_version: {len(integrity['bad_version'])}")
    report["pack_integrity"] = {k: (v[:10] if isinstance(v, list) else v) for k, v in integrity.items()}
    report["pack_integrity"]["bytes_mb"] = round(integrity["bytes"] / 1e6, 2)
    print(f"[verify] integrity packs={integrity['packs']} items={integrity['items']} bytes={integrity['bytes']/1e6:.2f}MB "
          f"issues={sum(len(integrity[k]) for k in ('bad_hash','bad_gzip_json','bad_count','bad_coord','bad_version'))}", flush=True)

    # ---------------------------------------------------------------- 2) 버전 2개 보관 확인
    versions = sorted(p.name for p in (dist_dir / "versions").iterdir() if p.is_dir())
    ver_check = {"versions_present": versions, "keep_required": config.KEEP_VERSIONS}
    v1_manifest = None
    if len(versions) >= 2:
        v1 = versions[0]
        v1_manifest = json.loads((dist_dir / "versions" / v1 / "manifest.json").read_text(encoding="utf-8"))
        v2_manifest = json.loads((dist_dir / "versions" / versions[-1] / "manifest.json").read_text(encoding="utf-8"))
        ver_check["v1"] = v1
        ver_check["v2"] = versions[-1]
        ver_check["v1_kr_data_version"] = v1_manifest["regions"]["kr"]["data_version"]
        ver_check["v2_kr_data_version"] = v2_manifest["regions"]["kr"]["data_version"]
        ver_check["unchanged_regions_in_v2"] = sum(1 for r in v2_manifest["regions"].values() if r["unchanged_in_this_version"])
        ver_check["changed_regions_in_v2"] = [k for k, r in v2_manifest["regions"].items() if not r["unchanged_in_this_version"]]
        # v1 KR 팩 파일이 v2 빌드 후에도 남아 있는지(2버전 보관)
        v1_idx = json.loads((dist_dir / "versions" / v1 / "regions" / "kr" / "index.json").read_text(encoding="utf-8"))
        ver_check["v1_kr_packs_exist"] = all((dist_dir / "regions" / "kr" / p["f"]).exists() for p in v1_idx["packs"])
        ver_check["v1_kr_packs"] = len(v1_idx["packs"])
        v2_idx = json.loads((dist_dir / "versions" / versions[-1] / "regions" / "kr" / "index.json").read_text(encoding="utf-8"))
        ver_check["v2_kr_packs"] = len(v2_idx["packs"])
        if not ver_check["v1_kr_packs_exist"]:
            failures.append("v1 packs missing")
    report["versions"] = ver_check
    print(f"[verify] versions={versions} changed_in_v2={ver_check.get('changed_regions_in_v2')}", flush=True)

    # ---------------------------------------------------------------- 3) 유효 좌표만 (병합 원천 점검)
    coord_check = {"checked": 0, "invalid_merged": 0, "missing_timezone": 0, "missing_id": 0}
    coord_region = Counter()
    with gzip.open(merged_path, "rt", encoding="utf-8") as f:
        for line in f:
            it = json.loads(line)
            coord_check["checked"] += 1
            if not valid_latlon(it.get("lat"), it.get("lon")):
                coord_check["invalid_merged"] += 1
            if not it.get("timezone"):
                coord_check["missing_timezone"] += 1
            if not it.get("id"):
                coord_check["missing_id"] += 1
            coord_region[it.get("region")] += 1
    if coord_check["invalid_merged"]:
        failures.append(f"invalid coords in merged: {coord_check['invalid_merged']}")
    report["coordinate_validity"] = coord_check
    print(f"[verify] coord check merged={coord_check['checked']} invalid={coord_check['invalid_merged']} "
          f"missing_tz={coord_check['missing_timezone']}", flush=True)

    # ---------------------------------------------------------------- 4) 중복 제거 전후
    merge_rep = json.loads(merge_report_path.read_text(encoding="utf-8"))
    ms = merge_rep["stats"]
    report["dedupe"] = {
        "kr_before": ms["kr_before_dedupe"], "kr_after": ms["kr_after_dedupe"], "kr_removed": ms["kr_removed"],
        "removed_pct": round(100.0 * ms["kr_removed"] / ms["kr_before_dedupe"], 2),
        "merge_rules": {k: v for k, v in ms.items() if k.startswith("merge_")},
        "nomerge_reasons": {k: v for k, v in ms.items() if k.startswith("nomerge_")},
        "moe_rows": ms["moe_rows"], "moe_matched": ms["moe_matched"], "moe_held": ms["moe_held"],
        "merged_total": ms["merged_total"],
        "candidates_total": merge_rep["candidates_total"],
        "candidates_by_reason": merge_rep["candidates_by_reason"],
    }
    print(f"[verify] dedupe KR {ms['kr_before_dedupe']} -> {ms['kr_after_dedupe']} (-{ms['kr_removed']})", flush=True)

    # ---------------------------------------------------------------- 5) 최근접 검색 + 경계 이동
    kr_items = load_merged_by_region(merged_path, {"kr"})["kr"]
    if layer == layers.LAYER_PUBLIC_SEOUL:
        samples = [
            ("광화문", 37.5759, 126.9769),
            ("서울역", 37.5547, 126.9707),
            ("강남역", 37.4979, 127.0276),
        ]
        boundary_cfg = {
            "path": (37.5500, 126.9500, 0.0100),     # 서울 도심 (37.55,126.95) → (37.56,126.96)
            "lat_lines": (37.52, 37.53, 37.54, 37.55, 37.56, 37.57, 37.58),
            "lon_lines": (126.94, 126.95, 126.96, 126.97, 126.98, 126.99, 127.00, 127.01, 127.02, 127.03),
            "corners": ((37.54, 126.96), (37.56, 126.98), (37.58, 127.00)),
            "world_samples": [],
        }
    else:
        samples = [
            ("부산역", 35.1152, 129.0422),
            ("서면역", 35.1578, 129.0594),
            ("해운대역", 35.1631, 129.1636),
        ]
        boundary_cfg = {
            "path": (35.1700, 129.0700, 0.0100),     # 부산 도심 (35.17,129.07) → (35.18,129.08)
            "lat_lines": (35.15, 35.16, 35.17, 35.18, 35.19, 35.20),
            "lon_lines": (129.05, 129.06, 129.07, 129.08, 129.09, 129.10, 129.11, 129.12, 129.13, 129.14),
            "corners": ((35.16, 129.06), (35.18, 129.08), (35.16, 129.10)),
            "world_samples": [("tokyo", "jp", 35.6812, 139.7671), ("paris", "fr", 48.8566, 2.3522),
                              ("newyork", "us", 40.7128, -74.0060), ("sydney", "au", -33.8688, 151.2093)],
        }
    nearest_out = []
    for name, lat, lon in samples:
        got = client.nearest("kr", lat, lon, k=5)
        exp = brute_force(kr_items, lat, lon, k=5)
        same = [r[0] for r in got] == [r[0] for r in exp]
        if not same:
            failures.append(f"nearest mismatch at {name}")
        nearest_out.append({
            "sample": name, "lat": lat, "lon": lon, "match_bruteforce": same,
            "top5": [{
                "rank": i + 1, "id": r[0], "name": r[1][3], "distance_m": round(r[0], 1),
                "bearing_deg": round(bearing_deg(lat, lon, r[1][1], r[1][2]), 1),
                "cardinal": cardinal8(bearing_deg(lat, lon, r[1][1], r[1][2])),
                "opening_hours": r[1][5], "access": r[1][4], "fee": r[1][7], "wheelchair": r[1][8],
                "cell": cell_key(r[1][1], r[1][2]), "sources": r[1][10],
            } for i, r in enumerate(got)],
        })
    report["nearest_samples"] = nearest_out
    for s in nearest_out:
        t1 = s["top5"][0] if s["top5"] else {"name": None, "distance_m": None}
        print(f"[verify] nearest {s['sample']}: match={s['match_bruteforce']} top1={t1['name']} "
              f"{t1['distance_m']}m", flush=True)

    # 경계 이동: 0.01° 셀 경계를 잇달아 넘는 경로 + 정확히 경계선 위의 점들
    boundary = {"path_points": 0, "gridline_points": 0, "mismatch": 0, "mismatch_details": []}

    def compare_at(lat, lon):
        got = client.nearest("kr", lat, lon, k=5)
        exp = brute_force(kr_items, lat, lon, k=5)
        return [r[0] for r in got] == [r[0] for r in exp], got, exp

    # (a) 도심 직선 경로 151점 (약 80m 간격)
    plat0, plon0, pspan = boundary_cfg["path"]
    for i in range(151):
        lat = plat0 + pspan * i / 150
        lon = plon0 + pspan * i / 150
        ok, got, exp = compare_at(lat, lon)
        boundary["path_points"] += 1
        if not ok:
            boundary["mismatch"] += 1
            boundary["mismatch_details"].append({"lat": lat, "lon": lon, "got": [r[0] for r in got][:2], "exp": [r[0] for r in exp][:2]})
    # (b) 정확히 0.01° 격자선 위 점들(셀 경계)
    for la in boundary_cfg["lat_lines"]:
        for lo in boundary_cfg["lon_lines"]:
            ok, got, exp = compare_at(la, lo)
            boundary["gridline_points"] += 1
            if not ok:
                boundary["mismatch"] += 1
                boundary["mismatch_details"].append({"lat": la, "lon": lo})
    # (c) 셀 모서리(경계 교차점)
    for la, lo in boundary_cfg["corners"]:
        ok, got, exp = compare_at(la, lo)
        boundary["gridline_points"] += 1
        if not ok:
            boundary["mismatch"] += 1
    if boundary["mismatch"]:
        failures.append(f"boundary mismatch: {boundary['mismatch']}")
    report["boundary_walk"] = boundary
    print(f"[verify] boundary path={boundary['path_points']} gridline={boundary['gridline_points']} mismatch={boundary['mismatch']}", flush=True)

    # 세계 다른 지역 샘플(팩 라우팅 확인) — odbl 레이어만
    world_samples = boundary_cfg["world_samples"]
    world_out = []
    if world_samples:
        wreg = load_merged_by_region(merged_path, {r for _, r, _, _ in world_samples})
        for name, reg, lat, lon in world_samples:
            got = client.nearest(reg, lat, lon, k=5)
            exp = brute_force(wreg[reg], lat, lon, k=5)
            ok = [r[0] for r in got] == [r[0] for r in exp]
            if not ok:
                failures.append(f"world nearest mismatch {name}")
            world_out.append({"sample": name, "region": reg, "match_bruteforce": ok,
                              "top1": {"name": got[0][1][3], "distance_m": round(got[0][0], 1)} if got else None})
    report["world_samples"] = world_out
    print(f"[verify] world samples {[(w['sample'], w['match_bruteforce']) for w in world_out]}", flush=True)

    # ---------------------------------------------------------------- 6) opening_hours 테스트 + 분포
    oh_proc = subprocess.run([sys.executable, "-m", "unittest", "tests.test_opening_hours", "-v"],
                             cwd=str(config.ROOT), capture_output=True, text=True)
    oh_geo = subprocess.run([sys.executable, "-m", "unittest", "tests.test_geo_merge", "-v"],
                            cwd=str(config.ROOT), capture_output=True, text=True)
    oh_ok = oh_proc.returncode == 0 and oh_geo.returncode == 0
    if not oh_ok:
        failures.append("unit tests failed")
    report["unit_tests"] = {
        "opening_hours": {"ok": oh_proc.returncode == 0, "tail": oh_proc.stderr.strip().splitlines()[-4:]},
        "geo_merge": {"ok": oh_geo.returncode == 0, "tail": oh_geo.stderr.strip().splitlines()[-4:]},
    }
    # KR opening_hours 분포 · 평가
    ref = datetime(2026, 12, 26, 15, 0, tzinfo=KST)   # 토 15:00 KST
    oh_stats = Counter()
    for row in kr_items:
        expr = row[5]
        if expr:
            oh_stats["with_hours"] += 1
            st = evaluate(expr, ref)
            oh_stats[f"sat15_{st}"] += 1
            if expr == "24/7":
                oh_stats["24_7"] += 1
        else:
            oh_stats["unknown"] += 1
    report["kr_opening_hours"] = dict(oh_stats)
    print(f"[verify] port tests ok={oh_ok}; KR opening_hours {dict(oh_stats)}", flush=True)

    report["failures"] = failures
    report["elapsed_s"] = round(time.time() - t0, 1)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"failures": failures, "elapsed_s": report["elapsed_s"]}, ensure_ascii=False))
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
