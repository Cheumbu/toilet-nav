/**
 * G2 제스처 계약 v1 (Interaction Contract v1) — 공공 화장실 내비 공통 이벤트 해석 (v0.5.1)
 *
 * 1. 탭(CLICK 0) = 그 화면의 핵심 정방향 행동 1개. 절대 뒤로·종료에 쓰지 않는다.
 * 2. 더블탭(DOUBLE_CLICK 3) = 한 단계 뒤로. 루트 화면에서만 shutDownPageContainer(1) 종료 확인.
 * 3. 탭 후 길게(OS 컨텍스트 메뉴 menuObject) = 모든 보조 액션. 공통 슬롯: 1=뒤로/복귀 → 2~3=핵심 보조/전환 → 마지막=새로고침.
 *    · 모든 rebuild payload에 menuObject를 강제로 포함한다(생략하면 OS 메뉴가 사라진다).
 *    · itemName은 32 UTF-8바이트 이하, itemID는 0이 아닌 유일한 uint32, 항목 1~10개, 종료 항목 추가 금지.
 * 4. 단독 롱프레스(9·10)는 핵심 기능에 쓰지 않는다 — 기록만.
 * 5. FOREGROUND_EXIT(5)를 종료·초기화로 쓰지 않는다(오버레이 닫힘).
 *    종료 대화상자: 4=대화상자 등장 · 5="아니오"(취소) · 7="예"(종료). exitPending으로 중복을 막고 4·5·7은 멱등 처리.
 */

export const GESTURE_CONTRACT_VERSION = 'v1' as const

/** 루트 화면 더블탭 → 시스템 종료 확인 대화상자 모드(공식: 루트는 1 필수, 0 금지) */
export const EXIT_CONFIRM_MODE = 1 as const

/** OS 컨텍스트 메뉴 규격 한도 */
export const MENU_CONTRACT = {
  maxItems: 10,
  minItems: 1,
  maxItemNameUtf8Bytes: 32,
} as const

export type GestureKind =
  | 'tap' // 0 — 단일 탭
  | 'scroll' // 1·2 — 스크롤 경계(OS 네이티브)
  | 'double' // 3 — 더블탭
  | 'exit_dialog' // 4 — 종료 대화상자 등장(오버레이)
  | 'exit_cancel' // 5 — 종료 대화상자 "아니오" / 메뉴 오버레이 닫힘
  | 'abnormal_exit' // 6
  | 'exit_confirm' // 7 — 시스템 종료 "예"
  | 'imu' // 8
  | 'long_press_start' // 9 — 기록만
  | 'long_press_release' // 10 — 기록만
  | 'other'

/** OsEventTypeList 숫자 → 제스처 종류(공식 enum: 0 CLICK, 3 DOUBLE_CLICK, 4 FOREGROUND_ENTER, 5 FOREGROUND_EXIT, 6 ABNORMAL_EXIT, 7 SYSTEM_EXIT) */
export function gestureKindOf(type: number): GestureKind {
  switch (type) {
    case 0:
      return 'tap'
    case 1:
    case 2:
      return 'scroll'
    case 3:
      return 'double'
    case 4:
      return 'exit_dialog'
    case 5:
      return 'exit_cancel'
    case 6:
      return 'abnormal_exit'
    case 7:
      return 'exit_confirm'
    case 8:
      return 'imu'
    case 9:
      return 'long_press_start'
    case 10:
      return 'long_press_release'
    default:
      return 'other'
  }
}

/**
 * 이벤트 묶음(listEvent · textEvent · sysEvent)의 eventType을 읽는다.
 * protobuf 0값 생략 = 단일 탭(0). 숫자로 해석할 수 없으면 -1(무시).
 */
export function eventTypeOf(evt: any): number {
  if (!evt || typeof evt !== 'object') return 0
  const raw = evt.eventType
  if (raw === undefined || raw === null) return 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : -1
}

/** 더블탭(3) 여부 — eventType 생략은 단일 탭이므로 false */
export function isDoubleTap(evt: any): boolean {
  return eventTypeOf(evt) === 3
}

/** 종료 대화상자/라이프사이클 이벤트(4·5·6·7) 여부 */
export function isLifecycleEventType(type: number): boolean {
  return type === 4 || type === 5 || type === 6 || type === 7
}

export interface MenuItemLike {
  itemName: string
  itemID: number
}

/** UTF-8 바이트 길이(SDK 비의존) */
export function menuNameBytes(name: string): number {
  return new TextEncoder().encode(String(name)).length
}

/** OS 컨텍스트 메뉴 규격 검사 — 1~10개, 0 아닌 유일한 정수 itemID, 32 UTF-8바이트 이하, 빈 이름 금지 */
export function validateMenuItems(items: ReadonlyArray<MenuItemLike>): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  if (!Array.isArray(items) || items.length < MENU_CONTRACT.minItems) errors.push('menu items missing')
  if (Array.isArray(items) && items.length > MENU_CONTRACT.maxItems) errors.push(`menu items > ${MENU_CONTRACT.maxItems}`)
  const seen = new Set<number>()
  for (const m of items ?? []) {
    if (!m || typeof m.itemName !== 'string' || m.itemName.trim().length === 0) errors.push('empty itemName')
    else if (menuNameBytes(m.itemName) > MENU_CONTRACT.maxItemNameUtf8Bytes) errors.push(`itemName too long: ${m.itemName}`)
    if (!Number.isInteger(m?.itemID) || m.itemID <= 0) errors.push(`invalid itemID: ${m?.itemID}`)
    else if (seen.has(m.itemID)) errors.push(`duplicate itemID: ${m.itemID}`)
    else seen.add(m.itemID)
  }
  return { ok: errors.length === 0, errors }
}
