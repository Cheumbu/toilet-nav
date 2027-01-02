/**
 * v1.1.0 P0-1 pocketModeV1 — OLED 올블랙 포켓 모드 + P0-3 hidden 유예 · 복귀 재동기화.
 *
 *  · **정직한 한계**: 물리적으로 화면을 끈 상태의 무중단 안내는 WebView 단독으로 보장할 수 없다.
 *    가능한 것은 ① 화면을 켜 둔 채 OLED 순수 검정(#000000)으로 표시 전력만 줄이는 포켓 모드
 *    ② WV(안드로이드 WebView) Screen Wake Lock(지원 시) ③ 화면이 가려지면 짧은 유예 뒤
 *    `BACKGROUND_RISK` 표시 · 돌아오면 `RECOVERING` 재동기화(센서 재시작 · 새 위치 요청).
 *  · 포켓 모드는 안내가 시작되면 **자동 진입**한다. 주머니 오터치를 막기 위해 터치를 잠그고
 *    **길게(1.2초) 눌러야** 잠금이 풀린다. 잠금이 풀리면 `포켓 모드 끄기` / `다시 잠그기` 버튼이 보인다.
 *  · 문구(5개 국어): `폰 화면을 켜 두세요`(안내 시작·복귀 때 1회) · `화면이 꺼져 안내 지연` ·
 *    `위치 다시 맞추는 중` · `길게 눌러 잠금 해제` · `포켓 모드` · 정직 고지 1줄.
 *  · 이 모듈은 순수 상태 기계(PocketSession)와 DOM 오버레이(createDomPocketOverlay)를 분리한다 —
 *    상태 기계는 DOM 없이 시험한다.
 */
import {
  POCKET_BANNER_MS,
  POCKET_BG_HEX,
  POCKET_BURN_SHIFT_MS,
  POCKET_DIM_TEXT_HEX,
  POCKET_HIDDEN_GRACE_MS,
  POCKET_UNLOCK_HOLD_MS,
} from '../config.ts'
import { glassesLanguage, t, type MessageKey } from '../i18n/index.ts'
import type { ScreenWakeLockManager, WakeLockState } from './wake-lock.ts'

/** 포켓 모드 표시 단계 — off(오버레이 없음) · locked(터치 잠금) · unlocked(길게 눌러 해제됨) */
export type PocketPhase = 'off' | 'locked' | 'unlocked'

/** 안경·상태 쪽으로 보내는 임계 상태 */
export type PocketCriticalStatus = 'BACKGROUND_RISK' | 'RECOVERING'

export interface PocketView {
  /** 오버레이가 보이는가 */
  visible: boolean
  phase: PocketPhase
  /** 터치 잠금 상태 */
  locked: boolean
  /** OLED 순수 검정 배경 */
  bg: string
  /** 읽기 편한 중간 회색 글자색(#8a8a8a — 순백 눈부심 금지, v1.3.3에서 상향) */
  dimText: string
  title: string
  /** 1회성 안내(폰 화면을 켜 두세요 · 화면이 꺼져 안내 지연 · 위치 다시 맞추는 중) */
  banner: string | null
  /** locked: 길게 눌러 잠금 해제 */
  hint: string | null
  exitLabel: string | null
  relockLabel: string | null
  /** v1.1.3(F-01) — 안내 활성 중 수동으로 포켓 모드를 끈 상태 → 다시 켜기 버튼을 보여 준다 */
  reenter: boolean
  /** v1.1.3(F-01) — `포켓 모드 다시 켜기` 문구(5개 국어) — reenter=false 면 null */
  reenterLabel: string | null
  /** 정직 고지 1줄 */
  honestNote: string
  /** Wake Lock 상태 안내(성공/미지원을 있는 그대로) */
  wakeLockText: string | null
  /** 번인 완화용 미세 위치 이동(px): 0 · 2 · -2 */
  shiftPx: number
  /** 화면이 가려진 채 유예를 넘겼다(BACKGROUND_RISK) */
  hiddenRisk: boolean
  /** 복귀 뒤 새 유효 fix 를 기다리는 중(RECOVERING) */
  recovering: boolean
}

