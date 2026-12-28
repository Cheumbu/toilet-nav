/**
 * v0.8.2 — 폰 진단 상세 안 `센서 프로브` 카드 (0단계 WebView 센서 프로브 UI).
 *
 *  - `[나침반 센서 테스트]` 버튼을 **사용자가 직접 누를 때만** 10초 동안 샘플을 모은다(자동 실행 0).
 *  - 결과 요약: 지원 여부(지원 / 미지원 / 권한 거부 / HTTPS 아님) · 이벤트 종류 · 샘플 수 · 평균 Hz ·
 *    absolute 비율 · webkitCompassAccuracy · alpha/beta/gamma 범위 · 이벤트 간격 · 플랫폼/WebView · 보안 컨텍스트.
 *  - `[원시 JSON 복사]` — 섭이 님이 실기기에서 한 번 눌러 결과를 붙여넣을 수 있게 원시 JSON 을 클립보드로 복사한다
 *    (화면 표시·복사 전용 — 저장 0 · 전송 0).
 *  - 거부·미지원·비-HTTPS 에서도 `GPS 방향만으로 계속 동작해요`(5개 국어)만 조용히 보여 주고 오류 0.
 *  - 5개 국어 · 44px 터치 · aria-label · 고대비 다크(index.html 의 `--tn-*` 토큰만). 글자는 textContent 로만.
 */
import {
  COMPASS_PROBE_DURATION_MS,
  createCompassProbe,
  probeJson,
  type CompassProbeController,
  type CompassProbeEventKind,
  type CompassProbeResult,
  type CompassProbeStatus,
  type NumRange,
} from './companion/compass-probe.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

export interface CompassProbeText {
  title: string
  lead: string
  startBtn: string
  running(sec: number): string
  measuring: string
  againBtn: string
  resultLabel: string
  status: Record<CompassProbeStatus, string>
  eventLabel: string
  eventKind: Record<CompassProbeEventKind, string>
  samplesLabel: string
  samples(n: number, hz: string): string
  absoluteLabel: string
  absolute(pct: string): string
  accuracyLabel: string
  accuracyNone: string
  accuracy(median: string, min: string, max: string, count: number): string
  rangeLabel: string
  rangeNone: string
  rangePart(min: string, max: string): string
  gapsLabel: string
  gapsNone: string
  gaps(median: string, p95: string, max: string, missing: number): string
  platformLabel: string
  secureLabel: string
  yes: string
  no: string
  copyJsonBtn: string
  copiedBtn: string
  copyFailedBtn: string
  fallbackNote: string
  privacyNote: string
  jsonLabel: string
}

const KO: CompassProbeText = {
  title: '센서 프로브',
  lead: '나침반 센서가 이 기기에서 실제로 수신되는지 10초 동안 확인합니다. 값은 화면에만 표시되고 저장·전송하지 않아요.',
  startBtn: '나침반 센서 테스트',
  running: (sec) => `측정 중… ${sec}초`,
  measuring: '10초 동안 센서 값을 모으는 중…',
  againBtn: '다시 테스트',
  resultLabel: '결과',
  status: { supported: '지원', unsupported: '미지원', denied: '권한 거부', insecure: 'HTTPS 아님' },
  eventLabel: '이벤트 종류',
  eventKind: {
    webkitCompassHeading: 'webkitCompassHeading',
    deviceorientationabsolute: 'deviceorientationabsolute',
    deviceorientation: 'deviceorientation',
    none: '없음',
  },
  samplesLabel: '샘플 수 · 평균 Hz',
  samples: (n, hz) => `${n}개 · ${hz} Hz`,
  absoluteLabel: 'absolute 비율',
  absolute: (pct) => `${pct}%`,
  accuracyLabel: 'webkitCompassAccuracy',
  accuracyNone: '없음',
  accuracy: (median, min, max, count) => `중앙 ${median}° · ${min}~${max}° (${count}개)`,
  rangeLabel: 'alpha / beta / gamma 범위',
  rangeNone: '없음',
  rangePart: (min, max) => `${min}~${max}°`,
  gapsLabel: '이벤트 간격',
  gapsNone: '없음',
  gaps: (median, p95, max, missing) => `중앙 ${median}ms · 95p ${p95}ms · 최대 ${max}ms · 최대 연속 누락 ${missing}개`,
  platformLabel: '플랫폼 · WebView',
  secureLabel: '보안 컨텍스트',
  yes: '예',
  no: '아니오',
  copyJsonBtn: '원시 JSON 복사',
  copiedBtn: '복사됨 ✓',
  copyFailedBtn: '복사 실패',
  fallbackNote: 'GPS 방향만으로 계속 동작해요',
  privacyNote: '값은 이 화면에만 표시되고 저장·전송하지 않아요.',
  jsonLabel: '원시 JSON',
}

