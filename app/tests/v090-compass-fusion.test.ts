/**
 * v0.9.0 Beta — 폰 나침반 융합(축소안 A: 정지·저속 + 손에 든 폰 · 기본 OFF) 회귀 테스트.
 *
 *  ① Android `deviceorientationabsolute` 단독 어댑터 — abs 만 수용 · plain 전량 차단 · alpha→북쪽 헤딩 ·
 *     screenOrientationAngle 보정 · 12.5 Hz 다운샘플 · EMA · 화면 꺼짐 즉시 정지 · iOS 비활성 · 2초 타임아웃 미지원
 *  ② 자세 게이트(손에 든 폰, 3초 히스테리시스, 즉시 이탈) · STOPPED/SLOW 가중치 · 고속 보행 w_cmp = 0
 *  ③ 자기 간섭·발산 차단 — |gps − compass| > 45° 3연속 → w_cmp = 0 + 20초 쿨다운 + 폰 화면 교정 안내
 *  ④ HeadingEngine — headingRevision(fixSeq 불변) · 정지 15초 NORTH 해제 유예 · 정지 중 회전 2초 이내 추종
 *  ⑤ 원시 fix.heading 불변 · 기본 OFF(opt-in 설정) · 진단 카운터 · 5개 국어/44px/aria
 *  ⑥ v0.8.0/v0.8.1/v0.8.2 무회귀 — 기본 설정에서 기존 동작 그대로
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  COMPASS_COOLDOWN_MS,
  COMPASS_DIVERGENCE_DEG,
  COMPASS_ENGINE_MIN_INTERVAL_MS,
  COMPASS_FRESH_FULL_MS,
  COMPASS_FRESH_ZERO_MS,
  COMPASS_POSE_HOLD_MS,
  COMPASS_SAMPLE_MIN_INTERVAL_MS,
  COMPASS_START_TIMEOUT_MS,
  COMPASS_W_GPS_SLOW,
  COMPASS_W_SLOW,
  COMPASS_W_STOPPED,
  DEFAULT_FEATURE_FLAGS,
  HEADING_STATIONARY_RELEASE_MS,
} from '../src/config.ts'
import { wrap360, shortestAngle, circularWeightedMean } from '../src/core/heading/circular-math.ts'
import { HeadingEngine } from '../src/core/heading/engine.ts'
import {
  CompassFusion,
  compassFreshFactor,
  compassHeadingFromAlpha,
  isHandheldTilt,
  type CompassFusionInput,
  type CompassFusionSample,
} from '../src/core/heading/compass-fusion.ts'
import { COMPASS_RECOVERY_NOTICE_KEY, COMPASS_STORAGE_KEY, CompassSettingsStore, createMemoryCompassStorage } from '../src/core/heading/compass-settings.ts'
import {
  createCompassSensor,
  isCompassTerminalState,
  readCompassSensorEnv,
  type CompassSample,
  type CompassSensor,
  type CompassSensorEnv,
  type CompassSensorState,
} from '../src/companion/compass-sensor.ts'
import { summarizePlatform, type DeviceOrientationLike } from '../src/companion/compass-probe.ts'
import { createPluginDiag } from '../src/diag.ts'
import {
  PHONE_HEADING_TEXT,
  mountPhoneHeadingSettings,
  phoneHeadingText,
  type PhoneHeadingStatus,
} from '../src/phone-heading-settings.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import { CID, ToiletGlassesPlugin, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { Estimate } from '../src/core/location/estimator.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')
const css = (indexHtml.match(/<style>([\s\S]*?)<\/style>/) ?? ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, '')
const cssRule = (selector: string): string => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-S938N Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 EvenApp'

// =========================================================================== ① 센서 어댑터
interface SensorHarnessOpts {
  overrides?: Partial<CompassSensorEnv>
  sampleIntervalMs?: number
  smoothAlpha?: number
  startTimeoutMs?: number
}

function makeSensorHarness(opts: SensorHarnessOpts = {}) {
  let nowMs = 5_000_000
  const listeners = new Map<string, Set<(e: DeviceOrientationLike) => void>>()
  const addTypes: string[] = []
  let addCalls = 0
  let removeCalls = 0
  let visibility: 'visible' | 'hidden' = opts.overrides?.visibility ?? 'visible'
  const visListeners: Array<() => void> = []
  const target = {
    addEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      addCalls++
      addTypes.push(type)
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      removeCalls++
      listeners.get(type)?.delete(fn)
    },
  }
  const visibilityTarget = {
    addEventListener(type: string, fn: () => void) {
      if (type === 'visibilitychange') visListeners.push(fn)
    },
    removeEventListener(type: string, fn: () => void) {
      const i = visListeners.indexOf(fn)
      if (i >= 0) visListeners.splice(i, 1)
    },
  }
  const env: CompassSensorEnv = {
    isSecureContext: true,
    platform: 'android',
    hasAbsoluteEvent: true,
    target,
    visibilityTarget,
    visibility,
    getVisibility: () => visibility,
    screenOrientationAngle: 0,
    getScreenAngle: () => env.screenOrientationAngle,
    now: () => nowMs,
    ...opts.overrides,
  }
  const samples: CompassSample[] = []
  const states: CompassSensorState[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let nextTimer = 1
  const sensor: CompassSensor = createCompassSensor({
    env,
    sampleIntervalMs: opts.sampleIntervalMs ?? COMPASS_SAMPLE_MIN_INTERVAL_MS,
    smoothAlpha: opts.smoothAlpha ?? 0.6,
    startTimeoutMs: opts.startTimeoutMs ?? COMPASS_START_TIMEOUT_MS,
    onSample: (s) => samples.push(s),
    onState: (st) => states.push(st),
    setTimer: (cb, ms) => {
      const id = nextTimer++
      timers.set(id, { fn: cb, ms })
      return id
    },
    clearTimer: (h) => {
      timers.delete(h as number)
    },
  })
  return {
    sensor,
    env,
    samples,
    states,
    addTypes,
    get addCalls() {
      return addCalls
    },
    get removeCalls() {
      return removeCalls
    },
    get listenerCount() {
      return listeners.get('deviceorientationabsolute')?.size ?? 0
    },
    get listenerTypes() {
      return [...listeners.keys()]
    },
    advance(ms: number) {
      nowMs += ms
    },
    nowMs: () => nowMs,
    emit(type: string, e: DeviceOrientationLike) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(e)
    },
    fireVisibility(v: 'visible' | 'hidden') {
      visibility = v
      env.visibility = v
      for (const fn of [...visListeners]) fn()
    },
    pendingTimerCount() {
      return timers.size
    },
    runTimers() {
      for (const [id, tm] of [...timers]) {
        timers.delete(id)
        tm.fn()
      }
    },
  }
}

const absEvent = (alpha: number, over: Partial<DeviceOrientationLike> = {}): DeviceOrientationLike => ({
  alpha,
  beta: 15.5,
  gamma: 2.5,
  absolute: true,
  webkitCompassHeading: null,
  webkitCompassAccuracy: null,
  ...over,
})

describe('v0.9.0 ① compass-sensor — abs 단독 수용 · plain 전량 차단', () => {
  it('생성만으로는 리스너 0 · 타이머 0 — start() 전에는 아무 일도 없다', () => {
    const h = makeSensorHarness()
    expect(h.addCalls).toBe(0)
    expect(h.listenerCount).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
    expect(h.sensor.state).toBe('idle')
  })

  it('등록하는 리스너는 deviceorientationabsolute 하나뿐 — plain(deviceorientation) 은 구독조차 않는다', () => {
    const h = makeSensorHarness()
    h.sensor.start()
    expect(h.listenerTypes).toEqual(['deviceorientationabsolute'])
    expect(h.addTypes.every((x) => x === 'deviceorientationabsolute')).toBe(true)
    // plain 이벤트를 아무리 보내도 수신 카운터 0
    h.emit('deviceorientation', absEvent(88.9, { absolute: false }))
    expect(h.sensor.stats.eventsReceived).toBe(0)
    expect(h.samples).toHaveLength(0)
  })

  it('absolute !== true 인 abs 리스너 이벤트 · alpha 비유한 이벤트는 전량 거부한다', () => {
    const h = makeSensorHarness({ smoothAlpha: 1 })
    h.sensor.start()
    h.emit('deviceorientationabsolute', absEvent(88.9, { absolute: false }))
    h.emit('deviceorientationabsolute', absEvent(88.9, { absolute: undefined }))
    h.emit('deviceorientationabsolute', absEvent(NaN))
    h.emit('deviceorientationabsolute', absEvent(null as unknown as number))
    expect(h.sensor.stats.eventsReceived).toBe(4)
    expect(h.sensor.stats.eventsRejected).toBe(4)
    expect(h.sensor.stats.eventsAccepted).toBe(0)
    expect(h.samples).toHaveLength(0)
    // 진짜 절대 방향(실측 17.7°)만 수용
    h.emit('deviceorientationabsolute', absEvent(17.7))
    expect(h.sensor.stats.eventsAccepted).toBe(1)
    expect(h.samples).toHaveLength(1)
    expect(h.samples[0].alphaDeg).toBe(17.7)
    expect(h.samples[0].headingDeg).toBeCloseTo(342.3, 6)
    expect(h.samples[0].betaDeg).toBe(15.5)
    expect(h.samples[0].gammaDeg).toBe(2.5)
  })

  it('start() 를 여러 번 불러도 리스너는 1개(중복 구독 0)', () => {
    const h = makeSensorHarness()
    h.sensor.start()
    h.sensor.start()
    h.sensor.start()
    expect(h.listenerCount).toBe(1)
    expect(h.addTypes.filter((x) => x === 'deviceorientationabsolute')).toHaveLength(1)
  })

  it('alpha → 북쪽 헤딩 변환: heading = wrap360(360 − alpha + screenOrientationAngle)', () => {
    expect(compassHeadingFromAlpha(0, 0)).toBe(0) // alpha 0 = 북
    expect(compassHeadingFromAlpha(90, 0)).toBe(270) // 동쪽을 보면 alpha 270 → heading 90
    expect(compassHeadingFromAlpha(270, 0)).toBe(90)
    expect(compassHeadingFromAlpha(17.7, 0)).toBeCloseTo(342.3, 6)
    expect(compassHeadingFromAlpha(360, 0)).toBe(0)
    expect(compassHeadingFromAlpha(0, 90)).toBe(90) // 가로 방향 보정
    expect(compassHeadingFromAlpha(20, 90)).toBe(70)
    expect(compassHeadingFromAlpha(300, 270)).toBe(330)
    expect(wrap360(compassHeadingFromAlpha(-30, 0))).toBe(30)
  })

  it('screenOrientationAngle 보정이 샘플에 반영된다(0° → 90° → 270°)', () => {
    const h = makeSensorHarness({ smoothAlpha: 1 })
    h.sensor.start()
    h.env.screenOrientationAngle = 0
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.samples.at(-1)!.headingDeg).toBeCloseTo(340, 6)
    expect(h.samples.at(-1)!.screenAngleDeg).toBe(0)
    h.advance(1000)
    h.env.screenOrientationAngle = 90
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.samples.at(-1)!.headingDeg).toBeCloseTo(70, 6)
    expect(h.samples.at(-1)!.screenAngleDeg).toBe(90)
    h.advance(1000)
    h.env.screenOrientationAngle = 270
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.samples.at(-1)!.headingDeg).toBeCloseTo(250, 6)
  })

  it('36.5 Hz 원시 이벤트를 12.5 Hz(80 ms)로 다운샘플한다 — 1초에 최대 13개', () => {
    const h = makeSensorHarness({ smoothAlpha: 1 })
    h.sensor.start()
    // 실측처럼 16.6ms 간격 36.5 Hz (약 61개/초) — 80 ms 간격이면 0, 99.6, 199.2, ... 약 13개
    for (let i = 0; i < 61; i++) {
      h.emit('deviceorientationabsolute', absEvent(20 + (i % 3) * 0.5))
      h.advance(16.6)
    }
    expect(h.sensor.stats.eventsReceived).toBe(61)
    expect(h.sensor.stats.eventsAccepted).toBeLessThanOrEqual(13)
    expect(h.sensor.stats.eventsAccepted).toBeGreaterThanOrEqual(11)
    expect(h.sensor.stats.eventsDownsampled).toBe(61 - h.sensor.stats.eventsAccepted)
  })

  it('원형 EMA(α 0.6) 스무딩 — 한 번의 90° 점프를 곧바로 90° 로 옮기지 않는다', () => {
    const h = makeSensorHarness({ smoothAlpha: 0.6 })
    h.sensor.start()
    h.emit('deviceorientationabsolute', absEvent(0)) // heading 0
    h.advance(100)
    h.emit('deviceorientationabsolute', absEvent(270)) // heading 90
    expect(h.samples[0].headingDeg).toBe(0)
    expect(h.samples[1].headingDeg).toBeCloseTo(54, 4)
    h.advance(100)
    h.emit('deviceorientationabsolute', absEvent(270))
    expect(h.samples[2].headingDeg).toBeCloseTo(54 + 0.6 * 36, 3)
  })

  it('화면이 꺼지면(document.hidden) 즉시 리스너 해제 · 다시 보이면 재등록 + 샘플 검증 재무장(v1.1.1 H8)', () => {
    const h = makeSensorHarness({ smoothAlpha: 1 })
    expect(h.sensor.start()).toBe('starting')
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.sensor.state).toBe('active')
    expect(h.listenerCount).toBe(1)
    h.fireVisibility('hidden')
    expect(h.listenerCount).toBe(0)
    expect(h.sensor.state).toBe('paused')
    expect(h.sensor.stats.listenerCount).toBe(0)
    // 감춰진 동안 이벤트를 보내도 샘플 0
    h.emit('deviceorientationabsolute', absEvent(10))
    expect(h.samples).toHaveLength(1)
    h.advance(500)
    h.fireVisibility('visible')
    expect(h.listenerCount).toBe(1)
    // v1.1.1 — 복귀는 곧바로 active 가 아니라 첫 유효 샘플을 확인하는 starting(타임아웃 무장)
    expect(h.sensor.state).toBe('starting')
    expect(h.pendingTimerCount()).toBe(1)
    h.emit('deviceorientationabsolute', absEvent(10))
    expect(h.sensor.state).toBe('active')
    expect(h.samples).toHaveLength(2)
    // 리스너 등록은 hidden→visible 한 번에 1개만 늘었다(중복 0)
    expect(h.addTypes.filter((x) => x === 'deviceorientationabsolute')).toHaveLength(2)
  })

  it('시작 후 2초 안에 유효 샘플 0건 → stale(일시) · terminal 아님 · 리스너 해제 · 제한 재시도 예약(v1.1.1)', () => {
    const h = makeSensorHarness()
    const st = h.sensor.start()
    expect(st).toBe('starting')
    expect(h.pendingTimerCount()).toBe(1)
    h.advance(COMPASS_START_TIMEOUT_MS)
    h.runTimers()
    // 일시적 무응답은 미지원이 아니다 — 재시도 가능한 stale
    expect(h.sensor.state).toBe('stale')
    expect(isCompassTerminalState(h.sensor.state)).toBe(false)
    expect(h.listenerCount).toBe(0)
    // 백오프(첫 재시도 2초) 타이머가 예약됐다
    expect(h.pendingTimerCount()).toBe(1)
    // 같은 장애 중 start() 를 다시 불러도 예산·상태를 초기화하지 않는다
    expect(h.sensor.start()).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.addTypes.filter((x) => x === 'deviceorientationabsolute')).toHaveLength(1)
  })

  it('2초 안에 샘플이 들어오면 타임아웃은 무효 — 계속 active', () => {
    const h = makeSensorHarness()
    h.sensor.start()
    h.advance(300)
    h.emit('deviceorientationabsolute', absEvent(20))
    h.runTimers()
    expect(h.sensor.state).toBe('active')
    expect(h.pendingTimerCount()).toBe(0)
    expect(h.listenerCount).toBe(1)
  })

  it('iOS(UA)는 활성화하지 않는다 — 리스너 0 · requestPermission 호출 0 · 조용히 GPS-only(ios-disabled)', () => {
    const h = makeSensorHarness({ overrides: { platform: 'ios' } })
    const st = h.sensor.start()
    expect(st).toBe('ios-disabled')
    expect(h.addCalls).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
    expect(h.sensor.start()).toBe('ios-disabled')
    expect(h.addCalls).toBe(0)
  })

  it('비보안 컨텍스트 → insecure (리스너 0) · deviceorientationabsolute 미지원 → unsupported (리스너 0)', () => {
    const h1 = makeSensorHarness({ overrides: { isSecureContext: false } })
    expect(h1.sensor.start()).toBe('insecure')
    expect(h1.addCalls).toBe(0)
    const h2 = makeSensorHarness({ overrides: { hasAbsoluteEvent: false } })
    expect(h2.sensor.start()).toBe('unsupported')
    expect(h2.addCalls).toBe(0)
  })

  it('stop() 은 리스너·가시성 리스너를 모두 해제하고 idle 로 돌아간다', () => {
    const h = makeSensorHarness()
    expect(h.sensor.start()).toBe('starting')
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.sensor.state).toBe('active')
    h.sensor.stop()
    expect(h.sensor.state).toBe('idle')
    expect(h.listenerCount).toBe(0)
    // 다시 켜면 새로 등록
    expect(h.sensor.start()).toBe('starting')
    expect(h.listenerCount).toBe(1)
    h.emit('deviceorientationabsolute', absEvent(20))
    expect(h.sensor.state).toBe('active')
    h.sensor.stop()
  })

  it('어댑터는 자동 권한 요청 · 저장소 · 네트워크를 쓰지 않는다(소스 검사)', () => {
    const src = readFileSync(`${root}/src/companion/compass-sensor.ts`, 'utf-8')
    // v1.1.3(F-07) — 권한 거부 감지를 위해 requestPermission 은 존재할 수 있으나 자동 호출하지 않는다:
    //  명시적 메서드 안에서만 env.requestPermission 을 부르고, start() · 검증 · 재시도 경로는 부르지 않는다.
    const body = src.slice(src.indexOf('export function createCompassSensor'))
    expect(body).toMatch(/requestPermission\(\): Promise<CompassSensorState>/)
    expect(body.match(/\.requestPermission\(\)/g) ?? []).toHaveLength(0)
    expect(body).toContain('.then(() => req())')
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|localStorage|indexedDB|setLocalStorage/)
    expect(src).not.toMatch(/from\s+['"][^'"]*glasses\/plugin/)
    expect(src).not.toMatch(/headingEngineV2|new HeadingEngine/)
    // deviceorientation 리스너는 절대 등록하지 않는다(센서 리스너는 'deviceorientationabsolute' 뿐 + 가시성 리스너)
    const listenerLiterals = [...src.matchAll(/addEventListener\(\s*'([^']+)'/g)].map((m) => m[1])
    expect(listenerLiterals).toContain('deviceorientationabsolute')
    expect(listenerLiterals.filter((x) => x === 'deviceorientation')).toHaveLength(0)
    expect(listenerLiterals.filter((x) => x === 'deviceorientationabsolute')).toHaveLength(1)
    // 기본 환경 판정 — Android UA → android · iOS UA → ios
    expect(readCompassSensorEnv({ window: {}, navigator: { userAgent: ANDROID_UA } }).platform).toBe('android')
    expect(readCompassSensorEnv({ window: {}, navigator: { userAgent: IOS_UA } }).platform).toBe('ios')
    expect(summarizePlatform(ANDROID_UA).platform).toBe('android')
  })
})

// =========================================================================== ② 자세 게이트 · 가중치 · 간섭
const FT0 = 10_000_000

function fusionInput(over: Partial<CompassFusionInput> = {}): CompassFusionInput {
  const nowMs = over.nowMs ?? FT0
  const sample: CompassFusionSample =
    'sample' in over
      ? (over.sample as CompassFusionSample)
      : { headingDeg: 90, betaDeg: 15.5, gammaDeg: 2.5, atMs: nowMs }
  return {
    enabled: true,
    screenVisible: true,
    sample,
    gpsHeadingDeg: null,
    gpsReliable: false,
    motion: 'stationary',
    speedMps: 0,
    nowMs,
    ...over,
    ...(sample ? {} : { sample: null }),
  }
}

/** 3초 히스테리시스 통과 — t0 와 t0+3000 에 같은 자세의 샘플을 넣어 handheld 로 만든다 */
function warmUpHandheld(f: CompassFusion, startMs = FT0, over: Partial<CompassFusionInput> = {}) {
  const first = f.update(fusionInput({ ...over, nowMs: startMs }), startMs)
  expect(first.handheld).toBe(false)
  const mid = f.update(fusionInput({ ...over, nowMs: startMs + COMPASS_POSE_HOLD_MS - 1 }), startMs + COMPASS_POSE_HOLD_MS - 1)
  expect(mid.handheld).toBe(false)
  const ready = f.update(fusionInput({ ...over, nowMs: startMs + COMPASS_POSE_HOLD_MS }), startMs + COMPASS_POSE_HOLD_MS)
  expect(ready.handheld).toBe(true)
  return startMs + COMPASS_POSE_HOLD_MS
}

