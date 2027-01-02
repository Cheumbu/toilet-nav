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
    loader.ts           layer manifest → global geoindex (0.25° cell → packs) → nearby packs → display list; lazy road bundles
    geoindex.ts         global spatial index parser + selectGeoPacks (cells → packs within the radius, bbox distance then smaller bbox area)
  i18n/                 supported languages en/ko/ja (declared in app.json and complete), glasses language choice
  glasses/
    text-guard.ts       G2 text budget: ~26 latin units / ~13 CJK full-width per line, 999 UTF-8 bytes, no emoji
    view.ts             list / detail / navigate strings (pure functions)
    sketch.ts           288×144 4-bit grayscale sketch (2 pixels per byte = 20,736 B), segment clipping, Smart A markers (▲/◎ + [WC]), real-width 2-pass casing + centre line, route chevrons, circular N compass badge
    dial.ts             132×144 4-bit move dial — 16-direction pixel arrow mask cache + pixel distance text (9,504 B)
    loading-art.ts      96×110 4-bit loading 1안 art (v0.5.3) — pin ring + teardrop tail, restroom pictogram, divider, floor ripples (5,280 B)
    metrics.ts          measured-width text engine (G2 font advance table from @evenrealities/pretext 0.1.4)
    font-metrics.generated.ts  generated advance-width tables (scripts/gen_font_metrics.py)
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
| `roads/regions/` (v0.5.2) | `roads/regions/manifest.json` | `toilet-nav-roads-regions` | `ODbL-1.0` |

`public-seoul/` is loaded **only when the position is inside Korea** and only as an additional layer on top of `odbl/`.
The two layers are stored, cached (separate IndexedDB keys) and validated separately.

## 4. Runtime flow

1. **Location** — bridge location (`getAppLocation`, `startAppLocationUpdates`) or `navigator.geolocation`. Kept in memory.
2. **Nearby packs** — `odbl/geoindex.<sha12>.json.gz` (0.25° cells → pack list, built from the 0.05° pack tiles): the cells intersecting the
   radius rectangle give candidate packs, kept when their bbox is within the radius (top 6; ties prefer the smaller bbox). A border
   point therefore loads packs from both countries. There is no country bbox lookup any more.
3. **Manifest → geoindex → packs** — `odbl/manifest.json` names the geoindex file; the selected packs (default radius 1,500 m)
   are downloaded, verified and cached; the radius is never expanded automatically (empty list → “No toilets within 1.5 km”, tap to
   expand to 5 km). In Korea also fetch `public-seoul/regions/kr/index.json` (one region, five packs); overseas it is not requested.
4. **Decode and sort** — `pack.ts` maps the 13 columns into `Facility` objects and sorts by Haversine distance.
5. **Opening status** — `opening-hours.ts` evaluates `opening_hours` in the facility timezone:
   `Open`, `Closed` (+ next opening time), or `Hours unknown`. No evaluation = "unknown", never "open".
6. **Display grouping (memory only)** — `dedupe.ts` groups an `odbl` and a `public-seoul` entry when they are within
   30 m with a matching normalised name and no conflicting level/entrance. The Seoul entry is shown with a `서울시 상세`
   badge and marked as also present in the other layer. The grouped view is never saved or redistributed.
7. **Glasses screens (v0.3.0 B plan)** — list (5 rows) → detail (card + ≤ 3 body lines + credit + hint = ≤ 8 text lines)
   → navigate: 8 containers — `dial` image (16-direction pixel arrow + distance number), direction column (`dirWord` tc 4 ·
   `dirState` tc 3 · `dirBasis` tc 2), `sketch` image (heading-up when a heading < 30 s exists, else north-up) and bottom
   text (`bodyName` tc 3 · `bodyInfo` tc 2 with progress bar · `hintMove` tc 1). Arrival within 20–30 m shows
   `Almost there · look around`, within 20 m `Arrived · look around` (dial shows the ◆ target icon).