export interface PocketSessionDeps {
  now?: () => number
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  wakeLock?: ScreenWakeLockManager | null
  getLang?: () => string
  onRender?: (view: PocketView) => void
  /** 안경·플러그인 쪽 임계 상태 알림(null = 해제) */
  onCriticalStatus?: (status: PocketCriticalStatus | null) => void
  /** 복귀 재동기화 요청(센서 재시작 · 새 위치 요청 · 재구독) */
  onResync?: () => void
  hiddenGraceMs?: number
  unlockHoldMs?: number
  bannerMs?: number
  burnShiftMs?: number
}

export class PocketSession {
  private now: () => number
  private setTimer: (cb: () => void, ms: number) => unknown
  private clearTimer: (handle: unknown) => void
  private wakeLock: ScreenWakeLockManager | null
  private getLang: () => string
  private onRender?: (view: PocketView) => void
  private onCriticalStatus?: (status: PocketCriticalStatus | null) => void
  private onResync?: () => void
  private hiddenGraceMs: number
  private unlockHoldMs: number
  private bannerMs: number
  private burnShiftMs: number

  private _navigating = false
  private _phase: PocketPhase = 'off'
  private _hidden = false
  private _hiddenRisk = false
  private _recovering = false
  private _bannerKey: MessageKey | null = null
  private _bannerUntil = 0
  private _shiftIndex = 0
  private _lastWakeState: WakeLockState = 'idle'

  private graceTimer: unknown = null
  private unlockTimer: unknown = null
  private bannerTimer: unknown = null
  private shiftTimer: unknown = null

  constructor(deps: PocketSessionDeps = {}) {
    this.now = deps.now ?? (() => Date.now())
    this.setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
    this.wakeLock = deps.wakeLock ?? null
    this.getLang = deps.getLang ?? (() => 'ko')
    this.onRender = deps.onRender
    this.onCriticalStatus = deps.onCriticalStatus
    this.onResync = deps.onResync
    this.hiddenGraceMs = deps.hiddenGraceMs ?? POCKET_HIDDEN_GRACE_MS
    this.unlockHoldMs = deps.unlockHoldMs ?? POCKET_UNLOCK_HOLD_MS
    this.bannerMs = deps.bannerMs ?? POCKET_BANNER_MS
    this.burnShiftMs = deps.burnShiftMs ?? POCKET_BURN_SHIFT_MS
  }

  get phase(): PocketPhase {
    return this._phase
  }

  get navigating(): boolean {
    return this._navigating
  }

  get hiddenRisk(): boolean {
    return this._hiddenRisk
  }

  get recovering(): boolean {
    return this._recovering
  }

  get bannerKey(): MessageKey | null {
    return this._bannerKey
  }

  /** 지금 안내가 활성(포켓 모드가 의미 있는 상태)인가 */
  get active(): boolean {
    return this._navigating
  }

  private lang(): string {
    return glassesLanguage(this.getLang())
  }

  private clearHandle(h: unknown): null {
    if (h != null) {
      try {
        this.clearTimer(h)
      } catch {
        /* ignore */
      }
    }
    return null
  }

  private clearBanner(): void {
    this.bannerTimer = this.clearHandle(this.bannerTimer)
    this._bannerKey = null
  }

  private showBanner(key: MessageKey, nowMs: number): void {
    this.bannerTimer = this.clearHandle(this.bannerTimer)
    this._bannerKey = key
    this._bannerUntil = nowMs + this.bannerMs
    this.bannerTimer = this.setTimer(() => {
      this.bannerTimer = null
      this._bannerKey = null
      this.emit()
    }, Math.max(1, this.bannerMs))
  }

  private stopShift(): void {
    this.shiftTimer = this.clearHandle(this.shiftTimer)
  }

  private startShift(): void {
    if (this.shiftTimer != null || !(this.burnShiftMs > 0)) return
    this.shiftTimer = this.setTimer(() => {
      this.shiftTimer = null
      if (!this._navigating) return
      this._shiftIndex = (this._shiftIndex + 1) % 3
      this.emit()
      this.startShift()
    }, Math.max(1, this.burnShiftMs))
  }

  private syncWakeState(): void {
    const s = this.wakeLock?.state ?? 'idle'
    if (s !== this._lastWakeState) {
      this._lastWakeState = s
      this.emit()
    }
  }