describe('v0.9.0 ② 자세(손에 든 폰) 게이트 · STOPPED/SLOW 가중치 · 고속 보행 w_cmp=0', () => {
  it('기울기 판정 — 실기기 손 파지(β 15.5° · γ 2.5°)는 허용, 주머니(β 88°)·책상(β 2°)·옆 기울임(γ 50°)은 제외', () => {
    expect(isHandheldTilt(15.5, 2.5)).toBe(true)
    expect(isHandheldTilt(45, 0)).toBe(true)
    expect(isHandheldTilt(82, 40)).toBe(true)
    expect(isHandheldTilt(88, 2)).toBe(false) // 주머니 세로
    expect(isHandheldTilt(2, 0)).toBe(false) // 바닥/책상
    expect(isHandheldTilt(30, 50)).toBe(false) // 옆으로 크게 기울임
    expect(isHandheldTilt(null, 0)).toBe(false)
    expect(isHandheldTilt(30, null)).toBe(false)
  })

  it('3초 히스테리시스 — 그 전에는 handheld=false · w_cmp=0 (조용히 GPS fallback)', () => {
    const f = new CompassFusion()
    const r0 = f.update(fusionInput({ nowMs: FT0 }), FT0)
    expect(r0.handheld).toBe(false)
    expect(r0.weightCompass).toBe(0)
    expect(r0.engineObservation).toBeNull()
    expect(r0.poseFallback).toBe(true)
    expect(r0.calibrationHint).toBe(false) // 조용한 폴백 — 사용자에게 알리지 않는다
    const r1 = f.update(fusionInput({ nowMs: FT0 + 2999 }), FT0 + 2999)
    expect(r1.handheld).toBe(false)
    const r2 = f.update(fusionInput({ nowMs: FT0 + 3000 }), FT0 + 3000)
    expect(r2.handheld).toBe(true)
    expect(r2.situation).toBe('stopped')
    expect(r2.weightCompass).toBeCloseTo(COMPASS_W_STOPPED, 6)
    expect(r2.weightGps).toBe(0)
    expect(r2.source).toBe('compass')
    expect(r2.engineObservation?.headingDeg).toBe(90)
    expect(f.counters.poseFallbacks).toBe(1)
  })

  it('STOPPED — w_cmp 0.80 · GPS 0.00 (나침반 단독)', () => {
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f)
    // GPS course 가 있어도 정지 확정이면 GPS 가중치 0
    const r = f.update(fusionInput({ nowMs: t1 + 250, gpsHeadingDeg: 10, gpsReliable: true }), t1 + 250)
    expect(r.situation).toBe('stopped')
    expect(r.weightCompass).toBeCloseTo(0.8, 6)
    expect(r.weightGps).toBe(0)
    expect(r.source).toBe('compass')
    expect(r.engineObservation?.source).toBe('compass')
    expect(r.engineObservation?.headingDeg).toBe(90)
  })

  it('SLOW(0.3~0.7 m/s) — w_cmp 0.65 · GPS 0.25 원형 가중 평균 (R ≥ 0.65)', () => {
    const f = new CompassFusion()
    const slow = { motion: 'moving' as const, speedMps: 0.5, gpsHeadingDeg: 80, gpsReliable: true }
    const t1 = warmUpHandheld(f, FT0, { ...slow, gpsHeadingDeg: null, gpsReliable: false })
    const r = f.update(fusionInput({ ...slow, nowMs: t1 + 250 }), t1 + 250)
    expect(r.situation).toBe('slow')
    expect(r.weightCompass).toBeCloseTo(COMPASS_W_SLOW, 6)
    expect(r.weightGps).toBeCloseTo(COMPASS_W_GPS_SLOW, 6)
    expect(r.source).toBe('fused')
    const expected = circularWeightedMean([
      { deg: 90, weight: COMPASS_W_SLOW },
      { deg: 80, weight: COMPASS_W_GPS_SLOW },
    ])!
    expect(r.engineObservation!.headingDeg).toBeCloseTo(expected, 6)
    // 나침반 쪽에 더 가깝다(0.65 > 0.25)
    expect(Math.abs(shortestAngle(r.engineObservation!.headingDeg - 90))).toBeLessThan(Math.abs(shortestAngle(r.engineObservation!.headingDeg - 80)))
    expect(r.resultantR!).toBeGreaterThanOrEqual(0.65)
  })

  it('고속 보행(0.7 m/s 이상 · 정지 아님) — w_cmp = 0 (GNSS 우위 유지 · B안은 향후)', () => {
    const f = new CompassFusion()
    const fast = { motion: 'moving' as const, speedMps: 1.3, gpsHeadingDeg: 0, gpsReliable: true }
    const t1 = warmUpHandheld(f, FT0, { ...fast, gpsHeadingDeg: null, gpsReliable: false })
    const r = f.update(fusionInput({ ...fast, nowMs: t1 + 250 }), t1 + 250)
    expect(r.situation).toBe('fast')
    expect(r.weightCompass).toBe(0)
    expect(r.weightGps).toBe(0)
    expect(r.engineObservation).toBeNull()
    // 속도 미제공 + 이동 중 → 고속으로 분류(안전한 기본)
    const r2 = f.update(fusionInput({ motion: 'moving', speedMps: null, nowMs: t1 + 500 }), t1 + 500)
    expect(r2.situation).toBe('fast')
    expect(r2.engineObservation).toBeNull()
  })

  it('화면 꺼짐(screenVisible=false) → 즉시 handheld 해제 · w_cmp = 0', () => {
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f)
    const r = f.update(fusionInput({ nowMs: t1 + 250, screenVisible: false }), t1 + 250)
    expect(r.handheld).toBe(false)
    expect(r.pose).toBe('unknown')
    expect(r.weightCompass).toBe(0)
    expect(r.engineObservation).toBeNull()
    // 다시 켜져도 곧바로 handheld 가 아니다 — 3초를 다시 채워야 한다
    const r2 = f.update(fusionInput({ nowMs: t1 + 500 }), t1 + 500)
    expect(r2.handheld).toBe(false)
    const r3 = f.update(fusionInput({ nowMs: t1 + 500 + 3000 }), t1 + 500 + 3000)
    expect(r3.handheld).toBe(true)
  })

  it('극단 기울기(주머니 β 88° · 가방 β 2°) → 즉시 w_cmp = 0 · 복귀는 3초 뒤', () => {
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f)
    const pocket = f.update(
      fusionInput({ nowMs: t1 + 250, sample: { headingDeg: 90, betaDeg: 88, gammaDeg: 1, atMs: t1 + 250 } }),
      t1 + 250,
    )
    expect(pocket.handheld).toBe(false)
    expect(pocket.weightCompass).toBe(0)
    expect(pocket.engineObservation).toBeNull()
    expect(pocket.poseFallback).toBe(true)
    const flat = f.update(
      fusionInput({ nowMs: t1 + 500, sample: { headingDeg: 90, betaDeg: 2, gammaDeg: 0, atMs: t1 + 500 } }),
      t1 + 500,
    )
    expect(flat.weightCompass).toBe(0)
    // 유효 자세로 돌아와도 3초 전에는 handheld 아님
    const back = f.update(fusionInput({ nowMs: t1 + 750 }), t1 + 750)
    expect(back.handheld).toBe(false)
    expect(back.engineObservation).toBeNull()
    const later = f.update(fusionInput({ nowMs: t1 + 750 + 3000 }), t1 + 750 + 3000)
    expect(later.handheld).toBe(true)
    expect(later.weightCompass).toBeCloseTo(0.8, 6)
  })

  it('신선도 — 0.5초까지 1 · 2초에 0 (선형 감쇠) · 2초 넘으면 w_cmp = 0', () => {
    expect(compassFreshFactor(0)).toBe(1)
    expect(compassFreshFactor(COMPASS_FRESH_FULL_MS)).toBe(1)
    expect(compassFreshFactor(1250)).toBeCloseTo(0.5, 6)
    expect(compassFreshFactor(COMPASS_FRESH_ZERO_MS)).toBe(0)
    expect(compassFreshFactor(5000)).toBe(0)
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f)
    const stale = f.update(
      fusionInput({ nowMs: t1 + 250, sample: { headingDeg: 90, betaDeg: 15.5, gammaDeg: 2.5, atMs: t1 + 250 - 1000 } }),
      t1 + 250,
    )
    expect(stale.fresh).toBeCloseTo(1 - 500 / 1500, 6)
    expect(stale.weightCompass).toBeCloseTo(0.8 * stale.fresh, 6)
    expect(stale.engineObservation).not.toBeNull()
    const dead = f.update(
      fusionInput({ nowMs: t1 + 500, sample: { headingDeg: 90, betaDeg: 15.5, gammaDeg: 2.5, atMs: t1 + 500 - 2000 } }),
      t1 + 500,
    )
    expect(dead.fresh).toBe(0)
    expect(dead.weightCompass).toBe(0)
    expect(dead.engineObservation).toBeNull()
  })

  it('자기 간섭·발산 차단 — |gps − compass| > 45° 3연속 → w_cmp = 0 + 20초 쿨다운 + 폰 화면 교정 안내', () => {
    const f = new CompassFusion()
    const slow = { motion: 'moving' as const, speedMps: 0.5, gpsHeadingDeg: 200, gpsReliable: true }
    // 워밍업 중에는 GPS 관측을 빼서 발산 카운터를 오염시키지 않는다
    const t1 = warmUpHandheld(f, FT0, { ...slow, gpsHeadingDeg: null, gpsReliable: false })
    expect(Math.abs(shortestAngle(200 - 90))).toBeGreaterThan(COMPASS_DIVERGENCE_DEG)
    const r1 = f.update(fusionInput({ ...slow, nowMs: t1 + 250 }), t1 + 250)
    expect(r1.interference).toBe(false)
    expect(r1.engineObservation).not.toBeNull()
    const r2 = f.update(fusionInput({ ...slow, nowMs: t1 + 500 }), t1 + 500)
    expect(r2.interference).toBe(false)
    expect(r2.engineObservation).not.toBeNull()
    const r3 = f.update(fusionInput({ ...slow, nowMs: t1 + 750 }), t1 + 750)
    expect(r3.interference).toBe(true)
    expect(r3.weightCompass).toBe(0)
    expect(r3.engineObservation).toBeNull()
    expect(r3.calibrationHint).toBe(true)
    expect(r3.cooldownRemainingMs).toBe(COMPASS_COOLDOWN_MS)
    expect(f.counters.cooldownEntries).toBe(1)
    // 20초 쿨다운 동안은 계속 w_cmp = 0
    const during = f.update(fusionInput({ ...slow, nowMs: t1 + 750 + 19_000 }), t1 + 750 + 19_000)
    expect(during.interference).toBe(true)
    expect(during.weightCompass).toBe(0)
    expect(f.calibrationHintAt(t1 + 750 + 19_000)).toBe(true)
    // 20초 경과 후에는 다시 정상 융합
    const after = f.update(
      fusionInput({ motion: 'stationary', speedMps: 0, nowMs: t1 + 750 + COMPASS_COOLDOWN_MS + 1 }),
      t1 + 750 + COMPASS_COOLDOWN_MS + 1,
    )
    expect(after.interference).toBe(false)
    expect(after.weightCompass).toBeCloseTo(0.8, 6)
    expect(after.engineObservation).not.toBeNull()
    expect(f.calibrationHintAt(t1 + 750 + COMPASS_COOLDOWN_MS + 1)).toBe(false)
  })

  it('발산이 3연속이 아니면(2연속 뒤 일치) 쿨다운하지 않는다', () => {
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f, FT0, { motion: 'moving', speedMps: 0.5, gpsHeadingDeg: null, gpsReliable: false })
    const div = { motion: 'moving' as const, speedMps: 0.5, gpsHeadingDeg: 200, gpsReliable: true }
    f.update(fusionInput({ ...div, nowMs: t1 + 250 }), t1 + 250)
    f.update(fusionInput({ ...div, nowMs: t1 + 500 }), t1 + 500)
    const ok = f.update(fusionInput({ motion: 'moving', speedMps: 0.5, gpsHeadingDeg: 95, gpsReliable: true, nowMs: t1 + 750 }), t1 + 750)
    expect(ok.interference).toBe(false)
    expect(f.counters.cooldownEntries).toBe(0)
    const ok2 = f.update(fusionInput({ ...div, nowMs: t1 + 1000 }), t1 + 1000)
    expect(ok2.interference).toBe(false) // 리셋 뒤 1연속
  })

  it('원형 일관성 R < 0.65 → 평균 폐기 · 우선 소스(나침반 0.65 > 0.25) 단독', () => {
    const f = new CompassFusion()
    const t1 = warmUpHandheld(f, FT0, { motion: 'moving', speedMps: 0.5, gpsHeadingDeg: null, gpsReliable: false })
    // GPS 가 정반대(270°) — 1번째 발산이라 쿨다운 전
    const r = f.update(fusionInput({ motion: 'moving', speedMps: 0.5, gpsHeadingDeg: 270, gpsReliable: true, nowMs: t1 + 250 }), t1 + 250)
    expect(r.resultantR!).toBeLessThan(0.65)
    expect(r.source).toBe('compass')
    expect(r.engineObservation!.source).toBe('compass')
    expect(r.engineObservation!.headingDeg).toBe(90)
  })

  it('같은 결과를 두 번 써도 상태가 같다(순수 계산 · 누적 카운터 제외)', () => {
    const a = new CompassFusion()
    const b = new CompassFusion()
    warmUpHandheld(a)
    warmUpHandheld(b)
    const ra = a.update(fusionInput({ nowMs: FT0 + 3250 }), FT0 + 3250)
    const rb = b.update(fusionInput({ nowMs: FT0 + 3250 }), FT0 + 3250)
    expect({ ...ra }).toEqual({ ...rb })
    expect(a.counters).toEqual(b.counters)
  })
})

