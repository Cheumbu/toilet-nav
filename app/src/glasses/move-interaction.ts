/**
 * v0.9.1 — 이동 화면 입력 모델(MoveInteractionModel) — 힌트·배너·메뉴·탭을 **한 모델에서 파생**한다.
 *
 * 4인 회의 REPORT.md §5-3 '입력 계약 통합' 그대로:
 *  - 직선 모드(아직 경로 없음): 탭 = 경로 탐색 시작(키 없으면 키 안내) · 더블탭 = 뒤로.
 *  - 경로 보행 중: **탭 = 방향 보기 ↔ 지도 보기(보기 전환) 고정**. 이탈 배너 유무로 탭 의미가 바뀌지 않는다
 *    → 오발·의도치 않은 (유료) 도보 경로 API 재탐색을 원천 차단한다.
  *  - 재탐색은 OS 컨텍스트 메뉴(`menuObject`, 탭 후 길게)에서만 — 순서: 뒤로 → 경로 재탐색 → 직선으로 전환 → 위치 새로고침(v0.9.2).
 *  - 배너 문구도 이 모델의 bannerKey 에서 나온다: `경로 이탈 45m · 메뉴에서 재탐색`(5개 국어).
 *  - 서로 다른 렌더 티어(5초 약도·배너)에서 문구와 동작이 따로 바뀌지 않도록 pageEpoch·interactionEpoch 를 함께 싣는다.
 */
import type { MessageKey } from '../i18n/index.ts'

export type MoveInteractionMode =
  | 'straight-no-key'
  | 'straight-key'
  | 'straight-requesting'
  | 'straight-fallback'
  | 'route'
  | 'route-rerouting'
  | 'route-arrived'

export type MoveTapAction = 'keyHelp' | 'startRoute' | 'toggleView' | 'retry' | 'none'
export type MoveViewMode = 'map' | 'direction'

export type MoveMenuAction =
  | 'back'
  | 'detail'
  | 'reroute'
  | 'refresh'
  | 'toDirect'
  | 'startRoute'
  | 'refreshDirect'
  | 'keyHelp'
  | 'cancelRoute'
  | 'retry'
  | 'keepDirect'
  | 'switchCloser'
  | 'confirmArrival'

export interface MoveMenuEntry {
  action: MoveMenuAction
  labelKey: MessageKey
}

export interface MoveInteractionInput {
  pageEpoch: number
  interactionEpoch: number
  routeActive: boolean
  routeStatus: 'idle' | 'requesting' | 'active' | 'fallback'
  arrived: boolean
  offRoute: boolean
  autoLimitReached: boolean
  routingAvailable: boolean
  viewMode: MoveViewMode
  fallbackKind?: string | null
  /** v1.0.0(#14) — 캐시에 더 가까운 화장실 후보가 있음(메뉴에 `더 가까운 화장실` 노출) */
  closer?: boolean
  /** v1.0.0(#12) — 도착 근처(30m 이내: near·entrance·checking — 메뉴에 `도착 확인` 노출) */
  near?: boolean
}

export interface MoveInteractionModel {
  pageEpoch: number
  interactionEpoch: number
  mode: MoveInteractionMode
  tapAction: MoveTapAction
  doubleTapAction: 'back'
  hintKey: MessageKey
  bannerKey: 'routeBanner' | 'routeBannerLimit' | null
  viewMode: MoveViewMode
  menuActions: MoveMenuEntry[]
  /** 단일 탭으로는 절대 재탐색을 호출하지 않는다 — 재탐색은 OS 컨텍스트 메뉴에서만 */
  rerouteViaMenuOnly: true
}

/** 경로 보행 중(도착 전) OS 컨텍스트 메뉴 — v0.9.2(D-09·D-08): 뒤로 → 경로 재탐색 → 직선으로 전환 → 위치 새로고침 */
export const ROUTE_MENU_ENTRIES: ReadonlyArray<MoveMenuEntry> = [
  { action: 'back', labelKey: 'menuBack' },
  { action: 'reroute', labelKey: 'menuReroute' },
  { action: 'toDirect', labelKey: 'menuToDirect' },
  { action: 'refresh', labelKey: 'menuRefreshLocation' },
]

