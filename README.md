# Toilet Nav — nearest public toilets on Even Realities G2

[한국어 README](README.ko.md) · Source: `https://github.com/Cheumbu/toilet-nav` · Site: `https://cheumbu.github.io/toilet-nav/`

> **Unofficial community project.** Not affiliated with or endorsed by Even Realities, OpenStreetMap, Seoul Metropolitan Government,
> HeiGIT / openrouteservice, SK open API or any data provider. > **v1.4.2 Beta** — rebuild-failure recovery, list stabilisation and diagnostic counters (4-person meeting 2027-01-02): masters `rebuildRecoveryV1` · `listStabilityV1` · `diagCountersV1` + sub-flags `renderBackoffV1` · `renderWatchdogV1` · `staleLayoutStableV1` (default ON). On a failed screen apply only `lastSpec` is invalidated and `committedScreen` is kept; input follows the visible screen (facility ID · committed menu snapshot); a failed transition rolls the logical view back and keeps the intent; exponential backoff 300→4,800 ms (6 attempts · 20 s budget) with a drain-queue gate; 5 s rebuild watchdog (detection only); list distance quantisation 1 m/5 m/10 m, adaptive threshold 15–30 m, 2 s minimum interval, 10 s max hold, 15 m stable re-sort, 500 ms hold after a tap; unified normal/stale list layout (0 rebuilds); `renderHealth` detail block + `화면 적용 집계` wording.
>
> **v1.4.1 Beta** — integrated stability patch (4-person bug audit 2027-01-02, P0+P1+P2 in one package): master `inputReliabilityV3` + 15 per-item rollback flags (default ON; OFF → v1.4.0 for that item, permanent-lock safety & facility-ID check kept) — K2 `exitLifecycleV2`/`exitWatchdogV1` exit state machine (request timeout 4 s / dialog watchdog 10 s split · 4·5·7 split · late events ignored · re-render + queue resume) · K3 `screenCommitV2`/`listSnapshotAtomicV1` atomic `CommittedScreen` commit even when the epoch changes after rebuild + list tap index → facility ID verified · B8 transition lock during goBack/openDetail/openMove/QuickSwitch · K4 `gesturePolicyV3` root double-tap policy (list stays · loading/error recover to list · exit via explicit menu `Exit app` · v3 hints) · B1/C10 `lockQueueV1` no global 400 ms lock (per-action locks + max-1 screen-epoch 200 ms TTL queue) · B2 `doubleTapGuardV1` 350 ms · B4/B9 `tripFrameIsolationV2`/`sketchSessionScopeV1` frame cache scoped by trip · facility · pageEpoch · frameGen and cleared on transitions, road/detail response trip validation, QuickSwitch cancels road/detail fetches · K1 `mapLabelLocaleV2`/`labelFontKoExpandV1` label glyphs 109 → 1,314 (Hangul 14 → 1,219, +1,205: Busan/nationwide station·place·road subset, hex-packed rows, NFC, fallback diagnostic counters, English fallback kept) · B3/C11 `mapReadinessV3`/`initWatchdogV1` 0–1.5 s immediate · 1.5–5 s `Preparing map…` · >5 s `No road map`, road failure `'D'` cache TTL 20 s · B5 `badgeActualFrameV1` badge follows the actually sent frame renderer · B6 `departureReanchorV1` · B9 response generation validation · B10 `ttcSec > 0` guard · B11 glyph completeness test. `FLOW_DEPTH_TILT` k=0.50·ty=8·s0=1.10 and V≥0.80 unchanged; B7/B12 untouched. Tests: new `v141-reliability-pack.test.ts` 38 → 86 files / 1,514 tests ×2 · `build/toilet-nav-v1.4.1.ehpk` 260,585 B (+18,887 B / +7.8%), sha256 `9ca22f7611d2bd6fe5d0d95f9113c15f6392262499e0822258be7173fca554df`.
>
> **v1.4.0 Beta** — FlowDepth Adaptive 2.0 (candidate A, 4-person meeting 2027-01-02): master `flowDepthV2` + per-item rollback flags `flowDepthTiltV2` · `flowDepthBlockV2` · `flowDepthPrecisionEntryV2` · `flowDepthInitialReadyV2` · `flowDepthModeBadgeV2` (all default ON; OFF → v1.3.3 for that item) — F2 perspective k=0.50 · s0=1.10 · ty=8 · yBot=132 (walk scene blocks 3/3 · protected/road/alley occlusion 0 px · ribbon 5→3 px, far min 3 px · night ty=8 [WC] pin topY=6 safety clamp, fallback=false, no clipping) · block top-compression floor V 0.85 → 0.80 (protection mask unchanged) · PRECISION entry turn ≤20 m or reliable TTC ≤8 s (release >30 m) · alley density ≥12 held 3 s (release ≤9) · fast walk ≥1.9 m/s held 2 s (release <1.6 m/s 5 s) · RUN ≥2.5 m/s 2 s · off-route banner immediate E · 8 s dwell + 5 s banner grace kept · first screen INITIALIZING (no blank dots frame — keep last valid frame or show `지도 준비 중…` in 5 languages, F2 next frame, E first when safety applies) · short renderer-based mode badge `2.5D`/`평면` in the existing legend line (0 new containers, 0 rebuilds) · phone toggle renamed `적응형 입체 지도` (5 languages) · every frame 288×144 4-bit 20,736 B · Beta package `build/toilet-nav-v1.4.0.ehpk`, 241,698 B, sha256 `e4bfb620afde6667d70bb64812e3604cc0ca0c1fc45ecd3b27125ad924edc651` · 85 files / 1,476 tests. Previous v1.3.3: Pocket Mode readability: the OLED black background stays `#000000`, and only the text and buttons are brightened to a readable grey — status text `#2a2a2a` → `#8a8a8a` (~6:1 contrast on black), banner `#3a3a3a` → `#c0c0c0` (~11.5:1), buttons keep `background:#000` with border `#2a2a2a` → `#666666` (~3.7:1) and text `#3a3a3a` → `#b8b8b8` (~10.6:1); constants `POCKET_BANNER_TEXT_HEX` · `POCKET_BUTTON_BORDER_HEX` · `POCKET_BUTTON_TEXT_HEX`; new test `v133-pocket-contrast.test.ts` 6 (Beta package `build/toilet-nav-v1.3.3.ehpk`, 240,086 B). Previous v1.3.2: flicker reduction P0 (5 items): the screen no longer rebuilds when the turn label changes (fixed dial-label width across 5 languages · 0 rebuilds), map updates follow your pace (skip while standing · 5 s slow/after stop · 4 s walking · 3 s fast walk or turn within 5 s · 5 m anchor · first frame at once on departure), fewer 3D↔flat switches (8 s minimum dwell · 5 s grace after an off-route banner clears), steadier off-route banner distance/arrow (2 m/3 m · ±30°·1 s hysteresis), and a 4 s heartbeat kept apart from the urgent sketch token bucket (0 urgent tokens spent by heartbeats). Master `sketchStabilityV2` + 6 per-item rollback flags (Beta package `build/toilet-nav-v1.3.2.ehpk`, 240,037 B). Previous v1.3.1: off-route banner fix (bolder banner glyphs · banner band redrawn last in renderE, 237,611 B). Previous v1.3.0: P0 5-item structural fixes: off-route detect 20 m · 5 s · reroute gate v2 · real position vs route projection split + estimator soft-hold · 4-stage reroute fallback · automatic zoom stabilised at a 400 m cap · map stays on during long off-route.
>
> **Worldwide build (v1.2.0 Beta package — G2 FlowDepth Adaptive (F2, k=0.40) — adaptive 2.5D sketch: gentle perspective k=0.40 · s0=1.10 · ty=12 while walking with a vertical [WC] beacon pin (pole 6–18 px, top margin ≥6 px, ground-badge fallback), a tapered 5→3 px route ribbon, up to 3 protected solid blocks (3–4 px · 0 px occlusion) and 25/50 m distance ticks instead of the scale bar · auto-switches to flat E-70 + pin within 30 m of a turn / in complex alleys / at fast walk ≥1.9 m/s, and to flat E-70 while running ≥2.5 m/s 2 s · phone toggle 입체 지도(2.5D) (default ON, 1 tap → v1.1.3 flat sketch) · every frame 288×144 4-bit 20,736 B · rollback flags flowDepthAdaptive · perspectiveProjection · verticalWCBeacon · selectiveExtrusion · automaticModeSwitch · no new permission/SDK/host; on top of v1.1.3 Beta package — v1.1.2 usability-audit P1 fixes (F-01~F-08): pocket-mode re-entry button after manual exit (only while navigating + off · 48 px · 5 languages) · one-time compass recovery notice (5 languages · dismissible · auto-cleared when re-enabled · never auto-restores) · z14 detail coverage containment reuse across anchor/banner span changes (no blink · no refetch) · off-screen next-turn edge chevron kept below the banner · hidden-gap dt reset + stop-noise tolerance for the camera anchor (2.5 s continuous evidence · 4 m) · phone map WC destination marker + map-pinned 44 px `내 위치와 목적지 보기 / Show both` button · real compass `denied` state (Permissions API · SecurityError/NotAllowedError · explicit requestPermission → terminal denied · zero retries) · cached road lines kept while a wider-span fetch is in flight; on top of v1.1.2 Beta package — E-70 camera anchor hybrid: the route sketch opens centered on self (144, 72) and, only after reliable movement (≥2 s · ≥3 m · ≥0.6 m/s) and only when a real sketch frame is sent, steps 0.5 → 0.6 → 0.7 forward anchor (144, 100.8; 14.4 px per frame) · short stop (≤0.3 m/s, traffic light) keeps 0.7 · ≥15 s stop or arrival returns to center · self is the rotation pivot (no arc orbit) · anchor-ratio minimum span 288·d/(144·r−12) rounded up to 50 m, 150–600 m cap (3.24·d at 0.7 → 185 m; banner 141 m), no forced edge clamp beyond · phone map: camera centers on self (fix) with a distinct self marker and a 5-language `전체 보기 / Fit route` button (fitBounds on tap only), fallback self bug fixed · rollback flag `routeCameraAnchorV1`; phone self fix not flagged); on top of v1.1.1 Beta hotfix package — compass auto-OFF fix: transient first-sample timeout stays opted-in as retryable `stale` with bounded retries 2 s → 5 s (max 2), only true capability absence is terminal, honest status line + diagnostic counters in 5 languages, data `2026.12.27.4`; on top of v1.1.0 Beta — pocket navigation + speed-adaptive guidance engine — public repository and Pages, plus Even Hub builds v0.2.0 / v0.2.1 / v0.3.0 / v0.4.0 / v0.4.1 / v0.4.2 / v0.5.0 / v0.5.1 / v0.5.2 / v0.5.3 / v0.5.4 / v0.6.0 (private), v0.6.1, v0.6.2, v0.6.3, v0.6.4, v0.6.5, v0.7.0, v0.7.1, v0.8.0, v0.8.1, v0.8.2 and **v0.9.0 promoted to Beta** (not submitted for Public review) for testing on the author's own glasses.**
>
> **Feedback:** [5-language beta feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdlbQx_zLJhudVB3uTfB-gL2teoAdJ1F7zybMHW9gkx9XXLQw/viewform) (no login — 한국어 · English · 日本語 · 简体中文 · 繁體中文) · [GitHub Issues](https://github.com/Cheumbu/toilet-nav/issues/new/choose) (bug report · toilet data issue · feature suggestion). Please do not enter personal information or API keys.

**Toilet Nav** is a free, open-source companion app for Even Realities G2 smart glasses.
The phone does the computing (through the Even Hub bridge); the glasses show a short list, distance and direction, and a tiny road sketch.
No account, no ads, and **in the default mode (no API key) your exact location is never sent to or stored on a server** (while the optional automatic road layer is on — default ON, with an off toggle on the phone — OpenFreeMap receives the tile coordinate of the sketch area: z13 road tiles overseas, z14 detail tiles anywhere including Korea — a ~2–5 km (z13) or ~2 km (z14) grid cell, never your exact position).
The optional **walking-directions mode is BYOK** (bring your own key): if you save your own ORS/HeiGIT or TMAP key, start and end coordinates go
**directly from your phone to that provider only when you start a route** — no developer server, no bundled key, no shared free routing server.

## What it does (v1.2.0 Beta — G2 FlowDepth Adaptive (F2, k=0.40) — adaptive 2.5D sketch: gentle perspective k=0.40 · s0=1.10 · ty=12 while walking with a vertical [WC] beacon pin (pole 6–18 px, top margin ≥6 px, ground-badge fallback), a tapered 5→3 px route ribbon, up to 3 protected solid blocks (3–4 px · 0 px occlusion) and 25/50 m distance ticks instead of the scale bar · auto-switches to flat E-70 + pin within 30 m of a turn / in complex alleys / at fast walk ≥1.9 m/s, and to flat E-70 while running ≥2.5 m/s 2 s · phone toggle 입체 지도(2.5D) (default ON, 1 tap → v1.1.3 flat sketch) · every frame 288×144 4-bit 20,736 B · rollback flags flowDepthAdaptive · perspectiveProjection · verticalWCBeacon · selectiveExtrusion · automaticModeSwitch · no new permission/SDK/host · on top of v1.1.3 Beta — v1.1.2 usability-audit P1 fixes F-01~F-08: pocket-mode re-entry button · one-time compass recovery notice · z14 detail coverage reuse across span changes · off-screen next-turn edge chevron below the banner · hidden-gap dt reset + stop-noise tolerance · WC destination marker + map-pinned Show-both button · compass `denied` state · cached road lines during a wider-span fetch; on top of v1.1.2 Beta — E-70 camera anchor hybrid: route sketch self-anchored (first frame centered, stepped 0.6 → 0.7 only on real transmits after reliable movement 2 s · 3 m · 0.6 m/s, short stop keeps 0.7, ≥15 s stop/arrival → center, self rotation pivot, anchor-ratio minimum span 150–600 m, rollback flag `routeCameraAnchorV1`) · phone map centers on self with a self marker and 5-language `Fit route` button (no auto fitBounds) · on top of v1.1.1 Beta hotfix — compass auto-OFF fix: `userOptIn` separated from sensor state (`starting` · `active` · `stale` · `paused` · terminal), transient 2 s timeout → `stale` not `unsupported`, saved `'1'` never wiped on transient failure, bounded retry backoff 2,000 → 5,000 ms max 2, budget kept across `start()`, hidden pauses retries, manual OFF cancels at once, `runId` timer guard, terminal only for true capability absence, honest status line + received/accepted/rejected/listening counters in 5 languages · v1.1.0 Beta — pocket navigation + speed-adaptive guidance engine: OLED all-black Pocket Mode with 1.2 s hold-to-unlock, Screen Wake Lock with an honest fallback, hidden grace → `BACKGROUND_RISK` → `RECOVERING` resync, 3-tier speed profile WALK/FAST/RUN, TTC turn staging (곧/준비/즉시) with a per-turn stage latch, latest-wins BLE priority with sketch suppression near turns, RUN large-arrow + remaining-seconds UI — each behind a `DEFAULT_FEATURE_FLAGS` flag; P1 hooks default OFF · physical screen-off guidance is not guaranteed in WebView) · v1.0.0 Beta — integrated live-navigation patch: 3 s adaptive sketch, urgent sketch on turns/off-route (1.5 s · 41,472 B/min), one shared 550 KB/min image budget with latest-wins queue, 1.5 s location polling, displacement heading on by default, one-time compass opt-in card, map-first unified view, stepped turn countdown with `Turn right soon` / `Right here` in 5 languages, freshness UI (`위치 갱신 중` · `GPS 지연 · N초 전` · `위치 신호 대기`), auto-reroute default ON with 40/50 daily reserve, local rejoin arrow on the off-route banner, arrival v2 (30 m near · 15 m entrance · confirm), optional voice/haptic (default OFF), confirmed quick switch to a closer toilet — every item has a rollback flag in `DEFAULT_FEATURE_FLAGS` · v0.9.6 Beta — passed-route 25 m tail: the sketch keeps only the last 25 m of the walked path behind your current position, measured in real geographic metres (so the tail is the same at any zoom/scale and in heading-up/north-up), and the bold route ahead stands out · v0.9.5 Beta — version bump only, same app as v0.9.4: standalone launch guide + last-location fallback: opening the app on the G2 alone shows `위치 잡는 중…` then (after 3 s × 5 retries) `폰에서 앱을 한 번 열어 주세요` (or `위치 권한이 꺼져 있어요`) instead of an error card, and when a recent fix exists in this session a `마지막 위치 기준` list replaces the card · v0.9.3 Beta — tap view-switch immediacy: the sketch for 방향 보기 ↔ 지도 보기 is sent at once (urgent sketch · 300 ms floor · separate 2-burst budget, 5 s tier fallback when spent) and the toggled hint text goes out in the same render (one-shot Fast text tier bypass) · v0.9.2 Beta — v0.9.1 audit P1 patch: detail request state contract (ready · partial · empty · failed · retry backoff · partial tile coverage · `ofm-detail` 6 MiB layer cap restored after restart) · direction card R ≤ 43 & off-route banner · route menu 뒤로 / 경로 재탐색 / 직선으로 전환 / 위치 새로고침 · privacy wording aligned for z14 in Korea · v0.9.1 Beta — z14 detail sketch (buildings · alleys · footways · parks · scale bar · 1 label) + MoveInteractionModel (double-tap = back, tap = view toggle while walking a route, reroute in the OS menu) · v0.9.0 Beta — phone compass fusion, plan A: opt-in phone compass for standing & slow walking with the phone in hand · v0.8.2 Beta — stage-0 WebView sensor probe (diagnostic, default OFF) · v0.8.1 Beta — navigation-grade heading engine: shortest-angle filter · 2-fix 90°/180° turn snap · HOLD/NORTH/RECOVERING state machine · 15 s stationary release · urgent dial ≥ 1,000 ms (60 KB/min budget) · 5 m `Here` dial · 5-language direction guidance · v0.8.0 Beta — semi-automatic off-route reroute: inverted top band banner · local return dotted line · `N` compass lowered · opt-in automatic reroute with a triple safety guard · double-tap hint guidance · v0.7.1 Beta — 3rd 4-person usability audit stability patch · v0.7.0 Beta — navigation engine split into 5 stages · v0.6.5 hotfix — live distance updates while walking · v0.6.4 hotfix — saved walking-route mode survives a plugin restart · v0.6.3 stability patch — 4-person feature audit P0 ×7 + core P1/UX · v0.6.2 G2 build · save roads around your current location worldwide · phone UI overhaul · 5 languages · feedback links · worldwide 212 regions · cache & storage redesign · overseas road sketch (live z13 · offline packs · local pins) · loading screen 1안 · two-line turn guidance · gesture contract v1 + BYOK walking directions)

1. **Nearest public toilets first** — sorted from the phone's location in any of the 212 covered regions. Opening status is *hours-based*:
   derived from each facility's published schedule in its own timezone — *Hours-based open* / *Hours-based closed* /
   *Hours unknown* — and never presented as a live check.
2. **Glasses UI (v0.3.0 B plan)** — 5 list rows (header `Nearby toilets`, divider, bordered list, brightness hierarchy);
   detail screen as a bordered card (name · arrow/distance/cardinal/status) + ≤ 3 body lines + divider + credit + hint =
   **at most 8 text lines, no scrolling**; the move screen has a **large 16-direction pixel arrow dial with the distance
   number**, a **heading-up rotated road sketch** (north-up with absolute 8-point bearing when the heading is missing or
   older than 30 s), a relative 8-sector word in line 1 (`Left ahead` …) · state in line 2 · basis label in line 3,
   ◎ self / ◆ facility markers joined by a 2 px dotted line, a progress bar (`To go ██▁▁`), and the
   “Sketch · not directions” notice. *Almost there · look around* inside 20–30 m, *Arrived · look around* within 20 m
   (GPS accuracy aware; never claims you are at the entrance).
   **Gesture contract v1 (v0.5.1):** tap = the screen's single forward action (open detail · start moving · direct: key help / find route · route: reroute · message: retry), double-tap = one step back (detail → list, move → detail; only root screens — list, loading, message — call `shutDownPageContainer(1)` exit confirmation), tap-then-hold = OS context menu (`menuObject`: to details, reroute, switch direct, refresh …), standalone long-press is recorded only, and every screen has one bottom hint line (y=252, tc1).
3. **Honest labels** — wheelchair `limited` is shown as “limited use”, not “accessible”; fee unknown is “Fee unknown”;
   `access=customers` is shown as customer-only, `private`/`no` are excluded from search; when no toilet is within
   1.5 km the app says “No toilets nearby” (no automatic long-distance suggestion — expand only on user action).
4. **Worldwide (v0.5.0)** — a **global spatial index** (`odbl/geoindex.<sha12>.json.gz`: 0.25° grid cells → pack list, built
   from the actual 0.05° pack tiles) picks the nearby packs at any coordinate, including both sides of a border (e.g. Strasbourg
   FR+DE, Bratislava SK+AT, Detroit US+CA). Korea keeps everything it had: the separate Seoul detail layer, the main-road sketch
   (`roads/kr`) and TMAP. Elsewhere the app loads only the ODbL layer (0 Seoul-layer and 0 `roads/kr` requests) and supplies
   the road sketch in three steps — **v0.5.2**: ① the **offline road pack** saved on the phone (Top 15 traveller cities,
   `roads/regions/`) → ② **OpenFreeMap live z13** tiles (when automatic roads are on) → ③ the dot sketch, labelled
   *No road sketch · straight guide*. With a saved **ORS** key the real walking route works worldwide as well; **TMAP is Korea
   only**, so overseas it says *TMAP Korea only* and stays on the direct guide. Hong Kong and Macau have no separate region code —
   their facilities live in the `cn` region packs and are found through the same index. An ocean or desert coordinate simply shows
   “No toilets within 1.5 km” (no automatic long-distance suggestion, no default city).
5. **5 languages + phone language bar (v0.6.1)** — English, Korean, Japanese, Simplified Chinese (`zh-Hans`) and Traditional Chinese (`zh-Hant`) across the glasses UI and the phone screens. The phone follows the system locale (`zh-TW`/`zh-HK`/`zh-MO`/`zh-Hant*` → Traditional, other `zh*` → Simplified, `ja*` → Japanese, `ko*` → Korean, else English) and a language bar at the top of the phone screen (Auto · 한국어 · English · 日本語 · 简体中文 · 繁體中文) saves the choice (`tn.ui.lang.v1`) and re-renders the whole phone screen and the glasses screen at once.
6. **Web companion (source only, not in the G2 package)** — a separate Vite build (`npm run build:web`) keeps the
   MapLibre GL JS + OpenFreeMap phone map for a later phase; it is not shipped in the v0.2.1 `.ehpk`.
7. **Optional walking directions — BYOK (v0.4.0)** — the default guide (no key) is the same v0.3.0 straight-direction screen and makes
   **0 route API calls**. If you open the phone routing settings and save **your own** key for **ORS / HeiGIT** (worldwide · no card ·
   2,000/day · `api.heigit.org`) or **TMAP** (Korea only · no card · 1,000/day · `apis.openapi.sk.com`), then **tap on the glasses
   move screen** (or `Find route` in the tap-then-hold menu) to request a real walking route (explicit action only). The glasses switch to **`경로 탐색` / `Find route`** mode:
   next-turn arrow dial + distance to the turn, `50m 후 우회전` instruction, heading-up route sketch (ahead route 14 · 3 px, passed
   route 6 · 2 px on the same 288×144 buffer), remaining walking distance + ETA + source (`ORS · OSM 도보경로` / `TMAP 보행자`).
   Arrival is judged by **remaining route distance** (20 m / 30 m, never claims the entrance). Failure falls back immediately to the
   direct screen with a short reason (`연결 실패·직선`, `키 확인 필요`, …) and `직선 방향으로 전환`. Policy: one call per request,
   duplicate blocked, session cache ≤ 5 min, 30 s minimum interval, 3 manual reroutes per trip, app daily cap 50, 6 s timeout,
   no automatic retry, no automatic provider switch, 1 s location updates used for local tracking only. The key stays on the device
   (Even Hub host local storage), is shown masked (`ey...****`), redacted in all error/diagnostic text (`REDACTED`) and can be deleted
   instantly with **Delete key**. The phone settings screen has 3 steps — choose service, paste key + one-time coordinate-consent,
   Test key / Save / Delete key with `N / 50` daily usage; nothing is sent without the key and consent, and no popup is forced on
   users without a key.
8. **Phone diagnostic page (v0.2.1)** — the glasses are drawn through the bridge, so the phone WebView shows a status page
   instead of a blank screen: bridge, glasses startup page, location, data, current glasses screen, events, and any error
   message verbatim. **Move screen follow (v0.3.0):** redraws every ~8 m walked (accumulated from the last rendered position)
   or when the smoothed heading turns ≥ 15°; only changed text uses `textContainerUpgrade`, a changed arrow step queues the dial
   image, an 8 m move / 15° rotation queues the sketch image (one image in flight, one latest pending per container, 1 s
   minimum interval). Heading uses a circular EMA (α 0.3), a 5° arrow hysteresis, a 15° minimum sketch rotation and a
   2-fix recovery rule. Rollback flags (`largeArrow` · `headingUp` · `measuredTextLayout`, default true) restore the v0.2.1
   screens.
9. **Loading screen 1안 (v0.5.3) with the v0.5.2 notice** — the loading screen shows a centred **location pin + restroom pictogram** art image (96×110, 4-bit, `loading-art.ts`: pin ring · man/woman pictogram · divider · two floor-ripple ellipses; 5,280 B), the app name, **three loading dots** (`● ○ ○` → `○ ● ○` → `○ ○ ●`, 1,000 ms cycle via `textContainerUpgrade`, v0.5.4) and the v0.5.2 two-line notice with **word-boundary line breaks and centre alignment** (ko `더 자세한 안내를 위해 휴대폰에서` / `오프라인 도로 팩을 받아 두시는 걸 권장합니다.`, en `For more detailed maps, we recommend` / `downloading offline road packs in the phone app.`, ja `より詳しい案内のため、スマホアプリで` / `オフライン道路パックのダウンロードをおすすめします。` (v0.5.4 wording)). Every text container is centred by measured width (`x = floor((576 − textW) / 2)`), including the bottom B+ hint (`Double-tap: exit`, y=252 · tc1).
10. **Overseas road sketch — OpenFreeMap live z13 (v0.5.2)** — overseas (outside Korea) the app fetches **only the z13 tiles intersecting the sketch bbox** (1–4 tiles · concurrency ≤ 2 · no 3×3 bulk fetch · no z14/z15 for this layer — v0.9.1 adds a separate z14 detail layer, see item 25), extracts the `transportation` layer's five arterial classes (`motorway/trunk/primary/secondary/tertiary`, `ramp` → `*_link`), simplifies with Douglas-Peucker 20 m and draws the existing 288×144 4-bit sketch. Only the minimal `pbf` + `@mapbox/vector-tile` parser is bundled (no MapLibre). **Dot sketch shown immediately → replaced by the road sketch** (kept on failure/offline); no re-request on 15° rotation (memory + the general 20 MiB LRU tile cache reused); a request generation number and AbortSignal keep late responses from overwriting the current sketch. One origin added to the whitelist: `https://tiles.openfreemap.org` (data © OpenStreetMap contributors, ODbL · OpenFreeMap · OpenMapTiles).
11. **Offline road packs + phone settings screen (v0.5.2)** — small arterial packs for **15 overseas travel destinations** (Tokyo · Osaka · Kyoto · Fukuoka · Taipei · Hong Kong · Singapore · Bangkok · Paris · London · New York · Sydney · Rome · Madrid · Berlin) are prebuilt under `roads/regions/` (15 regions · 38 bundles · 760 tiles · 352,537 lines · **2.90 MB gzip**, same encoding and DP 20 m as `roads/kr`). The phone WebView has a separate **`[오프라인 도로 팩]`** section (distinct from diagnostics and routing settings, high-contrast dark, AA 4.5:1+) with the `자동 도로 정보 받기 (OFM 실시간)` ON/OFF toggle, `사용량 / 50.0 MB`, per-city flag · name · expected size · `저장됨` badge · `% / MB` progress · `다운로드` / `다시 받기` / `삭제` buttons and the `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles` credit. The store is a **separate IndexedDB `toilet-nav-offline-roads` (50 MiB cap)** and best-effort (the OS may clear it; just download again). With the toggle OFF no live request is sent — only saved offline packs are used.

12. **Stability & clarity patch (v0.5.4)** — from the four-agent v0.5.3 audit: one serial SDK transport executor for every create/rebuild/`textContainerUpgrade`/image/loading-dot send, with a screen generation (`pageEpoch`) checked before each SDK call so late work from a previous screen can never overwrite the current one, and latest-render coalescing; list taps resolve against the exact rows drawn on the glass (`displayedEntries`); reroute refusal or failure keeps an existing route and shows a short notice (`18초 후 재탐색 가능`, `재탐색 한도 · 경로 유지`, `연결 안 됨 · 경로 유지`, `재탐색 실패 · 경로 유지` …) instead of falling back; navigation requests are owned by `navEpoch` + a request id; the exit dialog and OS-menu generation are guarded and a failed rebuild/text upgrade resets and re-applies the screen; overnight closing rules (`Fr 20:00-02:00 off`) apply to the following day; the road cache key includes the sketch span; corrupt cached packs are deleted and fetched once more; turn guidance is split into two 156 px lines (direction word / distance phrase) with no truncation; list rows are `25m · name · status · tag` at `LIST_Y` 48; the `주변에 없음` screen re-searches after moving 100 m and 15 s; the detail body order is status → hours → tags; message cards carry a one-line next action; the phone diagnostic page is localised (ko/en/ja); the phone companion map keeps its DOM and shows `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`.
13. **Cache & storage redesign (v0.6.0)** — the 20 MB on-device cache (`toilet-nav-cache`, DB v2) keeps a small `meta` store,
    `stats` byte counters and a `[layer, at]` index cursor, so each `put` reads one stats record and evicts oldest-first instead of
    calling `getAll()` over the whole cache; existing v1 entries are migrated in place. The 50 MiB offline road-pack store
    (`toilet-nav-offline-roads`, DB v2) tracks bundle sizes in counters (no `getAll`/`slice` per bundle), stages city downloads
    (`beginPack` → `commitPack` / `abortPack`) and cleans up orphan bundles; storage-quota errors show a dedicated message and
    IndexedDB failures fall back to memory-only. Korean `roads/kr` bundles are decoded once into a 12-entry / 8 MiB LRU, OFM tile
    decode memory is capped at 48 tiles, and a failed TileJSON lookup retries after 60 s. Opening-hours next-change is computed
    from rule boundaries (no 11,520-step minute loop), and the Korea boundary (`KR_BBOXES`) no longer includes Tsushima or Kyushu.
    Phone road-pack screen: progress announced with `role="status"` / `aria-live="polite"`, flag emoji `aria-hidden` with the
    country name beside the city, 44 px touch targets; `redactSecrets` regression tests cover timeout, JSON-parse and stack errors.
14. **Simplified & Traditional Chinese, phone language bar, feedback links (v0.6.1)** — complete zh-Hans · zh-Hant dictionaries
    (157 keys each) for glasses, phone and companion screens plus Chinese maneuver instructions and the 15 offline-pack city names
    (东京/東京 …), all checked against the measured G2 font table (156 px turn column, 560 px list rows ≤ 63 bytes, 8-line detail,
    500 px message cards, centred 2-line loading notice, 32-byte menu labels). The phone language bar (`src/ui-lang.ts`) stores
    Auto or one of the five languages in Even Hub host storage (`tn.ui.lang.v1`, browser `localStorage` fallback) and applies it
    immediately to every phone section and — through `ToiletGlassesPlugin.setLang` — to the glasses screen on display. The phone UI
    bottom and the web companion footer link the **5-language Google Form** and **GitHub Issues** (new tab, no personal contact
    details; nothing is sent unless the user opens them). `.github/ISSUE_TEMPLATE/` now has `bug_report.yml`, `data_issue.yml`
    (toilet data: location · hours · fee · wheelchair · changing table · access · closed/missing) and `feature_request.yml`, with
    `config.yml` disabling blank issues and pointing to the feedback form, SECURITY.md and the privacy policy.
15. **Save roads around your current location — worldwide offline pin (v0.6.2)** — one tap on the phone (`오프라인 지도` →
    `내 주변 바로 저장`) reads the current GPS position and stores the OpenFreeMap **z13** road tiles around it — centre tile + 8
    neighbours (3×3 = up to 9 tiles, about 0.13° across) — into the on-device offline store (`toilet-nav-offline-roads` v2, 50 MiB
    cap) as a pin `local-pin:{latGrid}:{lonGrid}` (0.02° grid ≈ 2.2 km; atomic staging, concurrency ≤ 2, 8 s per tile). No server
    storage or cost. `loadRoadLinesAround` uses a saved pin after the built-in Korea pack / 15 city packs and before live
    OpenFreeMap, so the road sketch appears offline anywhere; in Korea the built-in `roads/kr` pack still wins (the card says
    `한국은 기본 도로 팩에 포함돼 있어요`). The phone also shows missing-location / low-accuracy (> 300 m) notices, tile progress,
    quota-full (`저장 공간이 부족해요`) and failure messages; saved pins (time · tile count · size) can be deleted. Attribution
    `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles` is unchanged.
16. **Phone UI overhaul (v0.6.2 · 5 languages)** — the header now has the app name, version and a 3×2 language grid (Auto + the five
    languages). The 6-step diagnostic is a one-line collapsible summary — collapsed by default when everything is fine
    (`✓ 안경 연결 정상 · 상세 보기`) and auto-expanded on a warning or failure. Section 1 `오프라인 지도` puts a capacity gauge
    (`사용 중 X.X / 50 MB`) above card A `내 주변 바로 저장` (전 세계 어디서나) and card B `여행지 도시 미리 받기 (15개 도시)` (live toggle +
    collapsible city list). Section 2 `도보 경로 (선택 사항)` switches between `기본 직선 안내 (무료 · 키 불필요)` and
    `본인 키로 실제 도보 경로 (ORS / TMAP)` with the key-saved green badge at the top. Section 3 `피드백 · 정보` links the Google
    Form, GitHub Issues, the privacy policy and the attribution page. All controls ≥ 44 px, dark WCAG AA tokens only.
17. **Stability patch — 4-person feature audit P0 ×7 + core P1/UX (v0.6.3)** — offline saves are now **generation-staged**
    (`beginReplacement` → `putReplacementBundle` → `commitReplacement` / `abortReplacement`), so a failed, cancelled or over-quota
    re-save keeps the existing pin or city pack intact, with operation-generation checks against late writes/aborts. The language
    buttons pause (with a one-line note) while a save or download is running. The walking-route switch is a saved mode
    (`tn.routing.v1.mode`): in `기본 직선 안내` (`basic`) mode **0 external ORS/TMAP requests** are made even with a saved key (v0.7.1 notice alignment: that is 0 walking-route API calls, not 0 network — nearby toilet data, map tiles and road data are still fetched), and
    switching from key mode cancels an in-flight request. A memory-only storage downgrade (after one limited retry) shows a warning
    banner in 5 languages. Privacy policy/checklist state the manual `내 주변 바로 저장` OpenFreeMap request separately (anywhere,
    including Korea, independent of the auto toggle) and the pin's quantised on-device centre. `MiB` units, `저장` wording, two-step
    pin-delete confirmation, status summary `role="status"`, no auto-expanded city list, real tile-count progress, Korean
    empty-pack fallback; all four info links open in a new tab with `noopener noreferrer`.
18. **Hotfix — walking-route mode restored on restart (v0.6.4)** — the phone section is mounted before the Even Hub bridge
    returns, so `routingSettings.load()` runs after mount. The walking-route view had captured the mount-time mode (the default
    `기본 직선 안내`) and `refresh()` read that stale value, so every plugin restart showed `기본 직선 안내` even with a saved key
    and saved `mode: 'key'`. `refresh()` now reads `deps.settings.mode` (the store) directly; the radios persist the mode via
    `setMode` and the saved mode (key, key-only old install, or saved basic) is what you see when the plugin reopens.
19. **Hotfix — live distance while moving (v0.6.5)** — the remaining distance and dial now tick down as you walk without
    tapping reroute. `routeRenderKey()` buckets the next-turn and remaining distances in 2 m below 100 m and 5 m from 100 m
    (was 10 m); straight mode re-renders texts and the dial whenever the displayed distance bucket changes (2 m/5 m) while the
    road-line refetch and sketch rebuild stay on the 8 m / `centerKey` gate; location updates ask for `distanceFilter: 2`, and
    a 2 s backup poll calls `getAppLocation({ timeoutMs: 2000 })` on the move screen only when no push arrived for 2 s
    (stopped when leaving the move screen). `openMove()` and reroute use a fresh location when the bridge provides one.
20. **Stability patch — 3rd 4-person usability audit (v0.7.1 Beta)** — P1 + agreed audit items (no Public submission, public
    contact left blank, automatic reroute v0.8.0 deferred, no blanket dial-frequency raise, OFM live-map default unchanged).
    ① **Request cancel ↔ trip lifetime split (F-01)**: double-tap back from the move screen only drops the view; an active route
    stays and re-entering the same facility resumes it with 0 new requests. Selecting another facility or returning to the list
    ends the trip. While rerouting the hint reads `재탐색 중 · 더블탭: 상세 (경로 유지)` (5 languages). ② **Settings/consent
    race guard (F-05)**: `settingsRevision`, `consentRevision`, `tripEpoch` and `requestId` are checked again before applying a
    response; consent withdrawal, key deletion, provider change and timeouts (`Promise.race`) discard late responses and never
    send a new request automatically. The phone routing view adds a `동의 철회` button. ③ **Missing-accuracy safe policy
    (F-02)**: unknown accuracy shows `~` · `위치 약함` with dead-zone/outlier gates and needs 4 consecutive fixes to confirm
    arrival; the `distance − accuracy ≤ 20 m` paradox is removed (subtraction only with good accuracy ≤ 15 m). ④ **Location delay
    guidance (F-03 · F-18)**: `위치 갱신 지연` (3–5 s) → `위치 확인 중` (5–10 s) → `위치 보정 중` (≥ 10 s) → `위치 복구` (3 s);
    poor no longer freezes the `~NNm` display (10 m step); first push in `PUSH_DEAD` clears back-off at once. ⑤ **`여기서 ○○`
    reachability (F-10)**: a `maneuverPhase` separate from the displayed number shows `여기서 우회전` only within 5 m of a turn
    with a trusted fresh fix. ⑥ **Diagnostics (F-04)**: stream phase, back-off, resubscribes and BLE fixes per minute in the
    phone diagnostics. ⑦ **Stationary symmetry (F-11)** — displayed distance stays frozen while `잠시 멈춤`. ⑧ **Dial label
    (F-09)** — `회전까지` / `목적지까지` under the dial number (5 languages, 132 px). ⑨ **Width · units (F-06)** — two-line
    arrival lines, `1km` at the 1000 m boundary, imperial ft/mi in route mode for en-US, unused `findingRoute` removed.
    ⑩ **Minimal UX recovery** — location-unavailable card action (`폰 설정에서 위치 권한을 켜 주세요`, F-07), key-setting
    banner on the phone when the glasses hit a missing key and immediate hint refresh on key save (F-14), off-route suspicion
    `경로 확인` with no auto reroute (F-12), roaming note and the `basic`-mode note stating 0 walking-route API calls — not 0
    network (F-19), hint text color 2 (F-17), loading offline-pack recommendation only on first run / no stored pack (F-16).
    ⑪ **Map legibility (2안, #55093 · #55347 · #55221 · #55226)** — self marker is a filled arrowhead ▲ with a 1 px black halo
    only with a fresh heading (heading-up) and switches to the double ring ◎ in north-up; the toilet is a 19×13 black `[WC]`
    badge with 5×7 pixel letters; a 1-line legend in 5 languages (`▲ 나 · [WC] 화장실`, `◎` when north-up, `· 굵은 선=경로`
    on routes) sits on the sketch notice / attribution line (≤ 572 px). Roads use real widths (`ROAD_WIDTH_M` ÷ `spanM / width`,
    2–22 px): 2-pass casing (8/6/5) + dark surface (2/1, clean junctions) + dashed centre line (5) on wide majors; route
    `ahead` = black halo + 15 · 3 px with black direction chevrons every 27 px; passed 7 · 2 px; circular `N` compass badge
    at top-right (266,22) r=13 rotating with `northDeg` replaces the thin north arrow.
21. **Off-route semi-automatic reroute (A안) + opt-in automatic reroute guard (v0.8.0 Beta)** — no Public submission, public
    phone number left blank, gesture contract v1 (B+) unchanged, automatic reroute stays **OFF by default**.
    ① **Off-route state machine** — a trusted fix (accuracy ≤ 15 m) ≥ 30 m outside the route for 10 s continuously sets
    `offRoute`; it clears only after 2 consecutive fixes ≤ 20 m (hysteresis; 20–30 m keeps it). No timer starts while
    `paused`, indoor-fixed (> 50 m) or `locating`. The tracker reports `offRouteDistanceM` (true shortest distance) and
    `nearestPoint`. ② **A안 inverted top band banner** — a bright (15) 100 %-wide band at the top of the 288×144 sketch
    (y=0..23) with **black 0-pixel text** from a generated bitmap font (`scripts/gen_banner_font.py` →
    `glasses/banner-font.generated.ts`) in 5 languages: `경로 이탈 40m · 탭=재탐색`, and after the auto limit
    `자동 재탐색 3회 완료 · 탭=재탐색`. The circular `N` compass automatically drops to (266,38) below the band, and the
    `[WC]` badge and self marker are clamped below it. ③ **Local return dotted line** — a brightness-15 dotted line from self
    to the nearest point on the route (0 API calls). ④ **Tap = reroute · Double-tap = details (route kept)** — the tap runs
    the existing `requestWalkingRoute` flow with the same race guards and keeps the old route on screen (`재탐색 중 · 더블탭:
    상세 (경로 유지)`). ⑤ **Opt-in automatic reroute (default OFF)** — a phone toggle `자동 재탐색`
    (`tn.routing.v1.autoReroute`) with a triple safety guard: ≥ 35 m · 10 s with a trusted fix and not paused/indoor/
    locating · 30 s minimum cooldown · max 3 per trip (`tripEpoch`), then auto calls stop and the banner falls back to
    semi-automatic. Auto requests use a separate budget from the 3 manual reroutes, are ignored without a key/consent, and
    make **0 automatic API calls** when the toggle is OFF. ⑥ **Diagnostics** — `autoRerouteCount`, `manualRerouteCount`,
    `offRouteEvents`. ⑦ **Double-tap hint guidance (#55511)** — every move-screen hint states what double-tap does
    (`상세`/`뒤로`), 5 languages, ≤ 572 px.

22. **Navigation-grade heading engine (v0.8.1 Beta)** — no new permission, SDK or network call; v0.8.0 behaviour untouched.
    P0: the old sin/cos heading average stayed stuck at the old angle for an exact 180° reversal (α<0.5) —
    replaced by shortest-angle interpolation `θ' = wrap360(θ + α·δ)`. New pure engine `core/heading/`: adaptive τ filter
    (2.5 / 1.2 / 0.7 s, α capped at 0.55, Δt clamped 0.25–5 s) · turn-detector 2-fix snap (90° corner in 2 fixes,
    180° held once then snapped; low-confidence ≥ 45° jumps rejected) · state machine TRACKING / HOLD / NORTH / RECOVERING
    (HOLD `clamp(2.2·median(Δt), 4, 7)` s instead of an instant north-up drop · NORTH min hold 1.5 s · direction released
    15 s after a confirmed stop · re-acquisition after 2 consistent fixes ≤ 30°) · heading freshness separated from location
    freshness (a repeated old course while standing is ignored) · conservative displacement fallback (default OFF, ≥ 12 m
    + accuracy/speed gates, never 3 m). Urgent dial refresh only for important events (snap · next step · `곧→여기서` ·
    ▲↔◎ · off-route/reroute change) with a 1,000 ms floor and an extra 60 KB/min (32 KB burst) budget — the sketch stays at
    5 s. Inside 5 m of a turn the dial number is cleared and its label becomes `여기서` (5 languages). Direction guidance
    `방향 잡는 중` / `몇 걸음 걸어 보세요` (5 languages, 156/572 px) while the direction is being acquired.

23. **Stage-0 WebView sensor probe (v0.8.2 Beta)** — diagnostic only, default OFF, no new permission/SDK/network host; `fix.heading`, `HeadingEngine`, off-route detection and auto reroute are untouched (`compassFusionV1` stays `false`). `src/companion/compass-probe.ts` is an isolated manual probe: feature detection (`DeviceOrientationEvent` · `requestPermission` · `deviceorientationabsolute` · `isSecureContext` · platform/WebView summary without the raw UA) and a 10 s sample run (alpha/beta/gamma/absolute · `webkitCompassHeading`/`webkitCompassAccuracy` · sample count · mean Hz · median/p95/max gap · max consecutive missing · absolute ratio · accuracy stats · ranges · first-event latency · screen angle). `requestPermission()` runs synchronously only inside the explicit button click and at most once per controller (0 auto requests · 0 re-requests after denial/error); non-secure context → `insecure` with 0 requests; values stay in memory (screen + copy), raw JSON ≤ 24 samples, no raw UA. The phone diagnostic screen (inside the collapsible details) gains a `센서 프로브` card: `[나침반 센서 테스트]` → result rows + `[원시 JSON 복사]`, `GPS 방향만으로 계속 동작해요` on denied/unsupported/insecure, 5 languages, 44 px, aria-label.

24. **Phone compass fusion — plan A (v0.9.0 Beta, opt-in, default OFF)** — code gate `compassFusionV1` = `true`, user toggle `나침반 방향 사용` in the phone `방향` section (default OFF, key `tn.heading.v1.compassEnabled` — only the on/off choice is kept). `companion/compass-sensor.ts` subscribes to **`deviceorientationabsolute` only** (never `deviceorientation`), accepts `absolute === true` + finite `alpha` only, heading `wrap360(360 − alpha + screenOrientationAngle)`, 12.5 Hz downsample + EMA, pauses on hidden, iOS disabled (GPS only), 2 s no-event → unsupported (0 re-requests), memory only. `core/heading/compass-fusion.ts`: 3 s hand-held hysteresis (screen visible + beta 8–82° · |gamma| ≤ 40°, instant off when screen off or extreme tilt — silent GPS fallback); STOPPED → w_cmp 0.80 / GPS 0.00, SLOW (0.3–0.7 m/s) → w_cmp 0.65 / GPS 0.25 (R ≥ 0.65), fast walking → w_cmp 0; `|gps − compass| > 45°` ×3 → 20 s cooldown + phone-only figure-8 hint. `HeadingEngine.updateCompass()` bumps a separate `headingRevision` (raw `fix.heading` untouched, `fixSeq` unchanged), defers the 15 s stationary NORTH release only while compass is valid, and follows a 90° standing turn within 2 s (dial urgent floor 1,000 ms kept). Glasses show `폰 나침반` in the basis line only when compass-only. Denied/unsupported → toggle back to OFF + `GPS 방향만으로 계속 동작해요`. No new permission, SDK or network host.

25. **z14 detail sketch + MoveInteractionModel (v0.9.1 Beta)** — `MAP_POLICY` (z14 only · ≤4 tiles · concurrency 2 · detail cache layer `ofm-detail` capped 6 MiB · session memory 8 MiB · allowZoom15 false · building ≥30 m² · screen area ≥9 px² · **max 120 buildings / 8,000 vertices** · minor roads min 2 px · park 1 · water 2 · building fill 2 / outline 4 · label max 1 · min 11 px · adaptive scale bar 25/50/100 m · flags `detailSketchV1` · `ofmDetailKoreaV1`). `data/ofm-detail.ts` parses only building / park+landcover green / water / minor·service·footway·pedestrian·path (5 m simplify) / label candidates (station or road name) — **POI never drawn**. `loader.loadDetailSketchAround` fetches z14 detail **in parallel on top of** the existing `roads/kr` (Korea) or OFM z13 supply when the automatic road layer is on; failure → base arterial sketch stays (no blank screen). `core/roads.ts` `buildDetailGeometry()` applies screen-area filter + caps; `glasses/sketch.ts` draws the detail layer, bottom-left adaptive scale bar and a 12 px bitmap-font label (upright, overlap-avoiding, skipped when a glyph is missing). `glasses/move-interaction.ts` `resolveMoveInteraction()` is the single source for hint/banner/menu/tap: `더블탭: 뒤로` in 5 languages; **route walking tap = view toggle (map ↔ direction card, `direction-view.ts`) fixed** — tap never reroutes; reroute/back/detail/refresh in the OS menu (뒤로 → 경로 재탐색 → 상세 → 새로고침, `refreshMove` makes 0 routing API calls); off-route banner `경로 이탈 45m · 메뉴=재탐색`. Opt-in auto reroute (default OFF) + triple guard unchanged, heading-up default kept (`tests/v091-detail-map.test.ts` 34; suite 64 files / 975 tests).

26. **v0.9.2 Beta — v0.9.1 audit P1 patch (9 bundles)** — ① **Detail request state contract** (`DetailLoadResult` ready/partial/empty/failed/disabled; per-tile `ok/empty/failed` + bbox; tile-key backoff 30 s → 2× → 300 s + plugin area-key cooldown; `detailAutoLive` gate → 0 calls while automatic roads are OFF; in-flight response discarded after OFF; snapshot `detailState`/`detailMissingTiles`/`detailRetryAt`/`detailCache`). ② **Partial tile coverage** — only succeeded tile bboxes count as covered; failed tiles stay `missing` and are retried on entry; a failed request keeps an existing detail that still covers the current point. ③ **Cache budget layer** — `cache.ts` per-layer caps (`ofm-detail` 6 MiB independently of the shared 20 MiB LRU; LRU within the layer; oversized item rejected without self-eviction; restored from IndexedDB stats after restart; `enforceLayerCap` on the first detail request; failed `put` → rollback). ④ **Direction card geometry** — CY 48 · ring 42 · arrow R ≤ 43 (0°/90°/180°/270° no clipping/overlap); with the off-route banner the available band (26..94) is computed → centre 60 · arrow R 34. ⑤ **Off-route banner on the direction card** — top 24 px band, same text as the map banner (`경로 이탈 45m · 메뉴에서 재탐색`, 5 languages, banner font 146 glyphs). ⑥ **Route menu escape** — 뒤로 / 경로 재탐색 / 직선으로 전환 / 위치 새로고침 (duplicate `상세` removed, switch-to-direct restored, item 4 = location refresh, 0 API) + `길게: 메뉴` discovery hint while off-route (disappears after opening the menu). ⑦ **Privacy alignment** — PRIVACY.md + site/privacy.html narrative now states z14 detail tiles are requested in Korea too while the automatic road layer is on (and the 6 MiB layer cap). ⑧ **Tests** — `tests/v092-p1-regression.test.ts` (41); suite 65 files / 1,016 tests. ⑨ **Verification gate** — DZ-23 · DZ-25 · DZ-24 re-checked in code → P2 (promote only on real-device misdirection); DX-03 fixed. Also D-06 label fallback (`name:en`) and D-02 scale-bar black backing.
27. **v0.9.3 Beta — tap view-switch immediacy (urgent sketch)** — `ImageTask.urgentSketch` + `viewSwitchUrgent` raised only in the `handleTap()` `toggleView` branch: the next sketch (direction card or map sketch) skips the 5,000 ms Slow sketch tier within a `SKETCH_SWITCH_MIN_MS = 300 ms` floor and a dedicated view-switch token budget (`UrgentImageBudget` · burst 20,736 B × 2 = 41,472 B · refill × 12 per minute = 2 per 10 s · separate from the 60 KB/min dial urgent budget · consumed on a successful send only and only when earlier than the 5 s tier). Budget empty → existing 5 s tier fallback (ping-pong bounded). `userActionRender` one-shot bypasses the 600 ms Fast text tier for that render only (hint flips `탭: 방향 보기` ↔ `탭: 지도 보기`, 5 languages). Flag cleared on the one send (success/discard) or rebuild/stop; other paths keep the 5 s sketch tier and 600 ms text throttle. No extra view marker on the glasses (dirState badge width 77–100 of 156 px; second line is live status). Tests `v093-tap-switch-latency.test.ts` (10; suite 66 files / 1,026 tests).

28. **v0.9.4 Beta — standalone launch guide (B안) + last-location fallback (절충안)** — G2 alone launch: the first `getAppLocation` (4 s) failing shows the `위치 잡는 중…` card (`휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요`, hint `더블탭: 종료`) and retries every 3 s (max 5 / 15 s); a push or retry success opens the list, a bridge permission error shows `위치 권한이 꺼져 있어요` (auto-retry stops), and after the retry window `폰에서 앱을 한 번 열어 주세요` (tap restarts the retry loop · double-tap exit). New `glasses/location-guide.ts` (`LOCATION_GUIDE_CARDS` · `classifyLocationError` · `isLastFixUsable` · `startRetryExhausted`) + `config.ts` `LOCATION_FIRST_REQUEST_MS 4000 · LOCATION_RETRY_INTERVAL_MS 3000 · LOCATION_RETRY_TOTAL_MS 15000 · LOCATION_RETRY_MAX_ATTEMPTS 5 · LAST_FIX_STALE_MS 30000 · LAST_FIX_MAX_AGE_MS 600000 · STALE_RETRY_INTERVAL_MS 3000` + `core/location/source.ts` `lastError()` capture. Last-location fallback: after 30 s without a fix a silent probe runs; if it fails and the last fix is ≤10 min old the list shows the `마지막 위치 기준` header badge + status line `위치 다시 잡는 중… 탭: 다시 시도` (y 212, tap = retry now) with 4 rows, detail hint prefixed `마지막 위치 기준 ·`, a 3 s background reacquire loop clears the badge on a new fix, and after 10 min the `폰에서 앱을 한 번 열어 주세요` card returns. Memory only — location is never stored (a fresh launch shows the guide card). 5 languages. Tests `v094-standalone-guide.test.ts` (24; suite 67 files / 1,050 tests).
29. **v0.9.5 Beta — version bump only (no functional change)** — the same v0.9.4 app republished as v0.9.5 so the Even Hub Change log can be replaced with plain-language notes; no new permission, SDK or host, nothing new sent or stored, Store listing unchanged.
30. **v0.9.6 Beta — passed-route 25 m tail** — on the small monochrome sketch the whole walked path looked cluttered, while erasing it entirely lost the sense of direction after a corner; the walked path (`route.passed`) now keeps only the **last 25 m behind the current position (progress point), in real geographic distance**. New `config.ts` constant `SKETCH_PASSED_TAIL_M = 25` · `core/roads.ts` `trimPassedTail(points, maxM)` (walks the polyline backwards with haversine metres, interpolates the cut point on the segment so the tail is exactly 25 m · a route shorter than 25 m keeps everything from the start · 0 m after departure → empty array, no line drawn) · applied in `buildRouteSketchModel()` as `passedPts = trimPassedTail([...pts.slice(0, seg + 1), opts.state.snapped], SKETCH_PASSED_TAIL_M)`. Metres rather than pixels, so the tail length is the same at any zoom/scale (spanM 150–600) and in heading-up/north-up. The route ahead `route.ahead` (5 px black halo + 3 px brightness 15 + chevrons + next-turn ring) and the passed style (brightness 7 · 2 px) are unchanged; straight-mode dotted line and the arrival state show no regression. Tests `v096-passed-tail.test.ts` 16 (68 files / 1,066 tests total). No new permission, SDK or host; nothing new sent or stored; `PRIVACY.md` content unchanged (version reference only); Store listing unchanged.

## Architecture

```
                    ┌──────────────────────────── phone (Even Hub WebView, G2 build) ───────────────────────────┐
                    │  src/companion/location.ts   getAppLocation / startAppLocationUpdates (memory only)        │
                    │  src/data/loader.ts ── manifest + geoindex (0.25° cell→packs) ─▶ nearby packs ─▶ gzip packs │
                    │         │  sources: GitHub Pages → jsDelivr fallback · cache: IndexedDB 20 MB LRU          │
                    │         │  3–5 s host timeout / 15 s total · cache-first for hashed & tagged files          │
                    │         ├─ odbl/geoindex  40,530 cells → 446 packs · 130,979 B gz      (0.25°, v0.5.0)      │
                    │         ├─ odbl/          533,304 facilities · 446 packs · ODbL 1.0          (212 regions)  │
                    │         ├─ public-seoul/    4,579 facilities ·   5 packs · KOGL Type 1      (Korea only)   │
                    │         └─ roads/kr/      283,713 ways · 87 bundles (3.36 MB gz) · ODbL 1.0 (lazy per tile)│
                    │  core/: pack.ts → geo.ts → opening-hours.ts → dedupe.ts (in-memory display grouping)        │
                    │  glasses/view.ts (text) · glasses/sketch.ts (288×144 4-bit image, 2 px/byte)               │
                    └─────────┼──────────────────────────────────────┼────────────────────────────────────────────┘
                              │ Even Hub bridge (text containers)    │ updateImageRawData (4-bit sketch)
                              ▼                                      ▼
                    ┌────────────────────── Even Realities G2 glasses (576×288) ──────────────────────┐
                    │  List:  120m · Hours-based open · Free  /  400m · Hours unknown                 │
                    │  Detail → Move: ↗ 120m + road sketch  →  Arrived · look around      (double-tap = exit) │
                    └────────────────────────────────────────────────────────────────────────────────┘
```

**Phone computes, glasses display.** The G2 has no GNSS: location and heading come from the phone WebView; the glasses only draw
the list, detail and sketch. The G2 build does not include MapLibre or request `tiles.openfreemap.org`.

31. **v1.0.0 Beta — integrated live-navigation patch** — one Beta package (`build/toilet-nav-v1.0.0.ehpk`, 207,813 bytes) carrying all 14 approved items, each with a rollback flag in `DEFAULT_FEATURE_FLAGS`: ① `adaptiveSketch` sketch 3,000 ms · 3 m · max wait 6,000 ms (15° rotate kept) ② `urgentSketch` 1,500 ms floor · 41,472 B/min · 20,736 B burst — large turn (≥45°), imminent turn, off-route, reroute, destination change; 5 s fallback when BLE is congested ③ `unifiedScheduler` shared 550 KB/min image budget · latest-wins queue · stale `journeyId` jobs dropped ④ `fastLocationFallback` poll 1,500 ms · backup poll gap 2,000 ms ⑤ `autoHeadingFusion` displacement heading on by default ⑥ `compassPrompt` one-time opt-in card on Android `deviceorientationabsolute` devices at the first move start (tap = accept, double-tap = skip, `compassEnabled` default stays OFF) ⑦ `unifiedNavView` default view `map` (sketch always visible), direction card is the tap fallback ⑧ `adaptiveTurnDistance` stepped countdown (≥100 m→10 m · 30–100 m→5 m · 10–30 m→2 m · <10 m→1 m · poor conservative) · imminent 30 m · `here` 5 m + accuracy ≤25 m + 2-fix consistency · 5-language `Turn right soon` / `Right here` ⑨ `freshnessUI` `위치 갱신 중` · `GPS 지연 · N초 전` · `위치 신호 대기` · `위치 갱신 완료` + separate last-fix and last-BLE-send timestamps ⑩ `autoRerouteDefault` default ON when unset · `max(35 m, 2×acc)` · no reroute during heading HOLD · one in flight · 40/50 daily auto cap (10 reserved for manual) ⑪ `localRejoinHint` off-route banner with a local rejoin arrow (8-way, `경로 이탈 40m · 복귀 방향으로 ↘`, 0 API calls) ⑫ `arrivalV2` 30 m near · 15 m `Check the entrance` · 2 consistent fixes or user confirmation (`도착 확인`) → arrived · poor accuracy stays `목적지 근처 · 위치 확인 중` ⑬ `voiceHaptic` capability detection · 5-language copy · vibration patterns — default OFF ⑭ `quickDestinationSwitch` menu `Closer toilet` → confirm (tap = switch + immediate straight-line guidance, double-tap = cancel, 0 API calls, never automatic). New tests `v100-live-nav.test.ts` 46 + `v100-plugin.test.ts` 21 → 70 files / 1,133 tests · `tsc --noEmit` 0 · Python 62 tests OK · layer separation 0 · public audit 0 hits. No new permission, SDK, external host or paid service; store status stays Beta (no Public submission); store listing untouched; `PRIVACY.md` adds only the 1-bit local flag `tn.heading.v1.compassPromptShown`.

32. **v1.1.0 Beta — pocket navigation + speed-adaptive guidance engine** — one Beta package (`build/toilet-nav-v1.1.0.ehpk`, 216,751 bytes) for the user's two pain points: phone screen off and fast walking / running. P0 (all default ON, each with a rollback flag in `DEFAULT_FEATURE_FLAGS`): `pocketModeV1` OLED all-black (`#000000`) Pocket Mode auto-enters with active navigation, locks touches until a 1.2 s hold, shows only dim low-burn-in text (`#2a2a2a`) and tells `Keep phone screen on` once at start / resume, with manual exit/re-enter; `wakeLockV1` Screen Wake Lock (feature-detected, `unsupported`/`denied`/`error` fallbacks never throw or fake success, released on stop, reacquired on return); `pocketHiddenPolicyV1` hidden grace 1.5 s → `BACKGROUND_RISK` (`화면이 꺼져 안내 지연`) → on return `RECOVERING` resync (wake lock, compass sensor, fresh location, `위치 다시 맞추는 중` until a fresh valid fix); `locationFreshnessV1` speed-aware freshness thresholds (WALK 3/5/10 s · FAST 2/3.5/7 s · RUN 1/2/5 s) + source resume guard; `speedProfileV1` WALK 1.3 / FAST 1.7–2.5 / RUN 2.5–4.0 m/s with hysteresis (1.7↑1.5 s · 2.5↑1.0 s · 2.2↓3.0 s · 1.4↓3.0 s · stop 0.3↓2.0 s) and low-confidence hold (`SpeedSampler` rejects only > 12 m/s, so 4.0 m/s is fine); `ttcManeuverV1` time-to-turn staging 12/5/2 · 14/6/2.5 · 15/6/3 s with a per-turn stage latch and `여기서 ○○` still gated by ≤ 5 m + accuracy + 2-fix; `blePriorityV1` latest-wins BLE priority queue — the 20,736 B sketch is suppressed when TTC ≤ 3 s or for critical status; `runUiV1` RUN large arrow + `남은 N초` + distance + status line and FAST arrow-forward emphasis in 5 languages (ko/en/ja/zh-Hans/zh-Hant; no Spanish). P1 hooks default **OFF** until real-device validation: `adaptiveEmaV1`, `positionPredictionV1` (display-only — never used for arrival, off-route or turn completion), `speedHeadingFusionV1`, `sketchLookAheadV1`, `sketchPreRenderV1`. Honest limits: physical screen-off continuous guidance is NOT guaranteed in WebView; GPS `coords.heading` is direction of travel, not head gaze; running support adapts to speed rather than encouraging running. Tests 72 files / 1,198 (`v110-pocket-speed.test.ts` 47 · `v110-plugin.test.ts` 18). No new permission, SDK, host or paid service.


33. **v1.1.1 Beta hotfix — compass auto-OFF fix** — one Beta package (`build/toilet-nav-v1.1.1.ehpk`) for the v1.1.0 report "compass turned itself off after entering guidance and double-tapping". Root cause: a transient 2 s first-sample timeout was treated as permanent `unsupported`, which auto-disabled the toggle and wiped the saved opt-in (`'1'`), and the terminal latch blocked re-enabling. v1.1.1 separates `userOptIn` (saved preference) from the sensor runtime state: `starting` → first valid sample → `active`; a 2 s no-sample timeout → retryable `stale` (never terminal, never touches the saved setting); bounded retries with backoff 2,000 → 5,000 ms, max 2 automatic retries (3 attempts ≈ 13 s), budget not reset by `start()` (reset on a valid accepted sample or explicit OFF→ON); no retries while hidden; manual OFF cancels pending retries at once; `runId` generation token invalidates stale timers; `paused → visible` re-arms the same sample validation (H8). Only true capability absence (`insecure` · `ios-disabled` · `hasAbsoluteEvent === false` · `target === null` · `denied`) is terminal and may auto-OFF with a clear reason. Phone `방향` section shows an honest 1-line status (checking / using compass / waiting / no signal / paused / unavailable reason) and a 1-line diagnostic counter (received · accepted · rejected · listening) in 5 languages. Tests 73 files / 1,231 (`v111-compass-retry.test.ts` 33). No new permission, SDK, host, paid service or storage. A saved `'1'` already wiped by v1.1.0 cannot be restored automatically — toggle `나침반 방향 사용` ON once after updating.

34. **v1.1.2 Beta — E-70 camera anchor hybrid + phone `self` fix** — one Beta package (`build/toilet-nav-v1.1.2.ehpk`, 220,242 bytes) implementing the 4-person meeting consensus: the glasses route sketch removes the midpoint centering and projects relative to **self as the rotation pivot** — `buildRouteSketchModel({ anchorYRatio })` places self exactly at `(width/2, height·ratio)` for every heading (0.5 → (144, 72) · 0.7 → (144, 100.8); no 65 px arc orbit), and `routeSketchAnchorSpan` sizes the minimum span as `288·d/(144·r−12)` rounded up to 50 m within 150–600 m (3.24·d at 0.7 → 185 m; 4.25·d with the off-route banner → 141 m) with no forced edge clamp beyond. A single helper module `core/navigation/route-camera-anchor.ts` (`RouteCameraAnchor`) runs the anchor state machine behind rollback flag `routeCameraAnchorV1` (default true, never combined with `sketchLookAheadV1`): the first frame of a session is always centered (0.5), a forward anchor (0.7) is targeted only after reliable movement ≥2 s + displacement ≥3 m + speed ≥0.6 m/s (existing speed/reliability signals — never compass heading alone), steps 0.5 → 0.6 → 0.7 (14.4 px per frame) happen only when a real sketch frame is transmitted (suppressed/deferred frames never advance), a short stop (≤0.3 m/s, traffic light) keeps 0.7, a ≥15 s stop or arrival returns to center, the anchor survives nextStepIndex advance and reroute, and low-GPS reliability freezes the timers. Phone companion map (not behind the flag): `center` and `self` are separated (`start({ center, self })`, the initial view centers on self, not the destination), a distinct `.tn-self-marker` dot is added on MapLibre, the fallback `buildSketchModel` no longer draws the user on top of the toilet, and a 5-language `전체 보기 / Fit route` button calls `fitBounds(self, target)` only when tapped (no auto fitBounds). No new hint text, no new permission/SDK/host/storage, Beta status kept. Tests 76 files / 1,269 (`v112-camera-anchor.test.ts` 28 · `v112-plugin.test.ts` 4 · `v112-phone-map.test.ts` 6).

35. **v1.1.3 Beta — v1.1.2 usability-audit P1 fixes (F-01~F-08)** — one Beta package (`build/toilet-nav-v1.1.3.ehpk`, 222,449 bytes, sha256 `71085fdb71e7ebbaa1499114e0a18080182484b66b35c3dcc407fef9e4ff4ec6`). Glasses/phone: pocket-mode manual exit now shows a fixed bottom re-entry bar (`#tn-pocket-reenter-bar`, 48 px `#tn-pocket-reenter-btn`, 5 languages) wired straight to `pocketSession.reenter()` only while navigation is active and pocket mode is off · a dismissible one-time compass recovery notice (5 languages, local 1-bit flag `tn.heading.v1.recoveryNoticeDone`, auto-cleared when the user re-enables compass, never auto-enables it) · z14 detail tiles are kept across anchor 0.5→0.6→0.7 and banner span changes via a geographic coverage containment check (`detailCoverageCovers`), reload only outside or >1.5× wider · the next turn outside the safe viewport is drawn as a crisp hollow edge chevron below the banner inset (model `route.nextTurn` stays unclipped) · hidden gaps never add to the camera-anchor stationary timer (`breakContinuity()` on hidden/handleResume + 5 s gap clamp) and a single speed jitter / `speed=null` no longer resets it (2.5 s continuous movement or 4 m displacement) · phone map shows the selected destination as a distinct WC badge marker (`.tn-target-marker`), the Show-both button is pinned inside the map (`.tn-map-wrap`, 44 px min height) and reads 내 위치와 목적지 보기 / Show both / 現在地と目的地を見る / 查看当前位置与目的地 / 查看目前位置與目的地 · compass `denied` is now a real terminal state (Permissions API, listener SecurityError/NotAllowedError, explicit `requestPermission()` on the user ON toggle — zero retries) · cached road lines stay on screen while a wider-span road fetch is in flight (stale-while-revalidate, dots only with no cached lines). No new features, no new permission/SDK/host; Beta kept. Tests 77 files / 1,308 (`v113-p1-ux.test.ts` 38).

36. **v1.2.0 Beta — G2 FlowDepth Adaptive (F2, k=0.40)** — one Beta package (`build/toilet-nav-v1.2.0.ehpk`, 232,577 bytes, sha256 `9997d414d81612eb40a8c8228ce94ef758c1a44ad40463a2ac379354253206a5`). New `glasses/flow-depth.ts` + `glasses/flow-depth-tilt.ts` + `core/navigation/flow-depth-mode.ts` + `core/flow-depth-settings.ts` (phone toggle) + `phone-flow-depth-settings.ts` (5 languages, default ON). Walking shows F2: gentle perspective k=0.40 · s0=1.10 · ty=12 · yBot=132, vertical [WC] beacon pin (pole min(18, cy−12−6), top margin ≥6 px, ground-badge fallback under 6 px), tapered route ribbon 5→3 px (core 3 px · level 15 · outer 10), up to 3 solid blocks (3–4 px, chosen by drawing and comparing against the protection mask — road/alley raster, route corridor, pin/self/turn circles, distance ticks: 0 px occlusion), 25/50 m distance ticks instead of the scale bar. State machine (no transition animation, 0 extra BLE frames): OVERVIEW (≤0.35 m/s 5 s) and WALK → F2; PRECISION (next turn ≤30 m or dense alleys ≥8/100 m or fast walk ≥1.9 m/s; release >40 m · ≤6/100 m · <1.6 m/s 5 s) → flat E-70 + pin + tapered ribbon + scale bar; RUN (≥2.5 m/s 2 s; release <2.1 m/s 5 s) → flat E-70; FALLBACK (flag off / off-route banner / NaN / size / exception) → v1.1.3 `renderSketchGray4` original bytes; minimum dwell 3 s, RUN/PRECISION entry immediate. Every frame 288×144 4-bit packed exactly 20,736 B, pixels 0..15; `flowDepthAdaptive=false` is byte-identical to v1.1.3. Rollback flags `flowDepthAdaptive` · `perspectiveProjection` · `verticalWCBeacon` · `selectiveExtrusion` · `automaticModeSwitch`; phone `지도 표시` toggle (5 languages) returns to the v1.1.3 flat sketch in one tap. No new permission, SDK, host, paid API or stored personal data (one local 1-bit toggle). Tests 79 files / 1,354 (`v120-flow-depth.test.ts` 42 · `v120-plugin.test.ts` 4).

### Data in this repository (`site/`, data version `2026.12.27.3` + road region packs `2026.12.27.4`)

| Layer (`site/...`) | Contents | Size | License |
|---|---|---:|---|
| `odbl/` (default) | OpenStreetMap `amenity=toilets` (216 country areas queried → 212 region codes) + Korean public datasets with no usage restrictions (MOIS, Seoul Metro, Jeju City, Busan Dongnae-gu, Busan Galmaetgil). **533,304 facilities**, 446 packs | 13.38 MB gzip | **ODbL 1.0** (© OpenStreetMap contributors) — Share-Alike |
| `public-seoul/` (separate) | Smart Seoul Map theme 100106 + Seoul OA-22586 (+ MOIS attribute enrichment). **4,579 facilities**, 5 packs. Never merged into the ODbL database. | 0.16 MB gzip | **KOGL Type 1 (Attribution)** — 2014년 (theme 100106) / 2025년 (OA-22586) notices in `ATTRIBUTION.md` |
| `roads/kr/` | OSM motorway–tertiary roads in Korea: **283,713 ways, 122,093 km**, Douglas-Peucker 20 m, 5,144 tiles of 0.05° in **87 bundles** | 3.36 MB gzip | **ODbL 1.0** |
| `roads/regions/` (v0.5.2) | OSM arterial roads (same five classes + `_link`) for **15 overseas travel-city areas**: **352,537 lines · 760 tiles · 38 bundles** (Tokyo, Osaka, Kyoto, Fukuoka, Taipei, Hong Kong, Singapore, Bangkok, Paris, London, New York, Sydney, Rome, Madrid, Berlin) — same format as `roads/kr` | 2.90 MB gzip | **ODbL 1.0** |

- **Global spatial index (v0.5.0):** `odbl/geoindex.<sha12>.json.gz` — 40,530 cells of 0.25° → 44,746 pack references over
  446 packs (max 4 packs per cell), **130,979 B gzip** (711,701 B raw), content-hashed (SHA-256 prefix verified by the app),
  generated by `scripts/gen_geoindex.py` from every pack's 0.05° `tiles` (145,713 tile entries). All 212 regional `index.json`
  files and all 446 packs are unchanged from `2026.12.27.2`.
- **Korea display set: 11,095 places** = 6,574 Korean ODbL + 4,579 Seoul − 58 grouped in memory on display.
- Pack columns (13): `id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table, source_refs,
  source_updated_at, location_confidence`.
- Each layer has its own manifest, content-hashed pack filenames (`<packid>.<sha256[:12]>.json.gz`) and version snapshots.
- **Data-version rule:** a published tag (`data-2026.12.27.1`) is immutable; corrections are published as a new tag
  (`data-2026.12.27.3`, then `data-2026.12.27.4` for the road region packs) and the app's `DATA_TAG` moves to it.
- The layer split and coordinate gate are enforced by `scripts/verify_layer_separation.py` in CI: zero Seoul KOGL references in
  `odbl/`, zero OSM references in `public-seoul/`, zero shared ids, full pack SHA-256 / JSON / coordinate integrity, per-prefix
  coordinate + timezone gate (Korean public sources must sit inside their box with `Asia/Seoul`) and a region-bbox area cap.

### Data corrections in `2026.12.27.2`

- **9 records excluded** because the source CSV itself had impossible coordinates (not a parsing error):
  `pub:seoul-metro:15` 청량리역, `pub:seoul-metro:38` 역삼역, `pub:jeju:PT0056` 제주 문화예술진흥원 (the 3 found in the
  pre-release audit) plus 6 more found by the new gate: `pub:seoul-metro:143` 송정역, `pub:jeju:PT0073`, `pub:jeju:PT0218`,
  `pub:jeju:PT0286`, `pub:busan-dongnae:40`, `pub:busan-dongnae:84`. They were **not** patched by guesswork — no official
  coordinate was found for them, so they are left out. Report: `reports/coord_gate_odbl.json` in the build output.
- Consequence: the `kr` region bbox is clean again (`33.11–38.59°N, 124.74–130.91°E`); it no longer extends to 66.5°N, so
  Chinese cities such as Harbin/Changchun are no longer classified as `kr`.
- New pipeline gates (`src/toiletnav/coord_gate.py`): per-source-prefix coordinate box + timezone check, timezone presence
  count, and a region-bbox area cap (120 deg², 38 legitimately large/overseas-territory regions allow-listed).

### Data in `2026.12.27.4` (v0.5.2)

- **Overseas travel-destination road packs `roads/regions/` added** — `scripts/build_roads_regions.py` (module `src/toiletnav/roads_regions.py`) fetched five arterial classes per city with **one sequential Overpass request at a time** (4 s apart), built with the same encoding as `roads/kr` (0.05° tiles · 0.5° bundles · DP 20 m · 1e-5° delta). All 15 cities succeeded (no failed city) · 38 bundles · 760 tiles · 352,537 lines · **2,904,782 B gzip**. The catalogue `roads/regions/manifest.json` (19,847 B) lists each region's flag, name (ko/en/ja), bb, centre, size and bundle files with sha256.
- The `odbl/` layer (533,304 facilities · geoindex · 212 region indexes) and `roads/kr/` are **unchanged** (`manifest.version` stays `2026.12.27.3`). The new data tag `data-2026.12.27.4` points at the same commit including `roads/regions/`; the app's `DATA_TAG` now follows it.
- Added `roads/regions/ATTRIBUTION.md` and `LICENSE-DATA.md` (ODbL-1.0 · Share-Alike · sketch-only notice).

### Data in `2026.12.27.3`

- Adds the global spatial index only (`odbl/geoindex.6a608d669379.json.gz`); no pack, region index or facility changes.
  `manifest.geoindex` records the file, SHA-256, 0.25° grid, 446 packs, 40,530 cells, 44,746 references.
- `manifest.version` / `data_version` → `2026.12.27.3`; the `versions/2026.12.27.3/` snapshot is a copy of the unchanged region
  indexes (`unchanged_in_this_version: true` for all 212); older snapshot `2026.12.27.1` was rotated out (kept in its tag).
- **Global coordinate audit of the ODbL layer (533,304 facilities):** all coordinates in range (lat −54.95…79.63, lon −176.65…178.54),
  none at (0,0), no cross-region duplicate coordinates, every facility inside its region's country bounding box, the 9 known
  Korean source typos absent, 171 isolated tiles (>150 km from any other tile of the same region) reviewed — all remote islands or
  deserts with matching time zones, no data-entry spike comparable to the Korean nine. Note: 18 OSM elements in Almaty are filed
  under the `kg` pack because Kyrgyzstan's bounding box overlaps Almaty and the batched fetch assigns by smallest bbox; the
  coordinates are valid and the tile-based index finds them through the `kg` pack.

## Free, zero-cost structure

| Piece | How it stays at $0 |
|---|---|
| Toilet + road packs | Static files on **GitHub Pages** (`site/`, ~18 MB of a 1 GB site allowance); **jsDelivr** mirrors the same bytes as a fallback. No server, no database, no Cron. |
| CI / deploy | **GitHub Actions** (tests + Pages artifact upload). |
| Data updates | Python pipeline in `src/toiletnav/` rebuilds packs from official sources (Overpass API, data.go.kr, Seoul open data). |
| Client | No accounts, no analytics, no developer server. Default mode contacts only GitHub Pages and jsDelivr (0 route API calls). Optional BYOK walking directions use your own free provider key (ORS/HeiGIT or TMAP) sent directly from your phone. |

## Honest limitations

- **Opening hours coverage (measured on this data):** 4.63% of the ODbL layer worldwide, 20.0% of the Korean ODbL layer,
  94.0% of the Seoul layer, **50.2% of the Korea display set** (5,572 / 11,095). Everything else shows “Hours unknown”.
  Status is hours-based; there is no real-time occupancy or fault data.
- **93.6% of facilities have no name** (503,520 / 537,883; Korea display set 43.9%), so list rows rely on distance, direction and tags.
- The default glasses sketch is **not turn-by-turn navigation**; distances are straight-line. Road sketches exist for Korea
  (`roads/kr`), for 15 overseas cities (offline packs `roads/regions/`) and, elsewhere overseas, from OpenFreeMap live z13
  (online · automatic roads ON only); with none of them the dot sketch shows, labelled *No road sketch · straight guide*.
- **Limits of the live road/detail layers:** the z13 layer carries arterial classes only (no alleys) and is overseas-only (plus
  Korea when the `roads/kr` pack cannot be loaded); the separate **z14 detail layer (v0.9.1)** draws buildings, alleys, footways,
  parks and one station/road label **anywhere, including Korea, while the automatic road layer is on** (it depends on OpenFreeMap —
  a free, key-less service run by an individual). A tile request carries the device IP, HTTP Referer/UA and the requested tile
  coordinate (z13 z/x/y ≈ 2–5 km grid, z14 z/x/y ≈ 2 km grid) — turning the automatic roads toggle off stops both. Offline packs are
  **best-effort** (the OS may clear them; download again).
  Optional BYOK walking routes come from your chosen provider (ORS/HeiGIT or TMAP) under its terms and are shown in the session only
  (never merged into the data packs); a route does not guarantee a specific entrance or a safe crossing.
- **BYOK is not "unconditional free"** — it uses quota of your own provider account (ORS daily reset is a rolling 24 h from the first
  request; TMAP shares the 1,000/day quota with other route products of the key). The app's own cap of 50 calls/day is separate.
- **Not yet verified with a real provider key on a device:** real ORS/TMAP WebView calls, lock-screen route requests, on-glasses
  `경로 탐색` rendering, fallback paths and key deletion.
- Some datasets are stale or incomplete; providers disclaim accuracy and continuity.
- **Global coverage is uneven:** 2,951 of 6,291 GeoNames cities ≥ 100k have no OSM facility within 1.5 km (data gaps, not
  errors) — the app then says “No toilets within 1.5 km”. Hong Kong/Macau facilities are stored in the `cn` region packs (no
  separate `hk`/`mo` code). TMAP walking routes are Korea only (ORS works worldwide).
- **Not yet verified on hardware:** Even Hub WebView location bridge, 4-bit sketch upload, G2 glyph wrapping, lock-screen
  behaviour and `.ehpk` install. **v0.8.1 on-device check open:** heading filter feel while turning a corner (2-fix snap, no rubber-banding), HOLD/NORTH transitions when standing still (direction released 15 s after stopping · `방향 잡는 중` / `몇 걸음 걸어 보세요`), urgent dial timing / BLE load while walking a route, dial `여기서` label inside 5 m of a turn. **v0.8.0 on-device check open:** inverted top band banner pixel text (5 languages) on the G2 sketch image, `N` compass lowered to y=38, local return dotted line, opt-in auto reroute (35 m · 10 s → 30 s cooldown → 3 per trip → semi-auto banner), phone `자동 재탐색` toggle, and the double-tap hint wording on the move screen. **v0.7.1 on-device check open:** location delay intermediate guidance (`위치 갱신 지연` · `위치 확인 중` · `위치 복구`), `여기서 ○○` transition, dial label (132 px), poor 10 m step · stationary distance freeze, `동의 철회` · key-setting banner · conditional loading notice · map legibility (▲/◎ · `[WC]` · road width/casing/centre line · chevrons · `N` compass badge · 5-language legend). **v0.7.0 on-device check open:** push→poll transition while routing, 2 m feel · stationary hold · `잠시 멈춤`, route-mode sketch re-send frequency (O-1), arrival boundary round trips, 0 leaks after leaving/stopping the move screen. **v0.6.5 on-device check open:** walk with the move screen open without tapping — the remaining distance and dial numbers
  shrink every 2–3 m in straight and route mode (also when location pushes pause, via the 2 s backup poll).
  **v0.6.4 on-device check open:** save a key, pick `본인 키로 실제 도보 경로`, close and reopen the plugin — the radio stays on
  `본인 키로 실제 도보 경로` with the key panel open (and stays `기본 직선 안내` when that was the saved choice).
  **v0.6.3 on-device checks open:** re-saving a nearby pin while offline or changing the language
  mid-save (previous pin kept · language buttons disabled with the note), `기본 직선 안내` with a saved key making 0 routing
  requests, switching to basic while a request is in flight (cancelled → straight guide), the storage-degraded banner in private
  browsing, and the new-tab info links returning to the app. **v0.6.2 on-device checks open:** saving roads around the current location on a real phone
  (bridge `getAppLocation` → 9 OpenFreeMap z13 tiles through the Even App WebView whitelist/CORS, progress, saved pin in the
  offline store after an app restart), the road sketch appearing offline from that pin, the collapsible status summary
  (auto-expand on an error), the capacity gauge after saving, the 2-step walking-route switch, and the privacy/attribution links.
  **v0.6.1 on-device checks open:** whether the G2 firmware font actually renders the
  Simplified/Traditional Chinese glyphs (the bundled advance table covers the CJK ranges and every zh string passes the
  glyph-table test, but no device run yet), the phone language bar and its persistence in Even Hub host storage, the glasses
  redraw on a language change, the feedback links opening in the Even App WebView, and the 5-language loading/detail screens in
  the G2 font. **v0.6.0 on-device checks open:** cache/store v2 migration on a device that already holds v1 caches
  and offline packs (no re-download after the update), the 50 MiB store staging (`저장 공간이 부족해요` on a full store, partial
  download cleanup after an app kill), the phone road-pack progress announcement and country-name reading, 44 px buttons, and the
  corrected Korea boundary (Tsushima/Fukuoka open the overseas path instead of `roads/kr`).
  **v0.5.4 on-device checks open:** two-line turn guidance on the 156 px column (direction word / distance phrase), list rows
  with the facility name (`25m · name · status · tag`) on the 5-row list, the 1,000 ms dot cycle, the reroute refusal notice line
  (`18초 후 재탐색 가능` etc.) and the `주변에 없음` auto re-search.
  **v0.5.3 on-device checks still open:** the loading pin art (image container 96×110 at x=240,
  y=12 — placement, crispness over BLE, 4-bit nibble order) and the 3-dot cycle timing/centring in the G2 font.
  **v0.5.2 on-device checks still open:** direct OpenFreeMap z13 GET (whitelist · CORS ·
  Referer/UA), overseas road sketch legibility, IndexedDB 50 MiB offline pack store/eviction, the phone `[오프라인 도로 팩]`
  screen, and the centred two-line loading notice. Even Hub builds (v0.2.0 … v0.6.0 private, v0.6.1, v0.6.2, v0.6.3, v0.6.4 and **v0.6.5 promoted to Beta**) are uploaded for the author's own
  glasses; nothing has been submitted for Public review yet.

## Repository layout

```
toilet-nav/
├── README.md · README.ko.md · LICENSE (MIT, code only) · LICENSE-DATA.md · ATTRIBUTION.md
├── PRIVACY.md · SECURITY.md · CONTRIBUTING.md · CHANGELOG.md
├── app/                     Even Hub app (G2 glasses plugin + source-only web companion), Vite + TypeScript
│   ├── app.json             manifest: name ≤ 20 chars, en/ko/ja/zh (Even Hub schema; zh → zh-Hans/zh-Hant in app), network/location permissions (2 origins)
│   ├── src/                 glasses/, companion/, core/, data/, i18n/
│   ├── tests/               vitest (glasses plugin, loader, coordinate gate, buildSpec contract, companion …)
│   └── dist/                G2 build (`npm run build`) — no MapLibre chunk
├── src/toiletnav/           data pipeline (Python): fetch → normalize → merge → packs → verify, coord_gate, roads, layers
├── tests/                   Python unit tests (opening_hours, geo/merge, coord gate, layer separation, roads)
├── scripts/
│   ├── verify_layer_separation.py   cross-layer + coordinate-gate audit of site/ (CI)
│   ├── audit_public_repo.py         secret / personal-data / banned-path audit (CI)
│   ├── configure_owner.py           one-pass substitution of Cheumbu / toilet-nav / data tag / package id
│   ├── build_ehpk.sh                local .ehpk packaging via Even Hub CLI
│   └── gen_geoindex.py              regenerates site/odbl/geoindex.<sha12>.json.gz (0.25° cell → pack index)
├── pipeline/adapters/template/      specification + template for new country data adapters
├── site/                    published static site (GitHub Pages): odbl/, public-seoul/, roads/kr/,
│                            index.html, privacy.html, attribution.html, .nojekyll
├── docs/                    ARCHITECTURE · PIPELINE · DATA_SOURCES · LAYER_SEPARATION · DEPLOYMENT ·
│                            EVEN_HUB_SUBMISSION_CHECKLIST · LAUNCH_POSTS
└── .github/                 workflows/ (ci.yml, deploy-pages.yml) · ISSUE_TEMPLATE/ (bug_report · data_issue · feature_request · config)
```

## Build & test

```bash
# Python: pipeline unit tests, layer-separation + coordinate gate, public-repo audit
python3 -m unittest discover -s tests -v
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

# App: type-check, tests, G2 build (no MapLibre), optional web companion build
cd app
npm ci
npm run typecheck
npm test
npm run build          # → app/dist/  (G2 package: glasses entry, no MapLibre chunk)
npm run build:web      # → app/dist-web/ (source-only web companion with the phone map)
cd ..

# Local Even Hub package (optional; needs the Even Hub CLI — see docs/DEPLOYMENT.md)
bash scripts/build_ehpk.sh
```

Rebuilding data from the official sources is documented in [`docs/PIPELINE.md`](docs/PIPELINE.md); sources and terms are in
[`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

## Licenses

- **Code** (pipeline, app, scripts): MIT — see [`LICENSE`](LICENSE) (pure MIT text; data is not covered by it).
- **Data**: licensed separately — see [`LICENSE-DATA.md`](LICENSE-DATA.md) and [`ATTRIBUTION.md`](ATTRIBUTION.md).
  - `odbl/`, `roads/kr/` and `roads/regions/`: **ODbL 1.0**, © OpenStreetMap contributors. The adapted database is offered under ODbL 1.0 (Share-Alike). Live overseas road tiles come from OpenFreeMap / OpenMapTiles (© OpenStreetMap contributors, ODbL).
  - `public-seoul/`: **KOGL Type 1 (Attribution)**, kept separate and never merged into the ODbL database.

## Privacy

See [`PRIVACY.md`](PRIVACY.md) and the hosted [`privacy.html`](site/privacy.html).
Short version: **exact location stays in phone memory; no account; no tracking.** Requests go to the static data host
(`https://cheumbu.github.io`, fallback `https://cdn.jsdelivr.net`); only when the automatic overseas road layer is on
(`https://tiles.openfreemap.org`, the z13/z14 tile of the sketch area — z14 detail tiles also in Korea), and only with a BYOK key on an explicit route request to the
chosen provider (`api.heigit.org` or `apis.openapi.sk.com`). The data host receives your IP address and the requested static
file path (the index file, then a regional pack path — a 0.25° grid cell or region code such as `kr`, not your exact position).

## Feedback

- **Beta feedback form (no login, 5 languages):** <https://docs.google.com/forms/d/e/1FAIpQLSdlbQx_zLJhudVB3uTfB-gL2teoAdJ1F7zybMHW9gkx9XXLQw/viewform> — pick 한국어 · English · 日本語 · 简体中文 · 繁體中文 on the first page, then 7 short questions.
- **GitHub Issues:** <https://github.com/Cheumbu/toilet-nav/issues/new/choose> — `Bug report`, `Toilet data issue` and `Feature or usability suggestion` templates.
- Both are free and need no account. Please do **not** enter personal information (phone numbers, home addresses, API keys).
  The app itself sends nothing to either service unless you open the link and submit it.

## Contributing

Issues and pull requests are welcome — especially new public-data adapters with a verified license
(`pipeline/adapters/template/`) and data corrections via the `Toilet data issue` template or the feedback form.
Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`LICENSE-DATA.md`](LICENSE-DATA.md) first.