8. **Road sketch** — lazy fetch: position → tile `t{a}_{b}` → bundle `b{a//10}_{b//10}` → download that one bundle from
   `roads/kr/manifest.json` and decode only the tile(s) needed. Coordinates are rotated around the centre by the heading
   (heading-up) and every road segment is clipped to the screen rectangle (Liang–Barsky), so lines whose end points are far
   off-screen still cross the view. Span auto-scales with distance (× 4, 300–1000 m). v0.7.1 (#55093 · #55347 2안): the
   self marker is a filled arrowhead ▲ (1 px black halo) with a fresh heading (heading-up) and falls back to the double ring ◎
   in north-up; the toilet is a 19×13 black `[WC]` badge with a bright border and 5×7 pixel letters, joined by a 2 px dotted
   line in straight mode; an off-screen facility is pinned to the screen edge (12 px inset). A one-line legend in 5 languages
   sits on the sketch notice / attribution line. Roads use real widths (`ROAD_WIDTH_M` ÷ `spanM / width`, clamped 2–22 px):
   Pass 1 curb casing (8/6/5), Pass 2 dark road surface (2/1, force overwrite — clean junctions), dashed centre line (5) on
   wide majors (pxW ≥ 10). Route ahead = 5 px black halo under 15 · 3 px with black chevrons every 27 px; passed = 7 · 2 px;
   next-turn ring with black disc halo; circular `N` compass badge at (266,22) r=13 replaces the old thin arrow. If anything
   fails (no road data, network error), the screen falls back to a point sketch on the same canvas.
9. **Overseas road sketch (v0.5.2)** — outside Korea: saved offline road pack (`roads/regions/`, IndexedDB `toilet-nav-offline-roads`,
   50 MiB) → OpenFreeMap live z13 (`tiles.openfreemap.org`, 1–4 tiles per sketch, concurrency ≤ 2, parsed with `pbf` +
   `@mapbox/vector-tile`, 20 MiB LRU layer `ofm`, generation + AbortSignal) when the automatic road layer is on (`tn.roads.v1.autoLive`)
   → dot sketch. The phone `[오프라인 도로 팩]` section manages the toggle, usage, city packs and attribution.
   **v0.9.1/v0.9.2 z14 detail layer** — a separate z14 detail request (`loadDetailSketchAround`, up to 4 tiles, own `ofm-detail` layer with a
   layer-level 6 MiB cap enforced by `cache.ts`, restored from IndexedDB stats after a restart) runs in parallel **anywhere, including Korea**
   while the automatic road layer is on (gated by `detailAutoLive`), and composites buildings/alleys/parks/label over the base sketch. Result contract
   `ready · partial · empty · failed · disabled`; failed tiles back off per tile (30 s → 2× → 300 s) and are `missing`; only succeeded tile bboxes count
   as coverage.
9b. **Phone map (web companion build only)** — MapLibre GL JS with OpenFreeMap styles. Not part of the G2 package.
9d. **v0.5.4 stability & clarity** — `plugin.ts` runs every SDK send (create · `rebuildPageContainer` · `textContainerUpgrade` · loading dot · `updateImageRawData`) through one serial executor (`requestRender` → `drainSdkQueue`), coalescing render requests by `renderEpoch` and guarding each call with the screen generation `pageEpoch` (failed rebuild/upgrade → `lastSpec = null` + full re-apply); list taps resolve against the drawn snapshot `displayedEntries`; reroute refusal/failure keeps the route and sets a 5 s `routeNotice` (third `bodyInfo` line); `requestWalkingRoute` is owned by `navEpoch` + `routeRequestSeq` and the manager clears `inFlight` only for its own request id; `onMenu` requires the shown menu's `pageEpoch` and matching label; move screen texts are now 7 containers (`dirWord` · `dirDist` · `dirState` · `dirBasis` · `bodyName` · `bodyInfo` · `hintMove`, ids 2/9/3/4/6/7/8, z-order 0..8); list rows `dist · name · status · tag` with `LIST_Y` 48; detail body order status → hours → tags; message card carries a next-action line; `noNearby` auto re-search at 100 m + 15 s; diagnostics copy in ko/en/ja (`diag-i18n.ts`); companion map keeps its DOM in `view === 'map'` and tries MapLibre styles in order.
9e. **v0.6.0 cache & storage redesign** — `data/cache.ts` DB `toilet-nav-cache` v2: `entries` (bytes) · `meta` (key/layer/size/at) ·
    `stats` (total + per-layer bytes, count) with `by_at` and `by_layer_at` (`['layer','at']`) indexes; `put` reads one stats record and
    evicts oldest-first through the per-layer index cursor (no `getAll`), blob+meta+stats in one readwrite tx; `onupgradeneeded` builds
    meta/stats from the v1 `entries` cursor. `ResilientLayerCache` falls back to `MemoryLayerCache` on non-quota IndexedDB failures; a
    persisting `QuotaExceededError` is surfaced. `data/roads-regions.ts` DB `toilet-nav-offline-roads` v2: `bundle_meta` (+`by_pack`
    index), `staging`, `stats`; `putBundle` uses the counters (no 50 MiB `getAll`/`slice`), `beginPack`/`commitPack`/`abortPack` stage a
    city download, `cleanupOrphans` drops bundles without committed meta and staging older than 1 h, `OfflineStorageFullError` /
    `QuotaExceededError` show the dedicated no-space message. `data/loader.ts`: `core/lru.ts` `BoundedLru` backs the Korean `roads/kr`
    decoded-bundle LRU (12 / 8 MiB, in-flight sharing) and the OFM tile memo (48 entries), TileJSON retries after 60 s; `isKorea` uses
    `KR_BBOXES` (south-coast band to Geoje 128.85°E, central/southern band, capital/Gangwon band, Jeju, Ulleungdo, Dokdo).
    `core/opening-hours.ts`: `scheduleBoundaries()` + `nextChangeAt()` replace the minute loop.
9f. **v0.6.1 Chinese + phone language bar + feedback links** — `i18n/zh-Hans.ts` · `zh-Hant.ts` (157 keys each, complete
    dictionaries beside en/ko/ja; `resolveLanguage` maps `zh-TW/HK/MO/Hant*` → `zh-Hant`, other `zh*` → `zh-Hans`); `diag-i18n.ts`
    `ZH_HANS`/`ZH_HANT`, `maneuver.ts` `Lang3` + `LocalizedText` with zh-Hans/zh-Hant, `phone-routing-settings.ts` /
    `phone-road-packs.ts` (`ROAD_PACKS_TEXT`, `REGION_NAME_ZH`). `ui-lang.ts` holds the language preference (`auto` | 5 languages;
    key `tn.ui.lang.v1` via host `bridge.setLocalStorage`, `localStorage` fallback) and `effectiveLanguage(pref, systemTag)`;
    `phone-diag.ts` draws the language bar under the title/version and the feedback links (Google Form · GitHub Issues);
    `main.ts` remounts the whole phone diagnostic view on a change and calls `ToiletGlassesPlugin.setLang`, which re-localises
    diagnostics and requests a redraw (`textContainerUpgrade` for text-only changes, `rebuildPageContainer` when list/menu text
    changes); `config.ts` `FEEDBACK_FORM_URL` · `FEEDBACK_ISSUES_URL` · `UI_LANG_STORAGE_KEY`.
9g. **v0.6.2 nearby road pin + phone UI overhaul** — `data/local-pins.ts`: `localPinId` (`local-pin:{latGrid}:{lonGrid}`, 0.02°
    grid), `localPinTiles` (centre + 8 neighbours = 3×3 z13), `saveLocalPin` (atomic staging `beginPack` → `putBundle('z13/x/y.pbf')`
    → `commitPack` / `abortPack`, concurrency ≤ 2, serialised bundle writes, quota errors propagated), `loadLocalPinLines` (stored MVT
    tiles intersecting the sketch bbox → `parseOfmTransportation` → `clipRoadLinesToBbox`, memo LRU), `isKoreaLatLon`. `loader.ts`
    `fetchOfmTileBytes` · `saveLocalPinAround` · `loadRoadLinesFromLocalPin`; `loadRoadLinesAround` order: Korea `roads/kr` → city
    offline packs → local pins → live OpenFreeMap (`roads/kr` null falls through). `main.ts` passes `bridge.getAppLocation` and
    `loader.saveLocalPinAround` to the phone section. `phone-diag.ts`: header + language bar only, `<details class="tn-status-acc">`
    collapsible summary (default collapsed when OK, auto-open on warn/fail), section order `오프라인 지도` → `도보 경로` →
    `피드백 · 정보` (`PRIVACY_POLICY_URL`, `ATTRIBUTION_URL`). `phone-road-packs.ts`: gauge, pin card (`내 주변 바로 저장`), city card
    (`여행지 도시 미리 받기`, `<details>` list), `formatPinTime`. `phone-routing-settings.ts`: two-option mode switch + key panel.
    `diag-i18n.ts` adds `statusSummary*`, `statusDetails`, `privacyLink`, `attributionLink`. `index.html`: 3×2 `.tn-langbar` grid and
    the new dark AA token-only classes.

9h. **v0.6.3 stability patch (audit P0 ×7 + core P1/UX)** — `roads-regions.ts`: **generation-staged replacement**
    (`beginReplacement(id)` → `ReplacementHandle { id, stagingId, operationId }` → `putReplacementBundle` → `commitReplacement` /
    `abortReplacement`); a committed pack and its meta stay untouched until `commitReplacement` moves the staged bundles in one
    transaction, `abortReplacement` deletes only that generation's staging (`#stg-<n>` staging id), the peak capacity
    (`used + new ≤ maxBytes`) is checked while old + new coexist, and `operationId` checks reject late writes/aborts;
    `ResilientOfflineRoadPackStore` / `ResilientLayerCache` retry the primary once before degrading to memory. `local-pins.ts` /
    `phone-road-packs.ts` use the replacement API; `localPinLines` memo key carries `downloadedAt|tileCount`; progress total comes
    from `localPinTiles()`. `loader.loadRoadLinesAround` falls through when `roads/kr` returns `[]` as well as `null`. `settings.ts`
    (`tn.routing.v1.mode`, `RoutingMode = 'basic' | 'key'`), `plugin.routingAvailable()` requires `mode === 'key'`, and
    `plugin.applyRoutingMode()` cancels an in-flight route when the phone switches to `basic` (wired from `phone-routing-settings`
    `onChanged` in `main.ts`). `phone-road-packs.ts` reports `isBusy()` / `onBusyChange` → `phone-diag.ts` disables the language
    buttons with a note and `main.changeLanguage` refuses to remount while busy. `phone-road-packs.ts` shows the storage-degraded
    warning banner, the two-step pin delete confirmation and no auto-expanded city list; `phone-diag.ts` marks the status summary
    `role="status"` + `aria-live` and opens all four info links in a new tab (`target="_blank" rel="noopener noreferrer"`).
    `ui-lang.ts` serialises saves with last-selection-wins coalescing. `diag-i18n.ts`: `langAuto` → `자동 (시스템 언어)`, new
    `langBusyNote`; units `MiB` and the verb `저장` throughout.

9i. **v0.6.4 hotfix (walking-route mode restored on restart)** — `phone-diag.ts` mounts the walking-route section before
    `routingSettings.load()` (the bridge arrives later in `main.ts`). `phone-routing-settings.ts` no longer captures
    `deps.settings.mode` at mount (`let mode = deps.settings.mode`, default `'basic'`); `refresh()` reads `deps.settings.mode`
    directly on every call. The `modeBasic` / `modeKey` change handlers call `deps.settings.setMode(...)` (synchronous state
    update, then host write) followed by `refresh()`, and `saveBtn` relies on `setKey` setting `mode: 'key'` instead of a local
    variable. `provider`, `consent`, key masking and `dailyCount` were already read live from the store; `phone-road-packs.ts`
    reads `deps.settings.autoLive` live. Regression tests: `app/tests/v064-regression.test.ts`.

9k. **v0.7.0 Beta (navigation engine split into 5 stages)** — `core/location/source.ts` **LocationInputManager**:
    push + adaptive polling state machine (`PUSH_LIVE` < 2.5 s · `PUSH_DEGRADED` ≥ 3 s, 2 s polls · `PUSH_DEAD` ≥ 10 s or
    3 poll timeouts, back-off 3→6→12→15 s + `startAppLocationUpdates` resubscribe every 15 s; two fresh pushes return to
    LIVE), single-flight `getAppLocation` shared by start/resume/move-enter/reroute/poll, watchdog `timeoutMs + 200 ms`
    with `pollEpoch` invalidation, `setTimeout` after completion (no fixed `setInterval`), no stop on
    `visibilitychange(hidden)`, full cleanup on leaving the move screen / stopping the plugin.
    `core/location/estimator.ts` **LocationEstimator**: accuracy gate (>25 m hold + `~`, >50 m indoor hold, missing
    accuracy stays `unknown` and is never assumed 0 m), dead zone (moved < 1.5 m && acc > 15 m), adaptive EMA
    (0.65–0.80 / 0.40–0.60 / 0.20–0.35 / 0.10–0.20 / 1.00 re-init incl. 20 s gap and 3 consistent poor fixes), outlier
    quarantine (v > 12 m/s && acc > 20 m, adopted after 3 supporting fixes), moving/stationary (6 s still, 2 moving fixes
    to resume). `core/navigation/engine.ts` **NavigationEngine** + `core/navigation/arrival.ts` **ArrivalStateMachine**:
    one frozen `NavigationSnapshot` for straight and route (displayed distance / remaining / 10 m next-turn, quality,
    motion, approx, paused, weakGps, locating, arrival), display hysteresis (decrease immediate, increase confirmed
    2 fixes outside `step/2 + 0.25·step`, never while stationary), `~` applied in both modes, `tracker.update` exactly
    once per fix. `glasses/render-scheduler.ts` **RenderScheduler**: tiers Fast text 600 ms (2/5/10 m), Medium dial
    1,500 ms · 22.5° sharing the text's displayed value, Slow sketch 5,000 ms · 10 m · 15° · span steps
    300/500/750/1000 m + 15 % hysteresis; `sketchKey` (O-1) has no raw 1° heading or alongM/5 tokens; `roadDataKey`
    excludes heading and is reused by coverage (viewSpan × 1.5); image priority dial → sketch (starved > 15 s) →
    alternation. `drainSdkQueue` stays the only SDK executor (applied key on success only, retry ≤ 3, `pageEpoch`
    discard). `core/routing/tracker.ts`: forward projection window + limited global fallback (after ≥ 10 s off-route or
    > 15 s gap), backtracking 1–3 m held / 3–8 m 3-fix confirm / > 8 m 2-fix, turn-pass candidate +4 m (2 fixes) clear
    +10 m, approach wording, arrival enter ≤ 20 m + acc ok + route remaining ≤ 32 m (2 fixes) / exit > 32 m, ratio
    correction `remaining = totalM × (1 − alongM / geometryTotalM)`. Auto-reroute stays OFF. Tests:
    `v070-location-source` · `v070-estimator` · `v070-navigation-engine` · `v070-render-scheduler` · `v070-regression`.

9r. **v0.9.3 Beta tap view-switch immediacy (urgent sketch · one-shot text bypass)** — `config.ts`: `SKETCH_SWITCH_MIN_MS = 300` · `SKETCH_IMAGE_BYTES = 20_736` · `SKETCH_SWITCH_BUDGET_CAPACITY_BYTES = × 2` (41,472 B) · `SKETCH_SWITCH_BUDGET_PER_MIN_BYTES = × 12` (2 per 10 s). `glasses/render-scheduler.ts`: second `UrgentImageBudget` `sketchSwitchBudget` (separate from the dial budget) · `sketchSwitchDue` / `sketchSwitchBudgetOk` / `sketchSwitchReady` / `sketchSwitchWaitMs` · `markSketchSent(now, urgent)` consumes the budget only when the send beats the 5,000 ms tier. `glasses/plugin.ts`: `ImageTask.urgentSketch` · `viewSwitchUrgent` / `userActionRender` raised only in the `handleTap()` `toggleView` branch · `pickNextImage()` adds an urgent sketch to the ready set before `pickImageFirst()` (floor 300 ms, wakes at the floor) and falls back to the 5 s tier when the budget is empty · flag cleared on the one send (success) or discard (pageEpoch mismatch · already-pushed key · final failed attempt) and on rebuild/stop · `applySpecForEpoch()` consumes `userActionRender` once to skip the 600 ms Fast text gate for that render only (text upgrade still precedes the image in `drainSdkQueue`). No extra view marker on the glasses (dirState badge 77–100 of 156 px; second line is live status). Tests: `app/tests/v093-tap-switch-latency.test.ts` (10; suite 66 files / 1,026 tests).

9s. **v0.9.4 Beta standalone launch guide + last-location fallback (절충안)** — `config.ts`: `LOCATION_FIRST_REQUEST_MS = 4000` · `LOCATION_RETRY_INTERVAL_MS = 3000` · `LOCATION_RETRY_REQUEST_MS = 3000` · `LOCATION_RETRY_TOTAL_MS = 15_000` · `LOCATION_RETRY_MAX_ATTEMPTS = 5` · `LAST_FIX_STALE_MS = 30_000` · `LAST_FIX_MAX_AGE_MS = 600_000` · `STALE_RETRY_INTERVAL_MS = 3000` · `STALE_RETRY_REQUEST_MS = 3000` · `STALE_PROBE_TIMEOUT_MS = 3000`. `glasses/location-guide.ts` (pure): `LOCATION_GUIDE_CARDS` (locating / permission / phoneFirst → message keys, hint key, card action) · `classifyLocationError()` (conservative permission keyword test over error text/code) · `isLastFixUsable()` · `isFixStale()` · `startRetryExhausted()`. `core/location/source.ts`: `lastError()` records the last `getAppLocation` rejection text (cleared on a new request / valid fix). `glasses/plugin.ts`: start state machine — `start()` first request fail → `beginLocationGuide({ errText })` → `showLocationGuide()` (`위치 잡는 중…` / `위치 권한이 꺼져 있어요` / `폰에서 앱을 한 번 열어 주세요` message cards, `locationGuide` + `guideEpoch` + `guideTimer`) → `runGuideAttempt()` every 3 s (push via `onLocation()` message branch also starts the list) · tap on a guide card = `restartLocationGuide()` (retry loop restart) · double-tap = existing exit confirm. Last-location fallback: `noteLocationFix()` arms `scheduleStaleWatch()` (30 s) → `onStaleWatch()` → `checkLocationStale()` silent probe → `enterStaleMode()` sets `lastLocationStale` (memory only) and starts `scheduleStaleRetry()` (3 s loop) → `listSpec()` renders `listBadge` (right of header) + 4 rows + `listStale` status (y 212, capture, `handleTap` → `manualStaleRetry()`); `buildDetailView()` prefixes the hint with `lastLocation 기준` (`opts.staleLastFix`) · new fix (push/retry) → `onLocation()` clears stale & re-renders (badge gone) · `handleResume()` without a fix → `onResumeWithoutFix()` enters fallback or guide · `staleExpired()` after 10 min → `폰에서 앱을 한 번 열어 주세요` card · `stop()` clears all guide/stale timers. `glasses/view.ts`: `buildMessageView` action union (`locating · permission · phoneFirst`), `buildLastLocationBadge()`, `buildLastLocationStatus()`, `LIST_STALE_STATUS_Y = 212`. Tests: `app/tests/v094-standalone-guide.test.ts` (24; suite 67 files / 1,050 tests).

9v. **v1.0.0 Beta integrated live-navigation patch** — 14 items, each rolled back by a `DEFAULT_FEATURE_FLAGS` flag: `adaptiveSketch` (sketch 3000 ms · 3 m · max wait 6000 ms) · `urgentSketch` (`URGENT_SKETCH_MIN_MS=1500` · `URGENT_SKETCH_BUDGET=41472` · `URGENT_SKETCH_BURST=20736`, `RenderScheduler.urgentSketchBudget`, triggers on ≥45° turn / imminent / off-route / reroute / destination change, congested BLE → 5 s fallback) · `unifiedScheduler` (`SharedImageBudget` 550 KB/min, latest-wins `pendingImages`, `journeyId` mismatch discarded) · `fastLocationFallback` (poll 1500 ms · push gap 2000 ms) · `autoHeadingFusion` (`headingDisplacement` default true) · `compassPrompt` (`glasses/compass-prompt.ts`: one-time card on Android `deviceorientationabsolute`, tap = accept, double-tap = skip, flag `tn.heading.v1.compassPromptShown`) · `unifiedNavView` (map default, direction card as tap fallback) · `adaptiveTurnDistance` (`nextTurnStepM` 10/5/2/1 m steps, `MANEUVER_IMMINENT_M=30`, `MANEUVER_HERE_MAX_ACC_M=25` + 2-fix consistency, `soonWord`/`hereWord`/`formatTurnDistance` 5 languages) · `freshnessUI` (`glasses/freshness.ts`, `lastFixAtMs` vs `lastBleSendOkAtMs`) · `autoRerouteDefault` (settings default ON when unset, `distanceGateM = max(35, 2×acc)`, `heading_hold`, `in_flight`, `daily_limit` 40/50) · `localRejoinHint` (`core/routing/rejoin.ts` segment projection, 8-way arrow, banner `경로 이탈 Nm · 복귀 방향으로 X`, 0 API calls) · `arrivalV2` (30 m near · 15 m entrance · 2-fix confirm / `confirm()` → arrived · poor accuracy stays `checking`) · `voiceHaptic` (`glasses/voice-haptic.ts`, default OFF) · `quickDestinationSwitch` (`core/navigation/quick-switch.ts` ranking, menu → confirmation → switch + straight guidance, 0 API calls). Version 1.0.0; banner font regenerated with arrows (165 glyphs).
9u. **v0.9.6 Beta passed-route 25 m tail** — wants only the last 25 m of the walked path behind the current position (real geography, not pixels). `config.ts`: `SKETCH_PASSED_TAIL_M = 25`. `core/roads.ts`: `trimPassedTail(points, maxM = SKETCH_PASSED_TAIL_M)` — walks the passed polyline backwards from the current point (last point = `state.snapped`), accumulates haversine metres (`haversineM`), pushes earlier vertices while the total stays ≤ 25 m, interpolates the cut point on the crossing segment so the tail is exactly 25 m, returns the points oldest → newest; a route ≤ 25 m keeps the start; zero length (just departed) → `[]`; `buildRouteSketchModel()` computes `passedPts = trimPassedTail([...pts.slice(0, seg + 1), opts.state.snapped], SKETCH_PASSED_TAIL_M)`. `route.ahead` (`[snapped, ...pts.slice(seg + 1)]`), the ahead halo/15 brightness/3 px + chevrons + next-turn ring and the passed style (brightness 7 · 2 px) are untouched; scale (spanM) and heading-up/north-up rotation do not change the metre tail. Tests `v096-passed-tail.test.ts` 16 → 68 files / 1,066 tests.

9t. **v0.9.5 Beta version-only release** — no code, logic or behaviour change from v0.9.4; `APP_VERSION` 0.9.5 · `app.json` / `package.json` / `package-lock.json` · pinned tests, CHANGELOG and docs updated. Republished so the Even Hub Change log is in plain-language wording.

9l. **v0.7.1 Beta map legibility (real road width · 2-pass casing · centre line · chevrons · `N` compass · Smart A markers)** — `glasses/sketch.ts`:
    `ROAD_WIDTH_M` (1:22 · 2:18 · 3:14 · 4:10 · 5:7 · 11–15 links: 6/5.5/5/4.5/4 m) ÷ `mPerPx = spanM / width` → `pxW` clamped 2–22 px,
    centre-aligned line passes; narrow→wide ordering, Pass 1 casing (major 8, general 6, links 5), Pass 2 surface carve
    (`innerW = pxW − 2.2 ≥ 1.2`, major 2, others 1, overwrite) and a 4 px/8 px dashed centre line at brightness 5 on majors
    with `pxW ≥ 10`. Route overlay: `passed` 7 · 2 px, `ahead` black 5 px halo + 15 · 3 px + black chevrons (spacing 27 px,
    first 18 px), next-turn black disc + 15 ring. Compass badge at `(266,22)` r=13 (disk, ring 9, north needle 15, tail 6,
    5×5 pixel `N` with black backing on the north rim) driven by `northDeg`. Self marker ▲ (heading-up) / ◎ (north-up) with
    1 px halo; `[WC]` 19×13 badge; 5-language 1-line legend (`mapLegendText`) on the notice/attribution line (≤ 572 px).
    Tests: `v071-regression` map block · `sketch-heading` (updated).

9m. **v0.8.0 Beta off-route semi-automatic reroute + opt-in automatic reroute guard** — `core/routing/tracker.ts`:
    `offRoute` enters from a trusted fix (accuracy ≤ 15 m) ≥ 30 m outside the route for 10 s (`ROUTE_OFFROUTE_ACC_MAX_M`,
    `ROUTE_DEVIATION_M/HOLD_MS`) and releases after `ROUTE_OFFROUTE_RELEASE_FIXES` (2) consecutive fixes ≤
    `ROUTE_OFFROUTE_RELEASE_M` (20 m); fixes while `paused` (motion stationary), indoor-fixed (accuracy > 50 m) or
    `locating` do not start a timer. The state reports `offRouteDistanceM` (global projection) and `nearestPoint`;
    `NavigationSnapshot` carries both (0 · null in straight mode). `core/routing/auto-reroute.ts` (`AutoRerouteGuard`) is a
    pure policy: enabled only when the phone toggle `tn.routing.v1.autoReroute` is ON and `routingAvailable()`, then
    ≥ 35 m · 10 s (`ROUTE_AUTO_OFFROUTE_M/HOLD_MS`) with a trusted fix · not paused/indoor/locating · `managerCooldown` and
    30 s since the last auto attempt (`ROUTE_AUTO_COOLDOWN_MS`) · max 3 per `tripEpoch` (`ROUTE_AUTO_MAX_PER_TRIP`) →
    `자동 재탐색 3회 완료 · 탭=재탐색`. `RoutingManager.requestRoute` takes `reason: 'auto'` with its own per-trip budget
    (`autoReroutesUsed()`), separate from the 3 manual reroutes. `glasses/sketch.ts`: `drawBannerBand()` fills y=0..23 with
    brightness 15 and draws **black 0-pixel glyphs** from `banner-font.generated.ts` (generated by
    `scripts/gen_banner_font.py`, 16 px Noto Sans CJK, 140 glyphs); `COMPASS_CY_BANNER = 38` moves the `N` badge below the
    band, `BANNER_MARKER_MIN_CY` clamps `[WC]` and self, and a brightness-15 dotted line connects self → `returnPoint`
    (`buildRouteSketchModel` from `state.nearestPoint`). `RenderScheduler` anchors include an optional `bannerText` token.
    `PluginDiag` adds `autoRerouteCount`, `manualRerouteCount`, `offRouteEvents`. Tests: `app/tests/v080-reroute.test.ts`
    (31 tests) · `phone-routing-settings.test.ts` (auto toggle) · updated hint expectations.

9n. **v0.8.1 Beta navigation-grade heading engine** — `core/heading/`: `circular-math.ts` (`shortestAngle` δ∈[-180,180) ·
    `circularLerp` θ'=wrap360(θ+α·δ) — replaces the sin/cos average that locked on an exact 180° reversal; `core/geo.ts`
    `smoothHeading` now uses the same shortest-angle step) · `adaptive-filter.ts` (τ 2.5 / 1.2 / 0.7 s by |δ|; α =
    clamp(1−exp(−Δt/τ), 0.10, 0.55); Δt 0.25–5.0 s) · `turn-detector.ts` (error ≥ 45° candidates, 2 consistent observations
    spread ≤ 20° within 5 s → snap α=1; |δ| ≥ 165° held on first observation; low-confidence ≥ 45° jumps rejected) ·
    `confidence.ts` (accuracy × motion/speed; unknown accuracy = 0.5) · `displacement.ts` (default OFF `headingDisplacement`:
    acc ≤ 15/20 m · Δt 0.8–8 s · speed ≥ 0.7 m/s · moved ≥ max(12, 2√(a₁²+a₂²)) · time-weighted regression 3–6 fixes · reset
    on ≥ 45° turn) · `state-machine.ts` (`holdTimeoutMs = clamp(2.2·median(Δt), 4, 7)` s · NORTH min hold 1.5 s · 15 s
    stationary release · RECOVERING needs 2 consistent trusted fixes ≤ 30°) · `engine.ts` (`HeadingEngine.update(fix, nowMs)`
    → immutable `HeadingUpdate`; `tick(nowMs)` applies time-only expiry). `glasses/plugin.ts`: `updateHeading` delegates to
    the engine (rollback flag `headingEngineV2=false` → `updateHeadingLegacy`), `currentHeading()` returns null in
    NORTH/RECOVERING, `NavigationSnapshot.headingMode/headingConfidence` added, direction guidance `방향 잡는 중` /
    `몇 걸음 걸어 보세요` (5 languages · 156/572 px) while NORTH/RECOVERING; `route-view.ts` `hereNow` clears the dial number
    inside 5 m and the dial label becomes `여기서` (5 languages · 132 px). `glasses/render-scheduler.ts`: `UrgentImageBudget`
    (capacity 32,000 B · refill 60,000 B/min · dial 9,504 B) · `dialUrgentDue` (min 1,000 ms) · `urgentDialReady` ·
    `markDialSent(now, urgent)` consumes the budget only when the urgent dial beats the 1,500 ms tier; sketch stays 5,000 ms unless a v0.9.3 view-switch urgent sketch (9r) is flagged.
    Tests: `app/tests/v081-heading.test.ts` (38).

9o. **v0.8.2 Beta stage-0 WebView sensor probe (diagnostic · default OFF)** — `companion/compass-probe.ts`: `readCompassProbeEnv()` (functional detection: `DeviceOrientationEvent` · `requestPermission` · `ondeviceorientationabsolute` · `isSecureContext` · `screen.orientation.angle`; never calls anything) · `summarizePlatform(ua)` (platform/WebView label only — raw UA never stored) · `createCompassProbe({ env?, durationMs = 10_000 })` controller: `run()` calls `requestPermission()` synchronously in the click gesture at most once per controller (sticky `denied`, 0 auto/re-requests), attaches `deviceorientationabsolute` + `deviceorientation` listeners only while measuring, collects samples (`t`, `src`, alpha/beta/gamma, absolute, webkitCompassHeading/Accuracy, screenAngle), removes listeners + timer on finish/cancel · `summarizeCompassProbe()` (sample count · mean Hz · median/p95/max gap · max consecutive missing · absolute ratio · accuracy min/max/median/last · ranges · first-event latency `firstEventMs` · event kind `webkitCompassHeading` > `deviceorientationabsolute` > `deviceorientation` > `none` · status `supported`/`unsupported`/`denied`/`insecure`) · `probeJson()` (≤ 24 downsampled samples). `phone-compass-probe.ts` `mountPhoneCompassProbe()` renders the `센서 프로브` card (5 languages · 44 px · aria-label) inside `phone-diag.ts` `statusBody`; `PhoneDiagOptions.compassProbe` injects a controller for tests. `FeatureFlags.compassFusionV1` default `false` — nothing feeds the probe into heading or navigation. Tests: `app/tests/compass-probe.test.ts` (28).

9p. **v0.9.0 Beta phone compass fusion — plan A (stopped & slow walking, phone in hand · opt-in default OFF)** — `companion/compass-sensor.ts` `createCompassSensor()`: one `deviceorientationabsolute` listener only (never `deviceorientation`), accepts `absolute === true` + finite `alpha` only, `heading = wrap360(360 − alpha + screenOrientationAngle)`, 12.5 Hz downsample (80 ms) + circular EMA α 0.6, `visibilitychange` hidden → listener removed at once / visible → re-attached, iOS → `ios-disabled`, insecure → `insecure`, no valid sample within 2 s → `unsupported` (terminal, 0 re-requests), counters `eventsReceived/Accepted/Rejected/Downsampled/listenerCount`; memory only. `core/heading/compass-fusion.ts` `CompassFusion`: hand-held pose gate (`screenVisible` + beta 8–82° · |gamma| ≤ 40° for 3 s; instant off on hidden or extreme tilt — silent GPS fallback), weights STOPPED w_cmp 0.80 / GPS 0.00 · SLOW (0.3–0.7 m/s) w_cmp 0.65 / GPS 0.25 (circular weighted mean only when R ≥ 0.65; else dominant source) · fast walk w_cmp 0, freshness factor (1 until 0.5 s → 0 at 2 s), divergence `|gps − compass| > 45°` ×3 → `w_cmp = 0` + 20 s cooldown + `calibrationHintAt()` (phone screen only). `core/heading/engine.ts` `updateCompass()` / `endCompass()`: compass observations bump a separate `headingRevision` (location `fixSeq` unchanged), source `compass`/`fused`, stationary 15 s NORTH release deferred only while valid (2 s validity per observation), compass filter τ 0.35/0.28/0.20 s + existing 2-observation turn snap; `compassActiveAt()`. `core/heading/compass-settings.ts` `CompassSettingsStore` (key `tn.heading.v1.compassEnabled`, default OFF, on/off choice only). `phone-heading-settings.ts` `mountPhoneHeadingSettings()` (phone `방향` section: `나침반 방향 사용` toggle · 5-language texts · 44 px · aria · figure-8 hint only while cooldown active · `GPS 방향만으로 계속 동작해요` when unavailable) mounted in `phone-diag.ts` between routing settings and feedback (`refreshHeading()`). `glasses/plugin.ts`: `setCompassEnabled()` · `onCompassSample()` (≤ 4 Hz evaluation) · `onCompassSensorState()` · `setCompassSensorStats()` · `compassUiStatus()` · `evaluateCompass()` (feeds `HeadingEngine.updateCompass`, `heading: null` for the GNSS path only while fusion controls heading — raw `loc.heading` untouched) · `dirBasis = 폰 나침반` when compass-only and active · diag compass counters (`compassEnabled` … `compassHeadingRevision`). `main.ts` wires the toggle gesture → sensor start/stop (no permission prompt) and restores a saved opt-in on boot. `FeatureFlags.compassFusionV1` default `true`; user toggle default OFF. Tests: `app/tests/v090-compass-fusion.test.ts` (53).

9q. **v0.9.1 Beta z14 detail sketch + MoveInteractionModel** — `glasses/move-interaction.ts` `resolveMoveInteraction()` → `MoveInteractionModel { pageEpoch, interactionEpoch, mode, tapAction, doubleTapAction:'back', hintKey, bannerKey, viewMode, menuActions, rerouteViaMenuOnly }` (states straight-key/no-key/requesting/fallback · route/route-rerouting/route-arrived); route walking `tapAction: 'toggleView'` regardless of off-route/limit (single source for hint/banner/menu/tap; `ROUTE_MENU_ENTRIES` back → reroute → detail → refresh; `refreshMove` 0 routing API calls); `glasses/direction-view.ts` 288×144 direction card (big arrow + next-turn distance); `data/ofm-detail.ts` selective z14 parse + `mergeOfmDetailTiles` + `DetailByteBudget`; `loader.loadDetailSketchAround` (z14 · ≤4 tiles · concurrency 2 · `ofm-detail` cache layer 6 MiB · 8 MiB memo · null on failure); `core/roads.ts` `buildDetailGeometry()` (screen area ≥9 px² · 120 buildings / 8,000 vertices · minor 240 lines/6,000 vertices); `glasses/sketch.ts` `drawDetailLayer` · `adaptiveScaleBar` (25/50/100 m, 24–64 px, bottom-left) · `drawMapLabel` (12 px bitmap label font, max 1, upright, overlap-avoiding); `MAP_POLICY` in `config.ts`; plugin `requestDetail` runs in parallel with the base supply (Korea `roads/kr` first, detail composites later; failure → base kept); flags `detailSketchV1` · `ofmDetailKoreaV1`; tests `v091-detail-map.test.ts` (34; suite 64 files / 975 tests).
9j. **v0.6.5 hotfix (live distance while moving)** — `glasses/plugin.ts`: `liveDistanceBucket()` (100 m below: 2 m, from 100 m:
    5 m) replaces the 10 m buckets in `routeRenderKey()` (`turnBucket`, `remainBucket`). Straight mode compares the displayed
    distance bucket + arrival state against `lastRenderedLoc` (`straightLiveChanged`) and re-renders texts and the dial on every
    bucket change; `lastHeavyLoc` + the existing 8 m / heading threshold keep road-line refetch and sketch rebuild
    (`prepareMoveDerived` → `prepareSketchIfNeeded`, `centerKey` grid) unchanged. `startAppLocationUpdates` uses
    `{ intervalMs: 1000, distanceFilter: 2 }` (`LOCATION_UPDATE_INTERVAL_MS`, `LOCATION_DISTANCE_FILTER_M`) in `start()`,
    `handleResume()` and `companion/location.ts`. `startMoveLocationPoll` / `pollMoveLocation` run a 2 s interval while
    `view === 'move'`; when no fix arrived for 2 s (`lastLocationFixAt`, set in `noteLocationFix`) and no poll is in flight
    (`movePollInFlight`), it calls `getAppLocation({ timeoutMs: 2000 })` once and passes the fix to `queueLocation`; it stops in
    `goBack()`, `stop()`, `showMessage`, `openDetail`, list switch and when a tick sees a non-move view. `openMove()` and
    `requestWalkingRoute('reroute')` call `refreshLocationFromBridge()` (2 s timeout, falls back to the current location).
    `PluginDiag` adds `locationPolls` and `lastLocationFixAt`. Regression tests: `app/tests/v065-regression.test.ts`.

9c. **Loading screen 1안 (v0.5.3)** — 1 image container `loadingArt` (96×110 4-bit pin + restroom pictogram + ripples, x=240, y=12;
    `loading-art.ts`, 5,280 B) + 5 centred text containers: app name (y=122 tc4) · loading dots (y=154 tc3, capture — `● ○ ○` →
    `○ ● ○` → `○ ○ ●` every 600 ms via `textContainerUpgrade`) · v0.5.2 notice 2 lines (y=186/213 tc3) · hint (y=252 tc1). Every text
    container uses `x = floor((576 − textW) / 2)`, width = textW + 8 (measured width).
10. **Hand gestures (gesture contract v1, v0.5.1; tap label `경로 탐색` / `Find route` / `ルート検索` since v0.5.2)** — tap = the screen's single primary forward action (open detail · start
    moving · direct: key notice / follow route · route: reroute · message: retry / expand); double-tap = one step back
    (detail → list, move → detail, cancelling a pending route request); **only root screens (list · loading · message) call
    `shutDownPageContainer(1)`** (system exit confirmation, guarded by `exitPending`). Tap-then-hold opens the OS context menu
    (`menuObject`, declared per screen in `gesture-menu.ts`; attached to every create/rebuild payload). Standalone long-press
    9·10 is recorded only; `FOREGROUND_EXIT (5)` is never treated as exit/reset. Every screen has one bottom hint line
    (y=252, h=27, tc 1).
