/**
 * G2 안경 표시 계층(Even Hub Plugin) — "폰이 계산·안경은 표시". v0.3.0 B안 → v0.5.1 제스처 계약 v1.
 *
 * 화면 흐름: 목록(가까운 순 5줄) → 상세(카드·본문·출처) → 이동(큰 픽셀 화살표 다이얼 + heading-up 약도) → `도착 · 주변 확인`
 *  - **제스처 계약 v1(v0.5.1, Interaction Contract)**:
 *    · 탭 = 그 화면의 핵심 정방향 행동 1개(목록 열기 · 상세 이동 시작 · 이동 직선=키 안내/경로 탐색 · 경로 탐색=재탐색 · 메시지 재시도·확장).
 *    · 더블탭 = 한 단계 뒤로(상세→목록 · 이동→상세, 요청 중이면 요청 취소 후 상세). **루트(목록·로딩·메시지)에서만** shutDownPageContainer(1) 종료 확인.
 *    · 탭 후 길게 = OS 컨텍스트 메뉴(menuObject) — 화면별 보조 액션. 모든 create/rebuild payload에 강제 포함.
 *    · 단독 롱프레스(9·10)는 기록만. FOREGROUND_EXIT(5)를 종료·초기화로 쓰지 않는다(종료 대화상자 취소 표시로만).
 *  - 선택한 시설은 인덱스가 아니라 **시설 id** 로 고정 — 걸어가며 순서가 바뀌어도 대상이 바뀌지 않는다.
 *  - v0.5.0 글로벌: 어느 좌표에서든 글로벌 공간 인덱스(0.25° 셀 → 팩)로 주변 실제 팩을 찾는다.
 *    한국은 서울 레이어·간선 roads 약도·ORS/TMAP, 해외는 ODbL 만 + 점 약도 fallback + ORS 도보 경로.
 *  - 위치 없음 → 기본 지역 대체 없이 "위치를 찾을 수 없음" 안내(탭: 재시도).
 *  - 반경 1.5km 안에 없으면 "주변에 없음" 안내 — 장거리 자동 추천 없음(탭해야 5km 로 확장).
 *  - 출처 표시: 상세 화면에 `© OpenStreetMap contributors (ODbL)` + (서울이면) `서울: 공공누리 제1유형`.
 *  - 위치는 브리지(getAppLocation/startAppLocationUpdates)에서 받아 메모리에서만 쓴다(저장 0).
 *
 * v0.3.0 B안 핵심:
 *  - 이동 화면 컨테이너 8개: dial 이미지(132×144) · dirWord/dirState/dirBasis(tc4/3/2) · sketch 이미지(288×144, heading-up) ·
 *    bodyName(tc3) · bodyInfo(tc2) · hintMove(tc1). isEventCapture 는 dirState 하나, 전부 zOrderIndex 명시.
 *  - heading 원형 EMA(α=0.3)·화살표 히스테리시스 5°·약도 최소 회전 15°·이미지 최소 갱신 간격 1초·heading 복구 연속 2회.
 *    화살표·약도·방향 문구는 같은 heading 스냅샷을 쓴다. heading 이 없거나 만료(>30초)면 north-up + 절대 8방위.
 *  - 갱신 분리: 전체 rebuildPageContainer 는 화면 전환·목록 변경 때만. 이동 중엔 바뀐 텍스트만 textContainerUpgrade,
 *    화살표 단계가 바뀌면 dial 이미지, 8m 이동/15° 회전이면 sketch 이미지. 이미지 전송은 한 번에 1건, 대기는 최신 1개만.
 *  - 롤백용 기능 플래그: largeArrow · headingUp · measuredTextLayout (기본 true).
 */
import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk'
import {
  ACTION_LOCK_MS,
  COMPASS_ENGINE_MIN_INTERVAL_MS,
  COMPASS_MAX_AUTO_RETRIES,
  COMPASS_PROMPT_STORAGE_KEY,
  DATA_TAG,
  DEFAULT_FEATURE_FLAGS,
  DIAL_HEIGHT,
  DIAL_IMAGE_BYTES,
  DIAL_WIDTH,
  DOUBLE_TAP_GUARD_MS,
  EST_STALE_MS,
  EXIT_DIALOG_WATCHDOG_MS,
  EXIT_REQUEST_TIMEOUT_MS,
  EXIT_SAFETY_WATCHDOG_MS,
  EXPANDED_SEARCH_RADIUS_M,
  HEADING_RECOVER_FIXES,
  HEADING_REDRAW_DEG,
  IMAGE_MIN_INTERVAL_MS,
  INPUT_QUEUE_TTL_MS,
  LAST_FIX_MAX_AGE_MS,
  LAST_FIX_STALE_MS,
  LIST_LARGE_MOVE_M,
  LIST_MAX_SUPPRESS_MS,
  LIST_REDRAW_DEFAULT_ACC_M,
  LIST_REDRAW_MAX_M,
  LIST_REDRAW_MIN_INTERVAL_MS,
  LIST_REDRAW_MIN_M,
  LIST_SORT_HOLD_AFTER_TAP_MS,
  LIST_SORT_HYSTERESIS_M,
  LEGACY_RENDER_SKETCH_MAX_WAIT_MS,
  LEGACY_RENDER_SKETCH_MIN_MS,
  LEGACY_RENDER_SKETCH_MOVE_M,
  LEGACY_LOC_PUSH_DEGRADED_GAP_MS,
  LOADING_ART_HEIGHT,
  LOADING_ART_WIDTH,
  LOADING_ART_Y,
  LOADING_DOTS_INTERVAL_MS,
  LOCATION_DISTANCE_FILTER_M,
  LOCATION_FIRST_REQUEST_MS,
  LOCATION_RETRY_INTERVAL_MS,
  LOCATION_RETRY_MAX_ATTEMPTS,
  LOCATION_RETRY_REQUEST_MS,
  LOCATION_RETRY_TOTAL_MS,
  LOCATION_UPDATE_INTERVAL_MS,
  LOC_CHECKING_MS,
  LOC_DELAY_MS,
  LOC_POLL_INTERVAL_MS,
  LOC_PUSH_DEGRADED_GAP_MS,
  MAP_POLICY,
  MAP_PREPARE_TEXT_AFTER_MS,
  MAP_PREPARE_LIMIT_MS,
  MOVE_LIVE_BUCKET_FAR_M,
  MOVE_LIVE_BUCKET_NEAR_M,
  MOVE_LIVE_NEAR_THRESHOLD_M,
  MOVE_LOCATION_POLL_MS,
  MOVE_LOCATION_POLL_TIMEOUT_MS,
  MOVE_LOCATION_STALE_MS,
  MOVE_REDRAW_DISTANCE_M,
  NEARBY_SEARCH_RADIUS_M,
  NO_NEARBY_RESEARCH_INTERVAL_MS,
  NO_NEARBY_RESEARCH_MOVE_M,
  RENDER_BACKOFF_MAX_RETRIES,
  RENDER_BACKOFF_MS,
  RENDER_DIAL_MIN_MS,
  RENDER_FAST_MIN_MS,
  RENDER_RECOVERY_BUDGET_MS,
  RENDER_RETRY_DELAY_MS,
  RENDER_RETRY_LEGACY_BUDGET_MS,
  RENDER_RETRY_LEGACY_DELAY_MS,
  RENDER_RETRY_LEGACY_MAX_RETRIES,
  RENDER_SKETCH_MIN_MS,
  RENDER_SKETCH_MOVE_M,
  RENDER_WATCHDOG_TIMEOUT_MS,
  ROAD_FAILURE_TTL_MS,
  ROUTE_CAMERA_ANCHOR_CENTER_RATIO,
  ROUTE_NOTICE_MS,
  ROUTE_V2_DAILY_AUTO_CAP,
  ROUTE_V2_DAILY_CAP,
  BLE_CONGESTION_HOLD_MS,
  BLE_CONGESTION_SEND_MS,
  SKETCH_ADAPTIVE_DEPART_MOVE_M,
  SKETCH_ADAPTIVE_DEPART_MPS,
  SKETCH_ADAPTIVE_STOP_MPS,
  SKETCH_HEIGHT,
  SKETCH_IMAGE_BYTES,
  SKETCH_MIN_ROTATE_DEG,
  SKETCH_WIDTH,
  STALE_PROBE_TIMEOUT_MS,
  STALE_RETRY_INTERVAL_MS,
  STALE_RETRY_REQUEST_MS,
  URGENT_SKETCH_MIN_MS,
  URGENT_SKETCH_TURN_DEG,
  V131_RENDER_SKETCH_MOVE_M,
  VOICE_TURN_SOON_MAX_M,
  VOICE_TURN_SOON_MIN_M,
  type FeatureFlags,
} from '../config.ts'
import { createPluginDiag, createRenderHealthDiag, errorText, osEventLabel, type PluginDiag, type RenderHealthDiag } from '../diag.ts'
import { diagText } from '../diag-i18n.ts'
import type { DisplayFacility } from '../core/dedupe.ts'
import { arrivalState, bearingDeg, formatDistance, haversineM, headingIsFresh, ListDistanceQuantizer, smoothHeading } from '../core/geo.ts'
import { sortByDistance, type NearbyFacility } from '../core/pack.ts'
import { buildRouteSketchModel, buildSketchModel, detailCoverageCovers, routeSketchAnchorSpan, routeSketchSpanForDistance, sketchSpanForDistance, type RoadLine, type SketchDetailSource, type SketchModel } from '../core/roads.ts'
import { StableZoomController } from '../core/navigation/stable-zoom.ts'
import { RoutingManager } from '../core/routing/manager.ts'
import { AutoRerouteGuard } from '../core/routing/auto-reroute.ts'
import {
  BannerDistanceQuantizer,
  RejoinArrowHysteresis,
  computeLocalDetourHint,
  computeRejoinHint,
} from '../core/routing/rejoin.ts'
import { rankQuickSwitchCandidates, type QuickSwitchCandidate } from '../core/navigation/quick-switch.ts'
import { isAbsoluteCompassSupported, shouldShowCompassPrompt } from './compass-prompt.ts'
import { freshnessStatusText, freshnessLevel, freshnessThresholds } from './freshness.ts'
import { speedProfileOf, suppressSketchForTurn, SpeedProfileTracker, SpeedSampler } from '../core/navigation/speed-profile.ts'
import type { SpeedProfileId, TtcStage } from '../core/navigation/speed-profile.ts'
import { RouteCameraAnchor, routeCameraAnchorRatioForStage } from '../core/navigation/route-camera-anchor.ts'
import { VoiceHapticController, type VoiceHapticEvent } from './voice-haptic.ts'
import { redactSecrets } from '../core/routing/redact.ts'
import { RoutingSettingsStore } from '../core/routing/settings.ts'
import { RouteTracker, type TrackerState } from '../core/routing/tracker.ts'
import type { ManeuverType, ProviderId, RouteResult } from '../core/routing/types.ts'
import { LocationEstimator, type Estimate } from '../core/location/estimator.ts'
import { LocationInputManager, type FixReason } from '../core/location/source.ts'
import { NavigationEngine, type LocationHealth, type NavigationSnapshot } from '../core/navigation/engine.ts'
import { HeadingEngine } from '../core/heading/engine.ts'
import { CompassFusion, type CompassFusionResult } from '../core/heading/compass-fusion.ts'
import type { HeadingMode } from '../core/heading/types.ts'
import type { CompassSample, CompassSensorState, CompassSensorStats } from '../companion/compass-sensor.ts'
import {
  RenderScheduler,
  type RenderTierIntervals,
  type RoadCoverage,
  type SketchAnchor,
  type SketchStabilityFlags,
} from './render-scheduler.ts'
import { SUPPORTED_LANGUAGES, glassesLanguage, resolveLanguage, t, type MessageKey } from '../i18n/index.ts'
import { isKorea } from '../data/loader.ts'
import type { DetailLoadResult, DetailTileCoverage } from '../data/ofm-detail.ts'
import { dialModelKey, dialRawBytes, renderDialGray4, type DialModel } from './dial.ts'
import {
  EXIT_CONFIRM_MODE,
  eventTypeOf,
  gestureKindOf,
  validateMenuItems,
  type GestureKind,
} from './gesture-contract.ts'
import {
  contextMenuFor,
  menuPayload,
  type ToiletMenuAction,
  type ToiletMenuItem,
  type ToiletMenuState,
} from './gesture-menu.ts'
import { loadingArtRawBytes, renderLoadingArtGray4 } from './loading-art.ts'
import { fitLinePx, textWidthPx, wrapTextPx } from './metrics.ts'
import {
  attributionKey,
  buildRouteMoveTexts,
  routeNoticeText,
  straightBadgeStateLines,
  straightFallbackStateLines,
  straightRequestingStateLines,
  type RouteNoticeKind,
} from './route-view.ts'
import { labelFallbackStats, renderSketchGray4, setLabelPolicy } from './sketch.ts'
import { effectiveFlowDepthRendererKind, isBlankPixels, renderFlowDepthFrame, renderMinimalFrame, type FlowDepthFrame } from './flow-depth.ts'
import {
  FlowDepthModeMachine,
  alleyDensityPer100m,
  flowDepthRendererKind,
  resolveFlowDepthMode,
  type FlowDepthFlagSubset,
  type FlowDepthMode,
} from '../core/navigation/flow-depth-mode.ts'
import { directionCardKey, directionCardRawBytes } from './direction-view.ts'
import { resolveMoveInteraction, type MoveInteractionModel, type MoveViewMode } from './move-interaction.ts'
import { guardText } from './text-guard.ts'
import {
  LIST_MAX_ROWS,
  LIST_STALE_STATUS_Y,
  LIST_Y,
  LOADING_DOTS_FRAMES,
  LOADING_DOTS_Y,
  LOADING_HINT_Y,
  LOADING_LINE_H,
  LOADING_NOTICE1_Y,
  LOADING_NOTICE2_Y,
  LOADING_TITLE_Y,
  SCREEN_WIDTH,
  buildAdaptiveMoveUi,
  buildDetailView,
  buildLastLocationBadge,
  buildLastLocationStatus,
  buildListRows,
  buildListView,
  buildLoadingView,
  buildMessageView,
  buildMoveBody,
  buildMoveFooter,
  buildMoveHeader,
  buildMoveHeaderLegacy,
  isExcludedAccess,
  mapLegendText,
  type ViewOpts,
} from './view.ts'
import {
  LOCATION_GUIDE_CARDS,
  classifyLocationError,
  isLastFixUsable,
  startRetryExhausted,
  type LocationGuideCardState,
  type LocationGuideState,
  type MessageAction,
} from './location-guide.ts'

export interface AppLocationLike {
  latitude: number
  longitude: number
  accuracy?: number
  heading?: number
  /** v0.8.1 — 속도(m/s). 이동 근거 판단에 쓴다(없으면 헤딩 엔진이 위치 이동으로 판단) */
  speed?: number
  timestamp?: number | string
}

export interface GlassesBridgeLike {
  createStartUpPageContainer(container: unknown): Promise<unknown>
  rebuildPageContainer(container: unknown): Promise<boolean>
  textContainerUpgrade(container: unknown): Promise<boolean>
  updateImageRawData?(data: unknown): Promise<unknown>
  onEvenHubEvent(callback: (event: any) => void): () => void
  shutDownPageContainer?(exitMode?: number): Promise<boolean>
  getAppLocation?(options?: unknown): Promise<AppLocationLike | null>
  startAppLocationUpdates?(options?: unknown): Promise<boolean>
  stopAppLocationUpdates?(): Promise<boolean>
  onAppLocationChanged?(cb: (loc: AppLocationLike) => void): () => void
  /** v0.4.0 BYOK — Even Hub host-backed localStorage */
  setLocalStorage?(key: string, value: string): Promise<boolean>
  getLocalStorage?(key: string): Promise<string>
}

export interface LoadedFacilities {
  facilities: DisplayFacility[]
  region: string | null
  /** v0.5.0 — 주변에서 고른 팩들의 지역 코드(국경이면 여러 나라) */
  regions?: string[]
  /** 진단 표시용(선택) — 로더 결과를 그대로 전달할 수 있다 */
  layersLoaded?: string[]
  sourcesUsed?: string[]
  errors?: string[]
}

export interface ToiletPluginDeps {
  bridge: GlassesBridgeLike
  /** 주변 시설(레이어 로더 결과 — 표시 묶음 포함). radiusM 반경 기준. */
  loadFacilities: (lat: number, lon: number, radiusM?: number) => Promise<LoadedFacilities>
  /** 약도 도로선(현재 위치 주변). null/실패 → 점 약도 fallback. v0.5.2: spanM·signal(취소) 선택 인자 */
  loadRoadLines?: (
    lat: number,
    lon: number,
    opts?: { spanM?: number; signal?: AbortSignal },
  ) => Promise<RoadLine[] | null>
  /** v0.9.1 — z14 상세 레이어(건물·골목·공원·라벨). 없거나 실패 → 기존 간선 약도만(무중단 폴백).
   *  v0.9.2 — 반환 계약: ready/partial/empty/failed/disabled (D-03·DX-02·DZ-34) */
  loadDetail?: (
    lat: number,
    lon: number,
    opts?: { spanM?: number; signal?: AbortSignal },
  ) => Promise<DetailLoadResult>
  /** v0.9.2 — 자동 도로(자동 받기) ON/OFF 최신값 — OFF 면 상세를 아예 요청하지 않는다(DZ-33·DX-03). 없으면 ON */
  detailAutoLive?: () => boolean
  /** v0.9.2 — 진단용 상세 캐시 지표(폰/스냅샷 노출 — GM-21·GX-01) */
  detailStats?: () => { memoEntries: number; memoBytes: number; cacheBytes: number; memoMaxBytes: number; cacheMaxBytes: number; retryKeys?: number }
  lang?: string
  now?: () => Date
  imperial?: boolean
  unlockDelayMs?: number
  /** 기본 검색 반경(m) — 이 안에 없으면 자동 확장하지 않는다 */
  radiusM?: number
  /** 사용자가 눌러 확장할 때의 반경(m) */
  expandedRadiusM?: number
  /** 다시 그리는 최소 이동 거리(m) — v0.3.0 기본 8m(마지막으로 그린 위치 기준으로 누적) */
  redrawDistanceM?: number
  /** 이동·상세 화면에서 smoothed heading 이 이만큼(도) 바뀌면 거리 변화가 작아도 다시 그린다 — 기본 15° */
  headingRedrawDeg?: number
  /** 이만큼 이동하면 현재 팩 범위를 벗어난 것으로 보고 다시 받는다(m) — 600m */
  reloadDistanceM?: number
  /** 시작 화면(createStartUpPageContainer) 실패 시 총 시도 횟수(기본 3)와 간격(기본 400ms) */
  createRetryCount?: number
  createRetryDelayMs?: number
  /** 폰 진단 화면으로 상태 변화를 알린다(v0.2.1) */
  onDiag?: (diag: PluginDiag) => void
  /** 테스트용: 초기 위치 주입 */
  initialLocation?: AppLocationLike | null
  /** 같은 이미지 컨테이너 최소 갱신 간격(ms) — 기본 1000 */
  imageMinIntervalMs?: number
  /** 롤백용 기능 플래그(기본 모두 true) */
  flags?: Partial<FeatureFlags>
  /** v0.4.0 BYOK 도보 경로 — 폰 설정 화면과 공유하는 설정 저장소(없으면 메모리 전용) */
  routingSettings?: RoutingSettingsStore
  /** v0.4.0 BYOK 도보 경로 — 라우팅 관리자(없으면 설정 저장소로 기본 관리자 생성) */
  routingManager?: RoutingManager
  /** v0.5.3 — 로딩 점 3개 순환 간격(ms). 0 이하면 순환하지 않고 첫 프레임만 보인다 */
  loadingDotsIntervalMs?: number
  /** v0.5.4 UX-07 — `주변에 없음` 자동 재검색 이동 기준(m) 기본 100 */
  noNearbyResearchM?: number
  /** v0.5.4 UX-07 — `주변에 없음` 자동 재검색 간격(ms) 기본 15,000 */
  noNearbyResearchMs?: number
  /** v0.5.4 — rebuild/textContainerUpgrade 실패 후 재시도 지연(ms) 기본 300 */
  renderRetryDelayMs?: number
  /** v0.5.4 — 재탐색 거절·안내 표시 시간(ms) 기본 5,000 */
  routeNoticeMs?: number
  /** v0.6.5 — 이동 화면 백업 위치 폴링 주기(ms) 기본 2,000 · 0 이하면 폴링하지 않는다 */
  moveLocationPollMs?: number
  /** v0.6.5 — 이 시간(ms) 이상 새 위치 푸시가 없을 때만 백업 폴링이 getAppLocation 을 호출한다. 기본 2,000 */
  moveLocationStaleMs?: number
  /** v0.7.0 — 렌더 티어 간격 덮어쓰기(테스트용). 없으면 Fast 600 · Dial 1500 · Sketch 5000ms */
  renderTiers?: Partial<RenderTierIntervals>
  /** v0.7.1 F-16 — 로딩 화면의 `오프라인 도로 팩` 안내를 보일지(첫 실행·팩 미설치·해외일 때만 true). 없으면 true */
  showLoadingNotice?: () => boolean | Promise<boolean>
  /** v0.9.4 — 테스트용: 단독 실행 안내 재시도 타이밍 덮어쓰기(기본 config LOCATION_* 상수) */
  locationGuide?: { firstRequestMs?: number; retryIntervalMs?: number; retryRequestMs?: number; retryTotalMs?: number; maxAttempts?: number }
  /** v0.9.4 — 테스트용: 절충안(마지막 위치 기준) 정책 덮어쓰기(기본 config LAST_FIX_* · STALE_* 상수) */
  lastFixPolicy?: { staleMs?: number; maxAgeMs?: number; retryIntervalMs?: number; retryRequestMs?: number; probeTimeoutMs?: number }
  /** v1.0.0(#6) — 이 기기가 Android `deviceorientationabsolute` 지원 기기인가(없으면 전역 탐지) */
  compassSupport?: () => boolean
  /** v1.0.0(#6) — 나침반 안내 카드에서 사용자가 동의했을 때 호출(센서 시작은 main 이 맡는다) */
  onCompassConsent?: () => void
  /** v1.0.0(#13) — 진동·TTS 기능 탐지 환경 덮어쓰기(테스트용) */
  voiceHapticEnv?: Record<string, unknown> | null
  /** v1.2.0 — 폰 설정 `입체 지도(2.5D)` 토글 조회(없으면 ON) */
  flowDepthEnabled?: () => boolean
  /**
   * v1.1.0(pocketModeV1) — 안경 안내 활성 상태(이동 화면 · 도착 전)가 바뀔 때 알린다.
   * main.ts 의 포켓 세션이 이 값으로 자동 진입·종료·Wake Lock 획득/해제를 결정한다.
   */
  onNavigationActivity?: (active: boolean) => void
}

export type PluginView = 'loading' | 'list' | 'detail' | 'move' | 'message'
export type PluginEventResult =
  | 'ignored'
  | 'locked'
  | 'opened'
  | 'moved'
  | 'back'
  | 'exited'
  | 'retried'
  | 'updated'
  | 'rendered'
  | 'expanded'
  | 'routed'
  | 'route_failed'
  | 'cancelled'
  | 'switched'

export interface TextSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  content: string
  capture?: boolean
  /** 글자 밝기 0..4 (생략 = 기기 기본 4) */
  textColor?: number
  borderWidth?: number
  borderColor?: number
  borderRadius?: number
  paddingLength?: number
  zOrderIndex?: number
}

export interface ListSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  items: string[]
  borderWidth?: number
  borderColor?: number
  borderRadius?: number
  paddingLength?: number
  zOrderIndex?: number
}

export interface ImageSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  zOrderIndex?: number
}

export interface MenuEntrySpec {
  id: number
  name: string
}

export interface PageSpec {
  kind: 'list' | 'text' | 'detail' | 'move' | 'message' | 'loading'
  texts: TextSpec[]
  list?: ListSpec
  images?: ImageSpec[]
  /** v0.5.1 — OS 컨텍스트 메뉴(menuObject). buildSpec 이 항상 채운다 */
  menu?: MenuEntrySpec[]
  /** v0.5.4 — 이 화면을 빌드한 pageEpoch(화면 세대) — OS 메뉴 세대 검사에 쓴다 */
  pageEpoch?: number
  /** v0.5.4 — 목록 화면을 그린 시점의 entries 스냅샷(displayedEntries) — 탭 인덱스와 화면을 일치시킨다 */
  listEntries?: Array<NearbyFacility<DisplayFacility>>
}

/** 컨테이너 ID — 페이지 안에서만 유일하면 된다 */
/** v0.7.1 F-09 — 다이얼 큰 숫자 아래 라벨 컨테이너(y=117..144) — 다이얼 이미지(132×144)의 숫자 바로 아래·시설 이름 바로 위 */
export const MOVE_DIAL_LABEL_Y = 117

// --------------------------------------------------------------------------- v1.3.2(P0-1 fixedDialLayout) — 다이얼 라벨 폭 고정
/** 다이얼 라벨로 쓰이는 5개 국어 문구 키(도착 '' 포함) */
export const DIAL_LABEL_TEXT_KEYS = ['dialLabelTurn', 'dialHere', 'dialLabelDest'] as const

/**
 * v1.3.2 — 다이얼 라벨 컨테이너의 고정 x/w.
 *  5개 국어(ko/en/ja/zh-Hans/zh-Hant) 라벨 문구의 최대 실측 폭(textWidthPx)을 기준으로 한 번만 정하고,
 *  문구가 '회전까지' ↔ '여기서' ↔ '' 로 바뀌어도 x/w 가 그대로라 layoutSignature 가 바뀌지 않는다(rebuildPageContainer 0회).
 *  폭은 DIAL_WIDTH 를 넘지 않고, 실측 최대 폭 + 8px 여유 ≥ 어느 문구의 폭 → 어떤 국어도 잘리지 않는다.
 */
export function fixedDialLabelGeometry(): { x: number; w: number } {
  let maxW = 0
  for (const lang of SUPPORTED_LANGUAGES) {
    for (const key of DIAL_LABEL_TEXT_KEYS) {
      const s = t(lang, key)
      if (typeof s === 'string' && s.length > 0) maxW = Math.max(maxW, textWidthPx(s))
    }
  }
  const w = Math.min(DIAL_WIDTH, maxW + 8)
  const x = Math.max(0, Math.min(DIAL_WIDTH - w, Math.floor((DIAL_WIDTH - Math.min(DIAL_WIDTH, maxW)) / 2)))
  return { x, w }
}

export const CID = {
  // 목록
  listHeader: 1, listSep: 2, list: 3, listHint: 4,
  // v0.9.4 — 절충안 `마지막 위치 기준` 목록: 헤더 배지(5) · 하단 상태 줄(6, 탭=다시 시도)
  listBadge: 5, listStale: 6,
  // 로딩 (v0.5.3 1안) — 가운데 정렬 텍스트 5개 + 핀 아트 이미지 1개. loadingHint=4 는 제스처 계약(힌트 id) 유지
  loadingTitle: 1, loadingDots: 2, loadingHint: 4, loadingNotice1: 5, loadingNotice2: 6, loadingArt: 7,
  // 메시지
  msgCard: 1, msgHint: 2,
  // 상세
  detailCard: 1, detailBody: 2, detailSep: 3, detailCredit: 4, detailHint: 5,
  // 이동 (B안) — zOrderIndex 도 이 순서(0..8). v0.5.4: dirDist(9) 추가 — 방향/거리 2줄 분리 · v0.7.1: dialLabel(10) 다이얼 숫자 라벨
  dial: 1, dirWord: 2, dirDist: 9, dirState: 3, dirBasis: 4, sketch: 5, bodyName: 6, bodyInfo: 7, hintMove: 8, dialLabel: 10,
  // 이동 (v0.2.1 호환: largeArrow=false)
  moveTop: 1, sketchLegacy: 2, moveBottom: 3,
} as const

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 두 방위(도) 사이의 최소 각도(0~180) — 어느 쪽이 null 이면 0(변화 없음 취급) */
export function headingDeltaDeg(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return 0
  const d = Math.abs((((b - a) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

/** 표시 중인 heading 기준이 바뀌었는가 — north↔heading 전환도 변화로 본다 */
export function headingDisplayChanged(
  prev: number | null | undefined,
  next: number | null | undefined,
  thresholdDeg: number,
): boolean {
  const p = prev != null && Number.isFinite(prev) ? prev : null
  const n = next != null && Number.isFinite(next) ? next : null
  if (p == null && n == null) return false
  if (p == null || n == null) return true
  return headingDeltaDeg(p, n) >= thresholdDeg
}

/**
 * v0.6.5 — 이동 화면 실시간 거리 버킷: 100m 미만은 2m, 100m 이상은 5m 단위로 묶는다.
 * 화면의 거리 표기(formatDistance, 1m 반올림)가 걷는 대로 줄어들도록 렌더 기준만 낮추는 값이다(API 호출 0회).
 */
export function liveDistanceBucket(meters: number): number {
  if (!Number.isFinite(meters)) return 0
  const m = Math.max(0, meters)
  return m < MOVE_LIVE_NEAR_THRESHOLD_M
    ? Math.round(m / MOVE_LIVE_BUCKET_NEAR_M)
    : Math.round(m / MOVE_LIVE_BUCKET_FAR_M)
}

/** 시작 화면 생성 결과 코드 설명(진단 화면용) */
export function describeStartupResult(code: number | null): string {
  switch (code) {
    case 0:
      return '성공(0)'
    case 1:
      return 'invalid(1) — 컨테이너 구성이 잘못됨'
    case 2:
      return 'oversize(2) — 화면 크기 초과'
    case 3:
      return 'outOfMemory(3) — 안경 메모리 부족'
    default:
      return code == null ? '응답 없음' : `알 수 없는 코드(${code})`
  }
}

/** 안경 화면 요약(폰 진단용) — 그려진 페이지의 첫 줄/행 수 */
export function summarizeSpec(spec: PageSpec): string {
  if (spec.kind === 'list' && spec.list) return `${spec.list.items.length}줄`
  if (spec.kind === 'move') {
    const word = spec.texts.find((x) => x.name === 'dirWord')?.content ?? ''
    const name = spec.texts.find((x) => x.name === 'bodyName')?.content ?? ''
    const s = name ? `${word} · ${name}` : word || (spec.texts[0]?.content ?? '')
    const line = s.split('\n')[0] ?? ''
    return line.length > 60 ? `${line.slice(0, 59)}…` : line
  }
  const first = spec.texts[0]?.content ?? ''
  const line = first.split('\n')[0] ?? ''
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

/**
 * 페이지 → SDK 호출 본문 — 이미지가 있을 때만 imageObject 를 넣는다.
 * v0.5.1 — menuObject 는 항상 포함한다(rebuild payload에서 생략하면 OS 컨텍스트 메뉴가 통째로 사라진다).
 */
export function toPagePayload(page: ReturnType<typeof toSdkPage>) {
  const base = {
    containerTotalNum: page.containerTotalNum,
    textObject: page.textObject,
    listObject: page.listObject,
    menuObject: page.menuObject,
  }
  return page.imageObject.length > 0 ? { ...base, imageObject: page.imageObject } : base
}

export function resolveListEventIndex(rawIndex: unknown, rowCount: number): number | null {
  if (rowCount <= 0) return null
  if (rawIndex === undefined || rawIndex === null) return 0
  if (typeof rawIndex !== 'number' || !Number.isInteger(rawIndex)) return null
  if (rawIndex < 0 || rawIndex >= rowCount) return null
  return rawIndex
}

/**
 * PageSpec → SDK 컨테이너. 모든 컨테이너에 zOrderIndex 를 명시한다(겹침 없음 — 값만 유일하게, 목록 → 텍스트 → 이미지 순).
 * textColor 는 정의된 컨테이너에만 넣는다(생략 = 기기 기본 4).
 */
export function toSdkPage(spec: PageSpec) {
  let z = 0
  const listObject = spec.list
    ? [
        new ListContainerProperty({
          xPosition: spec.list.x,
          yPosition: spec.list.y,
          width: spec.list.w,
          height: spec.list.h,
          containerID: spec.list.id,
          containerName: spec.list.name,
          isEventCapture: 1,
          zOrderIndex: spec.list.zOrderIndex ?? z++,
          ...(spec.list.borderWidth != null ? { borderWidth: spec.list.borderWidth } : {}),
          ...(spec.list.borderColor != null ? { borderColor: spec.list.borderColor } : {}),
          ...(spec.list.borderRadius != null ? { borderRadius: spec.list.borderRadius } : {}),
          ...(spec.list.paddingLength != null ? { paddingLength: spec.list.paddingLength } : {}),
          itemContainer: new ListItemContainerProperty({
            itemCount: spec.list.items.length,
            itemName: spec.list.items,
            isItemSelectBorderEn: 1,
          }),
        }),
      ]
    : []
  const textObject = spec.texts.map(
    (tx) =>
      new TextContainerProperty({
        xPosition: tx.x,
        yPosition: tx.y,
        width: tx.w,
        height: tx.h,
        containerID: tx.id,
        containerName: tx.name,
        isEventCapture: tx.capture ? 1 : 0,
        zOrderIndex: tx.zOrderIndex ?? z++,
        content: tx.content,
        ...(tx.textColor != null ? { textColor: tx.textColor } : {}),
        ...(tx.borderWidth != null ? { borderWidth: tx.borderWidth } : {}),
        ...(tx.borderColor != null ? { borderColor: tx.borderColor } : {}),
        ...(tx.borderRadius != null ? { borderRadius: tx.borderRadius } : {}),
        ...(tx.paddingLength != null ? { paddingLength: tx.paddingLength } : {}),
      }),
  )
  const imageObject = (spec.images ?? []).map(
    (im) =>
      new ImageContainerProperty({
        xPosition: im.x,
        yPosition: im.y,
        width: im.w,
        height: im.h,
        containerID: im.id,
        containerName: im.name,
        zOrderIndex: im.zOrderIndex ?? z++,
      }),
  )
  // v0.5.1 — OS 컨텍스트 메뉴(menuObject)를 모든 페이지에 싣는다. 비어 있으면 최소 1항목(새로고침)으로 채운다.
  const menuSpec = spec.menu && spec.menu.length > 0 ? spec.menu : [{ id: 1, name: '새로고침' }]
  const menuObject = new MenuContainerProperty({
    menuItems: menuSpec.map((m) => new MenuItemProperty({ itemName: m.name, itemID: m.id })),
  })
  return {
    containerTotalNum: textObject.length + listObject.length + imageObject.length,
    textObject,
    listObject,
    imageObject,
    menuObject,
  }
}

/**
 * v1.4.1(K3 screenCommitV2) — 실제 SDK 적용에 성공한 화면 스냅샷(단일 원자 커밋).
 *  · lastSpec · displayedEntries · view 를 개별 상태로 두지 않고 이 하나로 묶는다.
 *  · 입력 해석은 항상 이 스냅샷(기기에 실제로 그려진 화면)을 기준으로 한다.
 *  · 새 화면 생성 중·적용 실패 시에는 직전 스냅샷을 보존한다.
 */
export interface CommittedScreen {
  screenId: number
  pageEpoch: number
  kind: PageSpec['kind']
  spec: PageSpec
  entries: ReadonlyArray<NearbyFacility<DisplayFacility>>
}

// --------------------------------------------------------------------------- v1.4.2 복구 상태 머신 타입
export type DisplayConfidence = 'confirmed' | 'uncertain' | 'unavailable'
export type RecoveryState = 'idle' | 'backoff' | 'applying' | 'suspended'
export type RenderFailureKind = 'false' | 'exception' | 'invalid' | 'textFalse' | 'textException' | 'textInvalid'
export type RenderReason = 'location' | 'stale' | 'loading' | 'user' | 'resume' | 'retry' | 'imageBadge'

interface ImageTask {
  id: number
  name: string
  key: string
  /** v1.3.0(continuousSketchV2) — null 이면 빈 프레임(지도 꺼짐) 금지에 따라 전송을 건넌다 */
  raw: () => number[] | Uint8Array | null
  /** v0.5.4 — 화면 세대. 현재 pageEpoch 와 다르면 전송하지 않는다(늦은 로딩 이미지·이전 화면 약도 차단) */
  epoch?: number
  /** v0.7.0 — 전송 실패 재시도 횟수(최대 3회) */
  attempts?: number
  /** v0.8.1 — 중요 회전 이벤트 긴급 다이얼 갱신(하한 1,000ms · 분당 60KB 추가 예산) */
  urgent?: boolean
  /** v0.9.3 — 탭 보기 전환(지도↔방향) 직후의 스케치 1회 긴급 전송(하한 300ms · 전환 전용 예산) */
  urgentSketch?: boolean
  /** v1.0.0(#2) — 긴급 스케치 종류: 'switch' = 탭 전환 전용 예산 · 'urgent' = 긴급 약도 예산(1,500ms · 41,472B/min) · v1.3.2 'heartbeat' = 하트비트 전용 예산(긴급 예산 소비 0회) */
  urgentSketchKind?: 'switch' | 'urgent' | 'heartbeat'
  /** v1.0.0(#3) — 이 이미지 작업이 속한 이동 세션(tripEpoch). 현재와 다르면 버린다(이전 여정 화면 재등장 금지) */
  journeyId?: number
  /** v1.1.2 (E-70) — 실제 경로 약도 모델 프레임인가(방향 보기 카드·직선 약도는 false). 전송 성공 뒤 카메라 앵커 단계를 한 단계 진행한다 */
  sketchFrame?: boolean
  /** v1.4.1(B5 badgeActualFrameV1) — 이 약도 프레임을 실제로 그린 렌더러(전송 성공 뒤 모드 배지 근거) */
  rendererKind?: 'F2' | 'E' | 'ORIGINAL' | null
}

function pixelsLookValid(px: Uint8Array, w: number, h: number): boolean {
  if (!(px instanceof Uint8Array) || px.length !== w * h) return false
  for (let i = 0; i < px.length; i++) {
    const v = px[i]
    if (!Number.isInteger(v) || v < 0 || v > 15) return false
  }
  return true
}

export class ToiletGlassesPlugin {
  private bridge: GlassesBridgeLike
  private deps: ToiletPluginDeps
  private lang: string
  private now: () => Date
  private unlockDelayMs: number
  private radiusM: number
  private expandedRadiusM: number
  private redrawDistanceM: number
  private headingRedrawDeg: number
  private reloadDistanceM: number
  private createRetryCount: number
  private createRetryDelayMs: number
  private imageMinIntervalMs: number
  private loadingDotsIntervalMs: number
  private noNearbyResearchM: number
  private noNearbyResearchMs: number
  private renderRetryDelayMs: number
  private routeNoticeMs: number
  private moveLocationPollMs: number
  private moveLocationStaleMs: number
  // v0.9.4 — 단독 실행 안내 · 절충안 타이밍(기본 config 상수 · 테스트 덮어쓰기 가능)
  private guideFirstRequestMs: number
  private guideRetryIntervalMs: number
  private guideRetryRequestMs: number
  private guideRetryTotalMs: number
  private guideMaxAttempts: number
  private lastFixStaleMs: number
  private lastFixMaxAgeMs: number
  private staleRetryIntervalMs: number
  private staleRetryRequestMs: number
  private staleProbeTimeoutMs: number
  private flags: FeatureFlags

  private diag: PluginDiag = createPluginDiag()
  /** 마지막으로 화면에 그린 위치 — 이동 거리는 이 값 기준으로 누적한다 */
  private lastRenderedLoc: { lat: number; lon: number; heading: number | null } | null = null
  /** v0.6.5 — 마지막 위치 수신 시각(ms epoch, this.now 기준) */
  private lastLocationFixAt = 0
  /** v0.7.0 — ① 위치 입력 관리자 · ② 위치 추정기 · ③ 내비게이션 엔진 · ④ 렌더 스케줄러 */
  private estimator: LocationEstimator
  private source: LocationInputManager
  private engine: NavigationEngine
  private scheduler: RenderScheduler
  /** v0.7.0 — 마지막 불변 NavigationSnapshot(표시값·도착 상태 단일 출처) */
  private navSnapshot: NavigationSnapshot | null = null
  private lastEstimate: Estimate | null = null
  /** v0.7.0 — Slow 약도 기준점(정책을 통과한 값만) */
  private sketchAnchor: SketchAnchor | null = null
  private routeRevision = 0
  /** v0.7.0 — 도로 데이터 커버리지 캐시(roadDataKey 기준 재사용) */
  private roadCoverage: RoadCoverage | null = null
  private fastTextWakeTimer: ReturnType<typeof setTimeout> | null = null
  private pendingLocation: AppLocationLike | null = null
  private locationProcessing = false

  // heading 상태(v0.3.0) — 원형 EMA + 복구 연속 2회 + 만료 시 즉시 north-up
  // v0.8.1 — 기본은 HeadingEngine(core/heading)을 쓰고, flags.headingEngineV2=false 롤백 때만 이 필드를 쓴다
  private heading = new HeadingEngine()
  /** v0.9.0 — 폰 나침반 융합(축소안 A: 정지·저속 + 손에 든 폰 · opt-in 기본 OFF) */
  private compassFusion = new CompassFusion()
  private compassEnabled = false
  private compassScreenVisible = true
  private compassSensorState: CompassSensorState = 'idle'
  private compassSensorStats: CompassSensorStats | null = null
  private lastCompassSample: CompassSample | null = null
  private lastCompassEvalAt: number | null = null
  private lastCompassResult: CompassFusionResult | null = null
  private lastCompassDiagPublishAt = 0
  /** v0.8.1 — 중요 회전 이벤트로 긴급 다이얼 갱신이 요청됐는가(다이얼 전송 시 해제) */
  private dialUrgentPending = false
  /** v0.9.3 — 탭 보기 전환 직후 다음 스케치 1회를 긴급 전송으로 표시한다(전송 성공·폐기 시 해제) */
  private viewSwitchUrgent = false
  /** v1.0.0(#2) — 긴급 약도 요청(큰 회전·다음 회전 임박·이탈·재탐색·목적지 변경). 스케치 전송·폐기 시 해제 */
  private urgentSketchPending = false
  /** v1.0.0(#2) — 마지막 긴급 약도 기준 heading(큰 회전 ≥45° 판정) */
  private lastUrgentSketchHeading: number | null = null
  /** v1.0.0(#2) — BLE 적체 유지 종료 시각(ms). 이 시각 전이면 긴급 약도를 끄고 5초 간격으로 폴백 */
  private bleCongestedUntil = 0
  /** v1.0.0(#9) — 마지막 BLE 전송 성공 시각(ms, 마지막 fix 수신 시각과 분리) */
  private lastBleSendOkAt = 0
  /** v1.0.0(#9) — checking(5~10초) 상태에서 마지막으로 `N초 전` 을 그린 초 */
  private lastCheckingSec = -1
  /** v1.0.0(#6) — 나침반 1회 안내 카드를 이미 보여 줬는가 / 지금 보고 있는가 */
  private compassPromptShown = false
  private compassPromptPending = false
  /** v1.0.0(#14) — 더 가까운 화장실 전환 확인 대기(탭=전환 · 더블탭=취소) */
  private switchConfirm: { facilityId: string; name: string; distanceM: number; until: number } | null = null
  /** v1.0.0(#13) — 진동·TTS 컨트롤러(플래그 기본 OFF) */
  private voice: VoiceHapticController
  /** v1.0.0(#13) — 직전 voice 이벤트 중복 방지용 마지막 상태 */
  private voiceLastPhase: string | null = null
  /** v1.1.0(speedProfileV1) — 유효 이동 속도 표본·3단계 속도 프로필 자동 전환 */
  private speedTracker = new SpeedProfileTracker('WALK')
  private speedSampler = new SpeedSampler()
  private speedMps: number | null = null
  private speedReliable = false
  /** v1.1.2 (E-70) — 경로 약도 카메라 앵커 상태 머신(0.5 첫 프레임 → 신뢰 이동 → 0.6 → 0.7 전방 앵커) */
  private routeCameraAnchor = new RouteCameraAnchor()
  /** v1.2.0 G2 FlowDepth Adaptive (F2, k=0.40) — 적응형 2.5D 상태 머신·현재 모드 */
  private flowDepthMachine = new FlowDepthModeMachine()
  private flowDepthMode: FlowDepthMode = 'WALK'
  private flowDepthUserOverride: boolean | null = null
  /** v1.3.0(stableZoomV2 · P0-4) — 자동 줌 안정화(±20% 히스테리시스 · 5초 유지 · 1단계 · 모드 디바운스) */
  private stableZoom = new StableZoomController()
  /** v1.3.0(stableZoomV2) — 수동 전체 경로 보기(600m+ 허용 · 명시 조작) */
  private routeOverview = false
  /** v1.3.0(continuousSketchV2 · P0-5) — 마지막 정상 약도 프레임(blankFrame 대체용) · 지도 일시 지연 시작 시각 */
  private lastValidSketchRaw: number[] | null = null
  private lastValidSketchSize = ''
  private mapDelayedSince = 0
  /** v1.4.0(flowDepthInitialReadyV2) — 첫 화면 준비 상태(INITIALIZING) 판정은 flowDepthMapPreparing() 이 스냅샷 없이 계산한다 */
  /** v1.3.2(bannerHysteresis · P0-4) — 이탈 배너 거리 양자화 히스테리시스 · 복귀 화살표 히스테리시스 상태 */
  private bannerDistQuantizer = new BannerDistanceQuantizer()
  private bannerArrowHysteresis = new RejoinArrowHysteresis()
  /** v1.3.2(adaptiveSketchInterval · P0-5) — 출발 감지용 정지 상태·정지 시점 위치 */
  private sketchWasStopped = false
  private sketchStopLoc: { lat: number; lon: number } | null = null
  /** v1.3.2 — 적응형 간격·5m 재기준 유효 여부(명시적 간격 override 가 있으면 레거시 경로 유지) */
  private adaptiveSketchIntervalEffective = false
  /** v1.3.0(continuousSketchV2) — 억제가 이어진 시간 누적 시작(0 = 억제 아님) */
  private suppressSince = 0
  /** v1.3.0(rerouteV2 · P0-1) — 자동 재탐색 요청 시작 시각(지연 계측) */
  private rerouteRequestedAt = 0
  /** v1.3.0(rerouteV2 · P0-3) — 4단 폴백 현재 단계(1 API · 2 경로 유지 · 3 로컬 우회 · 4 직선 방위) */
  private routeFallbackStage: 1 | 2 | 3 | 4 = 1
  /** v1.1.0(pocketHiddenPolicyV1) — 안내 활성 알림 상태 · hidden 위험 · 복귀 재동기화 */
  private navActivity = false
  private hiddenRisk = false
  private resyncing = false
  private criticalStatus: 'BACKGROUND_RISK' | 'RECOVERING' | 'OFF_ROUTE' | null = null
  private criticalRender = false
  /** v0.9.3 — 사용자 조작(탭 보기 전환) 직후 이번 렌더 1회만 글자 Fast 티어(600ms) 보류를 우회한다 */
  private userActionRender = false
  private headingSmoothed: number | null = null
  private headingActive = false
  private headingValidRun = 0
  private headingSeed: number | null = null
  private headingLost = false

  // 이미지 전송 큐(v0.3.0) — 동시 1건, 대기는 컨테이너별 최신 1개
  // v0.5.4 — 단일 SDK 전송 실행기(직렬) + 화면 세대(pageEpoch) + 최신 렌더 병합
  //  · 점 순환·이미지 전송·textContainerUpgrade·rebuildPageContainer 를 모두 이 실행기 하나로 돌린다.
  //  · renderEpoch 는 요청 버전(병합), pageEpoch 는 화면 세대(다른 화면 작업 차단)다.
  private pendingImages = new Map<number, ImageTask>()
  private pushedImageKeys = new Map<number, string>()
  private lastImagePushAt = new Map<number, number>()
  private imageTimer: ReturnType<typeof setTimeout> | null = null
  private sdkBusy = false
  private renderDirty = false
  private renderEpoch = 0
  private appliedEpoch = 0
  private pageEpoch = 0
  private lastRenderOk = true
  private renderWaiters: Array<{ epoch: number; resolve: (ok: boolean) => void }> = []
  private renderRetryTimer: ReturnType<typeof setTimeout> | null = null
  private pendingRenderAfterExit = false

  // v0.5.4 BUG-10 — 화면에 실제로 그린 목록 스냅샷(탭 인덱스와 화면 일치)
  private displayedEntries: Array<NearbyFacility<DisplayFacility>> = []
  /** v1.4.1(K3 screenCommitV2) — 실제 SDK 적용에 성공한 화면 스냅샷(단일 원자 커밋) */
  private committedScreen: CommittedScreen | null = null
  private screenSeq = 0

  // ------------------------------------------------------------------------- v1.4.2 rebuild 복구·목록 안정화·진단 확장
  /** 화면 적용·복구 진단 카운터(diagCountersV1 과 무관하게 세션 메모리에서 항상 집계 · 출구는 diag.renderHealth) */
  private rh: RenderHealthDiag = createRenderHealthDiag()
  /** 표시 신뢰도 — confirmed(마지막 커밋이 실제 표시) · uncertain(적용 실패 뒤 보존 스냅샷) · unavailable(표시 스냅샷 없음) */
  private displayConfidence: DisplayConfidence = 'unavailable'
  /** 복구 상태 — idle / backoff(타이머 대기) / applying(복구 적용 중) / suspended(자동 재시도 중단) */
  private recoveryState: RecoveryState = 'idle'
  /** 실패한 전환 의도(롤백 뒤 재시도 성공 시 다시 적용) — 새 사용자 입력이 오면 폐기 */
  private pendingIntent: { kind: PageSpec['kind']; facilityId: string | null; at: number } | null = null
  /** 복구 세대 — stop·종료·resume·성공 커밋마다 올려 이전 타이머·늦은 결과를 무효화 */
  private recoveryGeneration = 0
  /** 이번 실패 연속에서 이미 예약한 자동 재시도 횟수(0..상한) */
  private renderRetryCount = 0
  /** 이번 실패 연속의 첫 실패 시각(예산 계산용) */
  private firstFailureAt = 0
  /** 연속 화면 적용 실패 횟수 */
  private consecutiveRenderFailures = 0
  /** 사용자 의도 표시 — 다음 requestRender 가 복구 게이트를 통과 */
  private userIntentPending = false
  /** 대기 중인 최신 렌더 요청이 사용자 의도인가 · 재시도 타이머인가 */
  private pendingRequestUser = false
  private pendingRequestRetry = false
  /** 다음 렌더 요청의 사유(location/stale/loading/user/resume/retry/imageBadge) */
  private renderReason: RenderReason = 'user'
  private lastRequestReason: RenderReason = 'user'
  /** 마지막으로 성공 확인된 화면의 논리 상태 — 전환 실패 롤백 기준 */
  private lastGoodIntent: { view: PluginView; selectedId: string | null; selectedFacility: DisplayFacility | null } | null = null
  /** SDK rebuild 무응답 감지(워치독) — 원 Promise 가 끝나기 전에는 sdkBusy 유지·새 화면 변경 금지 */
  private sdkOpTimedOut = false
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null
  /** 목록 거리 표시 양자화 히스테리시스(표시 문자열 전용) */
  private listQuantizer = new ListDistanceQuantizer()
  /** 목록 행 탭 시각(정렬 유예 500ms) · 마지막 목록 자동 갱신 시각(최소 간격 2s) · 억제 시작 시각(최대 보류 10s) */
  private listTapAt = 0
  private listLastAutoRefreshAt = 0
  private listSuppressSince = 0
  private listForceRefresh = false

  // --------------------------------------------------------------------------- v1.4.1(K2) 종료 전용 상태 머신
  /** 종료 요청 세대 — 늘면 이전 세대의 늦은 이벤트는 무시한다 */
  private exitGeneration = 0
  private exitRequestedAt = 0
  private exitDialogSeen = false
  private exitDialogSeenAt = 0
  private exitConfirmSeen = false
  private exitRequestTimer: ReturnType<typeof setTimeout> | null = null
  private exitDialogTimer: ReturnType<typeof setTimeout> | null = null

  // --------------------------------------------------------------------------- v1.4.1(B1·B2·K4) 동작별 실행 잠금 · 보류 입력 1건 · 더블탭 가드
  /** 화면 전환(openDetail·goBack·openMove·performQuickSwitch) 진행 중이면 > 0 — 이 창의 입력은 새 화면에 적용하지 않는다(B8) */
  private transitionInFlight = 0
  /** 동작별 실행 잠금(이름 → 만료 시각 ms). 전역 400ms 시간 잠금 대신 쓴다 */
  private actionLocks = new Map<string, number>()
  /** 화면 세대 종속 보류 입력 최대 1건 — TTL·화면 세대가 다르면 재실행하지 않고 버린다(C1) */
  private queuedInput: { event: any; pageEpoch: number; expiresAt: number } | null = null
  /** 탭으로 화면이 바뀐 직후 더블탭을 무시하는 시각(ms) — B2 */
  private tapGuardUntil = 0
  /** v1.4.1(C10) — lockFor 세대 토큰(이전 타이머가 새 잠금을 해제하지 못하게) */
  private lockSeq = 0

  // --------------------------------------------------------------------------- v1.4.1(B3·C11) 지도 준비 단계 · 도로 실패 캐시
  /** 지도 준비 상태가 시작된 시각(ms) — 0 이면 준비 아님 */
  private mapPrepSince = 0
  private initWatchdogGen = 0
  private initWatchdogTimers: Array<ReturnType<typeof setTimeout>> = []
  /** v1.4.1(C11) — 도로선 실패('D') 캐시를 정상 커버리지와 분리한 기록 + TTL */
  private roadFailure: { lat: number; lon: number; spanM: number; fetchSpanM: number; key: string; failedAt: number } | null = null

  // --------------------------------------------------------------------------- v1.4.1(B4·B5·B6) 약도 프레임 세대 · 실제 전송 렌더러 · 출발 재기준
  /** v1.4.1(B4 tripFrameIsolationV2) — 완성 이미지 캐시의 여정·목적지·프레임 세대 스코프 */
  private lastValidSketchMeta: { tripEpoch: number; facilityId: string | null; pageEpoch: number; frameGen: number; sizeKey: string } | null = null
  private sketchFrameGen = 0
  /** v1.4.1(B5 badgeActualFrameV1) — 실제 전송된 약도 프레임의 렌더러와 화면 세대 */
  private lastSentRendererKind: 'F2' | 'E' | 'ORIGINAL' | null = null
  private lastSentRendererPageEpoch = -1
  /** v1.4.1(B6 departureReanchorV1) — 출발 감지 시 다음 기준점 계산을 강제 재기준으로 */
  private sketchDepartureReanchor = false

  private started = false
  /** v1.1.0 — stop() 뒤에는 안내 비활성으로 본다 */
  private stopped = false
  private unsubscribers: Array<() => void> = []
  private created = false
  private locked = false
  private unlockTimer: ReturnType<typeof setTimeout> | null = null
  private lastSpec: PageSpec | null = null

  private view: PluginView = 'loading'
  private location: AppLocationLike | null = null
  private facilities: DisplayFacility[] = []
  private entries: Array<NearbyFacility<DisplayFacility>> = []
  private loadedCenter: { lat: number; lon: number } | null = null
  private region: string | null = null
  private searchRadiusM: number
  private expanded = false
  private selectedId: string | null = null
  private selectedFacility: DisplayFacility | null = null
  private messageMain: MessageKey = 'loading'
  /** 안내·오류 화면 하단 힌트 줄 문구(키) */
  private messageSub: MessageKey | null = null
  private messageAction: MessageAction = 'retry'
  // v0.9.4 — 단독 실행 안내(시작 상태 머신): none 이 아니면 view === 'message' 안내 카드가 그 상태를 보여 준다
  private locationGuide: LocationGuideState = 'none'
  /** 상태 머신 세대 — 늦은 재시도 응답·타이머를 무시한다 */
  private guideEpoch = 0
  private guideTimer: ReturnType<typeof setTimeout> | null = null
  private guideStartedAt = 0
  private guideAttempts = 0
  /** v0.9.4 — 절충안: 지금 목록·상세가 이 세션의 마지막 픽스 기준(끊김)을 보여 주고 있다 — 세션 메모리만(저장 0) */
  private lastLocationStale = false
  /** 끊김 프로브(백그라운드 재확보 1회) 진행 중 */
  private staleProbeInFlight = false
  private staleWatchTimer: ReturnType<typeof setTimeout> | null = null
  private staleRetryTimer: ReturnType<typeof setTimeout> | null = null
  private staleRetryInFlight = false
  private requestSeq = 0
  /** v0.5.1 — 종료 확인 대화상자 열림 잠금(중복 종료 요청 방지·대화상자 동안 입력 소비) */
  private exitPending = false
  /** v0.5.1 — 경로 요청 직전 상태(요청 취소 시 되돌림) */
  private routeStatusBeforeRequest: 'idle' | 'active' | 'fallback' = 'idle'
  /** v0.5.1 — 화면 이동 세대 번호. 화면을 옮기면 이전 화면의 비동기 결과를 버린다 */
  private navEpoch = 0
  /** v0.7.1 F-01 — 수명 분리: 이동 세션(trip) vs 보기(view) vs 진행 중 경로 요청(pendingRequest) vs 활성 경로(route active) */
  private tripFacilityId: string | null = null
  private tripEpoch = 0
  /** v0.7.1 F-05 — 진행 중 경로 요청의 검증 키(설정·동의 세대 포함). 불일치하는 늦은 응답은 폐기한다 */
  private pendingRequest: {
    id: number
    navEpoch: number
    tripEpoch: number
    settingsRevision: number
    consentRevision: number
    provider: ProviderId
  } | null = null
  /** v0.7.1 F-16 — 로딩 안내(오프라인 도로 팩 권장) 표시 여부 — 첫 실행·팩 미설치·해외에서만 */
  private loadingNoticeVisible = true
  /** v0.7.1 F-04 — 최근 1분 BLE(푸시) 위치 수신 시각 링버퍼(진단 카운터) */
  private pushFixTimes: number[] = []
  /** v0.7.1 F-14 — 안경에서 키 설정 안내가 필요했던 시각(폰 화면 연결용) */
  private keyHelpAt: number | null = null

  // v0.5.3 — 로딩 점 3개 순환(● ○ ○ → ○ ● ○ → ○ ○ ●): 로딩 화면이 떠 있는 동안만 돈다
  private loadingDotFrame = 0
  private loadingDotsTimer: ReturnType<typeof setInterval> | null = null

  // 이동 화면 상태(v0.3.0)
  private sketch: SketchModel | null = null
  private sketchKey = ''
  private sketchFacilityId: string | null = null
  private sketchCenterKey = ''
  private sketchSpan = 0
  private sketchHeading: number | null = null
  private roadCacheKey = ''
  private roadLines: RoadLine[] | null | undefined = undefined
  /** v0.5.2 — 비동기 도로선 요청 세대 번호 · 진행 중인 중심 키 · 취소 신호(점 약도 먼저 → 도로 약도 교체) */
  private roadFetchSeq = 0
  private roadPendingKey = ''
  private roadAbort: AbortController | null = null
  /** v0.9.1 — z14 상세 레이어(건물·골목·공원·라벨) — 기본 간선 약도 위에 병행 합성 */
  private detailSource: SketchDetailSource | null = null
  private detailTag = ''
  private detailFetchSeq = 0
  private detailPendingKey = ''
  private detailAbort: AbortController | null = null
  private detailCoverage: {
    lat: number; lon: number; spanM: number; fetchSpanM: number; key: string; tag: string
    /** v0.9.2 — 성공/빈 타일만 커버리지로 인정한다(실패 타일은 미커버) */
    tiles: DetailTileCoverage[]
  } | null = null
  /** v0.9.2 — 명시적 상세 상태(idle | disabled | ok | partial | empty | failed) */
  private detailState: 'idle' | 'disabled' | 'ok' | 'partial' | 'empty' | 'failed' = 'idle'
  private detailMissing: string[] = []
  /** v0.9.2 — 실패·부분 수신 백오프: 같은 요청 키는 retryAt 전까지 다시 보내지 않는다(D-03) */
  private detailRetryKey = ''
  private detailRetryAt = 0
  private dialModel: DialModel | null = null
  private prevArrowIndex: number | null = null
  private moveStartDistanceM: number | null = null
  /** v0.9.1 — 경로 보행 중 우측 288×144 보기 모드(지도 ↔ 방향) · 상호작용 세대 */
  private moveViewMode: MoveViewMode = 'map'
  private interactionEpoch = 0
  /** v0.9.2(MX-01) — 메뉴(길게) 발견성 힌트를 이미 보여 준 뒤인가(메뉴를 한 번 열면 true) */
  private menuHintSeen = false

  // 도보 경로 모드(v0.4.0 BYOK)
  private routingSettings: RoutingSettingsStore
  private routingManager: RoutingManager
  private routingLoaded = false
  private moveMode: 'straight' | 'route' = 'straight'
  private routeStatus: 'idle' | 'requesting' | 'active' | 'fallback' = 'idle'
  private routeResult: RouteResult | null = null
  private routeTracker: RouteTracker | null = null
  private routeState: TrackerState | null = null
  /** v0.8.0 — 옵트인 자동 재탐색 3중 안전장치 정책(기본 OFF → 'disabled' 만 반환) */
  private autoGuard = new AutoRerouteGuard()
  /** v0.8.0 — 직전 fix 의 offRoute 상태(이탈 확정 이벤트 전이 카운터용) */
  private prevRouteOffRoute = false
  private routeFallbackKind: string | null = null
  private routeFallbackAt = 0
  /** v0.5.4 BUG-15 — 도보 경로 요청 소유권(늦은 결과·늦은 finally 차단) */
  private routeRequestSeq = 0
  /** v0.5.4 UX-08·09 — 재탐색 거절·안내(기존 경로 유지) 독립 상태 */
  private routeNotice: { kind: RouteNoticeKind; secs?: number; until: number } | null = null
  private routeNoticeTimer: ReturnType<typeof setTimeout> | null = null
  /** v0.5.4 UX-07 — `주변에 없음` 자동 재검색 기준(마지막 검색 위치·시각) */
  private noNearbyAnchor: { lat: number; lon: number; at: number } | null = null
  /** v0.6.1 — 언어를 바꿀 때 진단 데이터 문구를 다시 만들기 위한 마지막 데이터 요약 */
  private dataDetailParts: { n: number; km: string; regionText?: string; layers?: string; sources?: string } | null = null

  constructor(deps: ToiletPluginDeps) {
    this.deps = deps
    this.bridge = deps.bridge
    this.lang = deps.lang ?? 'en'
    this.now = deps.now ?? (() => new Date())
    this.unlockDelayMs = deps.unlockDelayMs ?? 400
    this.radiusM = deps.radiusM ?? NEARBY_SEARCH_RADIUS_M
    this.expandedRadiusM = deps.expandedRadiusM ?? EXPANDED_SEARCH_RADIUS_M
    this.redrawDistanceM = deps.redrawDistanceM ?? MOVE_REDRAW_DISTANCE_M
    this.headingRedrawDeg = deps.headingRedrawDeg ?? HEADING_REDRAW_DEG
    this.reloadDistanceM = deps.reloadDistanceM ?? 600
    this.createRetryCount = Math.max(1, deps.createRetryCount ?? 3)
    this.createRetryDelayMs = deps.createRetryDelayMs ?? 400
    this.imageMinIntervalMs = Math.max(0, deps.imageMinIntervalMs ?? IMAGE_MIN_INTERVAL_MS)
    this.loadingDotsIntervalMs = deps.loadingDotsIntervalMs ?? LOADING_DOTS_INTERVAL_MS
    this.noNearbyResearchM = deps.noNearbyResearchM ?? NO_NEARBY_RESEARCH_MOVE_M
    this.noNearbyResearchMs = deps.noNearbyResearchMs ?? NO_NEARBY_RESEARCH_INTERVAL_MS
    this.renderRetryDelayMs = deps.renderRetryDelayMs ?? RENDER_RETRY_DELAY_MS
    this.routeNoticeMs = deps.routeNoticeMs ?? ROUTE_NOTICE_MS
    this.moveLocationPollMs = Math.max(0, deps.moveLocationPollMs ?? MOVE_LOCATION_POLL_MS)
    this.moveLocationStaleMs = Math.max(0, deps.moveLocationStaleMs ?? MOVE_LOCATION_STALE_MS)
    const lg = deps.locationGuide ?? {}
    this.guideFirstRequestMs = Math.max(1, lg.firstRequestMs ?? LOCATION_FIRST_REQUEST_MS)
    this.guideRetryIntervalMs = Math.max(1, lg.retryIntervalMs ?? LOCATION_RETRY_INTERVAL_MS)
    this.guideRetryRequestMs = Math.max(1, lg.retryRequestMs ?? LOCATION_RETRY_REQUEST_MS)
    this.guideRetryTotalMs = Math.max(1, lg.retryTotalMs ?? LOCATION_RETRY_TOTAL_MS)
    this.guideMaxAttempts = Math.max(1, lg.maxAttempts ?? LOCATION_RETRY_MAX_ATTEMPTS)
    const lf = deps.lastFixPolicy ?? {}
    this.lastFixStaleMs = Math.max(0, lf.staleMs ?? LAST_FIX_STALE_MS)
    this.lastFixMaxAgeMs = Math.max(1, lf.maxAgeMs ?? LAST_FIX_MAX_AGE_MS)
    this.staleRetryIntervalMs = Math.max(1, lf.retryIntervalMs ?? STALE_RETRY_INTERVAL_MS)
    this.staleRetryRequestMs = Math.max(1, lf.retryRequestMs ?? STALE_RETRY_REQUEST_MS)
    this.staleProbeTimeoutMs = Math.max(1, lf.probeTimeoutMs ?? STALE_PROBE_TIMEOUT_MS)
    this.flags = { ...DEFAULT_FEATURE_FLAGS, ...(deps.flags ?? {}) }
    // v1.4.1(K1) — 라벨 로케일 정책(마스터 inputReliabilityV3 + mapLabelLocaleV2 · labelFontKoExpandV1)
    setLabelPolicy({ localeV2: this.v141('mapLabelLocaleV2'), koExpand: this.v141('labelFontKoExpandV1') })
    // v1.2.0 — 적응형 2.5D 상태 머신 초기 활성 상태(최상위 플래그 · 폰 토글)
    // v1.3.2(flowDepthHysteresis) — 비대칭 최소 체류 8초 + 이탈 배너 해제 5초 유예(롤백이면 v1.3.1 3초 · 유예 없음)
    this.flowDepthMachine = new FlowDepthModeMachine({
      hysteresisV2: this.sketchStable('flowDepthHysteresis'),
      enabled: this.flowDepthActive(),
      // v1.4.0(flowDepthPrecisionEntryV2) — PRECISION 진입 완화(20m/TTC 8s · 골목 12+3초 · 빠른 걸음 2초). OFF → v1.3.3
      flowDepthV2: this.flowDepthV2Flag('flowDepthPrecisionEntryV2'),
    })
    this.flowDepthMode = this.flowDepthActive() ? 'WALK' : 'FALLBACK'
    // v1.0.0(#5 autoHeadingFusion) — 변위 벡터 헤딩 기본 ON. 롤백 플래그(autoHeadingFusion=false)면 v0.8.1 처럼 OFF
    this.heading = new HeadingEngine({
      displacementEnabled: this.flags.headingDisplacement === true && this.flags.autoHeadingFusion !== false,
    })
    this.voice = new VoiceHapticController({
      enabled: this.flags.voiceHaptic === true,
      env: (deps.voiceHapticEnv ?? undefined) as never,
      getLang: () => this.langOf(),
      now: () => this.now().getTime(),
      minGapMs: 1500,
    })
    this.searchRadiusM = this.radiusM
    this.routingSettings =
      deps.routingSettings ??
      new RoutingSettingsStore(null, { now: () => this.now(), autoRerouteDefault: this.flags.autoRerouteDefault !== false })
    this.routingManager = deps.routingManager ?? new RoutingManager({ settings: this.routingSettings, now: () => this.now() })
    // v1.3.0(rerouteV2 · P0-1) — 자동 재탐색 게이트 v2(20m·5초 · 10초+백오프 · 60초 3회/10분 6회+디듀프 · 자동 200/하드캡 800 · headingHold 분리)
    this.autoGuard = new AutoRerouteGuard({ v2: this.flags.rerouteV2 !== false })
    if (this.flags.rerouteV2 !== false) this.routingManager.applyRerouteV2Policy()

    // v1.0.0(#4 fastLocationFallback) — 폴링 공백 단축(2s 공백 → 1.5s 폴링). 롤백이면 v0.9.6(3s·2s)
    const fastLoc = this.flags.fastLocationFallback !== false
    if (deps.moveLocationPollMs === undefined) {
      this.moveLocationPollMs = fastLoc ? LOC_POLL_INTERVAL_MS : MOVE_LOCATION_POLL_MS
    }
    // v0.7.0 — 5단 분리 구성(①입력 → ②추정 → ③엔진 → ④스케줄러 → ⑤drainSdkQueue)
    const imageOverride = deps.imageMinIntervalMs
    const fastMs = deps.renderTiers?.fastMs ?? (imageOverride !== undefined ? 0 : RENDER_FAST_MIN_MS)
    const dialMs = deps.renderTiers?.dialMs ?? imageOverride ?? RENDER_DIAL_MIN_MS
    // v1.0.0(#1 adaptiveSketch) — 약도 3초·3m·최대 대기 6초. 롤백이면 v0.9.6(5초·10m·15초)
    const adaptiveSketch = this.flags.adaptiveSketch !== false
    const sketchMs = deps.renderTiers?.sketchMs ?? imageOverride ?? (adaptiveSketch ? RENDER_SKETCH_MIN_MS : LEGACY_RENDER_SKETCH_MIN_MS)
    // v1.3.2(sketchStabilityV2 · adaptiveSketchInterval) — 위치 재기준 3m → 5m(롤백이면 v1.3.1 3m)
    //  · 간격을 명시적으로 덮어쓴 경로(imageMinIntervalMs·renderTiers.sketchMs — 단위 테스트·레거시)에서는 적응형 간격을 켜지 않는다
    const intervalOverride = imageOverride !== undefined || deps.renderTiers?.sketchMs !== undefined
    const adaptiveSketchInterval = adaptiveSketch && this.sketchStable('adaptiveSketchInterval') && !intervalOverride
    this.adaptiveSketchIntervalEffective = adaptiveSketchInterval
    const sketchMoveM = adaptiveSketch
      ? adaptiveSketchInterval
        ? RENDER_SKETCH_MOVE_M
        : V131_RENDER_SKETCH_MOVE_M
      : LEGACY_RENDER_SKETCH_MOVE_M
    const legacySketchTiers = adaptiveSketch
      ? { sketchMoveM }
      : { sketchMoveM, sketchMaxWaitMs: LEGACY_RENDER_SKETCH_MAX_WAIT_MS }
    this.scheduler = new RenderScheduler(
      { fastMs, dialMs, sketchMs, ...legacySketchTiers, ...(deps.renderTiers ?? {}) },
      {
        sharedBudget: this.flags.unifiedScheduler !== false,
        continuousSketch: this.flags.continuousSketchV2 !== false,
        stability: this.sketchStabilityFlags(),
      },
    )
    // 표시값 갱신 간격을 다이얼 간격과 같게 두어 글자·다이얼 숫자가 어긋나지 않게 한다
    // (레거시 imageMinIntervalMs 테스트에서는 0 — 글자는 바로, 다이얼만 간격 제한)
    const displayCadenceMs = deps.renderTiers?.dialMs ?? (imageOverride !== undefined ? 0 : RENDER_DIAL_MIN_MS)
    this.engine = new NavigationEngine({
      staleMs: EST_STALE_MS,
      minDisplayIntervalMs: displayCadenceMs,
      arrivalV2: this.flags.arrivalV2 !== false,
      adaptiveTurnDistance: this.flags.adaptiveTurnDistance !== false,
      // v1.1.0(ttcManeuverV1) — TTC 회전 단계 + 회전 ID 단계 고정. 플래그 하나라도 OFF 면 v1.0.0 고정 30m
      ttcManeuver: this.flags.ttcManeuverV1 === true && this.flags.speedProfileV1 === true,
    })
    this.estimator = new LocationEstimator({
      adaptiveEma: this.flags.adaptiveEmaV1 === true,
      softHold: this.flags.estimatorSoftHold !== false,
    })
    const tickMs = Math.max(1, this.moveLocationPollMs > 0 ? this.moveLocationPollMs : fastLoc ? LOC_POLL_INTERVAL_MS : MOVE_LOCATION_POLL_MS)
    const b = this.bridge
    this.source = new LocationInputManager({
      bridge: {
        getAppLocation: typeof b.getAppLocation === 'function' ? (o) => b.getAppLocation!(o) : undefined,
        startAppLocationUpdates: typeof b.startAppLocationUpdates === 'function' ? (o) => b.startAppLocationUpdates!(o) : undefined,
        stopAppLocationUpdates: typeof b.stopAppLocationUpdates === 'function' ? () => b.stopAppLocationUpdates!() : undefined,
      },
      now: () => this.now().getTime(),
      tickMs,
      pollIntervalMs: tickMs,
      pushDegradedGapMs: fastLoc ? LOC_PUSH_DEGRADED_GAP_MS : LEGACY_LOC_PUSH_DEGRADED_GAP_MS,
      onFix: (_fix, meta) => {
        if (meta.poll) this.diag.locationPolls = this.source.stats().polls
        else this.notePushFix()
        this.queueLocation(_fix as AppLocationLike)
      },
      onTick: (nowMs) => this.onSourceTick(nowMs),
      isStationary: () => this.estimator.current?.motion === 'stationary',
    })
  }

  /**
   * v0.9.1 — 이동 화면 입력 모델(힌트·배너·메뉴·탭의 단일 출처).
   *  routeActive 는 moveSpec 과 같은 기준(경로 활성 + 경로 상태 존재)을 쓴다.
   */
  moveInteraction(): MoveInteractionModel {
    const routeActive = this.routeActive() && this.routeState != null
    const arrival = this.navSnapshot?.arrival ?? null
    const near = arrival === 'near' || arrival === 'entrance' || arrival === 'checking'
    const closer = this.view === 'move' && this.flags.quickDestinationSwitch !== false && this.quickSwitchCandidates().length > 0
    return resolveMoveInteraction({
      pageEpoch: this.pageEpoch,
      interactionEpoch: this.interactionEpoch,
      routeActive,
      routeStatus: this.routeStatus,
      arrived: this.routeState?.arrived === true,
      offRoute: this.routeState?.offRoute === true,
      autoLimitReached: this.autoRerouteActive() && this.autoGuard.limitReached,
      routingAvailable: this.routingAvailable(),
      viewMode: this.moveViewMode,
      fallbackKind: this.routeFallbackKind,
      closer,
      near,
    })
  }

  /** 경로 보행 중(도착 전) 우측 288×144 영역이 `방향 보기` 로 전환됐는가 */
  private directionViewActive(): boolean {
    if (this.view !== 'move') return false
    if (!this.routeActive() || this.routeState == null || this.routeState.arrived) return false
    if (this.routeStatus === 'requesting') return false
    return this.moveViewMode === 'direction' && this.dialModel != null
  }

  snapshot() {
    return {
      view: this.view, created: this.created, locked: this.locked,
      exitPending: this.exitPending,
      menu: this.currentMenu().map((m) => ({ id: m.id, action: m.action, name: t(this.langOf(), m.labelKey) })),
      location: this.location, entries: this.entries.length, selected: this.selectedId,
      displayedEntries: this.displayedEntries.length,
      pageEpoch: this.pageEpoch,
      sketchMode: this.sketch?.mode ?? null,
      // v0.9.1 — 보기 전환(지도↔방향) · 입력 모델 · 상세 약도
      moveViewMode: this.moveViewMode,
      interactionEpoch: this.interactionEpoch,
      moveInteraction: this.view === 'move' ? this.moveInteraction() : null,
      detailTag: this.detailTag,
      detailState: this.currentDetailState(),
      detailMissingTiles: this.detailMissing.slice(),
      detailRetryAt: this.detailRetryAt > 0 ? this.detailRetryAt : null,
      detailCache: this.deps.detailStats ? this.deps.detailStats() : null,
      detailBuildings: this.sketch?.detail?.stats.buildingCount ?? 0,
      detailMinorLines: this.sketch?.detail?.stats.minorLines ?? 0,
      detailLabel: this.sketch?.detail?.label?.text ?? null,
      detailParkCount: this.sketch?.detail?.stats.parkCount ?? 0,
      messageLines: this.messageLines(),
      lastKind: this.lastSpec?.kind ?? null,
      region: this.region, expanded: this.expanded, searchRadiusM: this.searchRadiusM,
      heading: this.currentHeading(),
      headingBasis: this.currentHeading() != null ? 'heading' : 'north',
      // v0.8.1 — 방향 엔진 상태·신뢰도·긴급 다이얼 예약
      headingMode: this.flags.headingEngineV2 ? this.heading.mode : null,
      headingConfidence: this.flags.headingEngineV2 ? Math.round(this.heading.confidence * 100) / 100 : 0,
      dialUrgentPending: this.dialUrgentPending,
      dialMode: this.dialModel?.mode ?? null,
      arrowIndex16: this.prevArrowIndex,
      moveStartDistanceM: this.moveStartDistanceM,
      pendingImages: this.pendingImages.size,
      moveMode: this.moveMode,
      routeStatus: this.routeStatus,
      routeFallbackKind: this.routeFallbackKind,
      routeNotice: this.routeNotice ? this.routeNotice.kind : null,
      routeNoticeUntil: this.routeNotice ? this.routeNotice.until : null,
      routeRemainingM: this.routeState ? this.routeState.remainingM : null,
      routeNextManeuver: this.routeState ? this.routeState.nextManeuver : null,
      routeDistanceToNextM: this.routeState ? this.routeState.distanceToNextStepM : null,
      routeOffRoute: this.routeState ? this.routeState.offRoute : false,
      routeArrived: this.routeState ? this.routeState.arrived : false,
      routingAvailable: this.routingAvailable(),
      routingMode: this.routingSettings.mode,
      locationPolls: this.diag.locationPolls,
      lastLocationFixAt: this.diag.lastLocationFixAt,
      moveLocationPolling: this.source.isSessionActive(),
      lastRenderOk: this.lastRenderOk,
      // v0.7.0 — 5단 분리 관찰용
      locationPhase: this.source.phase,
      // v0.9.4 — 단독 실행 안내 상태 머신 · 절충안(`마지막 위치 기준`) 목록
      locationGuide: this.locationGuide,
      guideAttempts: this.guideAttempts,
      lastLocationStale: this.lastLocationStale,
      navQuality: this.navSnapshot?.quality ?? null,
      navMotion: this.navSnapshot?.motion ?? null,
      navLocating: this.navSnapshot?.locating ?? false,
      navPaused: this.navSnapshot?.paused ?? false,
      navWeakGps: this.navSnapshot?.weakGps ?? false,
      navArrival: this.navSnapshot?.arrival ?? null,
      displayedDistanceM: this.navSnapshot?.displayedDistanceM ?? null,
      displayedRemainingM: this.navSnapshot?.displayedRemainingM ?? null,
      displayedNextTurnM: this.navSnapshot?.displayedNextTurnM ?? null,
      sketchAnchorKey: this.sketchAnchor ? this.sketchKey : null,
      // v0.7.1 — 수명 분리 · 위치 상태 · 행동 단계 · 진단 카운터
      tripEpoch: this.tripEpoch,
      routeActive: this.routeActive(),
      pendingRequest: this.pendingRequest != null,
      routeKeptAfterPending: this.routeActive() && this.routeStatus === 'active',
      locationHealth: this.navSnapshot?.locationHealth ?? 'live',
      maneuverPhase: this.navSnapshot?.maneuverPhase ?? null,
      offRouteSuspect: this.navSnapshot?.offRouteSuspect ?? false,
      // v0.8.0 — 이탈 배너 · 옵트인 자동 재탐색 3중 안전장치 관찰용
      routeOffRouteDistanceM: this.routeState?.offRouteDistanceM ?? 0,
      routeNearestPoint: this.routeState?.nearestPoint ?? null,
      routeBanner: this.offRouteBannerText(),
      autoRerouteSetting: this.routingSettings.autoReroute === true,
      autoRerouteActive: this.autoRerouteActive(),
      autoRerouteCount: this.diag.autoRerouteCount,
      manualRerouteCount: this.diag.manualRerouteCount,
      offRouteEvents: this.diag.offRouteEvents,
      autoLimitReached: this.autoRerouteActive() && this.autoGuard.limitReached,
      keyHelpAt: this.keyHelpAt,
      bleFixesLastMin: this.bleFixesLastMin(),
      streamBackoffSec: Math.round(this.source.stats().backoffMs / 100) / 10,
      streamResubscribes: this.source.stats().resubscribes,
      deadRecoveries: this.source.stats().deadRecoveries,
      // v0.9.0 — 폰 나침반 융합(축소안 A · opt-in 기본 OFF)
      compassEnabled: this.compassEnabled,
      compassSensorState: this.compassSensorStats?.state ?? this.compassSensorState,
      compassRetryCount: this.compassSensorStats?.retryCount ?? 0,
      compassMaxRetries: this.compassSensorStats?.maxRetries ?? COMPASS_MAX_AUTO_RETRIES,
      compassTerminalReason: this.compassSensorStats?.terminalReason ?? null,
      compassSituation: this.lastCompassResult?.situation ?? 'off',
      compassPoseState: this.compassFusion.poseState,
      compassHeadingRevision: this.heading.compassHeadingRevision,
      compassSource: this.heading.snapshot?.source ?? null,
      compassCalibrationHint: this.compassFusion.calibrationHintAt(this.now().getTime()),
      // v1.0.0 — 통합 실시간 내비 패치 관찰용
      lastFixAt: this.lastLocationFixAt,
      lastBleSendOkAt: this.lastBleSendOkAt,
      sketchUrgentPending: this.urgentSketchPending,
      bleCongested: this.isBleCongested(),
      sharedImageBytesLastMinute: this.scheduler.sharedImageBytesLastMinute(this.now().getTime()),
      compassPromptShown: this.compassPromptShown,
      compassPromptPending: this.compassPromptPending,
      voiceHapticEnabled: this.flags.voiceHaptic === true,
      voiceHapticCapabilities: this.voice.capabilities(),
      voiceHapticLastEvent: this.voice.lastEvent,
      switchConfirm: this.switchConfirm ? { ...this.switchConfirm } : null,
      quickSwitchCandidates: this.quickSwitchCandidates().map((c) => ({ id: c.id, distanceM: c.distanceM, savedM: c.savedM })),
      autoRerouteExplicit: this.routingSettings.autoRerouteExplicit,
      dailyRouteCount: this.routingSettings.getDailyUsage().count,
      // v1.1.0 — 포켓 내비게이션 · 속도 프로필 · TTC · BLE 우선순위 관찰용
      speedProfile: this.flags.speedProfileV1 === false ? null : this.speedTracker.profile,
      speedMps: this.speedMps,
      speedReliable: this.speedReliable,
      speedStopped: this.speedTracker.isStopped,
      ttcSec: this.navSnapshot?.ttcSec ?? null,
      ttcStage: this.navSnapshot?.ttcStage ?? null,
      navigationActive: this.navActivity,
      hiddenRisk: this.hiddenRisk,
      resyncing: this.resyncing,
      criticalStatus: this.criticalStatus,
      sketchSuppressed: this.flags.blePriorityV1 === false ? false : this.scheduler.sketchSuppressed(this.now().getTime()),
      // v1.1.2 (E-70) — 경로 약도 카메라 앵커(0.5 → 0.6 → 0.7) 관찰용
      cameraAnchorStage: this.flags.routeCameraAnchorV1 === false ? null : this.routeCameraAnchor.stage,
      cameraAnchorRatio: this.flags.routeCameraAnchorV1 === false ? null : this.routeCameraAnchor.ratio,
      cameraAnchorTargetRatio: this.flags.routeCameraAnchorV1 === false ? null : this.routeCameraAnchor.targetRatio,
      // v1.2.0 — 적응형 2.5D 약도 상태 관찰용
      flowDepthMode: this.flowDepthMode,
      flowDepthEffectiveMode: this.flowDepthEffectiveMode(),
      flowDepthRenderer: flowDepthRendererKind(this.flowDepthEffectiveMode(), this.flowDepthFlags()),
      flowDepthEnabled: this.flowDepthActive(),
      // v1.4.0 — 첫 화면 준비 상태(INITIALIZING/READY) · 실제 렌더러 기준 모드 배지(진단과 분리된 표시 문구)
      flowDepthMapState: this.flowDepthMapPreparing() ? 'INITIALIZING' : 'READY',
      flowDepthBadge: this.flowDepthBadgeText(),
      flowDepthV2: this.flowDepthV2On(),
      // v1.3.0 — P0 5종 안정화 관찰용
      routeFallbackStage: this.routeFallbackStage,
      mapDelayed: this.mapDelayedSince !== 0,
      blankFramePreventedCount: this.diag.blankFramePreventedCount ?? 0,
      renderFailureCount: this.diag.renderFailureCount ?? 0,
      lastSuccessfulSketchAt: this.diag.lastSuccessfulSketchAt ?? null,
      rerouteFailReason: this.diag.rerouteFailReason ?? null,
      rerouteLatencyMs: this.diag.rerouteLatencyMs ?? null,
      autoRerouteFailureCount: this.autoGuard.failureCount,
      autoRerouteQuotaResetAt: this.autoGuard.quotaResetAt,
      routeOverview: this.routeOverview,
      // v1.3.2 — 깜빡임 완화 P0 관찰용(로컬만)
      heartbeatSketchCount: this.diag.heartbeatSketchCount ?? 0,
      sketchPace: this.scheduler.sketchPace(),
      sketchIntervalMs: this.scheduler.sketchIntervalMs(),
      sketchHeartbeatIntervalMs: this.scheduler.sketchHeartbeatIntervalMs(),
    }
  }

  /** v0.7.1 F-04 — 최근 1분 BLE(푸시) 위치 수신 횟수 */
  private bleFixesLastMin(nowMs: number = this.now().getTime()): number {
    const cutoff = nowMs - 60_000
    while (this.pushFixTimes.length > 0 && this.pushFixTimes[0] < cutoff) this.pushFixTimes.shift()
    return this.pushFixTimes.length
  }

  private notePushFix(): void {
    const t = this.now().getTime()
    this.pushFixTimes.push(t)
    if (this.pushFixTimes.length > 240) this.pushFixTimes.splice(0, this.pushFixTimes.length - 240)
  }

  /**
   * v0.6.1 — 폰 화면에서 언어를 바꿨을 때 안경 화면 문구를 즉시 그 언어로 다시 그린다.
   *  같은 레이아웃이면 바뀐 텍스트만 textContainerUpgrade, 목록·OS 메뉴(문구)가 바뀌면 rebuild 로 적용된다.
   */
  setLang(lang: string): void {
    const next = resolveLanguage(lang)
    if (next === this.lang) return
    this.lang = next
    this.relocalizeDiag()
    if (!this.created) return
    void this.requestRender()
  }

  // ------------------------------------------------------------------------- v0.9.0 폰 나침반 융합(축소안 A)
  /**
   * v0.9.0 — 사용자 opt-in 토글 반영(main.ts 가 토글 제스처에서 호출).
   *  - `compassEnabled` 기본 false. release flag(`compassFusionV1`) · headingEngineV2 와 함께일 때만 켜진다.
   *  - 끄면(철회·자동 해제) 나침반 유예를 즉시 해제해 기존 GNSS 상태로 돌아간다(2초 이내).
   */
  setCompassEnabled(enabled: boolean): void {
    const on = enabled === true && this.flags.compassFusionV1 === true && this.flags.headingEngineV2 === true
    if (on === this.compassEnabled) return
    this.compassEnabled = on
    if (on) {
      // v1.0.0(#6) — 동의로 켠 것이니 남은 안내 카드 상태는 끝난다
      this.compassPromptPending = false
      this.compassPromptShown = true
    }
    this.compassFusion.reset()
    this.lastCompassSample = null
    this.lastCompassEvalAt = null
    this.lastCompassResult = null
    if (!on && this.flags.headingEngineV2) {
      const nowMs = this.now().getTime()
      const tick = this.heading.endCompass(nowMs)
      if (tick && this.view === 'move' && this.created) void this.renderIfDue(nowMs)
    }
    this.publishDiag()
    if (this.view === 'move' && this.created) void this.renderIfDue(this.now().getTime())
  }

  /** v0.9.0 — 센서 어댑터가 넘기는 샘플(이미 `absolute === true` 만 · 화면 보정·스무딩된 절대 방위) */
  onCompassSample(sample: CompassSample): void {
    if (!this.flags.compassFusionV1) return
    this.lastCompassSample = sample
    const nowMs = this.now().getTime()
    if (!this.compassEnabled) {
      this.maybeCompassDiag(nowMs)
      return
    }
    // 최대 4 Hz — 센서 이벤트(12.5 Hz)에서 엔진까지는 COMPASS_ENGINE_MIN_INTERVAL_MS 간격으로만
    if (
      this.lastCompassEvalAt != null &&
      nowMs >= this.lastCompassEvalAt &&
      nowMs - this.lastCompassEvalAt < COMPASS_ENGINE_MIN_INTERVAL_MS &&
      this.heading.compassActiveAt(nowMs)
    ) {
      return
    }
    this.evaluateCompass(nowMs)
  }

  /** v0.9.0 — 센서 상태 변화(가시성 일시정지 포함) — 화면 꺼짐은 즉시 w_cmp = 0 폴백 */
  onCompassSensorState(state: CompassSensorState): void {
    this.compassSensorState = state
    this.compassScreenVisible = state !== 'paused'
    if (this.flags.compassFusionV1 && this.flags.headingEngineV2 && this.compassEnabled) {
      this.evaluateCompass(this.now().getTime())
    }
    this.publishDiag()
  }

  /** v0.9.0 — 센서 카운터(수신·abs 거부·다운샘플·리스너 수) — 진단 표시용(메모리만) */
  setCompassSensorStats(stats: CompassSensorStats | null): void {
    this.compassSensorStats = stats
  }

  /** v0.9.0 — 폰 `방향` 섹션 상태 조회(센서 상태·8자 교정 안내 · v1.1.1 재시도·카운터) */
  compassUiStatus(): {
    sensorState: CompassSensorState
    calibrationHint: boolean
    retryCount: number
    maxRetries: number
    stats: CompassSensorStats | null
  } {
    const stats = this.compassSensorStats
    return {
      sensorState: stats?.state ?? this.compassSensorState,
      calibrationHint: this.compassEnabled && this.compassFusion.calibrationHintAt(this.now().getTime()),
      retryCount: stats?.retryCount ?? 0,
      maxRetries: stats?.maxRetries ?? COMPASS_MAX_AUTO_RETRIES,
      stats,
    }
  }

  /** 진단 publish 간소화 — 나침반 샘플 경로에서 1초에 한 번만(12.5 Hz DOM 갱신 방지) */
  private maybeCompassDiag(nowMs: number): void {
    if (nowMs - this.lastCompassDiagPublishAt < 1000) return
    this.lastCompassDiagPublishAt = nowMs
    this.publishDiag()
  }

  /** v0.9.0 — 나침반 단독 관측이 지금 방향을 맡고 있는가(안경 `폰 나침반` 표시 판정) */
  private compassBasisActive(nowMs: number): boolean {
    if (!this.flags.compassFusionV1 || !this.flags.headingUp || !this.flags.headingEngineV2) return false
    if (!this.compassEnabled) return false
    const snap = this.heading.snapshot
    if (!snap || snap.headingDeg == null || snap.source !== 'compass') return false
    return this.heading.compassActiveAt(nowMs)
  }

  /**
   * v0.9.0 — 나침반 융합 평가(자세 게이트·가중치·발산 쿨다운) → 결과가 있으면 HeadingEngine.updateCompass 로만 주입.
   *  - 원시 fix.heading 은 읽기만 한다(절대 덮어쓰기 없음). 위치 fix·LocationEstimator·이탈·도착 판정 무접촉.
   */
  private evaluateCompass(
    nowMs: number,
    loc: AppLocationLike | null = this.location,
    est: Estimate | null = this.lastEstimate,
  ): CompassFusionResult | null {
    if (!this.flags.compassFusionV1 || !this.flags.headingEngineV2) return null
    const enabled = this.compassEnabled === true && this.compassScreenVisible === true
    const sample = this.lastCompassSample
    const rawHeading =
      loc && typeof loc.heading === 'number' && Number.isFinite(loc.heading) && headingIsFresh(loc, nowMs) ? loc.heading : null
    const gpsReliable = est != null && (est.quality === 'good' || est.quality === 'fair') && est.motion !== 'stationary'
    const speedMps = loc && typeof loc.speed === 'number' && Number.isFinite(loc.speed) ? loc.speed : null
    const result = this.compassFusion.update(
      {
        enabled,
        screenVisible: this.compassScreenVisible,
        sample: sample
          ? { headingDeg: sample.headingDeg, betaDeg: sample.betaDeg, gammaDeg: sample.gammaDeg, atMs: sample.atMs }
          : null,
        gpsHeadingDeg: rawHeading,
        gpsReliable,
        motion: est?.motion ?? 'unknown',
        speedMps,
        nowMs,
      },
      nowMs,
    )
    this.lastCompassResult = result
    this.lastCompassEvalAt = nowMs

    if (result.engineObservation) {
      const prevMode = this.heading.mode
      const prevShown = this.heading.headingDeg != null
      const snap = this.heading.updateCompass(result.engineObservation, nowMs)
      const shown = snap.headingDeg != null
      if (snap.snapped || shown !== prevShown || snap.modeChanged || prevMode === 'north') this.dialUrgentPending = true
      if (this.view === 'move' && this.created) void this.renderIfDue(nowMs)
    } else if (this.heading.compassActiveAt(nowMs)) {
      // 주머니·화면 꺼짐·간섭 쿨다운·토글 OFF → 즉시 기존 GNSS 상태로 복귀(유예 해제)
      const tick = this.heading.endCompass(nowMs)
      if (tick && this.view === 'move' && this.created) void this.renderIfDue(nowMs)
    }
    this.maybeCompassDiag(nowMs)
    return result
  }

  /** 언어 변경 뒤 폰 진단의 데이터 요약 문구를 새 언어로 다시 만든다 */
  private relocalizeDiag(): void {
    const T = diagText(this.lang)
    if (this.diag.data === 'skipped') {
      this.diag.dataDetail = T.dataNoLocation
    } else if (this.diag.data === 'pending') {
      this.diag.dataDetail = T.dataRequesting(String(Math.round(this.searchRadiusM / 100) / 10))
    } else if (this.dataDetailParts) {
      const p = this.dataDetailParts
      const parts: string[] = [T.dataFacilities(p.n), T.dataRadius(p.km)]
      if (p.regionText) parts.push(T.dataRegion(p.regionText))
      if (p.layers) parts.push(T.dataLayers(p.layers))
      if (p.sources) parts.push(T.dataSources(p.sources))
      this.diag.dataDetail = parts.join(' · ')
    }
    this.publishDiag()
  }

  /** 폰 진단 화면용 상태 복사본(v0.2.1) */
  getDiagnostics(): PluginDiag {
    return { ...this.diag, errors: [...this.diag.errors] }
  }

  /**
   * 현재 이동 화면의 이미지 컨테이너 픽셀(4-bit gray, 0..15) — 미리보기·검증용.
   * 실제 전송에 쓰는 것과 같은 렌더 함수(renderDialGray4·renderSketchGray4)의 출력이다.
   */
  previewImages(): Array<{ id: number; name: string; w: number; h: number; pixels: Uint8Array }> {
    const out: Array<{ id: number; name: string; w: number; h: number; pixels: Uint8Array }> = []
    if (this.view === 'loading') {
      out.push({ id: CID.loadingArt, name: 'loadingArt', w: LOADING_ART_WIDTH, h: LOADING_ART_HEIGHT, pixels: renderLoadingArtGray4(LOADING_ART_WIDTH, LOADING_ART_HEIGHT) })
    }
    if (this.view === 'move' && this.dialModel) {
      out.push({ id: CID.dial, name: 'dial', w: DIAL_WIDTH, h: DIAL_HEIGHT, pixels: renderDialGray4(this.dialModel) })
    }
    if (this.sketch) {
      out.push({ id: CID.sketch, name: 'sketch', w: SKETCH_WIDTH, h: SKETCH_HEIGHT, pixels: renderFlowDepthFrame(this.sketch, this.flowDepthEffectiveMode(), this.flowDepthFlags()).px })
    }
    return out
  }

  private publishDiag(): void {
    // v0.7.0 — 폴링 횟수는 위치 입력 관리자가 센다
    if (this.source) {
      const st = this.source.stats()
      this.diag.locationPolls = st.polls
      // v0.7.1 F-04 — 스트림 상태·백오프·재구독·최근 1분 BLE 수신 수
      this.diag.locationPhase = st.phase
      this.diag.locationBackoffSec = Math.round(st.backoffMs / 100) / 10
      this.diag.locationResubscribes = st.resubscribes
      this.diag.bleFixesLastMin = this.bleFixesLastMin()
    }
    this.diag.keyHelpAt = this.keyHelpAt
    // v0.9.0 — 폰 나침반 진단 카운터(메모리에서만)
    const cs = this.compassSensorStats
    this.diag.compassEnabled = this.compassEnabled
    this.diag.compassSensorState = cs?.state ?? this.compassSensorState
    this.diag.compassSituation = this.lastCompassResult?.situation ?? 'off'
    this.diag.compassPoseState = this.compassFusion.poseState
    this.diag.compassEventsReceived = cs?.eventsReceived ?? 0
    this.diag.compassEventsAccepted = cs?.eventsAccepted ?? 0
    this.diag.compassEventsRejected = cs?.eventsRejected ?? 0
    this.diag.compassEventsDownsampled = cs?.eventsDownsampled ?? 0
    this.diag.compassListenerCount = cs?.listenerCount ?? 0
    this.diag.compassRetryCount = cs?.retryCount ?? 0
    this.diag.compassMaxRetries = cs?.maxRetries ?? COMPASS_MAX_AUTO_RETRIES
    this.diag.compassTerminalReason = cs?.terminalReason ?? null
    this.diag.compassCooldownCount = this.compassFusion.counters.cooldownEntries
    this.diag.compassInterferenceUntilMs = this.compassFusion.cooldownUntilMs
    this.diag.compassPoseFallbackCount = this.compassFusion.counters.poseFallbacks
    this.diag.compassCalibrationHint = this.compassFusion.calibrationHintAt(this.now().getTime())
    this.diag.compassHeadingRevision = this.heading.compassHeadingRevision
    // v1.2.0 — 적응형 2.5D 약도 진단
    const fdMode = this.flowDepthEffectiveMode()
    this.diag.flowDepthMode = this.flowDepthMode
    this.diag.flowDepthEffectiveMode = fdMode
    this.diag.flowDepthRenderer = flowDepthRendererKind(fdMode, this.flowDepthFlags())
    this.diag.flowDepthEnabled = this.flowDepthActive()
    // v1.4.0 — 준비 상태·모드 배지 진단(화면 표시는 moveSpec 이 같은 헬퍼로 직접 문구를 만든다)
    this.diag.flowDepthMapState = this.flowDepthMapPreparing() ? 'INITIALIZING' : 'READY'
    this.diag.flowDepthBadge = this.flowDepthBadgeText()
    // v1.4.1 — 지도 준비 단계 · 라벨 글리프 폴백 진단(메모리만)
    this.diag.mapReadiness = this.mapReadinessPhase()
    const ls = labelFallbackStats()
    this.diag.labelFallbackUnsupported = ls.unsupported
    this.diag.labelFallbackAlt = ls.altUsed
    this.diag.labelFallbackLast = ls.lastUnsupported
    // v1.4.2(diagCountersV1) — 화면 적용·복구 상세(선택 중첩 객체 · 렌더/추가 BLE 0 · 폰 진단만)
    if (this.diagCountersOn()) {
      this.rh.displayConfidence = this.displayConfidence
      this.rh.recoveryState = this.recoveryState
      this.rh.consecutiveRenderFailures = this.consecutiveRenderFailures
      this.rh.renderRetryCount = this.renderRetryCount
      this.diag.renderHealth = { ...this.rh }
    } else {
      this.diag.renderHealth = undefined
    }
    if (!this.deps.onDiag) return
    try {
      this.deps.onDiag({ ...this.diag, errors: [...this.diag.errors] })
    } catch {
      /* 진단 표시 실패는 앱 동작에 영향을 주지 않는다 */
    }
  }

  private recordError(where: string, e: unknown): void {
    // v0.4.0 — 오류 원문에 API 키·헤더·쿼리 토큰이 섞이지 않게 전역 마스킹
    const msg = redactSecrets(`${where}: ${errorText(e)}`, this.knownRoutingKeys())
    if (!this.diag.errors.includes(msg)) this.diag.errors.push(msg)
    if (this.diag.errors.length > 12) this.diag.errors.splice(0, this.diag.errors.length - 12)
    this.publishDiag()
  }

  private knownRoutingKeys(): string[] {
    return [this.routingSettings.getKey('ors'), this.routingSettings.getKey('tmap')].filter((k): k is string => !!k)
  }

  /**
   * 도보 경로를 지금 보낼 수 있는가 — v0.6.3: 모드가 'key'(본인 키로 실제 도보 경로)이고
   * 동의 + 선택한 provider 키가 모두 있어야 한다. 'basic'(기본 직선 안내) 모드에서는 키를 보유해도 false —
   * 외부 도보 경로 API 호출 0회.
   */
  private routingAvailable(): boolean {
    return (
      this.routingSettings.mode === 'key' &&
      this.routingSettings.hasConsent() &&
      this.routingSettings.hasKey(this.routingSettings.provider)
    )
  }

  /**
   * v0.6.3 LN-02 — 폰에서 도보 경로 설정이 바뀌면 즉시 반영한다.
   *  · 'key' → 'basic' 전환: 진행 중인 ORS/TMAP 요청을 즉시 취소하고(늦은 응답은 requestId·routeRequestSeq 불일치로 버린다)
   *    경로 화면은 기본 직선 안내로 되돌린다. 키는 삭제하지 않는다.
   * v0.7.1 F-05 — 수명 분리: 설정 세대·동의 세대·provider·키·모드가 바뀌면 진행 중 요청만 취소한다(활성 경로는 유지).
   *  · 키 삭제·동의 철회·provider 변경 뒤에는 새 요청을 보내지 않고, 늦게 도착한 응답도 폐기된다.
   * v0.7.1 F-14 — 키 저장/삭제·설정 변경은 이동 화면(힌트·직선 배지)에 즉시 반영된다(반영 시점 계약).
   */
  async applyRoutingMode(): Promise<void> {
    const pending = this.pendingRequest
    const available = this.routingAvailable()
    const pendingInvalid = pending != null && !this.pendingRequestStillValid(pending)
    if (pendingInvalid || (pending != null && !available)) this.cancelPendingRequestInternal()
    const modeBasic = this.routingSettings.mode !== 'key'
    if (modeBasic) {
      if (this.routeStatus !== 'requesting' && !this.routeActive()) {
        this.routingManager.cancelRoute()
        if (this.view === 'move') await this.renderPage()
        this.publishDiag()
        return
      }
      this.routeRequestSeq++
      this.routingManager.cancelRoute()
      this.pendingRequest = null
      const entry = this.selectedEntry()
      this.resetRouteState()
      if (this.view === 'move' && entry) {
        this.routeRevision++
        this.engine.resetTrip('straight')
        await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
        await this.renderPage()
      }
      this.publishDiag()
      return
    }
    // 모드 key — 키 저장/삭제·provider 변경·동의 철회를 안경 화면(힌트·배지)에 즉시 반영
    // v0.7.1 F-14 — 키/동의 부족(`no_key`)으로 폴백 중이었다면 키가 생긴 순간 폴백을 풀고 `탭: 경로 탐색`으로 되돌린다
    if (this.routeStatus === 'fallback' && this.routeFallbackKind === 'no_key' && this.routingAvailable()) {
      this.routeStatus = 'idle'
      this.routeFallbackKind = null
      this.routeFallbackAt = 0
    }
    if (this.view === 'move') await this.renderPage()
    this.publishDiag()
  }

  /** v0.7.1 F-05 — 진행 중 요청이 지금 설정(설정 세대·동의 세대·provider·키·모드)과 여전히 일치하는가 */
  private pendingRequestStillValid(p: NonNullable<ToiletGlassesPlugin['pendingRequest']>): boolean {
    return (
      p.id === this.routeRequestSeq &&
      p.tripEpoch === this.tripEpoch &&
      p.navEpoch === this.navEpoch &&
      p.settingsRevision === this.routingSettings.revision &&
      p.consentRevision === this.routingSettings.consentRevision &&
      p.provider === this.routingSettings.provider &&
      this.routingSettings.mode === 'key' &&
      this.routingSettings.hasConsent() &&
      this.routingSettings.hasKey(p.provider)
    )
  }

  /**
   * v0.7.1 F-01 — 진행 중 경로 요청만 취소한다(활성 경로·이동 세션은 그대로).
   * 늦은 응답은 routeRequestSeq·requestId 가드로 폐기되고, 다음 요청은 정상 동작한다.
   */
  private cancelPendingRequestInternal(): void {
    if (this.routeStatus !== 'requesting') {
      this.pendingRequest = null
      return
    }
    this.routeRequestSeq++
    this.routingManager.cancelRoute()
    this.pendingRequest = null
    this.routeStatus = this.routeStatusBeforeRequest
  }

  /** heading 이 신선할 때만(>30초 아니면 null) 값 — 아니면 절대 방위(북쪽 고정) 기준 */
  private freshHeadingOf(loc: AppLocationLike | null): number | null {
    if (!loc) return null
    if (!headingIsFresh(loc, this.now().getTime())) return null
    const h = loc.heading
    return typeof h === 'number' && Number.isFinite(h) ? ((h % 360) + 360) % 360 : null
  }

  /**
   * v0.8.1 — 방향 상태 갱신: 위치 추정기 결과(motion·quality)와 원시 fix 를 HeadingEngine 에 넘긴다.
   *  - 최단각 보간(α≤0.55) · turn-detector 2-fix 스냅 · 상태 머신(TRACKING/HOLD/NORTH/RECOVERING).
   *  - 스냅·방향 기준(▲↔◎) 전환은 긴급 다이얼 갱신 대상(하한 1,000ms)으로 표시한다.
   *  - flags.headingEngineV2=false 이면 v0.8.0 원형 EMA 경로로 롤백한다.
   */
  private updateHeading(loc: AppLocationLike | null, est: Estimate | null, nowMs: number = this.now().getTime()): void {
    if (!loc) return
    if (!this.flags.headingEngineV2) {
      this.updateHeadingLegacy(loc)
      return
    }
    // v0.9.0 — 나침반 융합 평가(정지·저속 + 손에 든 폰일 때만 관측 생성). 원시 fix.heading 은 읽기만 한다
    if (this.flags.compassFusionV1 && this.compassEnabled) this.evaluateCompass(nowMs, loc, est)
    const compassControls = this.flags.compassFusionV1 && this.compassEnabled && this.heading.compassActiveAt(nowMs)
    const prevMode = this.heading.mode
    const prevShown = this.heading.headingDeg != null
    const snap = this.heading.update(
      {
        lat: loc.latitude,
        lon: loc.longitude,
        // v0.9.0 — 융합이 방향을 맡는 동안 GNSS 관측 가중치 0(원시 fix.heading 은 덮어쓰지 않고 엔진에도 넘기지 않는다)
        heading: compassControls ? null : typeof loc.heading === 'number' && Number.isFinite(loc.heading) ? loc.heading : null,
        speed: typeof loc.speed === 'number' && Number.isFinite(loc.speed) ? loc.speed : null,
        accuracy:
          est?.accuracy ??
          (typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > 0 ? loc.accuracy : null),
        timestamp: loc.timestamp ?? null,
        motion: est?.motion ?? 'unknown',
        quality: est?.quality ?? 'unknown',
      },
      nowMs,
    )
    const shown = snap.headingDeg != null
    if (snap.snapped || shown !== prevShown || (prevMode === 'north' && snap.mode === 'tracking')) {
      this.dialUrgentPending = true
    }
  }

  /** v0.8.0 이하 롤백 경로 — 원형 EMA(α=0.3) + 복구 연속 2회 + 만료 즉시 north-up */
  private updateHeadingLegacy(loc: AppLocationLike | null): void {
    const raw = this.freshHeadingOf(loc)
    if (raw == null) {
      if (this.headingActive) this.headingLost = true
      else if (this.headingSmoothed != null) this.headingLost = true
      this.headingActive = false
      this.headingSmoothed = null
      this.headingValidRun = 0
      this.headingSeed = null
      return
    }
    if (this.headingActive) {
      this.headingSmoothed = smoothHeading(this.headingSmoothed, raw)
      this.headingValidRun++
      return
    }
    if (!this.headingLost) {
      // 최초 수신
      this.headingActive = true
      this.headingSmoothed = raw
      this.headingValidRun = 1
      return
    }
    this.headingValidRun++
    if (this.headingValidRun === 1) this.headingSeed = raw
    if (this.headingValidRun >= HEADING_RECOVER_FIXES) {
      this.headingActive = true
      this.headingSmoothed = smoothHeading(this.headingSeed ?? raw, raw)
      this.headingSeed = null
      this.headingLost = false
    }
  }

  /** 화면에 쓸 heading 스냅샷 — v0.8.1 은 엔진의 표시 방향(NORTH/RECOVERING 이면 null → north-up) */
  private currentHeading(): number | null {
    if (!this.flags.headingUp) return null
    if (!this.flags.headingEngineV2) {
      if (!this.headingActive || this.headingSmoothed == null) return null
      if (!headingIsFresh(this.location, this.now().getTime())) return null
      return this.headingSmoothed
    }
    return this.heading.headingDeg
  }

  private noteLocationFix(loc: AppLocationLike): void {
    this.diag.location = 'ok'
    this.diag.locationError = null
    this.diag.locationAccuracyM =
      typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) ? loc.accuracy : this.diag.locationAccuracyM
    this.diag.locationUpdates++
    // v0.6.5 — 마지막 위치 수신 시각(백업 폴링은 이 시각으로부터 2초 이상 새 푸시가 없을 때만 호출한다)
    this.lastLocationFixAt = this.now().getTime()
    this.diag.lastLocationFixAt = this.lastLocationFixAt
    // v0.9.4 — 픽스가 올 때마다 끊김 감시 타이머 재장전(30초)
    this.scheduleStaleWatch()
  }

  private langOf() {
    return glassesLanguage(this.lang)
  }

  private messageLines(): string[] {
    const lines = [t(this.langOf(), this.messageMain)]
    if (this.messageSub) lines.push(t(this.langOf(), this.messageSub))
    return lines
  }

  private showMessage(main: MessageKey, sub: MessageKey | null, action: MessageAction = 'retry'): void {
    const changed = this.view !== 'message' || this.messageMain !== main || this.messageSub !== sub || this.messageAction !== action
    if (this.view === 'move') {
      this.source.stopSession()
      // v0.7.1 F-01 — 이동 세션을 떠나는 안내 화면 전환은 trip 도 종료한다
      this.endTrip()
    }
    this.messageMain = main
    this.messageSub = sub
    this.messageAction = action
    this.view = 'message'
    if (changed) this.pageEpoch++
    // v0.5.4 UX-07 — `주변에 없음` 이면 자동 재검색 기준(위치·시각)을 잡아 둔다
    if (main === 'noNearby' || main === 'noNearbyAll') this.armNoNearbyAnchor()
    else this.noNearbyAnchor = null
  }

  /** 주변에 없음 자동 재검색 기준을 현재 위치·시각으로 잡는다(탭·확장 포함 모든 경로에서 같은 기준) */
  private armNoNearbyAnchor(): void {
    const loc = this.location
    this.noNearbyAnchor = loc ? { lat: loc.latitude, lon: loc.longitude, at: this.now().getTime() } : null
  }

  /** v0.5.4 UX-07 — `주변에 없음` 상태에서 이동 100m 이상 + 15초 경과면 자동 재검색(반경·확장 유지, 도보 API 호출 없음) */
  private shouldResearchNoNearby(loc: AppLocationLike): boolean {
    const a = this.noNearbyAnchor
    if (!a) return false
    const nowMs = this.now().getTime()
    if (nowMs - a.at < this.noNearbyResearchMs) return false
    return haversineM(a.lat, a.lon, loc.latitude, loc.longitude) >= this.noNearbyResearchM
  }

  /** 시작 — createStartUpPageContainer 는 정확히 1회 호출(실패하면 재시도 후 폰 진단 화면에 오류를 남긴다) */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.stopped = false
    if (!this.routingLoaded) {
      try {
        await this.routingSettings.load()
        this.routingLoaded = true
      } catch (e) {
        this.recordError('routingSettings', e)
      }
    }
    // v1.0.0(#6) — 나침반 1회 안내 카드를 이미 보여 줬는지(1비트만 저장)
    if (this.flags.compassPrompt !== false && !this.compassPromptShown) await this.loadCompassPromptShown()
    this.unsubscribers.push(
      this.bridge.onEvenHubEvent((ev) => {
        void this.handleEvent(ev).catch((e) => this.recordError('handleEvent', e))
      }),
    )
    if (this.bridge.onAppLocationChanged) {
      this.unsubscribers.push(this.bridge.onAppLocationChanged((loc) => this.source.notifyPush(loc as AppLocationLike)))
    }
    this.location = this.deps.initialLocation ?? null
    if (this.location) {
      this.applyFixState(this.location, this.now().getTime())
      this.source.seedFixAt(this.now().getTime())
    }
    // v0.7.1 F-16 — 로딩 안내(오프라인 도로 팩 권장)는 첫 실행·팩 미설치·해외일 때만 보인다(호출자가 판단)
    if (this.deps.showLoadingNotice) {
      try {
        this.loadingNoticeVisible = (await this.deps.showLoadingNotice()) !== false
      } catch {
        this.loadingNoticeVisible = true
      }
    }
    this.view = 'loading'
    this.diag.view = 'loading'
    this.publishDiag()

    // 첫 화면(로딩) — 생성 결과 코드를 확인한다(0 이 아니면 재시도, 그래도 실패하면 폰 진단 화면이 오류를 보여 준다)
    const created = await this.renderPage()
    if (!created) return

    let startErrorText: string | null = null
    try {
      if (!this.location && this.bridge.getAppLocation) {
        const loc = await this.source.requestOnce('start', this.guideFirstRequestMs)
        if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
          this.applyFixState(loc as AppLocationLike, this.now().getTime())
          this.source.seedFixAt(this.now().getTime())
        } else if (!loc) {
          startErrorText = this.source.lastError()?.text ?? null
        }
      }
      if (this.bridge.startAppLocationUpdates) {
        const started = await this.bridge.startAppLocationUpdates({ intervalMs: LOCATION_UPDATE_INTERVAL_MS, distanceFilter: LOCATION_DISTANCE_FILTER_M }).catch((e) => {
          this.diag.locationError = errorText(e)
          startErrorText = startErrorText ?? this.diag.locationError
          return false
        })
        this.diag.locationUpdatesActive = started !== false
      }
    } catch (e) {
      // 위치 실패는 아래에서 안내로 처리
      this.diag.locationError = errorText(e)
      startErrorText = startErrorText ?? this.diag.locationError
    }
    if (this.location) {
      this.diag.location = 'ok'
      this.publishDiag()
      await this.loadAndRenderList()
      return
    }
    this.diag.location = 'unavailable'
    this.publishDiag()
    // v0.9.4 — 4초 안에 위치가 없다고 바로 오류 카드(`위치를 찾을 수 없음`)로 보내지 않는다.
    //  `위치 잡는 중…` 안내 카드 뒤 자동 재시도(3초 간격 · 최대 5회/15초)로 이어 가고,
    //  그쳤는데도 위치가 없으면 `폰에서 앱을 한 번 열어 주세요` 카드, 권한 오류면 `위치 권한이 꺼져 있어요` 카드.
    await this.beginLocationGuide({ errText: startErrorText })
  }

  // ------------------------------------------------------------------------- v0.9.4 단독 실행 안내 상태 머신
  /** 안내 카드 상태로 전환(문구·힌트·다음 행동은 LOCATION_GUIDE_CARDS 단일 출처) */
  private async showLocationGuide(state: LocationGuideCardState): Promise<void> {
    const card = LOCATION_GUIDE_CARDS[state]
    this.locationGuide = state
    this.showMessage(card.main, card.hint, card.action)
    await this.renderPage()
  }

  private clearGuideTimer(): void {
    if (this.guideTimer) clearTimeout(this.guideTimer)
    this.guideTimer = null
  }

  /** 안내 상태를 끝내고 일반 화면 흐름으로 돌아간다(늦은 재시도 응답은 guideEpoch 로 무시) */
  private clearLocationGuide(): void {
    this.guideEpoch++
    this.clearGuideTimer()
    this.locationGuide = 'none'
  }

  /**
   * v0.9.4 — 단독 실행 안내 시작: `위치 잡는 중…` 카드를 띄우고 자동 재시도 루프를 건다.
   *  · errText 가 권한 오류를 가리키면 곧바로 `위치 권한이 꺼져 있어요` 카드(자동 재시도 없음 — 탭하면 재시도).
   *  · 이미 위치가 있으면 카드 없이 목록으로 간다.
   */
  private async beginLocationGuide(opts: { forcePermission?: boolean; errText?: string | null } = {}): Promise<void> {
    if (this.hasUsableLocation()) {
      this.clearLocationGuide()
      await this.loadAndRenderList()
      return
    }
    this.guideEpoch++
    const epoch = this.guideEpoch
    this.clearGuideTimer()
    this.guideStartedAt = this.now().getTime()
    this.guideAttempts = 0
    const permission = opts.forcePermission === true || classifyLocationError(opts.errText) === 'permission'
    if (permission) {
      await this.showLocationGuide('permission')
      return
    }
    await this.showLocationGuide('locating')
    this.scheduleGuideRetry(epoch)
  }

  private scheduleGuideRetry(epoch: number): void {
    this.clearGuideTimer()
    const t = setTimeout(() => {
      this.guideTimer = null
      void this.runGuideAttempt(epoch)
    }, Math.max(1, this.guideRetryIntervalMs))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.guideTimer = t
  }

  /** v0.9.4 — 자동 재시도 1회: 성공 → 목록 · 권한 오류 → 권한 카드 · 시간/횟수 초과 → 폰 먼저 열기 카드 */
  private async runGuideAttempt(epoch: number): Promise<void> {
    if (!this.started || epoch !== this.guideEpoch || this.locationGuide === 'none') return
    this.guideAttempts++
    let loc: AppLocationLike | null = null
    try {
      loc = (await this.source.requestOnce('start', this.guideRetryRequestMs)) as AppLocationLike | null
    } catch {
      loc = null
    }
    if (!this.started || epoch !== this.guideEpoch) return
    if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
      const nowMs = this.now().getTime()
      this.applyFixState(loc, nowMs)
      this.source.seedFixAt(nowMs)
      this.diag.location = 'ok'
      this.publishDiag()
      this.clearLocationGuide()
      await this.loadAndRenderList()
      return
    }
    if (classifyLocationError(this.source.lastError()?.text ?? null) === 'permission') {
      this.clearGuideTimer()
      this.guideEpoch++
      await this.showLocationGuide('permission')
      return
    }
    const elapsed = this.now().getTime() - this.guideStartedAt
    if (startRetryExhausted(this.guideAttempts, elapsed, this.guideMaxAttempts, this.guideRetryTotalMs)) {
      this.clearGuideTimer()
      this.guideEpoch++
      await this.showLocationGuide('phoneFirst')
      return
    }
    this.scheduleGuideRetry(epoch)
  }

  /** v0.9.4 — 안내 카드에서 탭: 재시도 루프를 처음부터 다시 시작(위치가 이미 있으면 목록) */
  private async restartLocationGuide(): Promise<PluginEventResult> {
    if (this.hasUsableLocation()) {
      this.clearLocationGuide()
      await this.loadAndRenderList()
      return 'retried'
    }
    await this.beginLocationGuide({})
    return 'retried'
  }

  /**
   * 앱이 다시 포그라운드로 돌아왔을 때(v0.2.1) — Even Hub 문서: 백그라운드에서 위치 스트림이 끊길 수 있다.
   * 위치 갱신을 다시 구독하고, 현재 위치를 받아 지금 화면을 갱신한다.
   */
  async handleResume(): Promise<void> {
    if (!this.created) return
    try {
      // v1.4.2 — 유효 resume: 이전 복구 세대 무효화 · 자동 재시도 상한(중단) 상태도 다시 연다
      if (this.v142('rebuildRecoveryV1')) {
        this.recoveryGeneration++
        this.cancelRenderRetryTimer()
        this.renderRetryCount = 0
        this.firstFailureAt = 0
        this.pendingIntent = null
        if (this.recoveryState !== 'applying') this.recoveryState = 'idle'
        this.userIntentPending = true
        this.renderReason = 'resume'
      }
      // v1.1.3(F-05) — 화면을 꺼 둔 동안의 시간 간격을 카메라 앵커 타이머에 합산하지 않는다(복귀 첫 fix dt=0)
      this.routeCameraAnchor.breakContinuity()
      if (this.bridge.startAppLocationUpdates) {
        const started = await this.bridge.startAppLocationUpdates({ intervalMs: LOCATION_UPDATE_INTERVAL_MS, distanceFilter: LOCATION_DISTANCE_FILTER_M }).catch((e) => {
          this.diag.locationUpdatesActive = false
          this.recordError('startAppLocationUpdates(resume)', e)
          return false
        })
        this.diag.locationUpdatesActive = started !== false
      }
      // v0.7.0 — single-flight 관리자로 최신 위치 1회(이미 진행 중인 요청이 있으면 공유한다)
      const loc = await this.source.requestOnce('resume', 4000)
      if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) await this.onLocation(loc as AppLocationLike)
      else await this.onResumeWithoutFix()
      this.publishDiag()
    } catch (e) {
      this.recordError('handleResume', e)
    }
  }

  /** v0.9.4 — 백그라운드 복귀 뒤에도 위치를 못 받았을 때: 최근 픽스가 있으면 `마지막 위치 기준` 목록, 없으면 안내 카드 */
  private async onResumeWithoutFix(): Promise<void> {
    if (this.view !== 'list' && this.view !== 'detail') return
    const nowMs = this.now().getTime()
    if (this.location && this.lastFixUsable(nowMs)) {
      await this.enterStaleMode()
      return
    }
    if (this.locationGuide === 'none') await this.beginLocationGuide({})
  }

  // ------------------------------------------------------------------------- v0.9.4 절충안 — `마지막 위치 기준` 목록
  private lastFixUsable(nowMs: number = this.now().getTime()): boolean {
    return isLastFixUsable(this.lastLocationFixAt, nowMs, this.lastFixMaxAgeMs)
  }

  /** 지금 기준으로 쓸 수 있는 위치가 있는가(세션 메모리 · 10분 이내) */
  private hasUsableLocation(nowMs: number = this.now().getTime()): boolean {
    return this.location != null && this.lastFixUsable(nowMs)
  }

  private clearStaleTimers(): void {
    if (this.staleRetryTimer) clearTimeout(this.staleRetryTimer)
    this.staleRetryTimer = null
    if (this.staleWatchTimer) clearTimeout(this.staleWatchTimer)
    this.staleWatchTimer = null
  }

  /** 새 픽스가 들어올 때마다 끊김 감시 타이머를 다시 건다(기본 30초 — LAST_FIX_STALE_MS) */
  private scheduleStaleWatch(delayMs: number = this.lastFixStaleMs): void {
    if (this.staleWatchTimer) clearTimeout(this.staleWatchTimer)
    this.staleWatchTimer = null
    if (!this.started || this.lastLocationFixAt <= 0) return
    const t = setTimeout(() => {
      this.staleWatchTimer = null
      void this.onStaleWatch()
    }, Math.max(1, delayMs))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.staleWatchTimer = t
  }

  private async onStaleWatch(): Promise<void> {
    if (!this.started || this.lastLocationStale || this.lastLocationFixAt <= 0) return
    const nowMs = this.now().getTime()
    const gap = nowMs - this.lastLocationFixAt
    if (gap < this.lastFixStaleMs) {
      this.scheduleStaleWatch(this.lastFixStaleMs - gap)
      return
    }
    if (this.view !== 'list' && this.view !== 'detail') {
      // 이동 화면은 자체 위치 상태(`위치 보정 중` 등) · 메시지는 안내 카드가 담당한다 — 다음 주기에 다시 본다
      this.scheduleStaleWatch(this.lastFixStaleMs)
      return
    }
    await this.checkLocationStale(nowMs)
  }

  /**
   * v0.9.4 — 위치가 끊겼는지 평가한다(끊김 감시 타이머 · 복귀 · 테스트에서 호출).
   *  먼저 조용히 1회 재확보(프로브)를 시도하고 — 정지 중이라 푸시가 없었을 뿐이면 그것으로 끝 —
   *  실패하면 마지막 픽스(10분 이내) 기준 목록으로 전환한다. 마지막 픽스도 오래됐으면 안내 카드로 돌아간다.
   */
  async checkLocationStale(nowMs: number = this.now().getTime()): Promise<boolean> {
    if (!this.started || this.lastLocationFixAt <= 0) return false
    if (this.lastLocationStale) return true
    if (nowMs - this.lastLocationFixAt < this.lastFixStaleMs) return false
    if (this.staleProbeInFlight) return false
    this.staleProbeInFlight = true
    let loc: AppLocationLike | null = null
    try {
      loc = (await this.source.requestOnce('manual', this.staleProbeTimeoutMs)) as AppLocationLike | null
    } catch {
      loc = null
    }
    this.staleProbeInFlight = false
    if (!this.started) return false
    if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
      await this.onLocation(loc)
      return false
    }
    if (!this.hasUsableLocation()) {
      await this.staleExpired()
      return false
    }
    await this.enterStaleMode()
    return true
  }

  /** v0.9.4 — 절충안 전환: 마지막 픽스 기준 목록 + 배지 + 백그라운드 재확보 루프 */
  private async enterStaleMode(): Promise<void> {
    if (!this.hasUsableLocation()) {
      await this.staleExpired()
      return
    }
    const was = this.lastLocationStale
    this.lastLocationStale = true
    this.startStaleRetryLoop()
    if (!was) {
      this.rh.staleEnterCount++
      this.renderReason = 'stale'
      if (this.view === 'list' || this.view === 'detail') await this.renderPage()
      else if (this.view === 'message' && this.locationGuide === 'none') await this.loadAndRenderList()
    }
  }

  private clearStaleMode(): void {
    if (this.staleRetryTimer) clearTimeout(this.staleRetryTimer)
    this.staleRetryTimer = null
    if (this.lastLocationStale) this.rh.staleExitCount++
    this.lastLocationStale = false
  }

  private startStaleRetryLoop(): void {
    if (this.staleRetryTimer || !this.lastLocationStale) return
    this.scheduleStaleRetry()
  }

  private scheduleStaleRetry(): void {
    if (this.staleRetryTimer) clearTimeout(this.staleRetryTimer)
    this.staleRetryTimer = null
    if (!this.started || !this.lastLocationStale) return
    const t = setTimeout(() => {
      this.staleRetryTimer = null
      void this.staleRetryTick()
    }, Math.max(1, this.staleRetryIntervalMs))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.staleRetryTimer = t
  }

  /** 끊긴 동안 3초마다 백그라운드 재확보 1회 — 새 픽스가 오면 onLocation 이 배지를 지운다 */
  private async staleRetryTick(): Promise<void> {
    if (!this.started || !this.lastLocationStale) return
    if (!this.lastFixUsable(this.now().getTime())) {
      await this.staleExpired()
      return
    }
    if (this.staleRetryInFlight) {
      this.scheduleStaleRetry()
      return
    }
    this.staleRetryInFlight = true
    let loc: AppLocationLike | null = null
    try {
      loc = (await this.source.requestOnce('manual', this.staleRetryRequestMs)) as AppLocationLike | null
    } catch {
      loc = null
    }
    this.staleRetryInFlight = false
    if (!this.started || !this.lastLocationStale) return
    if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
      await this.onLocation(loc)
      return
    }
    this.scheduleStaleRetry()
  }

  /** v0.9.4 — `마지막 위치 기준` 목록에서 상태 줄 탭 · 새로고침: 지금 바로 1회 재확보(실패하면 3초 루프 계속) */
  private async manualStaleRetry(): Promise<PluginEventResult> {
    if (!this.lastLocationStale) return 'ignored'
    this.markUserIntent()
    this.listForceRefresh = true
    this.listTapAt = 0
    if (this.staleRetryTimer) clearTimeout(this.staleRetryTimer)
    this.staleRetryTimer = null
    let loc: AppLocationLike | null = null
    try {
      loc = (await this.source.requestOnce('manual', this.staleRetryRequestMs)) as AppLocationLike | null
    } catch {
      loc = null
    }
    if (!this.lastLocationStale) return 'updated' // 응답 도중 푸시로 새 픽스가 온 경우
    if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
      await this.onLocation(loc)
      return 'updated'
    }
    if (!this.lastFixUsable(this.now().getTime())) {
      await this.staleExpired()
      return 'ignored'
    }
    this.scheduleStaleRetry()
    await this.renderPage()
    return 'ignored'
  }

  /** 마지막 픽스(10분)도 지났다 — 절충안 종료: `폰에서 앱을 한 번 열어 주세요` 안내 카드로 돌아간다 */
  private async staleExpired(): Promise<void> {
    this.clearStaleMode()
    if (this.locationGuide !== 'none') return
    this.guideEpoch++
    this.clearGuideTimer()
    this.guideStartedAt = this.now().getTime()
    this.guideAttempts = 0
    await this.showLocationGuide('phoneFirst')
  }

  stop(): void {
    for (const u of this.unsubscribers) {
      try {
        u()
      } catch {
        /* ignore */
      }
    }
    this.unsubscribers = []
    if (this.unlockTimer) clearTimeout(this.unlockTimer)
    this.unlockTimer = null
    if (this.imageTimer) clearTimeout(this.imageTimer)
    this.imageTimer = null
    if (this.renderRetryTimer) clearTimeout(this.renderRetryTimer)
    this.renderRetryTimer = null
    // v1.4.2 — stop: 복구 세대 무효화 · 워치독 정리 · 화면 세션 전체 초기화
    this.recoveryGeneration++
    if (this.watchdogTimer) clearTimeout(this.watchdogTimer)
    this.watchdogTimer = null
    this.sdkOpTimedOut = false
    this.resetScreenSession()
    if (this.fastTextWakeTimer) clearTimeout(this.fastTextWakeTimer)
    this.fastTextWakeTimer = null
    if (this.routeNoticeTimer) clearTimeout(this.routeNoticeTimer)
    this.routeNoticeTimer = null
    this.stopLoadingDots()
    this.clearLocationGuide()
    this.clearStaleTimers()
    this.clearStaleMode()
    this.source.dispose()
    this.exitPending = false
    this.clearExitTimers()
    this.resetMapReadiness()
    this.transitionInFlight = 0
    this.queuedInput = null
    this.actionLocks.clear()
    this.pendingImages.clear()
    this.viewSwitchUrgent = false
    this.userActionRender = false
    this.pendingLocation = null
    this.renderDirty = false
    for (const w of this.renderWaiters) w.resolve(false)
    this.renderWaiters = []
    this.cancelRoadFetch()
    this.routingManager.cancelRoute()
    // v0.7.1 F-01·F-05 — 종료 시 진행 중 요청·이동 세션의 늦은 응답을 모두 무효화한다
    this.tripEpoch++
    this.routeRequestSeq++
    this.pendingRequest = null
    this.resyncing = false
    this.hiddenRisk = false
    this.criticalStatus = null
    this.stopped = true
    this.syncNavigationActivity()
    void this.bridge.stopAppLocationUpdates?.().catch(() => false)
  }

  // lockFor 는 v1.4.1 §v141 헬퍼로 이동(C10 세대 토큰 + lockQueueV1 전역 잠금 폐지)

  /** 데이터 단계 진단 값 갱신(폰 진단 화면) — v0.5.4 UX-10 진단 문구도 화면 언어를 따른다 */
  private noteDataResult(res: LoadedFacilities, radiusM: number): void {
    const T = diagText(this.lang)
    this.diag.dataFacilities = res.facilities.length
    const km = String(Math.round((radiusM / 1000) * 10) / 10)
    const parts: string[] = [T.dataFacilities(res.facilities.length), T.dataRadius(km)]
    const regionText = res.regions && res.regions.length > 0 ? res.regions.join('+') : res.region
    if (regionText) parts.push(T.dataRegion(regionText))
    if (res.layersLoaded && res.layersLoaded.length > 0) parts.push(T.dataLayers(res.layersLoaded.join('+')))
    if (res.sourcesUsed && res.sourcesUsed.length > 0) parts.push(T.dataSources(res.sourcesUsed.join('+')))
    this.dataDetailParts = {
      n: res.facilities.length,
      km,
      regionText: regionText ?? undefined,
      layers: res.layersLoaded && res.layersLoaded.length > 0 ? res.layersLoaded.join('+') : undefined,
      sources: res.sourcesUsed && res.sourcesUsed.length > 0 ? res.sourcesUsed.join('+') : undefined,
    }
    this.diag.dataDetail = parts.join(' · ')
    this.diag.dataError = res.errors && res.errors.length > 0 ? res.errors.join(' | ') : null
    this.diag.data = res.facilities.length === 0 ? 'empty' : 'ok'
  }

  private async loadAndRenderList(): Promise<void> {
    const loc = this.location
    if (!loc) {
      this.diag.data = 'skipped'
      this.diag.dataDetail = diagText(this.lang).dataNoLocation
      this.publishDiag()
      this.showMessage('locationUnavailable', 'locationUnavailableSub', 'location')
      await this.renderPage()
      return
    }
    // v0.9.4 — 목록으로 넘어가면 단독 실행 안내 상태는 끝난다
    if (this.locationGuide !== 'none') this.clearLocationGuide()
    const gen = ++this.requestSeq
    const epoch = this.navEpoch
    try {
      this.diag.data = 'pending'
      this.diag.dataDetail = diagText(this.lang).dataRequesting(String(Math.round(this.searchRadiusM / 100) / 10))
      this.publishDiag()
      const res = await this.deps.loadFacilities(loc.latitude, loc.longitude, this.searchRadiusM)
      if (gen !== this.requestSeq || this.navEpoch !== epoch) return // 늦게 온 옛 응답은 버린다(새 요청·화면 이동)
      this.region = res.region
      this.noteDataResult(res, this.searchRadiusM)
      this.facilities = res.facilities.filter((f) => !isExcludedAccess(f))
      this.loadedCenter = { lat: loc.latitude, lon: loc.longitude }
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (this.entries.length === 0) {
        if (!this.expanded) {
          this.showMessage('noNearby', 'noNearbySub', 'expand')
        } else {
          this.showMessage('noNearbyAll', 'noNearbyAllSub', 'retry')
        }
        await this.renderPage()
        return
      }
      if (this.view !== 'list') this.pageEpoch++
      if (this.view === 'move') this.source.stopSession()
      this.view = 'list'
      this.noNearbyAnchor = null
    } catch (e) {
      if (gen !== this.requestSeq || this.navEpoch !== epoch) return
      this.entries = []
      this.diag.data = 'error'
      this.diag.dataError = errorText(e)
      this.showMessage('loadError', 'loadErrorSub')
    }
    await this.renderPage()
  }

  private selectedEntry(): NearbyFacility<DisplayFacility> | null {
    const f = this.selectedFacility
    const loc = this.location
    if (!f || !loc) return null
    return {
      facility: f,
      distanceM: haversineM(loc.latitude, loc.longitude, f.lat, f.lon),
      bearingDeg: bearingDeg(loc.latitude, loc.longitude, f.lat, f.lon),
    }
  }

  /**
   * 위치 갱신 입구(v0.2.1) — 한 번에 하나씩 처리하고 그사이 들어온 값은 최신 것 하나로 합친다.
   * (위치 이벤트가 빠르게 겹칠 때 renderPage/약도 전송이 동시에 돌지 않게)
   */
  private queueLocation(loc: AppLocationLike): void {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    this.pendingLocation = loc
    if (this.locationProcessing) return
    this.locationProcessing = true
    void (async () => {
      try {
        while (this.pendingLocation) {
          const next = this.pendingLocation
          this.pendingLocation = null
          await this.onLocation(next)
        }
      } catch (e) {
        this.recordError('onLocation', e)
      } finally {
        this.locationProcessing = false
      }
    })()
  }

  /** v0.7.0 — 원시 fix 1건을 추정기(②)에 반영하고 화면 기준 위치(this.location)를 추정 위치로 바꾼다 */
  private applyFixState(loc: AppLocationLike, nowMs: number): Estimate | null {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return null
    this.noteLocationFix(loc)
    const est = this.estimator.ingest(loc, nowMs)
    if (!est) return null
    this.lastEstimate = est
    // v0.8.1 — heading 엔진은 추정기 상태(motion·quality)를 함께 받는다(신뢰도·정지 판정) — 거리와 무관하게 매 fix
    this.updateHeading(loc, est, nowMs)
    // v1.1.0(speedProfileV1) — 유효 이동 속도 표본 → 3단계 속도 프로필 자동 전환(WALK/FAST/RUN · 히스테리시스)
    this.updateSpeedProfile(loc, est, nowMs)
    this.location = { ...loc, latitude: est.lat, longitude: est.lon, accuracy: est.accuracy ?? undefined }
    return est
  }

  /**
   * v1.1.0 P0-5 — 속도 표본(GPS speed 또는 위치 차이) → 3단계 프로필.
   *  · 위치 신뢰도가 낮으면(정확도 >25m · 추정기 poor/hold · 이상치) 전환을 보류(hold)한다.
   *  · 플래그 OFF 면 항상 WALK · 속도 없음(v1.0.0 동작).
   */
  private updateSpeedProfile(loc: AppLocationLike, est: Estimate, nowMs: number): void {
    if (this.flags.speedProfileV1 === false) {
      this.speedMps = null
      this.speedReliable = false
      return
    }
    const sample = this.speedSampler.update({
      lat: loc.latitude,
      lon: loc.longitude,
      atMs: nowMs,
      accuracyM: typeof loc.accuracy === 'number' ? loc.accuracy : null,
      gpsSpeedMps: typeof loc.speed === 'number' ? loc.speed : null,
    })
    const qualityOk = est.quality === 'good' || est.quality === 'fair'
    const confidenceOk = sample.reliable && qualityOk && !est.outlierRejected
    this.speedMps = sample.speedMps
    this.speedReliable = confidenceOk
    this.speedTracker.update(sample.speedMps, confidenceOk, nowMs)
    this.estimator.setSpeedProfile(this.speedTracker.profile)
  }

  // ------------------------------------------------------------------------- v1.3.2 지도 깜빡임 완화 P0 5종 (sketchStabilityV2)
  /** v1.3.2 — 마스터(sketchStabilityV2) AND 항목별 롤백 플래그. 항목 OFF → 그 항목만 v1.3.1 동작 */
  private sketchStable(key: keyof Omit<FeatureFlags, never> & string): boolean {
    return this.flags.sketchStabilityV2 !== false && (this.flags as unknown as Record<string, boolean>)[key] !== false
  }

  /** v1.4.1 — 스케줄러에 넘기는 항목별 롤백 플래그 묶음 */
  private sketchStabilityFlags(): Partial<SketchStabilityFlags> {
    return {
      master: this.flags.sketchStabilityV2 !== false,
      heartbeatDecoupled: this.flags.heartbeatDecoupled !== false,
      urgentBudgetReserved: this.flags.urgentBudgetReserved !== false,
      adaptiveSketchInterval: this.adaptiveSketchIntervalEffective,
    }
  }

  // ------------------------------------------------------------------------- v1.4.1 통합 안정성 패치
  /** v1.4.1 — 마스터(inputReliabilityV3) AND 항목별 롤백 플래그. 항목 OFF → 그 항목만 v1.4.0 동작 */
  private v141(key: keyof FeatureFlags & string): boolean {
    return this.flags.inputReliabilityV3 !== false && (this.flags as unknown as Record<string, boolean>)[key] !== false
  }

  // ------------------------------------------------------------------------- v1.4.2 rebuild 복구·목록 안정화·진단 확장
  /**
   * v1.4.2 — 마스터 3분할(rebuildRecoveryV1 · listStabilityV1 · diagCountersV1) + 세부 3종.
   *  · renderBackoffV1 · renderWatchdogV1 은 rebuildRecoveryV1 마스터에, staleLayoutStableV1 은 listStabilityV1 마스터에 속한다.
   *  · 안전 불변조건(비불리언 반환 거부 · 시설 ID 매핑 · 동시 rebuild 금지 · 무한 재시도 금지 최소 상한)은 OFF 에서도 유지한다.
   */
  private v142(key: keyof FeatureFlags & string): boolean {
    const f = this.flags as unknown as Record<string, boolean>
    if (key === 'renderBackoffV1' || key === 'renderWatchdogV1') return this.flags.rebuildRecoveryV1 !== false && f[key] !== false
    if (key === 'staleLayoutStableV1') return this.flags.listStabilityV1 !== false && f[key] !== false
    return f[key] !== false
  }

  /** v1.4.2(diagCountersV1) — 진단 확장 표시 여부(하단 상세·`화면 적용 집계` 문구·Fast 보류 glassesSummary 정정) */
  private diagCountersOn(): boolean {
    return this.flags.diagCountersV1 !== false
  }

  /** v1.4.1(C10) — 기존 lockFor 타이머 취소 + 세대 토큰 확인(이전 타이머가 새 잠금을 풀지 못한다) */
  private lockFor(delayMs: number = this.unlockDelayMs): void {
    // v1.4.1(B1 lockQueueV1) — 전역 400ms 시간 잠금 폐지: 동작별 실행 잠금(actionLocks)·화면 전환 잠금을 쓴다
    if (this.v141('lockQueueV1')) {
      this.locked = false
      return
    }
    this.locked = true
    const token = ++this.lockSeq
    if (this.unlockTimer) clearTimeout(this.unlockTimer)
    this.unlockTimer = setTimeout(() => {
      if (token !== this.lockSeq) return
      this.unlockTimer = null
      this.locked = false
    }, delayMs)
  }

  /** v1.4.1(B1) — 동작별 실행 잠금(이름·유지 시간). 기존 타이머 경쟁 없이 만료 시각만 기록한다 */
  private lockAction(name: string, ms: number = ACTION_LOCK_MS): void {
    this.actionLocks.set(name, Math.max(this.actionLocks.get(name) ?? 0, this.now().getTime() + ms))
  }

  /** v1.4.1(B1) — 동작별 실행 잠금이 걸려 있는가 */
  private actionLocked(name: string): boolean {
    const until = this.actionLocks.get(name)
    if (until == null) return false
    if (this.now().getTime() < until) return true
    this.actionLocks.delete(name)
    return false
  }

  /** v1.4.1(B1) — 화면 전환 중 입력을 화면 세대 종속 최대 1건만 잠시 보관한다(재실행은 같은 세대·TTL 안에서만) */
  private queueInput(event: any): void {
    if (!this.v141('lockQueueV1')) return
    if (event == null) return
    this.queuedInput = { event, pageEpoch: this.pageEpoch, expiresAt: this.now().getTime() + INPUT_QUEUE_TTL_MS }
  }

  /** 전환 종료 뒤 보류 입력 1건을 확인한다 — 화면 세대가 바뀌었거나 TTL 이 지났으면 재실행하지 않고 버린다(C1) */
  private flushQueuedInput(): void {
    const q = this.queuedInput
    if (!q) return
    if (this.transitionInFlight > 0) return
    this.queuedInput = null
    if (this.now().getTime() > q.expiresAt) return
    if (q.pageEpoch !== this.pageEpoch) return
    void this.handleEvent(q.event).catch((e) => this.recordError('handleEvent', e))
  }

  /** v1.4.1 — 화면 전환 진입/종료 표시(중첩 대비 카운터) */
  private beginTransition(): void {
    this.transitionInFlight++
  }

  private endTransition(): void {
    this.transitionInFlight = Math.max(0, this.transitionInFlight - 1)
    if (this.transitionInFlight === 0) this.flushQueuedInput()
  }

  /** v1.4.1(B2 doubleTapGuardV1) — 방금 탭으로 화면이 바뀌었으면 이 시간 동안 더블탭을 무시한다 */
  private armTapGuard(): void {
    if (this.v141('doubleTapGuardV1')) this.tapGuardUntil = this.now().getTime() + DOUBLE_TAP_GUARD_MS
  }

  private tapGuarded(): boolean {
    return this.v141('doubleTapGuardV1') && this.now().getTime() < this.tapGuardUntil
  }

  /** v1.4.1(K3) — 실제 적용에 성공한 화면을 한 번에 커밋한다(lastSpec · displayedEntries · CommittedScreen) */
  private commitAppliedScreen(spec: PageSpec, opts: { entries?: ReadonlyArray<NearbyFacility<DisplayFacility>> } = {}): void {
    const entries = opts.entries ?? (spec.kind === 'list' ? spec.listEntries ?? [] : this.committedScreen?.entries ?? [])
    this.lastSpec = spec
    if (spec.kind === 'list') this.displayedEntries = (spec.listEntries ?? []) as Array<NearbyFacility<DisplayFacility>>
    this.committedScreen = {
      screenId: ++this.screenSeq,
      pageEpoch: spec.pageEpoch ?? this.pageEpoch,
      kind: spec.kind,
      spec,
      entries,
    }
    // v1.4.2 — 성공 커밋: 표시 신뢰도 확인됨 · 자동 재시도 타이머 취소 · 복구 세대 갱신 · 의도 보존 해제
    this.displayConfidence = 'confirmed'
    this.recoveryState = 'idle'
    this.cancelRenderRetryTimer()
    this.recoveryGeneration++
    this.renderRetryCount = 0
    this.firstFailureAt = 0
    this.consecutiveRenderFailures = 0
    this.pendingRequestRetry = false
    this.pendingIntent = null
    this.sdkOpTimedOut = false
    this.lastGoodIntent = { view: this.view, selectedId: this.selectedId, selectedFacility: this.selectedFacility }
  }

  /** 적용 실패·미상 — v1.4.2 는 diff 기준(lastSpec)만 무효화하고 마지막 성공 확인 화면(committedScreen)을 보존한다 */
  private clearAppliedScreen(): void {
    if (this.v142('rebuildRecoveryV1')) {
      this.invalidateDiffBase()
      this.markDisplayUncertain()
      return
    }
    this.lastSpec = null
    this.committedScreen = null
    this.displayConfidence = 'unavailable'
  }

  /** v1.4.2 — 다음 diff 계산 기준(lastSpec)만 무효화한다(다음 적용은 전체 재구축) */
  private invalidateDiffBase(): void {
    this.lastSpec = null
  }

  /** v1.4.2 — 적용 실패 뒤 실제로 무엇이 보이는지 확정할 수 없다 — 보존 스냅샷이 있으면 uncertain, 없으면 unavailable */
  private markDisplayUncertain(): void {
    this.displayConfidence = this.committedScreen ? 'uncertain' : 'unavailable'
    this.rh.displayConfidence = this.displayConfidence
  }

  /** v1.4.2 — 세션 완전 초기화(stop 등) — lastSpec 과 committedScreen 둘 다 폐기 */
  private resetScreenSession(): void {
    this.lastSpec = null
    this.committedScreen = null
    this.displayedEntries = []
    this.displayConfidence = 'unavailable'
    this.pendingIntent = null
    this.lastGoodIntent = null
    this.recoveryState = 'idle'
    this.pendingRequestUser = false
    this.pendingRequestRetry = false
    this.userIntentPending = false
    this.rh.displayConfidence = 'unavailable'
    this.rh.recoveryState = 'idle'
  }

  /** v1.4.1(K3/B4) — 완성 이미지 캐시를 비운다(여정·목적지·화면 전환 시 이전 약도 잔상 금지). 롤백(둘 다 OFF)이면 v1.4.0 처치 유지 */
  private invalidateSketchFrameCache(): void {
    if (!this.v141('tripFrameIsolationV2') && !this.v141('sketchSessionScopeV1')) return
    this.lastValidSketchRaw = null
    this.lastValidSketchSize = ''
    this.lastValidSketchMeta = null
    this.sketchFrameGen++
    if (this.mapDelayedSince !== 0) {
      this.mapDelayedSince = 0
      this.diag.mapDelayed = false
    }
  }

  /** v1.4.1(B4) — 이전 정상 프레임을 지금 화면에 재사용해도 되는가(여정 ID · 목적지 ID · 프레임 세대 모두 일치) */
  private sketchFrameCacheReusable(sizeKey: string): boolean {
    if (!this.lastValidSketchRaw || this.lastValidSketchRaw.length === 0) return false
    if (!this.v141('tripFrameIsolationV2') && !this.v141('sketchSessionScopeV1')) {
      return this.lastValidSketchSize === sizeKey
    }
    const m = this.lastValidSketchMeta
    if (!m) return false
    if (m.sizeKey !== sizeKey) return false
    if (m.tripEpoch !== this.tripEpoch) return false
    if (m.facilityId !== (this.selectedFacility?.id ?? null)) return false
    if (m.pageEpoch !== this.pageEpoch) return false
    if (m.frameGen !== this.sketchFrameGen) return false
    return true
  }

  // ------------------------------------------------------------------------- v1.2.0 G2 FlowDepth Adaptive (F2, k=0.40)
  /** v1.2.0 — 적응형 2.5D 사용 가능(최상위 플래그 AND 폰 토글) */
  private flowDepthActive(): boolean {
    if (this.flags.flowDepthAdaptive === false) return false
    if (this.flowDepthUserOverride != null) return this.flowDepthUserOverride
    if (typeof this.deps.flowDepthEnabled === 'function') return this.deps.flowDepthEnabled() !== false
    return true
  }

  /** v1.4.0 — FlowDepth Adaptive 2.0 마스터 플래그(기본 ON) */
  private flowDepthV2On(): boolean {
    return this.flags.flowDepthV2 !== false
  }

  /** v1.4.0 — 항목별 롤백 플래그(마스터 AND 항목, 기본 ON) */
  private flowDepthV2Flag(
    name: 'flowDepthTiltV2' | 'flowDepthBlockV2' | 'flowDepthPrecisionEntryV2' | 'flowDepthInitialReadyV2' | 'flowDepthModeBadgeV2',
  ): boolean {
    return this.flowDepthV2On() && this.flags[name] !== false
  }

  /** v1.2.0 — 하위 롤백 플래그 묶음(렌더러 선택용). v1.4.0 — 마스터·항목 플래그 포함 */
  private flowDepthFlags(): FlowDepthFlagSubset {
    return {
      flowDepthAdaptive: this.flowDepthActive(),
      perspectiveProjection: this.flags.perspectiveProjection !== false,
      verticalWCBeacon: this.flags.verticalWCBeacon !== false,
      selectiveExtrusion: this.flags.selectiveExtrusion !== false,
      automaticModeSwitch: this.flags.automaticModeSwitch !== false,
      flowDepthV2: this.flowDepthV2On(),
      flowDepthTiltV2: this.flowDepthV2Flag('flowDepthTiltV2'),
      flowDepthBlockV2: this.flowDepthV2Flag('flowDepthBlockV2'),
      flowDepthPrecisionEntryV2: this.flowDepthV2Flag('flowDepthPrecisionEntryV2'),
      flowDepthInitialReadyV2: this.flowDepthV2Flag('flowDepthInitialReadyV2'),
      flowDepthModeBadgeV2: this.flowDepthV2Flag('flowDepthModeBadgeV2'),
    }
  }

  /** v1.2.0 — 이번 약도 프레임에 쓸 실제 모드(자동 전환 롤백 반영) */
  private flowDepthEffectiveMode(): FlowDepthMode {
    return resolveFlowDepthMode(this.flowDepthMode, this.flowDepthFlags())
  }

  /**
   * v1.4.0(flowDepthInitialReadyV2) — 이동 화면 첫 프레임 준비 조건(시간 제한 없음).
   *  · 도로 데이터가 아직 없고(스케치 dots) 도로 요청이 진행 중이며 캐시된 도로선도 없을 때만 true.
   */
  private flowDepthPreparingBase(): boolean {
    if (this.view !== 'move') return false
    if (!this.flowDepthActive()) return false
    if (!this.flowDepthV2Flag('flowDepthInitialReadyV2')) return false
    if (!this.sketch || this.sketch.mode === 'roads') return false
    if (this.roadPendingKey === '') return false
    if (this.roadLines && this.roadLines.length > 0) return false
    return true
  }

  /** v1.4.1(B3) — 지도 준비 경과 시간(ms). 준비 상태가 아니면 0 */
  private mapPrepElapsedMs(): number {
    if (this.mapPrepSince === 0) return 0
    return Math.max(0, this.now().getTime() - this.mapPrepSince)
  }

  /** v1.4.1(B3 initWatchdogV1) — 준비 상태 진입 시 1.5초·5초 경계에서 다시 그리기를 예약한다 */
  private armInitWatchdogs(): void {
    if (!this.v141('mapReadinessV3') || !this.v141('initWatchdogV1')) return
    const gen = ++this.initWatchdogGen
    for (const t of this.initWatchdogTimers) clearTimeout(t)
    this.initWatchdogTimers = []
    if (this.mapPrepSince === 0) return
    const start = this.mapPrepSince
    const schedule = (atMs: number): void => {
      const wait = Math.max(0, start + atMs - this.now().getTime())
      const timer = setTimeout(() => {
        if (gen !== this.initWatchdogGen) return
        if (this.view !== 'move' || !this.flowDepthPreparingBase()) return
        // 경계 도달 — 문구 전환(지도 준비 중… → 도로 지도 없음)과 5초 뒤 약도 전환을 반영한다
        void this.renderPage()
      }, wait + 5)
      ;(timer as unknown as { unref?: () => void }).unref?.()
      this.initWatchdogTimers.push(timer)
    }
    schedule(MAP_PREPARE_TEXT_AFTER_MS)
    schedule(MAP_PREPARE_LIMIT_MS)
  }

  /** 준비 상태 타이머·시작 시각 정리(화면을 떠날 때) */
  private resetMapReadiness(): void {
    this.mapPrepSince = 0
    this.initWatchdogGen++
    for (const t of this.initWatchdogTimers) clearTimeout(t)
    this.initWatchdogTimers = []
  }

  /**
   * v1.4.0(flowDepthInitialReadyV2) → v1.4.1(B3 mapReadinessV3) — 첫 프레임 준비 상태(INITIALIZING).
   *  · v1.4.0: 무기한 — 도로 도착(roadPendingKey 해제 → 스케치 roads 모델) 까지 dots 빈 프레임을 보내지 않는다.
   *  · v1.4.1: 5초 상한 — 0~1.5초 즉시 안내 · 1.5~5초 `지도 준비 중…` · 5초 초과 `도로 지도 없음` 상태로 전환
   *    (무기한 대기 금지 · 백그라운드 도로 요청은 기존 백오프·예산 내 계속).
   */
  private flowDepthMapPreparing(): boolean {
    if (!this.flowDepthPreparingBase()) {
      if (this.mapPrepSince !== 0) this.resetMapReadiness()
      return false
    }
    if (!this.v141('mapReadinessV3')) return true
    const nowMs = this.now().getTime()
    const first = this.mapPrepSince === 0
    if (first) this.mapPrepSince = nowMs
    if (first) this.armInitWatchdogs()
    return this.mapPrepElapsedMs() < MAP_PREPARE_LIMIT_MS
  }

  /** v1.4.1(B3) — 지도 준비 표시 단계: ready · immediate(0~1.5초) · preparing(1.5~5초) · noRoad(5초 초과) */
  private mapReadinessPhase(): 'ready' | 'immediate' | 'preparing' | 'noRoad' {
    if (!this.flowDepthPreparingBase()) {
      if (this.mapPrepSince !== 0) this.resetMapReadiness()
      return 'ready'
    }
    if (!this.v141('mapReadinessV3')) return 'preparing'
    if (this.mapPrepSince === 0) {
      this.mapPrepSince = this.now().getTime()
      this.armInitWatchdogs()
    }
    const elapsed = this.mapPrepElapsedMs()
    if (elapsed < MAP_PREPARE_TEXT_AFTER_MS) return 'immediate'
    if (elapsed < MAP_PREPARE_LIMIT_MS) return 'preparing'
    return 'noRoad'
  }

  /** v1.4.0 → v1.4.1(B5 badgeActualFrameV1) — 아주 짧은 모드 배지 문구(`2.5D` / `평면` 등). 플래그 OFF 면 null */
  private flowDepthBadgeText(): string | null {
    if (!this.flowDepthActive()) return null
    if (!this.flowDepthV2Flag('flowDepthModeBadgeV2')) return null
    if (this.view !== 'move') return null
    if (this.v141('badgeActualFrameV1')) {
      // 실제 전송된 프레임 렌더러 기준 — 준비 중·전송 전·화면 세대가 다르면 표기하지 않는다(INITIALIZING엔 2.5D 없음)
      if (this.flowDepthPreparingBase()) return null
      if (this.lastSentRendererKind == null) return null
      if (this.lastSentRendererPageEpoch !== this.pageEpoch) return null
      return t(this.langOf(), this.lastSentRendererKind === 'F2' ? 'modeBadge3d' : 'modeBadgeFlat')
    }
    const kind = effectiveFlowDepthRendererKind(this.sketch, this.flowDepthEffectiveMode(), this.flowDepthFlags())
    return t(this.langOf(), kind === 'F2' ? 'modeBadge3d' : 'modeBadgeFlat')
  }

  /**
   * v1.4.0 — 기존 정보 줄 끝에 모드 배지 한 토큰을 붙인다(고정 폭 572px 예산).
   *  · 기본은 ` · 배지`, 예산을 넘으면 좌우 공백을 뺄 `·배지` 로 줄여 배지가 잘리지 않게 보존한다(일본어 경로 범례 579→569px).
   *  · 배지가 없거나(플래그 OFF) 둘 다 넘치면 원래 줄을 fitLinePx 대로 돌려준다.
   */
  private appendModeBadge(line: string, maxPx = 572): string {
    const badge = this.flowDepthBadgeText()
    if (!badge) return fitLinePx(line, maxPx)
    const spaced = `${line} · ${badge}`
    if (textWidthPx(spaced) <= maxPx) return spaced
    const tight = `${line}·${badge}`
    if (textWidthPx(tight) <= maxPx) return tight
    return fitLinePx(line, maxPx)
  }

  /** v1.2.0 — 폰 설정 토글(1탭 OFF → v1.1.3 평면 E-70 복귀). 즉시 반영하고 이동 중이면 다음 예약 약도를 다시 잡는다 */
  setFlowDepthEnabled(enabled: boolean): void {
    this.flowDepthUserOverride = enabled !== false
    this.flowDepthMachine.setEnabled(this.flowDepthActive())
    this.flowDepthMode = this.flowDepthActive() ? 'WALK' : 'FALLBACK'
    this.publishDiag()
    if (this.view === 'move' && this.created) void this.renderPage()
  }

  /** v1.2.0 — 속도·다음 회전 거리·도로/골목 밀도로 적응 모드를 갱신한다(추가 BLE 프레임 0 — 다음 예약 약도가 새 모드를 그린다) */
  private updateFlowDepthMode(nowMs: number): void {
    const on = this.flowDepthActive()
    this.flowDepthMachine.setEnabled(on)
    if (!on) {
      this.flowDepthMode = 'FALLBACK'
      return
    }
    if (this.flags.automaticModeSwitch === false) {
      this.flowDepthMode = 'WALK'
      return
    }
    const isRoute = this.moveMode === 'route' && this.routeState != null
    const dist = isRoute ? this.routeState!.distanceToNextStepM : null
    const speed = this.speedReliable && this.speedMps != null && Number.isFinite(this.speedMps) ? this.speedMps : null
    this.flowDepthMode = this.flowDepthMachine.update({
      nowMs,
      speedMps: speed,
      distanceToNextTurnM: dist,
      alleyDensity: alleyDensityPer100m(this.sketch),
      // v1.3.2(flowDepthHysteresis) — 이탈 배너 중 E 강제 · 해제 뒤 정상 상태 5초 유예
      banner: isRoute && this.routeState?.offRoute === true,
      // v1.4.0 — 신뢰 가능한 TTC ≤8초 병행(스냅샷 ttcSec 은 신뢰 신호일 때만 값이 있다 · 속도 없으면 machine 이 무시)
      ttcSec: isRoute ? this.navSnapshot?.ttcSec ?? null : null,
    })
  }

  /**
   * v1.3.2(adaptiveSketchInterval · P0-5) — fix 마다 약도 간격용 페이스(정지·저속·도보·빠른 걸음/TTC≤5초)를 갱신하고
   * 정지 뒤 출발이 확인되면 첫 프레임을 즉시 보내도록 알린다.
   *  · 정지 = 추정기 stationary(paused) 또는 신뢰 속도 ≤0.35 m/s
   *  · 출발 = 신뢰 속도 ≥0.8 m/s 또는 정지 시점 위치에서 2m 이상 이동(신뢰 이동)
   */
  private updateSketchAdaptive(nowMs: number, snap: NavigationSnapshot): void {
    if (!this.adaptiveSketchIntervalEffective) return
    const speed = this.speedReliable && this.speedMps != null && Number.isFinite(this.speedMps) ? this.speedMps : null
    const stationary = snap.paused === true || (speed != null && speed <= SKETCH_ADAPTIVE_STOP_MPS)
    const loc = this.location
    let departed = false
    if (this.sketchWasStopped) {
      const moved =
        this.sketchStopLoc && loc
          ? haversineM(this.sketchStopLoc.lat, this.sketchStopLoc.lon, loc.latitude, loc.longitude)
          : 0
      // 출발 감지 — 신뢰 속도 ≥0.8 m/s 또는 정지 시점 위치에서 2m 이상 이동(추정기 stationary 확인을 기다리지 않는다)
      departed = (speed != null && speed >= SKETCH_ADAPTIVE_DEPART_MPS) || moved >= SKETCH_ADAPTIVE_DEPART_MOVE_M
      if (departed) {
        this.scheduler.noteSketchDeparture(nowMs)
        // v1.4.1(B6 departureReanchorV1) — 출발 감지와 동시에 재기준·dirty 를 함께 갱신해 첫 프레임 지연을 없앤다
        if (this.v141('departureReanchorV1')) {
          this.sketchDepartureReanchor = true
          this.scheduler.noteSketchAnchorChanged()
        }
        this.sketchWasStopped = false
        this.sketchStopLoc = null
      } else if (stationary && loc) {
        this.sketchStopLoc = { lat: loc.latitude, lon: loc.longitude }
      }
    } else if (stationary) {
      this.sketchWasStopped = true
      if (loc) this.sketchStopLoc = { lat: loc.latitude, lon: loc.longitude }
    }
    this.scheduler.setSketchAdaptiveContext({
      nowMs,
      paused: stationary && !departed,
      speedMps: speed,
      speedReliable: this.speedReliable === true,
      ttcSec: snap.ttcSec ?? null,
    })
  }

  /** v1.1.0 — 지금 안내가 활성(이동 화면 · 도착 전)인가 — 포켓 모드 자동 진입·hidden 정책의 기준 */
  navigationActive(): boolean {
    if (this.stopped) return false
    if (this.view !== 'move') return false
    if (this.exitPending) return false
    if (this.navSnapshot?.arrival === 'arrived' || this.routeState?.arrived === true) return false
    return true
  }

  /** v1.1.0 — 안내 활성 상태가 바뀌면 main.ts(포켓 세션)에 알린다 */
  private syncNavigationActivity(): void {
    const active = this.navigationActive()
    if (active === this.navActivity) return
    this.navActivity = active
    try {
      this.deps.onNavigationActivity?.(active)
    } catch {
      /* 포켓 세션 오류가 안경 안내를 멈추지 않는다 */
    }
  }

  /**
   * v1.1.0(pocketHiddenPolicyV1) — 화면이 가려졌다(hidden)는 알림. 활성 안내 중이면 위치 관리자에 resume 대기를 표시한다.
   * 센서 리스너 유지·유예는 compass-sensor 의 holdOnHidden 이, BACKGROUND_RISK 는 포켓 세션의 유예 타이머가 맡는다.
   */
  noteHidden(nowMs: number = this.now().getTime()): void {
    if (this.flags.pocketHiddenPolicyV1 === false) return
    if (this.navigationActive()) {
      this.source.noteHidden(nowMs)
      // v1.1.3(F-05) — hidden 동안 관측하지 못한 시간이 정지 타이머에 더해지지 않도록 연속성 끊기
      this.routeCameraAnchor.breakContinuity()
    }
  }

  /**
   * v1.1.0(pocketHiddenPolicyV1) — 활성 안내 중에 화면이 가려진 채 유예(1.5초)를 넘겼다:
   * `BACKGROUND_RISK` · `화면이 꺼져 안내 지연` 을 임계 우선순위(P0)로 올리고 즉시 다시 그린다.
   */
  noteBackgroundRisk(nowMs: number = this.now().getTime()): void {
    if (!this.navigationActive()) return
    this.hiddenRisk = true
    this.criticalStatus = 'BACKGROUND_RISK'
    this.scheduler.setCriticalStatus('BACKGROUND_RISK', nowMs)
    this.criticalRender = true
    void this.renderPage()
    this.publishDiag()
  }

  /**
   * v1.1.0 — 화면 복귀: `RECOVERING` · `위치 다시 맞추는 중` — 새 유효 fix(추정기 채택)가 오면 해제한다.
   *  복귀 재구독·새 위치 요청은 main.ts 가 handleResume() 으로 함께 수행하고, 여기서는로 source resume 가드를 걸고
   *  센서·폴링 재지작을 표시한다. 활성 안내가 아니면 false.
   */
  noteRecovering(nowMs: number = this.now().getTime()): boolean {
    if (!this.navigationActive()) return false
    this.hiddenRisk = false
    this.resyncing = true
    this.criticalStatus = 'RECOVERING'
    this.scheduler.setCriticalStatus('RECOVERING', nowMs)
    this.criticalRender = true
    this.source.noteVisible(nowMs)
    void this.renderPage()
    this.publishDiag()
    return true
  }

  /** v1.1.0 — 복귀 뒤 새 유효 fix 가 도착했다 — RECOVERING 해제(이탈 중이면 이탈 상태를 유지) */
  private clearRecoveringIfFresh(nowMs: number): void {
    if (!this.resyncing) return
    this.resyncing = false
    this.hiddenRisk = false
    const next: 'OFF_ROUTE' | null = this.routeState?.offRoute === true ? 'OFF_ROUTE' : null
    this.criticalStatus = next
    this.scheduler.setCriticalStatus(next, nowMs)
    this.criticalRender = true
  }

  /** 현재 위치·heading 에서 추정값을 만들 수 없을 때(초기값 등) 추정기 형태로 감싼다 */
  private syntheticEstimate(loc: AppLocationLike): Estimate {
    const acc = typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > 0 ? loc.accuracy : null
    return {
      lat: loc.latitude, lon: loc.longitude, accuracy: acc, quality: acc == null ? 'unknown' : acc <= 8 ? 'good' : acc <= 15 ? 'fair' : acc <= 25 ? 'low' : acc <= 50 ? 'poor' : 'hold',
      motion: 'unknown', seq: 0, accepted: true, approx: acc == null || acc > 25, outlierRejected: false, alpha: 0, movedM: 0,
    }
  }

  /**
   * v0.7.1 F-03 · F-18 — 위치 수신 상태 중간 안내:
   *  3~5초 공백 `위치 갱신 지연` → 5~10초 `위치 확인 중` → 10초 이상 `위치 보정 중` · 새 fix 가 오면 잠깐(3초) `위치 복구`.
   * 정상적인 백업 폴링이 계속 새 fix 를 주고 있으면 공백이 짧아 경고하지 않는다.
   */
  private onSourceTick(nowMs: number): void {
    // v0.9.0 — 시간만 지나도 나침반 신선도·쿨다운을 반영(만료 시 유예 해제 → 기존 GNSS 상태)
    if (this.flags.compassFusionV1 && this.flags.headingEngineV2 && this.compassEnabled) this.evaluateCompass(nowMs)
    // v0.8.1 — 새 fix 없이 시간만 지나도 HOLD 만료·정지 15초 해제를 반영한다(방향 잡는 중 ↔ 진행 방향)
    if (this.flags.headingEngineV2 && this.flags.headingUp) {
      const prevShown = this.heading.headingDeg != null
      const tick = this.heading.tick(nowMs)
      if (tick) {
        if ((tick.headingDeg != null) !== prevShown) this.dialUrgentPending = true
        if (this.view === 'move' && this.created) void this.renderPage()
      }
    }
    if (this.view !== 'move' || !this.navSnapshot) return
    const gap = this.lastLocationFixAt > 0 ? nowMs - this.lastLocationFixAt : 0
    let next: LocationHealth
    if (this.flags.locationFreshnessV1 !== false && this.flags.speedProfileV1 !== false) {
      // v1.1.0(locationFreshnessV1) — 속도 프로필별 신선도 임계값(WALK 3/5/10초 · FAST 2/3.5/7초 · RUN 1/2/5초)
      const lvl = freshnessLevel(gap, freshnessThresholds(this.speedTracker.profile))
      if (lvl === 'locating') next = 'locating'
      else if (lvl === 'checking') next = 'checking'
      else if (lvl === 'delay') next = 'delay'
      else if (this.engine.locationHealth === 'recovered' && nowMs < this.engine.recoveredUntil) next = 'recovered'
      else next = 'live'
    } else if (gap >= EST_STALE_MS) next = 'locating'
    else if (gap >= LOC_CHECKING_MS) next = 'checking'
    else if (gap >= LOC_DELAY_MS) next = 'delay'
    else if (this.engine.locationHealth === 'recovered' && nowMs < this.engine.recoveredUntil) next = 'recovered'
    else next = 'live'
    if (next === this.navSnapshot.locationHealth) {
      // v1.0.0(#9 freshnessUI) — checking(5~10초) 이면 `GPS 지연 · N초 전` 의 초가 바뀔 때마다 가볍게 다시 그린다(약도 재전송 0)
      if (this.flags.freshnessUI !== false && next === 'checking') {
        const sec = Math.floor(gap / 1000)
        if (sec !== this.lastCheckingSec) {
          this.lastCheckingSec = sec
          void this.renderPage()
        }
      }
      return
    }
    const snap = this.engine.setLocationHealth(next, nowMs)
    if (snap) {
      this.navSnapshot = snap
      this.lastCheckingSec = next === 'checking' ? Math.floor(gap / 1000) : -1
      void this.renderPage()
    }
  }

  /**
   * v0.7.0 — 최신 좌표를 single-flight 관리자(①)로 1회 받아 온다(openMove · 재탐색).
   * 실패/null/시간 초과면 기존 this.location 을 그대로 둔다(속도를 해치지 않는다).
   */
  private async refreshLocationFromBridge(
    reason: FixReason = 'manual',
    timeoutMs: number = MOVE_LOCATION_POLL_TIMEOUT_MS,
  ): Promise<boolean> {
    const loc = await this.source.requestOnce(reason, timeoutMs)
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return false
    const est = this.applyFixState(loc as AppLocationLike, this.now().getTime())
    this.publishDiag()
    return est != null
  }

  private async onLocation(loc: AppLocationLike): Promise<void> {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    const nowMs = this.now().getTime()
    const est = this.applyFixState(loc, nowMs)
    if (!est) return
    // v1.1.0 — 복귀 뒤 새 유효 fix 가 추정기에서 채택되면 RECOVERING(`위치 다시 맞추는 중`) 해제
    if (est.accepted) this.clearRecoveringIfFresh(nowMs)
    this.publishDiag()
    const cur = this.location!
    // v0.9.4 — 끊김(마지막 위치 기준) 중에 새 픽스가 오면 배지를 지우고 일반 목록으로 자동 전환
    const wasStale = this.lastLocationStale
    if (wasStale) this.clearStaleMode()
    const base = this.lastRenderedLoc
    const moved = base ? haversineM(base.lat, base.lon, cur.latitude, cur.longitude) : Infinity
    const headingMatters = this.view === 'move' || this.view === 'detail'
    const headingChanged = base && headingMatters ? headingDisplayChanged(base.heading, this.currentHeading(), this.headingRedrawDeg) : false

    // 위치가 없다가 처음 위치가 들어오면(권한 허용 직후 · 안내 카드 중) 자동으로 다시 불러온다
    if (this.view === 'message') {
      if (this.locationGuide !== 'none' || this.messageMain === 'locationUnavailable') {
        this.clearLocationGuide()
        await this.loadAndRenderList()
        return
      }
      // v0.5.4 UX-07 — `주변에 없음` 에서 100m 이상 이동 + 15초 경과면 자동으로 1회 재검색(반경·확장 유지)
      if ((this.messageMain === 'noNearby' || this.messageMain === 'noNearbyAll') && this.shouldResearchNoNearby(cur)) {
        await this.loadAndRenderList()
      }
      return
    }

    // 현재 팩 범위를 벗어날 만큼 이동 → 다시 받기(세대 번호로 옛 응답 무시)
    if (this.loadedCenter && haversineM(this.loadedCenter.lat, this.loadedCenter.lon, cur.latitude, cur.longitude) >= this.reloadDistanceM) {
      // 선택 고정: selectedId/selectedFacility 는 건드리지 않는다
      if (this.view === 'move') {
        await this.updateNavigation(nowMs)
        await this.renderIfDue(nowMs)
        void this.reloadAroundNewLocation()
        return
      }
      if (this.view === 'detail') {
        await this.renderPage()
        void this.reloadAroundNewLocation()
        return
      }
      if (this.view === 'list') {
        await this.reloadAroundNewLocation()
        return
      }
      return
    }

    if (this.view === 'list') {
      if (!this.v142('listStabilityV1')) {
        this.renderReason = wasStale ? 'stale' : 'location'
        if (wasStale || moved >= this.redrawDistanceM) {
          this.entries = sortByDistance(this.facilities, cur.latitude, cur.longitude, this.searchRadiusM).slice(0, 30)
          await this.renderPage()
        }
        return
      }
      // v1.4.2(listStabilityV1) — 목록 전용 정책(이동 화면 8m 정책은 그대로)
      //  적응형 임계 max(15, min(30, accuracy)) · 최소 간격 2s · 큰 이동·상태 변경 우선 · 최대 보류 10s · 탭 직후 정렬 유예 500ms
      this.renderReason = wasStale ? 'stale' : 'location'
      const decision = this.decideListAutoRefresh(moved, wasStale, cur, nowMs)
      if (decision.refresh) {
        this.entries = this.computeListEntries(cur.latitude, cur.longitude, { fresh: decision.freshSort })
        this.listSuppressSince = 0
        await this.renderPage()
      } else if (decision.suppressed) {
        // v1.4.1 이라면 갱신했을 움직임(8m 이상)인데 정책상 억제 — 횟수만 세고, 새 유효 fix 억제가 이어지면 최대 10초 뒤 거리만 갱신
        this.rh.listUpdateSuppressedCount++
        if (this.listSuppressSince === 0) this.listSuppressSince = nowMs
        this.publishDiag()
      }
      return
    }

    if (this.view === 'detail') {
      this.renderReason = wasStale ? 'stale' : 'location'
      if (moved < this.redrawDistanceM && !headingChanged && !wasStale) return
      this.entries = sortByDistance(this.facilities, cur.latitude, cur.longitude, this.searchRadiusM).slice(0, 30)
      await this.renderPage()
      return
    }

    if (this.view === 'move') {
      if (!this.selectedFacility) return
      this.renderReason = 'location'
      // 재정렬은 하되, 선택 대상은 id 로 고정된 selectedFacility 를 그대로 쓴다
      this.entries = sortByDistance(this.facilities, cur.latitude, cur.longitude, this.searchRadiusM).slice(0, 30)
      await this.updateNavigation(nowMs)
      await this.renderIfDue(nowMs)
    }
  }

  /**
   * v1.4.2(listStabilityV1) — 목록 자동 갱신 판정(새 유효 fix 마다).
   *  · 큰 이동(≥100m)·상태 변경(stale 해제)·범위 이탈은 보류보다 우선(간격·정렬 유예 무시).
   *  · 임계 = max(15, min(30, accuracyM)), accuracy 누락·비유효 시 15m.
   *  · 이동 임계 미만이면 갱신하지 않는다(위치 변화 없는데 10초마다 강제하는 타이머 금지).
   *  · 탭 직후 500ms 정렬 유예 · 자동 갱신 최소 간격 2s 동안은 억제.
   *  · 억제된 새 유효 fix 가 10초 넘게 이어지면 거리만 갱신(freshSort=false → 행 순서는 안정 유지).
   */
  private decideListAutoRefresh(
    moved: number,
    wasStale: boolean,
    cur: AppLocationLike,
    nowMs: number,
  ): { refresh: boolean; freshSort: boolean; suppressed: boolean } {
    const accRaw = Number(cur.accuracy)
    const acc = Number.isFinite(accRaw) && accRaw > 0 ? accRaw : LIST_REDRAW_DEFAULT_ACC_M
    const threshold = Math.max(LIST_REDRAW_MIN_M, Math.min(LIST_REDRAW_MAX_M, acc))
    const legacyWould = moved >= this.redrawDistanceM || wasStale
    if (moved >= LIST_LARGE_MOVE_M) return { refresh: true, freshSort: true, suppressed: false }
    if (wasStale) return { refresh: true, freshSort: true, suppressed: false }
    const heldMs = this.listSuppressSince > 0 ? nowMs - this.listSuppressSince : 0
    const forceByAge = legacyWould && heldMs >= LIST_MAX_SUPPRESS_MS
    if (moved < threshold) {
      if (forceByAge) return { refresh: true, freshSort: false, suppressed: false }
      return { refresh: false, freshSort: false, suppressed: legacyWould }
    }
    const sortHold = nowMs - this.listTapAt < LIST_SORT_HOLD_AFTER_TAP_MS
    const minIntervalOk = nowMs - this.listLastAutoRefreshAt >= LIST_REDRAW_MIN_INTERVAL_MS
    if (sortHold || (!minIntervalOk && !forceByAge)) return { refresh: false, freshSort: false, suppressed: true }
    return { refresh: true, freshSort: false, suppressed: false }
  }

  /**
   * v1.4.2(listStabilityV1) — 목록 정렬. fresh 면 최신 거리순, 아니면 안정 정렬:
   *  기존 순서를 유지하되 더 가까운 시설이 LIST_SORT_HYSTERESIS_M(15m) 이상 앞서면 그 앞으로 올린다.
   */
  private computeListEntries(lat: number, lon: number, opts: { fresh: boolean }): Array<NearbyFacility<DisplayFacility>> {
    const freshList = sortByDistance(this.facilities, lat, lon, this.searchRadiusM).slice(0, 30)
    if (!this.v142('listStabilityV1')) return freshList
    if (opts.fresh || this.listForceRefresh || this.entries.length === 0) return freshList
    const byId = new Map<string, NearbyFacility<DisplayFacility>>()
    const dist = new Map<string, number>()
    for (const e of freshList) {
      byId.set(e.facility.id, e)
      dist.set(e.facility.id, e.distanceM)
    }
    const order: string[] = []
    for (const e of this.entries) {
      const id = e.facility.id
      if (byId.has(id) && !order.includes(id)) order.push(id)
    }
    for (const e of freshList) {
      const id = e.facility.id
      if (!order.includes(id)) order.push(id)
    }
    for (let i = 1; i < order.length; i++) {
      let j = i
      while (j > 0) {
        const dCur = dist.get(order[j]) ?? Infinity
        const dPrev = dist.get(order[j - 1]) ?? Infinity
        if (dCur + LIST_SORT_HYSTERESIS_M < dPrev) {
          const tmp = order[j - 1]
          order[j - 1] = order[j]
          order[j] = tmp
          j--
        } else break
      }
    }
    return order.map((id) => byId.get(id)!).filter(Boolean)
  }

  /** v1.4.2(listStabilityV1) — 목록 행 거리 표시만 양자화(30m 이내 1m · 30~100m 5m · 100~1,000m 10m + 히스테리시스). 실거리·경로는 원수치 유지 */
  private quantizeListSnapshot(snapshot: Array<NearbyFacility<DisplayFacility>>): Array<NearbyFacility<DisplayFacility>> {
    if (this.deps.imperial) return snapshot
    const ids: string[] = []
    const out = snapshot.map((e) => {
      ids.push(e.facility.id)
      const q = this.listQuantizer.quantize(e.facility.id, e.distanceM)
      return q === e.distanceM ? e : { ...e, distanceM: q }
    })
    this.listQuantizer.prune(ids)
    return out
  }

  /**
   * v0.7.0 — ③ 내비게이션 엔진 갱신: fix 당 **정확히 1회** tracker.update → 불변 NavigationSnapshot →
   * Slow 약도 기준점 정책(④). 로컬 계산만 하고 외부 API 호출은 없다.
   */
  private async updateNavigation(nowMs: number, opts: { forceAnchor?: boolean } = {}): Promise<void> {
    const f = this.selectedFacility
    const loc = this.location
    if (!f || !loc) return
    const est = this.lastEstimate ?? this.syntheticEstimate(loc)
    const direct = haversineM(loc.latitude, loc.longitude, f.lat, f.lon)
    const heading = this.currentHeading()
    const headingMode = this.flags.headingEngineV2 ? this.heading.mode : null
    const headingConfidence = this.flags.headingEngineV2 ? this.heading.confidence : 0
    const prevSnap = this.navSnapshot
    const prevOffRoute = this.routeState?.offRoute ?? false
    const prevLimit = this.autoGuard.limitReached
    let snap: NavigationSnapshot
    if (this.moveMode === 'route' && this.routeTracker) {
      // v0.8.0 — 정지·위치 보정 중에는 이탈 타이머를 새로 올리지 않는다(실내 고정 >50m 는 추정기 accuracy 로 판단)
      const st = this.routeTracker.update(
        { lat: loc.latitude, lon: loc.longitude, accuracy: est.accuracy ?? undefined },
        nowMs,
        { paused: est.motion === 'stationary', locating: this.engine.locationHealth === 'locating' },
      )
      // v0.8.0 — 진단: 경로 이탈 확정 전이(false→true) 횟수
      if (st.offRoute && !this.prevRouteOffRoute) this.diag.offRouteEvents++
      this.prevRouteOffRoute = st.offRoute
      this.routeState = st
      snap = this.engine.updateRoute({
        est,
        state: st,
        directDistanceM: direct,
        headingDeg: heading,
        headingMode,
        headingConfidence,
        nowMs,
        routeRevision: this.routeRevision,
        provider: this.routeResult?.provider ?? null,
        // v1.1.0 — TTC(시간 기준) 회전 단계: 유효 속도 · 신뢰 여부 · 현재 프로필
        speedMps: this.speedMps,
        speedReliable: this.speedReliable,
        speedProfile: this.speedTracker.profile,
      })
      this.navSnapshot = snap
      // v1.1.2 (E-70) — 카메라 앵커 상태 머신: 신뢰 이동·정지 타이머만 갱신한다(화면 단계는 실제 전송 뒤에만 오른다)
      this.updateRouteCameraAnchor(snap, nowMs)
      // v1.3.2(adaptiveSketchInterval) — 적응형 약도 간격 페이스·출발 감지(재기준 전에 반영)
      this.updateSketchAdaptive(nowMs, snap)
      this.updateSketchForSnapshot(snap, opts)
      this.updateFlowDepthMode(nowMs)
      // v0.8.1 — 중요 회전 이벤트(다음 회전 변경 · `곧→여기서` · 이탈/재탐색 상태 변경)는 긴급 다이얼 갱신
      if (prevSnap && prevSnap.nextStepIndex !== snap.nextStepIndex) this.dialUrgentPending = true
      if (prevSnap && prevSnap.maneuverPhase !== snap.maneuverPhase && snap.maneuverPhase === 'here') this.dialUrgentPending = true
      // v1.1.0(ttcManeuverV1) — TTC 단계 진입(곧/준비/즉시)은 화살표·글자를 먼저 보낸다
      if (prevSnap && prevSnap.ttcStage !== snap.ttcStage && (snap.ttcStage === 'soon' || snap.ttcStage === 'prepare' || snap.ttcStage === 'now')) {
        this.dialUrgentPending = true
      }
      // v1.1.0(blePriorityV1) — 회전 임박(TTC ≤ 3초)이면 약도(20,736B) 전송을 억제한다
      if (this.flags.blePriorityV1 !== false) this.scheduler.noteTurnImminent(snap.ttcSec, nowMs)
      if (prevOffRoute !== (this.routeState?.offRoute ?? false)) this.dialUrgentPending = true
      if (prevLimit !== this.autoGuard.limitReached) this.dialUrgentPending = true
      // v1.1.0 — 경로 이탈은 임계 우선순위(P0) 상태
      if (prevOffRoute !== (this.routeState?.offRoute ?? false) && this.flags.blePriorityV1 !== false) {
        if (this.routeState?.offRoute) {
          this.criticalStatus = 'OFF_ROUTE'
          this.scheduler.setCriticalStatus('OFF_ROUTE', nowMs)
        } else if (!this.resyncing && !this.hiddenRisk) {
          this.criticalStatus = null
          this.scheduler.setCriticalStatus(null, nowMs)
        }
      }
      // v1.0.0(#2 urgentSketch) — 다음 회전 임박 전이 · 이탈 · 큰 회전(≥45°) → 긴급 약도
      if (prevSnap && prevSnap.maneuverPhase !== snap.maneuverPhase && snap.maneuverPhase === 'imminent') this.markUrgentSketch(nowMs)
      if (prevOffRoute !== (this.routeState?.offRoute ?? false)) this.markUrgentSketch(nowMs)
      this.noteSketchHeadingTurn(nowMs)
      // v1.0.0(#13 voiceHaptic) — 상태 전이만 — 플래그 기본 OFF
      this.voiceTransitions(snap, prevSnap)
      // v0.8.0 — 옵트인 자동 재탐색(기본 ON · BYOK 동의 한정 → 이 호출은 조건이 맞을 때만 API 를 부른다)
      this.maybeAutoReroute(nowMs, st, snap)
      this.syncNavigationActivity()
      return
    }
    snap = this.engine.updateStraight({ est, directDistanceM: direct, headingDeg: heading, headingMode, headingConfidence, nowMs })
    this.navSnapshot = snap
    // v1.3.2(adaptiveSketchInterval) — 적응형 약도 간격 페이스·출발 감지(재기준 전에 반영)
    this.updateSketchAdaptive(nowMs, snap)
    this.updateSketchForSnapshot(snap, opts)
    this.updateFlowDepthMode(nowMs)
    if (this.flags.urgentSketch !== false) this.noteSketchHeadingTurn(nowMs)
    this.voiceTransitions(snap, prevSnap)
    this.syncNavigationActivity()
  }

  /**
   * v0.8.0 — 옵트인 자동 재탐색 판정(3중 안전장치). 설정 OFF·키 없음·동의 철회 상태에서는
   * AutoRerouteGuard 가 'disabled' 만 돌려주므로 외부 API 호출이 절대 생기지 않는다.
   */
  private maybeAutoReroute(nowMs: number, st: TrackerState, snap: NavigationSnapshot): void {
    const routeActive = this.view === 'move' && this.routeActive() && this.routeStatus === 'active'
    const trustedFix = snap.quality === 'good' || snap.quality === 'fair'
    const accM = this.lastEstimate?.accuracy ?? null
    const v2 = this.flags.rerouteV2 !== false
    const usage = v2 ? this.routingManager.getDailyUsage() : this.routingSettings.getDailyUsage()
    const loc = this.location
    const verdict = this.autoGuard.evaluate({
      nowMs,
      tripEpoch: this.tripEpoch,
      enabled: this.autoRerouteActive(),
      routeActive,
      arrived: st.arrived,
      offRoute: st.offRoute,
      offRouteDistanceM: st.offRouteDistanceM ?? 0,
      trustedFix,
      paused: snap.paused,
      locating: snap.locating,
      managerCooldown: this.routingManager.cooldownRemainingMs(nowMs) > 0,
      accuracyM: accM,
      // v1.3.0(rerouteV2) — headingHold 는 위치 기반 재탐색을 막지 않는다(분리)
      headingHold: this.flags.headingEngineV2 && this.heading.mode === 'hold',
      inFlight: this.routeStatus === 'requesting' || this.pendingRequest != null,
      dailyCount: usage.count,
      dailyCap: usage.cap,
      ...(v2
        ? {
            dailyAutoCap: ROUTE_V2_DAILY_AUTO_CAP,
            lat: loc?.latitude ?? null,
            lon: loc?.longitude ?? null,
            headingDeg: this.currentHeading(),
            destinationId: this.selectedFacility?.id ?? null,
          }
        : {}),
    })
    if (verdict !== 'eligible') return
    this.autoGuard.noteAttempt(nowMs, {
      lat: loc?.latitude ?? null,
      lon: loc?.longitude ?? null,
      headingDeg: this.currentHeading(),
      destinationId: this.selectedFacility?.id ?? null,
    })
    this.rerouteRequestedAt = nowMs
    void this.requestWalkingRoute('auto').catch((e) => this.recordError('autoReroute', e))
  }

  /** v1.0.0(#10) — 자동 재탐색이 사실상 유효한가: 설정 ON + BYOK 키·동의·경로 모드(routingAvailable) */
  private autoRerouteActive(): boolean {
    const s = this.routingSettings
    // 롤백 플래그(autoRerouteDefault=false) → v0.9.6 처럼 명시 '1' 저장 때만 동작
    const settingOn = this.flags.autoRerouteDefault === false ? s.autoRerouteExplicit === true && s.autoReroute === true : s.autoReroute === true
    return settingOn && this.routingAvailable()
  }

  /**
   * v0.8.0 A안 — 이탈 중 상단 반전 띠 배너 문구(없으면 null).
   * v0.9.1 — 문구의 출처도 MoveInteractionModel.bannerKey 다(힌트·메뉴·동작과 100% 정합):
   *  · 반자동: `경로 이탈 40m · 메뉴=재탐색` (단일 탭은 보기 전환 고정 · 재탐색은 OS 메뉴에서만)
   *  · 자동 재탐색 3회 상한 도달 뒤: `자동 재탐색 3회 완료 · 메뉴=재탐색`
   *  v1.0.0(#11 localRejoinHint) — 경로 이탈 배너에 로컬 복귀 방향 화살표(경로 선분 투영 · API 0회):
   *   `경로 이탈 40m · 복귀 방향으로 ↘`. 진행 방향 기준 상대 8방향 화살표다.
   *  거리는 100m 미만 5m · 이상 10m 단위로 양자화한다.
   */
  private offRouteBannerText(): string | null {
    if (this.view !== 'move') return null
    const key = this.moveInteraction().bannerKey
    if (!key) {
      // v1.3.2(bannerHysteresis) — 배너가 사라지면 양자화·화살표 히스테리시스 상태를 초기화한다
      if (this.bannerDistQuantizer.value != null || this.bannerArrowHysteresis.current != null) {
        this.bannerDistQuantizer.reset()
        this.bannerArrowHysteresis.reset()
      }
      return null
    }
    const l = this.langOf()
    if (key === 'routeBannerLimit') return t(l, key)
    const raw = this.routeState?.offRouteDistanceM ?? 0
    // v1.3.2(P0-4) — 거리 5m/10m 양자화 유지 + 경계 2m/3m 히스테리시스 · 화살표 ±30°·1초(60°↑ 즉시)
    const bannerHyst = this.sketchStable('bannerHysteresis')
    const q = bannerHyst
      ? this.bannerDistQuantizer.quantize(raw)
      : !Number.isFinite(raw) || raw <= 0
        ? 0
        : raw < 100
          ? Math.max(5, Math.round(raw / 5) * 5)
          : Math.round(raw / 10) * 10
    const dist = formatDistance(q, { accuracyM: 0, imperial: this.deps.imperial === true })
    if (this.flags.localRejoinHint !== false) {
      const hint = this.localRejoinHint()
      if (hint) {
        const arrow = bannerHyst
          ? this.bannerArrowHysteresis.update(hint.relDeg, this.now().getTime())
          : hint.arrow
        return t(l, 'routeBannerRejoin', { dist, arrow })
      }
    }
    return t(l, 'routeBanner', { dist })
  }

  /** v1.0.0(#11) — 이탈 중 현재 위치 → 최근 경로 구간 복귀점 방향(로컬 계산 · API 0회)
   *  v1.3.0(rerouteV2) — 3단(로컬 간이 우회)에서는 캐시 도로선 방향까지 반영한 computeLocalDetourHint 를 쓴다 */
  private localRejoinHint(): { arrow: string; bearingDeg: number; distanceM: number; relDeg: number } | null {
    const loc = this.location
    const tracker = this.routeTracker
    if (!loc || !tracker) return null
    const opts = { anchorAlongM: this.routeState?.alongM ?? null, headingDeg: this.currentHeading() }
    if (this.flags.rerouteV2 !== false && this.routeFallbackStage === 3) {
      const detour = computeLocalDetourHint({ lat: loc.latitude, lon: loc.longitude }, tracker.points, tracker.cum, this.roadLines, opts)
      if (detour) return { arrow: detour.arrow, bearingDeg: detour.bearingDeg, distanceM: detour.distanceM, relDeg: detour.relDeg }
    }
    return computeRejoinHint(
      { lat: loc.latitude, lon: loc.longitude },
      tracker.points,
      tracker.cum,
      opts,
    )
  }

  // ------------------------------------------------------------------ v1.0.0 통합 실시간 내비 헬퍼
  /** v1.0.0(#2) — BLE 적체 상태(이미지 전송이 느려 긴급 약도를 5초 간격으로 폴백) */
  private isBleCongested(): boolean {
    return this.now().getTime() < this.bleCongestedUntil
  }

  /** v1.0.0(#9) — BLE 전송 성공 시각 기록(마지막 fix 수신 시각과 분리) */
  private noteBleSendOk(nowMs: number = this.now().getTime()): void {
    this.lastBleSendOkAt = nowMs
    this.engine.noteBleSendOk(nowMs)
  }

  /** v1.0.0(#2) — 긴급 약도 요청(큰 회전 ≥45° · 다음 회전 임박 · 이탈 · 재탐색 · 목적지 변경) */
  private markUrgentSketch(nowMs: number = this.now().getTime()): void {
    if (this.flags.urgentSketch === false) return
    // 적체 중에는 긴급 슬롯을 쓰지 않는다(5초 간격 폴백)
    if (nowMs < this.bleCongestedUntil) return
    this.urgentSketchPending = true
  }

  /** v1.0.0(#2) — heading 큰 회전 판정: 직전 기준에서 ≥45° 돌면 긴급 약도 */
  private noteSketchHeadingTurn(nowMs: number): void {
    if (this.flags.urgentSketch === false) return
    const h = this.currentHeading()
    if (h == null) return
    if (this.lastUrgentSketchHeading == null) {
      this.lastUrgentSketchHeading = h
      return
    }
    const d = Math.abs((((h - this.lastUrgentSketchHeading) % 360) + 540) % 360 - 180)
    if (d >= URGENT_SKETCH_TURN_DEG) {
      this.markUrgentSketch(nowMs)
      this.lastUrgentSketchHeading = h
    }
  }

  /** v1.0.0(#13) — 상태 전이 1건을 진동·TTS 로 낸다(플래그 기본 OFF — 컨트롤러가 무동작) */
  private voiceEmit(event: VoiceHapticEvent, maneuver: ManeuverType = 'straight'): void {
    if (this.flags.voiceHaptic !== true) return
    this.voice.emit(event, maneuver)
  }

  /** v1.0.0(#13) — 회전 임박(20~30m) · 여기서 · 이탈 · 근처 전이를 호출부로 본다 */
  private voiceTransitions(snap: NavigationSnapshot, prev: NavigationSnapshot | null): void {
    if (this.flags.voiceHaptic !== true) return
    const maneuver = (snap.maneuver ?? 'straight') as ManeuverType
    if (snap.mode === 'route') {
      const dist = snap.nextTurnM ?? Infinity
      if (snap.maneuverPhase === 'imminent' && prev?.maneuverPhase !== 'imminent' && dist >= VOICE_TURN_SOON_MIN_M && dist <= VOICE_TURN_SOON_MAX_M) {
        this.voiceEmit('turnSoon', maneuver)
      }
      if (snap.maneuverPhase === 'here' && prev?.maneuverPhase !== 'here') this.voiceEmit('turnHere', maneuver)
      if (snap.offRoute && !prev?.offRoute) this.voiceEmit('offRoute', maneuver)
    }
    if (prev && prev.arrival === 'approach' && (snap.arrival === 'near' || snap.arrival === 'entrance')) this.voiceEmit('arriving')
  }

  /** v1.0.0(#14) — 더 가까운 화장실 후보(캐시 재정렬 — 네트워크 0) */
  quickSwitchCandidates(): QuickSwitchCandidate[] {
    if (this.flags.quickDestinationSwitch === false) return []
    if (this.view !== 'move' || !this.selectedFacility || !this.location) return []
    const cur = this.selectedEntry()
    if (!cur) return []
    const loc = this.location
    return rankQuickSwitchCandidates(
      { lat: loc.latitude, lon: loc.longitude },
      this.selectedFacility.id,
      cur.distanceM,
      this.entries.map((e) => ({ id: e.facility.id, name: e.facility.name, lat: e.facility.lat, lon: e.facility.lon })),
    )
  }

  /** v1.0.0(#14) — 전환 확인 대기 열기(자동 전환 금지 — 탭으로만 확인) */
  private beginSwitchConfirm(): PluginEventResult {
    if (this.view !== 'move' || this.routeStatus === 'requesting') return 'ignored'
    const top = this.quickSwitchCandidates()[0]
    if (!top) return 'ignored'
    const name = top.name ?? t(this.langOf(), 'unnamedFacility')
    this.switchConfirm = {
      facilityId: top.id,
      name,
      distanceM: top.distanceM,
      until: this.now().getTime() + 8000,
    }
    this.interactionEpoch++
    void this.renderPage()
    return 'updated'
  }

  /** v1.0.0(#14) — 목적지 전환 + 즉시 직선 안내(API 0회 · 캐시 재정렬만) */
  private async performQuickSwitch(facilityId: string): Promise<PluginEventResult> {
    if (this.view !== 'move') return 'ignored'
    const target = this.entries.find((e) => e.facility.id === facilityId)?.facility ?? this.facilities.find((f) => f.id === facilityId)
    if (!target) return 'ignored'
    this.beginTransition()
    try {
      this.switchConfirm = null
      this.selectedId = target.id
      this.selectedFacility = target
      this.tripFacilityId = target.id
      this.tripEpoch++
      this.autoGuard.syncTrip(this.tripEpoch)
      this.routingManager.cancelRoute()
      this.routingManager.endTrip()
      this.routingManager.beginTrip(target.id)
      this.resetRouteState()
      this.routeRevision++
      this.moveViewMode = 'map'
      this.interactionEpoch++
      this.sketchAnchor = null
      this.sketch = null
      this.sketchKey = ''
      // v1.4.1(B9·C7) — 이전 목적지의 도로·상세·경로 요청을 취소하고 세대를 올려 늦은 응답이 새 목적지를 덮지 못하게 한다
      if (this.v141('tripFrameIsolationV2')) {
        this.cancelRoadFetch()
        this.detailSource = null
        this.detailTag = ''
        this.detailCoverage = null
        this.detailState = 'idle'
        this.detailMissing = []
        this.detailRetryKey = ''
        this.detailRetryAt = 0
        this.routeRequestSeq++
        this.pendingRequest = null
      }
      this.roadCoverage = null
      this.roadFailure = null
      this.roadLines = null
      // v1.4.1(B4) — 이전 목적지 완성 약도 프레임 캐시 무효화(도로 데이터 캐시와 분리)
      this.invalidateSketchFrameCache()
      this.lastSentRendererKind = null
      this.lastSentRendererPageEpoch = -1
      this.resetMapReadiness()
      this.navSnapshot = null
      // v1.1.2 (E-70) — 목적지 전환은 새 안내 세션 — 카메라 앵커도 첫 프레임 가운데로
      this.routeCameraAnchor.reset()
      this.engine.resetTrip('straight')
      const loc = this.location
      if (loc) this.moveStartDistanceM = haversineM(loc.latitude, loc.longitude, target.lat, target.lon)
      // 목적지 변경 → 긴급 약도 1장
      this.markUrgentSketch()
      await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
      await this.renderPage()
      return 'switched'
    } finally {
      this.endTransition()
    }
  }

  /** v1.0.0(#12) — 사용자 확인(`도착 확인`)으로 도착 확정(GPS 반경만으로 자동 종료하지 않는다) */
  private async confirmArrival(): Promise<PluginEventResult> {
    if (this.view !== 'move') return 'ignored'
    const nowMs = this.now().getTime()
    if (this.moveMode === 'route' && this.routeTracker) {
      this.routeTracker.confirmArrival()
      await this.updateNavigation(nowMs)
    } else {
      const snap = this.engine.confirmArrival(nowMs)
      if (snap) this.navSnapshot = snap
      this.syncNavigationActivity()
    }
    await this.renderPage()
    return 'updated'
  }

  /** v1.0.0(#6) — 이 기기가 Android 절대 방향 센서를 지원하는가 */
  private compassSupported(): boolean {
    if (this.deps.compassSupport) {
      try {
        return this.deps.compassSupport() === true
      } catch {
        return false
      }
    }
    return isAbsoluteCompassSupported(globalThis as unknown as { DeviceOrientationEvent?: unknown; ondeviceorientationabsolute?: unknown })
  }

  /** v1.0.0(#6) — 나침반 1회 안내 카드를 이미 보여 줬는지 불러오기(1비트만 저장) */
  private async loadCompassPromptShown(): Promise<void> {
    try {
      const g = this.bridge.getLocalStorage
      if (typeof g === 'function') {
        const v = await g.call(this.bridge, COMPASS_PROMPT_STORAGE_KEY)
        if (String(v ?? '').trim() === '1') this.compassPromptShown = true
      }
    } catch {
      /* 저장 읽기 실패 — 메모리 기준 유지 */
    }
  }

  private async persistCompassPromptShown(): Promise<void> {
    try {
      const s = this.bridge.setLocalStorage
      if (typeof s === 'function') await s.call(this.bridge, COMPASS_PROMPT_STORAGE_KEY, '1')
    } catch {
      /* 저장 실패 — 다음 이동에서 다시 물을 뿐 */
    }
  }

  /**
   * v1.0.0(#6 compassPrompt) — 첫 이동 시작 시 1회 opt-in 카드(Android 절대 방향 지원 기기 · 미동의 시 무언 무시).
   *  카드를 보여 줬으면 true(이번 openMove 는 카드에서 멈춘다). 자동으로 켜지 않는다(동의는 탭).
   */
  private async maybeCompassPrompt(): Promise<boolean> {
    if (this.flags.compassPrompt === false) return false
    if (this.view === 'move') return false
    if (this.compassEnabled || this.compassPromptShown || this.compassPromptPending) return false
    const supported = this.compassSupported()
    if (!shouldShowCompassPrompt({ flagOn: true, supported, compassEnabled: this.compassEnabled, alreadyShown: this.compassPromptShown })) return false
    this.compassPromptShown = true
    this.compassPromptPending = true
    void this.persistCompassPromptShown()
    this.showMessage('compassPromptTitle', 'compassPromptHint', 'compass')
    await this.renderPage()
    return true
  }

  /** 카드에서 동의를 탭함 — 나침반을 켜고 이동 화면을 연다 */
  private async acceptCompassPrompt(): Promise<PluginEventResult> {
    this.compassPromptPending = false
    try {
      this.deps.onCompassConsent?.()
    } catch {
      /* main 센서 시작 실패 — GPS 방향만으로 계속 */
    }
    this.setCompassEnabled(true)
    await this.openMove()
    return 'moved'
  }

  /** 카드에서 더블탭(건너뛰기) — 다시 묻지 않고 이동 화면을 연다 */
  private async skipCompassPrompt(): Promise<PluginEventResult> {
    this.compassPromptPending = false
    await this.openMove()
    return 'moved'
  }

  /** 이동 화면에서 화면에 보일 내용(글자·다이얼·약도)이 바뀌었을 때만 렌더를 요청한다 */
  private async renderIfDue(nowMs: number): Promise<boolean> {
    const spec = this.buildSpec()
    const prev = this.lastSpec
    let dirty = false
    if (!prev || prev.kind !== spec.kind) dirty = true
    else if (spec.texts.some((tx) => (prev.texts.find((o) => o.id === tx.id)?.content ?? '') !== tx.content)) dirty = true
    if (!dirty) {
      const dialKey = this.dialImageKey()
      if (dialKey != null) {
        const pending = this.pendingImages.get(CID.dial)
        if (this.pushedImageKeys.get(CID.dial) !== dialKey && pending?.key !== dialKey) dirty = true
      }
      const sketchIm = spec.images?.find((im) => im.name === 'sketch')
      if (sketchIm) {
        if (this.flowDepthMapPreparing() && !(this.directionViewActive() && this.dialModel)) {
          // v1.4.0 — 준비 중에는 직전 정상 프레임이 있을 때만 약도 키를 비교한다(없으면 보낼 프레임이 없다)
          // v1.4.1(B4) — 재사용 조건은 여정·목적지·프레임 세대 일치
          const sizeKey = `${sketchIm.w}x${sketchIm.h}`
          const hasLast = this.sketchFrameCacheReusable(sizeKey)
          if (hasLast) {
            const sk = this.preparingSketchImageKey(sketchIm)
            const pending = this.pendingImages.get(CID.sketch)
            if (this.pushedImageKeys.get(CID.sketch) !== sk && pending?.key !== sk) dirty = true
          }
        } else {
          const sk = this.sketchImageKey(sketchIm)
          const pending = this.pendingImages.get(CID.sketch)
          if (this.pushedImageKeys.get(CID.sketch) !== sk && pending?.key !== sk) dirty = true
        }
      }
    }
    if (!dirty) return false
    return this.renderPage()
  }

  /** 새 위치 주변을 다시 받아 목록만 갱신(상세·이동 화면이면 entries 만 교체) */
  private async reloadAroundNewLocation(): Promise<void> {
    const loc = this.location
    if (!loc) return
    const gen = ++this.requestSeq
    try {
      const res = await this.deps.loadFacilities(loc.latitude, loc.longitude, this.searchRadiusM)
      if (gen !== this.requestSeq) return
      this.region = res.region
      this.noteDataResult(res, this.searchRadiusM)
      this.publishDiag()
      this.facilities = res.facilities.filter((f) => !isExcludedAccess(f))
      this.loadedCenter = { lat: loc.latitude, lon: loc.longitude }
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (this.view === 'list') {
        if (this.entries.length === 0) {
          this.showMessage(this.expanded ? 'noNearbyAll' : 'noNearby', this.expanded ? 'noNearbyAllSub' : 'noNearbySub', this.expanded ? 'retry' : 'expand')
        }
        await this.renderPage()
      }
    } catch (e) {
      /* 재시도 실패는 현재 화면 유지 */
      this.diag.dataError = errorText(e)
      this.publishDiag()
    }
  }

  /** 위치가 없으면 한 번 더 받아 온다(권한 허용 직후·재시도). v0.9.4 — 끊김 중이면 새 픽스를 받았을 때만 성공으로 본다 */
  private async ensureLocation(): Promise<boolean> {
    if (this.location && !this.lastLocationStale) return true
    try {
      // v0.7.0 — single-flight 관리자 경유(진행 중인 요청이 있으면 공유)
      const loc = await this.source.requestOnce('manual', 4000)
      if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
        this.applyFixState(loc as AppLocationLike, this.now().getTime())
        if (this.lastLocationStale) this.clearStaleMode()
        this.publishDiag()
      }
    } catch (e) {
      this.diag.locationError = errorText(e)
      this.publishDiag()
    }
    return !!this.location && !this.lastLocationStale
  }

  /**
   * v0.9.4 — 위치를 얻지 못했을 때의 분기: 최근 픽스가 있으면 `마지막 위치 기준` 목록(절충안),
   * 없으면 단독 실행 안내 카드(`위치 잡는 중…` → 재시도 → `폰에서 앱을 한 번 열어 주세요`).
   */
  private async handleLocationUnavailable(): Promise<void> {
    if (this.hasUsableLocation()) {
      if (this.view === 'message') {
        this.clearLocationGuide()
        this.lastLocationStale = true
        this.startStaleRetryLoop()
        await this.loadAndRenderList()
        return
      }
      await this.enterStaleMode()
      return
    }
    await this.beginLocationGuide({})
  }

  /** 5km 확장 검색 — 현재 반경을 5km 로 넓히고 다시 불러온다. 이미 확장했으면 무시. */
  async expandSearch(): Promise<PluginEventResult> {
    if (this.view !== 'message' && this.view !== 'list') return 'ignored'
    if (this.expanded) return 'ignored'
    this.markUserIntent()
    this.listForceRefresh = true
    this.expanded = true
    this.searchRadiusM = this.expandedRadiusM
    if (!(await this.ensureLocation())) {
      await this.handleLocationUnavailable()
      return 'ignored'
    }
    await this.loadAndRenderList()
    return 'expanded'
  }

  /** 안내·오류 화면 — 반경 확장 없이 위치·데이터만 다시 시도한다(메뉴 `다시 시도`). */
  async retryOnly(): Promise<PluginEventResult> {
    if (this.view !== 'message') return 'ignored'
    this.markUserIntent()
    // v0.9.4 — 단독 실행 안내 카드면 재시도 루프를 처음부터 다시 시작한다
    if (this.locationGuide !== 'none') {
      await this.restartLocationGuide()
      return 'retried'
    }
    if (!(await this.ensureLocation())) {
      await this.handleLocationUnavailable()
      return 'ignored'
    }
    await this.loadAndRenderList()
    return 'retried'
  }

  /** 새로고침 — 목록·로딩·이동 화면에서 현재 위치·반경 그대로 다시 불러온다. */
  async refresh(): Promise<PluginEventResult> {
    // v1.4.2 — 수동 새로고침: 실패한 의도 폐기 · 복구 게이트 우회 · 목록 디바운스/정렬 유예 무시하고 즉시 반영
    this.markUserIntent()
    this.listForceRefresh = true
    this.listSuppressSince = 0
    this.listTapAt = 0
    if (this.view === 'message') return this.retryOnly()
    if (this.view === 'move') return this.refreshMove()
    if (this.view !== 'list' && this.view !== 'loading') return 'ignored'
    // v0.9.4 — `마지막 위치 기준` 목록에서는 지금 바로 재확보를 시도한다(성공하면 배지 제거)
    if (this.view === 'list' && this.lastLocationStale) return this.manualStaleRetry()
    if (!(await this.ensureLocation())) {
      if (this.view === 'loading') return 'ignored'
      await this.handleLocationUnavailable()
      return 'ignored'
    }
    await this.loadAndRenderList()
    return 'updated'
  }

  /**
   * 안내·오류 화면에서 단일 탭 — `주변에 없음`(expand)이면 5km 확장, 단독 실행 안내 카드면 재시도 루프 재시작, 그 밖에는 다시 시도.
   * v0.5.1 — 탭은 여전히 재시도·확장, 반경 확장은 메뉴 `5km 확장 검색`으로도 닿는다.
   */
  async retry(): Promise<PluginEventResult> {
    // v1.0.0(#6) — 나침반 opt-in 카드: 탭 = 켜기(동의) → 이동 화면으로
    if (this.view === 'message' && this.messageAction === 'compass') return this.acceptCompassPrompt()
    if (this.view === 'message' && this.messageAction === 'expand' && !this.expanded) return this.expandSearch()
    if (this.view === 'message' && this.locationGuide !== 'none') {
      await this.restartLocationGuide()
      return 'retried'
    }
    return this.retryOnly()
  }

  /**
   * v0.9.1 — 이동 화면 새로고침(OS 메뉴 4번째 슬롯): 현재 위치를 한 번 다시 읽어 앵커·약도·표시를 갱신한다.
   *  도보 경로 API 호출은 0회(재탐색이 아니다 — 경로가 있으면 그대로 둔다).
   */
  private async refreshMove(): Promise<PluginEventResult> {
    if (this.view !== 'move') return 'ignored'
    await this.refreshLocationFromBridge('manual', MOVE_LOCATION_POLL_TIMEOUT_MS)
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    await this.renderPage()
    return 'updated'
  }

  /** v0.5.4 BUG-10 — 열 인덱스는 항상 화면에 그린 스냅샷(displayedEntries)으로 푼다 */
  private async openDetail(index: number): Promise<void> {
    const e = this.displayedEntries[index]
    if (!e) return
    await this.openDetailEntry(e)
  }

  /**
   * v1.4.1(K3) — 목록 탭을 **시설 ID** 로 열한다: 커밋된 스냅샷(또는 표시 목록)에서 시설 ID 를 찾아 검증한 뒤,
   * 지금 entries/시설 목록에서 같은 시설 ID 를 재확인해 연다(이전 목록과 새 목록이 섞여도 다른 화장실이 열리지 않는다).
   */
  private async openDetailByFacilityId(
    facilityId: string,
    src?: ReadonlyArray<NearbyFacility<DisplayFacility>>,
  ): Promise<boolean> {
    if (!facilityId) return false
    const snapshot = src ?? (this.v141('listSnapshotAtomicV1') && this.committedScreen ? this.committedScreen.entries : this.displayedEntries)
    const e =
      snapshot.find((x) => x.facility.id === facilityId) ??
      this.entries.find((x) => x.facility.id === facilityId) ??
      null
    if (!e) return false
    await this.openDetailEntry(e)
    return true
  }

  /** 시설 하나를 상세 화면으로 연다(v1.4.1 — 전환 잠금 · 더블탭 가드 · 이전 약도 프레임 캐시 무효화) */
  private async openDetailEntry(e: NearbyFacility<DisplayFacility>): Promise<void> {
    if (this.view === 'move') this.source.stopSession()
    // v0.7.1 F-01 — 다른 시설을 고르면 이전 이동 세션(활성 경로 포함)은 끝난다
    if (this.selectedId !== e.facility.id) this.endTrip()
    this.navEpoch++
    this.pageEpoch++
    this.selectedId = e.facility.id
    this.selectedFacility = e.facility
    this.view = 'detail'
    // v1.4.1(B2) — 목록 선택 직후 350ms 더블탭 가드 · (B4) 이전 목적지 약도 프레임 캐시 무효화
    this.armTapGuard()
    this.invalidateSketchFrameCache()
    this.beginTransition()
    try {
      await this.renderPage()
    } finally {
      this.endTransition()
    }
  }

  /**
   * v0.7.0 — ④ 단일 렌더 스케줄러의 Slow 정책: 약도 기준점(anchor)이 바뀐 경우에만
   * SketchModel 을 다시 만들고, 도로 데이터는 커버리지(roadDataKey) 기준으로 재사용한다.
   *  - 위치 10m · 회전 15° · 축척 경계 · 도로 도착 · 경로 버전/회전 지점 변경 때만 재기준.
   *  - 경로 모드 sketchKey 에 원시 heading 1°·alongM 5m 를 넣지 않는다(O-1).
   */
  private updateSketchForSnapshot(snap: NavigationSnapshot, opts: { forceAnchor?: boolean } = {}): void {
    const f = this.selectedFacility
    const loc = this.location
    if (!f || !loc) return
    const heading = this.currentHeading()
    const isRoute = this.moveMode === 'route' && this.routeTracker != null
    const baseDistance = isRoute && this.routeState ? this.routeState.distanceToNextStepM : snap.displayedDistanceM
    // v1.4.1(B6 departureReanchorV1) — 출발 감지 뒤 첫 계산은 강제 재기준(새 위치·새 키·dirty)
    const departureReanchor = opts.forceAnchor || (this.v141('departureReanchorV1') && this.sketchDepartureReanchor)
    if (departureReanchor) this.sketchDepartureReanchor = false
    const prevSpan = departureReanchor ? null : this.sketchAnchor?.spanM ?? null
    // v1.1.2 (E-70) — 카메라 앵커 단계(0=0.5 가운데 · 1=0.6 · 2=0.7). 롤백이면 0.5 · 기존 축척식(2.2d)
    const cameraAnchorOn = this.flags.routeCameraAnchorV1 !== false
    const cameraStage = isRoute && cameraAnchorOn ? this.routeCameraAnchor.stage : 0
    const anchorYRatio = cameraAnchorOn ? routeCameraAnchorRatioForStage(cameraStage) : ROUTE_CAMERA_ANCHOR_CENTER_RATIO
    const bannerText = isRoute ? this.offRouteBannerText() ?? undefined : undefined
    let span: number
    if (this.flags.stableZoomV2 !== false) {
      // v1.3.0(stableZoomV2 · P0-4) — 자동 상한 400m · top=12 고정 · ±20% · 5초 유지 · 1단계 · 정지 유지 · 모드 디바운스
      const nowZ = this.now().getTime()
      const stopped = snap.paused === true || (this.speedReliable && this.speedMps != null && this.speedMps <= 0.3)
      const z = isRoute
        ? this.stableZoom.update({
            nowMs: nowZ,
            modal: 'route',
            distanceM: baseDistance,
            anchorYRatio,
            stopped,
            manualOverview: this.routeOverview,
            routeTotalM: this.routeResult?.distance,
          })
        : this.stableZoom.update({ nowMs: nowZ, modal: 'straight', distanceM: baseDistance, stopped })
      span = z.spanM
    } else {
      span = isRoute
        ? this.scheduler.spanWithHysteresis(
            cameraAnchorOn ? routeSketchAnchorSpan(baseDistance, anchorYRatio, bannerText != null) : routeSketchSpanForDistance(baseDistance),
            prevSpan,
          )
        : this.scheduler.stableSpanForDistance(baseDistance, prevSpan)
    }
    // v1.4.1(C11 mapReadinessV3) — 도로 실패('D') 캐시를 정상 커버리지와 분리: TTL 이 지나면 같은 위치에서도 재시도한다
    const failureExpired = this.v141('mapReadinessV3') && this.roadFailureExpired()
    const covered = !failureExpired && this.scheduler.roadCovers(this.roadCoverage, loc.latitude, loc.longitude, span, DATA_TAG)
    // v1.1.3(F-08) — span 이 넓어져 새 도로선 요청이 진행 중이어도 직전에 받아 둔 도로선을 그대로 유지한다
    //  (stale-while-revalidate — 화면 밖 도로선은 모델이 bbox 로 걸러내고, 겹치는 부분만 현재 축척으로 다시 투영된다).
    //  점 약도(dots) 강등은 캐시된 도로선이 정말 하나도 없을 때만.
    const cachedLines: RoadLine[] | null = this.roadLines && this.roadLines.length > 0 ? this.roadLines : null
    const lines: RoadLine[] | null = cachedLines
    // v0.9.1 — 상세 약도(건물·골목·공원·라벨)는 기본 간선 위에 병행 합성한다(온라인 허용 + 상세 게이트)
    const detailOk = this.detailEnabledAt(loc.latitude, loc.longitude)
    const detailSrc = detailOk ? this.detailFor(loc.latitude, loc.longitude, span) : null
    const roadTag = `${lines && lines.length > 0 ? `R${lines.length}` : 'D'}${detailSrc ? this.detailCoverage?.tag ?? 'D' : 'D'}`
    const candidate: SketchAnchor = {
      lat: loc.latitude,
      lon: loc.longitude,
      headingDeg: heading,
      spanM: span,
      modal: isRoute ? 'route' : 'straight',
      facilityId: f.id,
      routeRevision: this.routeRevision,
      nextStepIndex: isRoute ? this.routeState?.nextStepIndex ?? null : null,
      offRoute: isRoute ? this.routeState?.offRoute ?? false : false,
      arrived: snap.arrival === 'arrived',
      roadTag,
      // v0.8.0 — 상단 반전 띠 배너 문구(이탈 중일 때만). 거리 양자화로 문구가 매 fix 바뀌지 않는다
      bannerText: isRoute ? bannerText : undefined,
      // v1.1.2 (E-70) — 앵커 단계도 기준값이다: 단계가 바뀌면 약도를 다시 기준한다(needsReanchor·키)
      cameraStage: isRoute ? cameraStage : undefined,
    }
    const anchorChanged = departureReanchor || this.scheduler.needsReanchor(this.sketchAnchor, candidate)
    if (anchorChanged) {
      this.sketchAnchor = candidate
      this.rebuildSketchModel(lines)
      // v1.3.2(adaptiveSketchInterval) — 내용 변화로 기준점이 바뀜(정지 중에도 실제 변화 프레임은 보낼 수 있게)
      if (!departureReanchor) this.scheduler.noteSketchAnchorChanged()
    }
    if (!covered) this.requestRoadLines({ lat: loc.latitude, lon: loc.longitude }, span)
    // 상세는 기본 간선을 먼저 그린 뒤 나중에 합성한다 — 실패해도 기존 약도가 그대로 남는다
    // v0.9.2 — 커버된 빈 타일(정상 빈 영역)이나 실패 백오프 중이면 재요청하지 않는다(D-03·DX-02)
    if (detailOk && !detailSrc && !this.detailCoveredAt(loc.latitude, loc.longitude, span)) {
      this.requestDetail({ lat: loc.latitude, lon: loc.longitude }, span)
    }
  }

  /** v0.9.2 — 진단용 현재 상세 상태(게이트 OFF 는 disabled) */
  private currentDetailState(): 'idle' | 'disabled' | 'ok' | 'partial' | 'empty' | 'failed' {
    const loc = this.location
    if (loc && !this.detailEnabledAt(loc.latitude, loc.longitude)) return 'disabled'
    return this.detailState
  }

  /** v0.9.1 — 상세 약도 허용 여부(코드 게이트 · 의존성 · 자동 도로 ON · 한국 병행 플래그) */
  private detailEnabledAt(lat: number, lon: number): boolean {
    if (this.flags.detailSketchV1 !== true) return false
    if (typeof this.deps.loadDetail !== 'function') return false
    // v0.9.2(DZ-33·DX-03) — autoLive OFF 면 no-op 로더를 부르지도 않는다
    if (this.deps.detailAutoLive && this.deps.detailAutoLive() !== true) return false
    if (isKorea(lat, lon) && this.flags.ofmDetailKoreaV1 !== true) return false
    return true
  }

  /** v1.1.3(F-03) — 캐시된 상세가 이 화면(spatial) 범위를 지리적으로 포함하는가(span 완전 일치 대신) */
  private detailCoversSpan(lat: number, lon: number, span: number): boolean {
    return detailCoverageCovers(this.detailCoverage, lat, lon, span)
  }

  /** 현재 위치·표시 폭에 상세 소스가 유효한가 — 받아 둔 커버리지가 화면을 덮고 중심이 성공 타일 안일 때(DZ-34) */
  private detailFor(lat: number, lon: number, span: number): SketchDetailSource | null {
    const c = this.detailCoverage
    if (!c || !this.detailSource) return null
    if (!this.detailCoversSpan(lat, lon, span)) return null
    return this.detailTileStatusAt(c, lat, lon) === 'ok' ? this.detailSource : null
  }

  /** 이 지점이 성공(또는 정상 빈) 타일 커버리지 안인가 — 그렇다면 상세를 다시 요청하지 않는다 */
  private detailCoveredAt(lat: number, lon: number, span: number): boolean {
    const c = this.detailCoverage
    if (!c || !this.detailCoversSpan(lat, lon, span)) return false
    const s = this.detailTileStatusAt(c, lat, lon)
    return s === 'ok' || s === 'empty'
  }

  private detailTileStatusAt(
    c: { tiles: DetailTileCoverage[] }, lat: number, lon: number,
  ): DetailTileCoverage['status'] | null {
    for (const t of c.tiles) {
      if (lat >= t.bbox[0] && lat <= t.bbox[2] && lon >= t.bbox[1] && lon <= t.bbox[3]) return t.status
    }
    return null
  }

  /** 현재 anchor(+최신 routeState 스냅샷)로 SketchModel 재생성 — tracker.update 는 하지 않는다 */
  private rebuildSketchModel(lines: RoadLine[] | null): void {
    const anchor = this.sketchAnchor
    const f = this.selectedFacility
    if (!anchor || !f) return
    const center = { lat: anchor.lat, lon: anchor.lon }
    const detail = this.detailEnabledAt(anchor.lat, anchor.lon) ? this.detailFor(anchor.lat, anchor.lon, anchor.spanM) : null
    if (anchor.modal === 'route' && this.routeTracker && this.routeState) {
      // v1.1.2 (E-70) — self-앵커 투영(단계 비율 0.5/0.6/0.7). 롤백이면 v1.1.1 중간 중심 그대로
      const cameraAnchorOn = this.flags.routeCameraAnchorV1 !== false
      this.sketch = buildRouteSketchModel({
        center,
        target: { lat: f.lat, lon: f.lon },
        lines,
        width: SKETCH_WIDTH,
        height: SKETCH_HEIGHT,
        spanM: anchor.spanM,
        headingDeg: anchor.headingDeg,
        tracker: this.routeTracker,
        state: this.routeState,
        banner: anchor.bannerText ?? null,
        detail,
        ...(cameraAnchorOn
          ? { anchorYRatio: routeCameraAnchorRatioForStage(anchor.cameraStage ?? 0) }
          : { legacyMidpointCenter: true }),
      })
    } else {
      this.sketch = buildSketchModel({
        center,
        self: center,
        target: { lat: f.lat, lon: f.lon },
        lines,
        width: SKETCH_WIDTH,
        height: SKETCH_HEIGHT,
        spanM: anchor.spanM,
        headingDeg: anchor.headingDeg,
        detail,
      })
    }
    this.sketchFacilityId = f.id
    this.sketchCenterKey = `${Math.round(anchor.lat * 1e4)}_${Math.round(anchor.lon * 1e4)}`
    this.sketchSpan = anchor.spanM
    this.sketchHeading = anchor.headingDeg
    this.sketchKey = this.scheduler.buildSketchKey(anchor)
  }

  /**
   * v1.1.2 (E-70) — 경로 약도 카메라 앵커 상태 머신에 fix 1건을 반영한다(기존 속도·신뢰도 신호 재사용 · 새 GPS 필터 없음).
   *  · reliable = 기존 SpeedSampler 신뢰 표본 + 추정기 품질 good/fair + locating 아님
   *  · 나침반 heading 단독으로는 전환하지 않는다(이 입력에 heading 이 없다).
   */
  private updateRouteCameraAnchor(snap: NavigationSnapshot, nowMs: number): void {
    if (this.flags.routeCameraAnchorV1 === false) return
    const loc = this.location
    if (!loc) return
    const q = this.lastEstimate?.quality ?? snap.quality
    const qualityOk = q === 'good' || q === 'fair'
    const reliable = this.speedReliable === true && qualityOk && !snap.locating && snap.locationHealth !== 'locating'
    this.routeCameraAnchor.update({
      nowMs,
      lat: loc.latitude,
      lon: loc.longitude,
      speedMps: this.speedMps,
      reliable,
      arrived: snap.arrival === 'arrived' || this.routeState?.arrived === true,
    })
  }

  /**
   * v1.1.2 (E-70) — 약도 프레임 1장이 실제로 전송된 뒤 앵커 단계가 바뀌었다:
   * 같은 fix 상태로 기준점만 다시 만들고(추적기 update 없음 — fix 당 1회 계약 유지) 다음 예약 전송 기회에 새 단계 프레임을 보낸다.
   */
  private onCameraAnchorStepped(): void {
    if (this.view !== 'move' || this.moveMode !== 'route' || !this.routeTracker || !this.routeState) return
    if (!this.navSnapshot || !this.selectedFacility || !this.location) return
    this.updateSketchForSnapshot(this.navSnapshot)
    void this.renderPage()
  }

  /**
   * v0.7.0 — 도로선 비동기 로드(한국 roads/kr → 휴대폰 오프라인 팩 → OpenFreeMap 실시간 z13 → null).
   * 요청 폭은 표시 폭의 1.5배(roadFetchSpan) — 화면보다 넓게 받아 이동 중에는 다시 요청하지 않는다(커버리지).
   * 요청 세대·AbortSignal·pageEpoch 3중 검사로 늦게 온 응답이 현재 약도를 덮지 못하게 한다.
   */
  private requestRoadLines(center: { lat: number; lon: number }, span: number): void {
    const load = this.deps.loadRoadLines
    const key = this.scheduler.roadDataKey(center.lat, center.lon, span, DATA_TAG)
    if (this.roadPendingKey === key) return
    const fetchSpan = this.scheduler.roadFetchSpan(span)
    if (!load) {
      this.roadLines = null
      this.roadCoverage = { lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key, linesTag: 'D' }
      return
    }
    const seq = ++this.roadFetchSeq
    const epoch = this.pageEpoch
    // v1.4.1(B9 tripFrameIsolationV2) — 응답 세대 검증: 요청 뒤 여정·목적지가 바꿔면 늦은 응답을 버린다(C7 동시 예방)
    const tripAt = this.tripEpoch
    const facilityAt = this.selectedFacility?.id ?? null
    this.roadPendingKey = key
    try {
      this.roadAbort?.abort()
    } catch {
      /* ignore */
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    this.roadAbort = ctrl
    const opts: { spanM?: number; signal?: AbortSignal } = { spanM: fetchSpan }
    if (ctrl) opts.signal = ctrl.signal
    void Promise.resolve()
      .then(() => load(center.lat, center.lon, opts))
      .catch(() => null)
      .then((lines) => {
        // 3단 검사 — ① 취소 신호 ② 요청 세대 ③ 화면 세대(pageEpoch)
        if (ctrl?.signal.aborted) return
        if (seq !== this.roadFetchSeq) return // 늦게 온 옛 응답은 버린다
        if (epoch !== this.pageEpoch) return // 다른 화면 세대의 응답은 버린다
        if (
          this.v141('tripFrameIsolationV2') &&
          (tripAt !== this.tripEpoch || facilityAt !== (this.selectedFacility?.id ?? null))
        ) return // 다른 목적지·여정의 응답은 덮어쓰지 않는다(B9)
        this.roadPendingKey = ''
        this.roadAbort = null
        this.roadLines = lines ?? null
        const linesTag = lines && lines.length > 0 ? `R${lines.length}` : 'D'
        // v1.4.1(C11) — 실패('D') 캐시를 정상 커버리지와 분리해 기록한다(짧은 TTL 뒤 재시도)
        if (linesTag === 'D') this.roadFailure = { lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key, failedAt: this.now().getTime() }
        else this.roadFailure = null
        this.roadCoverage = { lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key, linesTag }
        if (this.view !== 'move' || !this.selectedFacility || !this.navSnapshot) return
        const anchor = this.sketchAnchor
        const isRoute = this.moveMode === 'route' && this.routeTracker != null
        if (!anchor || anchor.modal !== (isRoute ? 'route' : 'straight')) return
        // 도로선만 교체 — 같은 기준점으로 약도만 다시 만든다(경로 추적기 update 없음 → fix 당 1회 계약 유지)
        this.sketchAnchor = { ...anchor, roadTag: `${linesTag}${this.detailFor(anchor.lat, anchor.lon, anchor.spanM) ? this.detailCoverage?.tag ?? 'D' : 'D'}` }
        this.rebuildSketchModel(this.roadLines)
        void this.renderPage()
      })
  }

  /**
   * v0.9.1 → v0.9.2 — z14 상세 레이어 비동기 요청(선택): 기본 간선 약도를 먼저 그린 뒤 나중에 합성한다.
   *  · 반환 계약 ready/partial/empty/failed/disabled 를 그대로 상태로 반영한다(D-03·DX-02·GX-03).
   *  · 실패·부분 수신은 같은 요청 키에 대해 retryAt(백오프) 전까지 다시 보내지 않는다(1Hz 재요청 루프 차단).
   *  · partial 은 성공 타일 bbox 만 커버리지로 기록 → 미커버 구간으로 가면 보완 요청(DZ-34).
   *  · 실패 시 기존 상세가 현재 위치를 덮고 있으면 유지한다(DX-04).
   *  · 요청 세대·AbortSignal·pageEpoch 3중 검사(roadLines 와 같은 규칙) + 적용 직전 autoLive 재확인(DX-03).
   */
  private requestDetail(center: { lat: number; lon: number }, span: number): void {
    const load = this.deps.loadDetail
    if (!load) return
    if (!this.detailEnabledAt(center.lat, center.lon)) return
    const key = this.scheduler.roadDataKey(center.lat, center.lon, span, DATA_TAG)
    if (this.detailPendingKey === key) return
    const now0 = this.now().getTime()
    if (this.detailRetryKey === key && now0 < this.detailRetryAt) return
    const fetchSpan = this.scheduler.roadFetchSpan(span)
    const seq = ++this.detailFetchSeq
    const epoch = this.pageEpoch
    // v1.4.1(B9) — 상세 응답도 여정·목적지 세대를 검증한다
    const tripAt = this.tripEpoch
    const facilityAt = this.selectedFacility?.id ?? null
    this.detailPendingKey = key
    try {
      this.detailAbort?.abort()
    } catch {
      /* ignore */
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    this.detailAbort = ctrl
    const opts: { spanM?: number; signal?: AbortSignal } = { spanM: fetchSpan }
    if (ctrl) opts.signal = ctrl.signal
    void Promise.resolve()
      .then(() => load(center.lat, center.lon, opts))
      .catch(() => null)
      .then((raw) => {
        if (ctrl?.signal.aborted) return
        if (seq !== this.detailFetchSeq) return
        if (epoch !== this.pageEpoch) return
        if (
          this.v141('tripFrameIsolationV2') &&
          (tripAt !== this.tripEpoch || facilityAt !== (this.selectedFacility?.id ?? null))
        ) return
        this.detailPendingKey = ''
        this.detailAbort = null
        const nowMs = this.now().getTime()
        const result: DetailLoadResult = raw ?? {
          status: 'failed', source: null, tiles: [], missing: [], retryAt: nowMs + MAP_POLICY.detailRetryBaseMs,
        }
        // DX-03 — 응답 적용 직전에도 최신 autoLive/게이트를 다시 확인한다(요청 중 OFF 전환 → 폐기)
        if (result.status !== 'disabled' && !this.detailEnabledAt(center.lat, center.lon)) {
          this.detailState = 'disabled'
          this.detailSource = null
          this.detailTag = ''
          this.detailCoverage = null
          this.detailMissing = []
          this.detailRetryKey = ''
          this.detailRetryAt = 0
          if (this.view === 'move' && this.selectedFacility && this.navSnapshot) {
            const anchor = this.sketchAnchor
            if (anchor) {
              const baseTag = this.roadLines && this.roadLines.length > 0 ? `R${this.roadLines.length}` : (this.roadCoverage?.linesTag ?? 'D')
              this.sketchAnchor = { ...anchor, roadTag: `${baseTag}D` }
              this.rebuildSketchModel(this.roadLines ?? null)
            }
            void this.renderPage()
          }
          return
        }
        const tiles = result.tiles ?? []
        if (result.status === 'ready' || result.status === 'partial') {
          if (result.source) {
            this.detailSource = result.source
            this.detailTag = `${result.source.buildings.length}.${result.source.minor.length}.${result.source.parks.length}`
            const partial = result.status === 'partial'
            this.detailCoverage = {
              lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key,
              tag: `${partial ? 'P' : 'G'}${this.detailTag}`, tiles,
            }
            this.detailState = partial ? 'partial' : 'ok'
            this.detailMissing = partial ? (result.missing ?? []).slice() : []
            if (partial) {
              this.detailRetryKey = key
              this.detailRetryAt = result.retryAt ?? nowMs + MAP_POLICY.detailRetryBaseMs
            } else {
              this.detailRetryKey = ''
              this.detailRetryAt = 0
            }
          } else {
            this.applyEmptyDetail(center, span, fetchSpan, key, tiles)
          }
        } else if (result.status === 'empty') {
          this.applyEmptyDetail(center, span, fetchSpan, key, tiles)
        } else if (result.status === 'disabled') {
          this.detailState = 'disabled'
          this.detailSource = null
          this.detailTag = ''
          this.detailCoverage = null
          this.detailMissing = []
          this.detailRetryKey = ''
          this.detailRetryAt = 0
        } else {
          // failed — 데이터 없음. 기존 상세가 현재 위치를 덮고 있으면 유지한다(DX-04)
          this.detailState = 'failed'
          this.detailMissing = (result.missing ?? []).slice()
          this.detailRetryKey = key
          this.detailRetryAt = result.retryAt ?? nowMs + MAP_POLICY.detailRetryBaseMs
          const cur = this.location
          const keep = cur != null && this.detailFor(cur.latitude, cur.longitude, span) != null
          if (!keep) {
            this.detailSource = null
            this.detailTag = ''
            this.detailCoverage = { lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key, tag: 'F', tiles }
          }
        }
        if (this.view !== 'move' || !this.selectedFacility || !this.navSnapshot) return
        const anchor = this.sketchAnchor
        if (!anchor) return
        const isRoute = this.moveMode === 'route' && this.routeTracker != null
        if (anchor.modal !== (isRoute ? 'route' : 'straight')) return
        const baseTag = this.roadLines && this.roadLines.length > 0 ? `R${this.roadLines.length}` : (this.roadCoverage?.linesTag ?? 'D')
        const detailSrc = this.detailFor(anchor.lat, anchor.lon, anchor.spanM)
        this.sketchAnchor = { ...anchor, roadTag: `${baseTag}${detailSrc ? this.detailCoverage?.tag ?? 'D' : 'D'}` }
        this.rebuildSketchModel(this.roadLines ?? null)
        void this.renderPage()
      })
  }

  /** 정상 빈 영역 — 상세 없음(재시도 대상 아님). 커버된 타일은 empty 로 남긴다 */
  private applyEmptyDetail(
    center: { lat: number; lon: number }, span: number, fetchSpan: number, key: string, tiles: DetailTileCoverage[],
  ): void {
    this.detailState = 'empty'
    this.detailSource = null
    this.detailTag = ''
    this.detailMissing = []
    this.detailRetryKey = ''
    this.detailRetryAt = 0
    this.detailCoverage = { lat: center.lat, lon: center.lon, spanM: span, fetchSpanM: fetchSpan, key, tag: 'E', tiles }
  }

  /** 진행 중인 도로선·상세 요청 취소(화면을 떠날 때) */
  private cancelRoadFetch(): void {
    this.roadFetchSeq++
    this.roadPendingKey = ''
    this.roadFailure = null
    try {
      this.roadAbort?.abort()
    } catch {
      /* ignore */
    }
    this.roadAbort = null
    this.detailFetchSeq++
    this.detailPendingKey = ''
    try {
      this.detailAbort?.abort()
    } catch {
      /* ignore */
    }
    this.detailAbort = null
  }

  /** v1.4.1(C11) — 도로 실패 캐시가 TTL 을 넘겼는가(지나면 같은 위치에서도 재요청) */
  private roadFailureExpired(): boolean {
    const f = this.roadFailure
    if (!f) return false
    return this.now().getTime() - f.failedAt >= ROAD_FAILURE_TTL_MS
  }

  private resetRouteState(): void {
    this.moveMode = 'straight'
    this.routeStatus = 'idle'
    this.routeResult = null
    this.routeTracker = null
    this.routeState = null
    this.routeFallbackKind = null
    this.routeFallbackAt = 0
    this.pendingRequest = null
    this.prevRouteOffRoute = false
    // v1.3.2(bannerHysteresis) — 경로가 바뀌면 배너 거리·화살표 히스테리시스 상태 초기화
    this.bannerDistQuantizer.reset()
    this.bannerArrowHysteresis.reset()
    this.clearRouteNotice()
  }

  /**
   * v0.7.1 F-01 — 이동 세션(trip) 종료: 목록으로 나가거나 다른 시설을 고를 때만 부른다.
   * 활성 경로·추적기·도보 경로 예산(beginTrip/endTrip)·표시 상태를 모두 비운다.
   */
  private endTrip(): void {
    this.tripEpoch++
    this.autoGuard.syncTrip(this.tripEpoch)
    this.tripFacilityId = null
    this.routeRequestSeq++
    this.pendingRequest = null
    this.routingManager.cancelRoute()
    this.routingManager.endTrip()
    this.resetRouteState()
    this.routeRevision++
    this.sketchAnchor = null
    this.navSnapshot = null
    this.sketch = null
    this.sketchKey = ''
    this.roadCoverage = null
    this.roadLines = null
    this.roadFailure = null
    // v1.4.1(B4) — 여정 종료: 완성 약도 프레임 캐시·전송 렌더러·준비 상태 초기화
    this.invalidateSketchFrameCache()
    this.lastSentRendererKind = null
    this.lastSentRendererPageEpoch = -1
    this.resetMapReadiness()
    this.sketchDepartureReanchor = false
    // v0.9.1 — 상세 레이어·보기 모드도 이동 세션과 함께 초기화
    this.detailSource = null
    this.detailTag = ''
    this.detailCoverage = null
    this.detailPendingKey = ''
    this.detailState = 'idle'
    this.detailMissing = []
    this.detailRetryKey = ''
    this.detailRetryAt = 0
    this.moveViewMode = 'map'
    // v1.0.0 — 여정 전환·종료 시 대기 중 확인·긴급 플래그 정리
    this.switchConfirm = null
    this.urgentSketchPending = false
    this.lastUrgentSketchHeading = null
    this.voice.reset()
    this.speedTracker.reset('WALK')
    this.speedSampler.reset()
    // v1.2.0 — 적응형 2.5D 상태 초기화
    this.flowDepthMachine.reset()
    this.flowDepthMode = this.flowDepthActive() ? 'WALK' : 'FALLBACK'
    // v1.1.2 (E-70) — 세션 종료 — 카메라 앵커 초기화
    this.routeCameraAnchor.reset()
    // v1.3.2(adaptiveSketchInterval) — 정지·출발 감지 상태 초기화
    this.sketchWasStopped = false
    this.sketchStopLoc = null
    // v1.3.0 — 자동 줌·수동 전체 보기·4단 폴백 단계 초기화
    this.stableZoom.reset()
    this.routeOverview = false
    this.routeFallbackStage = 1
    this.speedMps = null
    this.speedReliable = false
    this.resyncing = false
    this.hiddenRisk = false
    this.criticalStatus = null
    this.engine.resetTrip('straight')
    this.syncNavigationActivity()
  }

  /**
   * v0.7.1 F-01 — 보기(ViewState)와 이동 세션(TripSession)의 수명을 분리한다.
   *  · 다른 시설 → 새 trip(경로 상태 초기화)
   *  · 같은 시설로 복귀 + 활성 경로 있음 → 기존 경로를 그대로 이어 쓴다(재요청 0, 회전 지시 유지)
   */
  private async openMove(): Promise<void> {
    // v1.4.1(B8) — 화면 전환 잠금(나침반 카드 대기 중 중복 입력 방지)
    this.beginTransition()
    try {
      await this.openMoveInner()
    } finally {
      this.endTransition()
    }
  }

  private async openMoveInner(): Promise<void> {
    // v1.0.0(#6 compassPrompt) — 첫 이동 시작 시 1회 나침반 opt-in 카드(Android 절대 방향 지원 기기만 · 자동 켜기 없음)
    if (await this.maybeCompassPrompt()) return
    // v0.6.5 — 오래된 좌표로 이동 화면을 열지 않도록 최신 위치를 먼저 시도한다(실패/null 이면 기존 위치 유지)
    await this.refreshLocationFromBridge('move-enter', MOVE_LOCATION_POLL_TIMEOUT_MS)
    const entry = this.selectedEntry()
    if (!entry) return
    const sameTrip = this.tripFacilityId === entry.facility.id
    const resumingRoute = sameTrip && this.routeActive()
    this.navEpoch++
    this.pageEpoch++
    if (!sameTrip) {
      this.tripEpoch++
      this.autoGuard.syncTrip(this.tripEpoch)
      this.tripFacilityId = entry.facility.id
      this.resetRouteState()
      this.routeRevision++
      this.moveStartDistanceM = entry.distanceM
      this.routingManager.beginTrip(entry.facility.id)
    } else if (resumingRoute) {
      // 기존 활성 경로를 유지한 채 이동 화면으로 돌아온다(요청 취소·뒤로가기 뒤에도 경로 보존)
      this.routeStatus = 'active'
      this.routingManager.beginTrip(entry.facility.id)
    } else {
      this.resetRouteState()
      this.routeRevision++
      this.moveStartDistanceM = entry.distanceM
      this.routingManager.beginTrip(entry.facility.id)
    }
    this.prevArrowIndex = null
    // v0.7.0 — 새 이동 화면 진입: 스케줄러·약도 기준점 초기화 후 첫 스냅샷(활성 경로는 유지)
    this.sketchAnchor = null
    this.sketch = null
    this.sketchKey = ''
    this.roadCoverage = null
    this.roadLines = null
    // v1.0.0(#7 unifiedNavView) — 이동 화면 진입은 항상 약도 보기(기본 map) · 방향 카드는 탭 보조
    this.moveViewMode = 'map'
    this.switchConfirm = null
    this.urgentSketchPending = false
    this.lastUrgentSketchHeading = null
    this.lastCheckingSec = -1
    this.interactionEpoch++
    this.navSnapshot = null
    // v1.1.2 (E-70) — 안내 세션의 첫 프레임은 항상 가운데(이미 걷는 중에 열었어도)
    this.routeCameraAnchor.reset()
    this.engine.resetTrip(resumingRoute ? 'route' : 'straight')
    this.scheduler.reset()
    // v1.4.1(B4) — 새 이동 화면은 이전 완성 프레임을 재사용하지 않는다(도로 데이터는 위치 기반 캐시 그대로)
    this.invalidateSketchFrameCache()
    this.lastSentRendererKind = null
    this.lastSentRendererPageEpoch = -1
    this.resetMapReadiness()
    this.armTapGuard()
    this.view = 'move'
    this.source.startSession()
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    this.syncNavigationActivity()
    await this.renderPage()
  }

  private async goBack(): Promise<PluginEventResult> {
    if (this.view === 'move') {
      // v1.4.1(B8) — 전환 잠금: 이 비동기 창의 더블탭·탭이 새 화면(루트) 종료로 새지 않는다
      this.beginTransition()
      try {
        // v0.7.1 F-01 — 보기(view)만 상세로 되돌린다. 이동 세션(활성 경로)은 유지하고, 진행 중 경로 요청만 취소한다.
        this.source.stopSession()
        this.navEpoch++
        this.pageEpoch++
        this.cancelRoadFetch()
        this.moveViewMode = 'map'
        // v1.4.1(B4) — 이동 화면을 떠나면 완성 약도 이미지 캐시를 비운다(다음 목적지·상세에서 이전 약도 재사용 금지)
        this.invalidateSketchFrameCache()
        this.lastSentRendererKind = null
        this.lastSentRendererPageEpoch = -1
        this.resetMapReadiness()
        // v1.0.0 — 화면을 떠나면 전환 확인·긴급 약도 플래그를 정리
        this.switchConfirm = null
        this.urgentSketchPending = false
        this.interactionEpoch++
        this.routeRequestSeq++
        this.routingManager.cancelRoute()
        this.pendingRequest = null
        if (this.routeActive()) {
          // 재탐색 요청 중이었다면 요청만 취소되고 기존 경로가 유지된다 → 다시 이동 화면에 오면 그대로 이어 쓴다
          this.routeStatus = 'active'
        } else {
          // 직선/요청 중(활성 경로 없음): 보던 경로 상태만 비운다(이동 세션 자체는 같은 시설에 붙어 있다)
          this.resetRouteState()
        }
        this.sketchAnchor = null
        this.sketch = null
        this.sketchKey = ''
        this.roadCoverage = null
        this.navSnapshot = null
        this.engine.resetTrip(this.routeActive() ? 'route' : 'straight')
        this.view = 'detail'
        this.urgentSketchPending = false
        this.resyncing = false
        this.hiddenRisk = false
        if (this.criticalStatus === 'BACKGROUND_RISK' || this.criticalStatus === 'RECOVERING') {
          this.criticalStatus = null
          this.scheduler.setCriticalStatus(null, this.now().getTime())
        }
        this.syncNavigationActivity()
        await this.renderPage()
        return 'back'
      } finally {
        this.endTransition()
      }
    }
    if (this.view === 'detail') {
      // v1.4.1(B8) — 상세→목록은 checkLocationStale 대기 동안 view='list' 인데 기기 화면은 상세다.
      //  전환 잠금을 걸지 않으면 이 창의 더블탭이 루트(목록) 종료로 샌다.
      this.beginTransition()
      try {
        this.navEpoch++
        this.pageEpoch++
        // v0.7.1 F-01 — 목록으로 나가면 이동 세션(활성 경로 포함)을 끝낸다
        this.endTrip()
        this.view = 'list'
        // v0.9.4 — 상세에 머무는 사이 위치가 끊겼을 수 있다 — 목록으로 오면 끊김을 다시 평가한다
        await this.checkLocationStale()
        await this.renderPage()
        return 'back'
      } finally {
        this.endTransition()
      }
    }
    return 'ignored'
  }

  // ------------------------------------------------------------------------- v0.5.4 재탐색 거절·안내
  private setRouteNotice(kind: RouteNoticeKind, secs?: number): void {
    if (this.routeNoticeTimer) clearTimeout(this.routeNoticeTimer)
    this.routeNotice = { kind, secs, until: this.now().getTime() + this.routeNoticeMs }
    this.routeNoticeTimer = setTimeout(() => {
      this.routeNoticeTimer = null
      if (this.routeNotice && this.now().getTime() >= this.routeNotice.until) {
        this.routeNotice = null
        if (this.view === 'move') void this.renderPage()
      }
    }, this.routeNoticeMs + 20)
    ;(this.routeNoticeTimer as unknown as { unref?: () => void }).unref?.()
  }

  private clearRouteNotice(): void {
    if (this.routeNoticeTimer) clearTimeout(this.routeNoticeTimer)
    this.routeNoticeTimer = null
    this.routeNotice = null
  }

  /** 지금 표시할 재탐색 거절·안내 한 줄(없으면 null). 시간이 지났으면 비운다 */
  private currentRouteNoticeLine(): string | null {
    const n = this.routeNotice
    if (!n) return null
    if (this.now().getTime() >= n.until) {
      this.routeNotice = null
      return null
    }
    return routeNoticeText(this.lang, n.kind, n.secs)
  }

  // ------------------------------------------------------------------------- v0.4.0 도보 경로
  /**
   * 도보 경로 1회 요청 — 명시적 행동(탭 · 메뉴 `경로 탐색`/`재시도`/`경로 재탐색`)으로만.
   * v0.5.4 — 거절(cooldown·한도·오프라인·일일상한)과 재탐색 실패는 **기존 경로를 버리지 않는다**.
   * 기존 경로가 없을 때만 직선 폴백으로 내려간다. 요청 소유권(navEpoch + requestId)을 검사해
   * 화면을 떠났다가 같은 시설로 되돌아와도 늦은 결과·늦은 finally 가 새 요청 상태를 건드리지 못한다.
   */
  async requestWalkingRoute(reason: 'initial' | 'reroute' | 'auto' = 'initial'): Promise<PluginEventResult> {
    if (this.view !== 'move' || !this.selectedFacility) return 'ignored'
    if (this.routeStatus === 'requesting') return 'ignored'
    // v0.7.1 F-01 — 재탐색 출발지 갱신 중 이동 세션이 바뀌거나 화면을 떠낮 수 있다
    const tripEpochBefore = this.tripEpoch
    // v0.6.5 — 재탐색(수동·v0.8.0 자동)은 최신 위치로 출발지를 계산한다(실패/null 이면 기존 위치 유지)
    if (reason !== 'initial') {
      await this.refreshLocationFromBridge('reroute', MOVE_LOCATION_POLL_TIMEOUT_MS)
      // await 동안 화면을 떠났거나 다른 요청이 시작됐을 수 있다(TS 내로잉을 피해 다시 확인)
      const statusAfter: string = this.routeStatus
      if (this.view !== 'move' || !this.selectedFacility || statusAfter === 'requesting' || tripEpochBefore !== this.tripEpoch) return 'ignored'
    }
    const entry = this.selectedEntry()
    const loc = this.location
    if (!entry || !loc) return 'ignored'

    const wasRoute = this.moveMode === 'route' && this.routeResult != null
    const previousStatus = this.routeStatus
    const navEpoch = this.navEpoch
    const tripEpoch = this.tripEpoch
    const requestId = ++this.routeRequestSeq

    /** 기존 경로가 있으면 유지 + 안내, 없으면 직선 폴백 */
    const rejectOrFail = async (noticeKind: RouteNoticeKind, fallbackKind: string, secs?: number): Promise<PluginEventResult> => {
      if (wasRoute) {
        this.routeStatus = 'active'
        this.routeFallbackKind = null
        this.routeFallbackAt = 0
        // v1.3.0(rerouteV2) — 4단 폴백: 키·한도·오프라인·429 는 3단(로컬 우회 방향), 그 밖은 2단(기존 경로 유지+복귀 방향)
        if (this.flags.rerouteV2 !== false) {
          this.routeFallbackStage = noticeKind === 'no_key' || noticeKind === 'daily_cap' || noticeKind === 'offline' || noticeKind === 'rate_limited' ? 3 : 2
        }
        this.setRouteNotice(noticeKind, secs)
        await this.renderPage()
        return 'ignored'
      }
      this.clearRouteNotice()
      this.routeStatus = 'fallback'
      this.routeFallbackKind = fallbackKind
      this.routeFallbackAt = this.now().getTime()
      // v1.3.0(rerouteV2) — 경로 없음 → 4단(직선 방위·거리 + 지도·내 위치 유지 · 직전 도로선 보존)
      if (this.flags.rerouteV2 !== false) this.routeFallbackStage = 4
      this.moveMode = 'straight'
      this.routeResult = null
      this.routeTracker = null
      this.routeState = null
      this.routeRevision++
      this.engine.resetTrip('straight')
      await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
      await this.renderPage()
      return 'route_failed'
    }

    this.clearRouteNotice()
    if (!this.routingAvailable()) {
      // v0.7.1 F-14 — 안경→폰 설정 연결: 키/동의가 없어 막힌 사실을 진단에 남긴다(폰 화면이 설정 안내로 연결)
      this.keyHelpAt = this.now().getTime()
      this.publishDiag()
      return rejectOrFail('no_key', 'no_key')
    }
    // v0.5.0 — TMAP 은 한국 전용: 해외 위치에서는 호출하지 않고 직선 폴백 + 안내
    if (this.routingSettings.provider === 'tmap' && !isKorea(loc.latitude, loc.longitude)) {
      return rejectOrFail('tmap_abroad', 'tmap_abroad')
    }

    const reqReason: 'initial' | 'reroute' | 'auto' = reason !== 'initial' && wasRoute ? reason : 'initial'
    // v0.5.1 — 요청 취소(메뉴 `요청 취소`) 때 되돌릴 직전 상태를 기억한다.
    this.routeStatusBeforeRequest = wasRoute ? 'active' : previousStatus === 'fallback' ? 'fallback' : 'idle'
    // v0.7.1 F-05 — 요청 생명주기와 설정·동의 생명주기 분리: 보낼 때의 검증 키를 기록한다
    const settingsRevision = this.routingSettings.revision
    const consentRevision = this.routingSettings.consentRevision
    const providerAtRequest = this.routingSettings.provider
    this.pendingRequest = { id: requestId, navEpoch, tripEpoch, settingsRevision, consentRevision, provider: providerAtRequest }
    this.routeStatus = 'requesting'
    // v0.8.0 — 진단 카운터: 실제로 요청을 보낸 수동·자동 재탐색 횟수
    if (reason === 'auto') this.diag.autoRerouteCount++
    else if (reason === 'reroute') this.diag.manualRerouteCount++
    this.publishDiag()
    await this.renderPage()
    const outcome = await this.routingManager.requestRoute(
      {
        origin: [loc.longitude, loc.latitude],
        destination: [entry.facility.lon, entry.facility.lat],
        destinationId: entry.facility.id,
      },
      { reason: reqReason },
    )
    // v1.3.0(rerouteV2 · P0-1) — 자동 재탐색 결과를 게이트에 반영(성공 → 실패 연속 0 · 429 → 쿼터 초기화까지 quota · 그 밖 실패 → 백오프)
    if (reason === 'auto' && this.flags.rerouteV2 !== false) {
      const tnow = this.now().getTime()
      this.autoGuard.noteOutcome(outcome.ok === true, outcome.ok ? null : outcome.kind, tnow)
      if (outcome.ok) {
        this.diag.rerouteLatencyMs = this.rerouteRequestedAt > 0 ? Math.max(0, tnow - this.rerouteRequestedAt) : null
        this.diag.rerouteFailReason = null
      } else {
        this.diag.rerouteFailReason = outcome.kind
      }
      this.publishDiag()
    }
    // v0.7.1 F-05 — 응답 반영 직전에 요청·이동 세션·설정·동의 세대를 모두 검증한다(불일치 → 즉시 폐기)
    const stillOwned = navEpoch === this.navEpoch && requestId === this.routeRequestSeq && tripEpoch === this.tripEpoch
    const settingsStillValid =
      settingsRevision === this.routingSettings.revision &&
      consentRevision === this.routingSettings.consentRevision &&
      providerAtRequest === this.routingSettings.provider &&
      this.routingSettings.hasConsent() &&
      this.routingSettings.hasKey(providerAtRequest) &&
      this.routingSettings.mode === 'key'
    if (!stillOwned || !settingsStillValid) {
      // 진행 중 화면·상태를 덮지 않는다: 이 요청이 아직 소유자면 직전 상태로 되돌린다
      if (requestId === this.routeRequestSeq && this.routeStatus === 'requesting') {
        this.pendingRequest = null
        this.routeStatus = this.routeStatusBeforeRequest
        if (this.view === 'move') await this.renderPage()
      }
      return 'ignored'
    }
    this.pendingRequest = null
    if (this.view !== 'move' || !this.selectedFacility || this.selectedFacility.id !== entry.facility.id) return 'ignored'

    if (outcome.ok) {
      this.clearRouteNotice()
      this.routeResult = outcome.result
      this.routeTracker = RouteTracker.fromRoute(outcome.result, {
        arrivalV2: this.flags.arrivalV2 !== false,
        // v1.3.0(positionTrackingV2 · P0-2) — 이탈 감지 v2 · 창 ±100m 확장 · 전역 재평가 · 20초 뒤 투영 동결
        positionTrackingV2: this.flags.positionTrackingV2 !== false,
      })
      this.moveMode = 'route'
      this.routeStatus = 'active'
      this.routeFallbackKind = null
      this.routeFallbackAt = 0
      this.routeState = null
      this.routeRevision++
      this.routeFallbackStage = 1
      // v1.1.2 (E-70) — 첫 경로 탐색은 새 안내 세션(첫 프레임 가운데) · 재탐색(reroute/auto)은 앵커 유지
      if (reason === 'initial') {
        this.routeCameraAnchor.reset()
        this.stableZoom.reset()
      }
      this.engine.resetTrip('route')
      // v1.0.0(#2) — 재탐색 완료 → 긴급 약도 1장 · v1.0.0(#13) — 재탐색 완료 안내
      if (reason !== 'initial') {
        this.markUrgentSketch()
        this.voiceEmit('rerouted')
      }
      // 경로 모드 첫 추적 — tracker.update 는 이 한 번만 호출된다(fix 당 1회 계약)
      await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
      await this.renderPage()
      return 'routed'
    }
    const kind = outcome.kind
    if (kind === 'cancelled') {
      // 취소(뒤로가기·요청 취소) — 상태 복원은 취소한 쪽이 맞춘다
      return 'ignored'
    }
    if (kind === 'busy') {
      this.routeStatus = wasRoute ? 'active' : previousStatus
      if (wasRoute) this.setRouteNotice('busy')
      await this.renderPage()
      return 'ignored'
    }
    if (kind === 'cooldown') {
      const secs = outcome.retryAfterMs != null ? Math.max(1, Math.ceil(outcome.retryAfterMs / 1000)) : undefined
      if (wasRoute) return rejectOrFail('cooldown', 'cooldown', secs)
      // 기존 경로 없음 — 직선·폴백 화면 유지(호출 없음)
      this.routeStatus = previousStatus
      await this.renderPage()
      return 'ignored'
    }
    if (kind === 'manual_limit') return rejectOrFail('manual_limit', 'manual_limit')
    if (kind === 'offline') return rejectOrFail('offline', 'offline')
    if (kind === 'daily_cap') return rejectOrFail('daily_cap', 'daily_cap')
    if (kind === 'no_key') return rejectOrFail('no_key', 'no_key')
    // 실제 요청이 실패 — 기존 경로가 있으면 유지 + `재탐색 실패 · 경로 유지`, 없으면 직선 폴백
    if (outcome.detail) this.recordError('route', outcome.detail)
    if (wasRoute) {
      this.routeStatus = 'active'
      this.routeFallbackKind = null
      // v1.3.0(rerouteV2) — 429 호출 한도는 전용 안내 + 3단, 그 밖 실패는 2단(기존 경로 유지 + 복귀 방향)
      const noticeKind: RouteNoticeKind = kind === 'rate_limited' ? 'rate_limited' : 'network_error'
      if (this.flags.rerouteV2 !== false) this.routeFallbackStage = kind === 'rate_limited' ? 3 : 2
      this.setRouteNotice(noticeKind)
      await this.renderPage()
      return 'ignored'
    }
    // 실패 → 즉시 직선 폴백(자동 재시도·다른 provider 전환 없음)
    if (this.flags.rerouteV2 !== false) this.routeFallbackStage = 4
    this.moveMode = 'straight'
    this.routeStatus = 'fallback'
    this.routeFallbackKind = kind
    this.routeFallbackAt = this.now().getTime()
    this.routeResult = null
    this.routeTracker = null
    this.routeState = null
    this.routeRevision++
    this.engine.resetTrip('straight')
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    await this.renderPage()
    return 'route_failed'
  }

  private routeActive(): boolean {
    return this.moveMode === 'route' && this.routeResult != null && this.routeTracker != null
  }

  // ------------------------------------------------------------------------- v1.4.1(K2) 종료 전용 상태 머신
  private clearExitTimers(): void {
    if (this.exitRequestTimer) clearTimeout(this.exitRequestTimer)
    this.exitRequestTimer = null
    if (this.exitDialogTimer) clearTimeout(this.exitDialogTimer)
    this.exitDialogTimer = null
  }

  /** 요청 단계 타임아웃(3~5초) — 다이얼로그가 아직 안 뜈을 때만. OFF 여도 안전 워치독은 유지한다 */
  private armExitRequestTimer(gen: number): void {
    if (this.exitRequestTimer) clearTimeout(this.exitRequestTimer)
    const ms = this.v141('exitWatchdogV1') ? EXIT_REQUEST_TIMEOUT_MS : EXIT_SAFETY_WATCHDOG_MS
    const t = setTimeout(() => {
      this.exitRequestTimer = null
      if (!this.exitPending || gen !== this.exitGeneration) return
      if (this.exitDialogSeen || this.exitConfirmSeen) return
      this.releaseExit('request_timeout')
    }, ms)
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.exitRequestTimer = t
  }

  /** 다이얼로그 단계 워치독(8~12초) — 요청 타임아웃과 분리. 단순 5초 무조건 해제 금지 */
  private armExitDialogWatchdog(gen: number): void {
    if (this.exitDialogTimer) clearTimeout(this.exitDialogTimer)
    const ms = this.v141('exitWatchdogV1') ? EXIT_DIALOG_WATCHDOG_MS : EXIT_SAFETY_WATCHDOG_MS
    const t = setTimeout(() => {
      this.exitDialogTimer = null
      if (!this.exitPending || gen !== this.exitGeneration) return
      if (this.exitConfirmSeen) return
      this.releaseExit('dialog_watchdog')
    }, ms)
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.exitDialogTimer = t
  }

  /** 종료 잠금 해제 — 타이머 정리 · 최신 화면 재렌더 · SDK 큐 재개. 영구 잠금 방지 안전장치는 플래그 OFF 에서도 유지 */
  private releaseExit(reason: string): void {
    if (!this.exitPending) return
    this.exitPending = false
    this.exitDialogSeen = false
    this.exitDialogSeenAt = 0
    this.exitConfirmSeen = false
    this.clearExitTimers()
    this.recordExitDiag(reason)
    this.publishDiag()
    this.resumeAfterExit()
  }

  /** v1.4.1 진단용 마지막 종료 해제 사유(메모리만) */
  private lastExitReleaseReason: string | null = null
  private recordExitDiag(reason: string): void {
    this.lastExitReleaseReason = reason
  }

  /** 루트 화면 더블탭(레거시)·명시 메뉴 → 시스템 종료 확인 대화상자(mode 1). v1.4.1 종료 전용 상태 머신 */
  private async requestExit(): Promise<PluginEventResult> {
    if (this.exitPending) return 'ignored'
    const fn = this.bridge.shutDownPageContainer
    if (typeof fn !== 'function') return 'ignored'
    const gen = ++this.exitGeneration
    this.exitPending = true
    this.exitRequestedAt = this.now().getTime()
    this.exitDialogSeen = false
    this.exitDialogSeenAt = 0
    this.exitConfirmSeen = false
    this.publishDiag()
    // v1.4.1 — 요청 타임아웃 워치독(플래그 OFF 에서도 안전 워치독)
    this.armExitRequestTimer(gen)
    try {
      const ok = await fn.call(this.bridge, EXIT_CONFIRM_MODE)
      if (ok === false) {
        if (gen === this.exitGeneration) this.releaseExit('request_false')
        return 'ignored'
      }
      if (gen === this.exitGeneration && this.exitPending) {
        // 요청 응답 true = 다이얼로그 단계. 요청 타임아웃 대신 다이얼로그 워치독을 무장한다
        if (!this.exitDialogSeen) {
          this.exitDialogSeen = true
          this.exitDialogSeenAt = this.now().getTime()
        }
        if (this.exitRequestTimer) {
          clearTimeout(this.exitRequestTimer)
          this.exitRequestTimer = null
        }
        if (!this.exitConfirmSeen) this.armExitDialogWatchdog(gen)
      }
      return 'exited'
    } catch {
      if (gen === this.exitGeneration) this.releaseExit('request_error')
      return 'ignored'
    }
  }

  /** 종료 대화상자가 "아니오"(5)로 닫혔을 때 — 잠금 해제·보류해 둔 최신 이미지 재전송 */
  private cancelExitDialog(): void {
    if (!this.exitPending) return
    this.releaseExit('cancel')
  }

  /** exitPending 해제 뒤 — 대기 중인 이미지·미뤄 둔 렌더를 이어서 보낸다 */
  private resumeAfterExit(): void {
    if (this.v142('rebuildRecoveryV1')) {
      // v1.4.2 — 종료 대화상자 취소는 사용자 동작: 복구 게이트를 우회해 밀린 화면을 다시 그린다
      this.userIntentPending = true
    }
    if (this.pendingRenderAfterExit) {
      this.pendingRenderAfterExit = false
      void this.requestRender()
    }
    // v1.4.1(K2) — 해제 시 최신 화면을 한 번 다시 그려 글자·배지가 현재 상태와 맞게 한다
    if (this.v141('exitLifecycleV2') && this.created && this.view === 'move') void this.renderPage()
    this.kickDrain()
  }

  /** 더블탭 = 한 단계 뒤로. v1.4.1(K4 gesturePolicyV3): 루트 더블탭은 종료가 아니라 화면 유지·이전 화면 복귀. 종료는 명시 메뉴 */
  private async handleDoubleTap(): Promise<PluginEventResult> {
    if (this.exitPending) return 'ignored'
    // v1.4.1(B1 lockQueueV1) — 전역 400ms 시간 잠금은 오직 레거시 경로에서만 적용한다
    if (!this.v141('lockQueueV1') && this.locked) return 'locked'
    // v1.4.1(B8) — goBack·openDetail·openMove 의 비동기 전환 중에는 뒤로/종료 판단을 하지 않는다(루트 종료로 새는 것 방지)
    if (this.v141('lockQueueV1') && this.transitionInFlight > 0) return 'ignored'
    // v1.0.0(#6) — 나침반 안내 카드에서 더블탭 = 건너뛰기(종료 확인 아님) → 다시 묻지 않고 이동 화면으로
    if (this.view === 'message' && this.messageAction === 'compass') return this.skipCompassPrompt()
    // v1.0.0(#14) — 더 가까운 화장실 전환 확인 중 더블탭 = 취소(뒤로 가지 않는다)
    if (this.view === 'move' && this.switchConfirm) {
      this.switchConfirm = null
      this.interactionEpoch++
      await this.renderPage()
      return 'ignored'
    }
    if (this.v141('gesturePolicyV3')) {
      // v1.4.1(B2 doubleTapGuardV1) — 방금 탭으로 바뀐 화면에서는 350ms 동안 더블탭을 무시한다(상세→목록 튕김 방지)
      if (this.tapGuarded()) return 'ignored'
      if (this.view === 'detail') return this.goBack() // 목록으로
      if (this.view === 'move') return this.goBack() // (요청 중이면 요청 취소 후) 상세로
      // 목록: 현재 목록 유지(종료 확인 창을 무조건 띄우지 않는다 · 종료는 OS 메뉴 `앱 종료`)
      if (this.view === 'list') return 'ignored'
      // 로딩·오류: 복귀 가능한 이전 유효 화면(목록)이 있으면 복귀, 없으면 무시
      if (this.view === 'loading' || this.view === 'message') return this.cancelRootToRecoverable()
      return 'ignored'
    }
    if (this.view === 'loading' || this.view === 'message' || this.view === 'list') return this.requestExit()
    if (this.view === 'detail') return this.goBack() // 목록으로
    if (this.view === 'move') return this.goBack() // (요청 중이면 요청 취소 후) 상세로
    return 'ignored'
  }

  /**
   * v1.4.1(K4 gesturePolicyV3) — 로딩·오류 화면 더블탭: 종료 확인 대신 복귀 가능한 이전 유효 화면(목록)으로 돌아간다.
   *  · 목록 데이터가 없으면 무시한다(종료·초기화 없음).
   *  · 진행 중인 목록 적재가 있으면 세대를 올려 늦은 응답을 버린다.
   */
  private async cancelRootToRecoverable(): Promise<PluginEventResult> {
    if (this.view === 'move' || this.view === 'list') return 'ignored'
    if (this.entries.length === 0) return 'ignored'
    this.requestSeq++
    this.navEpoch++
    this.pageEpoch++
    this.clearLocationGuide()
    this.lastLocationStale = false
    this.view = 'list'
    await this.renderPage()
    return 'back'
  }

  /** 탭 = 그 화면의 핵심 정방향 행동 1개. 뒤로·종료에 쓰지 않는다. */
  private async handleTap(): Promise<PluginEventResult> {
    if (this.view === 'message') return this.retry()
    if (this.view === 'list') {
      // v0.9.4 — `마지막 위치 기준` 목록의 상태 줄(`탭: 다시 시도`)을 탭하면 지금 바로 재확보한다
      if (this.lastLocationStale) return this.manualStaleRetry()
      return 'ignored'
    }
    if (this.view === 'detail') {
      await this.openMove()
      return 'moved'
    }
    if (this.view === 'move') {
      if (this.routeStatus === 'requesting') {
        // v0.7.1 F-14 — 요청 중 탭은 무시하지 않고 요청 상태를 다시 표시한다(멈춘 것으로 보이지 않게)
        await this.renderPage()
        return 'ignored'
      }
      // v1.0.0(#14) — 더 가까운 화장실 전환 확인 중 탭 = 전환 확정(직선 안내 즉시 · API 0회)
      if (this.switchConfirm) {
        if (this.now().getTime() <= this.switchConfirm.until) return this.performQuickSwitch(this.switchConfirm.facilityId)
        this.switchConfirm = null
      }
      // v0.9.1 — MoveInteractionModel 단일 출처: 경로 보행 중 탭은 **항상 보기 전환**(지도 ↔ 방향) 고정.
      //  이탈 배너 유무로 탭 의미가 바뀌지 않는다 → 오발·의도치 않은 도보 경로 API 재탐색 0회(4인 회의 1순위).
      const inter = this.moveInteraction()
      if (inter.tapAction === 'toggleView') {
        this.moveViewMode = this.moveViewMode === 'map' ? 'direction' : 'map'
        this.interactionEpoch++
        // v0.9.3 — 탭 보기 전환 즉시성: ① 다음 스케치 1회 긴급 전송(5초 티어 우회 · 하한 300ms · 전환 전용 예산)
        //  ② 이번 렌더의 글자 upgrade 는 Fast 티어(600ms) 보류를 우회해 지금 보낸다
        this.viewSwitchUrgent = true
        this.userActionRender = true
        await this.renderPage()
        return 'updated'
      }
      if (inter.tapAction === 'none') {
        await this.renderPage()
        return 'ignored'
      }
      // 직선 — 키 있으면 경로 탐색, 키 없으면 키 설정 안내(같은 요청이 no_key 폴백 안내를 띄운다)
      return this.requestWalkingRoute('initial')
    }
    return 'ignored' // 목록은 listEvent 인덱스로, 로딩은 무시
  }

  // ------------------------------------------------------------------------- v0.5.1 제스처 메뉴
  private menuState(): ToiletMenuState {
    // v1.4.1(K4 gesturePolicyV3) — 루트 화면은 명시 메뉴 `앱 종료`(더블탭 종료 확인 대신)
    const exitItem = this.v141('gesturePolicyV3')
    if (this.view === 'loading') return { kind: 'loading', exitItem }
    if (this.view === 'message') return { kind: 'message', expanded: this.expanded, exitItem }
    if (this.view === 'list') return { kind: 'list', expanded: this.expanded, exitItem }
    if (this.view === 'detail') return { kind: 'detail' }
    if (this.routeStatus === 'requesting') return { kind: 'move-requesting' }
    // v1.0.0(#14·#12) — 가까운 화장실 후보 · 근처(30m) 도착 확인 메뉴 조건
    const closer = this.flags.quickDestinationSwitch !== false && this.quickSwitchCandidates().length > 0
    const arrival = this.navSnapshot?.arrival ?? null
    const near = arrival === 'near' || arrival === 'entrance' || arrival === 'checking'
    if (this.routeActive()) return { kind: 'move-route', arrived: this.routeState?.arrived === true, closer, near }
    if (this.routeStatus === 'fallback') return { kind: 'move-fallback' }
    return { kind: 'move-straight', hasKey: this.routingAvailable(), closer, near }
  }

  /** 현재 화면의 OS 컨텍스트 메뉴(선언) */
  currentMenu(): ToiletMenuItem[] {
    return contextMenuFor(this.menuState())
  }

  /** menuObject 로 보낼 라벨(번역 완료) */
  private currentMenuPayload(): MenuEntrySpec[] {
    const l = this.langOf()
    const items = menuPayload(this.currentMenu(), (k) => t(l, k))
    const check = validateMenuItems(items.map((m) => ({ itemName: m.name, itemID: m.id })))
    if (!check.ok) this.recordError('menuContract', check.errors.join(', '))
    return items
  }

  /**
   * 메뉴 선택(itemID) → 현재 화면에서 허용된 행동만 실행(비동기 상태 변경 뒤에도 다시 대조).
   * v0.5.4 NEW-06 — 메뉴는 **열었던 화면 세대에만** 적용한다: 마지막으로 기기에 보낸 page 의
   * pageEpoch 가 현재 화면 세대와 같고, 그 메뉴 항목의 라벨이 지금 메뉴의 같은 순번 라벨과 같아야 한다.
   * 메뉴가 열린 뒤 화면·메뉴가 바뀌었으면 그 선택은 무시한다(다른 화면에 적용 금지).
   */
  private async onMenu(itemID: number): Promise<PluginEventResult> {
    if (this.exitPending) return 'ignored'
    if (!this.v141('lockQueueV1') && this.locked) return 'locked'
    if (this.v141('lockQueueV1')) {
      if (this.transitionInFlight > 0) return 'ignored'
    }
    // v1.4.2(rebuildRecoveryV1) — 메뉴도 마지막 유효 메뉴 스냅샷(committedScreen) 기준으로 검증한다(실패 뒤 lastSpec 이 비어도 메뉴가 살아 있다)
    const recoveryMenu = this.v142('rebuildRecoveryV1') && this.committedScreen != null
    const menuFrom = recoveryMenu ? this.committedScreen!.spec : this.lastSpec
    const shown = menuFrom?.menu?.find((m) => m.id === itemID)
    if (!shown) {
      if (this.v142('rebuildRecoveryV1') && this.displayConfidence !== 'confirmed') this.rh.inputIgnoredRecoveryCount++
      return 'ignored'
    }
    if (!recoveryMenu && this.lastSpec?.pageEpoch !== this.pageEpoch) return 'ignored'
    // recoveryMenu: 표시 중인 화면의 메뉴 스냅샷(committedScreen.spec)을 그대로 썼으므로 세대 검사는 그 자체로 일치한다
    const item = this.currentMenu().find((m) => m.id === itemID)
    if (!item) return 'ignored'
    if (t(this.langOf(), item.labelKey) !== shown.name) return 'ignored'
    // v0.9.2(MX-01) — 메뉴를 실제로 연 뒤에는 발견성 문구(`길게: 메뉴`)를 다시 붙이지 않는다
    this.menuHintSeen = true
    return this.runMenuAction(item.action)
  }

  private async runMenuAction(action: ToiletMenuAction): Promise<PluginEventResult> {
    switch (action) {
      case 'refresh':
        return this.refresh()
      case 'expand':
        return this.expandSearch()
      case 'retry':
        if (this.view === 'message') return this.retryOnly()
        if (this.view === 'move') return this.requestWalkingRoute('initial')
        return 'ignored'
      case 'toList':
      case 'toDetail':
        return this.goBack()
      // v0.9.1 — 이동 화면 메뉴: 뒤로(한 단계 뒤로 = 상세 화면 · 경로 유지) · 상세(시설 상세 화면)
      case 'back':
      case 'detail':
        return this.goBack()
      case 'startMove': {
        if (this.view !== 'detail') return 'ignored'
        await this.openMove()
        return 'moved'
      }
      case 'walkRoute': {
        if (this.view !== 'detail') return 'ignored'
        await this.openMove()
        return this.requestWalkingRoute('initial')
      }
      case 'startRoute':
        return this.requestWalkingRoute('initial')
      case 'reroute':
        if (!this.routeActive() || this.routeState?.arrived) return 'ignored'
        return this.requestWalkingRoute('reroute')
      case 'refreshDirect':
        return this.refreshDirect()
      case 'toDirect':
        return this.switchToDirect()
      case 'keepDirect':
        return this.keepDirect()
      case 'cancelRoute':
        return this.cancelPendingRoute()
      case 'keyHelp':
        return this.requestWalkingRoute('initial') // 키 없으면 no_key 폴백 안내(폰에서 키 설정)
      case 'switchCloser':
        return this.beginSwitchConfirm()
      case 'confirmArrival':
        return this.confirmArrival()
      // v1.4.1(K4 gesturePolicyV3) — 루트 화면 명시 메뉴 `앱 종료` → OS 종료 확인
      case 'exit':
        if (this.view !== 'loading' && this.view !== 'message' && this.view !== 'list') return 'ignored'
        return this.requestExit()
      default:
        return 'ignored'
    }
  }

  /** 이동 직선 — 현재 위치·heading 기준으로 직선 방향·약도를 다시 계산한다(API 호출 0). */
  private async refreshDirect(): Promise<PluginEventResult> {
    if (this.view !== 'move' || this.routeActive() || this.routeStatus === 'requesting') return 'ignored'
    const entry = this.selectedEntry()
    if (!entry) return 'ignored'
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    await this.renderPage()
    return 'updated'
  }

  /** 이동 경로 탐색 → 직선으로 전환 — 대상은 유지하고 직선 안내로 돌아간다. */
  private async switchToDirect(): Promise<PluginEventResult> {
    if (this.view !== 'move' || !this.routeActive()) return 'ignored'
    this.routingManager.cancelRoute()
    this.resetRouteState()
    this.routeRevision++
    this.engine.resetTrip('straight')
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    await this.renderPage()
    return 'switched'
  }

  /** 경로 실패 폴백 → 직선 유지 — 실패 안내만 닫고 직선 방향 안내를 계속한다. */
  private async keepDirect(): Promise<PluginEventResult> {
    if (this.view !== 'move' || this.routeStatus !== 'fallback') return 'ignored'
    this.resetRouteState()
    this.routeRevision++
    this.engine.resetTrip('straight')
    await this.updateNavigation(this.now().getTime(), { forceAnchor: true })
    await this.renderPage()
    return 'updated'
  }

  /** 이동 경로 요청 중 → 요청 취소 — 요청만 취소하고 이동 화면은 직전 상태(직선/기존 경로)로 되돌린다. */
  private async cancelPendingRoute(): Promise<PluginEventResult> {
    if (this.view !== 'move' || this.routeStatus !== 'requesting') return 'ignored'
    // v0.7.1 F-01 — 요청만 취소한다: 활성 경로가 있었으면 그대로 유지된다
    if (this.pendingRequest != null) this.cancelPendingRequestInternal()
    else {
      this.routingManager.cancelRoute()
      this.routeStatus = this.routeStatusBeforeRequest
    }
    await this.renderPage()
    return 'cancelled'
  }

  /** Even Hub 이벤트 처리 — 제스처 계약 v1: 탭=핵심 행동 · 더블탭=뒤로(루트만 종료 확인) · 메뉴=보조 액션 · 9·10 기록만 */
  async handleEvent(event: any): Promise<PluginEventResult> {
    if (!event) return 'ignored'
    const menuClick = event.menuItemClickEvent
    const listEvent = event.listEvent
    const textEvent = event.textEvent
    const sys = event.sysEvent
    const evAny = menuClick ? null : (listEvent ?? textEvent ?? sys)
    // v1.4.2 — eventType 원시값 진단(B7 정책 유지: 누락=탭 0 해석 그대로 · 이번 버전에서 변경하지 않음)
    if (evAny && typeof evAny === 'object') {
      const rawType = (evAny as { eventType?: unknown }).eventType
      if (rawType === undefined || rawType === null) {
        this.rh.eventTypeMissingCount++
        this.rh.lastRawEventType = 'missing'
      } else if (typeof rawType !== 'number' || !Number.isFinite(rawType)) {
        this.rh.lastRawEventType = 'invalid'
      } else {
        this.rh.lastRawEventType = rawType
      }
    }
    const kind: GestureKind | 'menu' = menuClick ? 'menu' : gestureKindOf(eventTypeOf(evAny))
    const evType = menuClick ? null : eventTypeOf(evAny)
    const DT = diagText(this.lang)
    const sourceText = menuClick ? DT.sourceMenu : listEvent ? DT.sourceList : textEvent ? DT.sourceText : sys ? DT.sourceSys : DT.sourceOther
    this.diag.eventsReceived++
    this.diag.lastEvent = menuClick ? `${sourceText} · ${DT.menuItemPicked}` : `${sourceText} · ${osEventLabel(evType ?? OsEventTypeList.CLICK_EVENT, this.lang)}`
    this.publishDiag()

    // 1) 종료 확인 대화상자가 열려 있는 동안(exitPending): 라이프사이클(4·5·7)만 해석하고 모든 입력을 소비한다.
    //    v1.4.1(K2) — 4=대화상자 등장(다이얼로그 워치독 무장) · 5="아니오"/FOREGROUND_EXIT(안전 복귀·잠금 해제) · 7="예"(별도 처리·종료 확정). 중복은 멱등.
    if (this.exitPending) {
      if (sys) {
        if (kind === 'exit_cancel') {
          this.cancelExitDialog()
        } else if (kind === 'exit_dialog') {
          if (!this.exitDialogSeen) {
            this.exitDialogSeen = true
            this.exitDialogSeenAt = this.now().getTime()
          }
          if (!this.exitConfirmSeen) this.armExitDialogWatchdog(this.exitGeneration)
        } else if (kind === 'exit_confirm') {
          // 종료확정(7) — OS 가 종료를 수행한다. 복구 워치독을 멈추고 잠금을 유지한다
          this.exitConfirmSeen = true
          this.clearExitTimers()
          // v1.4.2 — 종료 확정: 복구 세대 무효화(예약된 재시도 타이머를 버린다)
          this.recoveryGeneration++
          this.cancelRenderRetryTimer()
        }
      }
      return 'ignored'
    }

    // 2) OS 컨텍스트 메뉴 선택
    if (kind === 'menu') {
      const id = (menuClick as { itemID?: unknown } | undefined)?.itemID
      if (typeof id !== 'number') return 'ignored'
      // v1.4.2 — 새 사용자 입력: 실패한 이전 전환 의도 폐기 · 복구 게이트 우회
      this.markUserIntent()
      return this.onMenu(id)
    }

    // 3) 라이프사이클·롱프레스·스크롤·IMU — 기능 실행 없음(9·10은 기록만, 5를 종료·초기화로 쓰지 않는다)
    if (
      kind === 'exit_dialog' ||
      kind === 'exit_cancel' ||
      kind === 'exit_confirm' ||
      kind === 'abnormal_exit' ||
      kind === 'long_press_start' ||
      kind === 'long_press_release' ||
      kind === 'scroll' ||
      kind === 'imu' ||
      kind === 'other'
    ) {
      return 'ignored'
    }

    // 4) 더블탭 = 한 단계 뒤로(루트는 v1.4.1 gesturePolicyV3 부터 유지/복귀 · 레거시는 종료 확인)
    if (kind === 'double') {
      this.markUserIntent()
      return this.handleDoubleTap()
    }

    // 5) 탭 = 핵심 정방향 행동 1개
    if (kind !== 'tap') return 'ignored'
    this.markUserIntent()
    if (!this.v141('lockQueueV1') && this.locked) return 'locked'
    // v1.4.1(B1·B8) — 화면 전환 중 탭은 새 화면에 적용하지 않는다. 최대 1건만 화면 세대·TTL 과 함께 보관(화면이 바뀌면 폐기)
    if (this.v141('lockQueueV1') && this.transitionInFlight > 0) {
      this.queueInput(event)
      return 'ignored'
    }
    if (listEvent) {
      if (this.view !== 'list') return 'ignored'
      // v1.4.1(K3 screenCommitV2) — 기기에 실제로 그린 커밋된 화면 스냅샷이 목록일 때만, 그 스냅샷에서 시설 ID 로 변환한다
      // v1.4.2 — 복구로 스냅샷을 보존한 경우에도 같은 규칙(보이는 화면 = committedScreen 기준 · 인덱스가 아닌 시설 ID 매핑)
      const committed = this.v141('screenCommitV2') || this.v142('rebuildRecoveryV1') ? this.committedScreen : null
      const shownKind = committed ? committed.kind : this.lastSpec?.kind
      if (shownKind !== 'list') {
        if (this.v142('rebuildRecoveryV1') && this.displayConfidence !== 'confirmed') this.rh.inputIgnoredRecoveryCount++
        return 'ignored'
      }
      // v1.4.1(K3 listSnapshotAtomicV1) — 탭 인덱스는 커밋된 스냅샷(displayedEntries) 에서만 푼다(이전 목록·새 목록 섞임 방지)
      const snapEntries: ReadonlyArray<NearbyFacility<DisplayFacility>> =
        (this.v141('listSnapshotAtomicV1') || this.v142('rebuildRecoveryV1')) && committed ? committed.entries : this.displayedEntries
      const idx = resolveListEventIndex(listEvent.currentSelectItemIndex, snapEntries.length)
      if (idx == null) return 'ignored'
      const facilityId = snapEntries[idx]?.facility.id
      if (!facilityId) return 'ignored'
      // v1.4.2(listStabilityV1) — 목록 행 탭 직후 500ms 정렬 유예 기준 시각
      this.listTapAt = this.now().getTime()
      // v1.4.1 — 인덱스 → 시설 ID 변환 뒤 검증하고 그 시설 ID 로만 연다(플래그 OFF 에서도 검증 유지)
      const opened = await this.openDetailByFacilityId(facilityId, snapEntries)
      return opened ? 'opened' : 'ignored'
    }
    if (textEvent || sys) return this.handleTap()
    return 'ignored'
  }

  // ------------------------------------------------------------------------- page build
  /** v0.8.1 — 방향을 아직 잡지 못한 상태(NORTH/RECOVERING)에서만 행동 유도 문구를 보인다 */
  private headingGuidanceActive(snap: NavigationSnapshot | null): boolean {
    if (!this.flags.headingUp || !this.flags.headingEngineV2) return false
    if (this.view !== 'move') return false
    if (snap && snap.arrival === 'arrived') return false
    const m: HeadingMode = this.heading.mode
    return m === 'north' || m === 'recovering'
  }

  /** v0.7.0 — 이동 화면 상태 문구 덮어쓰기: 위치 보정보정 중 > 위치 갱신 지연 > 위치 확인 중 > 위치 복구 > 위치 약함 > 방향 잡는 중(v0.8.1) > 잠시 멈춤 */
  private moveStatusOverride(snap: NavigationSnapshot | null): string | null {
    if (!snap) return null
    const l = this.langOf()
    // v1.1.0(pocketHiddenPolicyV1) — 화면 꺼짐 위험 · 복귀 재동기화 상태가 최우선
    if (this.hiddenRisk) return t(l, 'pocketScreenOffDelay')
    if (this.resyncing) return t(l, 'pocketResyncing')
    if (this.flags.freshnessUI !== false) {
      // v1.0.0(#9) — 3~5s `위치 갱신 중` · 5~10s `GPS 지연 · N초 전` · 10s+ `위치 신호 대기` · 회복 `위치 갱신 완료`
      const ageMs = this.lastLocationFixAt > 0 ? this.now().getTime() - this.lastLocationFixAt : 0
      const health: LocationHealth = snap.locating || snap.locationHealth === 'locating' ? 'locating' : snap.locationHealth
      const fresh = freshnessStatusText(l, health, { v2: true, ageMs })
      if (fresh) return fresh
    } else {
      if (snap.locating || snap.locationHealth === 'locating') return t(l, 'locating')
      if (snap.locationHealth === 'delay') return t(l, 'locDelay')
      if (snap.locationHealth === 'checking') return t(l, 'locChecking')
      if (snap.locationHealth === 'recovered') return t(l, 'locRecovered')
    }
    if (snap.weakGps) {
      // v1.0.0(#12 arrivalV2) — 목적지 근처인데 정확도 불량이면 `목적지 근처 · 위치 확인 중`(자동 종료 없음)
      if (this.flags.arrivalV2 !== false && snap.arrival === 'checking') return t(l, 'arriveChecking')
      return t(l, 'weakGps')
    }
    // v0.8.1 — 방향 없음/재획득 중: `방향 잡는 중` + (572px 줄) `몇 걸음 걸어 보세요`
    if (this.headingGuidanceActive(snap)) return t(l, 'headingFinding')
    if (snap.paused) return t(l, 'paused')
    return null
  }

  private opts(): ViewOpts {
    const loc = this.location
    const h = this.currentHeading()
    const snap = this.view === 'move' ? this.navSnapshot : null
    return {
      lang: this.lang,
      now: this.now(),
      imperial: this.deps.imperial,
      headingFresh: h != null,
      headingDeg: h,
      accuracyM: loc?.accuracy ?? 0,
      startDistanceM: this.moveStartDistanceM,
      prevArrowIndex: this.prevArrowIndex,
      measured: this.flags.measuredTextLayout,
      noRoads: this.sketch?.mode === 'dots' && this.sketch?.reason === 'roads-unavailable',
      // v0.9.4 — 절충안: 상세 힌트 줄에 `마지막 위치 기준` 병기
      staleLastFix: this.lastLocationStale,
      // v0.7.0 — 불변 스냅샷의 표시값 하나를 글자·다이얼·진행 막대가 같이 쓴다
      ...(snap
        ? {
            displayedDistanceM: snap.displayedDistanceM,
            approx: snap.approx,
            arrivalOverride: snap.mode === 'straight' ? snap.arrival : null,
            stateOverride: this.moveStatusOverride(snap),
          }
        : {}),
    }
  }

  /**
   * v0.5.3 로딩 화면 1안(`위치 핀 + 화장실 픽토그램 + 리플`) — 핀 아트 이미지 1개 + 가운데 정렬 텍스트 5개.
   *  - 아트: 96×110, x=(576−96)/2=240, y=12 — SDK 이미지 컨테이너 한도(20~288 × 20~144) 안.
   *  - 텍스트: 앱 이름(tc4) → 로딩 점(tc3, 캡처) → 안내 2줄(tc3) → 하단 B+ 힌트(y=252, tc1).
   *  - 각 텍스트 컨테이너 x = floor((576 − 실측 글자폭) / 2) — 실측 폭으로 정중앙에 놓는다.
   */
  private loadingSpec(): PageSpec {
    const showNotice = this.loadingNoticeVisible
    const v = buildLoadingView(this.lang, this.loadingDotFrame, showNotice)
    // v1.4.1(K4 gesturePolicyV3) — 루트 더블탭 종료 확인 폐지: 로딩 힌트는 메뉴 안내로 바꾼다(레거시는 그대로)
    if (this.v141('gesturePolicyV3')) {
      const hintText = t(this.langOf(), 'hintLoadingV3')
      const textW = textWidthPx(hintText)
      v.hint = { text: hintText, textW, x: Math.max(0, Math.floor((SCREEN_WIDTH - textW) / 2)), w: Math.min(SCREEN_WIDTH, textW + 8) }
    }
    const line = (id: number, name: string, ln: { x: number; w: number; text: string }, y: number, textColor: number, z: number, capture = false): TextSpec => ({
      id, name, x: ln.x, y, w: ln.w, h: LOADING_LINE_H, content: ln.text, textColor, ...(capture ? { capture: true } : {}), zOrderIndex: z,
    })
    const noticeLines: TextSpec[] = showNotice
      ? [
          line(CID.loadingNotice1, 'loadingNotice1', v.notice[0], LOADING_NOTICE1_Y, 3, 3),
          line(CID.loadingNotice2, 'loadingNotice2', v.notice[1], LOADING_NOTICE2_Y, 3, 4),
        ]
      : []
    return {
      kind: 'loading',
      texts: [
        line(CID.loadingTitle, 'loadingTitle', v.title, LOADING_TITLE_Y, 4, 1),
        // v0.5.3 — 로딩 점 3개(● ○ ○ → ○ ● ○ → ○ ○ ●): 이 컨테이너 하나만 이벤트 캡처(탭 무시 · 더블탭 종료)
        line(CID.loadingDots, 'loadingDots', v.dots, LOADING_DOTS_Y, 3, 2, true),
        ...noticeLines,
        // v0.7.1 F-17 — 힌트 가독성 tc1 → tc2
        line(CID.loadingHint, 'loadingHint', v.hint, LOADING_HINT_Y, 2, 5),
      ],
      images: [
        { id: CID.loadingArt, name: 'loadingArt', x: (SCREEN_WIDTH - LOADING_ART_WIDTH) / 2, y: LOADING_ART_Y, w: LOADING_ART_WIDTH, h: LOADING_ART_HEIGHT, zOrderIndex: 0 },
      ],
    }
  }

  // ------------------------------------------------------------------------- v0.5.3 로딩 점 순환
  /** 로딩 화면이 떠 있는 동안 로딩 점 3개를 순환시킨다(간격 기본 600ms · 0 이하면 정지) */
  private startLoadingDots(): void {
    if (this.loadingDotsTimer) return
    if (!(this.loadingDotsIntervalMs > 0)) return
    this.loadingDotsTimer = setInterval(() => {
      void this.advanceLoadingDots()
    }, this.loadingDotsIntervalMs)
    // Node 테스트 환경에서 타이머가 프로세스를 붙잡지 않게 한다(브라우저에서는 숫자라 무시된다)
    ;(this.loadingDotsTimer as unknown as { unref?: () => void }).unref?.()
  }

  private stopLoadingDots(): void {
    if (this.loadingDotsTimer) clearInterval(this.loadingDotsTimer)
    this.loadingDotsTimer = null
  }

  /**
   * v0.5.4 — 로딩 점은 상태(프레임)만 바꾸고 렌더를 요청한다(직접 textContainerUpgrade 금지).
   * 단일 SDK 전송 실행기가 중간 프레임을 병합하므로 기기가 바쁘면 점 프레임은 건너뛴다.
   */
  private advanceLoadingDots(): void {
    if (this.view !== 'loading' || !this.created || this.exitPending) return
    if (!this.lastSpec || this.lastSpec.kind !== 'loading') return
    this.loadingDotFrame = (this.loadingDotFrame + 1) % LOADING_DOTS_FRAMES.length
    this.renderReason = 'loading'
    void this.requestRender()
  }

  /** 안내·오류 화면 — 카드(제목 + v0.5.4 다음 행동 1줄) + 최하단 힌트 1줄(y=252, tc1). 힌트 문구는 메시지 종류별 messageSub 키 */
  private messageSpec(): PageSpec {
    // v1.4.1(K4 gesturePolicyV3) — 루트 힌트에서 `더블탭: 종료` 를 메뉴 안내로 바꿔 보여 준다
    const subKey = this.messageSubV3Key(this.messageSub)
    const v = buildMessageView(this.lang, this.messageMain, subKey, this.messageAction)
    const hint = fitLinePx(v.sub || t(this.langOf(), this.v141('gesturePolicyV3') ? 'hintLoadingV3' : 'hintList'), 572)
    return {
      kind: 'message',
      texts: [
        {
          id: CID.msgCard, name: 'msgCard', x: 24, y: 92, w: 528, h: 92,
          content: v.action ? `${v.title}\n${v.action}` : v.title, textColor: 4, capture: true,
          borderWidth: 1, borderColor: 9, borderRadius: 8, paddingLength: 14,
        },
        { id: CID.msgHint, name: 'msgHint', x: 0, y: 252, w: 576, h: 27, content: hint, textColor: 2 },
      ],
    }
  }

  /** v1.4.1(K4 gesturePolicyV3) — 루트 안내 문구 키를 v3 로 매핑한다(더블탭: 종료 → 길게: 메뉴) */
  private messageSubV3Key(sub: MessageKey | null): MessageKey | null {
    if (!sub || !this.v141('gesturePolicyV3')) return sub
    switch (sub) {
      case 'noNearbySub':
        return 'noNearbySubV3'
      case 'noNearbyAllSub':
        return 'noNearbyAllSubV3'
      case 'hintLoading':
        return 'hintLoadingV3'
      case 'locationUnavailableSub':
        return 'locationUnavailableSubV3'
      case 'loadErrorSub':
        return 'loadErrorSubV3'
      default:
        return sub
    }
  }

  private listSpec(opts: ViewOpts): PageSpec {
    // v0.5.4 BUG-10 — 화면에 그릴 인원 스냅샷(최대 5줄)을 함께 담아 두고, 탭 인덱스도 이 스냅샷으로 푼다
    // v0.9.4 — 절충안 `마지막 위치 기준` 목록: 헤더 옆 배지 + 상태 줄(y=212)을 위해 4줄까지만 보여 준다
    const stableList = this.v142('listStabilityV1')
    if (this.v142('staleLayoutStableV1')) {
      // v1.4.2(staleLayoutStableV1) — 정상·stale 동일 컨테이너·행 수(5줄) · 상태 문구만 기존 텍스트로 갱신
      //  → stale 진입/해제가 레이아웃 변경(rebuildPageContainer)을 만들지 않는다(textContainerUpgrade 만)
      //  · 헤더 내용은 stale 이면 `마지막 위치 기준`, 아니면 기본 제목(컨테이너 기하 동일)
      //  · 힌트 줄 = stale 이면 상태 문구(`위치 다시 잡는 중…` 등)로 내용만 바뀐다(캡처 없음 — G2 계약: 페이지당 이벤트 캡처는 목록 컨테이너 하나뿐)
      //  · stale 수동 재시도는 OS 메뉴 `새로고침`(refresh → manualStaleRetry)으로 유지된다
      const stale = this.lastLocationStale
      const snapshot = this.entries.slice(0, LIST_MAX_ROWS)
      const v = buildListView(stableList ? this.quantizeListSnapshot(snapshot) : snapshot, opts)
      const status = stale ? buildLastLocationStatus(this.lang) : null
      const headerText = stale ? fitLinePx(t(this.langOf(), 'lastLocationBadge'), 560) : v.header
      const listHintText = status
        ? fitLinePx(status.text, 560)
        : this.v141('gesturePolicyV3')
          ? fitLinePx(t(this.langOf(), 'hintListV3'), 560)
          : v.hint
      const texts: TextSpec[] = [
        { id: CID.listHeader, name: 'listHeader', x: 0, y: 0, w: 576, h: 27, content: headerText, textColor: 4 },
        { id: CID.listSep, name: 'listSep', x: 0, y: 27, w: 576, h: 27, content: v.separator, textColor: 2 },
        { id: CID.listHint, name: 'listHint', x: 0, y: 252, w: 576, h: 27, content: listHintText, textColor: 2 },
      ]
      return {
        kind: 'list',
        listEntries: snapshot,
        texts,
        list: {
          // v0.5.4 UX-06 — LIST_Y 56 → 48: 5줄 끝 y=248, 힌트 y=252 와 4px 간격
          id: CID.list, name: 'list', x: 0, y: LIST_Y, w: 576, h: v.listHeight,
          items: v.rows.map((r) => guardText(r, { maxBytes: 120, wrap: false })),
          borderWidth: 1, borderColor: 8, borderRadius: 6, paddingLength: 4,
        },
      }
    }
    const stale = this.lastLocationStale
    const snapshot = this.entries.slice(0, stale ? LIST_MAX_ROWS - 1 : LIST_MAX_ROWS)
    const v = buildListView(stableList ? this.quantizeListSnapshot(snapshot) : snapshot, opts)
    const badge = stale ? buildLastLocationBadge(this.lang) : null
    const status = stale ? buildLastLocationStatus(this.lang) : null
    const texts: TextSpec[] = [
      {
        id: CID.listHeader, name: 'listHeader', x: 0, y: 0, w: badge ? badge.headerPx : 576, h: 27,
        content: badge ? fitLinePx(t(this.langOf(), 'listTitle'), badge.headerPx) : v.header, textColor: 4,
      },
    ]
    if (badge) {
      texts.push({
        id: CID.listBadge, name: 'listBadge', x: badge.x, y: 0, w: badge.w, h: 27, content: badge.text, textColor: 4,
        borderWidth: 1, borderColor: 9, borderRadius: 6, paddingLength: 2,
      })
    }
    texts.push({ id: CID.listSep, name: 'listSep', x: 0, y: 27, w: 576, h: 27, content: v.separator, textColor: 2 })
    if (status) {
      // 탭하면 바로 다시 시도(상태 줄만 이벤트 캡처) — 목록 행 탭은 기존 listEvent 그대로
      texts.push({ id: CID.listStale, name: 'listStale', x: status.x, y: LIST_STALE_STATUS_Y, w: status.w, h: 27, content: status.text, textColor: 2, capture: true })
    }
    // v0.5.1 — 힌트 줄을 최하단 y=252 로 통일 · v0.7.1 F-17 가독성 tc1 → tc2
    // v1.4.1(K4 gesturePolicyV3) — 목록 더블탭은 종료가 아니라 목록 유지 · 힌트는 메뉴 안내
    const listHintText = this.v141('gesturePolicyV3') ? fitLinePx(t(this.langOf(), 'hintListV3'), 560) : v.hint
    texts.push({ id: CID.listHint, name: 'listHint', x: 0, y: 252, w: 576, h: 27, content: listHintText, textColor: 2 })
    return {
      kind: 'list',
      listEntries: snapshot,
      texts,
      list: {
        // v0.5.4 UX-06 — LIST_Y 56 → 48: 5줄 끝 y=248, 힌트 y=252 와 4px 간격
        id: CID.list, name: 'list', x: 0, y: LIST_Y, w: 576, h: v.listHeight,
        items: v.rows.map((r) => guardText(r, { maxBytes: 120, wrap: false })),
        borderWidth: 1, borderColor: 8, borderRadius: 6, paddingLength: 4,
      },
    }
  }

  private detailSpec(entry: NearbyFacility<DisplayFacility>, opts: ViewOpts): PageSpec {
    const v = buildDetailView(entry, opts)
    return {
      kind: 'detail',
      texts: [
        {
          id: CID.detailCard, name: 'detailCard', x: 0, y: 0, w: 576, h: 68, content: `${v.cardTitle}\n${v.cardDir}`, textColor: 4, capture: true,
          borderWidth: 1, borderColor: 9, borderRadius: 6, paddingLength: 6,
        },
        { id: CID.detailBody, name: 'detailBody', x: 8, y: 70, w: 560, h: 82, content: v.body.join('\n'), textColor: 3 },
        { id: CID.detailSep, name: 'detailSep', x: 0, y: 153, w: 576, h: 27, content: '─'.repeat(28), textColor: 2 },
        { id: CID.detailCredit, name: 'detailCredit', x: 8, y: 180, w: 560, h: 54, content: v.credit.join('\n'), textColor: 2 },
        // v0.5.1 — 힌트 줄 y=236 tc3 → y=252 · v0.7.1 F-17 가독성 tc1 → tc2
        { id: CID.detailHint, name: 'detailHint', x: 8, y: 252, w: 560, h: 27, content: v.hint, textColor: 2 },
      ],
    }
  }

  private moveLegacySpec(entry: NearbyFacility<DisplayFacility>, opts: ViewOpts): PageSpec {
    const head = buildMoveHeaderLegacy(entry, opts)
    const footer = buildMoveFooter(entry, opts)
    return {
      kind: 'move',
      texts: [
        {
          id: CID.moveTop, name: 'moveTop', x: 0, y: 0, w: 576, h: 48, capture: true, textColor: 4,
          content: guardText(`${head.top}\n${head.sub}`, { maxBytes: 300, maxLines: 2 }),
        },
        { id: CID.moveBottom, name: 'moveBottom', x: 0, y: 192, w: 576, h: 96, content: guardText(footer.join('\n'), { maxBytes: 500 }) },
      ],
      images: [{ id: CID.sketchLegacy, name: 'sketch', x: (576 - SKETCH_WIDTH) / 2, y: 48, w: SKETCH_WIDTH, h: SKETCH_HEIGHT }],
    }
  }

  private moveSpec(entry: NearbyFacility<DisplayFacility>, opts: ViewOpts): PageSpec {
    if (!this.flags.largeArrow) return this.moveLegacySpec(entry, opts)
    const header = buildMoveHeader(entry, opts)
    this.prevArrowIndex = header.arrowIndex16 // 히스테리시스 기준 = 마지막으로 표시한 화살표 구간
    const body = buildMoveBody(entry, opts)
    let dirWord: string
    /** v0.5.4 — 2줄 거리 구문(경로) · `직선 안내` 배지(직선). 없으면 '' */
    let dirDist: string
    let stateLines: string[]
    let dirBasis: string
    let infoLines: string[]
    let hint: string
    /** v0.7.1 F-09 — 다이얼 큰 숫자의 의미를 명시하는 라벨(`회전까지` / `목적지까지`) — 도착이면 빈 문자열 */
    let dialLabel: string

    const routeActive = this.routeActive() && this.routeState != null
    const l = this.langOf()
    if (routeActive) {
      // 도보 경로 모드 — 다이얼은 다음 회전 방향·거리, dirState 는 `경로 탐색` 배지 + 상태
      // v0.7.0 — 표시값은 불변 스냅샷 하나에서 나온다(다이얼 숫자와 dirDist·남은 거리 글자가 같은 값 공유)
      const snap = this.navSnapshot
      const rt = buildRouteMoveTexts({
        lang: this.lang,
        state: this.routeState!,
        headingFresh: opts.headingFresh === true,
        provider: this.routeResult!.provider,
        status: this.routeStatus === 'requesting' ? 'rerouting' : 'active',
        imperial: opts.imperial === true,
        display: snap
          ? {
              remainingM: snap.displayedRemainingM ?? undefined,
              nextTurnM: snap.displayedNextTurnM ?? undefined,
              approx: snap.approx,
              statusOverride: this.moveStatusOverride(snap),
              maneuverPhase: snap.maneuverPhase ?? null,
              ttcStage: snap.ttcStage ?? null,
            }
          : undefined,
      })
      this.dialModel = rt.dial
      dirWord = rt.dirWord
      dirDist = rt.dirDist
      stateLines = rt.dirState.split('\n').slice(0, 2)
      dirBasis = rt.dirBasis
      infoLines = rt.bodyInfo.split('\n')
      // v1.1.0(runUiV1) — 속도 적응형 이동 화면: FAST 화살표 중심(방향 어휘 + 곧/준비 + 남은 초) · RUN 큰 화살표+남은 초+거리+상태 줄
      const adaptiveUiOn =
        this.flags.runUiV1 !== false && this.flags.speedProfileV1 !== false && this.flags.ttcManeuverV1 !== false
      if (adaptiveUiOn && snap && !rt.arrived && !this.routeState!.offRoute) {
        const ui = buildAdaptiveMoveUi({
          lang: this.lang,
          profile: snap.speedProfile,
          maneuverType: this.routeState!.nextManeuver,
          distanceM: this.routeState!.distanceToNextStepM,
          phase: snap.maneuverPhase ?? 'approach',
          ttcStage: snap.ttcStage ?? null,
          ttcSec: snap.ttcSec ?? null,
          imperial: opts.imperial === true,
          enabled: true,
        })
        if (ui.mode === 'run') {
          dirWord = ui.dirWord
          dirDist = ui.dirDist
        } else if (ui.mode === 'fast') {
          dirWord = ui.dirWord
          dirDist = ui.dirDist
          if (ui.statusAppend && infoLines.length > 0) infoLines[0] = fitLinePx(`${infoLines[0]} · ${ui.statusAppend}`, 572)
        }
      }
      dialLabel = rt.arrived ? '' : fitLinePx(t(l, rt.hereNow ? 'dialHere' : 'dialLabelTurn'), DIAL_WIDTH)
      // v0.7.1 #55093 — 약도 하단 1줄 범례(실제 그려진 기호: heading-up 이면 ▲, north-up 이면 ◎)
      // v1.4.0 — 기존 범례文案 끝에 실제 렌더러 기준의 아주 짧은 모드 배지(2.5D/평면)를 한 토큰으로 붙인다(기존 bodyInfo 컨테이너 • 고정 배치 • 지도 가림 없음)
      const legendBase = mapLegendText(this.lang, { arrow: this.sketch?.headingDeg != null, route: true })
      if (infoLines.length >= 2) infoLines[1] = this.appendModeBadge(`${infoLines[1]} · ${legendBase}`)
      else infoLines.push(this.appendModeBadge(legendBase))
      // v0.5.4 UX-08·09 — 재탐색 거절·안내 한 줄을 bodyInfo 3번째 줄에 표시
      const notice = this.currentRouteNoticeLine()
      if (notice) infoLines = [infoLines[0] ?? '', infoLines[1] ?? '', notice]
      // v0.8.1 — 방향 없음/재획득 중이면 3번째 줄에 행동 유도(`몇 걸음 걸어 보세요` · 572px)
      else if (this.headingGuidanceActive(snap) && this.routeStatus !== 'requesting') {
        infoLines = [infoLines[0] ?? '', infoLines[1] ?? '', fitLinePx(t(l, 'headingWalkHint'), 572)]
      }
      // v0.7.1 F-01 — 재탐색 요청 중 더블탭은 요청만 취소하고 상세로 간다(기존 경로 유지)
      if (this.routeStatus === 'requesting') hint = fitLinePx(t(l, 'hintMoveRerouting'), 572)
      else if (this.routeState?.arrived) hint = fitLinePx(t(l, 'hintMoveArrived'), 572)
      else hint = fitLinePx(t(l, 'hintMoveRoute'), 572)
    } else {
      // 직선 모드(기본 v0.3.0 그대로) — 다이얼은 목적지 상대 방향·직선거리
      this.dialModel = header.arrived
        ? { mode: 'target', arrowDeg: 0, distanceText: '' }
        : { mode: 'arrow', arrowDeg: header.arrowDeg, distanceText: header.distanceText }
      dirWord = fitLinePx(header.word, 156)
      dirDist = header.arrived ? '' : fitLinePx(t(l, 'routeStraightGuide'), 156) // v0.5.4 — 직선 안내 배지
      stateLines = wrapTextPx(header.state, 156).slice(0, 2)
      dirBasis = fitLinePx(header.basis, 156)
      infoLines = [body.status, ...(body.progress ? [body.progress] : []), body.disclaimer]
      // v0.7.1 #55093 — 약도 하단 안내 줄에 1줄 범례(직선 모드: ▲/◎ 나 · [WC] 화장실)
      // v1.4.0 — 범례 끝에 모드 배지 한 토큰(기존 bodyInfo 컨테이너 • 고정 배치)
      const legendBase = mapLegendText(this.lang, { arrow: this.sketch?.headingDeg != null, route: false })
      infoLines[infoLines.length - 1] = this.appendModeBadge(`${body.disclaimer} · ${legendBase}`)
      hint = body.hint // 직선 기본 — 키 없음: `탭: 키 안내`
      dialLabel = header.arrived ? '' : fitLinePx(t(l, 'dialLabelDest'), DIAL_WIDTH)
      if (this.routeStatus === 'requesting') {
        // 첫 호출 — 직선 화면 위에 `경로 서비스로 좌표 전송 중…` 한 줄 안내
        dirDist = ''
        stateLines = straightRequestingStateLines(this.lang)
        infoLines = [fitLinePx(t(l, 'routeSendingCoords'), 572), fitLinePx(t(l, attributionKey(this.routingSettings.provider)), 572), this.appendModeBadge(legendBase)]
        hint = fitLinePx(t(l, 'hintMoveRequesting'), 572)
      } else if (this.routeStatus === 'fallback' && this.routeFallbackKind) {
        dirDist = ''
        stateLines = straightFallbackStateLines(this.lang, this.routeFallbackKind, this.now().getTime(), this.routeFallbackAt)
        if (this.routeFallbackKind === 'tmap_abroad') hint = fitLinePx(t(l, 'routeTmapAbroadHint'), 572)
        else if (this.routingAvailable()) hint = fitLinePx(t(l, 'hintMoveRetry'), 572) // 실패 폴백: 탭: 재시도
      } else if (this.routingAvailable()) {
        // v0.7.1 F-06 — 도착 상태 문구는 의도적 2줄(156px)이므로 배지 1줄과 함께선 짧은 어휘(nearWord)를 쓴다
        const badgeStatus =
          header.arrived || opts.stateOverride
            ? header.state
            : header.arrival === 'near'
              ? t(l, 'nearWord')
              : header.state
        stateLines = straightBadgeStateLines(this.lang, badgeStatus)
        hint = fitLinePx(t(l, 'hintMoveRouteStart'), 572) // 직선·키 있음: 탭: 경로 탐색
      }
    }
    // v1.1.0(pocketHiddenPolicyV1) — 화면 꺼짐 위험 · 복귀 재동기화는 156px 열에 2줄로 줄바꿈하고 본문 첫 줄에 온전한 문구를 둔다
    if (this.hiddenRisk || this.resyncing) {
      const full = this.hiddenRisk ? t(l, 'pocketScreenOffDelay') : t(l, 'pocketResyncing')
      const wrapped = wrapTextPx(full, 156).slice(0, 2)
      stateLines = wrapped.length > 0 ? wrapped : [fitLinePx(full, 156)]
      if (infoLines.length > 0) infoLines[0] = fitLinePx(full, 572)
      else infoLines.push(fitLinePx(full, 572))
    }
    // v1.3.0(continuousSketchV2) — 마지막 정상 프레임을 유지하는 동안 상단 본문에 `지도 일시 지연 · N초` 를 표시한다
    if (this.mapDelayedSince !== 0) {
      const sec = Math.max(1, Math.floor((this.now().getTime() - this.mapDelayedSince) / 1000))
      const delayLine = fitLinePx(t(l, 'mapDelayedLine', { n: sec }), 572)
      infoLines = [delayLine, ...infoLines.slice(0, 2)]
    }
    // v1.4.0(flowDepthInitialReadyV2) → v1.4.1(B3 mapReadinessV3) — 첫 화면 도로 데이터 대기 중 단계적 안내
    //  0~1.5초: 문구 없이 즉시 안내(거리·직선 방향·다이얼 선출력) / 1.5~5초: `지도 준비 중…` / 5초 초과: `도로 지도 없음`
    const mrPhase = this.mapReadinessPhase()
    if (mrPhase === 'preparing') {
      const prepareLine = fitLinePx(t(l, 'mapPreparing'), 572)
      infoLines = [prepareLine, ...infoLines.slice(0, 2)]
    } else if (mrPhase === 'noRoad') {
      const noRoadLine = fitLinePx(t(l, 'mapNoRoad'), 572)
      infoLines = [noRoadLine, ...infoLines.slice(0, 2)]
    }
    // v0.9.1 — 힌트는 MoveInteractionModel 단일 출처(상태·보기 모드·실오 유형을 모두 모델이 판단):
    //  더블탭은 항상 `뒤로` · 경로 보행 중 탭은 보기 전환(지도↔방향)으로 고정이다.
    const inter = this.moveInteraction()
    hint = fitLinePx(t(l, inter.hintKey), 572)
    // v0.9.2(MX-01) — 이탈 배너가 뜨는 동안 메뉴(길게) 발견성 문구를 1회 노출한다. 메뉴를 한 번 열면 사라진다.
    if (inter.bannerKey != null && !this.menuHintSeen) {
      hint = fitLinePx(`${hint} · ${t(l, 'hintLongPressMenu')}`, 572)
    }
    // v1.0.0(#14 quickDestinationSwitch) — 전환 확인 중에는 탭=이 화장실로 전환 · 더블탭=취소를 힌트로 명시(자동 전환 없음)
    if (this.switchConfirm && this.now().getTime() <= this.switchConfirm.until) {
      const dist = formatDistance(this.switchConfirm.distanceM, { accuracyM: 0, imperial: this.deps.imperial === true })
      hint = fitLinePx(t(l, 'switchConfirmHint', { name: this.switchConfirm.name, dist }), 572)
    }
    // v0.8.1 — 방향 없음/재획득 중이면 직선 화면 첫 본문 줄을 행동 유도(`몇 걸음 걸어 보세요`)로 바꿔
    //  `방향 잡는 중`(dirState 156px)과 함께 행동을 안내한다(우선순위 상태 문구가 있을 때는 그대로)
    if (
      !routeActive &&
      this.headingGuidanceActive(this.navSnapshot) &&
      this.routeStatus !== 'requesting' &&
      this.routeStatus !== 'fallback' &&
      this.moveStatusOverride(this.navSnapshot) === t(l, 'headingFinding')
    ) {
      infoLines[0] = fitLinePx(t(l, 'headingWalkHint'), 572)
    }
    // v0.9.0 — 나침반 단독(정지·손에 든 폰)일 때만 방향 기준을 `폰 나침반` 한 단어로 알린다(새 배지 없음)
    if (this.compassBasisActive(this.now().getTime())) dirBasis = fitLinePx(t(l, 'basisCompass'), 156)
    // v0.7.1 F-09 — 다이얼 라벨(132px 폭)을 다이얼 아래(y=117)에 가운데 정렬로 놓는다
    // v1.3.2(P0-1 fixedDialLayout) — 5개 국어 최대 실측 폭 기준으로 x/w 를 고정한다(도착 '' 포함).
    //  문구가 '회전까지' ↔ '여기서' ↔ '' 로 바뀌어도 layoutSignature 가 그대로라 rebuildPageContainer 0회.
    let labelSpec: TextSpec
    if (this.sketchStable('fixedDialLayout')) {
      const g = fixedDialLabelGeometry()
      labelSpec = {
        id: CID.dialLabel, name: 'dialLabel',
        x: g.x, y: MOVE_DIAL_LABEL_Y, w: g.w, h: 27,
        content: dialLabel, textColor: 2, zOrderIndex: 9,
      }
    } else {
      const labelW = dialLabel ? Math.min(DIAL_WIDTH, textWidthPx(dialLabel)) : 0
      labelSpec = {
        id: CID.dialLabel, name: 'dialLabel',
        x: dialLabel ? Math.max(0, Math.floor((DIAL_WIDTH - labelW) / 2)) : 0,
        y: MOVE_DIAL_LABEL_Y,
        w: dialLabel ? Math.min(DIAL_WIDTH, labelW + 8) : DIAL_WIDTH,
        h: 27, content: dialLabel, textColor: 2, zOrderIndex: 9,
      }
    }
    return {
      kind: 'move',
      texts: [
        { id: CID.dirWord, name: 'dirWord', x: 132, y: 0, w: 156, h: 27, content: dirWord, textColor: 4, zOrderIndex: 1 },
        // v0.5.4 UX-15·16 — 방향과 거리를 2행으로 분리(둘 다 156px 이내)
        { id: CID.dirDist, name: 'dirDist', x: 132, y: 27, w: 156, h: 27, content: dirDist, textColor: 3, zOrderIndex: 2 },
        { id: CID.dirState, name: 'dirState', x: 132, y: 54, w: 156, h: 54, content: stateLines.join('\n'), textColor: 3, capture: true, zOrderIndex: 3 },
        { id: CID.dirBasis, name: 'dirBasis', x: 132, y: 108, w: 156, h: 27, content: dirBasis, textColor: 2, zOrderIndex: 4 },
        labelSpec,
        { id: CID.bodyName, name: 'bodyName', x: 0, y: 144, w: 576, h: 27, content: body.name, textColor: 3, zOrderIndex: 6 },
        { id: CID.bodyInfo, name: 'bodyInfo', x: 0, y: 171, w: 576, h: 81, content: infoLines.join('\n'), textColor: 2, zOrderIndex: 7 },
        // v0.7.1 F-17 — 힌트 가독성 tc1 → tc2
        { id: CID.hintMove, name: 'hintMove', x: 0, y: 252, w: 576, h: 27, content: hint, textColor: 2, zOrderIndex: 8 },
      ],
      images: [
        { id: CID.dial, name: 'dial', x: 0, y: 0, w: DIAL_WIDTH, h: DIAL_HEIGHT, zOrderIndex: 0 },
        { id: CID.sketch, name: 'sketch', x: 288, y: 0, w: SKETCH_WIDTH, h: SKETCH_HEIGHT, zOrderIndex: 5 },
      ],
    }
  }

  buildSpec(): PageSpec {
    const spec = this.buildSpecInner()
    // v0.5.1 — 모든 페이지에 OS 컨텍스트 메뉴(menuObject)를 싣는다
    spec.menu = this.currentMenuPayload()
    // v0.5.4 NEW-06 — 이 화면의 세대(OS 메뉴 선택 검사용)
    spec.pageEpoch = this.pageEpoch
    return spec
  }

  private buildSpecInner(): PageSpec {
    if (this.view === 'loading') return this.loadingSpec()
    if (this.view === 'message') return this.messageSpec()
    const opts = this.opts()
    if (this.view === 'list') return this.listSpec(opts)
    const entry = this.selectedEntry()
    if (this.view === 'detail' && entry) return this.detailSpec(entry, opts)
    if (this.view === 'move' && entry) return this.moveSpec(entry, opts)
    return this.loadingSpec()
  }

  /** 레이아웃 서명 — 컨테이너 구성(종류·id·이름·좌표·크기·테두리)과 메뉴가 바뀔 때만 rebuildPageContainer */
  private layoutSignature(spec: PageSpec): string {
    return JSON.stringify({
      k: spec.kind,
      t: spec.texts.map((x) => [x.id, x.name, x.x, x.y, x.w, x.h]),
      l: spec.list ? [spec.list.id, spec.list.x, spec.list.y, spec.list.w, spec.list.h, spec.list.items.length] : null,
      img: (spec.images ?? []).map((im) => [im.id, im.name, im.x, im.y, im.w, im.h]),
      menu: (spec.menu ?? []).map((m) => [m.id, m.name]),
    })
  }

  /**
   * 시작 화면 생성(v0.2.1) — 반환 코드를 확인한다.
   * 0(success) 가 아니면 재시도하고, 그래도 실패하면 폰 진단 화면에 결과 코드·메시지를 남긴다.
   */
  private async createStartUpPage(page: ReturnType<typeof toSdkPage>): Promise<boolean> {
    const payload = new CreateStartUpPageContainer(toPagePayload(page))
    let lastCode: number | null = null
    let lastError: string | null = null
    for (let attempt = 1; attempt <= this.createRetryCount; attempt++) {
      this.diag.startupAttempts = attempt
      this.diag.startupResultCode = null
      this.diag.startupError = null
      this.diag.startup = 'pending'
      this.publishDiag()
      lastCode = null
      lastError = null
      try {
        const raw = await this.bridge.createStartUpPageContainer(payload)
        lastCode = StartUpPageCreateResult.normalize(raw)
        if (lastCode === StartUpPageCreateResult.success) {
          this.created = true
          this.diag.startup = 'ok'
          this.diag.startupResultCode = 0
          this.diag.startupContainerTotalNum = page.containerTotalNum
          this.diag.startupError = null
          this.publishDiag()
          return true
        }
      } catch (e) {
        lastError = errorText(e)
      }
      if (attempt < this.createRetryCount) await defaultSleep(this.createRetryDelayMs)
    }
    this.diag.startup = 'fail'
    this.diag.startupResultCode = lastCode
    this.diag.startupContainerTotalNum = page.containerTotalNum
    this.diag.startupError =
      lastError ?? `createStartUpPageContainer 실패 — ${describeStartupResult(lastCode)}`
    this.publishDiag()
    return false
  }

  /**
   * v0.5.4 — 단일 SDK 전송 실행기(P0-1). 렌더·텍스트 upgrade·이미지 전송·로딩 점·rebuild 를 모두
   * 직렬로 실행하고, 요청은 최신 1회로 병합한다(renderEpoch). 각 SDK 호출 직전 pageEpoch(화면 세대)를
   * 확인해 이전 화면의 늦은 작업이 새 화면을 덮지 못하게 한다. 전송이 실패하면 lastSpec=null 로
   * 실제 기기 화면과 내부 상태를 끊고 같은 화면을 다시 적용(전체 재구축)한다.
   */
  async renderPage(opts: { user?: boolean } = {}): Promise<boolean> {
    if (this.exitPending) {
      // v0.5.4 NEW-05 — 종료 확인 대화상자 동안 SDK 렌더 금지(취소되면 미뤄 둔 렌더를 한 번 보낸다)
      this.pendingRenderAfterExit = true
      return false
    }
    return this.requestRender(opts)
  }

  /** 렌더 요청 — 버전(renderEpoch)을 올려 최신 상태로 병합하고, 이 요청 이상의 렌더가 끝나면 resolve 된다 */
  private requestRender(opts: { retry?: boolean; user?: boolean } = {}): Promise<boolean> {
    this.renderEpoch++
    const want = this.renderEpoch
    this.renderDirty = true
    // v1.4.2 — 이 요청의 성격(사용자 의도 · 재시도 타이머)을 세대와 함께 실는다
    this.pendingRequestUser = opts.user === true || this.userIntentPending
    this.pendingRequestRetry = opts.retry === true
    this.userIntentPending = false
    this.lastRequestReason = opts.retry ? 'retry' : this.renderReason
    const p = new Promise<boolean>((resolve) => this.renderWaiters.push({ epoch: want, resolve }))
    this.kickDrain()
    return p
  }

  private resolveWaiters(): void {
    if (this.renderWaiters.length === 0) return
    const ready = this.renderWaiters.filter((w) => w.epoch <= this.appliedEpoch)
    if (ready.length === 0) return
    this.renderWaiters = this.renderWaiters.filter((w) => w.epoch > this.appliedEpoch)
    for (const w of ready) w.resolve(this.lastRenderOk)
  }

  private kickDrain(): void {
    if (this.sdkBusy) return
    void this.drainSdkQueue()
  }

  /** 이미지 최소 간격 대기 뒤 실행기를 깨운다 */
  private scheduleWake(ms: number): void {
    if (this.imageTimer) return
    // v1.3.2(adaptiveSketchInterval) — 정지 중 ∞ 대기는 타이머로 잡지 않는다(다음 fix·렌더가 깨운다)
    if (!Number.isFinite(ms)) return
    const t = setTimeout(() => {
      this.imageTimer = null
      this.kickDrain()
    }, Math.max(1, ms))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.imageTimer = t
  }

  // ------------------------------------------------------------------------- v1.4.2 유한 지수 백오프 · 복구 게이트
  private cancelRenderRetryTimer(): void {
    if (this.renderRetryTimer) clearTimeout(this.renderRetryTimer)
    this.renderRetryTimer = null
  }

  /** v1.4.2 — 사용자 의도 표시(새 입력이 실패한 이전 전환 의도를 대체·복구 게이트를 우회해 즉시 반영) */
  private markUserIntent(): void {
    this.pendingIntent = null
    this.userIntentPending = true
    this.renderReason = 'user'
  }

  /** v1.4.2 — 복구 게이트: 백오프·중단·SDK 무응답 중에는 자동 renderDirty(위치·로딩 점·이미지 배지)가 우회하지 못한다 */
  private isRenderGateBlocked(): boolean {
    if (!this.v142('rebuildRecoveryV1')) return false
    if (this.sdkOpTimedOut) return true
    if (this.recoveryState === 'backoff' || this.recoveryState === 'suspended') {
      return !(this.pendingRequestUser || this.pendingRequestRetry)
    }
    return false
  }

  /** v1.4.2 — 사용자 의도·수동 새로고침·유효 resume·재시도 타이머로 게이트 통과 시 자동 복구 예산을 새로 연다 */
  private resumeRecoveryCounters(): void {
    this.cancelRenderRetryTimer()
    this.recoveryGeneration++
    this.renderRetryCount = 0
    this.firstFailureAt = 0
    this.rh.renderRetryCount = 0
  }

  /**
   * rebuild·textContainerUpgrade 실패 뒤 같은 화면을 다시 적용할 기회를 준다.
   * v1.4.2(renderBackoffV1): 300→600→1,200→2,400→4,800ms · 최대 추가 5회(총 6회 시도) · 예산 20초.
   *  · 성공 시 commitAppliedScreen 이 타이머를 즉시 취소하고 연속 실패를 초기화한다.
   *  · 상한·예산 도달 시 자동 재시도 중단(suspended) — 수동 새로고침·유효 resume·새 사용자 의도에서 재개.
   *  · OFF(롤백)에서도 무한 재시도 금지 — 300ms 고정 재시도에 최소 안전 상한(20회·30초)을 둔다.
   */
  private scheduleRenderRetry(): void {
    if (this.stopped || this.exitPending) return
    const rh = this.rh
    const nowMs = this.now().getTime()
    const recoveryOn = this.v142('rebuildRecoveryV1')
    const backoffOn = this.v142('renderBackoffV1')
    if (this.firstFailureAt === 0) this.firstFailureAt = nowMs
    this.consecutiveRenderFailures++
    rh.consecutiveRenderFailures = this.consecutiveRenderFailures
    const maxRetries = backoffOn ? RENDER_BACKOFF_MAX_RETRIES : RENDER_RETRY_LEGACY_MAX_RETRIES
    const budget = backoffOn ? RENDER_RECOVERY_BUDGET_MS : RENDER_RETRY_LEGACY_BUDGET_MS
    if (this.renderRetryCount >= maxRetries || nowMs - this.firstFailureAt > budget) {
      this.recoveryState = 'suspended'
      rh.recoveryState = 'suspended'
      rh.renderRetryCount = this.renderRetryCount
      this.publishDiag()
      return
    }
    const delay = backoffOn
      ? RENDER_BACKOFF_MS[Math.min(this.renderRetryCount, RENDER_BACKOFF_MS.length - 1)]
      : Math.max(1, RENDER_RETRY_LEGACY_DELAY_MS)
    this.renderRetryCount++
    rh.renderRetryCount = this.renderRetryCount
    this.recoveryState = 'backoff'
    rh.recoveryState = 'backoff'
    rh.displayConfidence = this.displayConfidence
    const gen = this.recoveryGeneration
    this.cancelRenderRetryTimer()
    this.publishDiag()
    const t = setTimeout(() => {
      this.renderRetryTimer = null
      if (gen !== this.recoveryGeneration) return // 세대 무효화(stop·종료·resume·성공)
      if (this.stopped) return
      if (this.exitPending) {
        this.pendingRenderAfterExit = true
        return
      }
      this.recoveryState = recoveryOn ? 'applying' : 'idle'
      this.rh.recoveryState = this.recoveryState
      this.renderReason = 'retry'
      if (recoveryOn && this.pendingIntent) {
        // 실패한 전환 의도의 재적용(롤백해 둔 논리 view 를 다시 목표 화면으로)
        this.applyPendingIntent()
        return
      }
      void this.requestRender({ retry: true })
    }, Math.max(1, delay))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.renderRetryTimer = t
  }

  /** v1.4.2 — 실패한 전환 의도 재적용(백오프 타이머에서 호출). 다시 실패하면 applySpecForEpoch 가 같은 의도를 다시 보존한다 */
  private applyPendingIntent(): void {
    const it = this.pendingIntent
    if (!it) {
      void this.requestRender({ retry: true })
      return
    }
    this.pendingIntent = null
    if (it.kind === 'detail') {
      if (it.facilityId) {
        const e =
          this.committedScreen?.entries.find((x) => x.facility.id === it.facilityId) ??
          this.entries.find((x) => x.facility.id === it.facilityId) ??
          null
        if (e) {
          void this.openDetailEntry(e)
          return
        }
      }
      if (this.view === 'move') {
        void this.goBack()
        return
      }
      void this.requestRender({ retry: true })
      return
    }
    if (it.kind === 'move') {
      void this.openMove()
      return
    }
    if (it.kind === 'list') {
      if (this.view === 'detail' || this.view === 'move') {
        void this.goBack()
        return
      }
    }
    void this.requestRender({ retry: true })
  }

  /**
   * 단일 SDK 전송 실행기 — 한 번에 한 건씩만 SDK 를 호출한다.
   *  · renderDirty → 최신 상태로 한 번 적용(epoch 확인, 실패 처리)
   *  · 그 다음 컨테이너별 최신 이미지 1건 전송(최소 간격 준수)
   */
  private async drainSdkQueue(): Promise<void> {
    if (this.sdkBusy) return
    this.sdkBusy = true
    try {
      while (!this.exitPending) {
        if (this.renderDirty) {
          // v1.4.2 — 복구 게이트: 백오프·중단·SDK 무응답 중에는 자동 dirty 요청이 우회하지 못한다(renderDirty 유지)
          if (this.isRenderGateBlocked()) break
          this.renderDirty = false
          const epoch = this.renderEpoch
          const userReq = this.pendingRequestUser
          const retryReq = this.pendingRequestRetry
          this.pendingRequestUser = false
          this.pendingRequestRetry = false
          if (this.v142('rebuildRecoveryV1') && (this.recoveryState === 'backoff' || this.recoveryState === 'suspended')) {
            // 사용자 의도·수동 새로고침·유효 resume·재시도 타이머로 게이트 통과 → 자동 복구 예산 새로 열기
            if (userReq || retryReq) this.resumeRecoveryCounters()
            this.recoveryState = 'applying'
            this.rh.recoveryState = 'applying'
          }
          let ok = false
          try {
            ok = await this.applySpecForEpoch(epoch)
          } catch (e) {
            this.recordError('renderPage', e)
            ok = false
          }
          this.lastRenderOk = ok
          this.appliedEpoch = Math.max(this.appliedEpoch, epoch)
          this.resolveWaiters()
          // 적용 도중 새 요청이 들어왔으면(화면 변경·위치 갱신) 최신 상태로 다시 적용한다
          if (epoch !== this.renderEpoch) this.renderDirty = true
          continue
        }
        if (!this.bridge.updateImageRawData || this.pendingImages.size === 0) break
        const pick = this.pickNextImage()
        if (pick.task) {
          await this.sendImageTask(pick.task)
          continue
        }
        if (pick.waitMs != null) this.scheduleWake(pick.waitMs)
        break
      }
    } finally {
      this.sdkBusy = false
      // 루프를 빠져나온 직후 새 렌더 요청이 들어온 경우만 이어서 처리한다(복구 게이트에 막히면 타이머가 깨운다)
      if (!this.exitPending && this.renderDirty && !this.isRenderGateBlocked()) this.kickDrain()
    }
  }

  /**
   * v0.7.0 — 다음에 보낼 이미지 작업(④ 3-tier 정책) → v1.0.0(#2 #3):
   *  · Medium 다이얼 — 최소 1,500ms · 방향 22.5°/표시 거리 변경 시
   *  · Slow 약도 — 최소 3,000ms(v1.0.0 · 6초 최대 대기 · 적체 시 5초 폴백)
   *  · 긴급 약도(urgentSketch) — 1,500ms 하한 + 분당 41,472B 예산(큰 회전·다음 회전 임박·이탈·재탐색·목적지 변경)
   *  · 공통 이미지 예산(550KB/min) — 긴급 슬롯부터 막고, 예약 티어가 둘 다 되면 약도(지도) 우선
   *  · 다른 화면 세대(epoch)·이전 여정(journeyId)의 작업은 버린다(최신 것 1개만 대기 — latest wins).
   */
  private pickNextImage(): { task?: ImageTask; waitMs?: number } {
    const nowMs = this.now().getTime()
    const unified = this.flags.unifiedScheduler !== false
    const urgentOn = this.flags.urgentSketch !== false
    // v1.0.0(#2) — BLE 적체면 긴급 약도를 끄고 5초 간격으로 폴백
    if (urgentOn) this.scheduler.setCongested(nowMs < this.bleCongestedUntil)
    let waitMs: number | null = null
    const bumpWait = (w: number): void => {
      // v1.3.2(adaptiveSketchInterval) — ∞(정지 생략) 대기는 타이머로 잡지 않는다
      if (!Number.isFinite(w)) return
      waitMs = waitMs == null ? w : Math.min(waitMs, w)
    }
    const ready: ImageTask[] = []
    let other: ImageTask | null = null
    let dial: ImageTask | null = null
    let sketch: ImageTask | null = null
    for (const [id, task] of [...this.pendingImages.entries()]) {
      // v0.5.4 NEW-01 — 늦은 로딩 이미지·이전 화면 약도는 보내지 않는다
      if (task.epoch != null && task.epoch !== this.pageEpoch) {
        this.pendingImages.delete(id)
        if (task.urgentSketchKind === 'switch') this.viewSwitchUrgent = false
        if (task.urgentSketchKind === 'urgent') this.urgentSketchPending = false
        continue
      }
      // v1.0.0(#3) — 이전 여정(journeyId)의 늦은 이미지 작업은 버린다(이전 여정 화면 재등장 금지)
      if (unified && task.journeyId != null && task.journeyId !== this.tripEpoch) {
        this.pendingImages.delete(id)
        if (task.urgentSketchKind === 'switch') this.viewSwitchUrgent = false
        if (task.urgentSketchKind === 'urgent') this.urgentSketchPending = false
        continue
      }
      if (this.pushedImageKeys.get(id) === task.key) {
        this.pendingImages.delete(id)
        if (task.urgentSketchKind === 'switch') this.viewSwitchUrgent = false
        continue
      }
      if (id === CID.dial) dial = task
      else if (id === CID.sketch) sketch = task
      else if (!other) other = task
    }
    if (other) ready.push(other)

    // --- 후보 판정(자체 예산 + 적체 + 간격) ---
    const canShare = (bytes: number): boolean => !unified || this.scheduler.sharedImageOk(bytes, nowMs)
    let dialDueNow = false
    let sketchDueNow = false
    if (dial) {
      // v0.8.1 — 중요 회전 이벤트로 표시된 다이얼은 하한 1,000ms + 추가 예산(분당 60KB·버스트 32KB) 안에서 예약 간격보다 먼저 보낸다
      const urgentOk = dial.urgent === true && this.scheduler.urgentDialReady(nowMs)
      if (urgentOk || this.scheduler.dialDue(nowMs)) {
        dialDueNow = true
      } else {
        const w =
          dial.urgent === true && this.scheduler.dialUrgentDue(nowMs)
            ? this.scheduler.dialUrgentWaitMs(nowMs)
            : this.scheduler.dialWaitMs(nowMs)
        bumpWait(w)
      }
    }
    if (sketch) {
      this.scheduler.noteSketchPending(nowMs)
      const kind = sketch.urgentSketchKind
      const continuousSketch = this.flags.continuousSketchV2 !== false
      // v1.1.0(blePriorityV1) — 회전 임박(TTC ≤ 3초)·임계 상태 우선 창에는 약도(20,736B)를 보내지 않는다.
      //  v1.3.0(continuousSketchV2) — OFF_ROUTE 는 억제 대상에서 빠졌고, 어떤 억제 상태에서도 최대 2초 하트비트 1장을 보장한다.
      if (this.flags.blePriorityV1 !== false && this.scheduler.sketchSuppressed(nowMs)) {
        if (this.suppressSince === 0) this.suppressSince = nowMs
        this.diag.suppressSkipCount = (this.diag.suppressSkipCount ?? 0) + 1
        // v1.3.2(heartbeatDecoupled · urgentBudgetReserved) — 4초 하트비트 · 실제 변화가 있을 때만(대기 프레임 존재)
        //  · 긴급 버킷 분리 ON 이면 하트비트 전용 예산 사용(kind 'heartbeat') → urgentSketchBudget 소비 0회
        //  · 롤백이면 v1.3.1 그대로(2초 · 긴급 예산 경유 · kind 'urgent')
        const heartbeatOk =
          continuousSketch &&
          urgentOn &&
          this.scheduler.sketchHeartbeatReady(nowMs) &&
          (!unified || this.scheduler.sharedImageOk(SKETCH_IMAGE_BYTES, nowMs))
        if (heartbeatOk) {
          if (this.scheduler.heartbeatSeparate()) {
            sketch.urgentSketchKind = 'heartbeat'
            this.diag.heartbeatSketchCount = (this.diag.heartbeatSketchCount ?? 0) + 1
          } else {
            sketch.urgentSketchKind = 'urgent'
          }
          sketch.urgentSketch = true
          sketchDueNow = true
        } else {
          bumpWait(Math.max(1, this.scheduler.sketchSuppressWaitMs(nowMs)))
        }
      } else {
        if (this.suppressSince !== 0) {
          this.diag.sketchSuppressedMs = (this.diag.sketchSuppressedMs ?? 0) + Math.max(0, nowMs - this.suppressSince)
          this.suppressSince = 0
        }
        if (this.scheduler.sketchDue(nowMs)) {
          // 일반 예약 티어(긴급 플래그가 있어도 예약 시각이면 이 경로 — 예산 소모 없음)
          sketchDueNow = true
        } else if (kind === 'switch' && this.scheduler.sketchSwitchReady(nowMs)) {
          // v0.9.3 — 탭 보기 전환 긴급 스케치: 하한 300ms + 전환 전용 예산
          sketchDueNow = true
        } else if (kind === 'urgent' && urgentOn && this.scheduler.sketchUrgentReady(nowMs)) {
          // v1.0.0(#2) — 긴급 약도: 하한 1,500ms + 긴급 예산(41,472B/min) + 공통 예산
          sketchDueNow = true
        } else {
          let w = this.scheduler.sketchWaitMs(nowMs)
          if (kind === 'switch' && this.scheduler.sketchSwitchBudgetOk(nowMs)) {
            // 하한(300ms)만 남았으면 그 시각에 깨운다. 예산이 없으면 예약 티어로 폴백한다
            w = Math.min(w, this.scheduler.sketchSwitchWaitMs(nowMs))
          } else if (kind === 'urgent' && urgentOn && this.scheduler.sketchUrgentBudgetOk(nowMs)) {
            w = Math.min(w, this.scheduler.sketchUrgentWaitMs(nowMs))
          }
          bumpWait(w)
        }
      }
    }

    // --- 공통 이미지 예산(550KB/min) 관문 ---
    if (unified) {
      if (dialDueNow && sketchDueNow) {
        if (canShare(SKETCH_IMAGE_BYTES + DIAL_IMAGE_BYTES)) {
          ready.push(dial!, sketch!)
        } else if (canShare(SKETCH_IMAGE_BYTES)) {
          ready.push(sketch!)
          bumpWait(this.scheduler.sharedImageWaitMs(DIAL_IMAGE_BYTES, nowMs))
        } else if (canShare(DIAL_IMAGE_BYTES)) {
          ready.push(dial!)
          bumpWait(this.scheduler.sharedImageWaitMs(SKETCH_IMAGE_BYTES, nowMs))
        } else {
          bumpWait(this.scheduler.sharedImageWaitMs(SKETCH_IMAGE_BYTES, nowMs))
        }
      } else if (dialDueNow) {
        if (canShare(DIAL_IMAGE_BYTES)) ready.push(dial!)
        else bumpWait(this.scheduler.sharedImageWaitMs(DIAL_IMAGE_BYTES, nowMs))
      } else if (sketchDueNow) {
        if (canShare(SKETCH_IMAGE_BYTES)) ready.push(sketch!)
        else bumpWait(this.scheduler.sharedImageWaitMs(SKETCH_IMAGE_BYTES, nowMs))
      }
    } else {
      if (dialDueNow) ready.push(dial!)
      if (sketchDueNow) ready.push(sketch!)
    }
    if (other) return { task: other }
    const first = this.scheduler.pickImageFirst({ dial: dial != null && ready.includes(dial), sketch: sketch != null && ready.includes(sketch) }, nowMs)
    if (first === 'sketch' && sketch) return { task: sketch }
    if (first === 'dial' && dial) return { task: dial }
    return waitMs != null ? { waitMs } : {}
  }

  /** 이미지 1건 전송 — updateImageRawData 는 동시 전송 금지(Even Hub 문서) */
  private async sendImageTask(task: ImageTask): Promise<void> {
    const send = this.bridge.updateImageRawData
    if (!send) return
    this.pendingImages.delete(task.id)
    const clearUrgentFlags = (): void => {
      if (task.urgentSketchKind === 'switch') this.viewSwitchUrgent = false
      if (task.urgentSketchKind === 'urgent') this.urgentSketchPending = false
    }
    if (task.epoch != null && task.epoch !== this.pageEpoch) {
      clearUrgentFlags()
      return
    }
    // v1.0.0(#3) — 이전 여정 작업은 전송하지 않는다
    if (this.flags.unifiedScheduler !== false && task.journeyId != null && task.journeyId !== this.tripEpoch) {
      clearUrgentFlags()
      return
    }
    if (this.pushedImageKeys.get(task.id) === task.key) {
      clearUrgentFlags()
      return
    }
    const startedAt = this.now().getTime()
    try {
      const raw = task.raw()
      if (raw == null) {
        // v1.3.0(continuousSketchV2) — 빈 프레임 미전송: 마지막 정상 프레임도 최소 약도도 없으면 보내지 않는다
        clearUrgentFlags()
        return
      }
      await send.call(this.bridge, new ImageRawDataUpdate({ containerID: task.id, containerName: task.name, imageData: raw as number[] }))
      // 전송 도중 화면이 바뀌었으면 성공 기록을 남기지 않는다(새 화면이 자기 이미지를 다시 보낸다)
      if (task.epoch != null && task.epoch !== this.pageEpoch) return
      const nowMs = this.now().getTime()
      // v1.0.0(#2) — 이미지 1건 전송이 1.5초를 넘으면 BLE 적체로 보고 15초간 긴급 약도를 끈다(5초 간격 폴백)
      if (this.flags.urgentSketch !== false && nowMs - startedAt > BLE_CONGESTION_SEND_MS) {
        this.bleCongestedUntil = nowMs + BLE_CONGESTION_HOLD_MS
      }
      this.pushedImageKeys.set(task.id, task.key)
      this.lastImagePushAt.set(task.id, nowMs)
      this.noteBleSendOk(nowMs)
      // v0.7.0 — 성공한 key 만 applied 로 기록(실패 시 dirty 유지)
      if (task.id === CID.dial) {
        this.scheduler.markDialSent(nowMs, task.urgent === true)
        if (task.urgent === true) this.dialUrgentPending = false
      } else if (task.id === CID.sketch) {
        // v0.9.3 — 긴급 스케치 예산은 전송 성공 시에만 소모하고, 플래그는 그 한 번의 전송으로 해제한다
        // v1.3.2 — 하트비트는 전용 예산('heartbeat')만 쓴다(긴급 토큰버킷 소비 0회)
        const kind =
          task.urgentSketchKind === 'urgent' ? 'urgent' : task.urgentSketchKind === 'heartbeat' ? 'heartbeat' : 'switch'
        this.scheduler.markSketchSent(nowMs, task.urgentSketchKind != null || task.urgentSketch === true, kind)
        if (task.urgentSketchKind === 'switch' || (task.urgentSketchKind == null && task.urgentSketch === true)) this.viewSwitchUrgent = false
        if (task.urgentSketchKind === 'urgent') this.urgentSketchPending = false
        // v1.1.2 (E-70) — 실제로 전송된 약도 프레임에서만 카메라 앵커를 한 단계 진행한다
        //  (억제·보류·지연된 프레임은 여기까지 오지 않으므로 단계를 넘기지 않는다 — 새 타이머·새 BLE 전송 없음)
        if (task.sketchFrame === true && this.flags.routeCameraAnchorV1 !== false) {
          if (this.routeCameraAnchor.onSketchTransmitted()) this.onCameraAnchorStepped()
        }
        // v1.4.1(B5 badgeActualFrameV1) — 실제로 전송된 프레임의 렌더러를 기록하고, 바뀌었으면 배지를 다시 그린다
        if (task.sketchFrame === true && task.rendererKind !== undefined) {
          const prevKind = this.lastSentRendererKind
          const prevEpoch = this.lastSentRendererPageEpoch
          this.lastSentRendererKind = task.rendererKind
          this.lastSentRendererPageEpoch = task.epoch ?? this.pageEpoch
          if (this.v141('badgeActualFrameV1') && (prevKind !== this.lastSentRendererKind || prevEpoch !== this.lastSentRendererPageEpoch)) {
            if (this.view === 'move' && !this.exitPending) {
              this.renderReason = 'imageBadge'
              void this.renderPage()
            }
          }
        }
      }
    } catch (e) {
      /* 이미지 전송 실패 — 텍스트로 계속 동작, 최대 3회 제한 재시도 */
      this.recordError('updateImageRawData', e)
      task.attempts = (task.attempts ?? 0) + 1
      // v1.0.0(#2) — 전송 실패는 적체 신호 — 15초간 긴급 약도를 끈다
      if (this.flags.urgentSketch !== false) this.bleCongestedUntil = this.now().getTime() + BLE_CONGESTION_HOLD_MS
      if (task.attempts < 3 && task.epoch != null && task.epoch === this.pageEpoch) {
        this.pendingImages.set(task.id, task)
        this.scheduleWake(500)
      } else {
        // 재시도 없이 폐기되면 플래그도 해제한다
        clearUrgentFlags()
      }
    }
  }

  /**
   * v1.4.2 — rebuildPageContainer 호출 + 결과 분류. 성공은 `true` 하나뿐(비불리언 반환은 계약 위반 → 실패 집계).
   *  · renderWatchdogV1: Promise.race 타임아웃은 **장애 감지 전용** — rebuildTimeoutCount 증가·복구 상태 중단 표시만 한다.
   *  · 원 Promise 가 끝나기 전에는 이 함수가 반환하지 않으므로 sdkBusy 가 유지되고 중복 rebuild 는 불가능하다.
   */
  private async callRebuildWithWatchdog(page: ReturnType<typeof toSdkPage>): Promise<{ kind: 'ok' | 'false' | 'exception' | 'invalid'; raw?: unknown }> {
    const watchdogOn = this.v142('renderWatchdogV1')
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const op = this.bridge.rebuildPageContainer(new RebuildPageContainer(toPagePayload(page)))
    if (watchdogOn) {
      timer = setTimeout(() => {
        timer = null
        timedOut = true
        this.rh.rebuildTimeoutCount++
        this.sdkOpTimedOut = true
        this.recoveryState = 'suspended'
        this.rh.recoveryState = 'suspended'
        this.publishDiag()
      }, RENDER_WATCHDOG_TIMEOUT_MS)
      ;(timer as unknown as { unref?: () => void }).unref?.()
      this.watchdogTimer = timer
    }
    try {
      const raw: unknown = await op
      if (timedOut) this.sdkOpTimedOut = false
      if (raw === true) return { kind: 'ok', raw }
      if (raw === false) return { kind: 'false', raw }
      return { kind: 'invalid', raw }
    } catch (e) {
      if (timedOut) this.sdkOpTimedOut = false
      return { kind: 'exception', raw: e }
    } finally {
      if (timer) clearTimeout(timer)
      if (this.watchdogTimer === timer) this.watchdogTimer = null
    }
  }

  /**
   * v1.4.2 — 화면 적용 실패 공통 처리(rebuild · textContainerUpgrade).
   *  · rebuildRecoveryV1 ON: lastSpec(diff 기준)만 무효화 · committedScreen 보존 · displayConfidence uncertain ·
   *    전환 실패(list→detail/move 등)면 논리 view 를 표시 화면으로 롤백하고 실패 의도를 pendingIntent 에 보존한다.
   *  · OFF(v1.4.1 롤백): lastSpec·committedScreen 둘 다 폐기.
   *  · 두 경우 모두 유한 재시도(백오프 또는 300ms 고정 + 안전 상한)를 예약한다.
   */
  private onApplyFailed(spec: PageSpec, failureKind: RenderFailureKind): void {
    const rh = this.rh
    const fromKind = this.committedScreen?.kind ?? null
    rh.lastFailedFromKind = fromKind
    rh.lastFailedToKind = spec.kind
    rh.lastRenderFailureKind = failureKind
    if (this.v142('rebuildRecoveryV1')) {
      this.invalidateDiffBase()
      this.markDisplayUncertain()
      this.handleFailedIntentRollback(spec, fromKind)
    } else {
      this.lastSpec = null
      this.committedScreen = null
      this.displayConfidence = 'unavailable'
    }
    this.pushedImageKeys.clear()
    this.pendingImages.clear()
    this.stopLoadingDots()
    this.scheduleRenderRetry()
  }

  /**
   * v1.4.2 — 전환이 실패했을 때만 논리 view 를 기기에 남아 있는 화면(committedScreen.kind)으로 되돌린다.
   *  · 목록→목록·상세→상세 같은 갱신 실패: 논리 상태는 표시 화면과 같다 → 의도 보존 불필요(재시도가 현재 상태를 다시 적용).
   *  · 시작 로딩·안내 화면(message)에서의 실패: 롤백하지 않는다(재시도가 현재 의도를 그대로 재적용).
   *  · 실패한 전환 의도(facilityId 포함)는 pendingIntent 에 보존 — 새 사용자 입력이 오면 폐기된다.
   */
  private handleFailedIntentRollback(spec: PageSpec, fromKind: PageSpec['kind'] | null): void {
    const toKind = spec.kind
    if (fromKind === toKind || fromKind == null) return
    if (fromKind !== 'list' && fromKind !== 'detail' && fromKind !== 'move') return
    const intentFacility = toKind === 'detail' || toKind === 'move' ? this.selectedId : null
    this.pendingIntent = { kind: toKind, facilityId: intentFacility, at: this.now().getTime() }
    this.rollbackLogicalViewTo(fromKind)
  }

  /** v1.4.2 — 논리 view·선택 시설·이동 세션 부수 효과를 마지막 성공 확인 화면 기준으로 되돌린다 */
  private rollbackLogicalViewTo(fromKind: 'list' | 'detail' | 'move'): void {
    const prev = this.lastGoodIntent
    if (this.view === 'move' && fromKind !== 'move') {
      // 이동 화면 진입·전환 실패 — 위치 세션·경로 요청·스냅샷 등 이동 부수 효과 취소
      this.source.stopSession()
      this.switchConfirm = null
      this.urgentSketchPending = false
      this.syncNavigationActivity()
    }
    if (fromKind === 'list' || fromKind === 'detail') {
      if (prev) {
        this.selectedId = prev.selectedId
        this.selectedFacility = prev.selectedFacility
      }
    }
    if (fromKind === 'list') {
      this.navSnapshot = null
      this.engine.resetTrip('straight')
    }
    this.view = fromKind
  }

  /** 한 렌더 요청을 직렬로 적용한다 — 호출 직전마다 화면 세대(pageEpoch)를 확인한다 */
  private async applySpecForEpoch(epoch: number): Promise<boolean> {
    const spec = this.buildSpec()
    const page = toSdkPage(spec)
    if (epoch !== this.renderEpoch) return false
    const rh = this.rh
    rh.lastRenderReason = this.lastRequestReason
    const recoveryOn = this.v142('rebuildRecoveryV1')
    // v0.9.3 — 사용자 조작(탭 보기 전환) 직후의 이번 렌더 1회만 글자 Fast 티어 보류를 우회한다(single-shot)
    // v1.1.0 — 임계 상태(BACKGROUND_RISK·RECOVERING) 글자는 Fast 티어(600ms) 보류를 건너뛰고 바로 보낸다
    // v1.4.2 — 사용자 의도(수동 새로고침·전환 재시도 등)도 즉시 반영한다
    const userAction = this.userActionRender || this.criticalRender || (recoveryOn && this.userIntentPending)
    this.userActionRender = false
    this.criticalRender = false
    if (recoveryOn) this.userIntentPending = false
    if (!this.created) {
      const ok = await this.createStartUpPage(page)
      if (!ok) return false
      rh.startupSuccessCount++
      this.noteBleSendOk()
      this.pushedImageKeys.clear()
      this.commitAppliedScreen(spec)
      this.afterSpecApplied(spec)
      return true
    }
    const prev = this.lastSpec
    const layoutChanged = !prev || this.layoutSignature(prev) !== this.layoutSignature(spec)
    const listChanged = JSON.stringify(prev?.list?.items ?? null) !== JSON.stringify(spec.list?.items ?? null)
    if (layoutChanged || listChanged) {
      if (epoch !== this.renderEpoch) return false
      rh.rebuildAttemptCount++
      const result = await this.callRebuildWithWatchdog(page)
      if (result.kind !== 'ok') {
        // v1.4.2 — 엄격한 반환값 검증(안전 불변조건 · 롤백 플래그 OFF 에서도 유지): true 만 성공, false/예외/비불리언은 실패
        let failureKind: RenderFailureKind
        if (result.kind === 'false') {
          rh.rebuildFalseCount++
          this.recordError('rebuildPageContainer', 'false 반환')
          failureKind = 'false'
        } else if (result.kind === 'invalid') {
          rh.rebuildInvalidReturnCount++
          const desc = result.raw === undefined ? 'undefined' : result.raw === null ? 'null' : typeof result.raw
          this.recordError('rebuildPageContainer', `비불리언 반환(${desc})`)
          failureKind = 'invalid'
        } else {
          rh.rebuildExceptionCount++
          this.recordError('rebuildPageContainer', result.raw)
          failureKind = 'exception'
        }
        this.onApplyFailed(spec, failureKind)
        return false
      }
      rh.rebuildSuccessCount++
      // 기기에 새 레이아웃이 적용됐다 — 그 사이 화면이 또 바뀌었어도 lastSpec 은 실제 기기 상태로 기록한다
      this.noteBleSendOk()
      this.pushedImageKeys.clear()
      this.pendingImages.clear()
      // v0.7.0 — 새 화면 구축 직후 이미지 간격 시계 초기화(첫 다이얼·약도는 바로), 글자 간격은 지금부터
      this.scheduler.resetImageTimers()
      this.dialUrgentPending = false
      this.viewSwitchUrgent = false
      this.userActionRender = false
      this.scheduler.markFastSent(this.now().getTime())
      this.lockFor()
      // v1.4.1(K3 screenCommitV2) — 실제 SDK 적용 성공 = 기기 화면. epoch 가 바뀌었어도 이 화면을 원자적으로 커밋한다
      //  (v1.4.0 은 여기서 epoch 검사로 return → lastSpec 만 새 목록·displayedEntries 는 옛 목록으로 남아 오선택)
      this.commitAppliedScreen(spec)
      this.afterSpecApplied(spec)
      if (epoch !== this.renderEpoch) return false // 새 요청이 dirty 로 이어서 적용한다
      return true
    }
    if (prev) {
      // 같은 레이아웃: 바뀐 텍스트만 textContainerUpgrade — 호출 전마다 화면 세대를 확인한다
      const nowMs = this.now().getTime()
      const changed = spec.texts.filter((tx) => {
        const old = prev.texts.find((o) => o.id === tx.id)
        return old != null && old.content !== tx.content
      })
      // v0.9.3 — 사용자 조작 직후 이번 렌더는 Fast 티어(600ms) 보류를 건너뛰고 바로 보낸다
      if (changed.length > 0 && !userAction && !this.scheduler.fastDue(nowMs)) {
        this.scheduleFastWake(this.scheduler.fastWaitMs(nowMs))
        // v1.4.1(K3) — 빠른 티어 보류: 기기에는 prev 화면이 그대로 남아 있다 → 스냅샷도 prev 로 커밋
        prev.pageEpoch = spec.pageEpoch
        prev.menu = spec.menu
        this.commitAppliedScreen(prev)
        rh.fastDeferredCount++
        this.afterSpecApplied(spec, prev)
        return true
      }
      if (changed.length > 0) this.scheduler.markFastSent(nowMs)
      let sentTexts = 0
      for (const tx of changed) {
        const old = prev.texts.find((o) => o.id === tx.id)
        if (epoch !== this.renderEpoch) {
          // 일부만 바뀐 기기 화면을 신뢰할 수 없다 → 다음 적용을 전체 재구축으로
          if (recoveryOn) {
            this.invalidateDiffBase()
            this.markDisplayUncertain()
          } else {
            this.clearAppliedScreen()
          }
          this.pushedImageKeys.clear()
          return false
        }
        rh.textUpgradeAttemptCount++
        let upgradeKind: 'ok' | 'false' | 'exception' | 'invalid'
        try {
          const upgraded: unknown = await this.bridge.textContainerUpgrade(
            new TextContainerUpgrade({ containerID: tx.id, containerName: tx.name, content: tx.content }),
          )
          // v1.4.2 — 엄격한 반환값 검증(안전 불변조건): true 만 성공
          upgradeKind = upgraded === true ? 'ok' : upgraded === false ? 'false' : 'invalid'
        } catch (e) {
          upgradeKind = 'exception'
          this.recordError('textContainerUpgrade', e)
        }
        if (upgradeKind !== 'ok') {
          let failureKind: RenderFailureKind
          if (upgradeKind === 'false') {
            rh.textUpgradeFalseCount++
            this.recordError('textContainerUpgrade', `${tx.name} false 반환`)
            failureKind = 'textFalse'
          } else if (upgradeKind === 'invalid') {
            rh.textUpgradeInvalidReturnCount++
            this.recordError('textContainerUpgrade', `${tx.name} 비불리언 반환`)
            failureKind = 'textInvalid'
          } else {
            rh.textUpgradeExceptionCount++
            failureKind = 'textException'
          }
          this.onApplyFailed(spec, failureKind)
          return false
        }
        rh.textUpgradeSuccessCount++
        if (old) old.content = tx.content
        sentTexts++
      }
      // v1.0.0(#9) — BLE 전송 성공 시각 기록(마지막 fix 수신 시각과 분리)
      if (sentTexts > 0) this.noteBleSendOk()
      if (epoch !== this.renderEpoch) {
        // 보낸 텍스트는 기기에 반영됐다(prev.texts 도 이미 갱신) — diff 기준은 유지하고 다음 요청이 이어서 적용
        if (recoveryOn) this.markDisplayUncertain()
        else this.clearAppliedScreen()
        this.pushedImageKeys.clear()
        return false
      }
      // v0.7.0 — 기기에는 prev(보낸 내용 반영)가 실제 상태다. 메뉴 세대만 최신으로 맞춘다
      prev.pageEpoch = spec.pageEpoch
      prev.menu = spec.menu
      this.commitAppliedScreen(prev)
      this.afterSpecApplied(spec, prev)
      return true
    }
    this.commitAppliedScreen(spec)
    this.afterSpecApplied(spec)
    return true
  }

  /** 다이얼 이미지 키(대기열·renderIfDue·적용 기록이 같은 형식을 쓴다) */
  private dialImageKey(w = DIAL_WIDTH, h = DIAL_HEIGHT): string | null {
    if (!this.dialModel) return null
    return `${w}x${h}|${dialModelKey(this.dialModel)}|${this.flags.largeArrow ? 'B' : 'L'}`
  }

  /** 약도 이미지 키(O-1: 스케줄러가 만든 정책 통과 기준값만 들어 있다). v0.9.1 — 방향 보기 카드도 같은 컨테이너를 쓴다 */
  private sketchImageKey(im: { x: number; y: number; w: number; h: number }): string {
    if (this.directionViewActive() && this.dialModel) {
      // v0.9.2(D-07) — 이탈 배너 문구까지 키에 포함한다(이탈 중 방향 카드 = 상단 배너 + 축소 화살표)
      return `${directionCardKey(this.dialModel, im.w, im.h, this.offRouteBannerText())}|${im.x},${im.y},${im.w},${im.h}`
    }
    // v1.2.0 — 적응형 2.5D 모드·렌더러도 키에 넣는다(같은 기준점에서도 모드가 바뀌면 다음 예약 프레임이 새 모드를 그린다)
    const fdFlags = this.flowDepthFlags()
    const fdMode = resolveFlowDepthMode(this.flowDepthMode, fdFlags)
    const fdTok = `|fd:${fdMode}:${flowDepthRendererKind(fdMode, fdFlags)}${fdFlags.verticalWCBeacon === false ? ':g' : ''}${fdFlags.selectiveExtrusion === false ? ':nb' : ''}${fdFlags.flowDepthV2 === false ? ':v133' : ':v2'}${fdFlags.flowDepthTiltV2 === false ? ':t0' : ''}${fdFlags.flowDepthBlockV2 === false ? ':b85' : ''}`
    return `${this.sketchKey}|${im.x},${im.y},${im.w},${im.h}${fdTok}`
  }

  /** v1.4.0 — 준비 상태(INITIALIZING)에서 직전 정상 프레임을 유지할 때의 약도 이미지 키. v1.4.1 — 시설·여정·프레임 세대 범위 지정 */
  private preparingSketchImageKey(im: { x: number; y: number; w: number; h: number }): string {
    const scope = this.v141('sketchSessionScopeV1')
      ? `|scope:${this.tripEpoch}:${this.selectedFacility?.id ?? '-'}:${this.sketchFrameGen}:${this.pageEpoch}`
      : ''
    return `${this.sketchKey}|${im.x},${im.y},${im.w},${im.h}|prep-last${scope}`
  }

  /** Fast 티어 보류 뒤 실행기 깨우기 */
  private scheduleFastWake(ms: number): void {
    if (this.fastTextWakeTimer) return
    const t = setTimeout(() => {
      this.fastTextWakeTimer = null
      if (this.exitPending) return
      this.renderDirty = true
      this.kickDrain()
    }, Math.max(1, ms))
    ;(t as unknown as { unref?: () => void }).unref?.()
    this.fastTextWakeTimer = t
  }

  /** 적용 성공 뒤 — 로딩 점·이미지 대기열·진단 갱신(화면 스냅샷 커밋은 commitAppliedScreen 이 먼저 한다) */
  private afterSpecApplied(spec: PageSpec, appliedSpec?: PageSpec): void {
    // v1.4.1(K3) — 스냅샷 커밋을 쓰지 않는 rollback 경로에서만 옛 displayedEntries 갱신을 유지한다
    if (!this.v141('screenCommitV2') && spec.kind === 'list') this.displayedEntries = spec.listEntries ?? []
    if (spec.kind === 'loading' && this.created) this.startLoadingDots()
    else this.stopLoadingDots()
    if (spec.images && spec.images.length > 0) this.queuePageImages(spec)
    const loc = this.location
    if (loc) this.lastRenderedLoc = { lat: loc.latitude, lon: loc.longitude, heading: this.currentHeading() }
    this.diag.renderCount++
    this.diag.view = this.view
    // v1.4.2(diagCountersV1) — Fast 티어 보류 경로는 기기에 prev 가 남아 있다 → 표시 요약은 committedScreen(실제 표시) 기준
    const summarySpec = this.diagCountersOn() && this.committedScreen ? this.committedScreen.spec : appliedSpec ?? spec
    this.diag.glassesSummary = summarizeSpec(summarySpec)
    // v1.4.2(listStabilityV1) — 목록이 실제로 적용된 시각·억제 해제(자동 갱신 최소 간격 기준)
    if (spec.kind === 'list') {
      this.listLastAutoRefreshAt = this.now().getTime()
      this.listSuppressSince = 0
      this.listForceRefresh = false
    }
    this.rh.displayConfidence = this.displayConfidence
    this.rh.recoveryState = this.recoveryState
    this.publishDiag()
  }

  /** 이번 페이지의 이미지 컨테이너별로 최신 렌더 1건을 대기열에 넣는다(이미 같으면 생략) */
  private queuePageImages(spec: PageSpec): void {
    const epoch = this.pageEpoch
    // v1.0.0(#3) — 이번 페이지의 이미지 작업에 여정 ID 를 실는다(여정이 바뀌면 늦은 작업은 버림)
    const journeyId = this.tripEpoch
    // v1.0.0(#2) — 스케치 긴급 종류: 탭 전환('switch') 이 우선, 그 외에는 긴급 약도('urgent')
    const urgentKind: 'switch' | 'urgent' | undefined = this.viewSwitchUrgent
      ? 'switch'
      : this.urgentSketchPending && this.flags.urgentSketch !== false
        ? 'urgent'
        : undefined
    for (const im of spec.images ?? []) {
      if (im.name === 'dial' && this.dialModel) {
        const model: DialModel = { ...this.dialModel }
        const key = this.dialImageKey(im.w, im.h) ?? `${im.w}x${im.h}|${dialModelKey(model)}|${this.flags.largeArrow ? 'B' : 'L'}`
        this.queueImage({ id: im.id, name: im.name, key, raw: () => dialRawBytes(model, im.w, im.h), epoch, urgent: this.dialUrgentPending, journeyId })
      } else if (im.name === 'sketch' && this.sketch) {
        const key = this.sketchImageKey(im)
        if (this.directionViewActive() && this.dialModel) {
          // v0.9.1 — 경로 보행 중 `방향 보기`: 같은 288×144 컨테이너에 큰 방향 화살표+다음 회전 거리 카드
          // v0.9.2 — 이탈 중이면 카드 상단 배너를 포함해 그린다(D-07)
          const dial: DialModel = { ...this.dialModel }
          const banner = this.offRouteBannerText()
          this.queueImage({
            id: im.id, name: im.name, key, raw: () => directionCardRawBytes(dial, im.w, im.h, banner), epoch,
            urgentSketch: urgentKind != null, urgentSketchKind: urgentKind, journeyId,
          })
        } else if (this.flowDepthMapPreparing()) {
          // v1.4.0(flowDepthInitialReadyV2) — 도로 대기 중(INITIALIZING): dots 빈 프레임을 보내지 않는다.
          //  직전 정상 프레임이 있으면 유지하고, 없으면 전송을 보류한다(본문에 `지도 준비 중…`, 다이얼·글자는 그대로 즉시 출력).
          // v1.4.1(B4) — 재사용은 여정 ID·목적지 ID·프레임 세대가 모두 일치할 때만(크기만 확인하는 방식을 폐기)
          const sizeKey = `${im.w}x${im.h}`
          const hasLast = this.sketchFrameCacheReusable(sizeKey)
          if (hasLast) {
            const last = this.lastValidSketchRaw!
            this.queueImage({
              id: im.id, name: im.name, key: this.preparingSketchImageKey(im),
              raw: () => last, epoch, journeyId,
            })
          }
        } else {
          const model = this.sketch
          // v1.2.0 — 적응형 2.5D: 대기 시점의 모드·플래그를 캡처한다
          const fdMode = this.flowDepthEffectiveMode()
          const fdFlags = this.flowDepthFlags()
          // v1.4.1(B5) — 이 프레임을 실제로 그릴 렌더러를 기록한다(전송 성공 뒤 모드 배지 근거)
          const rendererKind = effectiveFlowDepthRendererKind(model, fdMode, fdFlags)
          this.queueImage({
            id: im.id, name: im.name, key,
            // v1.3.0(continuousSketchV2) — 빈 프레임 미전송·마지막 정상 프레임 유지·지도 일시 지연 표시
            raw: () => this.nextSketchRaw(model, im.w, im.h, fdMode, fdFlags), epoch,
            urgentSketch: urgentKind != null, urgentSketchKind: urgentKind, journeyId,
            // v1.1.2 (E-70) — 실제 경로 약도 프레임만 전송 성공 뒤 카메라 앵커 단계를 진행한다
            sketchFrame: true,
            rendererKind,
          })
        }
      } else if (im.name === 'loadingArt') {
        // v0.5.3 — 로딩 1안 핀 아트(96×110 4-bit, 5,280B) — 한 번만 보내면 되므로 크기 키로 중복 전송을 건넌다
        const key = `loadingArt|${im.w}x${im.h}`
        this.queueImage({ id: im.id, name: im.name, key, raw: () => loadingArtRawBytes(im.w, im.h), epoch, journeyId })
      }
    }
  }

  /** v1.3.0(stableZoomV2) — 수동 `전체 경로 보기` 켜기/끄기(600m+ 허용 · 명시 조작). 경로 모드에서만 의미가 있다 */
  setRouteOverview(on: boolean): void {
    if (this.flags.stableZoomV2 === false) return
    const next = on === true
    if (this.routeOverview === next) return
    this.routeOverview = next
    if (this.view === 'move' && this.routeActive() && this.navSnapshot) {
      this.updateSketchForSnapshot(this.navSnapshot)
      void this.renderPage()
    }
  }

  /**
   * v1.3.0(continuousSketchV2 · P0-5) — 약도 프레임 바이트를 만들면서 빈 프레임(전부 0)을 절대 정상 프레임처럼 내보내지 않는다.
   *  · 예외·빈 프레임 → renderFailureCount++ · blankFramePreventedCount++ · 마지막 정상 프레임 유지(+ 지도 일시 지연 표시)
   *  · 마지막 정상 프레임이 없으면 최소 약도(점 약도 + 나춘반)로 대체한다. 그것도 빈 프레임이면 null(미전송).
   *  · 정상 전송분은 lastValidSketchRaw 로 보관한다.
   */
  private nextSketchRaw(
    model: SketchModel,
    w: number,
    h: number,
    mode: FlowDepthMode,
    flags: FlowDepthFlagSubset,
  ): number[] | null {
    const nowMs = this.now().getTime()
    let frame: FlowDepthFrame | null = null
    let failed = false
    let reason: string | null = null
    try {
      frame = renderFlowDepthFrame(model, mode, flags, w, h)
    } catch (e) {
      failed = true
      reason = e instanceof Error ? e.message : 'exception'
    }
    if (frame && (frame.blank === true || isBlankPixels(frame.px) || !pixelsLookValid(frame.px, w, h))) {
      failed = true
      reason = frame.reason ?? 'blank'
    }
    if (!failed && frame && frame.fallback) {
      // 원출력 폴백(비유한·예외에서 회수된 경우) — 전송은 하되 렌더 실패로 센다
      this.diag.renderFailureCount = (this.diag.renderFailureCount ?? 0) + 1
      this.diag.lastRenderFailReason = frame.reason ?? 'fallback'
    }
    const degraded = failed || !frame || frame.fallback === true
    if (degraded) {
      const fr: FlowDepthFrame | null = frame
      if (!(fr && fr.fallback === true && !failed)) {
        this.diag.renderFailureCount = (this.diag.renderFailureCount ?? 0) + 1
      }
      this.diag.lastRenderFailReason = reason ?? fr?.reason ?? 'fallback'
      const blank = failed || !fr || fr.blank === true || isBlankPixels(fr.px)
      // v1.3.0 — 빈 프레임(또는 예외로 빈 프레임이 될 뻔한 프레임)을 마지막 정상 프레임·최소 약도로 막은 횟수
      this.diag.blankFramePreventedCount = (this.diag.blankFramePreventedCount ?? 0) + 1
      if (this.flags.continuousSketchV2 !== false) {
        const sizeKey = `${w}x${h}`
        const hasLast = this.sketchFrameCacheReusable(sizeKey)
        if (blank || hasLast) {
          // 빈 프레임 또는 예외 폴백 — 마지막 정상 프레임이 있으면 그것을 유지한다
          if (hasLast) {
            if (this.mapDelayedSince === 0) this.mapDelayedSince = nowMs
            this.diag.mapDelayed = true
            return this.lastValidSketchRaw
          }
        }
        if (!blank && fr) {
          // 예외에서 최소 약도로 회수된 프레임(마지막 정상 프레임 없음) — 그대로 보낸다
          if (this.mapDelayedSince === 0) this.mapDelayedSince = nowMs
          this.diag.mapDelayed = true
          return Array.from(fr.packed)
        }
        const minimal = renderMinimalFrame(w, h, reason ?? 'blank')
        if (!minimal.blank && !isBlankPixels(minimal.px)) {
          if (this.mapDelayedSince === 0) this.mapDelayedSince = nowMs
          this.diag.mapDelayed = true
          return Array.from(minimal.packed)
        }
        // 마지막 정상 프레임도 최소 약도도 없으면 빈 프레임을 보내지 않는다
        return null
      }
      if (!blank && fr) return Array.from(fr.packed)
      return null
    }
    const packed = Array.from(frame!.packed)
    this.lastValidSketchRaw = packed
    this.lastValidSketchSize = `${w}x${h}`
    // v1.4.1(B4) — 완성 이미지 캐시 스코프(여정 ID · 목적지 ID · 화면 세대 · 프레임 세대)
    this.lastValidSketchMeta = {
      tripEpoch: this.tripEpoch,
      facilityId: this.selectedFacility?.id ?? null,
      pageEpoch: this.pageEpoch,
      frameGen: this.sketchFrameGen,
      sizeKey: `${w}x${h}`,
    }
    if (this.mapDelayedSince !== 0) {
      this.mapDelayedSince = 0
      this.diag.mapDelayed = false
    }
    this.diag.lastSuccessfulSketchAt = nowMs
    return packed
  }

  private queueImage(task: ImageTask): void {
    if (!this.bridge.updateImageRawData) return
    if (this.pushedImageKeys.get(task.id) === task.key) {
      this.pendingImages.delete(task.id)
      if (task.urgentSketch === true) this.viewSwitchUrgent = false
      return
    }
    // 컨테이너당 최신 1개만 대기 — 전송은 단일 실행기(drainSdkQueue)가 맡는다
    this.pendingImages.set(task.id, task)
  }
}
