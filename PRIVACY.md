# Privacy Policy — Toilet Nav (Even Realities G2 companion app)

- Effective date: 2026-12-28 · This version: 2027-01-02 (v1.4.1 Beta, data `2026.12.27.4` — v1.4.1 is an on-device stability patch (exit state machine timers · atomic screen snapshot · per-action input locks + in-memory 1-entry input queue · gesture policy v3 · frame-cache isolation in memory · expanded local bitmap label glyphs 109 → 1,314 · staged map-readiness text · road-failure TTL · in-memory diagnostics counters `mapReadiness`, `labelFallbackUnsupported/Alt/Last`): no new data collection, permission, SDK, host, storage or network call; all new state and counters stay in memory on the device and are never transmitted; v1.4.0 only changes on-device sketch rendering (perspective k=0.50 · ty=8 · block V≥0.80), the adaptive mode entry thresholds, the first-screen preparing state (`지도 준비 중…`), a short on-glasses mode label (`2.5D`/`평면`) in the existing info line and the phone toggle label `적응형 입체 지도`: no new data collection, permission, SDK, host, storage or network call; diagnostic map-state/badge strings stay in memory on the device and are never transmitted; v1.3.3 note: only changes the colours of the on-device Pocket Mode overlay text and buttons on the phone screen (black background `#000000` kept, text/buttons brightened to grey): no new data collection, permission, SDK, host, storage or network call; v1.3.2 note: only changes on-device sketch timing/layout/hysteresis and adds one in-memory local diagnostics counter (`heartbeatSketchCount`, never transmitted); v1.3.1 note: only regenerates the on-device banner bitmap glyphs (bolder, same advance widths) and fixes the banner draw order in the flat E renderer; v1.3.0 note: adds no new data collection or permission: only in-memory local diagnostics counters (render failures, blank-frame preventions, sketch suppression time, reroute latency/fail reason — never transmitted, no location coordinates or API keys) and the same routing calls with a 10 s cooldown/local budget; v1.2.0 note below, — nothing new is sent; v1.2.0 only adds one local 1-bit phone toggle `tn.flowDepthAdaptive.v1` for the optional 2.5D map look — default ON, stored on the phone only, never transmitted — and renders every sketch frame on the device from the same map data, still 288×144 4-bit 20,736 B; no new permission, SDK, host or paid service). Previous: 2026-12-31 (v1.1.3 Beta — v1.1.3 adds one local 1-bit flag only (`tn.heading.v1.recoveryNoticeDone` — that the one-time compass recovery notice was dismissed or the user re-enabled compass). P1 usability-audit fixes F-01~F-08 run entirely on the device: pocket-mode re-entry button, z14 detail coverage reuse, off-screen next-turn edge chevron, hidden-gap dt reset + stop-noise tolerance, WC destination marker + map-pinned Show-both button, compass `denied` detection (Permissions API state query, listener SecurityError/NotAllowedError, explicit `requestPermission()` on the user ON toggle), cached road lines during a wider-span fetch — no new permission, host or network destination; v1.1.2 Beta: the route-sketch camera anchor state machine and the phone map self marker / fitBounds button run entirely on the device (no new storage, no new host, no new permission); the route-sketch camera anchor state machine and the phone map self marker / fitBounds button run entirely on the device (no new storage, no new host, no new permission); v1.1.1 hotfix: the compass retry state machine and the phone `방향` status/counter lines run entirely on the device in session memory; v1.1.0 added Pocket Mode, Screen Wake Lock, speed profile, TTC staging and BLE priority in session memory only; physical screen-off continuous guidance is not guaranteed in WebView)
- App: Toilet Nav (공공 화장실 내비) — an unofficial, non-commercial open-source
  companion app for Even Realities G2 smart glasses. Not affiliated with or
  endorsed by Even Realities, any government body, HeiGIT / openrouteservice or SK open API.
- Contact: open an issue at https://github.com/Cheumbu/toilet-nav/issues

## 1. Summary

