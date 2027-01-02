/**
 * v0.8.2 — 0단계 WebView 센서 프로브 회귀 테스트.
 *
 *  - iOS `requestPermission` 허용/거부/오류 · Android `deviceorientationabsolute` · 평문 `deviceorientation`
 *  - 미지원 환경 · 비-secure context · 이벤트 없음 · 취소
 *  - 자동 권한 요청 0회 · 거부 뒤 재요청 0회 · 리스너 정리
 *  - 요약 통계(샘플 수 · 평균 Hz · absolute 비율 · accuracy · 범위 · 간격/연속 누락)
 *  - 원시 JSON — 개인 식별 정보(원문 UA) 없음 · 다운샘플 상한
 *  - v0.8.1 `HeadingEngine` 불간섭(같은 입력 → 같은 결과) · `compassFusionV1` 기본 false
 *  - 폰 진단 화면 통합 · 5개 국어 · 44px · aria-label
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_VERSION, DEFAULT_FEATURE_FLAGS } from '../src/config.ts'
import { createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { HeadingEngine } from '../src/core/heading/engine.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import {
  COMPASS_PROBE_TEXT,
  compassProbeText,
  mountPhoneCompassProbe,
} from '../src/phone-compass-probe.ts'
import {
  COMPASS_PROBE_MAX_JSON_SAMPLES,
  createCompassProbe,
  probeJson,
  readCompassProbeEnv,
  summarizeCompassProbe,
  summarizePlatform,
  type CompassProbeEnv,
  type CompassProbeResult,
  type CompassProbeSample,
  type DeviceOrientationLike,
} from '../src/companion/compass-probe.ts'

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 EvenApp'
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-S938N Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const root = fileURLToPath(new URL('..', import.meta.url))
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')
const css = (indexHtml.match(/<style>([\s\S]*?)<\/style>/) ?? ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, '')
const cssRule = (selector: string): string => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

interface HarnessOpts {
  durationMs?: number
  overrides?: Partial<CompassProbeEnv>
}

function makeHarness(opts: HarnessOpts = {}) {
  let nowMs = 0
  const listenerMap = new Map<string, Set<(e: DeviceOrientationLike) => void>>()
  let addCalls = 0
  let removeCalls = 0
  const target = {
    addEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      addCalls++
      let set = listenerMap.get(type)
      if (!set) {
        set = new Set()
        listenerMap.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
      removeCalls++
      listenerMap.get(type)?.delete(fn)
    },
  }
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let nextTimer = 1
  const env: CompassProbeEnv = {
    isSecureContext: true,
    hasDeviceOrientationEvent: true,
    hasRequestPermission: false,
    hasAbsoluteEvent: true,
    hasDeviceMotionEvent: true,
    target,
    now: () => nowMs,
    userAgent: ANDROID_UA,
    screenOrientationAngle: 0,
    appVersion: APP_VERSION,
    ...opts.overrides,
  }
  const probe = createCompassProbe({
    env,
    durationMs: opts.durationMs ?? 1000,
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
    probe,
    env,
    get addCalls() {
      return addCalls
    },
    get removeCalls() {
      return removeCalls
    },
    get listenerCount() {
      let n = 0
      for (const set of listenerMap.values()) n += set.size
      return n
    },
    listenerTypes() {
      return [...listenerMap.entries()].filter(([, s]) => s.size > 0).map(([t]) => t).sort()
    },
    advance(ms: number) {
      nowMs += ms
    },
    fire(type: string, e: DeviceOrientationLike) {
      for (const fn of listenerMap.get(type) ?? []) fn(e)
    },
    /** 예약된 타이머(측정 종료)를 지금 실행 */
    complete() {
      const pending = [...timers.entries()]
      timers.clear()
      for (const [, t] of pending) t.fn()
    },
    pendingTimerCount() {
      return timers.size
    },
  }
}

/** 측정 중 10 Hz 샘플을 n개 보낸다(간격 = stepMs) */
function emitStream(
  h: ReturnType<typeof makeHarness>,
  type: 'deviceorientationabsolute' | 'deviceorientation',
  n: number,
  stepMs: number,
  event: (i: number) => DeviceOrientationLike,
  opts: { advance?: (ms: number) => void } = {},
): void {
  for (let i = 0; i < n; i++) {
    h.fire(type, event(i))
    if (i < n - 1) h.advance(stepMs)
  }
}

function sample(over: Partial<CompassProbeSample> = {}): CompassProbeSample {
  return {
    t: 0,
    src: 'abs',
    alpha: 10,
    beta: 45,
    gamma: 0,
    absolute: true,
    webkitCompassHeading: null,
    webkitCompassAccuracy: null,
    screenAngle: 0,
    ...over,
  }
}

