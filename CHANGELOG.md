# Changelog

## [1.4.2] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: **rebuild 실패 복구·목록 안정화·진단 확장**(정식 4인 회의 2027-01-02 합의안). 마스터 3분할 `rebuildRecoveryV1` · `listStabilityV1` · `diagCountersV1` + 세부 `renderBackoffV1` · `renderWatchdogV1` · `staleLayoutStableV1`(모두 기본 ON · OFF → 해당 항목 v1.4.1 동작, 안전 불변조건은 OFF 에서도 유지). **① 진단 확장 + 엄격한 SDK 반환값 검증** — `PluginDiag.renderHealth?: RenderHealthDiag` 선택 중첩 객체(기존 fixture 호환): 입력 `eventTypeMissingCount`/`lastRawEventType`/`inputIgnoredRecoveryCount`(B7 누락=탭 정책 그대로) · 화면 적용 `startupSuccessCount`/`rebuildAttempt·Success·False·Exception·InvalidReturn·TimeoutCount`/`textUpgradeAttempt·Success·False·ExceptionCount`(+`textUpgradeInvalidReturnCount`)/`fastDeferredCount` · 복구·목록 `renderRetryCount`/`consecutiveRenderFailures`/`lastFailedFromKind`/`lastFailedToKind`/`lastRenderFailureKind`/`listUpdateSuppressedCount`/`staleEnterCount`/`staleExitCount`/`recoveryState`/`displayConfidence`/`lastRenderReason`. `rebuilt === true` 만 성공(undefined/null/비불리언 → 실패 + `rebuildInvalidReturnCount`, `textContainerUpgrade` 동일) · 예외는 false 로 이중 집계 금지. 진단 화면: 기존 6단계 + 7번째 하단 상세(`화면 적용·복구`) · `화면 전송 N회` → `화면 적용 집계 N회` · Fast 티어 보류의 `glassesSummary` 불일치를 committedScreen 기준으로 정정 · `diag-i18n.ts` 5개 국어 동기화 · 개인정보 0 · 추가 BLE 0. **② 스냅샷 분리 보존 + 입력 정합성** — `clearAppliedScreen()` 일괄 호출 중단 → `invalidateDiffBase()`(lastSpec 만 null) / `markDisplayUncertain()` / `resetScreenSession()` / `commitAppliedScreen()` 분리 · `displayConfidence`(confirmed/uncertain/unavailable) · `recoveryState`(idle/backoff/applying/suspended) · `pendingIntent` · `recoveryGeneration` · 입력은 committedScreen 기준(목록 행 탭 = 스냅샷 시설 ID 매핑·검증 · 메뉴 = 마지막 유효 메뉴 스냅샷 · 목록 더블탭 무동작·`앱 종료` 메뉴 유지) · 전환(list→detail/move, goBack) 실패 시 논리 view 를 committedScreen.kind 로 롤백·이동 부수 효과 취소·실패 의도 pendingIntent 보존(새 사용자 입력이 오면 폐기, 재시도 성공 시 원자 커밋). **③ 유한 지수 백오프 · 상한 · 무응답 감지** — 고정 300ms 무한 재시도 폐지 → `300→600→1,200→2,400→4,800ms`(최대 추가 5회 · 총 6회 시도 · 예산 20초) · 복구 게이트를 `drainSdkQueue` 에 통합해 자동 renderDirty(위치·로딩 점·이미지 배지) 우회 차단 · 성공 시 타이머 즉시 취소·연속 실패 초기화 · stop/종료(확정)/resume 세대 무효화 · 상한 도달 시 `suspended`(수동 새로고침·유효 resume·새 사용자 의도에서 재개) · `renderWatchdogV1` rebuild 5초 타임아웃은 감지 전용(`rebuildTimeoutCount`, sdkBusy 유지·원 Promise 종료 전 재호출 금지). OFF 에서도 300ms 고정 + 안전 상한 20회/30초. **④ 목록 전용 안정화(이동 화면 8m 정책 유지)** — 거리 표시 양자화(30m 이내 1m · 30~100m 5m · 100~1,000m 10m · 경계 히스테리시스 3m/값 여유, 표시 문자열 전용 · `ListDistanceQuantizer`) · 적응형 이동 임계 `max(15, min(30, accuracyM))`(누락 시 15m) · 최소 간격 2초 · 큰 이동 100m·stale 상태 변경·범위 이탈 우선 · 억제 시 최대 보류 10초(새 유효 fix 가 왔을 때만) · 안정 정렬(15m 이상 앞설 때만 재정렬) · 탭 직후 정렬 유예 500ms · 수동 새로고침(메뉴·상태 줄) 우회 즉시 반영 · **행별 textContainerUpgrade 미구현(2:1 보류)** · `staleLayoutStableV1`: 정상·stale 동일 컨테이너·5행 유지(헤더=`마지막 위치 기준`, 힌트 줄=상태 문구 → textContainerUpgrade 만, rebuild 0) — G2 계약(페이지당 이벤트 캡처 1개)상 두 번째 캡처 컨테이너를 둘 수 없어 stale 상태 줄 직접 탭 대신 OS 메뉴 `새로고침`(manualStaleRetry)으로 유지. Tests: new app/tests/v142-rebuild-stability.test.ts 32 (24 시나리오 포괄) + version pins → 87 files / 1,546 tests ×2 pass · tsc 0 · build:web ok · Python 62/62 · layer separation 0 · audit 0 hits · build/toilet-nav-v1.4.2.ehpk 266,388 B (+5,803 B / +2.2% vs v1.4.1 260,585 B) sha256 7446d08eec9a10ad7fde953d0fa7948f3b18455aba8f330b63a955b41b4bad34 (deterministic ×2 · min app 2.2.10 · SDK 0.0.16). Version 1.4.1 → 1.4.2 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept; no Public submission.

## [1.4.1] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: **통합 안정성 패치**(4인 버그 감사 2027-01-02 확정 P0+P1+P2 일괄 · 사용자 지시 "왜 한번에안해"). 마스터 `inputReliabilityV3` + 항목별 롤백 플래그 15종(기본 ON · OFF → 해당 항목 v1.4.0 동작, 영구 잠금 방지 안전장치·시설 ID 검증은 OFF 에서도 유지). **K2** `exitLifecycleV2`/`exitWatchdogV1` — 종료 전용 상태 머신(`exitGeneration` · 요청 시각 · 다이얼로그 등장 여부 · 요청 타임아웃 `EXIT_REQUEST_TIMEOUT_MS` 4s / 다이얼로그 워치독 `EXIT_DIALOG_WATCHDOG_MS` 10s 분리 · 4=등장·5=취소/FOREGROUND_EXIT 안전 복귀·7=확정 별도 처리 · 늦은 이전 세대 이벤트 무효화 · 해제 시 최신 화면 재렌더 + SDK 큐 재개 · 마스터 OFF 에서도 12s 안전 워치독). **K3+B8** `screenCommitV2`/`listSnapshotAtomicV1` — `CommittedScreen {screenId, pageEpoch, kind, spec, entries}` 단일 원자 커밋(rebuild 성공 뒤 epoch 가 바뀌어도 실제 적용 화면을 커밋) · `listEvent` 인덱스 → 커밋 스냅샷의 **시설 ID** 변환 후 검증·열기 · goBack/openDetail/openMove/QuickSwitch 전환 잠금(`transitionInFlight`)으로 전환 중 더블탭이 루트 종료로 새는 B8 차단. **K4+B1+B2** `gesturePolicyV3`/`lockQueueV1`/`doubleTapGuardV1` — 루트 더블탭 정책 통일(목록 유지 · 로딩/오류는 복귀 가능한 목록 · 종료는 명시 메뉴 `앱 종료` · 루트 힌트 v3 `탭: 열기 · 길게: 메뉴` / `길게: 메뉴`) · 전역 400ms `locked` 사일런트 드롭 폐지 → 동작별 실행 잠금 + 화면 세대 종속 최대 1건·TTL 200ms 큐(다른 화면 세대는 폐기) · C10 `lockFor` 세대 토큰 · 목록 선택·화면 전환 직후 350ms 더블탭 가드(B2). **B4** `tripFrameIsolationV2`/`sketchSessionScopeV1` — 완성 이미지 캐시(`lastValidSketchRaw`)를 여정 ID · 목적지 ID · 화면 세대 · 프레임 세대가 모두 일치할 때만 재사용(크기만 확인 폐기) · 전환 시 캐시 초기화(도로 데이터 캐시와 분리) · 준비 이미지 키에 시설·여정·세대 범위. **K1** `mapLabelLocaleV2`/`labelFontKoExpandV1` — 라벨 글리프 109 → **1,314**(한글 14 → **1,219**, +1,205: 부산·전국 주요 역명·지명·도로명 서브셋) · hex 비트열 압축 저장(`PACKED`) · NFC 정규화 · 미지원/대체 폴백 진단 카운터(`labelFallbackUnsupported/Alt/Last`) · 영어 폴백은 해외 안전망으로 유지. **B3+C11** `mapReadinessV3`/`initWatchdogV1` — 0~1.5s 즉시 안내 · 1.5~5s `지도 준비 중…` · 5s 초과 `도로 지도 없음`(무기한 대기 금지 · 백그라운드 요청 지속) · 경계 워치독 타이머 · 도로 실패 `'D'` 캐시 분리 + TTL 20s 재시도. **B5** `badgeActualFrameV1` — 모드 배지를 실제 전송된 프레임 렌더러 기준(준비 중·전송 전 표기 없음). **B6** `departureReanchorV1` — 출발 감지 시 재기준·dirty 동시 갱신. **B9** QuickSwitch 시 이전 목적지 도로/상세 응답 세대 검증 + 요청 취소. **B10** `noteTurnImminent` `ttcSec > 0` 가드. **B11** 배너·라벨 글리프 완전성 테스트. 유지: `FLOW_DEPTH_TILT` k=0.50·ty=8·s0=1.10 / `V≥0.80` / B7(eventType 누락=탭) / B12(RUN보다 PRECISION). 테스트: 신규 `app/tests/v141-reliability-pack.test.ts` 38 (K1~K4·B1~B6·B8~B11·C10/C11 경계) + 레거시 계약 테스트는 `inputReliabilityV3:false` 롤백 고정(버전 핀 1.4.1) → 86파일 / 1,514개 ×2 통과 · tsc 0 · build:web OK · Python 62/62 · layer separation 0 · audit 0. 빌드 `build/toilet-nav-v1.4.1.ehpk` **260,585 B**(v1.4.0 241,698 B 대비 +18,887 B / +7.8%) sha256 `9ca22f7611d2bd6fe5d0d95f9113c15f6392262499e0822258be7173fca554df` 결정성 ×2 (min app 2.2.10 · SDK 0.0.16). 새 권한·SDK·호스트·유료 서비스 0 · Beta 유지 · Public 제출 없음.

## [1.4.0] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: **FlowDepth Adaptive 2.0**(정식 4인 회의 2027-01-02 결론 · 사용자 확정 후보 A `k=0.50·ty=8·V≥0.80`). 마스터 `flowDepthV2` + 항목별 롤백 플래그 5종(`flowDepthTiltV2` · `flowDepthBlockV2` · `flowDepthPrecisionEntryV2` · `flowDepthInitialReadyV2` · `flowDepthModeBadgeV2`) 기본 ON — OFF 면 해당 항목 v1.3.3 복귀. ① **투영·블록**: `FLOW_DEPTH_TILT` `k` 0.40→0.50 · `ty` 12→8(롤백 `LEGACY_FLOW_DEPTH_TILT` k=0.40·ty=12) · `s0` 1.10 · `yBot` 132 유지, 블록 채택 상단 압축 하한 `FLOW_DEPTH_BLOCK_TOP_MIN_V` 0.85→0.80(보호 마스크는 완화하지 않는다 — 가림 0px 유지). 도보 250m 씬 **블록 3/3**(h3·h3·h3 · V=1.028) 채택 · 보호 마스크/도로/골목 가림 **0px** · 리본 근거리 5px→원거리 3px(원거리 최소 실측 3px · 샘플 208/208 커버 · 단절 0). 야간 복잡 골목 150m 씬 강제 F2(ty=8) — [WC] 핀 `topY=6`(안전 클램프 `FLOW_DEPTH_SAFE_TOP_PX`=6 경계 · `fallback=false` · 화면 밖 잘림 0 · 뱃지 y=6..18 · `foot=[178,33]`·`poleH=15`) · 블록 3/3 · 가림 0px · 리본 최소 3px. ② **PRECISION 진입 기준 완화**(`flow-depth-mode.ts` · `FlowDepthModeMachine` 옵션 `flowDepthV2`) — 다음 회전 `≤30→≤20m`(해제 `>40→>30m` 또는 없음) + 신뢰 가능한 `TTC ≤8초` 병행(`ttcSec`, 속도 표본 있을 때만) · 골목 밀도 `≥8→≥12` 가 **3초 지속**해야 진입(해제 `≤6→≤9`) · 빠른 걸음 `≥1.9 m/s` 1회 즉시→**2초 지속**(해제 `<1.6 m/s 5초` 유지). 안전 불변: RUN `≥2.5 m/s 2초` · 이탈 배너(`offRoute`) 즉시 E · `FLOW_DEPTH_MIN_DWELL_MS=8000` 비대칭 · `FLOW_DEPTH_BANNER_RELEASE_GRACE_MS=5000` 유지. ③ **첫 화면 진행 상태 분리**(`plugin.ts` `flowDepthMapPreparing()` · `INITIALIZING`) — 도로 요청 중 dots 빈 프레임(비검정 6.2%)을 보내지 않고, 직전 정상 프레임(`lastValidSketchRaw`)이 있으면 유지하며, 없으면 본문에 `지도 준비 중…`(5개 국어)을 표시(방향·거리 텍스트·다이얼은 즉시 선출력). 도로 도착 뒤 다음 예약 프레임에서 F2 — 회전 ≤20m 등 안전 조건이면 E 우선. 진단 `flowDepthMapState` · snapshot `flowDepthMapState`/`flowDepthBadge`(로컬만). ④ **짧은 모드 배지** — 실제 렌더러 기준(`effectiveFlowDepthRendererKind`) 한 토큰 `2.5D`/`평면`(en `Flat` · ja/zh `平面`)을 기존 `bodyInfo` 범례 줄 끝에 부착(고정 좌표·새 컨테이너 0·`layoutSignature` 불변→별도 rebuild 0·추가 BLE 이미지 프레임 0; 일본어 경로 범례는 공백을 줄여 `·2.5D` 로 572px 유지). 폰 설정 토글 명칭 `입체 지도(2.5D) 사용` → **`적응형 입체 지도`**(5개 국어 + 짧은 1줄 설명, 롤백 문구 `PHONE_FLOW_DEPTH_TEXT_V133`). Tests: new `app/tests/v140-flow-depth-v2.test.ts` 30 + 기존 상수·화면 문구 핀 갱신(plugin·routing-plugin·v071·roads-async·v120·v132) → 85 files / 1,476 tests ×2 pass · tsc --noEmit 0 · `npm run build:web` 성공 · Python 62/62 · layer separation problems 0 · audit 0 hits · `build/toilet-nav-v1.4.0.ehpk` **241,698 B** sha256 `e4bfb620afde6667d70bb64812e3604cc0ca0c1fc45ecd3b27125ad924edc651` (deterministic ×2 · min app 2.2.10 · SDK 0.0.16). Version 1.3.3 → 1.4.0 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept; no Public submission.

## [1.3.3] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: 포켓 모드 글씨·버튼 가독성 개선(사용자 실기기 지적 "이 화면 넘 어두움" → 확인 "배경(#000000)은 유지하고 글씨·버튼만 읽기 편한 회색으로"). `config.ts`: `POCKET_BG_HEX` `#000000` 유지 · `POCKET_DIM_TEXT_HEX` `#2a2a2a` → `#8a8a8a`(배경 #000000 위 명암비 약 6:1, 순백 눈부심·번인 회피). `companion/pocket-mode.ts` `createDomPocketOverlay`: 배너 글자 `#3a3a3a` → `#c0c0c0`(약 11.5:1) · 버튼 `background:#000` 유지 + 테두리 `#2a2a2a` → `#666666`(약 3.7:1) · 글자 `#3a3a3a` → `#b8b8b8`(약 10.6:1) — 새 상수 `POCKET_BANNER_TEXT_HEX` · `POCKET_BUTTON_BORDER_HEX` · `POCKET_BUTTON_TEXT_HEX`. Tests: new `v133-pocket-contrast.test.ts` 6 (배경 #000000 유지 · WCAG 명암비 기준 · DOM 오버레이 cssText 실제 출력 · 옛 #2a2a2a/#3a3a3a·순백 잔존 0) + `v110-pocket-speed.test.ts` 핀 갱신 → 84 files / 1,446 tests ×2 pass · tsc 0 · Python 62/62 · layer separation 0 · audit 0 hits · `build/toilet-nav-v1.3.3.ehpk` 240,086 B sha256 `33085c75dfdbb5e965e4e5a62381ade58299f2eacabf9187b2c5c85815574bb2` (deterministic ×2 · min app 2.2.10 · SDK 0.0.16). Version 1.3.2 → 1.3.3 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept; no Public submission.

## [1.3.2] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: v1.3.2 Beta — G2 지도 깜빡임 완화 P0 5종(2027-01-02 18:05 정식 4인 회의): ① `fixedDialLayout` — dialLabel x/w 를 5개 국어 최대 실측 폭 기준 고정(도착 '' 포함) → 문구 변화('회전까지'↔'여기서'↔'')로 layoutSignature 가 바뀌지 않아 rebuildPageContainer 0회 ② `heartbeatDecoupled`·`urgentBudgetReserved` — 하트비트 2,000→4,000ms·조건부·별도 heartbeatSketchBudget(긴급 토큰버킷과 완전 분리 — 하트비트 긴급 토큰 소비 0회) ③ `flowDepthHysteresis` — FLOW_DEPTH_MIN_DWELL_MS 3,000→8,000 비대칭(PRECISION 진입 즉시 · 해제는 기존 조건 + 8초) + 이탈 배너 해제 뒤 정상 상태 연속 5초 유예(배너 중 E 강제) ④ `bannerHysteresis` — 배너 거리 5m/10m 양자화 유지 + 경계 2m/3m 히스테리시스 · 8방향 복귀 화살표 ±30°·1초(60°↑ 즉시) ⑤ `adaptiveSketchInterval` — 정지 생략 · 저속/정지 후 5,000ms · 도보 4,000ms · 빠른 걸음(≥1.9 m/s)/TTC ≤5초 3,000ms + 위치 재기준 3m→5m + 출발 감지 첫 프레임 즉시. 마스터 `sketchStabilityV2` + 개별 롤백 플래그 6종 기본 ON(항목 OFF → 그 항목만 v1.3.1). Tests: `v132-flicker-p0.test.ts` 28 → 83 files / 1,440 tests ×2 pass · tsc 0 · Python 62/62 · layer separation 0 · audit 0 hits · `build/toilet-nav-v1.3.2.ehpk` 240,037 B sha256 `6e62e68b978c9419429979a384fb7dc2a971716ee5ff8bd04eaa767ccdb1230f` (deterministic ×2 · min app 2.2.10 · SDK 0.0.16). Version 1.3.1 → 1.3.2 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept; no Public submission.

## [1.3.1] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: 상단 이탈 배너 가림 버그 수정 + 배너 글씨 굵게(안 B). `glasses/flow-depth.ts` `renderE` — 배너가 있으면 경로 리본·회전 링·축척바·라벨·나침반·`self`·`[WC]` 핀을 그린 뒤 마지막에 `drawBannerBand(px, FD_W, FD_H, bannerText)` 를 다시 호출해 상단 배너 띠(y=0..23)를 항상 최상단으로 고정하고(리본·마커가 배너를 덮지 않는다), 배너 활성 시 `self` 표식도 `max(self.y, BANNER_MARKER_MIN_CY)`(33) 아래로 내려 그린다(`sketch.ts` 와 동일 규칙). `scripts/gen_banner_font.py` — `THRESHOLD` 130 → 110 + 가로 1px 보강(fake-bold, `r[x]=='1'` 이면 `r2[x+1]='1'`, 기존 advance 폭 `w` 유지)으로 5개 국어·ASCII·복귀 화살표 8종 165 글리프를 재생성(픽셀 6,934 → 10,690, 폭 변화 0 · 주요 문구 최대 270px ≤ 280px). Tests: `v131-banner-fix.test.ts` 9 (배너 띠가 `drawBannerBand` 단독 출력과 픽셀 단위 일치 · self 하향 · 글리프 구조·폭·굵기) → 82 files / 1,412 tests ×2 pass · tsc 0 · Python 62/62 · layer separation 0 · audit 0 hits · `build/toilet-nav-v1.3.1.ehpk` 237,611 B sha256 `a3a723d22f1fe703da552d07a1cb014312044bd480e1edaa104ffad65384dbf8` (deterministic ×2, min app 2.2.10, SDK 0.0.16). Version 1.3.0 → 1.3.1 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept.

## [1.3.0] — 2027-01-02 (data `2026.12.27.4`, unchanged) — Beta: v1.3.0 P0 5종 구조 개선(2027-01-02 정식 4인 회의 결론). P0-1 `AutoRerouteGuard` v2(`rerouteV2`) — 이탈 20m·5초(정확도 보정 max(20m, 1.5×acc)) · 40m 이상·신뢰 fix 2회 즉시 · headingHold 분리 · 성공 후 쿨다운 10초 + 연속 실패 백오프 10→20→40→60초 · 이동당 3회 영구 강등 폐지 → 최근 60초 3회/최근 10분 6회 슬라이딩 예산 + 같은 목적지·15m 반경·같은 방위(±45°) 디듀프 · 일일 자동 200건(+명시 예약 50 · 단말 하드캡 800, `RoutingManager.applyRerouteV2Policy`) · 429(rate_limited) 시 다음 00:00 KST 까지 자동 중단(`quota`) · 기존 `wasRoute` 가드 유지. P0-2 `RouteTracker` v2(`positionTrackingV2`) — 이탈 의심 시 탐색 창 ±100m 확장 · 확정 뒤 전역 최근접 재평가 · 20초 뒤 경로 투영 동결(실측 좌표 자유 추적) · 복귀 히스테리시스 유지, `LocationEstimator` soft-hold(`estimatorSoftHold`) — poor 2연속 감쇠 EMA(α 0.35) · >50m hold 도 연속 일관·속도(≤12 m/s)·헤딩(±60°) 확인 시 α 0.15 제한 반영. P0-3 4단 폴백 — ① API 재탐색 ② 기존 경로 유지 + 복귀 방향(`routeFallbackStage` 2) ③ 캐시 도로선 방향 기반 로컬 간이 우회(`computeLocalDetourHint`, 3) ④ 최초 탐색 실패 시 직선 방위·거리 + 직전 도로선 유지(4) · 429 전용 안내 `routeNoticeRateLimited`. P0-4 자동 줌 안정화(`stableZoomV2`) — `routeSketchAnchorSpanV2`(상단 top 12px 고정 · 자동 상한 400m · 50m 단계) · `StableZoomController`(±20% 히스테리시스 · 5초 유지 · 한 번에 1단계 · 정지 시 span 유지 · 모드 전환 3초 디바운스·승계) · 수동 `전체 경로 보기`(`setRouteOverview`)만 600m+ · 먼 회전은 경계 쉐브론 + 상단 방향·거리 유지. P0-5 지속 이탈 시 지도 꺼짐 방지(`continuousSketchV2`) — `RenderScheduler` OFF_ROUTE 약도 억제 제외 · 억제 상태에서도 최대 2초 하트비트(`SKETCH_HEARTBEAT_MS`) · `flow-depth.ts` 빈 프레임 대신 최소 약도(`renderMinimalFrame`) · 플러그인 `nextSketchRaw` 가 빈 프레임을 보내지 않고 마지막 정상 프레임 유지 + `지도 일시 지연 · N초` 표시(5개 국어) · 진단 카운터(renderFailureCount · blankFramePreventedCount · sketchSuppressedMs · suppressSkipCount · lastSuccessfulSketchAt · rerouteLatencyMs · rerouteFailReason · mapDelayed, 로컬만). 롤백 플래그 5종 기본 ON. Tests: v130-p0-stability.test.ts 38 + v130-plugin.test.ts 11 → 81 files / 1,403 tests ×2 pass · tsc 0 · Python 62/62 · layer separation 0 · audit 0 hits · build/toilet-nav-v1.3.0.ehpk 237,717 B sha256 06e27dd7c1f82df32cd94c82ef29d13206428577dcf6220bb32e98beb811e2f8 (deterministic ×2, min app 2.2.10, SDK 0.0.16). Version 1.2.0 → 1.3.0 across APP_VERSION · app.json · package.json · package-lock · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept (Even Hub upload not performed).

## [1.2.0] — 2027-01-01 (data `2026.12.27.4`, unchanged) — Beta: G2 FlowDepth Adaptive (F2, k=0.40) adaptive 2.5D sketch. User decision 2027-01-01 00:08 KST: `F2 적응형 (평소 k=0.40 + 수직 핀 + 3블록 · 회전/골목/빠른 걸음은 E 평면 · 달리기는 큰 화살표)`. New modules — `glasses/flow-depth.ts` (`renderFlowDepthFrame`, `flowDepthRawBytes`, `renderF2`, `renderE`, `planWcPin`/`drawWcPinByPlan`, `buildRibbonFinal`/`drawRibbonFinal`, `buildF2ProtectionMask`, `selectF2Blocks`, `drawDistanceTicksF2`, `pixelsValid`, `modelGeometryFinite`), `glasses/flow-depth-tilt.ts` (`TiltCanvas` with **k=0.40 · s0=1.10 · ty=12 · yBot=132**, map-space clipping before projection, tilt roads/minor/passed raster, `pickCornerBlocks`, `strokeRoofEdge`), `core/navigation/flow-depth-mode.ts` (`FlowDepthModeMachine` OVERVIEW · WALK · PRECISION · RUN · FALLBACK, `alleyDensityPer100m`, `flowDepthRendererKind`, `resolveFlowDepthMode`), `core/flow-depth-settings.ts` (phone toggle store, default ON, `tn.flowDepthAdaptive.v1` = '0' → OFF), `phone-flow-depth-settings.ts` (`지도 표시` section · 입체 지도(2.5D) 사용 toggle · 5 languages · 44 px). Config: flags `flowDepthAdaptive` (top-level, default **true**) + sub-rollback `perspectiveProjection` · `verticalWCBeacon` · `selectiveExtrusion` · `automaticModeSwitch` (all true), and `FLOW_DEPTH_*` constants (tilt, safe top 6 px, pole 6–18 px, max 3 blocks h 3–4 px, protect radii 8/6/7, ribbon 5→3 px core 3 px level 15 · outer 10, ticks 25/50 m, state thresholds). Rendering: **F2** — gentle perspective + vertical `[WC]` beacon pin (foot ring + pole `min(18, targetY−12−6)` + top badge, top margin ≥6 px — ty=12 fixes the night pin sitting on the y=6 limit → topY 8; ground-badge fallback when pole space <6 px), tapered route ribbon, up to 3 solid blocks picked by drawing and comparing against the protection mask (road/alley raster ∪ route corridor ∪ pin/self/turn circles ∪ distance ticks — **0 px protected occlusion**; area→height conversion forbidden; 0 blocks is valid), 25/50 m distance ticks instead of the scale bar. **E** — flat E-70 + vertical pin + tapered ribbon + scale bar (byte-identical to the approved E mockup). **RUN** — flat E-70 (existing runUiV1 big dial arrow). **FALLBACK** — v1.1.3 `renderSketchGray4` original bytes (flag OFF, off-route banner → E, NaN/non-finite, size mismatch, exception); **`flowDepthAdaptive=false` is byte-identical to v1.1.3**. State machine: OVERVIEW stop ≤0.35 m/s 5 s → F2, WALK → F2, PRECISION next turn ≤30 m OR alley density ≥8/100 m OR fast walk ≥1.9 m/s (release >40 m · ≤6/100 m · <1.6 m/s 5 s) → E, RUN ≥2.5 m/s 2 s (release <2.1 m/s 5 s) → flat E-70, minimum dwell 3 s with RUN/PRECISION entry immediate, null-speed freezes speed timers; no transition animation, no extra BLE frames (mode token added to the sketch image key; the next scheduled sketch frame draws the new mode). Every frame 288×144 · 4-bit packed exactly 20,736 B · pixels 0..15 integers. A pre-existing float-boundary infinite loop in the centre-line dash loop (crossing `4 - ph` near ULP) and far off-screen projection blow-up were fixed by a minimum step/iteration guard and map-space clipping. Plugin: `updateFlowDepthMode` per fix, `setFlowDepthEnabled`, diag `flowDepthMode`/`flowDepthEffectiveMode`/`flowDepthRenderer`/`flowDepthEnabled`; `main.ts` wires the store + `flowDepthEnabled` getter; phone-diag mounts the new section. Tests: new `app/tests/v120-flow-depth.test.ts` (42) + `app/tests/v120-plugin.test.ts` (4) → 79 files / 1,354 ×2 pass · tsc --noEmit 0 · Python 62/62 · layer separation problems 0 · audit 0 hits. Build `build/toilet-nav-v1.2.0.ehpk` — 232,577 bytes (227.1 KiB), sha256 `9997d414d81612eb40a8c8228ce94ef758c1a44ad40463a2ac379354253206a5` (two builds identical; min app 2.2.10, SDK 0.0.16). Version 1.1.3 → 1.2.0 across APP_VERSION · app.json · package.json · package-lock.json · pinned tests · CHANGELOG · README/README.ko/app README · docs · PRIVACY.md (1-bit local toggle note only) · site/index.html · ci label. No new permission/SDK/host/paid service; Beta kept; Even Hub console upload pending user approval.