- **No account, no login.**
- **Default mode (no API key): your exact location is never sent to or stored on any server.** Coordinates are processed in
  the phone's memory to sort nearby public toilets, compute direction and draw the sketch. Exact
  coordinates are **not sent to and not stored on any server**. What does leave the phone is the
  static file request: the data host receives your IP address and the requested file path (first the global
  index file `odbl/geoindex.<hash>.json.gz`, then a regional pack file, which identifies a 0.25° grid cell and a
  region code such as `kr`, not your exact position).
- **Automatic road layer (on by default, can be turned off):** while this layer is on, to draw the sketch the app asks
  **OpenFreeMap** (`https://tiles.openfreemap.org`) for the vector tiles that intersect the sketch area: **z13 road tiles**
  (1–4 per sketch — a tile is roughly a 2–5 km grid cell) outside Korea (and in Korea only when the on-device `roads/kr` pack cannot be
  loaded), and **z14 detail tiles** (buildings, alleys, footways, parks and one station/road label — 1–4 tiles, each roughly a
  2 km grid cell) **wherever you are, including Korea** (v0.9.1). Each request carries your IP address, user agent and HTTP Referer
  plus the tile coordinate (z/x/y). Turn **자동 도로 정보 받기 (OFM 실시간)** off in the phone `[오프라인 도로 팩]` settings to stop
  these requests — the app then uses only offline road packs you saved on the phone (or the dot sketch). No route API is called (0 requests).
- **Manual nearby save (`내 주변 바로 저장` / Save around me) — anywhere, including Korea, independent of the automatic layer toggle:**
  only when you tap the save button on the phone, the app requests the OpenFreeMap z13 road tiles around your current position
  (centre + 8 neighbours, up to 9 tiles, plus the TileJSON template) from `https://tiles.openfreemap.org` and stores them on this
  device in the 50 MiB offline store as a `local-pin` entry together with the saved position (`center` lat/lon, quantised to a
  0.02° grid ≈ 2.2 km and shown to 3 decimals in the pin list). This request is **separate from the automatic overseas layer**: it
  happens **in Korea too** and **regardless of that toggle**, and only on your tap. Nothing goes to a developer server. Delete the
  pin with **삭제** at any time.
- **Optional walking directions (BYOK — bring your own key, off by default).** Only if you open the
  phone routing settings, save **your own** API key for one of the two supported routing providers and
  then start a walking route on the glasses (tap the move screen — or choose **경로 탐색 / Find route** in the
  tap-then-hold menu), the app sends the
  **start and destination coordinates directly to that provider** from your phone to compute the
  walking route. The developer operates **no server** and never receives your key or coordinates.
- **Your API key stays on this device only.** It is stored in the Even Hub host local storage
  (`bridge.setLocalStorage`, app-private on-device storage), is shown only masked (`ey...****`), is
  never written to logs or diagnostics (global `REDACTED` masking), and can be deleted at any time with
  **Delete key** (the value is overwritten immediately). No key backup or sync feature exists.
- **No ads, no analytics, no tracking SDKs, no selling of data.**
- The app only makes HTTPS requests to the hosts declared in `app.json` and listed below. Like any
  internet request, those hosts receive your IP address, user agent and timestamp.

## 2. Data processed on your device

