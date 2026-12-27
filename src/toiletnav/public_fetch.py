"""한국 공공데이터(행안부·서울·부산·제주) 다운로드·캐시 + 출처 기록.

실제로 내려받아 본 결과(2026-12-26):
  - 행안부 전국 공중화장실정보 CSV(좌표 없음, 53,780행): data.go.kr 15075531 → file.localdata.go.kr
    (Referer 필요). 성공.
  - 서울 스마트서울맵 테마 100106(contents.xlsx, 4,754행, 좌표): map.seoul.go.kr 공개 export. 성공.
  - 서울 열린데이터광장 OA-22586 CSV(4,547행, 좌표): datafile.seoul.go.kr 직접 파일. 성공
    (데이터셋 페이지에는 서비스 종료 안내가 뜨지만 파일 엔드포인트는 살아 있음).
  - 서울교통공사 역사공중화장실정보(312행, 좌표·역층·게이트): data.go.kr 15044453. 성공.
  - 제주특별자치도 제주시 공중화장실(503행, 좌표): data.go.kr 15110521. 성공.
  - 부산광역시 동래구 개방화장실 현황(115행, 좌표): data.go.kr 3079086. 성공.
  - 부산광역시 갈맷길 화장실정보 SHP(197점, 좌표): data.go.kr 15084238. 성공.
  - 국가철도공단 부산 도시철도 노선별 화장실(1호선 228·김해 42·2호선 86·3호선 34·4호선 28행):
    좌표 없음(역명·역층·출구만) → 보류 레이어만 보관.
  - 용인도시공사 공중화장실 현황(50행): 좌표 없음 → 보류.
  - 부산광역시 해운대구 공중화장실 정보조회 서비스(15070795): OpenAPI, 인증키 필수
    (키 없이 호출 시 401 "인증키는 필수 항목 입니다.") → 시도 결과만 기록, 병합 제외.
  - 서울 OA-1370(좌표계 WGS1984): 데이터셋 종료(종료일 2024-12-03) → 수집 제외.

파일은 data/raw/public/ 에 두고 출처 메타는 _sources.json 에 기록한다.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from toiletnav import config  # noqa: E402

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")

# key, 파일명, 행안부/서울 등 원천 식별, 제목, 제공기관, 데이터셋 URL, 다운로드 URL(설명), 라이선스, 좌표 유무
SOURCES = [
    {
        "key": "moe_nationwide",
        "file": "moe_public_restrooms_20251127.csv.gz",
        "title": "행정안전부_공중화장실정보 (전국공중화장실표준데이터)",
        "provider": "행정안전부",
        "dataset": "https://www.data.go.kr/data/15075531/fileData.do",
        "download": "https://file.localdata.go.kr/file/download/public_restroom_info/info (Referer: data.go.kr)",
        "license": "이용허락범위 제한 없음 (공공누리 해당 없음, data.go.kr 정책)",
        "has_coords": False,
        "encoding": "cp949",
        "note": "2025-02부터 지자체 원천의 WGS84 위도·경도 제공 중단. 이름·주소·관리번호 매칭 보강용.",
    },
    {
        "key": "seoul_ssm",
        "file": "seoul_smartseoulmap_theme100106_contents.xlsx",
        "title": "서울 스마트서울맵 공중화장실 (theme_id=100106) contents.xlsx",
        "provider": "서울특별시",
        "dataset": "https://map.seoul.go.kr/smgis2/ (스마트서울맵 갤러리 테마 100106)",
        "download": "POST https://map.seoul.go.kr/smgis/webs/contents/contents.do?mode=downloadGeomFormatXLSX&down_type=xlsx&lan_type=KOR&conts_type=A&theme_id=100106",
        "license": "공공누리 제1유형(출처표시) / 스마트서울맵 BY",
        "has_coords": True,
        "encoding": "xlsx",
        "note": "contents.xlsx (4,754행, 77열). coord.xlsx 는 점 데이터라 미사용.",
    },
    {
        "key": "seoul_oa22586",
        "file": "seoul_open_data_oa22586.csv.gz",
        "title": "서울시 공중화장실 위치정보 (OA-22586)",
        "provider": "서울특별시",
        "dataset": "https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do",
        "download": "https://datafile.seoul.go.kr/bigfile/iot/sheet/csv/download.do?&srvType=S&infId=OA-22586&serviceKind=1",
        "license": "공공누리 제1유형(출처표시)",
        "has_coords": True,
        "encoding": "cp949",
        "note": "페이지에는 서비스 종료 안내가 보이지만 파일 엔드포인트는 2026-12-26 현재 응답(4,547행).",
    },
    {
        "key": "seoul_metro",
        "file": "seoul_metro_restrooms_20260212.csv.gz",
        "title": "서울교통공사_역사공중화장실정보_20260212",
        "provider": "서울교통공사",
        "dataset": "https://www.data.go.kr/data/15044453/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드(로그인 불요)",
        "license": "이용허락범위 제한 없음",
        "has_coords": True,
        "encoding": "cp949",
        "note": "역층·게이트 내외·출입구 번호 포함 → 층·출입구가 다른 시설은 병합하지 않는다.",
    },
    {
        "key": "jeju_city",
        "file": "jeju_city_restrooms_20251231.csv.gz",
        "title": "제주특별자치도 제주시_공중화장실_20251231",
        "provider": "제주특별자치도 제주시",
        "dataset": "https://www.data.go.kr/data/15110521/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드(로그인 불요)",
        "license": "이용허락범위 제한 없음",
        "has_coords": True,
        "encoding": "cp949",
        "note": "",
    },
    {
        "key": "busan_dongnae",
        "file": "busan_dongnae_restrooms_20261209.csv.gz",
        "title": "부산광역시_동래구_개방화장실 현황_20261209",
        "provider": "부산광역시 동래구",
        "dataset": "https://www.data.go.kr/data/3079086/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드(로그인 불요)",
        "license": "이용허락범위 제한 없음",
        "has_coords": True,
        "encoding": "cp949",
        "note": "",
    },
    {
        "key": "busan_galmaetgil",
        "file": "busan_galmaetgil_restrooms_20251030.zip",
        "title": "부산광역시_갈맷길 화장실정보(SHP)_20251030",
        "provider": "부산광역시",
        "dataset": "https://www.data.go.kr/data/15084238/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드(로그인 불요)",
        "license": "이용허락범위 제한 없음",
        "has_coords": True,
        "encoding": "shapefile(utf-8 dbf)",
        "note": "197점, 위도/lon 필드. DBF 필드명이 10바이트에서 잘려 멀티바이트가 깨짐 → encodingErrors='replace'.",
    },
    # --- 좌표 없음 → 보류(held) 레이어
    {
        "key": "busan_metro_line1",
        "file": "busan_metro_line1_20260630.csv.gz",
        "title": "국가철도공단_부산교통공사_화장실_20260630",
        "provider": "국가철도공단",
        "dataset": "https://www.data.go.kr/data/15041234/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "1호선 228행. 역명·역층·출입구만 있고 좌표 없음 → 보류(추후 역 좌표 매칭).",
        "held": True,
    },
    {
        "key": "busan_metro_gimhae",
        "file": "busan_metro_gimhae_20260630.csv.gz",
        "title": "국가철도공단_부산김해경전철_화장실_20260630",
        "provider": "국가철도공단",
        "dataset": "https://www.data.go.kr/data/15041235/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "42행. 좌표 없음 → 보류.",
        "held": True,
    },
    {
        "key": "busan_metro_line2",
        "file": "busan_metro_line2_20260630.csv.gz",
        "title": "국가철도공단_부산2호선_화장실_20260630",
        "provider": "국가철도공단",
        "dataset": "https://www.data.go.kr/data/15041236/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "86행. 좌표 없음 → 보류.",
        "held": True,
    },
    {
        "key": "busan_metro_line3",
        "file": "busan_metro_line3_20260630.csv.gz",
        "title": "국가철도공단_부산3호선_화장실_20260630",
        "provider": "국가철도공단",
        "dataset": "https://www.data.go.kr/data/15041237/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "34행. 좌표 없음 → 보류.",
        "held": True,
    },
    {
        "key": "busan_metro_line4",
        "file": "busan_metro_line4_20260630.csv.gz",
        "title": "국가철도공단_부산4호선_화장실_20260630",
        "provider": "국가철도공단",
        "dataset": "https://www.data.go.kr/data/15041238/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "28행. 좌표 없음 → 보류.",
        "held": True,
    },
    {
        "key": "yongin",
        "file": "yongin_restrooms_20261209.csv.gz",
        "title": "용인도시공사_공중화장실 현황_20261209",
        "provider": "용인도시공사",
        "dataset": "https://www.data.go.kr/data/15060017/fileData.do",
        "download": "data.go.kr 파일데이터 다운로드",
        "license": "이용허락범위 제한 없음",
        "has_coords": False,
        "encoding": "cp949",
        "note": "50행. 시설명·주소만, 좌표 없음 → 보류.",
        "held": True,
    },
]

# .work 에 이미 내려받아 둔 파일(테스트 다운로드)과 캐노니컬 파일명 매핑
WORK_MAP = {
    "moe_nationwide": "moe_public_restroom_info.csv",
    "seoul_ssm": "seoul_ssm.zip",
    "seoul_oa22586": "seoul_oa22586.csv",
    "seoul_metro": "subway.csv",
    "jeju_city": "jeju.csv",
    "busan_dongnae": "dongnae.bin",
    "busan_galmaetgil": "galmaetgil.bin",
    "busan_metro_line1": "busan_line_all.csv",
    "busan_metro_gimhae": "busan_gimhae.csv",
    "busan_metro_line2": "busan_line2.csv",
    "busan_metro_line3": "busan_line3.csv",
    "busan_metro_line4": "busan_line4.csv",
    "yongin": "yongin.bin",
}


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _gzip_text(src: Path, dst: Path) -> int:
    raw = src.read_bytes()
    with gzip.open(dst, "wb", compresslevel=6) as f:
        f.write(raw)
    return len(raw)


def download_data_go_kr_file(pk: str, out: Path) -> None:
    """data.go.kr 파일데이터(로그인 불요) — 페이지의 fn_fileDataDown 인자 → 다운로드 API → 파일."""
    s = requests.Session()
    s.headers.update({"User-Agent": UA})
    page = s.get(f"https://www.data.go.kr/data/{pk}/fileData.do", timeout=40)
    m = re.search(r"fn_fileDataDown\('(\d+)',\s*'([^']+)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\)", page.text)
    if not m:
        raise RuntimeError(f"{pk}: fn_fileDataDown not found")
    pk2, uddi, atch, sn, _hist = m.groups()
    r = s.post("https://www.data.go.kr/tcs/dss/selectFileDataDownload.do",
               data={"publicDataDetailPk": uddi, "publicDataPk": pk2, "atchFileId": atch,
                     "fileDetailSn": sn, "publicDataTyCode": "PR0051"}, timeout=60)
    j = r.json()
    atch_file_id, sn2 = j.get("atchFileId"), j.get("fileDetailSn")
    info = j.get("dataSetFileDetailInfo", {})
    name = info.get("dataNm") or info.get("publicDataSj")
    s.post("https://www.data.go.kr/cmm/cmm/check-limit.json",
           data={"atchFileId": atch_file_id, "fileDetailSn": sn2}, timeout=40)
    r3 = s.get("https://www.data.go.kr/cmm/cmm/fileDownload.do",
               params={"atchFileId": atch_file_id, "fileDetailSn": sn2, "dataNm": name}, timeout=180)
    r3.raise_for_status()
    out.write_bytes(r3.content)


def download_moe_nationwide(out_csv: Path) -> None:
    s = requests.Session()
    s.headers.update({"User-Agent": UA, "Referer": "https://www.data.go.kr/"})
    s.get("https://file.localdata.go.kr/file/public_restroom_info/info", timeout=60)
    s.get("https://file.localdata.go.kr/file/validate/download-count",
          headers={"Referer": "https://file.localdata.go.kr/file/public_restroom_info/info"}, timeout=30)
    r = s.get("https://file.localdata.go.kr/file/download/public_restroom_info/info",
              headers={"Referer": "https://file.localdata.go.kr/file/public_restroom_info/info"},
              timeout=300)
    r.raise_for_status()
    out_csv.write_bytes(r.content)


def download_seoul_ssm(out_xlsx: Path) -> None:
    url = ("https://map.seoul.go.kr/smgis/webs/contents/contents.do?mode=downloadGeomFormatXLSX"
           "&down_type=xlsx&lan_type=KOR&conts_type=A&theme_id=100106")
    r = requests.post(url, headers={"User-Agent": UA}, timeout=180)
    r.raise_for_status()
    tmp = out_xlsx.with_suffix(".zip")
    tmp.write_bytes(r.content)
    with zipfile.ZipFile(tmp) as z:
        out_xlsx.write_bytes(z.read("contents.xlsx"))
    tmp.unlink()


def download_seoul_oa22586(out_csv: Path) -> None:
    url = ("https://datafile.seoul.go.kr/bigfile/iot/sheet/csv/download.do?"
           "&srvType=S&infId=OA-22586&serviceKind=1")
    r = requests.get(url, headers={"User-Agent": UA}, timeout=180)
    r.raise_for_status()
    out_csv.write_bytes(r.content)


DOWNLOAD_PK = {
    "seoul_metro": "15044453",
    "jeju_city": "15110521",
    "busan_dongnae": "3079086",
    "busan_galmaetgil": "15084238",
    "busan_metro_line1": "15041234",
    "busan_metro_gimhae": "15041235",
    "busan_metro_line2": "15041236",
    "busan_metro_line3": "15041237",
    "busan_metro_line4": "15041238",
    "yongin": "15060017",
}


def main() -> int:
    config.ensure_dirs()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    sources_meta = []
    for src in SOURCES:
        key = src["key"]
        dst = config.RAW_PUB / src["file"]
        work = config.WORK / WORK_MAP[key] if key in WORK_MAP else None
        gz = dst.suffix == ".gz"
        if not dst.exists():
            if work is not None and work.is_file():
                raw_path = work
                if key == "seoul_ssm":
                    with zipfile.ZipFile(work) as z:
                        dst.write_bytes(z.read("contents.xlsx"))
                    raw_path = None
            else:
                raw_path = config.WORK / ("dl_" + key)
                if key == "moe_nationwide":
                    download_moe_nationwide(raw_path)
                elif key == "seoul_ssm":
                    download_seoul_ssm(config.RAW_PUB / src["file"])
                    raw_path = None
                elif key == "seoul_oa22586":
                    download_seoul_oa22586(raw_path)
                elif key in DOWNLOAD_PK:
                    download_data_go_kr_file(DOWNLOAD_PK[key], raw_path)
                else:
                    raise RuntimeError(f"no downloader for {key}")
            if raw_path is not None:
                if gz:
                    n = _gzip_text(raw_path, dst)
                else:
                    shutil.copy(raw_path, dst)
                    n = dst.stat().st_size
        raw_bytes = (gzip.open(dst, "rb").read().__len__() if gz else dst.stat().st_size)
        meta = {k: v for k, v in src.items() if k not in ("key",)}
        meta.update({
            "key": key,
            "file": src["file"],
            "raw_bytes": raw_bytes,
            "stored_bytes": dst.stat().st_size,
            "sha256": _sha256(dst),
            "fetched_at": now,
            "held": bool(src.get("held", False)),
        })
        sources_meta.append(meta)
        print(f"[public] {key:18s} {src['file']:52s} raw={raw_bytes:>10d} stored={dst.stat().st_size:>9d} "
              f"held={bool(src.get('held'))}", flush=True)

    # 시도 결과 기록(성공·실패·보류)
    attempts = [
        {"key": "busan_haeundae_15070795", "title": "부산광역시 해운대구_공중화장실 정보조회 서비스",
         "url": "https://www.data.go.kr/data/15070795/openapi.do",
         "result": "skipped_need_api_key",
         "evidence": "OpenAPI(odcloud) 호출 시 HTTP 401 {\"code\":-401,\"msg\":\"인증키는 필수 항목 입니다.\"} — 인증키 필요, 키 없이 수집 불가."},
        {"key": "seoul_oa1370", "title": "서울시 공중화장실 위치정보 (좌표계 WGS1984)",
         "url": "https://data.seoul.go.kr/dataList/OA-1370/S/1/datasetView.do",
         "result": "skipped_ended",
         "evidence": "데이터셋 페이지에 종료일자 2024-12-03(종료) 표시 → 수집 제외."},
        {"key": "data_go_kr_15146086", "title": "서울특별시_공중화장실 위치정보_20250814",
         "url": "https://www.data.go.kr/data/15146086/fileData.do",
         "result": "duplicate_link",
         "evidence": "제공형태가 '기관자체에서 다운로드'로 OA-22586 페이지를 가리킴 → OA-22586 으로 수집."},
    ]
    path = config.RAW_PUB / "_sources.json"
    path.write_text(json.dumps({"retrieved_at": now, "sources": sources_meta, "attempts": attempts},
                               ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[public] wrote {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
