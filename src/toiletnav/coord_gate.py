"""좌표·시간대 정합성 게이트 — 부패 좌표(원천 오기)가 배포 팩·지역 bbox 로 새어 나가지 않게 막는다.

배경(2026-12-27 감사): 원천 CSV 의 위도 오기 3건이 그대로 들어와
  - `pub:seoul-metro:15` 청량리역 57.580037,127.044727 (원천 CSV 오기, 정답 약 37.58)
  - `pub:seoul-metro:38` 역삼역   57.5006744,127.0364694 (원천 CSV 오기, 정답 약 37.50)
  - `pub:jeju:PT0056`   제주 문화예술진흥원 66.504444,126.5351724 (원천 CSV 오기)
이 세 건이 timezone_at() 으로 Asia/Yakutsk 를 받고 kr 지역 팩 bbox 를 66.5°N 까지 늘려
하얼빈·창춘·지린·다칭이 'kr' 로 판정되는 문제를 일으켰다.

게이트 3종:
  1) source 접두별 좌표 정합성 — 접두사별 허용 상자 + 기대 시간대(Asia/Seoul) 밖이면 격리(drop).
  2) timezone 정합성 — 한국 공공데이터 레코드의 timezone 이 기대값과 다르면 격리하고,
     레코드별 timezone 이 비어 있는 경우를 센다.
  3) 국가 bbox 면적 상한 — 지역 인덱스의 팩 bbox 합집합 면적이 상한(기본 200 deg²)을 넘으면 실패.
     해외 영토·대륙 횡단 국가(LARGE_SPAN_REGIONS)는 예외로 둔다.

원천이 틀린 좌표는 고쳐 쓰지 않는다(공식 출처로 확인된 좌표가 없으므로 제외만 한다).
"""
from __future__ import annotations

from collections import Counter

# (minlat, minlon, maxlat, maxlon) — 원천 데이터가 실제로 다루는 범위
SEOUL = (37.42, 126.73, 37.72, 127.20)
SEOUL_METRO = (36.90, 126.30, 38.05, 127.65)   # 서울교통공사 역사(서울·인천·경기 일부)
JEJU = (33.05, 126.10, 34.05, 126.99)     # 제주시 — 마라도(~33.11)~추자도(~34.01°N) 포함
BUSAN_DONGNAE = (35.15, 128.98, 35.32, 129.17)
KOREA = (33.0, 124.0, 39.0, 132.5)             # 남한 대략 상자(제주·울릉도 포함)

# source 접두사 → (허용 상자, 기대 시간대, 설명)
PREFIX_RULES: list[tuple[str, tuple[float, float, float, float], str, str]] = [
    ("pub:seoul-ssm:", SEOUL, "Asia/Seoul", "스마트서울맵 공중화장실(서울)"),
    ("pub:seoul-oa22586:", SEOUL, "Asia/Seoul", "서울시 공중화장실 위치정보(서울)"),
    ("pub:seoul-metro:", SEOUL_METRO, "Asia/Seoul", "서울교통공사 역사공중화장실(수도권)"),
    ("pub:jeju:", JEJU, "Asia/Seoul", "제주시 공중화장실(제주)"),
    ("pub:busan-dongnae:", BUSAN_DONGNAE, "Asia/Seoul", "부산 동래구 개방화장실(동래구)"),
    ("pub:busan-galmaetgil:", KOREA, "Asia/Seoul", "부산 갈맷길 화장실(부산)"),
    ("moe:", KOREA, "Asia/Seoul", "행정안전부 공중화장실정보(전국)"),
]

