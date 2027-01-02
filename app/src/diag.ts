/**
 * 폰 WebView 진단 상태 (v0.2.1) — SDK·DOM 비의존 순수 모듈(노드 단위 테스트).
 *
 * v0.2.0 G2 빌드는 폰 화면을 일부러 비워 두었다(안경에만 그림). 그래서 폰만 보면
 * "아무것도 안 뜬" 것처럼 보였다. v0.2.1 부터 폰 화면에 단계별 진행 상황
 *  - 브리지 · 시작 화면(createStartUpPageContainer) · 위치 · 데이터 · 안경 화면 · 이벤트
 * 과 오류 문자열을 그대로 보여 준다. 안경에 그리는 화면은 v0.2.0 과 같다.
 */

/**
 * Toilet Nav — phone WebView diagnostics (v0.2.1) and shared error/diag text (v0.4.0 redaction).
 */
import { redactSecrets } from './core/routing/redact.ts'
import { diagLang, diagText } from './diag-i18n.ts'

export type DiagStatus = 'pending' | 'ok' | 'warn' | 'fail' | 'skip'

/** 안경 플러그인이 알려 주는 상태(plugin.ts 가 갱신, main.ts 의 폰 화면이 표시). */
export interface PluginDiag {
  startup: 'pending' | 'ok' | 'fail'
  startupResultCode: number | null
  startupAttempts: number
  startupContainerTotalNum: number | null
  startupError: string | null
  location: 'pending' | 'ok' | 'unavailable'
  locationAccuracyM: number | null
  locationUpdates: number
  locationUpdatesActive: boolean | null
  locationError: string | null
  /** v0.6.5 — 이동 화면 백업 위치 폴링(getAppLocation) 호출 횟수 */
  locationPolls: number
  /** v0.6.5 — 마지막 위치 수신 시각(ms epoch) — 새 푸시가 2초 이상 없을 때만 백업 폴링한다 */
  lastLocationFixAt: number | null
  /** v0.7.1 F-04 — 위치 스트림 상태(push_live/push_degraded/push_dead/idle) · DEAD 백오프(초) · 재구독 횟수 · 최근 1분 BLE 수신 횟수 */
  locationPhase?: string
  locationBackoffSec?: number
  locationResubscribes?: number
  bleFixesLastMin?: number
  /** v0.7.1 F-14 — 안경에서 키/동의 부족으로 경로 탐색이 막힌 시각(ms epoch) — 폰 화면 키 설정 배너 연결 */
  keyHelpAt?: number | null
  /** v0.8.0 — 자동 재탐색 시도 횟수(옵트인 ON 일 때만 0 초과) · 수동 재탐색 시도 횟수 · 경로 이탈 확정 이벤트 횟수 */
  autoRerouteCount: number
  manualRerouteCount: number
  offRouteEvents: number
  /** v0.9.0 — 폰 나침반 융합(축소안 A) 진단 카운터 — 메모리에서만(원시 heading·자세 시계열 저장 0) */
  compassEnabled: boolean
  compassSensorState: string
  compassSituation: string
  compassPoseState: string
  /** 센서 어댑터(`deviceorientationabsolute`)가 받은 이벤트 수 */
  compassEventsReceived: number
  /** 절대 방향으로 수용된 수 */
  compassEventsAccepted: number
  /** `abs` 거부 수(`absolute !== true` · alpha 비유한) */
  compassEventsRejected: number
  /** 다운샘플로 버린 수 */
  compassEventsDownsampled: number
  compassListenerCount: number
  /** v1.1.1 — 이번 장애에서 시작한 자동 재시도 횟수(0..compassMaxRetries) · 상한 · 확정 기능 부재 사유 */
  compassRetryCount?: number
  compassMaxRetries?: number
  compassTerminalReason?: string | null
  /** 간섭 쿨다운 진입 누적 횟수 */
  compassCooldownCount: number
  compassInterferenceUntilMs: number | null
  /** 자세 fallback(주머니·가방·화면 꺼짐) 누적 횟수 */
  compassPoseFallbackCount: number
  compassCalibrationHint: boolean
  /** 나침반 관측 주입 개정(locationSeq 와 별도) */
  compassHeadingRevision: number
  /** v1.2.0 — 적응형 2.5D 약도(FlowDepth) 상태·렌더러·사용 여부 */
  flowDepthMode?: string
  flowDepthEffectiveMode?: string
  flowDepthRenderer?: string
  flowDepthEnabled?: boolean
  /** v1.4.0 — 첫 화면 준비 상태(INITIALIZING/READY) · 실제 렌더러 기준 모드 배지 문구(진단 전용 카피) */
  flowDepthMapState?: string
  flowDepthBadge?: string | null
  /** v1.4.1 — 지도 준비 단계(ready/immediate/preparing/noRoad) · 라벨 글리프 미지원/대체 폴백 카운터(메모리만) */
  mapReadiness?: string
  labelFallbackUnsupported?: number
  labelFallbackAlt?: number
  labelFallbackLast?: string | null
  /** v1.3.0(P0-5) — 약도 렌더·억제·재탐색 진단 카운터(로컬만 · 위치 원본·API 키 미기록) */
  renderFailureCount?: number
  blankFramePreventedCount?: number
  sketchSuppressedMs?: number
  suppressSkipCount?: number
  /** v1.3.2 — 억제 상태 하트비트로 보낸 약도 수(긴급 토큰버킷 소비 0회 확인용) */
  heartbeatSketchCount?: number
  lastSuccessfulSketchAt?: number | null
  lastRenderFailReason?: string | null
  mapDelayed?: boolean
  rerouteLatencyMs?: number | null
  rerouteFailReason?: string | null
  data: 'pending' | 'ok' | 'empty' | 'error' | 'skipped'
  dataFacilities: number
  dataDetail: string
  dataError: string | null
  eventsReceived: number
  lastEvent: string | null
  view: string
  glassesSummary: string | null
  renderCount: number
  errors: string[]
  /** v1.4.2(diagCountersV1) — 화면 적용·복구 상세 카운터(선택·중첩 객체 · 기존 fixture 호환). 없으면 v1.4.1 표시 그대로 */
  renderHealth?: RenderHealthDiag
}