const EN: CompassProbeText = {
  title: 'Sensor probe',
  lead: 'Checks for 10 seconds whether the compass sensor actually reports on this device. Values stay on this screen — not saved, not sent.',
  startBtn: 'Test compass sensor',
  running: (sec) => `Measuring… ${sec}s`,
  measuring: 'Collecting sensor values for 10 seconds…',
  againBtn: 'Test again',
  resultLabel: 'Result',
  status: { supported: 'Supported', unsupported: 'Not supported', denied: 'Permission denied', insecure: 'Not HTTPS' },
  eventLabel: 'Event type',
  eventKind: {
    webkitCompassHeading: 'webkitCompassHeading',
    deviceorientationabsolute: 'deviceorientationabsolute',
    deviceorientation: 'deviceorientation',
    none: 'None',
  },
  samplesLabel: 'Samples · mean Hz',
  samples: (n, hz) => `${n} · ${hz} Hz`,
  absoluteLabel: 'absolute ratio',
  absolute: (pct) => `${pct}%`,
  accuracyLabel: 'webkitCompassAccuracy',
  accuracyNone: 'None',
  accuracy: (median, min, max, count) => `median ${median}° · ${min}–${max}° (${count})`,
  rangeLabel: 'alpha / beta / gamma range',
  rangeNone: 'None',
  rangePart: (min, max) => `${min}–${max}°`,
  gapsLabel: 'Event gaps',
  gapsNone: 'None',
  gaps: (median, p95, max, missing) => `median ${median} ms · p95 ${p95} ms · max ${max} ms · max consecutive missing ${missing}`,
  platformLabel: 'Platform · WebView',
  secureLabel: 'Secure context',
  yes: 'Yes',
  no: 'No',
  copyJsonBtn: 'Copy raw JSON',
  copiedBtn: 'Copied ✓',
  copyFailedBtn: 'Copy failed',
  fallbackNote: 'Continuing with GPS direction only',
  privacyNote: 'Values stay on this screen only — not saved, not sent.',
  jsonLabel: 'Raw JSON',
}

const JA: CompassProbeText = {
  title: 'センサープローブ',
  lead: 'コンパスセンサーがこの端末で実際に受信できるか10秒間確認します。値はこの画面に表示するだけで、保存・送信しません。',
  startBtn: 'コンパスセンサーをテスト',
  running: (sec) => `計測中… ${sec}秒`,
  measuring: '10秒間センサーの値を集めています…',
  againBtn: 'もう一度テスト',
  resultLabel: '結果',
  status: { supported: '対応', unsupported: '非対応', denied: '権限が拒否されました', insecure: 'HTTPS ではありません' },
  eventLabel: 'イベントの種類',
  eventKind: {
    webkitCompassHeading: 'webkitCompassHeading',
    deviceorientationabsolute: 'deviceorientationabsolute',
    deviceorientation: 'deviceorientation',
    none: 'なし',
  },
  samplesLabel: 'サンプル数 · 平均 Hz',
  samples: (n, hz) => `${n}件 · ${hz} Hz`,
  absoluteLabel: 'absolute の割合',
  absolute: (pct) => `${pct}%`,
  accuracyLabel: 'webkitCompassAccuracy',
  accuracyNone: 'なし',
  accuracy: (median, min, max, count) => `中央 ${median}° · ${min}〜${max}° (${count}件)`,
  rangeLabel: 'alpha / beta / gamma の範囲',
  rangeNone: 'なし',
  rangePart: (min, max) => `${min}〜${max}°`,
  gapsLabel: 'イベント間隔',
  gapsNone: 'なし',
  gaps: (median, p95, max, missing) => `中央 ${median}ms · 95p ${p95}ms · 最大 ${max}ms · 最大連続欠落 ${missing}件`,
  platformLabel: 'プラットフォーム · WebView',
  secureLabel: 'セキュアコンテキスト',
  yes: 'はい',
  no: 'いいえ',
  copyJsonBtn: '生JSONをコピー',
  copiedBtn: 'コピーしました ✓',
  copyFailedBtn: 'コピー失敗',
  fallbackNote: 'GPSの方向のみで案内を続けます',
  privacyNote: '値はこの画面に表示するだけで、保存・送信しません。',
  jsonLabel: '生JSON',
}

