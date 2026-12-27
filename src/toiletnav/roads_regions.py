"""해외 주요 여행지 도시권 오프라인 간선 도로 팩 (v0.5.2) — `site/roads/regions/`.

한국 `roads/kr` 와 **같은 바이너리/JSON 포맷**을 쓴다(0.05° 타일 · 0.5° 번들 · DP 20 m ·
`[class, x0, y0, dx1, dy1, ...]` 1e-5° 델타 인코딩 — `roads_build.py` 재사용).

## 수집 (Overpass, 예의 바르게)
- 도시마다 **한 번에 한 요청**, 기본 4초 간격, `[timeout:150]`, 실패 시 백오프 재시도·대체 엔드포인트.
- 질의: `way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](s,w,n,e); out geom;`
- 받은 원문은 `config.WORK / "roads_regions" / "<id>.json.gz"` 에 캐시한다(저장소에는 올리지 않는다).
- 시간 초과·실패 도시는 억지로 재시도하지 않고 **실제 성공한 도시만** manifest 에 기록한다(정직한 목록).
- 받은 way 의 형상은 도시 상자(±0.02°) 밖으로 나가는 부분을 잘라 낸다(상자 안 선분만 수록).

## 출력
- `site/roads/regions/manifest.json` (+ `.json.gz`) — 카탈로그: 지역 목록 + 번들 목록(각 번들 bytes·sha256·b·f·bb).
- `site/roads/regions/<id>/bundles/<bkey>.<sha12>.json.gz` — 번들 파일(내용 해시 파일명).
- `site/roads/regions/ATTRIBUTION.md`, `LICENSE-DATA.md`.
- `reports/roads_regions_build.json` — 빌드 리포트(저장소 밖 reports/ 는 커밋하지 않는다).

사용:
  python3 scripts/build_roads_regions.py                 # 전체(캐시 재사용, 순차 수집)
  python3 scripts/build_roads_regions.py --only jp-tokyo,fr-paris
  python3 scripts/build_roads_regions.py --skip-fetch    # 캐시된 도시만 빌드
  python3 scripts/build_roads_regions.py --list
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402
from toiletnav.geo import haversine_m, tile_index, tile_key_from_index  # noqa: E402
from toiletnav.roads_build import (  # noqa: E402
    BUNDLE_DEG,
    CLASS_NAMES,
    COORD_SCALE,
    HIGHWAY_CLASS,
    TILE_DEG,
    bundle_key,
    decode_line,
    dp_simplify,
    encode_run,
    parse_tile_key,
)

KST = timezone(timedelta(hours=9))

OUT_DIR = config.ROOT / "site" / "roads" / "regions"
RAW_DIR = config.WORK / "roads_regions"
STATE_PATH = RAW_DIR / "_state.json"

HIGHWAY_RE = "^(motorway|trunk|primary|secondary|tertiary)(_link)?$"
ENDPOINTS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
UA = "toilet-nav-roads-regions-build/0.1 (small city arterial extract for G2 public toilet app; polite sequential)"

# 도시 상자 [south, west, north, east] · 중심 [lat, lon].
# 간선 5종(+_link)만 — 골목 없음. 도시 핵심권만 잘라 팩을 작게 유지한다.
REGIONS: list[dict] = [
    {"id": "jp-tokyo", "cc": "jp", "flag": "🇯🇵", "name": {"ko": "도쿄", "en": "Tokyo", "ja": "東京"},
     "center": [35.6812, 139.7671], "bb": [35.52, 139.55, 35.85, 139.95]},
    {"id": "jp-osaka", "cc": "jp", "flag": "🇯🇵", "name": {"ko": "오사카", "en": "Osaka", "ja": "大阪"},
     "center": [34.6937, 135.5023], "bb": [34.55, 135.33, 34.82, 135.65]},
    {"id": "jp-kyoto", "cc": "jp", "flag": "🇯🇵", "name": {"ko": "교토", "en": "Kyoto", "ja": "京都"},
     "center": [35.0116, 135.7681], "bb": [34.85, 135.62, 35.15, 135.90]},
    {"id": "jp-fukuoka", "cc": "jp", "flag": "🇯🇵", "name": {"ko": "후쿠오카", "en": "Fukuoka", "ja": "福岡"},
     "center": [33.5904, 130.4017], "bb": [33.50, 130.28, 33.70, 130.55]},
    {"id": "tw-taipei", "cc": "tw", "flag": "🇹🇼", "name": {"ko": "타이베이", "en": "Taipei", "ja": "台北"},
     "center": [25.0330, 121.5654], "bb": [24.90, 121.42, 25.18, 121.70]},
    {"id": "hk-hongkong", "cc": "hk", "flag": "🇭🇰", "name": {"ko": "홍콩", "en": "Hong Kong", "ja": "香港"},
     "center": [22.3193, 114.1694], "bb": [22.15, 113.85, 22.47, 114.35]},
    {"id": "sg-singapore", "cc": "sg", "flag": "🇸🇬", "name": {"ko": "싱가포르", "en": "Singapore", "ja": "シンガポール"},
     "center": [1.3521, 103.8198], "bb": [1.20, 103.60, 1.48, 104.05]},
    {"id": "th-bangkok", "cc": "th", "flag": "🇹🇭", "name": {"ko": "방콕", "en": "Bangkok", "ja": "バンコク"},
     "center": [13.7563, 100.5018], "bb": [13.60, 100.35, 13.95, 100.70]},
    {"id": "fr-paris", "cc": "fr", "flag": "🇫🇷", "name": {"ko": "파리", "en": "Paris", "ja": "パリ"},
     "center": [48.8566, 2.3522], "bb": [48.75, 2.20, 48.95, 2.50]},
    {"id": "gb-london", "cc": "gb", "flag": "🇬🇧", "name": {"ko": "런던", "en": "London", "ja": "ロンドン"},
     "center": [51.5074, -0.1278], "bb": [51.38, -0.32, 51.62, 0.10]},
    {"id": "us-newyork", "cc": "us", "flag": "🇺🇸", "name": {"ko": "뉴욕", "en": "New York", "ja": "ニューヨーク"},
     "center": [40.7580, -73.9855], "bb": [40.62, -74.10, 40.88, -73.85]},
    {"id": "au-sydney", "cc": "au", "flag": "🇦🇺", "name": {"ko": "시드니", "en": "Sydney", "ja": "シドニー"},
     "center": [-33.8688, 151.2093], "bb": [-33.98, 151.08, -33.75, 151.32]},
    {"id": "it-rome", "cc": "it", "flag": "🇮🇹", "name": {"ko": "로마", "en": "Rome", "ja": "ローマ"},
     "center": [41.9028, 12.4964], "bb": [41.75, 12.35, 42.05, 12.65]},
    {"id": "es-madrid", "cc": "es", "flag": "🇪🇸", "name": {"ko": "마드리드", "en": "Madrid", "ja": "マドリード"},
     "center": [40.4168, -3.7038], "bb": [40.30, -3.85, 40.55, -3.55]},
    {"id": "de-berlin", "cc": "de", "flag": "🇩🇪", "name": {"ko": "베를린", "en": "Berlin", "ja": "ベルリン"},
     "center": [52.5200, 13.4050], "bb": [52.40, 13.20, 52.62, 13.60]},
]

SITE_ATTRIBUTION = "© OpenStreetMap contributors — ODbL 1.0 (https://www.openstreetmap.org/copyright)"
LICENSE_TEXT = (
    "# LICENSE-DATA — roads/regions (ODbL-1.0)\n\n"
    "These regional road packs are a derivative database of OpenStreetMap (© OpenStreetMap contributors), licensed ODbL 1.0.\n"
    "- Source: OpenStreetMap ways with highway ∈ motorway, trunk, primary, secondary, tertiary (+ _link)\n"
    "- License: ODbL 1.0 — https://opendatacommons.org/licenses/odbl/1-0/ · https://www.openstreetmap.org/copyright\n"
    "- Share-Alike: adapted databases must be offered under ODbL 1.0.\n"
    "- Simplification: Douglas-Peucker 20 m; tiles 0.05°; bundles 0.5°; coordinates are quantized to 1e-5°.\n"
    "- These packs are a sketch base-map layer only — they are NOT a routing or walking-safety guide.\n"
)
ATTRIBUTION_TEXT = (
    "# Attribution — toilet-nav roads/regions\n\n"
    "- **OpenStreetMap contributors** — ODbL 1.0 — https://www.openstreetmap.org/copyright\n"
    "- Data: OpenStreetMap `highway` = motorway / trunk / primary / secondary / tertiary (+ `_link`)\n"
    "- Derived database licensed ODbL 1.0 (Share-Alike).\n"
    "- Live road tiles (when the automatic online road layer is on): OpenFreeMap · OpenMapTiles · © OpenStreetMap contributors (ODbL).\n"
)


def region_by_id(rid: str) -> dict | None:
    for r in REGIONS:
        if r["id"] == rid:
            return r
    return None


# --------------------------------------------------------------------------- fetch
def load_state() -> dict:
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {"regions": {}, "updated_at": None}


def save_state(state: dict) -> None:
    state["updated_at"] = datetime.now(KST).isoformat(timespec="seconds")
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(STATE_PATH)


def region_query(bb: list[float], timeout: int = 150) -> str:
    s, w, n, e = bb
    return (f"[out:json][timeout:{timeout}];"
            f'way["highway"~"{HIGHWAY_RE}"]({s},{w},{n},{e});'
            "out geom;")


def fetch_overpass(q: str, timeout_s: int = 240) -> tuple[bytes, dict]:
    """엔드포인트 순환·백오프 재시도. (response_bytes, meta) 반환, 실패는 예외."""
    last_err: Exception | None = None
    for attempt in range(3):
        endpoint = ENDPOINTS[attempt % len(ENDPOINTS)]
        if attempt > 0:
            time.sleep([5, 15][attempt - 1])
        data = urllib.parse.urlencode({"data": q}).encode("utf-8")
        req = urllib.request.Request(endpoint, data=data, headers={"User-Agent": UA})
        try:
            t0 = time.time()
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                blob = resp.read()
                elapsed = round(time.time() - t0, 1)
            head = blob[:200]
            if b'"remark"' in head and b'"elements"' not in blob[:8192]:
                raise RuntimeError("overpass remark: " + head.decode("utf-8", "replace")[:200])
            return blob, {"endpoint": endpoint, "attempts": attempt + 1, "elapsed_s": elapsed}
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (429, 504, 502, 503, 408, 500):
                continue
            raise
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            continue
    raise RuntimeError(f"failed after retries: {last_err}")


def raw_path(rid: str) -> Path:
    return RAW_DIR / f"{rid}.json.gz"


def fetch_region(region: dict, state: dict, timeout: int = 150, sleep_s: float = 4.0,
                 force: bool = False) -> dict:
    """도시 하나를 Overpass 로 받아 캐시. 성공 메타를 돌려주거나 예외."""
    rid = region["id"]
    p = raw_path(rid)
    if p.exists() and not force:
        meta = state["regions"].get(rid, {})
        if meta.get("status") == "ok":
            return {**meta, "cached": True}
        # 파일은 있는데 상태 기록이 없으면 파일로 다시 계산
        blob = gzip.decompress(p.read_bytes())
        info = parse_response(blob)
        return {"status": "ok", "cached": True, **info}
    q = region_query(region["bb"], timeout)
    blob, meta = fetch_overpass(q, timeout_s=timeout + 90)
    info = parse_response(blob)
    if info["ways"] == 0:
        raise RuntimeError("no arterial ways in response")
    gz = gzip.compress(blob, compresslevel=6, mtime=0)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    tmp = RAW_DIR / f"{rid}.json.gz.tmp"
    tmp.write_bytes(gz)
    tmp.replace(p)
    rec = {
        "status": "ok", "bbox": region["bb"], "raw_bytes": len(blob), "gz_bytes": len(gz),
        "fetched_at": datetime.now(KST).isoformat(timespec="seconds"), **info, **meta,
    }
    state["regions"][rid] = rec
    time.sleep(sleep_s)
    return rec


def parse_response(blob: bytes) -> dict:
    d = json.loads(blob)
    els = d.get("elements", [])
    ways = [e for e in els if e.get("type") == "way" and e.get("geometry")]
    return {"ways": len(ways), "elements": len(els), "osm_base": (d.get("osm3s") or {}).get("timestamp_osm_base")}


# --------------------------------------------------------------------------- build
def _iter_ways(blob: bytes, bb: list[float], margin: float = 0.02):
    """응답의 way 형상을 상자(±margin) 안 선분만 남겨 (class code, points) 로 낸다."""
    s, w, n, e = bb
    s2, w2, n2, e2 = s - margin, w - margin, n + margin, e + margin
    d = json.loads(blob)
    seen: set[int] = set()
    for el in d.get("elements", []):
        if el.get("type") != "way":
            continue
        wid = el.get("id")
        if wid in seen:
            continue
        seen.add(wid)
        hw = (el.get("tags") or {}).get("highway")
        if hw not in HIGHWAY_CLASS:
            continue
        geom = el.get("geometry") or []
        pts: list[tuple[float, float]] = []
        for g in geom:
            la, lo = g.get("lat"), g.get("lon")
            if la is None or lo is None or not (math.isfinite(la) and math.isfinite(lo)):
                pts = []
                break
            pts.append((float(la), float(lo)))
        if len(pts) < 2:
            continue
        c = HIGHWAY_CLASS[hw]
        # 세그먼트 중점이 상자(±margin) 안인 연속 구간만 run 으로 묶는다
        run: list[tuple[float, float]] = []
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            mlat, mlon = (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0
            inside = s2 <= mlat <= n2 and w2 <= mlon <= e2
            if inside:
                if not run:
                    run = [a, b]
                else:
                    run.append(b)
            else:
                if len(run) >= 2:
                    yield c, run
                run = []
        if len(run) >= 2:
            yield c, run


def build_region(region: dict, raw: bytes, out_dir: Path, tol_m: float = 20.0, version: str | None = None) -> dict:
    """도시 하나 → 번들 파일들 + manifest 지역 항목."""
    rid = region["id"]
    tiles: dict[str, dict[int, list[list[int]]]] = defaultdict(lambda: defaultdict(list))
    ways_by_class: Counter[str] = Counter()
    km_by_class: dict[str, float] = defaultdict(float)
    ways = 0
    pts_in = 0
    pts_out = 0

    for c, pts in _iter_ways(raw, region["bb"]):
        ways += 1
        ways_by_class[CLASS_NAMES[c]] += 1
        for i in range(len(pts) - 1):
            km_by_class[CLASS_NAMES[c]] += haversine_m(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) / 1000.0
        pts_in += len(pts)
        simp = dp_simplify(pts, tol_m)
        pts_out += len(simp)
        cur_tk = None
        cur_pts: list[tuple[float, float]] = []
        ta0 = tb0 = 0
        for i in range(len(simp) - 1):
            a, b = simp[i], simp[i + 1]
            if a == b:
                continue
            mlat, mlon = (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0
            ta, tb = tile_index(mlat, mlon)
            tk = tile_key_from_index(ta, tb)
            if tk != cur_tk:
                if cur_tk is not None and len(cur_pts) >= 2:
                    ln = encode_run(c, cur_pts, ta0, tb0)
                    if ln is not None:
                        tiles[cur_tk][ta0].append(ln)
                cur_tk = tk
                ta0, tb0 = ta, tb
                cur_pts = [a, b]
            else:
                cur_pts.append(b)
        if cur_tk is not None and len(cur_pts) >= 2:
            ln = encode_run(c, cur_pts, ta0, tb0)
            if ln is not None:
                tiles[cur_tk][ta0].append(ln)

    bundles: dict[str, dict[str, list[list[int]]]] = defaultdict(dict)
    for tk, tlines in tiles.items():
        ta, tb = parse_tile_key(tk)
        bkey = bundle_key(ta, tb)
        bundles[bkey][tk] = [ln for ls in tlines.values() for ln in ls]

    rdir = out_dir / rid / "bundles"
    rdir.mkdir(parents=True, exist_ok=True)
    files = []
    total_bytes = 0
    total_lines = 0
    total_pts = 0
    lats: list[float] = []
    lons: list[float] = []
    for bkey in sorted(bundles):
        btiles = bundles[bkey]
        payload = {"b": bkey, "td": TILE_DEG, "tiles": {tk: btiles[tk] for tk in sorted(btiles)}}
        rawj = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        blob = gzip.compress(rawj, compresslevel=9, mtime=0)
        sha = hashlib.sha256(blob).hexdigest()
        fname = f"{bkey}.{sha[:12]}.json.gz"
        tmp = rdir / (fname + ".tmp")
        tmp.write_bytes(blob)
        tmp.replace(rdir / fname)
        nlines = 0
        npts = 0
        for tk, ls in btiles.items():
            ta, tb = parse_tile_key(tk)
            for ln in ls:
                nlines += 1
                npts += (len(ln) - 1) // 2
                _, dpts = decode_line(ln, ta, tb)
                for la, lo in dpts:
                    lats.append(la)
                    lons.append(lo)
        btb = parse_tile_key(bkey.replace("b", "t"))
        files.append({
            "b": bkey, "f": f"{rid}/bundles/{fname}", "bytes": len(blob), "sha256": sha,
            "tiles": len(btiles), "lines": nlines, "points": npts,
            "bb": [round(min(lats), 5), round(min(lons), 5), round(max(lats), 5), round(max(lons), 5)],
            "block_bb": [round(btb[0] * TILE_DEG - 90.0, 3), round(btb[1] * TILE_DEG - 180.0, 3),
                         round((btb[0] + 10) * TILE_DEG - 90.0, 3), round((btb[1] + 10) * TILE_DEG - 180.0, 3)],
        })
        total_bytes += len(blob)
        total_lines += nlines
        total_pts += npts

    # 옛 번들 파일 정리(내용 해시 파일명이 바뀌면 남는다)
    keep = {Path(f["f"]).name for f in files}
    for f in rdir.glob("*.json.gz"):
        if f.name not in keep:
            f.unlink()

    entry = {
        "id": rid, "cc": region["cc"], "flag": region["flag"], "name": region["name"],
        "center": region["center"], "requested_bb": region["bb"],
        "bb": [round(min(lats), 5), round(min(lons), 5), round(max(lats), 5), round(max(lons), 5)],
        "bytes": total_bytes, "bundles": len(files), "tiles": len(tiles),
        "lines": total_lines, "points": total_pts,
        "ways_by_class": dict(sorted(ways_by_class.items())),
        "km_total": round(sum(km_by_class.values()), 1),
        "files": files,
    }
    stats = {"ways": ways, "points_in": pts_in, "points_out": pts_out}
    return {"entry": entry, "stats": stats}


def build_all(region_ids: list[str] | None = None, tol_m: float = 20.0, version: str | None = None,
              raw_dir: Path | None = None) -> dict:
    now_kst = datetime.now(KST)
    version = version or f"{now_kst.strftime('%Y.%m.%d')}.4"
    out_dir = OUT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    entries = []
    skipped = []
    build_stats = {}
    for r in REGIONS:
        rid = r["id"]
        if region_ids and rid not in region_ids:
            continue
        p = raw_path(rid)
        if not p.exists():
            skipped.append({"id": rid, "reason": "no raw cache"})
            continue
        raw = gzip.decompress(p.read_bytes())
        try:
            res = build_region(r, raw, out_dir, tol_m=tol_m, version=version)
        except Exception as exc:  # noqa: BLE001
            skipped.append({"id": rid, "reason": f"build error: {exc}"})
            continue
        entries.append(res["entry"])
        build_stats[rid] = res["stats"]

    # 캐시는 있는데 이번 선택에서 빠진 지역의 폴더는 그대로 둔다(전체 빌드가 아니면 manifest 에서 빠짐)
    manifest = {
        "dataset": "toilet-nav-roads-regions",
        "layer": "roads",
        "schema_version": 1,
        "version": version,
        "data_version": version,
        "generated_at": now_kst.isoformat(timespec="seconds"),
        "license": "ODbL-1.0",
        "attribution": {
            "osm": SITE_ATTRIBUTION,
            "derived_db": "ODbL 1.0 (Share-Alike) — https://opendatacommons.org/licenses/odbl/1-0/",
        },
        "tile_deg": TILE_DEG,
        "bundle_deg": BUNDLE_DEG,
        "selection": {
            "highway": ["motorway", "trunk", "primary", "secondary", "tertiary", "*_link"],
            "excluded": "residential, service, footway, path, steps, cycleway, track, living_street 등",
        },
        "simplify": {"algorithm": "douglas-peucker", "tolerance_m": tol_m,
                     "projection": "local equirectangular (x=lon·cos(lat)·111320, y=lat·110540)"},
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
            "regions": len(entries),
            "bundles": sum(e["bundles"] for e in entries),
            "tiles": sum(e["tiles"] for e in entries),
            "lines": sum(e["lines"] for e in entries),
            "points": sum(e["points"] for e in entries),
            "bytes": sum(e["bytes"] for e in entries),
            "bytes_max_region": max((e["bytes"] for e in entries), default=0),
        },
        "regions": entries,
    }
    mb = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    tmp = out_dir / "manifest.json.tmp"
    tmp.write_bytes(mb)
    tmp.replace(out_dir / "manifest.json")
    (out_dir / "manifest.json.gz").write_bytes(gzip.compress(mb, compresslevel=6, mtime=0))
    (out_dir / "LICENSE-DATA.md").write_text(LICENSE_TEXT, encoding="utf-8")
    (out_dir / "ATTRIBUTION.md").write_text(ATTRIBUTION_TEXT, encoding="utf-8")
    return {
        "version": version, "generated_at": manifest["generated_at"], "stats": manifest["stats"],
        "skipped": skipped, "build_stats": build_stats,
        "manifest_bytes": len(mb), "regions": [
            {"id": e["id"], "name": e["name"]["ko"], "bytes": e["bytes"], "bundles": e["bundles"]} for e in entries
        ],
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="쉼표로 구분한 지역 id (예: jp-tokyo,fr-paris)")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--skip-fetch", action="store_true", help="Overpass 수집을 건너뛰고 캐시만 빌드")
    ap.add_argument("--force", action="store_true", help="캐시가 있어도 다시 받는다")
    ap.add_argument("--sleep", type=float, default=4.0, help="도시 사이 간격(초)")
    ap.add_argument("--timeout", type=int, default=150)
    ap.add_argument("--tol", type=float, default=20.0)
    ap.add_argument("--version", default=None)
    args = ap.parse_args(argv)

    if args.list:
        for r in REGIONS:
            print(f"{r['id']:14s} {r['name']['ko']} {r['bb']}")
        return 0

    ids = [x.strip() for x in args.only.split(",") if x.strip()] or None
    if ids:
        unknown = [x for x in ids if region_by_id(x) is None]
        if unknown:
            print(f"unknown region id: {unknown}", file=sys.stderr)
            return 2
    state = load_state()
    state.setdefault("regions", {})
    fetch_errs = []
    if not args.skip_fetch:
        for r in REGIONS:
            if ids and r["id"] not in ids:
                continue
            try:
                rec = fetch_region(r, state, timeout=args.timeout, sleep_s=args.sleep, force=args.force)
                print(f"[fetch] {r['id']:14s} ways={rec.get('ways')} raw={rec.get('raw_bytes', 0)//1024}KB "
                      f"elapsed={rec.get('elapsed_s')}s endpoint={rec.get('endpoint')} cached={rec.get('cached', False)}",
                      flush=True)
            except Exception as exc:  # noqa: BLE001
                fetch_errs.append({"id": r["id"], "error": str(exc)[:300]})
                state["regions"][r["id"]] = {"status": "error", "error": str(exc)[:300],
                                             "tried_at": datetime.now(KST).isoformat(timespec="seconds")}
                print(f"[fetch] {r['id']:14s} ERROR {exc}", flush=True)
            save_state(state)

    # 실제 성공(캐시 있음)한 도시만 빌드한다 — 실패 도시는 억지 재시도·가짜 데이터 없음
    ok_ids = [r["id"] for r in REGIONS if (ids is None or r["id"] in ids) and raw_path(r["id"]).exists()]
    report = build_all(ok_ids, tol_m=args.tol, version=args.version)
    report["fetch_errors"] = fetch_errs
    config.REPORTS.mkdir(parents=True, exist_ok=True)
    (config.REPORTS / "roads_regions_build.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"version": report["version"], "stats": report["stats"], "skipped": report["skipped"],
                      "fetch_errors": fetch_errs}, ensure_ascii=False))
    return 0 if not fetch_errs else 3


if __name__ == "__main__":
    raise SystemExit(main())
