"""정규화: 원천 레이어(OSM / 공공데이터)를 물리적으로 분리해 표준 스키마로 변환한다.

정규화 스키마:
  id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair,
  changing_table, source_refs, source_updated_at, location_confidence, data_version
  (+ region, 정규화 레이어에만 있는 raw/보조 필드)

레이어:
  data/normalized/osm/items.jsonl.gz       — OSM 전 세계 (ODbL 원천 레이어)
  data/normalized/public/<source>.jsonl.gz — 한국 공공데이터 (지자체별)
  data/normalized/public/_stats.json
"""
from __future__ import annotations

import csv
import gzip
import io
import json
import sys
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402
from toiletnav.geo import valid_latlon  # noqa: E402
from toiletnav.opening_hours import (  # noqa: E402
    normalize_ko_closed_days, normalize_ko_hours, parse as oh_parse,
)

UTC_NOW = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

_tf = None
_tz_cache: dict[tuple[float, float], str | None] = {}


def timezone_at(lat: float, lon: float) -> str | None:
    global _tf
    if _tf is None:
        from timezonefinder import TimezoneFinder
        _tf = TimezoneFinder()
    key = (round(lat * 4) / 4, round(lon * 4) / 4)   # 0.25° 캐시(시설 밀집지에서 호출 절약)
    if key not in _tz_cache:
        try:
            _tz_cache[key] = _tf.timezone_at(lat=lat, lng=lon)
        except Exception:  # noqa: BLE001
            _tz_cache[key] = None
    return _tz_cache[key]


def clean(v) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    if s == "" or s.lower() in ("none", "null", "-", "nan"):
        return None
    return s


def clean_multi(v) -> str | None:
    """'남자|여자|' 같은 다중값 → '남자,여자'."""
    s = clean(v)
    if not s:
        return None
    parts = [p.strip() for p in s.split("|") if p.strip() and p.strip().lower() != "none"]
    return ",".join(parts) if parts else None


def norm_yn(v) -> str | None:
    s = clean(v)
    if s is None:
        return None
    u = s.upper()
    if u in ("Y", "YES", "O", "1", "TRUE"):
        return "yes"
    if u in ("N", "NO", "X", "0", "FALSE"):
        return "no"
    return None


def to_float(v) -> float | None:
    try:
        if v is None:
            return None
        s = str(v).strip()
        if not s:
            return None
        return float(s)
    except (TypeError, ValueError):
        return None


# --------------------------------------------------------------------------- OSM
ACCESS_MAP = {
    "yes": "public", "permissive": "public", "public": "public", "designated": "public",
    "customers": "customers", "private": "private", "no": "no",
}
TRI_MAP = {"yes": "yes", "no": "no", "limited": "limited"}


def normalize_osm_item(region: str, el: dict, stats: Counter) -> dict | None:
    etype = el.get("type")
    tags = el.get("tags") or {}
    if etype == "node":
        lat, lon = el.get("lat"), el.get("lon")
        conf = 0.90
    else:
        c = el.get("center") or {}
        lat, lon = c.get("lat"), c.get("lon")
        conf = 0.80 if etype == "way" else 0.70
    if not valid_latlon(lat, lon):
        stats[f"osm_drop_invalid_coord_{etype}"] += 1
        return None
    lat, lon = float(lat), float(lon)
    short = {"node": "n", "way": "w", "relation": "r"}.get(etype, "?")
    sid = f"osm:{short}{el['id']}"
    name = clean(tags.get("name"))
    access_raw = clean(tags.get("access"))
    access = ACCESS_MAP.get(access_raw.lower()) if access_raw else None
    if access_raw and access is None:
        stats[f"osm_access_other:{access_raw.lower()[:20]}"] += 1
    oh_raw = clean(tags.get("opening_hours"))
    oh = None
    if oh_raw is not None:
        if oh_parse(oh_raw) is not None:
            oh = " ".join(oh_raw.split())
        else:
            stats["osm_opening_hours_unparsed"] += 1
    fee_raw = clean(tags.get("fee"))
    fee = None
    if fee_raw is not None:
        f = fee_raw.lower()
        if f in ("no", "free"):
            fee = "no"
        elif f in ("yes", "paid"):
            fee = "yes"
    wc_raw = clean(tags.get("wheelchair") or tags.get("toilets:wheelchair"))
    wheelchair = TRI_MAP.get(wc_raw.lower()) if wc_raw else None
    ct_raw = clean(tags.get("changing_table"))
    changing_table = TRI_MAP.get(ct_raw.lower()) if ct_raw else None
    ts = clean(el.get("timestamp"))
    upd = ts[:10] if ts else None
    item = {
        "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
        "name": name, "access": access, "opening_hours": oh,
        "timezone": timezone_at(lat, lon), "fee": fee, "wheelchair": wheelchair,
        "changing_table": changing_table, "source_refs": [sid],
        "source_updated_at": upd, "location_confidence": conf, "data_version": None,
        "region": region.lower(),
        "_raw": {k: v for k, v in tags.items() if k in (
            "name", "opening_hours", "access", "fee", "wheelchair", "toilets:wheelchair", "changing_table",
            "level", "indoor", "unisex", "toilets:disposal", "operator", "ref", "check_date",
            "addr:street", "addr:housenumber", "addr:full", "addr:city", "addr:district", "entrance")},
        "_osm_type": etype, "_osm_version": el.get("version"),
    }
    return item


