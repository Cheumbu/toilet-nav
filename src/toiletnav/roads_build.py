"""한국 간선 roads 팩 빌드 — 0.05° 타일 · 0.5° 묶음 · Douglas-Peucker 20m.

입력(캐시): `data/raw/osm/roads/cells/*.json.gz` (+ `_state.json`) — roads_fetch.py 가 Overpass 에서 받은
`highway` ∈ motorway/trunk/primary/secondary/tertiary (+ 각 `_link`) way + geometry.
출력: `dist/roads/kr/{manifest.json, manifest.json.gz, bundles/<bkey>.<sha12>.json.gz, ATTRIBUTION.md, LICENSE-DATA.md}`
리포트: `reports/roads_kr_report.json`, (가능 시) `reports/roads_kr_preview_busan.png`

## 수록 기준 (문서화)
- 간선만: motorway, trunk, primary, secondary, tertiary 와 각 `_link`(진출입 램프; 기본 포함, `--no-links` 로 제외 가능).
- residential·service·footway·path·steps·cycleway·track·living_street 등은 넣지 않는다.

## 단순화
- Douglas-Peucker, 허용오차 **20m** (way 별로 로컬 등장방형 투영: x = lon·cos(lat)·111320, y = lat·110540).

## 타일·인코딩
- 0.05° 타일: 기존 화장실 팩과 같은 `geo.tile_index` (a = floor((lat+90)·20), b = floor((lon+180)·20)) → `t{a}_{b}`.
- way 단순화 결과의 각 세그먼트는 **중점이 속한 타일 하나**에만 넣는다(경계 중복 없음). 연속 세그먼트가 같은 타일이면 한 줄(line)로 묶는다.
- 한 줄: `[class, x0, y0, dx1, dy1, ...]`
  - class: 1 motorway · 2 trunk · 3 primary · 4 secondary · 5 tertiary · 11~15 각 `_link`
  - x, y = 타일 원점(tileLatMin, tileLonMin) 기준 1e-5° 정수 좌표(첫 점은 절대, 이후는 직전 점 기준 델타).
- 묶음(번들): 0.5° = 타일 10×10 → 키 `b{tileA//10}_{tileB//10}`. JSON:
  `{"b":"b250_618","td":0.05,"tiles":{"t2500_6180":[[c, ...], ...], ...}}`
  gzip → 파일명 `bundles/<bkey>.<sha256 앞12>.json.gz`, sha256·바이트·타일수는 manifest 에 둔다.
- 클라이언트 lazy fetch: 위치 → 타일 인덱스 → 번들 키 → manifest 의 번들 파일 1개만 받아 현재 타일(과 경계면 이웃 타일)을 그린다.
  실패 시 즉시 A안(점 약도) fallback.

사용:
  python3 src/toiletnav/roads_build.py [--tol 20] [--no-links] [--version 2026.12.27.1] [--no-preview]
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402
from toiletnav.geo import haversine_m, tile_index, tile_key_from_index  # noqa: E402

KST = timezone(timedelta(hours=9))
ROADS_DIR = config.RAW_OSM / "roads"
CELLS_DIR = ROADS_DIR / "cells"
STATE_PATH = ROADS_DIR / "_state.json"
OUT_DIR = config.DIST / "roads" / "kr"

TILE_DEG = 0.05
BUNDLE_DEG = 0.5
COORD_SCALE = 100_000  # 1e-5°

HIGHWAY_CLASS = {
    "motorway": 1, "trunk": 2, "primary": 3, "secondary": 4, "tertiary": 5,
    "motorway_link": 11, "trunk_link": 12, "primary_link": 13, "secondary_link": 14, "tertiary_link": 15,
}
CLASS_NAMES = {v: k for k, v in HIGHWAY_CLASS.items()}

SITE_ATTRIBUTION = "© OpenStreetMap contributors — ODbL 1.0 (https://www.openstreetmap.org/copyright)"
LICENSE_TEXT = (
    "# LICENSE-DATA — roads/kr (ODbL-1.0)\n\n"
    "This roads pack is a derivative database of OpenStreetMap (© OpenStreetMap contributors), licensed ODbL 1.0.\n"
    "- Source: OpenStreetMap ways with highway ∈ motorway, trunk, primary, secondary, tertiary (+ _link)\n"
    "- License: ODbL 1.0 — https://opendatacommons.org/licenses/odbl/1-0/ · https://www.openstreetmap.org/copyright\n"
    "- Share-Alike: adapted databases must be offered under ODbL 1.0.\n"
    "- Simplification: Douglas-Peucker 20 m; tiles 0.05°; bundles 0.5°; coordinates are quantized to 1e-5°.\n"
    "- This pack is a sketch base-map layer only — it is NOT a routing or walking-safety guide.\n"
)
ATTRIBUTION_TEXT = (
    "# Attribution — toilet-nav roads/kr\n\n"
    "- **OpenStreetMap contributors** — ODbL 1.0 — https://www.openstreetmap.org/copyright\n"
    "- Data: OpenStreetMap `highway` = motorway / trunk / primary / secondary / tertiary (+ `_link`)\n"
    "- Derived database licensed ODbL 1.0 (Share-Alike).\n"
)


# --------------------------------------------------------------------------- geometry
def dp_simplify(points: list[tuple[float, float]], tol_m: float) -> list[tuple[float, float]]:
    """Douglas-Peucker. points = [(lat, lon)] (WGS84). 허용오차 tol_m 미터(로컬 등장방형 투영)."""
    n = len(points)
    if n <= 2 or tol_m <= 0:
        return list(points)
    lat0 = sum(p[0] for p in points) / n
    kx = math.cos(math.radians(lat0)) * 111320.0
    ky = 110540.0
    xs = [p[1] * kx for p in points]
    ys = [p[0] * ky for p in points]
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tol_m * tol_m
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        ax, ay, bx, by = xs[a], ys[a], xs[b], ys[b]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        best_d2 = -1.0
        best_i = -1
        for i in range(a + 1, b):
            px, py = xs[i] - ax, ys[i] - ay
            if seg2 <= 1e-12:
                d2 = px * px + py * py
            else:
                t = (px * dx + py * dy) / seg2
                if t < 0.0:
                    t = 0.0
                elif t > 1.0:
                    t = 1.0
                qx, qy = px - t * dx, py - t * dy
                d2 = qx * qx + qy * qy
            if d2 > best_d2:
                best_d2 = d2
                best_i = i
        if best_d2 > tol2:
            keep[best_i] = True
            stack.append((a, best_i))
            stack.append((best_i, b))
    return [points[i] for i in range(n) if keep[i]]


def tile_origin(ta: int, tb: int) -> tuple[float, float]:
    return (ta / 20.0 - 90.0, tb / 20.0 - 180.0)


def bundle_key(ta: int, tb: int) -> str:
    return f"b{ta // 10}_{tb // 10}"


def encode_run(class_code: int, pts: list[tuple[float, float]], ta: int, tb: int) -> list[int] | None:
    """타일 상대 1e-5° 정수 좌표, 첫 점 절대 + 이후 델타. 점이 1개로 줄면 None."""
    lat0, lon0 = tile_origin(ta, tb)
    out = [class_code]
    px = py = None
    for lat, lon in pts:
        x = int(round((lat - lat0) * COORD_SCALE))
        y = int(round((lon - lon0) * COORD_SCALE))
        if px is None:
            out.extend((x, y))
        else:
            dx, dy = x - px, y - py
            if dx == 0 and dy == 0:
                continue
            out.extend((dx, dy))
        px, py = x, y
    if len(out) < 5:
        return None
    return out


def _emit(tiles, tk: str, ta: int, tb: int, c: int, pts: list[tuple[float, float]]) -> int:
    ln = encode_run(c, pts, ta, tb)
    if ln is None:
        return 0
    tiles[tk][ta].append(ln)
    return 1


def decode_line(line: list[int], ta: int, tb: int) -> tuple[int, list[tuple[float, float]]]:
    lat0, lon0 = tile_origin(ta, tb)
    c = line[0]
    x, y = line[1], line[2]
    pts = [(lat0 + x / COORD_SCALE, lon0 + y / COORD_SCALE)]
    for i in range(3, len(line) - 1, 2):
        x += line[i]
        y += line[i + 1]
        pts.append((lat0 + x / COORD_SCALE, lon0 + y / COORD_SCALE))
    return c, pts


def parse_tile_key(tkey: str) -> tuple[int, int]:
    a, b = tkey[1:].split("_")
    return int(a), int(b)


def point_seg_dist_m(lat: float, lon: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    """점→선분 거리(m), 로컬 투영."""
    ky = 110540.0
    kx = math.cos(math.radians(lat)) * 111320.0
    px, py = 0.0, 0.0
    ax, ay = (a[1] - lon) * kx, (a[0] - lat) * ky
    bx, by = (b[1] - lon) * kx, (b[0] - lat) * ky
    dx, dy = bx - ax, by - ay
    seg2 = dx * dx + dy * dy
    if seg2 <= 1e-12:
        return math.hypot(ax, ay)
    t = max(0.0, min(1.0, (px * dx + py * dy) / seg2))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(qx, qy)


# --------------------------------------------------------------------------- build
def iter_ways():
    """캐시된 0.5° 셀 파일을 순서대로 읽어 way 중복 id 를 제거하며 내보낸다."""
    state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    seen: set[int] = set()
    dup = 0
    n_cells = 0
    for key in sorted(state["cells"]):
        st = state["cells"][key]
        if st.get("status") != "ok":
            continue
        p = CELLS_DIR / f"{key}.json.gz"
        if not p.exists():
            continue
        n_cells += 1
        d = json.loads(gzip.decompress(p.read_bytes()))
        for el in d.get("elements", []):
            if el.get("type") != "way":
                continue
            wid = el.get("id")
            if wid in seen:
                dup += 1
                continue
            seen.add(wid)
            geom = el.get("geometry") or []
            hw = (el.get("tags") or {}).get("highway")
            if not geom or hw not in HIGHWAY_CLASS:
                continue
            pts = []
            ok = True
            for g in geom:
                la, lo = g.get("lat"), g.get("lon")
                if la is None or lo is None or not (math.isfinite(la) and math.isfinite(lo)):
                    ok = False
                    break
                pts.append((float(la), float(lo)))
            if not ok or len(pts) < 2:
                continue
            yield wid, hw, pts
    iter_ways.dup_count = dup  # type: ignore[attr-defined]
    iter_ways.cells_read = n_cells  # type: ignore[attr-defined]


def build(tol_m: float = 20.0, include_links: bool = True, version: str | None = None,
          write_preview: bool = True) -> dict:
    t0 = time.time()
    now_kst = datetime.now(KST)
    version = version or f"{now_kst.strftime('%Y.%m.%d')}.1"

    tiles: dict[str, dict[int, list[list[int]]]] = defaultdict(lambda: defaultdict(list))
    ways_by_class = Counter()
    km_by_class = defaultdict(float)
    pts_in = 0
    pts_out = 0
    ways_kept = 0
    lines = 0
    seg_in_tile = 0
    dropped_links = 0

    for wid, hw, pts in iter_ways():
        c = HIGHWAY_CLASS[hw]
        is_link = c >= 10
        if is_link and not include_links:
            dropped_links += 1
            continue
        ways_kept += 1
        ways_by_class[hw] += 1
        for i in range(len(pts) - 1):
            km_by_class[hw] += haversine_m(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) / 1000.0
        pts_in += len(pts)
        simp = dp_simplify(pts, tol_m)
        pts_out += len(simp)
        # 세그먼트를 중점 타일 하나에 배정, 연속 세그먼트는 한 줄로 묶는다
        cur_tk = None
        cur_pts: list[tuple[float, float]] = []
        for i in range(len(simp) - 1):
            a, b = simp[i], simp[i + 1]
            if a == b:
                continue
            mlat, mlon = (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0
            ta, tb = tile_index(mlat, mlon)
            tk = tile_key_from_index(ta, tb)
            if tk != cur_tk:
                if cur_tk is not None and len(cur_pts) >= 2:
                    lines += _emit(tiles, cur_tk, ta0, tb0, c, cur_pts)
                cur_tk = tk
                ta0, tb0 = ta, tb
                cur_pts = [a, b]
            else:
                cur_pts.append(b)
            seg_in_tile += 1
        if cur_tk is not None and len(cur_pts) >= 2:
            lines += _emit(tiles, cur_tk, ta0, tb0, c, cur_pts)

    pts = 0
    for tk, tlines in tiles.items():
        for la, ls in tlines.items():
            for ln in ls:
                pts += (len(ln) - 1) // 2

    # 번들 묶기 (0.5° = 타일 10×10)
    bundles: dict[str, dict[str, list[list[int]]]] = defaultdict(dict)
    for tk, tlines in tiles.items():
        ta, tb = parse_tile_key(tk)
        bkey = bundle_key(ta, tb)
        bundles[bkey][tk] = [ln for ls in tlines.values() for ln in ls]

    out_dir = OUT_DIR
    bdir = out_dir / "bundles"
    bdir.mkdir(parents=True, exist_ok=True)
    # 이전 번들 잔여 파일 정리(내용 해시 파일명이 바뀌면 옛 파일 제거) — manifest 먼저 쓰지 않음
    manifest_bundles = []
    total_bytes = 0
    max_b = 0
    min_b = 10 ** 9
    total_lines = 0
    total_pts = 0
    for bkey in sorted(bundles):
        btiles = bundles[bkey]
        payload = {"b": bkey, "td": TILE_DEG, "tiles": {tk: btiles[tk] for tk in sorted(btiles)}}
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        blob = gzip.compress(raw, compresslevel=9, mtime=0)
        sha = hashlib.sha256(blob).hexdigest()
        fname = f"bundles/{bkey}.{sha[:12]}.json.gz"
        tmp = out_dir / (fname + ".tmp")
        tmp.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(blob)
        tmp.replace(out_dir / fname)
        # 데이터 bbox
        lats, lons = [], []
        nlines = 0
        npts = 0
        for tk, ls in btiles.items():
            ta, tb = parse_tile_key(tk)
            for ln in ls:
                nlines += 1
                npts += (len(ln) - 1) // 2
                _, dpts = decode_line(ln, ta, tb)
                for la, lo in dpts:
                    lats.append(la); lons.append(lo)
        btb = parse_tile_key(bkey.replace("b", "t"))
        manifest_bundles.append({
            "b": bkey, "f": fname, "bytes": len(blob), "sha256": sha,
            "tiles": len(btiles), "lines": nlines, "points": npts,
            "bb": [round(min(lats), 5), round(min(lons), 5), round(max(lats), 5), round(max(lons), 5)],
            "block_bb": [round(btb[0] * TILE_DEG - 90.0, 3), round(btb[1] * TILE_DEG - 180.0, 3),
                         round((btb[0] + 10) * TILE_DEG - 90.0, 3), round((btb[1] + 10) * TILE_DEG - 180.0, 3)],
        })
        total_bytes += len(blob)
        max_b = max(max_b, len(blob)); min_b = min(min_b, len(blob))
        total_lines += nlines; total_pts += npts

    # 옛 번들 파일 삭제
    keep_files = {Path(b["f"]).name for b in manifest_bundles}
    for f in bdir.glob("*.json.gz"):
        if f.name not in keep_files:
            f.unlink()

    state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    bases = [v.get("osm_base") for v in state["cells"].values() if v.get("osm_base")]
    osm_base_min = min(bases) if bases else None
    osm_base_max = max(bases) if bases else None

    manifest = {
        "dataset": "toilet-nav-roads",
        "layer": "roads",
        "region": "kr",
        "schema_version": 1,
        "version": version,
        "data_version": version,
        "generated_at": now_kst.isoformat(timespec="seconds"),
        "license": "ODbL-1.0",
        "attribution": {"osm": SITE_ATTRIBUTION, "derived_db": "ODbL 1.0 (Share-Alike) — https://opendatacommons.org/licenses/odbl/1-0/"},
        "osm_base": {"min": osm_base_min, "max": osm_base_max},
        "tile_deg": TILE_DEG,
        "bundle_deg": BUNDLE_DEG,
        "selection": {
            "highway": ["motorway", "trunk", "primary", "secondary", "tertiary"] + (["*_link"] if include_links else []),
            "excluded": "residential, service, footway, path, steps, cycleway, track, living_street 등",
            "include_links": include_links,
        },
        "simplify": {"algorithm": "douglas-peucker", "tolerance_m": tol_m, "projection": "local equirectangular (x=lon·cos(lat)·111320, y=lat·110540)"},
        "encoding": {
            "coord_scale": COORD_SCALE,
            "line": "[class, x0, y0, dx1, dy1, ...] — 타일 원점 기준 1e-5° 정수 좌표, 첫 점 절대·이후 직전 점 델타",
            "class_codes": {str(k): v for k, v in CLASS_NAMES.items()},
            "tile_key": "t{floor((lat+90)*20)}_{floor((lon+180)*20)} (0.05°)",
            "bundle_key": "b{tileA//10}_{tileB//10} (0.5°)",
            "tile_origin": "tileLatMin = tileA/20 - 90, tileLonMin = tileB/20 - 180",
            "assignment": "way 단순화 후 각 세그먼트는 중점이 속한 타일 하나에만 들어간다(경계 중복 없음).",
        },
        "stats": {
            "bundles": len(manifest_bundles),
            "tiles": len(tiles),
            "lines": total_lines,
            "points": total_pts,
            "bundle_bytes": total_bytes,
            "bundle_bytes_max": max_b if manifest_bundles else 0,
            "bundle_bytes_min": min_b if manifest_bundles else 0,
            "ways": ways_kept,
            "ways_by_class": dict(sorted(ways_by_class.items())),
            "km_by_class": {k: round(v, 1) for k, v in sorted(km_by_class.items())},
            "km_total": round(sum(km_by_class.values()), 1),
        },
        "bundles": manifest_bundles,
    }
    mb = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    tmp = out_dir / "manifest.json.tmp"
    tmp.write_bytes(mb); tmp.replace(out_dir / "manifest.json")
    (out_dir / "manifest.json.gz").write_bytes(gzip.compress(mb, compresslevel=6, mtime=0))
    (out_dir / "LICENSE-DATA.md").write_text(LICENSE_TEXT, encoding="utf-8")
    (out_dir / "ATTRIBUTION.md").write_text(ATTRIBUTION_TEXT, encoding="utf-8")

    report = {
        "generated_at": now_kst.isoformat(timespec="seconds"),
        "version": version,
        "out_dir": str(out_dir.relative_to(config.ROOT)),
        "fetch": {
            "cells_total": len(state["cells"]),
            "cells_ok": sum(1 for v in state["cells"].values() if v.get("status") == "ok"),
            "cells_empty": sum(1 for v in state["cells"].values() if v.get("status") == "empty"),
            "cells_error": sum(1 for v in state["cells"].values() if v.get("status") == "error"),
            "cell_deg": 0.5,
            "way_records": sum(v.get("ways", 0) for v in state["cells"].values()),
            "duplicate_way_records_across_cells": getattr(iter_ways, "dup_count", 0),
            "raw_bytes": sum(v.get("raw_bytes", 0) for v in state["cells"].values()),
            "cache_gz_bytes": sum(v.get("gz_bytes", 0) for v in state["cells"].values()),
            "osm_base_min": osm_base_min, "osm_base_max": osm_base_max,
        },
        "build": {
            "tolerance_m": tol_m, "include_links": include_links,
            "ways": ways_kept, "ways_by_class": dict(sorted(ways_by_class.items())),
            "km_total": round(sum(km_by_class.values()), 1),
            "km_by_class": {k: round(v, 1) for k, v in sorted(km_by_class.items())},
            "points_in": pts_in, "points_out": pts_out,
            "kept_ratio": round(pts_out / pts_in, 4) if pts_in else None,
            "segments_assigned_to_tiles": seg_in_tile,
            "tiles": len(tiles), "bundles": len(manifest_bundles), "lines": total_lines, "points": total_pts,
            "bundle_bytes_gz": total_bytes, "bundle_bytes_max": max_b if manifest_bundles else 0,
            "bundle_bytes_min": min_b if manifest_bundles else 0,
            "bundle_bytes_mean": round(total_bytes / len(manifest_bundles), 1) if manifest_bundles else 0,
            "manifest_bytes": len(mb),
            "target_bytes": 11_400_000,
            "under_target": total_bytes <= 11_400_000,
            "elapsed_s": round(time.time() - t0, 1),
        },
    }
    return report, manifest, tiles


# --------------------------------------------------------------------------- verification / preview
def verify_samples(manifest: dict, out_dir: Path) -> dict:
    samples = [
        ("부산역", 35.1152, 129.0422),
        ("서면역", 35.1578, 129.0594),
        ("서울 광화문", 37.5759, 126.9769),
    ]
    by_key = {b["b"]: b for b in manifest["bundles"]}
    loaded: dict[str, dict] = {}
    out = []
    for name, lat, lon in samples:
        ta, tb = tile_index(lat, lon)
        tk = tile_key_from_index(ta, tb)
        bkey = bundle_key(ta, tb)
        b = by_key.get(bkey)
        rec = {"name": name, "lat": lat, "lon": lon, "tile": tk, "bundle": bkey, "bundle_present": bool(b),
               "bundle_file": b["f"] if b else None}
        if not b:
            rec["ok"] = False
            out.append(rec)
            continue
        if bkey not in loaded:
            blob = (out_dir / b["f"]).read_bytes()
            rec_sha_ok = hashlib.sha256(blob).hexdigest() == b["sha256"] and len(blob) == b["bytes"]
            loaded[bkey] = {"data": json.loads(gzip.decompress(blob)), "sha_ok": rec_sha_ok}
        rec["sha256_ok"] = loaded[bkey]["sha_ok"]
        btiles = loaded[bkey]["data"]["tiles"]
        rec["tile_lines"] = len(btiles.get(tk, []))
        # 현재 타일 + 8 이웃 타일에서 근접 도로 거리 계산
        nearest = None
        nearest_class = None
        near_lines = 0
        for da in (-1, 0, 1):
            for db in (-1, 0, 1):
                ntk = tile_key_from_index(ta + da, tb + db)
                nb = by_key.get(bundle_key(ta + da, tb + db))
                if not nb:
                    continue
                if nb["b"] not in loaded:
                    blob = (out_dir / nb["f"]).read_bytes()
                    loaded[nb["b"]] = {"data": json.loads(gzip.decompress(blob)),
                                       "sha_ok": hashlib.sha256(blob).hexdigest() == nb["sha256"]}
                tlines = loaded[nb["b"]]["data"]["tiles"].get(ntk)
                if not tlines:
                    continue
                nta, ntb = ta + da, tb + db
                for ln in tlines:
                    c, pts = decode_line(ln, nta, ntb)
                    dmin = min(point_seg_dist_m(lat, lon, pts[i], pts[i + 1]) for i in range(len(pts) - 1))
                    if dmin <= 300.0:
                        near_lines += 1
                    if nearest is None or dmin < nearest:
                        nearest = dmin
                        nearest_class = c
        rec["lines_within_300m"] = near_lines
        rec["nearest_road_m"] = round(nearest, 1) if nearest is not None else None
        rec["nearest_road_class"] = CLASS_NAMES.get(nearest_class) if nearest_class else None
        rec["ok"] = bool(rec["sha256_ok"] and rec["tile_lines"] > 0 and nearest is not None and nearest <= 400.0)
        out.append(rec)
    return {"samples": out, "ok": all(s.get("ok") for s in out)}


def verify_bundles(manifest: dict, out_dir: Path) -> dict:
    problems = []
    n = 0
    total_tiles = 0
    for b in manifest["bundles"]:
        n += 1
        p = out_dir / b["f"]
        if not p.exists():
            problems.append(f"{b['b']}: missing")
            continue
        blob = p.read_bytes()
        if len(blob) != b["bytes"]:
            problems.append(f"{b['b']}: bytes")
        sha = hashlib.sha256(blob).hexdigest()
        if sha != b["sha256"] or sha[:12] != p.name.split(".")[1]:
            problems.append(f"{b['b']}: sha")
        try:
            d = json.loads(gzip.decompress(blob))
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{b['b']}: gzip/json {exc}")
            continue
        if d.get("b") != b["b"]:
            problems.append(f"{b['b']}: bundle id")
        if len(d.get("tiles", {})) != b["tiles"]:
            problems.append(f"{b['b']}: tile count")
        bt, bt2 = parse_tile_key(b["b"].replace("b", "t"))
        for tk, lines_ in d["tiles"].items():
            total_tiles += 1
            ta, tb = parse_tile_key(tk)
            if ta // 10 != bt or tb // 10 != bt2:
                problems.append(f"{b['b']}: tile {tk} outside bundle")
            for ln in lines_:
                if len(ln) < 5 or (len(ln) - 1) % 2 != 0:
                    problems.append(f"{b['b']}/{tk}: line len {len(ln)}")
                    break
                if ln[0] not in CLASS_NAMES:
                    problems.append(f"{b['b']}/{tk}: class {ln[0]}")
                    break
    return {"ok": not problems, "bundles_checked": n, "tiles_checked": total_tiles, "problems": problems[:20],
            "problem_count": len(problems)}


def render_preview(manifest: dict, out_dir: Path, path: Path, center=(35.1152, 129.0422)) -> dict:
    """576×288 4-bit 그레이스케일(녹색 단색) 약도 미리보기 — 부산역 중심 반경 약 300m."""
    try:
        from PIL import Image, ImageDraw  # type: ignore
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"PIL unavailable: {exc}"}
    W, H = 576, 288
    lat, lon = center
    span_m_x = 600.0   # 화면 폭 ≈ 600m
    m_per_px = span_m_x / W
    ky = 110540.0
    kx = math.cos(math.radians(lat)) * 111320.0
    half_h_px = H / 2
    # 녹색 단색 4-bit(16단계) 팔레트: 0=검정, 15=밝은 녹색. 배경 0, 도로 등급별 밝기
    levels = {1: 11, 2: 11, 3: 10, 4: 8, 5: 7, 11: 4, 12: 4, 13: 4, 14: 3, 15: 3}
    img = Image.new("L", (W, H), 0)
    draw = ImageDraw.Draw(img)

    def to_px(la, lo):
        x = W / 2 + (lo - lon) * kx / m_per_px
        y = H / 2 - (la - lat) * ky / m_per_px
        return (x, y)

    by_key = {b["b"]: b for b in manifest["bundles"]}
    ta, tb = tile_index(lat, lon)
    loaded_any = 0
    drawn_lines = 0
    for da in (-1, 0, 1):
        for db in (-1, 0, 1):
            t_a, t_b = ta + da, tb + db
            b = by_key.get(bundle_key(t_a, t_b))
            if not b:
                continue
            loaded_any += 1
            d = json.loads(gzip.decompress((out_dir / b["f"]).read_bytes()))
            tlines = d["tiles"].get(tile_key_from_index(t_a, t_b)) or []
            for ln in tlines:
                c, pts = decode_line(ln, t_a, t_b)
                px = [to_px(la, lo) for la, lo in pts]
                # 화면 밖 선분 제거(대략)
                vis = any(-50 <= x <= W + 50 and -50 <= y <= H + 50 for x, y in px)
                if not vis:
                    continue
                lv = levels.get(c, 5) * 17          # 4-bit 단계(0~15) → 8-bit L 값
                wdt = 2 if c in (1, 2, 3, 12) else 1
                draw.line(px, fill=lv, width=wdt)
                drawn_lines += 1
    # 중심(부산역) 표식 + 북쪽 고정 화살표(상단 N)
    cx, cy = W // 2, H // 2
    draw.ellipse((cx - 5, cy - 5, cx + 5, cy + 5), outline=15 * 17, width=2)
    draw.polygon([(W - 22, 14), (W - 28, 30), (W - 16, 30)], fill=15 * 17)
    draw.line([(W - 22, 30), (W - 22, 46)], fill=15 * 17, width=2)
    # 4-bit 양자화 (16단계 → 0..15)
    q = img.point(lambda v: (v // 17) * 17)
    # 녹색 단색 팔레트 이미지로 변환: G = level, R=B=0 (4-bit 녹색 단색 표현)
    pal = Image.new("RGB", (W, H), (0, 0, 0))
    pxq = q.load()
    pxl = pal.load()
    for y in range(H):
        for x in range(W):
            v = pxq[x, y]
            if v:
                pxl[x, y] = (0, v, 0)
    path.parent.mkdir(parents=True, exist_ok=True)
    pal.save(path)
    return {"ok": True, "path": str(path.relative_to(config.ROOT)), "width": W, "height": H,
            "center": {"lat": lat, "lon": lon}, "span_m": span_m_x, "m_per_px": round(m_per_px, 2),
            "bundles_used": loaded_any, "lines_drawn": drawn_lines,
            "note": "576×288 4-bit 그레이스케일(녹색 단색) — 안경 약도 B안 미리보기(북쪽 고정)"}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tol", type=float, default=20.0, help="Douglas-Peucker 허용오차(m), 기본 20")
    ap.add_argument("--no-links", action="store_true", help="_link 램프 제외 비교용")
    ap.add_argument("--version", default=None)
    ap.add_argument("--no-preview", action="store_true")
    args = ap.parse_args(argv)

    report, manifest, _tiles = build(tol_m=args.tol, include_links=not args.no_links, version=args.version)
    bcheck = verify_bundles(manifest, OUT_DIR)
    report["bundle_integrity"] = bcheck
    samples = verify_samples(manifest, OUT_DIR)
    report["samples"] = samples
    if not args.no_preview:
        prev_path = config.REPORTS / "roads_kr_preview_busan.png"
        report["preview"] = render_preview(manifest, OUT_DIR, prev_path)
    report["ok"] = bool(bcheck["ok"] and samples["ok"])
    config.REPORTS.mkdir(parents=True, exist_ok=True)
    (config.REPORTS / "roads_kr_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("version", "ok")}, ensure_ascii=False))
    print(json.dumps(report["build"], ensure_ascii=False))
    print(json.dumps({"bundle_integrity_ok": bcheck["ok"], "samples_ok": samples["ok"],
                      "samples": [{k: s.get(k) for k in ("name", "bundle", "tile_lines", "nearest_road_m", "nearest_road_class", "ok")} for s in samples["samples"]],
                      "preview": report.get("preview", {}).get("path")}, ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
