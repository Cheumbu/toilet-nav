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

function routeResult(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  return {
    provider,
    distance: 130,
    duration: 95,
    polyline: [req.origin, req.destination],
    steps: [
      { distance: 130, duration: 95, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrive', ja: '到着', 'zh-Hans': 'Arrive', 'zh-Hant': 'Arrive' }, geometryIndex: 1 },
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

describe('폰 설정 화면 — BYOK 도보 경로 3단계 온보딩 (v0.4.0 · v0.4.2 키 저장 상태 시인성)', () => {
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
    expect(root.byClass('tn-routing-title')!.textContent).toBe('도보 경로 (선택 사항)')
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

  it('영어·일본어·중국어(간·번체) 라벨', async () => {
    const en = await setup('en')
    expect(en.container.textContent).toContain('Walking directions (optional)')
    expect(en.container.byClass('tn-routing-test')!.textContent).toBe('Test key')
    expect(en.container.byClass('tn-routing-usage')!.textContent).toBe('Today: 0 / 50')
    const ja = await setup('ja')
    expect(ja.container.textContent).toContain('徒歩ルート（任意）')
    expect(ja.container.byClass('tn-routing-save')!.textContent).toBe('保存')
    // v0.6.1 — 중국어 간체·번체
    const zh = await setup('zh-Hans')
    expect(zh.container.textContent).toContain('步行路线（可选）')
    expect(zh.container.byClass('tn-routing-test')!.textContent).toBe('测试密钥')
    expect(zh.container.byClass('tn-routing-save')!.textContent).toBe('保存')
    expect(zh.container.byClass('tn-routing-summary-badge')!.textContent).toBe('未保存密钥 · 直线方向模式')
    const zhT = await setup('zh-Hant')
    expect(zhT.container.textContent).toContain('步行路線（選填）')
    expect(zhT.container.byClass('tn-routing-test')!.textContent).toBe('測試金鑰')
    expect(zhT.container.byClass('tn-routing-delete')!.textContent).toBe('刪除金鑰')
    expect(zhT.container.byClass('tn-routing-summary-badge')!.textContent).toBe('未儲存金鑰 · 直線方向模式')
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

describe('v0.4.2 키 저장 상태 시인성 — 요약 배지 · 라디오 태그 · 입력란 위 배너', () => {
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

  it('저장된 키 없음 — 중립 요약 배지(✓ 없음) · 라디오 태그 숨김 · 배너 숨김 · 기본 placeholder · 키 삭제 비활성', async () => {
    const s = await setup('ko')
    const badge = s.container.byClass('tn-routing-summary-badge')!
    expect(badge.textContent).toBe('저장된 키 없음 · 직선 방향 모드')
    expect(badge.dataset.kind).toBe('empty')
    // v0.6.2 — 요약 배지는 제목 바로 아래 상단 배치(lead·모드 전환·키 패널보다 위)
    const root = s.container.byClass('tn-routing')!
    const order = root.children.map((c) => c.className)
    expect(order.indexOf('tn-routing-summary-badge')).toBe(order.indexOf('tn-routing-title') + 1)
    expect(order.indexOf('tn-routing-summary-badge')).toBeLessThan(order.indexOf('tn-routing-lead'))
    expect(order.indexOf('tn-routing-lead')).toBeLessThan(order.indexOf('tn-routing-mode'))
    expect(order.indexOf('tn-routing-mode')).toBeLessThan(order.indexOf('tn-routing-keypanel'))
    // 서비스 라디오 두 항목 모두 '저장됨' 태그를 숨긴다
    const tags = s.container.allByClass('tn-routing-tag-saved')
    expect(tags).toHaveLength(2)
    expect(tags[0].textContent).toBe('저장됨')
    expect(tags[0].hidden).toBe(true)
    expect(tags[1].hidden).toBe(true)
    const banner = s.container.byClass('tn-routing-key-saved-banner')!
    expect(banner.hidden).toBe(true)
    expect(s.container.byClass('tn-routing-key')!.placeholder).toBe('API 키 붙여넣기')
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(true)
  })

  it('키를 저장하면 — 초록 요약 배지 · ORS 라디오 저장됨 태그 · 입력란 바로 위 배너 · placeholder 전환 · 키 삭제 활성', async () => {
    const s = await setup('ko')
    const key = 'eySUPERKEY1234567890'
    s.container.byClass('tn-routing-key')!.value = key
    s.container.byClass('tn-routing-consent-box')!.checked = true
    s.container.byClass('tn-routing-save')!.click()
    await sleep(10)

    const badge = s.container.byClass('tn-routing-summary-badge')!
    expect(badge.textContent).toBe('✓ ORS 키 저장됨 (ey...****)')
    expect(badge.dataset.kind).toBe('saved')
    const tags = s.container.allByClass('tn-routing-tag-saved')
    expect(tags[0].hidden).toBe(false) // ORS
    expect(tags[1].hidden).toBe(true) // TMAP
    const banner = s.container.byClass('tn-routing-key-saved-banner')!
    expect(banner.hidden).toBe(false)
    expect(banner.textContent).toBe('✓ 현재 저장된 키: ey...**** · 바꿀 때만 새 키를 입력하세요')
    // 배너는 입력란 바로 위 형제다
    const step2 = banner.parent!
    const bi = step2.children.indexOf(banner)
    expect(step2.children[bi + 1].className).toBe('tn-routing-key')
    expect(bi).toBe(step2.children.findIndex((c) => c.className === 'tn-routing-step-title') + 1)
    expect(s.container.byClass('tn-routing-key')!.placeholder).toBe('새 키로 교체할 때만 입력')
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(false)
    // 원문 키는 화면 어디에도 없다(항상 ey...**** 마스킹)
    expect(s.container.textContent).not.toContain(key)
    expect(s.container.textContent).not.toContain('eySUPERKEY')
    expect(badge.textContent).toContain('ey...****')
    expect(banner.textContent).toContain('ey...****')
  })

  it('provider 를 바꾸면 선택한 서비스 기준으로 배지·배너·placeholder·삭제 버튼이 바뀌고, ORS 저장됨 태그는 유지된다', async () => {
    const s = await setup('ko')
    await s.store.setKey('ors', 'eyORSKEY123456')
    s.view.refresh()
    const badge = s.container.byClass('tn-routing-summary-badge')!
    const banner = s.container.byClass('tn-routing-key-saved-banner')!
    expect(badge.textContent).toBe('✓ ORS 키 저장됨 (ey...****)')

    // TMAP 선택 → TMAP 은 키 없음
    const tmapRadio = s.container.byClass('tn-routing-radio-tmap')!
    tmapRadio.checked = true
    tmapRadio.fire('change')
    await sleep(10)
    expect(s.store.provider).toBe('tmap')
    expect(badge.textContent).toBe('저장된 키 없음 · 직선 방향 모드')
    expect(badge.dataset.kind).toBe('empty')
    const tags = s.container.allByClass('tn-routing-tag-saved')
    expect(tags[0].hidden).toBe(false) // ORS 에는 키가 있다
    expect(tags[1].hidden).toBe(true)
    expect(banner.hidden).toBe(true)
    expect(s.container.byClass('tn-routing-key')!.placeholder).toBe('API 키 붙여넣기')
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(true)

    // TMAP 키 저장 → TMAP 배지·배너, 두 라디오 모두 저장됨 태그
    s.container.byClass('tn-routing-key')!.value = 'tmap-key-7777'
    s.container.byClass('tn-routing-consent-box')!.checked = true
    s.container.byClass('tn-routing-save')!.click()
    await sleep(10)
    expect(badge.textContent).toBe('✓ TMAP 키 저장됨 (tm...****)')
    expect(banner.textContent).toBe('✓ 현재 저장된 키: tm...**** · 바꿀 때만 새 키를 입력하세요')
    expect(banner.hidden).toBe(false)
    expect(tags[0].hidden).toBe(false)
    expect(tags[1].hidden).toBe(false)
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(false)

    // ORS 로 되돌리면 ORS 기준으로
    const orsRadio = s.container.byClass('tn-routing-radio-ors')!
    orsRadio.checked = true
    orsRadio.fire('change')
    await sleep(10)
    expect(s.store.provider).toBe('ors')
    expect(badge.textContent).toBe('✓ ORS 키 저장됨 (ey...****)')
    expect(banner.textContent).toContain('현재 저장된 키: ey...****')
  })

  it('키를 삭제하면 즉시 미저장 상태로 복귀 — 배지·태그·배너·placeholder·삭제 버튼', async () => {
    const s = await setup('ko')
    await s.store.setKey('ors', 'eyKEYTOOMB1234567')
    s.view.refresh()
    expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('saved')
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(false)
    s.container.byClass('tn-routing-delete')!.click()
    await sleep(10)
    expect(s.store.hasKey('ors')).toBe(false)
    expect(s.container.byClass('tn-routing-summary-badge')!.textContent).toBe('저장된 키 없음 · 직선 방향 모드')
    expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('empty')
    expect(s.container.allByClass('tn-routing-tag-saved')[0].hidden).toBe(true)
    expect(s.container.byClass('tn-routing-key-saved-banner')!.hidden).toBe(true)
    expect(s.container.byClass('tn-routing-key')!.placeholder).toBe('API 키 붙여넣기')
    expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(true)
  })

  it('영어·일본어 — 저장됨/미저장 배지·배너·태그·placeholder 3개 언어', async () => {
    const cases = [
      {
        lang: 'en',
        empty: 'No saved key · direct mode',
        saved: '✓ ORS key saved (ey...****)',
        banner: '✓ Saved key: ey...**** · Enter a new key only to replace it',
        tag: 'saved',
        ph: 'Enter new key to replace',
        phEmpty: 'Paste API key',
      },
      {
        lang: 'ja',
        empty: 'キー未保存 · 直線方向モード',
        saved: '✓ ORS キー保存済み (ey...****)',
        banner: '✓ 保存済みキー: ey...**** · 変更するときのみ入力してください',
        tag: '保存済み',
        ph: '変更する場合のみ入力',
        phEmpty: 'APIキーを貼り付け',
      },
    ]
    for (const c of cases) {
      const s = await setup(c.lang)
      expect(s.container.byClass('tn-routing-summary-badge')!.textContent).toBe(c.empty)
      expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('empty')
      expect(s.container.byClass('tn-routing-key')!.placeholder).toBe(c.phEmpty)
      expect(s.container.allByClass('tn-routing-tag-saved')[0].textContent).toBe(c.tag)
      await s.store.setKey('ors', 'eyLANGKEY1234567')
      s.view.refresh()
      expect(s.container.byClass('tn-routing-summary-badge')!.textContent).toBe(c.saved)
      expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('saved')
      expect(s.container.byClass('tn-routing-key-saved-banner')!.textContent).toBe(c.banner)
      expect(s.container.byClass('tn-routing-key-saved-banner')!.hidden).toBe(false)
      expect(s.container.byClass('tn-routing-key')!.placeholder).toBe(c.ph)
      expect(s.container.byClass('tn-routing-delete')!.disabled).toBe(false)
    }
  })
})

describe('v0.8.0 폰 설정 — 자동 재탐색 토글(옵트인 · 기본 OFF)', () => {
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

  it('기본 OFF · 키 없음 → 체크 안 됨 · 비활성 + 라벨·설명(30초 간격·최대 3회)', async () => {
    const s = await setup('ko')
    const box = s.container.byClass('tn-routing-auto-box')!
    expect(box).toBeTruthy()
    expect(box.type).toBe('checkbox')
    expect(box.checked).toBe(false)
    expect(box.disabled).toBe(true) // 키·동의 없음 → 켤 수 없다
    expect(s.container.byClass('tn-routing-auto-title')!.textContent).toContain('자동 재탐색')
    const desc = s.container.byClass('tn-routing-auto-desc')!.textContent
    expect(desc).toContain('경로를 크게 벗어났을 때')
    expect(desc).toContain('30초 간격')
    expect(desc).toContain('최대 3회')
  })

  it('v1.0.0 — 키 저장 + 동의 뒤 기본 ON(checked) · 끄면 false · 다시 켜면 true · settingsRevision 증가 · onChanged 호출', async () => {
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date('2026-12-27T16:10:00+09:00') })
    await store.load()
    await store.setKey('ors', 'eyKEYTOGGLE1234567')
    await store.setConsent()
    const manager = new RoutingManager({ settings: store, now: () => new Date('2026-12-27T16:10:00+09:00') })
    let changed = 0
    const container = new FakeEl('div')
    mountPhoneRoutingSettings(container as unknown as HTMLElement, {
      settings: store, manager, lang: 'ko', onChanged: () => { changed++ },
    })
    const box = container.byClass('tn-routing-auto-box')!
    expect(box.checked).toBe(true) // v1.0.0 — BYOK 키·동의가 있으면 기본 ON
    expect(box.disabled).toBe(false) // 키·동의 있음
    const rev0 = store.revision
    box.checked = false
    box.fire('change')
    await sleep(10)
    expect(store.autoReroute).toBe(false)
    expect(store.revision).toBe(rev0 + 1)
    expect(changed).toBe(1)
    expect(box.checked).toBe(false)
    box.checked = true
    box.fire('change')
    await sleep(10)
    expect(store.autoReroute).toBe(true)
    expect(changed).toBe(2)
    // 동의 철회 → 토글 비활성(자동 재탐색 무시)
    await store.withdrawConsent()
    ;(container as any).find((e: FakeEl) => e.className === 'tn-routing-btn tn-routing-withdraw')?.click()
    await sleep(10)
    expect(box.disabled).toBe(true)
  })
})