def normalize_osm() -> tuple[Path, dict]:
    out_path = config.NORM_OSM / "items.jsonl.gz"
    stats: Counter = Counter()
    region_counts: Counter = Counter()
    tmp = out_path.with_suffix(".gz.tmp")
    n = 0
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=4) as out:
        for f in sorted(config.RAW_OSM_COUNTRIES.glob("*.json.gz")):
            iso = f.name.split(".")[0]
            d = json.loads(gzip.open(f, "rb").read())
            stats["osm_countries"] += 1
            stats["osm_raw_elements"] += len(d.get("elements", []))
            for el in d.get("elements", []):
                item = normalize_osm_item(iso, el, stats)
                if item is None:
                    continue
                out.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")
                n += 1
                region_counts[iso.lower()] += 1
            stats["osm_items_out"] += 0  # placeholder
        stats["osm_items_out"] = n
    tmp.replace(out_path)
    summary = {
        "items": n, "stats": dict(stats), "regions": dict(region_counts),
        "regions_with_items": len(region_counts), "generated_at": UTC_NOW,
    }
    (config.NORM_OSM / "_stats.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    return out_path, summary


# --------------------------------------------------------------------------- 공공데이터
def _read_csv_gz(path: Path, encoding="cp949") -> list[dict]:
    text = gzip.open(path, "rb").read().decode(encoding, errors="replace")
    return list(csv.DictReader(io.StringIO(text)))


def _ko_hours(raw, detail, closed_tokens=None) -> str | None:
    base = normalize_ko_hours(raw, detail)
    if base is None:
        return None
    if closed_tokens:
        codes, _unsupported = normalize_ko_closed_days(closed_tokens)
        if codes:
            # 이미 같은 요일 off 가 있으면 중복 덧붙이지 않음
            if not any(code in base for code in codes) or "; " not in base:
                parts = [p.strip() for p in base.split(";")]
                if not any(p.endswith("off") for p in parts):
                    base = base + "; " + ",".join(codes) + " off"
    return base


def norm_seoul_ssm(stats: Counter) -> list[dict]:
    """서울 스마트서울맵 theme 100106 contents.xlsx."""
    import warnings
    warnings.filterwarnings("ignore")
    import openpyxl
    p = config.RAW_PUB / "seoul_smartseoulmap_theme100106_contents.xlsx"
    wb = openpyxl.load_workbook(io.BytesIO(p.read_bytes()), data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    hdr = [str(h).replace("\n", " ").strip() for h in rows[0]]
    idx = {h: i for i, h in enumerate(hdr)}
    title_cols = [(i, h) for i, h in enumerate(hdr) if h.startswith("상세 제목")]
    i_id = idx["콘텐츠 ID (필수 입력)"]
    i_use = idx["사용유무 (필수입력)"]
    i_name = idx["콘텐츠명 (필수 입력)"]
    i_sub = idx["서브카테고리 명 (선택 입력)"]
    i_gu = idx["구명 (선택입력)"]
    i_road = idx["새주소[도로명 주소] (조건부 선택 입력)"]
    i_jibun = idx["지번주소"]
    i_x = idx["좌표[X] (조건부 선택 입력)"]
    i_y = idx["좌표[Y] (조건부 선택 입력)"]
    out = []
    for r in rows[1:]:
        if r is None or all(c in (None, "") for c in r):
            continue
        stats["seoul_ssm_raw_rows"] += 1
        if str(r[i_use]).strip() != "Y":
            stats["seoul_ssm_drop_not_in_use"] += 1
            continue
        lat, lon = to_float(r[i_y]), to_float(r[i_x])
        if not valid_latlon(lat, lon):
            stats["seoul_ssm_drop_invalid_coord"] += 1
            continue
        details: dict[str, str] = {}
        for ti, _h in title_cols:
            lab = clean(r[ti])
            if not lab:
                continue
            val = r[ti + 1] if ti + 1 < len(r) else None
            if val is not None and clean(val):
                details[lab] = str(val).strip()
        open_subject = clean_multi(details.get("개방주체"))
        access = "public" if open_subject else None
        oh = _ko_hours(details.get("개방시간"), None, (details.get("휴관일") or "").split("|"))
        if details.get("개방시간") and oh is None:
            stats["seoul_ssm_hours_unknown"] += 1
        disabled = clean_multi(details.get("장애인화장실구분") or details.get("장애인화장구분"))
        wheelchair = "yes" if disabled else None
        amen = clean_multi(details.get("편의시설"))
        changing = "yes" if amen and "기저귀" in amen else None
        cid = clean(r[i_id]) or f"row{stats['seoul_ssm_raw_rows']}"
        sid = f"pub:seoul-ssm:{cid}"
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": clean(r[i_name]), "access": access, "opening_hours": oh,
            "timezone": timezone_at(lat, lon), "fee": None, "wheelchair": wheelchair,
            "changing_table": changing, "source_refs": [sid], "source_updated_at": None,
            "location_confidence": 0.85, "data_version": None, "region": "kr",
            "_raw": {"road": clean(r[i_road]), "jibun": clean(r[i_jibun]), "gu": clean(r[i_gu]),
                     "sub": clean(r[i_sub]), "open_subject": open_subject, "disabled": disabled,
                     "amenities": amen, "safety": clean_multi(details.get("안전시설")),
                     "closed_days": details.get("휴관일"), "manager": details.get("관리기관"),
                     "hours_raw": details.get("개방시간")},
            "source_key": "seoul_ssm",
        })
    return out


