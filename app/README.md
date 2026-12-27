# toilet-nav app — Even Hub app (G2 glasses UI + source-only web companion)

> **v0.5.0** opens the app worldwide: the `koreaOnly` gate and the per-country bbox table (`region-bboxes.ts`) are gone. A **global
> spatial index** (`src/data/geoindex.ts`; `site/odbl/geoindex.<sha12>.json.gz`, 0.25° cells → nearby packs, built from the 0.05° pack
> tiles) chooses the packs around any coordinate, across borders too. Korea keeps the Seoul layer, the road sketch and TMAP; elsewhere
> the ODbL layer only + dot sketch (`No road sketch · straight guide`), ORS walking routes work worldwide and TMAP says `TMAP Korea only`
> (`routeFbTmapAbroad` / `routeTmapAbroadHint`). `koreaOnly` i18n keys removed.
>
> **v0.4.2** makes the saved API-key state unmistakable on the phone routing settings: a green summary badge at the top of the card
> (`✓ ORS 키 저장됨 (ey...****)` / neutral `저장된 키 없음 · 직선 방향 모드`), a small `저장됨` tag on each service radio that has a key,
> a green banner directly above the key input plus a dynamic placeholder, and the delete button disabled when no key is saved.
>
> **v0.4.1** fixes dark-mode legibility on the phone WebView: the diagnostic page and the routing settings now use an explicit
> high-contrast dark palette (`index.html` CSS variables, `color-scheme: dark`; text pairs >= 4.5:1) instead of relying on the
> WebView's `prefers-color-scheme`.
>
> **v0.4.0** adds opt-in BYOK walking directions (`src/core/routing/`, `src/phone-routing-settings.ts`): ORS/HeiGIT + TMAP adapters,
> route tracker, Routing Manager (cache / cooldown / daily cap / fallback), redacted diagnostics, 3-step phone settings
> (provider → key + consent → test / save / delete). Default mode with no key is unchanged (0 route API calls).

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
│   ├── config.ts               data URLs (Cheumbu, toilet-nav, data-2026.12.27.3), KR_BBOX, timeouts, radii, constants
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
│   │   ├── loader.ts           manifest → global geoindex (0.25° cell → packs) → nearby packs → display list / lazy roads; Seoul layer only in Korea; cache-first for hashed files, in-flight dedupe, SHA-256 prefix check, no automatic expansion beyond radius
│   │   └── geoindex.ts         global spatial index parser + `selectGeoPacks` (cells → packs within the radius, sorted by bbox distance then smaller bbox area)
│   ├── i18n/                   en, ko, ja — complete dictionaries (app.json declares the same 3); unsupported → en
│   ├── glasses/
│   │   ├── text-guard.ts       G2 text guard (999 UTF-8 byte cap, no emoji; 26-unit wrap = rollback path)
│   │   ├── metrics.ts          measured-width text engine (pretext 0.1.4 table: Korean 18/20 px, line height 27 px; wrap/fit)
│   │   ├── font-metrics.generated.ts  generated advance-width tables (scripts/gen_font_metrics.py at the repo root)
│   │   ├── dial.ts             132×144 move dial — 16-direction pixel arrow mask cache (AA) + pixel distance text (9,504 B)
│   │   ├── view.ts             list (5 rows) / detail (≤ 8 lines) / move (relative 8-sector words, progress bar) models
│   │   ├── sketch.ts           288×144 4-bit sketch renderer: heading-up rotation, segment clipping, ◎/◆ 13 px markers, dotted line, north arrow, packer
│   │   └── plugin.ts           Even Hub plugin (v0.3.0 B plan + v0.4.0 BYOK walking route): heading EMA/hysteresis, container split, image queue; double-tap exits (1) on every screen
│   └── companion/              (build:web only)
│       ├── location.ts         getAppLocation / startAppLocationUpdates + navigator.geolocation fallback (memory only)
│       ├── map.ts              MapLibre GL JS + OpenFreeMap → road sketch → point sketch fallback chain
│       ├── sketch-canvas.ts    draws the sketch model on the phone canvas
│       └── companion.ts        phone UI (list, detail, map, language, credits, privacy text); no default city; debounced updates (100 m / 15 s); request generation guard
└── tests/                      vitest — 21 files, 215 tests
```

## Glasses screen flow (src/glasses/plugin.ts)

- **Double-tap on ANY screen (list, detail, move, loading, message) → exit (`shutDownPageContainer(1)`).**
- **List (v0.3.0)** — header `Nearby toilets` (tc 4) + `─` divider (tc 2) + **5 bordered rows** (40 px each,
  text ≤ 560 px): `120m · Open · Free` / `250m · Open · Wheelchair` / `400m · Hours unknown` /
  `600m · Closed · opens 09:00` + hint (tc 2). A tag is shown only when it is known and fits the row width. Tap = detail.
- **Detail (v0.3.0)** — bordered card (tc 4: name + `→ 120m · E · Open`) + body ≤ 3 lines (tc 3: `Hours-based open ·
  closes 22:00`, tags, `Hours: 24/7`) + `─` divider + credit ≤ 2 lines (tc 2: `© OpenStreetMap contributors (ODbL)` and
  `Seoul: KOGL Type 1`) + hint (tc 3). **8 text lines max, no scrolling. Single tap = move; long press = back to list.**
- **Move (v0.3.0 B plan)** — 8 containers (all with `zOrderIndex`, capture on `dirState`): `dial` image 132×144 (compass
  ring + 16-direction large pixel arrow + distance number, or ◆ target when arrived) · `dirWord` tc 4 (relative 8-sector
  `Left ahead` / absolute `SW`) · `dirState` tc 3 (≤ 2 lines: `On the way` / `Almost there · look around` / `Look around`)
  · `dirBasis` tc 3 (tc 2: `Heading up` / `North up`) · `sketch` image 288×144 (heading-up when fresh ≤ 30 s, else
  north-up; span ×4 distance, 300–1000 m) · `bodyName` tc 3 · `bodyInfo` tc 2 (status, `To go ██▁▁` progress bar against
  the start distance when ≥ 15 m, `Sketch · not directions`) · `hintMove` tc 1.
  Within 20–30 m → `Almost there · look around`; within 20 m → `Arrived` / `Look around`. Tap = back to detail.
  Road data unavailable → point sketch. Rollback flags: `largeArrow`, `headingUp`, `measuredTextLayout` (default true).
- **Worldwide (v0.5.0)** — the global spatial index picks nearby packs at every coordinate (border points load packs from
  both countries). Overseas: ODbL layer only (0 Seoul-layer and 0 road requests), dot sketch with `No road sketch · straight guide`
  (`sketchDisclaimerNoRoads`), ORS walking routes worldwide, TMAP Korea only (`TMAP Korea only` + `Choose ORS or straight guide`).
- **No nearby facility within 1.5 km** → `No toilets within 1.5 km` with `Tap: search within 5 km`;
  expansion only happens on that tap.
- The selected facility is pinned by its **id**, not by list index, so re-sorting while walking never
  changes the target. When the position leaves the loaded pack area (≥ 600 m), packs are reloaded.

## Web companion (source-only build — not in the .ehpk)

- Map: MapLibre GL JS + OpenFreeMap (`https://tiles.openfreemap.org`). On failure → self-generated
  road sketch (Canvas) → point sketch. The map container is created before MapLibre starts.
- Location unavailable → `Location unavailable` + retry button (no default city). Worldwide search (v0.5.0; Seoul layer only
  when in Korea). Location updates are debounced (≥ 100 m and ≥ 15 s); stale responses are dropped by request generation number.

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
| `src/config.ts DATA_TAG` | `data-2026.12.27.3` | same command with `--data-tag data-YYYY.MM.DD` |

`data-2026.12.27.1` and `data-2026.12.27.2` stay published and immutable; new data goes to a new tag (`data-2026.12.27.3`).

## Not verified yet (needs real hardware)

- Even Hub WebView `getAppLocation` / `updateImageRawData` (including the 4-bit nibble order)
- Actual G2 glyph count per line, line wrapping, and the 999-byte simulator
- Long-press back from detail and double-tap exit on a real G2 device; `.ehpk` install and the lock-screen test
- OpenFreeMap tiles/glyphs/sprites CORS and MapLibre WebGL performance on a phone (web companion only)