11. **Worldwide (v0.5.0)** — search runs at any coordinate through the global spatial index. Outside Korea only the ODbL layer is
    loaded; the road sketch is a dot sketch (`No road sketch · straight guide`), ORS walking routes work worldwide and TMAP
    (Korea only) shows `TMAP Korea only` without an API call. Hong Kong/Macau facilities are in the `cn` region packs.

## 5. Glasses text and sketch budget

- **Measured width (v0.3.0)** — G2 advance widths from the `@evenrealities/pretext` 0.1.4 table: Korean 18/20 px, Latin
  uppercase 14 px, lowercase/digits 12 px, block/box glyphs 20 px, line height 27 px, with 8–16 px safety margins
  (`metrics.ts`: `textWidthPx`, `wrapTextPx`, `fitLinePx`, `fitTextPx`). The v0.2.x 26-unit forced wrap (~13 Korean
  characters ≈ 40 % of the real width) is only the rollback path (`measuredTextLayout: false`).
- 999 UTF-8 bytes cap for text containers; emoji are stripped by `text-guard.ts`. Unsupported symbols (`⏱ ⌖ ░ ▓ —`) are
  banned in all three dictionaries (tested).
- Sketch: 288×144, 4-bit grayscale, 2 pixels per byte (20,736 bytes); dial 132×144 → 9,504 bytes; loading art 96×110 → 5,280 bytes (v0.5.3). Image sends are
  serialised (one in flight), latest 1 pending per container, minimum 1 s between updates of the same container.