def norm_seoul_oa22586(stats: Counter) -> list[dict]:
    rows = _read_csv_gz(config.RAW_PUB / "seoul_open_data_oa22586.csv.gz")
    out = []
    for r in rows:
        stats["seoul_oa22586_raw_rows"] += 1
        lat, lon = to_float(r.get("y 좌표")), to_float(r.get("x 좌표"))
        if not valid_latlon(lat, lon):
            stats["seoul_oa22586_drop_invalid_coord"] += 1
            continue
        typ = clean_multi(r.get("유형"))
        access = "public" if typ else None
        oh = _ko_hours(r.get("개방시간"), None)
        if clean(r.get("개방시간")) and oh is None:
            stats["seoul_oa22586_hours_unknown"] += 1
        disabled = clean_multi(r.get("장애인화장실 현황"))
        amen = clean_multi(r.get("편의시설 (기타설비)"))
        sid = f"pub:seoul-oa22586:{clean(r.get('연번')) or stats['seoul_oa22586_raw_rows']}"
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": clean(r.get("건물명")), "access": access, "opening_hours": oh,
            "timezone": timezone_at(lat, lon), "fee": None,
            "wheelchair": "yes" if disabled else None,
            "changing_table": "yes" if amen and "기저귀" in amen else None,
            "source_refs": [sid], "source_updated_at": None, "location_confidence": 0.85,
            "data_version": None, "region": "kr",
            "_raw": {"road": clean(r.get("도로명주소")), "jibun": clean(r.get("지번주소")),
                     "gu": clean(r.get("구 명칭")), "type": typ, "disabled": disabled,
                     "amenities": amen, "hours_raw": clean(r.get("개방시간"))},
            "source_key": "seoul_oa22586",
        })
    return out