describe('v0.8.2 센서 프로브 — 플랫폼 요약 (원문 UA 없음)', () => {
  it('iOS UA → iOS 버전 · WKWebView, Android wv → WebView, 일반 Chrome → Chrome', () => {
    const ios = summarizePlatform(IOS_UA)
    expect(ios.platform).toBe('ios')
    expect(ios.osVersion).toBe('18.2')
    expect(ios.webView).toBe('wkwebview')
    expect(ios.label).toBe('iOS 18.2 · WKWebView')

    const android = summarizePlatform(ANDROID_UA)
    expect(android.platform).toBe('android')
    expect(android.osVersion).toBe('15')
    expect(android.webView).toBe('android-webview')
    expect(android.label).toBe('Android 15 · WebView')

    const chrome = summarizePlatform(DESKTOP_UA)
    expect(chrome.platform).toBe('other')
    expect(chrome.webView).toBe('chrome')

    for (const p of [ios, android, chrome]) {
      expect(p.label).not.toContain('Mozilla')
      expect(p.label).not.toContain('SM-')
    }
    expect(summarizePlatform(null).platform).toBe('other')
  })

  it('readCompassProbeEnv — 기능 탐지만 하고 아무것도 호출하지 않는다', () => {
    let permCalls = 0
    let addCalls = 0
    const fakeWindow: Record<string, unknown> = {
      isSecureContext: true,
      DeviceOrientationEvent: {
        requestPermission: () => {
          permCalls++
          return Promise.resolve('granted')
        },
      },
      DeviceMotionEvent: {},
      navigator: { userAgent: IOS_UA },
      screen: { orientation: { angle: 90 } },
      addEventListener: () => {
        addCalls++
      },
      removeEventListener: () => undefined,
      performance: { now: () => 123 },
    }
    fakeWindow.window = fakeWindow
    fakeWindow.ondeviceorientationabsolute = null
    const env = readCompassProbeEnv(fakeWindow)
    expect(env.isSecureContext).toBe(true)
    expect(env.hasDeviceOrientationEvent).toBe(true)
    expect(env.hasRequestPermission).toBe(true)
    expect(env.hasAbsoluteEvent).toBe(true)
    expect(env.hasDeviceMotionEvent).toBe(true)
    expect(env.screenOrientationAngle).toBe(90)
    expect(env.target).not.toBeNull()
    expect(env.userAgent).toBe(IOS_UA)
    expect(permCalls).toBe(0)
    expect(addCalls).toBe(0)
  })
})

describe('v0.8.2 센서 프로브 — 자동 요청 0회 · 기본 비활성', () => {
  it('컨트롤러를 만들기만 하면 권한 요청 0 · 리스너 0 · 타이머 0', () => {
    const h = makeHarness({ overrides: { hasRequestPermission: true, requestPermission: () => 'granted' } })
    expect(h.probe.permissionRequestCount).toBe(0)
    expect(h.addCalls).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
    expect(h.probe.running).toBe(false)
  })

  it('v0.9.0 — feature flag compassFusionV1 코드 게이트 활성(true), 사용자 opt-in 기본 OFF 는 별도 토글', () => {
    // v0.9.0 부터 코드 게이트는 true — 실제 동작은 사용자 opt-in(CompassSettingsStore 기본 false)과 함께일 때만
    expect(DEFAULT_FEATURE_FLAGS.compassFusionV1).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.headingEngineV2).toBe(true)
    // v1.0.0(#5 autoHeadingFusion) — 변위 벡터 헤딩 기본 ON
    expect(DEFAULT_FEATURE_FLAGS.headingDisplacement).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.autoHeadingFusion).toBe(true)
  })

  it('compass-probe 모듈은 plugin · HeadingEngine 을 import 하지 않는다(격리)', () => {
    const mod = readFileSync(`${root}/src/companion/compass-probe.ts`, 'utf-8')
    expect(mod).not.toMatch(/from '\.\.\/glasses\/plugin/)
    expect(mod).not.toMatch(/from '\.\.\/core\/heading/)
    expect(mod).not.toMatch(/new HeadingEngine|updateHeading|headingEngineV2/)
    const ui = readFileSync(`${root}/src/phone-compass-probe.ts`, 'utf-8')
    expect(ui).not.toMatch(/glasses\/plugin/)
    expect(ui).not.toMatch(/core\/heading/)
    const plugin = readFileSync(`${root}/src/glasses/plugin.ts`, 'utf-8')
    expect(plugin).not.toMatch(/compass-probe/)
    expect(plugin).not.toMatch(/phone-compass-probe/)
  })
})

