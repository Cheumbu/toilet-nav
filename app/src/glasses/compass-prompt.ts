/**
 * v1.0.0(#6 compassPrompt) — 첫 이동 시작 시 1회만 보여 주는 나침반 opt-in 안내 카드 규칙.
 *
 *  - **Android `deviceorientationabsolute` 지원 기기에서만** 보여 준다(iOS·미지원·데스크톱은 조용히 건너뜀).
 *  - 동의하면 그때 켠다(`compassEnabled` 기본 OFF 유지 · 자동 켜기 없음). 거절해도 다시 묻지 않는다(1회).
 *  - 보여 줬다는 사실(1비트)만 저장한다 — 센서값·오프셋은 저장하지 않는다.
 */
import { COMPASS_PROMPT_STORAGE_KEY } from '../config.ts'

export interface CompassSupportEnv {
  DeviceOrientationEvent?: unknown
  ondeviceorientationabsolute?: unknown
  isSecureContext?: boolean
}

/**
 * Android Chrome 계열만 `ondeviceorientationabsolute` 속성을 노출한다.
 * iOS Safari 는 `DeviceOrientationEvent.requestPermission` 이 있고 절대 방향 이벤트가 없다 → 지원 아님.
 */
export function isAbsoluteCompassSupported(env: CompassSupportEnv | null | undefined): boolean {
  if (!env) return false
  const hasCtor = typeof env.DeviceOrientationEvent === 'function' || (typeof env.DeviceOrientationEvent === 'object' && env.DeviceOrientationEvent != null)
  if (!hasCtor) return false
  const doe = env.DeviceOrientationEvent as { requestPermission?: unknown } | null
  if (doe && typeof doe.requestPermission === 'function') return false
  return 'ondeviceorientationabsolute' in env
}

export interface CompassPromptInput {
  /** 롤백 플래그 `compassPrompt` */
  flagOn: boolean
  /** 이 기기가 Android 절대 방향 이벤트를 지원하는가 */
  supported: boolean
  /** 이미 나침반을 켰는가(opt-in 토글) */
  compassEnabled: boolean
  /** 이미 한 번 보여 줬는가 */
  alreadyShown: boolean
}

/** 안내 카드를 지금 보여 줘야 하는가 — 1회만 */
export function shouldShowCompassPrompt(inp: CompassPromptInput): boolean {
  return inp.flagOn === true && inp.supported === true && inp.compassEnabled === false && inp.alreadyShown === false
}

export { COMPASS_PROMPT_STORAGE_KEY }
