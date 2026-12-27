"""OSM 수집 보완 — 여러 국가를 한 질의(area 합집합)로 묶어 남은 나라를 빠르게 채운다.

배경: overpass-api.de 공용 서버는 같은 IP의 질의를 ~40초 간격으로 지연시키는 경우가 잦아
국가별(216회) 질의는 오래 걸린다. 그래서 작은 나라들은 한 질의에 여러 area 를 합쳐 받고,
요소는 나라 bbox 로 귀속한다(가장 작은 bbox 우선). 큰 나라는 단독 질의, 실패하면 bbox 분할.

사용: python src/toiletnav/osm_fetch_batch.py --max-seconds 250 [--only-remaining]
산출 형식은 osm_fetch.py 와 동일: data/raw/osm/countries/{ISO}.json.gz
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config, osm_fetch as of  # noqa: E402

# Optional local seed counts (ISO -> {"total": N}) used to order and size batches.
# Absent file = no seed data; every country is queried from the country area list.
COUNTRY_COUNTS = config.WORK / "osm-country-counts.json"

BIG_SOLO_THRESHOLD = 2500      # 이 이상이면 단독 질의
BATCH_TARGET = 9000            # 묶음 질의 하나의 목표 요소 수
BATCH_MAX_COUNTRIES = 30
LARGE_SPLIT = {                # 단독 질의가 실패하면 bbox 분할 횟수(가로×세로)
    "US": [2, 2], "RU": [2, 2], "CA": [2, 2], "CN": [2, 2], "AU": [1, 2],
}


def load_known_counts() -> dict[str, int]:
    if not COUNTRY_COUNTS.exists():
        return {}
    d = json.loads(COUNTRY_COUNTS.read_text(encoding="utf-8"))
    return {k: int(v["total"]) for k, v in d.items() if isinstance(v, dict) and "total" in v}


def _lon_ranges(b):
    """경도 범위. minlon > maxlon 이면 날짜변경선(±180)을 넘는 bbox 로 두 구간으로 나눈다(NZ·FR·US 등)."""
    if b[1] <= b[3]:
        return [(b[1], b[3])]
    return [(b[1], 180.0), (-180.0, b[3])]


def bbox_area(b):
    width = sum(max(0.0, hi - lo) for lo, hi in _lon_ranges(b))
    return max(0.0, (b[2] - b[0])) * width


def bbox_contains(b, lat, lon, margin=0.02):
    if not ((b[0] - margin) <= lat <= (b[2] + margin)):
        return False
    return any((lo - margin) <= lon <= (hi + margin) for lo, hi in _lon_ranges(b))


def assign_country(point_lat, point_lon, countries):
    best = None
    best_area = None
    for c in countries:
        b = c.get("bbox")
        if not b:
            continue
        if bbox_contains(b, point_lat, point_lon):
            a = bbox_area(b)
            if best is None or a < best_area:
                best, best_area = c, a
    return best


def batch_query(countries, timeout_s):
    lines = ["[out:json][timeout:%d];" % timeout_s]
    for i, c in enumerate(countries):
        lines.append(f"area({3600000000 + c['relid']})->.a{i};")
    lines.append("(")
    for i, c in enumerate(countries):
        lines.append(f'nwr["amenity"="toilets"](area.a{i});')
    lines.append(");")
    lines.append("out meta center;")
    return "\n".join(lines)


def bbox_split_query(relid, bbox, timeout_s):
    s, w, n, e = bbox
    return (f'[out:json][timeout:{timeout_s}];area({3600000000 + relid})->.a;'
            f'nwr["amenity"="toilets"](area.a)({s:.6f},{w:.6f},{n:.6f},{e:.6f});out meta center;')


def write_country(iso, name, relid, elements, osm_base):
    payload = {"iso": iso, "relid": relid, "name": name, "osm_base": osm_base,
               "fetched_at": of.now_iso(), "count": len(elements), "elements": elements}
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out = config.RAW_OSM_COUNTRIES / f"{iso}.json.gz"
    tmp = out.with_suffix(".gz.tmp")
    with gzip.open(tmp, "wb", compresslevel=6) as f:
        f.write(raw)
    os.replace(tmp, out)
    return {"status": "ok", "elements": len(elements), "json_bytes": len(raw),
            "gz_bytes": out.stat().st_size, "osm_base": osm_base, "via": "batch"}


def fetch_batch(countries, timeout_s):
    """returns (elements, osm_base) or raises of.OverpassError"""
    q = batch_query(countries, timeout_s)
    d, _ = of._post(q, timeout_s, endpoint_index=0)
    return d.get("elements", []), d.get("osm3s", {}).get("timestamp_osm_base")


def fetch_solo_split(c, timeout_s):
    """큰 나라: bbox 격자로 나누어 받는다. (US 등)"""
    iso, relid = c["iso"], c["relid"]
    b = c["bbox"]
    s, w, n, e = b
    sy, sx = LARGE_SPLIT.get(iso, [1, 1])
    all_els = []
    base = None
    for iy in range(sy):
        for ix in range(sx):
            qs = [s + (n - s) * iy / sy, w + (e - w) * ix / sx, s + (n - s) * (iy + 1) / sy, w + (e - w) * (ix + 1) / sx]
            q = bbox_split_query(relid, qs, timeout_s)
            try:
                d, _ = of._post(q, timeout_s, endpoint_index=0)
                all_els.extend(d.get("elements", []))
                base = d.get("osm3s", {}).get("timestamp_osm_base") or base
                print(f"    {iso} tile {iy},{ix}: {len(d.get('elements', []))} els", flush=True)
            except of.OverpassError as exc:
                print(f"    {iso} tile {iy},{ix} FAILED: {exc}", flush=True)
                raise
    return of.dedupe_elements(all_els), base


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-seconds", type=int, default=250)
    ap.add_argument("--timeout", type=int, default=180)
    ap.add_argument("--delay", type=float, default=0.5)
    ap.add_argument("--solo", default="", help="이 ISO만 단독 질의(디버그)")
    ap.add_argument("--solo-threshold", type=int, default=BIG_SOLO_THRESHOLD)
    ap.add_argument("--batch-target", type=int, default=BATCH_TARGET)
    args = ap.parse_args(argv)

    config.ensure_dirs()
    of.load_state()
    countries = of.load_countries()
    by_iso = {c["iso"]: c for c in countries}
    for c in countries:
        if c["bbox"]:
            of._country_bbox[c["relid"]] = c["bbox"]
    known = load_known_counts()

    remaining = [c for c in countries if of._state.get(c["iso"], {}).get("status") != "ok"]
    if args.solo:
        remaining = [by_iso[s] for s in args.solo.split(",")]
    if not remaining:
        of.print_progress(countries)
        return 0

    # 큰 나라 단독, 작은 나라 묶음
    solo = [c for c in remaining if known.get(c["iso"], 100) >= args.solo_threshold or c["iso"] in LARGE_SPLIT]
    small = [c for c in remaining if c not in solo]
    solo.sort(key=lambda c: -known.get(c["iso"], 100))
    small_batches = []
    cur, cur_sum = [], 0
    for c in small:
        n = known.get(c["iso"], 80)
        if cur and (cur_sum + n > args.batch_target or len(cur) >= BATCH_MAX_COUNTRIES):
            small_batches.append(cur)
            cur, cur_sum = [], 0
        cur.append(c)
        cur_sum += n
    if cur:
        small_batches.append(cur)
    batches = small_batches + [[c] for c in solo]  # 작은 나라 묶음 먼저, 큰 나라 단독은 뒤
    print(f"[batch] remaining={len(remaining)} solo={len(solo)} batches={len(batches)} "
          f"(solo: {','.join(c['iso'] for c in solo)})", flush=True)

    t0 = time.time()
    for bi, batch in enumerate(batches):
        if time.time() - t0 > args.max_seconds:
            print(f"[batch] time budget reached after {bi}/{len(batches)} batches", flush=True)
            break
        if len(batch) == 1:
            c = batch[0]
            tb = time.time()
            try:
                if c["iso"] in LARGE_SPLIT:
                    els, base = fetch_solo_split(c, args.timeout)
                else:
                    try:
                        els, base = fetch_batch([c], args.timeout)
                    except Exception as exc1:  # noqa: BLE001
                        print(f"[batch] {c['iso']} area query failed ({exc1}); bbox split", flush=True)
                        els, base = fetch_solo_split(c, args.timeout)
                els = of.prune_elements(els)
                st = write_country(c["iso"], c["name"], c["relid"], els, base)
                st["elapsed_s"] = round(time.time() - tb, 1)
                of.update_state(c["iso"], **st)
                print(f"[batch] {c['iso']} solo ok n={len(els)} {st['elapsed_s']}s", flush=True)
            except Exception as exc:  # noqa: BLE001
                of.update_state(c["iso"], status="failed", error=repr(exc)[:300])
                print(f"[batch] {c['iso']} solo FAILED: {exc}", flush=True)
            time.sleep(args.delay)
            continue
        tb = time.time()
        try:
            els, base = fetch_batch(batch, args.timeout)
        except Exception as exc:  # noqa: BLE001
            print(f"[batch] {bi} ({len(batch)} countries) FAILED: {exc}", flush=True)
            # 한 국가씩 남겨 다음 실행 때 다시 시도
            time.sleep(2)
            continue
        els = of.dedupe_elements(els)
        per = {c["iso"]: [] for c in batch}
        unattributed = 0
        for e in els:
            lat = e.get("lat") if "lat" in e else e.get("center", {}).get("lat")
            lon = e.get("lon") if "lon" in e else e.get("center", {}).get("lon")
            c = assign_country(lat, lon, batch)
            if c is None:
                unattributed += 1
                continue
            per[c["iso"]].append(e)
        for c in batch:
            pe = of.prune_elements(per[c["iso"]])
            st = write_country(c["iso"], c["name"], c["relid"], pe, base)
            st["elapsed_s"] = round(time.time() - tb, 1)
            st["via"] = "batch"
            st["batch_size"] = len(batch)
            of.update_state(c["iso"], **st)
        print(f"[batch] {bi + 1}/{len(batches)} countries={len(batch)} raw={len(els)} "
              f"attributed={sum(len(v) for v in per.values())} unattributed={unattributed} "
              f"{round(time.time() - tb, 1)}s", flush=True)
        time.sleep(args.delay)

    of.print_progress(countries)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