describe('v0.8.2 센서 프로브 — iOS requestPermission', () => {
  it('허용: 클릭 핸들러 안에서 requestPermission 을 동기 호출(1회)하고 webkitCompassHeading 샘플을 요약한다', async () => {
    let permCalls = 0
    const h = makeHarness({
      durationMs: 1000,
      overrides: {
        userAgent: IOS_UA,
        hasAbsoluteEvent: false,
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('granted')
        },
      },
    })
    const p = h.probe.run()
    // await 하기 전에 이미 동기 호출됐다 — 사용자 제스처 요구사항
    expect(permCalls).toBe(1)
    expect(h.probe.permissionRequestCount).toBe(1)
    expect(h.addCalls).toBe(0) // 권한 결과 전에는 리스너 0

    await flush()
    expect(h.listenerTypes()).toEqual(['deviceorientation', 'deviceorientationabsolute'])

    emitStream(
      h,
      'deviceorientation',
      10,
      100,
      (i) => ({
        alpha: 10 + i,
        beta: 45,
        gamma: -2,
        absolute: false,
        webkitCompassHeading: 90 + i * 0.5,
        webkitCompassAccuracy: 12 + (i % 2),
      }),
    )
    h.complete()
    const r = await p

    expect(r.status).toBe('supported')
    expect(r.eventKind).toBe('webkitCompassHeading')
    expect(r.permission).toBe('granted')
    expect(r.sampleCount).toBe(10)
    expect(r.meanHz).toBe(10)
    expect(r.medianGapMs).toBe(100)
    expect(r.p95GapMs).toBe(100)
    expect(r.maxGapMs).toBe(100)
    expect(r.maxConsecutiveMissing).toBe(0)
    expect(r.absoluteRatio).toBe(0)
    expect(r.listenerEvents).toEqual({ absolute: 0, plain: 10 })
    expect(r.webkitHeadingCount).toBe(10)
    expect(r.webkitHeading).toEqual({ min: 90, max: 94.5 })
    expect(r.compassAccuracy).toEqual({ count: 10, min: 12, max: 13, median: 12.5, last: 13 })
    expect(r.alpha).toEqual({ min: 10, max: 19 })
    expect(r.beta).toEqual({ min: 45, max: 45 })
    expect(r.gamma).toEqual({ min: -2, max: -2 })
    expect(r.firstEventMs).toBe(0)
    expect(r.lastEventMs).toBe(900)
    expect(r.platform.platform).toBe('ios')
    expect(r.appVersion).toBe('1.3.2')
    expect(h.listenerCount).toBe(0) // 끝나면 리스너 해제
    expect(h.probe.running).toBe(false)
  })

  it('거부: 권한 거부 → 리스너 0 · 상태 denied · 두 번째 run 은 재요청 0회', async () => {
    let permCalls = 0
    const h = makeHarness({
      overrides: {
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('denied')
        },
      },
    })
    const r1 = await h.probe.run()
    expect(r1.status).toBe('denied')
    expect(r1.permission).toBe('denied')
    expect(r1.sampleCount).toBe(0)
    expect(h.addCalls).toBe(0)
    expect(h.listenerCount).toBe(0)
    expect(permCalls).toBe(1)

    const r2 = await h.probe.run()
    expect(r2.status).toBe('denied')
    expect(permCalls).toBe(1) // 재요청 0회
    expect(h.probe.permissionRequestCount).toBe(1)
    expect(h.addCalls).toBe(0)
  })

  it('requestPermission 이 던지거나 거부(reject)해도 denied 로 조용히 끝나고 재요청 0회', async () => {
    let permCalls = 0
    const throwing = makeHarness({
      overrides: {
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          throw new Error('NotAllowedError')
        },
      },
    })
    const r1 = await throwing.probe.run()
    expect(r1.status).toBe('denied')
    expect(r1.permission).toContain('NotAllowedError')
    expect(permCalls).toBe(1)
    await throwing.probe.run()
    expect(permCalls).toBe(1)

    let rejects = 0
    const rejecting = makeHarness({
      overrides: {
        hasRequestPermission: true,
        requestPermission: () => {
          rejects++
          return Promise.reject(new Error('gesture required'))
        },
      },
    })
    const r2 = await rejecting.probe.run()
    expect(r2.status).toBe('denied')
    expect(r2.permission).toContain('gesture required')
    expect(rejects).toBe(1)
    expect(rejecting.listenerCount).toBe(0)
    await rejecting.probe.run()
    expect(rejects).toBe(1)
  })

  it('한 번 허용되면 다음 run 은 requestPermission 재호출 없이 바로 측정한다', async () => {
    let permCalls = 0
    const h = makeHarness({
      durationMs: 500,
      overrides: {
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('granted')
        },
      },
    })
    const p1 = h.probe.run()
    await flush()
    h.advance(100)
    h.fire('deviceorientation', { alpha: 1, beta: 50, gamma: 0, absolute: false, webkitCompassHeading: 10, webkitCompassAccuracy: 15 })
    h.complete()
    await p1

    const p2 = h.probe.run()
    expect(permCalls).toBe(1)
    await flush()
    expect(h.listenerTypes()).toEqual(['deviceorientation', 'deviceorientationabsolute'])
    h.fire('deviceorientation', { alpha: 2, beta: 50, gamma: 0, absolute: false, webkitCompassHeading: 20, webkitCompassAccuracy: 15 })
    h.complete()
    const r2 = await p2
    expect(r2.status).toBe('supported')
    expect(permCalls).toBe(1)
  })
})