/**
 * v1.4.2(diagCountersV1) — 화면 적용·복구 진단 카운터(세션 메모리만 · 개인정보 0: 좌표·시설명·ID·검색어·API 키·payload 없음).
 *  · 입력: eventType 누락 진단(B7 정책은 변경하지 않음) · 복구 때문에 제한한 입력 수
 *  · 화면 적용: 시작 화면 성공 · rebuild/textContainerUpgrade 결과별 횟수 · Fast 티어 보류
 *  · 복구·목록: 재시도 횟수 · 연속 실패 · 마지막 실패 화면/종류 · 목록 갱신 억제 · stale 진입/해제 · 복구 상태 · 표시 신뢰도 · 마지막 렌더 사유
 */
export interface RenderHealthDiag {
  // 입력
  eventTypeMissingCount: number
  lastRawEventType: number | 'missing' | 'invalid' | null
  inputIgnoredRecoveryCount: number
  // 화면 적용
  startupSuccessCount: number
  rebuildAttemptCount: number
  rebuildSuccessCount: number
  rebuildFalseCount: number
  rebuildExceptionCount: number
  rebuildInvalidReturnCount: number
  rebuildTimeoutCount: number
  textUpgradeAttemptCount: number
  textUpgradeSuccessCount: number
  textUpgradeFalseCount: number
  textUpgradeExceptionCount: number
  /** v1.4.2 — textContainerUpgrade 비불리언 반환(안전 불변조건 위반 집계) */
  textUpgradeInvalidReturnCount: number
  fastDeferredCount: number
  // 복구·목록
  renderRetryCount: number
  consecutiveRenderFailures: number
  lastFailedFromKind: string | null
  lastFailedToKind: string | null
  lastRenderFailureKind: string | null
  listUpdateSuppressedCount: number
  staleEnterCount: number
  staleExitCount: number
  recoveryState: string
  displayConfidence: string
  lastRenderReason: string | null
}

