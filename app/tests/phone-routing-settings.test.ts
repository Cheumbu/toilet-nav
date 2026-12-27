import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ORS_SIGNUP_URL, TMAP_SIGNUP_URL } from '../src/config.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingError, type ProviderId, type RouteRequest, type RouteResult, type RoutingProvider } from '../src/core/routing/types.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import { mountPhoneRoutingSettings, providerSignupUrl } from '../src/phone-routing-settings.ts'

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
  type = ''
  name = ''
  value = ''
  checked = false
  disabled = false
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
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function routeResult(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  return {
    provider,
    distance: 130,
    duration: 95,
    polyline: [req.origin, req.destination],
    steps: [
      { distance: 130, duration: 95, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進' }, geometryIndex: 0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrive', ja: '到着' }, geometryIndex: 1 },
    ],
    fetchedAt: 1,
    origin: req.origin,
    destination: req.destination,
    attribution: 'test',
  }
}

async function setup(lang = 'ko') {
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date('2026-12-27T16:10:00+09:00') })
  await store.load()
  const calls: Array<{ req: RouteRequest; key: string }> = []
  let impl: (req: RouteRequest) => Promise<RouteResult> = async (req) => routeResult(req)
  const provider = (id: ProviderId): RoutingProvider => ({
    id,
    attribution: 'test',
    fetchRoute: (req, _signal, key) => {
      calls.push({ req, key })
      return impl(req)
    },
  })
  const manager = new RoutingManager({
    settings: store,
    providers: { ors: provider('ors'), tmap: provider('tmap') },
    now: () => new Date('2026-12-27T16:10:00+09:00'),
  })
  const container = new FakeEl('div')
  const view = mountPhoneRoutingSettings(container as unknown as HTMLElement, { settings: store, manager, lang })
  return {
    store,
    manager,
    calls,
    container,
    view,
    setImpl(fn: (req: RouteRequest) => Promise<RouteResult>) {
      impl = fn
    },
  }
}