const ZH_HANS: CompassProbeText = {
  title: '传感器探测',
  lead: '用 10 秒确认指南针传感器在这台设备上是否真的能收到数据。数值只显示在此画面，不保存、不上传。',
  startBtn: '测试指南针传感器',
  running: (sec) => `测量中… ${sec}秒`,
  measuring: '正在收集 10 秒的传感器数据…',
  againBtn: '再次测试',
  resultLabel: '结果',
  status: { supported: '支持', unsupported: '不支持', denied: '权限被拒绝', insecure: '非 HTTPS' },
  eventLabel: '事件类型',
  eventKind: {
    webkitCompassHeading: 'webkitCompassHeading',
    deviceorientationabsolute: 'deviceorientationabsolute',
    deviceorientation: 'deviceorientation',
    none: '无',
  },
  samplesLabel: '样本数 · 平均 Hz',
  samples: (n, hz) => `${n}个 · ${hz} Hz`,
  absoluteLabel: 'absolute 比例',
  absolute: (pct) => `${pct}%`,
  accuracyLabel: 'webkitCompassAccuracy',
  accuracyNone: '无',
  accuracy: (median, min, max, count) => `中位 ${median}° · ${min}~${max}° (${count}个)`,
  rangeLabel: 'alpha / beta / gamma 范围',
  rangeNone: '无',
  rangePart: (min, max) => `${min}~${max}°`,
  gapsLabel: '事件间隔',
  gapsNone: '无',
  gaps: (median, p95, max, missing) => `中位 ${median}ms · 95p ${p95}ms · 最大 ${max}ms · 最大连续缺失 ${missing}个`,
  platformLabel: '平台 · WebView',
  secureLabel: '安全上下文',
  yes: '是',
  no: '否',
  copyJsonBtn: '复制原始 JSON',
  copiedBtn: '已复制 ✓',
  copyFailedBtn: '复制失败',
  fallbackNote: '仅使用 GPS 方向继续导航',
  privacyNote: '数值只显示在此画面，不保存、不上传。',
  jsonLabel: '原始 JSON',
}

const ZH_HANT: CompassProbeText = {
  title: '感測器探測',
  lead: '用 10 秒確認指南針感測器在這台裝置上是否真的能收到資料。數值只顯示在此畫面，不儲存、不上傳。',
  startBtn: '測試指南針感測器',
  running: (sec) => `測量中… ${sec}秒`,
  measuring: '正在收集 10 秒的感測器資料…',
  againBtn: '再次測試',
  resultLabel: '結果',
  status: { supported: '支援', unsupported: '不支援', denied: '權限被拒絕', insecure: '非 HTTPS' },
  eventLabel: '事件類型',
  eventKind: {
    webkitCompassHeading: 'webkitCompassHeading',
    deviceorientationabsolute: 'deviceorientationabsolute',
    deviceorientation: 'deviceorientation',
    none: '無',
  },
  samplesLabel: '樣本數 · 平均 Hz',
  samples: (n, hz) => `${n}個 · ${hz} Hz`,
  absoluteLabel: 'absolute 比例',
  absolute: (pct) => `${pct}%`,
  accuracyLabel: 'webkitCompassAccuracy',
  accuracyNone: '無',
  accuracy: (median, min, max, count) => `中位 ${median}° · ${min}~${max}° (${count}個)`,
  rangeLabel: 'alpha / beta / gamma 範圍',
  rangeNone: '無',
  rangePart: (min, max) => `${min}~${max}°`,
  gapsLabel: '事件間隔',
  gapsNone: '無',
  gaps: (median, p95, max, missing) => `中位 ${median}ms · 95p ${p95}ms · 最大 ${max}ms · 最大連續缺失 ${missing}個`,
  platformLabel: '平台 · WebView',
  secureLabel: '安全上下文',
  yes: '是',
  no: '否',
  copyJsonBtn: '複製原始 JSON',
  copiedBtn: '已複製 ✓',
  copyFailedBtn: '複製失敗',
  fallbackNote: '僅使用 GPS 方向繼續導航',
  privacyNote: '數值只顯示在此畫面，不儲存、不上傳。',
  jsonLabel: '原始 JSON',
}

