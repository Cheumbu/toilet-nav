# Attribution and credits

Toilet Nav is an unofficial, non-commercial open-source project. It is **not
affiliated with, sponsored by, or endorsed by** Even Realities, OpenStreetMap,
Seoul Metropolitan Government, or any data provider listed below.
Data version: `2026.12.27.4` (overseas offline road packs `roads/regions/` added; `odbl/` and `roads/kr/` unchanged from `2026.12.27.3`).

## Where attribution appears in the app

- **Glasses — detail screen:** every facility detail ends with `© OpenStreetMap contributors (ODbL)`
  (wrapped to the G2 line budget) and, for Seoul-layer facilities, `서울: 공공누리 제1유형`.
  The source line shows the layer badge: `서울시 상세` (Seoul KOGL Type 1 layer) or `OSM` (ODbL layer).
- **Glasses — list screen:** distance, opening-hours status and one tag; the layer badge appears on the detail screen.
- **Web companion build** (source only in v0.2.0 — not shipped in the G2 package): footer with the full ODbL and
  Seoul KOGL lines, and the map corner `© OpenStreetMap contributors` plus OpenFreeMap / OpenMapTiles credit.
- **Phone WebView — `[오프라인 도로 팩]` section (v0.5.2):** footer credit `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`.
- **This file, `site/attribution.html` and each layer's `ATTRIBUTION.md`:** the full notices below, with links.

## OpenStreetMap — ODbL layer (default)

```
© OpenStreetMap contributors — Open Database License (ODbL) 1.0
https://www.openstreetmap.org/copyright
```
The ODbL database (packs, indexes, the global spatial index `geoindex.<sha12>.json.gz`, manifests under `odbl/`) is available at
`https://cheumbu.github.io/toilet-nav/odbl/` and released under the ODbL 1.0 (Share-Alike).
The road-sketch packs under `roads/kr/` and the overseas travel-destination packs under `roads/regions/` carry the same terms
(`roads/regions/ATTRIBUTION.md`, `roads/regions/LICENSE-DATA.md`).

## OpenFreeMap — live overseas road tiles (v0.5.2)

```
© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles
```
Outside Korea, while the automatic road layer is on (default; can be turned off on the phone), the app fetches z13 vector tiles from
`https://tiles.openfreemap.org` (OpenFreeMap, built on the OpenMapTiles schema; data © OpenStreetMap contributors, ODbL). Tiles are parsed
in memory for the sketch only and are not stored on this site. Turning the toggle off stops these requests.

## Public datasets with no usage restrictions (ODbL layer)

```
행정안전부 공중화장실정보 · 서울교통공사 역사공중화장실정보 · 제주특별자치도 제주시 공중화장실 ·
부산광역시 동래구 개방화장실 현황 · 부산광역시 갈맷길 화장실정보
(data.go.kr, 이용허락범위 제한 없음)
```

## Seoul Metropolitan Government — KOGL Type 1 layer (separate layer)

Kept separate from the ODbL database; not merged. Required KOGL Type 1 notices — year, author (department),
dataset name and source URL were confirmed on the original dataset pages on **2026-12-27**:

```
본 저작물은 '서울특별시'에서 '2014년' 작성하여 공공누리 제1유형(출처표시)으로 개방한
'공중화장실(스마트서울맵 테마 100106)'을 이용하였으며, 해당 저작물은
'서울특별시, https://map.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.

본 저작물은 '서울특별시'에서 '2025년' 작성하여 공공누리 제1유형(출처표시)으로 개방한
'서울시 공중화장실 위치정보(OA-22586)'를 이용하였으며, 해당 저작물은
'서울특별시, https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.
```

| Dataset | Provider / department | Year & dates (original page) | Source page |
|---|---|---|---|
| 공중화장실 (스마트서울맵 테마 100106) | 서울특별시 · 시민건강국 보건의료정책과 | 작성연도 2014 — theme registered 2014-07-09, updated 2026-12-14 | https://map.seoul.go.kr/smgis2/short/6Nxda · detail: https://map.seoul.go.kr/smgis/webs/jsp/themeGallery/detail.jsp?theme_id=100106 |
| 서울시 공중화장실 위치정보 (OA-22586) | 서울특별시 · 시민건강국 감염병관리과 | 작성연도 2025 — 공개일자 2025-04-03, updated 2026-12-27 | https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do |

- License: Korea Open Government License (KOGL) Type 1 — Attribution
  (https://www.kogl.or.kr/info/licenseType1.do). Not ODbL.
- The Seoul Open Data page for OA-22586 prints “이용허락범위 제한 없음” (checked 2026-12-27) while the data.go.kr copy
  (등록 2025-08-14) lists 공공저작물 출처표시(제1유형); the more conservative KOGL Type 1 notice is applied to both.
- The original pages show registration/publication dates and a department but no field literally labelled
  “작성연도”; the notice uses those dates as the year (both dates are quoted above so the basis is visible).
- No endorsement: 서울특별시 does not sponsor or endorse this app.
- Machine-readable copy: `public-seoul/manifest.json` → `attribution` and `seoul_kogl_sources`.

## Third-party services and libraries

- **Even Hub SDK** — subject to Even Realities' own terms (the G2 app ships only this dependency).
- **G2 build (v0.5.2) — OpenFreeMap live road tiles (overseas, automatic roads on):** OpenFreeMap — https://openfreemap.org
  (z13 vector tiles `/planet/.../{z}/{x}/{y}.pbf` and the TileJSON `/planet`; data © OpenStreetMap contributors, ODbL;
  OpenMapTiles schema). Parsed with **pbf** (BSD-3-Clause, https://github.com/mapbox/pbf) and **@mapbox/vector-tile**
  (BSD-3-Clause, https://github.com/mapbox/vector-tile-js).
- **Web companion build only** (source tree, not in the G2 package): **OpenFreeMap** style/glyphs/sprites and
  **MapLibre GL JS** — BSD-3-Clause (https://github.com/maplibre/maplibre-gl-js).

## Full data license details

See `LICENSE-DATA.md`.