export function createRenderHealthDiag(): RenderHealthDiag {
  return {
    eventTypeMissingCount: 0,
    lastRawEventType: null,
    inputIgnoredRecoveryCount: 0,
    startupSuccessCount: 0,
    rebuildAttemptCount: 0,
    rebuildSuccessCount: 0,
    rebuildFalseCount: 0,
    rebuildExceptionCount: 0,
    rebuildInvalidReturnCount: 0,
    rebuildTimeoutCount: 0,
    textUpgradeAttemptCount: 0,
    textUpgradeSuccessCount: 0,
    textUpgradeFalseCount: 0,
    textUpgradeExceptionCount: 0,
    textUpgradeInvalidReturnCount: 0,
    fastDeferredCount: 0,
    renderRetryCount: 0,
    consecutiveRenderFailures: 0,
    lastFailedFromKind: null,
    lastFailedToKind: null,
    lastRenderFailureKind: null,
    listUpdateSuppressedCount: 0,
    staleEnterCount: 0,
    staleExitCount: 0,
    recoveryState: 'idle',
    displayConfidence: 'unavailable',
    lastRenderReason: null,
  }
}

export function createPluginDiag(): PluginDiag {
  return {
    startup: 'pending',
    startupResultCode: null,
    startupAttempts: 0,
    startupContainerTotalNum: null,
    startupError: null,
    location: 'pending',
    locationAccuracyM: null,
    locationUpdates: 0,
    locationUpdatesActive: null,
    locationError: null,
    locationPolls: 0,
    lastLocationFixAt: null,
    locationPhase: 'idle',
    locationBackoffSec: 0,
    locationResubscribes: 0,
    bleFixesLastMin: 0,
    keyHelpAt: null,
    autoRerouteCount: 0,
    manualRerouteCount: 0,
    offRouteEvents: 0,
    compassEnabled: false,
    compassSensorState: 'idle',
    compassSituation: 'off',
    compassPoseState: 'unknown',
    compassEventsReceived: 0,
    compassEventsAccepted: 0,
    compassEventsRejected: 0,
    compassEventsDownsampled: 0,
    compassListenerCount: 0,
    compassRetryCount: 0,
    compassMaxRetries: 2,
    compassTerminalReason: null,
    compassCooldownCount: 0,
    compassInterferenceUntilMs: null,
    compassPoseFallbackCount: 0,
    compassCalibrationHint: false,
    compassHeadingRevision: 0,
    // v1.3.0 — 약도 렌더·억제·재탐색 진단 카운터
    renderFailureCount: 0,
    blankFramePreventedCount: 0,
    sketchSuppressedMs: 0,
    suppressSkipCount: 0,
    heartbeatSketchCount: 0,
    lastSuccessfulSketchAt: null,
    lastRenderFailReason: null,
    mapDelayed: false,
    rerouteLatencyMs: null,
    rerouteFailReason: null,
    data: 'pending',
    dataFacilities: 0,
    dataDetail: '',
    dataError: null,
    eventsReceived: 0,
    lastEvent: null,
    view: 'loading',
    glassesSummary: null,
    renderCount: 0,
    errors: [],
  }
}

/** Even Hub 브리지 대기 상태(진입점 main.ts). */
export interface BridgeDiag {
  status: DiagStatus
  attempts: number
  elapsedMs: number
  error: string | null
}

export interface DiagSnapshot {
  version: string
  bridge: BridgeDiag
  plugin: PluginDiag | null
  /** 진입점(bootG2)에서 잡은 오류 — 그대로 표시 */
  bootErrors: string[]
  startedAt: number
  updatedAt: number
}

export interface DiagStep {
  key: string
  label: string
  status: DiagStatus
  text: string
}

