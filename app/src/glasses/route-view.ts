/**
 * 도보 경로 모드 화면 문구(순수 모델) — v0.4.0.
 *
 * 안경 8컨테이너 레이아웃은 v0.3.0 그대로 두고 텍스트·다이얼 의미만 모드별로 바꾼다:
 *  - 다이얼: 다음 회전 방향 화살표 + 다음 회전까지 거리 (도착 ≤20m 경로 기준이면 ◆)
 *  - dirWord(tc4): 1줄 방향 어휘 — `우회전` · `Sharp right` · `右折` · `직진` · `도착 · 주변 확인` (v0.5.4 2줄 분리)
 *  - dirDist(tc3): 2줄 거리 구문 — `50m 후` · `In 50m` · `50m先` · `곧` · `Soon` · `まもなく` (v0.5.4)
 *  - dirState(tc3): 2줄 — `경로 탐색` 배지 + `경로 추적` / `경로 이탈 · 재탐색` / `재탐색 중…`
 *  - dirBasis(tc2): `진행 방향` / `북쪽 기준`
 *  - bodyInfo(tc2): `남은 320m · 약 5분` + 축약 출처(`ORS · OSM 도보경로` / `TMAP 보행자`) (+ 3줄째 재탐색 거절·안내 notice)
 *  - hintMove(tc1, y=252): `탭: 재탐색` (요청 중 `경로 요청 중` · 도착 `도착 · 더블탭: 상세` — v0.5.1 제스처 계약)
 *  - v0.5.4 — 경로 이탈 상태에서는 회전 지시를 정상처럼 보여 주지 않는다(dirWord=`경로 이탈`, 다이얼 거리 숫자 숨김).
 */
import { ROUTE_FALLBACK_SWITCH_MS } from '../config.ts'
import { formatDistance } from '../core/geo.ts'
import { approachParts, arriveText, arriveWord, maneuverArrowDeg, type ApproachPhase } from '../core/routing/maneuver.ts'
import type { TrackerState } from '../core/routing/tracker.ts'
import type { ProviderId } from '../core/routing/types.ts'
import { glassesLanguage, t, type MessageKey } from '../i18n/index.ts'
import type { DialModel } from './dial.ts'
import { fitLinePx } from './metrics.ts'

export const ROUTE_DIR_WIDTH_PX = 156
export const ROUTE_TEXT_PX = 572

export type RouteFallbackKind =
  | 'no_key'
  | 'offline'
  | 'timeout'
  | 'rate_limited'
  | 'forbidden'
  | 'unauthorized'
  | 'network_error'
  | 'bad_response'
  | 'daily_cap'
  | 'manual_limit'
  | 'off_route'
  | 'busy'
  | 'cooldown'
  | 'cancelled'
  /** v0.5.0 — 해외 위치에서 TMAP 선택(한국 전용): 요청 없이 직선 폴백 + 안내 */
  | 'tmap_abroad'

const FALLBACK_KEYS: Record<string, MessageKey> = {
  no_key: 'routeFbNoKey',
  offline: 'routeFbOffline',
  timeout: 'routeFbTimeout',
  rate_limited: 'routeFbRateLimited',
  forbidden: 'routeFbForbidden',
  unauthorized: 'routeFbUnauthorized',
  network_error: 'routeFbNetwork',
  bad_response: 'routeFbBadResponse',
  daily_cap: 'routeFbDailyCap',
  manual_limit: 'routeFbManualLimit',
  off_route: 'routeOffRoute',
  tmap_abroad: 'routeFbTmapAbroad',
}

export function fallbackMessageKey(kind: string): MessageKey {
  return FALLBACK_KEYS[kind] ?? 'routeFbNetwork'
}

export function attributionKey(provider: ProviderId): MessageKey {
  return provider === 'tmap' ? 'routeAttributionTmap' : 'routeAttributionOrs'
}

export function etaMinutes(etaSec: number): number {
  if (!Number.isFinite(etaSec) || etaSec <= 0) return 1
  return Math.max(1, Math.round(etaSec / 60))
}

export type RouteMoveStatus = 'active' | 'requesting' | 'rerouting'