- Heading: circular EMA (α 0.3), 16-direction arrow hysteresis 5°, minimum sketch rotation 15°, recovery after 2 valid
  fixes; stale (> 30 s) or missing heading → north-up + absolute 8-point bearing (never frozen).
- Brightness hierarchy: `textColor` 4 / 3 / 2 / 1 on separate text containers (direction word, state, basis, name, info,
  hint); borders 1 px (colour 8 list · 9 detail card / message card).
- Labels: list rows like `120m · Open · Free`, `250m · Open · Wheelchair`, `400m · Hours unknown`,
  `600m · Closed · opens 09:00`; move words `Ahead` / `Ahead right` / `Right` / `Behind right` / `Behind` / `Behind left` /
  `Left` / `Ahead left` (ko/en/ja).

## 6. Localization

- `app.json` `supported_languages`: `en, ko, ja` (the three complete dictionaries).
- The phone's system language selects the language; unsupported scripts fall back to English.
- Numbers, tags and status words are formatted in `core/` as functions so the same strings drive tests.

## 7. Privacy

- No account, login, analytics or tracking SDK.
- Location and heading are used in memory only; nothing is written to disk.
- Packs live in IndexedDB (20 MB LRU cap). v0.4.0 stores only optional BYOK routing settings (provider, user key, consent flag, daily `{date,count}` counter) in the Even Hub host local storage (`tn.routing.v1.*`); no other settings are stored. All route API calls go directly from the phone to the provider chosen by the user (no developer server).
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
| Live road sketch (v0.5.2) + z14 detail (v0.9.1) | OpenFreeMap z13 road tiles (overseas; Korea fallback) + z14 detail tiles (anywhere incl. Korea) — same origin, ON/OFF toggle, separate 6 MiB `ofm-detail` layer cap (v0.9.2) | Free, no API key, no account |
| Phone map | OpenFreeMap (single origin) — web companion build only | Free, no API key, no account |
| Backend | none | Static files only — no server, database or scheduled job |
| Data updates | local / scheduled pipeline run | Overpass API and official Korean open-data portals are free |

