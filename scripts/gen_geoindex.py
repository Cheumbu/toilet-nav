#!/usr/bin/env python3
"""글로벌 공간 인덱스(geoindex) 생성 — v0.5.0 (5단계).

국가 bbox(합집합)로 지역을 고르던 `region-bboxes.ts` 를 대신해, **실제 시설이 들어 있는
0.05° 타일**을 기준으로 0.25° 격자 셀 → 팩 목록 표를 만든다.

  - 셀: row = floor((lat + 90) / grid_deg), col = floor((lon + 180) / grid_deg)  (grid_deg = 0.25)
        key = "row_col", 값 = packs 배열의 0-based 인덱스 목록("12,55" 문자열)
  - packs[i] = [region, pack_id, file, bytes, items, [south, west, north, east]]
        file 은 `regions/<region>/` 아래 상대 경로(예: packs/pXXXX.<sha12>.json.gz)
  - 셀은 그 팩의 `tiles`(0.05° 타일) 중 하나라도 그 0.25° 셀에 들어가는 팩만 담는다.
    → 국경·월경지·해외령에서도 그 좌표의 실제 타일이 속한 팩을 정확히 찾는다(국가 bbox 오판정 0).

출력:
  site/odbl/geoindex.<sha12>.json.gz   (내용 해시 파일명 — 불변 자산, 앱이 SHA-256 접두 대조)
  site/odbl/manifest.json(.gz)         version/data_version 갱신 + `geoindex` 블록 추가
  site/odbl/versions/<version>/…       버전 스냅샷(manifest + 지역 인덱스 사본, index_v 갱신)
  site/odbl/state/region_versions.json versions·latest 갱신(최근 KEEP_VERSIONS 개 보관)

사용:
  python3 scripts/gen_geoindex.py \
      --dist site/odbl --version 2026.12.27.3 --report ../reports/geoindex_2026.12.27.3.json
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KST = timezone(timedelta(hours=9))

GRID_DEG = 0.25
TILE_DEG = 0.05
FACTOR = int(round(GRID_DEG / TILE_DEG))  # 0.25 / 0.05 = 5
KEEP_VERSIONS = 2

ATTRIBUTION = {
    "osm": "© OpenStreetMap contributors — ODbL 1.0 (https://www.openstreetmap.org/copyright)",
    "derived_db": "ODbL 1.0 (Share-Alike) — 파생 데이터베이스 공개 (https://opendatacommons.org/licenses/odbl/1-0/)",
}


def gz(data: bytes, level: int = 9) -> bytes:
    return gzip.compress(data, compresslevel=level, mtime=0)


def write_atomic(p: Path, data: bytes) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, p)


def tile_rc(tk: str) -> tuple[int, int]:
    """`t{row}_{col}` (0.05° 타일) → (row, col)."""
    a, b = tk[1:].split("_")
    return int(a), int(b)


def next_version(v: str) -> str:
    parts = v.rsplit(".", 1)
    if len(parts) == 2 and parts[1].isdigit():
        return f"{parts[0]}.{int(parts[1]) + 1}"
    return v + ".1"


def build_geoindex(dist: Path) -> tuple[dict, dict]:
    """odbl 레이어에서 geoindex dict + 통계를 만든다(파일 쓰기 없음)."""
    manifest = json.loads((dist / "manifest.json").read_text(encoding="utf-8"))
    regions = manifest.get("regions") or {}
    packs: list[list] = []
    cells: dict[str, set[int]] = {}
    tile_count = 0
    for cc in sorted(regions):
        entry = regions[cc]
        idx = json.loads((dist / entry["index"]).read_text(encoding="utf-8"))
        for p in idx.get("packs", []):
            pack_file = dist / "regions" / cc / p["f"]
            d = json.loads(gzip.open(pack_file, "rb").read())
            tiles = d.get("tiles") or []
            pi = len(packs)
            packs.append([cc, p["p"], p["f"], int(p["b"]), int(p["n"]), [round(float(x), 4) for x in p["bb"]]])
            tile_count += len(tiles)
            for tk in tiles:
                a, b = tile_rc(tk)
                key = f"{a // FACTOR}_{b // FACTOR}"
                s = cells.get(key)
                if s is None:
                    cells[key] = {pi}
                else:
                    s.add(pi)
    cell_out = {k: ",".join(str(i) for i in sorted(v)) for k, v in sorted(cells.items(), key=lambda kv: tuple(map(int, kv[0].split("_"))))}
    stats = {
        "packs": len(packs),
        "tiles": tile_count,
        "cells": len(cell_out),
        "pack_refs": sum(len(v) for v in cells.values()),
        "max_packs_per_cell": max((len(v) for v in cells.values()), default=0),
    }
    return {"packs": packs, "cells": cell_out, "stats": stats}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dist", default=str(ROOT / "site" / "odbl"), help="odbl 레이어 배포 루트(기본 site/odbl)")
    ap.add_argument("--version", default="", help="새 data_version (기본: 현재 manifest 버전의 마지막 번호 +1)")
    ap.add_argument("--report", default="", help="생성 보고 JSON 경로(선택)")
    ap.add_argument("--skip-manifest", action="store_true", help="인덱스 파일만 만들고 manifest/스냅샷은 건드리지 않는다")
    args = ap.parse_args(argv)

    dist = Path(args.dist)
    manifest_path = dist / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    version = args.version or next_version(str(manifest.get("version") or "1"))
    t0 = time.time()

    built = build_geoindex(dist)
    stats = built["stats"]
    doc = {
        "dataset": "toilet-nav-geoindex",
        "schema_version": 1,
        "version": version,
        "data_version": version,
        "layer": "odbl",
        "license": "ODbL-1.0",
        "license_components": {"osm": "ODbL-1.0", "derived_database": "ODbL-1.0"},
        "attribution": ATTRIBUTION,
        "source_note": manifest.get("source_note"),
        "tile_deg": TILE_DEG,
        "grid_deg": GRID_DEG,
        "cell_rule": "row=floor((lat+90)/grid_deg) col=floor((lon+180)/grid_deg); key=row_col; value=pack indices into packs (0-based)",
        "pack_fields": ["region", "pack_id", "file", "bytes", "items", "bbox[south,west,north,east]"],
        "packs": built["packs"],
        "cells": built["cells"],
    }
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    blob = gz(raw)
    sha = hashlib.sha256(blob).hexdigest()
    sha12 = sha[:12]
    fname = f"geoindex.{sha12}.json.gz"
    out_path = dist / fname
    write_atomic(out_path, blob)
    # 같은 내용의 이전 해시 파일이 있으면 정리(같은 키 내용이면 동일 파일명이라 보통 없음)
    for old in dist.glob("geoindex.*.json.gz"):
        if old.name != fname and len(old.name.split(".")[1]) == 12:
            old.unlink()

    report = {
        "generated_at": datetime.now(KST).isoformat(timespec="seconds"),
        "version": version,
        "file": fname,
        "sha256": sha,
        "bytes_gz": len(blob),
        "bytes_raw": len(raw),
        "grid_deg": GRID_DEG,
        "tile_deg": TILE_DEG,
        "stats": stats,
        "elapsed_s": round(time.time() - t0, 1),
    }

    if not args.skip_manifest:
        now_iso = datetime.now(KST).isoformat(timespec="seconds")
        manifest["version"] = version
        manifest["data_version"] = version
        manifest["generated_at"] = now_iso
        geo_meta = {
            "schema_version": 1,
            "file": fname,
            "sha256": sha,
            "bytes": len(blob),
            "grid_deg": GRID_DEG,
            "tile_deg": TILE_DEG,
            "packs": stats["packs"],
            "cells": stats["cells"],
            "pack_refs": stats["pack_refs"],
            "max_packs_per_cell": stats["max_packs_per_cell"],
            "built_at": now_iso,
            "note": "0.25° 격자 셀 → 팩 목록(팩 타일 0.05° 기준). 앱은 이 인덱스로 주변 팩을 고른다.",
        }
        # 기존 키 순서를 유지하면서 stats 뒤에 geoindex 블록을 둔다
        new_manifest: dict = {}
        for k, v in manifest.items():
            if k == "geoindex":
                continue
            new_manifest[k] = v
            if k == "stats":
                new_manifest["geoindex"] = geo_meta
        manifest = new_manifest

        # 버전 스냅샷: 내용이 바뀌지 않은 지역 인덱스를 새 버전 폴더에 사본으로 둔다(packs.py 와 같은 규칙)
        vdir = dist / "versions" / version
        vdir.mkdir(parents=True, exist_ok=True)
        for cc, entry in manifest["regions"].items():
            src_idx = dist / entry["index"]
            snap = vdir / "regions" / cc / "index.json"
            write_atomic(snap, src_idx.read_bytes())
            entry["index_v"] = f"versions/{version}/regions/{cc}/index.json"
            entry["unchanged_in_this_version"] = True

        manifest_bytes = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        write_atomic(vdir / "manifest.json", manifest_bytes)
        write_atomic(manifest_path, manifest_bytes)
        write_atomic(dist / "manifest.json.gz", gzip.compress(manifest_bytes, compresslevel=6, mtime=0))

        state_path = dist / "state" / "region_versions.json"
        state = json.loads(state_path.read_text(encoding="utf-8"))
        versions = state.get("versions", [])
        if version not in versions:
            versions.append(version)
        keep = versions[-KEEP_VERSIONS:]
        removed = [v for v in versions if v not in keep]
        for v in removed:
            d = dist / "versions" / v
            if d.exists():
                shutil.rmtree(d)
        state["versions"] = keep
        state["latest"] = version
        write_atomic(state_path, json.dumps(state, ensure_ascii=False, indent=1).encode("utf-8"))
        report["manifest_version"] = version
        report["versions_kept"] = keep
        report["versions_removed"] = removed

    report_path = Path(args.report) if args.report else None
    if report_path:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")

    print(
        f"[geoindex] {out_path.name} gz={len(blob):,}B raw={len(raw):,}B "
        f"packs={stats['packs']} tiles={stats['tiles']} cells={stats['cells']} refs={stats['pack_refs']} "
        f"max/cell={stats['max_packs_per_cell']} ({time.time() - t0:.1f}s)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
