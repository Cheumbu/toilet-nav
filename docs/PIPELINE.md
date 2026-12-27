# Data pipeline

`src/toiletnav/` builds the three published layers in `site/` from official sources. Working data (`data/`, `dist/`,
`.work/`, `reports/`) is written locally and is git-ignored; only the finished layers under `site/` are tracked.

## 0. Flow

```
[fetch]                         [normalize]                       [merge per layer]                 [packs]                     [verify]
data/raw/osm/countries/*.gz  →  data/normalized/osm/items.jsonl.gz ─┐
data/raw/public/*            →  data/normalized/public/*.jsonl.gz  ─┴→ merge.py --layer odbl           → packs.py --layer odbl           → site/odbl/
                                                                       → data/layers/odbl/…                  --out-dir site/odbl
                                                                     → merge.py --layer public-seoul      → packs.py --layer public-seoul   → site/public-seoul/
                                                                       → data/layers/public-seoul/…          --out-dir site/public-seoul
data/raw/osm/roads/*         →  roads_build.py (DP 20 m, tiles, bundles)                                                              → dist/roads/kr → site/roads/kr/
```

- The two facility layers are **separate databases**: separate merged files, packs, indexes, manifests, version state and
  licenses. `odbl` never contains a Seoul KOGL id/ref; `public-seoul` never contains OSM data.
- `verify.py --layer` and `scripts/verify_layer_separation.py` validate both layers and their separation.

## 1. Fetch

### 1.1 OSM facilities — `osm_fetch.py`, `osm_fetch_batch.py`

- Country list: `rel["ISO3166-1"][boundary="administrative"][admin_level=2]` → 216 areas → `data/raw/osm/_country_areas.json`.
- Query: `[out:json][timeout=T]; area(3600000000+relid)->.a; nwr["amenity"="toilets"](area.a); out meta center;`
- Small countries are batched (up to 30 areas per query, assigned to the smallest containing bbox); large countries are
  split into bbox quadrants on timeout. Endpoint fallback: `overpass-api.de` → `private.coffee` (see `osm_fetch.py`).
- Cache/resume: `data/raw/osm/countries/{ISO}.json.gz`, state in `_fetch_state.json`; `--max-seconds` bounds one run.
- Stored fields: `type, id, lat, lon, center, timestamp, version, tags` — `user`, `uid`, `changeset` are dropped on fetch.
- Result (2026-12-26): 216 countries, 533,020 elements; 671 duplicates across disputed borders removed at merge time.

### 1.2 Korean public data — `public_fetch.py`

Downloads the listed datasets to `data/raw/public/` (gzip/xlsx/shp) and records URL, license, bytes, sha256 and row counts
in `data/raw/public/_sources.json`. Datasets without coordinates are kept as `held` and never merged.
See `docs/DATA_SOURCES.md` for the source table and license verdicts.

### 1.3 Korean main roads — `roads_fetch.py`

Overpass queries per 0.5° cell over cells that contain toilets plus their neighbours (126 cells), sequentially with a
1.5 s pause and endpoint fallback. Cache: `data/raw/osm/roads/cells/*.json.gz`. Result: 126 cells (81 ok, 45 empty),
286,545 way records → 283,713 unique ways.

## 2. Normalize — `normalize.py`

Creates `data/normalized/osm/items.jsonl.gz` and one file per public source under `data/normalized/public/`.
Opening hours are normalised to OSM `opening_hours` syntax or `null` (never guessed); facility timezone comes from the
coordinates; accessibility/amenity fields become machine-readable codes. Contact fields (phone, manager) are dropped here.

## 3. Merge — `merge.py --layer`

```bash
python3 src/toiletnav/merge.py --layer odbl          --out-dir data/layers/odbl
python3 src/toiletnav/merge.py --layer public-seoul  --out-dir data/layers/public-seoul
```

Rules:

- **Priority:** municipal coordinates (Seoul SM, Seoul OA-22586, Seoul Metro, Jeju, Busan Dongnae, Busan Galmaetgil)
  > OSM > MOIS attribute enrichment.