  /** 현재 표시 모델(순수 계산 + 국어 문구) */
  view(): PocketView {
    const l = this.lang()
    const visible = this._navigating && this._phase !== 'off'
    let banner: string | null = null
    if (visible && this._bannerKey) {
      const now = this.now()
      if (now < this._bannerUntil) banner = t(l, this._bannerKey)
    }
    const wakeState = this.wakeLock?.state ?? null
    let wakeLockText: string | null = null
    if (this._navigating && wakeState) {
      if (wakeState === 'held') wakeLockText = t(l, 'pocketWakeLockOn')
      else if (wakeState === 'unsupported' || wakeState === 'denied' || wakeState === 'error') wakeLockText = t(l, 'pocketWakeLockUnsupported')
    }
    const shiftPx = this._shiftIndex === 0 ? 0 : this._shiftIndex === 1 ? 2 : -2
    return {
      visible,
      phase: this._phase,
      locked: this._phase === 'locked',
      bg: POCKET_BG_HEX,
      dimText: POCKET_DIM_TEXT_HEX,
      title: t(l, 'pocketMode'),
      banner,
      hint: this._phase === 'locked' ? t(l, 'pocketHoldToUnlock') : null,
      exitLabel: this._phase === 'unlocked' ? t(l, 'pocketExit') : null,
      relockLabel: this._phase === 'unlocked' ? t(l, 'pocketRelock') : null,
      reenter: this._navigating && this._phase === 'off',
      reenterLabel: this._navigating && this._phase === 'off' ? t(l, 'pocketReenter') : null,
      honestNote: t(l, 'pocketHonestNote'),
      wakeLockText,
      shiftPx,
      hiddenRisk: this._hiddenRisk,
      recovering: this._recovering,
    }
  }

  private emit(): void {
    try {
      this.onRender?.(this.view())
    } catch {
      /* UI 갱신 실패가 상태 기계를 멈추지 않는다 */
    }
  }

  private critical(status: PocketCriticalStatus | null): void {
    try {
      this.onCriticalStatus?.(status)
    } catch {
      /* ignore */
    }
  }

  /**
   * 안내 시작 — 포켓 모드 자동 진입(터치 잠금) · Wake Lock 획득 · `폰 화면을 켜 두세요` 1회 안내.
   * 이미 안내 중이면 아무것도 하지 않는다(멱등).
   */
  startNavigation(nowMs: number = this.now()): void {
    if (this._navigating) return
    this._navigating = true
    this._phase = 'locked'
    this._hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    this._hiddenRisk = false
    this._recovering = false
    this._shiftIndex = 0
    this.critical(null)
    if (this.wakeLock) void this.wakeLock.acquire().then(() => this.syncWakeState()).catch(() => undefined)
    this.showBanner('pocketKeepScreenOn', nowMs)
    this.startShift()
    this.emit()
  }

  /** 안내 종료 — 오버레이 닫기 · Wake Lock 해제 · 타이머 정리 */
  stopNavigation(): void {
    this._navigating = false
    this._phase = 'off'
    this._hidden = false
    this._hiddenRisk = false
    this._recovering = false
    this.graceTimer = this.clearHandle(this.graceTimer)
    this.unlockTimer = this.clearHandle(this.unlockTimer)
    this.clearBanner()
    this.stopShift()
    this.critical(null)
    if (this.wakeLock) void this.wakeLock.release().then(() => this.syncWakeState()).catch(() => undefined)
    this.emit()
  }

  /** 수동으로 포켓 모드 끄기(안내는 계속 — 화면을 보겠다는 선택). Wake Lock 은 안내 종료까지 유지 */
  exitManual(): void {
    if (!this._navigating) return
    this._phase = 'off'
    this.unlockTimer = this.clearHandle(this.unlockTimer)
    this.emit()
  }

  /** 수동으로 포켓 모드 다시 켜기(터치 잠금 상태로) */
  reenter(): void {
    if (!this._navigating) return
    this._phase = 'locked'
    this.unlockTimer = this.clearHandle(this.unlockTimer)
    if (this.wakeLock) void this.wakeLock.reacquire().then(() => this.syncWakeState()).catch(() => undefined)
    this.emit()
  }

  /** 길게 누르기 해제가 끝나 잠금을 푼다(버튼 노출) */
  unlock(): void {
    this.unlockTimer = this.clearHandle(this.unlockTimer)
    if (!this._navigating || this._phase !== 'locked') return
    this._phase = 'unlocked'
    this.emit()
  }

  /** 다시 잠그기 */
  relock(): void {
    this.unlockTimer = this.clearHandle(this.unlockTimer)
    if (!this._navigating || this._phase !== 'unlocked') return
    this._phase = 'locked'
    this.emit()
  }

