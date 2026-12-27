"""한국 간선 도로(roads) OSM 수집 — Overpass API, 0.5° 셀 단위 순차·캐시·재개.

- 대상: `highway` ∈ motorway / trunk / primary / secondary / tertiary (+ 각 `_link`)
- 셀: 0.5° 격자. 시설(화장실)이 있는 셀 + 인접 1셀(8방향)을 덮는 마스크로 한국 범위만 선택.
- 예의: 한 번에 한 요청, 기본 1.5초 간격, `[timeout:180]`, HTTP 429/5xx/타임아웃 시 지수 백오프 재시도·
  대체 엔드포인트(overpass.kumi.systems). 캐시가 있으면 건너뛴다(재개 가능).
- 캐시: `data/raw/osm/roads/cells/<bkey>.json.gz` + `data/raw/osm/roads/_state.json`
- 실패는 `_state.json` 에 남기고 0으로 덮지 않는다(가짜 데이터 금지). `--max-seconds` 로 호출을 잘라 반복한다.

사용:
  python3 src/toiletnav/roads_fetch.py --max-seconds 250
  python3 src/toiletnav/roads_fetch.py --retry-failed --max-seconds 250
  python3 src/toiletnav/roads_fetch.py --list-cells
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402

KST = timezone(timedelta(hours=9))
CELL_DEG = 0.5
ROADS_DIR = config.RAW_OSM / "roads"
CELLS_DIR = ROADS_DIR / "cells"
STATE_PATH = ROADS_DIR / "_state.json"

# 한국 범위(제주·울릉도 포함) — 시설 마스크를 이 상자로 자른다
KR_LAT_MIN, KR_LAT_MAX = 33.0, 39.0
KR_LON_MIN, KR_LON_MAX = 124.0, 133.0

HIGHWAY_RE = "^(motorway|trunk|primary|secondary|tertiary)(_link)?$"
ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
UA = "toilet-nav-roads-build/0.1 (one-off KR arterial extract; G2 public toilet app; polite sequential)"


def cell_bounds(la: int, lo: int) -> tuple[float, float, float, float]:
    """0.5° 셀 (latIdx, lonIdx) → (s, w, n, e) — 위도·경도 양수 범위(한국)."""
    s, w = la * CELL_DEG, lo * CELL_DEG
    return (round(s, 4), round(w, 4), round(s + CELL_DEG, 4), round(w + CELL_DEG, 4))


def cell_key(la: int, lo: int) -> str:
    return f"n{la}_e{lo}"


def key_to_cell(key: str) -> tuple[int, int]:
    a, b = key.split("_")
    return int(a[1:]), int(b[1:])


def select_cells() -> list[tuple[int, int]]:
    """시설(화장실) 셀 + 인접 1셀 마스크(한국 상자 안)."""
    pts: list[tuple[float, float]] = []
    merged = config.MERGED / "facilities.jsonl.gz"
    if merged.exists():
        with gzip.open(merged, "rt", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                r = json.loads(line)
                if r.get("region") == "kr":
                    pts.append((float(r["lat"]), float(r["lon"])))
    cells: set[tuple[int, int]] = set()
    for la, lo in pts:
        cells.add((math.floor(la / CELL_DEG), math.floor(lo / CELL_DEG)))
    dil: set[tuple[int, int]] = set()
    for a, b in cells:
        for da in (-1, 0, 1):
            for db in (-1, 0, 1):
                na, nb = a + da, b + db
                if (KR_LAT_MIN <= na * CELL_DEG < KR_LAT_MAX) and (KR_LON_MIN <= nb * CELL_DEG < KR_LON_MAX):
                    dil.add((na, nb))
    return sorted(dil)


def load_state() -> dict:
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {"cells": {}, "updated_at": None}


def save_state(state: dict) -> None:
    state["updated_at"] = datetime.now(KST).isoformat(timespec="seconds")
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(STATE_PATH)


def cell_query(s: float, w: float, n: float, e: float, timeout: int = 180) -> str:
    return (f"[out:json][timeout:{timeout}];"
            f'way["highway"~"{HIGHWAY_RE}"]({s},{w},{n},{e});'
            f"out geom;")


def fetch_one(q: str, timeout_s: int = 210) -> tuple[bytes, dict]:
    """엔드포인트 순환·백오프 재시도. (response_bytes, meta) 반환, 실패는 예외."""
    last_err: Exception | None = None
    for attempt in range(3):
        endpoint = ENDPOINTS[attempt % len(ENDPOINTS)]
        if attempt > 0:
            time.sleep([3, 10, 25][attempt - 1])
        data = urllib.parse.urlencode({"data": q}).encode("utf-8")
        req = urllib.request.Request(endpoint, data=data, headers={"User-Agent": UA})
        try:
            t0 = time.time()
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                blob = resp.read()
                elapsed = round(time.time() - t0, 1)
            # Overpass 오류 메시지(JSON 이지만 elements 없음) 감지
            head = blob[:200]
            if b'"remark"' in head and b'"elements"' not in blob[:4096]:
                raise RuntimeError("overpass remark: " + head.decode("utf-8", "replace"))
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


def parse_response(blob: bytes) -> dict:
    d = json.loads(blob)
    els = d.get("elements", [])
    ways = [e for e in els if e.get("type") == "way" and e.get("geometry")]
    osm_base = (d.get("osm3s") or {}).get("timestamp_osm_base")
    return {"ways": len(ways), "elements": len(els), "osm_base": osm_base}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-seconds", type=float, default=250.0, help="이번 호출에서 수집할 최대 시간(초). 0=무제한")
    ap.add_argument("--sleep", type=float, default=1.5, help="요청 사이 간격(초)")
    ap.add_argument("--timeout", type=int, default=180, help="Overpass 질의 timeout(초)")
    ap.add_argument("--retry-failed", action="store_true", help="이전 실패 셀만 다시 시도")
    ap.add_argument("--cells", default="", help="쉼표로 구분한 셀 키만 수집(예: n70_e258)")
    ap.add_argument("--list-cells", action="store_true")
    args = ap.parse_args(argv)

    CELLS_DIR.mkdir(parents=True, exist_ok=True)
    cells = select_cells()
    if args.cells:
        cells = [key_to_cell(k.strip()) for k in args.cells.split(",") if k.strip()]
    if args.list_cells:
        print(json.dumps([cell_key(a, b) for a, b in cells], ensure_ascii=False))
        return 0

    state = load_state()
    state.setdefault("cells", {})
    t_start = time.time()
    todo = []
    for la, lo in cells:
        key = cell_key(la, lo)
        st = state["cells"].get(key)
        cached = (CELLS_DIR / f"{key}.json.gz").exists()
        if cached and st and st.get("status") in ("ok", "empty"):
            continue
        if args.retry_failed and st and st.get("status") != "error":
            continue
        todo.append((key, la, lo))
    print(f"[roads-fetch] cells={len(cells)} cached={len(cells) - len(todo)} todo={len(todo)}", flush=True)

    fetched = 0
    failed = 0
    for i, (key, la, lo) in enumerate(todo):
        if args.max_seconds and (time.time() - t_start) > args.max_seconds:
            print(f"[roads-fetch] time budget reached after {fetched} cells; {len(todo) - i} left", flush=True)
            break
        s, w, n, e = cell_bounds(la, lo)
        q = cell_query(s, w, n, e, args.timeout)
        try:
            blob, meta = fetch_one(q)
            info = parse_response(blob)
            gz = gzip.compress(blob, compresslevel=6, mtime=0)
            tmp = CELLS_DIR / f"{key}.json.gz.tmp"
            tmp.write_bytes(gz)
            tmp.replace(CELLS_DIR / f"{key}.json.gz")
            state["cells"][key] = {
                "status": "ok" if info["ways"] > 0 else "empty",
                "bbox": [s, w, n, e], "ways": info["ways"], "elements": info["elements"],
                "raw_bytes": len(blob), "gz_bytes": len(gz), "osm_base": info["osm_base"],
                "fetched_at": datetime.now(KST).isoformat(timespec="seconds"), **meta,
            }
            fetched += 1
            print(f"[roads-fetch] {key} bbox={s},{w},{n},{e} ways={info['ways']} raw={len(blob)//1024}KB "
                  f"gz={len(gz)//1024}KB {meta['elapsed_s']}s", flush=True)
        except Exception as exc:  # noqa: BLE001
            failed += 1
            state["cells"][key] = {
                "status": "error", "bbox": [s, w, n, e], "error": str(exc)[:300],
                "tried_at": datetime.now(KST).isoformat(timespec="seconds"),
            }
            print(f"[roads-fetch] {key} ERROR {exc}", flush=True)
        save_state(state)
        time.sleep(args.sleep)

    done = sum(1 for k in state["cells"] if state["cells"][k].get("status") in ("ok", "empty"))
    errs = [k for k in state["cells"] if state["cells"][k].get("status") == "error"]
    total_ways = sum(state["cells"][k].get("ways", 0) for k in state["cells"] if state["cells"][k].get("status") == "ok")
    print(json.dumps({"fetched_now": fetched, "failed_now": failed, "cells_done": done, "cells_total": len(cells),
                      "errors": errs[:20], "error_count": len(errs), "ways_sum": total_ways,
                      "elapsed_s": round(time.time() - t_start, 1)}, ensure_ascii=False))
    return 0 if not errs else 2


if __name__ == "__main__":
    raise SystemExit(main())