// =========================================================================== ③ HeadingEngine — headingRevision · 정지 15초 유예 · 2초 추종
const ET0 = 1_700_000_000_000

function movingFix(eastM: number, heading: number | null, t: number, over: Record<string, unknown> = {}) {
  return {
    lat: 35.1152 + (eastM === 0 ? 0 : 0.00001),
    lon: 129.0422 + eastM / (111320 * Math.cos((35.1152 * Math.PI) / 180)),
    heading,
    accuracy: 8,
    timestamp: ET0 + t,
    motion: 'moving' as const,
    quality: 'good' as const,
    speed: 1.2,
    ...over,
  }
}

const COBS = { headingDeg: 90, confidence: 0.8, source: 'compass' as const }

describe('v0.9.0 ③ HeadingEngine — headingRevision(위치 seq 와 분리) · 정지 15초 NORTH 유예 · 정지 중 회전 2초 추종', () => {
  it('updateCompass 는 fixSeq 를 올리지 않고 headingRevision 만 올린다 · source compass', () => {
    const eng = new HeadingEngine()
    const s0 = eng.update(movingFix(0, 0, 0), ET0)
    expect(s0.mode).toBe('tracking')
    expect(s0.fixSeq).toBe(1)
    expect(s0.headingRevision).toBe(0)
    expect(s0.source).toBe('gnss')

    const s1 = eng.updateCompass(COBS, ET0 + 1000)
    expect(s1.fixSeq).toBe(1) // 위치 seq 불변
    expect(s1.headingRevision).toBe(1)
    expect(s1.source).toBe('compass')
    expect(s1.mode).toBe('tracking')
    // 첫 90° 관측은 급회전 후보(아직 스냅 전) — 빠른 필터로 절반 넘게 다가간다
    expect(s1.snapped).toBe(false)
    expect(Math.abs(shortestAngle(s1.headingDeg! - 90))).toBeLessThan(45)
    expect(Math.abs(shortestAngle(s1.headingDeg! - 90))).toBeGreaterThan(20)
    expect(eng.compassHeadingRevision).toBe(1)
    expect(eng.compassActiveAt(ET0 + 1000)).toBe(true)
    expect(eng.compassActiveAt(ET0 + 1000 + 2000)).toBe(false) // 2초 유효

    // 두 번째 일치 관측 → 2-관측 스냅(α=1)
    const s2 = eng.updateCompass({ ...COBS }, ET0 + 1250)
    expect(s2.fixSeq).toBe(1)
    expect(s2.headingRevision).toBe(2)
    expect(s2.snapped).toBe(true)
    expect(s2.source).toBe('compass')
    expect(s2.headingDeg).toBeCloseTo(90, 3)

    const s3 = eng.updateCompass({ headingDeg: 92, confidence: 0.8, source: 'fused' }, ET0 + 1500)
    expect(s3.fixSeq).toBe(1)
    expect(s3.headingRevision).toBe(3)
    expect(s3.source).toBe('fused')
    expect(Math.abs(shortestAngle(s3.headingDeg! - 92))).toBeLessThan(2)
  })

  it('정지 15초 NORTH 해제 — 나침반 관측이 없으면 NORTH, 유효한 동안은 유예한다', () => {
    // 대조군: 나침반 없음
    const a = new HeadingEngine()
    a.update(movingFix(0, 0, 0), ET0)
    a.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    expect(a.stationaryStart).toBe(ET0 + 1000)
    const tickA = a.tick(ET0 + 1000 + HEADING_STATIONARY_RELEASE_MS)
    expect(tickA?.mode).toBe('north')
    expect(a.headingDeg).toBeNull()

    // 나침반 있음 — 1.5초부터 250ms 마다 관측
    const b = new HeadingEngine()
    b.update(movingFix(0, 0, 0), ET0)
    b.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    for (let t = 1500; t <= 16_000; t += 250) {
      b.updateCompass(COBS, ET0 + t)
    }
    // 16초 지점(정지 15초 경과)에도 NORTH 가 아니다
    expect(b.mode).toBe('tracking')
    expect(b.headingDeg).toBeCloseTo(90, 1)
    expect(b.tick(ET0 + 16_500)).toBeNull() // 유효 기간(마지막 관측 + 2초) 안 — 아무 변화 없음
    expect(b.mode).toBe('tracking')
    // 관측이 끊겨 유효 기간이 지나면 기존 GNSS 규칙(정지 15초)으로 즉시 NORTH
    expect(b.tick(ET0 + 18_100)?.mode).toBe('north')
    expect(b.headingDeg).toBeNull()
  })

  it('endCompass(무효화) — 정지 15초가 지났으면 즉시 NORTH 로 복귀', () => {
    const eng = new HeadingEngine()
    eng.update(movingFix(0, 0, 0), ET0)
    eng.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    for (let t = 1500; t <= 16_000; t += 250) eng.updateCompass(COBS, ET0 + t)
    expect(eng.mode).toBe('tracking')
    const out = eng.endCompass(ET0 + 16_100)
    expect(out?.mode).toBe('north')
    expect(eng.headingDeg).toBeNull()
  })

  it('정지 중 90° 몸 회전 — 2초 안에 화살표 방향이 따라오고(스냅 포함) 반대 방향 고착 0', () => {
    const eng = new HeadingEngine()
    eng.update(movingFix(0, 0, 0), ET0)
    eng.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    eng.updateCompass({ headingDeg: 0, confidence: 0.8, source: 'compass' }, ET0 + 1500)
    expect(eng.headingDeg).toBeCloseTo(0, 1)

    // 4 Hz 관측으로 90° 회전 (시작 ET0+2000)
    let snapped = false
    let t = ET0 + 2000
    for (let i = 0; i < 8; i++) {
      const s = eng.updateCompass({ headingDeg: 90, confidence: 0.8, source: 'compass' }, t)
      if (s.snapped) snapped = true
      t += 250
    }
    expect(snapped).toBe(true)
    expect(Math.abs(shortestAngle(eng.headingDeg! - 90))).toBeLessThan(1)
    // 2초 예산: ET0+2000 부터 ET0+4000 안에 도달
    expect(t).toBeLessThanOrEqual(ET0 + 2000 + 2000 + 250)

    // 180° 유턴 — 첫 관측에서 임의의 중간 방향을 만들지 않고, 두 번째 일치 관측에서 스냅(고착 0)
    const first = eng.updateCompass({ headingDeg: 270, confidence: 0.8, source: 'compass' }, t)
    expect(first.headingDeg).toBeCloseTo(90, 1) // 첫 관측은 방향을 움직이지 않는다
    const second = eng.updateCompass({ headingDeg: 270, confidence: 0.8, source: 'compass' }, t + 250)
    expect(second.snapped).toBe(true)
    expect(second.snapKind).toBe('reversal')
    expect(eng.headingDeg).toBeCloseTo(270, 1)
  })

  it('부드러운 연속 회전 — 2초 동안 90° 를 천천히 돌면 지연이 작고 2초 안에 수렴', () => {
    const eng = new HeadingEngine()
    eng.update(movingFix(0, 0, 0), ET0)
    eng.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    eng.updateCompass({ headingDeg: 0, confidence: 0.8, source: 'compass' }, ET0 + 1500)
    let t = ET0 + 2000
    for (let i = 1; i <= 8; i++) {
      // 2초에 걸쳐 11.25° 씩 회전
      eng.updateCompass({ headingDeg: 11.25 * i, confidence: 0.8, source: 'compass' }, t)
      t += 250
    }
    expect(Math.abs(shortestAngle(eng.headingDeg! - 90))).toBeLessThan(15) // 진행 중 지연 15° 미만
    // 회전이 멈추고 2관측(0.5초) 안에 5° 이내로 수렴
    eng.updateCompass({ headingDeg: 90, confidence: 0.8, source: 'compass' }, t)
    eng.updateCompass({ headingDeg: 90, confidence: 0.8, source: 'compass' }, t + 250)
    expect(Math.abs(shortestAngle(eng.headingDeg! - 90))).toBeLessThan(5)
  })

  it('신뢰도 < 0.5 관측은 방향을 바꾸지 않고 유효 기간도 연장하지 않는다', () => {
    const eng = new HeadingEngine()
    eng.update(movingFix(0, 0, 0), ET0)
    eng.updateCompass(COBS, ET0 + 1000)
    const before = eng.headingDeg
    const s = eng.updateCompass({ headingDeg: 250, confidence: 0.3, source: 'compass' }, ET0 + 2500)
    expect(s.headingDeg).toBe(before)
    expect(eng.compassActiveAt(ET0 + 1000 + 2000)).toBe(false)
  })

  it('NORTH 최소 유지 1.5초 뒤 나침반 관측으로 즉시 재획득(TRACKING)', () => {
    const eng = new HeadingEngine()
    eng.update(movingFix(0, 0, 0), ET0)
    eng.update(movingFix(0, 0, 1000, { motion: 'stationary', speed: 0 }), ET0 + 1000)
    eng.tick(ET0 + 16_000)
    expect(eng.mode).toBe('north')
    const early = eng.updateCompass(COBS, ET0 + 16_000 + 500)
    expect(early.mode).toBe('north') // 최소 유지 1.5초 전
    const ok = eng.updateCompass(COBS, ET0 + 16_000 + 1600)
    expect(ok.mode).toBe('tracking')
    expect(ok.headingDeg).toBeCloseTo(90, 1)
  })
})

