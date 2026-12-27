/**
 * v0.6.4 회귀 테스트 — 부팅 순서: `routingSettings.load()` 전에 마운트된 도보 경로 설정이
 * `load()` + `refresh()` 뒤에도 저장된 모드(`tn.routing.v1.mode`)를 그대로 보여 줘야 한다.
 *
 *  실기기 제보(2026-12-28): 앱(플러그인)을 다시 켤 때마다 도보 경로 라디오가 `기본 직선 안내`로 되돌아감.
 *  원인: mountPhoneRoutingSettings 가 마운트 시점의 `deps.settings.mode`(기본값 'basic')를 로컬 변수에 캡처해
 *  refresh() 가 그 stale 값을 읽었다. main.ts 는 RoutingSettingsStore(null) → remountDiag() (마운트) →
 *  bridge 후 attachStorage + await load() → refreshRouting() 순서라 첫 마운트 때는 항상 'basic' 이었다.
 *
 *  - 키 + mode:'key' 저장 → 재부팅(마운트 → load → refresh) 후 modeKey.checked · keyPanel 펼침
 *  - 키만 있고 mode 미저장(구버전 호환) → load 후 'key' 로 보임
 *  - 사용자가 'basic' 으로 저장 → 재부팅 후 modeBasic.checked · keyPanel 접힘
 *  - load 후 provider · consent · key · dailyCount 도 전부 최신 저장값으로 갱신
 *  - 라디오 변경이 저장소 mode 를 영구 저장 (basic ↔ key)
 *  - mountPhoneDiag 경로: diag.refreshRouting() 이 최신 모드를 반영
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage, localDateKey, type RoutingStorageLike } from '../src/core/routing/settings.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import { mountPhoneRoutingSettings } from '../src/phone-routing-settings.ts'

/** phone-routing-settings.ts / phone-diag.ts 가 쓰는 DOM API 만 흉내 내는 가짜 DOM */
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  disabled = false
  type = ''
  name = ''
  value = ''
  checked = false
  placeholder = ''
  href = ''
  target = ''
  rel = ''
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
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null
  }
  addEventListener(type: string, cb: () => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  click(): void {
    for (const cb of this.listeners.click ?? []) cb()
  }
  fire(type: string): void {
    for (const cb of this.listeners[type] ?? []) cb()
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// 로컬 시간대 기준 고정 시각(CI 는 UTC, 로컬은 KST) — 날짜 키는 같은 시계의 localDateKey 로 만든다
const FIXED_NOW = () => new Date(2026, 11, 28, 1, 30, 0)

async function seededStorage(values: Record<string, string>): Promise<ReturnType<typeof createMemoryRoutingStorage>> {
  const storage = createMemoryRoutingStorage()
  for (const [k, v] of Object.entries(values)) await storage.setLocalStorage!(k, v)
  return storage
}

describe('v0.6.4 도보 경로 모드 복원 — load() 전 마운트 → load() 후 refresh()', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  /** main.ts 와 같은 순서: 빈 저장소(null)로 먼저 마운트 → 저장소 attach → load → view.refresh */
  async function bootLikeMain(storage: RoutingStorageLike) {
    const store = new RoutingSettingsStore(null, { now: FIXED_NOW })
    const manager = new RoutingManager({ settings: store })
    const container = new FakeEl('div')
    const view = mountPhoneRoutingSettings(container as unknown as HTMLElement, {
      settings: store,
      manager,
      lang: 'ko',
    })
    // 마운트 직후(load 전)는 기본값 'basic'
    expect(container.byClass('tn-routing-mode-basic')!.checked).toBe(true)
    expect(container.byClass('tn-routing-keypanel')!.hidden).toBe(true)

    store.attachStorage(storage)
    await store.load()
    view.refresh()
    return { store, container, view }
  }

  it('키 + mode:"key" 저장 → 재부팅 후 본인 키 모드 라디오 · 키 패널 펼침 (기본 직선으로 되돌아가지 않는다)', async () => {
    const storage = await seededStorage({
      'tn.routing.v1.provider': 'ors',
      'tn.routing.v1.key.ors': 'eySAVEDKEY12345678',
      'tn.routing.v1.consent': '1',
      'tn.routing.v1.mode': 'key',
    })
    const s = await bootLikeMain(storage)
    expect(s.store.mode).toBe('key')
    expect(s.container.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-mode-basic')!.checked).toBe(false)
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('saved')
    expect(s.container.byClass('tn-routing-summary-badge')!.textContent).toBe('✓ ORS 키 저장됨 (ey...****)')
  })

  it('키만 있고 mode 미저장(구버전 호환) → load 후 본인 키 모드로 보인다', async () => {
    const storage = await seededStorage({
      'tn.routing.v1.key.ors': 'eyOLDKEY12345678',
      'tn.routing.v1.consent': '1',
    })
    const s = await bootLikeMain(storage)
    expect(s.store.mode).toBe('key')
    expect(s.container.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-mode-basic')!.checked).toBe(false)
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
  })

  it('사용자가 basic 으로 저장해 둔 상태에서 재부팅 → 기본 직선 안내 · 키 패널 접힘 (키는 보존)', async () => {
    const storage = await seededStorage({
      'tn.routing.v1.key.ors': 'eySAVEDKEY12345678',
      'tn.routing.v1.consent': '1',
      'tn.routing.v1.mode': 'basic',
    })
    const s = await bootLikeMain(storage)
    expect(s.store.mode).toBe('basic')
    expect(s.container.byClass('tn-routing-mode-basic')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-mode-key')!.checked).toBe(false)
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(true)
    expect(s.store.hasKey('ors')).toBe(true)
  })

  it('load + refresh 후 provider · consent · key · dailyCount 도 저장값 최신으로 갱신된다', async () => {
    const today = localDateKey(FIXED_NOW())
    const storage = await seededStorage({
      'tn.routing.v1.provider': 'tmap',
      'tn.routing.v1.key.tmap': 'tmap-saved-key-9999',
      'tn.routing.v1.consent': '1',
      'tn.routing.v1.mode': 'key',
      'tn.routing.v1.daily': JSON.stringify({ date: today, count: 3 }),
    })
    const s = await bootLikeMain(storage)
    expect(s.container.byClass('tn-routing-radio-tmap')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-radio-ors')!.checked).toBe(false)
    expect(s.container.byClass('tn-routing-consent-box')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-saved')!.textContent).toBe('저장된 키: tm...****')
    expect(s.container.byClass('tn-routing-usage')!.textContent).toBe('오늘 사용 3 / 50')
    expect(s.container.byClass('tn-routing-summary-badge')!.textContent).toBe('✓ TMAP 키 저장됨 (tm...****)')
    expect(s.container.byClass('tn-routing-link')!.href).toContain('openapi.sk.com')
  })

  it('라디오 변경은 모드를 영구 저장한다 — basic 저장 → 새 인스턴스로 재부팅 후에도 basic', async () => {
    const storage = createMemoryRoutingStorage()
    const store1 = new RoutingSettingsStore(storage, { now: FIXED_NOW })
    await store1.load()
    await store1.setKey('ors', 'eySAVEDKEY12345678')
    await store1.setConsent()
    expect(store1.mode).toBe('key')

    const container1 = new FakeEl('div')
    const view1 = mountPhoneRoutingSettings(container1 as unknown as HTMLElement, {
      settings: store1,
      manager: new RoutingManager({ settings: store1 }),
      lang: 'ko',
    })
    expect(container1.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(container1.byClass('tn-routing-keypanel')!.hidden).toBe(false)

    const basicRadio = container1.byClass('tn-routing-mode-basic')!
    basicRadio.checked = true
    basicRadio.fire('change')
    expect(store1.mode).toBe('basic')
    expect(container1.byClass('tn-routing-keypanel')!.hidden).toBe(true)
    await sleep(5)
    expect(storage.dump()['tn.routing.v1.mode']).toBe('basic')

    // 재부팅
    const s = await bootLikeMain(storage)
    expect(s.container.byClass('tn-routing-mode-basic')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(true)

    // 다시 key 로 전환 → 저장 → 재부팅 시 key 복원
    const keyRadio = s.container.byClass('tn-routing-mode-key')!
    keyRadio.checked = true
    keyRadio.fire('change')
    expect(s.container.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    await sleep(5)
    expect(storage.dump()['tn.routing.v1.mode']).toBe('key')

    const s2 = await bootLikeMain(storage)
    expect(s2.container.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(s2.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    view1.destroy()
  })

  it('mountPhoneDiag 경로 — load() 후 diag.refreshRouting() 이 저장된 key 모드를 반영', async () => {
    const storage = await seededStorage({
      'tn.routing.v1.key.ors': 'eySAVEDKEY12345678',
      'tn.routing.v1.consent': '1',
      'tn.routing.v1.mode': 'key',
    })
    const store = new RoutingSettingsStore(null, { now: FIXED_NOW })
    const manager = new RoutingManager({ settings: store })
    const root = new FakeEl('div')
    const diag = mountPhoneDiag(root as unknown as HTMLElement, {
      onRetry: () => {},
      lang: 'ko',
      routing: { settings: store, manager, lang: 'ko' },
    })
    // 마운트 직후(load 전)
    expect(root.byClass('tn-routing-mode-basic')!.checked).toBe(true)
    expect(root.byClass('tn-routing-keypanel')!.hidden).toBe(true)

    store.attachStorage(storage)
    await store.load()
    diag.refreshRouting()
    expect(root.byClass('tn-routing-mode-key')!.checked).toBe(true)
    expect(root.byClass('tn-routing-mode-basic')!.checked).toBe(false)
    expect(root.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    diag.destroy()
  })
})
