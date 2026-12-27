import { beforeEach, describe, expect, it } from 'vitest'
import { CompanionApp, shouldReloadLocation } from '../src/companion/companion.ts'
import type { GeoFix, LocationProvider } from '../src/companion/location.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { ToiletDataLoader } from '../src/data/loader.ts'

// ---- 아주 작은 DOM 대역(Node 환경) -----------------------------------------
class FakeNode {
  nodeType = 1
  tagName: string
  children: FakeNode[] = []
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  className = ''
  id = ''
  listeners: Record<string, Array<(e: any) => void>> = {}
  private _text: string | null = null
  constructor(tag: string) {
    this.tagName = tag
  }
  get textContent(): string {
    if (this.children.length > 0) return this.children.map((c) => c.textContent).join('')
    return this._text ?? ''
  }
  set textContent(v: string) {
    this.children = []
    this._text = String(v)
  }
  get innerHTML(): string {
    return this.textContent
  }
  set innerHTML(v: string) {
    this.children = []
    this._text = v ? v : null
  }
  appendChild(c: FakeNode) {
    this._text = null
    this.children.push(c)
    return c
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v
    if (k === 'id') this.id = v
  }
  addEventListener(type: string, fn: (e: any) => void) {
    ;(this.listeners[type] ??= []).push(fn)
  }
  click() {
    for (const fn of this.listeners.click ?? []) fn({})
  }
  findByTag(tag: string): FakeNode[] {
    const out: FakeNode[] = []
    const walk = (n: FakeNode) => {
      if (n.tagName === tag) out.push(n)
      n.children.forEach(walk)
    }
    walk(this)
    return out
  }
}
function fakeText(s: string): FakeNode {
  const n = new FakeNode('#text')
  n.nodeType = 3
  n.textContent = s
  return n
}

beforeEach(() => {
  ;(globalThis as any).document = {
    createElement: (t: string) => new FakeNode(t),
    createTextNode: (s: string) => fakeText(s),
  }
})

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '시설', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85, layer: 'odbl', ...over,
  } as DisplayFacility
}

const SEOUL = { latitude: 37.5665, longitude: 126.978 }
const F1 = fac({ id: 'osm:n1', lat: 37.5665, lon: 126.9792, name: '시청 화장실' }) // 약 105m 동쪽
const F2 = fac({ id: 'pub:seoul-ssm:r2', lat: 37.5675, lon: 126.978, name: '을지로 화장실', layer: 'public-seoul', sourceBadge: 'seoul-detail', opening_hours: null })

function loaderStub(impl: (lat: number, lon: number) => Promise<{ facilities: DisplayFacility[]; region: string | null }>) {
  const calls: Array<[number, number]> = []
  const loader = {
    loadFacilitiesAround: async (lat: number, lon: number) => {
      calls.push([lat, lon])
      return impl(lat, lon)
    },
    loadRoadLinesAround: async () => null,
  } as unknown as ToiletDataLoader
  return { loader, calls }
}

function locProvider(fix: GeoFix | null, opts: { autoWatch?: boolean } = {}): LocationProvider & { emit: (f: GeoFix) => void } {
  let cb: ((f: GeoFix) => void) | null = null
  return {
    kind: 'navigator',
    async getOnce() {
      return fix
    },
    async start(c) {
      cb = c
      return () => {
        cb = null
      }
    },
    emit(f: GeoFix) {
      cb?.(f)
    },
  }
}

describe('위치 갱신 디바운스 — 매 갱신마다 재요청하지 않는다', () => {
  it('100m 이상 이동 + 15초 간격일 때만 다시 불러온다', () => {
    const last = { latitude: 37.5665, longitude: 126.978, at: 1_000_000 }
    // 3초 뒤 50m 이동 → false (간격)
    expect(shouldReloadLocation(last, { latitude: 37.5669, longitude: 126.978, accuracy: 10 }, 1_003_000)).toBe(false)
    // 20초 뒤 20m 이동 → false (거리)
    expect(shouldReloadLocation(last, { latitude: 37.56665, longitude: 126.978, accuracy: 10 }, 1_020_000)).toBe(false)
    // 20초 뒤 150m 이동 → true
    expect(shouldReloadLocation(last, { latitude: 37.56785, longitude: 126.978, accuracy: 10 }, 1_020_000)).toBe(true)
    // 첫 위치 → true
    expect(shouldReloadLocation(null, { latitude: 37.5665, longitude: 126.978 }, 1_000_000)).toBe(true)
  })
})

