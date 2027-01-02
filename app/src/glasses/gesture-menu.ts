/**
 * 공공 화장실 내비 — 화면별 OS 컨텍스트 메뉴(menuObject) 선언 (v0.5.1 · Interaction Contract v1).
 *
 * 슬롯 규칙: 1 = 뒤로/복귀 → 2~3 = 핵심 보조/전환 → 마지막 = 새로고침/재시도.
 *  · 화면(상태)마다 1~5개, 동사형 라벨, 종료 항목은 넣지 않는다(시스템 `Close 공공 화장실 내비` 슬롯 담당).
 *  · itemID 는 화면 안에서 1..N 순번(표시 순서). 선택 시 현재 화면의 메뉴와 다시 대조해 실행한다.
 *  · 라벨은 ko/en/ja 사전에서 가져오며 32 UTF-8바이트 이하(테스트로 검증).
 */
import type { MessageKey } from '../i18n/index.ts'

export type ToiletMenuAction =
  | 'refresh' // 새로고침 (로딩·목록·이동)
  | 'expand' // 5km 확장 검색
  | 'retry' // 다시 시도 (안내·오류) · 재시도 (폴백)
  | 'toList' // 목록으로 (상세)
  | 'toDetail' // 상세로 (이동)
  | 'back' // v0.9.1 — 뒤로 (이동: 한 단계 뒤로 = 상세 화면, 경로 유지)
  | 'detail' // v0.9.1 — 상세 (이동: 시설 상세 화면)
  | 'startMove' // 이동 시작 (상세)
  | 'walkRoute' // 도보 경로 시작 (상세 — 이동 후 바로 도보 경로 요청)
  | 'startRoute' // 경로 탐색 (이동 직선·키 있음)
  | 'reroute' // 경로 재탐색 (이동 경로 탐색)
  | 'refreshDirect' // 직선 재탐색 (이동 직선 — 직선 방향·약도 재계산)
  | 'toDirect' // 직선으로 전환 (이동 경로 탐색)
  | 'keepDirect' // 직선 유지 (경로 실패 폴백 — 안내만 닫고 직선 유지)
  | 'cancelRoute' // 요청 취소 (이동 경로 요청 중)
  | 'keyHelp' // 키 설정 안내 (이동 직선·키 없음)
  | 'switchCloser' // v1.0.0(#14) — 더 가까운 화장실로 전환(확인 후 · API 0)
  | 'confirmArrival' // v1.0.0(#12) — 도착 확인(사용자 확인으로 도착 확정)
  | 'exit' // v1.4.1(K4 gesturePolicyV3) — 앱 종료(루트 화면 명시 메뉴 → OS 종료 확인)

export type ToiletMenuState =
  | { kind: 'loading'; exitItem?: boolean }
  | { kind: 'message'; expanded: boolean; exitItem?: boolean }
  | { kind: 'list'; expanded: boolean; exitItem?: boolean }
  | { kind: 'detail' }
  | { kind: 'move-straight'; hasKey: boolean; closer?: boolean; near?: boolean }
  | { kind: 'move-fallback' }
  | { kind: 'move-requesting' }
  | { kind: 'move-route'; arrived: boolean; closer?: boolean; near?: boolean }

export interface ToiletMenuItem {
  /** 화면 안 표시 순번 = itemID (1..N) */
  id: number
  action: ToiletMenuAction
  labelKey: MessageKey
}

type DraftItem = { action: ToiletMenuAction; labelKey: MessageKey }

/** 현재 화면(상태)에서 실행 가능한 OS 컨텍스트 메뉴 항목(표시 순서) */
export function contextMenuFor(state: ToiletMenuState): ToiletMenuItem[] {
  let items: DraftItem[]
  switch (state.kind) {
    case 'loading':
      items = [{ action: 'refresh', labelKey: 'menuRefresh' }]
      // v1.4.1(K4) — gesturePolicyV3: 루트 더블탭 종료 확인 대신 명시 메뉴 `앱 종료`
      if (state.exitItem) items.push({ action: 'exit', labelKey: 'menuExit' })
      break
    case 'message':
      items = [{ action: 'retry', labelKey: 'menuRetry' }]
      if (!state.expanded) items.push({ action: 'expand', labelKey: 'menuExpand' })
      if (state.exitItem) items.push({ action: 'exit', labelKey: 'menuExit' })
      break
    case 'list':
      items = [{ action: 'refresh', labelKey: 'menuRefresh' }]
      if (!state.expanded) items.push({ action: 'expand', labelKey: 'menuExpand' })
      if (state.exitItem) items.push({ action: 'exit', labelKey: 'menuExit' })
      break
    case 'detail':
      items = [
        { action: 'toList', labelKey: 'menuToList' },
        { action: 'startMove', labelKey: 'menuStartMove' },
        { action: 'walkRoute', labelKey: 'menuWalkRoute' },
      ]
      break
    case 'move-requesting':
      items = [{ action: 'cancelRoute', labelKey: 'menuCancelRoute' }]
      break
    case 'move-route':
      // v0.9.2(D-09·D-08) — 경로 보행 중 메뉴 4항목: 뒤로 → 경로 재탐색 → 직선으로 전환 → 위치 새로고침.
      //  v1.0.0 — 가까운 화장실 후보가 있으면 `더 가까운 화장실`(확인 후 전환), 근처(30m)면 `도착 확인`을 앞에 둔다.
      items = state.arrived
        ? [{ action: 'toDirect', labelKey: 'menuToDirect' }]
        : [
            { action: 'back', labelKey: 'menuBack' },
            { action: 'reroute', labelKey: 'menuReroute' },
            ...(state.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
            ...(state.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
            { action: 'toDirect', labelKey: 'menuToDirect' },
            { action: 'refresh', labelKey: 'menuRefreshLocation' },
          ]
      break
    case 'move-fallback':
      items = [
        { action: 'retry', labelKey: 'menuRetryAgain' },
        { action: 'keepDirect', labelKey: 'menuKeepDirect' },
      ]
      break
    case 'move-straight':
      items = state.hasKey
        ? [
            { action: 'back', labelKey: 'menuBack' },
            { action: 'startRoute', labelKey: 'menuStartRoute' },
            ...(state.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
            ...(state.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
            { action: 'refreshDirect', labelKey: 'menuRefreshDirect' },
          ]
        : [
            { action: 'back', labelKey: 'menuBack' },
            ...(state.near ? [{ action: 'confirmArrival' as const, labelKey: 'menuArriveConfirm' as const }] : []),
            ...(state.closer ? [{ action: 'switchCloser' as const, labelKey: 'menuSwitchCloser' as const }] : []),
            { action: 'refreshDirect', labelKey: 'menuRefreshDirect' },
            { action: 'keyHelp', labelKey: 'menuKeyHelp' },
          ]
      break
  }
  return items.map((it, i) => ({ id: i + 1, ...it }))
}

/** menuObject 에 실을 이름(번역 완료) — id(1..N) · name */
export function menuPayload(items: ReadonlyArray<ToiletMenuItem>, tFn: (key: MessageKey) => string): Array<{ id: number; name: string }> {
  return items.map((m) => ({ id: m.id, name: tFn(m.labelKey) }))
}
