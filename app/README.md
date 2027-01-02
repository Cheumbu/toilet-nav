# toilet-nav app — Even Hub app (G2 glasses UI + source-only web companion)

> **v1.4.2 Beta** — rebuild-failure recovery, list stabilisation and diagnostic counters (4-person meeting 2027-01-02): masters `rebuildRecoveryV1` · `listStabilityV1` · `diagCountersV1` + sub-flags `renderBackoffV1` · `renderWatchdogV1` · `staleLayoutStableV1` (default ON). On a failed screen apply only `lastSpec` is invalidated and `committedScreen` is kept; input follows the visible screen (facility ID · committed menu snapshot); a failed transition rolls the logical view back and keeps the intent; exponential backoff 300→4,800 ms (6 attempts · 20 s budget) with a drain-queue gate; 5 s rebuild watchdog (detection only); list distance quantisation 1 m/5 m/10 m, adaptive threshold 15–30 m, 2 s minimum interval, 10 s max hold, 15 m stable re-sort, 500 ms hold after a tap; unified normal/stale list layout (0 rebuilds); `renderHealth` detail block + `화면 적용 집계` wording.
>
> **v1.4.1 Beta** — integrated stability patch (4-person bug audit 2027-01-02): master `inputReliabilityV3` + 15 per-item rollback flags (default ON; OFF → v1.4.0 for that item). K2 exit state machine (`exitLifecycleV2`/`exitWatchdogV1`, request 4 s / dialog 10 s) · K3 atomic `CommittedScreen` + facility-ID list tap (`screenCommitV2`/`listSnapshotAtomicV1`) · B8 transition lock · K4 `gesturePolicyV3` root double-tap policy + explicit `Exit app` menu + v3 hints · B1/C10 `lockQueueV1` per-action locks + screen-epoch 200 ms TTL queue · B2 `doubleTapGuardV1` 350 ms · B4/B9 `tripFrameIsolationV2`/`sketchSessionScopeV1` frame-cache isolation + trip-validated responses · K1 `mapLabelLocaleV2`/`labelFontKoExpandV1` (1,314 label glyphs incl. 1,219 Hangul, hex-packed, NFC, fallback counters) · B3/C11 `mapReadinessV3`/`initWatchdogV1` (0–1.5 s immediate · 1.5–5 s Preparing · >5 s No road map, road failure TTL 20 s) · B5 `badgeActualFrameV1` · B6 `departureReanchorV1` · B10 `ttcSec > 0` · B11 glyph test. New test `tests/v141-reliability-pack.test.ts` 38 → 86 files / 1,514 tests · `build/toilet-nav-v1.4.1.ehpk` 260,585 B sha256 `9ca22f7611d2bd6fe5d0d95f9113c15f6392262499e0822258be7173fca554df`.
>
> **v1.4.0 Beta** — FlowDepth Adaptive 2.0 (candidate A, 4-person meeting 2027-01-02): master `flowDepthV2` + per-item rollback flags `flowDepthTiltV2` · `flowDepthBlockV2` · `flowDepthPrecisionEntryV2` · `flowDepthInitialReadyV2` · `flowDepthModeBadgeV2` (default ON; OFF → v1.3.3 for that item). F2 k=0.50 · s0=1.10 · ty=8 · yBot=132; walk scene blocks 3/3 · occlusion 0 px · ribbon far min 3 px; night ty=8 [WC] pin topY=6 safety clamp (fallback=false, no clipping); block V floor 0.85 → 0.80; PRECISION entry turn ≤20 m / reliable TTC ≤8 s / alley ≥12 held 3 s / fast walk ≥1.9 m/s held 2 s (release >30 m · ≤9 · <1.6 m/s 5 s); RUN ≥2.5 m/s 2 s, off-route banner immediate E, 8 s dwell + 5 s banner grace unchanged; first screen INITIALIZING — no blank dots frame (keep last valid frame or `지도 준비 중…`, F2 next frame, E first when safety applies); short renderer-based mode badge `2.5D`/`평면` in the existing legend line (0 new containers, 0 rebuilds); phone toggle renamed `적응형 입체 지도` (5 languages). New test `tests/v140-flow-depth-v2.test.ts` 30.
>
> **v1.3.3 Beta** — Pocket Mode readability (user report: the Pocket Mode screen was too dark): the OLED black background stays `#000000`; only the text and buttons are brightened to a readable grey — `POCKET_DIM_TEXT_HEX` `#2a2a2a` → `#8a8a8a` (~6:1 contrast on black), banner `#3a3a3a` → `#c0c0c0` (~11.5:1), buttons keep `background:#000` with border `#2a2a2a` → `#666666` (~3.7:1) and text `#3a3a3a` → `#b8b8b8` (~10.6:1); constants `POCKET_BANNER_TEXT_HEX` · `POCKET_BUTTON_BORDER_HEX` · `POCKET_BUTTON_TEXT_HEX`; new test `tests/v133-pocket-contrast.test.ts` 6.
>
> **v1.3.2 Beta** — G2 map flicker reduction P0 (5 items, 4-person meeting 2027-01-02 18:05): ① `fixedDialLayout` — dialLabel x/w fixed to the max measured width across ko/en/ja/zh-Hans/zh-Hant (arrived '' included) so label changes never alter `layoutSignature` → 0 `rebuildPageContainer` ② `heartbeatDecoupled` + `urgentBudgetReserved` — heartbeat 2,000 → 4,000 ms, conditional, own `heartbeatSketchBudget` (never touches `urgentSketchBudget`: 0 urgent tokens spent) ③ `flowDepthHysteresis` — `FLOW_DEPTH_MIN_DWELL_MS` 3,000 → 8,000 asymmetric (PRECISION entry immediate, release 8 s) + 5 s normal-state grace after an off-route banner clears ④ `bannerHysteresis` — banner distance 5 m/10 m kept + 2 m/3 m boundary hysteresis · 8-way rejoin arrow ±30°·1 s (≥60° immediate) ⑤ `adaptiveSketchInterval` — skip at stop · 5,000 ms slow/after stop · 4,000 ms walking · 3,000 ms fast walk (≥1.9 m/s)/TTC ≤5 s · anchor 5 m · first frame at once on departure. Master `sketchStabilityV2` + per-item rollback flags all default ON (OFF → v1.3.1 for that item).
>
> **v1.3.1 Beta** — off-route banner fix: banner font regenerated bolder (`scripts/gen_banner_font.py` threshold 130 → 110 + 1 px horizontal fake-bold, advance widths unchanged; 165 glyphs for ko/en/ja/zh-Hans/zh-Hant, ASCII and 8 return arrows) and `renderE` now calls `drawBannerBand` last so the route ribbon, turn ring, scale bar, label, compass, self marker and [WC] pin never cover the banner band (y=0..23) · banner-active self marker is drawn at `BANNER_MARKER_MIN_CY` like `sketch.ts`.
>
> **v1.3.0 Beta** — P0 5-item stability fixes: off-route detect 20 m · 5 s, AutoRerouteGuard v2 (10 s cooldown + backoff, 60 s 3 / 10 min 6 sliding budget + dedupe, 200 auto/day, hard cap 800, 429 quota pause, headingHold split), RouteTracker v2 (±100 m window, global re-projection, 20 s projection freeze) + LocationEstimator soft-hold, 4-stage reroute fallback (keep route · local road-aligned detour · straight bearing), StableZoomController (top 12 px fixed, 400 m auto cap, ±20% hysteresis, 5 s dwell, one step, manual overview 600 m+), continuousSketchV2 (OFF_ROUTE never suppresses the sketch, 2 s heartbeat, blank frame never sent, last valid frame + `지도 일시 지연 · N초`, local diagnostics counters). Rollback flags `rerouteV2` · `positionTrackingV2` · `estimatorSoftHold` · `stableZoomV2` · `continuousSketchV2` (default ON).
>
> **v1.2.0 Beta** — G2 FlowDepth Adaptive (F2, k=0.40) — adaptive 2.5D sketch: gentle perspective k=0.40 · s0=1.10 · ty=12 while walking with a vertical [WC] beacon pin (pole 6–18 px, top margin ≥6 px, ground-badge fallback), a tapered 5→3 px route ribbon, up to 3 protected solid blocks (3–4 px · 0 px occlusion) and 25/50 m distance ticks instead of the scale bar · auto-switches to flat E-70 + pin within 30 m of a turn / in complex alleys / at fast walk ≥1.9 m/s, and to flat E-70 while running ≥2.5 m/s 2 s · phone toggle 입체 지도(2.5D) (default ON, 1 tap → v1.1.3 flat sketch) · every frame 288×144 4-bit 20,736 B · rollback flags flowDepthAdaptive · perspectiveProjection · verticalWCBeacon · selectiveExtrusion · automaticModeSwitch · no new permission/SDK/host (`glasses/flow-depth.ts`, `glasses/flow-depth-tilt.ts`, `core/navigation/flow-depth-mode.ts`, `core/flow-depth-settings.ts`, `phone-flow-depth-settings.ts`; phone `지도 표시` toggle default ON; `build/toilet-nav-v1.2.0.ehpk` 232,577 bytes, sha256 `9997d414d81612eb40a8c8228ce94ef758c1a44ad40463a2ac379354253206a5`).
>
> **v1.1.3 Beta** — v1.1.2 usability-audit P1 fixes F-01~F-08 (`companion/pocket-mode.ts` re-entry bar + `reenter()` wired · 1-bit compass recovery notice `tn.heading.v1.recoveryNoticeDone` (5 languages, no auto-restore) · `detailCoverageCovers` coverage containment reuse · `computeTurnIndicator` / `drawTurnEdgeIndicator` off-screen next-turn edge chevron below the banner · `RouteCameraAnchor` `breakContinuity()` + gap dt clamp + stop-noise tolerance · `.tn-target-marker` WC destination marker + map-pinned 44 px `.tn-fit-route` (내 위치와 목적지 보기 / Show both) · compass `denied` via Permissions API / listener SecurityError·NotAllowedError / explicit `requestPermission()` · cached road lines kept during a wider-span fetch · `APP_VERSION = '1.1.3'`; new tests `tests/v113-p1-ux.test.ts` 38) · **v1.1.2 Beta** — E-70 camera anchor hybrid (`routeCameraAnchorV1` · `core/navigation/route-camera-anchor.ts` RouteCameraAnchor · `core/roads.ts` self-anchored `buildRouteSketchModel({ anchorYRatio })` + `routeSketchAnchorSpan` · first frame centered (144,72) → reliable movement ≥2 s · ≥3 m · ≥0.6 m/s → one step per real sketch transmit 0.6 → 0.7 (144,100.8) · short stop keeps 0.7 · ≥15 s stop/arrival → center · nextStep/reroute keep anchor · low-GPS freeze · phone map `start({ center, self })` self marker + 5-language `전체 보기 / Fit route` button (fitBounds on tap only) · fallback `self` bug fixed · `APP_VERSION = '1.1.2'`; new tests `tests/v112-camera-anchor.test.ts` 28 · `tests/v112-plugin.test.ts` 4 · `tests/v112-phone-map.test.ts` 6) · **v1.1.1 Beta hotfix** — compass auto-OFF fix (`userOptIn` separated from sensor state · `starting`/`active`/`stale`/`paused`/terminal · transient 2 s timeout → retryable `stale`, never `unsupported`, saved `'1'` untouched · bounded retry 2,000→5,000 ms max 2 · budget not reset per `start()` · `runId` timer guard · `paused → visible` re-validates (H8) · terminal only for true capability absence · honest status line + received/accepted/rejected/listening counter in 5 languages · `APP_VERSION = '1.1.1'`; new tests `tests/v111-compass-retry.test.ts`) · **v1.1.0 Beta** — pocket navigation + speed-adaptive guidance engine (P0 default ON: `pocketModeV1` · `wakeLockV1` · `pocketHiddenPolicyV1` · `locationFreshnessV1` · `speedProfileV1` · `ttcManeuverV1` · `blePriorityV1` · `runUiV1`; P1 default OFF: `adaptiveEmaV1` · `positionPredictionV1` · `speedHeadingFusionV1` · `sketchLookAheadV1` · `sketchPreRenderV1`; `APP_VERSION = '1.1.0'`; new `companion/pocket-mode.ts`, `companion/wake-lock.ts`, `core/navigation/speed-profile.ts`; new tests `tests/v110-pocket-speed.test.ts`, `tests/v110-plugin.test.ts`; honest limit — physical screen-off guidance is not guaranteed in WebView) · **v1.0.0 Beta** — integrated live-navigation patch (adaptiveSketch · urgentSketch · unifiedScheduler · fastLocationFallback · autoHeadingFusion · compassPrompt · unifiedNavView · adaptiveTurnDistance · freshnessUI · autoRerouteDefault · localRejoinHint · arrivalV2 · voiceHaptic (default OFF) · quickDestinationSwitch — each with a rollback flag in `DEFAULT_FEATURE_FLAGS`; `APP_VERSION = '1.0.0'`; new `glasses/voice-haptic.ts`, `glasses/compass-prompt.ts`, `glasses/freshness.ts`, `core/routing/rejoin.ts`, `core/navigation/quick-switch.ts`; new tests `tests/v100-live-nav.test.ts`, `tests/v100-plugin.test.ts`) · v0.9.6 Beta — passed-route 25 m tail: `config.ts` `SKETCH_PASSED_TAIL_M = 25` · `core/roads.ts` `trimPassedTail(points, maxM)` cuts the walked path (`route.passed`) from the current position backwards by real haversine metres (cut point interpolated on the segment · within 25 m keeps the start · 0 m → empty array) and `buildRouteSketchModel()` applies it — `route.ahead` and the passed style (brightness 7 · 2 px) unchanged; straight-mode dotted line, arrival state, heading-up/north-up no regression. Tests `v096-passed-tail.test.ts` 16 (68 files / 1,066 tests).
>
> **v0.9.5 Beta** — version bump only: no code, logic or behaviour change from v0.9.4. Republished so the Even Hub Change log can be replaced with plain-language notes.
>
> **v0.9.4 Beta** — standalone launch guide (B안) + last-location fallback (절충안): `src/glasses/location-guide.ts` (`LOCATION_GUIDE_CARDS` · `classifyLocationError` · `isLastFixUsable` · `startRetryExhausted`) · start state machine `beginLocationGuide()` / `runGuideAttempt()` — first `getAppLocation` (4 s) fail → `위치 잡는 중…` card (`휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요`, hint `더블탭: 종료`) + retries every 3 s × 5 = 15 s → push/retry success → list · permission error → `위치 권한이 꺼져 있어요` card (auto-retry stops · tap restarts) · exhausted → `폰에서 앱을 한 번 열어 주세요` card (tap = restart loop · double-tap = exit) · `source.ts` `lastError()` capture · config `LOCATION_FIRST_REQUEST_MS 4000 · LOCATION_RETRY_INTERVAL_MS 3000 · LOCATION_RETRY_REQUEST_MS 3000 · LOCATION_RETRY_TOTAL_MS 15000 · LOCATION_RETRY_MAX_ATTEMPTS 5 · LAST_FIX_STALE_MS 30000 · LAST_FIX_MAX_AGE_MS 600000 · STALE_RETRY_INTERVAL_MS 3000 · STALE_RETRY_REQUEST_MS 3000 · STALE_PROBE_TIMEOUT_MS 3000`. Last-location fallback (memory only — never stored): 30 s without a fix → silent probe → fail & last fix ≤10 min → `마지막 위치 기준` header badge (`listBadge`) + status line `위치 다시 잡는 중… 탭: 다시 시도` (y 212, capture, tap = retry now) + 4-row list + detail hint prefix; 3 s background reacquire loop clears the badge on a new fix; 10 min → `폰에서 앱을 한 번 열어 주세요` card. 5 languages · view.ts `buildLastLocationBadge/Status` · `buildMessageView` new actions · tests `v094-standalone-guide.test.ts` (24; suite 67 files / 1,050 tests).
>
> **v0.9.3 Beta** — tap view-switch immediacy: `ImageTask.urgentSketch` + `viewSwitchUrgent` (only in the `handleTap()` `toggleView` branch) sends the next sketch at once — `SKETCH_SWITCH_MIN_MS` 300 ms floor · dedicated `UrgentImageBudget` (burst 20,736 B × 2 · refill × 12/min = 2 per 10 s, separate from the dial budget · consumed on a successful send only, and only earlier than the 5 s tier) · budget empty → 5 s tier fallback · flag one-shot (cleared on send/discard/rebuild/stop) · `userActionRender` one-shot bypasses the 600 ms Fast text tier for the toggle render only · text upgrade before image kept (serial `drainSdkQueue`) · no extra view marker · tests `v093-tap-switch-latency.test.ts` (10; suite 66 files / 1,026 tests).
>
> **v0.9.2 Beta** — v0.9.1 audit P1 patch: `DetailLoadResult` (ready/partial/empty/failed/disabled · tile bboxes · missing · retryAt) · per-tile backoff 30 s → 2× → 300 s + area cooldown · `detailAutoLive` gate + in-flight OFF discard · partial tile coverage (ok/empty only) · `cache.ts` per-layer caps (`ofm-detail` 6 MiB, LRU within layer, restored from IndexedDB stats, failed put rollback) · direction card CY 48 / ring 42 / arrow R ≤ 43 + off-route banner (top 24 px band, computed area, 146-glyph banner font) · route menu 뒤로 / 경로 재탐색 / 직선으로 전환 / 위치 새로고침 + `길게: 메뉴` discovery hint · `name:en` label fallback · scale-bar black backing · tests `v092-p1-regression.test.ts` (41; suite 65 files / 1,016 tests).
>
> **v0.9.1 Beta** — z14 detail sketch + MoveInteractionModel: `src/glasses/move-interaction.ts` (`resolveMoveInteraction` — single source for hint/banner/menu/tap · `더블탭: 뒤로` 5 languages · route walking tap = view toggle (map ↔ direction card `direction-view.ts`) fixed · reroute only in the OS menu back → reroute → detail → refresh · off-route banner `경로 이탈 45m · 메뉴=재탐색`) · `src/data/ofm-detail.ts` (selective z14 parse: building ≥30 m² · park/landcover green · water · minor/service/footway/pedestrian/path 5 m simplify · station/road label candidate · POI dropped · `DetailByteBudget` 6 MiB cache / 8 MiB session) · `loader.loadDetailSketchAround` (z14 only · ≤4 tiles · concurrency 2 · own `ofm-detail` cache layer · Korea runs in parallel on top of `roads/kr`) · `core/roads.ts` `buildDetailGeometry()` (screen area ≥9 px² · buildings ≤120 / vertices ≤8,000 · minor ≤240 lines) · `glasses/sketch.ts` `drawDetailLayer` · `adaptiveScaleBar` 25/50/100 m · `drawMapLabel` (12 px bitmap label font `label-font.generated.ts`, max 1, upright, overlap-avoiding) · flags `detailSketchV1` · `ofmDetailKoreaV1` · tests `v091-detail-map.test.ts` (34; suite 64 files / 975 tests).
>
> **v0.9.0 Beta** — phone compass fusion (plan A · opt-in default OFF): `src/companion/compass-sensor.ts` (Android `deviceorientationabsolute` only · `absolute === true` + finite alpha only · `wrap360(360 − alpha + screenOrientationAngle)` · 12.5 Hz downsample + EMA · pause on hidden · iOS disabled · 2 s timeout unsupported · memory only) · `src/core/heading/compass-fusion.ts` (3 s hand-held hysteresis · STOPPED w_cmp 0.80 / GPS 0.00 · SLOW 0.65 / 0.25 · fast walk 0 · freshness · `|gps − compass| > 45°` ×3 → 20 s cooldown) · `HeadingEngine.updateCompass()/endCompass()` (separate `headingRevision`, 15 s stationary NORTH release deferred only while compass valid, 90° turn ≤ 2 s) · phone `방향` section toggle `나침반 방향 사용` (`tn.heading.v1.compassEnabled`, default OFF) + 5-language texts · glasses basis `폰 나침반` · diag compass counters · `compassFusionV1` default `true` (user toggle stays OFF). No new permission/SDK/network host; raw `fix.heading` untouched.
>
> **v0.8.2 Beta** — v0.9.0 stage-0 WebView sensor probe: isolated `src/companion/compass-probe.ts` (feature detection + 10 s sample run; `requestPermission()` only inside the explicit click, at most once per controller; 0 auto requests; in-memory only; raw JSON ≤ 24 samples · no raw UA) + phone diagnostic `센서 프로브` card (`app/src/phone-compass-probe.ts`, inside the collapsible status details: `나침반 센서 테스트` → summary rows + `원시 JSON 복사`, 5 languages · 44 px · aria-label). `compassFusionV1` default `false`; `fix.heading` / `HeadingEngine` / off-route / auto reroute untouched. No new permission/SDK/network host.
>
> **v0.8.1 Beta** — navigation-grade heading engine (`core/heading/`: shortest-angle filter α≤0.55 · turn-detector 2-fix 90°/180° snap · HOLD/NORTH/RECOVERING state machine · 15 s stationary release · conservative displacement fallback default OFF · urgent dial ≥ 1,000 ms with 60 KB/min budget · 5 m `Here` dial label · 5-language direction guidance · `headingEngineV2` rollback flag). No new permission/SDK. On top of v0.8.0 Beta — semi-automatic off-route reroute (A안 inverted top band banner with black 0-pixel bitmap text in 5 languages · local return dotted line · `N` compass lowered below the banner · `[WC]`/self clamped) + opt-in automatic reroute (default OFF) with a triple safety guard (≥ 35 m · 10 s trusted fix · 30 s cooldown · max 3 per trip → semi-automatic banner `자동 재탐색 3회 완료 · 탭=재탐색`), a phone `자동 재탐색` toggle (`tn.routing.v1.autoReroute`), diagnostics counters (`autoRerouteCount` · `manualRerouteCount` · `offRouteEvents`), and double-tap hint guidance on every move screen hint (`탭: 재탐색 · 더블탭: 상세 (경로 유지)` etc., 5 languages ≤ 572 px). No Public submission, public phone number left blank, gesture contract v1 unchanged. On top of **v0.7.1 Beta** — stability patch from the 3rd 4-person usability audit (P1 + agreed items): trip/view lifetime split (F-01), settings/consent revision race guard (F-05), missing-accuracy safe policy + `near` paradox fix (F-02), location delay intermediate guidance (F-03 · F-18), `여기서 ○○` maneuver phase (F-10), stream diagnostics (F-04), stationary distance symmetry (F-11), dial label (F-09), two-line arrival lines · `1km` · imperial route units · `findingRoute` removal (F-06), minimal UX recovery (F-07 · F-14 · F-12 · F-19 · F-17 · F-16), plus map legibility (Smart A markers ▲/◎ + `[WC]` badge, 5-language legend, real road-width 2-pass casing + centre line, route chevrons, circular `N` compass badge).
>
> **v0.7.0 Beta** — navigation engine split into 5 stages: `core/location/source.ts` (LocationInputManager: push + adaptive polling state machine, single-flight `getAppLocation`, watchdog), `core/location/estimator.ts` (accuracy gate, adaptive EMA, outlier quarantine, motion), `core/navigation/engine.ts` (immutable `NavigationSnapshot`, display hysteresis), `glasses/render-scheduler.ts` (single 3-tier scheduler: text 600 ms, dial 1,500 ms, sketch 5,000 ms/10 m/15°, O-1 sketch key, coverage road data), and the existing serial `drainSdkQueue` executor; `core/navigation/arrival.ts` + `core/routing/tracker.ts` add the arrival state machine, window projection and distance ratio correction. While a route is being searched the hint shows the double-tap back indicator (5 languages) and double-tap cancels the request.
>
> **v0.6.5** — hotfix: live distance while moving. The move screen's remaining distance and dial now tick down as you walk
> without re-tapping: `routeRenderKey()` buckets distance in 2 m (below 100 m) / 5 m (from 100 m) instead of 10 m, straight
> mode re-renders texts and the dial on every 2 m/5 m displayed-distance change (sketch/road refetch still on the 8 m /
> `centerKey` gate), `startAppLocationUpdates` asks for `distanceFilter: 2`, and a 2 s backup poll calls
> `getAppLocation({ timeoutMs: 2000 })` while on the move view only when no push arrived for 2 s (stopped on leaving the
> move view). `openMove()` and reroute try a fresh location first.
>
> **v0.6.4** — hotfix: the walking-route mode is restored on a plugin restart. The phone routing view was mounted before
> `routingSettings.load()` and captured the mount-time `deps.settings.mode` (default `basic`); `refresh()` now reads the store mode
> directly, so a saved `key` mode (or saved `basic`) is what shows after boot.
>
> **v0.6.3** — stability patch from the 4-person feature audit: generation-staged offline saves (`beginReplacement` →
> `putReplacementBundle` → `commitReplacement` / `abortReplacement`, old pack kept on failure/cancel/quota, operation-generation
> checks), language buttons paused while saving, saved walking-route mode (`tn.routing.v1.mode`, 0 external calls in `basic` mode,
> in-flight cancel on key→basic), memory-downgrade warning banner after one limited retry, `target="_blank" rel="noopener noreferrer"`
> on all four info links, `MiB` units, `저장` wording, two-step pin delete confirmation, status summary `role="status"`, no
> auto-expanded city list, real tile-count progress, Korean empty-pack fallback, zh wording polish.
>
> **v0.6.2** — save roads around your current location worldwide (`src/data/local-pins.ts`: OpenFreeMap z13 3×3 tiles →
> `local-pin:{latGrid}:{lonGrid}` in the 50 MiB offline store, `loader.saveLocalPinAround` / `loadRoadLinesFromLocalPin`,
> consulted before live OpenFreeMap) and a phone UI overhaul: 3×2 language grid, collapsible status summary (collapsed when OK,
> auto-expands on warnings/failures), capacity gauge bar, card A `내 주변 바로 저장` + saved pin list, card B `여행지 도시 미리 받기`
> with collapsible city list, 2-step walking-route switch (`기본 직선 안내` ↔ `본인 키로 실제 도보 경로`), and `피드백 · 정보`
> (Google Form · GitHub Issues · privacy policy · attribution). 5 languages throughout, 44 px targets, dark AA tokens only.
>
> **v0.6.1** — Simplified (`zh-Hans`) + Traditional (`zh-Hant`) Chinese across every screen (5 complete dictionaries, 157 keys each),
> phone language bar at the top of the phone screen (`src/ui-lang.ts` — Auto · 한국어 · English · 日本語 · 简体中文 · 繁體中文,
> stored in Even Hub host storage `tn.ui.lang.v1` with a `localStorage` fallback, whole phone screen re-rendered and
> `ToiletGlassesPlugin.setLang` redrawing the current glasses screen), feedback links (5-language Google Form + GitHub Issues) in
> the phone UI bottom and the web companion footer, `.github/ISSUE_TEMPLATE/` bug_report · data_issue · feature_request · config.
>
> **v0.6.0** — cache & storage redesign + remaining v0.5.3-audit P1/P2 structure fixes: IndexedDB cache v2 (`meta` store · `stats` counters ·
> `[layer, at]` index-cursor eviction · lossless v1→v2 migration); offline road-pack store v2 (`bundle_meta` + `by_pack` index · `stats`
> counters · city staging `beginPack`/`commitPack`/`abortPack` · `cleanupOrphans`); `QuotaExceededError` told apart from other errors and
> memory-only fallback (`ResilientLayerCache` / `ResilientOfflineRoadPackStore`); Korean `roads/kr` bundle LRU (12 entries / 8 MiB) and
> in-flight sharing; OFM tile memo capped at 48 and TileJSON 60 s backoff; boundary-based opening-hours `nextChange`; corrected Korea
> boundary `KR_BBOXES` (Tsushima/Kyushu excluded); `redactSecrets` hardening tests; phone road-pack progress `role="status"` /
> `aria-live="polite"`, flag `aria-hidden` + country name, 44 px touch targets (`index.html`).
>
> **v0.5.4** — stability & clarity patch (4-agent audit P0-13 + core UX): one serial SDK transport executor for create/rebuild/`textContainerUpgrade`/image/loading-dot sends with `pageEpoch` screen-generation checks and latest-render coalescing; `displayedEntries` list snapshot; reroute refusal/failure keeps the route and shows a `routeNotice` line; `navEpoch` + request-id session isolation; exit-dialog & OS-menu generation guards; rebuild/text-upgrade recovery (`lastSpec=null`); overnight closing rule; `roadCacheKey` with span; corrupt gzip/JSON cache repair; two-line turn guidance (`dirWord` / `dirDist`); list rows `25m · name · status · tag` at `LIST_Y` 48; loading notice `오프라인 도로 팩` and 1,000 ms dots; `주변에 없음` auto re-search; detail body status → hours → tags; message-card next action; diagnostics ko/en/ja; companion map DOM + OpenMapTiles credit.
>
> **v0.5.3** replaced the loading screen with the confirmed **1안 design** (`위치 핀 + 화장실 픽토그램`):
> - **Pin art** (`src/glasses/loading-art.ts`, new): pure pixel renderer → **96×110 4-bit grayscale (5,280 B, `updateImageRawData`)**,
>   crisp pixel art (3×3 supersampling majority, no anti-aliasing) traced from `01-pin-wc-centered.png`: map-pin ring (centre (48,48),
>   outer r 36.5 · hole r 28.5) + teardrop tail to y 99.3 (brightness 14) · man/woman restroom pictogram (15) · 2 px centre divider (8)
>   · two floor-ripple ellipses at (48,102) — inner 21.0×2.8 (9) · outer 37.0×5.4 (5).
> - **Loading page** = 1 image container + 5 centred text containers: `loadingArt` (96×110, x=240, y=12) · `loadingTitle` (y=122, tc 4) ·
>   `loadingDots` (y=154, tc 3, the single event-capture container) · `loadingNotice1/2` (y=186/213, tc 3) · `loadingHint` (y=252, tc 1).
>   Every text container is centred by measured width `x = floor((576 − textW) / 2)` (width = textW + 8). The v0.5.2 `loadingState`
>   (`불러오는 중…`) and block bar are removed; the v0.5.2 notice copy and `더블탭: 종료` are unchanged.
> - **3 loading dots** cycle `● ○ ○` → `○ ● ○` → `○ ○ ●` every 600 ms (`LOADING_DOTS_INTERVAL_MS`) via `textContainerUpgrade` on
>   `loadingDots` only while the loading screen is shown (paused during the exit dialog; stops when the list appears / `stop()`;
>   `loadingDotsIntervalMs: 0` disables). All three frames share one measured width, so the centre does not move.
> - Everything else — OFM live z13, 15 offline road packs + phone `[오프라인 도로 팩]`, `경로 탐색`, gesture contract v1, BYOK routes,
>   data tag `data-2026.12.27.4` — is unchanged.