describe('v0.8.2 센서 프로브 — Android deviceorientationabsolute', () => {
  it('절대 이벤트: absolute 비율 100% · 이벤트 종류 deviceorientationabsolute · 간격/연속 누락 탐지', async () => {
    const h = makeHarness({ durationMs: 5000 })
    const p = h.probe.run()
    expect(h.probe.permissionRequestCount).toBe(0) // requestPermission API 없음 → 0회
    expect(h.listenerTypes()).toEqual(['deviceorientation', 'deviceorientationabsolute'])

    // 10 Hz × 40 간격(41 샘플) 중 한 곳에 500ms 공백(4개 누락)
    for (let i = 0; i < 41; i++) {
      h.advance(i === 20 ? 500 : 100)
      h.fire('deviceorientationabsolute', {
        alpha: (i * 9) % 360,
        beta: 60 + (i % 5),
        gamma: -5 + (i % 3),
        absolute: true,
      })
    }
    // advance 로 흐른 누적 시간(40×100+400 여분 = 4,400ms)은 duration(5,000ms) 안
    h.complete()
    const r = await p

    expect(r.status).toBe('supported')
    expect(r.eventKind).toBe('deviceorientationabsolute')
    expect(r.permission).toBe('not-required')
    expect(r.sampleCount).toBe(41)
    expect(r.listenerEvents).toEqual({ absolute: 41, plain: 0 })
    expect(r.absoluteRatio).toBe(1)
    expect(r.medianGapMs).toBe(100)
    expect(r.p95GapMs).toBe(100)
    expect(r.maxGapMs).toBe(500)
    expect(r.maxConsecutiveMissing).toBe(4)
    expect(r.missingTotal).toBe(4)
    expect(r.firstEventMs).toBe(100) // 첫 이벤트까지의 지연
    expect(r.lastEventMs).toBe(4500)
    expect(r.platform.label).toBe('Android 15 · WebView')
    expect(h.listenerCount).toBe(0)
  })

  it('평문 이벤트(absolute:false)만 오면 deviceorientation · absolute 비율 0%', async () => {
    const h = makeHarness({ durationMs: 1000, overrides: { hasAbsoluteEvent: false } })
    const p = h.probe.run()
    emitStream(h, 'deviceorientation', 10, 100, () => ({ alpha: 30, beta: 40, gamma: 5, absolute: false }))
    h.complete()
    const r = await p
    expect(r.status).toBe('supported')
    expect(r.eventKind).toBe('deviceorientation')
    expect(r.absoluteRatio).toBe(0)
    expect(r.capabilities.absoluteEvent).toBe(false)
    expect(r.compassAccuracy).toBeNull()
    expect(r.webkitHeading).toBeNull()
  })

  it('기능 탐지로 판정 — requestPermission 함수가 있으면 iOS 가 아니어도 호출·확인한다', async () => {
    let permCalls = 0
    const h = makeHarness({
      durationMs: 500,
      overrides: {
        userAgent: ANDROID_UA,
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('granted')
        },
      },
    })
    const p = h.probe.run()
    expect(permCalls).toBe(1)
    await flush()
    h.fire('deviceorientationabsolute', { alpha: 0, beta: 60, gamma: 0, absolute: true })
    h.complete()
    const r = await p
    expect(r.status).toBe('supported')
    expect(r.platform.platform).toBe('android')
  })
})