9w. **v1.1.0 Beta — pocket navigation + speed-adaptive guidance engine** — P0 (default ON) and P1 (default OFF) behind `DEFAULT_FEATURE_FLAGS`: `pocketModeV1` (`companion/pocket-mode.ts` `PocketSession` + `createDomPocketOverlay`: OLED `#000000` overlay, `#2a2a2a` dim text, 1.2 s hold to unlock, `폰 화면을 켜 두세요` once, manual exit/re-enter, ±2 px burn-in shift) · `wakeLockV1` (`companion/wake-lock.ts` `ScreenWakeLockManager`: feature-detected `navigator.wakeLock.request('screen')`, `unsupported`/`denied`/`error` fallbacks, release on stop, reacquire on visible) · `pocketHiddenPolicyV1` (`compass-sensor.ts` `holdOnHidden` + `hiddenGraceMs` 1.5 s; `main.ts` visibility policy; `plugin.noteHidden/noteBackgroundRisk/noteRecovering`; `source.noteHidden/noteVisible` resume guard; `BACKGROUND_RISK` → `화면이 꺼져 안내 지연` · `RECOVERING` → `위치 다시 맞추는 중` until a fresh accepted fix) · `locationFreshnessV1` (`glasses/freshness.ts` `freshnessThresholds/freshnessLevel`: WALK 3/5/10 s · FAST 2/3.5/7 s · RUN 1/2/5 s) · `speedProfileV1` (`core/navigation/speed-profile.ts` `SPEED_PROFILES` WALK 1.3 / FAST 1.7–2.5 / RUN 2.5–4.0 m/s · `SpeedProfileTracker` hysteresis + low-confidence hold + STOP · `SpeedSampler` rejects only > 12 m/s) · `ttcManeuverV1` (`NavigationEngine` `ttcManeuver` → `speedProfile/ttcSec/ttcStage`; `TtcStageLatch` keyed by `routeRevision:nextStepIndex:maneuver`; thresholds 12/5/2 · 14/6/2.5 · 15/6/3 s; `prepareWord` 5 languages; `여기서` still gated by ≤ 5 m + accuracy ≤ 25 m + 2-fix) · `blePriorityV1` (`rendered-scheduler.ts` `LatestWinsQueue` priority critical > turn > dial > other > sketch · `noteTurnImminent` suppresses the 20,736 B sketch when TTC ≤ 3 s · `setCriticalStatus` 5 s window) · `runUiV1` (`glasses/view.ts` `buildAdaptiveMoveUi`: FAST arrow-forward, RUN large arrow + `남은 N초` + distance + status line, 5 languages). P1 hooks (default OFF): `adaptiveEmaV1` in `LocationEstimator`, `positionPredictionV1` `predictDisplayPosition` (display-only — never arrival/off-route/turn completion), `speedHeadingFusionV1` `speedHeadingWeights` + `circularWeightedMean`, `sketchLookAheadV1` `lookAheadOffsetM`, `sketchPreRenderV1` `shouldPreRenderSketch`. Honest limits: physical screen-off continuous guidance is not guaranteed in WebView; GPS heading is direction of travel, not gaze; running support adapts to speed. Version 1.1.0.
9x. **v1.1.1 Beta hotfix — compass auto-OFF fix** — `companion/compass-sensor.ts`: state union adds `starting` (listener attached, waiting for the first valid sample) and `stale` (transient no-sample — retryable); `active` only after the first accepted sample; `COMPASS_START_TIMEOUT_MS` (2,000 ms) timeout → `stale` + bounded retry with `COMPASS_RETRY_BACKOFF_MS` (2,000 → 5,000 ms) and `COMPASS_MAX_AUTO_RETRIES` (2 · 3 attempts ≈ 13 s), budget reset only on an accepted sample or `stop()`/explicit ON, no retries while hidden, `runId` generation token for stale timers, `paused → visible` re-arms validation (H8), terminal latch (`unsupported`/`denied`/`insecure`/`ios-disabled`) cleared only by `stop()`; `shouldAutoDisableCompass(state)` true only for terminal. `main.ts`: `applyCompassTerminal()` is the single `compassSettings.setEnabled(false)` site (terminal only); explicit ON does `sensor.stop()` then `sensor.start()`; `onState` never wipes opt-in on `stale`/`starting`/`paused`. `glasses/plugin.ts`: `compassUiStatus()` returns retryCount/maxRetries/stats; diag adds `compassRetryCount`/`compassMaxRetries`/`compassTerminalReason`. `phone-heading-settings.ts`: honest 1-line status (`headingStatusLine`) + 1-line diagnostic counter (`headingDiagLine`: received · accepted · rejected · listening) in 5 languages. Version 1.1.1.
9y. **v1.1.2 Beta — E-70 camera anchor hybrid + phone `self` fix** — `core/roads.ts` `buildRouteSketchModel({ anchorYRatio, legacyMidpointCenter })`: midpoint centering removed, self-anchored projection with self as the rotation pivot (anchor at `(width/2, height·anchorYRatio)`, default 0.5; 0.7 → (144, 100.8)) so self stays fixed across headings; `routeSketchAnchorSpan(d, r, hasBanner)` = `288·d/(144·r−12)` rounded up to 50 m within 150–600 m (3.24·d at 0.7 → 185 m · 4.25·d with banner → 141 m), no forced edge clamp beyond; straight-line `buildSketchModel` untouched. `core/navigation/route-camera-anchor.ts` `RouteCameraAnchor` + `routeCameraAnchorRatioForStage`: state machine behind flag `routeCameraAnchorV1` (default true, not combined with `sketchLookAheadV1`) — first frame 0.5 · forward 0.7 only after reliable movement ≥2 s + displacement ≥3 m + speed ≥0.6 m/s · one step per successfully transmitted sketch frame (0.5 → 0.6 → 0.7, 14.4 px/frame; suppressed/deferred frames never advance) · short stop ≤0.3 m/s keeps 0.7 · ≥15 s stop or arrival → center · nextStepIndex/reroute keep the anchor · low-GPS freeze · `reset()` on session start/end. `glasses/render-scheduler.ts`: `SketchAnchor.cameraStage` in `needsReanchor` and `buildSketchKey` (stage > 0 appends `c1`/`c2`), `roadCovers` reuses wider-span road data for narrower views. `glasses/plugin.ts`: `updateRouteCameraAnchor` (existing SpeedSampler/quality signals), `onCameraAnchorStepped` after a successful sketch send (no new timers, no extra BLE, no new text), anchor resets on openMove/endTrip/quick switch/initial route, kept on reroute. `companion/map.ts` + `companion/companion.ts`: `center` vs `self` separated, initial open centers on self, `.tn-self-marker` MapLibre marker, `fitRoute()` → `fitBounds(self, target)` from the 5-language `전체 보기 / Fit route` button (no auto fitBounds), fallback `buildSketchModel({ center, self, target })` bug fixed, i18n `fitRoute` in ko/en/ja/zh-Hans/zh-Hant, `.tn-self-marker` / `.tn-fit-route` CSS. Tests `v112-camera-anchor.test.ts` 28 · `v112-plugin.test.ts` 4 · `v112-phone-map.test.ts` 6 (76 files / 1,269).
9z. **v1.1.3 Beta — v1.1.2 usability-audit P1 fixes (F-01~F-08)** — F-01 `companion/pocket-mode.ts`: `PocketView.reenter`/`reenterLabel` (`navigating && phase === "off"` only), `createDomPocketOverlay` fixed bottom bar `#tn-pocket-reenter-bar` with 48 px `#tn-pocket-reenter-btn` (i18n `pocketReenter` in ko/en/ja/zh-Hans/zh-Hant), `onReenter → pocketSession.reenter()` wired in main.ts (reuses destination/route/anchor). F-02 `core/heading/compass-settings.ts`: local 1-bit flag `tn.heading.v1.recoveryNoticeDone` (`recoveryNoticeDone`, `dismissRecoveryNotice()`, set by `setEnabled(true)`) · `phone-heading-settings.ts` dismissible 5-language notice shown only when off + not yet done (never auto-enables) · main.ts `onDismissNotice`. F-03 `core/roads.ts` `detailFetchBbox` + `detailCoverageCovers` (geographic containment of the view bbox in the fetched detail coverage instead of `detailCoverage.spanM === span`) · plugin `detailCoversSpan` used by `detailFor`/`detailCoveredAt` — z14 detail reused across anchor 0.5→0.6→0.7 and banner span changes, reload only when outside or >1.5× wider. F-04 `glasses/sketch.ts` `turnSafeViewport` + `computeTurnIndicator` + `drawTurnEdgeIndicator`: off-screen next-turn drawn as a hollow edge chevron inside the safe viewport (banner top inset `BANNER_H + 8`), model `route.nextTurn` left unclipped. F-05 `core/navigation/route-camera-anchor.ts`: `maxFixGapMs` 5000 (gap dt never added to timers), `breakContinuity()` called from plugin `noteHidden` + `handleResume`, `stopNoiseMs` 2500 / `stopNoiseM` 4 (a single speed jitter fix or `speed=null` no longer resets the stationary timer). F-06 `companion/map.ts` `addTargetMarker` (`.tn-target-marker` WC badge, skips the duplicate ordinary pin) · `companion/companion.ts` `.tn-map-wrap` with map-pinned `.tn-fit-route` (min-height 44 px) · self marker double high-contrast ring · i18n `fitRoute` → 내 위치와 목적지 보기 / Show both / 現在地と目的地を見る / 查看当前位置与目的地 / 查看目前位置與目的地. F-07 `companion/compass-sensor.ts`: Permissions API (`accelerometer`/`gyroscope`/`magnetometer` state `denied`) → immediate terminal `denied`, listener `SecurityError`/`NotAllowedError` → `denied`, explicit `requestPermission()` mapping denied result/rejection → terminal `denied` (zero retries, no automatic permission request; main.ts calls it only inside the explicit ON toggle). F-08 plugin `updateSketchForSnapshot` keeps cached road lines while a wider-span road fetch is in flight (stale-while-revalidate; dots only when there are truly no cached lines). Tests `v113-p1-ux.test.ts` 38 (77 files / 1,308) + updated v090/v111/v112 assertions for the changed contracts. Version 1.1.3.
9aa. **v1.2.0 Beta — G2 FlowDepth Adaptive (F2, k=0.40)** — `glasses/flow-depth.ts` `renderFlowDepthFrame` / `flowDepthRawBytes` (F2 · E · ORIGINAL, pixel/size validation, automatic fallback) + `glasses/flow-depth-tilt.ts` (`TiltCanvas` k=0.40 · s0=1.10 · ty=12 · yBot=132, map-space clipping, roads/minor/passed tilt raster) + `core/navigation/flow-depth-mode.ts` (`FlowDepthModeMachine` OVERVIEW/WALK/PRECISION/RUN/FALLBACK, hysteresis, 3 s minimum dwell, RUN·PRECISION immediate, `alleyDensityPer100m`, `flowDepthRendererKind`, `resolveFlowDepthMode`) + `core/flow-depth-settings.ts` / `phone-flow-depth-settings.ts` (phone toggle 입체 지도(2.5D), default ON, 5 languages) + `config.ts` flags `flowDepthAdaptive` · `perspectiveProjection` · `verticalWCBeacon` · `selectiveExtrusion` · `automaticModeSwitch` and `FLOW_DEPTH_*` constants. Vertical [WC] beacon pin (pole 6–18 px, topY ≥ 6, ground-badge fallback), tapered ribbon 5→3 px, ≤3 protected blocks with 0 px occlusion, 25/50 m ticks; E flat + pin in PRECISION; RUN and flag-OFF are byte-identical to v1.1.3 `renderSketchGray4`; off-route banner uses E. Plugin `updateFlowDepthMode` runs per fix; the mode token is part of the sketch image key so the next scheduled frame draws the new mode (0 extra BLE frames). Tests `v120-flow-depth.test.ts` 42 + `v120-plugin.test.ts` 4 (79 files / 1,354). Version 1.2.0. `build/toilet-nav-v1.2.0.ehpk` 232,577 bytes, sha256 `9997d414d81612eb40a8c8228ce94ef758c1a44ad40463a2ac379354253206a5`.
9ab. **v1.3.0 Beta — P0 5-item structural fixes (4-person meeting 2027-01-02)** — `core/routing/auto-reroute.ts` `AutoRerouteGuard({ v2 })` (20 m · 5 s, max(20 m, 1.5×acc), 40 m obvious immediate, headingHold split, 10 s cooldown + 10→20→40→60 s backoff, 60 s/3 · 10 min/6 sliding budget + 15 m/±45° dedupe, daily auto 200 + reserve 50, 429 quota until next 00:00 KST, `noteOutcome`) · `RoutingManager.applyRerouteV2Policy` (no per-trip auto cap, 10 s min interval, daily hard cap 800) · `core/routing/tracker.ts` v2 (±100 m expanded window, global re-projection once off-route, 20 s projection freeze, receding 15 m early rule, 40 m 2-fix obvious) · `core/location/estimator.ts` soft-hold (poor 2-fix EMA α 0.35, >50 m hold consistent-fix EMA α 0.15) · `core/routing/rejoin.ts` `computeLocalDetourHint` (cached road-line aligned local detour, API 0) · `core/navigation/stable-zoom.ts` `StableZoomController` + `core/roads.ts` `routeSketchAnchorSpanV2` / `routeSketchAnchorSpanRawV2` / `routeOverviewSpanM` (fixed top 12 px, auto cap 400 m, 50 m steps, ±20% hysteresis, 5 s dwell, one step, stop hold, 3 s mode debounce, manual overview 600 m+) · `glasses/render-scheduler.ts` `continuousSketch` flag (OFF_ROUTE not suppressed, `sketchHeartbeatDue` 2 s) · `glasses/flow-depth.ts` `renderMinimalFrame` / `isBlankPixels` (no blank frame) · `glasses/plugin.ts` `nextSketchRaw` (last valid frame + `지도 일시 지연 · N초` + diagnostics), `routeFallbackStage` 1–4, `setRouteOverview`. Rollback flags `rerouteV2` · `positionTrackingV2` · `estimatorSoftHold` · `stableZoomV2` · `continuousSketchV2` (default ON). Tests `v130-p0-stability.test.ts` (38) + `v130-plugin.test.ts` (11) → 81 files / 1,403 tests.
9ac. **v1.3.1 Beta — off-route banner fix + bolder banner glyphs** — `scripts/gen_banner_font.py`: `THRESHOLD` 130 → 110 and horizontal 1 px fake-bold (`r[x] == '1'` → `r2[x+1] = '1'`, advance `w` kept) → `glasses/banner-font.generated.ts` regenerated (165 glyphs, height 20 px; paint pixels 6,934 → 10,690, widths unchanged); `glasses/flow-depth.ts` `renderE`: banner-active self marker drawn at `max(self.y, BANNER_MARKER_MIN_CY)` and `drawBannerBand(px, FD_W, FD_H, bannerText)` re-called last after `drawWcPinFinal` so the top band y=0..23 always equals the pure banner output (ribbon, turn ring, scale bar, label, compass, self, [WC] pin never cover it). Tests: `v131-banner-fix.test.ts` 9 → 82 files / 1,412 tests.
9ad. **v1.3.2 Beta — G2 map flicker reduction P0 (4-person meeting 2027-01-02 18:05)** — master flag `sketchStabilityV2` + 6 per-item rollback flags (all default ON; OFF → v1.3.1 behaviour for that item). v1.3.2 Beta — G2 지도 깜빡임 완화 P0 5종(2027-01-02 18:05 정식 4인 회의): ① `fixedDialLayout` — dialLabel x/w 를 5개 국어 최대 실측 폭 기준 고정(도착 '' 포함) → 문구 변화('회전까지'↔'여기서'↔'')로 layoutSignature 가 바뀌지 않아 rebuildPageContainer 0회 ② `heartbeatDecoupled`·`urgentBudgetReserved` — 하트비트 2,000→4,000ms·조건부·별도 heartbeatSketchBudget(긴급 토큰버킷과 완전 분리 — 하트비트 긴급 토큰 소비 0회) ③ `flowDepthHysteresis` — FLOW_DEPTH_MIN_DWELL_MS 3,000→8,000 비대칭(PRECISION 진입 즉시 · 해제는 기존 조건 + 8초) + 이탈 배너 해제 뒤 정상 상태 연속 5초 유예(배너 중 E 강제) ④ `bannerHysteresis` — 배너 거리 5m/10m 양자화 유지 + 경계 2m/3m 히스테리시스 · 8방향 복귀 화살표 ±30°·1초(60°↑ 즉시) ⑤ `adaptiveSketchInterval` — 정지 생략 · 저속/정지 후 5,000ms · 도보 4,000ms · 빠른 걸음(≥1.9 m/s)/TTC ≤5초 3,000ms + 위치 재기준 3m→5m + 출발 감지 첫 프레임 즉시. 마스터 `sketchStabilityV2` + 개별 롤백 플래그 6종 기본 ON(항목 OFF → 그 항목만 v1.3.1).
9ae. **v1.3.3 Beta — Pocket Mode readability** — `config.ts` `POCKET_BG_HEX` stays `#000000` (OLED pure black, display power kept); `POCKET_DIM_TEXT_HEX` `#2a2a2a` → `#8a8a8a` (~6:1 contrast on black, no pure-white glare). `companion/pocket-mode.ts` `createDomPocketOverlay`: banner text `#3a3a3a` → `#c0c0c0` (~11.5:1) · buttons keep `background:#000`, border `#2a2a2a` → `#666666` (~3.7:1), text `#3a3a3a` → `#b8b8b8` (~10.6:1) — constants `POCKET_BANNER_TEXT_HEX`, `POCKET_BUTTON_BORDER_HEX`, `POCKET_BUTTON_TEXT_HEX`. No new flag, permission, SDK, host, storage or network call. Tests: `v133-pocket-contrast.test.ts` 6 + `v110-pocket-speed.test.ts` pin updated → 84 files / 1,446 tests; package `build/toilet-nav-v1.3.3.ehpk` 240,086 bytes sha256 `33085c75dfdbb5e965e4e5a62381ade58299f2eacabf9187b2c5c85815574bb2`.
9ag. **v1.4.1 Beta — 통합 안정성 패치(4인 버그 감사 2027-01-02 확정 P0+P1+P2)** — master `inputReliabilityV3` + 15 per-item rollback flags (all default ON; OFF → v1.4.0 for that item; permanent-lock safety and facility-ID verification stay on even OFF). `config.ts`: `EXIT_REQUEST_TIMEOUT_MS` 4,000 · `EXIT_DIALOG_WATCHDOG_MS` 10,000 · `EXIT_SAFETY_WATCHDOG_MS` 12,000 · `ACTION_LOCK_MS` 250 · `INPUT_QUEUE_TTL_MS` 200 · `DOUBLE_TAP_GUARD_MS` 350 · `MAP_PREPARE_TEXT_AFTER_MS` 1,500 · `MAP_PREPARE_LIMIT_MS` 5,000 · `ROAD_FAILURE_TTL_MS` 20,000 · `LEGACY_KO_LABEL_GLYPHS`. `plugin.ts`: K2 exit state machine (`exitGeneration`, request timer vs dialog watchdog, 4=exit_dialog · 5=exit_cancel/FOREGROUND_EXIT release · 7=exit_confirm separate, late events ignored, `releaseExit` → re-render + `kickDrain`); K3 `CommittedScreen {screenId, pageEpoch, kind, spec, entries}` + `commitAppliedScreen`/`clearAppliedScreen` (rebuild success commits even when epoch changed) + `openDetailByFacilityId` (index → facility ID validated); B8 `transitionInFlight` around goBack/openDetail/openMove/performQuickSwitch; K4 `gesturePolicyV3` (`cancelRootToRecoverable`, explicit `exit` menu action, v3 hint keys `hintListV3`/`hintLoadingV3`/`*SubV3`); B1/C10 `lockFor` (token `lockSeq`, no-op under `lockQueueV1`) · `lockAction`/`actionLocked` · `queueInput`/`flushQueuedInput` (max 1, screen-epoch + TTL); B2 `tapGuardUntil`; B4/B9 `lastValidSketchMeta` (tripEpoch · facilityId · pageEpoch · frameGen · sizeKey) · `invalidateSketchFrameCache` · `sketchFrameCacheReusable` · scoped `preparingSketchImageKey` · trip validation of road/detail responses · QuickSwitch cancels road/detail fetches + clears detail state; B3/C11 `flowDepthPreparingBase`/`mapReadinessPhase` (`immediate`/`preparing`/`noRoad`) · `armInitWatchdogs`/`resetMapReadiness` · `roadFailure` + `roadFailureExpired`; B5 `lastSentRendererKind`/`lastSentRendererPageEpoch` + `ImageTask.rendererKind`; B6 `sketchDepartureReanchor`; diag `mapReadiness`, `labelFallbackUnsupported/Alt/Last`. `glasses/sketch.ts`: `setLabelPolicy`/`labelTextSupported`/`labelMissingChar` (NFC, legacy-14 rollback) · `labelFallbackStats`/`resetLabelFallbackStats`. `scripts/gen_label_font.py`: Busan/nationwide station·place·road Hangul subset → `label-font.generated.ts` 109 → 1,314 glyphs (Hangul 14 → 1,219, +1,205) stored as hex-packed `PACKED` and decoded to `rows` at load (compressed file ~17 KB gzip vs 2.4 KB). `glasses/render-scheduler.ts` B10 `ttcSec > 0`. `glasses/gesture-menu.ts` `exit` action (`menuExit`) on root states when `exitItem`. `i18n` 5 languages: `mapNoRoad`, `menuExit`, `hintListV3`, `hintLoadingV3`, `noNearbySubV3`, `noNearbyAllSubV3`, `locationUnavailableSubV3`, `loadErrorSubV3`. Tests: new `v141-reliability-pack.test.ts` 38 (legacy contract tests pin `inputReliabilityV3: false`) → 86 files / 1,514 tests ×2 · tsc 0 · build:web OK · Python 62/62 · layer separation 0 · audit 0 · package `build/toilet-nav-v1.4.1.ehpk` 260,585 bytes (+18,887 B / +7.8% vs v1.4.0 241,698 B) sha256 `9ca22f7611d2bd6fe5d0d95f9113c15f6392262499e0822258be7173fca554df`.
9af. **v1.4.0 Beta — FlowDepth Adaptive 2.0 (candidate A)** — master `flowDepthV2` + per-item rollback flags `flowDepthTiltV2` · `flowDepthBlockV2` · `flowDepthPrecisionEntryV2` · `flowDepthInitialReadyV2` · `flowDepthModeBadgeV2` (default ON; master OFF → v1.3.3 for everything). `config.ts`: `FLOW_DEPTH_TILT` k=0.50 · ty=8 · s0=1.10 · yBot=132 (+ `LEGACY_FLOW_DEPTH_TILT` k=0.40 · ty=12), `FLOW_DEPTH_BLOCK_TOP_MIN_V` 0.80 (+ legacy 0.85), `FLOW_DEPTH_PRECISION_TURN_M` 20 / release 30, `FLOW_DEPTH_PRECISION_TTC_SEC` 8, `FLOW_DEPTH_ALLEY_DENSITY_ENTER` 12 / exit 9 / hold 3,000 ms, `FLOW_DEPTH_FAST_ENTER_HOLD_MS` 2,000; `FLOW_DEPTH_MIN_DWELL_MS` 8,000 and `FLOW_DEPTH_BANNER_RELEASE_GRACE_MS` 5,000 unchanged; `flowDepth-mode.ts` `FlowDepthModeMachine({ flowDepthV2 })` takes `ttcSec` (reliable speed only) and gates alley/fast entries by hold timers; `flow-depth.ts` `renderF2({ tilt, topMinV })`, `effectiveFlowDepthRendererKind()` and flag-driven params in `renderFlowDepthFrame`; `plugin.ts` `flowDepthMapPreparing()` INITIALIZING state (no blank dots frame; last valid frame or `지도 준비 중…` line; dial/texts still immediate; next frame F2, E first for safety), `flowDepthBadgeText()`/`appendModeBadge()` short `2.5D`/`평면` badge appended to the existing bodyInfo legend line (fixed geometry, 0 rebuilds, 0 extra image frames), `flowDepthFlags()` carries all v2 flags, snapshot/diag `flowDepthMapState`/`flowDepthBadge`/`flowDepthV2`; `phone-flow-depth-settings.ts` toggle renamed `적응형 입체 지도` (5 languages, + `PHONE_FLOW_DEPTH_TEXT_V133`). Walk 250 m scene: blocks 3/3 · occlusion 0 px · ribbon far min 3 px; night 150 m scene ty=8 F2: [WC] pin topY=6 (safety clamp, fallback=false, no clipping) · blocks 3/3 · occlusion 0 px. Tests: new `v140-flow-depth-v2.test.ts` 30 (+ updated pins in v120/v132/plugin/routing-plugin/v071/roads-async) → 85 files / 1,476 tests; package `build/toilet-nav-v1.4.0.ehpk` 241,698 bytes sha256 `e4bfb620afde6667d70bb64812e3604cc0ca0c1fc45ecd3b27125ad924edc651`.

