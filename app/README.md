# toilet-nav app — Even Hub app (G2 glasses UI + source-only web companion)

One Vite + TypeScript project. **The Even Hub package (`npm run build` → `dist/`) contains only the
G2 glasses entry** (`src/main.ts`: SDK + plugin + data loader). The phone companion UI, MapLibre GL JS
and OpenFreeMap live in a **separate source-only build** (`npm run build:web` → `dist-web/`, entry
`src/web.ts`) and are never part of the `.ehpk`.

"Phone computes, glasses display" — the glasses only draw the list, the detail screen and a 288×144
road sketch; location, data and road bundles stay on the phone.

## Quick start

```bash
cd app
npm ci
npm run typecheck     # tsc --noEmit
npm test              # vitest run (unit tests + integration against ../site)
npm run build         # tsc --noEmit && vite build → dist/  (G2 package: no MapLibre, 2 network origins)
npm run build:web     # tsc --noEmit && vite build --config vite.web.config.ts → dist-web/  (companion, not shipped)
```

Node.js 22 (or 20.17+). `dist/` here is the G2 app bundle; it is unrelated to the data directory
`site/` at the repository root.

## Layout

```
app/
├── app.json                    Even Hub manifest (name ≤ 20 chars, no "Even", 3 languages en/ko/ja, 2 network origins, location)
├── index.html                  G2 entry HTML (loaded inside the Even Hub WebView)
├── web.html                    web companion entry HTML (build:web only)
├── vite.config.ts              G2 build → dist/
├── vite.web.config.ts          companion build → dist-web/
├── src/
│   ├── main.ts                 G2 entry: bridge wait with retry (3 s × 4) → glasses plugin; retryable error screen
│   ├── web.ts                  companion entry (imports maplibre-gl CSS + companion/) — build:web only
│   ├── config.ts               data URLs (Cheumbu, toilet-nav, data-2026.12.27.2), timeouts, radii, constants
│   ├── core/
│   │   ├── geo.ts              Haversine, bearing, 8-way arrows, arrival thresholds (20–30 m, accuracy-aware), distance text (~ prefix ≥ 50 m accuracy), heading freshness (30 s)
│   │   ├── name-key.ts         name normalisation (port of the Python merge.name_key)
│   │   ├── opening-hours.ts    opening_hours evaluator (facility timezone, next change time)
│   │   ├── pack.ts             gzip pack JSON → Facility (13 columns), sort by distance, gunzipJson (DecompressionStream → pure-JS fallback)
│   │   ├── inflate.ts          pure-JS gzip/DEFLATE fallback for environments without DecompressionStream
│   │   ├── dedupe.ts           in-memory display grouping (≤ 30 m + name_key, level/entrance mismatch excluded)
│   │   └── roads.ts            road bundle decoder (0.05° tiles, 0.5° bundles, 1e-5° deltas) + 288×144 sketch model
│   ├── data/
│   │   ├── sources.ts          GitHub Pages → jsDelivr fallback; per-host 4 s / total 15 s timeout, AbortController
│   │   ├── cache.ts            IndexedDB per-layer cache (20 MB LRU; in-memory when IndexedDB is absent)
│   │   ├── loader.ts           manifest → region index → nearby packs → display list / lazy roads; cache-first for hashed files, in-flight dedupe, SHA-256 prefix check, no automatic expansion beyond radius
│   │   └── region-bboxes.ts    region lookup table generated from the odbl region indexes (scripts/gen_region_bboxes.py)
│   ├── i18n/                   en, ko, ja — complete dictionaries (app.json declares the same 3); unsupported → en
│   ├── glasses/
│   │   ├── text-guard.ts       G2 text guard (~13 CJK / 26 latin units per line, 999 UTF-8 byte cap, no emoji, word-aware wrap)
│   │   ├── view.ts             list / detail / move strings (pure functions) + credit lines
│   │   ├── sketch.ts           288×144 4-bit sketch renderer + packer (2 px/byte, 20,736 B)
│   │   └── plugin.ts           Even Hub plugin: list → detail → move (sketch) → arrived; double-tap exits (1) on every screen
│   └── companion/              (build:web only)
│       ├── location.ts         getAppLocation / startAppLocationUpdates + navigator.geolocation fallback (memory only)
│       ├── map.ts              MapLibre GL JS + OpenFreeMap → road sketch → point sketch fallback chain
│       ├── sketch-canvas.ts    draws the sketch model on the phone canvas
│       └── companion.ts        phone UI (list, detail, map, language, credits, privacy text); no default city; debounced updates (100 m / 15 s); request generation guard
└── tests/                      vitest — 14 files, 122 tests
```

