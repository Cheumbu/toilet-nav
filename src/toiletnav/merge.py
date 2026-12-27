"""중복 제거·병합 (병합 규칙 구현).

규칙:
  1. 동일 원천 ID: 자동 병합(같은 원천끼리는 좌표가 가까워도 이름만으로 합치지 않음 — 별개 시설일 수 있음).
  2. 다른 원천 + 30m 이내 + (시설명 일치, 주소 불일치 아님) → 자동 병합.
     또는 주소 일치 + 이름 불일치 아님 → 자동 병합.
  3. 30~100m: 추가 검증 대상(병합하지 않고 후보로 기록).
  4. 층·출입구(level/entrance)가 둘 다 있고 다르면 별개 시설 유지.
  5. 이름 또는 주소가 서로 다르면 좌표만으로 병합 금지.
  6. opening_hours 등 속성 충돌: 우선순위 원천 값 사용 + 출처별 값을 conflict_notes 에 보존.
  우선순위: 지자체 좌표(서울·제주·부산·갈맷길·서울교통공사) > OSM > 행안부(매칭된 것만, 빈칸 보강).

행안부 전국 CSV(좌표 없음, 53,780행): 이름·주소 매칭으로 기존 시설에 속성 보강, 매칭 실패는 보류(held).
"""
from __future__ import annotations

import copy
import csv
import gzip
import io
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config, coord_gate, layers  # noqa: E402
from toiletnav.geo import haversine_m  # noqa: E402
from toiletnav.normalize import clean, clean_multi, norm_yn, normalize_ko_hours, to_float  # noqa: E402

UTC_NOW = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

PUBLIC_KEYS = ["seoul_ssm", "seoul_oa22586", "seoul_metro", "jeju_city", "busan_dongnae", "busan_galmaetgil"]
SRC_RANK = {k: 1 for k in PUBLIC_KEYS}
SRC_RANK["osm"] = 2
SRC_RANK["moe"] = 3

MERGE_FIELDS = ["name", "access", "opening_hours", "fee", "wheelchair", "changing_table"]

_PROV = re.compile(
    r"^(서울특별시|서울시|부산광역시|부산시|대구광역시|대구시|인천광역시|인천시|광주광역시|광주시|대전광역시|대전시|"
    r"울산광역시|울산시|세종특별자치시|세종시|경기도|강원특별자치도|강원도|충청북도|충북|충청남도|충남|"
    r"전북특별자치도|전라북도|전북|전라남도|전남|경상북도|경북|경상남도|경상남도|경남|제주특별자치도|제주도)$"
)


def name_key(s: str | None) -> str | None:
    if not s:
        return None
    s = str(s).lower()
    s = re.sub(r"\(.*?\)|（.*?）|\[.*?\]", " ", s)
    s = re.sub(r"[^0-9a-z가-힣]", "", s)
    for w in ("공중화장실", "개방화장실", "간이화장실", "이동화장실", "화장실", "공중", "개방"):
        s = s.replace(w, "")
    return s or None


def addr_key(s: str | None) -> str | None:
    if not s:
        return None
    s = str(s).strip()
    s = re.sub(r"\(.*?\)|（.*?）", " ", s).strip()
    toks = s.split()
    if toks and _PROV.match(toks[0]):
        toks = toks[1:]
    out = re.sub(r"[\s,.\-]", "", "".join(toks)).lower()
    return out or None


def addr_eq(x: str, y: str) -> bool:
    """도로명주소 일치 판정 — 한쪽이 다른 쪽의 끝부분이면 같은 주소(예: '삼청로117' ⊂ '종로구삼청로117')."""
    if not x or not y:
        return False
    return x == y or x.endswith(y) or y.endswith(x)


def sgg_of(addr: str | None) -> str | None:
    """도로명/지번 주소에서 시군구 토큰(예: 강동구, 동래구, 제주시)."""
    if not addr:
        return None
    s = re.sub(r"\(.*?\)|（.*?）", " ", str(addr)).strip()
    toks = s.split()
    if toks and _PROV.match(toks[0]):
        toks = toks[1:]
    for t in toks[:2]:
        if t.endswith(("구", "군", "시")):
            return t
    return None