describe('폰 설정 화면 — BYOK 도보 경로 3단계 온보딩 (v0.4.0)', () => {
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

  it('3단계 온보딩 요소가 모두 있다 — 서비스 선택(2개) · password 키 입력 · 안내 문구 · 동의 · 테스트/저장/삭제 · 사용량 N/50', async () => {
    const s = await setup('ko')
    const root = s.container
    expect(root.byClass('tn-routing-title')!.textContent).toBe('도보 경로 설정 (선택)')
    const radios = root.find((e) => e.tagName === 'INPUT' && e.type === 'radio')
    expect(radios).toBeTruthy()
    const orsRadio = root.byClass('tn-routing-radio-ors')!
    const tmapRadio = root.byClass('tn-routing-radio-tmap')!
    expect(orsRadio.value).toBe('ors')
    expect(tmapRadio.value).toBe('tmap')
    expect(orsRadio.checked).toBe(true) // 기본 ors
    const keyInput = root.byClass('tn-routing-key')!
    expect(keyInput.type).toBe('password') // 입력란 마스킹
    expect(keyInput.getAttribute('autocomplete')).toBe('off')
    expect(root.textContent).toContain('키는 이 기기에만 저장되고 개발자 서버로 가지 않아요')
    expect(root.textContent).toContain('2,000건/일')
    expect(root.textContent).toContain('1,000건/일')
    expect(root.byClass('tn-routing-consent-box')).toBeTruthy() // 1회 좌표 전송 동의
    expect(root.textContent).toContain('외부 서비스')
    expect(root.byClass('tn-routing-test')!.textContent).toBe('키 테스트')
    expect(root.byClass('tn-routing-save')!.textContent).toBe('저장')
    expect(root.byClass('tn-routing-delete')!.textContent).toBe('키 삭제')
    expect(root.byClass('tn-routing-saved')!.textContent).toBe('저장된 키 없음')
    expect(root.byClass('tn-routing-usage')!.textContent).toBe('오늘 사용 0 / 50')
    // 선택한 서비스 계정 페이지 직링크(앱이 키를 대신 만들지 않는다)
    const link = root.byClass('tn-routing-link')!
    expect(link.href).toBe(ORS_SIGNUP_URL)
    expect(link.target).toBe('_blank')
    expect(providerSignupUrl('tmap').href).toBe(TMAP_SIGNUP_URL)
  })

  it('키 없이 저장/테스트를 누르면 붙여넣기 안내만 — 호출 0회', async () => {
    const s = await setup('ko')
    s.container.byClass('tn-routing-save')!.click()
    await sleep(5)
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('키를 먼저 붙여넣어 주세요.')
    expect(s.store.hasKey('ors')).toBe(false)
    s.container.byClass('tn-routing-test')!.click()
    await sleep(5)
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('키를 먼저 붙여넣어 주세요.')
    expect(s.calls).toHaveLength(0)
  })

  it('동의 없이 저장하면 동의 체크 안내 — 저장되지 않는다', async () => {
    const s = await setup('ko')
    s.container.byClass('tn-routing-key')!.value = 'eyKEY12345678'
    s.container.byClass('tn-routing-save')!.click()
    await sleep(5)
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('좌표 전송 동의에 체크해 주세요.')
    expect(s.store.hasKey('ors')).toBe(false)
    expect(s.store.hasConsent()).toBe(false)
  })

  it('동의 체크 + 키 저장 → 마스킹 표시(ey...****), 입력란 비움, 저장 문구 — 원문 키는 화면 어디에도 없다', async () => {
    const s = await setup('ko')
    const key = 'eySUPERKEY1234567890'
    s.container.byClass('tn-routing-key')!.value = key
    s.container.byClass('tn-routing-consent-box')!.checked = true
    s.container.byClass('tn-routing-save')!.click()
    await sleep(10)
    expect(s.store.hasKey('ors')).toBe(true)
    expect(s.store.hasConsent()).toBe(true)
    expect(s.store.getKey('ors')).toBe(key)
    expect(s.container.byClass('tn-routing-status')!.textContent).toContain('저장했어요')
    expect(s.container.byClass('tn-routing-saved')!.textContent).toBe('저장된 키: ey...****')
    expect(s.container.byClass('tn-routing-key')!.value).toBe('')
    expect(s.container.textContent).not.toContain(key)
  })

  it('키 테스트 — 명시적 탭 1회 · 고정 공개 좌표 · 성공 문구 · 사용량 1/50', async () => {
    const s = await setup('ko')
    s.container.byClass('tn-routing-key')!.value = 'eyTESTKEY123456'
    s.container.byClass('tn-routing-test')!.click()
    await sleep(10)
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0].key).toBe('eyTESTKEY123456')
    // 사용자 현재 위치가 아니라 고정 공개 좌표(서울시청 부근)
    expect(s.calls[0].req.origin).toEqual([126.978, 37.5665])
    const status = s.container.byClass('tn-routing-status')!.textContent
    expect(status).toContain('연결됐어요. 이제 도보 경로를 쓸 수 있어요')
    expect(s.container.byClass('tn-routing-usage')!.textContent).toBe('오늘 사용 1 / 50')
    expect(s.container.byClass('tn-routing-status')!.dataset.kind).toBe('ok')
  })

  it('키 테스트 실패 문구 — 401 은 키 재입력 안내, 403 은 권한/한도 안내, 네트워크는 연결 안내', async () => {
    const s = await setup('ko')
    s.container.byClass('tn-routing-key')!.value = 'eyWRONGKEY1234'
    s.setImpl(async () => {
      throw new RoutingError('unauthorized', 'bad key', 401)
    })
    s.container.byClass('tn-routing-test')!.click()
    await sleep(10)
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('키가 맞지 않아요. 다시 붙여넣어 주세요.')
    expect(s.container.byClass('tn-routing-status')!.dataset.kind).toBe('error')

    s.setImpl(async () => {
      throw new RoutingError('forbidden', 'limit', 403)
    })
    s.container.byClass('tn-routing-test')!.click()
    await sleep(10)
    expect(s.container.byClass('tn-routing-status')!.textContent).toContain('키 권한 또는 오늘 무료 한도')

    s.setImpl(async () => {
      throw new RoutingError('network_error', 'down')
    })
    s.container.byClass('tn-routing-test')!.click()
    await sleep(10)
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('연결이 없어 직선 방향으로 안내해요.')
  })

  it('키 삭제 — 즉시 저장소·화면에서 사라진다', async () => {
    const s = await setup('ko')
    await s.store.setKey('ors', 'eyKEYTOOMB1234567')
    s.view.refresh()
    expect(s.container.byClass('tn-routing-saved')!.textContent).toBe('저장된 키: ey...****')
    s.container.byClass('tn-routing-delete')!.click()
    await sleep(10)
    expect(s.store.hasKey('ors')).toBe(false)
    expect(s.store.getKey('ors')).toBeNull()
    expect(s.container.byClass('tn-routing-saved')!.textContent).toBe('저장된 키 없음')
    expect(s.container.byClass('tn-routing-status')!.textContent).toBe('저장된 키를 삭제했어요.')
  })

  it('서비스 라디오를 TMAP 으로 바꾸면 provider·직링크가 바뀐다', async () => {
    const s = await setup('ko')
    const tmapRadio = s.container.byClass('tn-routing-radio-tmap')!
    tmapRadio.checked = true
    tmapRadio.fire('change')
    await sleep(10)
    expect(s.store.provider).toBe('tmap')
    expect(s.container.byClass('tn-routing-link')!.href).toBe(TMAP_SIGNUP_URL)
    expect(s.container.textContent).toContain('SK open API')
    // TMAP 키를 저장하면 provider 도 tmap
    s.container.byClass('tn-routing-key')!.value = 'tmap-key-7777'
    s.container.byClass('tn-routing-consent-box')!.checked = true
    s.container.byClass('tn-routing-save')!.click()
    await sleep(10)
    expect(s.store.provider).toBe('tmap')
    expect(s.store.getKey('tmap')).toBe('tmap-key-7777')
    expect(s.container.byClass('tn-routing-saved')!.textContent).toBe('저장된 키: tm...****')
  })

  it('영어·일본어 라벨', async () => {
    const en = await setup('en')
    expect(en.container.textContent).toContain('Walking directions (optional)')
    expect(en.container.byClass('tn-routing-test')!.textContent).toBe('Test key')
    expect(en.container.byClass('tn-routing-usage')!.textContent).toBe('Today: 0 / 50')
    const ja = await setup('ja')
    expect(ja.container.textContent).toContain('徒歩ルート設定（任意）')
    expect(ja.container.byClass('tn-routing-save')!.textContent).toBe('保存')
  })

  it('mountPhoneDiag 에 routing 을 넘기면 진단 6단계 아래에 설정 섹션이 붙고 destroy 로 함께 사라진다', async () => {
    const s = await setup('ko')
    const root = new FakeEl('div')
    const diag = mountPhoneDiag(root as unknown as HTMLElement, {
      onRetry: () => {},
      routing: { settings: s.store, manager: s.manager, lang: 'ko' },
    })
    expect(root.byClass('tn-routing-wrap')).toBeTruthy()
    expect(root.byClass('tn-routing')).toBeTruthy()
    diag.update({
      version: '0.4.0',
      bridge: { status: 'ok', attempts: 1, elapsedMs: 10, error: null },
      plugin: null,
      bootErrors: [],
      startedAt: 1,
      updatedAt: 2,
    })
    expect(root.byClass('tn-diag-steps')!.children).toHaveLength(6)
    expect(typeof diag.refreshRouting).toBe('function')
    diag.refreshRouting()
    diag.destroy()
    expect(root.children).toHaveLength(0)
  })
})
