# Architecture

## 1. Principles

- **Phone computes, glasses display.** The Even Realities G2 has no GNSS receiver. Location and heading come from the
  phone WebView (`getAppLocation` / `startAppLocationUpdates` through the Even Hub bridge, with `navigator.geolocation`
  as a fallback). The glasses only render the list, the detail screen and a 288×144 sketch.
- **Static data, no runtime server.** Every dataset is a content-hashed gzip pack behind a small manifest on GitHub Pages.
  There is no API server, database or Cron job. Normal searches make zero requests to any first-party server.
- **Privacy by construction.** Location is processed in phone memory only and never stored or transmitted to a project
  server. The G2 build contacts exactly two HTTPS origins (GitHub Pages, jsDelivr), both declared in `app/app.json` and the
  privacy policy; the source-only web companion build adds OpenFreeMap for its phone map.
- **Honest status.** “Available” means `opening_hours` evaluated at the facility's own timezone on its local clock, or
  “Hours unknown”. No real-time occupancy or fault data exists anywhere, so the app never claims a toilet is open now.
- **Licenses kept in separate files and layers.** ODbL (OpenStreetMap + unrestricted Korean public data) and KOGL Type 1
  (Seoul municipal datasets) never share a pack, index, manifest or file.

## 2. Components

```
app/src/
  main.ts               G2 entry (bridge retry, glasses plugin); web.ts is the separate web companion entry (npm run build:web)
  config.ts             data base URLs (GitHub Pages primary, jsDelivr fallback), OpenFreeMap style URL, constants
  core/                 pure logic shared by glasses and companion
    geo.ts              haversine, bearing, 8-way arrow, arrival thresholds (20 m / 30 m), distance formatting
    name-key.ts         name normalisation used for in-memory grouping (mirrors Python merge.name_key)
    opening-hours.ts    opening_hours evaluator (facility timezone, next change, Korean hour normalisation)
    pack.ts             gzip pack JSON → Facility (13 columns), sort by distance
    dedupe.ts           runtime-only grouping of the same toilet across layers (≤ 30 m + name_key)
    roads.ts            road bundle decoder (tile lookup, delta decoding) + sketch model in local metres
  data/
    sources.ts          GitHub Pages → jsDelivr fallback (plain GET, no custom headers)
    cache.ts            IndexedDB per-layer cache, 20 MB LRU cap; falls back to memory when IndexedDB is unavailable
    loader.ts           layer manifest → region index → nearby packs (bbox) → display list; lazy road bundles
    region-bboxes.ts    generated region lookup table (one box per pack, smallest box wins, then 150 km nearest)
  i18n/                 supported languages en/ko/ja (declared in app.json and complete), glasses language choice
  glasses/
    text-guard.ts       G2 text budget: ~26 latin units / ~13 CJK full-width per line, 999 UTF-8 bytes, no emoji
    view.ts             list / detail / navigate strings (pure functions)
    sketch.ts           288×144 4-bit grayscale sketch (2 pixels per byte = 20,736 B) and its pixel packing
    plugin.ts           Even Hub plugin state machine: list → detail → navigate → arrived; root double-tap exits (1)
  companion/
    location.ts         bridge location + navigator.geolocation fallback; memory only
    map.ts              MapLibre GL JS + OpenFreeMap → road sketch → point sketch fallback chain
    sketch-canvas.ts    renders the sketch model on the phone canvas
    companion.ts        phone UI: list, detail, map, language selector, data credits, privacy text
```

## 3. Data model

### 3.1 Pack (one gzip JSON file)

```json
{"p": "p06a3669771", "v": "kr-2026.12.27.1", "cell": 0.01,
 "tiles": ["t2501_6180", "..."],
 "items": [[13 columns], "..."]}
```

| # | Column | Notes |
|---|---|---|
| 0 | `id` | `osm:n123` / `osm:w123` / `osm:r123` or `pub:<source>:<id>` |
| 1,2 | `lat`, `lon` | WGS84; validated range, never (0, 0) |
| 3 | `name` | facility name or `null` |
| 4 | `access` | `public` / `customers` / `private` / `no` / `null` |
| 5 | `opening_hours` | OSM `opening_hours` syntax or `null` (unknown — never guessed) |
| 6 | `timezone` | IANA zone derived from the facility coordinates |
| 7 | `fee` | `yes` / `no` / `null` |
| 8 | `wheelchair` | `yes` / `no` / `limited` / `null` |
| 9 | `changing_table` | `yes` / `no` / `limited` / `null` |
| 10 | `source_refs` | contributing source ids (never contains a Seoul KOGL id in the odbl layer) |
| 11 | `source_updated_at` | date of the newest source update, or `null` |
| 12 | `location_confidence` | 0–1; OSM node 0.90, way 0.80, relation 0.70, municipal coordinates 0.85–0.90 |

A pack carries only these 13 public columns: no phone numbers, manager names, users, changesets or raw rows.

### 3.2 Region index and manifest

- `regions/<cc>/index.json` — `region, name, data_version, cell_deg, tile_deg, count, columns, packs:[{p, f, b, n, bb}]`.
  The client picks nearby packs by bbox distance and stops when no remaining bbox can beat the k-th distance.
- `manifest.json` — `dataset, layer, schema_version, version, data_version, generated_at, osm_base, cell_deg, tile_deg,
  columns, attribution, license, license_components, source_note, stats, regions{...}`. `manifest.json.gz` holds the same bytes.
