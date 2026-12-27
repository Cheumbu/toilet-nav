"""레이어 정의 — 라이선스에 따라 분리된 두 배포 레이어(odbl / public-seoul).

- odbl         : ODbL 1.0 레이어 — OSM 전 세계 + 제한 없음 한국 공공데이터
                 (서울교통공사·제주시·부산 동래구·부산 갈맷길) + 행안부 속성 보강(A안).
- public-seoul : KOGL 제1유형(출처표시) 레이어 — 스마트서울맵(theme 100106) + OA-22586
                 + 행안부 속성 보강(B안: 입력 복제 후 독립 `match_moe` 1회). OSM 데이터 0건.

두 레이어는 파일·팩·인덱스·manifest·버전·state 가 완전히 분리된다.
교차 혼입 판정 도우미(check_text / find_violations)를 merge·packs·verify·스크립트·테스트가 공유한다.
"""
from __future__ import annotations

import re

LAYER_ODBL = "odbl"
LAYER_PUBLIC_SEOUL = "public-seoul"
LAYERS = (LAYER_ODBL, LAYER_PUBLIC_SEOUL)

# 서울 공공누리 제1유형 원천의 source_refs / id 접두사 — ODbL 레이어에 0건이어야 한다.
KOGL_PREFIXES = ("pub:seoul-ssm:", "pub:seoul-oa22586:")
# OSM 원천 접두사 — public-seoul 레이어에 0건이어야 한다.
OSM_REF_PATTERN = re.compile(r"(?:^|[\[\s\",])osm:[nwr]?\d*")
OSM_PREFIX = "osm:"

# ODbL 레이어에 병합 가능한 "이용허락 제한 없음" 한국 공공데이터 원천 키
ODBL_PUBLIC_KEYS = ("seoul_metro", "jeju_city", "busan_dongnae", "busan_galmaetgil")
# public-seoul 레이어 전용 원천 키(공공누리 제1유형)
SEOUL_PUBLIC_KEYS = ("seoul_ssm", "seoul_oa22586")

LAYER_DEFS = {
    LAYER_ODBL: {
        "layer": LAYER_ODBL,
        "dataset": "toilet-nav",
        "license": "ODbL-1.0",
        "include_osm": True,
        "public_keys": list(ODBL_PUBLIC_KEYS),
        "moe": "merge",                     # A안: ODbL 레이어에만 병합 매칭
        "forbidden_prefixes": list(KOGL_PREFIXES),
        "forbidden_regex": None,
        "region": None,                     # 전 세계
        "index_layer_fields": {"layer": LAYER_ODBL},
        "source_note": "© OpenStreetMap contributors (ODbL 1.0) + 제한 없음 한국 공공데이터",
    },
    LAYER_PUBLIC_SEOUL: {
        "layer": LAYER_PUBLIC_SEOUL,
        "dataset": "toilet-nav-seoul",
        "license": "KOGL-1.0-Attribution",
        "include_osm": False,
        "public_keys": list(SEOUL_PUBLIC_KEYS),
        "moe": "independent-copy",          # B안: 입력 복제 후 독립 match_moe 1회
        "forbidden_prefixes": [OSM_PREFIX],
        "forbidden_regex": OSM_REF_PATTERN,
        "region": "kr",
        "index_layer_fields": {
            "layer": LAYER_PUBLIC_SEOUL,
            "license": "KOGL-1.0-Attribution",
        },
        "source_note": "서울특별시 스마트서울맵·OA-22586 (공공누리 제1유형 출처표시) + 행정안전부(제한 없음) 속성 보강",
    },
}

# 레이어별 manifest attribution 문구 (DATA_LICENSES.md §3)
ATTRIBUTION = {
    LAYER_ODBL: {
        "osm": "© OpenStreetMap contributors — ODbL 1.0 (https://www.openstreetmap.org/copyright)",
        "public_kr": "행정안전부 공중화장실정보(이용허락 제한 없음) · 서울교통공사 역사공중화장실정보(이용허락 제한 없음) · "
                     "제주특별자치도 제주시 공중화장실(이용허락 제한 없음) · 부산광역시 동래구 개방화장실 현황(이용허락 제한 없음) · "
                     "부산광역시 갈맷길 화장실정보(이용허락 제한 없음)",
        "derived_db": "ODbL 1.0 (Share-Alike) — 파생 데이터베이스 공개 (https://opendatacommons.org/licenses/odbl/1-0/)",
    },
    LAYER_PUBLIC_SEOUL: {
        # 공공누리 제1유형 표준 고지문 — 작성연도·명칭·원문 URL 을 원문 페이지에서 2026-12-27 확인했다.
        #  스마트서울맵 테마 100106: 테마 갤러리 원문 등록일 2014-07-09, 관리부서 시민건강국 보건의료정책과, 이용허락조건 저작자표시(BY)
        #  서울 열린데이터광장 OA-22586: 공개일자 2025-04-03, 제공부서 시민건강국 감염병관리과
        "seoul_kogl": "본 저작물은 '서울특별시'에서 '2014년' 작성하여 공공누리 제1유형(출처표시)으로 개방한 "
                      "'공중화장실(스마트서울맵 테마 100106)'을 이용하였으며, 해당 저작물은 '서울특별시, https://map.seoul.go.kr'에서 "
                      "무료로 내려받으실 수 있습니다. 본 저작물은 '서울특별시'에서 '2025년' 작성하여 공공누리 제1유형(출처표시)으로 "
                      "개방한 '서울시 공중화장실 위치정보(OA-22586)'를 이용하였으며, 해당 저작물은 '서울특별시, "
                      "https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.",
        "seoul_kogl_verified_at": "2026-12-27",
        "moe": "행정안전부 공중화장실정보(이용허락 제한 없음) — 서울 레이어 속성 보강(B안)",
        "notice": "이 앱은 서울특별시 및 각 공공데이터 제공기관의 후원·보증·제휴를 받지 않는 비공식 오픈소스 프로젝트입니다.",
    },
}

