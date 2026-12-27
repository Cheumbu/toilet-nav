# toilet-nav app — Even Hub app (G2 glasses UI + phone companion)

One Vite + TypeScript project that builds the Even Hub app: an Even Realities G2
glasses plugin and the phone WebView companion. Opened in an ordinary browser it
behaves as the phone companion app.

"Phone computes, glasses display" — the glasses only draw the list, the detail
screen and a 288×144 road sketch; location, data, road bundles and the phone map
stay on the phone.

## Quick start

```bash
cd app
npm ci
npm run typecheck     # tsc --noEmit
npm test              # vitest run (unit tests + integration against ../site)
npm run build         # tsc --noEmit && vite build → dist/
```

Node.js 22 (or 20.17+). `dist/` here is the app bundle; it is unrelated to the
data directory `site/` at the repository root.

## Layout

```
app/
├── app.json                    Even Hub manifest (name ≤ 20 chars, no "Even", 8 languages, network/location permissions)
├── index.html                  entry HTML (companion UI shell)
├── src/
│   ├── main.ts                 Even Hub bridge present → glasses plugin; otherwise → companion
│   ├── config.ts               data URLs — placeholders Cheumbu, toilet-nav, data-2026.12.27.1 (scripts/configure_owner.py)
│   ├── core/
│   │   ├── geo.ts              Haversine, bearing, 8-way arrows, arrival thresholds (20–30 m), distance text
│   │   ├── name-key.ts         name normalisation (port of the Python merge.name_key)
│   │   ├── opening-hours.ts    opening_hours evaluator (facility timezone, next change time)
│   │   ├── pack.ts             gzip pack JSON → Facility (13 columns), sort by distance
│   │   ├── dedupe.ts           in-memory display grouping (≤ 30 m + name_key, level/entrance mismatch excluded)
│   │   └── roads.ts            road bundle decoder (0.05° tiles, 0.5° bundles, 1e-5° deltas) + 288×144 sketch model
│   ├── data/
│   │   ├── sources.ts          GitHub Pages → jsDelivr fallback (plain GET, no custom headers)
│   │   ├── cache.ts            IndexedDB per-layer cache (20 MB LRU; in-memory when IndexedDB is absent)
│   │   ├── loader.ts           per-layer manifest → region index → nearby packs → display list / lazy roads fetch
│   │   └── region-bboxes.ts    region lookup table generated from the odbl region indexes (scripts/gen_region_bboxes.py)
│   ├── i18n/                   8 declared languages; en, ko, ja complete; others fall back to en
│   ├── glasses/
│   │   ├── text-guard.ts       G2 text guard (~13 CJK / 26 latin units per line, 999 UTF-8 byte cap, no emoji)
│   │   ├── view.ts             list / detail / navigate strings (pure functions)
│   │   ├── sketch.ts           288×144 4-bit sketch renderer + packer (2 px/byte, 20,736 B)
│   │   └── plugin.ts           Even Hub plugin: list → detail → navigate (sketch) → arrived; root double-tap exits (1)
│   └── companion/
│       ├── location.ts         getAppLocation / startAppLocationUpdates + navigator.geolocation fallback (memory only)
│       ├── map.ts              MapLibre GL JS + OpenFreeMap → road sketch → point sketch fallback chain
│       ├── sketch-canvas.ts    draws the sketch model on the phone canvas
│       └── companion.ts        phone UI (list, detail, map, language, data credits, privacy text)
└── tests/                      vitest — 11 files, 86 tests
```

## Glasses screen flow (src/glasses/plugin.ts)

- **List** — up to 6 rows, nearest first: `120m · Open · Free` /
  `250m · Open · Wheelchair` / `400m · Hours unknown` / `600m · Closed · opens 09:00`.
  Free / wheelchair / changing-table tags appear only when the value is known.
  Tap = detail. **Double-tap at root = exit (`shutDownPageContainer(1)`).**
- **Detail** — name / `↗ 120m · NE · Open` / `Open per schedule · closes 22:00` / tags /
  hours / source (`서울시 상세` badge, `Also on OSM`). Tap = navigate; double-tap = list.
- **Navigate** — `↗ 120m` + direction and status at the top, a north-up 288×144 road
  sketch, name + `Sketch · not navigation` at the bottom. Within 20–30 m it shows
  `Arrived · look around` (never claims you are at the entrance). If road data is
  unavailable the same screen falls back to a point sketch.
  Double-tap = detail.

## Phone companion

- Map: MapLibre GL JS + OpenFreeMap (`https://tiles.openfreemap.org`, free, no key,
  single origin). On failure → self-generated road sketch (Canvas) → point sketch.
- Data: GitHub Pages first → jsDelivr fallback. Per-layer IndexedDB cache (odbl /
  public-seoul / roads), 20 MB cap with LRU eviction.
- Layer separation: in Korea the app loads `odbl` and `public-seoul` **separately**
  and groups the same facility in memory only (≤ 30 m + name_key, excluding level or
  entrance mismatches); the grouping is never written to disk or redistributed.
  Seoul entries show a `서울시 상세` source badge.
- Location comes from `getAppLocation` / `startAppLocationUpdates` (bridge) or
  `navigator.geolocation`, and is used **in memory only** (nothing stored).

## Languages

- `app.json supported_languages`: `en, de, fr, es, it, zh, ja, ko` (8 declared).
- Complete: `en`, `ko`, `ja`. The other five (`de/fr/es/it/zh`) fall back to `en`.
- Glasses text supports `en·ko·ja` only; other scripts are shown in English on the glasses.
- G2 text budget: 26 latin characters / 13 CJK full-width characters per line,
  999 UTF-8 bytes cap, no emoji.

## Pre-release placeholders

| Where | Value | What to do |
|---|---|---|
| `app.json package_id` | `com.cheumbu.toiletnav` | `scripts/configure_owner.py --package-id <your.bundle.id>` |
| `app.json network.whitelist` | `https://cheumbu.github.io` | `scripts/configure_owner.py --owner <name>` |
| `src/config.ts PUBLIC_OWNER` / `PUBLIC_REPO` | `Cheumbu` / `toilet-nav` | same command |
| `src/config.ts DATA_TAG` | `data-2026.12.27.1` | same command with `--data-tag data-YYYY.MM.DD` (or the data version, e.g. `data-2026.12.27.1`) |

## Not verified yet (needs real hardware)

- Even Hub WebView `getAppLocation` / `updateImageRawData` (including the 4-bit nibble order)
- OpenFreeMap tiles/glyphs/sprites CORS and MapLibre WebGL performance on a phone
- Actual G2 glyph count per line, line wrapping, and the 999-byte simulator
- `.ehpk` install, lock-screen 5-minute test and root double-tap exit on a G2 device
