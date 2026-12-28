/**
 * v0.8.2 — 0단계 WebView 센서 프로브 (격리 · 수동 · 1회).
 *
 * 목적: Even Hub 폰 WebView 안에서 나침반(DeviceOrientation) 센서 이벤트가 **실제로 수신되는지**를
 * 실기기에서 확인하는 최소 프로브다. 기존 `fix.heading` · `HeadingEngine` · 이탈 감지 · 자동 재탐색에는
 * 아무것도 연결하지 않는다(기본 OFF — 사용자가 폰 진단 화면의 버튼을 직접 누를 때만 1회 동작).
 *
 *  - 자동 요청 0회: 이 모듈은 import 만으로 아무것도 하지 않는다. 리스너 등록·권한 요청·타이머는
 *    오직 `controller.run()`(명시적 버튼 클릭 핸들러) 안에서만 일어난다.
 *  - `DeviceOrientationEvent.requestPermission` 은 **클릭 제스처 안에서 동기 호출**하고,
 *    한 컨트롤러당 최대 1회만 부른다(거부 · 오류 뒤 자동/수동 재요청 0회).
 *  - `isSecureContext === false` 면 권한 요청·리스너 등록 없이 즉시 `insecure` 결과를 돌려준다.
 *  - 원시 값은 화면 표시·복사용으로만 메모리에 둔다 — 저장 0 · 전송 0 · 로그 0.
 *  - 개인 식별 정보 없음: `navigator.userAgent` 원문은 결과에 넣지 않고 플랫폼/WebView 요약만 남긴다.
 *  - 플랫폼 이름으로 판정하지 않는다 — 기능 탐지(객체 존재·requestPermission 유무·절대 이벤트 유무)와
 *    실제 이벤트 수신(10초 샘플)으로 판정한다(회의 REPORT §3-1 · §3-3).
 */
import { APP_VERSION } from '../config.ts'

/** 0단계 프로브 측정 시간(ms) — 버튼 1회당 10초 */
export const COMPASS_PROBE_DURATION_MS = 10_000
/** 원시 JSON 에 담는 샘플 상한(균등 다운샘플) — 붙여넣기용으로 작게 유지 */
export const COMPASS_PROBE_MAX_JSON_SAMPLES = 24
/** 평균 Hz 계산 최소 경과(ms) — 0 나눗셈 방지 */
const MIN_ELAPSED_MS = 1

export type CompassProbeStatus = 'supported' | 'unsupported' | 'denied' | 'insecure'
export type CompassProbeEventKind = 'webkitCompassHeading' | 'deviceorientationabsolute' | 'deviceorientation' | 'none'

/** 수신한 DeviceOrientationEvent 중 프로브가 읽는 필드(IOS 는 webkitCompass* 를 더한다) */
export interface DeviceOrientationLike {
  alpha?: number | null
  beta?: number | null
  gamma?: number | null
  absolute?: boolean
  webkitCompassHeading?: number | null
  webkitCompassAccuracy?: number | null
}

/** 리스너를 붙일 대상 — 브라우저에서는 window, 테스트에서는 가짜 EventTarget */
export interface CompassProbeTarget {
  addEventListener(type: string, listener: (e: DeviceOrientationLike) => void): void
  removeEventListener(type: string, listener: (e: DeviceOrientationLike) => void): void
}

export interface CompassProbeSample {
  /** 측정 시작 기준 경과(ms) */
  t: number
  /** 어느 리스너로 들어왔는가 — `abs` = deviceorientationabsolute · `plain` = deviceorientation */
  src: 'abs' | 'plain'
  alpha: number | null
  beta: number | null
  gamma: number | null
  /** 절대 방향 여부 — e.absolute 가 boolean 이면 그 값, 없으면 abs 리스너는 true 로 본다 */
  absolute: boolean
  webkitCompassHeading: number | null
  webkitCompassAccuracy: number | null
  screenAngle: number | null
}

export interface NumRange {
  min: number
  max: number
}

export interface CompassAccuracySummary {
  count: number
  min: number
  max: number
  median: number
  last: number
}