  /** 포인터 누름 — 잠금 상태에서만 길게 누르기(1.2초) 타이머 시작 */
  pointerDown(nowMs: number = this.now()): void {
    if (!this._navigating || this._phase !== 'locked') return
    if (this.unlockTimer != null) return
    const startedAt = nowMs
    this.unlockTimer = this.setTimer(() => {
      this.unlockTimer = null
      if (!this._navigating || this._phase !== 'locked') return
      // 타이머가 늦게 돌았는지 확인 — 길게 누르기 시간이 지나야 해제
      if (this.now() - startedAt < this.unlockHoldMs) return
      this.unlock()
    }, Math.max(1, this.unlockHoldMs))
  }

  /** 포인터 뗌/취소/이동 — 길게 누르기 취소 */
  pointerUp(): void {
    this.unlockTimer = this.clearHandle(this.unlockTimer)
  }

  /**
   * 화면 숨김(hidden) — 활성 안내 중이면 즉시 센서를 없애지 않고 hiddenGraceMs(1.5초) 유예를 둔다.
   * 유예가 지나도 여전히 hidden 이면 BACKGROUND_RISK(화면이 꺼져 안내 지연) 를 올린다.
   * 비활성이면 아무것도 하지 않는다(호출부가 기존처럼 즉시 정리).
   */
  handleHidden(nowMs: number = this.now()): void {
    this._hidden = true
    if (!this._navigating) return
    if (this.graceTimer != null) return
    this.graceTimer = this.setTimer(() => {
      this.graceTimer = null
      if (!this._navigating || !this._hidden) return
      this._hiddenRisk = true
      this._recovering = false
      this.critical('BACKGROUND_RISK')
      this._bannerKey = 'pocketScreenOffDelay'
      this._bannerUntil = Number.POSITIVE_INFINITY
      this.emit()
    }, Math.max(1, this.hiddenGraceMs))
  }

  /**
   * 화면 복귀(visible) — 유예 중이었으면 유예만 취소(센서 유지). 유예를 넘겨 BACKGROUND_RISK 가 됐다면
   * RECOVERING 으로 들어가 Wake Lock 재획득 · 센서 재시작 · 새 위치 요청(onResync) 을 요청하고
   * `위치 다시 맞추는 중` 을 새 유효 fix 가 올 때까지(noteFreshFix) 표시한다.
   * @returns 복귀 재동기화가 시작됐는가
   */
  handleVisible(nowMs: number = this.now()): boolean {
    const wasHidden = this._hidden
    this._hidden = false
    this.graceTimer = this.clearHandle(this.graceTimer)
    if (!this._navigating) return false
    // 화면 복귀 시 Wake Lock 재획득(시스템이 해제했을 수 있다)
    if (wasHidden && this.wakeLock) void this.wakeLock.reacquire().then(() => this.syncWakeState()).catch(() => undefined)
    if (!this._hiddenRisk) {
      if (wasHidden) this.emit()
      return false
    }
    this._hiddenRisk = false
    this._recovering = true
    this.critical('RECOVERING')
    this.showBanner('pocketResyncing', nowMs)
    try {
      this.onResync?.()
    } catch {
      /* ignore */
    }
    this.emit()
    return true
  }

  /** 복귀 뒤 새 유효 위치 fix 가 도착했다 — RECOVERING 해제 + `폰 화면을 켜 두세요` 1회 안내 */
  noteFreshFix(nowMs: number = this.now()): void {
    if (!this._recovering) return
    this._recovering = false
    this.critical(null)
    this.showBanner('pocketKeepScreenOn', nowMs)
    this.emit()
  }

  /** 테스트·진단용: 남아 있는 타이머가 있는가 */
  hasPendingTimers(): boolean {
    return this.graceTimer != null || this.unlockTimer != null || this.bannerTimer != null || this.shiftTimer != null
  }
}

// --------------------------------------------------------------------------- DOM 오버레이 (실제 폰 WebView)

export interface PocketOverlayHandlers {
  onPointerDown: () => void
  onPointerUp: () => void
  onExit: () => void
  onRelock: () => void
  /** v1.1.3(F-01) — 안내 중 수동 종료 뒤 `포켓 모드 다시 켜기` 버튼 → PocketSession.reenter() */
  onReenter: () => void
}

export interface PocketOverlayPort {
  render(view: PocketView): void
  destroy(): void
}