describe('v0.8.2 센서 프로브 — 미지원 · 비-HTTPS · 이벤트 없음 · 취소', () => {
  it('DeviceOrientationEvent 없음 → unsupported · 권한 요청 0 · 리스너 0', async () => {
    let permCalls = 0
    const h = makeHarness({
      overrides: {
        hasDeviceOrientationEvent: false,
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return 'granted'
        },
      },
    })
    const r = await h.probe.run()
    expect(r.status).toBe('unsupported')
    expect(r.eventKind).toBe('none')
    expect(r.permission).toBe('not-required')
    expect(r.sampleCount).toBe(0)
    expect(r.meanHz).toBe(0)
    expect(permCalls).toBe(0)
    expect(h.addCalls).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
  })

  it('비-secure context → insecure · 권한 요청 0 · 리스너 0', async () => {
    let permCalls = 0
    const h = makeHarness({
      overrides: {
        isSecureContext: false,
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return 'granted'
        },
      },
    })
    const r = await h.probe.run()
    expect(r.status).toBe('insecure')
    expect(r.secureContext).toBe(false)
    expect(r.permission).toBe('not-requested')
    expect(permCalls).toBe(0)
    expect(h.addCalls).toBe(0)
  })

  it('API 는 있지만 10초 동안 이벤트 0건 → unsupported · 이벤트 종류 none · 리스너 정리', async () => {
    const h = makeHarness({ durationMs: 1000 })
    const p = h.probe.run()
    expect(h.listenerCount).toBe(2)
    h.advance(1000)
    h.complete()
    const r = await p
    expect(r.status).toBe('unsupported')
    expect(r.eventKind).toBe('none')
    expect(r.sampleCount).toBe(0)
    expect(r.medianGapMs).toBeNull()
    expect(r.p95GapMs).toBeNull()
    expect(r.maxGapMs).toBeNull()
    expect(r.alpha).toBeNull()
    expect(h.listenerCount).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
  })

  it('cancel() — 리스너 해제 · 타이머 정리 · cancelled 결과로 해소', async () => {
    const h = makeHarness({ durationMs: 1000 })
    const p = h.probe.run()
    h.advance(200)
    h.fire('deviceorientationabsolute', { alpha: 1, beta: 50, gamma: 0, absolute: true })
    h.probe.cancel()
    const r = await p
    expect(r.cancelled).toBe(true)
    expect(r.status).toBe('supported')
    expect(r.sampleCount).toBe(1)
    expect(h.listenerCount).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
    expect(h.probe.running).toBe(false)
  })

  it('진행 중에 run() 을 또 불러도 같은 약속을 돌려주고 리스너를 겹치지 않는다', async () => {
    const h = makeHarness({ durationMs: 1000 })
    const p1 = h.probe.run()
    const p2 = h.probe.run()
    expect(p2).toBe(p1)
    expect(h.addCalls).toBe(2) // deviceorientationabsolute + deviceorientation 한 번씩만
    h.complete()
    await p1
  })
})

describe('v0.8.2 센서 프로브 — 요약 · 원시 JSON', () => {
  it('summarizeCompassProbe — 샘플 0건은 unsupported · 이벤트 종류 none', () => {
    const r = summarizeCompassProbe({
      samples: [],
      gaps: [],
      base: {
        appVersion: '0.8.2',
        secureContext: true,
        capabilities: { deviceOrientationEvent: true, requestPermission: false, absoluteEvent: true, deviceMotionEvent: false },
        platform: summarizePlatform(ANDROID_UA),
        screenOrientationAngle: 90,
        durationMs: 10_000,
      },
      permission: 'not-required',
      elapsedMs: 10_000,
    })
    expect(r.status).toBe('unsupported')
    expect(r.eventKind).toBe('none')
    expect(r.samples).toEqual([])
    expect(r.screenOrientationAngle).toBe(90)
  })

  it('원시 JSON — 파싱 가능 · 원문 UA 없음 · 샘플 ≤ 24개로 다운샘플 · 서버 전송·저장 코드 없음', async () => {
    const h = makeHarness({ durationMs: 10_000 })
    const p = h.probe.run()
    for (let i = 0; i < 100; i++) {
      if (i > 0) h.advance(100)
      h.fire('deviceorientationabsolute', { alpha: i % 360, beta: 55, gamma: 1, absolute: true })
    }
    h.complete()
    const r = await p
    expect(r.sampleCount).toBe(100)
    expect(r.samples.length).toBe(COMPASS_PROBE_MAX_JSON_SAMPLES)
    expect(r.samples.length).toBeLessThanOrEqual(24)
    expect(r.meanHz).toBe(10)

    const json = probeJson(r)
    const parsed = JSON.parse(json) as CompassProbeResult
    expect(parsed.probe).toBe('compass-probe')
    expect(parsed.version).toBe(1)
    expect(parsed.sampleCount).toBe(100)
    expect(parsed.platform.label).toBe('Android 15 · WebView')
    expect(json).not.toContain('Mozilla')
    expect(json).not.toContain('SM-S938N')
    expect(json).not.toContain('Chrome/131')
    expect(json.length).toBeLessThan(8000)

    const src = readFileSync(`${root}/src/companion/compass-probe.ts`, 'utf-8')
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|localStorage|indexedDB|setLocalStorage/)
  })

  it('summarizeCompassProbe — alpha/beta/gamma 가 빠진 샘플이 섞여도 범위는 유한값만', () => {
    const base = {
      appVersion: '0.8.2',
      secureContext: true,
      capabilities: { deviceOrientationEvent: true, requestPermission: false, absoluteEvent: true, deviceMotionEvent: false },
      platform: summarizePlatform(ANDROID_UA),
      screenOrientationAngle: 0,
      durationMs: 1000,
    }
    const r = summarizeCompassProbe({
      samples: [
        sample({ alpha: null, beta: 10, gamma: null }),
        sample({ alpha: 20, beta: null, gamma: -1, absolute: false, src: 'plain' }),
        sample({ alpha: 5.555, beta: 70, gamma: 3.333 }),
      ],
      gaps: [100, 100],
      base,
      permission: 'not-required',
      elapsedMs: 1000,
    })
    expect(r.alpha).toEqual({ min: 5.56, max: 20 })
    expect(r.beta).toEqual({ min: 10, max: 70 })
    expect(r.gamma).toEqual({ min: -1, max: 3.33 })
    expect(r.eventKind).toBe('deviceorientationabsolute')
    expect(r.absoluteRatio).toBe(0.667)
  })
})