> **v0.5.2** adds the overseas road sketch and the phone offline road packs:
> - **OpenFreeMap live z13 road tiles** (`src/data/ofm.ts` + `loader.ts`): overseas (and Korea when `roads/kr` fails), only the 1–4 z13 tiles intersecting the sketch bbox are
>   fetched (concurrency ≤ 2, no 3×3, no z14), `transportation` arterial classes 1–5 (+ `*_link`) are parsed with the minimal
>   `pbf` + `@mapbox/vector-tile` reader, simplified (DP 20 m) and drawn on the same 288×144 4-bit sketch. Dot sketch first → road
>   sketch on arrival; tiles cached in the 20 MiB LRU cache (layer `ofm`) + a parsed-tile memo; request generation + AbortSignal.
>   Supply order: Korea `roads/kr` → phone **offline road pack** → **OpenFreeMap live z13** (when `autoLive`) → dot sketch.
> - **Offline road packs** (`src/data/roads-regions.ts`, `site/roads/regions/`): 15 travel cities (Tokyo, Osaka, Kyoto, Fukuoka,
>   Taipei, Hong Kong, Singapore, Bangkok, Paris, London, New York, Sydney, Rome, Madrid, Berlin), 38 bundles, 760 tiles,
>   352,537 lines, 2.90 MB gzip — same format as `roads/kr`. Stored in a **separate IndexedDB `toilet-nav-offline-roads` (50 MiB cap)**.
> - **Phone `[오프라인 도로 팩]` section** (`src/phone-road-packs.ts`, mounted by `phone-diag.ts`): `자동 도로 정보 받기 (OFM 실시간)`
>   ON/OFF toggle (`src/core/roads-settings.ts`, key `tn.roads.v1.autoLive`, default ON), `사용량 / 50.0 MB`, best-effort note, city rows
>   (flag · name · size · `저장됨` · `% / MB` progress · `다운로드` / `다시 받기` / `삭제`), footer
>   `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`; dark AA contrast.
> - **Loading notice**: centred two-line, word-broken notice in ko/en/ja (`loadingNotice1/2`, `buildLoadingNotice`); loading page now
>   has 6 text containers (title 54 · state 81 · bar 108 · notice 143/170 · hint 252).
> - **`길 따라` → `경로 탐색`**: ko `routeBadge` / `hintMoveRouteStart` (`탭: 경로 탐색`) / `menuStartRoute` (`경로 탐색`);
>   en `Find route` / `Tap: find route` / `Find route`; ja `ルート検索`.
> - `app.json` whitelist adds `https://tiles.openfreemap.org` (5 origins); `DATA_TAG` = `data-2026.12.27.4`.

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
npm run build         # tsc --noEmit && vite build → dist/  (G2 package: no MapLibre, 5 network origins, ~100 KB gz)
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
│   ├── core/lru.ts             v0.6.0 BoundedLru (entry + weight capped LRU for bundle/tile memos)
│   ├── data/idb-util.ts        v0.6.0 IndexedDB request/transaction helpers + QuotaExceededError detection
│   ├── main.ts                 G2 entry: bridge wait with retry (3 s × 4) → glasses plugin; retryable error screen
│   ├── web.ts                  companion entry (imports maplibre-gl CSS + companion/) — build:web only
│   ├── config.ts               data URLs (Cheumbu, toilet-nav, data-2026.12.27.4), KR_BBOX, OFM tile URLs/limits, timeouts, radii, constants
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
│   │   ├── cache.ts            IndexedDB per-layer cache (20 MB LRU incl. layer `ofm`; in-memory when IndexedDB is absent)
│   │   ├── ofm.ts              OpenFreeMap z13 tile math, bbox→tiles (1–4), MVT transportation parser (pbf + @mapbox/vector-tile), DP 20 m, clipping
│   │   ├── roads-regions.ts    roads/regions manifest parser, bundle selection, 50 MiB IndexedDB store `toilet-nav-offline-roads` (+ memory store)
│   │   ├── local-pins.ts       v0.6.2 nearby road pin `local-pin:{latGrid}:{lonGrid}` — 3×3 z13 tiles, generation-staged save (v0.6.3), offline lookup (clipped), isKoreaLatLon
│   │   ├── loader.ts           manifest → global geoindex (0.25° cell → packs) → nearby packs → display list / lazy roads; Seoul layer only in Korea; cache-first for hashed files, in-flight dedupe, SHA-256 prefix check, no automatic expansion beyond radius
│   │   └── geoindex.ts         global spatial index parser + `selectGeoPacks` (cells → packs within the radius, sorted by bbox distance then smaller bbox area)
│   ├── core/roads-settings.ts  RoadSettingsStore — automatic overseas road layer ON/OFF (tn.roads.v1.autoLive, default ON)
│   ├── phone-road-packs.ts     phone WebView `오프라인 지도` section (capacity gauge, `내 주변 바로 저장` card + saved pins, `여행지 도시 미리 받기` card + toggle + collapsible city list, credit)
│   ├── i18n/                   en, ko, ja — complete dictionaries (app.json declares the same 3); unsupported → en
│   ├── glasses/
│   │   ├── text-guard.ts       G2 text guard (999 UTF-8 byte cap, no emoji; 26-unit wrap = rollback path)
│   │   ├── metrics.ts          measured-width text engine (pretext 0.1.4 table: Korean 18/20 px, line height 27 px; wrap/fit)
│   │   ├── font-metrics.generated.ts  generated advance-width tables (scripts/gen_font_metrics.py at the repo root)
│   │   ├── dial.ts             132×144 move dial — 16-direction pixel arrow mask cache (AA) + pixel distance text (9,504 B)
│   │   ├── view.ts             list (5 rows) / detail (≤ 8 lines) / move (relative 8-sector words, progress bar) models
│   │   ├── sketch.ts           288×144 4-bit sketch renderer: heading-up rotation, segment clipping, ◎/◆ 13 px markers, dotted line, north arrow, packer
│   │   ├── loading-art.ts      v0.5.3 loading 1안 96×110 4-bit renderer: pin ring + teardrop tail, restroom pictogram, divider, floor ripples (5,280 B)
│   │   ├── diag-i18n.ts        v0.5.4 phone-diagnostics copy in ko / en / ja
│   │   └── plugin.ts           Even Hub plugin (v0.3.0 B plan + v0.4.0 BYOK walking route): heading EMA/hysteresis, container split, image queue; double-tap exits (1) on every screen
│   └── companion/              (build:web only)
│       ├── location.ts         getAppLocation / startAppLocationUpdates + navigator.geolocation fallback (memory only)
│       ├── map.ts              MapLibre GL JS + OpenFreeMap → road sketch → point sketch fallback chain
│       ├── sketch-canvas.ts    draws the sketch model on the phone canvas
│       └── companion.ts        phone UI (list, detail, map, language, credits, privacy text); no default city; debounced updates (100 m / 15 s); request generation guard
└── tests/                      vitest — 46 files, 573 tests (incl. ofm, roads-regions, phone-road-packs, loading-notice, road-settings, roads-async, v054-regression, v060-cache-idb, v060-offline-store, v060-loader-memo, v060-lru + helpers/fake-indexeddb.ts)
```

## Glasses screen flow (src/glasses/plugin.ts) — gesture contract v1 (v0.5.1)

- **Tap (CLICK 0) = the screen's single primary forward action** — never back or exit: list → open detail, detail → start moving,
  move (direct, key saved) → start walking route, move (direct, no key) → key-setup notice (`폰에서 키 설정`, 0 API calls),
  move (route, moving) → manual reroute (3 per trip), move (route, arrived) → ignored, requesting → ignored,
  message → retry / 5 km expand.
- **Double-tap (DOUBLE_CLICK 3) = one step back** — detail → list, move → detail (a pending route request is cancelled first).
  **Only root screens (list · loading · message) call `shutDownPageContainer(1)`** (system exit confirmation, mode 1),
  guarded by `exitPending` (5 = "No" clears it; 4/5/7 are idempotent).
- **Tap-then-hold = OS context menu (`menuObject`)** — per screen: loading `새로고침`; list `새로고침 · 5km 확장 검색`;
  message `다시 시도 · 5km 확장 검색`; detail `목록으로 · 이동 시작 · 도보 경로 시작`;
  move direct·no key `상세로 · 직선 재탐색 · 키 설정 안내`; direct·key `상세로 · 경로 탐색 · 직선 재탐색`;
  requesting `요청 취소`; route moving `상세로 · 경로 재탐색 · 직선으로 전환`; route arrived `직선으로 전환`;
  fallback `재시도 · 직선 유지`. Every create/rebuild payload carries `menuObject` (omitting it clears the OS menu).
- **Standalone long-press (9·10) is recorded only** (no feature); `FOREGROUND_EXIT (5)` is never used for exit or reset.
- **Hint line** — bottom single line `y=252, h=27, textColor 1` on every screen, ko/en/ja, no `×` glyph (`탭`/`더블탭`).
- **List (v0.3.0)** — header `Nearby toilets` (tc 4) + `─` divider (tc 2) + **5 bordered rows** (40 px each,
  text ≤ 560 px): `120m · Open · Free` / `250m · Open · Wheelchair` / `400m · Hours unknown` /
  `600m · Closed · opens 09:00` + hint (y=252, tc 1). A tag is shown only when it is known and fits the row width. Tap = detail.
- **Detail (v0.3.0)** — bordered card (tc 4: name + `→ 120m · E · Open`) + body ≤ 3 lines (tc 3: `Hours-based open ·
  closes 22:00`, tags, `Hours: 24/7`) + `─` divider + credit ≤ 2 lines (tc 2: `© OpenStreetMap contributors (ODbL)` and
  `Seoul: KOGL Type 1`) + hint (y=252, tc 1). **8 text lines max, no scrolling. Single tap = move; double-tap = back to list.**
- **Move (v0.3.0 B plan)** — 8 containers (all with `zOrderIndex`, capture on `dirState`): `dial` image 132×144 (compass
  ring + 16-direction large pixel arrow + distance number, or ◆ target when arrived) · `dirWord` tc 4 (relative 8-sector
  `Left ahead` / absolute `SW`) · `dirState` tc 3 (≤ 2 lines: `On the way` / `Almost there · look around` / `Look around`)
  · `dirBasis` tc 3 (tc 2: `Heading up` / `North up`) · `sketch` image 288×144 (heading-up when fresh ≤ 30 s, else
  north-up; span ×4 distance, 300–1000 m) · `bodyName` tc 3 · `bodyInfo` tc 2 (status, `To go ██▁▁` progress bar against
  the start distance when ≥ 15 m, `Sketch · not directions`) · `hintMove` tc 1.
  Within 20–30 m → `Almost there · look around`; within 20 m → `Arrived` / `Look around`. Double-tap = back to detail;
  tap = start route / reroute / key notice depending on state (v0.5.1). The route badge reads `경로 탐색` / `Find route` / `ルート検索` (v0.5.2).
  Road sketch (v0.5.2): dots shown immediately, then road lines (Korea `roads/kr`; overseas offline pack → OpenFreeMap z13 live → none);
  without lines or on failure → point sketch. Rollback flags: `largeArrow`, `headingUp`, `measuredTextLayout` (default true).
- **Worldwide (v0.5.0)** — the global spatial index picks nearby packs at every coordinate (border points load packs from
  both countries). Overseas: ODbL layer only (0 Seoul-layer and 0 `roads/kr` requests); v0.5.2 supplies the road sketch from a saved
  offline road pack or OpenFreeMap live z13, else dot sketch with `No road sketch · straight guide` (`sketchDisclaimerNoRoads`);
  ORS walking routes worldwide, TMAP Korea only (`TMAP Korea only` + `Choose ORS or straight guide`).
- **Loading (v0.5.3, 1안 `위치 핀 + 화장실 픽토그램`)** — 6 containers (zOrderIndex 0..5): `loadingArt` image **96×110** at x=240, y=12
  (pin + restroom pictogram + floor ripples, 4-bit, 5,280 B) · `loadingTitle` (y=122, tc 4, centred) · `loadingDots` (y=154, tc 3,
  centred, the single event-capture container — `● ○ ○` → `○ ● ○` → `○ ○ ●` every 600 ms) · `loadingNotice1` (y=186) / `loadingNotice2`
  (y=213), tc 3, the v0.5.2 two-line notice, centred per line · `loadingHint` `더블탭: 종료` (y=252, tc 1, centred). Every text
  container uses `x = floor((576 − textW) / 2)`, width = textW + 8. Double-tap on loading still asks for exit confirmation.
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
| `app.json network.whitelist` | `https://cheumbu.github.io`, `https://cdn.jsdelivr.net`, `https://tiles.openfreemap.org` (+ opt-in `api.heigit.org`, `apis.openapi.sk.com`) | `scripts/configure_owner.py --owner <name>` |
| `src/config.ts PUBLIC_OWNER` / `PUBLIC_REPO` | `Cheumbu` / `toilet-nav` | same command |
| `src/config.ts DATA_TAG` | `data-2026.12.27.4` | same command with `--data-tag data-YYYY.MM.DD` |

