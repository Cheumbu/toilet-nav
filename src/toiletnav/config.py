"""경로·상수 설정."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # toilet-nav/
DATA = ROOT / "data"
RAW = DATA / "raw"
RAW_OSM = RAW / "osm"
RAW_OSM_COUNTRIES = RAW_OSM / "countries"
RAW_PUB = RAW / "public"
NORM = DATA / "normalized"
NORM_OSM = NORM / "osm"
NORM_PUB = NORM / "public"
MERGED = DATA / "merged"
DIST = ROOT / "dist"
DIST_VERSIONS = DIST / "versions"
REPORTS = ROOT / "reports"
WORK = ROOT / ".work"

# 격자: 0.01° 셀(위도 약 1.11km), 0.05° 타일(≈5.5km) = 팩 묶음/인덱스 단위
CELL_DEG = 0.01
TILE_DEG = 0.05

# 팩 크기 목표
PACK_TARGET_GZ_BYTES = 60 * 1024      # 60KB target (design range 20–80KB)
PACK_CAP_GZ_BYTES = 200 * 1024        # 200KB hard cap per pack
REGION_INDEX_TARGET_BYTES = 10 * 1024  # 지역 인덱스 ≤10KB 목표

# 버전 보관
KEEP_VERSIONS = 2

# 공통
SITE_URL = "https://cheumbu.github.io/toilet-nav"  # public data base URL (set by scripts/configure_owner.py)
ODBL_ATTRIBUTION = "© OpenStreetMap contributors (ODbL 1.0)"
USER_AGENT = "toilet-nav-build/0.1 (one-off OSM extract; G2 public toilet app data pipeline)"


def ensure_dirs() -> None:
    for p in (RAW_OSM_COUNTRIES, RAW_PUB, NORM_OSM, NORM_PUB, MERGED, DIST_VERSIONS, REPORTS, WORK):
        p.mkdir(parents=True, exist_ok=True)
