/**
 * v0.9.4 — 단독 실행 안내(시작 상태 머신) · 절충안(`마지막 위치 기준`) 순수 규칙.
 *
 * G2 에는 GPS·나침반·네트워크가 없고 앱이 폰 Even 앱 위에서 돌아간다 — 안경에서 앱을 단독으로 켜면
 * (폰 앱을 먼저 열지 않으면) 위치가 오지 않는다. v0.9.3 까지는 그 상태를 4초 뒤 곧바로
 * `위치를 찾을 수 없음` 오류 카드로 보여 기능 고장처럼 읽혔다. v0.9.4 는 세 상태를 나눠 안내한다.
 *
 *   locating    `위치 잡는 중…`               정상 대기 — 자동 재시도 중
 *   permission  `위치 권한이 꺼져 있어요`      브리지가 권한 오류를 돌려준 경우(자동 재시도 중단)
 *   phoneFirst  `폰에서 앱을 한 번 열어 주세요`  자동 재시도 시간이 지나도 위치가 없을 때
 *
 * 절충안: 이 세션(메모리)에서 유효한 위치 픽스를 받은 적이 있으면(LAST_FIX_MAX_AGE_MS 이내),
 * 위치가 끊겼을 때 오류 카드 대신 그 마지막 픽스 기준 목록 + `마지막 위치 기준` 배지를 보여 준다.
 * 위치는 메모리에서만 쓴다(디스크·localStorage·IndexedDB 저장 0 — PRIVACY.md).
 */
import type { MessageKey } from '../i18n/index.ts'

export type LocationGuideState = 'none' | 'locating' | 'permission' | 'phoneFirst'
export type LocationGuideCardState = Exclude<LocationGuideState, 'none'>
/** 메시지 카드 다음 행동(둘째 줄) 종류 — buildMessageView 가 cardAction* 키로 옮긴다 */
export type MessageAction = 'retry' | 'expand' | 'location' | 'locating' | 'permission' | 'phoneFirst' | 'compass'

export interface LocationGuideCard {
  /** 카드 제목 키 */
  main: MessageKey
  /** 하단 힌트 줄 키 */
  hint: MessageKey
  /** 카드 둘째 줄(다음 행동) 종류 */
  action: MessageAction
}

/**
 * 안내 카드 3종의 문구 키.
 *  - locating: 오류가 아니라 정상 대기 — 하단 힌트는 로딩 화면과 같은 `더블탭: 종료`(hintLoading)
 *  - permission · phoneFirst: `탭: 다시 시도 · 더블탭: 종료`(locationUnavailableSub — 기존 형식 유지)
 */
export const LOCATION_GUIDE_CARDS: Record<LocationGuideCardState, LocationGuideCard> = {
  locating: { main: 'locationGuideLocating', hint: 'hintLoading', action: 'locating' },
  permission: { main: 'locationGuidePermissionOff', hint: 'locationUnavailableSub', action: 'permission' },
  phoneFirst: { main: 'locationGuidePhoneFirst', hint: 'locationUnavailableSub', action: 'phoneFirst' },
}

/**
 * 브리지 오류가 `위치 권한 거부/꺼짐`을 뜻하는지 판별한다(보수적 — 확실한 단서가 있을 때만 'permission').
 * Even Hub SDK 는 `getAppLocation` 이 실패하면 null 을 돌려주거나(reason 없음) 호스트 오류를 reject 할 수 있고,
 * 오류 코드 표에는 위치 전용 코드가 없다. 그래서 오류 텍스트·코드에 권한 관련 단어가 있을 때만 권한 카드로 보낸다.
 */
const PERMISSION_ERROR_RE =
  /permission|denied|not[\s_-]?authori[sz]ed|location[\s_-]?services?[\s_-]?(are[\s_-]?)?(disabled|off)|location[\s_-]?(is[\s_-]?)?(disabled|off)|gps[\s_-]?(is[\s_-]?)?(disabled|off)|enable[\s_-]?location|access[\s_-]?(fine|coarse)[\s_-]?location|권한|거부/i

export function errorToSearchText(err: unknown): string {
  if (err == null) return ''
  try {
    if (typeof err === 'string') return err
    if (err instanceof Error) {
      const code = (err as { code?: unknown }).code
      return `${err.name} ${err.message}${code != null ? ` ${String(code)}` : ''}`
    }
    if (typeof err === 'object') {
      const o = err as { code?: unknown; message?: unknown; name?: unknown }
      const parts = [o.name, o.message, o.code].filter((v) => v != null).map(String)
      if (parts.length > 0) return parts.join(' ')
      return JSON.stringify(err)
    }
    return String(err)
  } catch {
    return String(err)
  }
}

export function classifyLocationError(err: unknown): 'permission' | null {
  const s = errorToSearchText(err)
  if (!s) return null
  return PERMISSION_ERROR_RE.test(s) ? 'permission' : null
}

/** 마지막 픽스가 절충안 기준으로 아직 쓸 만한가(세션 메모리 · now 기준 LAST_FIX_MAX_AGE_MS 이내) */
export function isLastFixUsable(lastFixAtMs: number, nowMs: number, maxAgeMs: number): boolean {
  if (!Number.isFinite(lastFixAtMs) || lastFixAtMs <= 0) return false
  if (!Number.isFinite(nowMs)) return false
  const age = nowMs - lastFixAtMs
  return age >= 0 && age <= maxAgeMs
}

/** 자동 재시도를 멈출 때인가 — 총 시간(ms) 또는 최대 횟수에 도달 */
export function startRetryExhausted(attempts: number, elapsedMs: number, maxAttempts: number, totalMs: number): boolean {
  return attempts >= maxAttempts || elapsedMs >= totalMs
}

/** 새 픽스가 이만큼(ms) 없으면 위치 끊김으로 본다 */
export function isFixStale(lastFixAtMs: number, nowMs: number, staleMs: number): boolean {
  if (!Number.isFinite(lastFixAtMs) || lastFixAtMs <= 0) return false
  return nowMs - lastFixAtMs >= staleMs
}
