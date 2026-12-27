# Toilet Nav — Even Realities G2 공공 화장실 내비

[English README](README.md) · 저장소: `https://github.com/Cheumbu/toilet-nav` · 사이트: `https://cheumbu.github.io/toilet-nav/`

> **비공식 오픈소스 프로젝트.** Even Realities, OpenStreetMap, 서울특별시, 어느 공공데이터 제공기관과도 제휴·후원·보증 관계가 없습니다.
> 아직 공개 전 단계(v0.1.0)의 스테이징 저장소입니다.

**Toilet Nav**는 Even Realities G2 스마트 안경용 무료 오픈소스 동반 앱입니다.
폰이 계산하고 안경은 표시만 합니다 — 가까운 공공 화장실 목록, 거리·방향, 작은 도로 약도를 보여 줍니다.
계정 없음, 광고 없음, **위치는 서버로 보내거나 저장하지 않습니다**.

## 기능

1. **가까운 공공 화장실 우선** — 폰 위치 기준 정렬. 시설 위치의 시간대로 `opening_hours`를 계산해
   *열림* / *닫힘* / *시간 미상* 표시(추정하지 않음).
2. **안경 우선 UI** — 목록 3줄, 상세(거리·무료/유료·휠체어·기저귀교환대), 288×144 도로 약도(북쪽 고정 + 방위 화살표,
   “약도 · 안내 아님”), 20~30m 안이면 `도착 · 주변 확인`(입구 도착이라 단정하지 않음).
3. **폰 지도 동반 앱** — MapLibre GL JS + OpenFreeMap(무료·무키). 실패 시 자체 도로 약도 → 점 약도 → 목록 순으로 폴백.
4. **8개 언어 선언** — `en, de, fr, es, it, zh, ja, ko`. `en·ko·ja` 완성, 나머지 5개는 영어 폴백. 안경 텍스트는 `en·ko·ja`만 지원.

## 데이터 (이 저장소의 `site/`)

| 레이어 | 내용 | 용량 | 라이선스 |
|---|---|---:|---|
| `odbl/` (기본) | OpenStreetMap `amenity=toilets`(216개국 조회 → 212개 지역 코드) + 이용 제한 없는 한국 공공데이터(행안부·서울교통공사·제주시·부산 동래구·부산 갈맷길). **533,313곳**, 팩 446개 | 13.4MB gzip | **ODbL 1.0** — Share-Alike |
| `public-seoul/` (분리) | 스마트서울맵 theme 100106 + 서울 OA-22586(+ 행안부 속성 보강). **4,579곳**, 팩 5개. ODbL DB와 합치지 않음 | 0.16MB gzip | **KOGL 제1유형(출처표시)** |
| `roads/kr/` | 한국 간선도로 OSM(고속·간선·주요·보조·3차 및 링크): **283,713 way, 122,093km**, DP 20m, 0.05° 타일 5,144개 → **번들 87개** | 3.36MB gzip | **ODbL 1.0** |

- 레이어마다 별도 manifest(`site/<layer>/manifest.json`)와 내용 해시 팩 파일명(`<packid>.<sha256[:12]>.json.gz`), 버전 스냅샷이 있습니다.
- 팩 컬럼 13개: `id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table, source_refs, source_updated_at, location_confidence`.
- 레이어 분리는 CI의 `scripts/verify_layer_separation.py`가 전수 검사합니다(odbl에 서울 제1유형 ref 0, public-seoul에 osm ref 0, id 겹침 0, 팩 무결성 0오류).

## 무료(0원) 구조

- 화장실·도로 팩: **GitHub Pages** 정적 파일(사이트 약 17.4MB / 1GB 한도) + **jsDelivr** 폴백 미러. 서버·DB·Cron 없음.
- CI·배포: **GitHub Actions**(테스트 + Pages 아티팩트 업로드).
- 폰 지도: **OpenFreeMap**(무료·키 없음·단일 오리진) + MapLibre GL JS(BSD-3-Clause).
- 데이터 갱신: `src/toiletnav/` 파이프라인으로 공식 원천(Overpass API, data.go.kr, 서울 열린데이터)에서 재빌드.
- 계정·분석·유료 지도 API(Google/Kakao/Naver) 없음.

## 정직한 한계

- **운영시간을 아는 곳은 전 세계 약 5.4%(한국 7.6%)뿐**이고 나머지는 “시간 미상”입니다. 실시간 점유·고장 데이터는 세계 어디에도 없으며,
  앱은 “지금 열려 있다”고 단정하지 않습니다.
- 안경 약도는 **길 안내(턴바이턴)가 아닙니다**. 거리는 직선거리이며, 도로 약도는 한국만 수록되어 있습니다(해외는 점 약도).
- 일부 데이터는 오래되었거나 빠져 있을 수 있습니다. 서울 KOGL 표기의 작성연도·작성자는 공개 전에 원문에서 확인해야 합니다(`docs/DEPLOYMENT.md`).
- 실기기 미확인: Even Hub WebView 위치 브리지, 4-bit 약도 업로드, OpenFreeMap CORS·WebGL, G2 글자 줄바꿈, 잠금 화면 동작, `.ehpk` 설치.

## 빌드·테스트

```bash
python3 -m unittest discover -s tests -v        # 파이썬 단위 테스트 43개
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

cd app && npm ci && npm run typecheck && npm test && npm run build   # vitest 11파일 86테스트
bash scripts/build_ehpk.sh                       # 선택: 로컬 .ehpk 패키징
```

## 공개 전 한 번에 설정

```bash
python3 scripts/configure_owner.py --owner <github-owner> --repo toilet-nav \
    --package-id <com.your.bundle.id> --data-tag data-2026.12.27.1 --dry-run
```

`Cheumbu`·`toilet-nav`·`data-2026.12.27.1`·`com.cheumbu.toiletnav` 패키지 ID를 한 번에 치환합니다. 자세한 공개 절차는
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), Even Hub 심사 항목은 [`docs/EVEN_HUB_SUBMISSION_CHECKLIST.md`](docs/EVEN_HUB_SUBMISSION_CHECKLIST.md).

## 라이선스

- 코드(파이프라인·앱·스크립트): MIT (`LICENSE`)
- 데이터: 별도 (`LICENSE-DATA.md`, `ATTRIBUTION.md`) — `odbl/`·`roads/kr/` ODbL 1.0(© OpenStreetMap contributors, Share-Alike),
  `public-seoul/` KOGL 제1유형(출처표시, 분리 레이어)