/** v0.7.0 — NavigationSnapshot 표시값(다이얼·글자가 같은 값을 공유) */
export interface RouteMoveDisplay {
  /** 표시 남은 거리(m) — 2/5/10m 양자화 값 */
  remainingM?: number
  /** 표시 다음 회전 거리(m) — 10m 단위·최소 10m */
  nextTurnM?: number
  /** `~` 접두 — 정확도 게이트(양 모드 일관) */
  approx?: boolean
  /** 상태 한 줄 덮어쓰기: `위치 보정 중` · `위치 갱신 지연` · `위치 확인 중` · `위치 복구` · `위치 약함` · `잠시 멈춤` */
  statusOverride?: string | null
  /** v0.7.1 F-10 — 행동 단계(`here`=여기서 ○○) — 표시 숫자와 분리 */
  maneuverPhase?: ApproachPhase | null
  /** v1.1.0 — TTC 회전 단계(곧/준비/즉시/평소/불확실). 없으면 v1.0.0 거리 기반 그대로 */
  ttcStage?: 'straight' | 'soon' | 'prepare' | 'now' | 'uncertain' | null
}

export interface RouteMoveTexts {
  dirWord: string
  /** v0.5.4 — 2줄 거리 구문(`50m 후` · `In 50m` · `50m先`). 없으면 빈 문자열 */
  dirDist: string
  dirState: string
  dirBasis: string
  bodyInfo: string
  dial: DialModel
  arrived: boolean
  offRoute: boolean
  statusLine: string
  /** v0.8.1 — 회전 지점 5m 이내(`here`) — 다이얼 거리 숫자 대신 라벨을 `여기서`(5개 국어)로 바꾼다 */
  hereNow: boolean
}

/** v0.5.4 — 재탐색 거절·안내의 종류(기존 경로를 유지한 채 표시) */
export type RouteNoticeKind =
  | 'cooldown'
  | 'manual_limit'
  | 'offline'
  | 'daily_cap'
  | 'network_error'
  | 'no_key'
  | 'tmap_abroad'
  | 'busy'
  | 'off_route'
  | 'no_route'
  /** v1.3.0(rerouteV2) — 제공자 429 호출 한도 — 쿨터 초기화까지 자동 재탐색 중단 */
  | 'rate_limited'

const ROUTE_NOTICE_KEYS: Record<RouteNoticeKind, MessageKey> = {
  cooldown: 'routeNoticeCooldown',
  manual_limit: 'routeNoticeManualLimit',
  offline: 'routeNoticeOffline',
  daily_cap: 'routeNoticeDailyCap',
  network_error: 'routeNoticeNetwork',
  no_key: 'routeNoticeNoKey',
  tmap_abroad: 'routeNoticeTmapAbroad',
  busy: 'routeNoticeBusy',
  off_route: 'routeNoticeOffRoute',
  no_route: 'routeNoticeNoRoute',
  rate_limited: 'routeNoticeRateLimited',
}

/** 재탐색 거절·안내 문구(572px 본문용) — cooldown 은 남은 초를 채운다 */
export function routeNoticeText(lang: string, kind: RouteNoticeKind, secs?: number): string {
  const l = glassesLanguage(lang)
  const key = ROUTE_NOTICE_KEYS[kind]
  if (kind === 'cooldown') {
    const sec = Math.max(1, Math.ceil(Number.isFinite(secs ?? NaN) ? (secs as number) : 1))
    return fitLinePx(t(l, key, { sec }), ROUTE_TEXT_PX)
  }
  return fitLinePx(t(l, key), ROUTE_TEXT_PX)
}