def norm_seoul_metro(stats: Counter) -> list[dict]:
    rows = _read_csv_gz(config.RAW_PUB / "seoul_metro_restrooms_20260212.csv.gz")
    out = []
    for i, r in enumerate(rows, 1):
        stats["seoul_metro_raw_rows"] += 1
        lat, lon = to_float(r.get("위도 ")), to_float(r.get("경도 "))
        if not valid_latlon(lat, lon):
            stats["seoul_metro_drop_invalid_coord"] += 1
            continue
        line = clean(r.get("운영노선명 "))
        station = clean(r.get("역명"))
        name = f"{station}역" if station else None
        gate = clean(r.get("게이트 내외 구분"))
        access = "public" if gate == "외부" else ("customers" if gate == "내부" else None)
        oh = normalize_ko_hours(r.get("개방시간 "))
        if clean(r.get("개방시간 ")) and oh is None:
            stats["seoul_metro_hours_unknown"] += 1
        wc_cols = ["남성용-장애인용대변기수 ", "여성용-장애인용대변기수 "]
        wc_n = sum((to_float(r.get(c)) or 0) for c in wc_cols)
        ct_cols = [k for k in r if k and "기저귀교환대설치유무" in k]
        ct_yes = any(norm_yn(r.get(c)) == "yes" for c in ct_cols)
        sid = f"pub:seoul-metro:{clean(r.get('연번 ')) or i}"
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": name, "access": access, "opening_hours": oh,
            "timezone": timezone_at(lat, lon), "fee": None,
            "wheelchair": "yes" if wc_n > 0 else None,
            "changing_table": "yes" if ct_yes else None,
            "source_refs": [sid], "source_updated_at": clean(r.get("데이터기준일자")),
            "location_confidence": 0.90, "data_version": None, "region": "kr",
            "_raw": {"line": line, "station": station, "gate": gate,
                     "floor": clean(r.get("지하 또는 지하 구분") or r.get("지상 또는 지하 구분")),
                     "level": clean(r.get("역층")), "entrance": clean(r.get("(근접) 출입구 번호") or r.get("출입구 번호")),
                     "detail": clean(r.get("상세위치 ")), "road": clean(r.get("소재지도로명주소 ")),
                     "jibun": clean(r.get("소재지지번주소 ")), "hours_raw": clean(r.get("개방시간 "))},
            "level": clean(r.get("역층")),
            "entrance": (clean(r.get("게이트 내외 구분")) or "") + "/" + (clean(r.get("(근접) 출입구 번호") or r.get("출입구 번호")) or ""),
            "source_key": "seoul_metro",
        })
    return out


def norm_jeju(stats: Counter) -> list[dict]:
    rows = _read_csv_gz(config.RAW_PUB / "jeju_city_restrooms_20251231.csv.gz")
    out = []
    for r in rows:
        stats["jeju_raw_rows"] += 1
        lat, lon = to_float(r.get("위도 좌표")), to_float(r.get("경도 좌표"))
        if not valid_latlon(lat, lon):
            stats["jeju_drop_invalid_coord"] += 1
            continue
        oh = normalize_ko_hours(r.get("개방 시간 정보"))
        if clean(r.get("개방 시간 정보")) and oh is None:
            stats["jeju_hours_unknown"] += 1
        wc = sum((to_float(r.get(c)) or 0) for c in ("남성 장애인 대변기 수", "여성 장애인 대변기 수"))
        ct = norm_yn(r.get("기저귀 교환대 설치 여부"))
        sid = f"pub:jeju:{clean(r.get('데이터 코드')) or stats['jeju_raw_rows']}"
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": clean(r.get("화장실 명")), "access": "public",
            "opening_hours": oh, "timezone": timezone_at(lat, lon), "fee": None,
            "wheelchair": "yes" if wc > 0 else None, "changing_table": ct,
            "source_refs": [sid], "source_updated_at": clean(r.get("데이터 기준일")),
            "location_confidence": 0.90, "data_version": None, "region": "kr",
            "_raw": {"road": clean(r.get("도로명 주소")), "jibun": clean(r.get("지번 주소")),
                     "kind": clean(r.get("구분 명")), "hours_raw": clean(r.get("개방 시간 정보")),
                     "manager": clean(r.get("관리 기관 명")), "bell": norm_yn(r.get("비상 벨 설치 여부"))},
            "source_key": "jeju_city",
        })
    return out


def norm_dongnae(stats: Counter) -> list[dict]:
    rows = _read_csv_gz(config.RAW_PUB / "busan_dongnae_restrooms_20261209.csv.gz")
    out = []
    for r in rows:
        stats["dongnae_raw_rows"] += 1
        if (clean(r.get("자료공개 여부")) or "Y").upper() == "N":
            stats["dongnae_drop_not_public"] += 1
            continue
        lat, lon = to_float(r.get("위도")), to_float(r.get("경도"))
        if not valid_latlon(lat, lon):
            stats["dongnae_drop_invalid_coord"] += 1
            continue
        oh = normalize_ko_hours(r.get("개방시간"))
        if clean(r.get("개방시간")) and oh is None:
            stats["dongnae_hours_unknown"] += 1
        wc = sum((to_float(r.get(c)) or 0) for c in ("남성용-장애인용대변기수", "여성용-장애인용 대변기수"))
        ct = norm_yn(r.get("기저귀 교환대유무"))
        sid = f"pub:busan-dongnae:{clean(r.get('연번')) or stats['dongnae_raw_rows']}"
        road = " ".join(x for x in (clean(r.get("도로명주소")), clean(r.get("도로명 상세주소"))) if x) or None
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": clean(r.get("화장실명")), "access": "public", "opening_hours": oh,
            "timezone": timezone_at(lat, lon), "fee": None,
            "wheelchair": "yes" if wc > 0 else None, "changing_table": ct,
            "source_refs": [sid], "source_updated_at": clean(r.get("데이터기준일자")),
            "location_confidence": 0.90, "data_version": None, "region": "kr",
            "_raw": {"road": road, "jibun": clean(r.get("지번주소")), "kind": clean(r.get("공중화장실 구분")),
                     "manager": clean(r.get("관리기관명")), "hours_raw": clean(r.get("개방시간")),
                     "bell": norm_yn(r.get("비상벨 설치여부"))},
            "source_key": "busan_dongnae",
        })
    return out


