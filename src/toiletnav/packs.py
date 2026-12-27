"""격자 팩 빌드: 0.01° 셀 → 0.05° 타일 → 지역 팩 → 지역 인덱스 → manifest.

구조:
  dist/manifest.json                       최신 매니페스트(마지막에 갱신)
  dist/regions/<cc>/index.json             지역 인덱스: 타일(0.05°)→팩 id, 팩 목록(파일명·해시·크기)
  dist/regions/<cc>/packs/<packid>.<sha12>.json.gz   내용 해시 파일명(불변)
  dist/v/<version>/manifest.json           버전별 매니페스트 스냅샷(2버전 보관)
  dist/v/<version>/regions/<cc>/index.json 버전별 인덱스 스냅샷
  dist/state/region_versions.json         지역별 data_version(내용 바뀐 지역만 올림)

팩 JSON:
  {"p": packid, "v": data_version(지역), "cell": 0.01, "tiles": [...],
   "items": [[id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair,
              changing_table, source_refs, source_updated_at, location_confidence], ...]}
  → 항목의 data_version 은 팩의 "v" 를 따른다(항목마다 반복하지 않음).

크기 목표: 팩 gzip 20~80KB(목표 60KB, 상한 200KB), 지역 인덱스 ≤10KB(raw, 목표).
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config, layers  # noqa: E402
from toiletnav.geo import tile_index, tile_key_from_index  # noqa: E402

KST = timezone(timedelta(hours=9))
ITEM_COLUMNS = ["id", "lat", "lon", "name", "access", "opening_hours", "timezone", "fee",
                "wheelchair", "changing_table", "source_refs", "source_updated_at", "location_confidence"]
PACK_TARGET = config.PACK_TARGET_GZ_BYTES
PACK_CAP = config.PACK_CAP_GZ_BYTES


def gz(data: bytes, level: int = 6) -> bytes:
    return gzip.compress(data, compresslevel=level, mtime=0)


def item_row(it: dict) -> list:
    return [it.get(c) for c in ITEM_COLUMNS]


def item_hash(it: dict) -> str:
    return hashlib.sha256(json.dumps(item_row(it), ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def region_content_hash(items: list[dict]) -> str:
    """내용 지문 — 순서 무관(id 정렬) 및 data_version 제외."""
    h = hashlib.sha256()
    for sid, ih in sorted((it["id"], item_hash(it)) for it in items):
        h.update(sid.encode())
        h.update(b":")
        h.update(ih[:16].encode())
        h.update(b"\n")
    return h.hexdigest()


def pack_id_for(ids: list[str]) -> str:
    h = hashlib.sha1("\n".join(sorted(ids)).encode()).hexdigest()[:10]
    return "p" + h


def pack_bytes(pack_id: str, data_version: str, tiles: list[str], item_strs: list[str]) -> bytes:
    head = (f'{{"p":"{pack_id}","v":"{data_version}","cell":0.01,"tiles":'
            + json.dumps(tiles, separators=(",", ":")) + ',"items":[')
    body = ",".join(item_strs)
    return (head + body + "]}").encode("utf-8")


# --------------------------------------------------------------------------- pack building
def build_region_packs(region: str, items: list[dict], data_version: str) -> tuple[dict, dict[str, bytes], dict]:
    """지역 팩들 + 지역 인덱스 dict 반환. (index, {filename: gzbytes}, stats)

    방식: 0.05° 타일 단위로 묶고, 타일을 (위도,경도) 행 순서로 정렬해 이어 붙이며
    팩 gzip 크기가 목표(PACK_TARGET=60KB)에 닿을 때까지 팩 하나에 담는다.
    타일 하나가 상한(200KB)을 넘으면 0.01° 셀로 나눠 분할한다.
    팩마다 bbox 를 인덱스에 두어 클라이언트가 위치 주변 팩을 고를 수 있게 한다.
    """
    by_tile: dict[tuple[int, int], list[dict]] = defaultdict(list)
    for it in items:
        by_tile[tile_index(it["lat"], it["lon"])].append(it)

    tile_strs: dict[tuple[int, int], list[str]] = {}
    tile_bbox: dict[tuple[int, int], list[float]] = {}
    for tk, lst in by_tile.items():
        lst.sort(key=lambda x: x["id"])
        tile_strs[tk] = [json.dumps(item_row(x), ensure_ascii=False, separators=(",", ":")) for x in lst]
        tile_bbox[tk] = [min(x["lat"] for x in lst), min(x["lon"] for x in lst),
                         max(x["lat"] for x in lst), max(x["lon"] for x in lst)]

    packs: list[dict] = []
    pack_files: dict[str, bytes] = {}
    stats = {"tiles": len(by_tile), "packs": 0, "split_tiles": 0, "max_pack": 0, "min_pack": 10**9,
             "items_in_multi_tile_packs": 0}

    def emit_pack(tks: list[tuple[int, int]], strs: list[str], ids: list[str], bbox: list[float]) -> str:
        pid = pack_id_for(ids)
        data = pack_bytes(pid, data_version, [tile_key_from_index(a, b) for a, b in tks], strs)
        blob = gz(data, 6)
        sha = hashlib.sha256(blob).hexdigest()[:12]
        fname = f"packs/{pid}.{sha}.json.gz"
        packs.append({"p": pid, "f": fname, "b": len(blob), "n": len(ids),
                      "bb": [round(v, 4) for v in bbox]})
        pack_files[fname] = blob
        stats["packs"] += 1
        stats["max_pack"] = max(stats["max_pack"], len(blob))
        stats["min_pack"] = min(stats["min_pack"], len(blob))
        return pid

    def split_tile(tk: tuple[int, int]) -> None:
        """타일 하나가 상한을 넘을 때 0.01° 셀로 나눠 팩 분할."""
        stats["split_tiles"] += 1
        cells: dict[tuple[int, int], list[dict]] = defaultdict(list)
        for it in by_tile[tk]:
            cells[(int((it["lat"] + 90) * 100), int((it["lon"] + 180) * 100))].append(it)
        cur_strs, cur_ids, cur_bb = [], [], None
        for ck in sorted(cells):
            lst = sorted(cells[ck], key=lambda x: x["id"])
            strs = [json.dumps(item_row(x), ensure_ascii=False, separators=(",", ":")) for x in lst]
            cbb = [min(x["lat"] for x in lst), min(x["lon"] for x in lst),
                   max(x["lat"] for x in lst), max(x["lon"] for x in lst)]
            if cur_strs:
                blob = gz(pack_bytes("ptmp", data_version, [tile_key_from_index(*tk)], cur_strs + strs), 6)
                if len(blob) > PACK_TARGET:
                    emit_pack([tk], cur_strs, cur_ids, cur_bb)
                    cur_strs, cur_ids, cur_bb = strs, [x["id"] for x in lst], cbb
                    continue
            cur_strs += strs
            cur_ids += [x["id"] for x in lst]
            cur_bb = cbb if cur_bb is None else [min(cur_bb[0], cbb[0]), min(cur_bb[1], cbb[1]),
                                                  max(cur_bb[2], cbb[2]), max(cur_bb[3], cbb[3])]
        if cur_strs:
            emit_pack([tk], cur_strs, cur_ids, cur_bb)

    # 목표 60KB gzip ≈ 원문 240KB (실측 비율 0.19~0.25). 타일을 더할 때마다 gzip 하지 않고
    # 원문 길이로 먼저 자른 뒤, 팩을 닫을 때 한 번만 gzip 해서 상한(200KB)을 넘으면 꼬리 타일을 떼어낸다.
    TARGET_RAW = 240_000
    pending: list[tuple[list[tuple[int, int]], list[str], list[str], list[float] | None]] = []

    def close_pack(tks, strs, ids, bb):
        """gzip 해서 상한 이하가 될 때까지 꼬리 타일을 떼어 다음 팩으로 넘긴다."""
        while tks:
            blob = gz(pack_bytes("ptmp", data_version, [tile_key_from_index(*t) for t in tks], strs), 6)
            if len(blob) <= PACK_CAP or len(tks) == 1:
                emit_pack(tks, strs, ids, bb)
                return
            # 꼬리 타일 하나 떼어내기
            last_tk = tks.pop()
            last_strs = tile_strs[last_tk]
            n_last = len(last_strs)
            strs = strs[:-n_last]
            ids = ids[:-n_last]
            b_all = [tile_bbox[t] for t in tks]
            bb = [min(b[0] for b in b_all), min(b[1] for b in b_all), max(b[2] for b in b_all), max(b[3] for b in b_all)]
            pending.append(([last_tk], list(last_strs), [x["id"] for x in by_tile[last_tk]], list(tile_bbox[last_tk])))

    cur_tks: list[tuple[int, int]] = []
    cur_strs: list[str] = []
    cur_ids: list[str] = []
    cur_bb: list[float] | None = None
    cur_raw = 0

    def drain_pending():
        nonlocal cur_tks, cur_strs, cur_ids, cur_bb, cur_raw
        while pending:
            tks, strs, ids, bb = pending.pop(0)
            if cur_strs:
                close_pack(cur_tks, cur_strs, cur_ids, cur_bb)
                cur_tks, cur_strs, cur_ids, cur_bb, cur_raw = [], [], [], None, 0
            close_pack(tks, strs, ids, bb)

    for tk in sorted(by_tile, key=lambda t: (t[0], t[1])):
        single = gz(pack_bytes("ptmp", data_version, [tile_key_from_index(*tk)], tile_strs[tk]), 6)
        if len(single) > PACK_CAP:
            if cur_strs:
                close_pack(cur_tks, cur_strs, cur_ids, cur_bb)
                cur_tks, cur_strs, cur_ids, cur_bb, cur_raw = [], [], [], None, 0
            drain_pending()
            split_tile(tk)
            continue
        tile_raw = sum(len(x) for x in tile_strs[tk]) + 1
        if cur_strs and cur_raw + tile_raw > TARGET_RAW:
            close_pack(cur_tks, cur_strs, cur_ids, cur_bb)
            cur_tks, cur_strs, cur_ids, cur_bb, cur_raw = [], [], [], None, 0
            drain_pending()
        cur_tks.append(tk)
        cur_strs += tile_strs[tk]
        cur_ids += [x["id"] for x in by_tile[tk]]
        cur_raw += tile_raw
        b = tile_bbox[tk]
        cur_bb = list(b) if cur_bb is None else [min(cur_bb[0], b[0]), min(cur_bb[1], b[1]),
                                                  max(cur_bb[2], b[2]), max(cur_bb[3], b[3])]
    if cur_strs:
        close_pack(cur_tks, cur_strs, cur_ids, cur_bb)
    drain_pending()

    index = {
        "region": region,
        "name": None,
        "data_version": data_version,
        "cell_deg": 0.01,
        "tile_deg": 0.05,
        "count": len(items),
        "columns": ITEM_COLUMNS,
        "packs": packs,
    }
    return index, pack_files, stats


# --------------------------------------------------------------------------- versioning
def load_merged(path: Path) -> dict[str, list[dict]]:
    regions: dict[str, list[dict]] = defaultdict(list)
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            it = json.loads(line)
            regions[it.get("region") or "zz"].append(it)
    return regions


def write_atomic(p: Path, data: bytes) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, p)


def build_manifest_extra(layer: str) -> dict:
    """레이어별 manifest 확장 필드(layer·dataset·license·attribution)."""
    return layers.manifest_fields(layer)


def write_layer_license_files(dist_root: Path, layer: str) -> list[str]:
    """레이어 배포 루트에 출처·라이선스 문서를 둔다(레이어별 문구)."""
    files = {
        "ATTRIBUTION.md": layers.layer_attribution_md(layer),
        ("LICENSE-DATA.md" if layer == layers.LAYER_ODBL else "LICENSE-NOTICE.md"): layers.layer_license_notice_md(layer),
    }
    for name, text in files.items():
        write_atomic(dist_root / name, text.encode("utf-8"))
    return sorted(files)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", default=None)
    ap.add_argument("--version", default="", help="비우면 오늘 날짜 KST 기준 자동(YYYY.MM.DD.N)")
    ap.add_argument("--date", default="", help="data_version 날짜 접두(기본 오늘 KST)")
    ap.add_argument("--layer", choices=list(layers.LAYERS), default=None,
                    help="라이선스 레이어만 빌드(dist/<layer>/). 생략 시 기존 혼합 빌드(레거시)")
    ap.add_argument("--out-dir", default=None, help="--layer 배포 루트(기본 dist/<layer>)")
    args = ap.parse_args(argv)

    layer = args.layer
    ld = layers.layer_def(layer) if layer else None
    if layer:
        dist_root = Path(args.out_dir) if args.out_dir else layers.layer_dist_dir(layer)
        input_path = Path(args.input) if args.input else layers.layer_dir(layer) / "facilities.jsonl.gz"
        report_prefix = f"build_{layer}_"
    else:
        dist_root = config.DIST
        input_path = Path(args.input) if args.input else config.MERGED / "facilities.jsonl.gz"
        report_prefix = "build_"

    config.ensure_dirs()
    t_start = time.time()
    now_kst = datetime.now(KST)
    date_str = args.date or now_kst.strftime("%Y.%m.%d")
    state_path = dist_root / "state" / "region_versions.json"
    state: dict = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {"regions": {}, "versions": []}

    # 버전 번호: 같은 날짜의 다음 번호
    same_day = [v for v in state.get("versions", []) if v.startswith(date_str + ".")]
    next_seq = max([int(v.rsplit(".", 1)[1]) for v in same_day], default=0) + 1
    version = args.version or f"{date_str}.{next_seq}"
    print(f"[packs] layer={layer or '(legacy)'} version={version} input={input_path} out={dist_root}", flush=True)

    regions = load_merged(input_path)
    country_names = {}
    ca = config.RAW_OSM / "_country_areas.json"
    if ca.exists():
        for el in json.loads(ca.read_bytes()).get("elements", []):
            tags = el.get("tags", {})
            iso = (tags.get("ISO3166-1") or "").lower()
            if iso:
                country_names[iso] = tags.get("name:ko") or tags.get("name") or iso.upper()

    manifest_regions = {}
    vdir = dist_root / "versions" / version
    total_items = 0
    t_build = time.time()
    for region in sorted(regions):
        items = regions[region]
        total_items += len(items)
        rhash = region_content_hash(items)
        rs = state["regions"].get(region)
        if rs and rs.get("content_hash") == rhash and rs.get("data_version"):
            dv = rs["data_version"]
            # 변경 없음 → 최신 인덱스 재사용(복사)
            src_index = dist_root / "regions" / region / "index.json"
            index = json.loads(src_index.read_text(encoding="utf-8"))
            n_packs = len(index["packs"]); n_bytes = sum(p["b"] for p in index["packs"])
            unchanged = True
        else:
            seq = (rs.get("seq", 0) if rs else 0) + 1
            dv = f"{region}-{date_str}.{seq}"
            index, pack_files, pstats = build_region_packs(region, items, dv)
            index["name"] = country_names.get(region, region.upper())
            if layer:
                index.update(ld["index_layer_fields"])
                index["dataset"] = ld["dataset"]
                index["license"] = ld["license"]
                index["source_note"] = ld["source_note"]
            pdir = dist_root / "regions" / region / "packs"
            pdir.mkdir(parents=True, exist_ok=True)
            for fname, blob in pack_files.items():
                target = dist_root / "regions" / region / fname
                if not target.exists():
                    write_atomic(target, blob)
            write_atomic(dist_root / "regions" / region / "index.json",
                         json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode())
            state["regions"][region] = {"data_version": dv, "content_hash": rhash, "seq": seq,
                                        "items": len(items), "packs": len(index["packs"]),
                                        "updated_at": now_kst.isoformat(timespec="seconds")}
            n_packs = len(index["packs"]); n_bytes = sum(p["b"] for p in index["packs"])
            unchanged = False
        # 버전 스냅샷 (인덱스 사본)
        snap = vdir / "regions" / region / "index.json"
        write_atomic(snap, json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode())
        manifest_regions[region] = {
            "name": index.get("name") or country_names.get(region, region.upper()),
            "data_version": dv,
            "index": f"regions/{region}/index.json",
            "index_v": f"versions/{version}/regions/{region}/index.json" if layer else f"v/{version}/regions/{region}/index.json",
            "packs": n_packs, "items": len(items), "pack_bytes": n_bytes,
            "unchanged_in_this_version": unchanged,
        }
        if not unchanged:
            print(f"[packs] {region}: data_version={dv} items={len(items)} packs={n_packs} "
                  f"gz={n_bytes/1024:.1f}KB ({time.time()-t_build:.1f}s)", flush=True)
    print(f"[packs] region build done in {time.time()-t_build:.1f}s; total_items={total_items}", flush=True)

    osm_state = json.loads((config.RAW_OSM / "_fetch_state.json").read_text(encoding="utf-8"))
    osm_base = max((v.get("osm_base") or "") for v in osm_state.values() if isinstance(v, dict)) or None
    manifest = {
        "dataset": "toilet-nav",
        "schema_version": 1,
        "version": version,
        "data_version": version,
        "generated_at": now_kst.isoformat(timespec="seconds"),
        "osm_base": osm_base,
        "cell_deg": 0.01,
        "tile_deg": 0.05,
        "columns": ITEM_COLUMNS,
        "pack_item_fields_note": "각 항목의 data_version 은 팩의 v(지역 data_version)를 따른다.",
        "attribution": {
            "osm": "© OpenStreetMap contributors — ODbL 1.0 (https://www.openstreetmap.org/copyright)",
            "public_kr": "행정안전부 공중화장실정보(이용허락 제한 없음) · 서울특별시 스마트서울맵 공중화장실(공공누리 제1유형) · "
                         "서울특별시 공중화장실 위치정보 OA-22586(공공누리 제1유형) · 서울교통공사 역사공중화장실정보(이용허락 제한 없음) · "
                         "제주특별자치도 제주시 공중화장실(이용허락 제한 없음) · 부산광역시 동래구 개방화장실 현황(이용허락 제한 없음) · "
                         "부산광역시 갈맷길 화장실정보(이용허락 제한 없음)",
            "derived_db": "ODbL 1.0 (Share-Alike) — 파생 데이터베이스 공개",
        },
        "license": {"osm": "ODbL-1.0", "derived_database": "ODbL-1.0", "public_kr": "출처표시(공공누리 1유형)·제한 없음"},
        "stats": {"regions": len(manifest_regions), "items": total_items,
                  "packs": sum(r["packs"] for r in manifest_regions.values()),
                  "pack_bytes": sum(r["pack_bytes"] for r in manifest_regions.values())},
        "regions": dict(sorted(manifest_regions.items())),
    }
    if layer:
        # 라이선스 레이어: layer·dataset·license(문자열)·attribution 분리 기재(혼합 문구 금지)
        manifest["dataset"] = ld["dataset"]
        manifest["layer"] = ld["layer"]
        manifest["license"] = ld["license"]
        manifest["attribution"] = dict(layers.ATTRIBUTION[layer])
        manifest["license_components"] = dict(layers.LICENSE_COMPONENTS[layer])
        manifest["source_note"] = ld["source_note"]
        if layer == layers.LAYER_PUBLIC_SEOUL:
            manifest["seoul_kogl_sources"] = [dict(x) for x in layers.SEOUL_KOGL_SOURCES]
        manifest["osm_base"] = osm_base if ld["include_osm"] else None
        manifest["pack_item_fields_note"] = "각 항목의 data_version 은 팩의 v(지역 data_version)를 따른다. " \
                                           "레이어 라이선스는 manifest 의 layer·license 를 따른다."
        write_layer_license_files(dist_root, layer)
    manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=None, separators=(",", ":")).encode()
    write_atomic(vdir / "manifest.json", manifest_bytes)
    # 최신 매니페스트는 마지막에 갱신
    write_atomic(dist_root / "manifest.json", manifest_bytes)
    write_atomic(dist_root / "manifest.json.gz", gzip.compress(manifest_bytes, compresslevel=6, mtime=0))

    versions = state.get("versions", [])
    if version not in versions:
        versions.append(version)
    # 오래된 버전 정리(최신 KEEP_VERSIONS 개 보관)
    keep = versions[-config.KEEP_VERSIONS:]
    removed_versions = [v for v in versions if v not in keep]
    for v in removed_versions:
        d = dist_root / "versions" / v
        if d.exists():
            shutil.rmtree(d)
    state["versions"] = keep
    state["latest"] = version
    write_atomic(state_path, json.dumps(state, ensure_ascii=False, indent=1).encode())

    # 팩 GC: 보관 버전들의 인덱스가 참조하지 않는 팩 파일 삭제
    referenced: dict[str, set[str]] = defaultdict(set)
    for v in keep:
        for idxf in (dist_root / "versions" / v / "regions").glob("*/index.json"):
            region = idxf.parent.name
            idx = json.loads(idxf.read_text(encoding="utf-8"))
            for p in idx.get("packs", []):
                referenced[region].add(Path(p["f"]).name)
    gc_removed = 0
    for pdir in (dist_root / "regions").glob("*/packs"):
        region = pdir.parent.name
        keep_names = referenced.get(region, set())
        for f in pdir.iterdir():
            if f.name not in keep_names:
                f.unlink()
                gc_removed += 1

    size_report = {
        "version": version,
        "layer": layer,
        "versions_kept": keep,
        "removed_versions": removed_versions,
        "gc_removed_packs": gc_removed,
        "total_items": total_items,
        "regions": len(manifest_regions),
        "packs": manifest["stats"]["packs"],
        "pack_bytes": manifest["stats"]["pack_bytes"],
        "elapsed_s": round(time.time() - t_start, 1),
        "manifest_sha256": hashlib.sha256(manifest_bytes).hexdigest(),
    }
    (config.REPORTS / f"{report_prefix}{version}.json").write_text(json.dumps(size_report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(size_report, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