// =========================================================================== ④ opt-in 설정 저장소 (기본 OFF)
describe('v0.9.0 ④ CompassSettingsStore — 기본 OFF · 선택 여부만 저장', () => {
  it('저장값이 없으면 기본 false(OFF) — load() 만으로 켜지지 않는다', async () => {
    const storage = createMemoryCompassStorage()
    const store = new CompassSettingsStore(storage)
    expect(store.enabled).toBe(false)
    await store.load()
    expect(store.enabled).toBe(false)
    expect(storage.dump()).toEqual({})
  })

  it('setEnabled(true) → tn.heading.v1.compassEnabled = "1" + 1회성 안내 완료 플래그 · setEnabled(false) → 빈 값', async () => {
    const storage = createMemoryCompassStorage()
    const store = new CompassSettingsStore(storage)
    await store.setEnabled(true)
    expect(store.enabled).toBe(true)
    // v1.1.3(F-02) — 다시 켜면 1회성 복구 안내도 자동으로 완료된다(로컬 1비트 플래그)
    expect(store.recoveryNoticeDone).toBe(true)
    expect(storage.dump()).toEqual({ [COMPASS_STORAGE_KEY]: '1', [COMPASS_RECOVERY_NOTICE_KEY]: '1' })
    expect(COMPASS_STORAGE_KEY).toBe('tn.heading.v1.compassEnabled')
    const store2 = new CompassSettingsStore(storage)
    await store2.load()
    expect(store2.enabled).toBe(true)
    expect(store2.recoveryNoticeDone).toBe(true)
    const ok = await store2.setEnabled(false)
    expect(ok).toBe(true)
    expect(store2.enabled).toBe(false)
    // 꺼짐으로 저장해도 '다시 켰었다'는 안내 완료 표시는 남는다 — 자동 ON 복원은 없다
    expect(storage.dump()).toEqual({ [COMPASS_STORAGE_KEY]: '', [COMPASS_RECOVERY_NOTICE_KEY]: '1' })
    // 다른 값('0'·'true' 등)은 OFF 로 읽는다
    storage.dump()
    await storage.setLocalStorage!(COMPASS_STORAGE_KEY, 'true')
    await store2.load()
    expect(store2.enabled).toBe(false)
  })

  it('host 저장 실패(false) → false 반환 · host 읽기/쓰기 예외에도 메모리로 버틴다', async () => {
    const failing = { setLocalStorage: async () => false, getLocalStorage: async () => '' }
    const store = new CompassSettingsStore(failing)
    expect(await store.setEnabled(true)).toBe(false)
    expect(store.storageKind).toBe('failed')
    const throwing = {
      setLocalStorage: async () => {
        throw new Error('boom')
      },
      getLocalStorage: async () => {
        throw new Error('boom')
      },
    }
    const store2 = new CompassSettingsStore(throwing)
    await store2.load()
    expect(store2.enabled).toBe(false)
  })
})