export const POCKET_OVERLAY_ID = 'tn-pocket-overlay'
/**
 * v1.3.3 — 포켓 모드 배경 #000000 은 그대로 두고 글씨·버튼만 읽기 편한 회색으로 밝힌 값.
 *  · 상태·안내 글자: POCKET_DIM_TEXT_HEX('#8a8a8a' · 명암비 약 6:1)
 *  · 상단/복귀 안내(banner): '#c0c0c0' (약 11.5:1) · 버튼 글자 '#b8b8b8' (약 10.6:1) · 버튼 테두리 '#666666' (약 3.7:1)
 */
export const POCKET_BANNER_TEXT_HEX = '#c0c0c0'
export const POCKET_BUTTON_BORDER_HEX = '#666666'
export const POCKET_BUTTON_TEXT_HEX = '#b8b8b8'
/** v1.1.3(F-01) — 수동 종료 중에만 보이는 다시 켜기 바(고정 하단 · 버튼 최소 44px) */
export const POCKET_REENTER_BAR_ID = 'tn-pocket-reenter-bar'
/** v1.1.3(F-01) — 다시 켜기 버튼 최소 높이(px) */
export const POCKET_REENTER_BTN_MIN_HEIGHT_PX = 48

/**
 * 폰 WebView 위에 덮는 OLED 순수 검정 오버레이.
 *  - position:fixed · 전체 화면 · 배경 #000000(유지) · 글자 #8a8a8a(상태) · 배너 #c0c0c0 · 버튼 테두리 #666666·글자 #b8b8b8 (v1.3.3 — 순백 눈부심 없이 읽기 편한 회색).
 *  - 잠금 상태에서는 길게 누르기(1200ms) 로만 해제 — pointerdown/up/cancel/leave 로 타이머를 관리한다.
 *  - 잠금 해제 시에만 `포켓 모드 끄기` / `다시 잠그기` 버튼을 보여 준다.
 */