def _addresses(it: dict) -> list[str]:
    raw = it.get("_raw") or {}
    out = []
    for k in ("road", "jibun", "addr:full", "addr:street"):
        v = clean(raw.get(k))
        if not v:
            continue
        if k == "addr:street":
            hn = clean(raw.get("addr:housenumber"))
            v = f"{v} {hn}".strip() if hn else v
        if k == "addr:full":
            v = re.sub(r"^.*?[시도]\s+", "", v) if False else v
        out.append(v)
    return out


def _load_osm(kr_dest: list[dict], merged_out) -> Counter:
    stats = Counter()
    with gzip.open(config.NORM_OSM / "items.jsonl.gz", "rt", encoding="utf-8") as f:
        for line in f:
            it = json.loads(line)
            it["_src"] = "osm"
            if it.get("region") == "kr":
                kr_dest.append(it)
                stats["osm_kr"] += 1
            else:
                merged_out.append(it)
                stats["osm_non_kr"] += 1
    return stats


def _load_public(keys: list[str] | None = None) -> list[dict]:
    out = []
    for key in (PUBLIC_KEYS if keys is None else keys):
        p = config.NORM_PUB / f"{key}.jsonl.gz"
        with gzip.open(p, "rt", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                it = json.loads(line)
                it["_src"] = key
                out.append(it)
    return out


# --------------------------------------------------------------------------- clustering
class DSU:
    def __init__(self, n: int):
        self.p = list(range(n))

    def find(self, a: int) -> int:
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[rb] = ra


def cluster(items: list[dict], stats: Counter, candidates: list[dict]) -> list[list[dict]]:
    n = len(items)
    for i, it in enumerate(items):
        it["_nk"] = name_key(it.get("name"))
        addrs = _addresses(it)
        it["_addrs"] = addrs
        it["_ak"] = [addr_key(a) for a in addrs if addr_key(a)]
        it["_sgg"] = next((sgg_of(a) for a in addrs if sgg_of(a)), None)
        it["_level"] = clean(it.get("level") or (it.get("_raw") or {}).get("level"))
        it["_entrance"] = clean(it.get("entrance") or (it.get("_raw") or {}).get("entrance"))

    # 동일 원천 ID 중복(있으면) 자동 병합
    dsu = DSU(n)
    seen_ids: dict[str, int] = {}
    for i, it in enumerate(items):
        sid = it["id"]
        if sid in seen_ids:
            stats["merge_same_source_id"] += 1
            dsu.union(seen_ids[sid], i)
        else:
            seen_ids[sid] = i

    grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for i, it in enumerate(items):
        grid[(math.floor(it["lat"] * 1000), math.floor(it["lon"] * 1000))].append(i)

    for i, a in enumerate(items):
        ci, cj = math.floor(a["lat"] * 1000), math.floor(a["lon"] * 1000)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for j in grid.get((ci + di, cj + dj), ()):  # noqa: B007
                    if j <= i:
                        continue
                    b = items[j]
                    if a["_src"] == b["_src"]:
                        continue
                    d = haversine_m(a["lat"], a["lon"], b["lat"], b["lon"])
                    if d > 100.0:
                        continue
                    ok, reason = decide(a, b, d)
                    if ok:
                        dsu.union(i, j)
                        stats[f"merge_{reason}"] += 1
                    else:
                        stats[f"nomerge_{reason}"] += 1
                        if reason in ("verify_30_100", "name_conflict", "addr_conflict", "both_conflict"):
                            candidates.append({
                                "a": a["id"], "b": b["id"], "a_src": a["_src"], "b_src": b["_src"],
                                "distance_m": round(d, 1), "reason": reason,
                                "a_name": a.get("name"), "b_name": b.get("name"),
                                "a_addr": (a.get("_addrs") or [None])[0], "b_addr": (b.get("_addrs") or [None])[0],
                            })
    clusters: dict[int, list[dict]] = defaultdict(list)
    for i in range(n):
        clusters[dsu.find(i)].append(items[i])
    return list(clusters.values())


def decide(a: dict, b: dict, d: float) -> tuple[bool, str]:
    if a["_level"] and b["_level"] and a["_level"] != b["_level"]:
        return False, "separate_level"
    if a["_entrance"] and b["_entrance"] and a["_entrance"] != b["_entrance"]:
        return False, "separate_entrance"
    nk_a, nk_b = a["_nk"], b["_nk"]
    name_match = bool(nk_a and nk_b and nk_a == nk_b)
    name_conflict = bool(nk_a and nk_b and nk_a != nk_b)
    ak_a, ak_b = a["_ak"], b["_ak"]
    addr_match = any(addr_eq(x, y) for x in ak_a for y in ak_b)
    addr_conflict = bool(ak_a and ak_b and not addr_match)
    if d <= 30.0:
        if name_match and not addr_conflict:
            return True, "name30"
        if addr_match and not name_conflict:
            return True, "addr30"
        if name_conflict and addr_conflict:
            return False, "both_conflict"
        if name_conflict:
            return False, "name_conflict"
        if addr_conflict:
            return False, "addr_conflict"
        return False, "no_evidence"
    # 30 < d <= 100
    if name_match or addr_match:
        return False, "verify_30_100"
    return False, "far_no_evidence"


def n_filled(it: dict) -> int:
    return sum(1 for k in MERGE_FIELDS if it.get(k) is not None)


def build_merged(cluster: list[dict], stats: Counter) -> dict:
    members = sorted(cluster, key=lambda x: (SRC_RANK.get(x["_src"], 9), -float(x.get("location_confidence") or 0),
                                             -n_filled(x), -len(_addresses(x)), x["id"]))
    primary = members[0]
    merged = {"id": primary["id"], "lat": primary["lat"], "lon": primary["lon"]}
    conflicts: dict[str, dict] = {}
    for f in MERGE_FIELDS:
        val = None
        seen: dict[str, object] = {}
        for m in members:
            v = m.get(f)
            if v is None:
                continue
            if val is None:
                val = v
            src_label = m["_src"]
            seen.setdefault(src_label, v)
        merged[f] = val
        if len(set(seen.values())) > 1:
            conflicts[f] = seen
            stats[f"conflict_{f}"] += 1
    merged["timezone"] = primary.get("timezone")
    refs = sorted({r for m in members for r in m.get("source_refs", [])})
    merged["source_refs"] = refs
    dates = [m.get("source_updated_at") for m in members if m.get("source_updated_at")]
    merged["source_updated_at"] = max(dates) if dates else None
    conf = max(float(m.get("location_confidence") or 0) for m in members)
    n_src = len({m["_src"] for m in members})
    if n_src >= 2:
        conf = min(1.0, conf + 0.05)
    merged["location_confidence"] = round(conf, 2)
    merged["data_version"] = None
    merged["region"] = primary.get("region", "kr")
    if conflicts:
        merged["conflict_notes"] = conflicts
    if len(members) > 1:
        stats["merged_clusters_multi"] += 1
        stats[f"cluster_size_{min(len(members), 6)}"] += 1
    stats["cluster_sources_" + "+".join(sorted({m["_src"] for m in members}))[:60]] += 1
    return merged


# --------------------------------------------------------------------------- 행안부 매칭
def _read_moe() -> list[dict]:
    text = gzip.open(config.RAW_PUB / "moe_public_restrooms_20251127.csv.gz", "rb").read().decode("cp949", errors="replace")
    return list(csv.DictReader(io.StringIO(text)))


def match_moe(merged_kr: list[dict], kr_members: dict[str, list[dict]], stats: Counter,
              conflicts_out: list[dict]) -> dict:
    rows = _read_moe()
    stats["moe_rows"] = len(rows)
    name_idx: dict[str, list[int]] = defaultdict(list)
    addr_idx: dict[str, list[int]] = defaultdict(list)
    sgg_name_idx: dict[tuple[str, str], list[int]] = defaultdict(list)
    for i, m in enumerate(merged_kr):
        members = kr_members[m["id"]]
        nks, aks, sggs = set(), set(), set()
        for mem in members:
            nk = mem.get("_nk")
            if nk:
                nks.add(nk)
            for ak in mem.get("_ak", []):
                aks.add(ak)
            if mem.get("_sgg"):
                sggs.add(mem["_sgg"])
        for nk in nks:
            name_idx[nk].append(i)
        for ak in aks:
            addr_idx[ak].append(i)
        for nk in nks:
            for sgg in sggs:
                sgg_name_idx[(sgg, nk)].append(i)

    held = []
    matched_ids: dict[str, list[str]] = defaultdict(list)
    for row in rows:
        mgrno = clean(row.get("관리번호")) or ""
        nm = clean(row.get("화장실명"))
        road = clean(row.get("소재지도로명주소"))
        jibun = clean(row.get("소재지지번주소"))
        nk = name_key(nm)
        ak_road, ak_jibun = addr_key(road), addr_key(jibun)
        sgg = sgg_of(road) or sgg_of(jibun)
        cands: set[int] = set()
        for ak in (ak_road, ak_jibun):
            if ak:
                cands.update(addr_idx.get(ak, ()))
        if nk:
            cands.update(name_idx.get(nk, ()))
        chosen = None
        reason = ""
        if cands:
            # 1) 주소(도로명/지번) 일치 후보
            strong = [c for c in cands if any(
                (ak_road and addr_eq(ak_road, x)) or (ak_jibun and addr_eq(ak_jibun, x))
                for x in merged_kr[c].get("_aks", ()))]
            name_ok = [c for c in strong if nk and nk in merged_kr[c].get("_nks", ())]
            pick = name_ok or strong
            if len(pick) == 1:
                chosen = pick[0]
                reason = "address"
            elif len(pick) > 1:
                # 이름 일치 후보가 우선, 그래도 여러 개면 시군구 코드로 좁힌다
                sg = [c for c in pick if sgg and sgg in merged_kr[c].get("_sggs", ())]
                if len(sg) == 1:
                    chosen = sg[0]
                    reason = "address+sgg"
                else:
                    stats["moe_ambiguous"] += 1
                    held.append({"id": mgrno, "name": nm, "road": road, "reason": "ambiguous_multiple"})
                    continue
            elif nk:
                weak = sgg_name_idx.get((sgg, nk), []) if sgg else []
                if len(weak) == 1:
                    chosen = weak[0]
                    reason = "name+sgg"
                elif len(weak) > 1:
                    stats["moe_ambiguous"] += 1
                    held.append({"id": mgrno, "name": nm, "road": road, "reason": "ambiguous_name_sgg"})
                    continue
        if chosen is None:
            held.append({"id": mgrno, "name": nm, "road": road, "jibun": jibun, "reason": "no_match"})
            continue
        m = merged_kr[chosen]
        stats[f"moe_match_{reason}"] += 1
        # 속성 보강(빈칸만) — 우선순위 최하
        hours = normalize_ko_hours(row.get("개방시간"), row.get("개방시간상세"))
        changes = {}
        if m.get("name") is None and nm:
            m["name"] = nm
            changes["name"] = nm
        if m.get("opening_hours") is None and hours:
            m["opening_hours"] = hours
            changes["opening_hours"] = hours
        elif m.get("opening_hours") and hours and m["opening_hours"] != hours:
            conflicts_out.append({"id": m["id"], "field": "opening_hours", "merged": m["opening_hours"], "moe": hours})
            stats["moe_hours_conflict"] += 1
        ct = norm_yn(row.get("기저귀교환대유무"))
        if m.get("changing_table") is None and ct:
            m["changing_table"] = ct
            changes["changing_table"] = ct
        elif m.get("changing_table") and ct and m["changing_table"] != ct:
            stats["moe_changing_table_conflict"] += 1
        kind = clean(row.get("구분명"))
        if m.get("access") is None and kind in ("공중화장실", "개방화장실", "간이화장실"):
            m["access"] = "public"
        d = clean(row.get("데이터기준일자"))
        if d and (m.get("source_updated_at") is None or d > m["source_updated_at"]):
            m["source_updated_at"] = d
        if f"moe:{mgrno}" not in m["source_refs"]:
            m["source_refs"].append(f"moe:{mgrno}")
            m["source_refs"].sort()
        matched_ids[m["id"]].append(mgrno)
    return {"held": held, "matched": matched_ids}


def _write_jsonl_gz(path: Path, rows, compresslevel: int = 4) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=compresslevel) as out:
        for r in rows:
            out.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n")
    tmp.replace(path)