## [1.1.3] — 2026-12-31 (data `2026.12.27.4`, unchanged) — Beta: v1.1.2 usability-audit P1 fixes (F-01~F-08). F-01 `companion/pocket-mode.ts` — `PocketView.reenter`/`reenterLabel` (`navigating && phase==="off"` only); `createDomPocketOverlay` adds the fixed bottom `#tn-pocket-reenter-bar` with a 48 px `#tn-pocket-reenter-btn` (i18n `pocketReenter` in ko/en/ja/zh-Hans/zh-Hant), wired in main.ts `onReenter → pocketSession.reenter()`. F-02 compass one-time recovery notice — local 1-bit flag `tn.heading.v1.recoveryNoticeDone` (`recoveryNoticeDone`, `dismissRecoveryNotice()`, set by `setEnabled(true)`); `phone-heading-settings.ts` shows the dismissible 5-language notice only when compass is off and not yet done; no auto-restore of the saved `1`. F-03 z14 detail coverage — `core/roads.ts` `detailFetchBbox` + `detailCoverageCovers` (view bbox inside the fetched detail coverage instead of `detailCoverage.spanM === span`); plugin `detailCoversSpan` in `detailFor`/`detailCoveredAt` so anchor 0.5→0.6→0.7 and banner span changes reuse cached detail (reload only outside or >1.5× wider). F-04 off-screen next turn — `glasses/sketch.ts` `turnSafeViewport`, `computeTurnIndicator`, `drawTurnEdgeIndicator`: hollow edge chevron inside the safe viewport (top inset `BANNER_H + 8` when the banner is shown); model `route.nextTurn` stays unclipped. F-05 stationary timer / hidden resume — `RouteCameraAnchor` `maxFixGapMs` 5000 (gaps never added to timers), `breakContinuity()` called from plugin `noteHidden` + `handleResume`, `stopNoiseMs` 2500 / `stopNoiseM` 4 (single speed jitter or `speed=null` never resets the stop timer). F-06 phone map — `.tn-target-marker` WC destination badge (duplicate ordinary pin skipped), `.tn-map-wrap` + map-pinned 44 px `.tn-fit-route`, double-ring `.tn-self-marker`; i18n `fitRoute` → 내 위치와 목적지 보기 / Show both / 現在地と目的地を見る / 查看当前位置与目的地 / 查看目前位置與目的地. F-07 compass `denied` — `compass-sensor.ts` Permissions API query (accelerometer/gyroscope/magnetometer `denied`), listener SecurityError/NotAllowedError, explicit `requestPermission()` (called from main.ts only inside the explicit ON toggle) → terminal `denied`, zero retries. F-08 road lines during a wider-span fetch — plugin `updateSketchForSnapshot` keeps cached road lines (stale-while-revalidate); dots only when no cached lines exist. Tests 77 files / 1,308 (`v113-p1-ux.test.ts` 38). Build `build/toilet-nav-v1.1.3.ehpk` — 222,449 bytes (217.2 KiB), sha256 `71085fdb71e7ebbaa1499114e0a18080182484b66b35c3dcc407fef9e4ff4ec6` (min app 2.2.10, SDK 0.0.16).

## [1.1.2] — 2026-12-31 (data `2026.12.27.4`, unchanged) — Beta: E-70 camera anchor hybrid + phone `self` fix. Glasses route sketch: midpoint centering removed; `buildRouteSketchModel({ anchorYRatio })` (`core/roads.ts`) projects relative to **self as the rotation pivot** so self sits exactly at `(width/2, height·anchorYRatio)` for every heading (default 0.5 → (144, 72) · 0.7 → (144, 100.8); no arc orbit). `routeSketchAnchorSpan(d, r, hasBanner)` = `288·d/(144·r−12)` rounded up to 50 m, clamped 150–600 m (3.24·d at 0.7 → 185 m; 4.25·d with the off-route banner → 141 m); beyond that the 600 m cap holds and the turn is not force-clamped to the edge. New `core/navigation/route-camera-anchor.ts` (`RouteCameraAnchor`) behind rollback flag `routeCameraAnchorV1` (default true, never combined with `sketchLookAheadV1`): first frame of a session always centered (0.5, even if opened while walking) · forward anchor 0.7 only after reliable movement ≥2 s + displacement ≥3 m + speed ≥0.6 m/s (existing speed/reliability signals; never compass heading alone) · steps 0.5 → 0.6 → 0.7 (14.4 px per frame) only when a real sketch frame is transmitted — suppressed/deferred frames never advance the step · short stop (≤0.3 m/s, traffic light) keeps 0.7 · ≥15 s stop or arrival returns to center (re-departing needs reliable movement again) · anchor kept across nextStepIndex advance and reroute · low-GPS reliability freezes the timers. `SketchAnchor.cameraStage` adds reanchor + sketch key token (`c1`/`c2` only; stage 0 keeps the 10-token key), and `roadCovers` reuses roads loaded at a wider span for a narrower view (no refetch on anchor steps). Phone companion map (not flagged — bug fix): `center` and `self` separated (`PhoneMapController.start({ center, self })`), initial open centers on self (fix), a distinct `.tn-self-marker` dot is added on MapLibre, the fallback `buildSketchModel` passes `self` explicitly (no longer draws the user on top of the toilet), and a 5-language `전체 보기 / Fit route` button calls `fitBounds(self, target)` only on tap (no auto fitBounds). No new hint text, no new permission/SDK/host/storage; Beta status kept. Tests 76 files / 1,269 (`v112-camera-anchor.test.ts` 28 · `v112-plugin.test.ts` 4 · `v112-phone-map.test.ts` 6). Build `build/toilet-nav-v1.1.2.ehpk` 220,242 bytes.

## [1.1.1] — 2026-12-31 (data `2026.12.27.4`, unchanged) — Beta hotfix: compass auto-OFF fix. `userOptIn` (saved preference) is now separate from the sensor runtime state (`starting` · `active` · `stale` · `paused` · terminal). A transient 2 s first-sample timeout no longer marks the compass `unsupported` and never wipes the saved opt-in (`'1'`) — it becomes retryable `stale` with bounded backoff 2,000 → 5,000 ms, at most 2 automatic retries (3 attempts ≈ 13 s), the retry budget is not reset by `start()` (reset on a valid accepted sample or an explicit OFF→ON), no retries while hidden, cancelled at once on manual OFF, and timers are guarded by a `runId` generation token. Only true capability absence (`insecure` · `ios-disabled` · `hasAbsoluteEvent === false` · `target === null` · `denied`) is terminal and may auto-OFF the toggle (with a clear reason). `paused → visible` re-arms the same sample validation (H8). The phone `방향` section now shows an honest 1-line status and a 1-line diagnostic counter (received / accepted / rejected / listening) in 5 languages (ko/en/ja/zh-Hans/zh-Hant; no Spanish). Tests 73 files / 1,231 (`v111-compass-retry.test.ts` 33) · old terminal-on-timeout assertions updated to the new contract. No new permission, SDK, host, paid service or storage. Note: a saved `'1'` that v1.1.0 already wiped cannot be restored automatically — toggle `나침반 방향 사용` ON once after updating.

## [1.1.0] — 2026-12-31 (data `2026.12.27.4`, unchanged) — Beta: pocket navigation + speed-adaptive guidance engine. OLED all-black Pocket Mode (auto-enter, 1.2 s hold-to-unlock, dim low-burn-in text, `Keep phone screen on` once) · Screen Wake Lock (feature-detected, honest unsupported/denied fallback, never a fake success) · hidden grace 1.5 s → `BACKGROUND_RISK` (`화면이 꺼져 안내 지연`) → on return `RECOVERING` resync (wake lock, compass sensor, fresh location; `위치 다시 맞추는 중` until a fresh valid fix) · speed-aware freshness thresholds · 3-tier speed profile (WALK 1.3 / FAST 1.7–2.5 / RUN 2.5–4.0 m/s) with hysteresis and low-confidence hold · TTC turn staging (곧/준비/즉시) with a per-turn stage latch · latest-wins BLE priority with sketch suppression when TTC ≤ 3 s · RUN large-arrow + remaining-seconds UI in 5 languages. P1 hooks default **OFF**: adaptiveEmaV1 · positionPredictionV1 (display-only — never for arrival, off-route or turn completion) · speedHeadingFusionV1 · sketchLookAheadV1 · sketchPreRenderV1. No new permission, SDK, host or paid service (0-KRW kept). Build `build/toilet-nav-v1.1.0.ehpk` 216,751 bytes; tests 72 files / 1,198.

### 1. Feature flags (`config.ts` `DEFAULT_FEATURE_FLAGS`) — v1.1.0 rollback table
| Flag | Default | Turned off → v1.0.0 behaviour |
|---|---|---|
| `pocketModeV1` | true | no OLED all-black Pocket Mode overlay (no auto-enter, no touch lock) |
| `wakeLockV1` | true | no Screen Wake Lock requests |
| `pocketHiddenPolicyV1` | true | immediate compass-sensor teardown on hidden · no grace · no `BACKGROUND_RISK` / `RECOVERING` |
| `locationFreshnessV1` | true | v1.0.0 freshness thresholds 3 / 5 / 10 s for every speed · no source resume guard |
| `speedProfileV1` | true | always WALK · no speed sampling / profile switch |
| `ttcManeuverV1` | true | v1.0.0 fixed 30 m `곧` rule (distance-based) |
| `blePriorityV1` | true | v1.0.0 image order · no sketch suppression near turns / critical status |
| `runUiV1` | true | v1.0.0 move text layout |
| `adaptiveEmaV1` | **false** | (P1) profile-based GOOD/FAIR EMA α in the estimator |
| `positionPredictionV1` | **false** | (P1) display-only lead-time prediction — must never reach arrival / off-route / turn completion |
| `speedHeadingFusionV1` | **false** | (P1) GPS-weighted heading inversion for FAST/RUN & pocket mode |
| `sketchLookAheadV1` | **false** | (P1) 60/70/80% forward sketch offset |
| `sketchPreRenderV1` | **false** | (P1) pre-render next-turn sketch 15–3 s before the turn |

### 2. What changed
1. **pocketModeV1** — `companion/pocket-mode.ts`: `PocketSession` state machine + `createDomPocketOverlay` (fixed full-screen `#000000`, `#2a2a2a` dim text, no bright pixels, periodic ±2 px burn-in shift every 60 s). Auto-enters on active navigation (`onNavigationActivity` from the plugin), touch lock with 1.2 s hold to unlock then `Turn off pocket mode` / `Lock again`, manual exit/re-enter. Honest copy in 5 languages (`ko`/`en`/`ja`/`zh-Hans`/`zh-Hant`; no Spanish): `폰 화면을 켜 두세요` (once at start / resume), `화면이 꺼져 안내 지연`, `위치 다시 맞추는 중`, `길게 눌러 잠금 해제`, honest note `화면을 끄면 안내가 멈춰요…`.
2. **wakeLockV1** — `companion/wake-lock.ts`: `ScreenWakeLockManager` — feature-detects `navigator.wakeLock.request('screen')`; `unsupported` / `denied` (NotAllowedError) / `error` states never throw and never report a fake success; release event → `released`; reacquire on visible return; clean release on navigation stop.
3. **pocketHiddenPolicyV1** — hidden during active navigation: compass-sensor `holdOnHidden` keeps the listener for the 1.5 s grace; `source.noteHidden()` marks `resumePending`; grace expiry → `BACKGROUND_RISK` (critical status line on the glasses `화면이 꺼져 안내 지연`); visible return → `RECOVERING` + `source.noteVisible()` (invalidate in-flight poll, immediate resubscribe/poll, resume guard) + compass sensor restart + `handleResume()`; a fresh accepted fix clears `RECOVERING`. Inactive navigation keeps the v1.0.0 immediate teardown.
4. **locationFreshnessV1** — `glasses/freshness.ts`: `freshnessThresholds(profile)` · `freshnessLevel(age, thresholds)`; WALK 3/5/10 s · FAST 2/3.5/7 s · RUN 1/2/5 s; `core/location/source.ts` resume guard (`noteHidden`, `noteVisible`, `isResuming`, `stats().resumePending`).
5. **speedProfileV1** — `core/navigation/speed-profile.ts`: `SPEED_PROFILES` (poll/gap targets, EMA α, lead sec/m, heading α & GPS:compass weights, TTC thresholds, sketch intervals, look-ahead 60/70/80%, UI tier, freshness thresholds) · `SpeedProfileTracker` (WALK→FAST ≥1.7 m/s · 1.5 s · FAST→RUN ≥2.5 · 1.0 s · WALK→RUN direct · RUN→FAST ≤2.2 · 3.0 s · FAST→WALK ≤1.4 · 3.0 s · STOP ≤0.3 · 2.0 s → WALK; low-confidence hold freezes the transition timers) · `SpeedSampler` (GPS speed or position diff, rejetcs > 12 m/s only — 4.0 m/s is not an outlier).
6. **ttcManeuverV1** — `NavigationEngine` (`ttcManeuver`) adds `speedProfile`, `ttcSec`, `ttcStage` (`straight`/`soon`/`prepare`/`now`/`uncertain`) to the immutable snapshot: WALK 12/5/2 s · FAST 14/6/2.5 s · RUN 15/6/3 s; `TtcStageLatch` keyed by `routeRevision:nextStepIndex:maneuver` (upgrades immediate, downgrade only past threshold × 1.15, reset on a new turn); stopped/unknown speed or poor signal falls back to the distance-based stage. `여기서 ○○` text stays gated by route distance ≤ 5 m + accuracy ≤ 25 m + 2-fix consistency. `glasses/route-view.ts` passes `ttcStage` to `approachParts`; `core/routing/maneuver.ts` adds `prepareWord` 5 languages (`우회전 준비` / `Prepare right` / `右折準備` / `准备右转` / `準備右轉`).
7. **blePriorityV1** — `glasses/render-scheduler.ts`: `LatestWinsQueue` (one pending job per key, priority `critical` 0 → `turn` 1 → `dial` 2 → `other` 3 → `sketch` 4), `noteTurnImminent(ttcSec, now)` suppresses the 20,736 B sketch when TTC ≤ 3 s (1–4 s hold), `setCriticalStatus` (`BACKGROUND_RISK` / `RECOVERING` / `OFF_ROUTE`, 5 s priority window); plugin `pickNextImage` defers the sketch while suppressed and the critical text render bypasses the 600 ms Fast tier.
8. **runUiV1** — `glasses/view.ts` `buildAdaptiveMoveUi` + plugin `moveSpec`: WALK keeps the existing layout · FAST arrow-forward emphasis (direction word with soon/prepare, remaining seconds appended to the status line) · RUN large dial arrow + `남은 N초` (`runSecLeft`, 5 languages) + distance + status line. `glasses/plugin.ts` speed sampling on every fix, TTC args to the engine, TTC stage transitions request the urgent dial, `navigationActive` / `onNavigationActivity`, `noteHidden` / `noteBackgroundRisk` / `noteRecovering`, `criticalStatus` in the snapshot.
9. **P1 hooks (default OFF)** — `adaptiveEmaV1` wired into `LocationEstimator({ adaptiveEma })` (profile α only when enabled) · `positionPredictionV1` `predictDisplayPosition` (display-only, returns the input position unless fresh/reliable/not turning/near/off-route; never called by arrival, off-route or turn-completion paths) · `speedHeadingFusionV1` `speedHeadingWeights` + `circularWeightedMean` (359° & 1° → 0°) · `sketchLookAheadV1` `lookAheadOffsetM` (60/70/80%) · `sketchPreRenderV1` `shouldPreRenderSketch` (15–3 s window).
10. **Tests** — new `app/tests/v110-pocket-speed.test.ts` (47) + `app/tests/v110-plugin.test.ts` (18); version pins updated to 1.1.0; `bridge.test.ts` whitelists the two pure companion modules (`pocket-mode.ts`, `wake-lock.ts`) while still forbidding MapLibre / the web companion app in the G2 bundle.
11. **Honest limits documented** — physical screen-off continuous guidance is not guaranteed in WebView (OLED all-black only cuts display power; CPU/GPS/BLE still run); GPS `coords.heading` is direction of travel, not head gaze; running support adapts to the user's speed and does not encourage running.

## [1.0.0] — 2026-12-31 (data `2026.12.27.4`, unchanged) — Beta: integrated live-navigation patch. One Beta package that turns the moving screen into a live navigator: faster adaptive sketch, urgent sketch for turns and off-route, one shared image budget, faster location fallback, heading fusion on by default, optional one-time compass prompt, map-first unified view, stepped turn countdown with `Turn right soon` / `Right here` in five languages, freshness UI, auto-reroute on by default with a 40/50 daily reserve, local rejoin arrow on the off-route banner, arrival v2, optional voice/haptic (default OFF) and a confirmed quick switch to a closer toilet. Every item has an internal rollback flag in `DEFAULT_FEATURE_FLAGS`; the 0-KRW architecture (GitHub Pages + jsDelivr + OpenFreeMap + BYOK ORS/TMAP), permissions and SDK are unchanged; store status stays Beta (no Public release).

### 1. Feature flags (`config.ts` `DEFAULT_FEATURE_FLAGS`) — rollback table
| Flag | Default | Turned off → v0.9.6 behaviour |
|---|---|---|
| `adaptiveSketch` | true | sketch tier 5000 ms · 10 m · max wait 15000 ms (`LEGACY_RENDER_SKETCH_*`) |
| `urgentSketch` | true | no urgent sketch (1500 ms cap · 20,736 B burst · 41,472 B/min) |
| `unifiedScheduler` | true | shared 550 KB/min image budget off |
| `fastLocationFallback` | true | `LOC_POLL_INTERVAL_MS` 1500→2000 · `LOC_PUSH_DEGRADED_GAP_MS` 2000→3000 |
| `autoHeadingFusion` | true | `headingDisplacement` false (displacement-vector heading off) |
| `compassPrompt` | true | no one-time compass opt-in card (`compassEnabled` stays OFF by default) |
| `unifiedNavView` | true | direction-only card is the map fallback only |
| `adaptiveTurnDistance` | true | 10 m/10 m next-turn display (`nextTurnStepM` legacy) · imminent 15 m |
| `freshnessUI` | true | `위치 갱신 지연` / `위치 확인 중` / `위치 보정 중` / `위치 복구` |
| `autoRerouteDefault` | true | auto-reroute default OFF (opt-in only, v0.8.0) |
| `localRejoinHint` | true | off-route banner `경로 이탈 N m · 메뉴에서 재탐색` |
| `arrivalV2` | true | v0.7.1 arrival state machine |
| `voiceHaptic` | **false** | voice/haptic OFF (always, until turned on) |
| `quickDestinationSwitch` | true | no `더 가까운 화장실` menu entry |
| `headingDisplacement` | true (was false) | — |

### 2. What changed
1. **adaptiveSketch** — `RENDER_SKETCH_MIN_MS` 5000→3000 · `RENDER_SKETCH_MOVE_M` 10→3 · `RENDER_SKETCH_MAX_WAIT_MS` 15000→6000 (`ROTATE` 15° kept).
2. **urgentSketch** — `URGENT_SKETCH_MIN_MS=1500` · `URGENT_SKETCH_BUDGET=41472` · `URGENT_SKETCH_BURST=20736`; `RenderScheduler.urgentSketchBudget`; triggers: large heading turn (≥45°), imminent next turn, off-route entry, reroute, destination change; congested BLE queue (slow send/failure → `setCongested`) falls back to the 5 s sketch cadence + `sketchIntervalMs()`.
3. **unifiedScheduler** — `SharedImageBudget` cap 550 KB/min (`SHARED_IMAGE_BUDGET_PER_MIN_BYTES`), sketch priority when both sketch and dial are due; latest-wins queue (`pendingImages` map holds one job per container); jobs whose `journeyId` ≠ active `tripEpoch` are discarded.
4. **fastLocationFallback** — `LOC_PUSH_DEGRADED_GAP_MS` 3000→2000 · `LOC_POLL_INTERVAL_MS` 2000→1500 (single-flight, watchdog and resume dedupe guard kept).
5. **autoHeadingFusion** — `DEFAULT_FEATURE_FLAGS.headingDisplacement` false→true (≥12 m displacement, accuracy/speed gates kept).
6. **compassPrompt** — one-time opt-in card on the first move start, only when `isAbsoluteCompassSupported()` (Android `deviceorientationabsolute`, no `requestPermission`); tap = accept (`onCompassConsent` → `setCompassEnabled(true)`), double-tap = skip; shown flag stored in `tn.heading.v1.compassPromptShown`; `compassEnabled` default stays OFF.
7. **unifiedNavView** — default view `map` (sketch always visible), direction card is the tap fallback; left column (`dirWord`/`dirDist`/`dialLabel`) always carries the next action; tap/double-tap contracts unchanged.
8. **adaptiveTurnDistance** — `nextTurnStepM()` stepped countdown (≥100 m→10 m, 30–100 m→5 m, 10–30 m→2 m, <10 m→1 m; poor/hold/unknown/stale keep conservative 10 m/5 m), `MANEUVER_IMMINENT_M` 15→30, `MANEUVER_HERE_M=5` + `MANEUVER_HERE_MAX_ACC_M` 15→25 + 2-fix consistency; `soonWord()` / `hereWord()` / `formatTurnDistance()`; 5-language `곧 우회전` / `여기서 우회전`.
9. **freshnessUI** — `freshness.ts` maps health → `위치 갱신 중` / `GPS 지연 · N초 전` / `위치 신호 대기` / `위치 갱신 완료`; snapshot tracks `lastFixAtMs` and `lastBleSendOkAtMs` separately (`noteBleSendOk`).
10. **autoRerouteDefault** — `RoutingSettingsStore` default true when unset (`autoRerouteDefault` option) · explicit `'1'`/`'0'` persisted; `AutoRerouteGuard`: `distanceGateM(acc) = max(35, 2×acc)`, `heading_hold`, `in_flight`, `daily_limit` at 40 of 50 (10 reserved for manual requests).
11. **localRejoinHint** — `core/routing/rejoin.ts` `computeRejoinHint()` projects the current position onto the nearest recent route segment (API 0 calls) and returns bearing/relative angle/8-way arrow (`↑↗→↘↓↙←↖`); banner `경로 이탈 {dist} · 복귀 방향으로 {arrow}` in 5 languages; banner font regenerated (165 glyphs incl. arrows).
12. **arrivalV2** — `ArrivalStateMachine({v2})`: 30 m approach → near, 15 m `입구를 확인하세요` (entrance), 2 consistent fixes or `confirm()`/menu `도착 확인` → arrived; poor accuracy (>25 m) stays `checking` (`목적지 근처 · 위치 확인 중`) and never auto-ends navigation; release >32 m.
13. **voiceHaptic** — `glasses/voice-haptic.ts` capability detection (`speechSynthesis`, `navigator.vibrate`), 5-language copy for 20–30 m before turn, here, off-route, rerouted, arriving, vibration patterns, dedupe; feature flag default **OFF**.
14. **quickDestinationSwitch** — `core/navigation/quick-switch.ts` `rankQuickSwitchCandidates()` (≥25 m gain, top 3); OS menu `더 가까운 화장실` → confirmation overlay (tap = switch + straight-line guidance, double-tap = cancel, 8 s window) — 0 API calls, never automatic.
15. **Version 1.0.0** — `config.ts` `APP_VERSION`, `app.json`, `package.json`, `package-lock.json`; `.ehpk` `build/toilet-nav-v1.0.0.ehpk` (207,813 bytes).
16. **Tests** — new `app/tests/v100-live-nav.test.ts` (46) and `app/tests/v100-plugin.test.ts` (21); existing tests updated for the v1.0.0 defaults; **70 files / 1,133 tests pass**, `tsc --noEmit` clean, Python 62 tests OK, layer separation 0, public audit 0 hits.

## [0.9.6] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: passed-route 25 m tail (지나온 길 25m 꼬리). On the small 288×144 monochrome sketch, keeping the whole walked path made the map cluttered, while erasing it entirely lost the sense of direction after passing a corner (§57714 · §57719 · §57811). The walked path (`route.passed`) now keeps only the last 25 m behind the current position (progress point), cut by real geographic distance along the polyline — not pixels — so the tail is the same at any zoom/scale and in heading-up/north-up, and the bold route ahead (`route.ahead`) stands out. No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data change (`PRIVACY.md` content unchanged — version reference only); Store listing unchanged. `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.5 version-only · v0.9.4 standalone launch guide + last-location fallback · v0.9.3 tap view-switch immediacy · v0.9.2 detail contract · v0.9.1 z14 detail sketch + MoveInteractionModel · v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

### 1. Constant — `SKETCH_PASSED_TAIL_M = 25` (`config.ts`)
1. **`SKETCH_PASSED_TAIL_M = 25`** — the tail length kept behind the current position, in real metres (not pixels). The comment documents the metre basis and the "start within 25 m → keep from the start" rule.

### 2. Trimming the passed route — `core/roads.ts`
2. **`trimPassedTail(points, maxM = SKETCH_PASSED_TAIL_M)`** — walks `route.passed` backwards from the current point (the last point = `state.snapped`), accumulating `haversineM` along each segment. Vertices within the 25 m budget are kept; on the crossing segment the cut point is interpolated (linear `remaining / d`) so the tail is exactly 25 m; returns points oldest → newest. A route ≤ 25 m keeps every point from the start; zero length (start equals the current point, just departed) returns `[]`; fewer than 2 points or non-finite coordinates return `[]`/stop. Duplicate points (0 m segments) are skipped.
3. **`buildRouteSketchModel()`** — `passedPts = trimPassedTail([...pts.slice(0, seg + 1), opts.state.snapped], SKETCH_PASSED_TAIL_M)`. `aheadPts = [opts.state.snapped, ...pts.slice(seg + 1)]` is untouched: the 5 px black halo, 3 px brightness 15 line, 27 px chevrons and next-turn ring are unchanged, and so is the passed style (brightness 7 · 2 px). Straight-mode dotted line, arrival state, heading-up and north-up show no regression. `glasses/sketch.ts` header comment updated (renderer logic unchanged).