/**
 * 이동 화면 입력 모델을 만든다(순수 함수).
 *  · routeActive 이면: requesting(재탐색 중) / arrived / route(보행 중) 순으로 판정.
 *  · 아니면 직선 모드: requesting / fallback / 키 유무.
 */
export function resolveMoveInteraction(input: MoveInteractionInput): MoveInteractionModel {
  const base = {
    pageEpoch: input.pageEpoch,
    doubleTapAction: 'back' as const,
    rerouteViaMenuOnly: true as const,
  }
  const viewMode: MoveViewMode = input.viewMode === 'direction' ? 'direction' : 'map'
  const bannerKey: MoveInteractionModel['bannerKey'] =
    input.routeActive && input.offRoute ? (input.autoLimitReached ? 'routeBannerLimit' : 'routeBanner') : null

  if (input.routeActive) {
    if (input.routeStatus === 'requesting') {
      return {
        ...base,
        interactionEpoch: input.interactionEpoch,
        mode: 'route-rerouting',
        tapAction: 'none',
        hintKey: 'hintMoveRerouting',
        bannerKey,
        viewMode,
        menuActions: [{ action: 'cancelRoute', labelKey: 'menuCancelRoute' }],
      }
    }
    if (input.arrived) {
      return {
        ...base,
        interactionEpoch: input.interactionEpoch,
        mode: 'route-arrived',
        tapAction: 'none',
        hintKey: 'hintMoveArrived',
        bannerKey: null,
        viewMode,
        menuActions: [{ action: 'toDirect', labelKey: 'menuToDirect' }],
      }
    }
    return {
      ...base,
      interactionEpoch: input.interactionEpoch,
      mode: 'route',
      tapAction: 'toggleView',
      hintKey: viewMode === 'direction' ? 'hintMoveRouteDirection' : 'hintMoveRoute',
      bannerKey,
      viewMode,
      menuActions: [
        ...ROUTE_MENU_ENTRIES.slice(0, 2).map((e) => ({ ...e })),
        ...(input.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
        ...(input.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
        ...ROUTE_MENU_ENTRIES.slice(2).map((e) => ({ ...e })),
      ],
    }
  }

  if (input.routeStatus === 'requesting') {
    return {
      ...base,
      interactionEpoch: input.interactionEpoch,
      mode: 'straight-requesting',
      tapAction: 'none',
      hintKey: 'hintMoveRequesting',
      bannerKey: null,
      viewMode,
      menuActions: [{ action: 'cancelRoute', labelKey: 'menuCancelRoute' }],
    }
  }

  if (input.routeStatus === 'fallback') {
    const abroad = input.fallbackKind === 'tmap_abroad'
    const tapAction: MoveTapAction = abroad ? 'none' : input.routingAvailable ? 'retry' : 'keyHelp'
    const hintKey: MessageKey = abroad ? 'routeTmapAbroadHint' : input.routingAvailable ? 'hintMoveRetry' : 'hintMove'
    return {
      ...base,
      interactionEpoch: input.interactionEpoch,
      mode: 'straight-fallback',
      tapAction,
      hintKey,
      bannerKey: null,
      viewMode,
      menuActions: [
        { action: 'retry', labelKey: 'menuRetryAgain' },
        { action: 'keepDirect', labelKey: 'menuKeepDirect' },
      ],
    }
  }

  // 직선(경로 없음)
  return {
    ...base,
    interactionEpoch: input.interactionEpoch,
    mode: input.routingAvailable ? 'straight-key' : 'straight-no-key',
    tapAction: input.routingAvailable ? 'startRoute' : 'keyHelp',
    hintKey: input.routingAvailable ? 'hintMoveRouteStart' : 'hintMove',
    bannerKey: null,
    viewMode,
    menuActions: input.routingAvailable
      ? [
          { action: 'back', labelKey: 'menuBack' },
          { action: 'startRoute', labelKey: 'menuStartRoute' },
          ...(input.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
          ...(input.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
          { action: 'refreshDirect', labelKey: 'menuRefreshDirect' },
        ]
      : [
          { action: 'back', labelKey: 'menuBack' },
          ...(input.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
          ...(input.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
          { action: 'refreshDirect', labelKey: 'menuRefreshDirect' },
          { action: 'keyHelp', labelKey: 'menuKeyHelp' },
        ],
  }
}
