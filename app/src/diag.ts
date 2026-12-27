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

export function describeStartupResult(code: number | null): string {
  switch (code) {
    case 0:
      return '성공(0)'
    case 1:
      return 'invalid(1) — 컨테이너 구성이 잘못됨'
    case 2:
      return 'oversize(2) — 화면 크기 초과'
    case 3:
      return 'outOfMemory(3) — 안경 메모리 부족'
    default:
      return code == null ? '응답 없음' : `알 수 없는 코드(${code})`
  }
}

/** OS 이벤트 번호(OsEventTypeList) → 사람이 읽는 이름 */
export function osEventLabel(type: number | null | undefined): string {
  switch (type) {
    case 0:
      return '탭'
    case 1:
      return '위로 스크롤'
    case 2:
      return '아래로 스크롤'
    case 3:
      return '더블탭'
    case 4:
      return '포그라운드 진입'
    case 5:
      return '포그라운드 이탈'
    case 6:
      return '비정상 종료'
    case 7:
      return '시스템 종료'
    case 8:
      return 'IMU 보고'
    case 9:
      return '길게 누르기'
    case 10:
      return '길게 누르기 해제'
    default:
      return `이벤트 ${type == null ? '?' : type}`
  }
}

export function viewLabel(view: string): string {
  switch (view) {
    case 'loading':
      return '로딩 화면'
    case 'list':
      return '목록 화면'
    case 'detail':
      return '상세 화면'
    case 'move':
      return '이동 화면'
    case 'message':
      return '안내 메시지'
    default:
      return view || '화면 없음'
  }
}