# 국가 bbox 면적 상한(deg²) — 2026-12-27 깨끗한 인덱스 기준 상한 초과 38개 지역(대국·군도·해외 영토)은 예외로 둔다.
#  부패 좌표를 포함한 kr(206.65)는 예외 목록에 없다 → 상한 초과로 잡힌다(수정 후 약 28.3).
REGION_BBOX_AREA_CAP_DEG2 = 120.0
LARGE_SPAN_REGIONS = frozenset({
    "ar", "au", "br", "ca", "cd", "cl", "cn", "co", "dz", "es", "fi", "fr", "gl", "id", "in",
    "ir", "it", "jp", "kz", "ma", "mn", "mx", "mz", "na", "nl", "no", "nz", "pe", "ph", "pk",
    "pt", "ru", "sa", "se", "sh", "us", "uz", "za",
})


def rules_for_record(rec: dict) -> list[tuple[str, tuple[float, float, float, float], str, str]]:
    """레코드 id·source_refs 에 걸리는 접두사 규칙 전부."""
    refs = [str(r) for r in (rec.get("source_refs") or [])]
    if rec.get("id"):
        refs.append(str(rec["id"]))
    out = []
    for pref, box, tz, desc in PREFIX_RULES:
        if any(r.startswith(pref) for r in refs):
            out.append((pref, box, tz, desc))
    return out


def check_record(rec: dict) -> list[str]:
    """레코드 하나가 좌표·시간대 게이트를 어기면 사유 목록을 돌려준다."""
    reasons: list[str] = []
    rules = rules_for_record(rec)
    if not rules:
        return reasons
    lat, lon = rec.get("lat"), rec.get("lon")
    try:
        lat_f, lon_f = float(lat), float(lon)
    except (TypeError, ValueError):
        return [f"non-numeric coordinate ({lat!r}, {lon!r})"]
    for pref, (s, w, n, e), tz, desc in rules:
        if not (s <= lat_f <= n and w <= lon_f <= e):
            reasons.append(f"coord ({lat_f:.5f},{lon_f:.5f}) outside {pref} box [{s},{w},{n},{e}] ({desc})")
        if rec.get("timezone") != tz:
            reasons.append(f"timezone {rec.get('timezone')!r} != {tz} for {pref}")
    return reasons


def filter_records(records: list[dict]) -> tuple[list[dict], list[dict], Counter]:
    """게이트 위반 레코드를 격리한다. (kept, dropped, counts)."""
    kept: list[dict] = []
    dropped: list[dict] = []
    counts: Counter = Counter()
    for rec in records:
        reasons = check_record(rec)
        if reasons:
            dropped.append({
                "id": rec.get("id"), "name": rec.get("name"),
                "lat": rec.get("lat"), "lon": rec.get("lon"),
                "timezone": rec.get("timezone"), "source_refs": rec.get("source_refs"),
                "reasons": reasons,
            })
            counts["dropped_records"] += 1
            for pref, box, tz, desc in rules_for_record(rec):
                counts[f"dropped_{pref}"] += 1
        else:
            kept.append(rec)
        if not rec.get("timezone"):
            counts["missing_timezone"] += 1
    return kept, dropped, counts


def region_bbox(boxes: list[list[float]]) -> list[float] | None:
    if not boxes:
        return None
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def check_region_bboxes(index_by_region: dict[str, dict]) -> list[dict]:
    """지역별 팩 bbox 합집합 면적이 상한을 넘는지 검사한다."""
    issues: list[dict] = []
    for region, idx in sorted(index_by_region.items()):
        boxes = [p["bb"] for p in idx.get("packs", []) if isinstance(p.get("bb"), list) and len(p["bb"]) == 4]
        bb = region_bbox(boxes)
        if not bb:
            continue
        area = round((bb[2] - bb[0]) * (bb[3] - bb[1]), 2)
        if area > REGION_BBOX_AREA_CAP_DEG2 and region not in LARGE_SPAN_REGIONS:
            issues.append({"region": region, "bbox": bb, "area_deg2": area,
                           "cap_deg2": REGION_BBOX_AREA_CAP_DEG2})
    return issues


def summarize(counts: Counter) -> dict:
    return dict(counts)
