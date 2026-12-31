/**
 * 폰 WebView 화면(DOM) — v0.2.1 진단에서 v0.6.2 폰 UI/UX 전면 개편.
 *
 *  - 최상단 헤더: 앱 이름 + 버전 + 3×2 언어 선택 바(자동 + 5개 국어)
 *  - 상태 요약 1줄(접이식 `<details>`): 정상이면 **기본 접힘**(`✓ 안경 연결 정상 · 상세 보기`),
 *    오류/경고가 생기면 **자동 펼침** → 6단계 진단 + `다시 시도` + `진단 복사` + 오류 원문 + 갱신 시각
 *  - 섹션 1 `오프라인 지도`(phone-road-packs.ts) → 섹션 2 `도보 경로`(phone-routing-settings.ts)
 *    → 섹션 3 `피드백 · 정보`(Google Form · GitHub Issues · 개인정보처리방침 · 출처)
 *  - 모든 글자는 textContent 로만 넣는다(오류 문자열도 그대로 표시 — HTML 해석 없음).
 */
import {
  buildDiagSteps,
  collectDiagErrors,
  diagReportText,
  diagStatusLabel,
  overallStatus,
  type DiagSnapshot,
  type DiagStatus,
  type DiagStep,
} from './diag.ts'
import { mountPhoneRoutingSettings, type PhoneRoutingDeps, type PhoneRoutingView } from './phone-routing-settings.ts'
import { mountPhoneRoadPacks, type PhoneRoadPacksDeps, type PhoneRoadPacksView } from './phone-road-packs.ts'
import { mountPhoneCompassProbe, type PhoneCompassProbeDeps, type PhoneCompassProbeView } from './phone-compass-probe.ts'
import { mountPhoneHeadingSettings, type PhoneHeadingDeps, type PhoneHeadingView } from './phone-heading-settings.ts'
import { mountPhoneFlowDepthSettings, type PhoneFlowDepthDeps, type PhoneFlowDepthView } from './phone-flow-depth-settings.ts'
import { diagLang, diagText, type DiagText } from './diag-i18n.ts'
import { ATTRIBUTION_URL, FEEDBACK_FORM_URL, FEEDBACK_ISSUES_URL, PRIVACY_POLICY_URL } from './config.ts'
import { LANGUAGE_LABELS } from './i18n/index.ts'
import { LANG_PREFS, type LangPref } from './ui-lang.ts'

export interface PhoneDiagOptions {
  onRetry: () => void
  /** v0.5.4 UX-10 — 진단 화면 언어(ko/en/ja). 없으면 ko(기존 문구 호환) */
  lang?: string
  /** v0.4.0 BYOK 도보 경로 — 폰 설정 3단계 온보딩(선택). 없으면 진단 화면만. */
  routing?: PhoneRoutingDeps
  /** v0.5.2 — `오프라인 지도` 섹션(진단·도보 경로 설정과 분리). 없으면 표시하지 않는다. */
  roadPacks?: PhoneRoadPacksDeps
  /** v0.6.1 — 현재 언어 선택값(`auto` | 언어). 없으면 `auto` 로 표시(선택 바는 항상 그린다) */
  langPref?: LangPref
  /** v0.6.1 — 언어 선택 바에서 값을 고르면 호출(저장·전체 재렌더·안경 반영은 호출자 몫) */
  onLanguageChange?: (pref: LangPref) => void
  /** v0.8.2 — 진단 상세 안 `센서 프로브` 카드(0단계 WebView 센서 프로브). 없으면 기본(실제 window 환경) */
  compassProbe?: PhoneCompassProbeDeps
  /** v0.9.0 — 폰 설정 `방향` 섹션(나침반 방향 사용 opt-in 토글 · 기본 OFF). 없으면 표시하지 않는다 */
  heading?: PhoneHeadingDeps
  /** v1.2.0 — 폰 설정 `지도 표시` 섹션(입체 지도 2.5D 토글 · 기본 ON). 없으면 표시하지 않는다 */
  flowDepth?: PhoneFlowDepthDeps
}