export function errorText(e: unknown): string {
  let raw: string
  if (e instanceof Error) raw = e.message || e.name
  else if (typeof e === 'string') raw = e
  else {
    try {
      raw = JSON.stringify(e)
    } catch {
      raw = String(e)
    }
  }
  // v0.4.0 — 오류 원문에 API 키·헤더·쿼리 토큰이 섞이지 않게 전역 마스킹
  return redactSecrets(raw)
}

export function describeStartupResult(code: number | null, lang?: string | null): string {
  const l = diagLang(lang)
  const zhH = l === 'zh-Hans'
  const zhT = l === 'zh-Hant'
  switch (code) {
    case 0:
      return l === 'en' ? 'success(0)' : l === 'ja' ? '成功(0)' : zhH ? '成功(0)' : zhT ? '成功(0)' : '성공(0)'
    case 1:
      return l === 'en' ? 'invalid(1) — bad container layout' : l === 'ja' ? 'invalid(1) — コンテナ構成が不正' : zhH ? 'invalid(1) — 容器布局无效' : zhT ? 'invalid(1) — 容器版面無效' : 'invalid(1) — 컨테이너 구성이 잘못됨'
    case 2:
      return l === 'en' ? 'oversize(2) — screen size exceeded' : l === 'ja' ? 'oversize(2) — 画面サイズ超過' : zhH ? 'oversize(2) — 超出屏幕尺寸' : zhT ? 'oversize(2) — 超出螢幕尺寸' : 'oversize(2) — 화면 크기 초과'
    case 3:
      return l === 'en' ? 'outOfMemory(3) — glasses out of memory' : l === 'ja' ? 'outOfMemory(3) — グラスのメモリ不足' : zhH ? 'outOfMemory(3) — 眼镜内存不足' : zhT ? 'outOfMemory(3) — 眼鏡記憶體不足' : 'outOfMemory(3) — 안경 메모리 부족'
    default:
      if (code == null) return l === 'en' ? 'no response' : l === 'ja' ? '応答なし' : zhH ? '无响应' : zhT ? '無回應' : '응답 없음'
      return l === 'en' ? `unknown code(${code})` : l === 'ja' ? `不明なコード(${code})` : zhH ? `未知代码(${code})` : zhT ? `未知代碼(${code})` : `알 수 없는 코드(${code})`
  }
}

/** OS 이벤트 번호(OsEventTypeList) → 사람이 읽는 이름 (v0.5.4 — lang 지원, 기본 ko) */
export function osEventLabel(type: number | null | undefined, lang?: string | null): string {
  return diagText(lang).osEventLabel(type)
}

export function viewLabel(view: string, lang?: string | null): string {
  return diagText(lang).viewLabel(view)
}

function secs(ms: number, lang?: string | null): string {
  return diagText(lang).secs(ms)
}

function bridgeStep(b: BridgeDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (b.status === 'ok') {
    return { key: 'bridge', label: T.bridgeLabel, status: 'ok', text: T.bridgeOk(b.attempts, secs(b.elapsedMs, lang)) }
  }
  if (b.status === 'fail') {
    return { key: 'bridge', label: T.bridgeLabel, status: 'fail', text: T.bridgeFail(b.attempts, secs(b.elapsedMs, lang), b.error) }
  }
  return { key: 'bridge', label: T.bridgeLabel, status: 'pending', text: T.bridgePending(b.attempts, secs(b.elapsedMs, lang)) }
}

function startupStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (p.startup === 'ok') {
    return { key: 'startup', label: T.startupLabel, status: 'ok', text: T.startupOk(String(p.startupContainerTotalNum ?? '-'), p.startupAttempts) }
  }
  if (p.startup === 'fail') {
    return {
      key: 'startup',
      label: T.startupLabel,
      status: 'fail',
      text: T.startupFail(p.startupAttempts, String(p.startupResultCode ?? '-'), p.startupError ?? describeStartupResult(p.startupResultCode, lang)),
    }
  }
  return {
    key: 'startup',
    label: T.startupLabel,
    status: 'pending',
    text: p.startupAttempts > 0 ? T.startupPending(p.startupAttempts) : T.startupStarting,
  }
}

function locationStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (p.location === 'ok') {
    const acc = p.locationAccuracyM == null ? T.locationAccUnknown : T.locationAccKnown(Math.round(p.locationAccuracyM))
    const stream = p.locationPhase ? ` · ${T.locationStream(p.locationPhase, p.bleFixesLastMin ?? 0, p.locationResubscribes ?? 0, p.locationBackoffSec ?? 0)}` : ''
    return {
      key: 'location',
      label: T.locationLabel,
      status: p.locationUpdatesActive === false ? 'warn' : 'ok',
      text: `${T.locationOk(acc, p.locationUpdates, p.locationUpdatesActive === false)}${stream}`,
    }
  }
  if (p.location === 'unavailable') {
    return { key: 'location', label: T.locationLabel, status: 'warn', text: T.locationUnavailable(p.locationError) }
  }
  return { key: 'location', label: T.locationLabel, status: 'pending', text: T.locationPending }
}

function dataStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (p.data === 'ok') {
    return { key: 'data', label: T.dataLabel, status: p.dataError ? 'warn' : 'ok', text: T.dataOk(p.dataDetail, p.dataError) }
  }
  if (p.data === 'empty') {
    return { key: 'data', label: T.dataLabel, status: 'warn', text: T.dataEmpty(p.dataDetail) }
  }
  if (p.data === 'error') {
    return { key: 'data', label: T.dataLabel, status: 'fail', text: T.dataError(p.dataError) }
  }
  if (p.data === 'skipped') {
    return { key: 'data', label: T.dataLabel, status: 'skip', text: T.dataSkipped(p.dataDetail) }
  }
  return { key: 'data', label: T.dataLabel, status: 'pending', text: T.dataPending(p.dataDetail) }
}

function glassesStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (p.startup === 'fail') {
    return { key: 'glasses', label: T.glassesLabel, status: 'fail', text: T.glassesStartupFail }
  }
  const summary = p.glassesSummary ? ` — ${p.glassesSummary}` : ''
  return {
    key: 'glasses',
    label: T.glassesLabel,
    status: p.startup === 'ok' ? 'ok' : 'pending',
    // v1.4.2(diagCountersV1) — 실제 전송과 보류를 함께 세는 renderCount 는 `화면 적용 집계`로 정정
    text: p.renderHealth ? T.glassesOkApplied(T.viewLabel(p.view), summary, p.renderCount) : T.glassesOk(T.viewLabel(p.view), summary, p.renderCount),
  }
}

/** v1.4.2(diagCountersV1) — 6단계 아래 하단 상세: 화면 적용·복구 카운터 */
function renderHealthStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  const h = p.renderHealth!
  const lines = [
    T.rhApplyLine(
      h.startupSuccessCount, h.rebuildAttemptCount, h.rebuildSuccessCount, h.rebuildFalseCount,
      h.rebuildExceptionCount, h.rebuildInvalidReturnCount, h.rebuildTimeoutCount,
    ),
    T.rhTextLine(h.textUpgradeAttemptCount, h.textUpgradeSuccessCount, h.textUpgradeFalseCount, h.textUpgradeExceptionCount),
    T.rhOtherLine(h.fastDeferredCount, h.listUpdateSuppressedCount, h.staleEnterCount, h.staleExitCount),
    T.rhRecoveryLine(h.renderRetryCount, h.consecutiveRenderFailures, T.recoveryPhaseLabel(h.recoveryState), T.confidenceLabel(h.displayConfidence)),
    T.rhLastFailLine(
      h.lastFailedFromKind ? T.viewLabel(h.lastFailedFromKind) : '-',
      h.lastFailedToKind ? T.viewLabel(h.lastFailedToKind) : '-',
      T.failureKindLabel(h.lastRenderFailureKind),
      T.renderReasonLabel(h.lastRenderReason),
    ),
  ]
  const status: DiagStatus = h.recoveryState === 'suspended' || h.consecutiveRenderFailures > 0 ? 'warn' : 'ok'
  return { key: 'renderHealth', label: T.runtimeLabel, status, text: lines.join('\n') }
}

