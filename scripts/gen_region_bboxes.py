#!/usr/bin/env python3
"""odbl 레이어의 지역 인덱스(팩 bb)에서 앱의 지역 판별 표(app/src/data/region-bboxes.ts)를 생성한다.

위치만으로 지역(ISO alpha-2)을 고르는 용도. 나라별로 여러 팩 상자를 두어(해외 영토 포함 국가의
합집합 bbox 가 전 세계로 번지는 문제를 피한다) '가장 작은 상자에 포함 → 없으면 150km 내 가장 가까운 상자'로 판정한다.

사용: python3 scripts/gen_region_bboxes.py
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGIONS = ROOT / "site" / "odbl" / "regions"
OUT = ROOT / "app" / "src" / "data" / "region-bboxes.ts"

HEADER = """/**
 * 지역 판별 표 — odbl 레이어의 팩 bbox(0.01° 팩)에서 자동 생성. 손으로 고치지 말 것.
 * 생성: `python3 scripts/gen_region_bboxes.py` (site/odbl/regions/<cc>/index.json)
 */
export interface RegionPackBox { cc: string; name: string; bb: [number, number, number, number] }

export const REGION_PACK_BOXES: RegionPackBox[] = [
"""

FOOTER = """];

/** 한국(제주·울릉도 포함) 대략 상자 — 서울 레이어 로드 여부 판단용 */
export const KR_BBOX: [number, number, number, number] = [33.0, 124.0, 39.0, 132.5];
"""


def main() -> int:
    rows = []
    for idx_path in sorted(REGIONS.glob("*/index.json")):
        cc = idx_path.parent.name
        idx = json.loads(idx_path.read_text(encoding="utf-8"))
        name = idx.get("name") or cc.upper()
        for p in idx.get("packs", []):
            bb = p.get("bb") or []
            if len(bb) != 4:
                continue
            rows.append((cc, bb, name))
    lines = [HEADER.rstrip("\n")]
    for cc, bb, name in rows:
        lines.append(
            f"  {{ cc: '{cc}', name: {json.dumps(name, ensure_ascii=False)}, bb: [{bb[0]}, {bb[1]}, {bb[2]}, {bb[3]}] }},"
        )
    lines.append(FOOTER.rstrip("\n"))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {OUT} — {len(rows)} pack boxes, {len({r[0] for r in rows})} regions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