- **Coordinate gate (`coord_gate.py`, added 2026-12-27):** before clustering, records whose Korean public source prefix falls
  outside its allowed box or whose timezone is not `Asia/Seoul` are quarantined (reported in `reports/coord_gate_<layer>.json`).
  In `2026.12.27.2` nine source-CSV coordinate typos were excluded (Seoul Metro 15, 38, 143 · Jeju PT0056, PT0073, PT0218,
  PT0286 · Busan Dongnae 40, 84).
- **Same source:** identical ids merge automatically; same-source records are never merged by name alone.
- **Across sources:** candidates within 100 m.
  - same level/entrance both known and different → keep separate;
  - ≤ 30 m with matching normalised name, or matching address, and no contradicting field → merge;
  - 30–100 m matches → recorded as review candidates, not merged;
  - ≤ 30 m with no name/address evidence → not merged.
- Name/address keys: lowercase, strip parentheses and punctuation, drop generic words (`화장실`, `공중화장실`, …).
- Conflicting attributes are kept in `conflict_notes`; `opening_hours` is never averaged across sources.
- **MOIS enrichment (no coordinates):** matched by address or unique name + district; only empty fields are filled.
  - `odbl` layer (plan A): matches the odbl records → 767 matched, 52,939 held.
  - `public-seoul` layer (plan B): matches an independent copy of the Seoul records → 3,198 matched, 49,790 held.
- Layer rules (`src/toiletnav/layers.py`): `odbl` includes OSM + Seoul Metro, Jeju, Dongnae, Galmaetgil;
  `public-seoul` includes only Seoul SM + OA-22586 (no OSM) and carries the KOGL notice.

Result (`2026.12.27.2`):

| | odbl | public-seoul |
|---|---:|---:|
| Records | 533,304 (overseas 526,730 + Korea 6,574) | 4,579 (Seoul) |
| MOIS enrichment | 760 | 3,198 |
| Packs / gzip bytes | 446 / 13,384,656 B | 5 / 164,599 B |
| Regions | 212 | 1 (`kr`) |
| Manifest | `layer=odbl`, `dataset=toilet-nav`, `license=ODbL-1.0` | `layer=public-seoul`, `dataset=toilet-nav-seoul`, `license=KOGL-1.0-Attribution` |

## 4. Packs — `packs.py --layer`

```bash
python3 src/toiletnav/packs.py --layer odbl          --input data/layers/odbl/facilities.jsonl.gz          --out-dir site/odbl
python3 src/toiletnav/packs.py --layer public-seoul  --input data/layers/public-seoul/facilities.jsonl.gz  --out-dir site/public-seoul
```

- Grid: 0.01° cells (~1.11 km), 0.05° tiles (~5.5 km); a pack holds tiles in row order until the gzip size reaches the
  60 KB target, hard cap 200 KB (an oversized tile is split into 0.01° cells).
- File name: `packs/<packid>.<sha256(gz)[:12]>.json.gz` — content-addressed, so unchanged packs keep their names.
- Version: `YYYY.MM.DD.N` (KST). A region's `data_version` becomes `{cc}-{version}` only when its content hash changes;
  other regions keep their packs (`unchanged_in_this_version: true`). `KEEP_VERSIONS = 2`.
- Writes `manifest.json`, `manifest.json.gz`, `regions/**/index.json`, `packs/**`, `versions/**`, `state/region_versions.json`,
  `ATTRIBUTION.md`, `LICENSE-DATA.md` (odbl) or `LICENSE-NOTICE.md` (public-seoul). GC removes packs of dropped versions.

## 5. Korean road packs — `roads_build.py`

```bash
python3 src/toiletnav/roads_build.py            # → dist/roads/kr/  (then copy to site/roads/kr or point the site at it)
```

- Selection: `highway ∈ motorway, trunk, primary, secondary, tertiary` and their `_link` ramps
  (residential, service, footway, path, steps, cycleway, track … excluded).
- Douglas-Peucker simplification at 20 m: 3,184,572 → 827,793 points (26.0%).
- Each segment is assigned to one 0.05° tile (by segment midpoint, no duplicates); coordinates are integer deltas at
  1e-5° relative to the tile origin: `[class, x0, y0, dx1, dy1, …]`.
