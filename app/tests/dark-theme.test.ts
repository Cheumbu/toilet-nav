import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * v0.4.1 — 다크모드 시인성 회귀 테스트.
 *
 * 실기기 스크린샷(2026-12-27): Even App WebView 가 어두운 배경을 깔았는데(앱 상단 바가 다크 그레이)
 * 페이지가 `prefers-color-scheme: light` 로 판단해 검은 글씨를 그대로 그리면서 글씨가 배경에 묻혔다.
 * 그래서 index.html 은 UA 색 결정에 기대지 않고 **배경·글자색·테두리·버튼·입력·라디오·배지·오류·링크**
 * 전부를 CSS 변수로 명시한 고정 고대비 다크 테마여야 한다. 이 파일은 그 규칙을 지킨다.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')
const webHtml = readFileSync(`${root}/web.html`, 'utf-8')

function styleOf(html: string): string {
  const m = html.match(/<style>([\s\S]*?)<\/style>/)
  if (!m) throw new Error('<style> block not found')
  return m[1].replace(/\/\*[\s\S]*?\*\//g, '')
}

function tokensOf(css: string): Record<string, string> {
  const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/)
  if (!rootBlock) throw new Error(':root block not found')
  const out: Record<string, string> = {}
  for (const m of rootBlock[1].matchAll(/(--tn-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  return out
}

/** selector { declarations } — 주석을 뺀 CSS 에서 첫 번째로 맞는 규칙 블록 반환 */
function ruleBody(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

/** :root 블록을 뺀 나머지 선언부(색상 사용처 검사용) */
function cssOutsideRoot(css: string): string {
  const rootBlock = css.match(/:root\s*\{[\s\S]*?\}/)
  if (!rootBlock) throw new Error(':root block not found')
  return css.replace(rootBlock[0], '')
}

function srgbToLinear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

const indexCss = styleOf(indexHtml)
const webCss = styleOf(webHtml)
const T = tokensOf(indexCss)
const W = tokensOf(webCss)

describe('v0.4.1 다크 테마 — 색 결정을 UA(prefers-color-scheme)에 맡기지 않는다', () => {
  it('index.html: color-scheme dark 메타 + :root color-scheme: dark (light dark 혼합 없음)', () => {
    expect(indexHtml).toMatch(/<meta\s+name="color-scheme"\s+content="dark"\s*\/?>/)
    expect(ruleBody(indexCss, ':root')).toMatch(/color-scheme\s*:\s*dark\s*;/)
    expect(indexCss).not.toMatch(/color-scheme\s*:\s*light\s+dark/)
    expect(indexCss).not.toMatch(/prefers-color-scheme\s*:/) // @media 로 갈아타지 않는다 — 어느 신호에서도 같은 다크 테마
  })

  it('html · body 에 배경색과 글자색을 명시한다 (WebView 배경이 어두워도 • 밝아도 같은 색)', () => {
    const htmlBody = ruleBody(indexCss, 'html')
    expect(htmlBody).toMatch(/background-color\s*:\s*var\(--tn-bg\)/)
    expect(htmlBody).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    const body = ruleBody(indexCss, 'body')
    expect(body).toMatch(/background-color\s*:\s*var\(--tn-bg\)/)
    expect(body).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
  })

  it('고대비 다크 팔레트 변수(브리프 지정값)가 그대로 있다', () => {
    expect(T['--tn-bg']).toBe('#141618')
    expect(T['--tn-fg']).toBe('#f2f4f7')
    expect(T['--tn-muted']).toBe('#b8c0cc')
    expect(T['--tn-card']).toBe('#202428')
    expect(T['--tn-ok']).toBe('#4ade80')
    expect(T['--tn-accent']).toBe('#60a5fa')
    expect(T['--tn-warn']).toBe('#fbbf24')
    expect(T['--tn-err']).toBe('#f87171')
    expect(T['--tn-btn-bg']).toBe('#2b3138')
    expect(T['--tn-btn-fg']).toBe('#f2f4f7')
    expect(T['--tn-border']).toBe('#343b44')
  })

  it(':root 밖에서는 색·배경·테두리·accent-color 를 토큰(var())으로만 쓴다 — 반투명(#888…)·하드코딩 색 없음', () => {
    const rest = cssOutsideRoot(indexCss)
    expect(rest).not.toMatch(/#888/)
    expect(rest).not.toMatch(/rgba?\(/)
    const decls = rest.matchAll(/(?:^|[;{\s])((?:background|background-color|color|accent-color|caret-color|outline|outline-color|border|border-color|border-(?:top|right|bottom|left)(?:-color)?)\s*:\s*[^;{}]+);/g)
    let checked = 0
    for (const m of decls) {
      const decl = m[1].trim()
      // 활성(눌림) 배경·선택 영역 글자색도 토큰을 쓴다
      expect(decl, decl).toMatch(/var\(--tn-[a-z0-9-]+\)/)
      checked++
    }
    expect(checked).toBeGreaterThan(60)
  })

  it('쓰인 var(--tn-*) 는 모두 :root 에 정의되어 있다', () => {
    for (const css of [indexCss, webCss]) {
      const T_ = tokensOf(css)
      for (const m of css.matchAll(/var\((--tn-[a-z0-9-]+)\)/g)) {
        expect(T_[m[1]], `${m[1]} undefined`).toBeTruthy()
      }
    }
  })

  it('글자 가독성을 opacity 로 낮추지 않는다 (placeholder·disabled 포함 opacity 는 1 뿐)', () => {
    for (const css of [indexCss, webCss]) {
      for (const m of css.matchAll(/opacity\s*:\s*([^;]+);/g)) {
        expect(m[1].trim(), m[0]).toBe('1')
      }
    }
  })
})

describe('v0.4.1 다크 테마 — WCAG AA 대비(글자 4.5:1+ · 경계 3:1+)', () => {
  const textPairs: Array<[string, string, string]> = [
    ['--tn-fg', '--tn-bg', '주 글씨 / 페이지'],
    ['--tn-fg', '--tn-card', '주 글씨 / 카드'],
    ['--tn-fg', '--tn-card-alt', '주 글씨 / 입력·오류함'],
    ['--tn-fg', '--tn-btn-bg', '버튼 글씨 / 버튼'],
    ['--tn-fg', '--tn-btn-bg-primary', '기본 버튼 글씨 / 기본 버튼'],
    ['--tn-fg', '--tn-btn-bg-active', '눌린 버튼 글씨 / 버튼'],
    ['--tn-fg', '--tn-btn-bg-primary-active', '눌린 기본 버튼 글씨 / 버튼'],
    ['--tn-fg', '--tn-err-bg', '오류 원문 / 오류함'],
    ['--tn-fg', '--tn-ok-bg', '글씨 / 성공 배지'],
    ['--tn-muted', '--tn-bg', '보조 글씨 / 페이지'],
    ['--tn-muted', '--tn-card', '보조 글씨 / 카드'],
    ['--tn-muted', '--tn-card-alt', '보조·placeholder / 입력'],
    ['--tn-muted', '--tn-border', '보류·건너뜀 아이콘 / 아이콘 바탕'],
    ['--tn-ok', '--tn-bg', '성공 글씨 / 페이지'],
    ['--tn-ok', '--tn-card', '성공 글씨 / 카드'],
    ['--tn-ok', '--tn-ok-bg', '체크·성공 배지 / 성공 바탕'],
    ['--tn-warn', '--tn-bg', '주의 글씨 / 페이지'],
    ['--tn-warn', '--tn-card', '주의 글씨 / 카드'],
    ['--tn-warn', '--tn-warn-bg', '주의 배지 / 주의 바탕'],
    ['--tn-err', '--tn-bg', '오류 글씨 / 페이지'],
    ['--tn-err', '--tn-card', '오류 글씨 / 카드'],
    ['--tn-err', '--tn-err-bg', '오류 제목 / 오류함'],
    ['--tn-accent', '--tn-bg', '링크·라디오 / 페이지'],
    ['--tn-accent', '--tn-card', '링크·라디오 / 카드'],
    ['--tn-accent-strong', '--tn-bg', '링크 hover·포커스 링 / 페이지'],
    ['--tn-accent-strong', '--tn-card', '링크 hover·포커스 링 / 카드'],
    ['--tn-disabled-fg', '--tn-disabled-bg', '비활성 버튼 글씨 / 바탕'],
  ]

  for (const [fg, bg, label] of textPairs) {
    it(`${label}: ${fg} on ${bg} >= 4.5:1`, () => {
      const a = T[fg]
      const b = T[bg]
      expect(a, fg).toBeTruthy()
      expect(b, bg).toBeTruthy()
      expect(contrast(a, b)).toBeGreaterThanOrEqual(4.5)
    })
  }

  const borderPairs: Array<[string, string, string]> = [
    ['--tn-border-strong', '--tn-bg', '카드·버튼 바깥 경계 / 페이지'],
    ['--tn-border-strong', '--tn-card', '카드 경계 / 카드'],
    ['--tn-border-input', '--tn-card-alt', '입력·체크박스 경계 / 입력 바탕'],
    ['--tn-border-input', '--tn-bg', '입력 경계 / 페이지'],
    ['--tn-border-primary', '--tn-bg', '기본 버튼 경계 / 페이지'],
    ['--tn-border-primary', '--tn-btn-bg-primary', '기본 버튼 경계 / 기본 버튼'],
    ['--tn-ok-border', '--tn-bg', '성공 배지 경계 / 페이지'],
    ['--tn-ok-border', '--tn-ok-bg', '성공 배지 경계 / 성공 바탕'],
    ['--tn-ok-border', '--tn-card', '성공 배지 경계 / 카드'],
    ['--tn-warn-border', '--tn-bg', '주의 배지 경계 / 페이지'],
    ['--tn-err-border', '--tn-bg', '오류함 경계 / 페이지'],
    ['--tn-err-border', '--tn-err-bg', '오류함 경계 / 오류함'],
  ]

  for (const [a, b, label] of borderPairs) {
    it(`${label}: ${a} on ${b} >= 3:1`, () => {
      expect(contrast(T[a], T[b])).toBeGreaterThanOrEqual(3)
    })
  }
})

describe('v0.4.1 다크 테마 — 진단·설정 화면의 모든 요소가 테마를 쓴다', () => {
  // phone-diag.ts · phone-routing-settings.ts 가 만드는 클래스 전부
  const requiredClasses = [
    'tn-diag', 'tn-diag-head', 'tn-diag-title-row', 'tn-diag-title', 'tn-diag-ver', 'tn-diag-lead', 'tn-diag-overall',
    'tn-diag-steps', 'tn-diag-step', 'tn-diag-step-icon', 'tn-diag-step-body', 'tn-diag-step-label', 'tn-diag-step-text',
    'tn-diag-actions', 'tn-diag-btn', 'tn-diag-btn-primary', 'tn-diag-errors', 'tn-diag-errors-title', 'tn-diag-errors-pre', 'tn-diag-foot',
    'tn-routing', 'tn-routing-title', 'tn-routing-lead', 'tn-routing-step', 'tn-routing-step-title', 'tn-routing-provider-option',
    'tn-routing-provider-label', 'tn-routing-tag-saved', 'tn-routing-summary-badge', 'tn-routing-key-saved-banner',
    'tn-routing-radio', 'tn-routing-link', 'tn-routing-key', 'tn-routing-note', 'tn-routing-consent', 'tn-routing-consent-box',
    'tn-routing-actions', 'tn-routing-btn', 'tn-routing-status', 'tn-routing-saved', 'tn-routing-usage',
  ]

  it('진단·설정 클래스가 전부 CSS 에 정의되어 있다', () => {
    for (const cls of requiredClasses) expect(indexCss, cls).toContain(`.${cls}`)
  })

  it('진단 상태 5종(ok · warn · fail · pending · skip) 아이콘과 전체 상태 배지 색이 지정되어 있다', () => {
    for (const s of ['ok', 'warn', 'fail']) {
      expect(indexCss).toContain(`.tn-diag-step.is-${s} .tn-diag-step-icon`)
      expect(ruleBody(indexCss, `.tn-diag-overall[data-status="${s}"]`)).toMatch(/color\s*:\s*var\(--tn-(ok|warn|err)\)/)
    }
    expect(indexCss).toContain('.tn-diag-step.is-pending .tn-diag-step-icon')
    expect(indexCss).toContain('.tn-diag-step.is-skip .tn-diag-step-icon')
    expect(indexCss).toContain('.tn-diag-overall[data-status="pending"]')
  })

  it('단계 카드·라우팅 카드·버튼·입력·링크가 각각 배경과 글자색을 명시한다', () => {
    expect(ruleBody(indexCss, '.tn-diag-step')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(ruleBody(indexCss, '.tn-diag-step')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-routing')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(ruleBody(indexCss, '.tn-routing-key')).toMatch(/background-color\s*:\s*var\(--tn-input-bg\)/)
    expect(ruleBody(indexCss, '.tn-routing-key')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-routing-key::placeholder')).toMatch(/color\s*:\s*var\(--tn-muted\)/)
    expect(ruleBody(indexCss, '.tn-routing-link')).toMatch(/color\s*:\s*var\(--tn-accent\)/)
    expect(ruleBody(indexCss, '.tn-routing-btn')).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(ruleBody(indexCss, '.tn-routing-btn')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(ruleBody(indexCss, '.tn-diag-btn')).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(ruleBody(indexCss, '.tn-diag-btn')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(ruleBody(indexCss, '.tn-routing-radio')).toMatch(/accent-color\s*:\s*var\(--tn-accent\)/)
    expect(ruleBody(indexCss, '.tn-routing-consent-box')).toMatch(/accent-color\s*:\s*var\(--tn-accent\)/)
    expect(indexCss).toMatch(/input\[type="radio"\],\s*input\[type="checkbox"\]\s*\{\s*accent-color\s*:\s*var\(--tn-accent\)/)
  })

  it('비활성 버튼도 opacity 대신 명시 색으로 읽을 수 있다', () => {
    const dis = ruleBody(indexCss, '.tn-routing-btn:disabled')
    expect(dis).toMatch(/background-color\s*:\s*var\(--tn-disabled-bg\)/)
    expect(dis).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-disabled-fg\)/)
  })

  it('상태 문구(data-kind) 색이 지정되어 있다(중립 · ok · error)', () => {
    expect(ruleBody(indexCss, '.tn-routing-status')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-routing-status[data-kind="ok"]')).toMatch(/color\s*:\s*var\(--tn-ok\)/)
    expect(ruleBody(indexCss, '.tn-routing-status[data-kind="error"]')).toMatch(/color\s*:\s*var\(--tn-err\)/)
  })

  it('웹 동반 빌드(web.html)도 같은 고정 다크 바탕·글자색을 명시한다', () => {
    expect(webHtml).toMatch(/<meta\s+name="color-scheme"\s+content="dark"\s*\/?>/)
    expect(W['--tn-bg']).toBe('#141618')
    expect(W['--tn-fg']).toBe('#f2f4f7')
    expect(ruleBody(webCss, 'html')).toMatch(/background-color\s*:\s*var\(--tn-bg\)/)
    expect(ruleBody(webCss, 'body')).toMatch(/background-color\s*:\s*var\(--tn-bg\)/)
    expect(ruleBody(webCss, 'body')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(webCss).not.toMatch(/color-scheme\s*:\s*light\s+dark/)
  })
})

describe('v0.4.2 키 저장 상태 시인성 — 저장됨/미저장 배지·태그·배너가 고대비 토큰을 쓴다', () => {
  it('요약 배지: 저장됨은 초록(--tn-ok/--tn-ok-bg/--tn-ok-border), 없음은 중립(--tn-muted)', () => {
    const base = ruleBody(indexCss, '.tn-routing-summary-badge')
    expect(base).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-muted\)/)
    expect(base).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    const saved = ruleBody(indexCss, '.tn-routing-summary-badge[data-kind="saved"]')
    expect(saved).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-ok\)/)
    expect(saved).toMatch(/background-color\s*:\s*var\(--tn-ok-bg\)/)
    expect(saved).toMatch(/border-color\s*:\s*var\(--tn-ok-border\)/)
  })

  it('라디오 저장됨 태그: 초록 토큰 + hidden 일 때 display none', () => {
    const tag = ruleBody(indexCss, '.tn-routing-tag-saved')
    expect(tag).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-ok\)/)
    expect(tag).toMatch(/background-color\s*:\s*var\(--tn-ok-bg\)/)
    expect(tag).toMatch(/border\s*:[^;]*var\(--tn-ok-border\)/)
    expect(ruleBody(indexCss, '.tn-routing-tag-saved[hidden]')).toMatch(/display\s*:\s*none/)
  })

  it('입력란 위 배너: 초록 토큰 + hidden 일 때 display none', () => {
    const banner = ruleBody(indexCss, '.tn-routing-key-saved-banner')
    expect(banner).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-ok\)/)
    expect(banner).toMatch(/background-color\s*:\s*var\(--tn-ok-bg\)/)
    expect(banner).toMatch(/border\s*:[^;]*var\(--tn-ok-border\)/)
    expect(ruleBody(indexCss, '.tn-routing-key-saved-banner[hidden]')).toMatch(/display\s*:\s*none/)
  })

  it('저장됨/없음 배지·태그·배너 글자 대비 >= 4.5:1, 경계 >= 3:1', () => {
    expect(contrast(T['--tn-ok'], T['--tn-ok-bg'])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(T['--tn-muted'], T['--tn-card-alt'])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(T['--tn-ok-border'], T['--tn-ok-bg'])).toBeGreaterThanOrEqual(3)
    expect(contrast(T['--tn-ok-border'], T['--tn-card'])).toBeGreaterThanOrEqual(3)
    expect(contrast(T['--tn-border-strong'], T['--tn-card-alt'])).toBeGreaterThanOrEqual(3)
  })
})

describe('v0.5.2 오프라인 도로 팩 설정 화면 — 고대비 다크(AA 4.5:1+)', () => {
  const packClasses = [
    'tn-packs', 'tn-packs-title', 'tn-packs-lead', 'tn-packs-toggle-row', 'tn-packs-toggle-label', 'tn-packs-toggle',
    'tn-packs-toggle-text', 'tn-packs-note', 'tn-packs-usage', 'tn-packs-status', 'tn-packs-list', 'tn-packs-item',
    'tn-packs-head', 'tn-packs-flag', 'tn-packs-city', 'tn-packs-size', 'tn-packs-badge', 'tn-packs-progress',
    'tn-packs-actions', 'tn-packs-btn', 'tn-packs-download', 'tn-packs-delete', 'tn-packs-attr',
  ]

  it('오프라인 도로 팩 클래스가 전부 CSS 에 정의되어 있다', () => {
    for (const cls of packClasses) expect(indexCss, cls).toContain(`.${cls}`)
  })

  it('섹션·항목·배지·버튼·진행률이 테마 토큰을 명시한다', () => {
    const sec = ruleBody(indexCss, '.tn-packs')
    expect(sec).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(sec).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    const item = ruleBody(indexCss, '.tn-packs-item')
    expect(item).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(item).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    const badge = ruleBody(indexCss, '.tn-packs-badge')
    expect(badge).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-ok\)/)
    expect(badge).toMatch(/background-color\s*:\s*var\(--tn-ok-bg\)/)
    expect(badge).toMatch(/border\s*:[^;]*var\(--tn-ok-border\)/)
    expect(ruleBody(indexCss, '.tn-packs-badge[hidden]')).toMatch(/display\s*:\s*none/)
    expect(ruleBody(indexCss, '.tn-packs-progress[hidden]')).toMatch(/display\s*:\s*none/)
    expect(ruleBody(indexCss, '.tn-packs-btn[hidden]')).toMatch(/display\s*:\s*none/)
    const btn = ruleBody(indexCss, '.tn-packs-btn')
    expect(btn).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(btn).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(ruleBody(indexCss, '.tn-packs-btn:disabled')).toMatch(/background-color\s*:\s*var\(--tn-disabled-bg\)/)
    expect(ruleBody(indexCss, '.tn-packs-download')).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-primary\)/)
    const del = ruleBody(indexCss, '.tn-packs-delete')
    expect(del).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-err\)/)
    expect(del).toMatch(/border-color\s*:\s*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-packs-status[data-kind="ok"]')).toMatch(/color\s*:\s*var\(--tn-ok\)/)
    expect(ruleBody(indexCss, '.tn-packs-status[data-kind="error"]')).toMatch(/color\s*:\s*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-packs-toggle')).toMatch(/accent-color\s*:\s*var\(--tn-accent\)/)
  })

  it('오프라인 도로 팩 글자·경계 대비 — AA 4.5:1 / 3:1 이상', () => {
    const text: Array<[string, string]> = [
      ['--tn-fg', '--tn-card'],
      ['--tn-fg', '--tn-card-alt'],
      ['--tn-muted', '--tn-card'],
      ['--tn-muted', '--tn-card-alt'],
      ['--tn-ok', '--tn-ok-bg'],
      ['--tn-err', '--tn-card'],
      ['--tn-err', '--tn-card-alt'],
      ['--tn-err', '--tn-btn-bg'],
      ['--tn-fg', '--tn-btn-bg'],
      ['--tn-fg', '--tn-btn-bg-primary'],
      ['--tn-disabled-fg', '--tn-disabled-bg'],
    ]
    for (const [fg, bg] of text) expect(contrast(T[fg], T[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    const borders: Array<[string, string]> = [
      ['--tn-border-strong', '--tn-card'],
      ['--tn-border-strong', '--tn-card-alt'],
      ['--tn-border-strong', '--tn-bg'],
      ['--tn-ok-border', '--tn-ok-bg'],
      ['--tn-err', '--tn-btn-bg'],
      ['--tn-border-primary', '--tn-btn-bg-primary'],
    ]
    for (const [a, b] of borders) expect(contrast(T[a], T[b]), `${a} on ${b}`).toBeGreaterThanOrEqual(3)
  })
})

describe('v0.6.0 폰 UI 터치 영역 44px · 화면 낭독기 전용 클래스', () => {
  it('버튼·라벨·선택 행의 누를 수 있는 영역은 min-height 44px 이상', () => {
    for (const sel of [
      '.tn-packs-btn',
      '.tn-packs-toggle-label',
      '.tn-diag-btn',
      '.tn-routing-btn',
      '.tn-routing-provider-option',
      '.tn-routing-consent',
    ]) {
      expect(ruleBody(indexCss, sel), sel).toMatch(/min-height\s*:\s*44px/)
    }
  })

  it('tn-sr-only · tn-packs-country 클래스가 정의되어 있다(국가명 병기)', () => {
    expect(indexCss).toContain('.tn-sr-only')
    expect(indexCss).toContain('.tn-packs-country')
    expect(ruleBody(indexCss, '.tn-sr-only')).toMatch(/clip\s*:\s*rect\(/)
  })
})

describe('v0.6.1 폰 최상단 언어 선택 바 · 피드백 링크 — 고대비 다크 AA · 44px 터치', () => {
  const v061Classes = [
    'tn-langbar', 'tn-lang-btn', 'tn-feedback', 'tn-feedback-title', 'tn-feedback-links',
    'tn-feedback-link', 'tn-feedback-link-form', 'tn-feedback-note',
  ]

  it('언어 바·피드백 클래스가 전부 index.html CSS 에 정의되어 있다', () => {
    for (const cls of v061Classes) expect(indexCss, cls).toContain(`.${cls}`)
  })

  it('언어 버튼·피드백 링크는 min-height 44px 이상(누를 수 있는 영역)', () => {
    expect(ruleBody(indexCss, '.tn-lang-btn')).toMatch(/min-height\s*:\s*44px/)
    expect(ruleBody(indexCss, '.tn-feedback-link')).toMatch(/min-height\s*:\s*44px/)
    // v0.6.0 44px 목록에도 포함해 둔다
    for (const sel of ['.tn-lang-btn', '.tn-feedback-link']) {
      expect(ruleBody(indexCss, sel), sel).toMatch(/min-height\s*:\s*44px/)
    }
  })

  it('언어 버튼(기본·선택됨)·피드백 링크가 테마 토큰으로 배경·글자·경계를 명시한다', () => {
    const btn = ruleBody(indexCss, '.tn-lang-btn')
    expect(btn).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(btn).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(btn).toMatch(/border\s*:[^;]*var\(--tn-border-strong\)/)
    const active = ruleBody(indexCss, '.tn-lang-btn[aria-pressed="true"]')
    expect(active).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-primary\)/)
    expect(active).toMatch(/border-color\s*:\s*var\(--tn-border-primary\)/)
    expect(active).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-lang-btn:active')).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-active\)/)

    const sec = ruleBody(indexCss, '.tn-feedback')
    expect(sec).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(sec).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(sec).toMatch(/border\s*:[^;]*var\(--tn-border-strong\)/)
    const link = ruleBody(indexCss, '.tn-feedback-link')
    expect(link).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(link).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(link).toMatch(/border\s*:[^;]*var\(--tn-border-strong\)/)
    // 방문한 링크(:visited) 도 글자가 배경에 묻히지 않게 같은 토큰
    expect(ruleBody(indexCss, '.tn-feedback-link:visited')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    // 기본 피드백 버튼(Google Form)은 기본 버튼 토큰
    const form = ruleBody(indexCss, '.tn-feedback-link-form')
    expect(form).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-primary\)/)
    expect(form).toMatch(/border-color\s*:\s*var\(--tn-border-primary\)/)
    expect(ruleBody(indexCss, '.tn-feedback-note')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-muted\)/)
  })

  it('언어 버튼·피드백 링크 글자 대비 >= 4.5:1, 경계 >= 3:1 (AA)', () => {
    const text: Array<[string, string]> = [
      ['--tn-btn-fg', '--tn-btn-bg'],
      ['--tn-fg', '--tn-btn-bg-primary'],
      ['--tn-fg', '--tn-card'],
      ['--tn-muted', '--tn-card'],
      ['--tn-muted', '--tn-bg'],
    ]
    for (const [fg, bg] of text) expect(contrast(T[fg], T[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    // 버튼 경계는 기존 .tn-diag-btn·.tn-routing-btn 과 같은 --tn-border-strong 토큰(카드·페이지 바탕 기준 3:1 이상)
    const borders: Array<[string, string]> = [
      ['--tn-border-strong', '--tn-card'],
      ['--tn-border-strong', '--tn-bg'],
      ['--tn-border-primary', '--tn-btn-bg-primary'],
      ['--tn-border-primary', '--tn-bg'],
    ]
    for (const [a, b] of borders) expect(contrast(T[a], T[b]), `${a} on ${b}`).toBeGreaterThanOrEqual(3)
  })

  it('web.html(웹 동반 빌드)도 피드백 링크에 같은 토큰을 쓰고 토큰이 정의되어 있다', () => {
    for (const cls of ['tn-feedback', 'tn-feedback-title', 'tn-feedback-links', 'tn-feedback-link', 'tn-feedback-link-form', 'tn-feedback-note']) {
      expect(webCss, cls).toContain(`.${cls}`)
    }
    expect(W['--tn-btn-bg-primary']).toBeTruthy()
    expect(W['--tn-border-primary']).toBeTruthy()
    expect(ruleBody(webCss, '.tn-feedback-link')).toMatch(/min-height\s*:\s*44px/)
    expect(ruleBody(webCss, '.tn-feedback')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
  })
})

describe('v0.6.2 폰 UI 개편 — 접이식 상태 요약 · 게이지 · 핀 카드 · 2단 전환 · 피드백 정보 — 고대비 다크 AA · 44px', () => {
  const v062Classes = [
    'tn-status-acc', 'tn-status-summary', 'tn-status-body',
    'tn-gauge', 'tn-gauge-head', 'tn-gauge-text', 'tn-gauge-pct', 'tn-gauge-track', 'tn-gauge-fill', 'tn-gauge-note',
    'tn-pin-card', 'tn-pin-card-head', 'tn-pin-title', 'tn-pin-tag', 'tn-pin-desc', 'tn-pin-save', 'tn-pin-note',
    'tn-pin-geo', 'tn-pin-status', 'tn-pin-list', 'tn-pin-item', 'tn-pin-head', 'tn-pin-name', 'tn-pin-coords',
    'tn-pin-meta', 'tn-pin-delete',
    'tn-city-card', 'tn-city-title', 'tn-city-desc', 'tn-cities-acc', 'tn-cities-summary', 'tn-cities-body',
    'tn-routing-mode', 'tn-routing-mode-option', 'tn-routing-mode-radio', 'tn-routing-mode-text', 'tn-routing-keypanel',
    'tn-feedback-info', 'tn-feedback-info-link',
  ]

  it('v0.6.2 클래스가 전부 index.html CSS 에 정의되어 있다', () => {
    for (const cls of v062Classes) expect(indexCss, cls).toContain(`.${cls}`)
  })

  it('언어 선택 바는 3열 × 2줄 격자 — 6버튼이 고르게 놓인다(繁體中文 한 줄 떨어짐 해소)', () => {
    const bar = ruleBody(indexCss, '.tn-langbar')
    expect(bar).toMatch(/display\s*:\s*grid/)
    expect(bar).toMatch(/grid-template-columns\s*:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/)
  })

  it('누를 수 있는 버튼·행은 min-height 44px 이상(강조 저장 버튼은 52px)', () => {
    for (const sel of [
      '.tn-status-summary', '.tn-cities-summary', '.tn-pin-delete', '.tn-routing-mode-option', '.tn-feedback-info-link',
    ]) {
      expect(ruleBody(indexCss, sel), sel).toMatch(/min-height\s*:\s*44px/)
    }
    expect(ruleBody(indexCss, '.tn-pin-save')).toMatch(/min-height\s*:\s*52px/)
  })

  it('접이식 상태 요약 — 상태별 색이 토큰(성공·주의·오류·대기)만 쓴다', () => {
    const base = ruleBody(indexCss, '.tn-status-summary')
    expect(base).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-status-acc[data-status="ok"] > .tn-status-summary')).toMatch(/color\s*:\s*var\(--tn-ok\)/)
    expect(ruleBody(indexCss, '.tn-status-acc[data-status="warn"] > .tn-status-summary')).toMatch(/color\s*:\s*var\(--tn-warn\)/)
    expect(ruleBody(indexCss, '.tn-status-acc[data-status="fail"] > .tn-status-summary')).toMatch(/color\s*:\s*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-status-acc[data-status="pending"] > .tn-status-summary')).toMatch(/color\s*:\s*var\(--tn-muted\)/)
    expect(ruleBody(indexCss, '.tn-status-acc')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
  })

  it('게이지·핀 저장 버튼·카드·모드 선택이 테마 토큰을 명시한다', () => {
    const track = ruleBody(indexCss, '.tn-gauge-track')
    expect(track).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(track).toMatch(/border\s*:[^;]*var\(--tn-border-strong\)/)
    expect(ruleBody(indexCss, '.tn-gauge-fill')).toMatch(/background-color\s*:\s*var\(--tn-accent\)/)
    expect(ruleBody(indexCss, '.tn-gauge-fill[data-level="high"]')).toMatch(/background-color\s*:\s*var\(--tn-warn\)/)
    expect(ruleBody(indexCss, '.tn-gauge-pct')).toMatch(/color\s*:\s*var\(--tn-muted\)/)

    const save = ruleBody(indexCss, '.tn-pin-save')
    expect(save).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-primary\)/)
    expect(save).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-btn-fg\)/)
    expect(save).toMatch(/border\s*:[^;]*var\(--tn-border-primary\)/)
    expect(ruleBody(indexCss, '.tn-pin-save:disabled')).toMatch(/background-color\s*:\s*var\(--tn-disabled-bg\)/)
    expect(ruleBody(indexCss, '.tn-pin-card, .tn-city-card')).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(ruleBody(indexCss, '.tn-pin-item')).toMatch(/background-color\s*:\s*var\(--tn-card\)/)
    expect(ruleBody(indexCss, '.tn-pin-tag')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-ok\)/)
    expect(ruleBody(indexCss, '.tn-pin-geo[hidden]')).toMatch(/display\s*:\s*none/)
    expect(ruleBody(indexCss, '.tn-pin-delete')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-pin-delete')).toMatch(/border\s*:[^;]*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-pin-status[data-kind="ok"]')).toMatch(/color\s*:\s*var\(--tn-ok\)/)
    expect(ruleBody(indexCss, '.tn-pin-status[data-kind="error"]')).toMatch(/color\s*:\s*var\(--tn-err\)/)
    expect(ruleBody(indexCss, '.tn-pin-title, .tn-city-title')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-cities-summary')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)

    const mode = ruleBody(indexCss, '.tn-routing-mode-option')
    expect(mode).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(mode).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
    expect(ruleBody(indexCss, '.tn-routing-mode-radio')).toMatch(/accent-color\s*:\s*var\(--tn-accent\)/)
    expect(ruleBody(indexCss, '.tn-routing-keypanel[hidden]')).toMatch(/display\s*:\s*none/)

    const info = ruleBody(indexCss, '.tn-feedback-info-link')
    expect(info).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-accent\)/)
    expect(info).toMatch(/background-color\s*:\s*var\(--tn-card-alt\)/)
    expect(ruleBody(indexCss, '.tn-feedback-info-link:visited')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-accent\)/)
  })

  it('v0.6.2 새 요소 글자 대비 >= 4.5:1, 경계·게이지 대비 >= 3:1 (AA)', () => {
    const text: Array<[string, string]> = [
      ['--tn-ok', '--tn-card'],
      ['--tn-warn', '--tn-card'],
      ['--tn-err', '--tn-card'],
      ['--tn-muted', '--tn-card-alt'],
      ['--tn-fg', '--tn-card-alt'],
      ['--tn-ok', '--tn-ok-bg'],
      ['--tn-btn-fg', '--tn-btn-bg-primary'],
      ['--tn-accent', '--tn-card-alt'],
      ['--tn-err', '--tn-btn-bg'],
    ]
    for (const [fg, bg] of text) expect(contrast(T[fg], T[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    const borders: Array<[string, string]> = [
      ['--tn-accent', '--tn-card-alt'], // 게이지 채움 / 트랙 바탕(비텍스트 3:1)
      ['--tn-border-primary', '--tn-btn-bg-primary'],
      ['--tn-border-strong', '--tn-card-alt'],
      ['--tn-err', '--tn-btn-bg'],
    ]
    for (const [a, b] of borders) expect(contrast(T[a], T[b]), `${a} on ${b}`).toBeGreaterThanOrEqual(3)
  })
})

describe('v0.6.3 안정 패치 — 강등 배너 · 언어 보류 안내 · 삭제 확인 — 고대비 다크 AA · 44px', () => {
  const v063Classes = [
    'tn-storage-warning', 'tn-lang-busy-note', 'tn-pin-confirm', 'tn-pin-confirm-text', 'tn-pin-confirm-actions',
    'tn-pin-cancel',
  ]

  it('v0.6.3 클래스가 전부 index.html CSS 에 정의되어 있다', () => {
    for (const cls of v063Classes) expect(indexCss, cls).toContain(`.${cls}`)
  })

  it('강등 경고 배너·언어 보류 안내·삭제 확인이 테마 토큰만 쓴다', () => {
    const warn = ruleBody(indexCss, '.tn-storage-warning')
    expect(warn).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-warn\)/)
    expect(warn).toMatch(/background-color\s*:\s*var\(--tn-warn-bg\)/)
    expect(warn).toMatch(/border\s*:[^;]*var\(--tn-warn-border\)/)
    expect(ruleBody(indexCss, '.tn-lang-busy-note')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-warn\)/)
    expect(ruleBody(indexCss, '.tn-pin-cancel')).toMatch(/min-height\s*:\s*44px/)
    expect(ruleBody(indexCss, '.tn-pin-cancel')).toMatch(/background-color\s*:\s*var\(--tn-btn-bg\)/)
    expect(ruleBody(indexCss, '.tn-lang-btn:disabled')).toMatch(/background-color\s*:\s*var\(--tn-disabled-bg\)/)
    expect(ruleBody(indexCss, '.tn-pin-confirm-text')).toMatch(/(^|;|\s)color\s*:\s*var\(--tn-fg\)/)
  })

  it('새 요소 글자 대비 >= 4.5:1 (AA)', () => {
    const text: Array<[string, string]> = [
      ['--tn-warn', '--tn-warn-bg'],
      ['--tn-fg', '--tn-btn-bg'],
      ['--tn-disabled-fg', '--tn-disabled-bg'],
    ]
    for (const [fg, bg] of text) expect(contrast(T[fg], T[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  })

  it('✓·▾ 의사요소는 대체 텍스트를 비워 스크린리더 중복 낭독을 막는다', () => {
    expect(indexCss).toMatch(/\[aria-pressed="true"\]::after\s*\{\s*content:\s*" ✓"\s*\/\s*"";/)
    expect(indexCss).toMatch(/\.tn-cities-summary::after\s*\{\s*content:\s*"▾"\s*\/\s*"";/)
  })
})