### 3. Tests & release
4. **New `app/tests/v096-passed-tail.test.ts` (16)**: constant 25 · 100 m passed → only the last 25 m (75→100 m) · 10 m (< 25 m) → kept whole from the start · 0 m (just departed) → `[]`, render does not crash, no brightness-7 pixel · mid-segment cut interpolated to exactly 25 m · invalid inputs safe · metre basis across spanM 150 vs 600 (48 px vs 12 px both = 25 m) · heading-up 90° vs north-up both 24 px (25 m) · `route.ahead` identical whether the passed path is 100 m (→25 m tail) or 10 m (→whole) and rendered halo/15/3 px + chevron intact · passed style 7 · 2 px and nothing beyond 25 m · straight-mode dotted line (brightness 8) · arrival state identical. Suite 68 files / 1,066 tests ×2 pass · tsc 0 · build/build:web OK · Python 62/62 · layer separation problems 0 · audit 0 hits · `toilet-nav-v0.9.6.ehpk` generated. Version 0.9.6 in `APP_VERSION` · `app.json` · `package.json` · `package-lock.json` · pinned tests · README/README.ko/app README · docs (ARCHITECTURE 9u · DEPLOYMENT · EVEN_HUB_SUBMISSION_CHECKLIST) · `site/index.html` · CI label; `PRIVACY.md` version reference only.

## [0.9.5] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: version bump only, no functional change. The same app as v0.9.4 is republished as v0.9.5 so the Even Hub Change log can be replaced with plain-language notes (Even Hub does not let a published build's Change log be edited). No new permission, SDK or host; nothing new is sent or stored (`PRIVACY.md` content unchanged — version reference only); Store listing unchanged; no Public submission; the `Privacy and terms` public phone number stays blank. `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.4 standalone launch guide + last-location fallback · v0.9.3 tap view-switch immediacy · v0.9.2 detail contract · v0.9.1 z14 detail sketch + MoveInteractionModel · v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

## [0.9.4] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: standalone launch guide (B안) + last-location fallback list (절충안). When the app is opened on the G2 alone (without opening the phone app first) no location arrives; v0.9.3 showed the error-style card `위치를 찾을 수 없음` after 4 s, which read as a broken app. v0.9.4 replaces that with three honest guide cards and, when a recent fix already exists in this session (memory only), a `마지막 위치 기준` list instead of a card. No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data change. **Location is still used in memory only and never stored** — the fallback lives in session memory, so after a full app restart it does not apply and the guide card is shown again. `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.3 tap view-switch immediacy · v0.9.2 detail contract · v0.9.1 z14 detail sketch + MoveInteractionModel · v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

### 1. Standalone launch guide cards — B안 (5 languages)
1. **Three guide states** (`glasses/location-guide.ts`, `LOCATION_GUIDE_CARDS` single source): `locating` — `위치 잡는 중…` / `휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요`, hint `더블탭: 종료` (normal waiting, not an error); `permission` — `위치 권한이 꺼져 있어요` / `휴대폰 설정에서 위치 권한을 켜 주세요`; `phoneFirst` — `폰에서 앱을 한 번 열어 주세요` / `휴대폰 공공 화장실 앱을 열면 바로 시작해요`, hint `탭: 다시 시도 · 더블탭: 종료` (existing `locationUnavailableSub` format kept). New keys in all five dictionaries: `locationGuideLocating · locationGuidePermissionOff · locationGuidePhoneFirst · cardActionLocating · cardActionPermission · cardActionPhoneFirst · lastLocationBadge · lastLocationRetrying`. Every card line fits the 500 px card budget (measured G2 font table: max en 438 px) and the hint line the 572 px budget. The old `locationUnavailable` card/key stays for compatibility (other paths, `buildMessageView`).
2. **Start state machine** (`plugin.ts` `start()` → `beginLocationGuide()` → `runGuideAttempt()`): the first `getAppLocation` request (4 s) failing no longer shows the error card — the `위치 잡는 중…` card is shown and automatic retries run every 3 s, max 5 attempts / 15 s total (`LOCATION_FIRST_REQUEST_MS 4000 · LOCATION_RETRY_INTERVAL_MS 3000 · LOCATION_RETRY_REQUEST_MS 3000 · LOCATION_RETRY_TOTAL_MS 15000 · LOCATION_RETRY_MAX_ATTEMPTS 5`, all in `config.ts`). A push (`onAppLocationChanged`) or a successful retry goes straight to the list. When the bridge returns a **permission error** (rejected promise / error text or code matching permission/denied/location-off/ACCESS_*_LOCATION/권한 — `classifyLocationError()`, conservative: null without evidence) the `위치 권한이 꺼져 있어요` card is shown and automatic retries stop. After the retry window with no location → `폰에서 앱을 한 번 열어 주세요` card: tap restarts the retry loop (locating card again), double-tap keeps the existing exit confirmation.
3. **Resume** — `handleResume()` still re-subscribes and requests a fix; when it gets none it enters the last-location fallback (recent fix) or the guide (`beginLocationGuide`) instead of silently staying.

### 2. Last-location fallback — 절충안 (`마지막 위치 기준` 목록)
4. **Stale detection** — every accepted fix arms a watch (`LAST_FIX_STALE_MS 30 000`). After 30 s without a fix (on list/detail) a silent probe `getAppLocation` runs first — standing still only pauses the distance-filtered push, so a successful probe just refreshes the fix and no badge appears. If the probe fails and the last fix is still usable (`LAST_FIX_MAX_AGE_MS 10 min`), the list switches to the **last-location list**: header badge `마지막 위치 기준` right of `가까운 화장실` (`listBadge`, border, header title fitted to the left budget), status line `위치 다시 잡는 중… 탭: 다시 시도` centred at y=212 with event capture (`listStale`), list capped to **4 rows** (y 48..208) so badge / rows / status / hint (y 252) never overlap, detail hint prefixed `마지막 위치 기준 · 탭: 이동 · 더블탭: 뒤로`. Tapping a row still opens details; the detail hint shows the badge too while stale (not hidden).
5. **Background reacquire** — while stale a 3 s retry loop (`STALE_RETRY_INTERVAL_MS 3000 · STALE_RETRY_REQUEST_MS 3000`) calls `getAppLocation`; a new fix (push or retry) clears the badge automatically and returns to the normal 5-row list. Tapping the status line (or menu refresh) tries immediately (`manualStaleRetry`). Control via `handleResume` without a fix also enters the fallback. When the last fix is older than 10 min the fallback ends and the `폰에서 앱을 한 번 열어 주세요` card is shown.
6. **Privacy — storage 0 kept** — the fallback reads `this.location` / `lastLocationFixAt` (session memory) only: no disk / localStorage / IndexedDB write of location. A freshly started app has no last fix, so the fallback does not apply and the guide card is shown (documented limit). `PRIVACY.md` content unchanged (version reference only).
7. **Tests & release** — new `app/tests/v094-standalone-guide.test.ts` (24): constants · 5-language key parity & widths (cards ≤500 px, hint ≤572 px, badge/header/status/detail-hint budgets) · `classifyLocationError` · pure helpers · locating → list via push / retry · locating → phoneFirst (tap restart, double-tap exit, push auto-start) · permission at first request & during retry · null-without-error → phoneFirst (not permission) · stale switch via `checkLocationStale` (probe success keeps normal list) · badge/status/4-row layout & page validation · status tap retry & recovery · push auto-recovery · background loop recovery · detail hint & back · 10 min expiry → phoneFirst card · resume fallback · fresh start shows guide (no stored location) · 5-language stale list. Existing tests updated to the v0.9.4 first screen (`plugin.test.ts`, `v071-regression.test.ts`, `gesture-contract.test.ts`) and version pins. **Suite: 67 files / 1,050 tests** (tsc 0 errors · 2 consecutive runs), Python 62/62, `verify_layer_separation.py` 0, `audit_public_repo.py` 0 hits. Version & docs: `0.9.4` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` label · READMEs · docs · site · CHANGELOG). No manifest permission/SDK/host change.

## [0.9.3] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: tap view-switch immediacy patch (방향 보기 ↔ 지도 보기). The sketch for the toggle is sent right away instead of waiting up to 5 s for the Slow sketch tier, and the hint text for the toggled view goes out in the same render (Fast text tier bypass). No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data change (PRIVACY.md unchanged — nothing new is sent). `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.2 detail contract · v0.9.1 z14 detail sketch + MoveInteractionModel · v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

### 1. Tap view-switch immediacy — urgent sketch (①)
1. **Urgent sketch on view toggle** — `ImageTask.urgentSketch` + `viewSwitchUrgent`; the `handleTap()` `toggleView` branch raises the flag and calls `renderPage()`. The next sketch (direction card or map sketch, same 288×144 container) is sent without waiting for the Slow sketch tier (`RENDER_SKETCH_MIN_MS` 5,000 ms). `pickNextImage()` handles it like the urgent dial — the task joins the ready set before `pickImageFirst()` (when an urgent dial is ready at the same moment, the existing alternation rule decides), the floor is `SKETCH_SWITCH_MIN_MS = 300 ms` (config constant) and before the floor the executor wakes at the floor.
2. **Dedicated view-switch token budget** — `RenderScheduler.sketchSwitchBudget` (a second `UrgentImageBudget`, separate from the dial urgent budget): burst `SKETCH_IMAGE_BYTES × 2` = 41,472 B (20,736 B per sketch × 2), refill `× 12` per minute (= 2 per 10 s). Consumed only on a successful send (`sendImageTask()` → `markSketchSent(now, true)`) and only when the send beats the normal 5 s tier (a normal-due send is not counted). When the budget is empty the sketch falls back to the existing 5 s tier, so repeated map ↔ direction ping-pong is bounded (2 immediate sends, then the 5 s tier).
3. **One-shot flag** — `viewSwitchUrgent` / `userActionRender` are cleared on the one sketch send (success) or discard (pageEpoch mismatch · key already pushed · final failed attempt) and on screen rebuild / stop → nothing lingers into later normal updates. Other paths (location updates, auto reroute, detail composite, etc.) keep the 5 s sketch tier: without `urgentSketch` nothing changes. Direction-card key, off-route banner, v0.9.2 `detail`, `headingUp`, B+ gesture contract untouched.

### 2. Immediate text feedback (②)
4. **Fast text tier bypass for the toggle render** — the `handleTap()` `toggleView` branch also sets `userActionRender = true`; `applySpecForEpoch()` consumes it once (single-shot) and skips the `RENDER_FAST_MIN_MS` 600 ms gate for that render only, so the flipped hint (`탭: 방향 보기 · 더블탭: 뒤로` ↔ `탭: 지도 보기 · 더블탭: 뒤로`, 5 languages unchanged) goes out immediately. General text updates (location ticks etc.) keep the 600 ms throttle. The serial executor `drainSdkQueue` keeps the order: text upgrade first, then the image send.
5. **View indicator review (no extra marker)** — decided against adding a `방향 보기` marker on the glasses: the `dirState` first line (`경로 탐색` badge) measures 77–100 px of 156 px (ko 77 · en 92 · ja 100 · zh 80) so appending a marker clips in en/ja, and the second line carries live status (`경로 추적` · `경로 이탈` · `위치 보정 중` · `잠시 멈춤` · `몇 걸음 걸어 보세요`) that must not be overwritten. The flipped hint plus the right-half card itself (288×144 big arrow vs map sketch) already show the current view at a glance.

### 3. Tests & release (③)
6. **Tests** — new `app/tests/v093-tap-switch-latency.test.ts` (10): constants · 300 ms floor · 2-burst budget · 5 s/10 s refill · normal-due send not counted · dial budget separated · plugin tap sends the direction card at once (not after 5 s) with the text upgrade before the image · hint goes out through the bypass · double tap inside 300 ms sends once, the second after 300 ms · budget exhausted → 5 s fallback with no extra consumption · location-driven update keeps the 600 ms text throttle and the 5 s sketch tier with no lingering `urgentSketch` flag · 5-language hint consistency. `v081` scheduler contract updated. **Suite: 66 files / 1,026 tests** (tsc 0 errors · 2 consecutive runs), Python 62/62, `verify_layer_separation.py` 0, `audit_public_repo.py` 0 hits.
7. **Version & docs** — `0.9.3` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` label · READMEs · docs · site · CHANGELOG). No manifest permission/SDK/host change; `PRIVACY.md` content unchanged (version reference only).

## [0.9.2] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: v0.9.1 3-pass audit P1 patch (9 bundles) + D-06/D-02 cleanup. No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data request. `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

### 1. Detail request state contract (D-03 · DX-01 · DX-02 · GX-03 · DZ-33 · D-04/GM-20/GM-21/DZ-21/GX-01 · DZ-34 · DX-04)
1. **Explicit status contract** — `loadDetailSketchAround()` now returns `DetailLoadResult { status: 'ready' | 'partial' | 'empty' | 'failed' | 'disabled', source, tiles[], missing[], retryAt }`; per tile `ok / empty / failed` with its bbox. Normal empty tiles are `empty` (no retry), a total failure is `failed`, and a partial result carries only the succeeded tiles. `Failure` never re-enters the 1 Hz request loop: per-tile exponential backoff (30 s → 60 s → … → max 300 s, `MAP_POLICY.detailRetryBaseMs/MaxMs`) keyed by tile `z/x/y` (so changing the request area cannot bypass it — DX-01) + a plugin-side area-key cooldown (`detailRetryKey/detailRetryAt`).
2. **autoLive gate (DZ-33 · DX-03)** — `deps.detailAutoLive` (`main.ts` → `roadSettings.autoLive`) is checked in `detailEnabledAt()` before *any* request, so none of the no-op loader calls or re-renders happen while the automatic road layer is OFF; an in-flight response that arrives after the toggle is turned OFF is discarded (state `disabled`, detail cleared).
3. **Snapshot state (GX-03)** — `snapshot()` exposes `detailState` (`idle|disabled|ok|partial|empty|failed`), `detailMissingTiles`, `detailRetryAt`, `detailCache` (from `loader.detailCacheStats()` — GM-21/GX-01).
4. **Partial tile coverage (DZ-34 · DX-04)** — `detailCoverage` keeps the tile bboxes; `detailFor()` returns the source only when the current point is inside a tile with status `ok`; `detailCoveredAt()` treats `ok` and `empty` tiles as covered; moving into an uncovered (failed) tile triggers a follow-up request. When a new request fails but the previous detail still covers the current position, the previous detail is kept.
5. **6 MiB `ofm-detail` budget enforced by the cache layer (D-04 · GM-20 · GM-21 · DZ-21 · GX-01)** — `data/cache.ts` gains per-layer caps (`DEFAULT_LAYER_CAPS = { 'ofm-detail': 6 MiB }`, `LayerBudgetExceededError`): a capped layer evicts oldest-first **within itself** (never erodes the shared z13/`ofm` 20 MiB layer), rejects an item larger than its cap without evicting existing items (no self-eviction), persists the accounting in the IndexedDB `stats.layerBytes` record (restored after a restart) and provides `enforceLayerCap()` which the loader calls on the first detail request to trim any pre-existing over-cap layer. A failed `put` throws back to the loader, which keeps the parsed tile and rolls its `cacheBytes` accounting back to the measured `layerBytes`. Oversized (>6 MiB) tiles are used from memory but not stored. `DetailByteBudget.admit()` also rejects oversized items (memory LRU 8 MiB).

### 2. Direction card geometry, off-route banner & route menu (D-01 · DX-07 · MX-02 · D-07 · D-09 · D-08 · MX-01)
6. **Direction card geometry** — `direction-view.ts` centre **CY 48**, ring radius **42**, arrow max radius **R ≤ 43** (`directionCardGeometry()`): 0°/90°/180°/270° render without clipping or overlap with the distance text (reserved band 96..). With the off-route banner the usable area (26..94) is computed automatically → centre 60, arrow R 34, ring 30 (DX-07).
7. **Off-route banner on the direction card** — top 24 px high-contrast band (bright background + black bitmap glyphs via `drawBannerBand`) with the same `offRouteBannerText()` string as the map sketch; the cache key includes the banner text. Banner strings: ko `경로 이탈 45m · 메뉴에서 재탐색` · en `Off route 45m · Reroute in menu` · ja `経路逸脱 45m · メニューで再検索` · zh-Hans `偏离路线 45m · 在菜单中重新规划` · zh-Hant `偏離路線 45m · 在選單中重新規劃`; limit banner `자동 재탐색 3회 / 자동 재탐색 3회 완료` variants match; `banner-font.generated.ts` regenerated (146 glyphs, every string ≤270 px).
8. **Route menu escape (D-09 · D-08)** — move-route OS menu is now **뒤로 → 경로 재탐색 → 직선으로 전환 → 위치 새로고침** (`menuBack · menuReroute · menuToDirect · menuRefreshLocation`; duplicate `상세` removed; item 3 runs `switchToDirect()` — ends the route, 0 API; item 4 is `refreshMove()` — location refresh only, 0 API). `ROUTE_MENU_ENTRIES`, `gesture-menu.ts` and `MoveInteractionModel` are aligned.
9. **Hints & menu discovery (MX-01)** — direction/map hints: ko `탭: 방향 보기 · 더블탭: 뒤로` / `탭: 지도 보기 · 더블탭: 뒤로`, en `Tap: direction · Double-tap: back` / `Tap: map · Double-tap: back`, ja/zh unchanged (confirmed table). New `hintLongPressMenu` (`길게: 메뉴` · `Hold: menu` · `長押し: メニュー` · `长按: 菜单` · `長按: 選單`) is appended to the hint while an off-route banner is shown, once — it disappears after the menu has been opened.

### 3. Privacy alignment & P2 cleanup (D-15 · GX-02 · D-06 · D-02)
10. **Privacy narrative unified** — `PRIVACY.md` (summary §1, data table, host table, international-transfer §3, map-tiles note, network permission §4, changes §8) and `site/privacy.html` (English + Korean summary) now state consistently that while the automatic road layer is on, OpenFreeMap z13 road tiles are requested outside Korea (and in Korea only when the `roads/kr` pack cannot be loaded) and **z14 detail tiles are requested anywhere, including Korea**, that the `ofm-detail` store has its own 6 MiB cap enforced on the layer across restarts, and that turning the layer off stops both. README / README.ko / `docs/ARCHITECTURE.md` / `docs/DATA_SOURCES.md` / `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` / `site/index.html` narrative aligned.
11. **D-06 label fallback** — parser keeps `name:ko → name → name:en` alternates (`DetailLabel.alts`); `drawMapLabel()` tries the alternates when the primary name has glyphs missing from `label-font` (e.g. `서울역` → `Seoul Station`) and safely omits the label when none is supported.
12. **D-02 scale-bar backing** — `drawScaleBar()` black backing now uses a force-write (`setPxForce`) so the 1 px backing really overwrites brightness-15 route pixels.

### 4. Tests, verification gate & release
13. **Tests (D-17)** — new `app/tests/v092-p1-regression.test.ts` (41): direction card 0/90/180/270 geometry + banner card; banner glyph/width for 5 languages; `길게: 메뉴` hint widths; cache layer caps/LRU/oversized rejection/IndexedDB restart restore/enforceLayerCap/rollback; loader ready/partial/empty/failed + tile backoff (30 s, 60 s) + same-tile across area change; plugin disabled/cooldown/partial coverage/empty/DX-03 discard/DX-04 keep/`detailCache`; label fallback; scale-bar backing; menu order & actions. Existing v0.9.1 suite updated to the v0.9.2 contract (menu labels, banner/hint wording, loader result). **Suite: 65 files / 1,016 tests** (tsc 0 errors · 2 consecutive runs), Python 62/62, `verify_layer_separation.py` 0, `audit_public_repo.py` 0 hits.
14. **Verification gate (code re-check)** — **DZ-23** (arrival · reroute race): arrival does not cancel an in-flight reroute; while `routeStatus='requesting'` the model stays in `route-rerouting` (requesting is checked before arrived) and the response resets `routeState` on the same facility (requestId/tripEpoch guarded) → no cross-facility misdirection, stays **P2**, promote to P0 only if a real-device test shows wrong guidance. **DZ-25** (stale frame on view toggle): `pendingImages` keeps one latest task per container, `sendImageTask` serialises and records `pushedImageKeys` only for its own key, so a pending newer task is always sent after the in-flight one — at most a brief transient frame, no persistent inversion → **P2**. **DZ-24** (`refreshMove` → `maybeAutoReroute`): the path exists, but only when the opt-in auto reroute is enabled and all guards pass (35 m · 10 s · 30 s cooldown · max 3/trip) — a manual refresh can consume an auto attempt only in that state → **P2** (needs a real-device/unit check). **DX-03** fixed in bundle 1 (see 2).
15. **Version & docs** — `0.9.2` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` label · READMEs · docs · site · CHANGELOG). No manifest permission/SDK/host change.

## [0.9.1] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: z14 상세 약도(건물·골목·보행로·공원·축척·라벨) + 이동 화면 입력 통일(MoveInteractionModel — `더블탭: 뒤로` · 경로 보행 중 단일 탭 = 보기 전환 고정 · 재탐색은 OS 컨텍스트 메뉴에서만). 4인 회의 REPORT.md(`tmp-toilet-nav-z14-meeting/REPORT.md`) 합의안과 1순위 권고를 한 번에 구현했다. No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, host or data request (OpenFreeMap & `tiles.openfreemap.org` were already whitelisted). `headingUp: true` default kept; opt-in automatic reroute (default OFF) + triple safety guard unchanged; v0.9.0 compass fusion · v0.8.1 HeadingEngine · v0.8.0 reroute · B+ gesture unchanged.

### 1. MoveInteractionModel — input contract in one place (5 languages)
1. **`app/src/glasses/move-interaction.ts` (new)** — `resolveMoveInteraction(input)` → `MoveInteractionModel { pageEpoch, interactionEpoch, mode, tapAction, doubleTapAction: 'back', hintKey, bannerKey, viewMode, menuActions, rerouteViaMenuOnly: true }`. States: `straight-key` · `straight-no-key` · `straight-requesting` · `straight-fallback` · `route` · `route-rerouting` · `route-arrived`. Hint · banner · menu · tap all derive from this single model (`ROUTE_MENU_ENTRIES` = back → reroute → detail → refresh).
2. **Hint texts unified to `더블탭: 뒤로` (5 languages)** — `hintMove` (`탭: 키 안내 · 더블탭: 뒤로`), `hintMoveRouteStart` (`탭: 경로 탐색 · 더블탭: 뒤로`), `hintMoveRerouting` (`재탐색 중 · 더블탭: 뒤로`), `hintMoveArrived` (`도착 · 더블탭: 뒤로`), `hintMoveRetry` (`탭: 재시도 · 더블탭: 뒤로`), `routeTmapAbroadHint` (`ORS 또는 직선 안내 · 더블탭: 뒤로`) — ko/en/ja/zh-Hans/zh-Hant, all ≤572 px. New `hintMoveRouteDirection` (`탭: 지도 보기 · 더블탭: 뒤로`).
3. **Fixed single-tap meaning (no stateful smart tap — meeting #1 recommendation)** — while a route is active (walking or off-route) **tap always toggles the view** (map view ↔ direction view) regardless of the off-route banner or the auto-reroute limit → accidental (paid) walking-route API calls removed at the source. Reroute lives only in the OS context menu (`menuObject`, long-press after tap). Straight mode keeps `tap = start route` (or key help).
4. **Direction view card (`app/src/glasses/direction-view.ts`, new)** — `renderDirectionCardGray4(dialModel)` draws a big 22.5°-snapped arrow + next-turn distance (288×144 4-bit, same container/BLE cost as the map sketch — no BLE saving assumed). Toggling swaps the sketch image key (`directionCardKey` vs `sketchKey`); `interactionEpoch` bumps.
5. **OS context menu (move-route)** — order **뒤로 → 경로 재탐색 → 상세 → 새로고침** (`menuBack` · `menuReroute` · `menuDetail` · `menuRefresh`, new keys). `back`/`detail` = `goBack()` to the facility detail (route kept); `refresh` in move = `refreshMove()` — re-read one location fix + re-anchor/redraw, **0 walking-route API calls**. move-straight first item is also `뒤로` (`menuBack`) now; arrived menu stays `직선으로 전환`; `직선으로 전환` is no longer in the route-walking menu (brief's 4-item order).
6. **Off-route banner text matches the menu** — `경로 이탈 45m · 메뉴=재탐색` / `자동 재탐색 3회 완료 · 메뉴=재탐색` (en `Off route 45m · Menu=reroute` · ja `経路逸脱 45m · メニュー=再検索` · zh-Hans `偏离路线 45m · 菜单=重新规划` · zh-Hant `偏離路線 45m · 選單=重新規劃`). Banner text is produced from `MoveInteractionModel.bannerKey` (`offRouteBannerText()`), so banner · hint · menu · action are 100% consistent. `scripts/gen_banner_font.py` samples updated → `banner-font.generated.ts` regenerated (143 glyphs, every string ≤280 px).

### 2. z14 detail sketch — `MAP_POLICY` · selective render · density guards
7. **`MAP_POLICY` (`config.ts`)** — `baseZoom 13 · detailZoom 14 · maxTiles 4 · concurrency 2 · detailCacheLayer 'ofm-detail' · detailCacheMaxBytes 6 MiB · sessionMemMaxBytes 8 MiB · allowZoom15 false · allowDetailInKorea true · allowBackgroundPrefetch false`; building min area 30 m² (20–50 range) · screen area ≥9 px² · max 120 · total vertices 8,000 · simplify 5 m; minor min 2 px · brightness 5 (footway/path 6); park 1 · water 2; building fill 2 · outline 4; label max 1 · min 11 px; scale bar steps 25/50/100 m (24–64 px). `FeatureFlags`: `detailSketchV1` · `ofmDetailKoreaV1` (both default true, rollback to the plain arterial sketch).
8. **`app/src/data/ofm-detail.ts` (new)** — selective MVT parsing: `building` (min area filter), `park` + `landcover` green classes, `water`, `transportation` **minor/service/footway/pedestrian/path only** (tunnel skipped, 5 m DP simplify; arterials stay with the z13/roads/kr renderer), label candidates = subway/railway station name (poi `railway`) or road name (`transportation_name`, rank order). **All other POI are dropped at the layer/attribute stage.** `mergeOfmDetailTiles()` merges tiles, station name wins over road name. `DetailByteBudget` enforces the 6 MiB detail cache and 8 MiB session-memory caps.
9. **Loader `loadDetailSketchAround(lat, lon, {spanM, signal})`** — z14-only (allowZoom15 false), bbox tiles ≤4, concurrency 2, host 4 s / total 15 s timeouts; own cache layer `ofm-detail` (separate from the shared 20 MiB `ofm` LRU) with 6 MiB forced cap, in-memory decoded-tile LRU with 8 MiB cap; any failure / empty → `null`.
10. **Korea supply path solved (meeting's key finding)** — the base supply order is unchanged (`roads/kr` → phone offline pack → local pin → OFM z13 → dots). On top of it the plugin now issues a separate **detail request** (`deps.loadDetail` → `loader.loadDetailSketchAround`) while online/auto-live is allowed, so Busan/Seoul get real buildings and alleys **over** the existing `roads/kr` arterials. Base is drawn first, detail composites afterwards (`requestDetail`, coverage reuse 1.5×, 3-way stale guard: abort signal · fetch seq · pageEpoch). Offline / fetch failure / `detailSketchV1=false` → the base arterial sketch stays as-is (no blank screen). `main.ts` wires `loadDetail` (skipped when `roadSettings.autoLive` is off).
11. **`core/roads.ts` — `buildDetailGeometry()`** — projects detail lat/lon with the same heading-up projection (rotation stays, headingUp default untouched); building screen-area filter, largest-first, **120 buildings / 8,000 vertices clamp** (+ stats flags), park/water caps, minor line caps (240 lines / 6,000 vertices), label kept only when inside the view. `SketchModel.detail?: SketchDetailGeometry` (`stats` for diagnostics).
12. **`glasses/sketch.ts`** — `drawDetailLayer()` (park fill 1 → water 2 → building fill 2 + outline 4 → minor roads 5/6, min 2 px so light-bleed cannot erase them); existing major-road 2-pass casing/centre line, route, markers, compass, banner untouched. **`adaptiveScaleBar(spanM)`** picks 25/50/100 m (bar 24–64 px) and draws it bottom-left (brightness 12 + ticks + `50m`-style label). **Label** — at most 1, upright, drawn into the sketch pixels with the new 12 px bitmap font (`scripts/gen_label_font.py` → `label-font.generated.ts`, 109 glyphs, height 15 px ≥ 11 px): dark pill + brightness-12 text, placed above/below/right/left of the anchor to avoid the banner, compass badge, [WC] badge, self marker and scale bar; skipped when no candidate is free or a glyph is missing. POI never drawn; right-turn distance chip excluded (duplicates the dial).

### 3. Tests, preview & release
13. **Tests** — `app/tests/v091-detail-map.test.ts` (34): MoveInteractionModel 5-language consistency + tap fixed to toggleView under off-route/limit; MAP_POLICY constants; building 120 / vertex 8,000 / minor caps; adaptive scale bar 25/50/100 m; label 11 px+ upright & overlap avoidance; detail layer brightness; synthetic-MVT z14 parse (POI dropped, station label); loader z14-only + `ofm-detail` cache layer + failure → null; DetailByteBudget 6 MiB / 8 MiB; plugin Korea roads/kr + z14 parallel composite, failure fallback, `detailSketchV1=false`, view toggle (map ↔ direction card bytes), banner text. Existing tap-to-reroute tests now use menu item 2 (v0.9.1 contract); hint/banner strings updated. **Suite: 64 files / 975 tests** (tsc 0 errors · 2 consecutive runs), Python 62/62, `audit_public_repo.py` 0 hits.
14. **Preview** — `downloads/v091-seomyeon-preview.png`: real `sketch.ts` + `buildSketchModel` + `parseOfmDetailTile` on the real OpenFreeMap Busan Seomyeon z13/z14 tiles (35.1578, 129.0596 · 300 m · heading-up 20°): 83 buildings · 16 alleys · 5 parks · label `서면` · 50 m scale bar.
15. **Version & docs** — `0.9.1` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` label · READMEs · docs · site · CHANGELOG). `PRIVACY.md` / `site/privacy.html`: OpenFreeMap row updated (z13 road tiles + v0.9.1 z14 detail tiles — now also in Korea while the automatic road layer is on; drawn from the same 2–5 km tile grid; detail tiles cached in the separate on-device `ofm-detail` store capped at 6 MiB). `app.json` permission wording updated to z13/z14. No new host/SDK/permission.