export const COMPASS_PROBE_TEXT: Record<Lang, CompassProbeText> = {
  ko: KO,
  en: EN,
  ja: JA,
  'zh-Hans': ZH_HANS,
  'zh-Hant': ZH_HANT,
}

export function compassProbeText(lang?: string | null): CompassProbeText {
  return COMPASS_PROBE_TEXT[resolveLanguage(lang ?? 'ko')]
}

export interface PhoneCompassProbeDeps {
  lang?: string
  /** 테스트용 — 기본은 실제 window 환경을 읽는 컨트롤러 */
  probe?: CompassProbeController
  /** 테스트용 — 기본은 navigator.clipboard + textarea 폴백 */
  copy?: (text: string) => Promise<boolean>
  /** 측정 완료 콜백(선택 — 진단 로그·테스트용) */
  onResult?: (result: CompassProbeResult) => void
  /** 버튼에 표시할 측정 시간(초) — 기본 10초 */
  durationSec?: number
}

export interface PhoneCompassProbeView {
  root: HTMLElement
  isRunning(): boolean
  destroy(): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

async function defaultCopy(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
    document.body.appendChild(ta)
    ta.select()
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function num(v: number): string {
  return String(Math.round(v * 10) / 10)
}

function pct(ratio: number): string {
  const p = Math.round(ratio * 1000) / 10
  return String(Number.isInteger(p) ? p : p.toFixed(1))
}

function rangePair(T: CompassProbeText, r: NumRange | null): string | null {
  return r ? T.rangePart(num(r.min), num(r.max)) : null
}

export function mountPhoneCompassProbe(container: HTMLElement, deps: PhoneCompassProbeDeps = {}): PhoneCompassProbeView {
  const T = compassProbeText(deps.lang)
  const probe = deps.probe ?? createCompassProbe()
  const copy = deps.copy ?? defaultCopy
  const durationSec = Math.max(1, Math.round(deps.durationSec ?? COMPASS_PROBE_DURATION_MS / 1000))
  let running = false
  let destroyed = false
  let last: CompassProbeResult | null = null
  let copyTimer: ReturnType<typeof setTimeout> | null = null

  const root = el('section', 'tn-probe')
  root.setAttribute('aria-label', T.title)
  const title = el('h3', 'tn-probe-title', T.title)
  const lead = el('p', 'tn-probe-lead', T.lead)
  const startBtn = el('button', 'tn-probe-btn tn-probe-start', T.startBtn)
  startBtn.type = 'button'
  startBtn.setAttribute('aria-label', T.startBtn)
  const statusEl = el('p', 'tn-probe-status', '')
  statusEl.setAttribute('role', 'status')
  statusEl.setAttribute('aria-live', 'polite')
  const rows = el('dl', 'tn-probe-rows')
  rows.hidden = true
  const actions = el('div', 'tn-probe-actions')
  actions.hidden = true
  const copyBtn = el('button', 'tn-probe-btn tn-probe-copy', T.copyJsonBtn)
  copyBtn.type = 'button'
  copyBtn.setAttribute('aria-label', T.copyJsonBtn)
  actions.appendChild(copyBtn)
  const jsonPre = el('pre', 'tn-probe-json', '')
  jsonPre.hidden = true
  jsonPre.setAttribute('aria-label', T.jsonLabel)
  const fallback = el('p', 'tn-probe-fallback', T.fallbackNote)
  fallback.hidden = true
  const note = el('p', 'tn-probe-note', T.privacyNote)

  root.append(title, lead, startBtn, statusEl, rows, actions, jsonPre, fallback, note)
  container.appendChild(root)

  function makeRow(label: string, value: string): HTMLElement {
    const row = el('div', 'tn-probe-row')
    row.appendChild(el('dt', 'tn-probe-label', label))
    row.appendChild(el('dd', 'tn-probe-value', value))
    return row
  }

  function rangeText(r: CompassProbeResult): string {
    const parts: string[] = []
    const a = rangePair(T, r.alpha)
    const b = rangePair(T, r.beta)
    const g = rangePair(T, r.gamma)
    if (a) parts.push(`α ${a}`)
    if (b) parts.push(`β ${b}`)
    if (g) parts.push(`γ ${g}`)
    return parts.length > 0 ? parts.join(' · ') : T.rangeNone
  }

  function renderResult(result: CompassProbeResult): void {
    last = result
    statusEl.dataset.kind = result.status === 'supported' ? 'ok' : 'warn'
    statusEl.textContent = T.status[result.status]

    const acc = result.compassAccuracy
    const gaps =
      result.medianGapMs != null && result.p95GapMs != null && result.maxGapMs != null
        ? T.gaps(num(result.medianGapMs), num(result.p95GapMs), num(result.maxGapMs), result.maxConsecutiveMissing)
        : T.gapsNone

    rows.replaceChildren(
      makeRow(T.resultLabel, T.status[result.status]),
      makeRow(T.eventLabel, T.eventKind[result.eventKind]),
      makeRow(T.samplesLabel, T.samples(result.sampleCount, result.meanHz.toFixed(1))),
      makeRow(T.absoluteLabel, T.absolute(pct(result.absoluteRatio))),
      makeRow(T.accuracyLabel, acc ? T.accuracy(num(acc.median), num(acc.min), num(acc.max), acc.count) : T.accuracyNone),
      makeRow(T.rangeLabel, rangeText(result)),
      makeRow(T.gapsLabel, gaps),
      makeRow(T.platformLabel, result.platform.label),
      makeRow(T.secureLabel, result.secureContext ? T.yes : T.no),
    )
    rows.hidden = false

    jsonPre.textContent = probeJson(result)
    jsonPre.hidden = false
    actions.hidden = false
    copyBtn.disabled = false
    copyBtn.textContent = T.copyJsonBtn
    copyBtn.setAttribute('aria-label', T.copyJsonBtn)

    fallback.hidden = result.status === 'supported'
    if (result.status === 'denied' || result.status === 'insecure') {
      // 거부·비-HTTPS 는 다시 눌러도 같은 결과다 — 재요청 0회, 버튼을 조용히 잠근다.
      startBtn.disabled = true
      startBtn.textContent = T.status[result.status]
      startBtn.setAttribute('aria-label', T.status[result.status])
    } else {
      startBtn.disabled = false
      startBtn.textContent = T.againBtn
      startBtn.setAttribute('aria-label', T.againBtn)
    }
  }

  startBtn.addEventListener('click', () => {
    if (running || destroyed) return
    running = true
    startBtn.disabled = true
    startBtn.textContent = T.running(durationSec)
    statusEl.dataset.kind = ''
    statusEl.textContent = T.measuring
    rows.hidden = true
    actions.hidden = true
    jsonPre.hidden = true
    fallback.hidden = true
    let p: Promise<CompassProbeResult>
    try {
      // 클릭 핸들러 안에서 동기 호출 — iOS WKWebView requestPermission 제스처를 지킨다.
      p = probe.run()
    } catch {
      running = false
      startBtn.disabled = false
      startBtn.textContent = T.startBtn
      statusEl.dataset.kind = 'warn'
      statusEl.textContent = T.status.unsupported
      fallback.hidden = false
      return
    }
    void p
      .then((result) => {
        if (destroyed) return
        running = false
        renderResult(result)
        deps.onResult?.(result)
      })
      .catch(() => {
        if (destroyed) return
        running = false
        startBtn.disabled = false
        startBtn.textContent = T.startBtn
        statusEl.dataset.kind = 'warn'
        statusEl.textContent = T.status.unsupported
        fallback.hidden = false
      })
  })

  copyBtn.addEventListener('click', () => {
    if (!last) return
    void copy(probeJson(last)).then((ok) => {
      if (destroyed) return
      copyBtn.textContent = ok ? T.copiedBtn : T.copyFailedBtn
      if (copyTimer) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        copyBtn.textContent = T.copyJsonBtn
      }, 1800)
    })
  })

  return {
    root,
    isRunning() {
      return running
    },
    destroy() {
      destroyed = true
      if (copyTimer) clearTimeout(copyTimer)
      try {
        probe.cancel()
      } catch {
        /* ignore */
      }
      root.remove()
    },
  }
}