describe('v0.8.2 센서 프로브 — v0.8.1 HeadingEngine 불간섭', () => {
  it('프로브가 같은 순간에 돌아도 HeadingEngine 의 방향·모드·신뢰도는 동일하다', async () => {
    const a = new HeadingEngine()
    const b = new HeadingEngine()
    const h = makeHarness({ durationMs: 1000 })
    const probePromise = h.probe.run()

    const outA = []
    const outB = []
    for (let i = 0; i < 8; i++) {
      const now = 1_000 + i * 1_000
      const fix = { heading: i < 4 ? 90 : 180, speed: 1.2, accuracy: 8, timestamp: now, motion: 'moving' as const, quality: 'good' as const, lat: 35.1 + i * 0.0001, lon: 129.1 }
      outA.push(a.update(fix, now))
      if (i === 2) {
        h.advance(100)
        h.fire('deviceorientationabsolute', { alpha: 123, beta: 50, gamma: 0, absolute: true })
      }
      outB.push(b.update(fix, now))
    }
    h.complete()
    const probeResult = await probePromise
    expect(probeResult.status).toBe('supported')

    expect(outA.map((u) => [u.headingDeg, u.mode, u.confidence, u.snapped])).toEqual(
      outB.map((u) => [u.headingDeg, u.mode, u.confidence, u.snapped]),
    )
    expect(a.mode).toBe(b.mode)
    expect(a.headingDeg).toBe(b.headingDeg)
    expect(a.confidence).toBe(b.confidence)
  })
})

// ---- Fake DOM (phone-diag · phone-compass-probe 가 쓰는 API 만) -----------------------------------------
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  open = false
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
  click(): void {
    for (const cb of this.listeners.click ?? []) cb()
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

function snapshot(): DiagSnapshot {
  return {
    version: APP_VERSION,
    bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null },
    plugin: {
      ...createPluginDiag(),
      startup: 'ok',
      startupResultCode: 0,
      startupAttempts: 1,
      startupContainerTotalNum: 1,
      location: 'ok',
      locationAccuracyM: 10,
      locationUpdates: 2,
      locationUpdatesActive: true,
      data: 'ok',
      dataFacilities: 4,
      dataDetail: '시설 4곳 · 반경 1.5km · 지역 kr',
      view: 'list',
      glassesSummary: '4줄',
      renderCount: 2,
      eventsReceived: 1,
      lastEvent: '목록 · 탭',
    },
    bootErrors: [],
    startedAt: 1000,
    updatedAt: 4000,
  }
}