// =========================================================================== ⑤ 폰 `방향` 섹션 UI · 5개 국어 · 44px · aria
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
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
  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null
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
  replaceChildren(...nodes: FakeEl[]): void {
    this.children = []
    for (const n of nodes) this.appendChild(n)
  }
  remove(): void {
    this.parent?.removeChild(this)
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null
  }
  addEventListener(type: string, cb: (e?: unknown) => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  emit(type: string): void {
    for (const cb of this.listeners[type] ?? []) cb()
  }
  click(): void {
    this.emit('click')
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
  allByClass(cls: string): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (e: FakeEl): void => {
      if (e.className.split(/\s+/).includes(cls)) out.push(e)
      for (const c of e.children) walk(c)
    }
    walk(this)
    return out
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

describe('v0.9.0 ⑤ 폰 `방향` 섹션 — 기본 OFF · aria · 5개 국어 · 44px', () => {
  it('마운트 시 토글은 OFF(체크 안 됨) · 문구 4종 그대로 · aria-label = 토글 이름', () => {
    const store = new CompassSettingsStore(null)
    const wrap = new FakeEl('div')
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, { lang: 'ko', settings: store })
    const sec = wrap.byClass('tn-heading')!
    expect(sec.attrs['aria-label']).toBe('방향')
    expect(sec.byClass('tn-heading-title')!.textContent).toBe('방향')
    const box = sec.byClass('tn-heading-toggle') as unknown as FakeEl
    expect(box.type).toBe('checkbox')
    expect(box.checked).toBe(false)
    expect(box.disabled).toBe(false)
    expect(box.attrs['aria-label']).toBe('나침반 방향 사용')
    expect(sec.byClass('tn-heading-toggle-text')!.textContent).toBe('나침반 방향 사용')
    expect(sec.byClass('tn-heading-desc')!.textContent).toBe('제자리에서 돌 때도 방향을 알려 드릴게요')
    expect(sec.byClass('tn-heading-battery')!.textContent).toBe('나침반을 켜면 배터리를 조금 더 써요')
    expect(sec.byClass('tn-heading-fallback')!.textContent).toBe('GPS 방향만으로 계속 동작해요')
    expect(sec.byClass('tn-heading-calibration')!.textContent).toBe('폰을 8자 모양으로 움직여 보세요')
    expect(sec.byClass('tn-heading-fallback')!.hidden).toBe(true)
    expect(sec.byClass('tn-heading-calibration')!.hidden).toBe(true)
    view.destroy()
    expect(wrap.children).toHaveLength(0)
  })

  it('체크(제스처) → onToggle(true) · 설정 저장 · 해제 → onToggle(false)', () => {
    const store = new CompassSettingsStore(null)
    const calls: boolean[] = []
    const wrap = new FakeEl('div')
    mountPhoneHeadingSettings(wrap as unknown as HTMLElement, {
      lang: 'ko',
      settings: store,
      onToggle: (on) => {
        calls.push(on)
        void store.setEnabled(on)
      },
    })
    const box = wrap.byClass('tn-heading-toggle') as unknown as FakeEl
    box.checked = true
    box.emit('change')
    expect(calls).toEqual([true])
    expect(store.enabled).toBe(true)
    expect(box.checked).toBe(true)
    box.checked = false
    box.emit('change')
    expect(calls).toEqual([true, false])
    expect(store.enabled).toBe(false)
    expect(box.checked).toBe(false)
  })

  it('거부·미지원(iOS 등) → 토글은 OFF 로 되돌아가고 GPS 폴백 문구만 보인다(오류 0)', () => {
    const store = new CompassSettingsStore(null)
    let status: PhoneHeadingStatus = { sensorState: 'unsupported', calibrationHint: false }
    const wrap = new FakeEl('div')
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, {
      lang: 'ko',
      settings: store,
      getStatus: () => status,
    })
    view.refresh()
    const box = wrap.byClass('tn-heading-toggle') as unknown as FakeEl
    expect(box.checked).toBe(false)
    expect(wrap.byClass('tn-heading-fallback')!.hidden).toBe(false)
    for (const st of ['denied', 'insecure', 'ios-disabled'] as CompassSensorState[]) {
      status = { sensorState: st }
      view.refresh()
      expect(wrap.byClass('tn-heading-fallback')!.hidden, st).toBe(false)
    }
    // 정상 가동 중에는 폴백 문구 없음
    status = { sensorState: 'active' }
    void store.setEnabled(true)
    view.refresh()
    expect(wrap.byClass('tn-heading-fallback')!.hidden).toBe(true)
    expect(box.checked).toBe(true)
  })

  it('8자 교정 안내는 간섭(쿨다운) 중 켜져 있을 때만 폰 화면에 보인다', () => {
    const store = new CompassSettingsStore(null)
    void store.setEnabled(true)
    let status: PhoneHeadingStatus = { sensorState: 'active', calibrationHint: false }
    const wrap = new FakeEl('div')
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, {
      lang: 'ko',
      settings: store,
      getStatus: () => status,
    })
    expect(wrap.byClass('tn-heading-calibration')!.hidden).toBe(true)
    status = { sensorState: 'active', calibrationHint: true }
    view.refresh()
    expect(wrap.byClass('tn-heading-calibration')!.hidden).toBe(false)
    expect(wrap.byClass('tn-heading-calibration')!.textContent).toBe('폰을 8자 모양으로 움직여 보세요')
    // 꺼져 있으면 안내하지 않는다
    void store.setEnabled(false)
    view.refresh()
    expect(wrap.byClass('tn-heading-calibration')!.hidden).toBe(true)
  })

  it('5개 국어 문구 — 무새 원문 표(토글·설명·거부 안내)와 REPORT 배터리·교정 문구 그대로', () => {
    const expected: Record<string, { toggle: string; desc: string; fallback: string; calibration: string }> = {
      ko: { toggle: '나침반 방향 사용', desc: '제자리에서 돌 때도 방향을 알려 드릴게요', fallback: 'GPS 방향만으로 계속 동작해요', calibration: '폰을 8자 모양으로 움직여 보세요' },
      en: { toggle: 'Use compass', desc: 'Direction even when standing still', fallback: 'GPS direction only', calibration: 'Move your phone in a figure eight' },
      ja: { toggle: 'コンパスを使う', desc: 'その場で回っても方向を表示', fallback: 'GPS方向のみで動作', calibration: 'スマホを8の字に動かしてください' },
      'zh-Hans': { toggle: '使用指南针', desc: '站着转身也能显示方向', fallback: '仅用GPS方向', calibration: '请将手机按8字形移动' },
      'zh-Hant': { toggle: '使用指南針', desc: '站著轉身也能顯示方向', fallback: '僅用GPS方向', calibration: '請將手機按8字形移動' },
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      const T = phoneHeadingText(lang)
      expect(T.toggleLabel, lang).toBe(expected[lang].toggle)
      expect(T.desc, lang).toBe(expected[lang].desc)
      expect(T.fallback, lang).toBe(expected[lang].fallback)
      expect(T.calibration, lang).toBe(expected[lang].calibration)
      expect(T.battery.trim().length, lang).toBeGreaterThan(0)
      expect(T.privacy.trim().length, lang).toBeGreaterThan(0)
      const store = new CompassSettingsStore(null)
      const wrap = new FakeEl('div')
      mountPhoneHeadingSettings(wrap as unknown as HTMLElement, { lang, settings: store })
      expect(wrap.byClass('tn-heading-desc')!.textContent, lang).toBe(expected[lang].desc)
      expect(wrap.byClass('tn-heading-toggle')!.attrs['aria-label'], lang).toBe(expected[lang].toggle)
      expect(wrap.byClass('tn-heading-fallback')!.textContent, lang).toBe(expected[lang].fallback)
      expect(PHONE_HEADING_TEXT[lang as keyof typeof PHONE_HEADING_TEXT]).toBe(T)
    }
  })

  it('CSS — .tn-heading 토글 44px · 테마 토큰만 · hidden 규칙', () => {
    expect(cssRule('.tn-heading-toggle-label')).toMatch(/min-height\s*:\s*44px/)
    expect(cssRule('.tn-heading')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(cssRule('.tn-heading')).toMatch(/border\s*:[^;]*var\(--tn-border-strong\)/)
    expect(cssRule('.tn-heading-toggle-label')).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(cssRule('.tn-heading-toggle')).toMatch(/accent-color\s*:\s*var\(--tn-accent\)/)
    expect(cssRule('.tn-heading-fallback')).toMatch(/color\s*:\s*var\(--tn-warn\)/)
    expect(cssRule('.tn-heading-fallback[hidden]')).toMatch(/display\s*:\s*none/)
    expect(cssRule('.tn-heading-calibration')).toMatch(/color\s*:\s*var\(--tn-warn\)/)
    expect(cssRule('.tn-heading-calibration[hidden]')).toMatch(/display\s*:\s*none/)
  })

  it('안경 문구 `폰 나침반` — 5개 국어 그대로 · 156px(dirBasis) 안', () => {
    const expected: Record<string, string> = { ko: '폰 나침반', en: 'Compass', ja: 'コンパス', 'zh-Hans': '手机指南针', 'zh-Hant': '手機指南針' }
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(t(lang, 'basisCompass')).toBe(expected[lang])
      expect(textWidthPx(expected[lang]), `${lang} ${expected[lang]}`).toBeLessThanOrEqual(156)
      expect(fitLinePx(expected[lang], 156)).toBe(expected[lang])
    }
  })

  it('phone-diag 통합 — `방향` 섹션이 도보 경로 설정과 피드백 사이에 마운트되고 refreshHeading 이 동작한다', () => {
    const store = new CompassSettingsStore(null)
    const rootEl = new FakeEl('div')
    const view = mountPhoneDiag(rootEl as unknown as HTMLElement, {
      onRetry: () => {},
      lang: 'ko',
      heading: { settings: store, lang: 'ko', getStatus: () => ({ sensorState: 'idle' }) },
    })
    const wrap = rootEl.byClass('tn-heading')
    expect(wrap).not.toBeNull()
    expect(wrap!.textContent).toContain('나침반 방향 사용')
    view.refreshHeading()
    view.update({
      version: APP_VERSION,
      bridge: { status: 'ok', attempts: 1, elapsedMs: 10, error: null },
      plugin: { ...createPluginDiag(), compassCalibrationHint: true, compassEnabled: true, compassSensorState: 'active' },
      bootErrors: [],
      startedAt: 1,
      updatedAt: 2,
    })
    view.destroy()
  })
})