| Data | Purpose | Where it stays |
|---|---|---|
| Location (GPS/network) | Sort nearby toilets by distance, compute direction, draw the sketch and the arrival hint; and while you walk a route, project your position onto the route (local calculation only — no per-second API call) | Phone memory during the session only — not stored, not transmitted to the developer. **Exception:** if you tap **내 주변 바로 저장**, the saved pin keeps its quantised `center` coordinates (0.02° grid, about 2.2 km, displayed to 3 decimals) on this device in IndexedDB until you delete the pin |
| Location while the app is open | Updated while you move (distance filter) so the list and sketch follow you | Memory only |
| Phone compass heading (v0.9.0, optional — opt-in toggle **나침반 방향 사용**, default OFF) | Only while you switch the toggle on: reads `deviceorientationabsolute` (absolute orientation only — relative `deviceorientation` events are ignored) to guide the arrow when you stop or walk slowly with the phone in your hand | Phone memory only — processed on this phone, never stored, never sent, not written to logs. Only the on/off choice is kept in Even Hub host local storage (`tn.heading.v1.compassEnabled`), plus (v1.1.3) one local 1-bit flag (`tn.heading.v1.recoveryNoticeDone`) recording that the one-time recovery notice was dismissed or the user re-enabled compass; no sensor values or offsets are stored. No manifest permission is added (the OS sensor is read inside the WebView by the browser API) |
| Compass / orientation sensor probe (v0.8.2, diagnostic, manual — not used for navigation) | Only while you press **나침반 센서 테스트** inside the phone diagnostic details (10 seconds): read DeviceOrientation events (`alpha`/`beta`/`gamma`, `absolute`, `webkitCompassHeading`/`webkitCompassAccuracy`) to show whether the sensor reports on this device | Phone memory only — shown on the phone screen and copied to the clipboard only if you press **원시 JSON 복사**; never stored, never sent, not written to logs. No manifest permission is added (the OS sensor is read inside the WebView by the browser API) |
| Downloaded toilet / road packs | Offline lists, nearby search, glasses road sketch | App cache on your device (IndexedDB, capped at 20 MB with LRU eviction; a small on-device index of the cached file sizes and access times sits beside the cached bytes); you can clear app data at any time |
| Road tiles (OpenFreeMap z13) and z14 detail tiles (v0.9.1: buildings, alleys, footways, parks, a station/road label) | Road sketch, plus the detail sketch for the same sketch area. z13: overseas positions (and Korea when the `roads/kr` pack cannot be loaded); **z14 detail: overseas AND Korea (v0.9.1) while the automatic road layer is on** — the base `roads/kr` arterial pack stays on the device | Same on-device cache only (no developer server); z13 tiles in the shared 20 MB LRU cache, z14 detail tiles in a separate on-device `ofm-detail` store with its own **6 MiB cap, enforced on the layer itself (LRU within the layer, restored after a restart — v0.9.2)**, plus an 8 MiB in-memory tile budget per session. The tile coordinate sent to OpenFreeMap identifies an area of roughly 2–5 km (z13) or ~2 km (z14), not your exact position |
| Offline road packs you downloaded (city bundles) | Draw the road sketch without internet; the list of saved cities could hint at a place of interest to someone with access to this device | Separate on-device IndexedDB `toilet-nav-offline-roads` (capped at 50 MiB, best-effort — the OS may remove it; a small on-device index of bundle sizes and unfinished downloads sits beside the bundles and is cleaned up); delete any city with **삭제** or by uninstalling the app |
| Nearby road pin saved with **내 주변 바로 저장** (v0.6.2, clarified in v0.6.3): OpenFreeMap z13 road tiles around the saved spot and the saved quantised `center` position ([lat, lon], 0.02° grid, shown to 3 decimals) | Draw the road sketch offline anywhere; the list of saved spots could hint at a place of interest to someone with access to this device | Same on-device IndexedDB `toilet-nav-offline-roads` (capped at 50 MiB, best-effort) as a `local-pin` entry; tapping save requests z13 tiles from OpenFreeMap **anywhere, including Korea, regardless of the automatic layer toggle**; delete a pin with **삭제** or by uninstalling the app |
| Road setting: automatic road layer on/off (`tn.roads.v1.autoLive`) | Remember your choice so automatic OpenFreeMap tile requests (z13 roads and z14 detail) are skipped when off | Even Hub host local storage on this device only |
| Language choice (`tn.ui.lang.v1`): `auto`, `ko`, `en`, `ja`, `zh-Hans` or `zh-Hant` (v0.6.1) | Show the app in the language you picked, or follow the phone's system language when `auto` | Even Hub host local storage on this device only (browser localStorage if host storage is unavailable); no personal data; change it any time on the phone language bar |
| Routing settings (opt-in, BYOK): chosen provider (`ors` or `tmap`), the API key you pasted, the one-time coordinate-transfer consent flag | Save your choice so walking directions work after a restart; send requests with your own key | Even Hub host local storage on this device only (`tn.routing.v1.*` keys); never sent to the developer; delete with **Delete key** or by uninstalling the app |
| Daily call counter `{date, count}` (no coordinates, no key) | Enforce the app's own daily cap of 50 route calls | Same on-device storage; resets when the local date changes |
| Computed walking route (polyline, steps, distance, time) | Show the route line, next-turn arrow and remaining distance on the glasses | Memory only for the current session (cached at most 5 minutes; never saved into the static data packs) |