`data-2026.12.27.1`, `data-2026.12.27.2` and `data-2026.12.27.3` stay published and immutable; new data goes to a new tag (`data-2026.12.27.4`).

## Not verified yet (needs real hardware)

- Even Hub WebView `getAppLocation` / `updateImageRawData` (including the 4-bit nibble order)
- Actual G2 glyph count per line, line wrapping, and the 999-byte simulator
- Long-press back from detail and double-tap exit on a real G2 device; `.ehpk` install and the lock-screen test
- OpenFreeMap tiles/glyphs/sprites CORS and MapLibre WebGL performance on a phone (web companion only)
- v0.8.1 on device: corner turn feel (2-fix snap · no rubber-banding), HOLD→NORTH when standing still (`방향 잡는 중` / `몇 걸음 걸어 보세요` · direction released 15 s after stopping), urgent dial timing/BLE load while walking a route, dial label `여기서` inside 5 m of a turn.
- v0.8.0 on device: inverted top band banner pixel text (5 languages) on the 288×144 sketch, `N` compass lowered to y=38, local return dotted line, opt-in auto reroute (35 m · 10 s → 30 s cooldown → 3 per trip → semi-auto banner), phone `자동 재탐색` toggle, double-tap hint wording.
- v0.7.1 on device: location delay intermediate guidance (`위치 갱신 지연` · `위치 확인 중` · `위치 복구`), `여기서 ○○` transition within 5 m of a turn, dial label (132 px) rendering, poor 10 m step · stationary distance freeze, `동의 철회` · key-setting banner · conditional loading notice.
- v0.7.0 on device: watch a route (straight and route mode) — the hint shows the double-tap back indicator while a route is searched, double-tap returns to detail and cancels the request; sketch images should no longer arrive every 2–5 m in route mode.
- v0.6.5 on device: walk while on the move screen without tapping — the remaining distance and dial numbers shrink every 2–3 m in both straight and route mode (with location pushes on, and when pushes pause the 2 s backup poll keeps it moving).
- v0.6.4 on device: save a key, choose `본인 키로 실제 도보 경로`, close and reopen the plugin — the radio stays on key mode with the key panel open (saved basic stays basic).
- v0.6.3 on device: re-saving a nearby pin while offline / changing language mid-save (previous pin kept, language buttons disabled
  with the note), `기본 직선 안내` with a saved key making 0 routing requests, switching to basic during an in-flight request, the
  storage-degraded banner, and the new-tab info links.
