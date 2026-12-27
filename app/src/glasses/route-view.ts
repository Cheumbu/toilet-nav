/**
 * 도보 경로 모드 화면 문구(순수 모델) — v0.4.0.
 *
 * 안경 8컨테이너 레이아웃은 v0.3.0 그대로 두고 텍스트·다이얼 의미만 모드별로 바꾼다:
 *  - 다이얼: 다음 회전 방향 화살표 + 다음 회전까지 거리 (도착 ≤20m 경로 기준이면 ◆)
 *  - dirWord(tc4): `50m 후 우회전` · `곧 우회전` · `직진 120m` · `도착 · 주변 확인`
 *  - dirState(tc3): 2줄 — `경로 탐색` 배지 + `경로 추적` / `경로 이탈 · 재탐색` / `재탐색 중…`
 *  - dirBasis(tc2): `진행 방향` / `북쪽 기준`
 *  - bodyInfo(tc2): `남은 320m · 약 5분` + 축약 출처(`ORS · OSM 도보경로` / `TMAP 보행자`)
 *  - hintMove(tc1, y=252): `탭: 재탐색` (요청 중 `경로 요청 중` · 도착 `도착 · 더블탭: 상세` — v0.5.1 제스처 계약)
 */
import { ROUTE_FALLBACK_SWITCH_MS } from '../config.ts'
import { formatDistance } from '../core/geo.ts'
import { approachInstruction, arriveText, arriveWord, maneuverArrowDeg } from '../core/routing/maneuver.ts'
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

export interface RouteMoveTexts {
  dirWord: string
  dirState: string
  dirBasis: string
  bodyInfo: string
  dial: DialModel
  arrived: boolean
  offRoute: boolean
  statusLine: string
}

export function buildRouteMoveTexts(args: {
  lang: string
  state: TrackerState
  headingFresh: boolean
  provider: ProviderId
  status: RouteMoveStatus
}): RouteMoveTexts {
  const l = glassesLanguage(args.lang)
  const st = args.state
  const arrived = st.arrived
  const word = arrived ? arriveWord(l) : approachInstruction(st.nextManeuver, st.distanceToNextStepM, l)
  const statusLine =
    args.status === 'requesting'
      ? t(l, 'routeRequesting')
      : args.status === 'rerouting'
        ? t(l, 'routeRerouting')
        : st.offRoute
          ? t(l, 'routeOffRoute')
          : t(l, 'routeTracking')
  const remainingLine = arrived
    ? arriveText(l)
    : t(l, 'routeRemaining', { dist: formatDistance(st.remainingM), min: etaMinutes(st.etaSec) })
  const attribution = t(l, attributionKey(args.provider))
  const dial: DialModel = arrived
    ? { mode: 'target', arrowDeg: 0, distanceText: '' }
    : {
        mode: 'arrow',
        arrowDeg: maneuverArrowDeg(st.nextManeuver),
        distanceText: formatDistance(Math.max(0, st.distanceToNextStepM), {}),
      }
  return {
    dirWord: fitLinePx(word, ROUTE_DIR_WIDTH_PX),
    dirState: `${fitLinePx(t(l, 'routeBadge'), ROUTE_DIR_WIDTH_PX)}\n${fitLinePx(statusLine, ROUTE_DIR_WIDTH_PX)}`,
    dirBasis: fitLinePx(args.headingFresh ? t(l, 'basisHeading') : t(l, 'basisNorth'), ROUTE_DIR_WIDTH_PX),
    bodyInfo: `${fitLinePx(remainingLine, ROUTE_TEXT_PX)}\n${fitLinePx(attribution, ROUTE_TEXT_PX)}`,
    dial,
    arrived,
    offRoute: st.offRoute,
    statusLine,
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