The language follows the phone's system language by default (English, Korean, Japanese, Simplified Chinese or Traditional Chinese)
and you can change it any time on the language bar at the top of the phone screen — the choice is kept on this device only
(`tn.ui.lang.v1`). The only settings stored are the optional routing settings (only when you choose to enable walking directions),
the single on/off flag for the automatic road layer (OpenFreeMap z13/z14 tiles; on by default; no personal data) and that language choice.
Offline road packs are stored only when you tap **저장** for a city or **내 주변 바로 저장** around you.

The v0.8.2 diagnostic sensor probe stores nothing: its values exist in phone memory only while the result is shown,
and nothing is sent to any server. The v0.9.0 phone compass heading is the same: off by default, read only while you
switch it on in the phone `방향` settings, processed in phone memory only — never stored, never sent, and only the
on/off choice is kept on this device.

## 3. Network requests and third parties (all origins)

The app fetches static files and, only when you explicitly start a walking route with your own key,
calls the routing provider you selected. These providers necessarily receive your IP address, user
agent, time and the request content described below. We do not operate a server that collects any of
this information.

| Host (origin) | Purpose | Data sent | Provider / location | Their policy |
|---|---|---|---|---|
| `https://cheumbu.github.io` | Toilet packs, manifests, region indexes, road packs, this privacy page and the attribution page (GitHub Pages) | IP address, user agent, requested file path (region code such as `kr`, not your exact position) | GitHub, Inc. — United States | GitHub Privacy Statement |
| `https://cdn.jsdelivr.net` (fallback mirror) | The same static dataset files when GitHub Pages is unavailable | Same as above | jsDelivr (Volentio JSD Limited, United Kingdom; CDN via Cloudflare/Fastly) | jsDelivr Terms & Privacy Policy |
| `https://tiles.openfreemap.org` (while the automatic road layer is on — z13 road tiles outside Korea (and in Korea only if the `roads/kr` pack cannot be loaded) and **z14 detail tiles anywhere, including Korea** — **or when you tap 내 주변 바로 저장 — anywhere, including Korea, regardless of the automatic layer toggle**) | OpenFreeMap vector tiles (`/planet/...` z13 road tiles + z14 detail tiles + TileJSON) to draw the road/detail sketch or save a nearby pin; map data © OpenStreetMap contributors (ODbL) · OpenMapTiles schema | IP address, user agent, HTTP Referer, and the requested tile coordinate **z/x/y at z13 or z14** (roughly a 2–5 km (z13) or ~2 km (z14) grid cell — not your exact position) | OpenFreeMap (Hyperknot Software Kft.) — Hungary; tiles served through a global CDN | OpenFreeMap terms / privacy (https://openfreemap.org) |
| `https://api.heigit.org` (only if you choose **ORS / HeiGIT** and have saved your own key) | Walking route calculation (`openrouteservice` foot-walking, GeoJSON) | **Start and destination coordinates** (lon/lat), requested route options, and your API key in the `Authorization` header | HeiGIT gGmbH (Heidelberg Institute for Geoinformation Technology) — Germany (EU) | HeiGIT account / openrouteservice terms and privacy policy |
| `https://apis.openapi.sk.com` (only if you choose **TMAP** and have saved your own key) | Walking route calculation (TMAP pedestrian route) | **Start and destination coordinates** (lon/lat), requested route options, and your API key in the `appKey` header | SK open API (SK Telecom) — Republic of Korea | SK open API terms and privacy policy |

- **International transfer:** the static-data hosts operate outside the Republic of Korea (GitHub in
  the United States; jsDelivr in the United Kingdom with global CDNs). While the automatic road layer is on (default),
  the tile coordinate and request metadata (IP, user agent, Referer) are sent to **OpenFreeMap, Hungary (EU)**: z13 z/x/y
  (about a 2–5 km grid) outside Korea, and **z14 z/x/y (about a 2 km grid) wherever you are — including Korea** (v0.9.1).
  This still happens in Korea: turning the layer off in the phone `[오프라인 도로 팩]` settings stops all of these requests
  (z13 and z14). The same data is sent to OpenFreeMap whenever you tap **내 주변 바로 저장** (including in Korea, independent
  of that toggle). If you choose **ORS / HeiGIT**, your start and destination coordinates and API key are sent to
  **Germany (EU)**. If you choose **TMAP**, they are sent to the **Republic of Korea**. Requests are processed abroad as described.
- **No developer server:** the app has no backend. Your key and coordinates travel only from your
  phone directly to your chosen provider.
- **Map tiles:** the G2 build does not bundle MapLibre. The phone-map companion (OpenFreeMap /
  MapLibre) is kept as a separate web build. In the G2 build, while the automatic road layer is on, OpenFreeMap z13 road tiles
  are requested outside Korea (and in Korea only if the `roads/kr` pack cannot be loaded) and **z14 detail tiles are requested
  anywhere, including Korea**; and whenever you tap **내 주변 바로 저장** (anywhere, including Korea, independent of that toggle).
- **Route API requests happen only on your explicit action:** you must (1) paste your own key and
  tick the one-time coordinate-transfer consent in the phone settings, and (2) tap the move screen
  (or choose **경로 탐색 / Find route** in the tap-then-hold menu) to request a route (or press **Test key**, which uses fixed public
  coordinates near Seoul City Hall and does not send your location). Location updates (about 1 per second) are used for
  local route tracking only and never trigger API calls. There is no automatic retry and no
  automatic switch to the other provider.
- **Your provider's terms:** the key is your own account key. The app never bundles or shares a
  developer key. openrouteservice / HeiGIT asks applications to let each user use their own key and
  not to create keys on the user's behalf; the app therefore links to the provider's sign-up page.
  Route responses are shown only in the session and are never merged into the static data packs.
  Attribution: © OpenStreetMap contributors (ODbL) · ORS / HeiGIT · TMAP (SK open API).
- No other external hosts are contacted. The glasses receive display data only, over the Bluetooth
  connection with your phone.

## 4. Permissions and what happens if you deny them

- **Location (foreground use):** required for automatic "nearest first" sorting, distance and
  direction — and, if you enable walking directions, to compute the route start and project your
  position on the route. The manifest description states this conditionally: coordinates are sent to
  your chosen routing provider **only** when you enable BYOK walking directions with your own key
  and start a route. If you deny or revoke location, the app shows “Location unavailable” and offers
  a retry; it does not fall back to a default city.
- **Network:** required to download dataset packs; while the automatic road layer is on, to fetch OpenFreeMap z13 road tiles
  (overseas, and in Korea when the `roads/kr` pack cannot be loaded) and z14 detail tiles (anywhere, including Korea); when you
  tap **내 주변 바로 저장**, to fetch the z13 road tiles around you (including in Korea); and, only if you enable walking
  directions, to call your chosen routing provider.
- We do not request contacts, camera, microphone or background location.

These are the only two permissions declared in the app manifest (`app.json`): `location` and
`network`. The optional phone compass is not a manifest permission: it is off by default, switched on only by your
own opt-in toggle, and read through the WebView sensor API on the phone. The network whitelist lists only the five origins above.

## 5. Retention and deletion

- We (the project) keep **no user data** on any server. There is no server-side account, location
  history or usage log.
- Location is discarded when the session ends.
- **Your API key** stays in the Even Hub host local storage on your device until you tap **Delete
  key** (immediate overwrite with an empty value) or uninstall the app. The daily counter is a plain
  `{date, count}` record and contains no coordinates or key.
- Computed routes are kept in memory only (at most 5 minutes) and are discarded when the session ends.
- Cached packs stay on your device until you clear the app's storage or uninstall the app.
- **Offline road packs** you downloaded stay in the separate on-device store (`toilet-nav-offline-roads`, 50 MiB cap) until you
  tap **삭제** for that city, clear the app's storage or uninstall the app. A saved nearby pin (including its quantised `center`
  position) stays there until you tap **삭제** for that pin. The automatic road layer setting is one on/off flag in
  the host local storage on this device.