## Glasses screen flow (src/glasses/plugin.ts)

- **Double-tap on ANY screen (list, detail, move, loading, message) → exit (`shutDownPageContainer(1)`).**
- **List** — header `Hours-based · nearest` (운영시간 기준 · 가까운 순), up to 6 rows:
  `120m · Open · Free` / `250m · Open · Wheelchair` / `400m · Hours unknown` / `600m · Closed · opens 09:00`.
  Status words are hours-based from published schedules. A tag is shown only when it is known and fits
  the 26-unit row budget. Tap = detail.
- **Detail** — full text screen: name / `→ 120m · E · Open` / `Hours-based open · closes 22:00` /
  tags (`Free · Wheelchair limited · Customers only`, `Fee unknown`, `Access unclear`) / `Hours: 24/7` /
  `© OpenStreetMap contributors (ODbL)` (+ `Seoul: KOGL Type 1` for Seoul-layer entries) /
  `Tap: move · Hold: list · Double-tap: exit`. **Single tap = move; long press = back to list.**
- **Move** — `→ 120m` + `E · Open · north-up` (or `heading`) at the top; 288×144 road sketch;
  name + `Sketch · not navigation` + `Tap: back · Double-tap: exit` at the bottom.
  With a fresh heading (≤ 30 s) the arrow is relative to the walking direction and the screen says
  `heading`; otherwise it is an absolute bearing and the screen says `north-up`.
  Within 20–30 m → `Arrived · look around` / `Almost there · look around` (poor GPS accuracy never
  claims arrival). Tap = back to detail. Road data unavailable → point sketch.
- **Korea-first beta** — search runs only when the location is reliably in Korea; otherwise the app
  shows `Not supported in your region yet` (no automatic overseas lookup, no default city).
- **No nearby facility within 1.5 km** → `No toilets within 1.5 km` with `Tap: search within 5 km`;
  expansion only happens on that tap.
- The selected facility is pinned by its **id**, not by list index, so re-sorting while walking never
  changes the target. When the position leaves the loaded pack area (≥ 600 m), packs are reloaded.

## Web companion (source-only build — not in the .ehpk)

- Map: MapLibre GL JS + OpenFreeMap (`https://tiles.openfreemap.org`). On failure → self-generated
  road sketch (Canvas) → point sketch. The map container is created before MapLibre starts.
- Location unavailable → `Location unavailable` + retry button (no default city). Outside Korea →
  `Not supported in your region yet`. Location updates are debounced (≥ 100 m and ≥ 15 s); stale
  responses are dropped by request generation number.

## Languages

- `app.json supported_languages`: `en, ko, ja` (the three complete dictionaries).
- The phone's system language selects the language; anything else resolves to English.
- G2 text budget: 26 latin characters / 13 CJK full-width characters per line, 999 UTF-8 bytes cap, no emoji.

## Placeholders (already substituted for the public repo)

| Where | Value | To re-point a fork |
|---|---|---|
| `app.json package_id` | `com.cheumbu.toiletnav` | `scripts/configure_owner.py --package-id <your.bundle.id>` |
| `app.json network.whitelist` | `https://cheumbu.github.io`, `https://cdn.jsdelivr.net` | `scripts/configure_owner.py --owner <name>` |
| `src/config.ts PUBLIC_OWNER` / `PUBLIC_REPO` | `Cheumbu` / `toilet-nav` | same command |
| `src/config.ts DATA_TAG` | `data-2026.12.27.2` | same command with `--data-tag data-YYYY.MM.DD` |

`data-2026.12.27.1` stays published and immutable; corrections go to a new tag.

## Not verified yet (needs real hardware)

- Even Hub WebView `getAppLocation` / `updateImageRawData` (including the 4-bit nibble order)
- Actual G2 glyph count per line, line wrapping, and the 999-byte simulator
- Long-press back from detail and double-tap exit on a real G2 device; `.ehpk` install and the lock-screen test
- OpenFreeMap tiles/glyphs/sprites CORS and MapLibre WebGL performance on a phone (web companion only)