9ah. **v1.4.2 Beta — rebuild 실패 복구·목록 안정화·진단 확장(4인 회의 2027-01-02 합의안)** — masters `rebuildRecoveryV1`(스냅샷 분리 보존·입력 정합성) · `listStabilityV1`(목록) · `diagCountersV1`(진단) + sub-flags `renderBackoffV1` · `renderWatchdogV1` · `staleLayoutStableV1` (all default ON; OFF → v1.4.1 policy for that item · safety invariants stay on even OFF: strict boolean return, facility-ID mapping, no concurrent rebuild, bounded retries). `invalidateDiffBase()` / `markDisplayUncertain()` / `resetScreenSession()` / `commitAppliedScreen()` replace blanket `clearAppliedScreen()` success paths; `displayConfidence`(confirmed/uncertain/unavailable) · `recoveryState`(idle/backoff/applying/suspended) · `pendingIntent` · `recoveryGeneration`; input reads only `committedScreen` (list rows → facility ID, menu → committed menu snapshot; list double-tap stays no-op, `앱 종료` stays); failed transitions roll the logical view back to the committed screen and cancel move side effects, keeping the intent for the retry. Backoff `RENDER_BACKOFF_MS=[300,600,1200,2400,4800]` (max 5 extra · 6 attempts · `RENDER_RECOVERY_BUDGET_MS` 20 s) + drain gate blocking automatic renderDirty; `RENDER_WATCHDOG_TIMEOUT_MS` 5000 detection-only (sdkBusy stays held, no re-issue). List: `ListDistanceQuantizer` (30 m → 1 m · 30–100 m → 5 m · 100–1,000 m → 10 m, boundary hysteresis), threshold `max(15, min(30, accuracy))`, 2 s minimum interval, 100 m large-move priority, 10 s max-suppress, 15 m stable re-sort, 500 ms hold after a list tap, manual refresh bypass; unified normal/stale list layout (same containers, 5 rows, header `마지막 위치 기준` + hint status → textContainerUpgrade only; stale status-line direct tap replaced by OS menu `새로고침` because the G2 contract allows a single event-capture container per page). Diag: `PluginDiag.renderHealth?: RenderHealthDiag` (optional nested counters), 7th detail step beneath the 6-step frame, `화면 적용 집계 N회`, Fast-tier deferred summary uses `committedScreen`; `diag-i18n.ts` synced across ko/en/ja/zh-Hans/zh-Hant; privacy 0 · extra BLE 0. Tests: `app/tests/v142-rebuild-stability.test.ts` 32 → 87 files / 1,546 tests ×2 · build v1.4.2 266,388 B sha256 `7446d08eec9a10ad7fde953d0fa7948f3b18455aba8f330b63a955b41b4bad34`.
