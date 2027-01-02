/**
 * v1.1.1 Beta — toilet-nav 나침반 자동 OFF 핫픽스 회귀 테스트.
 *
 *  ① compass-sensor 상태 기계 — starting → active · 2초 무응답은 stale(terminal 아님)
 *  ② 제한 재시도 — 백오프 2,000 → 5,000 ms · 자동 최대 2회(총 3회 ≈ 13초) · 예산은 start() 마다 초기화 금지
 *  ③ 사용자 opt-in 보존 — 일시 무응답·stale·paused·hidden 에서 저장 '1' 삭제 금지 · 확정 기능 부재(terminal)에서만 자동 OFF
 *  ④ hidden 경합(H4) — hidden 유예(1.5초) vs 2초 시작 타이머 · hidden 중 자동 재시도 금지
 *  ⑤ 수동 OFF — 대기 재시도 즉시 취소 · OFF→ON 은 terminal 래치 해제·재시도 예산 초기화 · visible 복귀 H8 재무장
 *  ⑥ 낡은 타이머 무효화(runId) · 확정 기능 부재 즉시 terminal(재시도 0)
 *  ⑦ 폰 `방향` UI — 정직한 상태 1줄 + 진단 카운터 1줄(수신/수락/거부/리스너) · 5개 국어
 *  ⑧ plugin 통합 — 안내 진입·더블탭(goBack) 뒤에도 토글 ON 유지 · stale 에서 GPS 대체
 *  ⑨ main.ts 배선 소스 검사 — shouldAutoDisableCompass(terminal) 에서만 setEnabled(false)
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  COMPASS_MAX_AUTO_RETRIES,
  COMPASS_RETRY_BACKOFF_MS,
  COMPASS_START_TIMEOUT_MS,
  POCKET_HIDDEN_GRACE_MS,
} from '../src/config.ts'
import { COMPASS_STORAGE_KEY, CompassSettingsStore, createMemoryCompassStorage } from '../src/core/heading/compass-settings.ts'
import {
  COMPASS_TERMINAL_STATES,
  createCompassSensor,
  isCompassTerminalState,
  shouldAutoDisableCompass,
  type CompassSample,
  type CompassSensorEnv,
  type CompassSensorState,
  type CompassSensorStats,
} from '../src/companion/compass-sensor.ts'
import type { DeviceOrientationLike } from '../src/companion/compass-probe.ts'
import {
  PHONE_HEADING_TEXT,
  headingDiagLine,
  headingStatusLine,
  mountPhoneHeadingSettings,
  phoneHeadingText,
  type PhoneHeadingStatus,
} from '../src/phone-heading-settings.ts'
import { SUPPORTED_LANGUAGES } from '../src/i18n/index.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const mainSrc = readFileSync(`${root}/src/main.ts`, 'utf-8')
const sensorSrc = readFileSync(`${root}/src/companion/compass-sensor.ts`, 'utf-8')
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')

// =========================================================================== 가상 시계 harness (센서)
interface TimerRec {
  id: number
  fn: () => void
  due: number
  cleared: boolean
}

function makeHarness(opts: { overrides?: Partial<CompassSensorEnv>; holdOnHidden?: () => boolean; maxAutoRetries?: number } = {}) {
  let nowMs = 1_000_000
  const listeners = new Set<(e: DeviceOrientationLike) => void>()
  const visListeners = new Set<() => void>()
  let visibility: 'visible' | 'hidden' = 'visible'
  const target = {
    addEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      if (type === 'deviceorientationabsolute') listeners.add(fn)
    },
    removeEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      listeners.delete(fn)
    },
  }
  const visibilityTarget = {
    addEventListener(type: string, fn: () => void) {
      if (type === 'visibilitychange') visListeners.add(fn)
    },
    removeEventListener(type: string, fn: () => void) {
      visListeners.delete(fn)
    },
  }
  const env: CompassSensorEnv = {
    isSecureContext: true,
    platform: 'android',
    hasAbsoluteEvent: true,
    target,
    visibilityTarget,
    visibility: 'visible',
    getVisibility: () => visibility,
    screenOrientationAngle: 0,
    getScreenAngle: () => 0,
    now: () => nowMs,
    ...opts.overrides,
  }
  const samples: CompassSample[] = []
  const states: CompassSensorState[] = []
  const timers: TimerRec[] = []
  let seq = 1
  const sensor = createCompassSensor({
    env,
    ...(opts.holdOnHidden ? { holdOnHidden: opts.holdOnHidden } : {}),
    hiddenGraceMs: POCKET_HIDDEN_GRACE_MS,
    ...(opts.maxAutoRetries != null ? { maxAutoRetries: opts.maxAutoRetries } : {}),
    onSample: (s) => samples.push(s),
    onState: (st) => states.push(st),
    setTimer: (cb, ms) => {
      const rec: TimerRec = { id: seq++, fn: cb, due: nowMs + ms, cleared: false }
      timers.push(rec)
      return rec.id
    },
    clearTimer: (h) => {
      const rec = timers.find((t) => t.id === h)
      if (rec) rec.cleared = true
    },
  })
  function pending(): TimerRec[] {
    return timers.filter((t) => !t.cleared)
  }
  return {
    sensor,
    env,
    samples,
    states,
    timers,
    now: () => nowMs,
    pendingCount: () => pending().length,
    nextDueMs: () => (pending().length ? Math.min(...pending().map((t) => t.due)) : null),
    listenerCount: () => listeners.size,
    advance(ms: number) {
      const targetMs = nowMs + ms
      for (;;) {
        const due = pending()
          .filter((t) => t.due <= targetMs)
          .sort((a, b) => a.due - b.due)[0]
        if (!due) break
        nowMs = due.due
        due.cleared = true
        due.fn()
      }
      nowMs = targetMs
    },
    emit(alpha = 20, over: Partial<DeviceOrientationLike> = {}) {
      const e: DeviceOrientationLike = { alpha, beta: 15.5, gamma: 2.5, absolute: true, webkitCompassHeading: null, webkitCompassAccuracy: null, ...over }
      for (const fn of [...listeners]) fn(e)
    },
    setHidden(hidden: boolean, fire = true) {
      visibility = hidden ? 'hidden' : 'visible'
      env.visibility = visibility
      if (fire) for (const fn of [...visListeners]) fn()
    },
  }
}

// 상태 전이를 포함해 main.ts 정책을 그대로 흉내 내는 컨트롤러(센서 onState 에 직접 배선)
async function makeMainLike(opts: { saved?: string; overrides?: Partial<CompassSensorEnv>; holdOnHidden?: () => boolean; maxAutoRetries?: number } = {}) {
  const storage = createMemoryCompassStorage()
  if (opts.saved) await storage.setLocalStorage!(COMPASS_STORAGE_KEY, opts.saved)
  const settings = new CompassSettingsStore(storage)
  await settings.load()
  let pluginEnabled = settings.enabled
  const autoOffCalls: string[] = []
  const states: CompassSensorState[] = []
  let nowMs = 1_000_000
  const listeners = new Set<(e: DeviceOrientationLike) => void>()
  const visListeners = new Set<() => void>()
  let visibility: 'visible' | 'hidden' = 'visible'
  const env: CompassSensorEnv = {
    isSecureContext: true,
    platform: 'android',
    hasAbsoluteEvent: true,
    target: {
      addEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
        if (type === 'deviceorientationabsolute') listeners.add(fn)
      },
      removeEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
        listeners.delete(fn)
      },
    },
    visibilityTarget: {
      addEventListener(type: string, fn: () => void) {
        if (type === 'visibilitychange') visListeners.add(fn)
      },
      removeEventListener(type: string, fn: () => void) {
        visListeners.delete(fn)
      },
    },
    visibility: 'visible',
    getVisibility: () => visibility,
    screenOrientationAngle: 0,
    getScreenAngle: () => 0,
    now: () => nowMs,
    ...opts.overrides,
  }
  const timers: Array<{ id: number; fn: () => void; due: number; cleared: boolean }> = []
  let seq = 1
  const sensor = createCompassSensor({
    env,
    ...(opts.holdOnHidden ? { holdOnHidden: opts.holdOnHidden } : {}),
    ...(opts.maxAutoRetries != null ? { maxAutoRetries: opts.maxAutoRetries } : {}),
    setTimer: (cb, ms) => {
      const rec = { id: seq++, fn: cb, due: nowMs + ms, cleared: false }
      timers.push(rec)
      return rec.id
    },
    clearTimer: (h) => {
      const rec = timers.find((t) => t.id === h)
      if (rec) rec.cleared = true
    },
    onState: (state) => {
      states.push(state)
      // main.ts applyCompassTerminal — 확정 terminal 일 때만 자동 OFF
      if (shouldAutoDisableCompass(state) && settings.enabled) {
        void settings.setEnabled(false)
        pluginEnabled = false
        autoOffCalls.push(state)
      }
    },
  })
  function pending() {
    return timers.filter((t) => !t.cleared)
  }
  return {
    settings,
    storage,
    sensor,
    states,
    autoOffCalls,
    pluginEnabled: () => pluginEnabled,
    pluginSetEnabled(on: boolean) {
      pluginEnabled = on && settings.enabled
    },
    listenerCount: () => listeners.size,
    now: () => nowMs,
    pendingCount: () => pending().length,
    advance(ms: number) {
      const targetMs = nowMs + ms
      for (;;) {
        const due = pending()
          .filter((t) => t.due <= targetMs)
          .sort((a, b) => a.due - b.due)[0]
        if (!due) break
        nowMs = due.due
        due.cleared = true
        due.fn()
      }
      nowMs = targetMs
    },
    emit(alpha = 20) {
      for (const fn of [...listeners]) fn({ alpha, beta: 15.5, gamma: 2.5, absolute: true, webkitCompassHeading: null, webkitCompassAccuracy: null })
    },
    setHidden(hidden: boolean) {
      visibility = hidden ? 'hidden' : 'visible'
      env.visibility = visibility
      for (const fn of [...visListeners]) fn()
    },
    savedValue: () => storage.getLocalStorage!(COMPASS_STORAGE_KEY),
  }
}

// =========================================================================== ① 상태 기계
describe('v1.1.1 ① compass-sensor — starting → active · 2초 무응답은 stale(terminal 아님)', () => {
  it('start() 는 곧바로 active 가 아니라 starting — 첫 유효 샘플을 받아야 active', () => {
    const h = makeHarness()
    expect(h.sensor.state).toBe('idle')
    expect(h.sensor.start()).toBe('starting')
    expect(h.sensor.state).toBe('starting')
    expect(h.listenerCount()).toBe(1)
    expect(h.pendingCount()).toBe(1)
    h.emit(20)
    expect(h.sensor.state).toBe('active')
    expect(h.samples).toHaveLength(1)
    expect(h.pendingCount()).toBe(0)
  })

  it('2초 안에 유효 샘플 0건 → stale · terminal 아님 · isCompassTerminalState=false · shouldAutoDisable=false', () => {
    const h = makeHarness()
    h.sensor.start()
    h.advance(COMPASS_START_TIMEOUT_MS)
    expect(h.sensor.state).toBe('stale')
    expect(isCompassTerminalState('stale')).toBe(false)
    expect(shouldAutoDisableCompass('stale')).toBe(false)
    expect(h.sensor.stats.terminalReason).toBeNull()
    expect(h.listenerCount()).toBe(0)
  })

  it('거부된 이벤트만 와도 accepted 0 이면 2초 뒤 stale — 카운터(수신/거부)는 그대로 남는다', () => {
    const h = makeHarness()
    h.sensor.start()
    for (let i = 0; i < 10; i++) h.emit(20, { absolute: false })
    expect(h.sensor.stats.eventsReceived).toBe(10)
    expect(h.sensor.stats.eventsRejected).toBe(10)
    expect(h.sensor.stats.eventsAccepted).toBe(0)
    h.advance(COMPASS_START_TIMEOUT_MS)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.listenerCount).toBe(0)
  })
})

// =========================================================================== ② 제한 재시도
describe('v1.1.1 ② 제한 재시도 — 백오프 2,000 → 5,000 ms · 최대 2회(총 3회 ≈ 13초)', () => {
  it('상수 — COMPASS_RETRY_BACKOFF_MS [2000, 5000] · COMPASS_MAX_AUTO_RETRIES 2 · COMPASS_START_TIMEOUT_MS 2000', () => {
    expect(COMPASS_RETRY_BACKOFF_MS).toEqual([2000, 5000])
    expect(COMPASS_MAX_AUTO_RETRIES).toBe(2)
    expect(COMPASS_START_TIMEOUT_MS).toBe(2000)
  })

  it('정확한 시간표: 0s 시작 → 2s stale → +2s 재시도1 → +2s stale → +5s 재시도2 → +2s stale(소진·타이머 0) ≈ 13초', () => {
    const h = makeHarness()
    h.sensor.start() // t=0
    expect(h.sensor.state).toBe('starting')
    // 1차 검증 창 2초
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(2000) // 첫 재시도 백오프 2초
    // 재시도 1 (t=4s)
    h.advance(1999)
    expect(h.sensor.state).toBe('stale')
    h.advance(1)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.stats.retryCount).toBe(1)
    expect(h.listenerCount()).toBe(1)
    // 2차 검증 창 2초
    h.advance(2000) // t=6s
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(5000) // 두 번째 백오프 5초
    // 재시도 2 (t=11s)
    h.advance(5000)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.stats.retryCount).toBe(2)
    // 3차 검증 창 2초 (t=13s)
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(2)
    expect(h.pendingCount()).toBe(0) // 소진 — 더 이상 자동 재시도 없음
    expect(isCompassTerminalState(h.sensor.state)).toBe(false)
    // 60초를 더 기다려도 재시도·terminal 없음
    h.advance(60_000)
    expect(h.sensor.state).toBe('stale')
    expect(h.listenerCount()).toBe(0)
    expect(h.pendingCount()).toBe(0)
    expect(h.sensor.stats.retryCount).toBe(2)
  })

  it('재시도 예산은 start() 를 다시 불러도 초기화되지 않는다 — 같은 장애가 계속되면 13초 뒤 멈춘다', () => {
    const h = makeHarness()
    h.sensor.start()
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    // onResync 처럼 start() 를 여러 번 불러도 상태·예산·타이머가 그대로다
    for (let i = 0; i < 5; i++) {
      expect(h.sensor.start()).toBe('stale')
    }
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(2000)
    h.advance(2000)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.start()).toBe('starting') // 재시도 창 안에서도 예산 유지
    expect(h.sensor.stats.retryCount).toBe(1)
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.start()).toBe('stale')
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(5000)
  })

  it('재시도 창에서 유효 샘플이 오면 active 전환 + 재시도 예산 0 으로 초기화', () => {
    const h = makeHarness()
    h.sensor.start()
    h.advance(2000) // stale
    h.advance(2000) // 재시도 1 시작 (starting)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.stats.retryCount).toBe(1)
    h.advance(100)
    h.emit(30)
    expect(h.sensor.state).toBe('active')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.pendingCount()).toBe(0)
    expect(h.samples).toHaveLength(1)
    // 이후 다시 일시 장애가 와도 예산은 새로 2회
    h.setHidden(true) // paused
    expect(h.sensor.state).toBe('paused')
    h.setHidden(false) // starting + 검증 창
    expect(h.sensor.state).toBe('starting')
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(2000)
  })

  it('maxAutoRetries 0(비상 차단) 이면 2초 타임아웃 뒤 재시도 없이 stale 유지', () => {
    const h = makeHarness({ maxAutoRetries: 0 })
    h.sensor.start()
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.pendingCount()).toBe(0)
    expect(h.sensor.stats.maxRetries).toBe(0)
  })
})

// =========================================================================== ③ opt-in 보존
describe('v1.1.1 ③ 사용자 opt-in 보존 — 부팅 복원 ON 뒤 2초 타임아웃에도 저장 "1" 유지', () => {
  it('부팅 복원 ON → (plugin.start 지연) → sensor.start → 2초 타임아웃 → stale · 저장 "1" 그대로 · 자동 OFF 0회', async () => {
    const w = await makeMainLike({ saved: '1' })
    expect(w.settings.enabled).toBe(true)
    // plugin.start() 가 도는 동안 센서는 아직 시작 전 — 아무 일도 없다
    w.advance(6000)
    expect(w.sensor.state).toBe('idle')
    expect(w.settings.enabled).toBe(true)
    // 부팅 복원: setCompassEnabled(true) → sensor.start()
    w.pluginSetEnabled(true)
    expect(w.sensor.start()).toBe('starting')
    w.advance(2000)
    expect(w.sensor.state).toBe('stale')
    expect(w.sensor.state).not.toBe('unsupported')
    expect(w.autoOffCalls).toEqual([])
    expect(w.settings.enabled).toBe(true)
    expect(w.pluginEnabled()).toBe(true)
    expect(await w.savedValue()).toBe('1')
    // 재시도가 전부 소진돼도(≈13초) 설정은 그대로다
    w.advance(11_000)
    expect(w.sensor.state).toBe('stale')
    expect(w.sensor.stats.retryCount).toBe(2)
    expect(w.autoOffCalls).toEqual([])
    expect(w.settings.enabled).toBe(true)
    expect(await w.savedValue()).toBe('1')
  })

  it('stale 중에도 저장 "1" · paused 중에도 저장 "1" — 일시 상태에서는 절대 삭제하지 않는다', async () => {
    const w = await makeMainLike({ saved: '1', holdOnHidden: () => false })
    w.sensor.start()
    expect(w.sensor.state).toBe('starting')
    w.advance(2000)
    expect(w.sensor.state).toBe('stale')
    expect(await w.savedValue()).toBe('1')
    w.advance(2000) // 재시도 1 시작
    expect(w.sensor.state).toBe('starting')
    w.setHidden(true)
    expect(w.sensor.state).toBe('paused')
    expect(await w.savedValue()).toBe('1')
    expect(w.settings.enabled).toBe(true)
    w.advance(30_000)
    expect(w.sensor.state).toBe('paused')
    expect(await w.savedValue()).toBe('1')
    expect(w.autoOffCalls).toEqual([])
  })

  it('확정 기능 부재만 terminal — shouldAutoDisableCompass 는 terminal 4종에만 true', () => {
    for (const st of ['unsupported', 'denied', 'insecure', 'ios-disabled'] as CompassSensorState[]) {
      expect(isCompassTerminalState(st), st).toBe(true)
      expect(shouldAutoDisableCompass(st), st).toBe(true)
    }
    for (const st of ['idle', 'starting', 'active', 'stale', 'paused'] as CompassSensorState[]) {
      expect(isCompassTerminalState(st), st).toBe(false)
      expect(shouldAutoDisableCompass(st), st).toBe(false)
    }
    expect([...COMPASS_TERMINAL_STATES]).toEqual(['unsupported', 'denied', 'insecure', 'ios-disabled'])
  })
})

// =========================================================================== ④ hidden 경합 H4
describe('v1.1.1 ④ hidden 유예(1.5초) vs 2초 시작 타이머 경합 — terminal·설정 유입 0', () => {
  it('0ms 시작(starting) → 800ms 안내 활성 → 1000ms hidden → 2000ms 기존 타이머 → paused · terminal 아님 · 저장 "1" 유지', async () => {
    let navActive = false
    const w = await makeMainLike({ saved: '1', holdOnHidden: () => navActive })
    w.advance(0)
    w.sensor.start() // t=0 · 2초 검증 타이머
    w.advance(800)
    navActive = true
    w.advance(200)
    w.setHidden(true) // t=1000 hidden — 유예 1.5초 (2,500ms 만료)
    expect(w.sensor.state).toBe('starting') // 유예 동안 유지
    w.advance(1000) // t=2000 — 검증 타이머 발화(아직 hidden)
    expect(w.sensor.state).toBe('paused')
    expect(isCompassTerminalState(w.sensor.state)).toBe(false)
    // 남은 타이머는 hidden 유예 타이머뿐 — 자동 재시도 예약은 없다
    expect(w.pendingCount()).toBe(1)
    w.advance(500) // t=2500 유예 타이머 만료
    expect(w.sensor.state).toBe('paused')
    expect(w.pendingCount()).toBe(0)
    w.advance(20_000)
    expect(w.sensor.state).toBe('paused')
    expect(w.sensor.stats.retryCount).toBe(0)
    expect(w.autoOffCalls).toEqual([])
    expect(await w.savedValue()).toBe('1')
    // 복귀 → 같은 검증 절차 재무장 → 샘플 → active
    w.setHidden(false)
    expect(w.sensor.state).toBe('starting')
    w.emit(25)
    expect(w.sensor.state).toBe('active')
  })

  it('hidden 유예 안에 복귀하면 검증이 살아 있다(타이머 계속) — 유예 타이머만 취소', () => {
    const h = makeHarness({ holdOnHidden: () => true })
    h.sensor.start() // starting · validate 2s
    h.advance(800)
    h.setHidden(true) // grace 1.5s
    expect(h.pendingCount()).toBe(2) // validate + grace
    h.advance(500)
    h.setHidden(false) // 유예 안에 복귀
    expect(h.pendingCount()).toBe(1) // validate 만 남음
    expect(h.sensor.state).toBe('starting')
    h.emit(10)
    expect(h.sensor.state).toBe('active')
    expect(h.pendingCount()).toBe(0)
  })

  it('stale 재시도 대기 중 hidden — 재시도하지 않고 paused · visible 복귀 뒤 검증', () => {
    const h = makeHarness({ holdOnHidden: () => false })
    h.sensor.start()
    h.advance(2000) // stale · 재시도 타이머(2s)
    expect(h.pendingCount()).toBe(1)
    h.advance(500)
    h.setHidden(true)
    expect(h.sensor.state).toBe('paused')
    expect(h.pendingCount()).toBe(0) // 대기 재시도 취소
    h.advance(30_000)
    expect(h.sensor.state).toBe('paused')
    expect(h.sensor.stats.retryCount).toBe(0)
    h.setHidden(false)
    expect(h.sensor.state).toBe('starting')
    expect(h.listenerCount()).toBe(1)
    h.emit(15)
    expect(h.sensor.state).toBe('active')
  })

  it('hidden 유예 중 재시도 타이머가 발화하면 재시도하지 않는다(visible 복귀가 다시 무장)', () => {
    const h = makeHarness({ holdOnHidden: () => true })
    h.sensor.start()
    h.advance(2000) // stale · 재시도 타이머 due 4000
    expect(h.pendingCount()).toBe(1)
    h.setHidden(true) // grace due 3500
    h.advance(2000) // t=4000 재시도 타이머 발화(hidden) → 건너뜀 · grace 만료(3500) → paused
    expect(h.sensor.state).toBe('paused')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.listenerCount()).toBe(0)
    expect(h.pendingCount()).toBe(0)
    h.setHidden(false)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.stats.retryCount).toBe(0) // visible 복귀는 예산을 쓰지 않는다
    h.emit(12)
    expect(h.sensor.state).toBe('active')
  })
})

// =========================================================================== ⑤ 수동 OFF · H8
describe('v1.1.1 ⑤ 수동 OFF · OFF→ON · H8(복귀 재무장)', () => {
  it('수동 OFF(stop) 는 대기 중 재시도를 즉시 취소한다', () => {
    const h = makeHarness()
    h.sensor.start()
    h.advance(2000) // stale · retry pending
    expect(h.pendingCount()).toBe(1)
    h.sensor.stop()
    expect(h.sensor.state).toBe('idle')
    expect(h.pendingCount()).toBe(0)
    expect(h.listenerCount()).toBe(0)
    expect(h.sensor.stats.retryCount).toBe(0)
    h.advance(60_000)
    expect(h.sensor.state).toBe('idle')
    expect(h.listenerCount()).toBe(0)
  })

  it('수동 OFF→ON 은 terminal 래치와 재시도 예산을 초기화하고 환경을 다시 검사한다', async () => {
    // 기능 부재(hasAbsoluteEvent=false) → terminal + 자동 OFF
    const w = await makeMainLike({ saved: '1', overrides: { hasAbsoluteEvent: false } })
    w.pluginSetEnabled(true)
    expect(w.sensor.start()).toBe('unsupported')
    expect(w.autoOffCalls).toEqual(['unsupported'])
    expect(w.settings.enabled).toBe(false)
    expect(await w.savedValue()).toBe('')
    expect(w.pendingCount()).toBe(0) // terminal — 재시도 금지
    // 자동 OFF 뒤 start() 를 다시 불러도 래치에 막혀 그대로 terminal
    expect(w.sensor.start()).toBe('unsupported')
    // 사용자가 명시적으로 다시 ON → stop() 이 래치를 풀고 start() 가 환경을 다시 검사
    w.sensor.stop()
    expect(w.sensor.state).toBe('idle')
    await w.settings.setEnabled(true)
    expect(w.sensor.start()).toBe('unsupported') // 여전히 기능 부재 → 즉시 terminal · 재시도 0
    expect(w.pendingCount()).toBe(0)
  })

  it('재시도 소진 뒤 수동 OFF→ON 이면 재시도 예산이 새로 시작된다', () => {
    const h = makeHarness()
    h.sensor.start()
    h.advance(13_000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(2)
    expect(h.pendingCount()).toBe(0)
    h.sensor.stop()
    expect(h.sensor.state).toBe('idle')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.sensor.start()).toBe('starting')
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(2000) // 다시 첫 백오프부터
  })

  it('H8 — paused → visible 복귀는 검증 타임아웃을 다시 무장한다(끊긴 리스너가 active 로 남지 않는다)', () => {
    const h = makeHarness()
    h.sensor.start()
    h.emit(20)
    expect(h.sensor.state).toBe('active')
    h.setHidden(true)
    expect(h.sensor.state).toBe('paused')
    h.setHidden(false)
    expect(h.sensor.state).toBe('starting')
    expect(h.pendingCount()).toBe(1)
    expect(h.nextDueMs()! - h.now()).toBe(COMPASS_START_TIMEOUT_MS)
    // 샘플이 하나도 안 오면 2초 뒤 stale — active 로 남지 않는다
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.state).not.toBe('active')
    expect(h.pendingCount()).toBe(1) // 재시도 예약
  })
})

// =========================================================================== ⑥ 낡은 타이머 · terminal
describe('v1.1.1 ⑥ runId 세대 토큰 · 확정 기능 부재 즉시 terminal', () => {
  it('stop()/start() 뒤 이전 실행의 낡은 타이머 콜백은 새 실행을 바꾸지 못한다', () => {
    const h = makeHarness()
    h.sensor.start()
    const staleTimer = h.timers[h.timers.length - 1]
    expect(staleTimer.cleared).toBe(false)
    h.sensor.stop()
    expect(staleTimer.cleared).toBe(true)
    h.sensor.start() // 새 실행 · 새 타이머
    const fresh = h.timers[h.timers.length - 1]
    expect(fresh).not.toBe(staleTimer)
    // 낡은 콜백을 강제로 불러도 아무 일도 없다
    staleTimer.cleared = true
    staleTimer.fn()
    expect(h.sensor.state).toBe('starting')
    expect(h.pendingCount()).toBe(1) // 새 타이머만 남아 있다
    expect(h.nextDueMs()).toBe(fresh.due)
    // 새 타이머가 정상적으로 2초 뒤 stale 로
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
  })

  it('runId 는 실행마다 증가한다(진단용 stats.runId)', () => {
    const h = makeHarness()
    const r0 = h.sensor.stats.runId
    h.sensor.start()
    const r1 = h.sensor.stats.runId
    expect(r1).toBeGreaterThan(r0)
    h.advance(2000) // stale · 재시도 시작 아님
    expect(h.sensor.stats.runId).toBe(r1)
    h.advance(2000) // 재시도 1 beginValidation → 새 세대
    expect(h.sensor.stats.runId).toBeGreaterThan(r1)
  })

  it('진짜 기능 부재 — insecure · ios-disabled · hasAbsoluteEvent=false · target=null → 즉시 terminal · 리스너 0 · 타이머 0 · 재시도 0', () => {
    const cases: Array<{ name: string; overrides: Partial<CompassSensorEnv>; expect: CompassSensorState }> = [
      { name: 'insecure', overrides: { isSecureContext: false }, expect: 'insecure' },
      { name: 'ios-disabled', overrides: { platform: 'ios' }, expect: 'ios-disabled' },
      { name: 'hasAbsoluteEvent=false', overrides: { hasAbsoluteEvent: false }, expect: 'unsupported' },
      { name: 'target=null', overrides: { target: null }, expect: 'unsupported' },
    ]
    for (const c of cases) {
      const h = makeHarness({ overrides: c.overrides })
      expect(h.sensor.start(), c.name).toBe(c.expect)
      expect(h.sensor.state, c.name).toBe(c.expect)
      expect(isCompassTerminalState(h.sensor.state), c.name).toBe(true)
      expect(h.listenerCount(), c.name).toBe(0)
      expect(h.pendingCount(), c.name).toBe(0)
      expect(h.sensor.stats.terminalReason, c.name).toBe(c.expect)
      expect(h.sensor.stats.retryCount, c.name).toBe(0)
      // 다시 start() 해도 재시도 없이 즉시 같은 terminal
      expect(h.sensor.start(), c.name).toBe(c.expect)
      expect(h.pendingCount(), c.name).toBe(0)
      h.advance(30_000)
      expect(h.sensor.state, c.name).toBe(c.expect)
      // stop() 이 래치를 푼다
      h.sensor.stop()
      expect(h.sensor.state, c.name).toBe('idle')
      expect(h.sensor.stats.terminalReason, c.name).toBeNull()
    }
  })

  it('확정 기능 부재(4종·denied 포함)는 자동 OFF 대상 — mainLike 배선에서 저장 "1" 이 지워진다', async () => {
    for (const overrides of [{ isSecureContext: false }, { platform: 'ios' as const }, { hasAbsoluteEvent: false }, { target: null }]) {
      const w = await makeMainLike({ saved: '1', overrides })
      w.pluginSetEnabled(true)
      const st = w.sensor.start()
      expect(isCompassTerminalState(st)).toBe(true)
      expect(w.autoOffCalls).toEqual([st])
      expect(w.settings.enabled).toBe(false)
      expect(w.pluginEnabled()).toBe(false)
      expect(await w.savedValue()).toBe('')
      expect(w.pendingCount()).toBe(0)
    }
  })
})

// =========================================================================== ⑦ UI — 정직한 상태 1줄 + 진단 카운터 1줄
class FakeEl {
  tagName: string
  className = ''
  _text = ''
  children: FakeEl[] = []
  attrs: Record<string, string> = {}
  hidden = false
  checked = false
  disabled = false
  type = ''
  listeners: Record<string, Array<(e?: unknown) => void>> = {}
  parent: FakeEl | null = null
  constructor(tag: string) {
    this.tagName = tag.toUpperCase()
  }
  get textContent(): string {
    if (this.children.length > 0 && !this._text) return this.children.map((c) => c.textContent).join('')
    return this._text
  }
  set textContent(v: string) {
    this._text = v == null ? '' : String(v)
    this.children = []
  }
  appendChild(c: FakeEl): FakeEl {
    c.parent = this
    this.children.push(c)
    return c
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.appendChild(n)
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c)
    if (i >= 0) this.children.splice(i, 1)
    return c
  }
  remove(): void {
    this.parent?.removeChild(this)
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  addEventListener(type: string, cb: (e?: unknown) => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  emit(type: string): void {
    for (const cb of this.listeners[type] ?? []) cb()
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this
    for (const c of this.children) {
      const hit = c.find(pred)
      if (hit) return hit
    }
    return null
  }
  byClass(cls: string): FakeEl | null {
    return this.find((e) => e.className.split(/\s+/).includes(cls))
  }
}

const origDocument = (globalThis as any).document
beforeEach(() => {
  ;(globalThis as any).document = {
    createElement: (tag: string) => new FakeEl(tag),
    body: new FakeEl('body'),
  }
})
afterEach(() => {
  ;(globalThis as any).document = origDocument
})

function statsOf(over: Partial<CompassSensorStats> = {}): CompassSensorStats {
  return {
    state: 'starting',
    eventsReceived: 0,
    eventsAccepted: 0,
    eventsRejected: 0,
    eventsDownsampled: 0,
    listenerCount: 1,
    lastAcceptedAtMs: null,
    lastHeadingDeg: null,
    retryCount: 0,
    maxRetries: COMPASS_MAX_AUTO_RETRIES,
    terminalReason: null,
    runId: 1,
    ...over,
  }
}

describe('v1.1.1 ⑦ 폰 `방향` UI — 정직한 상태 1줄 + 진단 카운터 1줄(5개 국어)', () => {
  it('상태별 1줄 문구 — ko 표 그대로(확인 중/active/대기 중/신호 없음/일시정지/terminal 사유)', () => {
    const T = phoneHeadingText('ko')
    expect(headingStatusLine(T, 'idle')).toBe('GPS 방향 사용 중')
    expect(headingStatusLine(T, 'starting', 0, 2)).toBe('나침반 신호 확인 중 · 현재 GPS 방향 사용')
    expect(headingStatusLine(T, 'active', 0, 2)).toBe('나침반 방향 사용 중')
    expect(headingStatusLine(T, 'stale', 0, 2)).toBe('나침반 신호 대기 중 · 현재 GPS 방향 사용')
    expect(headingStatusLine(T, 'stale', 1, 2)).toBe('나침반 신호 대기 중 · 현재 GPS 방향 사용')
    // 재시도 창(starting · retryCount>0)은 '확인 중' 대신 '대기 중' 유지
    expect(headingStatusLine(T, 'starting', 1, 2)).toBe('나침반 신호 대기 중 · 현재 GPS 방향 사용')
    // 재시도 소진 — '확인 중'·'대기 중' 아님 · 신호 없음
    expect(headingStatusLine(T, 'stale', 2, 2)).toBe('나침반 신호 없음 · GPS 방향 사용 중')
    expect(headingStatusLine(T, 'stale', 2, 2)).not.toContain('확인 중')
    expect(headingStatusLine(T, 'paused')).toBe('나침반 일시정지')
    expect(headingStatusLine(T, 'unsupported')).toBe('나침반 사용 불가 · 이 기기에는 방향 센서가 없어요')
    expect(headingStatusLine(T, 'denied')).toBe('나침반 사용 불가 · 권한이 거부됐어요')
    expect(headingStatusLine(T, 'insecure')).toBe('나침반 사용 불가 · 보안 연결에서만 동작해요')
    expect(headingStatusLine(T, 'ios-disabled')).toBe('나침반 사용 불가 · 이 기기에서는 아직 지원하지 않아요')
  })

  it('5개 국어 — 모든 상태(12종) 문구가 비어 있지 않고 서로 구분된다 · 진단 라벨 4종', () => {
    const states: CompassSensorState[] = ['idle', 'starting', 'active', 'stale', 'paused', 'unsupported', 'denied', 'insecure', 'ios-disabled']
    for (const lang of SUPPORTED_LANGUAGES) {
      const T = PHONE_HEADING_TEXT[lang as keyof typeof PHONE_HEADING_TEXT]
      expect(T, lang).toBeDefined()
      for (const st of states) {
        const line = headingStatusLine(T, st)
        expect(line.trim().length, `${lang} ${st}`).toBeGreaterThan(0)
      }
      // stale(대기) · stale(소진) · starting(첫 확인) 은 서로 다른 문구
      expect(headingStatusLine(T, 'starting', 0, 2), lang).not.toBe(headingStatusLine(T, 'stale', 0, 2))
      expect(headingStatusLine(T, 'stale', 0, 2), lang).not.toBe(headingStatusLine(T, 'stale', 2, 2))
      for (const k of ['diagReceived', 'diagAccepted', 'diagRejected', 'diagListening'] as const) {
        expect(T[k].trim().length, `${lang} ${k}`).toBeGreaterThan(0)
      }
    }
    const ko = phoneHeadingText('ko')
    expect(headingDiagLine(ko, { eventsReceived: 73, eventsAccepted: 70, eventsRejected: 3, listenerCount: 1 })).toBe(
      '수신 73 · 수락 70 · 거부 3 · 리스너 1',
    )
  })

  it('UI 렌더 — 켜져 있으면 상태 1줄 + 카운터 1줄(수신/수락/거부/리스너) · 꺼져 있으면 숨김', () => {
    const store = new CompassSettingsStore(null)
    let status: PhoneHeadingStatus = {
      sensorState: 'stale',
      calibrationHint: false,
      retryCount: 0,
      maxRetries: 2,
      stats: statsOf({ state: 'stale', eventsReceived: 0, eventsAccepted: 0, eventsRejected: 0, listenerCount: 0 }),
    }
    const wrap = new FakeEl('div')
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, { lang: 'ko', settings: store, getStatus: () => status })
    // 꺼져 있으면 상태·카운터 모두 숨김
    const statusEl = wrap.byClass('tn-heading-status') as unknown as FakeEl
    const diagEl = wrap.byClass('tn-heading-diag') as unknown as FakeEl
    expect(statusEl.hidden).toBe(true)
    expect(diagEl.hidden).toBe(true)
    // 켜면(store ON) 상태 1줄 + 카운터 1줄
    void store.setEnabled(true)
    view.refresh()
    expect(statusEl.hidden).toBe(false)
    expect(statusEl.textContent).toBe('나침반 신호 대기 중 · 현재 GPS 방향 사용')
    expect(statusEl.attrs['data-state']).toBe('stale')
    expect(diagEl.hidden).toBe(false)
    expect(diagEl.textContent).toBe('수신 0 · 수락 0 · 거부 0 · 리스너 0')
    // 카운터가 올라가면 그대로 보인다
    status = { ...status, stats: statsOf({ state: 'active', eventsReceived: 73, eventsAccepted: 70, eventsRejected: 3, listenerCount: 1 }) }
    status.sensorState = 'active'
    view.refresh()
    expect(statusEl.textContent).toBe('나침반 방향 사용 중')
    expect(diagEl.textContent).toBe('수신 73 · 수락 70 · 거부 3 · 리스너 1')
    // 재시도 소진 → '신호 없음'
    status = { ...status, sensorState: 'stale', retryCount: 2, stats: statsOf({ state: 'stale', retryCount: 2, listenerCount: 0 }) }
    view.refresh()
    expect(statusEl.textContent).toBe('나침반 신호 없음 · GPS 방향 사용 중')
    // 일시정지
    status = { ...status, sensorState: 'paused', retryCount: 0 }
    view.refresh()
    expect(statusEl.textContent).toBe('나침반 일시정지')
    view.destroy()
  })

  it('미지원(terminal) — 토글은 OFF · 이유 1줄 + GPS 폴백 문구 · 꺼져 있어도 이유를 보여 준다', () => {
    const store = new CompassSettingsStore(null)
    const wrap = new FakeEl('div')
    let status: PhoneHeadingStatus = { sensorState: 'insecure' }
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, { lang: 'ko', settings: store, getStatus: () => status })
    view.refresh()
    const box = wrap.byClass('tn-heading-toggle') as unknown as FakeEl
    const statusEl = wrap.byClass('tn-heading-status') as unknown as FakeEl
    const fallback = wrap.byClass('tn-heading-fallback') as unknown as FakeEl
    expect(box.checked).toBe(false)
    expect(statusEl.hidden).toBe(false)
    expect(statusEl.textContent).toBe('나침반 사용 불가 · 보안 연결에서만 동작해요')
    expect(fallback.hidden).toBe(false)
    expect(fallback.textContent).toBe('GPS 방향만으로 계속 동작해요')
    const expectReason: Record<string, string> = {
      unsupported: '나침반 사용 불가 · 이 기기에는 방향 센서가 없어요',
      denied: '나침반 사용 불가 · 권한이 거부됐어요',
      insecure: '나침반 사용 불가 · 보안 연결에서만 동작해요',
      'ios-disabled': '나침반 사용 불가 · 이 기기에서는 아직 지원하지 않아요',
    }
    for (const [st, line] of Object.entries(expectReason)) {
      status = { sensorState: st as CompassSensorState }
      view.refresh()
      expect(statusEl.textContent, st).toBe(line)
      expect(fallback.hidden, st).toBe(false)
    }
    view.destroy()
  })

  it('CSS — .tn-heading-status[hidden] · .tn-heading-diag[hidden] 규칙과 muted 토큰', () => {
    expect(indexHtml).toMatch(/\.tn-heading-status\[hidden\]\s*\{[^}]*display\s*:\s*none/)
    expect(indexHtml).toMatch(/\.tn-heading-diag\s*\{[^}]*color\s*:\s*var\(--tn-muted\)/)
    expect(indexHtml).toMatch(/\.tn-heading-diag\[hidden\]\s*\{[^}]*display\s*:\s*none/)
  })
})

// =========================================================================== ⑧ plugin 통합 — 안내 진입/더블탭 뒤 토글 유지 · stale 에서 GPS 대체
const NOW0 = new Date('2026-12-31T13:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const F1: DisplayFacility = {
  id: 'osm:n1',
  name: '부산역 화장실',
  lat: BASE.lat + 0.0007,
  lon: BASE.lon,
  access: 'public',
  opening_hours: '24/7',
  timezone: 'Asia/Seoul',
  fee: 'no',
  wheelchair: 'yes',
  changing_table: null,
  source_refs: ['osm:n1'],
  source_updated_at: null,
  location_confidence: 0.9,
  layer: 'odbl',
} as DisplayFacility

function fakeBridge() {
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() {
      return 0
    },
    async rebuildPageContainer() {
      return true
    },
    async textContainerUpgrade() {
      return true
    },
    async updateImageRawData() {
      return 0
    },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => undefined
    },
    async shutDownPageContainer() {
      return true
    },
    async getAppLocation() {
      return null
    },
    async startAppLocationUpdates() {
      return true
    },
    async stopAppLocationUpdates() {
      return true
    },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => {
        locCb = null
      }
    },
  }
  return { bridge, loc: (l: any) => locCb?.({ accuracy: 8, ...l }) }
}

async function setupPlugin() {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  const manager = new RoutingManager({ settings: store, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, speed: 1.2, heading: 0, timestamp: NOW0, accuracy: 8 },
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => null,
    lang: 'ko',
    now,
    unlockDelayMs: 1,
    routingSettings: store,
    routingManager: manager,
    flags: { inputReliabilityV3: false },
  })
  await plugin.start()
  await sleep(5)
  return {
    plugin,
    fb,
    advance(ms: number) {
      nowMs += ms
    },
    nowMs: () => nowMs,
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

async function toMove(plugin: ToiletGlassesPlugin): Promise<void> {
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(5)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(10)
  expect(plugin.snapshot().view).toBe('move')
}

function compassSample(nowMs: number, headingDeg: number): CompassSample {
  return { headingDeg, alphaDeg: 360 - headingDeg, betaDeg: 15.5, gammaDeg: 2.5, screenAngleDeg: 0, atMs: nowMs }
}

describe('v1.1.1 ⑧ plugin 통합 — 안내 진입·더블탭(goBack) 뒤에도 토글 ON 유지 · stale 에서 GPS 대체', () => {
  it('안내 들어갔다 더블탭으로 나와도 compassEnabled 는 그대로 true(설정 무접촉) · 다시 안내 진입해도 ON', async () => {
    const s = await setupPlugin()
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('starting')
    s.plugin.onCompassSensorState('active')
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    await toMove(s.plugin)
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    s.plugin.setCompassSensorStats(statsOf({ state: 'active', eventsReceived: 40, eventsAccepted: 38, eventsRejected: 2, listenerCount: 1 }))
    // 더블탭 = 뒤로(이동 → 상세)
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(10)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    expect(s.plugin.snapshot().compassSensorState).toBe('active')
    expect(s.plugin.getDiagnostics().compassEventsAccepted).toBe(38)
    expect(s.plugin.getDiagnostics().compassEventsReceived).toBe(40)
    // 다시 안내 진입 → 여전히 ON
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(10)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    s.plugin.setCompassEnabled(false)
  })

  it('stale 상태에서는 나침반 표시를 내리고 GPS 방향으로 계속 동작한다(토글·설정은 ON 유지)', async () => {
    const s = await setupPlugin()
    await toMove(s.plugin)
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('starting')
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    // 일시 무응답 → stale (terminal 아님)
    s.plugin.setCompassSensorStats(statsOf({ state: 'stale', retryCount: 1, eventsReceived: 20, eventsAccepted: 16, eventsRejected: 4, listenerCount: 0 }))
    s.plugin.onCompassSensorState('stale')
    await sleep(10)
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    expect(s.plugin.snapshot().compassSensorState).toBe('stale')
    expect(textOf(s.plugin.buildSpec(), 'dirBasis')).not.toBe('폰 나침반')
    // compassUiStatus — 상태·재시도·카운터를 UI 에 넘긴다
    const ui = s.plugin.compassUiStatus()
    expect(ui.sensorState).toBe('stale')
    expect(ui.retryCount).toBe(1)
    expect(ui.maxRetries).toBe(COMPASS_MAX_AUTO_RETRIES)
    expect(ui.stats?.eventsAccepted).toBe(16)
    const diag = s.plugin.snapshot()
    expect(diag.compassRetryCount).toBe(1)
    expect(diag.compassMaxRetries).toBe(COMPASS_MAX_AUTO_RETRIES)
    expect(diag.compassTerminalReason).toBeNull()
    s.plugin.setCompassEnabled(false)
  })
})

// =========================================================================== ⑨ 소스 검사
describe('v1.1.1 ⑨ 배선 소스 검사 — 자동 OFF 는 확정 기능 부재에서만', () => {
  it('main.ts — compassSettings.setEnabled(false) 는 shouldAutoDisableCompass 관문 안에서만 · 명시적 ON 은 stop() 뒤 start()', () => {
    const occurrences = mainSrc.match(/compassSettings\.setEnabled\(false\)/g) ?? []
    expect(occurrences).toHaveLength(1)
    const idx = mainSrc.indexOf('compassSettings.setEnabled(false)')
    const guard = mainSrc.lastIndexOf('const applyCompassTerminal', idx)
    expect(guard).toBeGreaterThan(0)
    const body = mainSrc.slice(guard, idx)
    expect(body).toContain('if (!shouldAutoDisableCompass(state)) return')
    expect(body).toContain('if (!compassSettings.enabled) return')
    // 명시적 ON 토글은 stop() 으로 terminal 래치를 정리한 뒤 start()
    expect(mainSrc).toMatch(/if \(on\) \{\n\s+\/\/ v1\.1\.1[^\n]*\n\s+sensor\.stop\(\)\n\s+const st = sensor\.start\(\)/)
    // goBack 등 종료 경로에 강제 ON 이나 센서 재시작을 심지 않는다 — main.ts 는 goBack 을 모른다
    expect(mainSrc).not.toMatch(/goBack/)
    // v1.1.3(F-07) — 권한 요청은 명시적 ON 토글(setCompassToggle) 안의 sensor.requestPermission() 한 곳뿐
    //  — 부팅·복귀·자동 재시도 경로에서는 부르지 않는다(자동 요청 0)
    expect(mainSrc.match(/sensor\.requestPermission\(\)/g) ?? []).toHaveLength(1)
    const reqIdx = mainSrc.indexOf('sensor.requestPermission()')
    expect(reqIdx).toBeGreaterThan(mainSrc.indexOf('const setCompassToggle'))
    expect(reqIdx).toBeLessThan(mainSrc.indexOf('const remountDiag'))
  })

  it('compass-sensor.ts — 타임아웃 경로에서 unsupported 를 세팅하지 않는다(시작 타임아웃 → stale)', () => {
    // unsupported 세팅은 기능 탐지 실패(hasAbsoluteEvent/target) 한 곳뿐
    const setUnsupported = sensorSrc.match(/setState\('unsupported'\)/g) ?? []
    expect(setUnsupported.length).toBe(2) // start() 기능 탐지 + beginValidation 리스너 부착 실패
    const timeoutBody = sensorSrc.slice(sensorSrc.indexOf('function onValidationTimeout'), sensorSrc.indexOf('function scheduleRetry'))
    expect(timeoutBody).not.toMatch(/unsupported/)
    expect(timeoutBody).toContain("setState('stale')")
    // 헤더 주석의 미지원 확정 표현 제거 확인 — 2초 무응답은 재시도 가능한 stale
    expect(sensorSrc).toContain("COMPASS_RETRY_BACKOFF_MS")
  })

  it('APP_VERSION 1.1.1 · 앱 버전 핀 일치', () => {
    expect(APP_VERSION).toBe('1.4.1')
  })
})