def norm_galmaetgil(stats: Counter) -> list[dict]:
    import shapefile  # pyshp
    z = zipfile.ZipFile(config.RAW_PUB / "busan_galmaetgil_restrooms_20251030.zip")
    tmpdir = config.WORK / "galmaetgil_parsed"
    tmpdir.mkdir(parents=True, exist_ok=True)
    z.extractall(tmpdir)
    sf = shapefile.Reader(str(tmpdir / "gmgRestroomInfo.shp"), encoding="utf-8", encodingErrors="replace")
    fields = [f[0] for f in sf.fields][1:]
    out = []
    for n, sr in enumerate(sf.iterShapeRecords(), 1):
        stats["galmaetgil_raw_rows"] += 1
        rec = dict(zip(fields, sr.record))
        lat = to_float(rec.get("위도"))
        lon = to_float(rec.get("lon"))
        if not valid_latlon(lat, lon) and sr.shape.points:
            lon, lat = sr.shape.points[0][0], sr.shape.points[0][1]
        if not valid_latlon(lat, lon):
            stats["galmaetgil_drop_invalid_coord"] += 1
            continue
        row_name = rec.get("이름")
        road = next((v for k, v in rec.items() if k.startswith("도로명")), None)
        jibun = next((v for k, v in rec.items() if k.startswith("지번")), None)
        hours_raw = next((v for k, v in rec.items() if k.startswith("이용가")), None)
        oh = normalize_ko_hours(hours_raw)
        if clean(hours_raw) and oh is None:
            stats["galmaetgil_hours_unknown"] += 1
        sid = f"pub:busan-galmaetgil:{n}"
        out.append({
            "id": sid, "lat": round(lat, 7), "lon": round(lon, 7),
            "name": clean(row_name), "access": "public", "opening_hours": oh,
            "timezone": timezone_at(lat, lon), "fee": None, "wheelchair": None,
            "changing_table": None, "source_refs": [sid], "source_updated_at": None,
            "location_confidence": 0.90, "data_version": None, "region": "kr",
            "_raw": {"road": clean(road), "jibun": clean(jibun), "kind": clean(rec.get("구분")),
                     "hours_raw": clean(hours_raw), "course": rec.get("코스")},
            "source_key": "busan_galmaetgil",
        })
    return out


NORM_FUNCS = {
    "seoul_ssm": norm_seoul_ssm,
    "seoul_oa22586": norm_seoul_oa22586,
    "seoul_metro": norm_seoul_metro,
    "jeju_city": norm_jeju,
    "busan_dongnae": norm_dongnae,
    "busan_galmaetgil": norm_galmaetgil,
}


def normalize_public() -> dict:
    stats: Counter = Counter()
    summary = {"sources": {}, "generated_at": UTC_NOW}
    for key, fn in NORM_FUNCS.items():
        items = fn(stats)
        out_path = config.NORM_PUB / f"{key}.jsonl.gz"
        with gzip.open(out_path, "wt", encoding="utf-8", compresslevel=6) as f:
            for it in items:
                f.write(json.dumps(it, ensure_ascii=False, separators=(",", ":")) + "\n")
        summary["sources"][key] = {"items": len(items), "bytes_gz": out_path.stat().st_size}
        print(f"[norm-public] {key:16s} items={len(items)}", flush=True)
    summary["stats"] = dict(stats)
    (config.NORM_PUB / "_stats.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    return summary


def main(argv=None) -> int:
    config.ensure_dirs()
    _, osm_summary = normalize_osm()
    print(f"[norm-osm] items={osm_summary['items']} regions={osm_summary['regions_with_items']} "
          f"stats={osm_summary['stats']}", flush=True)
    pub_summary = normalize_public()
    print(json.dumps(pub_summary, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