def _prep_moe_index(merged_kr: list[dict], kr_members: dict[str, list[dict]]) -> None:
    """match_moe 가 쓰는 보조 인덱스(_nks/_aks/_sggs)를 병합 레코드에 붙인다."""
    for m in merged_kr:
        ms = kr_members[m["id"]]
        m["_nks"] = sorted({x["_nk"] for x in ms if x.get("_nk")})
        m["_aks"] = sorted({ak for x in ms for ak in x.get("_ak", [])})
        m["_sggs"] = sorted({x["_sgg"] for x in ms if x.get("_sgg")})


def _strip_moe_index(merged_kr: list[dict]) -> None:
    for m in merged_kr:
        for k in ("_nks", "_aks", "_sggs"):
            m.pop(k, None)


def apply_moe_for_layer(layer: str, merged_kr: list[dict], kr_members: dict[str, list[dict]],
                        stats: Counter, conflicts_out: list[dict]) -> tuple[list[dict], dict | None]:
    """레이어별 행안부(제한 없음) 속성 보강. (결과 레코드 리스트, moe 결과) 반환.

    - odbl         : 병합 결과에 직접 1회 매칭(A안).
    - public-seoul : 입력을 복제한 사본에 독립적으로 1회 매칭(B안) — 원본 리스트는 건드리지 않는다.
    """
    ld = layers.layer_def(layer)
    if ld["moe"] == "independent-copy":
        target = copy.deepcopy(merged_kr)
        _prep_moe_index(target, kr_members)
        moe = match_moe(target, kr_members, stats, conflicts_out)
        _strip_moe_index(target)
        return target, moe
    if ld["moe"] == "merge":
        _prep_moe_index(merged_kr, kr_members)
        moe = match_moe(merged_kr, kr_members, stats, conflicts_out)
        _strip_moe_index(merged_kr)
        return merged_kr, moe
    return merged_kr, None


