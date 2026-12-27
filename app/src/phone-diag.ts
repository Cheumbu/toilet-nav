/**
 * 폰 WebView 진단 화면(DOM) — v0.2.1.
 *
 * 안경 화면(glasses)은 v0.2.0 그대로 두고, 폰 화면은 빈 화면 대신 이 페이지를 보여 준다.
 * 모든 글자는 textContent 로만 넣는다(오류 문자열도 그대로 표시 — HTML 해석 없음).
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
import { diagLang, diagText } from './diag-i18n.ts'

export interface PhoneDiagOptions {
  onRetry: () => void
  /** v0.5.4 UX-10 — 진단 화면 언어(ko/en/ja). 없으면 ko(기존 문구 호환) */
  lang?: string
  /** v0.4.0 BYOK 도보 경로 — 폰 설정 3단계 온보딩(선택). 없으면 진단 화면만. */
  routing?: PhoneRoutingDeps
  /** v0.5.2 — `[오프라인 도로 팩]` 섹션(진단·도보 경로 설정과 분리). 없으면 표시하지 않는다. */
  roadPacks?: PhoneRoadPacksDeps
}

export interface PhoneDiagView {
  root: HTMLElement
  update(snapshot: DiagSnapshot): void
  /** 설정 저장소가 바뀐 뒤 도보 경로 설정 섹션을 다시 그린다. */
  refreshRouting(): void
  /** v0.5.2 — 오프라인 도로 팩 섹션을 다시 그린다. */
  refreshRoadPacks(): void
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
  const locale = diagLang(lang) === 'ko' ? 'ko-KR' : diagLang(lang) === 'ja' ? 'ja-JP' : 'en-US'
  try {
    return new Date(ms).toLocaleTimeString(locale, { hour12: false })
  } catch {
    return new Date(ms).toISOString().slice(11, 19)
  }
}

export function mountPhoneDiag(root: HTMLElement, opts: PhoneDiagOptions): PhoneDiagView {
  root.replaceChildren()
  const T = diagText(opts.lang)
  const L = opts.lang
  let lastSnapshot: DiagSnapshot | null = null
  let copiedTimer: ReturnType<typeof setTimeout> | null = null

  const wrap = el('div', 'tn-diag')

  const header = el('header', 'tn-diag-head')
  const titleRow = el('div', 'tn-diag-title-row')
  const title = el('h1', 'tn-diag-title', T.appTitle)
  const ver = el('span', 'tn-diag-ver', '')
  titleRow.append(title, ver)
  const lead = el('p', 'tn-diag-lead', T.lead)
  const overall = el('div', 'tn-diag-overall', '')
  header.append(titleRow, lead, overall)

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

  const routingWrap = opts.routing ? el('div', 'tn-routing-wrap') : null
  let routingView: PhoneRoutingView | null = null
  const roadPacksWrap = opts.roadPacks ? el('div', 'tn-packs-wrap') : null
  let roadPacksView: PhoneRoadPacksView | null = null

  wrap.append(header, list, actions, errorsBox)
  if (routingWrap) {
    wrap.appendChild(routingWrap)
    routingView = mountPhoneRoutingSettings(routingWrap, opts.routing!)
  }
  if (roadPacksWrap) {
    wrap.appendChild(roadPacksWrap)
    roadPacksView = mountPhoneRoadPacks(roadPacksWrap, opts.roadPacks!)
  }
  wrap.appendChild(footer)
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

  function update(snapshot: DiagSnapshot): void {
    lastSnapshot = snapshot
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
    destroy() {
      if (copiedTimer) clearTimeout(copiedTimer)
      routingView?.destroy()
      roadPacksView?.destroy()
      wrap.remove()
    },
  }
}