# 서울 KOGL 원천별 확인 내역(manifest의 attribution 밖 — attribution 은 문자열 맵 유지)
SEOUL_KOGL_SOURCES = [
    {
        "dataset": "공중화장실 (스마트서울맵 테마 100106)",
        "provider": "서울특별시", "department": "시민건강국 보건의료정책과",
        "year": "2014", "registered": "2014-07-09", "updated": "2026-12-14",
        "url": "https://map.seoul.go.kr/smgis2/short/6Nxda",
        "detail_url": "https://map.seoul.go.kr/smgis/webs/jsp/themeGallery/detail.jsp?theme_id=100106",
        "license": "저작자표시(BY) = 공공누리 제1유형(출처표시)",
    },
    {
        "dataset": "서울시 공중화장실 위치정보 (OA-22586)",
        "provider": "서울특별시", "department": "시민건강국 감염병관리과",
        "year": "2025", "opened": "2025-04-03", "updated": "2026-12-27",
        "url": "https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do",
        "license": "공공누리 제1유형(출처표시) — 공공데이터포털 사본(등록 2025-08-14) 기준. "
                   "data.seoul.go.kr 페이지 표기는 '이용허락범위 제한 없음'(2026-12-27 확인), 더 보수적인 KOGL 제1유형 고지를 적용한다.",
    },
]

# 레이어별 라이선스 구성 요소(문자열 license 와 함께 상세로 둔다)
LICENSE_COMPONENTS = {
    LAYER_ODBL: {
        "osm": "ODbL-1.0",
        "public_kr": "이용허락 제한 없음 (data.go.kr)",
        "derived_database": "ODbL-1.0",
    },
    LAYER_PUBLIC_SEOUL: {
        "seoul_ssm": "KOGL-1.0-Attribution (공공누리 제1유형)",
        "seoul_oa22586": "KOGL-1.0-Attribution (공공누리 제1유형)",
        "moe": "이용허락 제한 없음 (data.go.kr)",
        "derived_database": "KOGL-1.0-Attribution (ODbL 로 재라이선싱하지 않음)",
    },
}


def require_layer(layer: str) -> str:
    if layer not in LAYER_DEFS:
        raise ValueError(f"unknown layer: {layer!r} (expected one of {LAYERS})")
    return layer


def layer_def(layer: str) -> dict:
    return LAYER_DEFS[require_layer(layer)]


def layer_public_keys(layer: str) -> list[str]:
    return list(layer_def(layer)["public_keys"])


def layer_dir(layer: str):
    """레이어 병합 산출물 디렉터리(토일렛 nav/data/layers/<layer>)."""
    from toiletnav import config

    return config.DATA / "layers" / require_layer(layer)


def layer_dist_dir(layer: str):
    """레이어 배포 루트(토일렛 nav/dist/<layer>)."""
    from toiletnav import config

    return config.DIST / require_layer(layer)


def manifest_fields(layer: str, version: str | None = None) -> dict:
    """레이어 manifest 에 들어가는 공통 필드(layer·dataset·license·attribution)."""
    ld = layer_def(layer)
    out = {
        "layer": ld["layer"],
        "dataset": ld["dataset"],
        "license": ld["license"],
        "attribution": dict(ATTRIBUTION[layer]),
        "license_components": dict(LICENSE_COMPONENTS[layer]),
        "source_note": ld["source_note"],
    }
    if layer == LAYER_PUBLIC_SEOUL:
        out["seoul_kogl_sources"] = [dict(x) for x in SEOUL_KOGL_SOURCES]
    if version is not None:
        out["data_version"] = version
    return out