- v0.6.2 on device: saving roads around the current location on a real phone (bridge `getAppLocation` → 9 OpenFreeMap z13 tiles
  through the Even App WebView, progress, saved pin after an app restart), the road sketch appearing offline from that pin, the
  collapsible status summary auto-expanding on an error, the capacity gauge, the 2-step walking-route switch, and the privacy /
  attribution links.
- v0.6.1 on device: G2 firmware font rendering of zh-Hans/zh-Hant glyphs, the phone language bar + host-storage persistence, the glasses redraw on a language change, feedback links opening in the Even App WebView.
- v0.6.0 on device: v1→v2 cache/offline-store migration on a device with existing caches and saved city packs, `저장 공간이 부족해요` on a
  full store, partial-download cleanup after an app kill, screen-reader announcement of road-pack progress + country name, 44 px touch
  targets, and the corrected Korea boundary (Tsushima/Fukuoka take the overseas path).
- v0.5.4 on device: two-line turn guidance on the 156 px column, list rows with the facility name (5 rows, LIST_Y 48), the 1,000 ms dot
  cycle, the reroute refusal notice line and the `주변에 없음` auto re-search.
- v0.5.3 on device: the loading pin art (`loadingArt` image container 96×110 at x=240, y=12 — placement, crispness over BLE,
  4-bit nibble order), the 3-dot cycle timing and text centring in the G2 font.
- v0.5.2 on device: OpenFreeMap z13 GET from the Even Hub WebView (whitelist/CORS/Referer), overseas road sketch legibility,
  IndexedDB `toilet-nav-offline-roads` (50 MiB) persistence/eviction, phone `[오프라인 도로 팩]` rendering, centred loading notice