def build_layer(layer: str, out_dir: Path | None = None) -> dict:
    """라이선스 레이어 하나(odbl 또는 public-seoul)를 독립적으로 병합해 data/layers/<layer>/ 에 쓴다.

    기존 `data/merged/**`·`data/normalized/**`·`data/raw/**` 는 읽기만 하고 쓰지 않는다.
    """
    ld = layers.layer_def(layer)
    out_dir = Path(out_dir) if out_dir else layers.layer_dir(layer)
    out_dir.mkdir(parents=True, exist_ok=True)

    stats: Counter = Counter()
    candidates: list[dict] = []
    merged_out: list[dict] = []
    kr_items: list[dict] = []

    if ld["include_osm"]:
        stats.update(_load_osm(kr_items, merged_out))
    pub = _load_public(ld["public_keys"])
    stats["public_items"] += len(pub)
    for p in pub:
        stats[f"public_{p['_src']}"] += 1
    kr_items.extend(pub)

    # 좌표·시간대 게이트 — 원천 접두별 허용 상자·기대 시간대(Asia/Seoul) 밖 레코드는 격리한다.
    kr_items, coord_dropped, coord_counts = coord_gate.filter_records(kr_items)
    stats.update(coord_counts)
    stats["kr_before_dedupe"] = len(kr_items)

    clusters = cluster(kr_items, stats, candidates)
    kr_members: dict[str, list[dict]] = {}
    merged_kr: list[dict] = []
    for cl in clusters:
        m = build_merged(cl, stats)
        merged_kr.append(m)
        kr_members[m["id"]] = cl
    stats["kr_after_dedupe"] = len(merged_kr)
    stats["kr_removed"] = stats["kr_before_dedupe"] - stats["kr_after_dedupe"]

    moe_conflicts: list[dict] = []
    merged_kr, moe = apply_moe_for_layer(layer, merged_kr, kr_members, stats, moe_conflicts)
    if moe is not None:
        stats["moe_matched"] = len(moe["matched"])
        stats["moe_held"] = len(moe["held"])
    else:
        moe = {"held": [], "matched": {}}

    # 교차 혼입 자체 점검 — 금지 접두사가 하나라도 있으면 중단
    violations = layers.find_violations(layer, merged_kr + merged_out)
    if violations:
        raise RuntimeError(f"layer {layer} violation: {violations[:5]}")

    rows_written = 0
    seen_out: set[str] = set()
    out_path = out_dir / "facilities.jsonl.gz"
    tmp = out_path.with_suffix(".gz.tmp")
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=4) as out:
        for m in merged_kr:
            out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
            seen_out.add(m["id"])
            rows_written += 1
        for m in merged_out:
            for k in ("_raw", "_src", "_osm_type", "_osm_version", "level", "entrance"):
                m.pop(k, None)
            if m["id"] in seen_out:      # 국경·분쟁지역 중복 → 먼저 쓴 지역만 유지
                stats["dup_id_dropped_cross_region"] += 1
                continue
            seen_out.add(m["id"])
            out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
            rows_written += 1
    tmp.replace(out_path)
    stats["merged_total"] = rows_written

    held_path = out_dir / "kr_moe_held.jsonl.gz"
    _write_jsonl_gz(held_path, moe["held"], compresslevel=6)

    # 리포트(레이어별 파일명 — 기존 리포트 덮어쓰기 금지)
    config.REPORTS.mkdir(parents=True, exist_ok=True)
    cand_path = config.REPORTS / f"merge_candidates_{layer}.jsonl.gz"
    _write_jsonl_gz(cand_path, candidates, compresslevel=6)
    conflict_path = config.REPORTS / f"merge_conflicts_{layer}.jsonl.gz"
    _write_jsonl_gz(conflict_path, moe_conflicts, compresslevel=6)
    rel = lambda p: str(Path(p).relative_to(config.ROOT)) if str(p).startswith(str(config.ROOT)) else str(p)  # noqa: E731
    report = {
        "generated_at": UTC_NOW,
        "layer": layer,
        "license": ld["license"],
        "moe_mode": ld["moe"],
        "public_keys": list(ld["public_keys"]),
        "include_osm": ld["include_osm"],
        "stats": dict(stats),
        "candidates_total": len(candidates),
        "candidates_by_reason": dict(Counter(c["reason"] for c in candidates)),
        "moe_held_by_reason": dict(Counter(h["reason"] for h in moe["held"])),
        "moe_conflicts": len(moe_conflicts),
        "outputs": {"facilities": rel(out_path), "moe_held": rel(held_path)},
    }
    (config.REPORTS / f"merge_report_{layer}.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    (config.REPORTS / f"coord_gate_{layer}.json").write_text(
        json.dumps({"generated_at": UTC_NOW, "layer": layer, "rules": [
            {"prefix": p, "box": list(b), "timezone": tz, "source": d}
            for p, b, tz, d in coord_gate.PREFIX_RULES],
            "counts": dict(coord_counts), "dropped": coord_dropped}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"layer": layer, "stats": dict(stats)}, ensure_ascii=False)[:2000])
    return report


