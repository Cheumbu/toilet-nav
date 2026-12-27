#!/usr/bin/env python3
"""해외 주요 여행지 도시권 오프라인 도로 팩 빌드 (v0.5.2) — `site/roads/regions/`.

    python3 scripts/build_roads_regions.py                 # 캐시 재사용, 없는 도시만 순차 수집
    python3 scripts/build_roads_regions.py --only jp-tokyo
    python3 scripts/build_roads_regions.py --skip-fetch    # 캐시된 도시만 빌드
    python3 scripts/build_roads_regions.py --list
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from toiletnav.roads_regions import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