function secs(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}초`
}

function bridgeStep(b: BridgeDiag): DiagStep {
  if (b.status === 'ok') {
    return { key: 'bridge', label: 'Even Hub 브리지', status: 'ok', text: `연결됨 · 시도 ${b.attempts}회 · ${secs(b.elapsedMs)}` }
  }
  if (b.status === 'fail') {
    return {
      key: 'bridge',
      label: 'Even Hub 브리지',
      status: 'fail',
      text: `연결 실패 · 시도 ${b.attempts}회 · ${secs(b.elapsedMs)} — ${b.error ?? 'Even Hub 브리지가 응답하지 않았습니다'}`,
    }
  }
  return {
    key: 'bridge',
    label: 'Even Hub 브리지',
    status: 'pending',
    text: `연결 확인 중… (시도 ${b.attempts}회 · ${secs(b.elapsedMs)} 경과)`,
  }
}

function startupStep(p: PluginDiag): DiagStep {
  if (p.startup === 'ok') {
    return {
      key: 'startup',
      label: '안경 시작 화면',
      status: 'ok',
      text: `생성 성공 · 결과 0 · 컨테이너 ${p.startupContainerTotalNum ?? '-'}개 · 시도 ${p.startupAttempts}회`,
    }
  }
  if (p.startup === 'fail') {
    return {
      key: 'startup',
      label: '안경 시작 화면',
      status: 'fail',
      text: `생성 실패 · 시도 ${p.startupAttempts}회 · 결과 코드 ${p.startupResultCode ?? '-'} — ${p.startupError ?? describeStartupResult(p.startupResultCode)}`,
    }
  }
  return {
    key: 'startup',
    label: '안경 시작 화면',
    status: 'pending',
    text: p.startupAttempts > 0 ? `createStartUpPageContainer 호출 중… (시도 ${p.startupAttempts}회)` : '시작 화면을 만드는 중…',
  }
}

function locationStep(p: PluginDiag): DiagStep {
  if (p.location === 'ok') {
    const acc = p.locationAccuracyM == null ? '정확도 정보 없음' : `정확도 ±${Math.round(p.locationAccuracyM)}m`
    const extra = p.locationUpdatesActive === false ? ' · 자동 위치 갱신 시작 안 됨' : ''
    return {
      key: 'location',
      label: '위치',
      status: p.locationUpdatesActive === false ? 'warn' : 'ok',
      text: `확인됨 · ${acc} · 갱신 ${p.locationUpdates}회${extra}`,
    }
  }
  if (p.location === 'unavailable') {
    return {
      key: 'location',
      label: '위치',
      status: 'warn',
      text: p.locationError
        ? `응답 없음 — ${p.locationError}`
        : '응답 없음 (위치 권한이 거부됐거나 시간 초과) · 안경에 "위치를 찾을 수 없음"이 뜨고, 안경을 탭하면 다시 시도합니다',
    }
  }
  return { key: 'location', label: '위치', status: 'pending', text: '위치를 요청하는 중…' }
}

function dataStep(p: PluginDiag): DiagStep {
  if (p.data === 'ok') {
    return {
      key: 'data',
      label: '데이터',
      status: p.dataError ? 'warn' : 'ok',
      text: `받음 · ${p.dataDetail}${p.dataError ? ` · 일부 오류: ${p.dataError}` : ''}`,
    }
  }
  if (p.data === 'empty') {
    return { key: 'data', label: '데이터', status: 'warn', text: `받았지만 표시할 시설 없음 · ${p.dataDetail}` }
  }
  if (p.data === 'error') {
    return { key: 'data', label: '데이터', status: 'fail', text: `실패 — ${p.dataError ?? '원인 문자열 없음'}` }
  }
  if (p.data === 'skipped') {
    return { key: 'data', label: '데이터', status: 'skip', text: p.dataDetail || '검색을 건너뜀' }
  }
  return { key: 'data', label: '데이터', status: 'pending', text: p.dataDetail || '주변 화장실 데이터를 요청하는 중…' }
}

function glassesStep(p: PluginDiag): DiagStep {
  if (p.startup === 'fail') {
    return { key: 'glasses', label: '안경 화면', status: 'fail', text: '시작 화면 생성에 실패해 안경에 그리지 못했습니다' }
  }
  const summary = p.glassesSummary ? ` — ${p.glassesSummary}` : ''
  return {
    key: 'glasses',
    label: '안경 화면',
    status: p.startup === 'ok' ? 'ok' : 'pending',
    text: `${viewLabel(p.view)}${summary} · 화면 전송 ${p.renderCount}회`,
  }
}

function eventsStep(p: PluginDiag): DiagStep {
  if (p.eventsReceived === 0) {
    return { key: 'events', label: '안경 이벤트', status: 'pending', text: '아직 없음 (안경 탭 · 더블탭을 기다리는 중)' }
  }
  return { key: 'events', label: '안경 이벤트', status: 'ok', text: `${p.eventsReceived}회 수신 · 마지막: ${p.lastEvent ?? '알 수 없음'}` }
}

/** 폰 진단 화면에 보여 줄 단계 목록(고정 6단계). */
export function buildDiagSteps(s: DiagSnapshot): DiagStep[] {
  const steps: DiagStep[] = [bridgeStep(s.bridge)]
  const p = s.plugin
  if (!p) {
    steps.push({ key: 'startup', label: '안경 시작 화면', status: 'pending', text: '브리지 연결을 기다리는 중…' })
    steps.push({ key: 'location', label: '위치', status: 'pending', text: '대기 중…' })
    steps.push({ key: 'data', label: '데이터', status: 'pending', text: '대기 중…' })
    steps.push({ key: 'glasses', label: '안경 화면', status: 'pending', text: '대기 중…' })
    steps.push({ key: 'events', label: '안경 이벤트', status: 'pending', text: '대기 중…' })
    return steps
  }
  steps.push(startupStep(p), locationStep(p), dataStep(p), glassesStep(p), eventsStep(p))
  return steps
}

export function overallStatus(steps: DiagStep[]): DiagStatus {
  if (steps.some((x) => x.status === 'fail')) return 'fail'
  if (steps.some((x) => x.status === 'warn')) return 'warn'
  if (steps.some((x) => x.status === 'pending')) return 'pending'
  return 'ok'
}

export function diagStatusLabel(st: DiagStatus): string {
  switch (st) {
    case 'ok':
      return '정상'
    case 'warn':
      return '주의'
    case 'fail':
      return '실패'
    case 'skip':
      return '건너뜀'
    default:
      return '대기'
  }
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

/** 복사용 평문 — 그대로 붙여 보내면 진단에 필요한 모든 값이 된다. */
export function diagReportText(s: DiagSnapshot): string {
  const lines: string[] = []
  lines.push(`공공 화장실 내비 v${s.version} 진단`)
  lines.push(`갱신 ${new Date(s.updatedAt).toISOString()} · 시작 후 ${secs(s.updatedAt - s.startedAt)}`)
  for (const st of buildDiagSteps(s)) lines.push(`[${diagStatusLabel(st.status)}] ${st.label}: ${st.text}`)
  const errs = collectDiagErrors(s)
  if (errs.length > 0) {
    lines.push('--- 오류 ---')
    for (const e of errs) lines.push(e)
  }
  return redactSecrets(lines.join('\n'))
}
