/**
 * v0.6.1 — 폰 최상단 언어 선택 바 · 저장·복원 · 폰+안경 즉시 반영 · 피드백 링크 회귀 테스트.
 *
 *  - ui-lang: 선택값('auto' + 5개 국어) · 영구 저장(host localStorage 우선 → localStorage) · 시스템 로케일 자동 감지
 *  - phone-diag: 앱 제목·버전 바로 아래 언어 선택 바(자동 + 한국어·English·日本語·简体中文·繁體中文) · 클릭 → onLanguageChange
 *  - 하단 피드백 링크(Google Form / GitHub Issues) — 5개 국어 라벨 · 새 창 · noopener
 *  - 언어를 바꾸면 폰 화면 전체(진단·도보 경로·오프라인 팩·피드백)와 G2 안경 화면이 즉시 새 언어로 다시 그려진다
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createLangPrefStore, effectiveLanguage, LANG_PREFS, parseLangPref, type LangPref,
} from '../src/ui-lang.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import { createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { FEEDBACK_FORM_URL, FEEDBACK_ISSUES_URL, UI_LANG_STORAGE_KEY } from '../src/config.ts'
import { LANGUAGE_LABELS, resolveLanguage } from '../src/i18n/index.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

// ---- Fake DOM --------------------------------------------------------------------------------
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  type = ''
  listeners: Record<string, Array<() => void>> = {}
  parent: FakeEl | null = null
  constructor(tag: string) { this.tagName = tag.toUpperCase() }
  get textContent(): string {
    if (this.children.length > 0 && !this._text) return this.children.map((c) => c.textContent).join('')
    return this._text
  }
  set textContent(v: string) { this._text = v == null ? '' : String(v); this.children = [] }
  get firstElementChild(): FakeEl | null { return this.children[0] ?? null }
  get lastElementChild(): FakeEl | null { return this.children[this.children.length - 1] ?? null }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c }
  append(...nodes: FakeEl[]): void { for (const n of nodes) this.appendChild(n) }
  removeChild(c: FakeEl): FakeEl { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c }
  replaceChildren(...nodes: FakeEl[]): void { this.children = []; for (const n of nodes) this.appendChild(n) }
  remove(): void { this.parent?.removeChild(this) }
  setAttribute(k: string, v: string): void { this.attrs[k] = v }
  getAttribute(k: string): string | null { return this.attrs[k] ?? null }
  addEventListener(type: string, cb: () => void): void { (this.listeners[type] ||= []).push(cb) }
  click(): void { for (const cb of this.listeners.click ?? []) cb() }
  all(pred: (e: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (n: FakeEl) => { if (pred(n)) out.push(n); n.children.forEach(walk) }
    walk(this)
    return out
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null { return this.all(pred)[0] ?? null }
  byClass(cls: string): FakeEl | null { return this.find((e) => e.className.split(/\s+/).includes(cls)) }
  allByClass(cls: string): FakeEl[] { return this.all((e) => e.className.split(/\s+/).includes(cls)) }
}

function snapshot(over: Partial<DiagSnapshot> = {}, pluginOver: Partial<ReturnType<typeof createPluginDiag>> = {}): DiagSnapshot {
  return {
    version: '0.6.1',
    bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null },
    plugin: { ...createPluginDiag(), startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 1, location: 'ok', locationAccuracyM: 10, locationUpdates: 2, locationUpdatesActive: true, data: 'ok', dataFacilities: 4, dataDetail: '시설 4곳 · 반경 1.5km · 지역 kr', view: 'list', glassesSummary: '4줄', renderCount: 2, eventsReceived: 1, lastEvent: '목록 · 탭', ...pluginOver },
    bootErrors: [],
    startedAt: 1000,
    updatedAt: 4000,
    ...over,
  }
}

describe('v0.6.1 ui-lang — 언어 선택값·저장·복원·자동 감지', () => {
  it('LANG_PREFS = auto + 5개 국어', () => {
    expect([...LANG_PREFS]).toEqual(['auto', 'en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect(UI_LANG_STORAGE_KEY).toBe('tn.ui.lang.v1')
  })

  it('parseLangPref — 저장값 정규화(모르는 값·빈 값 → auto)', () => {
    expect(parseLangPref('auto')).toBe('auto')
    expect(parseLangPref('ko')).toBe('ko')
    expect(parseLangPref('zh-Hans')).toBe('zh-Hans')
    expect(parseLangPref('zh-Hant')).toBe('zh-Hant')
    expect(parseLangPref('zh-TW')).toBe('zh-Hant')
    expect(parseLangPref('zh-CN')).toBe('zh-Hans')
    expect(parseLangPref('ja-JP')).toBe('ja')
    expect(parseLangPref('')).toBe('auto')
    expect(parseLangPref(null)).toBe('auto')
    expect(parseLangPref('fr')).toBe('auto')
    expect(parseLangPref('  en  ')).toBe('en')
  })

  it('effectiveLanguage — 저장 선택 우선, auto 면 시스템 로케일 자동 감지', () => {
    expect(effectiveLanguage('ko', 'en-US')).toBe('ko')
    expect(effectiveLanguage('zh-Hant', 'ko-KR')).toBe('zh-Hant')
    expect(effectiveLanguage('auto', 'zh-TW')).toBe('zh-Hant')
    expect(effectiveLanguage('auto', 'zh-HK')).toBe('zh-Hant')
    expect(effectiveLanguage('auto', 'zh-MO')).toBe('zh-Hant')
    expect(effectiveLanguage('auto', 'zh-Hant-CN')).toBe('zh-Hant')
    expect(effectiveLanguage('auto', 'zh-CN')).toBe('zh-Hans')
    expect(effectiveLanguage('auto', 'zh-SG')).toBe('zh-Hans')
    expect(effectiveLanguage('auto', 'zh')).toBe('zh-Hans')
    expect(effectiveLanguage('auto', 'ja-JP')).toBe('ja')
    expect(effectiveLanguage('auto', 'ko-KR')).toBe('ko')
    expect(effectiveLanguage('auto', 'fr-FR')).toBe('en')
    expect(effectiveLanguage('auto', null)).toBe('en')
    // resolveLanguage 와 같은 규칙
    for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-CN', 'zh', 'ja', 'ko', 'de']) {
      expect(effectiveLanguage('auto', tag)).toBe(resolveLanguage(tag))
    }
  })

  it('저장소 — host localStorage(bridge) 우선, 없거나 실패하면 localStorage', async () => {
    const host: Record<string, string> = {}
    const local: Record<string, string> = {}
    const localStore = {
      getItem: (k: string) => (k in local ? local[k] : null),
      setItem: (k: string, v: string) => { local[k] = v },
    }
    // ① 브리지가 있으면 브리지에 저장·복원
    const deps1: any = { bridge: { getLocalStorage: async (k: string) => host[k] ?? null, setLocalStorage: async (k: string, v: string) => { host[k] = v; return true } }, local: localStore }
    const s1 = createLangPrefStore(deps1)
    expect(await s1.load()).toBe('auto') // 저장값 없음 → auto
    await s1.save('zh-Hant')
    expect(host[UI_LANG_STORAGE_KEY]).toBe('zh-Hant')
    expect(local[UI_LANG_STORAGE_KEY]).toBeUndefined()
    expect(await s1.load()).toBe('zh-Hant')
    // ② 브리지 없음 → localStorage 저장·복원
    const deps2: any = { bridge: null, local: localStore }
    const s2 = createLangPrefStore(deps2)
    await s2.save('ja')
    expect(local[UI_LANG_STORAGE_KEY]).toBe('ja')
    expect(await s2.load()).toBe('ja')
    // ③ 브리지가 저장을 거부(false)하거나 던지면 localStorage 로 내려 저장
    const deps3: any = { bridge: { setLocalStorage: async () => false, getLocalStorage: async () => null }, local: localStore }
    const s3 = createLangPrefStore(deps3)
    await s3.save('zh-Hans')
    expect(local[UI_LANG_STORAGE_KEY]).toBe('zh-Hans')
    expect(await s3.load()).toBe('zh-Hans')
    const deps4: any = { bridge: { setLocalStorage: async () => { throw new Error('host storage unavailable') }, getLocalStorage: async () => { throw new Error('nope') } }, local: localStore }
    const s4 = createLangPrefStore(deps4)
    await s4.save('ko')
    expect(local[UI_LANG_STORAGE_KEY]).toBe('ko')
    expect(await s4.load()).toBe('ko') // 브리지 조회 실패 → localStorage fallback
  })
})

describe('v0.6.1 phone-diag — 최상단 언어 선택 바 + 피드백 링크', () => {
  let root: FakeEl
  const origDocument = (globalThis as any).document
  beforeEach(() => {
    root = new FakeEl('div')
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('언어 선택 바는 앱 제목·버전 바로 아래에 있고 auto + 5개 국어 버튼을 가진다', () => {
    const view = mountPhoneDiag(root as any, { onRetry: () => {}, lang: 'ko', langPref: 'auto' })
    view.update(snapshot())
    const header = root.byClass('tn-diag-head')!
    const idxTitleRow = header.children.findIndex((c) => c.className === 'tn-diag-title-row')
    const idxBar = header.children.findIndex((c) => c.className === 'tn-langbar')
    expect(idxTitleRow).toBe(0)
    expect(idxBar).toBe(idxTitleRow + 1) // 제목·버전 바로 아래
    // v0.6.2 — 안내문(lead)은 접이식 상태 상세 안으로 들어갔다
    expect(root.byClass('tn-status-acc')!.byClass('tn-diag-lead')).toBeTruthy()

    const bar = header.byClass('tn-langbar')!
    expect(bar.getAttribute('role')).toBe('group')
    expect(bar.getAttribute('aria-label')).toBe('언어')
    const btns = bar.allByClass('tn-lang-btn')
    expect(btns).toHaveLength(6)
    expect(btns.map((b) => b.dataset.pref)).toEqual(['auto', 'en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect(btns.map((b) => b.textContent)).toEqual(['자동 (시스템 언어)', 'English', '한국어', '日本語', '简体中文', '繁體中文'])
    // 현재 선택값에 aria-pressed=true · is-active
    const pressed = btns.filter((b) => b.getAttribute('aria-pressed') === 'true')
    expect(pressed).toHaveLength(1)
    expect(pressed[0].dataset.pref).toBe('auto')
    expect(pressed[0].className.split(/\s+/)).toContain('is-active')
    // 버튼은 type=button(폼 제출 아님)
    for (const b of btns) expect(b.type).toBe('button')
  })

  it('다른 언어를 누르면 onLanguageChange(pref) 호출 · 이미 선택된 버튼은 호출하지 않는다', () => {
    const calls: LangPref[] = []
    const view = mountPhoneDiag(root as any, { onRetry: () => {}, lang: 'ko', langPref: 'ko', onLanguageChange: (p) => calls.push(p) })
    view.update(snapshot())
    const bar = root.byClass('tn-langbar')!
    const btn = (pref: string) => bar.allByClass('tn-lang-btn').find((b) => b.dataset.pref === pref)!
    btn('zh-Hant').click()
    expect(calls).toEqual(['zh-Hant'])
    btn('ko').click() // 이미 선택됨 → 무시
    expect(calls).toEqual(['zh-Hant'])
    btn('auto').click()
    expect(calls).toEqual(['zh-Hant', 'auto'])
  })

  it('언어별 라벨 — 자동·언어명·피드백 링크가 그 언어로 표시된다(5개 국어)', () => {
    const LABELS: Record<string, { auto: string; lang: string; title: string; retry: string }> = {
      ko: { auto: '자동 (시스템 언어)', lang: '언어', title: '공공 화장실 내비', retry: '다시 시도' },
      en: { auto: 'Auto (system language)', lang: 'Language', title: 'Public Toilet Navigator', retry: 'Try again' },
      ja: { auto: '自動（システム言語）', lang: '言語', title: '公衆トイレナビ', retry: '再試行' },
      'zh-Hans': { auto: '自动（系统语言）', lang: '语言', title: '公共厕所导航', retry: '重试' },
      'zh-Hant': { auto: '自動（系統語言）', lang: '語言', title: '公共廁所導航', retry: '重試' },
    }
    for (const [lang, exp] of Object.entries(LABELS)) {
      const r = new FakeEl('div')
      root = r
      const view = mountPhoneDiag(r as any, { onRetry: () => {}, lang, langPref: lang as LangPref })
      view.update(snapshot())
      const bar = r.byClass('tn-langbar')!
      expect(bar.getAttribute('aria-label')).toBe(exp.lang)
      expect(bar.allByClass('tn-lang-btn')[0].textContent).toBe(exp.auto)
      expect(r.byClass('tn-diag-title')!.textContent).toBe(exp.title)
      expect(r.byClass('tn-diag-btn-primary')!.textContent).toBe(exp.retry)
      // 언어 이름은 원어 그대로(번역하지 않는다)
      expect(bar.allByClass('tn-lang-btn').map((b) => b.textContent).slice(1)).toEqual(['English', '한국어', '日本語', '简体中文', '繁體中文'])
      const pressed = bar.allByClass('tn-lang-btn').filter((b) => b.getAttribute('aria-pressed') === 'true')
      expect(pressed[0].dataset.pref).toBe(lang)
    }
  })

  it('하단 피드백 링크 — Google Form + GitHub Issues, 5개 국어 라벨 · 새 창 · noopener', () => {
    const FB: Record<string, { title: string; form: string }> = {
      ko: { title: '피드백 · 정보', form: '피드백 보내기' },
      en: { title: 'Feedback & info', form: 'Send feedback' },
      ja: { title: 'フィードバック・情報', form: 'フィードバックを送る' },
      'zh-Hans': { title: '反馈 · 信息', form: '发送反馈' },
      'zh-Hant': { title: '意見回饋 · 資訊', form: '傳送意見回饋' },
    }
    for (const [lang, exp] of Object.entries(FB)) {
      const r = new FakeEl('div')
      root = r
      const view = mountPhoneDiag(r as any, { onRetry: () => {}, lang })
      view.update(snapshot())
      const sec = r.byClass('tn-feedback')!
      expect(sec.byClass('tn-feedback-title')!.textContent).toBe(exp.title)
      const links = sec.allByClass('tn-feedback-link')
      expect(links).toHaveLength(2)
      expect(links[0].textContent).toBe(exp.form)
      expect(links[0].getAttribute('href')).toBe(FEEDBACK_FORM_URL)
      expect(links[0].getAttribute('href')).toBe('https://docs.google.com/forms/d/e/1FAIpQLSdlbQx_zLJhudVB3uTfB-gL2teoAdJ1F7zybMHW9gkx9XXLQw/viewform')
      expect(links[1].textContent).toBe('GitHub Issues')
      expect(links[1].getAttribute('href')).toBe(FEEDBACK_ISSUES_URL)
      expect(links[1].getAttribute('href')).toBe('https://github.com/Cheumbu/toilet-nav/issues/new/choose')
      for (const a of links) {
        expect(a.getAttribute('target')).toBe('_blank')
        expect(a.getAttribute('rel')).toContain('noopener')
        expect(a.getAttribute('rel')).toContain('noreferrer')
      }
      expect(sec.byClass('tn-feedback-note')!.textContent.length).toBeGreaterThan(0)
      // v0.6.2 — 피드백 · 정보 섹션은 상태 요약(진단 접이식) 뒤, 폰 UI 의 맨 아래(마지막 섹션)
      const wrap = r.children[0]
      const names = wrap.children.map((c) => c.className)
      expect(names.indexOf('tn-feedback')).toBeGreaterThan(names.indexOf('tn-status-acc'))
      expect(names[names.length - 1]).toBe('tn-feedback')
    }
  })

  it('언어를 바꾸면 폰 화면 전체가 새 언어로 다시 그려진다(재마운트 — main.ts 와 같은 방식)', () => {
    // 처음: 시스템 로케일 ko → '자동'
    let pref: LangPref = 'auto'
    let view: ReturnType<typeof mountPhoneDiag>
    const mount = (): void => {
      view = mountPhoneDiag(root as any, {
        onRetry: () => {}, lang: effectiveLanguage(pref, 'ko-KR'), langPref: pref,
        onLanguageChange: (p) => { pref = p; view.destroy(); mount(); view.update(snapshot()) },
      })
      view.update(snapshot())
    }
    mount()
    expect(root.byClass('tn-diag-title')!.textContent).toBe('공공 화장실 내비')
    expect(root.byClass('tn-diag-overall')!.textContent).toBe('전체 상태: 정상')
    expect(root.byClass('tn-feedback-title')!.textContent).toBe('피드백 · 정보')

    // 简体中文 버튼 클릭 → 폰 전체(제목·단계·전체 상태·버튼·피드백)가 중국어로
    root.byClass('tn-langbar')!.allByClass('tn-lang-btn').find((b) => b.dataset.pref === 'zh-Hans')!.click()
    expect(pref).toBe('zh-Hans')
    expect(root.byClass('tn-diag-title')!.textContent).toBe('公共厕所导航')
    expect(root.byClass('tn-diag-overall')!.textContent).toBe('整体状态: 正常')
    expect(root.byClass('tn-diag-btn-primary')!.textContent).toBe('重试')
    expect(root.byClass('tn-feedback-title')!.textContent).toBe('反馈 · 信息')
    expect(root.byClass('tn-langbar')!.allByClass('tn-lang-btn').find((b) => b.getAttribute('aria-pressed') === 'true')!.dataset.pref).toBe('zh-Hans')
    expect(root.textContent).not.toContain('전체 상태')
    expect(root.textContent).not.toContain('다시 시도')

    // 繁體中文 버튼 클릭 → 번체
    root.byClass('tn-langbar')!.allByClass('tn-lang-btn').find((b) => b.dataset.pref === 'zh-Hant')!.click()
    expect(pref).toBe('zh-Hant')
    expect(root.byClass('tn-diag-title')!.textContent).toBe('公共廁所導航')
    expect(root.byClass('tn-diag-btn-primary')!.textContent).toBe('重試')
    expect(root.byClass('tn-feedback-title')!.textContent).toBe('意見回饋 · 資訊')

    // 자동으로 되돌리면 시스템 로케일(ko-KR)로
    root.byClass('tn-langbar')!.allByClass('tn-lang-btn').find((b) => b.dataset.pref === 'auto')!.click()
    expect(pref).toBe('auto')
    expect(root.byClass('tn-diag-title')!.textContent).toBe('공공 화장실 내비')
  })
})

// ---- G2 안경 즉시 반영 ------------------------------------------------------------------------
function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}
const NOW = new Date('2026-12-27T07:00:00+09:00')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function fakeBridge() {
  const calls: { create: any[]; rebuild: any[]; upgrade: any[] } = { create: [], rebuild: [], upgrade: [] }
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData() { return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
  }
  return { bridge, calls }
}
const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

describe('v0.6.1 G2 안경 즉시 반영 — plugin.setLang', () => {
  it('목록 화면에서 setLang(zh-Hans) → 같은 화면을 중국어로 다시 그려 기기에 전송한다', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0, timestamp: NOW.getTime() },
      loadFacilities: async () => ({ facilities: [fac({ id: 'osm:1', lat: 35.1152, lon: 129.0433 })], region: 'kr' }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
    })
    await plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('list')
    expect(textOf(plugin.buildSpec(), 'listHeader')).toBe('가까운 화장실')
    expect(plugin.buildSpec().list!.items[0]).toContain('열림')

    const beforeRebuilds = fb.calls.rebuild.length
    plugin.setLang('zh-Hans')
    await sleep(5)
    // 안경 기기에 새 언어 화면이 전송되었다(목록 문구·OS 메뉴가 언어별이라 rebuild)
    expect(fb.calls.rebuild.length).toBeGreaterThan(beforeRebuilds)
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'listHeader')).toBe('附近的厕所')
    expect(spec.list!.items[0]).toContain('开放')
    expect(spec.menu!.map((m) => m.name)).toContain('刷新')
    const payload = JSON.stringify(fb.calls.rebuild.at(-1) ?? fb.calls.upgrade.at(-1))
    expect(payload).toContain('附近的厕所')

    // 번체로 다시
    plugin.setLang('zh-Hant')
    await sleep(5)
    expect(textOf(plugin.buildSpec(), 'listHeader')).toBe('附近的廁所')
    expect(plugin.buildSpec().list!.items[0]).toContain('開放')

    // 알 수 없는 태그는 en · 같은 언어 재설정은 no-op(추가 전송 없음)
    plugin.setLang('zh-Hant')
    const n = fb.calls.rebuild.length + fb.calls.upgrade.length
    await sleep(3)
    expect(fb.calls.rebuild.length + fb.calls.upgrade.length).toBe(n)
    plugin.setLang('fr')
    await sleep(5)
    expect(textOf(plugin.buildSpec(), 'listHeader')).toBe('Nearby toilets')
  })

  it('상세·이동 화면에서도 setLang 이 즉시 반영되고, 진단 데이터 요약도 새 언어로 바뀐다', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0, timestamp: NOW.getTime() },
      loadFacilities: async () => ({ facilities: [fac({ id: 'osm:1', lat: 35.1152, lon: 129.0433 })], region: 'kr', layersLoaded: ['odbl'], sourcesUsed: ['github-pages'] }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
    })
    await plugin.start()
    await sleep(5)
    expect(plugin.getDiagnostics().dataDetail).toContain('시설 1곳')
    // 상세로
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    await sleep(5)
    expect(textOf(plugin.buildSpec(), 'detailHint')).toBe('탭: 이동 · 더블탭: 뒤로')
    plugin.setLang('zh-Hant')
    await sleep(5)
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('detail')
    expect(textOf(spec, 'detailHint')).toBe('點按: 移動 · 雙擊: 返回')
    expect(JSON.stringify(spec.texts)).toContain('營運時間')
    // 진단 데이터 요약도 새 언어로
    expect(plugin.getDiagnostics().dataDetail).toContain('設施 1處')
    expect(plugin.getDiagnostics().dataDetail).toContain('半徑')
  })
})