export function createDomPocketOverlay(doc: Document, handlers: PocketOverlayHandlers): PocketOverlayPort {
  let root: HTMLElement | null = null
  let content: HTMLElement | null = null
  let titleEl: HTMLElement | null = null
  let bannerEl: HTMLElement | null = null
  let hintEl: HTMLElement | null = null
  let noteEl: HTMLElement | null = null
  let wakeEl: HTMLElement | null = null
  let actionsEl: HTMLElement | null = null
  let exitBtn: HTMLButtonElement | null = null
  let relockBtn: HTMLButtonElement | null = null
  let reenterBar: HTMLElement | null = null
  let reenterBtn: HTMLButtonElement | null = null

  const ensure = (): void => {
    if (root) return
    const el = doc.createElement('div')
    el.id = POCKET_OVERLAY_ID
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-modal', 'true')
    el.style.cssText = [
      'position:fixed', 'inset:0', 'width:100%', 'height:100%',
      'background:' + POCKET_BG_HEX, 'z-index:2147483000',
      'display:none', 'align-items:center', 'justify-content:center',
      'touch-action:none', '-webkit-user-select:none', 'user-select:none',
      'overflow:hidden',
    ].join(';')

    content = doc.createElement('div')
    content.style.cssText = [
      'display:flex', 'flex-direction:column', 'align-items:center', 'justify-content:center',
      'gap:14px', 'padding:24px', 'text-align:center', 'transition:transform 0.6s ease',
      'font-family:system-ui,-apple-system,"Noto Sans KR",sans-serif',
    ].join(';')

    titleEl = doc.createElement('div')
    titleEl.style.cssText = `font-size:14px;letter-spacing:0.08em;color:${POCKET_DIM_TEXT_HEX}`
    bannerEl = doc.createElement('div')
    bannerEl.style.cssText = `font-size:16px;font-weight:600;color:${POCKET_BANNER_TEXT_HEX};min-height:22px`
    hintEl = doc.createElement('div')
    hintEl.style.cssText = `font-size:12px;color:${POCKET_DIM_TEXT_HEX};min-height:16px`
    noteEl = doc.createElement('div')
    noteEl.style.cssText = `font-size:11px;line-height:1.5;max-width:320px;color:${POCKET_DIM_TEXT_HEX}`
    wakeEl = doc.createElement('div')
    wakeEl.style.cssText = `font-size:11px;color:${POCKET_DIM_TEXT_HEX};min-height:14px`

    actionsEl = doc.createElement('div')
    actionsEl.style.cssText = 'display:none;flex-direction:column;gap:10px;margin-top:8px'
    const mkBtn = (): HTMLButtonElement => {
      const b = doc.createElement('button')
      b.type = 'button'
      b.style.cssText = [
        'min-height:44px', 'min-width:200px', 'padding:10px 16px', 'border-radius:10px',
        'background:#000', `border:1px solid ${POCKET_BUTTON_BORDER_HEX}`, `color:${POCKET_BUTTON_TEXT_HEX}`, 'font-size:14px',
      ].join(';')
      return b
    }
    exitBtn = mkBtn()
    relockBtn = mkBtn()
    exitBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      handlers.onExit()
    })
    relockBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      handlers.onRelock()
    })
    actionsEl.append(exitBtn, relockBtn)
    content.append(titleEl, bannerEl, hintEl, wakeEl, actionsEl, noteEl)
    el.appendChild(content)

    // 터치 잠금 — 누르는 동안만 길게 누르기 타이머가 돈다
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      handlers.onPointerDown()
    })
    const up = (): void => handlers.onPointerUp()
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('pointerleave', up)
    el.addEventListener('contextmenu', (e) => e.preventDefault())

    const host = doc.body ?? doc.documentElement
    host.appendChild(el)
    root = el

    // v1.1.3(F-01) — 안내 활성 중 수동 종료(exitManual)일 때만 보이는 고정 하단 바.
    //  전체 화면 검정 오버레이(root)와 분리되어 있어 폰의 일반 화면(설정·지도)을 가리지 않는다.
    reenterBar = doc.createElement('div')
    reenterBar.id = POCKET_REENTER_BAR_ID
    reenterBar.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0',
      'z-index:2147482999', 'display:none',
      'justify-content:center', 'align-items:center',
      'padding:10px 14px calc(10px + env(safe-area-inset-bottom, 0px))',
      'background:#141618', 'border-top:1px solid #64707f',
      'box-sizing:border-box',
    ].join(';')
    reenterBtn = doc.createElement('button')
    reenterBtn.type = 'button'
    reenterBtn.id = 'tn-pocket-reenter-btn'
    reenterBtn.setAttribute('aria-label', 'pocket reenter')
    reenterBtn.style.cssText = [
      `min-height:${POCKET_REENTER_BTN_MIN_HEIGHT_PX}px`,
      'width:100%', 'max-width:420px', 'padding:12px 16px',
      'border-radius:12px', 'border:1px solid #93c5fd',
      'background:#37424f', 'color:#f2f4f7',
      'font-size:15px', 'font-weight:700',
      'font-family:system-ui,-apple-system,"Noto Sans KR",sans-serif',
    ].join(';')
    reenterBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      handlers.onReenter()
    })
    reenterBar.appendChild(reenterBtn)
    host.appendChild(reenterBar)
  }

  return {
    render(view: PocketView): void {
      ensure()
      if (!root || !content) return
      const showReenter = view.reenter === true
      root.style.display = view.visible ? 'flex' : 'none'
      if (reenterBar && reenterBtn) {
        reenterBar.style.display = showReenter ? 'flex' : 'none'
        reenterBtn.textContent = view.reenterLabel ?? ''
      }
      if (!view.visible) return
      root.style.background = view.bg
      content.style.transform = `translate(${view.shiftPx}px, 0)`
      if (titleEl) titleEl.textContent = view.title
      if (bannerEl) {
        bannerEl.textContent = view.banner ?? ''
        bannerEl.style.display = view.banner ? '' : 'none'
      }
      if (hintEl) {
        hintEl.textContent = view.hint ?? ''
        hintEl.style.display = view.hint ? '' : 'none'
      }
      if (wakeEl) {
        wakeEl.textContent = view.wakeLockText ?? ''
        wakeEl.style.display = view.wakeLockText ? '' : 'none'
      }
      if (noteEl) noteEl.textContent = view.honestNote
      if (actionsEl && exitBtn && relockBtn) {
        const show = view.phase === 'unlocked'
        actionsEl.style.display = show ? 'flex' : 'none'
        exitBtn.textContent = view.exitLabel ?? ''
        relockBtn.textContent = view.relockLabel ?? ''
      }
    },
    destroy(): void {
      if (root && root.parentNode) root.parentNode.removeChild(root)
      if (reenterBar && reenterBar.parentNode) reenterBar.parentNode.removeChild(reenterBar)
      root = null
      content = null
      reenterBar = null
      reenterBtn = null
    },
  }
}