- Pack file names embed the first 12 hex chars of the gzip file's SHA-256: `packs/<packid>.<sha12>.json.gz` (immutable).
- `versions/<version>/` keeps the previous manifest and region indexes (`KEEP_VERSIONS = 2`).
- `state/region_versions.json` stores each region's content hash, data version and sequence number.

### 3.3 Layers in `site/`

| Path | Manifest | Dataset | License |
|---|---|---|---|
| `odbl/` | `odbl/manifest.json` | `toilet-nav` | `ODbL-1.0` |
| `public-seoul/` | `public-seoul/manifest.json` | `toilet-nav-seoul` | `KOGL-1.0-Attribution` |
| `roads/kr/` | `roads/kr/manifest.json` | `toilet-nav-roads` | `ODbL-1.0` |

`public-seoul/` is loaded **only when the position is inside Korea** and only as an additional layer on top of `odbl/`.
The two layers are stored, cached (separate IndexedDB keys) and validated separately.

## 4. Runtime flow

1. **Location** — bridge location (`getAppLocation`, `startAppLocationUpdates`) or `navigator.geolocation`. Kept in memory.
2. **Region** — `region-bboxes.ts`: the smallest pack box containing the point, else the nearest box within 150 km.
3. **Manifest → index → packs** — `odbl/<region>/index.json`; pick packs whose bbox is within the search radius
   (default 1,500 m), download, verify and cache; expand the radius if no pack is nearby.
   In Korea also fetch `public-seoul/regions/kr/index.json` (one region, five packs).
4. **Decode and sort** — `pack.ts` maps the 13 columns into `Facility` objects and sorts by Haversine distance.
5. **Opening status** — `opening-hours.ts` evaluates `opening_hours` in the facility timezone:
   `Open`, `Closed` (+ next opening time), or `Hours unknown`. No evaluation = "unknown", never "open".
6. **Display grouping (memory only)** — `dedupe.ts` groups an `odbl` and a `public-seoul` entry when they are within
   30 m with a matching normalised name and no conflicting level/entrance. The Seoul entry is shown with a `서울시 상세`
   badge and marked as also present in the other layer. The grouped view is never saved or redistributed.
7. **Glasses screens** — list (up to 6 rows) → detail → navigate (distance, bearing arrow, status, road sketch).
   Arrival within 20–30 m shows `Arrived · look around`.
8. **Road sketch** — lazy fetch: position → tile `t{a}_{b}` → bundle `b{a//10}_{b//10}` → download that one bundle from
   `roads/kr/manifest.json` and decode only the tile(s) needed. If anything fails (no road data, network error), the
   screen falls back to a point sketch on the same canvas.
9. **Phone map (web companion build only)** — MapLibre GL JS with OpenFreeMap styles. Not part of the G2 package in v0.2.0.
10. **Exit** — a double-tap on any screen (list, detail, move, loading, message) calls `shutDownPageContainer(1)`.
11. **Korea-first beta** — search runs only when the location is reliably in Korea; otherwise the app shows that the region
    is not supported yet (no default city).

## 5. Glasses text and sketch budget

- Line width: ~26 latin character units, ~13 CJK full-width characters (a full-width glyph counts as 2 units).
- 999 UTF-8 bytes cap for detail strings; emoji are stripped by `text-guard.ts`.
- Sketch: 288×144, 4-bit grayscale, 2 pixels per byte (20,736 bytes), north-up, drawn at 2 px/m scale within a radius
  of about 70 m. Heading is drawn as an arrow, not by rotating the map.
- Labels: list rows like `120m · Open · Free`, `250m · Open · Wheelchair`, `400m · Hours unknown`,
  `600m · Closed · opens 09:00`.

## 6. Localization

- `app.json` `supported_languages`: `en, ko, ja` (the three complete dictionaries).
- The phone's system language selects the language; unsupported scripts fall back to English.
- Numbers, tags and status words are formatted in `core/` as functions so the same strings drive tests.

## 7. Privacy

- No account, login, analytics or tracking SDK.
- Location and heading are used in memory only; nothing is written to disk.
- No `localStorage` settings; packs live in IndexedDB (20 MB LRU cap).
- Network origins of the G2 build (also listed in `app.json` `network.whitelist` and `PRIVACY.md` / `site/privacy.html`):
  - `https://cheumbu.github.io` — static data (GitHub Pages)
  - `https://cdn.jsdelivr.net` — fallback mirror of the same files
  - (`https://tiles.openfreemap.org` is used only by the source-only web companion build, never by the G2 package)
- Requests are plain `GET` without custom headers (no CORS preflight; GitHub Pages does not handle `OPTIONS` well).

## 8. Cost model (why it is free)

| Item | Choice | Why $0 |
|---|---|---|
| Data hosting | GitHub Pages project site (~18 MB) + jsDelivr mirror | Free for public open-source repos; repo stays far below the 1 GB site allowance |
| Deployment | GitHub Actions → Pages artifact | Free for public repositories; custom workflow avoids the 10 builds/hour soft limit of the built-in pipeline |
| CI | GitHub Actions | Free for public repositories |
| Phone map | OpenFreeMap (single origin) — web companion build only | Free, no API key, no account |
| Backend | none | Static files only — no server, database or scheduled job |
| Data updates | local / scheduled pipeline run | Overpass API and official Korean open-data portals are free |
