# Attribution and credits

Toilet Nav is an unofficial, non-commercial open-source project. It is **not
affiliated with, sponsored by, or endorsed by** Even Realities, OpenStreetMap,
Seoul Metropolitan Government, or any data provider listed below.

## Where attribution appears in the app

- Glasses start screen / phone companion footer: `Data: © OpenStreetMap contributors (ODbL) + 공공데이터`
- About / Data licenses screen: the full notices below, with links.
- Phone map corner: `© OpenStreetMap contributors` (plus OpenFreeMap / OpenMapTiles credit via the map style).
- Each facility detail shows its source layer badge: `서울시 상세` (Seoul KOGL Type 1 layer) or `ODbL` (default layer).

## OpenStreetMap — ODbL layer (default)

```
© OpenStreetMap contributors — Open Database License (ODbL) 1.0
https://www.openstreetmap.org/copyright
```
The ODbL database (packs, indexes, manifests under `odbl/`) is available at
`https://cheumbu.github.io/toilet-nav/odbl/` and released under the ODbL 1.0 (Share-Alike).

## Public datasets with no usage restrictions (ODbL layer)

```
행정안전부 공중화장실정보 · 서울교통공사 역사공중화장실정보 · 제주특별자치도 제주시 공중화장실 ·
부산광역시 동래구 개방화장실 현황 · 부산광역시 갈맷길 화장실정보
(data.go.kr, 이용허락범위 제한 없음)
```

## Seoul Metropolitan Government — KOGL Type 1 layer (separate layer)

Kept separate from the ODbL database; not merged. Required KOGL Type 1 notice:

```
본 저작물은 '서울특별시'에서 '〈작성연도〉' 작성하여 공공누리 제1유형(출처표시)으로
개방한 '스마트서울맵 공중화장실 정보(theme 100106)' 및 '서울시 공중화장실 위치정보(OA-22586)'를
이용하였으며, 해당 저작물은 '서울특별시, https://map.seoul.go.kr' 및
'https://data.seoul.go.kr'에서 무료로 내려받으실 수 있습니다.
```
- Source: Seoul Smart Seoul Map (https://map.seoul.go.kr, theme 100106),
  Seoul Open Data Plaza OA-22586 (https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do).
- License: Korea Open Government License (KOGL) Type 1 — Attribution
  (https://www.kogl.or.kr/info/licenseType1.do).
- No endorsement: Seoul Metropolitan Government does not sponsor or endorse
  this app.
- Pre-release note: the publication year and author fields of the KOGL notice
  above must be copied verbatim from the Seoul dataset pages before the public
  release (`docs/DEPLOYMENT.md` checklist).

## Map and libraries (phone companion)

- **OpenFreeMap** — https://openfreemap.org (map style, tiles, glyphs, sprites;
  data © OpenStreetMap contributors, ODbL; OpenMapTiles schema).
- **MapLibre GL JS** — BSD-3-Clause (https://github.com/maplibre/maplibre-gl-js).
- **Even Hub SDK** — subject to Even Realities' own terms.

## Full data license details

See `LICENSE-DATA.md`.