describe('CompanionApp (웹 동반 빌드) — 위치 없음/해외/서울 목록/지연 응답', () => {
  it('위치 없음 → 기본 지역(부산역) 대체 없이 "위치를 찾을 수 없음" + 다시 시도 버튼', async () => {
    const root = new FakeNode('div')
    const { loader, calls } = loaderStub(async () => ({ facilities: [], region: 'kr' }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider(null), langTag: 'ko-KR' })
    await app.start()
    expect(calls).toHaveLength(0)
    expect(root.textContent).toContain('위치를 찾을 수 없음')
    expect(root.findByTag('button').length).toBeGreaterThan(0)
    expect(root.textContent).not.toContain('부산역')
  })

  it('한국 밖(파리) → 로더를 호출해 현지 목록을 보여 준다 (v0.5.0 글로벌)', async () => {
    const root = new FakeNode('div')
    const paris = fac({ id: 'osm:w9', lat: 48.8566, lon: 2.3523, name: 'Paris toilet', timezone: 'Europe/Paris', opening_hours: null })
    const { loader, calls } = loaderStub(async () => ({ facilities: [paris], region: 'fr' }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider({ latitude: 48.8566, longitude: 2.3522 }), langTag: 'ko' })
    await app.start()
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBeCloseTo(48.8566, 3)
    expect(root.textContent).toContain('Paris toilet')
    expect(root.textContent).not.toContain('아직 지원 전인 지역입니다')
  })

  it('서울 위치 → 목록 렌더(거리·상태·이름·서울 배지), 행 탭 → 상세', async () => {
    const root = new FakeNode('div')
    const { loader } = loaderStub(async () => ({ facilities: [F1, F2], region: 'kr' }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider({ ...SEOUL, accuracy: 15 }), langTag: 'ko' })
    await app.start()
    expect(root.textContent).toContain('시청 화장실')
    expect(root.textContent).toContain('을지로 화장실')
    expect(root.textContent).toContain('서울시 상세')
    expect(root.textContent).toContain('106m · 열림')
    expect(root.textContent).toContain('무료 · 휠체어 가능 · 공공 이용')
    expect(root.textContent).toContain('© OpenStreetMap contributors (ODbL)')
    expect(root.textContent).toContain('서울 데이터: 공공누리 제1유형(출처표시)')
    const rows = root.findByTag('li')
    expect(rows.length).toBe(2)
    rows[0].click() // 상세로
    expect(root.textContent).toContain('운영시간상 열림')
    expect(root.textContent).toContain('지도 열기')
  })

  it('위치 갱신 콜백 — 50m 이동은 무시(디바운스), 15초 뒤 200m 이동은 재로드', async () => {
    const root = new FakeNode('div')
    const { loader, calls } = loaderStub(async () => ({ facilities: [F1], region: 'kr' }))
    const loc = locProvider({ ...SEOUL, accuracy: 15 })
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: loc, langTag: 'ko' })
    await app.start()
    expect(calls).toHaveLength(1)
    loc.emit({ latitude: SEOUL.latitude + 0.0004, longitude: SEOUL.longitude, accuracy: 15 }) // ~44m
    await new Promise((r) => setTimeout(r, 10))
    expect(calls).toHaveLength(1)
    // lastLoad 시각을 과거로 돌려 간격 조건만 통과시킨 뒤 200m 이동
    ;(app as any).lastLoad.at = Date.now() - 20_000
    loc.emit({ latitude: SEOUL.latitude + 0.0018, longitude: SEOUL.longitude, accuracy: 15 }) // ~200m
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toHaveLength(2)
  })

  it('늦게 온 옛 응답은 최신 화면을 덮지 않는다(요청 세대 번호)', async () => {
    const root = new FakeNode('div')
    const resolvers: Array<(v: { facilities: DisplayFacility[]; region: string | null }) => void> = []
    const { loader } = loaderStub(() => new Promise((resolve) => { resolvers.push(resolve) }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider({ ...SEOUL, accuracy: 15 }), langTag: 'ko' })
    const p1 = app.locateAndLoad()
    await new Promise((r) => setTimeout(r, 5))
    const p2 = app.locateAndLoad()
    await new Promise((r) => setTimeout(r, 5))
    expect(resolvers).toHaveLength(2)
    // 2번째(최신) 응답 먼저 도착 → 새 시설
    resolvers[1]({ facilities: [fac({ id: 'osm:new', lat: 37.5665, lon: 126.9792, name: '새 시설' })], region: 'kr' })
    await p2
    expect(root.textContent).toContain('새 시설')
    // 1번째(옛) 응답이 늦게 도착 → 무시돼야 한다
    resolvers[0]({ facilities: [fac({ id: 'osm:old', lat: 37.5665, lon: 126.9792, name: '옛 시설' })], region: 'kr' })
    await p1
    expect(root.textContent).toContain('새 시설')
    expect(root.textContent).not.toContain('옛 시설')
  })

  it('언어 전환 — 3개 언어(en·ko·ja)만, 정적 한국어에서 영어로', async () => {
    const root = new FakeNode('div')
    const { loader } = loaderStub(async () => ({ facilities: [F1], region: 'kr' }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider({ ...SEOUL, accuracy: 15 }), langTag: 'en-US' })
    await app.start()
    expect(root.textContent).toContain('Nearby toilets')
    app.setLanguage('ja')
    expect(root.textContent).toContain('近くのトイレ')
  })

  it('접근 제한(private/no) 시설은 목록에서 빠진다', async () => {
    const root = new FakeNode('div')
    const priv = fac({ id: 'osm:priv', lat: 37.5665, lon: 126.9785, name: '비공개 화장실', access: 'private' })
    const { loader } = loaderStub(async () => ({ facilities: [F1, priv], region: 'kr' }))
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: locProvider({ ...SEOUL, accuracy: 15 }), langTag: 'ko' })
    await app.start()
    expect(root.textContent).toContain('시청 화장실')
    expect(root.textContent).not.toContain('비공개 화장실')
  })
})