def check_text(layer: str, text: str) -> dict:
    """디코딩된(gzip 해제) 본문에서 레이어 교차 혼입 토큰을 센다."""
    ld = layer_def(layer)
    counts = {}
    for pref in ld["forbidden_prefixes"]:
        n = text.count(pref)
        if n:
            counts[pref] = n
    if ld["forbidden_regex"] is not None:
        n = len(ld["forbidden_regex"].findall(text))
        if n:
            counts["regex:" + OSM_PREFIX] = n
    return counts


def record_refs(rec: dict) -> list[str]:
    refs = rec.get("source_refs") or []
    out = [str(r) for r in refs]
    if rec.get("id"):
        out.append(str(rec["id"]))
    return out


def record_violations(layer: str, rec: dict) -> list[str]:
    """레코드 한 건의 source_refs·id 에 금지 접두사가 있으면 그 값들을 돌려준다."""
    ld = layer_def(layer)
    bad = []
    for r in record_refs(rec):
        for pref in ld["forbidden_prefixes"]:
            if r.startswith(pref):
                bad.append(r)
                break
        else:
            if ld["forbidden_regex"] is not None and ld["forbidden_regex"].search(r):
                bad.append(r)
    return bad


def find_violations(layer: str, records) -> list[dict]:
    out = []
    for rec in records:
        bad = record_violations(layer, rec)
        if bad:
            out.append({"id": rec.get("id"), "violations": bad})
    return out


def layer_attribution_md(layer: str) -> str:
    """배포 루트에 두는 ATTRIBUTION.md 본문."""
    ld = layer_def(layer)
    lines = [f"# Attribution — {ld['dataset']} ({ld['layer']} layer)", ""]
    lines.append(f"- License: **{ld['license']}**")
    lines.append(f"- Source note: {ld['source_note']}")
    lines.append("")
    lines.append("## Sources")
    for k, v in ATTRIBUTION[layer].items():
        lines.append(f"- **{k}**: {v}")
    if layer == LAYER_PUBLIC_SEOUL:
        lines.append("")
        lines.append("### KOGL 원천 확인 내역 (2026-12-27 원문 페이지에서 확인)")
        for item in SEOUL_KOGL_SOURCES:
            lines.append("- " + " · ".join(f"{ik}: {iv}" for ik, iv in item.items()))
    lines.append("")
    if layer == LAYER_ODBL:
        lines.append("This layer is a derivative database of OpenStreetMap (ODbL 1.0). If you publicly use or redistribute it, "
                     "you must keep this attribution and share the adapted database under ODbL 1.0.")
        lines.append("License text: https://opendatacommons.org/licenses/odbl/1-0/")
    else:
        lines.append("This layer is NOT licensed under ODbL. It is a separate layer published under KOGL Type 1 (Attribution). "
                     "The Seoul Metropolitan Government datasets above require attribution with a link; the notice above "
                     "must accompany any display.")
    lines.append("")
    return "\n".join(lines)


def layer_license_notice_md(layer: str) -> str:
    ld = layer_def(layer)
    if layer == LAYER_ODBL:
        return ("# LICENSE-DATA — odbl layer\n\n"
                "License: ODbL-1.0 (Open Database License 1.0)\n"
                "- OpenStreetMap data: © OpenStreetMap contributors — https://www.openstreetmap.org/copyright\n"
                "- Korean public data (no restriction): 행정안전부 공중화장실정보 · 서울교통공사 역사공중화장실정보 · "
                "제주특별자치도 제주시 공중화장실 · 부산광역시 동래구 개방화장실 현황 · 부산광역시 갈맷길 화장실정보\n"
                "- Derived database: ODbL 1.0 (Share-Alike). License text: https://opendatacommons.org/licenses/odbl/1-0/\n"
                "- This layer contains NO Seoul KOGL Type 1 records (스마트서울맵·OA-22586). See the separate `public-seoul` layer.\n")
    return ("# LICENSE-NOTICE — public-seoul layer\n\n"
            "License: KOGL-1.0-Attribution (공공누리 제1유형 출처표시).\n"
            "- 서울특별시 스마트서울맵 공중화장실(테마 100106): 공공누리 제1유형(출처표시) · 작성연도 2014년 · 관리부서 시민건강국 보건의료정책과 · https://map.seoul.go.kr/smgis2/short/6Nxda\n"
            "- 서울특별시 서울시 공중화장실 위치정보(OA-22586): 공공누리 제1유형(출처표시) · 작성연도 2025년 · 제공부서 시민건강국 감염병관리과 · https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do\n"
            "- 행정안전부 공중화장실정보: 이용허락 제한 없음 (속성 보강, B안)\n"
            "- This layer contains NO OpenStreetMap data and is NOT licensed under ODbL.\n"
            f"- 작성연도·작성자(제공부서)·명칭·원문 URL은 원문 페이지에서 {ATTRIBUTION[LAYER_PUBLIC_SEOUL]['seoul_kogl_verified_at']} 확인.\n"
            f"- Required notice: {ATTRIBUTION[LAYER_PUBLIC_SEOUL]['seoul_kogl']}\n")
