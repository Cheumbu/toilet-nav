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
  - In the app: glasses start screen / phone footer `Data: © OpenStreetMap contributors (ODbL) + 공공데이터`; About/data
    licenses screen with the full notices and links; phone map corner `© OpenStreetMap contributors`.
  - Recommended full text: `화장실 위치·개방시간 데이터: © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright). 한국 공공데이터: 행정안전부, 서울특별시, 서울교통공사, 제주특별자치도 제주시, 부산광역시(동래구·갈맷길).`
- **Share-Alike:** the ODbL layer (`site/odbl/**` and `site/roads/kr/**`) is an **Adapted Database** of OpenStreetMap.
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

Required notice (year and author must be taken verbatim from the Seoul dataset pages before public release):

```
본 저작물은 '서울특별시'에서 '〈작성연도〉' 작성하여 공공누리 제1유형(출처표시)으로 개방한
'스마트서울맵 공중화장실 정보(theme 100106)' 및 '서울시 공중화장실 위치정보(OA-22586)'를 이용하였으며,
해당 저작물은 '서울특별시, https://map.seoul.go.kr' 및 'https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.
```

- KOGL Type 1 allows use, modification and commercial use **on condition of attribution** (institution, year, title,
  author, homepage link, free-download notice) and no implication of endorsement.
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
  `site/public-seoul/LICENSE-NOTICE.md`, `site/roads/kr/ATTRIBUTION.md`, `site/roads/kr/LICENSE-DATA.md`
- ODbL 1.0 text: https://opendatacommons.org/licenses/odbl/1-0/plain/
- Repository files `ATTRIBUTION.md`, `LICENSE-DATA.md`

## 6. Third-party services and libraries used by the app

| Item | License / terms | Notes |
|---|---|---|
| OpenFreeMap (`https://tiles.openfreemap.org`) | free, no key; their terms | map style, tiles, glyphs, sprites — map data © OpenStreetMap contributors (ODbL) / OpenMapTiles. Not stored in this repository; the phone requests it directly (IP, user agent and tile location reach the provider — disclosed in the privacy policy). |
| MapLibre GL JS | BSD-3-Clause | phone map renderer (bundled) |
| Even Hub SDK (`@evenrealities/even_hub_sdk` 0.0.16) | Even Realities terms | glasses bridge |

## 7. Open items before public release

1. Copy the Seoul datasets' publication year and author verbatim into the KOGL notice (not present in the bulk files).
2. Re-check OpenFreeMap terms and attribution text immediately before release.
3. Re-check OA-22586 "service ended" notice and file endpoint availability when re-fetching.
4. This document is not legal advice.
