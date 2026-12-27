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
        "seoul_kogl": "본 저작물은 '서울특별시'에서 '작성연도 확인 필요' 작성하여 공공누리 제1유형(출처표시)으로 개방한 "
                      "'스마트서울맵 공중화장실 정보(theme 100106)' 및 '서울시 공중화장실 위치정보(OA-22586)'를 이용하였으며, "
                      "해당 저작물은 '서울특별시, https://map.seoul.go.kr' 및 'https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.",
        "moe": "행정안전부 공중화장실정보(이용허락 제한 없음) — 서울 레이어 속성 보강(B안)",
        "notice": "이 앱은 서울특별시 및 각 공공데이터 제공기관의 후원·보증·제휴를 받지 않는 비공식 오픈소스 프로젝트입니다.",
    },
}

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
            "- 서울특별시 스마트서울맵 공중화장실 정보(theme 100106): 공공누리 제1유형(출처표시)\n"
            "- 서울특별시 공중화장실 위치정보(OA-22586): 공공누리 제1유형(출처표시)\n"
            "- 행정안전부 공중화장실정보: 이용허락 제한 없음 (속성 보강, B안)\n"
            "- This layer contains NO OpenStreetMap data and is NOT licensed under ODbL.\n"
            "- 작성연도·작성자: 공개 전 서울시 데이터 상세 원문으로 확정 필요.\n")
