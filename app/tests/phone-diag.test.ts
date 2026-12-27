import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'

/** 아주 작은 가짜 DOM — phone-diag.ts 가 쓰는 API 만 흉내 낸다(환경: node). */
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
  addEventListener(type: string, cb: () => void): void {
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
}

function snapshot(over: Partial<DiagSnapshot> = {}, pluginOver: Partial<ReturnType<typeof createPluginDiag>> = {}): DiagSnapshot {
  return {
    version: '0.2.1',
    bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null },
    plugin: { ...createPluginDiag(), startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 1, location: 'ok', locationAccuracyM: 10, locationUpdates: 2, locationUpdatesActive: true, data: 'ok', dataFacilities: 4, dataDetail: '시설 4곳 · 반경 1.5km · 지역 kr', view: 'list', glassesSummary: '4줄', renderCount: 2, eventsReceived: 1, lastEvent: '목록 · 탭', ...pluginOver },
    bootErrors: [],
    startedAt: 1000,
    updatedAt: 4000,
    ...over,
  }
}

describe('폰 진단 화면 mountPhoneDiag (가짜 DOM)', () => {
  let root: FakeEl
  const origDocument = (globalThis as any).document

  beforeEach(() => {
    root = new FakeEl('div')
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('6단계를 텍스트로 그리고, 상태가 바뀌면 같은 항목을 갱신한다', () => {
    const view = mountPhoneDiag(root as any, { onRetry: () => {} })
    view.update(snapshot())
    const steps = root.find((e) => e.className === 'tn-diag-steps')!
    expect(steps.children).toHaveLength(6)
    expect(steps.children[0].className).toBe('tn-diag-step is-ok')
    expect(steps.children[0].textContent).toContain('Even Hub 브리지')
    expect(steps.children[0].textContent).toContain('연결됨')
    expect(steps.children[4].textContent).toContain('목록 화면')
    const overall = root.find((e) => e.className === 'tn-diag-overall')!
    expect(overall.textContent).toBe('전체 상태: 정상')
    const ver = root.find((e) => e.className === 'tn-diag-ver')!
    expect(ver.textContent).toBe('v0.2.1')

    // 실패 상태로 갱신 — 항목 수는 그대로 6개, 상태 클래스·오류 칸이 바뀐다
    view.update(
      snapshot({}, { startup: 'fail', startupResultCode: 1, startupAttempts: 3, startupError: 'invalid(1) — 컨테이너 구성이 잘못됨' }),
    )
    expect(steps.children).toHaveLength(6)
    expect(steps.children[1].className).toBe('tn-diag-step is-fail')
    expect(steps.children[1].textContent).toContain('invalid(1)')
    expect(overall.dataset.status).toBe('fail')
    const errorsBox = root.find((e) => e.className === 'tn-diag-errors')!
    expect(errorsBox.hidden).toBe(false)
    const pre = root.find((e) => e.className === 'tn-diag-errors-pre')!
    expect(pre.textContent).toContain('startup: invalid(1) — 컨테이너 구성이 잘못됨')
  })

  it('오류가 없으면 오류 칸을 숨긴다', () => {
    const view = mountPhoneDiag(root as any, { onRetry: () => {} })
    view.update(snapshot({}, { startup: 'fail', startupResultCode: 2, startupAttempts: 3, startupError: 'oversize(2)' }))
    const errorsBox = root.find((e) => e.className === 'tn-diag-errors')!
    expect(errorsBox.hidden).toBe(false)
    view.update(snapshot())
    expect(errorsBox.hidden).toBe(true)
  })

  it('"다시 시도" 버튼은 onRetry 를 부른다', () => {
    let called = 0
    const view = mountPhoneDiag(root as any, { onRetry: () => { called++ } })
    view.update(snapshot())
    const btn = root.find((e) => e.className.includes('tn-diag-btn-primary'))!
    expect(btn.textContent).toBe('다시 시도')
    btn.click()
    expect(called).toBe(1)
  })

  it('destroy 는 화면을 root 에서 뺀다', () => {
    const view = mountPhoneDiag(root as any, { onRetry: () => {} })
    view.update(snapshot())
    expect(root.children).toHaveLength(1)
    view.destroy()
    expect(root.children).toHaveLength(0)
  })
})

describe('v0.5.4 UX-10 — 폰 진단 화면 다국어(en/ja)', () => {
  let root: FakeEl
  const origDocument = (globalThis as any).document
  beforeEach(() => {
    root = new FakeEl('div')
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('lang: en — 제목·안내·버튼·전체 상태·단계 라벨이 영어로 바뀐다', () => {
    const view = mountPhoneDiag(root as any, { onRetry: () => {}, lang: 'en' })
    view.update(snapshot())
    expect(root.find((e) => e.className === 'tn-diag-title')!.textContent).toBe('Public Toilet Navigator')
    const btn = root.find((e) => e.className.includes('tn-diag-btn-primary'))!
    expect(btn.textContent).toBe('Try again')
    expect(root.find((e) => e.className === 'tn-diag-overall')!.textContent).toBe('Overall: OK')
    expect(root.textContent).toContain('Even Hub bridge')
    expect(root.textContent).not.toContain('전체 상태')
    expect(root.textContent).not.toContain('다시 시도')
  })

  it('lang: ja — 日本語の見出しとボタン。指定なしは従来の韓国語', () => {
    const jaRoot = new FakeEl('div')
    root = jaRoot
    const view = mountPhoneDiag(root as any, { onRetry: () => {}, lang: 'ja' })
    view.update(snapshot())
    expect(jaRoot.find((e) => e.className === 'tn-diag-title')!.textContent).toBe('公衆トイレナビ')
    expect(jaRoot.find((e) => e.className.includes('tn-diag-btn-primary'))!.textContent).toBe('再試行')
    expect(jaRoot.find((e) => e.className === 'tn-diag-overall')!.textContent).toBe('全体状態: 正常')
    const koRoot = new FakeEl('div')
    root = koRoot
    const koView = mountPhoneDiag(koRoot as any, { onRetry: () => {} })
    koView.update(snapshot())
    expect(koRoot.find((e) => e.className === 'tn-diag-title')!.textContent).toBe('공공 화장실 내비')
    expect(koRoot.find((e) => e.className === 'tn-diag-overall')!.textContent).toBe('전체 상태: 정상')
  })
})
