# Data sources, licenses and attribution

This document lists the sources the `toilet-nav` pipeline uses, the license terms for each, and how attribution is kept
in the app and in the published files. Raw source caches are not published; only the derived packs, manifests and this
pipeline are. Per-layer attribution texts are also embedded in each manifest and `ATTRIBUTION.md`.

## 1. OpenStreetMap — worldwide base (ODbL 1.0)

| Item | Details |
|---|---|
| Source | OpenStreetMap, `amenity=toilets` (node/way/relation; ways and relations use their centre point) |
| Query | Overpass API per country area: `area(3600000000+relation_id)->.a; nwr["amenity"="toilets"](area.a); out meta center;` — 216 country areas |
| Date | 2026-12-26 (OSM base up to 2026-12-26T14:06:36Z for facilities; 2026-12-26T22:47Z–23:42Z for roads) |
| Volume | 216 countries, 533,020 elements; 671 duplicates across disputed borders removed → 532,349 |
| Kept fields | type, id, lat/lon (or centre), timestamp, version, tags — `user`, `uid`, `changeset` are dropped on fetch |
| License | **ODbL 1.0** — https://opendatacommons.org/licenses/odbl/1-0/ |

### 1.1 Obligations

- **Attribution:** `© OpenStreetMap contributors` + license notice (https://www.openstreetmap.org/copyright) + ODbL link.
  - In the app: **glasses detail screen** credit line `© OpenStreetMap contributors (ODbL)` (wrapped to the G2 text budget) and
    the layer badge (`OSM` / `서울시 상세`); web companion build footer + map corner (source only, not in the v0.2.0 G2 package).
  - Recommended full text: `화장실 위치·개방시간 데이터: © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright). 한국 공공데이터: 행정안전부, 서울특별시, 서울교통공사, 제주특별자치도 제주시, 부산광역시(동래구·갈맷길).`
- **Share-Alike:** the ODbL layer (`site/odbl/**`, `site/roads/kr/**` and `site/roads/regions/**`) is an **Adapted Database** of OpenStreetMap.
  It is published under ODbL 1.0 at `https://cheumbu.github.io/toilet-nav/odbl/` (manifest at `odbl/manifest.json`) and in
  this repository, together with the pipeline that rebuilds it.
- Produced Works (the app screens) show the attribution above; anyone who modifies and redistributes the database must
  keep the same ODbL terms.
- OSM-derived and Korean public records stay in `odbl/`; Seoul KOGL records never enter that database.

## 2. Korean public datasets (used in the build)

| Source | Dataset | Rows (as downloaded) | Coordinates | Terms | Layer |
|---|---|---|---:|---|---|
| Ministry of the Interior and Safety (행정안전부) | Public toilet information — data.go.kr 15075531 (file on file.localdata.go.kr) | 53,780 (2025-11-27 edition) | **none** (removed from the source since 2025-02) | 이용허락범위 제한 없음 (no usage restrictions) | attribute enrichment in **odbl** (767 matched) and **public-seoul** (3,198 matched) |
| Seoul Metropolitan Government (서울특별시) | Smart Seoul Map public toilets, theme 100106 (map.seoul.go.kr contents.xlsx) | 4,754 → 4,576 after removing unused/no-coordinate rows | WGS84 | **KOGL Type 1 (Attribution)** | **public-seoul** only |
| Seoul Metropolitan Government (서울특별시) | Public toilet locations OA-22586 (data.seoul.go.kr file) | 4,547 | WGS84 | **KOGL Type 1 (Attribution)** | **public-seoul** only |
| Seoul Transportation Corporation (서울교통공사) | Station public toilets — data.go.kr 15044453 | 312 → 302 | WGS84 (+ station level/gate) | 이용허락범위 제한 없음 | **odbl** |
| Jeju City (제주특별자치도 제주시) | Public toilets — data.go.kr 15110521 | 503 → 491 | WGS84 | 이용허락범위 제한 없음 | **odbl** |
| Busan Dongnae-gu (부산광역시 동래구) | Open toilets — data.go.kr 3079086 | 115 → 102 | WGS84 | 이용허락범위 제한 없음 | **odbl** |
| Busan Metropolitan City (부산광역시) | Galmaetgil trail toilets — data.go.kr 15084238 (SHP) | 197 points | WGS84 | 이용허락범위 제한 없음 | **odbl** |

### 2.1 Attribution text for Korean public data (ODbL layer)

```
행정안전부 공중화장실정보 · 서울교통공사 역사공중화장실정보 · 제주특별자치도 제주시 공중화장실 ·
부산광역시 동래구 개방화장실 현황 · 부산광역시 갈맷길 화장실정보 (data.go.kr, 이용허락범위 제한 없음)
```

The "이용허락범위 제한 없음" notice on data.go.kr means no conditions (comparable to KOGL type 0, attribution not
legally required); credit is kept anyway in `ATTRIBUTION.md` and in every pack's `source_refs`.

### 2.2 Seoul KOGL Type 1 layer (`public-seoul/`)

Required notices — confirmed on the original dataset pages on 2026-12-27 (registration/publication dates used as the year;
both original dates are quoted):

```
본 저작물은 '서울특별시'에서 '2014년' 작성하여 공공누리 제1유형(출처표시)으로 개방한
'공중화장실(스마트서울맵 테마 100106)'을 이용하였으며, 해당 저작물은
'서울특별시, https://map.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.

본 저작물은 '서울특별시'에서 '2025년' 작성하여 공공누리 제1유형(출처표시)으로 개방한
'서울시 공중화장실 위치정보(OA-22586)'를 이용하였으며, 해당 저작물은
'서울특별시, https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.
```

| Dataset | Department | Year / dates on the original page | Source page |
|---|---|---|---|
| 공중화장실 (스마트서울맵 테마 100106) | 시민건강국 보건의료정책과 | 2014 (registered 2014-07-09, updated 2026-12-14) | https://map.seoul.go.kr/smgis2/short/6Nxda |
| 서울시 공중화장실 위치정보 (OA-22586) | 시민건강국 감염병관리과 | 2025 (공개일자 2025-04-03, updated 2026-12-27) | https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do |

- KOGL Type 1 allows use, modification and commercial use **on condition of attribution** (institution, year, title,
  author, homepage link, free-download notice) and no implication of endorsement.
- The data.seoul.go.kr page for OA-22586 prints “이용허락범위 제한 없음” (2026-12-27) while the data.go.kr copy (등록 2025-08-14)
  lists 공공저작물 출처표시(제1유형); the more conservative KOGL Type 1 notice is applied.
- The layer is **not** ODbL and is not merged into the ODbL database. Terms may change; if breached, use must stop.
- No endorsement: `이 앱은 서울특별시 및 각 공공데이터 제공기관의 후원·보증·제휴를 받지 않는 비공식 오픈소스 프로젝트입니다.`

## 3. Tried but not merged

| Source | Result | Reason |
|---|---|---|
| Busan Haeundae-gu toilet API (15070795) | not collected | requires an OpenAPI key (HTTP 401 without one) |
| Seoul OA-1370 | excluded | dataset retired (end date 2024-12-03) |
| Seoul 15146086 | excluded | duplicate notice pointing to OA-22586 |
| Korea National Railway Busan metro toilets (15041234–15041238, 418 rows) | held | station/level/exit only, no coordinates |
| Yongin Urban Corporation toilets (15060017, 50 rows) | held | name/address only, no coordinates |
| Google Places / Kakao Local / Naver Map / Refuge Restrooms (59,478) | not used | proprietary terms or unknown license |

## 4. What is never put in packs

- Phone numbers, manager names, OSM `user`/`uid`/`changeset`, e-mail addresses — dropped during normalization; packs
  carry only the 13 schema columns.
- Location history or device data — the pipeline produces static data only; the app keeps location in memory.

## 5. Items shipped with the published data

- `site/attribution.html`, `site/odbl/ATTRIBUTION.md`, `site/odbl/LICENSE-DATA.md`, `site/public-seoul/ATTRIBUTION.md`,
  `site/public-seoul/LICENSE-NOTICE.md`, `site/roads/kr/ATTRIBUTION.md`, `site/roads/kr/LICENSE-DATA.md`,
  `site/roads/regions/ATTRIBUTION.md`, `site/roads/regions/LICENSE-DATA.md`
- ODbL 1.0 text: https://opendatacommons.org/licenses/odbl/1-0/plain/
- Repository files `ATTRIBUTION.md`, `LICENSE-DATA.md`

## 6. Third-party services and libraries used by the app

| Item | License / terms | Notes |
|---|---|---|
| Even Hub SDK (`@evenrealities/even_hub_sdk` 0.0.16) | Even Realities terms | glasses bridge — the only runtime dependency of the G2 build |
| OpenFreeMap (`https://tiles.openfreemap.org`) | free, no key; their terms | **G2 build since v0.5.2: overseas road sketch live z13 tiles; since v0.9.1 also z14 detail tiles (buildings · alleys/footways · parks · water · a station/road label — overseas AND Korea while the automatic road layer is ON, cached in the separate on-device `ofm-detail` store capped at 6 MiB (enforced per layer, restored after restart — v0.9.2); tile JSON + `/planet/{z}/{x}/{y}.pbf`; attribution `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`)**; and web companion build (source only) map style, tiles, glyphs, sprites |
| pbf · @mapbox/vector-tile | BSD-3-Clause | MVT reader for the OpenFreeMap z13 road tiles (v0.5.2) and z14 detail tiles (v0.9.1) in the G2 build — no MapLibre |
| MapLibre GL JS | BSD-3-Clause | **web companion build only** — phone map renderer |

## 7. Record-exclusion gate (added 2026-12-27)

`src/toiletnav/coord_gate.py` quarantines records whose source prefix falls outside its allowed box or expected timezone
(`Asia/Seoul`), counts records without a timezone, and enforces a region-bbox area cap (120 deg²; 38 legitimately large or
overseas-territory regions allow-listed). In data `2026.12.27.2` nine ODbL-layer records with source-CSV coordinate typos were
excluded (`pub:seoul-metro:15`, `38`, `143`; `pub:jeju:PT0056`, `PT0073`, `PT0218`, `PT0286`; `pub:busan-dongnae:40`, `84`).
Source counts below reflect `2026.12.27.2`: ODbL layer 533,304 facilities; Korean public sources 302 (Seoul Metro, after 3 excluded)
+ 487 (Jeju, after 4 excluded) + 100 (Dongnae, after 2 excluded) + 197 (Galmaetgil).

## 8. Open items

1. Re-check OA-22586 “service ended” notice and file endpoint availability when re-fetching.
2. Re-check OpenFreeMap terms and attribution text before the web companion build is published.
3. This document is not legal advice.
