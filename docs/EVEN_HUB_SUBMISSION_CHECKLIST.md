# Even Hub submission checklist — Toilet Nav (공공 화장실 내비)

Status: **v1.1.3 G2 Beta build (Beta package built locally: `build/toilet-nav-v1.1.3.ehpk` · 222,449 bytes · sha256 `71085fdb71e7ebbaa1499114e0a18080182484b66b35c3dcc407fef9e4ff4ec6` — v1.1.2 usability-audit P1 fixes F-01~F-08: pocket-mode re-entry button after manual exit (5 languages, 48 px) · one-time compass recovery notice (dismissible, no auto-restore) · z14 detail coverage reuse across anchor/banner span changes · off-screen next-turn edge chevron below the banner · hidden-gap dt reset + stop-noise tolerance for the camera anchor · phone map WC destination marker + map-pinned 44 px `내 위치와 목적지 보기 / Show both` button · real compass `denied` state (terminal, zero retries) · cached road lines kept while a wider-span fetch is in flight · 77 files / 1,308 vitest tests · no new permission/SDK/host) on top of v1.1.2 G2 Beta build (Beta package built locally: `build/toilet-nav-v1.1.2.ehpk` · 220,242 bytes · sha256 `fe2b63f507dc73c4f7a0c728f2bd56038c7572d0782786300e0ff1ea83a14dc2` — E-70 camera anchor hybrid: route sketch self-anchored at (144, 72) → stepped 0.6 → 0.7 (144, 100.8) only on real sketch transmits after reliable movement ≥2 s · ≥3 m · ≥0.6 m/s, short stop keeps 0.7, ≥15 s stop/arrival → center, self is the rotation pivot, anchor-ratio minimum span 150–600 m, rollback flag `routeCameraAnchorV1`; phone map centers on self with a self marker and 5-language `전체 보기 / Fit route` button (fitBounds on tap only); no new hint text, permission/SDK/host/storage · 76 files / 1,269 vitest tests) on top of v1.1.1 G2 hotfix build (`build/toilet-nav-v1.1.1.ehpk` — compass auto-OFF fix: `userOptIn` separated from sensor runtime state (`starting` · `active` · `stale` · `paused` · terminal), a transient 2 s first-sample timeout is retryable `stale` (bounded backoff 2,000 → 5,000 ms, max 2 automatic retries ≈ 13 s, budget not reset per `start()`, no retries while hidden, manual OFF cancels at once, `runId` timer guard), the saved opt-in `'1'` is never wiped on transient failure, only true capability absence (`insecure` · `ios-disabled` · `hasAbsoluteEvent === false` · `target === null` · `denied`) is terminal, `paused → visible` re-arms sample validation (H8), phone `방향` shows an honest 1-line status + received/accepted/rejected/listening counter in 5 languages; Even Hub console upload + Beta promotion pending manual step; no new permission/SDK/origin/storage) · v1.1.0 G2 build (Beta package built locally: `build/toilet-nav-v1.1.0.ehpk`, 216,751 bytes — pocket navigation + speed-adaptive guidance engine: OLED all-black Pocket Mode, Screen Wake Lock with an honest fallback, hidden grace → BACKGROUND_RISK → RECOVERING resync, speed-aware freshness, 3-tier speed profile, TTC turn staging, latest-wins BLE priority with sketch suppression near turns, RUN large-arrow + remaining-seconds UI; P0 default ON / P1 default OFF behind `DEFAULT_FEATURE_FLAGS`; honest limit: physical screen-off continuous guidance is not guaranteed in WebView; Even Hub console upload + Beta promotion pending manual step; no new permission/SDK/origin) · v0.9.6 (Beta — passed-route 25 m tail: the sketch keeps only the last 25 m of the walked path behind the current position (real geographic metres along the polyline · `SKETCH_PASSED_TAIL_M = 25` · `trimPassedTail` haversine cut with an interpolated cut point · ≤ 25 m keeps the start · 0 m → empty, no line · `route.ahead` and passed style 7 · 2 px unchanged · straight dotted line · arrival · heading-up/north-up no regression) · no new permission/SDK/origin; after v0.9.5 Beta — version bump only: same v0.9.4 app republished with a plain-language Even Hub Change log · same v0.9.4 build — standalone launch guide (B안) + last-location fallback (절충안): `위치 잡는 중…` card → auto-retry 3 s × 5 (15 s) → `폰에서 앱을 한 번 열어 주세요` card / `위치 권한이 꺼져 있어요` on permission error · recent session fix → `마지막 위치 기준` list (header badge · status line `위치 다시 잡는 중… 탭: 다시 시도` · 4 rows · 3 s background reacquire · 10 min expiry) · memory only, location never stored · no new permission/SDK/origin; after v0.9.3 Beta — tap view-switch immediacy: urgent sketch on the 300 ms floor with a dedicated 2-burst budget (20,736 B × 2 · 2 per 10 s) · 5 s tier fallback · one-shot Fast text tier bypass for the toggle render · no new permission/SDK/origin; after v0.9.2 Beta — v0.9.1 audit P1 patch: detail state contract · partial tile coverage · `ofm-detail` 6 MiB layer cap · direction card R≤43 + off-route banner · route menu 뒤로/경로 재탐색/직선으로 전환/위치 새로고침 · privacy z14 Korea alignment; after v0.9.1 z14 detail sketch + MoveInteractionModel; after v0.9.0 phone compass fusion, reduced plan A: opt-in phone compass for standing & slow walking · `compassFusionV1` code gate true · user toggle `나침반 방향 사용` default OFF · Android `deviceorientationabsolute` only · no new permission/SDK/origin)** · previous: v0.8.2 (Beta — v0.9.0 stage-0 WebView sensor probe: isolated `companion/compass-probe.ts` + phone diagnostic `센서 프로브` card — diagnostic only · manual 10 s button · default OFF · `compassFusionV1` false · no compass fusion) on top of v0.8.1 G2 build (Beta — navigation-grade heading engine (`core/heading/` · shortest-angle filter · 2-fix turn snap · HOLD/NORTH/RECOVERING state machine · urgent dial ≥ 1,000 ms · 5 m `Here` dial · 5-language direction guidance) on top of v0.8.0 Beta — semi-automatic off-route reroute (A안 inverted top band banner · local return dotted line · `N` compass lowered) + opt-in automatic reroute (default OFF) with a triple safety guard (≥ 35 m · 10 s · 30 s cooldown · max 3 per trip → semi-automatic banner) + diagnostics counters + double-tap hint guidance; no Public submission). Previous: v0.7.1 G2 build (Beta — stability patch from the 3rd 4-person usability audit: trip/view lifetime split · settings/consent revision race guard · unknown GPS safe policy + near paradox fix · location delay intermediate guidance · `여기서 ○○` maneuver phase · dial number label · stream diagnostics · stationary symmetry · multilingual width/units · minimal UX recovery · map legibility 2안 (real road width · 2-pass casing + centre line · route chevrons · circular `N` compass badge · Smart A markers ▲/◎ + `[WC]` · 5-language 1-line legend); no auto reroute, no Public submission). Previous: v0.7.0 — navigation engine split into 5 stages (LocationInputManager, LocationEstimator, immutable NavigationSnapshot, single 3-tier render scheduler, serial SDK executor); v0.6.5 hotfix (live distance while moving: `routeRenderKey()` buckets 2 m below 100 m / 5 m from 100 m instead of 10 m, straight mode re-renders texts and the dial on every 2 m/5 m displayed-distance change (sketch/road refetch still on the 8 m/centerKey gate), `startAppLocationUpdates` asks for `{ intervalMs: 1000, distanceFilter: 2 }`, and a 2 s backup poll calls `getAppLocation({ timeoutMs: 2000 })` on the move screen only when no push arrived for 2 s (stopped on goBack/stop); `openMove()` and reroute try a fresh location first; on top of v0.6.4 — hotfix: walking-route mode restored on a plugin restart: the phone routing view no longer uses the mount-time default mode, `refresh()` reads `deps.settings.mode` after `routingSettings.load()`, and the radios persist via `setMode`; on top of v0.6.3 — stability patch from the 4-person feature audit: generation-staged offline save (`beginReplacement` → `putReplacementBundle` → `commitReplacement` / `abortReplacement`) that keeps the existing pin and city pack on failure, cancellation or quota; operation-generation checks against late writes/aborts; language buttons paused while saving; saved walking-route mode (`tn.routing.v1.mode`) with 0 external calls in `basic` mode and in-flight cancellation on key→basic; memory-downgrade warning banner in 5 languages after one limited retry; privacy docs aligned on the manual nearby save + quantised pin centre; link policy `target=_blank rel=noopener noreferrer`; `MiB` units · `저장` wording · pin delete confirmation · status summary `role=status` · no auto-expanded city list · real tile progress · Korean empty-pack fallback) — 53 vitest files / 691 tests; Even Hub builds 0.2.0 … 0.6.1 private, 0.6.2, 0.6.3, 0.6.4 and **0.6.5 promoted to Beta** for the author's own testing group.
`com.cheumbu.toiletnav` — **Public submission and review are NOT requested** (owner's decision). `Privacy and terms` public phone number stays blank until the owner decides — SEC-03 open.** `[x]` = verified on the local build / config; `[ ]` = must be done or verified on a real device or by a person before submitting.

## A. Manifest (`app/app.json`)

- [x] **App name ≤ 20 characters** — `공공 화장실 내비` (9 characters including spaces). The CLI validates `name` at max 20.
- [x] **Name does not contain “Even”** — checked case-insensitively by `app/tests/app-config.test.ts`.
- [x] **Tagline ≤ 50 characters** — `가까운 공공 화장실과 약도를 안경에서` (18 characters).
- [x] **Package id format** — `com.cheumbu.toiletnav` (real owner id, configured; matches `^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$`).
- [x] **`edition` 202601, `entrypoint` index.html, `min_sdk_version` 0.0.16, `min_app_version` 2.2.10** — lowered to the CLI's
      floor for SDK 0.0.16 (was 2.5.0, which blocked app 2.2.10–2.4.x).
- [x] **Version 0.9.0** (`app.json` · `package.json` · `package-lock.json` · `src/config.ts` `APP_VERSION`; `app-config.test.ts` and `diag.test.ts` pin it).
- [x] **v0.9.1 z14 detail sketch + MoveInteractionModel — no manifest change** — still 2 permissions (`network`, `location`), the same 5 origins (`https://tiles.openfreemap.org` already whitelisted), same SDK 0.0.16. In Korea with the automatic road layer ON, z14 detail tiles now go to OpenFreeMap too (PRIVACY row updated). No Public submission; `Privacy and terms` phone number stays blank.
- [x] **v0.9.0 phone compass fusion — no manifest change** — still 2 permissions (`network`, `location`), 5 origins, no new SDK. The compass is **not** a manifest permission: user opt-in toggle `나침반 방향 사용` (default OFF, `tn.heading.v1.compassEnabled`), read through the WebView `deviceorientationabsolute` API (absolute events only, `absolute === true` + finite alpha), memory only, iOS disabled until real-device verification, 0 permission requests (`requestPermission` never called). Raw `fix.heading` untouched; `compassFusionV1` code gate true, user toggle OFF by default → v0.8.0/v0.8.1/v0.8.2 behaviour unchanged.
- [x] **`supported_languages`** lists `en, ko, ja, zh` (v0.6.1). The Even Hub `evenhub pack` schema accepts only `en, de, fr, es, it, zh, ja, ko` — script variants are rejected — so the manifest declares `zh`, and the app resolves `zh-Hans` / `zh-Hant` itself from the locale (both dictionaries complete, 157 keys each).
- [x] **Every permission is declared with a clear description (1–300 characters)** — network (249) + location (290); wording states
      conditionally that coordinates go to the chosen routing provider only when the user enables BYOK with their own key and starts a route, and that OpenFreeMap z13/z14 tiles are fetched while the automatic road layer is on (z14 detail anywhere incl. Korea; v0.9.1/v0.9.2) or when saving roads around you on the phone.
- [x] **All network origins are declared, origin-only (no paths, no wildcards)** — exactly five (v0.5.2):
      - `https://cheumbu.github.io` (GitHub Pages: packs, manifests, `roads/regions/`)
      - `https://cdn.jsdelivr.net` (fallback mirror of the same static packs)
      - `https://tiles.openfreemap.org` (OpenFreeMap live z13 road tiles: for the overseas road sketch only while the automatic road layer is on — default ON, off toggle on the phone — **and** when the user taps `내 주변 바로 저장` on the phone — anywhere, including in Korea, independent of that toggle)
      - `https://api.heigit.org` (ORS / HeiGIT foot-walking — only when the user saves their own ORS key and starts a route)
      - `https://apis.openapi.sk.com` (TMAP pedestrian — only when the user saves their own TMAP key and starts a route)
      - The G2 build bundles no MapLibre; it ships only the minimal `pbf` + `@mapbox/vector-tile` parser (BSD-3-Clause) for z13 MVT.
      - [ ] Confirm no other host is requested at runtime (dev tools network log on device).
- [x] **Location permission description** states memory-only use by default and the conditional opt-in transfer (no longer claims "never sent to a server").
- [x] **v0.8.2 sensor probe — no manifest change** — still 2 permissions (`network`, `location`), 5 origins, no new SDK. The stage-0 probe reads DeviceOrientation events only while the user presses `[나침반 센서 테스트]` inside the phone diagnostic details (10 s, memory only, no storage/network); default OFF (`compassFusionV1` false); `requestPermission()` only inside that click, at most once per controller.

## B. Privacy policy URL (listing requirement)

- [ ] `https://cheumbu.github.io/toilet-nav/privacy.html` is publicly reachable (HTTP 200).
- [x] Privacy page lists: no account; default mode location processed in phone memory only with 0 route API calls; **opt-in BYOK** —
      key stored on-device (Even Hub host localStorage, masked `ey...****`, immediate Delete key), start/destination coordinates sent
      directly to the chosen provider only on explicit route request (no developer server); data host receives IP address and the
      requested region pack path (region code, not exact position); IndexedDB cache (20 MB); daily counter `{date, count}` only;
      **both permissions** (location, network) and what happens if location is denied (retry, no default city); **all five origins**
      with purpose, data sent, provider, country and international-transfer note (OpenFreeMap — Hungary; HeiGIT — Germany); the overseas
      auto road layer (on by default, off toggle; z13 tile grid ≈ 2–5 km, z14 detail tile grid ≈ 2 km — including Korea; `ofm-detail` 6 MiB layer cap v0.9.2); the 50 MiB on-device offline road pack store (best-effort);
      retention/deletion; children; changes; contact via GitHub Issues; effective date 2026-12-28 (v0.6.3 — no change in the categories collected or the recipients: states that the manual `내 주변 바로 저장` OpenFreeMap request happens anywhere including Korea and regardless of the automatic road layer toggle, and that a saved pin keeps its quantised `center` coordinates (0.02° grid, shown to 3 decimals) on this device until deleted; adds the saved route mode `tn.routing.v1.mode` — in `basic` mode no routing provider is called even with a saved key; v0.6.2 — a saved nearby road pin keeps the OpenFreeMap z13 tiles of that area and the saved position on this device in the same 50 MiB offline store (a `local-pin` entry you can delete); the same z13 tile coordinates go to OpenFreeMap only when you tap the save button, and nothing goes to a developer server; v0.6.1 — no change to what is collected or sent; the language choice `tn.ui.lang.v1` is stored on this device only and the external feedback form / GitHub Issues receive nothing unless the user opens and submits them; v0.6.0 on-device cache index and memory-only fallback described; v0.5.4 wording fix for how a walking route starts and OFM z13 auto layer stated symmetrically in en + ko).
- [x] Repository copy `PRIVACY.md` matches the page (v0.6.3, data 2026.12.27.4; effective 2026-12-28 — manual nearby save request to OpenFreeMap stated separately (anywhere, including Korea, independent of the auto toggle), quantised `center` pin coordinate exception in the first table row, v0.6.3 change note; no stale `long-press on the move screen` wording).
- [x] **Even Hub ToS review notes (BYOK, incl. §4.2)**: the app ships **no in-app API key** and has no backend; **BYOK is optional** —
      without a key the app works fully (list, detail, sketch, straight guide) with 0 routing requests. When the user chooses to save their
      own ORS/HeiGIT or TMAP key, it is entered by the user, stays in host local storage on the device (Even Hub host localStorage), is
      never sent to a developer server, and is only used as the header for the user's own provider request when they start a route; a
      `Delete key` control clears it immediately. `diag`/`phone-diag` error text is `REDACTED`-masked (`redactSecrets` — now regression-tested
      for timeout messages, JSON-parse error bodies, exception stacks and unlabelled Bearer/JWT tokens); no key or secret is bundled in the
      `.ehpk` (public-repo audit 0 hits). §6.3 third-party service providers: HeiGIT (ORS) and SK open API (TMAP) — service name, origin,
      purpose (walking route only when the user supplies a key) and data sent (start/end coordinates). Local storage items listed in the
      privacy policy: routing key + daily counter `{date, count}`, road-settings toggle, and two on-device caches (20 MB LRU cache; 50 MiB
      offline road packs).
- [ ] Put the same URL into the Even Hub store listing and app description.

## C. Device behaviour (review tests)

- [ ] **App keeps running with the phone screen locked for 5 minutes** — start from the list or move screen, lock
      the phone, wait ≥ 5 minutes, unlock: the app resumes on the same screen without crashing or losing state.
      Test with the location permission granted and with it denied.
- [ ] **Double-tap exits from every screen** — list, detail, move, loading and error/message screens call
      `shutDownPageContainer(1)` (system confirmation dialog). Single tap opens detail / starts moving / goes back on the move
      screen; it never exits.
- [ ] **Permission denial path** — denying location shows “Location unavailable” with a retry hint and does not crash;
      double-tap still exits.
- [ ] **Worldwide (v0.5.0)** — a location outside Korea (e.g. Tokyo, Paris, Hong Kong) loads the local ODbL packs through the global
      spatial index and shows the local list; there is no Busan Station default and no auto-expanded long-distance list. Overseas:
      0 Seoul-layer and 0 roads requests; move screen shows the dot sketch + `No road sketch · straight guide`; ORS routes work,
      TMAP shows `TMAP Korea only` + `Choose ORS or straight guide`. Border cities (Strasbourg FR+DE) load both packs. Ocean/desert →
      “No toilets within 1.5 km”.
- [ ] **Glasses rendering** — list rows (6 max), detail lines wrap within the G2 text budget (~13 CJK / 26 latin units
      per line, 999 UTF-8 bytes), no emoji, no clipped glyphs, detail credit lines visible
      (`© OpenStreetMap contributors (ODbL)` / `서울: 공공누리 제1유형`).
- [ ] **Sketch upload** — 288×144 4-bit image appears correctly on the G2 (`updateImageRawData` nibble order verified);
      road sketch and point-sketch fallback both render; “Sketch · not navigation” and “Arrived · look around” visible.
- [ ] **Direction basis** — the move header says whether the arrow is heading-relative or north-up (heading missing/stale);
      check the arrow on a phone that reports heading and one that does not.
- [ ] **Selected facility stays fixed while walking** — start moving to a toilet, walk past another toilet so the sort order
      changes: the detail/move target must stay the same facility.
- [ ] **Location bridge** — `getAppLocation` / `startAppLocationUpdates` returns fixes on a real phone while unlocked;
      heading is “when available”.
- [ ] **Offline** — after one successful load, turning off the network still shows the cached list (IndexedDB cache).
- [ ] **Pack reload across regions** — moving beyond the loaded pack area triggers a reload for the new area (Korea).

## D. Privacy / safety checks

- [x] No account, login, ads, analytics or tracking SDK in the app bundle.
- [x] No MapLibre in the G2 build (`app/dist` has no maplibre chunk). v0.5.2 adds the OpenFreeMap z13 tile endpoint to the whitelist (5 origins = 2 static + OpenFreeMap live roads + 2 opt-in routing).
- [x] No API keys or secrets in the `.ehpk` (public-repo audit passes).
- [x] No real-time occupancy claims; “Hours-based open/closed” and “Hours unknown” shown where opening hours are not known.
- [x] Attribution visible in the app: glasses detail credit lines + layer badge; phone `오프라인 지도` footer `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`; web companion footer (source only).
- [x] No personal data in the package: no phone numbers, manager names, e-mails or local paths.

## E. Packaging and Beta slot

- [x] Local package builds: `bash scripts/build_ehpk.sh` → `build/toilet-nav-v0.9.1.ehpk` (previous: `build/toilet-nav-v0.8.2.ehpk`)
      (`evenhub pack app.json dist --sdk-ver 0.0.16`; no network call, manifest `min_app_version 2.2.10`).
- [x] **Even Hub project created** — `https://hub.evenrealities.com/hub/com.cheumbu.toiletnav` (2026-12-27). Private builds
      `0.2.0` (glasses verified on device; phone WebView intentionally blank), `0.2.1` (phone diagnostic status page +
      move-screen follow), `0.3.0` (B plan: large arrow dial, heading-up sketch, measured-width layout) and `0.4.0`
      (BYOK walking directions: ORS/HeiGIT + TMAP adapters, route tracking, phone 3-step settings, redaction) and `0.4.1`
      (fixed high-contrast dark phone WebView for the diagnostic + routing settings screens; ORS `/geojson` request now sends
      `Accept: application/geo+json, application/json; charset=utf-8` after the real-device 406), and `0.4.2`
      (phone routing settings: green saved-key summary badge, per-radio `저장됨` tag, banner above the key input, dynamic placeholder,
      delete disabled without a key), and `0.5.0` (worldwide 212 regions: global spatial index `geoindex.<sha12>.json.gz`, `koreaOnly`
      gate removed, overseas dot sketch + ORS worldwide + TMAP Korea-only notice), and `0.5.1` (gesture contract v1: tap = one primary
      forward action, double-tap = back with root-only exit confirmation (`shutDownPageContainer(1)` + `exitPending`), tap-then-hold = OS
      context menu (`menuObject` on every create/rebuild payload), standalone long-press recorded only, unified bottom hint line y=252 tc1),
      and `0.5.2` (OpenFreeMap live z13 overseas road sketch, 15 offline travel-city road packs `roads/regions/`, phone `[오프라인 도로 팩]`
      screen, centred 2-line loading notice, `길 따라` → `경로 탐색`), and `0.5.3` (loading screen 1안: location pin + restroom pictogram
      96×110 4-bit art `loadingArt`, centred title/dots/notice/hint, 3-dot cycle `● ○ ○` → `○ ● ○` → `○ ○ ●`), and `0.5.4` (stability & clarity: serial SDK transport queue + `pageEpoch`, `displayedEntries`, reroute refusal notice, session isolation, exit/menu guards, rebuild recovery, overnight closing rule, road cache span key, corrupt-cache repair, two-line turn guidance, list rows with name at LIST_Y 48, `오프라인 도로 팩` notice at 1,000 ms, noNearby auto re-search, detail body order, message-card action, phone diagnostics ko/en/ja, companion map DOM + OpenMapTiles credit), and `0.6.0` (cache & storage redesign: IndexedDB cache v2 meta/stats/index-cursor eviction with lossless v1→v2 migration, offline road-pack store v2 counters + city staging + orphan cleanup, QuotaExceededError separation + memory-only fallback, Korean road-bundle LRU, OFM tile memo LRU + TileJSON 60 s backoff, boundary-based opening-hours nextChange, corrected Korea boundary, `redactSecrets` hardening, phone road-pack progress aria-live + flag aria-hidden with country name + 44 px touch targets), and `0.6.1` (Simplified + Traditional Chinese zh-Hans/zh-Hant across all screens + phone language bar with persistence and immediate glasses redraw + feedback links + GitHub issue templates) — **v0.6.1 uploaded and promoted to Beta**; one tester (the owner's own address, recorded in the private release report) invited to the Testing group (invitation must be accepted in the mailbox before it shows Active). **Nothing submitted for Public review** (`Privacy and terms` phone number left blank by the owner's decision — SEC-03 stays open).
- [ ] **Real-device check of v0.9.1 (Beta — z14 detail sketch + MoveInteractionModel)** — (1) 부산 서면 등 한국에서 자동 도로 ON → 약도에 건물·골목·공원이 그려지고 숲/골목이 안 보이면 실패 · (2) 경로 보행 중 탭 = 방향 보기 ↔ 지도 보기 전환만 되고 도보 API 호출은 0회 · (3) 이탈 배너는 `경로 이탈 45m · 메뉴=재탐색`, 메뉴는 뒤로→경로 재탐색→상세→새로고침 · (4) 라벨(`서면` 등)이 1초 안에 읽히고 11px 이상 · (5) 비행기 모드에서 기존 roads/kr 간선 약도가 그대로 보임(무중단 폴백).
- [ ] **Real-device check of v0.9.0 (Beta — phone compass fusion, plan A)** — Android (Galaxy S25 Ultra): (1) phone Even Hub app → 공공 화장실 내비 → `방향` section → `나침반 방향 사용` toggle is **OFF by default**; turning it on starts no permission dialog. (2) Open a toilet and walk to a stop (traffic light): after ~3 s holding the phone upright the glasses basis line changes to `폰 나침반`; turn your body 90° left/right in place → the arrow follows within 2 s. (3) Put the phone in a pocket / turn the screen off → basis line leaves `폰 나침반` (silent GPS fallback, no alert); after 15 s standing it shows `북쪽 기준`. (4) Walk fast (>0.7 m/s) → basis returns to `이동 방향` (GNSS only); slow walking (<0.7 m/s) mixes compass + GPS. (5) Near steel/indoor magnetic interference while walking slowly → after ~1 s the phone `방향` section shows `폰을 8자 모양으로 움직여 보세요` for 20 s and compass drops out. (6) Toggle OFF → within 2 s the heading falls back to GNSS; reload the page with toggle ON → it stays on (choice saved). (7) iPhone 12 Pro: toggle turns itself back OFF with `GPS 방향만으로 계속 동작해요` (iOS disabled). (8) `센서 프로브` card still present in the diagnostic details.
- [ ] **Real-device check of v0.8.2 (Beta — stage-0 sensor probe)** — phone Even Hub app → 공공 화장실 내비 → `안경 연결 정상 · 상세 보기` → `센서 프로브` → `[나침반 센서 테스트]` on Galaxy S25 Ultra (Android WebView) and iPhone 12 Pro (WKWebView): record 결과 / 이벤트 종류 / 샘플 수·평균 Hz / absolute 비율 / webkitCompassAccuracy / alpha·beta·gamma 범위 / 간격, press `[원시 JSON 복사]`; confirm that before the press nothing is requested, and that denial or unsupported shows `GPS 방향만으로 계속 동작해요` with no error.
- [ ] **Real-device check of v0.8.1 (Beta)** — corner turn feel (2-fix snap · no rubber-banding), HOLD→NORTH when standing still (`방향 잡는 중` / `몇 걸음 걸어 보세요` · direction released 15 s after stopping), urgent dial timing/BLE load while walking a route, dial label `여기서` inside 5 m of a turn.
- [ ] **Real-device check of v0.8.0 (Beta)** — inverted top band banner pixel text (5 languages · `경로 이탈 40m · 탭=재탐색` / `자동 재탐색 3회 완료 · 탭=재탐색`), `N` compass lowered to y=38, local return dotted line, opt-in auto reroute (35 m · 10 s → 30 s cooldown → 3 per trip → semi-auto), phone `자동 재탐색` toggle, double-tap hint wording. **Real-device check of v0.7.1 (Beta)** — location delay intermediate guidance (`위치 갱신 지연` · `위치 확인 중` · `위치 복구`), `여기서 ○○` transition within 5 m of a turn, dial label (132 px) rendering, poor 10 m step · stationary distance freeze, `동의 철회` · key-setting banner · conditional loading notice.
- [ ] **Real-device check of v0.7.0** — watch a route (straight and route mode): push→poll transition, 2 m feel · stationary hold · `잠시 멈춤`, route-mode sketch re-send frequency (O-1), arrival boundary round trips, 0 leaks after leaving/stopping the move screen, back hint + double-tap cancel while a route is searched.
- [ ] **Real-device check of v0.6.5 (hotfix)** — walk with the move screen open without tapping: the remaining distance and dial numbers shrink every 2–3 m in straight and route mode (and keep moving when location pushes pause, via the 2 s backup poll). This was the owner-reported bug of 2026-12-28 17:18.
- [ ] **Real-device check of v0.6.4 (hotfix)** — save a key, choose `본인 키로 실제 도보 경로`, close and reopen the plugin (or the app): the walking-route radio stays on `본인 키로 실제 도보 경로` and the key panel is open; choose `기본 직선 안내`, reopen: the radio stays basic. This was the owner-reported bug #54169.
- [ ] **Real-device check of v0.6.3 (stability patch)** — re-save a nearby pin while switching off the network (or changing the language mid-save): the previous pin stays in the list and the language buttons are disabled with the note until the save ends; switch the walking-route mode to `기본 직선 안내` with a saved key and tap on the move screen → no routing request; switch back to `본인 키로 실제 도보 경로` while a request is in flight → it is cancelled and the screen returns to the straight guide; check the storage-degraded banner when IndexedDB is unavailable (private browsing); privacy policy / attribution links open in a new tab and return to the app.
- [ ] **Real-device check of v0.6.2 (save roads around you + phone UI overhaul)** — on a real phone tap `현재 위치 주변 도로 저장`:
      `bridge.getAppLocation` returns a position, 9 OpenFreeMap z13 tile requests pass the Even App WebView whitelist/CORS, the
      progress line runs (`타일 n / 9 저장 중…`), the saved pin appears in the list (time · tile count · size, `MiB`) and survives an app
      restart, the capacity gauge fills, and with the network off the road sketch is drawn from the saved pin. Also: the status
      summary is collapsed when OK and auto-expands on a warning/failure, the 3×2 language grid has no orphan `繁體中文`, the 2-step
      walking-route switch opens/closes the key panel, the pin delete button asks for confirmation, the city list never auto-expands, and the privacy policy / attribution links open.
- [ ] **Real-device check of v0.6.1 (Chinese + phone language bar + feedback links)** — G2 firmware font rendering of zh-Hans/zh-Hant glyphs (the bundled advance table covers the CJK ranges and all strings pass the glyph-table test, not yet seen on a device), phone language bar (Auto · 5 languages) visible under the title, choice persisted in Even Hub host storage and restored on restart, whole phone screen re-rendered, glasses screen redrawn on the current view through `setLang`, feedback links open in the Even App WebView.
- [ ] **Real-device check of v0.6.0 (cache & storage redesign)** — on a device that already holds v1 caches/offline packs, the update opens
      them without re-downloading (v1→v2 migration); phone `[오프라인 도로 팩]`: download a large city and fill the store → `저장 공간이 부족해요`
      (not `받기 실패 · 다시 시도`); cancel or kill the app mid-download → the partial bundles are cleaned (usage returns); the progress line is
      announced by the screen reader and the row reads the country name + city; buttons are ≥ 44 px tall; at Tsushima/Fukuoka the sketch uses
      the overseas path (no `roads/kr` request) instead of the Korea path; walking in Korea shows no repeated zip/IndexedDB work (battery/logcat).
- [ ] **Real-device check of v0.5.4 (stability & clarity patch)** — two-line turn guidance on the 156 px column (`우회전` / `50m 후`, `Turn right` / `In 50m`, `右折` / `50m先`) with no truncation; list rows show `25m · name · status · tag` on 5 rows with the list ending 4 px above the hint (LIST_Y 48); reroute refusal keeps the route with the notice line (`18초 후 재탐색 가능`, `재탐색 한도 · 경로 유지`, `연결 안 됨 · 경로 유지`, `재탐색 실패 · 경로 유지`); the loading dot cycle runs at 1,000 ms and the notice reads `오프라인 도로 팩`; `주변에 없음` re-searches after moving 100 m and 15 s; the message card shows its next-action line; the phone diagnostic page shows in the phone language (ko/en/ja); the companion map keeps its view and shows `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`.
- [ ] **Real-device check of v0.5.3 (loading screen 1안)** — the loading screen shows the pin + restroom pictogram art (96×110 image
      container at x=240, y=12; crisp 4-bit pixels, nibble order), the app name, the 3-dot cycle (`● ○ ○` → `○ ● ○` → `○ ○ ●`, 1,000 ms since v0.5.4) and
      the 2-line notice + hint all centred in the G2 font; the art is pushed once at start-up and double-tap still asks for exit.
- [ ] **Real-device check of v0.5.2 (overseas roads · loading notice · offline packs)** — loading screen shows the centred 2-line notice
      in ko/en/ja and the `더블탭: 종료` hint; overseas, `https://tiles.openfreemap.org` is reachable from the WebView (whitelist + CORS,
      Referer/UA), the dot sketch is replaced by the road sketch (z13 arterial, 1–4 tiles per sketch) and 15° rotation does not re-fetch
      tiles; turning `자동 도로 정보 받기 (OFM 실시간)` off stops live requests; the phone `[오프라인 도로 팩]` screen downloads a city
      (progress `% / MB`, `저장됨` badge, `다시 받기`, `삭제`, usage `/ 50.0 MB`), survives an app restart (best-effort), and the road sketch
      still appears offline from the saved pack; the move hint reads `탭: 경로 탐색` and the OS menu `경로 탐색`.
- [ ] **Real-device check of v0.5.1 (gesture contract v1)** — tap starts the primary action on every screen (list open, detail move,
      move direct key-saved `Find route`, move direct no-key key notice, route reroute, message retry/expand); double-tap goes back one
      step (detail → list, move → detail; a pending route request is cancelled) and only list/loading/message show the system exit dialog;
      tap-then-hold shows the per-screen OS menu and the menu survives every rebuild; standalone long-press does nothing (9·10 logged in the
      phone diagnostics only); the exit dialog's "No" clears `exitPending` and image updates resume; hint lines are legible outdoors (tc 1)
      and do not truncate in ko/en/ja; check both P0 items — whether double-tap / tap-then-hold also deliver a leading CLICK.
- [ ] **Real-device check of v0.5.0 (worldwide)** — at an overseas location the list shows local toilets (v0.5.2 adds the overseas road
      sketch: offline pack → OpenFreeMap live z13 → dot sketch + `No road sketch · straight guide`); with an ORS key the route works; with
      TMAP selected overseas the screen shows `TMAP Korea only` without an API call.
- [ ] **Real-device check of v0.4.2 (key-saved visibility)** — with a key saved, the phone settings top badge reads
      `✓ ORS 키 저장됨 (ey...****)` and the matching service radio shows `저장됨`; after delete the neutral `저장된 키 없음 · 직선 방향 모드`
      badge returns and `키 삭제` is disabled.
- [ ] **Real-device check of v0.4.1 (dark mode + ORS 406 fix)** — phone WebView under the dark Even App header reads clearly
      (diagnostic cards, buttons, routing settings radio/input/link/status); with a real ORS key, tap on the move screen → route requested
      (no more `route: ORS 요청 거부 406`).
- [ ] **Real-device check of v0.4.0 (BYOK)** — with a real ORS key and a real TMAP key: save key + consent in the phone settings,
      tap (or `경로 탐색` / `Find route` in the tap-then-hold menu) on the move screen → `경로 탐색` screen (next-turn dial, `50m 후 우회전`, route sketch), 1 s location updates make 0 API calls,
      lock the phone during a route request and after 2 min idle, fallback paths (no key, offline, 401, 403, 429, timeout), arrival by
      route distance (`도착 · 주변 확인`, ◆), manual reroute (max 3), Delete key → immediate block and storage cleared.
- [ ] **Real-device check of v0.3.0 screens** — large arrow + sketch latency over BLE (two 4-bit images: dial 9.5 KB + sketch
      20.7 KB), heading stability while standing/slow walking, list 5 rows & detail 8 lines on the glasses, double-tap back
      during the move screen.
- [x] **Beta slot (v0.9.0)** — Builds tab → `Private` → **Promote to Beta** for `0.9.0` (one beta build per app; promoting another version replaces it — replaces the 0.8.2 beta build).
- [x] **Beta slot (v0.8.2)** — Builds tab → `Private` → **Promote to Beta** for `0.8.2` (one beta build per app; promoting another version replaces it — replaces the 0.8.1 beta build; 0.8.1 moves to Private builds).
- [x] **Beta slot (v0.8.1)** — Builds tab → `Private` → **Promote to Beta** for `0.8.1` (replaced by v0.8.2 on 2026-12-29).
- [x] **Testers** — one tester (the owner's own address, kept out of this public repository) invited from the Testing group tab
      (status `Invited` at upload time — the owner must accept the invitation in that mailbox before the tester shows `Active`).
      Install via Even Realities App → Even Hub → Beta builds.
- [ ] Store listing prepared: short/long description (Korean + English below), icon, screenshots, privacy URL, data-source notes.
      Public publishing and review stay in the Even Hub portal; released public builds are immutable (fix-forward).

## F. Listing text

- **Name:** 공공 화장실 내비
- **Tagline:** 가까운 공공 화장실과 약도를 안경에서
- **Short description (KO):** 전 세계 212개 지역 공공 화장실을 가까운 순으로 보여 주는 G2 앱. 운영시간 기반 상태·거리·방향·약도(한국은 간선 도로 약도+서울 공공데이터).
  정확한 위치는 휴대폰 메모리에서만 사용하며 서버에 저장하지 않습니다. 계정·광고 없습니다.
- **Short description (EN):** Nearest public toilets in 212 regions worldwide on your G2 glasses — hours-based status, distance, direction
  and a small sketch (Korea: road sketch + Seoul public data). Exact location stays in phone memory; no account, no ads.
- **Long description (KO):** 가까운 공공 화장실을 목록·상세·이동 약도로 안내합니다. 전 세계 212개 지역을 지원하고, 한국은 서울 공공데이터 상세와 간선 도로 약도를 더합니다.
  운영 상태는 공개 일정을 계산한 ‘운영시간상 열림/닫힘’이며 실시간 개방 확인이 아닙니다. 휠체어 ‘제한 이용’, 고객 전용 시설, 요금 미확인을 구분해 표시합니다.
  해외는 점 약도와 직선 안내이며, 본인 API 키(ORS)가 있으면 전 세계 실제 도보 경로를 안내합니다(TMAP은 한국 전용). 데이터:
  © OpenStreetMap contributors (ODbL 1.0) + 한국 공공데이터 + 서울시 상세(공공누리 제1유형, 분리 레이어).
- **Long description (EN):** Find the nearest public toilets in 212 regions worldwide with a short list, a detail screen and a tiny sketch on
  Even Realities G2 (Korea adds the Seoul detail layer and a main-road sketch). Opening status is hours-based (not a live check);
  wheelchair limited, customer-only and unknown fee are labelled honestly. Outside Korea the sketch is a dot map with a straight guide;
  with your own ORS key real walking routes work worldwide (TMAP is Korea only). Data: © OpenStreetMap contributors (ODbL 1.0) +
  Korean public data + a separate Seoul layer (KOGL Type 1).
- **Data notice:** © OpenStreetMap contributors (ODbL 1.0) + 한국 공공데이터. 서울 상세는 공공누리 제1유형(출처표시) 분리 레이어.
  실시간 점유 정보는 제공하지 않으며, 운영시간은 게시된 일정 기준입니다.
- **Privacy policy:** `https://cheumbu.github.io/toilet-nav/privacy.html`