describe('v0.8.2 센서 프로브 — 폰 UI', () => {
  it('마운트만으로는 권한 요청 0 · 리스너 0 — 버튼 클릭(=제스처)에서만 측정 시작', async () => {
    let permCalls = 0
    const h = makeHarness({
      durationMs: 1000,
      overrides: {
        userAgent: IOS_UA,
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('granted')
        },
      },
    })
    const container = new FakeEl('div')
    const view = mountPhoneCompassProbe(container as unknown as HTMLElement, { lang: 'ko', probe: h.probe, copy: async () => true })
    expect(permCalls).toBe(0)
    expect(h.addCalls).toBe(0)
    expect(h.probe.running).toBe(false)
    expect(view.isRunning()).toBe(false)

    const sec = container.byClass('tn-probe')!
    expect(sec.attrs['aria-label']).toBe('센서 프로브')
    const btn = sec.byClass('tn-probe-start')!
    expect(btn.textContent).toBe('나침반 센서 테스트')
    expect(btn.attrs['aria-label']).toBe('나침반 센서 테스트')
    expect(sec.byClass('tn-probe-rows')!.hidden).toBe(true)

    btn.click()
    expect(permCalls).toBe(1)
    expect(view.isRunning()).toBe(true)
    expect(btn.disabled).toBe(true)
    expect(btn.textContent).toBe('측정 중… 10초')
    expect(sec.byClass('tn-probe-status')!.textContent).toBe('10초 동안 센서 값을 모으는 중…')

    await flush()
    emitStream(h, 'deviceorientation', 10, 100, (i) => ({
      alpha: 10,
      beta: 50,
      gamma: 0,
      absolute: false,
      webkitCompassHeading: 270 + i,
      webkitCompassAccuracy: 10,
    }))
    h.complete()
    await flush()

    expect(view.isRunning()).toBe(false)
    const status = sec.byClass('tn-probe-status')!
    expect(status.textContent).toBe('지원')
    expect(status.dataset.kind).toBe('ok')
    expect(sec.byClass('tn-probe-rows')!.hidden).toBe(false)
    const rows = sec.allByClass('tn-probe-row').map((r) => r.textContent)
    expect(rows.some((t) => t.includes('결과') && t.includes('지원'))).toBe(true)
    expect(rows.some((t) => t.includes('이벤트 종류') && t.includes('webkitCompassHeading'))).toBe(true)
    expect(rows.some((t) => t.includes('샘플 수 · 평균 Hz') && t.includes('10개 · 10.0 Hz'))).toBe(true)
    expect(rows.some((t) => t.includes('absolute 비율') && t.includes('0%'))).toBe(true)
    expect(rows.some((t) => t.includes('webkitCompassAccuracy') && t.includes('중앙 10°'))).toBe(true)
    expect(rows.some((t) => t.includes('alpha / beta / gamma 범위') && t.includes('α 10~10°') && t.includes('β 50~50°'))).toBe(true)
    expect(rows.some((t) => t.includes('이벤트 간격') && t.includes('중앙 100ms') && t.includes('최대 연속 누락 0개'))).toBe(true)
    expect(rows.some((t) => t.includes('플랫폼 · WebView') && t.includes('iOS 18.2 · WKWebView'))).toBe(true)
    expect(rows.some((t) => t.includes('보안 컨텍스트') && t.includes('예'))).toBe(true)
    expect(sec.byClass('tn-probe-fallback')!.hidden).toBe(true)
    expect(sec.byClass('tn-probe-json')!.hidden).toBe(false)
    expect(sec.byClass('tn-probe-json')!.textContent).toContain('"probe":"compass-probe"')
    expect(btn.disabled).toBe(false)
    expect(btn.textContent).toBe('다시 테스트')
  })

  it('원시 JSON 복사 버튼 — 클립보드로 probeJson 을 복사하고 `복사됨 ✓` 를 보여 준다', async () => {
    const h = makeHarness({ durationMs: 500 })
    const copied: string[] = []
    const container = new FakeEl('div')
    mountPhoneCompassProbe(container as unknown as HTMLElement, {
      lang: 'ko',
      probe: h.probe,
      copy: async (t) => {
        copied.push(t)
        return true
      },
    })
    container.byClass('tn-probe-start')!.click()
    h.fire('deviceorientationabsolute', { alpha: 1, beta: 60, gamma: 0, absolute: true })
    h.complete()
    await flush()

    const copyBtn = container.byClass('tn-probe-copy')!
    expect(copyBtn.textContent).toBe('원시 JSON 복사')
    expect(copyBtn.attrs['aria-label']).toBe('원시 JSON 복사')
    copyBtn.click()
    await flush()
    expect(copied).toHaveLength(1)
    const parsed = JSON.parse(copied[0]) as CompassProbeResult
    expect(parsed.probe).toBe('compass-probe')
    expect(parsed.status).toBe('supported')
    expect(copied[0]).not.toContain('Mozilla')
    expect(copyBtn.textContent).toBe('복사됨 ✓')
  })

  it('권한 거부 — `권한 거부` · `GPS 방향만으로 계속 동작해요` 안내 · 버튼 잠금 · 재요청 0회', async () => {
    let permCalls = 0
    const h = makeHarness({
      overrides: {
        hasRequestPermission: true,
        requestPermission: () => {
          permCalls++
          return Promise.resolve('denied')
        },
      },
    })
    const container = new FakeEl('div')
    mountPhoneCompassProbe(container as unknown as HTMLElement, { lang: 'ko', probe: h.probe })
    const btn = container.byClass('tn-probe-start')!
    btn.click()
    await flush()
    expect(container.byClass('tn-probe-status')!.textContent).toBe('권한 거부')
    expect(container.byClass('tn-probe-fallback')!.hidden).toBe(false)
    expect(container.byClass('tn-probe-fallback')!.textContent).toBe('GPS 방향만으로 계속 동작해요')
    expect(btn.disabled).toBe(true)
    expect(permCalls).toBe(1)
    btn.click() // disabled 상태여도 핸들러가 재요청하지 않는다
    await flush()
    expect(permCalls).toBe(1)
  })

  it('비-HTTPS · 미지원 → 조용한 안내 · 오류 없음(throw 0)', async () => {
    for (const over of [{ isSecureContext: false }, { hasDeviceOrientationEvent: false }]) {
      const h = makeHarness({ overrides: over })
      const container = new FakeEl('div')
      mountPhoneCompassProbe(container as unknown as HTMLElement, { lang: 'ko', probe: h.probe })
      container.byClass('tn-probe-start')!.click()
      await flush()
      const st = container.byClass('tn-probe-status')!
      expect(['HTTPS 아님', '미지원']).toContain(st.textContent)
      expect(st.dataset.kind).toBe('warn')
      expect(container.byClass('tn-probe-fallback')!.hidden).toBe(false)
      expect(container.byClass('tn-probe-fallback')!.textContent).toBe('GPS 방향만으로 계속 동작해요')
    }
  })

  it('5개 국어 — 제목 · 버튼 · 결과 · 거부 안내 문구', () => {
    const exp: Record<string, { title: string; start: string; fallback: string; denied: string }> = {
      ko: { title: '센서 프로브', start: '나침반 센서 테스트', fallback: 'GPS 방향만으로 계속 동작해요', denied: '권한 거부' },
      en: { title: 'Sensor probe', start: 'Test compass sensor', fallback: 'Continuing with GPS direction only', denied: 'Permission denied' },
      ja: { title: 'センサープローブ', start: 'コンパスセンサーをテスト', fallback: 'GPSの方向のみで案内を続けます', denied: '権限が拒否されました' },
      'zh-Hans': { title: '传感器探测', start: '测试指南针传感器', fallback: '仅使用 GPS 方向继续导航', denied: '权限被拒绝' },
      'zh-Hant': { title: '感測器探測', start: '測試指南針感測器', fallback: '僅使用 GPS 方向繼續導航', denied: '權限被拒絕' },
    }
    const keys = Object.keys(COMPASS_PROBE_TEXT.ko).sort()
    for (const lang of Object.keys(exp)) {
      const T = COMPASS_PROBE_TEXT[lang as keyof typeof COMPASS_PROBE_TEXT]
      expect(Object.keys(T).sort(), lang).toEqual(keys)
      expect(T.title).toBe(exp[lang].title)
      expect(T.startBtn).toBe(exp[lang].start)
      expect(T.fallbackNote).toBe(exp[lang].fallback)
      expect(T.status.denied).toBe(exp[lang].denied)
      expect(T.status.insecure).toBeTruthy()
      expect(compassProbeText(lang).title).toBe(exp[lang].title)
    }
    // 언어별 UI 렌더
    for (const lang of Object.keys(exp)) {
      const h = makeHarness({ overrides: { hasRequestPermission: true, requestPermission: () => 'denied' } })
      const container = new FakeEl('div')
      mountPhoneCompassProbe(container as unknown as HTMLElement, { lang, probe: h.probe })
      expect(container.byClass('tn-probe')!.attrs['aria-label']).toBe(exp[lang].title)
      expect(container.byClass('tn-probe-start')!.textContent).toBe(exp[lang].start)
      container.byClass('tn-probe-start')!.click()
    }
  })

  it('CSS — 44px 터치 타깃 · 테마 토큰(--tn-*) 사용', () => {
    expect(cssRule('.tn-probe-btn')).toMatch(/min-height\s*:\s*44px/)
    const sec = cssRule('.tn-probe')
    expect(sec).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(sec).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(cssRule('.tn-probe-status[data-kind="ok"]')).toMatch(/var\(--tn-ok\)/)
    expect(cssRule('.tn-probe-status[data-kind="warn"]')).toMatch(/var\(--tn-warn\)/)
    expect(cssRule('.tn-probe-json')).toMatch(/background-color\s*:\s*var\(--tn-input-bg\)/)
    expect(cssRule('.tn-probe-btn:disabled')).toMatch(/opacity\s*:\s*1/)
  })

  it('폰 진단 화면 통합 — 접힌 상세 안에 카드가 있고 destroy() 가 진행 중 측정을 취소한다', async () => {
    const h = makeHarness({ durationMs: 1000 })
    const rootEl = new FakeEl('div')
    const view = mountPhoneDiag(rootEl as unknown as HTMLElement, {
      onRetry: () => undefined,
      lang: 'ko',
      compassProbe: { probe: h.probe },
    })
    view.update(snapshot())
    const acc = rootEl.byClass('tn-status-acc')!
    const body = acc.byClass('tn-status-body')!
    expect(body.byClass('tn-probe-wrap')).not.toBeNull()
    const probe = body.byClass('tn-probe')!
    expect(probe.byClass('tn-probe-start')!.textContent).toBe('나침반 센서 테스트')
    // 진단 화면을 여는 것만으로는 아무것도 요청하지 않는다
    expect(h.probe.permissionRequestCount).toBe(0)
    expect(h.addCalls).toBe(0)

    probe.byClass('tn-probe-start')!.click()
    expect(h.listenerCount).toBe(2)
    view.destroy()
    expect(h.listenerCount).toBe(0)
    expect(h.pendingTimerCount()).toBe(0)
  })
})