- Logs kept by third-party hosts (GitHub, jsDelivr, and — only if you use walking directions — your
  chosen routing provider) are governed by their own policies and retention periods.

## 6. Your rights

- You can delete the saved API key with **Delete key** on the phone routing settings screen.
- You can delete any offline road pack with **삭제** in the phone `[오프라인 도로 팩]` section, and turn the automatic overseas
  road layer off with its toggle.
- You can delete the cached packs in the app's storage settings or by uninstalling the app.
- You can revoke the location permission in your phone settings at any time.
- For questions or requests about this policy: open an issue at
  https://github.com/Cheumbu/toilet-nav/issues.

## 7. Children

The app has no accounts, no ads and no analytics. It does not collect personal information from
anyone, including children. Location is processed only on the device by default; optional walking
directions require an adult to obtain and enter their own provider API key.

## 8. Changes

We may update this policy; the new version will be published at this URL with a new effective date.
Material changes will be noted in the app's release notes (v0.4.0 added optional BYOK walking
directions; v0.5.2 added the optional overseas OpenFreeMap road layer — on by default, with an off toggle — and the on-device
offline road packs, and updated this policy accordingly; v0.5.4 made no change to what is collected or
sent — it corrects stale wording about how a walking route is started (a tap on the move screen, or the
**경로 탐색 / Find route** item in the tap-then-hold menu) and restates that the automatic overseas road
layer (on by default) sends z13 grid-tile coordinates to `tiles.openfreemap.org` with no developer server
involved; v0.6.0 made no change to what is collected or sent — it only restructures the on-device cache
(a small index of cached file sizes and access times beside the cached bytes, and a memory-only fallback
when on-device storage is unavailable or full) and changes no data category, recipient or retention rule;
v0.6.2 made no change in the categories collected or the recipients — tapping **내 주변 바로 저장** saves the OpenFreeMap
z13 road tiles of that area and the saved position on this device in the same 50 MiB offline store (a `local-pin` entry you
can delete); the same z13 tile coordinates go to OpenFreeMap only when you tap save, and nothing goes to a developer server;
v0.6.3 makes no change in the categories collected or the recipients — it corrects this policy to state that the manual
**내 주변 바로 저장** request to OpenFreeMap happens anywhere (including Korea) and regardless of the automatic road layer
setting, and that the saved pin keeps the quantised `center` coordinate on this device until you delete it; it also adds a
saved route mode (`basic` straight-line only / `key`), so in `basic` mode no routing provider is called even if a key is saved;
v0.6.1 made no change to what is collected or sent — it adds a language choice kept on this device
(`tn.ui.lang.v1`) and, in the phone screen and web companion, links to an external 5-language feedback
Google Form and GitHub Issues. Nothing is sent to them unless you open the link yourself and submit it
under that service's own terms — the app has no developer server — so please do not enter personal
information there); v0.9.1 added the on-device z14 detail sketch and v0.9.2 aligns this policy with it — the automatic road layer
(in Korea too) also requests z14 detail tiles from OpenFreeMap, and the `ofm-detail` on-device cache is capped at 6 MiB on its own.
Nothing new is collected, no new host is contacted, and no manifest permission is added.

## 9. Data sources, licenses and disclaimers

- Map data and public toilet data are provided "as is". Opening hours are shown as “hours-based”
  status derived from published schedules and may be incomplete or wrong; real-time occupancy,
  closures or faults are not known.
- Walking routes come from your chosen third-party provider (ORS / HeiGIT or TMAP) under that
  provider's terms; they are not stored or redistributed by this app. Distance, direction and
  arrival hints never claim you are at the entrance.
- See `ATTRIBUTION.md` and `LICENSE-DATA.md` for data sources and licenses (OpenStreetMap ODbL 1.0,
  Korean public datasets, Seoul KOGL Type 1 separate layer).
- This page is provided for transparency and is not legal advice.