// =========================================================================== ⑥ plugin 통합 — 기본 OFF · 원시 heading 불변 · `폰 나침반` 표시
const NOW0 = new Date('2026-12-29T05:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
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

function eastPoint(eastM: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + eastM / (111320 * Math.cos((BASE.lat * Math.PI) / 180)) }
}

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as any[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      return 0
    },
    async rebuildPageContainer(c: unknown) {
      calls.rebuild.push(c)
      return true
    },
    async textContainerUpgrade(c: unknown) {
      calls.upgrade.push(c)
      return true
    },
    async updateImageRawData(d: unknown) {
      calls.image.push(d)
      return 0
    },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => undefined
    },
    async shutDownPageContainer(mode?: number) {
      calls.shutdown.push(mode ?? 0)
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
  return { bridge, calls, loc: (l: any) => locCb?.({ accuracy: 8, ...l }) }
}

async function setup(opts: { flags?: Record<string, boolean>; renderTiers?: any } = {}) {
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
    ...(opts.renderTiers ? { renderTiers: opts.renderTiers } : {}),
    ...(opts.flags ? { flags: opts.flags as any } : {}),
    routingSettings: store,
    routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  return {
    fb,
    plugin,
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

function compassSample(nowMs: number, headingDeg: number, over: Partial<CompassSample> = {}): CompassSample {
  return { headingDeg, alphaDeg: wrap360(360 - headingDeg), betaDeg: 15.5, gammaDeg: 2.5, screenAngleDeg: 0, atMs: nowMs, ...over }
}

/** 이동 → 정지 확정(6초 무이동) 상태로 만든다 — GNSS heading 0 · tracking */
async function driveToStopped(s: Awaited<ReturnType<typeof setup>>): Promise<void> {
  s.fb.loc({ ...eastPoint(0), heading: 0, speed: 1.2, timestamp: s.nowMs() })
  await sleep(10)
  s.advance(1000)
  s.fb.loc({ ...eastPoint(10), heading: 0, speed: 1.2, timestamp: s.nowMs() })
  await sleep(10)
  expect(s.plugin.snapshot().heading!).toBeCloseTo(0, 1)
  // 같은 자리 고정 fix 로 추정기 위치를 수렴시킨 뒤(EMA) 7초 뒤 다시 고정 fix → motion 'stationary'
  s.advance(1000)
  s.fb.loc({ ...eastPoint(10), heading: 0, speed: 0, timestamp: s.nowMs() })
  await sleep(10)
  s.advance(1000)
  s.fb.loc({ ...eastPoint(10), heading: 0, speed: 0, timestamp: s.nowMs() })
  await sleep(10)
  s.advance(7000)
  s.fb.loc({ ...eastPoint(10), heading: 0, speed: 0, timestamp: s.nowMs() })
  await sleep(15)
  expect(s.plugin.snapshot().navMotion).toBe('stationary')
  // 정지 확정 뒤 GNSS 관측은 옛 course 반복(stale)으로 무효 → HOLD(최근 방향 유지) — 기존 v0.8.1 동작
  expect(['tracking', 'hold']).toContain(s.plugin.snapshot().headingMode)
}

describe('v0.9.0 ⑥ plugin 통합 — 기본 OFF · 원시 fix.heading 불변 · `폰 나침반` 표시 · 교정 진단', () => {
  it('기본은 compassEnabled=false — 나침반 샘플이 와도 방향·headingRevision 이 변하지 않는다', async () => {
    expect(DEFAULT_FEATURE_FLAGS.compassFusionV1).toBe(true) // 코드 게이트 활성
    const s = await setup()
    await toMove(s.plugin)
    expect(s.plugin.snapshot().compassEnabled).toBe(false)
    const before = s.plugin.snapshot().heading!
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 20; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 200))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().heading!).toBeCloseTo(before, 1)
    expect(s.plugin.snapshot().compassHeadingRevision).toBe(0)
    expect(s.plugin.snapshot().compassSource).not.toBe('compass')
    // diag 기본값
    const d = createPluginDiag()
    expect(d.compassEnabled).toBe(false)
    expect(d.compassEventsReceived).toBe(0)
    expect(d.compassEventsRejected).toBe(0)
    expect(d.compassCooldownCount).toBe(0)
    expect(d.compassPoseFallbackCount).toBe(0)
    expect(d.compassHeadingRevision).toBe(0)
  })

  it('롤백 플래그 compassFusionV1=false → setCompassEnabled(true) 도 무시(기존 GNSS 경로 그대로)', async () => {
    const s = await setup({ flags: { compassFusionV1: false } })
    await toMove(s.plugin)
    s.plugin.setCompassEnabled(true)
    expect(s.plugin.snapshot().compassEnabled).toBe(false)
    await driveToStopped(s)
    s.plugin.onCompassSensorState('active')
    s.plugin.onCompassSample(compassSample(s.nowMs(), 200))
    await sleep(10)
    expect(s.plugin.snapshot().compassHeadingRevision).toBe(0)
  })

  it('정지 + 손에 든 폰: STOPPED 나침반 단독 → 방향 추종 · dirBasis `폰 나침반` · 원시 fix.heading 불변', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await driveToStopped(s)

    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('active')
    expect(s.plugin.snapshot().compassEnabled).toBe(true)

    // 3초 히스테리시스 — 250ms 간격 13회 (3.0초) 동안은 아직 handheld 아님
    for (let i = 0; i < 12; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 200))
      s.advance(250)
    }
    await sleep(5)
    expect(s.plugin.snapshot().compassSituation).toBe('stopped')
    expect(s.plugin.snapshot().compassPoseState).not.toBe('handheld')
    expect(s.plugin.snapshot().compassHeadingRevision).toBe(0)

    // 3초 경과 뒤 handheld → 나침반 관측 주입(2관측이면 90°/180° 스냅 규칙으로 수렴)
    for (let i = 0; i < 4; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 200))
      s.advance(250)
    }
    await sleep(15)
    expect(s.plugin.snapshot().compassPoseState).toBe('handheld')
    expect(s.plugin.snapshot().compassSource).toBe('compass')
    expect(s.plugin.snapshot().heading!).toBeCloseTo(200, 0)
    expect(s.plugin.snapshot().compassHeadingRevision).toBeGreaterThan(0)
    const revAtStart = s.plugin.snapshot().compassHeadingRevision

    // 안경 dirBasis = `폰 나침반` (새 배지 없음 — 텍스트만)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirBasis')).toBe('폰 나침반')
    expect(spec.texts.map((x) => x.name)).not.toContain('compassBadge')

    // 정지 중 새 위치 fix 가 원시 heading 30 을 실어도 — 원시 값은 그대로 보존되고 융합 방향은 나침반을 따른다
    s.advance(1000)
    s.fb.loc({ ...eastPoint(10), heading: 30, speed: 0, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().location!.heading).toBe(30) // 원시 fix.heading 불변(덮어쓰기 0)
    expect(s.plugin.snapshot().heading!).toBeCloseTo(200, 0) // 융합은 나침반 단독
    expect(s.plugin.snapshot().compassSource).toBe('compass')
    expect(s.plugin.snapshot().compassHeadingRevision).toBeGreaterThan(revAtStart)

    // 진단 카운터가 채워진다
    const d = s.plugin.getDiagnostics()
    expect(d.compassEnabled).toBe(true)
    expect(d.compassHeadingRevision).toBeGreaterThan(0)
    expect(d.compassPoseState).toBe('handheld')
    expect(d.compassSituation).toBe('stopped')
  })

  it('주머니(극단 기울기) → 즉시 폴백 · `폰 나침반` 표시 해제 · 정지 15초 뒤 NORTH', async () => {
    const s = await setup({ renderTiers: { fastMs: 0, dialMs: 0, sketchMs: 5000 } })
    await toMove(s.plugin)
    await driveToStopped(s)
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().compassPoseState).toBe('handheld')
    expect(s.plugin.snapshot().compassSource).toBe('compass')
    expect(textOf(s.plugin.buildSpec(), 'dirBasis')).toBe('폰 나침반')

    // 주머니: beta 88° → 즉시 handheld 해제(3초 기다리지 않는다)
    s.plugin.onCompassSample(compassSample(s.nowMs(), 120, { betaDeg: 88 }))
    await sleep(10)
    expect(s.plugin.snapshot().compassPoseState).not.toBe('handheld')
    expect(s.plugin.getDiagnostics().compassPoseFallbackCount).toBeGreaterThan(0)
    // 방향 기준 표시는 더 이상 `폰 나침반` 이 아니다
    expect(textOf(s.plugin.buildSpec(), 'dirBasis')).not.toBe('폰 나침반')
    // 정지 확정(+?) 뒤 15초를 지나 새 fix 가 들어오면 기존 GNSS 규칙대로 NORTH
    s.advance(15_000)
    s.fb.loc({ ...eastPoint(10), heading: 0, speed: 0, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().headingMode).toBe('north')
    expect(textOf(s.plugin.buildSpec(), 'dirBasis')).toBe('북쪽 기준')
  })

  it('화면 꺼짐(paused) → 즉시 폴백 · 다시 보이면 재개(토글은 그대로)', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await driveToStopped(s)
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().compassSource).toBe('compass')
    s.plugin.onCompassSensorState('paused')
    expect(s.plugin.snapshot().compassEnabled).toBe(true)
    expect(s.plugin.snapshot().compassSource).not.toBe('compass')
    // 다시 visible
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().compassSource).toBe('compass')
  })

  it('토글 OFF → 즉시 기존 GNSS 상태로 복귀 · 진단 compassEnabled=false', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await driveToStopped(s)
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    expect(s.plugin.snapshot().compassSource).toBe('compass')
    s.plugin.setCompassEnabled(false)
    await sleep(10)
    expect(s.plugin.snapshot().compassEnabled).toBe(false)
    expect(s.plugin.snapshot().compassSource).not.toBe('compass')
    expect(s.plugin.getDiagnostics().compassEnabled).toBe(false)
    // 다음 나침반 샘플은 무시된다
    const rev = s.plugin.snapshot().compassHeadingRevision
    s.plugin.onCompassSample(compassSample(s.nowMs(), 300))
    await sleep(5)
    expect(s.plugin.snapshot().compassHeadingRevision).toBe(rev)
  })

  it('화면 꺼짐·쿨다운 등 폴백 중에는 아무 사용자 알림 배너가 안경에 없다(조용한 폴백)', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await driveToStopped(s)
    s.plugin.setCompassEnabled(true)
    s.plugin.onCompassSensorState('active')
    for (let i = 0; i < 16; i++) {
      s.plugin.onCompassSample(compassSample(s.nowMs(), 120))
      s.advance(250)
    }
    await sleep(10)
    const before = s.plugin.buildSpec().texts.map((x) => x.content)
    s.plugin.onCompassSensorState('paused')
    await sleep(15)
    const after = s.plugin.buildSpec().texts
    // 폴백 안내 문구가 새로 끼어들지 않는다 — 상태 문구만 기존 규칙(잠시 멈춤 등) 유지
    for (const word of ['나침반', 'GPS 방향만', '8자', '보정']) {
      expect(after.some((x) => x.content.includes(word) && !before.includes(x.content))).toBe(false)
    }
  })

  it('v0.8.1/v0.8.2 무회귀 — 기본 설정에서 GNSS heading 엔진 동작·센서 프로브 카드 소스 유지', async () => {
    // compassEnabled 기본 false 상태에서 GNSS 90° 회전 2-fix 스냅은 기존과 같다
    const s = await setup()
    await toMove(s.plugin)
    s.fb.loc({ ...eastPoint(0), heading: 0, speed: 1.2, timestamp: s.nowMs() })
    await sleep(10)
    s.advance(1000)
    s.fb.loc({ ...eastPoint(6), heading: 90, speed: 1.2, timestamp: s.nowMs() })
    await sleep(10)
    s.advance(1000)
    s.fb.loc({ ...eastPoint(12), heading: 90, speed: 1.2, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().headingMode).toBe('tracking')
    expect(s.plugin.snapshot().heading!).toBeCloseTo(90, 1)
    expect(s.plugin.getDiagnostics().compassHeadingRevision).toBe(0)
    // v0.8.2 수동 센서 프로브 카드는 진단 화면에 그대로 남아 있다
    const probeSrc = readFileSync(`${root}/src/phone-compass-probe.ts`, 'utf-8')
    expect(probeSrc).toContain("startBtn: '나침반 센서 테스트'")
    const diagSrc = readFileSync(`${root}/src/phone-diag.ts`, 'utf-8')
    expect(diagSrc).toContain('mountPhoneCompassProbe')
    expect(diagSrc).toContain('mountPhoneHeadingSettings')
    // plugin 은 compass-probe(0단계 프로브)를 import 하지 않는다(프로브 카드는 별도 격리 유지)
    const pluginSrc = readFileSync(`${root}/src/glasses/plugin.ts`, 'utf-8')
    expect(pluginSrc).not.toMatch(/from\s+['"][^'"]*compass-probe/)
    expect(pluginSrc).not.toMatch(/phone-compass-probe/)
  })
})
