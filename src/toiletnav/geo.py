"""지오 유틸: Haversine 거리·방위·0.01° 셀/0.05° 타일 키."""
from __future__ import annotations

import math

EARTH_R_M = 6371008.8


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """두 위경도 사이의 대원 거리(m)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R_M * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """출발점에서 도착점으로의 초기 방위(0=북, 90=동)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def cardinal8(deg: float) -> str:
    """8방위 한국어 이름."""
    names = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"]
    return names[int(((deg + 22.5) % 360) // 45)]


def valid_latlon(lat, lon) -> bool:
    try:
        if lat is None or lon is None:
            return False
        lat = float(lat)
        lon = float(lon)
    except (TypeError, ValueError):
        return False
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    if lat < -90 or lat > 90 or lon < -180 or lon > 180:
        return False
    # 0,0 은 실제 시설 좌표로 보기 어려움(누락 기본값) → 제외
    if abs(lat) < 1e-9 and abs(lon) < 1e-9:
        return False
    return True


def cell_index(lat: float, lon: float) -> tuple[int, int]:
    """0.01° 셀 인덱스(음수 경도 포함 정수 키)."""
    return (math.floor((lat + 90.0) * 100), math.floor((lon + 180.0) * 100))


def cell_key(lat: float, lon: float) -> str:
    a, b = cell_index(lat, lon)
    return f"c{a}_{b}"


def cell_key_from_index(a: int, b: int) -> str:
    return f"c{a}_{b}"


def cell_bounds(a: int, b: int) -> tuple[float, float, float, float]:
    """셀의 (minlat, minlon, maxlat, maxlon)."""
    return (a / 100 - 90.0, b / 100 - 180.0, (a + 1) / 100 - 90.0, (b + 1) / 100 - 180.0)


def tile_index(lat: float, lon: float) -> tuple[int, int]:
    """0.05° 타일 인덱스."""
    return (math.floor((lat + 90.0) * 20), math.floor((lon + 180.0) * 20))


def tile_key(lat: float, lon: float) -> str:
    a, b = tile_index(lat, lon)
    return f"t{a}_{b}"


def tile_of_cell(a: int, b: int) -> tuple[int, int]:
    return (a // 5, b // 5)


def tile_key_from_index(ta: int, tb: int) -> str:
    return f"t{ta}_{tb}"


def neighbor_cells(a: int, b: int, span: int = 1) -> list[tuple[int, int]]:
    return [(a + da, b + db)
            for da in range(-span, span + 1)
            for db in range(-span, span + 1)
            if not (da == 0 and db == 0)]