## [0.9.0] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: phone compass fusion (reduced plan A — stopped & slow walking with the phone in hand · opt-in default OFF). The `compassFusionV1` code gate is now `true`, but the user opt-in toggle `나침반 방향 사용` (`compassEnabled`, stored at `tn.heading.v1.compassEnabled`) is OFF by default. No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data request. Raw `fix.heading` is never overwritten; with the toggle OFF, v0.8.0/v0.8.1/v0.8.2 behaviour is unchanged.

### Compass sensor adapter — Android `deviceorientationabsolute` only
1. **`app/src/companion/compass-sensor.ts` (new)** — one `deviceorientationabsolute` listener only (never subscribes to `deviceorientation`); accepts a sample only when `event.absolute === true` and `alpha` is finite (`plain` events are rejected — the real-device probe (#55862) measured `plain` alpha ~68° off absolute north). Heading `wrap360(360 − alpha + screenOrientationAngle)`. Downsampling to 12.5 Hz (80 ms) + circular EMA α 0.6. `visibilitychange`/hidden → listener removed immediately (paused), visible → re-attached (0 permission requests). iOS is not enabled (`ios-disabled`, GPS only) until real-device verification; no `requestPermission` API call anywhere; insecure context → `insecure`; no valid sample within 2 s → `unsupported` (listener removed, terminal — 0 re-requests). Counters: received / accepted / rejected (`abs` rejected) / downsampled / listenerCount. Memory only — no storage, network or log.
2. **Phone settings `방향` section — `app/src/phone-heading-settings.ts` (new) + `phone-diag.ts`** — opt-in toggle `나침반 방향 사용` (default OFF; `core/heading/compass-settings.ts` key `tn.heading.v1.compassEnabled` — only the on/off choice is stored, no sensor values or offsets). 5-language strings from the Muse wording table (`제자리에서 돌 때도 방향을 알려 드릴게요` · `GPS 방향만으로 계속 동작해요`) + battery note `나침반을 켜면 배터리를 조금 더 써요`, figure-8 `폰을 8자 모양으로 움직여 보세요` (phone screen only, only while the interference cooldown is active — never on the glasses), one-time tip `폰을 앞으로 들고 걸으면 더 정확해요`, privacy note. 44 px touch target · aria-label · high-contrast dark tokens. Denied/unsupported/iOS → the toggle is turned back OFF and only the GPS fallback line is shown (0 errors). `main.ts` wires the toggle gesture to the sensor (start/stop synchronously, 0 permission prompts).
3. **Pose gate & fusion — `app/src/core/heading/compass-fusion.ts` (new)** — `screenVisible` + tilt in range (beta 8–82° · |gamma| ≤ 40°; the real hand-held measurement 15.5°/2.5° qualifies) for 3 s → `handheld`; screen off/background or extreme tilt (pocket/bag/flat) → instant `w_cmp = 0`, silent GPS fallback (no glasses alert). Weights (plan A): STOPPED → w_cmp 0.80 · GPS 0.00 (compass only); SLOW (0.3–0.7 m/s) → w_cmp 0.65 · GPS 0.25 (circular weighted mean; used only when R ≥ 0.65, otherwise the dominant source alone); fast walking/other → w_cmp 0. Freshness 1 until 0.5 s, linear to 0 at 2 s. Self-interference: `|gps − compass| > 45°` three consecutive evaluations (only while a reliable GNSS course is comparable, i.e. SLOW) → `w_cmp = 0` + 20 s cooldown + phone-only `calibrationHint`.
4. **HeadingEngine — `core/heading/engine.ts` `updateCompass()` / `endCompass()`** — compass observations enter only in front of the engine, never via `fix.heading`; they bump a separate `headingRevision` (location `fixSeq` unchanged) and set source `compass` (STOPPED) / `fused` (SLOW). The 15 s stationary NORTH release is deferred only while compass observations are valid (validity 2 s, extended per observation); when they stop / cooldown / pocket / toggle OFF, the normal GNSS rule applies immediately. While the fusion controls heading the GNSS observation weight is 0 (the engine receives `heading: null`); raw `loc.heading` is untouched. Compass filter τ 0.35/0.28/0.20 s + the existing 2-observation turn snap → a 90° body turn while standing follows within 2 s (snap sets `dialUrgentPending`; dial floor 1,000 ms and the 60 KB/min urgent budget kept). Glasses `dirBasis` shows the single word `폰 나침반` (5 languages, 156 px) only while the heading is compass-only and active; no new badge; route maneuver arrows untouched. `diag.ts` gains compass counters (`compassEnabled`, `compassSensorState`, `compassSituation`, `compassPoseState`, `compassEventsReceived/Accepted/Rejected/Downsampled`, `compassListenerCount`, `compassCooldownCount`, `compassInterferenceUntilMs`, `compassPoseFallbackCount`, `compassCalibrationHint`, `compassHeadingRevision`). The v0.8.2 manual `센서 프로브` card stays.
5. **Tests** — `app/tests/v090-compass-fusion.test.ts` (53): abs-only acceptance / plain rejection, alpha→north, screen-angle compensation, 12.5 Hz downsampling + EMA, hidden pause/resume, iOS disabled, 2 s timeout terminal, tilt & 3 s hysteresis, STOPPED/SLOW/fast weights, instant screen-off/pocket fallback, freshness decay, divergence 3× → 20 s cooldown, R < 0.65 fallback, headingRevision vs fixSeq, stationary 15 s deferral, 2 s turn following (incl. 180° reversal snap), opt-in store default OFF, phone UI 5 languages/44 px/aria, raw `fix.heading` unchanged, rollback flag off, v0.8.0/v0.8.1/v0.8.2 regression. Suite: 63 files / 941 tests.
6. **Version & docs** — `0.9.0` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` · READMEs · docs · site · CHANGELOG). `PRIVACY.md` / `site/privacy.html`: optional phone compass row (opt-in, memory only, never stored or sent) and the permission wording (the sensor is not a manifest permission — user opt-in + WebView sensor API). No manifest permission change; `app.json` descriptions unchanged.

## [0.8.2] — 2026-12-29 (data `2026.12.27.4`, unchanged) — Beta: v0.9.0 stage-0 WebView sensor probe (diagnostic only · manual button · default OFF). No Public submission; the `Privacy and terms` public phone number stays blank; no new manifest permission, SDK, network host or data request; v0.8.0/v0.8.1 behaviour unchanged (`compassFusionV1` stays `false`; `fix.heading`, `HeadingEngine`, off-route detection and auto reroute are untouched).

### Stage-0 WebView sensor probe
1. **`app/src/companion/compass-probe.ts` (isolated · manual · one-shot)** — feature detection (`DeviceOrientationEvent` presence · `requestPermission` presence · `deviceorientationabsolute` support · `isSecureContext` · platform/WebView summary from the UA without the raw UA string) and a 10-second sample run: `alpha`/`beta`/`gamma`/`absolute` · `webkitCompassHeading`/`webkitCompassAccuracy` · event source listener · sample count · mean Hz · median/p95/max gap · max consecutive missing · absolute ratio · accuracy min/max/median/last · ranges · first-event latency · screen orientation angle. `DeviceOrientationEvent.requestPermission()` is called synchronously inside the explicit button click and at most once per controller — 0 automatic requests, 0 re-requests after denial/error; listeners and timers exist only while a probe runs (removed on finish/cancel). Non-secure context → `insecure` with 0 requests. Values live in memory only (screen + copy) — no storage, no network, no logs. Raw JSON (`probeJson`) keeps ≤ 24 downsampled samples and no raw UA.
2. **Phone diagnostic `센서 프로브` card (`app/src/phone-compass-probe.ts`, mounted in `phone-diag.ts` inside the collapsible status details)** — `[나침반 센서 테스트]` → 10 s → summary rows (결과 지원/미지원/권한 거부/HTTPS 아님 · 이벤트 종류 · 샘플 수·평균 Hz · absolute 비율 · webkitCompassAccuracy · alpha/beta/gamma 범위 · 이벤트 간격 · 플랫폼·WebView · 보안 컨텍스트) + `[원시 JSON 복사]`. On denied/unsupported/insecure the card quietly shows `GPS 방향만으로 계속 동작해요` (5 languages) with 0 errors; 44 px touch targets, `aria-label`, high-contrast dark `--tn-*` tokens only.
3. **Flag** — `FeatureFlags.compassFusionV1` added, default `false` (compass fusion is not implemented in this build; nothing connects the probe to heading/navigation).
4. **Tests** — `app/tests/compass-probe.test.ts` (28): iOS grant/deny/throw/reject · Android absolute/plain · unsupported · insecure · no-event · cancel · stats · raw JSON no-UA/downsample · `HeadingEngine` non-interference · `compassFusionV1=false` · module isolation · phone UI 5 languages/44 px/aria/integration. Suite: 62 files / 888 tests.
5. **Version & docs** — `0.8.2` (`app.json` · `package.json` · `package-lock.json` · `config.ts` `APP_VERSION` · pinned tests · `ci.yml` label · READMEs · docs · site · CHANGELOG); `PRIVACY.md` and `site/privacy.html` add the manual diagnostic sensor-probe row (memory only, never stored or sent). No manifest permission change; `app.json` descriptions unchanged.

## [0.8.1] — 2026-12-28 (data `2026.12.27.4`, unchanged) — Beta: navigation-grade heading engine (shortest-angle filter · 2-fix turn snap · HOLD/NORTH/RECOVERING state machine · urgent dial · 5 m `Here` dial · direction guidance). No Public submission; the `Privacy and terms` public phone number stays blank; no new permission, SDK or data request. v0.8.0 off-route banner, return dotted line, opt-in auto reroute, `N` compass placement and double-tap hints are unchanged.

### P0 — 180° U-turn lock removed (`core/geo.ts` `smoothHeading` → shortest-angle interpolation)
1. **Shortest-angle lerp** — `smoothHeading` (compatibility helper) and the new engine both use `θ' = wrap360(θ + α·δ)` with `δ = shortestAngle(raw − θ) ∈ [−180, 180)`. The previous sin/cos component average (`atan2`) got stuck at the old angle for an exact 180° reversal whenever `α < 0.5` (α=0.3: 0°→180° stayed 0° for 15+ fixes). Regression tests prove 0°↔180° converges and 359°→1° does not swing the wrong way.

### Pure heading engine (`core/heading/`, no SDK, no permission)
2. **`types.ts` · `circular-math.ts` · `adaptive-filter.ts`** — τ time-constant filter: straight `|δ|<15°` → 2.5 s · general 15–45° → 1.2 s · sharp ≥45° → 0.7 s; `α = clamp(1 − exp(−Δt/τ), 0.10, 0.55)` with Δt clamped 0.25–5.0 s (α cap **0.55** — a single update never jumps ≥45°).
3. **`turn-detector.ts` — 2-fix snap** — a trusted observation (confidence ≥ 0.65) with error ≥ 45° opens a candidate; a second consistent observation (spread ≤ 20°, within 5 s) snaps immediately (α=1) to the mean. 90° corners are caught in 2 fixes (~2–3 s walking); an exact reversal (`|δ| ≥ 165°`) is held on the first observation (no arbitrary in-between direction) and snapped on the second. A single low-confidence (accuracy > 15 m · poor · hold) ≥ 45° jump is rejected as an outlier.
4. **`confidence.ts`** — source confidence from accuracy × motion/speed; accuracy missing is `unknown` (0.5, never assumed 0 m); stationary observations ×0.3.
5. **`state-machine.ts` · `engine.ts` — TRACKING / HOLD / NORTH / RECOVERING** — a single missing heading goes to **HOLD** (keeps the last direction, max `clamp(2.2·median(Δt), 4, 7)` s) instead of dropping to north-up (0 NORTH flips on a single missing fix); **NORTH** is held at least **1.5 s** (no ◎↔▲ flicker); after a confirmed stop (estimator stationary, or 6 s without movement evidence) the direction is released **15 s** later; re-acquisition goes **RECOVERING → 2 consistent trusted fixes (≤ 30°) → TRACKING**, otherwise back to NORTH; a gap ≥ 20 s (`EST_REINIT_GAP_MS`) re-seeds the new course (α=1). The very first trusted heading still seeds TRACKING at once (no start-up delay).
6. **Heading freshness vs location freshness** — `lastLocationAt` / `lastHeadingObservedAt` / `lastTrustedHeadingAt` / `lastMotionEvidenceAt` / `stationarySince` / `headingModeSince` are tracked separately. While stationary, a repeated old course with a new timestamp is ignored (it no longer keeps the heading “fresh” forever).
7. **Conservative displacement fallback (`displacement.ts`) — default OFF** (`FeatureFlags.headingDisplacement`) — never 3 m displacement; only when the GNSS course is missing during HOLD and all gates pass: accuracy(current) ≤ 15 m and accuracy(previous) ≤ 20 m, Δt 0.8–8 s, speed or moved/Δt ≥ 0.7 m/s, net movement ≥ max(12, 2√(a₁²+a₂²)) m, time-weighted regression over 3–6 fixes, reset on a ≥ 45° turn.
8. **Rollback flag** — `FeatureFlags.headingEngineV2` (default true); `false` restores the v0.8.0 circular-EMA path (`updateHeadingLegacy`).

### Urgent dial refresh & UX wiring
9. **Urgent dial only for important events** — turn-detector snap (90°/180°) · next-step change · `곧 → 여기서` · heading basis ▲↔◎ (TRACKING↔NORTH) · v0.8.0 off-route / auto-reroute-limit change. Lower bound **1,000 ms** (vs the 1,500 ms tier), with an **additional budget of 60 KB/min and a 32 KB burst** (token bucket, dial image 9,504 B); a send that would have gone out on the normal schedule does not consume the budget. The sketch stays at **5,000 ms** — no urgent sketch refresh.
10. **`NavigationSnapshot.headingMode` / `headingConfidence`** added (immutable); `dirWord`, the dial and the sketch still come from the same heading snapshot.
11. **`10m` ↔ `여기서 ○○` mismatch removed** — when the raw distance to the next turn is ≤ 5 m with a trusted, fresh fix (`maneuverPhase: here`), the dial distance number is cleared and the dial label becomes **`여기서`** (en `Here` · ja `ここ` · zh-Hans `这里` · zh-Hant `這裡`, ≤ 132 px).
12. **Direction-acquisition guidance (5 languages)** — `headingFinding` (`방향 잡는 중` / Finding direction / 方向確認中 / 正在确定方向 / 正在確定方向) in the 156 px state line and `headingWalkHint` (`몇 걸음 걸어 보세요` / Walk a few steps / 数歩歩いてください / 请走几步 / 請走幾步) in a 572 px line (straight: bodyInfo line 1; route: bodyInfo line 3 when there is no notice), shown only while the engine is NORTH/RECOVERING and no higher-priority status (locating · weak GPS …) applies. All ≤ 156/572 px.
13. **Version alignment `0.8.1`** — app.json · package.json · package-lock.json · config.ts (`APP_VERSION`) · ci.yml label · README.md · README.ko.md · app/README.md · docs/ARCHITECTURE.md · docs/DEPLOYMENT.md · docs/EVEN_HUB_SUBMISSION_CHECKLIST.md · site/index.html · CHANGELOG.md.

### Tests & build
- New `app/tests/v081-heading.test.ts` (38 tests): 180° lock removed · 90° 2-fix convergence · α≤0.55 · turn-detector 2-fix snap · stationary repeated-course invalid · HOLD/NORTH 1.5 s min hold · 15 s stationary release · RECOVERING consistency · displacement gates · urgent dial 1,000 ms floor + 60 KB/min budget · 5 m `여기서` · 5-language phrases 156/572 px · v0.8.0 banner/auto-reroute-default-OFF/double-tap hints non-regression.
- Updated for the intended v0.8.1 semantics: `heading.test.ts` (shortest-angle 0→90° = 27°), `follow.test.ts` (single missing heading → HOLD, not instant north-up), `roads-async.test.ts` (adaptive filter: 4 fixes to pass 15°), `v071-regression.test.ts` (`here` clears the dial number).
- `tsc --noEmit` 0 errors; `vitest run` **61 files / 860 tests** passed twice in a row; `vite build` + `build:web` OK; Python `unittest` 62/62; `verify_layer_separation.py` OK; `audit_public_repo.py` 0 hits.
- `.ehpk` `build/toilet-nav-v0.8.1.ehpk` built with `scripts/build_ehpk.sh` (size and SHA-256 recorded in the release report).
- Even Hub: `com.cheumbu.toiletnav` build 0.8.1 uploaded → promoted to Beta (0.8.0 moves to Private builds, the author's testing group stays Active); Store listing description refreshed for v0.8.1 Beta (save only — not submitted for Public review, public phone number blank).

## [0.8.0] — 2026-12-28 (data `2026.12.27.4`, unchanged) — Beta: semi-automatic off-route reroute (A안 inverted top band banner + local return dotted line + `N` compass lowered) + opt-in automatic reroute with a triple safety guard. No Public submission; the `Privacy and terms` public phone number stays blank; gesture contract v1 (B+) unchanged; saved ORS/TMAP keys, language and OFM defaults unchanged.

### Off-route state machine
1. **Entry (semi-automatic banner)** — `RouteTracker` confirms `offRoute` only from a trusted fix (accuracy ≤ 15 m; missing / poor / hold excluded) sitting ≥ 30 m from the route for 10 s continuously, and reports `offRouteDistanceM` (true shortest distance by global projection) plus `nearestPoint` (closest point on the route). **Release (hysteresis)** — `offRoute` clears only after **2 consecutive fixes ≤ 20 m** (20–30 m keeps the state). While `paused` (stationary), indoor-fixed (accuracy > 50 m) or `locating`, no new off-route timer starts. `NavigationSnapshot` carries `offRouteDistanceM` · `nearestPoint` (0 · null in straight mode).

### A안 top inverted band banner (288×144 sketch)
2. **Inverted band** — while off route the sketch draws a 100 %-wide bright band (value 15, y=0..23) with **black 0-pixel text** from a generated 16 px bitmap font (`scripts/gen_banner_font.py` → `glasses/banner-font.generated.ts`, 140 glyphs: printable ASCII + the CJK used by the 5 banner strings). G2 text containers have no background fill, so the band and glyphs are drawn inside the 4-bit sketch image itself. Texts (5 languages): `경로 이탈 40m · 탭=재탐색` (`routeBanner`) and the limit demotion `자동 재탐색 3회 완료 · 탭=재탐색` (`routeBannerLimit`); the distance is quantised (5 m below 100 m, 10 m above) so the sketch does not churn.
3. **`N` compass lowered automatically** — with the banner up the circular `N` badge moves from (266,22) to (266,38) (below the band); the `[WC]` badge and the self marker are clamped below the band so neither the band nor the compass covers them.
4. **Local return dotted line (0 API calls)** — while off route a brightness-15 dotted line connects self → `nearestPoint` so the walker can step back onto the original route without any reroute.
5. **Tap 1 = reroute · Double-tap = back** — a single tap while the banner is up runs the existing `requestWalkingRoute` flow (same `tripEpoch` / `settingsRevision` / `consentRevision` guards); the old route stays on screen while rerouting with `재탐색 중 · 더블탭: 상세 (경로 유지)`. Double-tap remains "back to details, route kept".

### Opt-in automatic reroute (default OFF) + triple safety guard
6. **Phone toggle** — routing settings gain `자동 재탐색` (default **OFF**, `tn.routing.v1.autoReroute`); saved/restored, bumps `settingsRevision`; disabled without a key/consent and ignored when BYOK is unavailable (`basic` mode, consent withdrawn, key deleted).
7. **Triple safety guard** (`AutoRerouteGuard`, `core/routing/auto-reroute.ts`) — ① stricter off-route condition **≥ 35 m · 10 s** with a trusted fix, not paused/indoor/locating; ② **30 s minimum cooldown** from the last auto attempt (and the manager's 30 s request interval — an auto attempt is not burned while it holds); ③ **max 3 per trip** (`tripEpoch`), after which auto calls stop and the banner falls back to semi-automatic (`자동 재탐색 3회 완료 · 탭=재탐색`). Auto requests use a separate manager budget (`reason: 'auto'`) and never consume the 3 manual reroutes; the auto counter increments only when a request is actually sent.
8. **Diagnostics** — `autoRerouteCount`, `manualRerouteCount`, `offRouteEvents` added to `PluginDiag` (and exposed on the plugin snapshot). With the toggle OFF no automatic API call is ever made (proven by regression tests).
9. **Move-screen hints — double-tap guidance (#55511)** — `hintMoveRoute` (`탭: 재탐색 · 더블탭: 상세 (경로 유지)`), `hintMoveRouteStart` (`탭: 경로 탐색 · 더블탭: 상세`), `hintMove`, `hintMoveRetry`, `routeTmapAbroadHint` now say where double-tap goes (`상세`/`뒤로` — never exit); all move-screen hints in 5 languages, ≤ 572 px, no truncation.
10. **Version alignment `0.8.0`** — app.json · package.json · package-lock.json · config.ts (`APP_VERSION`) · ci.yml label · README.md · README.ko.md · app/README.md · docs/ARCHITECTURE.md · docs/DEPLOYMENT.md · docs/EVEN_HUB_SUBMISSION_CHECKLIST.md · site/index.html · CHANGELOG.md; new `app/tests/v080-reroute.test.ts` (31 tests) and updated hint/off-route expectations. Test suite: 60 vitest files / 822 tests.

### Tests & build
- `tsc --noEmit` 0 errors; `vitest run` 822/822 passed twice in a row; `vite build` + `build:web` OK; Python `unittest` 62/62; `verify_layer_separation.py` OK; `audit_public_repo.py` 0 hits.
- `.ehpk` `build/toilet-nav-v0.8.0.ehpk` built with `scripts/build_ehpk.sh` (size and SHA-256 recorded in the release report).
- Even Hub: `com.cheumbu.toiletnav` build 0.8.0 uploaded → promoted to Beta (0.7.1 moves to Private builds, the author's testing group stays Active); Store listing description refreshed for v0.8.0 Beta (save only — not submitted for Public review, public phone number left blank).

## [0.7.1] — 2026-12-28 (data `2026.12.27.4`, unchanged) — Beta: stability patch from the 3rd 4-person usability audit (P1 + agreed items). No Public submission; the `Privacy and terms` public phone number stays blank by the owner's decision. No automatic reroute (v0.8.0 deferred), no blanket raise of dial update frequency, OFM live-map default ON/OFF unchanged, gesture contract v1 (B+) unchanged, saved ORS/TMAP keys and language unchanged.

### P1 / agreed fixes
1. **F-01 (O-2) request cancel ↔ trip session lifetime split** — the move session (`tripFacilityId` + `tripEpoch`) is now separate from the view. Double-tap back from the move screen only drops the view; an active route stays (`routeStatus: active`, tracker kept) and re-entering the same facility resumes it with **0 new requests** and no re-request after a canceled reroute. A pending first request is still canceled (state restored, late response ignored). Selecting another facility or returning to the list ends the trip (`routingManager.endTrip()`, route state cleared). While rerouting over an active route the hint shows `재탐색 중 · 더블탭: 상세 (경로 유지)` (5 languages).
2. **F-05 (conditional P0) key delete · consent withdrawal · provider change · late-response races** — `settingsRevision`, `consentRevision`, `tripEpoch`, `requestId` are captured at request start and checked again right before applying a response. Consent withdrawal / key delete / provider change cancel the pending request via `applyRoutingMode()` (restoring the previous state), discard late responses, and never send a new request automatically. `RoutingSettingsStore` gains `withdrawConsent()` and revision getters; the phone routing view gains a `동의 철회` button with feedback (5 languages). `RoutingManager` timeouts are now a real `Promise.race`: a provider that ignores abort and answers late cannot overwrite screen or cache, and the request lock is released.
3. **F-02 (O-7) GPS accuracy missing + `near` paradox** — accuracy-missing (`unknown`) is no longer neutral: `approx = true` (`~`, `위치 약함`, adaptive α 0.40) with dead-zone and outlier gates still applied (no blanket hold), and arrival requires **4 consecutive confirming fixes** before `arrived` (stays `near` until then). The `직선 − acc ≤ 20 m` paradox (65 m · 50 m accuracy → `near`) is removed: accuracy subtraction only applies when accuracy is good (≤ 15 m).
4. **F-03 · F-18 location delay guidance · poor unfreeze · instant DEAD recovery** — the move status line now shows intermediate stages instead of hiding a stalled stream: `위치 갱신 지연` (3–5 s gap) → `위치 확인 중` (5–10 s) → `위치 보정 중` (≥ 10 s, stale) → short `위치 복구` (3 s) when a fix returns (all 5 languages, ≤ 156 px). Displays use the poor 10 m conservative step instead of freezing at the last `~NNm`, and accuracy recovery re-syncs the display immediately. The first fresh push in `PUSH_DEAD` clears back-off and polls at once (`deadRecoveries` counter).
5. **F-10 (B-1) `여기서 ○○` reachability** — a separate `maneuverPhase` (`approach` / `imminent` / `here`) is computed from the raw next-turn distance, requiring a trusted (`good` / `fair`) fresh fix for `here` (≤ 5 m). The displayed number stays 10 m-step · min 10 m, and the action line shows `여기서 우회전` / `Right here` / `ここで右折` / `在此右转` when the phase is `here` (no `minM=5` shortcut).
6. **F-04 background tracking lifecycle · diagnostics** — `PluginDiag` / snapshot expose `locationPhase`, `locationBackoffSec`, `locationResubscribes`, `bleFixesLastMin`; the phone diagnostics location row appends a stream line (`스트림 LIVE · 최근 1분 BLE n회 · 재구독 n회`). Leaving the move screen still ends the session with 0 polls and no timer left.
7. **F-11 stationary distance symmetry** — while `paused` (stationary confirmed) the displayed distance is frozen in both directions (no one-sided creeping), and resuming movement re-syncs to the latest estimate immediately.
8. **F-09 dial number label** — a small label under the dial number (`회전까지` in route mode / `목적지까지` in straight mode, 5 languages, 132 px) makes clear what the big number means; empty when arrived. Dial baseline moved 98 → 92 to make room (`dialLabel` container 10, y=117).
9. **F-06 multilingual width · wrapping · units** — arrival lines `arriveConfirm` / `nearConfirm` are laid out as intentional two lines within 156 px (5 languages) and the straight badge uses the short `nearWord`; step distances collapse to `1km` at the 1000 m boundary (removes the 13 `dirDist` ellipsis cases) and the route screen honours imperial (ft/mi) for en-US in dirDist, dial and remaining distance; unused `findingRoute` key removed. A width sweep (all keys, maneuvers, metric + imperial) reports 0 over-budget strings.
10. **F-07 · F-14 · F-12 · F-19 · F-17 · F-16 minimal UX recovery** — location-unavailable card action now says `폰 설정에서 위치 권한을 켜 주세요` (5 languages); a no-key tap records `keyHelpAt` and the phone diagnostics shows a key-setting banner that opens the walking-route section, and saving a key immediately updates the glasses hint (`탭: 경로 탐색`); an off-route suspicion (30 m outside for 4 s with a trusted fix, before the 10 s off-route confirmation) shows `경로 확인` with no auto reroute; highway/roaming note on the OFM toggle and the `basic` mode note now state clearly that the straight guide makes **0 walking-route API calls, not 0 network** (toilet data, map tiles and road data still use the network); hints use text color 2 (`tc2`) on every screen; the loading-screen offline-pack recommendation appears only on first run or when no offline pack is stored.
11. **Map legibility — Smart A markers · 1-line legend · real road-width 2-pass casing + centre line · path chevrons · `N` compass badge (#55093 · #55347 option 2 · #55221 · #55226)** — `sketch.ts`: the self marker is a filled arrowhead ▲ with a 1 px black halo only with a fresh heading (heading-up) and automatically falls back to the double ring + centre dot ◎ (halo) in north-up (no fake direction); the toilet target is a 19×13 black `[WC]` badge with a bright 1 px border and 5×7 pixel letters (straight and route sketches alike); a one-line legend in 5 languages matches the drawn symbol and mode (`▲ 나 · [WC] 화장실` / `… · 굵은 선=경로`, `◎` when north-up), appended to the sketch notice or attribution line and ≤ 572 px in all 5 languages and both providers (worst case 523 px). Roads now use real-world widths (`ROAD_WIDTH_M`: 22/18/14/10/7 m for motorway–tertiary and 6–4 m for the 11–15 links) divided by `spanM / width` and clamped to 2–22 px, drawn centre-aligned: Pass 1 curb casing (major 8 · general 6 · ramp 5), Pass 2 dark road surface (`innerW = pxW − 2.2 ≥ 1.2 px`, major 2 · others 1, force overwrite so junction interiors read as one smooth surface), plus a 4 px dash / 8 px gap centre line (brightness 5) only on wide majors (pxW ≥ 10). The walking route `ahead` line is a 5 px black halo under a 15 · 3 px line with black direction chevrons every 27 px (first at 18 px); `passed` is 7 · 2 px and the next-turn ring gets a black disc halo. The old thin centre arrow is replaced by a circular `N` compass badge at (266,22) r=13 (black disc, ring 9, bright north needle 15, dim south tail 6, black-backed 5×5 pixel `N` on the north rim) that rotates with `northDeg`.
12. **Version alignment `0.7.1`** — `app.json` · `package.json` · `package-lock.json` · `src/config.ts` (`APP_VERSION`) · `ci.yml` label · README.md · README.ko.md · app/README.md · docs/ARCHITECTURE.md · docs/DEPLOYMENT.md · docs/EVEN_HUB_SUBMISSION_CHECKLIST.md · site/index.html · CHANGELOG.md; new `app/tests/v071-regression.test.ts` (44 tests, including map marker / road width / casing / centre line / chevron / compass / legend regressions) and updated expectations where v0.7.1 contracts changed (unknown accuracy policy, hint tc2, dial label, `findingRoute` removal, O-2 trip keep, legend lines, compass badge). Test suite: 59 vitest files / 789 tests.

### Tests & build
- `tsc --noEmit` 0 errors; `vitest run` 789/789 passed twice in a row; `vite build` + `build:web` OK; Python `unittest` 62/62; `verify_layer_separation.py` OK; `audit_public_repo.py` 0 hits.
- `.ehpk` `build/toilet-nav-v0.7.1.ehpk` built with `scripts/build_ehpk.sh` (size and SHA-256 recorded in the release report).
- Even Hub: `com.cheumbu.toiletnav` build 0.7.1 uploaded → promoted to Beta (0.7.0 moved to Private builds, the author's testing group stays Active); Store listing description refreshed for v0.7.1 Beta (save only — not submitted for Public review, public phone number left blank).

## [0.7.0] — 2026-12-28 (data `2026.12.27.4`, unchanged) — Beta: navigation engine split into 5 stages (LocationInputManager · LocationEstimator · immutable NavigationSnapshot · single 3-tier render scheduler · serial SDK executor) + back hint while a route is being searched

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.5; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`), gesture contract v1 (B+), saved ORS/TMAP keys and language choice are
unchanged. Privacy policy content unchanged (`PRIVACY.md` / `site/privacy.html` stay at v0.6.3 — location is still used
in memory only, no new recipients, **zero extra external API calls** in the location/render loop, **no automatic
reroute** in v0.7.0 — coordinates are sent only on an explicit button tap, as before).

### Architecture — 5-stage split (4-person architecture meeting recommendation, approved in #54922)
1. **LocationInputManager** (`app/src/core/location/source.ts`) — push + adaptive polling state machine merged into one
   `getAppLocation` owner: `PUSH_LIVE` (< 2.5 s gap, 0 polls) → `PUSH_DEGRADED` (3 s gap, 2 s polls) → `PUSH_DEAD`
   (10 s gap or 3 consecutive poll timeouts; back-off 3 → 6 → 12 → 15 s + `startAppLocationUpdates` resubscribe every
   15 s). Two consecutive fresh pushes end polling. Single-flight request shared by start · resume · move-enter ·
   reroute · backup poll. Watchdog `timeoutMs + 200 ms` with `pollEpoch` invalidation; `setTimeout` scheduled after each
   completion (fixed `setInterval` removed). `visibilitychange(hidden)` never stops tracking; leaving the move screen or
   stopping the plugin clears timers, watchdogs and pending requests (0 leaks).
2. **LocationEstimator** (`app/src/core/location/estimator.ts`) — accuracy gate: `> 25 m` holds the fix and shows `~`
   (approx), `> 50 m` holds position indoors; missing accuracy (`undefined`/`null`) is **never assumed 0 m**
   (`quality: 'unknown'`); dead zone (`moved < 1.5 m && acc > 15 m`); adaptive EMA (`α` 0.65–0.80 accurate/moving,
   0.40–0.60 fair, 0.20–0.35 low, 0.10–0.20 stationary, 1.00 re-init; 20 s gap and 3 consistent poor fixes re-init);
   outlier quarantine (`v > 12 m/s && acc > 20 m` held, adopted after 3 supporting fixes); moving/stationary detection
   (6 s no movement → stationary, 2 moving fixes to resume).
3. **Immutable `NavigationSnapshot`** (`app/src/core/navigation/engine.ts`) — straight and route share one frozen
   snapshot (`rawFix → acceptedFix → snapshot → desired → applied`), removing the `lastRenderedLoc` after-image.
   `tracker.update` runs **exactly once per fix** (O-2 duplicate `refreshRoute` removed). `routeRenderKey` is replaced by
   separate `layoutKey` / `textKey` / `dialKey` / `sketchKey` / `roadDataKey` keys. Display hysteresis: decreases apply
   immediately, increases (backtracking) only after 2 confirming fixes outside a `step/2 + 0.25·step` dead zone, and
   never while stationary (no forced monotonic decrease). `~` prefix now consistent in both straight and route mode.
4. **Single render scheduler with a 3-tier policy** (`app/src/glasses/render-scheduler.ts`) — one scheduler inside the
   existing `drainSdkQueue` (no three independent executors): Fast text 600 ms (2 m / 5 m / 10 m by accuracy), Medium
   dial 1,500 ms · 22.5° · **shares the same displayed value as the text** (no dial/text number mismatch until A/B
   readability is checked on device), Slow sketch 5,000 ms · 10 m · 15° rotation · fixed span steps 300/500/750/1000 m
   + 15 % hysteresis. **O-1 fixed**: the route sketch key no longer contains raw `round(heading)` (1°) or
   `round(alongM/5)` tokens, so the 20.7 KB sketch is no longer re-sent every 2–5 m. Road data lives under
   `roadDataKey` with **coverage-based reuse** (heading change alone triggers 0 refetches). Priority: dial first, sketch
   first when starved > 15 s, alternates when both ready; failed image send retries up to 3 times.
5. **Existing serial SDK executor kept** — `drainSdkQueue` remains the only SDK caller: priority pick, `applied` key only
   on success (failure keeps `pending` dirty), latest image per container merged, `pageEpoch` discards late images,
   sketch starvation guard.
6. **RouteTracker · arrival state machine · distance correction** (`app/src/core/routing/tracker.ts`,
   `core/navigation/arrival.ts`) — forward projection window (25 m + speed) with a limited global fallback (only after
   ≥ 10 s off-route or a > 15 s gap; short-term jumps onto parallel segments are blocked); backtracking 1–3 m held /
   3–8 m confirmed by 3 fixes / > 8 m by 2; turn-pass candidate +4 m confirmed by 2 fixes, cleared at +10 m; approach
   wording `곧 우회전` / `여기서 우회전` (10 m unit + phrase, 5 languages). Arrival state machine: enter `≤ 20 m` +
   good accuracy + route remaining ≤ 32 m + 2 fixes, exit `> 32 m`. Provider distance vs polyline length mismatch is
   corrected by ratio (`remaining = totalM × (1 − alongM / geometryTotalM)`), so the destination no longer leaves
   a remainder. New 5-language strings: `위치 보정 중`, `위치 약함`, `잠시 멈춤`, `경로 찾는 중…`, `자동 재탐색`.

### Steering addition (#54945) — back hint while a route is being searched
- While a route is being requested or rerouted (all “finding route” states — straight screen with a pending request and
  the route screen while rerouting), the bottom hint shows the double-tap back indicator in 5 languages:
  ko `경로 요청 중 · 더블탭: 뒤로` · en `Routing… · Double-tap: back` · ja `ルート取得中 · ダブルタップ: 戻る` ·
  zh-Hans `正在请求路线 · 双击: 返回` · zh-Hant `正在請求路線 · 雙擊: 返回` (same wording as the existing detail hint,
  ≤ 572 px). A real double-tap returns to the detail screen and cancels the in-flight route request (`AbortSignal`);
  a late result is ignored (`requestId`/`navEpoch` guard) and the next request works normally.

### Tests — 58 files / 745 tests (from 53 / 691; +5 files, +54 tests)
- New: `v070-location-source` (state machine, back-off, resubscribe, single-flight, watchdog, leak-free stop),
  `v070-estimator` (accuracy gate, dead zone, outlier quarantine, EMA, motion, duplicates), `v070-navigation-engine`
  (hysteresis, arrival state machine, frozen snapshot, `~` in both modes, stale → locating),
  `v070-render-scheduler` (tiers, anchor rules, O-1 key, span hysteresis, roadDataKey coverage, starvation),
  `v070-regression` (window projection, backward confirmation, ratio correction, arrival release, tracker.update once
  per fix, O-1 sketch not resent, road refetch 0 on heading change, steering back hint in 5 languages, double-tap cancel).
- Updated expectations where the v0.7.0 contract intentionally changed: `follow` (EMA + slow 10 m anchor),
  `v065-regression` (display values with adaptive EMA, 10 m next-turn unit, `PUSH_LIVE`/`PUSH_DEGRADED` timing),
  `v054-regression` (coverage-based road reuse replaces `roadCacheKey`), `routing-tracker` (turn-pass hold, arrival
  2-fix confirm), `routing-plugin` / `gesture-contract` / `plugin` (arrival confirm, new requesting hint),
  `diag` / `app-config` version pins.

### Version alignment `0.7.0`
- `app/app.json` · `app/package.json` · `app/package-lock.json` · `app/src/config.ts` `APP_VERSION` ·
  `.github/workflows/ci.yml` label (**58 files / 745 tests**) · `README.md` · `README.ko.md` · `app/README.md` ·
  `docs/ARCHITECTURE.md` (9k) · `docs/DEPLOYMENT.md` · `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` · `site/index.html` ·
  `CHANGELOG.md` (this section).
- Even Hub Store listing description refreshed for v0.7.0 Beta (save only — not submitted for Public review).
- Verification: `tsc --noEmit` 0 errors · **vitest 58 files / 745 tests** · `vite build` OK · `build:web` OK ·
  Python `unittest` 62/62 OK · `verify_layer_separation.py` 0 problems · `audit_public_repo.py` 0 hits ·
  `.ehpk` `build/toilet-nav-v0.7.0.ehpk`.

## [0.6.5] — 2026-12-28 (data `2026.12.27.4`, unchanged) — hotfix: live distance while moving — the move screen ticks down as you walk, without re-tapping (Beta)

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.4; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 are unchanged. Privacy policy content unchanged
(`PRIVACY.md` / `site/privacy.html` stay at v0.6.3 — location is still used in memory only, no new recipients).

### Fix — moving distance now updates in real time (owner report, 2026-12-28 17:18)
"공공화장실 내비 내가 재탐색 안누르면 이동할 때 거리표기가 실시간으로 안바껴서 네비의 의미가 없는데? 78미터 남았으면 앞으로 이동하면 거리가 줄어야지"

Three causes in `app/src/glasses/plugin.ts` / `config.ts` and how each is fixed (local calculation only — no extra API calls):
- **Coarse render key** — `routeRenderKey()` bucketed `distanceToNextStepM` and `remainingM` in 10 m steps while the screen
  prints metres (`formatDistance`, 1 m), so 5–9 m of walking never changed the key and the render was skipped. New
  `liveDistanceBucket()` (`MOVE_LIVE_NEAR_THRESHOLD_M = 100`, `MOVE_LIVE_BUCKET_NEAR_M = 2`, `MOVE_LIVE_BUCKET_FAR_M = 5`):
  below 100 m the key changes every 2 m, from 100 m every 5 m (both `turnBucket` and `remainBucket`).
- **Straight mode waited for 8 m** — `MOVE_REDRAW_DISTANCE_M = 8` gated every straight-mode render. `onLocation` now compares
  the displayed straight distance (2 m / 5 m bucket + arrival state) with the last rendered location (`straightLiveChanged`)
  and re-renders texts and the dial as soon as the bucket changes. The heavy work — road-line refetch and sketch rebuild — is
  still gated on the 8 m / heading threshold plus the existing `centerKey` (~11 m grid) check (`lastHeavyLoc`,
  `prepareMoveDerived`), so G2 bandwidth is protected. The dial image still respects `IMAGE_MIN_INTERVAL_MS = 1000` through
  the serial SDK queue.
- **Location stream too sparse / could stall** — `startAppLocationUpdates` now asks `{ intervalMs: 1000, distanceFilter: 2 }`
  (was 5) in `start()`, `handleResume()` and `companion/location.ts`. While `view === 'move'` a backup poll
  (`startMoveLocationPoll` / `pollMoveLocation`, 2 s, `moveLocationPollMs` injectable, `movePollInFlight` guard) calls
  `bridge.getAppLocation({ timeoutMs: 2000 })` once only when no new fix has arrived for 2 s (`lastLocationFixAt`), then feeds
  the fix through `queueLocation`. The timer is stopped in `goBack()`, `stop()`, `showMessage`, `openDetail`, list switch and
  whenever the poll sees a non-move view. `openMove()` and `requestWalkingRoute('reroute')` first try a fresh
  `getAppLocation({ timeoutMs: 2000 })` and keep the existing location if it fails/is null. Diagnostics gained
  `locationPolls` and `lastLocationFixAt` (`PluginDiag`).

### Tests (`app/tests/v065-regression.test.ts`, 13 tests)
- `liveDistanceBucket` boundaries · `startAppLocationUpdates` options (1000 ms / 2 m)
- route mode 78 m → 75 m → 72 m: `bodyInfo` remaining distance and dial number shrink on every 3 m step, 0 additional routing
  API calls, no reroute; far bucket (120 m → 115 m at 5 m)
- straight mode 78 m → 75 m → 72 m: dial number and progress bar shrink, 0 API calls, sketch not re-sent under 8 m;
  sub-bucket jitter (< 2 m) does not re-render; dial throttled by the image minimum interval (latest number only)
- backup polling: no call before 2 s, one `getAppLocation({ timeoutMs: 2000 })` after 2 s with no push → distance shrinks,
  `locationPolls` counted; no duplicate calls while 1 s pushes keep arriving; completely stopped after `goBack()` and `stop()`
- `openMove()` fresh location (48 m from a 30 m fix) · reroute origin from a fresh fix · reroute still proceeds on bridge error
- `follow.test.ts` first case updated to the v0.6.5 rule (2 m text/dial updates, sketch still on the 8 m/centerKey gate).

### Version alignment `0.6.5`
- `app/app.json` · `app/package.json` · `app/package-lock.json` · `app/src/config.ts` `APP_VERSION` · `.github/workflows/ci.yml`
  label (**53 files / 691 tests**) · `README.md` · `README.ko.md` · `app/README.md` · `docs/ARCHITECTURE.md` (9j) ·
  `docs/DEPLOYMENT.md` · `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` · `site/index.html` · `CHANGELOG.md` (this section).
- Even Hub Store listing description refreshed for v0.6.5 Beta (save only — not submitted for Public review).
- Verification: `tsc --noEmit` 0 errors · **vitest 53 files / 691 tests** (was 52 / 678; new `v065-regression` 13) · `vite build` OK ·
  `build:web` OK · Python `unittest` 62/62 OK · `verify_layer_separation.py` 0 problems · `audit_public_repo.py` 0 hits ·
  `.ehpk` `build/toilet-nav-v0.6.5.ehpk`.

## [0.6.4] — 2026-12-28 (data `2026.12.27.4`, unchanged) — hotfix: walking-route mode survives a plugin restart (Beta)

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.3; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 are unchanged. Privacy policy content unchanged
(`PRIVACY.md` / `site/privacy.html` stay at v0.6.3, straight-line behaviour unchanged).

### Fix
- **Boot-order bug — the walking-route radio fell back to `기본 직선 안내` on every plugin restart** (owner report, 2026-12-28 01:18):
  `phone-diag` mounts the walking-route section (`mountPhoneRoutingSettings`) **before** `await routingSettings.load()`
  (the Even Hub bridge arrives later in `main.ts`), and the view had captured `let mode = deps.settings.mode` at mount time —
  the default `'basic'` — then `refresh()` read that stale local variable instead of the store. After `load()` restored the saved
  key and `mode: 'key'`, `refreshRouting()` → `refresh()` still wrote `basic` back to the radios, so the saved mode was never shown
  (and the key panel stayed collapsed) until the user re-selected it.
  - `app/src/phone-routing-settings.ts`: removed the mount-time `mode` capture; `refresh()` now reads `deps.settings.mode` on every
    call. The `modeBasic` / `modeKey` change handlers call `deps.settings.setMode(...)` (which updates `state.mode` synchronously)
    and then `refresh()`, and `saveBtn` no longer writes a local `mode = 'key'` (`setKey` already stores and sets `mode: 'key'`).
  - Checked the other settings fields read after `load()` + `refresh()`: `provider`, `consent` (checkbox), key masking / saved banner /
    delete button and `dailyCount` were already read from `deps.settings` on every `refresh()`, and `phone-road-packs.ts` reads
    `deps.settings.autoLive` live — `mode` was the only stale capture.
- **Regression tests** (`app/tests/v064-regression.test.ts`, 6 tests): mount with an empty store first (mode `basic`), then
  `attachStorage` + `await load()` + `view.refresh()` — a saved key with `mode: 'key'` gives `modeKey.checked === true`,
  `modeBasic.checked === false`, `keyPanel.hidden === false`; a key-only install with no saved mode restores `'key'` (old-install
  compatibility); a saved `'basic'` stays basic with the key kept; after load+refresh `provider` (TMAP radio + link), `consent`
  checkbox, key line and `오늘 사용 N / 50` all reflect the stored values; changing the radio persists `tn.routing.v1.mode` and
  survives a fresh store boot; the `mountPhoneDiag` + `diag.refreshRouting()` path shows the saved key mode.

### Version alignment `0.6.4`
- `app/app.json` · `app/package.json` · `app/package-lock.json` · `app/src/config.ts` `APP_VERSION` · `.github/workflows/ci.yml`
  label (**52 files / 678 tests**) · `README.md` · `README.ko.md` · `app/README.md` · `docs/ARCHITECTURE.md` (9i) ·
  `docs/DEPLOYMENT.md` · `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` · `site/index.html` · `CHANGELOG.md` (this section).
- Even Hub Store listing description refreshed for v0.6.4 Beta (save only — not submitted for Public review).
- Verification: `tsc --noEmit` 0 errors · **vitest 52 files / 678 tests** (was 51 / 672; new `v064-regression` 6) · `vite build` OK ·
  `build:web` OK · Python `unittest` 62/62 OK · `verify_layer_separation.py` 0 problems · `audit_public_repo.py` 0 hits ·
  `.ehpk` `build/toilet-nav-v0.6.4.ehpk`.

## [0.6.3] — 2026-12-28 (data `2026.12.27.4`, unchanged) — stability patch from the 4-person feature audit (P0 ×7 + core P1/UX + doc alignment) (Beta)

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.2; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 (tap = forward, double-tap = back / exit confirm only
at roots, tap-then-hold = OS menu) are unchanged.

### P0 — data loss · wrong behaviour · public blockers
- **P0-1 · LP-01 — generation-staged offline saves** (`src/data/roads-regions.ts`, `local-pins.ts`, `phone-road-packs.ts`):
  replaced the destructive `beginPack` → `commitPack` / `abortPack` path with **generation staging** —
  `beginReplacement(id)` (keeps the committed pack and its meta untouched) → `putReplacementBundle(handle, file, bytes)` →
  `commitReplacement(handle, meta)` (one readwrite transaction: purge the old committed bundles, move the staged bundles to
  the logical id, write the meta) / `abortReplacement(handle)` (deletes **only this generation's staging**). While a replacement
  is staged, existing + new bundles coexist, so the capacity check is the peak (`used + new ≤ 50 MiB`); when they cannot coexist the
  update is refused and the existing pack stays. A failed, cancelled or over-quota re-save of a pin or city pack now keeps the
  old pin / city pack 100 % intact (regression tests for IndexedDB + memory, local pin and city pack).
- **P0-7 · NEW-01/02 — operation-generation checks**: `ReplacementHandle.operationId` is validated on every staged write and
  commit; a late write after abort/abort replaces staging is rejected (`staging is not active` / `replacement is no longer active`),
  a previous generation's late abort cannot touch the new generation's staging, and `saveLocalPin` waits for pending serialised
  writes before aborting.
- **P0-2 · LN-01 — language change paused while saving/downloading** (`phone-road-packs.ts`, `phone-diag.ts`, `main.ts`):
  the road-pack view reports `isBusy()` (city download or pin save in flight) → the 6 language buttons are disabled with a
  one-line note (`저장이 진행 중이에요 — 끝나면 언어를 바꿀 수 있어요.`, 5 languages) and `main.changeLanguage` refuses to remount while
  busy, so `remountDiag` → `destroy()` → `abortPack` can no longer cancel a save or delete an existing pack.
- **P0-3 · LN-02 — the 2-step walking-route switch is now a real, saved mode** (`core/routing/settings.ts`, `phone-routing-settings.ts`,
  `glasses/plugin.ts`, `main.ts`): `RoutingMode = 'basic' | 'key'` is persisted in `tn.routing.v1.mode` (default `key` when a key
  exists, else `basic`); `plugin.routingAvailable()` requires `mode === 'key'` in addition to consent + key, so **`basic` mode makes
  0 external ORS/TMAP calls even with a saved key**; switching `key → basic` calls `plugin.applyRoutingMode()`, which cancels the
  in-flight request (`RoutingManager.cancelRoute()`), drops its late response and returns the move screen to the straight guide.
  The key is kept when switching to basic.
- **P0-4 · CA-02 — storage downgrade is no longer silent** (`cache.ts`, `roads-regions.ts`, `phone-road-packs.ts`, `index.html`):
  both `Resilient*` wrappers retry the primary store **once** (limited retry) on non-quota errors before degrading to memory;
  the road-pack screen shows a warning banner (`role="alert"`, `기기 저장소를 사용할 수 없어요 — 지금 저장한 내용은 앱을 종료하면 사라질 수 있어요.`, 5 languages)
  whenever the store is memory-only (`kind === 'memory'` or `isDegraded`).
- **P0-5/6 · SE-01/02 — privacy docs match actual behaviour**: `PRIVACY.md`, `site/privacy.html` and
  `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` now state the OpenFreeMap request in two separate parts — the automatic overseas road
  layer (autoLive ON + outside Korea) and the **manual `내 주변 바로 저장`** (anywhere, **including Korea**, independent of the
  toggle, only on tap) — and the first table row (`Location … not stored`) carries the exception that a saved pin keeps its
  quantised `center` coordinates (0.02° grid, displayed to 3 decimals) on this device in IndexedDB until deleted. Effective date
  2026-12-28; checklist `network` description synced to the real 249 characters (was listed as 245).

### Core P1 · UX
- **UI-01**: all four `피드백 · 정보` links (feedback form · GitHub Issues · privacy policy · attribution) now use
  `target="_blank" rel="noopener noreferrer"`.
- **LP-02** (`loader.ts`): `loadRoadLinesAround` treats an empty Korean `roads/kr` result (`[]`) as “not available” and falls back
  to offline packs → saved pins → live OpenFreeMap (`loadKrRoadLines()` keeps its `null` / `[]` contract).
- **LP-03** (`local-pins.ts`): the decoded-tile memo key includes the pin generation (`downloadedAt|tileCount`), so a re-saved pin
  never reads stale decoded tiles.
- **LP-04** (`phone-road-packs.ts`): the progress total is the real tile count from `localPinTiles()` (no hard-coded 9) and a
  partial save shows `주변 도로 타일 n/total개를 저장했어요 · 일부 지역은 도로가 없을 수 있어요.` (5 languages).
- **UX**: `자동` → `자동 (시스템 언어)` (5 languages); the status summary has `role="status"` + `aria-live="polite"`; deleting a pin
  asks for confirmation (two-step, `삭제` → `이 주변 지역을 삭제할까요?` with `삭제` / `취소`; old pins are never auto-deleted);
  the city list no longer auto-expands; `MB` → `MiB`; `다운로드` / `다시 받기` → `저장` / `다시 저장` (same verb everywhere);
  the `✓` / `▾` pseudo-elements use empty alt text (`content: "✓" / ""`) so screen readers do not read them twice; zh-Hans /
  zh-Hant wording polished (`当前位置周边` / `目前位置周邊`, `存储空间不足` / `儲存空間不足`, `提前下载旅行城市` / `提前下載旅行城市`);
  the Korean-location note now also explains that saving around you still works in Korea (for when the built-in pack fails).
- **LN-04** (`ui-lang.ts`): language preference saves are serialised with last-selection-wins coalescing, so rapid `ko → ja → zh`
  changes cannot finish out of order.
- **SE-03/04**: Even Hub `Store listing` description refreshed for v0.6.3 (save only — not submitted for Public review; no public
  phone number entered).

### Version alignment `0.6.3`
- `app/app.json`, `app/package.json`, `app/package-lock.json`, `src/config.ts APP_VERSION`, `.github/workflows/ci.yml`,
  `README.md`, `README.ko.md`, `app/README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md`,
  `site/index.html`, `site/privacy.html`, `PRIVACY.md`, `CHANGELOG.md`.
- Verification: `tsc --noEmit` 0 errors · **vitest 51 files / 672 tests** (was 50 / 647; new `v063-regression` 17 + dark-theme v0.6.3
  4 + rewritten v0.6.0 store tests for generation staging) · `vite build` · `build:web` OK · Python `unittest` 62/62 ·
  `verify_layer_separation.py` 0 problems · `audit_public_repo.py` 0 hits · `.ehpk` `build/toilet-nav-v0.6.3.ehpk`.

## [0.6.2] — 2026-12-27 (data `2026.12.27.4`, unchanged) — save roads around your current location (worldwide offline pin) + phone UI/UX overhaul (Beta)

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.1; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 (tap = forward, double-tap = back / exit confirm only
at roots, tap-then-hold = OS menu) are unchanged.

### Save roads around my location — worldwide free offline pin (`src/data/local-pins.ts`, `loader.ts`, `config.ts`, `main.ts`)
- New `[현재 위치 주변 도로 저장]` (phone `오프라인 지도` → `내 주변 바로 저장`): one tap on the phone reads the current GPS
  position (`bridge.getAppLocation`, memory only — never sent to or stored on a server) and saves the OpenFreeMap **z13** road
  tiles around it — the centre tile + the 8 neighbours (3×3 = up to 9 tiles, about 0.13° across) — into the existing offline
  store `toilet-nav-offline-roads` v2 (50 MiB cap) as a pin **`local-pin:{latGrid}:{lonGrid}`** (0.02° grid ≈ 2.2 km; saving
  again in the same cell atomically replaces the pin). Tile fetch concurrency ≤ 2, 8 s timeout per tile; atomic staging
  (`beginPack` → `putBundle(id, 'z13/x/y.pbf')` → `commitPack`, and `abortPack` on failure, abort or quota; bundle writes
  serialised so the store counters never lose an update).
- `loader.loadRoadLinesAround` consults saved pins after the built-in Korea pack and the 15 city packs and before live
  OpenFreeMap: `loadRoadLinesFromLocalPin` takes the stored MVT tiles that intersect the sketch bbox, parses them with
  `parseOfmTransportation`, clips to the bbox and memoises the decoded tiles (LRU shared with the live path). Works anywhere,
  Korea included: `roads/kr` still wins there, and if the built-in pack cannot be loaded the pin is the fallback. For Korea
  locations the phone card shows `한국은 기본 도로 팩에 포함돼 있어요`.
- Phone notices: missing location, poor accuracy (> 300 m), progress (`타일 n / 9 저장 중…`), saved / partial tile count,
  quota full (`저장 공간이 부족해요`), failure, deletion. Saved pins are listed (time · tile count · size) and can be deleted;
  `cleanupOrphans` treats a committed pin like a city pack and removes stale (> 1 h) pin staging.
  Attribution `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles` is unchanged.

### Phone UI/UX overhaul — 5 languages ko · en · ja · zh-Hans · zh-Hant (`phone-diag.ts`, `phone-road-packs.ts`, `phone-routing-settings.ts`, `diag-i18n.ts`, `index.html`)
- Header: app name + version + a tidy **3×2 grid language bar** (Auto + the five languages — the v0.6.1 wrap that left
  `繁體中文` alone on a second row is gone).
- **Collapsible status summary** (one line `<details>`): when everything is fine it is collapsed by default —
  `✓ 안경 연결 정상 · 상세 보기`; it **auto-expands** when a warning or failure appears and collapses again when resolved
  (after the user opens it by hand it is left as the user set it). Inside: the 6 diagnostic steps, `다시 시도`, `진단 복사`,
  overall badge, error texts and update time.
- Section 1 **`오프라인 지도`**: capacity **gauge bar** (`사용 중 X.X / 50 MB`, `role="progressbar"`), card A **`내 주변 바로 저장`
  (전 세계 어디서나)** with the large save button and the saved pin list, card B **`여행지 도시 미리 받기 (15개 도시)`** with the
  `자동 도로 정보 받기 (OFM 실시간)` toggle and a collapsible city list (opened automatically when a city pack is stored).
- Section 2 **`도보 경로 (선택 사항)`**: a two-option switch `기본 직선 안내 (무료 · 키 불필요)` vs
  `본인 키로 실제 도보 경로 (ORS / TMAP)`; the key-saved green badge sits at the top (under the title) and the key panel
  (service · key · consent · test / save / delete · daily usage) opens only in the key mode.
- Section 3 **`피드백 · 정보`**: Google Form · GitHub Issues plus **개인정보처리방침** and **출처 · 라이선스** links
  (`PRIVACY_POLICY_URL`, `ATTRIBUTION_URL`).
- Every new control is ≥ 44 px (large save button 52 px); dark WCAG AA tokens only — no hard-coded colour outside `:root`.

### Version alignment `0.6.2`
- `app/app.json` (version; permission descriptions mention saving roads around you on the phone), `package.json`,
  `package-lock.json`, `src/config.ts APP_VERSION`, `.github/workflows/ci.yml`, READMEs, `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md`,
  `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `site/index.html`, `site/privacy.html`, `PRIVACY.md`, `CHANGELOG.md`.
- Verification: `tsc --noEmit` 0 errors · **vitest 50 files / 647 tests** (was 48 / 604; new `v062-local-pin` 15 · `v062-phone-ui`
  22 · dark-theme v0.6.2 6) · `vite build` · `build:web` OK · Python `unittest` 62/62 · `verify_layer_separation.py` 0 problems ·
  `audit_public_repo.py` 0 hits · `.ehpk` `build/toilet-nav-v0.6.2.ehpk`.

## [0.6.1] — 2026-12-27 (data `2026.12.27.4`, unchanged) — Simplified & Traditional Chinese + phone language bar + feedback links + GitHub issue templates (Beta)

Beta build (uploaded to Even Hub and promoted to Beta in place of 0.6.0; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`,
site data (`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 (tap = forward, double-tap = back / exit confirm only
at roots, tap-then-hold = OS menu) are unchanged.

### Chinese (Simplified `zh-Hans` · Traditional `zh-Hant`) across all UI (`app/src/i18n/zh-Hans.ts`, `zh-Hant.ts`)
- Two complete dictionaries (157 keys each) beside en · ko · ja — glasses screens (list · detail · move · message · loading),
  routing instructions/maneuvers (`MANEUVER_WORDS`, `ARRIVE_TEXT`, `ARRIVE_SHORT`, `instructionFor`), the phone diagnostics
  page (`diag-i18n.ts` `ZH_HANS` / `ZH_HANT`, `describeStartupResult`), walking-route settings (`phone-routing-settings.ts`),
  offline road packs (`phone-road-packs.ts` + Chinese city names `REGION_NAME_ZH` for the 15 travel cities) and the web companion.
- Locale detection: `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant*` → `zh-Hant`; every other `zh*` (including bare `zh`, `zh-CN`,
  `zh-SG`, `zh-Hans*`) → `zh-Hans`; unsupported tags still resolve to English. `app.json` `supported_languages` =
  `en, ko, ja, zh` (the Even Hub CLI schema accepts only `zh` for Chinese — script variants are resolved by the app).
- Width verification on the measured G2 font table (Pretext): every zh string uses only glyphs in the G2 font data; 156 px turn
  column (all maneuvers × distances, 2-line split, no truncation), list rows ≤ 560 px and ≤ 63 UTF-8 bytes, detail ≤ 8 lines,
  message cards ≤ 500 px, loading notice 2 centred lines ≤ 560 px, OS menu labels ≤ 32 bytes — all tested
  (`tests/v061-i18n-zh.test.ts`, plus 5-language sweeps in `layout`, `loading-notice`, `routing-maneuver`, `routing-view`, `heading`).
- **Not verified on a real G2 device:** whether the firmware's built-in font actually renders the Simplified/Traditional glyphs
  (the font advance table includes the CJK ranges and every string passes the glyph-table test, but no device run yet).

### Phone language bar — pick Auto · 한국어 · English · 日本語 · 简体中文 · 繁體中文 (`src/ui-lang.ts`, `phone-diag.ts`, `main.ts`, `plugin.ts`)
- Language bar directly under the phone title/version: `Auto` (system language) + the five languages as 44 px buttons
  (dark high-contrast AA tokens, `aria-pressed` on the active one, `role="group"`).
- Choosing a language saves it to the Even Hub host storage (`bridge.setLocalStorage`, key `tn.ui.lang.v1`; browser
  `localStorage` fallback), re-renders the **whole phone screen** immediately (diagnostics steps, walking-route settings,
  offline road packs, feedback links, error texts) and calls the new `ToiletGlassesPlugin.setLang(lang)` so the glasses redraw
  the current screen in that language right away (changed texts via `textContainerUpgrade`, layout/menu changes via
  `rebuildPageContainer`; diagnostics data summary re-localised).
- On restart the saved choice wins; with no choice (or `Auto`) the browser/system locale is used with the same zh/ja/ko/en rules.

### Feedback links (free · no personal contact details) (`config.ts`, `phone-diag.ts`, `companion.ts`, `index.html`, `web.html`)
- Phone UI bottom (dark AA, 44 px) and web companion footer: **Send feedback** → 5-language Google Forms form
  (https://docs.google.com/forms/d/e/1FAIpQLSdlbQx_zLJhudVB3uTfB-gL2teoAdJ1F7zybMHW9gkx9XXLQw/viewform, no login) and
  **GitHub Issues** → https://github.com/Cheumbu/toilet-nav/issues/new/choose, with a note not to include personal information.
  5-language labels (en · ko · ja · zh-Hans · zh-Hant). Links open in a new tab (`rel="noopener noreferrer"`); the app sends
  nothing to either service unless the user opens the link.
- `site/index.html`, `README.md`, `README.ko.md`, `PRIVACY.md`, `site/privacy.html` (v0.6.1 — language choice stored on device only,
  feedback links external) updated.

### GitHub issue templates (`.github/ISSUE_TEMPLATE/`)
- `bug_report.yml` (Bug report), `data_issue.yml` (toilet data: location · hours · fee · wheelchair · changing table · access ·
  closed/missing — supersedes the old English-only `data-correction.yml`), `feature_request.yml` (feature / usability suggestion),
  and `config.yml` (`blank_issues_enabled: false`; contact links: the 5-language Google Form, SECURITY.md, privacy policy).
- All three forms ask for no personal information and accept any of the five languages.

### Version alignment `0.6.1`
- `app/app.json` (version + `supported_languages`), `package.json`, `package-lock.json`, `src/config.ts APP_VERSION`,
  `.github/workflows/ci.yml`, READMEs, `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`,
  `site/index.html`, `site/privacy.html`, `PRIVACY.md`, `CHANGELOG.md`.
- Verification: `tsc --noEmit` 0 errors · **vitest 48 files / 604 tests** (was 46 / 573) · `vite build` (344.50 kB, gzip 121.86 kB) ·
  `build:web` OK · Python `unittest` 62/62 · `verify_layer_separation.py` 0 problems · `audit_public_repo.py` 0 hits ·
  `.ehpk` `build/toilet-nav-v0.6.1.ehpk`.

## [0.6.0] — 2026-12-27 (data `2026.12.27.4`, unchanged) — cache & storage redesign + remaining audit P1/P2 structure fixes

First build promoted to Even Hub **Beta** (Promote to Beta after Private upload; no Public submission, no forum post, the
`Privacy and terms` public phone number stays blank by the owner's decision — SEC-03). Data tag `data-2026.12.27.4`, site data
(`odbl/`, `public-seoul/`, `roads/`) and gesture contract v1 (tap = forward, double-tap = back / exit confirm only at roots,
tap-then-hold = OS menu) are unchanged.

### Cache v2 — IndexedDB meta store · stats counters · `[layer, at]` index cursor eviction (`src/data/cache.ts`, BUG-04)
- DB `toilet-nav-cache` v1 → v2: `entries` (bytes only) · `meta` (key · layer · size · at only) · `stats` (total bytes,
  per-layer bytes, entry count). Indexes `by_at` and **`by_layer_at`** (`['layer', 'at']`).
- `put` no longer calls `getAll()` over the 20 MiB cache: it reads the single `stats` record, evicts oldest-first with a
  per-layer `[layer, at]` index cursor (k-way merge by `at`), and writes blob + meta + stats in one `readwrite` transaction.
  `get` touches only `meta.at`; `delete`/`clear(layer)` use the same index cursor; `bytesUsed`/`layerBytes` read `stats` (O(1)).
- `onupgradeneeded` walks the v1 `entries` cursor once to build `meta` and `stats` — existing cached packs survive (lossless).
- `QuotaExceededError` is handled separately: older entries are evicted further (down to a quarter, then all) and the write is
  retried; a persisting quota error is surfaced as such. `ResilientLayerCache` degrades to a memory-only cache when IndexedDB
  cannot be opened or fails with a non-quota error (corrupt DB, private browsing); cache writes never fail a data load.

### Offline road-pack store v2 — counters · staging · orphan cleanup (`src/data/roads-regions.ts`, BUG-05 · DEV-03)
- DB `toilet-nav-offline-roads` v1 → v2: added `bundle_meta` (+`by_pack` index), `staging`, `stats`. `putBundle` reads one
  `stats` record and one `bundle_meta` record instead of `getAll()` over the up-to-50 MiB `blobs` store and no longer copies
  bytes with `slice()`. `deletePack` deletes only that city through the `by_pack` cursor.
- City staging: `beginPack(id)` (clears the previous bundles/meta and marks an unfinished download) → `putBundle` →
  `commitPack(meta)` (atomic) or `abortPack(id)`; `cleanupOrphans(now)` removes bundles with no committed meta and staging
  older than one hour. The phone road-pack screen runs cleanup on mount and aborts staging on failure or cancel.
- `OfflineStorageFullError` (50 MiB cap) and browser `QuotaExceededError` (name/code 22/1014) now show the dedicated
  `저장 공간이 부족해요` message instead of `받기 실패 · 다시 시도`; `ResilientOfflineRoadPackStore` falls back to memory when
  IndexedDB is unavailable.

### Memory caps — Korean road-bundle LRU · OFM tile memo LRU · TileJSON backoff (`src/data/loader.ts`, `src/core/lru.ts`, BUG-02)
- New `BoundedLru` (entry cap + weight cap). Korean `roads/kr` decoded bundles are cached in a 12-entry / 8 MiB LRU with
  in-flight promise sharing, so walking inside a bundle no longer re-reads IndexedDB or re-gunzips on every redraw; one
  failed bundle is skipped while the others still draw; `clearMemo()` drops the cache.
- `ofmTileMemo` is capped at 48 tiles (LRU); the TileJSON template is no longer pinned for the session after one failure —
  it falls back to the measured template and retries after 60 s.

### `nextChange` from rule boundaries (`src/core/opening-hours.ts`, BUG-12)
- Replaced the 1-minute loop (up to 11,520 `stateAt` calls) with `scheduleBoundaries()` + `nextChangeAt()`: only rule
  start/end boundaries (weekly cycle) are evaluated in order; 24/7 returns `undefined` after a handful of checks. A
  brute-force equivalence test covers 10 schedules × every weekday × half-hour samples.

### Corrected Korea boundary (`src/config.ts` `KR_BBOXES`, `src/data/loader.ts`)
- The single rectangle `[33.0, 124.0, 39.0, 132.5]` also matched Tsushima (Japan) and Kyushu/Yamaguchi/Hiroshima, so
  `isKorea` sent those overseas positions down the Korea path (roads/kr, TMAP gate, Seoul layer). `KR_BBOXES` now uses a
  south-coast band (to Geoje, 128.85°E), central/southern band, capital/Gangwon band, and separate boxes for Jeju, Ulleungdo
  and Dokdo. Regression tests cover Tsushima, Fukuoka, Shimonoseki, Hiroshima, Nagasaki, Qingdao, Weihai, Osaka and 12
  Korean points.

### Security · accessibility · docs
- `redactSecrets` hardened and regression-tested for timeout messages, JSON-parse error bodies (plain and escaped
  `"key":"…"` dumps), exception stacks with `Authorization`/`appKey`, unlabelled `Bearer` tokens and JWT-shaped tokens.
- Phone road-pack screen: download progress has `role="status"` + `aria-live="polite"`; the flag emoji is `aria-hidden`
  with the country name (Intl.DisplayNames) beside the city for screen readers; buttons and selectable rows have 44 px
  touch targets.
- Docs and versions: `README.md`, `README.ko.md`, `app/README.md`, `docs/ARCHITECTURE.md`, `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md`
  (incl. the ToS §4.2 review note — no in-app key, optional BYOK in host localStorage), `PRIVACY.md`, `site/index.html`,
  `site/privacy.html`, `ci.yml` label; `app.json` / `package.json` / `package-lock.json` / `APP_VERSION` = 0.6.0.
- Tests: 46 vitest files / 573 tests (was 42 / 518) — new `v060-cache-idb`, `v060-offline-store`, `v060-loader-memo`,
  `v060-lru`, fake IndexedDB helper, plus opening-hours boundary, `redact`, phone road-pack accessibility and 44 px CSS tests.

## [0.5.4] — 2026-12-27 (data `2026.12.27.4`, unchanged) — stability & clarity patches: 4-reviewer P0 fixes + core UX

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.5.3 stay in the project). Small, safe patch release from the four-agent
v0.5.3 audit (`P0-1 … P0-13`) plus the core glasses UX items. The data tag `data-2026.12.27.4`, the site data (`odbl/`, `public-seoul/`,
`roads/`) and gesture contract v1 (tap = forward, double-tap = back / exit confirm only at roots, tap-then-hold = OS menu) are unchanged.
No IndexedDB schema migration (the v0.6.0 cache/meta-store redesign is intentionally not included; Public/Beta submission stays on hold
until v0.6.0).

### P0-1 — single serial SDK transport queue + `pageEpoch` + latest-render coalescing (`plugin.ts`)
- `renderPage()` now arrives at one executor (`requestRender()` → `drainSdkQueue()`): create, `rebuildPageContainer`, every
  `textContainerUpgrade`, the loading-dot frame and every `updateImageRawData` go through it one at a time — no overlapping SDK sends
  (loading dots update the frame state and request a render instead of calling `textContainerUpgrade` directly).
- `renderEpoch` coalesces overlapping requests to the newest state; `pageEpoch` (screen generation, bumped on view changes / `openDetail` /
  `openMove` / `goBack` / new message / list transition) is checked before every SDK call, so a late upgrade or image from a previous screen
  can never overwrite the new screen. `ImageTask.epoch` drops images queued for another screen generation (NEW-01).
- Any failure (`rebuildPageContainer` false/throw, `textContainerUpgrade` false/throw) sets `lastSpec = null`, clears image bookkeeping and
  schedules one full re-apply (`scheduleRenderRetry`, default 300 ms) — never recorded as success.
- `roadCacheKey` now includes the sketch span and the data tag: `${DATA_TAG}|${centerKey}|${span}` (BUG-03); the road-line loader checks
  `signal.aborted` → request seq → `pageEpoch` before applying a late OpenFreeMap result (NEW-02).

### P0-2 — displayed list rows ↔ selected facility (`plugin.ts`)
- `displayedEntries`: the list spec carries a snapshot of the rows it drew (up to 5); the snapshot is replaced only when that spec is actually
  applied, and list taps resolve their index against `lastSpec.kind === 'list'` + `displayedEntries` (BUG-10).

### P0-3 — reroute refusal ≠ failure (`plugin.ts`, `core/routing/manager.ts`, `route-view.ts`, i18n ko/en/ja)
- `manualReroutes` is incremented only when an actual API request starts (after the cooldown / cache / budget checks) — cache hits,
  cooldown, offline, daily cap and the manual limit no longer consume it (BUG-06); the cooldown outcome carries `retryAfterMs`.
- When a route already exists, refusal or reroute failure **keeps the route** and shows a short `routeNotice` line as the third `bodyInfo`
  line for 5 s: `18초 후 재탐색 가능` · `재탐색 한도 · 경로 유지` · `연결 안 됨 · 경로 유지` · `오늘 탐색 한도 도달` · `재탐색 실패 · 경로 유지` ·
  `폰에서 키 설정 · 경로 유지` · `경로 탐색 중 · 경로 유지` · etc. (en/ja equivalents). Only when no route exists does it fall back to the
  straight screen as before (UX-08·09).
- Off route (before arrival) the turn instruction is not shown as if normal: `dirWord` becomes `경로 이탈` (`Off route` / `ルート外`), the
  dial distance number is hidden, and the status stays `경로 이탈 · 재탐색`.

### P0-4 — navigation session isolation (`plugin.ts`, `manager.ts`)
- `requestWalkingRoute` captures `navEpoch` and a new `routeRequestSeq`; a late outcome (or late in-flight state) is applied only when both
  still match — leaving the move screen and re-entering the same facility cannot let the old request overwrite the new one (BUG-15, NEW-03).
- `manager.ts`: the `finally` block clears `inFlight` only when `rid === activeRequestId`, so a late `finally` after `cancelRoute()` cannot
  reset the new request's in-flight state. Removed the duplicated `now` assignment.

### P0-5 — exit dialog · OS menu generation · rebuild failure (`plugin.ts`)
- While `exitPending` is true, renders are queued (`pendingRenderAfterExit`) and images are held; when the dialog closes with "no" the
  pending render is sent once (`resumeAfterExit()`). Duplicate exit requests are ignored (NEW-05).
- `onMenu(itemID)` accepts a click only when the shown menu (`lastSpec.menu`) is from the current `pageEpoch` and the current menu maps the
  same id to the same label — a menu picked on a previous screen cannot trigger another screen's action (NEW-06).
- Rebuild failure clears `lastSpec`, stops the dot cycle and retries a full rebuild; never treated as success (NEW-07).

### P0-6 — overnight closing rule (`core/opening-hours.ts`)
- `Fr 20:00-02:00 off` is now parsed (`RE_RANGE_OFF`) and matched for both opening and closing rules: a rule crossing midnight applies
  from its start minute on that weekday and until its end minute on the **following** weekday (Friday 19:59 open · 20:00–23:59 closed ·
  Saturday 00:00–01:59 closed · 02:00 open). Unit tests added (BUG-11).

### P0-7 — two-line turn guidance, no 156 px truncation (`core/routing/maneuver.ts`, `route-view.ts`, `plugin.ts`)
- New `approachParts(type, distanceM, lang)` splits the instruction into `dir` (`우회전` · `Sharp right` · `右折`) and `dist` (`50m 후` ·
  `In 50m` · `50m先` · `곧`/`Soon`/`まもなく`, empty for arrive/unknown). New move-screen text container `dirDist` (id 9, x=132, y=27,
  w=156, h=27, tc 3) under `dirWord`; `dirState` y=54·h=54, `dirBasis` y=108; container z-order now 0..8 (9 containers, texts ≤ 7).
- Fallback/status strings shortened or split for the 156 px column (e.g. `No route`, `Check key`, `Check failed`, `TMAP 한국 전용`,
  `ルート不可`), and a test checks every maneuver × distance × language fits 156 px without ellipsis (UX-15·16).
- Straight mode keeps the v0.3.0 direction column and adds the `직선 안내` badge in `dirDist`.

### P0-8 — `roadCacheKey` includes span — see P0-1 above (BUG-03).

### P0-9 — corrupt gzip/JSON cache repair (`data/cache.ts`, `data/loader.ts`)
- `LayerCacheStore.delete()` (memory + IndexedDB); packs, geo index and roads bundles decode through `decodeWithCacheRepair`: on a decode
  failure the cache entry is deleted and the file is fetched once more; a second failure falls back (dot sketch / layer error) without
  looping. A cached JSON parse failure deletes that cache entry too (NEW-10).

### P0-10 — privacy wording (`PRIVACY.md`, `site/privacy.html`)
- Removed the stale "long-press on the move screen" text; both documents now describe a tap on the move screen (or **경로 탐색 / Find route**
  in the tap-then-hold menu), and both state symmetrically that the automatic overseas road layer (on by default, switchable off) sends
  z13 grid-tile coordinates to `tiles.openfreemap.org` — no developer server — and that it can be turned off in the phone
  `[오프라인 도로 팩]` settings. Version → v0.5.4 (DOC-01).

### P0-11 — submission checklist & version references (`docs/`, README, `site/index.html`, `ci.yml`)
- `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` updated to v0.5.4 (status, package name, test count, real-device items); README / README.ko /
  app/README, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `site/index.html`, CI test label and `app.json` / `package.json` /
  `package-lock.json` / `APP_VERSION` all at 0.5.4 (DOC-02).

### P0-12 — phone companion map (`companion/companion.ts`, `companion/map.ts`, i18n)
- Map credit now reads `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles` (new i18n key `attributionMapCredit`, also in the
  footer); `render()` returns early in the map view so the MapLibre / sketch DOM is not wiped by location-driven re-renders; the MapLibre
  style list is tried in order until one loads (UX-21, SEC-04).

### P0-13 — `Privacy and terms` phone number: intentionally unchanged (awaiting the user's decision; nothing entered).

### Core glasses UX
- **UX-15·16** turn guidance split into two lines (above); fallback strings fit 156 px.
- **UX-05·06** list row is now `25m · 시설명 · 열림 · 무료` — distance → name → status (+ first tag that fits), the name is fitted to the
  remaining width (and to the SDK 63-byte list-item limit; `이름 없는 화장실` when unnamed); `LIST_Y` 56 → 48 so the 5th row ends at
  y=248, 4 px above the hint at y=252.
- **UX-01·02** loading notice wording unified: `지역 팩` → `오프라인 도로 팩` (en `offline road packs`, ja `オフライン道路パック`); the loading
  dot cycle interval is 600 → 1,000 ms (`LOADING_DOTS_INTERVAL_MS`, slower than the G2 ~800 ms refresh, ~40 % fewer requests).
- **UX-07** `주변에 없음` screen auto-re-searches when you have moved ≥ 100 m **and** ≥ 15 s have passed since that search (keeps the
  current radius / 5 km expansion, no routing API call).
- **UX-11** detail body order: status → operating hours → tags.
- **UX-12** message cards add a one-line next action inside the card (`탭하면 5km까지 찾아봐요` / `탭하면 다시 시도해요`, en/ja) alongside
  the bottom hint.
- **UX-10** phone diagnostic page (`diag.ts`, new `diag-i18n.ts`, `phone-diag.ts`, plugin diagnostics strings) is localised for ko / en / ja
  (labels, step texts, copy report, buttons, overall status); default remains Korean.

### Tests & build
- New/updated tests: `v054-regression.test.ts` (SDK serial queue, epoch guards, displayedEntries, reroute refusal & notice, move-session
  isolation, exit dialog & menu generation, rebuild recovery, roadCacheKey span, noNearby re-search, list row, map style fallback),
  `opening-hours.test.ts`, `routing-maneuver` / `routing-view.test.ts` (two-line split, notices), `routing-plugin.test.ts`, `plugin.test.ts`,
  `loading-notice.test.ts`, `diag.test.ts`, `phone-diag.test.ts`, `companion.test.ts`, `loader.test.ts` (corrupt cache), `app-config.test.ts`
  — **vitest 42 files / 518 tests**.
- Version `0.5.4` (`app.json`, `package.json`, `APP_VERSION`), `.ehpk` rebuilt (`build/toilet-nav-v0.5.4.ehpk`), Even Hub Private v0.5.4
  uploaded, GitHub Pages status line updated to v0.5.4.
- Preview PNGs: `toilet-nav/reports/preview-v054/` — list / detail / move / loading / fallback sheets.

## [0.5.3] — 2026-12-27 (data `2026.12.27.4`, unchanged) — loading screen 1안: location pin + restroom pictogram art, centred typography, 3-dot cycle

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.5.2 stay in the project). The data tag `data-2026.12.27.4`, the
site data (`odbl/`, `public-seoul/`, `roads/`) and every existing screen and feature — OFM live z13, the 15 offline road packs and
phone `[오프라인 도로 팩]` screen, `경로 탐색`, gesture contract v1, worldwide 212 regions, BYOK ORS/TMAP, dark phone UI — are unchanged.

### Loading screen 1안 (`app/src/glasses/loading-art.ts`, `view.ts` `buildLoadingView`, `plugin.ts` `loadingSpec`)
- New pure pixel renderer `loading-art.ts` — **96×110 4-bit grayscale (5,280 B via `updateImageRawData`)**, crisp pixel art (3×3
  supersampling majority, no anti-aliasing), traced from the confirmed design `01-pin-wc-centered.png`:
  · map-pin ring (centre (48,48) · outer r 36.5 · inner hole r 28.5) + teardrop tail to y 99.3 — brightness 14
  · restroom pictogram inside the hole — man (head · rounded torso · two 4 px legs) · woman (head · trapezoid dress · two 3 px legs) — 15
  · centre divider 2 px (x 48..49, y 34..63) — 8
  · floor ripples, two concentric ellipse rings at (48,102) — inner 21.0×2.8 — 9 · outer 37.0×5.4 — 5
- Loading page is now 1 image container + 5 centred text containers (6 total, zOrderIndex 0..5):
  `loadingArt` 96×110 at x=240, y=12 (inside the SDK 0.0.16 image limit 20–288 × 20–144) · `loadingTitle` (y=122, tc 4) ·
  `loadingDots` (y=154, tc 3, the single event-capture container) · `loadingNotice1` (y=186) · `loadingNotice2` (y=213, tc 3) ·
  `loadingHint` (y=252, tc 1, `더블탭: 종료`). The v0.5.2 `loadingState` (`불러오는 중…`) and the block bar were removed.
- All typography is centred by measured width `x = floor((576 − textW) / 2)` (width = textW + 8): app name (ko 136 / en 204 / ja 140 px),
  dots (70 px), notice lines (272/300 · 361/399 · 360/420 px) and the bottom hint (99 / 146 / 169 px). The v0.5.2 confirmed two-line
  notice copy and the hint copy are unchanged.
- Loading dots cycle `● ○ ○` → `○ ● ○` → `○ ○ ●` every 600 ms (`LOADING_DOTS_INTERVAL_MS`) through `textContainerUpgrade` on
  `loadingDots`, only while the loading screen is shown — paused while the exit dialog is open (`exitPending`), stopped when the list
  appears or on `stop()`; `loadingDotsIntervalMs: 0` disables the cycle (first frame stays).
- New i18n: none (the dots are language-independent symbols; `●` and `○` are supported G2 glyphs).
- Tests: `loading-notice.test.ts` (v0.5.3 layout · dot frames · art levels, symmetry, raw size, cache), `plugin.test.ts` (loading
  art image push · dot cycle · cycle disabled), `follow.test.ts` (`loadingArt` in the start-up page body · image queue waits for the
  start-up image send), `layout.test.ts`, `gesture-contract.test.ts`, `app-config.test.ts`, `diag.test.ts` updated — **vitest 41
  files / 485 tests**.
- Version `0.5.3` (`app.json`, `package.json`, `APP_VERSION`), `.ehpk` rebuilt, Even Hub Private v0.5.3 uploaded, GitHub Pages
  status line updated to v0.5.3.
- Preview PNGs: `toilet-nav/reports/preview-v053/` — `loading-ko.png`, `loading-en.png`, `loading-ja.png`, `00-v053-loading-sheet.png`.
- Real-device items not verified: the `loadingArt` image container (96×110 at x=240, y=12 — placement, crispness over BLE, 4-bit
  nibble order), dot cycle timing and text centring in the G2 font.

## [0.5.2] — 2026-12-27 (data `2026.12.27.4`) — OpenFreeMap live z13 overseas road sketch, 15 offline travel-city road packs + phone `[오프라인 도로 팩]` screen, centred loading notice, `길 따라` → `경로 탐색`

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.5.1 stay in the project). The Korea path (`roads/kr`, Seoul layer, TMAP),
the global spatial index and gesture contract v1 are unchanged. The `odbl/` layer and `roads/kr/` are untouched; the new data tag
`data-2026.12.27.4` adds `site/roads/regions/`.

### Loading-screen notice (`app/src/glasses/view.ts` `buildLoadingNotice`, `plugin.ts` `loadingSpec`, `i18n/`)
- The loading screen now shows a **two-line notice in the centre**, pre-broken at word boundaries and centred per line by measured text
  width (two text containers, `x = floor((576 - textW) / 2)`, width = textW + 8, `y=143` / `y=170`, `textColor 3`):
  · ko `더 자세한 안내를 위해 휴대폰에서` / `지역 팩을 받아 두시는 걸 권장합니다.` (`폰에서` → `휴대폰에서`)
  · en `For more detailed maps, we recommend` / `downloading a region pack in the phone app.`
  · ja `より詳しい案内のため、スマホアプリで` / `地域パックのダウンロードをおすすめします。`
  Measured widths 272/300 · 361/399 · 360/420 px (≤ 560 budget, `wrapTextPx(line, 560)` = 1 line each). Title/state/bar moved up
  (y=54/81/108) so the block stays balanced; the bottom B+ hint (`더블탭: 종료`, y=252, tc1) is unchanged. Loading page = 6 containers.
- New i18n keys `loadingNotice1`, `loadingNotice2` (ko/en/ja).

### Overseas live road sketch — OpenFreeMap z13 (`app/src/data/ofm.ts`, `loader.ts`, `config.ts`, `plugin.ts`)
- `app.json` network whitelist adds **`https://tiles.openfreemap.org`** (5 origins); permission descriptions updated (≤ 300 chars).
- `ofm.ts`: XYZ tile math (`latLonToTile`, `tilePointToLatLon`), `sketchBbox` (sketch diagonal + 30 m), `tilesForBbox` (**1–4 z13 tiles
  only** — never a 3×3 bulk fetch, z14/z15 never), `ofmTileUrl`, Douglas-Peucker 20 m (`simplifyLine`), `clipRoadLinesToBbox`, and
  `parseOfmTransportation` using the minimal **`pbf` + `@mapbox/vector-tile`** parser (new explicit dependencies; G2 JS gzip
  87,615 → 100,485 B, +12.9 KB). Only `transportation` LineStrings with class `motorway/trunk/primary/secondary/tertiary`
  (→ codes 1–5; `ramp` → `*_link` 11–15) are kept.
- Loader `loadRoadLinesAround(lat, lon, { spanM, signal, autoLive })` supply order: **① Korea `roads/kr` → ② phone offline road pack
  (IndexedDB separate store) → ③ OpenFreeMap live z13 (only when `autoLive !== false`) → ④ null (dot sketch)**. Overseas still sends
  0 `roads/kr` requests. TileJSON (`https://tiles.openfreemap.org/planet`) is read once per session for the tile template (fallback to
  the 2026-12-20 measured template); tile bytes go through the general **20 MiB LRU cache (layer `ofm`)** and an in-memory parsed-tile
  memo; concurrency ≤ 2, per-tile timeout 4 s, whole request 15 s, abort signal honoured.
- Plugin: dot sketch is drawn **immediately**, the road lines are requested asynchronously and the sketch is replaced when they arrive
  (dots stay on failure/offline). Request generation number + AbortController: a new centre aborts the old request and a late response
  never overwrites the current sketch; cached lines are reused for ≥ 15° heading rotation (no re-request). Route mode (`경로 탐색`) gets
  the same dots-first → road swap. Sketch render key now includes the road tag so the image is re-sent on the swap.

### Top 15 overseas offline road packs (`site/roads/regions/`, `src/toiletnav/roads_regions.py`, `scripts/build_roads_regions.py`)
- **15 city packs built from OpenStreetMap via Overpass** (one sequential request per city, 4 s apart, 150 s timeout, cached under
  `.work/`): 도쿄 · 오사카 · 교토 · 후쿠오카 · 타이베이 · 홍콩 · 싱가포르 · 방콕 · 파리 · 런던 · 뉴욕 · 시드니 · 로마 · 마드리드 · 베를린 —
  all 15 succeeded (0 failed cities). **38 bundles · 760 tiles · 352,537 lines · 2,904,782 B gzip (2.90 MB)** — same format as
  `roads/kr` (0.05° tiles, 0.5° bundles, DP 20 m, 1e-5° delta), files `<id>/bundles/<bkey>.<sha12>.json.gz`.
- Catalogue `site/roads/regions/manifest.json` (19,847 B; + `.json.gz`): region id · cc · flag · name (ko/en/ja) · centre · bb ·
  bytes · bundles · per-file sha256/bytes/bb. `ATTRIBUTION.md` / `LICENSE-DATA.md` added. Total `site/` now ≈ 19.4 MB (well under the
  1 GB Pages / 150 MB jsDelivr limits).
- `tests/test_roads_regions.py` (8 Python tests) verifies the published files end to end.

### Phone WebView `[오프라인 도로 팩]` section (`app/src/phone-road-packs.ts`, `phone-diag.ts`, `main.ts`, `index.html`)
- Separate section below the phone routing settings (not mixed into diagnostics): title/lead, **`자동 도로 정보 받기 (OFM 실시간)`**
  ON/OFF toggle (default ON, `RoadSettingsStore` key `tn.roads.v1.autoLive` in host local storage), `사용량 / 50.0 MB`, best-effort note
  (`기기 저장공간 정리 시 삭제될 수 있으며 다시 받을 수 있습니다.`), status line, city list (flag · name · expected MB · `저장됨` badge ·
  progress `{pct}% · {mb} / {total} MB` · `다운로드` / `다시 받기` / `삭제`), bottom credit
  `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`. Strings in ko/en/ja.
- Store: **separate IndexedDB `toilet-nav-offline-roads`** (stores `blobs`, `meta`; **50 MiB cap** — independent of the 20 MiB LRU
  cache). Downloads are sequential per file, verified by the sha256 prefix in the file name, partial data cleaned on failure; the cap
  is checked before starting (`canStorePack`); a stored pack whose version/file list no longer matches the catalogue shows as not saved.
- `app/src/core/roads-settings.ts`: `RoadSettingsStore` (host-backed localStorage, default ON). When OFF, `main.ts` passes
  `autoLive: false` so no OpenFreeMap request is made overseas — only saved offline packs (else dot sketch).
- Dark high-contrast CSS (`--tn-*` tokens only; text ≥ 4.5:1, borders ≥ 3:1 — covered by `dark-theme.test.ts`).

### Terms: `길 따라` → `경로 탐색` (user request #53229)
- ko `routeBadge` `길 따라` → `경로 탐색`; `hintMoveRouteStart` `탭: 길 따라` → `탭: 경로 탐색`; `menuStartRoute` `길 따라 시작` →
  `경로 탐색`. en `Find route` / `Tap: find route` / `Find route`; ja `ルート検索` / `タップ: ルート検索` / `ルート検索`.
  Phone routing settings `saveOk` now says tapping starts `경로 탐색` (ko/en/ja; also fixes the stale “long-press” wording).
  Tests (`gesture-contract`, `routing-plugin`, `routing-view`) updated to the new labels.

### Tests, docs, previews
- App: **41 files / 481 tests** (was 35 / 424) — new `ofm.test.ts` (17), `roads-regions.test.ts` (13, real site data),
  `phone-road-packs.test.ts` (10), `loading-notice.test.ts` (3), `road-settings.test.ts` (5), `roads-async.test.ts` (4);
  `dark-theme.test.ts` +3; existing plugin/loader/global integration/app-config/bridge/diag/follow tests updated for v0.5.2
  (dots-first sketch = 2 image frames; overseas requests the region catalogue but 0 `roads/kr`; 5-origin whitelist; 6 loading containers).
- Python: **62 unittest** (including the new regions suite) + `verify_layer_separation.py` + `audit_public_repo.py` (0 hits).
- Docs: README / README.ko / app/README / PRIVACY.md / site/privacy.html / ATTRIBUTION.md / site/attribution.html / site/index.html
  updated (OpenFreeMap international transfer to Hungary, z13 tile grid, auto toggle, 50 MiB offline store, `roads/regions/`).
- Preview PNGs outside the repo (`reports/preview-v052/`): loading ko/en/ja (`loading-*.png`), Tokyo Shibuya move with the offline
  pack road sketch (`tokyo-move-offline-pack.png`), Paris move with the real OpenFreeMap z13 live road sketch
  (`paris-move-ofm-live.png`), phone `[오프라인 도로 팩]` dark UI (`phone-road-packs-empty/saved/progress.png` + en/ja), contact sheet.
- New app version `0.5.2`; `.ehpk` rebuilt (`build/toilet-nav-v0.5.2.ehpk`).

## [0.5.1] — 2026-12-27 (data `2026.12.27.3`, unchanged) — G2 gesture contract v1 (B+ plan): tap = primary action, double-tap = back / root exit, tap-then-hold = OS context menu

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.5.0 stay in the project). No pack, region-index or facility changes —
the global spatial index, overseas dot sketch, TMAP-abroad notice and ORS overseas routes are untouched.

### Gesture contract v1 (`app/src/glasses/gesture-contract.ts`, `gesture-menu.ts`, `plugin.ts`)

- **Tap (CLICK 0) = one primary forward action per screen, never back/exit**: list → open detail; detail → start moving;
  move (direct, key saved) → start walking route (`길 따라`); move (direct, no key) → key-setup notice (the existing
  `폰에서 키 설정` no_key fallback, 0 API calls); move (route, moving/off-route) → manual reroute (still 3 per trip);
  move (route, arrived) → ignored; requesting → ignored; message → retry / expand (5 km).
- **Double-tap (DOUBLE_CLICK 3) = one step back**: detail → list, move → detail (a pending route request is cancelled first).
  **Only the root screens (list · loading · message) call `shutDownPageContainer(1)`** (system exit confirmation, mode 1).
  This also removes the accidental exit-dialog exposure on the move screen (image channel issue #18 mitigation).
- **Tap-then-hold = OS context menu (`menuObject`)** — declared per screen in fixed slots (1 = back/return → 2–3 = key auxiliary/toggle
  → last = refresh/retry), verb-style labels ≤ 32 UTF-8 bytes in ko/en/ja, 1–5 items, no exit item (the system `Close` slot owns exit):
  · loading `1 새로고침`
  · message `1 다시 시도 · 2 5km 확장 검색` (expand omitted once already expanded)
  · list `1 새로고침 · 2 5km 확장 검색`
  · detail `1 목록으로 · 2 이동 시작 · 3 도보 경로 시작` (no key → no_key fallback notice, 0 API calls)
  · move direct · no key `1 상세로 · 2 직선 재탐색 · 3 키 설정 안내`
  · move direct · key `1 상세로 · 2 길 따라 시작 · 3 직선 재탐색`
  · move requesting `1 요청 취소`
  · move route moving/off-route `1 상세로 · 2 경로 재탐색 · 3 직선으로 전환`
  · move route arrived `1 직선으로 전환`
  · route-failure fallback `1 재시도 · 2 직선 유지`
  `toSdkPage`/`toPagePayload` attach `menuObject` to **every** `createStartUpPageContainer` and `rebuildPageContainer` payload
  (omitting it on rebuild clears the OS menu). Menu changes are part of the layout signature, so a state change rebuilds the page with the new menu.
- **Standalone long-press (9·10) is no longer a feature** — recorded in diagnostics only (the OS may own tap-then-hold).
- **`FOREGROUND_EXIT (5)` is never used for exit or reset** — only clears the `exitPending` lock (exit dialog "No").
  `exitPending` blocks duplicate exit requests and consumes input until the dialog closes; 4/5/7 are idempotent; image sends pause while the
  dialog is open and the latest frame resumes after cancel. A view generation (`navEpoch`) drops late list responses after navigation.
- **Hint line unified** — bottom single line `y=252, h=27, textColor 1` on every screen (loading·list·detail·move·message), one line ≤ 572 px
  in ko/en/ja, no `×` glyph (uses `탭`/`더블탭`): list `탭: 열기 · 더블탭: 종료`, detail `탭: 이동 · 더블탭: 뒤로`,
  move direct·key `탭: 길 따라`, direct·no key `탭: 키 안내`, requesting `경로 요청 중`, route `탭: 재탐색`, arrived `도착 · 더블탭: 상세`,
  fallback `탭: 재시도`, loading `더블탭: 종료`, message `탭: 다시 시도 · 더블탭: 종료` / `탭: 5km까지 검색 · 더블탭: 종료`.
- New i18n keys (ko/en/ja): `hintLoading`, `hintMoveRequesting`, `hintMoveArrived`, `hintMoveRetry`, `menuRefresh`, `menuExpand`, `menuRetry`,
  `menuRetryAgain`, `menuToList`, `menuToDetail`, `menuStartMove`, `menuWalkRoute`, `menuStartRoute`, `menuReroute`, `menuRefreshDirect`,
  `menuToDirect`, `menuKeepDirect`, `menuCancelRoute`, `menuKeyHelp`; updated `hintDetail`, `hintMove`, `hintMoveRoute`, `hintMoveRouteStart`.
- Tests: new `tests/gesture-contract.test.ts` (27: contract helpers, menu matrix, tap/double/menu transitions, requesting cancel,
  fallback retry/keep-direct, exit-dialog lifecycle, image pause/resume, menuObject on every payload, lifetime guard, hint line in 3 languages);
  `plugin`/`routing-plugin`/`follow` tests updated to the new gesture contract. **35 files / 424 tests**.
- Docs: README / README.ko / app/README / submission checklist / DEPLOYMENT updated to v0.5.1 (gesture contract v1).

## [0.5.0] — 2026-12-27 (data `2026.12.27.3`) — worldwide 212 regions: global spatial index, koreaOnly gate removed

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.4.2 stay in the project). No pack, region-index or facility changes —
only the new global spatial index and the app opening.

### Global spatial index (`site/odbl/geoindex.6a608d669379.json.gz`, data `2026.12.27.3`)

- `scripts/gen_geoindex.py` builds **0.25° grid cells → pack list** from the packs' own 0.05° `tiles` (145,713 tile entries):
  40,530 cells, 44,746 pack references over 446 packs, max 4 packs per cell — **130,979 B gzip** (711,701 B raw).
  The file is named by its content hash (SHA-256 prefix verified by the app) and listed in `manifest.geoindex`.
- Replaces the per-country bbox table (`app/src/data/region-bboxes.ts`, `scripts/gen_region_bboxes.py` — removed). Because the lookup is
  the real tile membership, border towns and overseas territories no longer resolve to a wrong country.
- Manifest `version`/`data_version` → `2026.12.27.3`; `versions/2026.12.27.3/` snapshot copies the unchanged region indexes; the
  `2026.12.27.1` snapshot was rotated out (KEEP_VERSIONS=2; the published tag keeps it). `data-2026.12.27.2` and `data-2026.12.27.1` tags are untouched.
- Measured on GeoNames cities ≥ 100k (6,291, file 2026-04-13): the v0.4.2 bbox lookup got **749 (11.9%)** cities wrong and returned zero
  facilities for **247** cities that do have a toilet within 1.5 km; the new index misses **0** packs (all 3,340 cities with a facility
  ≤ 1.5 km load the right pack) — 60 cities have their nearest facility across a border (incl. Hong Kong/Macau → `cn` packs).
- Global coordinate audit of the ODbL layer: every coordinate in range, no (0,0), no cross-region duplicate coordinates, all inside their
  region's country bbox, the 9 Korean source typos absent, 171 isolated tiles reviewed (remote islands/deserts, time zones match).

### App — worldwide search (`app/src/data/geoindex.ts`, `loader.ts`, `glasses/plugin.ts`, `companion/companion.ts`, `i18n/`)

- **`koreaOnly` hard gate removed** — the plugin and the web companion search at any coordinate: global index → packs whose bbox is
  within the radius (sorted by bbox distance, then smaller bbox area, top 6) → facilities; a border point loads packs from both countries.
- **Korea unchanged**: ODbL + separate `public-seoul` layer + `roads/kr` main-road sketch + ORS/TMAP.
- **Overseas**: ODbL layer only (0 Seoul-layer requests, 0 roads requests) → dot sketch, labelled `도로 약도 없음 · 직선 안내`
  (`No road sketch · straight guide` / `道路略図なし · 直線案内`, new key `sketchDisclaimerNoRoads`); BYOK **ORS** walking routes work
  worldwide; **TMAP** is Korea only — overseas a long-press is not sent and shows `TMAP은 한국 전용` + `ORS 선택 또는 직선 방향`
  (`routeFbTmapAbroad`, `routeTmapAbroadHint`).
- Ocean/desert (no pack within the radius): no error, empty list → the existing `1.5 km 안에 화장실이 없습니다` message (no long-distance
  auto suggestion). `region` = region of the nearest loaded facility, `regions` = all regions of the nearby packs.
- New tests: `tests/geoindex.test.ts` (13), `tests/global-dist-integration.test.ts` (5 — 21 cities on the real `site/odbl`, 4 border
  cities, Hong Kong/Macau, ocean, 21 audit sample cities), plus loader/companion/plugin/routing-plugin cases (TMAP overseas, ORS overseas,
  dot-sketch disclaimer). **34 files / 396 tests**; `koreaOnly` i18n keys removed.
- Docs: README / README.ko / app/README / submission checklist / site pages updated to "worldwide 212 regions (Korea: road sketch + Seoul layer)".

## [0.4.2] — 2026-12-27 (data `2026.12.27.2`, unchanged) — clear API-key saved state on the phone routing settings

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.4.1 stay in the project). No data, routing-policy or glasses-UI changes.

### Phone routing settings — key-saved visibility (`app/src/phone-routing-settings.ts`, `app/index.html`)

- **Summary badge at the top of the settings card** (`tn-routing-summary-badge`, right below `title`/`lead`), reflecting the selected service:
  - saved key — green high-contrast badge (`--tn-ok` text, `--tn-ok-bg` background, `--tn-ok-border` border):
    `✓ ORS 키 저장됨 (ey...****)` / `✓ {provider} key saved ({masked})` / `✓ {provider} キー保存済み ({masked})`;
  - no key — neutral badge (`--tn-muted` text on `--tn-card-alt`): `저장된 키 없음 · 직선 방향 모드` / `No saved key · direct mode` / `キー未保存 · 直線方向モード`.
- **Step 1 service radios**: a small green `저장됨` / `saved` / `保存済み` tag (`tn-routing-tag-saved`) at the end of the option label for
  each provider that has a saved key (shown independently of which service is selected); the option text is wrapped in `tn-routing-provider-label`.
- **Step 2, directly above the key input**:
  - green status box (`tn-routing-key-saved-banner`) when the selected provider has a saved key:
    `✓ 현재 저장된 키: {masked} · 바꿀 때만 새 키를 입력하세요` / `✓ Saved key: {masked} · Enter a new key only to replace it` / `✓ 保存済みキー: {masked} · 変更するときのみ入力してください`;
  - the input placeholder switches dynamically — saved: `새 키로 교체할 때만 입력` / `Enter new key to replace` / `変更する場合のみ入力`;
    not saved: the existing `API 키 붙여넣기` / `Paste API key` / `APIキーを貼り付け`;
  - the `키 삭제` button is disabled while the selected provider has no saved key and is active only when there is a key to delete.
- Security rule unchanged: the raw key is never shown — only the `ey...****` mask (`maskKey`); status and error text stay redacted.
- Dark-theme palette: `--tn-ok-border` raised `#2f7a4a → #3f9a63` so the new badge/banner border is ≥ 3:1 against the ok background (3.98:1),
  the page (5.19:1) and the card (4.47:1). Every new element uses only `--tn-*` tokens; `[hidden]` rules take hidden tags/banners out of layout.
- `web.html` (source-only companion) unchanged — it has no routing settings section.

### Version, docs, tests

- `app/app.json` · `app/package.json` · `APP_VERSION` → `0.4.2`; README / README.ko / app/README version notes; submission checklist.
- New tests — 5 in `tests/phone-routing-settings.test.ts` (empty-state neutral badge · hidden tags/banner · base placeholder · disabled delete;
  save → green badge, ORS `저장됨` tag, banner directly above the input, placeholder switch, no raw key on screen; provider switch ORS-saved →
  TMAP-empty → both tagged → back to ORS; delete → immediate empty-state return; en/ja strings) and 6 in `tests/dark-theme.test.ts`
  (`--tn-ok-border` border pairs, token rules for the badge/tag/banner + `[hidden]` display none, contrast ≥ 4.5:1 / ≥ 3:1).
  **32 files / 372 tests** (was 361).
- Preview PNGs (outside the repository, `reports/preview-v042/`): `phone-routing-saved.png` (saved key state) and `phone-routing-empty.png`
  (no saved key), 390×844 @2x, rendered from the real `phone-routing-settings.ts` + `index.html` `<style>`.

## [0.4.1] — 2026-12-27 (data `2026.12.27.2`, unchanged) — dark-mode legibility on the phone WebView + ORS `/geojson` 406 fix

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 – v0.4.0 stay in the project). No data, routing-policy or glasses-UI changes.

### Phone WebView dark-mode legibility (`app/index.html`, `app/web.html`)

- Problem (device screenshot, 2026-12-27): under the Even App's dark header the WebView painted a dark backdrop while the page's
  `prefers-color-scheme` stayed light — the diagnostic page and the 3-step routing settings were **black text on dark grey**.
- Fix: `index.html` now uses a **fixed high-contrast dark theme declared with CSS variables** (`:root` + `color-scheme: dark`
  + `<meta name="color-scheme" content="dark">`), so the page no longer relies on the UA colour scheme at all. `html, body`
  get explicit `background-color` (`#141618`) and `color` (`#f2f4f7`); every surface, border, button, input, radio/checkbox,
  link, badge and error colour is set explicitly — `opacity` is no longer used to dim text.
- Palette (brief values): bg `#141618` · fg `#f2f4f7` · muted `#b8c0cc` · card `#202428` · subtle border `#343b44` · ok `#4ade80`
  · accent (radio/link) `#60a5fa` · warn `#fbbf24` · err `#f87171` · button `#2b3138` with `#f2f4f7` text. Borders were raised
  (`--tn-border-strong #64707f`, `--tn-border-input #697686`) so card/button/input outlines are >= 3:1 against their surfaces.
- Contrast: all text pairs >= 4.5:1 (measured, e.g. fg/bg 16.5:1, muted/card 8.5:1, ok/ok-bg 8.0:1, err/err-bg 5.7:1,
  accent/card 6.1:1, disabled text 6.3:1); placeholder `opacity: 1`; `accent-color: var(--tn-accent)` for native radio/checkbox;
  `:focus-visible` ring; disabled buttons use explicit colours instead of `opacity: .5`.
- `phone-diag.ts` / `phone-routing-settings.ts`: no markup change was needed — their classes (`tn-diag-*`, `tn-routing-*`
  incl. `is-ok/warn/fail/pending/skip`, `data-status`, `data-kind`) are all themed in `index.html`.
- `web.html` (source-only companion build) carries the same fixed dark base.

### Routing — ORS `/geojson` 406 Not Acceptable (`src/core/routing/ors.ts`)

- Device test with a real ORS key failed with `route: ORS 요청 거부 406`: the `POST …/v2/directions/foot-walking/geojson` request
  sent only `Accept: application/json`. ORS requires the GeoJSON media type on that endpoint.
- Fix: `Accept: 'application/geo+json, application/json; charset=utf-8'` (`Authorization` / `Content-Type` unchanged; key still
  only in the header). `tests/routing-ors.test.ts` now asserts `Accept` contains `application/geo+json` (and `application/json`).
- TMAP (`tmap.ts`) checked: its pedestrian endpoint returns JSON, so `Accept: application/json` stays; `tests/routing-tmap.test.ts`
  now locks the `Accept` / `Content-Type` headers.

### Version, docs, tests

- `app/app.json` · `app/package.json` · `APP_VERSION` → `0.4.1`; `README.md` / `README.ko.md` / `app/README.md` version notes.
- New `tests/dark-theme.test.ts` (49 tests): `color-scheme: dark` meta + `:root`, explicit `html/body` colours, exact palette tokens,
  no hard-coded/rgba colours or `opacity` dimming outside `:root`, undefined-token check, WCAG AA contrast for 27 text pairs and
  3:1 for 10 border pairs, every `tn-diag-*` / `tn-routing-*` class themed (ok/warn/fail/pending/skip, data-kind), disabled
  colours, and the same base in `web.html`. **32 files / 361 tests** (was 31 files / 312 tests).
- Preview PNGs (outside the repository, `reports/preview-v041/`): `phone-dark-preview.png` (390×844 @2x, real `phone-diag.ts` +
  real `index.html` `<style>`, all-green state like the device screenshot), `phone-dark-preview-full.png`,
  `phone-dark-preview-forced-light.png` (same pixels under `prefers-color-scheme: light`), `phone-dark-preview-mixed-full.png`,
  `phone-dark-preview-saved-full.png`, `phone-dark-preview-real-dist-{dark,light}-{top,full}.png` (actual built `dist/index.html`
  in headless Chromium), `00-v041-before-after.png`.


## [0.4.0] — 2026-12-27 (data `2026.12.27.2`) — BYOK walking directions (ORS/HeiGIT + TMAP), opt-in

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0, v0.2.1 and v0.3.0 stay in the project). Approved B plan
from the 2026-12-27 four-agent BYOK routing review. **Default mode (no API key) is the same v0.3.0 direct-direction guide —
0 route API calls, 0 cost.** The developer bundles no key, runs no server and uses no shared free routing server.

### Routing layer (`src/core/routing/`)

- `types.ts` — `ProviderId = 'ors' | 'tmap'`, `ManeuverType` (depart · straight · left · right · slight/sharp left/right ·
  uturn · roundabout · stairs · crossing · arrive · **unknown**), `RouteStep` (distance, duration, maneuverType,
  instruction{ko,en,ja}, roadName?, geometryIndex?, location?), `RouteResult`, `RoutingProvider`, `RoutingErrorKind`.
- `maneuver.ts` — own ko/en/ja instruction generator (`50m 후 우회전` / `Turn right in 50m` / `50m先を右折`, imminent
  `곧 우회전`, `직진 120m`, `도착 · 주변 확인`). **Unknown codes are `unknown` (`경로 확인` / `Check route` / `経路を確認`)
  and are never collapsed into `straight`.** Copy is trimmed to the 156 px direction column.
- `ors.ts` — `https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson` only (the old
  `api.openrouteservice.org` is 410-gone), key in the `Authorization` header, JSON POST, GeoJSON `LineString` +
  `steps[].type` normalisation (`way_points[0]` → `geometryIndex`; official type table 0–13; anything else `unknown`).
- `tmap.ts` — `https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1`, key in the `appKey` header, GeoJSON
  `LineString` + `Point.turnType` normalisation (documented pedestrian codes 11·12·13·14·16–19·43·44·51–53·125–127·
  200/201/203·211–217·233; others `unknown`), `WGS84GEO`, Point↔LineString matched by **cumulative distance + coordinate
  proximity** (not array order), `totalDistance`/`totalTime` read from the first Point(SP) feature.
- `settings.ts` — `bridge.setLocalStorage` / `getLocalStorage` first (`Promise<boolean>` checked; memory fallback only when
  the host API is absent or fails). Provider, per-provider key, one-time consent flag and daily counter are separate
  `tn.routing.v1.*` entries; **the daily counter stores only `{date, count}` — no coordinates, no key**. Key display is
  masked (`ey...****`); **Delete key** overwrites the stored value with an empty string immediately.
- `manager.ts` — one call per explicit request, duplicate blocked while in flight, session cache ≤ 5 min (same facility,
  provider, origin within 25 m **and** within 60 m of the cached route), minimum 30 s between requests, manual reroute max
  3 per trip, app-side daily cap 50, 6 s timeout, no automatic retry, no automatic provider switch. `requestId` +
  `destinationId` + `AbortController` discard late responses from a previous destination. Fallback kinds: `no_key`,
  `offline`, `timeout`, `rate_limited` (429), `forbidden` (403 — includes ORS daily quota), `unauthorized` (401),
  `network_error`, `bad_response`, `off_route`, `daily_cap` (plus internal `busy`/`cooldown`/`manual_limit`/`cancelled`).
  `testKey` sends one request to **fixed public coordinates** (Seoul City Hall area, never the user's location) and counts
  against the daily budget.
- `tracker.ts` — 1 s location updates are used for **local tracking only** (no API calls): nearest projection onto the
  route, passed/ahead split, next manoeuvre + distance-to-turn, **arrival by remaining route distance** (20 m arrived /
  30 m near; never claims the entrance; straight-line 20 m can be 60 m along the route), deviation when 30 m+ off route for
  10 s.
- `redact.ts` + `diag.ts` — global `REDACTED` masking of known keys, `Authorization` / `appKey` / `x-api-key` headers,
  `key=` / `access_token=` / `apiKey=` / `api_key=` / `appKey=` parameters and JWT-shaped tokens in error text, collected
  diagnostics and the copied report.

### Glasses 576×288 screens (`src/glasses/`)

- Same 8 containers (2 images + 6 text, explicit `zOrderIndex`, single capture on `dirState`, 20,736 B sketch buffer
  unchanged). **Walking-route mode (`길 따라` / `Follow route` / `ルート案内`)**: dial shows the **next-turn arrow** and
  distance to the turn (`50m`), ◆ when arrived by route distance; `dirWord` = `50m 후 우회전` / `곧 우회전` / `직진 120m` /
  `도착 · 주변 확인`; `dirState` = badge + `경로 추적` / `경로 이탈 · 재탐색` / `재탐색 중…`; `bodyInfo` = remaining walking
  distance & ETA + source (`ORS · OSM 도보경로` / `TMAP 보행자`); `hintMove` = `탭: 뒤로 · 길게: 재탐색`.
- `sketch.ts` / `buildRouteSketchModel` — heading-up route sketch on the same 288×144 buffer: roads dimmed (brightness 3–4,
  1–2 px), **ahead route 14 · 3 px**, passed route 6 · 2 px, next-turn ring, ◎ / ◆ markers (no dotted straight line in
  route mode).
- **Fallback / no key** — the v0.3.0 direct screen is kept unchanged for users without a key. With a key configured the
  straight screen shows the `직선 방향` badge and `탭: 뒤로 · 길게: 길 따라`; on failure the reason plus
  `직선 방향으로 전환` is shown for 6 s, then the `직선 방향` badge. First call shows `경로 서비스로 좌표 전송 중…`.
- Gestures preserved: **double-tap exits from every screen**, tap = back on the move screen, long-press = list on the detail
  screen; on the move screen **long-press** now starts a walking route (explicit tap only, 1 call) or requests a manual
  reroute in route mode.
- `plugin.ts` uses the shared `RoutingSettingsStore` / `RoutingManager`, so keys saved or deleted in the phone settings take
  effect immediately; route failure details are recorded redacted.

### Phone settings screen (`src/phone-routing-settings.ts`, `phone-diag.ts`, `main.ts`)

- 3-step onboarding under the diagnostic page (collapsed inside the page, no popup, never forced): ① choose service —
  `ORS / HeiGIT` (worldwide · no card · 2,000/day) or `TMAP` (Korea only · no card · 1,000/day) with a direct sign-up link
  (`account.heigit.org/signup` · `openapi.sk.com/user/signUp`; the app never creates keys) ② paste the key
  (`type="password"`, masked) + "키는 이 기기에만 저장되고 개발자 서버로 가지 않아요." + one-time coordinate-transfer consent
  ③ **Test key** (one explicit request, counts toward the daily budget) · **Save** · **Delete key** + usage `N / 50` and the
  masked saved key. Korean, English and Japanese labels.

### Manifest, privacy, docs

- `app.json` version `0.4.0`; network whitelist adds only `https://api.heigit.org` and `https://apis.openapi.sk.com`
  (4 origins total, origin-only); `network` and `location` descriptions rewritten to state conditionally that coordinates go to
  the chosen routing provider only when the user enables BYOK with their own key and starts a route (247 / 262 chars ≤ 300).
- `PRIVACY.md`, `site/privacy.html`, `site/attribution.html`, `site/index.html` updated: default mode 0 transfers, opt-in
  BYOK direct transfer, on-device key storage/deletion, international transfer (HeiGIT — Germany), no developer server,
  provider origins & attribution. Data tag `data-2026.12.27.2` unchanged.
- `README.md`, `README.ko.md`, `docs/EVEN_HUB_SUBMISSION_CHECKLIST.md` updated for v0.4.0.

### Tests

- New: `routing-maneuver` (10), `routing-ors` (8), `routing-tmap` (8), `routing-tracker` (9), `routing-manager` (16),
  `routing-settings` (7), `routing-redact` (8), `routing-plugin` (16), `routing-view` (4), `phone-routing-settings` (10).
  Updated: `app-config` (version 0.4.0 · 4 origins · desc ≤ 300), `bridge` (whitelist), `diag` (APP_VERSION 0.4.0).
  **31 files / 312 tests** (was 21 files / 215 tests).
- Preview PNGs from the real `buildSpec()` and pixel renderers: `reports/preview-v040/route-follow-ors.png`,
  `route-fallback.png`, `00-v040-contact-sheet.png` (+ captioned variants; kept outside the repository).


## [0.3.0] — 2026-12-27 (data `2026.12.27.2`) — B안 UI/UX · 방향 안내 개선 (move dial · heading-up sketch · measured text)

Private build on Even Hub (`com.cheumbu.toiletnav`; v0.2.0 and v0.2.1 stay in the project). Approved B plan from the
2026-12-27 four-agent UI/UX review. **C plan (road-line turn hints) is not included** — the sketch stays a straight-line
sketch labelled “Sketch · not directions”.

### Move screen — large pixel arrow dial + heading-up sketch (`src/glasses/dial.ts`, `src/glasses/sketch.ts`, `src/glasses/plugin.ts`)

- 8 containers, every one with an explicit unique `zOrderIndex`, one `isEventCapture` (`dirState`), 2 images + 6 text:
  - `dial` image (132×144, x=0, y=0): compass ring (centre 66,46 · r 38 · 8 ticks, front marker) + **16-direction large pixel
    arrow** (22.5° steps, lazily pre-built per-direction masks cached, brightness 15 with 2×2 supersampled anti-aliasing) +
    large pixel distance (`25m`, `~45m`, `1.2 km`; glyph scale 5→3 auto). Arrived state shows a large target ◆ instead.
    9,504 B raw (132×144 4-bit).
  - Direction column (x=132, w=156): `dirWord` (tc 4 · 1 line relative 8-sector word or absolute 8-point bearing),
    `dirState` (tc 3 · 2 lines `On the way` / `Almost there · look around` / `Look around`), `dirBasis` (tc 2 · `Heading up`
    / `North up`).
  - `sketch` image (288×144, x=288, y=0): **heading-up rotated sketch** when a fresh heading (<30 s) exists, **north-up**
    otherwise (never a frozen heading). Coordinates are rotated around the centre by the heading; road segments are clipped
    to the screen rectangle (Liang–Barsky), so lines whose end points are far off-screen still cross the view (diagonal
    ≈ 559 m at the 500 m span). Fixed markers: self ◎ 13×13 px (ring 12 / dot 14), facility ◆ 13×13 px (15), joined by a
    **2 px dotted straight line** every 6 px (no solid line); off-screen target is pulled to the screen edge with ◆;
    the north arrow sits on a ring (r 50→62) and rotates with the heading. Span auto-scales by distance ×4, 300–1000 m.
  - Bottom (y=144..279): `bodyName` (tc 3) · `bodyInfo` (tc 2 · hours-based status, **progress bar** `█`/`▁` 20 cells
    against the start distance when ≥ 15 m and not arrived, `Sketch · not directions`) · `hintMove` (tc 1).
- **Heading smoothing & jitter guard** (`src/core/geo.ts`): circular EMA (sin/cos → atan2, α = 0.3) · arrow quadrant
  hysteresis 5° on the 16-direction index · sketch minimum rotation 15° · per-image minimum update interval 1 s · heading
  recovery requires 2 consecutive valid fixes after a gap. Arrow, words and sketch use the same heading snapshot.
- **Update split & BLE budget** (`src/glasses/plugin.ts`): full `rebuildPageContainer` only on screen changes / list change;
  while walking only changed text uses `textContainerUpgrade`; a changed arrow step queues the dial image; an ~8 m move
  (~11 m centre grid) or ≥15° rotation queues the sketch image. Image sends are serialised (one in flight), one latest
  pending per container, throttled to 1 s per container. v0.2.1 follow behaviour (8 m accumulated move, `handleResume()`,
  `createStartUpPageContainer` retry, phone diagnostic page) is kept.
- **Rollback feature flags** (`src/config.ts` `FeatureFlags`, default all true): `largeArrow` (false → v0.2.1 move screen),
  `headingUp` (false → always north-up / absolute bearing), `measuredTextLayout` (false → v0.2.1 26-unit guard).

### List · detail · message · loading (`src/glasses/view.ts`, `src/glasses/metrics.ts`)

- **Measured-width text engine** — G2 font advance widths from `@evenrealities/pretext` 0.1.4 (`font-metrics.generated.ts`,
  `scripts/gen_font_metrics.py`): Korean 18/20 px, line height 27 px, Latin 12–14 px, block/box 20 px. The old forced
  wrap at 26 units (13 Korean chars per line ≈ 40 % of the real width) is replaced by real-width wrapping with 8–16 px
  safety margins.
- **List**: header `Nearby toilets` (tc 4) + `─` divider (tc 2) + **5 rows** (row height 40 px, border 1 · colour 8 ·
  radius 6 · padding 4, selected-row border from firmware) + hint (tc 2). Row text fits within 560 px.
- **Detail**: card (border 1 · colour 9 · radius 6 · padding 6, tc 4) with name + absolute arrow/distance/cardinal/status,
  body ≤ 3 lines (tc 3 · status, tags, hours), `─` divider, credit ≤ 2 lines (tc 2 · ODbL + Seoul KOGL), hint (tc 3) —
  **8 text lines max, no scrolling**.
- **Message**: bordered card (radius 8, padding 14, tc 4 title) + sub line (tc 2). **Loading**: app name + `Loading…` +
  block bar. All containers carry explicit unique `zOrderIndex`; text brightness uses `textColor` 4/3/2/1.
- **Copy (ko/en/ja)**: relative 8-sector vocabulary (Ahead / Ahead right / Right / Behind right / Behind / Behind left /
  Left / Ahead left …), `Heading up` / `North up` / `北が上`, `Sketch · not directions` / `略図 · 道案内ではありません`,
  `Arrived` / `Look around` / `To go`; removed the em dash from the English copy. No emoji or unsupported symbols (⏱ ⌖ ░ ▓)
  — verified against the font width table for all three dictionaries.

### Tests

- New: `tests/heading.test.ts` (circular EMA · boundary-safe smoothing · 16-sector hysteresis 5° · relative 8-sector
  vocabulary ko/en/ja), `tests/sketch-heading.test.ts` (heading-up rotation · north-up · span auto · segment clipping ·
  ◎/◆ 13 px markers · 2 px dotted connector · rotating north arrow · off-screen target at the edge · dots fallback),
  `tests/dial.test.ts` (16-direction mask cache · anti-aliasing · arrow direction · distance text scale/glyphs ·
  arrived ◆ · 9,504 B), `tests/layout.test.ts` (measured widths · wrap/fit · detail ≤ 8 lines · list 5 rows · move column
  budgets · ko/en/ja glyph & forbidden-character checks · progress bar rules).
- Updated: `tests/plugin.test.ts`, `tests/follow.test.ts` (new move layout, heading recovery after 2 valid fixes, 30 s
  stale heading → north-up, image queue serialisation / throttle, rollback flags, SDK page validation on every page),
  `tests/diag.test.ts`, `tests/app-config.test.ts`, `tests/companion.test.ts`. **21 files / 215 tests.**
- Preview: 576×288 4-bit green PNGs from the real `buildSpec()` and pixel render output (dial / sketch) — list, detail,
  move-heading-up, move-north-up, message + contact sheet (kept outside the repository under `reports/preview-v030/`).

## [0.2.1] — 2026-12-27 (data `2026.12.27.2`) — phone diagnostic status page · move-screen follow

Private build on Even Hub (`com.cheumbu.toiletnav`, v0.2.0 stays in the project). The glasses screens are unchanged; the
phone WebView, which v0.2.0 left blank on purpose, now shows what each step is doing.

### Phone diagnostic status page (`src/diag.ts`, `src/phone-diag.ts`, `src/main.ts`)

- v0.2.0 cleared the phone WebView after the bridge connected (the glasses are drawn through the bridge), so the phone looked
  empty — “nothing is showing”. The phone now renders a **status page** instead of a blank body: Even Hub bridge, glasses
  startup page (`createStartUpPageContainer` result code), location, data (facility count · radius · region · layers · source),
  current glasses screen, and glasses events received — plus every error string verbatim, a **Retry** button (reloads the
  WebView) and **Copy diagnosis**.
- No coordinates are shown or logged on the phone page; it is on-device text only.
- Real bugs fixed while adding it:
  - the return code of `createStartUpPageContainer` (0 success / 1 invalid / 2 oversize / 3 outOfMemory) was ignored and
    `created` was set even on failure, so every later rebuild failed silently with a blank glasses page. The result is now
    checked, the call retried up to 3 times (400 ms apart) and a failure is reported on the phone page;
  - `bootG2()` had no `try/catch` around `plugin.start()` and event handlers were fired unawaited — an exception left a
    blank phone screen and no message. Both are caught and shown;
  - `rebuildPageContainer` / `textContainerUpgrade` returning `false` is recorded;
  - after “Location unavailable” the first arrival of a location fix (permission granted just after launch) now loads the list
    automatically instead of waiting for a tap;
  - empty `imageObject` is only sent when a sketch exists, matching the working Even Hub apps.
- `tests/diag.test.ts` (9) and the diagnostic parts of `tests/follow.test.ts` cover the step texts and error pass-through.

### Move-screen follow (`src/glasses/plugin.ts`)

- Redraw threshold **25 m → 8 m**, and the distance is now measured from the **last rendered location** — before, each 5–7 m
  GPS update was compared with the previous update, so walking at a normal pace never accumulated past the threshold and the
  move/list screen did not follow.
- A heading change of **≥ 15°** redraws the move/detail arrow even with little or no distance change (the sketch image is only
  regenerated when the rounded position or target actually changes; heading-only updates use `textContainerUpgrade`).
- Location events are processed one at a time with the newest pending fix coalesced; `updateImageRawData` is never sent
  concurrently (documented limit) — the latest sketch is sent after the current one finishes, and an identical sketch is skipped.
- Remaining distance, “Almost there / Arrived · look around” and the facility-id selection pin are unchanged; reloads after
  600 m keep the move screen (background list refresh).
- Foreground return: `visibilitychange → plugin.handleResume()` re-subscribes `startAppLocationUpdates` and asks for a fresh
  location (Even Hub Background & Lifecycle guidance). Private builds still do not survive a 5-minute phone lock — that is a
  Beta-mode behaviour.
- Tests: `tests/follow.test.ts` — 5 m steps accumulating to 8 m redraws, 15° heading turns, arrival while walking, 600 m
  reload keeping the move view, no list rebuild during walking, startup failure/retry diagnostics, resume re-subscription.

### Notes on screen keep-alive

- SDK 0.0.16 exposes no API to keep the glasses display awake or to change its timeout (checked `index.d.ts`: only device
  status, launch source, location, audio, IMU, page containers). Nothing was invented for it; the glasses display follows the
  host app and firmware.
- Even Hub docs (Private Testing / Beta Testing, 2026-10-09; Background & Lifecycle, 2026-11-28): private builds launch only
  from the phone app and **do not pass the 5-minute locked-phone test**; lock-screen survival and glasses-menu launch need a
  Beta build. Backgrounding may suspend the WebView and interrupt `startAppLocationUpdates`, hence `handleResume()`.

## [0.2.0] — 2026-12-27 (data `2026.12.27.2`) — pre-release audit fixes, not yet uploaded to Even Hub

Fixes from the 2026-12-27 pre-release audit (0–2 stages). Public repository and Pages are live; Even Hub upload is still pending.

### Data (`2026.12.27.2`; `data-2026.12.27.1` is kept immutable)

- **9 source records excluded for impossible coordinates** (source CSV typos, not a parser bug): `pub:seoul-metro:15` 청량리역,
  `pub:seoul-metro:38` 역삼역, `pub:jeju:PT0056` 제주 문화예술진흥원, plus 6 more found by the new gate
  (`pub:seoul-metro:143`, `pub:jeju:PT0073`, `pub:jeju:PT0218`, `pub:jeju:PT0286`, `pub:busan-dongnae:40`, `pub:busan-dongnae:84`).
  Not patched by guesswork. `kr` bbox is clean again (`33.11–38.59°N, 124.74–130.91°E`; before it reached 66.5°N).
- **New pipeline coordinate gate** (`src/toiletnav/coord_gate.py`): per-source-prefix coordinate box + `Asia/Seoul` timezone check,
  timezone-missing counter, region-bbox area cap (120 deg²; 38 legitimately large / overseas-territory regions allow-listed).
  Wired into `merge.py` (quarantine + `reports/coord_gate_<layer>.json`) and `scripts/verify_layer_separation.py`.
- **Seoul KOGL metadata confirmed** from the original pages (2026-12-27): theme 100106 year 2014 (registered 2014-07-09,
  department 시민건강국 보건의료정책과), OA-22586 year 2025 (공개일자 2025-04-03, 제공부서 시민건강국 감염병관리과).
  `attribution.seoul_kogl` + `seoul_kogl_sources` in `public-seoul/manifest.json`; all placeholders removed.
- Counts: **odbl 533,304 facilities · 446 packs · 212 regions · 13.38 MB gzip**; **public-seoul 4,579 · 5 packs · 0.16 MB**;
  roads/kr unchanged (283,713 ways · 87 bundles · 3.36 MB). Korea display set **11,095** (6,574 + 4,579 − 58).

### Docs & site (0-stage public corrections)

- **Privacy policy rewritten to match the code** (`site/privacy.html`, `PRIVACY.md`): removed `localStorage`, manual region
  picker and “draft”; states that exact coordinates stay on the device while the data host receives IP + region pack path;
  lists only the two origins actually used (GitHub Pages, jsDelivr); notes the G2 build does not call a map tile provider;
  children section; effective date.
- **Measured numbers everywhere:** opening hours 4.63% worldwide (ODbL) · 20.0% Korean ODbL · 94.0% Seoul · 50.2% Korea
  display set; nameless 93.6%; removed the phone-map / “start screen attribution” claims, placeholder text, stale CHANGELOG
  and DEPLOYMENT lines.
- `LICENSE` is now plain MIT text (GitHub can detect it); the data-license note lives in `LICENSE-DATA.md` and README.
- Added `.github/ISSUE_TEMPLATE/data-correction.yml` (matches what `SECURITY.md` promises).
- `site/attribution.html`, `ATTRIBUTION.md` and layer files describe where attribution really appears (glasses detail credit lines).

### App (G2 build v0.2.0)

- **G2 / web entry split:** the G2 package (`npm run build`) no longer bundles MapLibre (~1.04 MB) and its manifest no longer
  requests `tiles.openfreemap.org`. The web companion (`npm run build:web`) keeps the phone map for a later phase.
- **Bridge init retry:** no 1.2 s one-shot timeout — the G2 entry waits for the Even Hub bridge with retries and shows a
  retryable error screen instead of booting the companion or leaving the glasses blank.
- **Double-tap exits everywhere:** list, detail, move, loading and error screens call `shutDownPageContainer(1)` on double-tap.
- **Selected toilet pinned by facility id** (not list index) while walking — detail/move no longer switch to another toilet.
- **Credit on the glasses:** detail screen shows `© OpenStreetMap contributors (ODbL)` and, for Seoul-layer facilities,
  `서울: 공공누리 제1유형` (wrapped to the 13-CJK / 26-latin units line budget, 999 UTF-8 bytes).
- **Honest wording:** wheelchair `limited` → “limited use”; fee unknown → “Fee unknown”; `access=customers` → customer-only
  and `private`/`no` excluded; hours shown as “hours-based open/closed”; no auto long-distance fallback within 1.5 km
  (“No toilets nearby”, expand only on user action); GPS accuracy considered in distance/arrival hint; direction arrow basis
  (heading vs north-up) stated on screen with heading freshness check; heading-less devices show absolute bearing labelled as such.
- **Korea-first beta:** no default Busan Station — when location is unavailable the app shows “Location unavailable”;
  outside Korea (or not reliably Korean) it says the region is not supported yet. Global data is kept for later.
- **UI fixes:** detail status text wraps instead of being cut at 26 units; hints are rendered (`hintDetail`, `hintMove`);
  move screen single-tap goes back as the hint says.
- **Network & cache:** per-host timeout 4 s, total 15 s; cache-first for hashed packs and tagged manifests; identical requests
  coalesced; AbortController + request generation so late responses cannot overwrite a newer view; pack SHA-256 checked against
  the manifest when the file name carries the hash; gzip fallback (pure-JS inflate) when `DecompressionStream` is missing;
  the glasses plugin reloads packs when the location leaves the loaded area.
- `app.json`: version 0.2.0, `min_app_version` lowered to the SDK 0.0.16 floor **2.2.10**, `supported_languages` reduced to
  the three complete languages (`en`, `ko`, `ja`), network whitelist reduced to GitHub Pages + jsDelivr, English store
  description added; app name (9 chars, no “Even”) unchanged.
- Tests: companion tests, buildSpec contract tests (UTF-8 bytes, list ≤ 20 items, 288×144 image), plugin tests for exit / id
  pinning / wording, coordinate gate, cache/network; secret audit 0 hits.

## [0.1.0] — 2026-12-27 (pre-release)

First public staging tree: split data layers (ODbL / Seoul KOGL), Korean road packs, Even Hub app (glasses plugin + phone
companion with MapLibre GL JS + OpenFreeMap), Pages site, CI. Data tag `data-2026.12.27.1` (odbl 533,313 · public-seoul
4,579 · roads/kr 283,713 ways). Known audit findings fixed in 0.2.0 above.