function eventsStep(p: PluginDiag, lang?: string | null): DiagStep {
  const T = diagText(lang)
  if (p.eventsReceived === 0) {
    return { key: 'events', label: T.eventsLabel, status: 'pending', text: T.eventsPending }
  }
  return { key: 'events', label: T.eventsLabel, status: 'ok', text: T.eventsOk(p.eventsReceived, p.lastEvent ?? T.lastUnknown) }
}

/** 폰 진단 화면에 보여 줄 단계 목록(고정 6단계). v0.5.4 — lang(ko/en/ja), 기본 ko */
export function buildDiagSteps(s: DiagSnapshot, lang?: string | null): DiagStep[] {
  const T = diagText(lang)
  const steps: DiagStep[] = [bridgeStep(s.bridge, lang)]
  const p = s.plugin
  if (!p) {
    steps.push({ key: 'startup', label: T.startupLabel, status: 'pending', text: T.waitingBridge })
    steps.push({ key: 'location', label: T.locationLabel, status: 'pending', text: T.waiting })
    steps.push({ key: 'data', label: T.dataLabel, status: 'pending', text: T.waiting })
    steps.push({ key: 'glasses', label: T.glassesLabel, status: 'pending', text: T.waiting })
    steps.push({ key: 'events', label: T.eventsLabel, status: 'pending', text: T.waiting })
    return steps
  }
  steps.push(startupStep(p, lang), locationStep(p, lang), dataStep(p, lang), glassesStep(p, lang), eventsStep(p, lang))
  // v1.4.2(diagCountersV1) — 기존 6단계 틀 유지 + 하단 상세(renderHealth 가 있을 때만 · 기존 fixture 는 6단계 그대로)
  if (p.renderHealth) steps.push(renderHealthStep(p, lang))
  return steps
}

export function overallStatus(steps: DiagStep[]): DiagStatus {
  if (steps.some((x) => x.status === 'fail')) return 'fail'
  if (steps.some((x) => x.status === 'warn')) return 'warn'
  if (steps.some((x) => x.status === 'pending')) return 'pending'
  return 'ok'
}

export function diagStatusLabel(st: DiagStatus, lang?: string | null): string {
  return diagText(lang).statusLabel(st)
}

/** 모든 오류 문자열(진단 화면의 '오류' 칸 · 복사용). 원문 그대로. */
export function collectDiagErrors(s: DiagSnapshot): string[] {
  const out: string[] = []
  if (s.bridge.error) out.push(`bridge: ${s.bridge.error}`)
  for (const e of s.bootErrors) out.push(e)
  const p = s.plugin
  if (p) {
    if (p.startupError) out.push(`startup: ${p.startupError}`)
    if (p.locationError) out.push(`location: ${p.locationError}`)
    if (p.dataError) out.push(`data: ${p.dataError}`)
    for (const e of p.errors) out.push(e)
  }
  return [...new Set(out)].map((x) => redactSecrets(x))
}

/** 복사용 평문 — 그대로 붙여 보내면 진단에 필요한 모든 값이 된다. (v0.5.4 — lang, 기본 ko) */
export function diagReportText(s: DiagSnapshot, lang?: string | null): string {
  const T = diagText(lang)
  const lines: string[] = []
  lines.push(T.reportTitle(s.version))
  lines.push(T.reportUpdated(new Date(s.updatedAt).toISOString(), secs(s.updatedAt - s.startedAt, lang)))
  for (const st of buildDiagSteps(s, lang)) lines.push(`[${T.statusLabel(st.status)}] ${st.label}: ${st.text}`)
  const errs = collectDiagErrors(s)
  if (errs.length > 0) {
    lines.push(T.reportErrorsHeader)
    for (const e of errs) lines.push(e)
  }
  return redactSecrets(lines.join('\n'))
}