- 0.5° bundles: `bundles/b{lon}_{lat}.<sha12>.json.gz`, 87 bundles, 5,144 tiles, 3,362,664 B gzip (max 191,399 B).
- Manifest: `dataset=toilet-nav-roads`, `layer=roads`, `region=kr`, `license=ODbL-1.0`, tile/bundle sizes, bundle table.
- Client lookup: position → tile `t{a}_{b}` → bundle key `b{a//10}_{b//10}` → fetch one bundle, decode the current tile
  (and neighbour tile on a boundary). On any failure the app falls back to the point sketch.
- `verify.py`-style checks are built into `roads_build.py` (bundle SHA-256/size/JSON, representative points, preview PNG).

## 6. Verification

```bash
python3 -m unittest discover -s tests -v                     # 48 tests
python3 scripts/verify_layer_separation.py --dist site       # CI: cross-layer + coordinate-gate audit of the published layers
python3 src/toiletnav/verify.py --layer odbl --dist-dir site/odbl   # nearest/boundary parity vs the local merged layer
python3 src/toiletnav/verify.py --layer public-seoul --dist-dir site/public-seoul
```

- `verify_layer_separation.py` scans every file of `site/odbl` and `site/public-seoul` (after gunzip): zero Seoul KOGL
  tokens in `odbl`, zero `osm:` refs in `public-seoul`, zero shared facility ids, pack SHA-256/size/JSON/item-count
  checks, manifest layer/license fields. When the local working layer (`data/layers/<layer>/facilities.jsonl.gz`) exists
  it also compares nearest-facility results and a 151-point boundary walk against brute force; without it (e.g. CI) those
  two checks are skipped and everything else still runs.
- `scripts/audit_public_repo.py` scans tracked text files and published packs for secrets, personal data, local paths and
  banned paths.

## 7. Notes on reproducibility

- External sources change. Opening hours coverage and row counts are those observed on 2026-12-26/27
  (`version 2026.12.27.2`).

## Global spatial index (`scripts/gen_geoindex.py`, data `2026.12.27.3`)

`python3 scripts/gen_geoindex.py --version <data version>` reads every region index and every pack (`tiles`, 0.05°) and writes
`odbl/geoindex.<sha12>.json.gz`: 0.25° cells → pack indices (40,530 cells, 44,746 refs, 446 packs, max 4 packs/cell, ~131 KB)
plus the pack table `[region, pack_id, file, bytes, items, bbox]`. It then updates `manifest.version`/`data_version`,
`manifest.geoindex`, the `versions/<version>/` snapshot and `state/region_versions.json` (KEEP_VERSIONS=2). Re-run it whenever the
packs change; no pack or region index is modified.
- Building requires network access to Overpass API and Korean open-data portals. Be polite: sequential requests, cache
  and resume (`--max-seconds`).

## Overseas travel-destination road packs (`src/toiletnav/roads_regions.py`, `scripts/build_roads_regions.py`, data `2026.12.27.4`)

`python3 scripts/build_roads_regions.py` builds `site/roads/regions/` from the `REGIONS` list (15 cities: Tokyo, Osaka, Kyoto,
Fukuoka, Taipei, Hong Kong, Singapore, Bangkok, Paris, London, New York, Sydney, Rome, Madrid, Berlin). For each city it asks
Overpass **once, sequentially** (4 s apart, 150 s timeout, 3 endpoints; response cached in `.work/roads_regions/<id>.json.gz`)
for `highway ∈ motorway, trunk, primary, secondary, tertiary` (+ `_link`), keeps the same encoding as `roads/kr` (0.05° tiles,
0.5° bundles, Douglas-Peucker 20 m, 1e-5° delta, `[class, x0, y0, dx…]`), writes
`<id>/bundles/<bkey>.<sha12>.json.gz`, `manifest.json` (+ `.json.gz`), `ATTRIBUTION.md` and `LICENSE-DATA.md`, and a build report
(`reports/roads_regions_build.json`). Result: 15 regions · 38 bundles · 760 tiles · 352,537 lines · 2,904,782 B gzip. A city that
fails is skipped and *not* recorded in the manifest. `python3 -m unittest tests.test_roads_regions -v` verifies the published files.
