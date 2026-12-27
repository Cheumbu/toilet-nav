"""OSM `amenity=toilets` 전 세계 수집 — 국가별 Overpass 질의 + 캐시·재개.

왜 Overpass 국가별 질의인가:
  - 전 세계 플래닛 PBF는 80GB 이상이라 통째 다운로드는 작업 환경(디스크·시간)에 무리.
  - Geofabrik 국가별 PBF(전 국가 합 수십 GB)를 모두 받아 pyosmium 필터링하는 것보다
    `area(id:3600000000+relid)` 국가 경계 질의가 정확하고(국가 귀속 깔끔) 응답이 작다.
  - 2026-12-26 실측: 한국 5,619개 질의 2.6초/2.0MB. 전 세계 532,472개 규모 → 국가별로
    나누어 2슬롯·간격 준수로 호출하면 캐시 가능.
  - 큰 국가가 타임아웃/504 나면 bbox 사분면으로 재귀 분할해 이어서 받는다(중복은 요소 id로 제거).

산출: data/raw/osm/countries/{ISO}.json.gz + data/raw/osm/_fetch_state.json
재개: 이미 status==ok 파일이 있으면 건너뛴다. `--force` 로 다시 받는다.
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import queue
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402

# 2026-12-26 실측: overpass-api.de 빠름(2s), private.coffee 느림(29s), kumi.systems 504 장애.
# overpass-api.de 정책(동시 2슬롯 이하)에 맞춰 두 워커 모두 1순위 엔드포인트를 쓰고,
# 실패 시 private.coffee 로 폴백한다.
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
AREA_QUERY = '[out:json][timeout:{timeout}];area({area_id})->.a;nwr["amenity"="toilets"](area.a);out meta center;'
BBOX_QUERY = ('[out:json][timeout:{timeout}];area({area_id})->.a;'
              'nwr["amenity"="toilets"](area.a)({s},{w},{n},{e});out meta center;')
COUNTRIES_QUERY = '[out:json][timeout:120];rel["ISO3166-1"][boundary="administrative"][admin_level=2];out ids tags bb;'

_headers = {"User-Agent": config.USER_AGENT}
_state_lock = threading.Lock()
_state: dict = {}
_country_bbox: dict[int, list[float]] = {}


# --------------------------------------------------------------------------- state
def state_path() -> Path:
    return config.RAW_OSM / "_fetch_state.json"


def load_state() -> dict:
    global _state
    if state_path().exists():
        _state = json.loads(state_path().read_text(encoding="utf-8"))
    return _state


def save_state() -> None:
    tmp = state_path().with_suffix(".json.tmp")
    tmp.write_text(json.dumps(_state, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, state_path())


def update_state(iso: str, **kw) -> None:
    with _state_lock:
        cur = _state.setdefault(iso, {})
        cur.update(kw)
        cur["updated_at"] = now_iso()
        save_state()


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------------------------------- country list
def load_countries(force: bool = False) -> list[dict]:
    p = config.RAW_OSM / "_country_areas.json"
    if force or not p.exists():
        r = requests.post(ENDPOINTS[0], data={"data": COUNTRIES_QUERY}, headers=_headers, timeout=180)
        r.raise_for_status()
        p.write_bytes(r.content)
    d = json.loads(p.read_bytes())
    out = []
    for el in d["elements"]:
        tags = el.get("tags", {})
        b = el.get("bounds")
        out.append({
            "iso": tags.get("ISO3166-1"),
            "relid": el["id"],
            "name": tags.get("name:en") or tags.get("name") or tags.get("ISO3166-1"),
            "name_ko": tags.get("name:ko"),
            "bbox": [b["minlat"], b["minlon"], b["maxlat"], b["maxlon"]] if b else None,
            "osm_base": d.get("osm3s", {}).get("timestamp_osm_base"),
        })
    out.sort(key=lambda c: c["iso"])
    return out


# --------------------------------------------------------------------------- pruning
KEEP_ELEMENT_KEYS = ("type", "id", "lat", "lon", "center", "timestamp", "version", "tags")


def prune_elements(elements: list[dict]) -> list[dict]:
    """user/uid/changeset 등 불필요·개인식별 소지 필드를 버리고 필요한 것만 남긴다."""
    return [{k: e[k] for k in KEEP_ELEMENT_KEYS if k in e} for e in elements]


def dedupe_elements(elements: list[dict]) -> list[dict]:
    seen = {}
    for e in elements:
        seen[(e["type"], e["id"])] = e
    return list(seen.values())


# --------------------------------------------------------------------------- overpass call
class OverpassError(RuntimeError):
    def __init__(self, msg: str, status: int | None = None):
        super().__init__(msg)
        self.status = status


def _post(query: str, timeout_s: int, endpoint_index: int = 0) -> tuple[dict, int]:
    """두 엔드포인트에 동시에 보내 먼저 200 응답을 준 쪽을 쓴다.

    실측(2026-12-26): overpass-api.de 는 같은 IP 질의를 40~140초 지연시키는 경우가 잦고,
    private.coffee 는 504(빠름)와 200(4~30초)을 번갈아 준다. 경쟁시키면 대기를 줄인다.
    """
    last_exc: Exception | None = None
    for attempt in range(4):
        box: dict[str, object] = {}
        done = threading.Event()

        def go(ep: str) -> None:
            try:
                t0 = time.time()
                r = requests.post(ep, data={"data": query}, headers=_headers, timeout=timeout_s + 30)
                if os.environ.get("OVERPASS_DEBUG"):
                    print(f"    [post] {ep} -> HTTP {r.status_code} {len(r.content)}B {time.time()-t0:.1f}s", flush=True)
                box[ep] = r
                if r.status_code == 200:
                    done.set()
            except Exception as exc:  # noqa: BLE001
                box[ep] = exc

        order = ENDPOINTS[attempt % len(ENDPOINTS):] + ENDPOINTS[:attempt % len(ENDPOINTS)]
        threads = [threading.Thread(target=go, args=(ep,), daemon=True) for ep in order]
        for t in threads:
            t.start()
        # 어느 쪽이든 200 이 오면 즉시 사용. 모두 실패하면 다음 시도.
        deadline = time.time() + timeout_s + 35
        while time.time() < deadline:
            if done.wait(timeout=1.0):
                break
            if all((ep in box) for ep in order):
                break
        for ep, r in box.items():
            if isinstance(r, requests.Response) and r.status_code == 200:
                try:
                    return r.json(), 200
                except ValueError:
                    last_exc = OverpassError(f"non-json response: {r.text[:200]}", 200)
        for ep, r in box.items():
            if isinstance(r, requests.Response):
                last_exc = OverpassError(f"HTTP {r.status_code} {ep} {r.text[:120]}", r.status_code)
            else:
                last_exc = r
        time.sleep(1 + attempt * 2)
    raise OverpassError(f"all endpoints failed: {last_exc!r}")


def fetch_area(relid: int, *, timeout_s: int = 150, endpoint_index: int = 0,
               depth: int = 0, bbox: list[float] | None = None) -> tuple[list[dict], str | None]:
    """국가(또는 bbox 부분) 요소 목록. 큰 질의가 실패하면 bbox 사분면으로 재귀 분할."""
    if bbox is None:
        q = AREA_QUERY.format(area_id=3600000000 + relid, timeout=timeout_s)
    else:
        s, w, n, e = bbox
        q = BBOX_QUERY.format(area_id=3600000000 + relid, timeout=timeout_s, s=f"{s:.6f}", w=f"{w:.6f}", n=f"{n:.6f}", e=f"{e:.6f}")
    try:
        d, _ = _post(q, timeout_s, endpoint_index)
        return d.get("elements", []), d.get("osm3s", {}).get("timestamp_osm_base")
    except OverpassError:
        if bbox is None:
            c = _country_bbox.get(relid)
            if depth >= 4 or not c:
                raise
            return _split_fetch(relid, c, timeout_s, endpoint_index, 0)
        if depth >= 4 or (bbox[2] - bbox[0]) < 0.25 or (bbox[3] - bbox[1]) < 0.25:
            raise
        return _split_fetch(relid, bbox, timeout_s, endpoint_index, depth)


def _split_fetch(relid: int, bbox: list[float], timeout_s: int, endpoint_index: int,
                 depth: int) -> tuple[list[dict], str | None]:
    s, w, n, e = bbox
    mlat, mlon = (s + n) / 2, (w + e) / 2
    quads = [[s, w, mlat, mlon], [s, mlon, mlat, e], [mlat, w, n, mlon], [mlat, mlon, n, e]]
    all_els: list[dict] = []
    base = None
    ok_quads = 0
    for qb in quads:
        try:
            els, b = fetch_area(relid, timeout_s=timeout_s, endpoint_index=endpoint_index,
                                depth=depth + 1, bbox=qb)
            all_els.extend(els)
            base = b or base
            ok_quads += 1
        except OverpassError as exc:
            print(f"    quad failed {relid} {qb}: {exc}", flush=True)
    if ok_quads == 0:
        raise OverpassError("all quads failed")
    return dedupe_elements(all_els), base


def fetch_country(c: dict, timeout_s: int, endpoint_index: int) -> dict:
    iso = c["iso"]
    relid = c["relid"]
    t0 = time.time()
    try:
        els, base = fetch_area(relid, timeout_s=timeout_s, endpoint_index=endpoint_index)
        els = prune_elements(dedupe_elements(els))
        payload = {"iso": iso, "relid": relid, "name": c["name"], "osm_base": base,
                   "fetched_at": now_iso(), "count": len(els), "elements": els}
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        out = config.RAW_OSM_COUNTRIES / f"{iso}.json.gz"
        tmp = out.with_suffix(".gz.tmp")
        with gzip.open(tmp, "wb", compresslevel=6) as f:
            f.write(raw)
        os.replace(tmp, out)
        return {"status": "ok", "elements": len(els), "json_bytes": len(raw), "gz_bytes": out.stat().st_size,
                "osm_base": base, "elapsed_s": round(time.time() - t0, 1)}
    except Exception as exc:  # noqa: BLE001
        return {"status": "failed", "error": repr(exc)[:300], "elapsed_s": round(time.time() - t0, 1)}


def print_progress(countries: list[dict]) -> None:
    ok = [c for c in countries if _state.get(c["iso"], {}).get("status") == "ok"]
    failed = [c["iso"] for c in countries if _state.get(c["iso"], {}).get("status") not in (None, "ok")]
    elems = sum(_state.get(c["iso"], {}).get("elements", 0) for c in ok)
    gz = sum(_state.get(c["iso"], {}).get("gz_bytes", 0) for c in ok)
    print(f"[osm] progress: {len(ok)}/{len(countries)} countries, elements={elems}, gz={gz/1e6:.1f}MB, "
          f"failed/incomplete={failed}", flush=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="OSM amenity=toilets 국가별 Overpass 수집(캐시·재개)")
    ap.add_argument("--max-seconds", type=int, default=240, help="이번 실행의 시간 예산(초)")
    ap.add_argument("--workers", type=int, default=2, help="동시 질의 수(Overpass 정책: 2 슬롯 이하)")
    ap.add_argument("--delay", type=float, default=1.0, help="요청 시작 사이 최소 간격(초)")
    ap.add_argument("--timeout", type=int, default=150, help="Overpass 질의 timeout 파라미터(초)")
    ap.add_argument("--only", default="", help="쉼표 ISO 목록만")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args(argv)

    config.ensure_dirs()
    load_state()
    countries = load_countries()
    for c in countries:
        if c["bbox"]:
            _country_bbox[c["relid"]] = c["bbox"]
    only = {s.strip().upper() for s in args.only.split(",") if s.strip()}

    todo = []
    for c in countries:
        if only and c["iso"] not in only:
            continue
        st = _state.get(c["iso"], {})
        if not args.force and st.get("status") == "ok":
            continue
        todo.append(c)

    total = len(countries)
    done0 = sum(1 for c in countries if _state.get(c["iso"], {}).get("status") == "ok")
    print(f"[osm] countries={total} done={done0} todo={len(todo)} workers={args.workers} "
          f"max_seconds={args.max_seconds}", flush=True)
    if not todo:
        print_progress(countries)
        return 0

    q: "queue.Queue[tuple[int, dict]]" = queue.Queue()
    for i, c in enumerate(todo):
        q.put((i, c))
    deadline = time.time() + args.max_seconds
    stats = {"done": 0, "ok": 0, "elems": 0, "lock": threading.Lock()}
    pace_lock = threading.Lock()
    last_start = [0.0]

    def worker(slot: int) -> None:
        while True:
            if time.time() >= deadline:
                return
            try:
                idx, c = q.get_nowait()
            except queue.Empty:
                return
            # 요청 간격 준수(전역 최소 간격)
            with pace_lock:
                wait = args.delay - (time.time() - last_start[0])
                if wait > 0:
                    time.sleep(wait)
                last_start[0] = time.time()
            try:
                res = fetch_country(c, args.timeout, endpoint_index=0)
            except Exception as exc:  # noqa: BLE001
                res = {"status": "failed", "error": repr(exc)[:300]}
            update_state(c["iso"], **res)
            with stats["lock"]:
                stats["done"] += 1
                if res["status"] == "ok":
                    stats["ok"] += 1
                    stats["elems"] += res.get("elements", 0)
                if res["status"] != "ok" or stats["done"] % 10 == 0:
                    print(f"[osm] {c['iso']} {c['name']}: {res['status']} n={res.get('elements')} "
                          f"gz={res.get('gz_bytes')} {res.get('elapsed_s')}s | this-run {stats['done']}/{len(todo)} "
                          f"elems={stats['elems']}", flush=True)

    threads = [threading.Thread(target=worker, args=(i,), daemon=True) for i in range(max(1, args.workers))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=max(1.0, deadline - time.time() + 5))
    alive = [t for t in threads if t.is_alive()]
    if alive:
        print(f"[osm] time budget reached ({args.max_seconds}s): {len(alive)} in-flight request(s) abandoned; "
              f"they will be retried next run.", flush=True)
    print_progress(countries)
    os._exit(0) if alive else None
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
