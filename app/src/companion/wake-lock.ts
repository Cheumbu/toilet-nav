/**
 * v1.1.0 P0-2 wakeLockV1 — Screen Wake Lock 관리자.
 *
 *  - `navigator.wakeLock?.request('screen')` 를 **기능 탐지**한 뒤에만 요청한다.
 *  - 미지원 → state `unsupported`(요청 0회) · 거부(NotAllowedError 등) → `denied` · 그 밖 오류 → `error`.
 *    **절대 던지지 않고, 성공한 척하지 않는다** — 실패하면 호스트(폰 화면)는 포켓 모드 안내만 폴백한다.
 *  - 활성 안내 시작 / 화면 복귀(visible) 때 획득, 안내 종료 때 `release()` 로 정리한다.
 *  - 시스템이 화면이 가려질 때 자동 해제하면 sentinel `release` 이벤트로 state `released` 가 된다 → 복귀 때 다시 획득.
 *  - Wake Lock 은 **화면 자동 꺼짐 방지**일 뿐 — 물리적 화면 OFF 상태의 무중단 안내를 보장하지 않는다(WebView 한계).
 */

export type WakeLockState = 'idle' | 'held' | 'released' | 'unsupported' | 'denied' | 'error'

export interface WakeLockSentinelLike {
  released?: boolean
  release(): Promise<void>
  addEventListener?(type: string, listener: () => void): void
  removeEventListener?(type: string, listener: () => void): void
}

export interface WakeLockNavigatorLike {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> }
}

export interface ScreenWakeLockDeps {
  /** 테스트용 환경 주입 — 없으면 globalThis.navigator 를 읽는다 */
  env?: WakeLockNavigatorLike | null
  now?: () => number
  onStateChange?: (state: WakeLockState) => void
}

function readNavigatorWakeLock(env?: WakeLockNavigatorLike | null): WakeLockNavigatorLike | null {
  if (env !== undefined) return env
  const g = globalThis as unknown as { navigator?: WakeLockNavigatorLike }
  return g.navigator ?? null
}

export class ScreenWakeLockManager {
  private env: WakeLockNavigatorLike | null | undefined
  private now: () => number
  private onStateChange?: (state: WakeLockState) => void
  private sentinel: WakeLockSentinelLike | null = null
  private _state: WakeLockState = 'idle'
  private _acquireCount = 0
  private _rejections = 0
  private _lastError: string | null = null
  private _acquiredAt = 0
  private _heldAt = 0
  private onRelease = (): void => {
    this.sentinel = null
    if (this._state === 'held') this.setState('released')
  }

  constructor(deps: ScreenWakeLockDeps = {}) {
    this.env = deps.env
    this.now = deps.now ?? (() => Date.now())
    this.onStateChange = deps.onStateChange
  }

  get state(): WakeLockState {
    return this._state
  }

  /** 지금 sentinel 을 쥐고 있는가(시스템이 해제했으면 false) */
  get held(): boolean {
    return this.sentinel != null && this.sentinel.released !== true && this._state === 'held'
  }

  get supported(): boolean {
    const nav = readNavigatorWakeLock(this.env)
    return !!nav && !!nav.wakeLock && typeof nav.wakeLock.request === 'function'
  }

  get lastError(): string | null {
    return this._lastError
  }

  get acquireCount(): number {
    return this._acquireCount
  }

  get rejections(): number {
    return this._rejections
  }

  /** 마지막으로 획득에 성공한 시각(ms) */
  get acquiredAt(): number {
    return this._acquiredAt
  }

  /** 마지막으로 획득 상태가 된 시각(ms) */
  get heldAt(): number {
    return this._heldAt
  }

  private setState(next: WakeLockState): void {
    if (this._state === next) return
    this._state = next
    try {
      this.onStateChange?.(next)
    } catch {
      /* 콜백 오류가 관리를 멈추지 않는다 */
    }
  }

  /**
   * 화면 Wake Lock 획득 시도. 성공하면 true. 미지원·거부·오류는 상태로만 남기고 false(던지지 않는다).
   */
  async acquire(): Promise<boolean> {
    if (this.held) return true
    const nav = readNavigatorWakeLock(this.env)
    if (!nav || !nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      this._lastError = 'unsupported'
      this.setState('unsupported')
      return false
    }
    try {
      const sentinel = await nav.wakeLock.request('screen')
      if (!sentinel || typeof sentinel.release !== 'function') {
        this._lastError = 'invalid-sentinel'
        this.setState('error')
        return false
      }
      // 기다리는 사이 이미 release() 가 불렸으면 쥔 것을 즉시 돌려준다
      this.sentinel = sentinel
      try {
        sentinel.addEventListener?.('release', this.onRelease)
      } catch {
        /* 이벤트 등록 실패는 무시 — held 상태로 계속 */
      }
      this._acquireCount++
      this._acquiredAt = this.now()
      this._heldAt = this.now()
      this._lastError = null
      this.setState('held')
      return true
    } catch (e) {
      this._rejections++
      const name = e && typeof e === 'object' && 'name' in e ? String((e as { name?: unknown }).name ?? '') : ''
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e)
      this._lastError = msg
      // 사용자 제스처·가시성 때문에 거부된 경우(NotAllowedError)와 그 밖 오류를 구분한다
      this.setState(name === 'NotAllowedError' || /not allowed/i.test(msg) ? 'denied' : 'error')
      return false
    }
  }

  /** 화면 복귀 때 다시 획득 — 보유 중이면 그대로 true */
  async reacquire(): Promise<boolean> {
    if (this.held) return true
    return this.acquire()
  }

  /** Wake Lock 해제(안내 종료·화면 이탈). 실패해도 상태를 held 로 두지 않는다 */
  async release(): Promise<void> {
    const sentinel = this.sentinel
    this.sentinel = null
    if (sentinel) {
      try {
        sentinel.removeEventListener?.('release', this.onRelease)
      } catch {
        /* ignore */
      }
      try {
        await sentinel.release()
      } catch {
        /* 이미 해제됐거나 실패 — 어쨌든 쥐고 있지 않다 */
      }
    }
    if (this._state === 'held') this.setState('idle')
  }
}