describe('v0.5.4 P0-12 — 웹 동반 지도 DOM 유지 · OpenMapTiles 출처', () => {
  it('지도 화면을 연 뒤 렌더·위치 갱신이 와도 지도 DOM 을 덮지 않고, 출처에 OpenMapTiles 를 표기한다', async () => {
    ;(FakeNode.prototype as any).getContext = () => null
    const root = new FakeNode('div')
    const { loader, calls } = loaderStub(async () => ({ facilities: [F1, F2], region: 'kr' }))
    const loc = locProvider({ ...SEOUL, accuracy: 15 })
    const app = new CompanionApp({ root: root as unknown as HTMLElement, loader, location: loc, langTag: 'ko' })
    await app.start()
    expect(root.textContent).toContain('© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles')
    root.findByTag('li')[0].click() // 상세
    const mapBtn = root.findByTag('button').find((b) => b.textContent.includes('지도 열기'))!
    expect(mapBtn).toBeTruthy()
    mapBtn.click()
    const mapNode = () => root.findByTag('div').find((n) => n.id === 'tn-map')
    for (let i = 0; i < 200 && !mapNode(); i++) await new Promise((r) => setTimeout(r, 5))
    expect(mapNode()).toBeTruthy()
    expect(root.textContent).toContain('OpenMapTiles')
    // 지도 화면에서 render() 가 다시 불려도(위치 갱신·백그라운드 재로드) 지도 DOM 이 유지된다
    ;(app as any).render()
    expect(mapNode()).toBeTruthy()
    ;(app as any).lastLoad.at = Date.now() - 20_000 // 디바운스 간격(15s) 통과
    loc.emit({ latitude: SEOUL.latitude + 0.002, longitude: SEOUL.longitude, accuracy: 15 }) // ~220m
    for (let i = 0; i < 200 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 5))
    expect(calls.length).toBeGreaterThanOrEqual(2) // 위치 갱신 → 재로드 → render()
    await new Promise((r) => setTimeout(r, 20))
    expect(mapNode()).toBeTruthy()
    expect(root.textContent).toContain('OpenMapTiles')
  })
})