export function buildRouteMoveTexts(args: {
  lang: string
  state: TrackerState
  headingFresh: boolean
  provider: ProviderId
  status: RouteMoveStatus
  display?: RouteMoveDisplay
  /** v0.7.1 F-06 — en-US 단위 통일: 경로 모드도 imperial(ft/mi) 이면 ft/mi 로 표기 */
  imperial?: boolean
}): RouteMoveTexts {
  const l = glassesLanguage(args.lang)
  const st = args.state
  const disp = args.display
  const imperial = args.imperial === true
  const arrived = st.arrived
  const shownTurn = disp?.nextTurnM != null && Number.isFinite(disp.nextTurnM) ? disp.nextTurnM : st.distanceToNextStepM
  const shownRemain = disp?.remainingM != null && Number.isFinite(disp.remainingM) ? disp.remainingM : st.remainingM
  const approxAcc = disp?.approx ? 50 : 0
  const parts = arrived
    ? { dir: arriveWord(l), dist: '' }
    : approachParts(st.nextManeuver, shownTurn, l, disp?.maneuverPhase ?? 'approach', imperial, disp?.ttcStage === 'uncertain' ? null : (disp?.ttcStage ?? null))
  // v0.5.4 — 경로 이탈 상태에서는 오래된 회전 지시를 정상 경로처럼 표시하지 않는다
  // v0.7.1 F-12 — 이탈 확정 전 의심(신뢰 fix 로 30m 밖 4초 지속)이면 `경로 확인`(자동 재탐색·경로 삭제 없음)
  const offRoute = !arrived && st.offRoute
  const baseLine = st.offRoute
    ? t(l, 'routeOffRoute')
    : disp?.statusOverride
      ? disp.statusOverride
      : st.offRouteSuspect
        ? t(l, 'routeCheck')
        : t(l, 'routeTracking')
  const statusLine =
    args.status === 'requesting'
      ? t(l, 'routeRequesting')
      : args.status === 'rerouting'
        ? t(l, 'routeRerouting')
        : baseLine
  const remainingLine = arrived
    ? arriveText(l)
    : t(l, 'routeRemaining', { dist: formatDistance(shownRemain, { accuracyM: approxAcc, imperial }), min: etaMinutes(st.etaSec) })
  const attribution = t(l, attributionKey(args.provider))
  // v0.8.1 — 회전 지점 5m 이내(`여기서 ○○`) 진입 시 다이얼 숫자(최소 10m)를 비우고 라벨을 `여기서`로
  //  → `10m`↔`여기서 우회전` 모순 제거. 표시 숫자와 행동 단계는 여전히 분리(maneuverPhase 가 결정)
  const hereNow = !arrived && !offRoute && disp?.maneuverPhase === 'here'
  const dial: DialModel = arrived
    ? { mode: 'target', arrowDeg: 0, distanceText: '' }
    : {
        mode: 'arrow',
        arrowDeg: maneuverArrowDeg(st.nextManeuver),
        distanceText: offRoute || hereNow ? '' : formatDistance(Math.max(0, shownTurn), { accuracyM: approxAcc, imperial }),
      }
  return {
    dirWord: fitLinePx(offRoute ? t(l, 'routeOffRouteWord') : parts.dir, ROUTE_DIR_WIDTH_PX),
    dirDist: offRoute ? '' : fitLinePx(parts.dist, ROUTE_DIR_WIDTH_PX),
    dirState: `${fitLinePx(t(l, 'routeBadge'), ROUTE_DIR_WIDTH_PX)}\n${fitLinePx(statusLine, ROUTE_DIR_WIDTH_PX)}`,
    dirBasis: fitLinePx(args.headingFresh ? t(l, 'basisHeading') : t(l, 'basisNorth'), ROUTE_DIR_WIDTH_PX),
    bodyInfo: `${fitLinePx(remainingLine, ROUTE_TEXT_PX)}\n${fitLinePx(attribution, ROUTE_TEXT_PX)}`,
    dial,
    arrived,
    offRoute,
    statusLine,
    hereNow,
  }
}

/** 직선 모드 폴백 상태 dirState 2줄 — 실패 이유 + 잠깐 `직선 방향으로 전환`(6초) → `직선 방향` 배지 */
export function straightFallbackStateLines(lang: string, kind: string, nowMs: number, fallbackAtMs: number): string[] {
  const l = glassesLanguage(lang)
  const msg = t(l, fallbackMessageKey(kind))
  const switching = nowMs - fallbackAtMs < ROUTE_FALLBACK_SWITCH_MS
  const second = switching ? t(l, 'routeFallbackSwitch') : t(l, 'routeStraightBadge')
  return [fitLinePx(msg, ROUTE_DIR_WIDTH_PX), fitLinePx(second, ROUTE_DIR_WIDTH_PX)]
}

/** 첫 도보 경로 요청 중(직선 화면 위) dirState 2줄 */
export function straightRequestingStateLines(lang: string): string[] {
  const l = glassesLanguage(lang)
  return [fitLinePx(t(l, 'routeBadge'), ROUTE_DIR_WIDTH_PX), fitLinePx(t(l, 'routeRequesting'), ROUTE_DIR_WIDTH_PX)]
}

/** 키가 설정된 직선 모드의 dirState 2줄 — `직선 방향` 배지 + 원래 상태(예: `이동 중`) */
export function straightBadgeStateLines(lang: string, status: string): string[] {
  const l = glassesLanguage(lang)
  const statusLines = status
    .split('\n')
    .map((s) => fitLinePx(s, ROUTE_DIR_WIDTH_PX))
    .slice(0, 1)
  return [fitLinePx(t(l, 'routeStraightBadge'), ROUTE_DIR_WIDTH_PX), ...(statusLines.length ? statusLines : [])]
}