export interface PlatformSummary {
  platform: 'ios' | 'android' | 'other'
  osVersion: string | null
  webView: 'wkwebview' | 'android-webview' | 'chrome' | 'safari' | 'other'
  /** 사람이 읽는 요약(원문 UA·개인 식별 정보 없음) — 예: `Android 15 · WebView` */
  label: string
}

export interface CompassProbeCapabilities {
  deviceOrientationEvent: boolean
  requestPermission: boolean
  absoluteEvent: boolean
  deviceMotionEvent: boolean
}

/** 프로브 결과 요약 — 화면 표시 + 원시 JSON 복사(`probeJson`)용 */
export interface CompassProbeResult {
  probe: 'compass-probe'
  version: 1
  appVersion: string
  status: CompassProbeStatus
  eventKind: CompassProbeEventKind
  /** requestPermission 결과 원문: granted · denied · error: … · not-required · not-requested */
  permission: string
  secureContext: boolean
  capabilities: CompassProbeCapabilities
  platform: PlatformSummary
  screenOrientationAngle: number | null
  durationMs: number
  elapsedMs: number
  cancelled?: boolean
  sampleCount: number
  listenerEvents: { absolute: number; plain: number }
  meanHz: number
  medianGapMs: number | null
  p95GapMs: number | null
  maxGapMs: number | null
  /** 한 간격에서 연속으로 빠진 것으로 보이는 이벤트 최대 개수(공백 ÷ 중앙 간격) */
  maxConsecutiveMissing: number
  missingTotal: number
  absoluteRatio: number
  webkitHeadingCount: number
  webkitHeading: NumRange | null
  compassAccuracy: CompassAccuracySummary | null
  alpha: NumRange | null
  beta: NumRange | null
  gamma: NumRange | null
  /** 측정 시작 → 첫 이벤트까지 지연(ms) */
  firstEventMs: number | null
  lastEventMs: number | null
  /** 원시 샘플(균등 다운샘플 ≤ COMPASS_PROBE_MAX_JSON_SAMPLES) — 화면 표시·복사 전용 */
  samples: CompassProbeSample[]
}

export interface CompassProbeEnv {
  isSecureContext: boolean
  hasDeviceOrientationEvent: boolean
  hasRequestPermission: boolean
  hasAbsoluteEvent: boolean
  hasDeviceMotionEvent: boolean
  requestPermission?: () => unknown
  target: CompassProbeTarget | null
  now: () => number
  userAgent: string | null
  screenOrientationAngle: number | null
  appVersion?: string | null
}