export interface PhoneDiagView {
  root: HTMLElement
  update(snapshot: DiagSnapshot): void
  /** 설정 저장소가 바뀐 뒤 도보 경로 설정 섹션을 다시 그린다. */
  refreshRouting(): void
  /** v0.5.2 — 오프라인 지도 섹션을 다시 그린다. */
  refreshRoadPacks(): void
  /** v0.9.0 — `방향` 섹션(나침반 토글·교정 안내)을 다시 그린다. */
  refreshHeading(): void
  /** v1.2.0 — `지도 표시` 섹션(입체 지도 2.5D 토글)을 다시 그린다. */
  refreshFlowDepth(): void
  /** v0.6.3 LN-01 — 저장·다운로드 진행 중인가(진행 중이면 언어 변경을 보류한다) */
  isBusy(): boolean
  destroy(): void
}

const ICON: Record<DiagStatus, string> = {
  pending: '…',
  ok: '✓',
  warn: '!',
  fail: '✕',
  skip: '–',
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

async function copyToClipboard(text: string): Promise<boolean> {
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

function timeText(ms: number, lang?: string): string {
  const l = diagLang(lang)
  const locale =
    l === 'ko' ? 'ko-KR' : l === 'ja' ? 'ja-JP' : l === 'zh-Hans' ? 'zh-CN' : l === 'zh-Hant' ? 'zh-TW' : 'en-US'
  try {
    return new Date(ms).toLocaleTimeString(locale, { hour12: false })
  } catch {
    return new Date(ms).toISOString().slice(11, 19)
  }
}

/** v0.6.1 — 폰 화면 최상단 언어 선택 바: 자동(시스템 언어) + 5개 언어(한국어·English·日本語·简体中文·繁體中文) — v0.6.2 3×2 격자 */
function buildLangBar(T: DiagText, current: LangPref, onSelect?: (pref: LangPref) => void, isBlocked?: () => boolean): HTMLElement {
  const bar = el('div', 'tn-langbar')
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', T.langLabel)
  for (const pref of LANG_PREFS) {
    const active = pref === current
    const btn = el('button', `tn-lang-btn${active ? ' is-active' : ''}`, pref === 'auto' ? T.langAuto : LANGUAGE_LABELS[pref])
    btn.type = 'button'
    btn.dataset.pref = pref
    btn.setAttribute('aria-pressed', active ? 'true' : 'false')
    btn.addEventListener('click', () => {
      // v0.6.3 LN-01 — 저장·다운로드 중에는 언어를 바꾸지 않는다(remount 로 인한 취소 방지)
      if (isBlocked?.()) return
      if (!active && onSelect) onSelect(pref)
    })
    bar.appendChild(btn)
  }
  return bar
}

/** v0.6.2 — 하단 `피드백 · 정보`: Google Form · GitHub Issues + 개인정보처리방침 · 출처/라이선스 (0원 · 개인 연락처 0건) */
function buildFeedback(T: DiagText): HTMLElement {
  const sec = el('section', 'tn-feedback')
  sec.appendChild(el('h2', 'tn-feedback-title', T.feedbackTitle))
  const links = el('div', 'tn-feedback-links')
  const form = el('a', 'tn-feedback-link tn-feedback-link-form', T.feedbackForm)
  form.setAttribute('href', FEEDBACK_FORM_URL)
  form.setAttribute('target', '_blank')
  form.setAttribute('rel', 'noopener noreferrer')
  const issues = el('a', 'tn-feedback-link', T.feedbackIssues)
  issues.setAttribute('href', FEEDBACK_ISSUES_URL)
  issues.setAttribute('target', '_blank')
  issues.setAttribute('rel', 'noopener noreferrer')
  links.append(form, issues)
  const note = el('p', 'tn-feedback-note', T.feedbackNote)
  const info = el('div', 'tn-feedback-info')
  const privacy = el('a', 'tn-feedback-info-link', T.privacyLink)
  privacy.setAttribute('href', PRIVACY_POLICY_URL)
  // v0.6.3 UI-01 — 4개 링크 모두 새 창(_blank) + noopener noreferrer 로 정책을 통일한다
  privacy.setAttribute('target', '_blank')
  privacy.setAttribute('rel', 'noopener noreferrer')
  const attribution = el('a', 'tn-feedback-info-link', T.attributionLink)
  attribution.setAttribute('href', ATTRIBUTION_URL)
  attribution.setAttribute('target', '_blank')
  attribution.setAttribute('rel', 'noopener noreferrer')
  info.append(privacy, attribution)
  sec.append(links, note, info)
  return sec
}

function summaryLineText(st: DiagStatus, T: DiagText): string {
  const line =
    st === 'ok'
      ? T.statusSummaryOk
      : st === 'warn'
        ? T.statusSummaryWarn
        : st === 'fail'
          ? T.statusSummaryFail
          : T.statusSummaryPending
  return `${ICON[st]} ${line} · ${T.statusDetails}`
}

export function mountPhoneDiag(root: HTMLElement, opts: PhoneDiagOptions): PhoneDiagView {
  root.replaceChildren()
  const T = diagText(opts.lang)
  const L = opts.lang
  let lastSnapshot: DiagSnapshot | null = null
  let copiedTimer: ReturnType<typeof setTimeout> | null = null
  let prevStatus: DiagStatus | null = null
  let userToggled = false
  let lastHeadingSig = ''

  const wrap = el('div', 'tn-diag')

  // ── 최상단 헤더: 앱 이름 + 버전 + 3×2 언어 선택 바
  const header = el('header', 'tn-diag-head')
  const titleRow = el('div', 'tn-diag-title-row')
  const title = el('h1', 'tn-diag-title', T.appTitle)
  const ver = el('span', 'tn-diag-ver', '')
  titleRow.append(title, ver)
  let roadBusy = false
  const langBar = buildLangBar(T, opts.langPref ?? 'auto', opts.onLanguageChange, () => roadBusy)
  const langBusyNote = el('p', 'tn-lang-busy-note', T.langBusyNote)
  langBusyNote.setAttribute('role', 'status')
  langBusyNote.setAttribute('aria-live', 'polite')
  langBusyNote.hidden = true
  header.append(titleRow, langBar, langBusyNote)

  function setLangBusy(busy: boolean): void {
    langBusyNote.hidden = !busy
    for (const child of langBar.children) {
      const btn = child as HTMLButtonElement
      btn.disabled = busy
    }
  }

  // ── 상태 요약 1줄 + 접이식 상세(정상 기본 접힘 · 오류/경고 자동 펼침)
  const statusAcc = el('details', 'tn-status-acc')
  const statusSummary = el('summary', 'tn-status-summary', summaryLineText('pending', T))
  // v0.6.3 UX — 상태 요약을 스크린리더가 알 수 있게 role=status + aria-live
  statusSummary.setAttribute('role', 'status')
  statusSummary.setAttribute('aria-live', 'polite')
  statusAcc.dataset.status = 'pending'
  const statusBody = el('div', 'tn-status-body')
  const lead = el('p', 'tn-diag-lead', T.lead)
  const overall = el('div', 'tn-diag-overall', '')
  const list = el('ol', 'tn-diag-steps')

  const actions = el('div', 'tn-diag-actions')
  const retryBtn = el('button', 'tn-diag-btn tn-diag-btn-primary', T.retryBtn)
  retryBtn.type = 'button'
  const copyBtn = el('button', 'tn-diag-btn', T.copyBtn)
  copyBtn.type = 'button'
  actions.append(retryBtn, copyBtn)

  const errorsBox = el('section', 'tn-diag-errors')
  const errorsTitle = el('h2', 'tn-diag-errors-title', T.errorsTitle)
  const errorsPre = el('pre', 'tn-diag-errors-pre', '')
  errorsBox.append(errorsTitle, errorsPre)
  errorsBox.hidden = true

  const footer = el('footer', 'tn-diag-foot', '')

  // v0.8.2 — 0단계 센서 프로브 카드(접힌 상세 안 · 버튼을 누를 때만 10초 측정 · 자동 요청 0)
  const probeWrap = el('div', 'tn-probe-wrap')
  const probeView: PhoneCompassProbeView = mountPhoneCompassProbe(probeWrap, {
    lang: opts.lang,
    ...(opts.compassProbe ?? {}),
  })

  statusBody.append(lead, overall, list, actions, probeWrap, errorsBox, footer)
  statusAcc.append(statusSummary, statusBody)

  const roadPacksWrap = opts.roadPacks ? el('div', 'tn-packs-wrap') : null
  let roadPacksView: PhoneRoadPacksView | null = null
  const routingWrap = opts.routing ? el('div', 'tn-routing-wrap') : null
  let routingView: PhoneRoutingView | null = null
  // v0.9.0 — 폰 설정 `방향` 섹션(나침반 방향 사용 토글 · 기본 OFF)
  const headingWrap = opts.heading ? el('div', 'tn-heading-wrap') : null
  let headingView: PhoneHeadingView | null = null
  // v1.2.0 — 폰 설정 `지도 표시` 섹션(입체 지도 2.5D 토글 · 기본 ON)
  const flowDepthWrap = opts.flowDepth ? el('div', 'tn-flowdepth-wrap') : null
  let flowDepthView: PhoneFlowDepthView | null = null

  // v0.7.1 F-14 — 안경에서 키 설정 안내(no_key)가 왔을 때 폰 화면 상단 배너 → 아래 [도보 경로] 설정으로 연결
  const keyHelp = el('section', 'tn-keyhelp-banner')
  keyHelp.setAttribute('role', 'status')
  const keyHelpText = el('p', 'tn-keyhelp-text', T.keyHelpBanner)
  const keyHelpBtn = el('button', 'tn-diag-btn tn-keyhelp-btn', T.keyHelpOpen)
  keyHelpBtn.type = 'button'
  keyHelp.append(keyHelpText, keyHelpBtn)
  keyHelp.hidden = true
  keyHelpBtn.addEventListener('click', () => {
    try {
      routingWrap?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    } catch {
      /* ignore */
    }
    routingWrap?.classList.add('is-highlight')
  })

  // 섹션 순서: 상태 요약 → (키 설정 배너) → 1 오프라인 지도 → 2 도보 경로 → 3 피드백 · 정보
  wrap.append(header, statusAcc, keyHelp)
  if (roadPacksWrap) {
    wrap.appendChild(roadPacksWrap)
    // v0.6.3 LN-01 — 저장·다운로드 진행 상태를 받아 언어 버튼을 잠시 비활성화한다
    roadPacksView = mountPhoneRoadPacks(roadPacksWrap, {
      ...opts.roadPacks!,
      onBusyChange: (busy) => {
        roadBusy = busy
        setLangBusy(busy)
        opts.roadPacks?.onBusyChange?.(busy)
      },
    })
  }
  if (routingWrap) {
    wrap.appendChild(routingWrap)
    routingView = mountPhoneRoutingSettings(routingWrap, opts.routing!)
  }
  if (headingWrap) {
    wrap.appendChild(headingWrap)
    headingView = mountPhoneHeadingSettings(headingWrap, opts.heading!)
  }
  if (flowDepthWrap) {
    wrap.appendChild(flowDepthWrap)
    flowDepthView = mountPhoneFlowDepthSettings(flowDepthWrap, opts.flowDepth!)
  }
  wrap.appendChild(buildFeedback(T))
  root.appendChild(wrap)

  retryBtn.addEventListener('click', () => opts.onRetry())
  copyBtn.addEventListener('click', () => {
    if (!lastSnapshot) return
    void copyToClipboard(diagReportText(lastSnapshot, L)).then((ok) => {
      copyBtn.textContent = ok ? T.copiedBtn : T.copyFailedBtn
      if (copiedTimer) clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => {
        copyBtn.textContent = T.copyBtn
      }, 1800)
    })
  })
  // 사용자가 직접 여닫으면 그 뒤 자동 접힘/펼침으로 되돌리지 않는다(오류가 새로 생길 때만 펼침)
  statusSummary.addEventListener('click', () => {
    userToggled = true
  })

  function renderStep(li: HTMLLIElement, step: DiagStep): void {
    li.dataset.status = step.status
    li.className = `tn-diag-step is-${step.status}`
    const icon = li.firstElementChild as HTMLElement | null
    const body = li.children[1] as HTMLElement | undefined
    if (icon) icon.textContent = ICON[step.status]
    if (body) {
      const label = body.children[0] as HTMLElement | undefined
      const text = body.children[1] as HTMLElement | undefined
      if (label) label.textContent = step.label
      if (text) text.textContent = step.text
    }
    li.setAttribute('aria-label', `${step.label}: ${diagStatusLabel(step.status, L)} — ${step.text}`)
  }

  function makeStep(step: DiagStep): HTMLLIElement {
    const li = el('li', `tn-diag-step is-${step.status}`)
    const icon = el('span', 'tn-diag-step-icon', ICON[step.status])
    icon.setAttribute('aria-hidden', 'true')
    const body = el('div', 'tn-diag-step-body')
    body.append(el('div', 'tn-diag-step-label', step.label), el('div', 'tn-diag-step-text', step.text))
    li.append(icon, body)
    return li
  }

  function applyAccordion(st: DiagStatus): void {
    const prev = prevStatus
    const enteringError = (st === 'warn' || st === 'fail') && !(prev === 'warn' || prev === 'fail')
    if (enteringError) {
      // 오류/경고 발생 → 자동 펼침
      statusAcc.open = true
    } else if (!userToggled) {
      // 정상·확인 중 → 기본 접힘
      statusAcc.open = st === 'warn' || st === 'fail'
    }
    prevStatus = st
  }

  function update(snapshot: DiagSnapshot): void {
    lastSnapshot = snapshot
    // v0.9.0 — 방향 섹션 상태(교정 안내·센서 상태)가 바뀌면 다시 그린다 · v1.1.1 재시도·카운터 포함
    const p = snapshot.plugin
    const headingSig = p
      ? `${p.compassEnabled ? 1 : 0}|${p.compassSensorState ?? ''}|${p.compassCalibrationHint ? 1 : 0}|${p.compassEventsReceived ?? 0}|${p.compassEventsAccepted ?? 0}|${p.compassEventsRejected ?? 0}|${p.compassListenerCount ?? 0}|${p.compassRetryCount ?? 0}`
      : ''
    if (headingView && headingSig !== lastHeadingSig) {
      lastHeadingSig = headingSig
      headingView.refresh()
    }
    ver.textContent = `v${snapshot.version}`
    const steps = buildDiagSteps(snapshot, L)
    while (list.children.length > steps.length) list.removeChild(list.lastElementChild as Element)
    for (let i = 0; i < steps.length; i++) {
      let li = list.children[i] as HTMLLIElement | undefined
      if (!li) {
        li = makeStep(steps[i])
        list.appendChild(li)
      } else {
        renderStep(li, steps[i])
      }
    }
    const st = overallStatus(steps)
    statusAcc.dataset.status = st
    statusSummary.textContent = summaryLineText(st, T)
    applyAccordion(st)
    overall.dataset.status = st
    overall.textContent = `${T.overallPrefix}${diagStatusLabel(st, L)}`

    const errs = collectDiagErrors(snapshot)
    if (errs.length > 0) {
      errorsBox.hidden = false
      errorsPre.textContent = errs.join('\n')
    } else {
      errorsBox.hidden = true
      errorsPre.textContent = ''
    }

    // v0.7.1 F-14 — 안경에서 키/동의가 없어 막혔고 지금도 도보 경로를 쓸 수 없으면 배너를 보인다
    if (opts.routing) {
      const rs = opts.routing.settings
      const available = rs.mode === 'key' && rs.hasConsent() && rs.hasKey(rs.provider)
      keyHelp.hidden = !(snapshot.plugin?.keyHelpAt != null && !available)
    } else {
      keyHelp.hidden = true
    }

    const elapsed = Math.max(0, snapshot.updatedAt - snapshot.startedAt)
    footer.textContent = T.footer(timeText(snapshot.updatedAt, L), (elapsed / 1000).toFixed(1))
  }

  return {
    root,
    update,
    refreshRouting() {
      routingView?.refresh()
    },
    refreshRoadPacks() {
      roadPacksView?.refresh()
    },
    refreshHeading() {
      headingView?.refresh()
    },
    refreshFlowDepth() {
      flowDepthView?.refresh()
    },
    isBusy() {
      return roadBusy || (roadPacksView?.isBusy() ?? false)
    },
    destroy() {
      if (copiedTimer) clearTimeout(copiedTimer)
      probeView.destroy()
      routingView?.destroy()
      roadPacksView?.destroy()
      headingView?.destroy()
      flowDepthView?.destroy()
      wrap.remove()
    },
  }
}
