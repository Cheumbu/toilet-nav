# Data licenses and notices

This repository contains **code** (MIT — see `LICENSE`) and **data** (this file).
The MIT license does not apply to the data. Different data layers carry different
licenses and are kept in separate files, indexes and manifests.

## 1. ODbL layer (`odbl/`)

The default layer contains data derived from OpenStreetMap together with public
datasets whose terms have no additional restrictions (see §3).

- **License:** Open Database License (ODbL) 1.0
  <https://opendatacommons.org/licenses/odbl/1-0/> (summary:
  <https://opendatacommons.org/licenses/odbl/summary/>)
- **Attribution:** `© OpenStreetMap contributors` —
  <https://www.openstreetmap.org/copyright>
- **Share-Alike:** The packs, indexes and manifests under `odbl/` are an
  **Adapted Database** of OpenStreetMap. If you publicly use an adapted version
  of this database, you must also offer that adapted database under the ODbL 1.0.
- **Produced Works:** Apps and screens that display this data must credit
  `© OpenStreetMap contributors` (ODbL) as described in `ATTRIBUTION.md`.
- **Database download:** `https://cheumbu.github.io/toilet-nav/odbl/manifest.json` (and the
  same files under the `data-<version>` tag / releases). Rebuild instructions are in `docs/PIPELINE.md`.

## 2. Seoul municipal layer (`public-seoul/`) — separate layer

The Seoul layer contains data from Seoul Metropolitan Government datasets
released under **Korea Open Government License (KOGL) Type 1 — Attribution**
(공공누리 제1유형: 출처표시), plus optional attribute enrichment from the
Ministry of the Interior and Safety dataset (no usage restrictions).

- **It is NOT licensed under the ODbL and is NOT merged into the ODbL layer.**
  It is distributed and loaded as a separate database (`public-seoul/manifest.json`).
- **License:** KOGL Type 1 (Attribution). You may use, share, modify and use
  commercially, provided you give source attribution as described in
  `ATTRIBUTION.md` and do not imply endorsement by the providing institutions.
  <https://www.kogl.or.kr/info/licenseType1.do>
- **Required attribution:** see the Seoul Metropolitan Government entry in
  `ATTRIBUTION.md` (institution, year, work title, author, homepage link,
  free-download notice, no-endorsement notice). Confirmed on the original dataset pages on 2026-12-27:
  - 공중화장실 (스마트서울맵 테마 100106) — 서울특별시 · 시민건강국 보건의료정책과 · 2014년 (theme registered 2014-07-09)
  - 서울시 공중화장실 위치정보 (OA-22586) — 서울특별시 · 시민건강국 감염병관리과 · 2025년 (공개일자 2025-04-03)
- Terms may change; if the terms are breached the permission ends and use must
  stop. The providing institutions disclaim responsibility for accuracy and
  continuity.

## 3. Public datasets with no usage restrictions (included in the ODbL layer)

The following datasets are marked "이용허락범위 제한 없음" (no restrictions on
use) on data.go.kr and are compatible with the ODbL layer:

- Ministry of the Interior and Safety — Public Toilet Information (행정안전부 공중화장실정보)
- Seoul Metro / Seoul Transportation Corporation — Station Public Toilet Information (서울교통공사 역사공중화장실정보)
- Jeju City — Public Toilets (제주특별자치도 제주시 공중화장실)
- Busan Dongnae-gu — Open Toilets (부산광역시 동래구 개방화장실 현황)
- Busan — Galmaetgil Trail Toilets (부산광역시 갈맷길 화장실정보)

Attribution is not a legal condition for these datasets, but source credit is
kept in `ATTRIBUTION.md` and in every pack's `source_refs`.

## 4. What is not included

- No phone numbers, manager names, or other contact fields from source datasets
  are included in packs or manifests.
- No data from Google Places, Kakao, Naver Map, or Refuge Restrooms is included.
- Raw source caches and normalized working layers are not published; only the
  derived packs, manifests, and the pipeline needed to recreate them.

## 5. External services used by the app (not stored in this repository)

- **G2 build (v0.2.0):** none beyond the Even Hub SDK (`@evenrealities/even_hub_sdk`, subject to
  Even Realities' own terms). The G2 package does not include or request any map tile service.
- **Web companion build (source only, not in the G2 package):**
  - **OpenFreeMap** (`https://tiles.openfreemap.org`) — map style, vector tiles,
    glyphs and sprites for the phone map. Map data © OpenStreetMap
    contributors (ODbL) via OpenMapTiles. Subject to OpenFreeMap's terms; it may
    be discontinued without notice.
  - **MapLibre GL JS** — BSD-3-Clause.

## 6. No warranty

Data is provided "as is" without warranty of any kind. Opening hours coverage
is incomplete, real-time occupancy is unknown, and the glasses sketch map is
not navigation. See `README.md` and `PRIVACY.md`.

Questions about data licenses: open an issue at `https://github.com/Cheumbu/toilet-nav/issues`.