export interface CompassProbeOptions {
  /** 없으면 run() 시점에 전역(window · navigator · screen)에서 읽는다 */
  env?: Partial<CompassProbeEnv>
  durationMs?: number
  maxJsonSamples?: number
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface CompassProbeController {
  /** 지금까지 `requestPermission()` 을 호출한 횟수 — 자동 요청 0회 · 재요청 0회 증명용 */
  readonly permissionRequestCount: number
  readonly running: boolean
  /** 명시적 버튼 클릭 핸들러에서만 호출한다(동기 구간에서 requestPermission 을 바로 호출) */
  run(): Promise<CompassProbeResult>
  /** 진행 중인 측정 취소(리스너 해제 · 타이머 정리) */
  cancel(): void
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function round(v: number, digits = 1): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

function errorText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`.slice(0, 80)
  return String(e).slice(0, 80)
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** nearest-rank 백분위 — 정렬된 배열에서 ceil(p·n) 번째(1-based) */
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}

function rangeOf(values: number[]): NumRange | null {
  if (values.length === 0) return null
  let min = values[0]
  let max = values[0]
  for (const v of values) {
    if (v < min) min = v
    if (v > max) max = v
  }
  return { min: round(min, 2), max: round(max, 2) }
}

/** UA 문자열 → 플랫폼·WebView 요약(원문 UA 는 보관·표시하지 않는다 — 개인 식별 정보 없음) */
export function summarizePlatform(userAgent: string | null | undefined): PlatformSummary {
  const ua = userAgent ?? ''
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const m = ua.match(/OS (\d+(?:[_.]\d+)*)/)
    const osVersion = m ? m[1].replace(/_/g, '.') : null
    return {
      platform: 'ios',
      osVersion,
      webView: 'wkwebview',
      label: `iOS${osVersion ? ` ${osVersion}` : ''} · WKWebView`,
    }
  }
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android (\d+(?:\.\d+)?)/i)
    const osVersion = m ? m[1] : null
    const wv = /;\s*wv\)/i.test(ua)
    return {
      platform: 'android',
      osVersion,
      webView: wv ? 'android-webview' : 'chrome',
      label: `Android${osVersion ? ` ${osVersion}` : ''} · ${wv ? 'WebView' : 'Chrome'}`,
    }
  }
  if (/Safari/i.test(ua) && !/Chrome|CriOS|Edg/i.test(ua)) {
    return { platform: 'other', osVersion: null, webView: 'safari', label: 'Other · Safari' }
  }
  if (/Chrome|CriOS|Edg/i.test(ua)) {
    return { platform: 'other', osVersion: null, webView: 'chrome', label: 'Other · Chromium' }
  }
  return { platform: 'other', osVersion: null, webView: 'other', label: 'Other · WebView' }
}

/** 전역(window · navigator · screen)에서 프로브 환경을 읽는다 — 아무것도 등록·요청하지 않는다 */
export function readCompassProbeEnv(g: unknown = globalThis): CompassProbeEnv {
  const root = (g ?? {}) as Record<string, unknown>
  const win = (root.window as Record<string, unknown> | undefined) ?? root
  const nav = (win.navigator as Record<string, unknown> | undefined) ?? (root.navigator as Record<string, unknown> | undefined)
  const DOE = win.DeviceOrientationEvent as { requestPermission?: () => unknown } | undefined
  const hasDOE = DOE != null && (typeof DOE === 'object' || typeof DOE === 'function')
  const reqPerm = hasDOE && typeof DOE?.requestPermission === 'function' ? DOE.requestPermission.bind(DOE) : undefined
  const scr = win.screen as { orientation?: { angle?: unknown } } | undefined
  let angle: number | null = null
  if (scr?.orientation && typeof scr.orientation.angle === 'number' && Number.isFinite(scr.orientation.angle)) {
    angle = scr.orientation.angle
  } else if (typeof win.orientation === 'number' && Number.isFinite(win.orientation)) {
    angle = win.orientation
  }
  const hasTarget =
    !!win && typeof (win as { addEventListener?: unknown }).addEventListener === 'function' && typeof (win as { removeEventListener?: unknown }).removeEventListener === 'function'
  const perf = root.performance as { now?: () => number } | undefined
  return {
    isSecureContext: root.isSecureContext === true,
    hasDeviceOrientationEvent: hasDOE,
    hasRequestPermission: !!reqPerm,
    hasAbsoluteEvent: !!win && typeof win === 'object' && 'ondeviceorientationabsolute' in win,
    hasDeviceMotionEvent: win.DeviceMotionEvent != null,
    requestPermission: reqPerm,
    target: hasTarget ? (win as unknown as CompassProbeTarget) : null,
    now: () => (perf && typeof perf.now === 'function' ? perf.now() : Date.now()),
    userAgent: nav && typeof nav.userAgent === 'string' ? nav.userAgent : null,
    screenOrientationAngle: angle,
    appVersion: null,
  }
}

interface ProbeBase {
  appVersion: string
  secureContext: boolean
  capabilities: CompassProbeCapabilities
  platform: PlatformSummary
  screenOrientationAngle: number | null
  durationMs: number
}

function baseFromEnv(env: CompassProbeEnv, durationMs: number): ProbeBase {
  return {
    appVersion: env.appVersion ?? APP_VERSION,
    secureContext: env.isSecureContext,
    capabilities: {
      deviceOrientationEvent: env.hasDeviceOrientationEvent,
      requestPermission: env.hasRequestPermission,
      absoluteEvent: env.hasAbsoluteEvent,
      deviceMotionEvent: env.hasDeviceMotionEvent,
    },
    platform: summarizePlatform(env.userAgent),
    screenOrientationAngle: env.screenOrientationAngle,
    durationMs,
  }
}

/** 샘플을 균등하게 ≤max 개로 줄인다(첫·마지막 포함) */
function downsample(samples: CompassProbeSample[], max: number): CompassProbeSample[] {
  if (max <= 0) return []
  if (samples.length <= max) return samples.slice()
  if (max === 1) return [samples[0]]
  const out: CompassProbeSample[] = []
  let lastIdx = -1
  for (let i = 0; i < max; i++) {
    const idx = Math.round((i * (samples.length - 1)) / (max - 1))
    if (idx !== lastIdx) out.push(samples[idx])
    lastIdx = idx
  }
  return out
}

/** 샘플 → 요약(순수 함수 — 테스트가 통계를 직접 검증한다) */
export function summarizeCompassProbe(input: {
  samples: CompassProbeSample[]
  gaps: number[]
  base: ProbeBase
  permission: string
  elapsedMs: number
  maxJsonSamples?: number
  cancelled?: boolean
}): CompassProbeResult {
  const { samples, gaps, base, permission } = input
  const n = samples.length
  const elapsedMs = Math.max(MIN_ELAPSED_MS, input.elapsedMs)

  const sortedGaps = gaps.slice().sort((a, b) => a - b)
  const medianGap = median(sortedGaps)
  const p95Gap = percentile(sortedGaps, 0.95)
  const maxGap = sortedGaps.length ? sortedGaps[sortedGaps.length - 1] : null
  let missingTotal = 0
  let maxConsecutiveMissing = 0
  if (medianGap != null && medianGap > 0) {
    for (const g of gaps) {
      const missed = Math.max(0, Math.round(g / medianGap) - 1)
      if (missed > 0) {
        missingTotal += missed
        if (missed > maxConsecutiveMissing) maxConsecutiveMissing = missed
      }
    }
  }

  const absoluteCount = samples.filter((s) => s.absolute).length
  const absListenerCount = samples.filter((s) => s.src === 'abs').length
  const alphaVals: number[] = []
  const betaVals: number[] = []
  const gammaVals: number[] = []
  const headingVals: number[] = []
  const accuracyVals: number[] = []
  for (const s of samples) {
    if (s.alpha != null) alphaVals.push(s.alpha)
    if (s.beta != null) betaVals.push(s.beta)
    if (s.gamma != null) gammaVals.push(s.gamma)
    if (s.webkitCompassHeading != null) headingVals.push(s.webkitCompassHeading)
    if (s.webkitCompassAccuracy != null) accuracyVals.push(s.webkitCompassAccuracy)
  }

  let compassAccuracy: CompassAccuracySummary | null = null
  if (accuracyVals.length > 0) {
    const sortedAcc = accuracyVals.slice().sort((a, b) => a - b)
    compassAccuracy = {
      count: accuracyVals.length,
      min: round(sortedAcc[0], 2),
      max: round(sortedAcc[sortedAcc.length - 1], 2),
      median: round(median(sortedAcc) ?? sortedAcc[0], 2),
      last: round(accuracyVals[accuracyVals.length - 1], 2),
    }
  }

  let eventKind: CompassProbeEventKind = 'none'
  if (n > 0) {
    if (headingVals.length > 0) eventKind = 'webkitCompassHeading'
    else if (absoluteCount > 0) eventKind = 'deviceorientationabsolute'
    else eventKind = 'deviceorientation'
  }

  return {
    probe: 'compass-probe',
    version: 1,
    appVersion: base.appVersion,
    status: n > 0 ? 'supported' : 'unsupported',
    eventKind,
    permission,
    secureContext: base.secureContext,
    capabilities: base.capabilities,
    platform: base.platform,
    screenOrientationAngle: base.screenOrientationAngle,
    durationMs: base.durationMs,
    elapsedMs: Math.round(elapsedMs),
    ...(input.cancelled ? { cancelled: true } : {}),
    sampleCount: n,
    listenerEvents: { absolute: absListenerCount, plain: n - absListenerCount },
    meanHz: n > 0 ? round((n / elapsedMs) * 1000, 1) : 0,
    medianGapMs: medianGap != null ? round(medianGap, 1) : null,
    p95GapMs: p95Gap != null ? round(p95Gap, 1) : null,
    maxGapMs: maxGap != null ? round(maxGap, 1) : null,
    maxConsecutiveMissing,
    missingTotal,
    absoluteRatio: n > 0 ? round(absoluteCount / n, 3) : 0,
    webkitHeadingCount: headingVals.length,
    webkitHeading: rangeOf(headingVals),
    compassAccuracy,
    alpha: rangeOf(alphaVals),
    beta: rangeOf(betaVals),
    gamma: rangeOf(gammaVals),
    firstEventMs: n > 0 ? round(samples[0].t, 1) : null,
    lastEventMs: n > 0 ? round(samples[n - 1].t, 1) : null,
    samples: downsample(samples, input.maxJsonSamples ?? COMPASS_PROBE_MAX_JSON_SAMPLES),
  }
}

function terminalResult(base: ProbeBase, status: CompassProbeStatus, permission: string, elapsedMs = 0): CompassProbeResult {
  const r = summarizeCompassProbe({ samples: [], gaps: [], base, permission, elapsedMs, maxJsonSamples: 0 })
  return { ...r, status }
}

/** 결과를 복사용 원시 JSON 문자열로 (화면 표시·클립보드 복사 전용 — 저장·전송 금지) */
export function probeJson(result: CompassProbeResult): string {
  return JSON.stringify(result)
}

/**
 * 프로브 컨트롤러 생성 — 생성만으로는 아무 일도 일어나지 않는다(권한 요청 0 · 리스너 0 · 타이머 0).
 */
export function createCompassProbe(options: CompassProbeOptions = {}): CompassProbeController {
  const durationMs = options.durationMs ?? COMPASS_PROBE_DURATION_MS
  const maxJsonSamples = options.maxJsonSamples ?? COMPASS_PROBE_MAX_JSON_SAMPLES
  const setTimer = options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))

  let permissionRequestCount = 0
  let permissionOutcome: 'none' | 'granted' | 'denied' = 'none'
  let permissionDetail = 'not-requested'
  let active: { promise: Promise<CompassProbeResult>; cancel: () => void } | null = null

  function resolveEnv(): CompassProbeEnv {
    if (options.env) {
      const defaults = readCompassProbeEnv({})
      return { ...defaults, ...options.env }
    }
    return readCompassProbeEnv()
  }

  /** 리스너 등록 → durationMs 수집 → 요약. 권한이 끝난 뒤에만 부른다. */
  function startListening(env: CompassProbeEnv, base: ProbeBase): Promise<CompassProbeResult> {
    const target = env.target as CompassProbeTarget
    const samples: CompassProbeSample[] = []
    const gaps: number[] = []
    const startedAt = env.now()
    let lastT: number | null = null
    let timerHandle: unknown = null
    let cancelThis: () => void = () => undefined

    const promise = new Promise<CompassProbeResult>((resolve) => {
      let settled = false

      const onEvent = (src: 'abs' | 'plain', e: DeviceOrientationLike): void => {
        if (settled || !e) return
        const t = Math.max(0, env.now() - startedAt)
        if (lastT != null) gaps.push(t - lastT)
        lastT = t
        samples.push({
          t: round(t, 1),
          src,
          alpha: finiteOrNull(e.alpha),
          beta: finiteOrNull(e.beta),
          gamma: finiteOrNull(e.gamma),
          absolute: typeof e.absolute === 'boolean' ? e.absolute : src === 'abs',
          webkitCompassHeading: finiteOrNull(e.webkitCompassHeading),
          webkitCompassAccuracy: finiteOrNull(e.webkitCompassAccuracy),
          screenAngle: env.screenOrientationAngle,
        })
      }
      const onAbs = (e: DeviceOrientationLike): void => onEvent('abs', e)
      const onPlain = (e: DeviceOrientationLike): void => onEvent('plain', e)

      const cleanup = (): void => {
        if (timerHandle != null) {
          try {
            clearTimer(timerHandle)
          } catch {
            /* 정리 실패가 결과를 막지 않는다 */
          }
          timerHandle = null
        }
        try {
          target.removeEventListener('deviceorientationabsolute', onAbs)
        } catch {
          /* ignore */
        }
        try {
          target.removeEventListener('deviceorientation', onPlain)
        } catch {
          /* ignore */
        }
      }

      const finish = (cancelled: boolean): void => {
        if (settled) return
        settled = true
        cleanup()
        active = null
        resolve(
          summarizeCompassProbe({
            samples,
            gaps,
            base,
            permission: permissionDetail,
            elapsedMs: cancelled ? env.now() - startedAt : durationMs,
            maxJsonSamples,
            cancelled,
          }),
        )
      }

      try {
        target.addEventListener('deviceorientationabsolute', onAbs)
        target.addEventListener('deviceorientation', onPlain)
      } catch (e) {
        settled = true
        active = null
        resolve(terminalResult(base, 'unsupported', `listener-error: ${errorText(e)}`))
        return
      }

      timerHandle = setTimer(() => finish(false), durationMs)
      cancelThis = () => finish(true)
    })

    const holder = { promise, cancel: () => cancelThis() }
    active = holder
    return promise
  }

  function run(): Promise<CompassProbeResult> {
    if (active) return active.promise
    const env = resolveEnv()
    const base = baseFromEnv(env, durationMs)

    // ① 보안 컨텍스트 — 아니면 권한 요청 0 · 리스너 0
    if (!env.isSecureContext) return Promise.resolve(terminalResult(base, 'insecure', 'not-requested'))
    // ② API 자체가 없으면 미지원 — 권한 요청 0
    if (!env.hasDeviceOrientationEvent || !env.target) return Promise.resolve(terminalResult(base, 'unsupported', 'not-required'))

    // ③ 권한 요청(iOS WKWebView) — 클릭 제스처 안에서 동기 호출 · 컨트롤러당 최대 1회(거부·오류 뒤 재요청 0)
    if (env.hasRequestPermission && env.requestPermission) {
      if (permissionOutcome === 'denied') return Promise.resolve(terminalResult(base, 'denied', permissionDetail))
      if (permissionOutcome === 'granted') return startListening(env, base)

      permissionRequestCount++
      let pending: Promise<unknown>
      try {
        pending = Promise.resolve(env.requestPermission())
      } catch (e) {
        permissionOutcome = 'denied'
        permissionDetail = `error: ${errorText(e)}`
        return Promise.resolve(terminalResult(base, 'denied', permissionDetail))
      }

      let cancelledWhilePending = false
      const holder: { promise: Promise<CompassProbeResult>; cancel: () => void } = {
        promise: undefined as unknown as Promise<CompassProbeResult>,
        cancel: () => {
          cancelledWhilePending = true
        },
      }
      const promise = pending.then(
        (res) => {
          if (active === holder) active = null
          const granted = res === 'granted' || (res as { state?: string } | null)?.state === 'granted'
          if (!granted) {
            permissionOutcome = 'denied'
            permissionDetail = typeof res === 'string' ? res : 'denied'
            return terminalResult(base, 'denied', permissionDetail)
          }
          permissionOutcome = 'granted'
          permissionDetail = 'granted'
          if (cancelledWhilePending) {
            return { ...terminalResult(base, 'unsupported', 'cancelled'), cancelled: true }
          }
          return startListening(env, base)
        },
        (e) => {
          if (active === holder) active = null
          permissionOutcome = 'denied'
          permissionDetail = `error: ${errorText(e)}`
          return terminalResult(base, 'denied', permissionDetail)
        },
      )
      holder.promise = promise
      active = holder
      return promise
    }

    permissionDetail = 'not-required'
    return startListening(env, base)
  }

  return {
    get permissionRequestCount() {
      return permissionRequestCount
    },
    get running() {
      return active != null
    },
    run,
    cancel() {
      active?.cancel()
    },
  }
}