def main(argv=None) -> int:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--osm-only", action="store_true", help="공공데이터 병합 전 OSM 단독 기준선(1차 버전용)")
    ap.add_argument("--layer", choices=list(layers.LAYERS), default=None,
                    help="라이선스 레이어만 분리 빌드(odbl / public-seoul). 생략 시 기존 혼합 병합(레거시)")
    ap.add_argument("--out-dir", default=None, help="--layer 산출물 디렉터리(기본 data/layers/<layer>)")
    args = ap.parse_args(argv)

    if args.layer:
        if args.osm_only:
            ap.error("--layer 와 --osm-only 는 함께 쓸 수 없습니다")
        build_layer(args.layer, Path(args.out_dir) if args.out_dir else None)
        return 0

    config.ensure_dirs()
    stats: Counter = Counter()
    candidates: list[dict] = []
    merged_out: list[dict] = []
    kr_items: list[dict] = []

    stats.update(_load_osm(kr_items, merged_out))
    if not args.osm_only:
        pub = _load_public()
        stats["public_items"] += len(pub)
        for p in pub:
            stats[f"public_{p['_src']}"] += 1
        kr_items.extend(pub)
    stats["kr_before_dedupe"] = len(kr_items)

    clusters = cluster(kr_items, stats, candidates)
    kr_members: dict[str, list[dict]] = {}
    merged_kr: list[dict] = []
    for cl in clusters:
        m = build_merged(cl, stats)
        merged_kr.append(m)
        kr_members[m["id"]] = cl
    stats["kr_after_dedupe"] = len(merged_kr)
    stats["kr_removed"] = stats["kr_before_dedupe"] - stats["kr_after_dedupe"]

    if args.osm_only:
        out_path = config.MERGED / "facilities_osm_only.jsonl.gz"
        tmp = out_path.with_suffix(".gz.tmp")
        seen_out: set[str] = set()
        with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=4) as out:
            for m in merged_kr:
                out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
                seen_out.add(m["id"])
            for m in merged_out:
                for k in ("_raw", "_src", "_osm_type", "_osm_version", "level", "entrance"):
                    m.pop(k, None)
                if m["id"] in seen_out:      # 국경·분쟁지역: 두 국가 area 질의에 같은 요소가 나오면 먼저 쓴 지역만 유지
                    stats["dup_id_dropped_cross_region"] += 1
                    continue
                seen_out.add(m["id"])
                out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
        tmp.replace(out_path)
        stats["merged_total"] = len(seen_out)
        report = {"generated_at": UTC_NOW, "mode": "osm_only", "stats": dict(stats),
                  "outputs": {"facilities": str(out_path)}}
        (config.REPORTS / "merge_report_osm_only.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
        print(json.dumps(dict(stats), ensure_ascii=False)[:1500])
        return 0

    # 행안부 매칭용 보조 인덱스 필드
    for m in merged_kr:
        ms = kr_members[m["id"]]
        m["_nks"] = sorted({x["_nk"] for x in ms if x.get("_nk")})
        m["_aks"] = sorted({ak for x in ms for ak in x.get("_ak", [])})
        m["_sggs"] = sorted({x["_sgg"] for x in ms if x.get("_sgg")})

    moe_conflicts: list[dict] = []
    moe = match_moe(merged_kr, kr_members, stats, moe_conflicts)
    stats["moe_matched"] = len(moe["matched"])
    stats["moe_held"] = len(moe["held"])
    for m in merged_kr:
        for k in ("_nks", "_aks", "_sggs"):
            m.pop(k, None)

    rows_written = 0
    seen_out: set[str] = set()
    out_path = config.MERGED / "facilities.jsonl.gz"
    tmp = out_path.with_suffix(".gz.tmp")
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=4) as out:
        for m in merged_kr:
            out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
            seen_out.add(m["id"])
            rows_written += 1
        for m in merged_out:
            # OSM 단독(비한국)은 이미 표준 스키마 + _raw 포함 → 내부 필드 정리
            for k in ("_raw", "_src", "_osm_type", "_osm_version", "level", "entrance"):
                m.pop(k, None)
            if m["id"] in seen_out:      # 국경·분쟁지역(크림반도 등): 두 국가 area 질의 중복 → 먼저 쓴 지역만 유지
                stats["dup_id_dropped_cross_region"] += 1
                continue
            seen_out.add(m["id"])
            out.write(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n")
            rows_written += 1
    tmp.replace(out_path)
    stats["merged_total"] = rows_written

    # 보류: 행안부 미매칭
    held_path = config.MERGED / "kr_moe_held.jsonl.gz"
    with gzip.open(held_path, "wt", encoding="utf-8", compresslevel=6) as f:
        for h in moe["held"]:
            f.write(json.dumps(h, ensure_ascii=False) + "\n")

    # 후보·충돌 기록
    cand_path = config.REPORTS / "merge_candidates.jsonl.gz"
    with gzip.open(cand_path, "wt", encoding="utf-8", compresslevel=6) as f:
        for c in candidates:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    conflict_path = config.REPORTS / "merge_conflicts.jsonl.gz"
    with gzip.open(conflict_path, "wt", encoding="utf-8", compresslevel=6) as f:
        for c in moe_conflicts:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")

    report = {
        "generated_at": UTC_NOW,
        "stats": dict(stats),
        "candidates_total": len(candidates),
        "candidates_by_reason": dict(Counter(c["reason"] for c in candidates)),
        "moe_held_by_reason": dict(Counter(h["reason"] for h in moe["held"])),
        "moe_conflicts": len(moe_conflicts),
        "outputs": {"facilities": str(out_path), "moe_held": str(held_path)},
    }
    (config.REPORTS / "merge_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("candidates_total", "candidates_by_reason", "moe_held_by_reason", "moe_conflicts")},
                     ensure_ascii=False, indent=1))
    print(json.dumps(dict(stats), ensure_ascii=False, indent=1)[:4000])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
