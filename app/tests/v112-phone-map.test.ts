/**
 * v1.1.2 Beta — 폰 동반 지도 self 수정 + 내 위치 마커 + 전체 보기(fitBounds) 버튼 테스트.
 *
 *  · PhoneMapController.start — center(카메라) 와 self(내 위치) 분리 · 최초 진입은 self 중심(목적지 아님)
 *  · MapLibre 내 위치 마커(단순 점 `.tn-self-marker`) 생성 · 최초 진입에 자동 fitBounds 없음
 *  · fitRoute() — 사용자 버튼이 호출할 때만 fitBounds(self, target)
 *  · fallback(roads-sketch / dot-sketch) buildSketchModel 에 self 를 명시적으로 넘겨
 *    '내 점이 화장실 자리에 그려지던' 버그 수정(self = (144,72), target 은 따로)
 *  · CompanionApp.openMap — center/self = fix 로 시작 · `전체 보기` 버튼(5개 국어) → fitRoute()
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneMapController } from '../src/companion/map.ts'
import { CompanionApp } from '../src/companion/companion.ts'
import type { GeoFix, LocationProvider } from '../src/companion/location.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { ToiletDataLoader } from '../src/data/loader.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'

const SELF = { lat: 35.1152, lon: 129.0422 }
const TARGET = { lat: 35.1152, lon: 129.0422 + 150 / (Math.cos((35.1152 * Math.PI) / 180) * 111320) } // 동쪽 ~150m

/** 아주 작은 DOM 대역(Node 환경) — 내 위치 마커 element 생성에 document.createElement 가 필요하다 */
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
  constructor(tag: string) { this.tagName = tag }
  get textContent(): string { return this.children.length > 0 ? this.children.map((c) => c.textContent).join('') : (this._text ?? '') }
  set textContent(v: string) { this.children = []; this._text = String(v) }
  get innerHTML(): string { return this.textContent }
  set innerHTML(v: string) { this.children = []; this._text = v ? v : null }
  appendChild(c: FakeNode) { this._text = null; this.children.push(c); return c }
  setAttribute(k: string, v: string) { this.attrs[k] = v; if (k === 'id') this.id = v }
  addEventListener(type: string, fn: (e: any) => void) { (this.listeners[type] ||= []).push(fn) }
  click() { for (const fn of this.listeners.click ?? []) fn({}) }
  findByTag(tag: string): FakeNode[] {
    const out: FakeNode[] = []
    const walk = (n: FakeNode) => { if (n.tagName === tag) out.push(n); n.children.forEach(walk) }
    walk(this)
    return out
  }
}

beforeEach(() => {
  ;(globalThis as any).document = {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (s: string) => { const n = new FakeNode('#text'); n.nodeType = 3; n.textContent = s; return n },
  }
})

function line(lat: number, lon: number, lat2: number, lon2: number, c = 3) {
  return { classCode: c, points: [[lat, lon], [lat2, lon2]] as Array<[number, number]> }
}

/** MapLibre 대역 — 생성자 옵션·fitBounds 호출을 기록한다 */
function fakeMaplibre(win: { center?: [number, number]; fitBounds: any[]; maps: any[] }) {
  class FakeMap {
    opts: any
    handlers: Record<string, Array<(...a: any[]) => void>> = {}
    constructor(o: any) {
      this.opts = o
      win.center = o.center
      win.maps.push(this)
      setTimeout(() => {
        for (const cb of this.handlers.load ?? []) cb()
      }, 0)
    }
    once(ev: string, cb: (...a: any[]) => void) { (this.handlers[ev] ||= []).push(cb) }
    on() {}
    remove() {}
    fitBounds(bounds: any, o: any) { win.fitBounds.push({ bounds, o }) }
  }
  const markers: Array<{ lngLat: [number, number]; map: any; element: any }> = []
  class FakeMarker {
    opts: any
    lngLat: [number, number] | null = null
    element: any = null
    constructor(o: any = {}) { this.opts = o; this.element = o?.element ?? null }
    setLngLat(ll: [number, number]) { this.lngLat = ll; return this }
    addTo(map: any) { markers.push({ lngLat: this.lngLat!, map, element: this.element }); return this }
    getElement() { return this.element }
  }
  return { Map: FakeMap, Marker: FakeMarker, markers }
}

describe('v1.1.2 폰 지도 — center(카메라) · self(내 위치) 분리 + 내 위치 마커 + fitBounds 는 버튼으로만', () => {
  it('MapLibre 시작 — 카메라 중심은 self(fix) · 내 위치 마커 생성 · 자동 fitBounds 없음 · fitRoute() 가 (self, target) 로 fitBounds', async () => {
    const win = { center: undefined as [number, number] | undefined, fitBounds: [] as any[], maps: [] as any[] }
    const ml = fakeMaplibre(win)
    const ctrl = new PhoneMapController({
      loadMaplibre: async () => ml,
      supportsWebGL: () => true,
      styleUrls: ['https://tiles.openfreemap.org/styles/liberty'],
      loadRoadLines: async () => [line(SELF.lat, SELF.lon - 0.002, SELF.lat, SELF.lon + 0.002)],
      renderSketch: () => undefined,
      timeoutMs: 200,
    })
    const mode = await ctrl.start({
      container: {} as any,
      center: SELF, // v1.1.2 — 최초 진입은 내 위치 중심(목적지 화장실이 아님)
      self: SELF,
      target: TARGET,
      facilities: [],
    })
    expect(mode).toBe('maplibre')
    // 카메라 중심 = self
    expect(win.center).toEqual([SELF.lon, SELF.lat])
    // 내 위치 마커 — 시설 마커와 구별되는 단순 점(.tn-self-marker) · self 좌표
    expect(ctrl.selfMarker).not.toBeNull()
    const selfMarkers = ml.markers.filter((m) => m.element && m.element.className === 'tn-self-marker')
    expect(selfMarkers).toHaveLength(1)
    expect(selfMarkers[0].lngLat).toEqual([SELF.lon, SELF.lat])
    // 최초 진입에 자동 fitBounds 금지
    expect(win.fitBounds).toHaveLength(0)

    // 사용자 버튼 `전체 보기` → fitRoute → fitBounds(self, target)
    expect(ctrl.fitRoute()).toBe(true)
    expect(win.fitBounds).toHaveLength(1)
    expect(win.fitBounds[0].bounds).toEqual([[SELF.lon, SELF.lat], [TARGET.lon, TARGET.lat]])
  })

  it('fitRoute — 목적지가 없거나 maplibre 가 아니면 false(아무 것도 하지 않는다)', async () => {
    const win = { center: undefined as [number, number] | undefined, fitBounds: [] as any[], maps: [] as any[] }
    const ctrl = new PhoneMapController({
      loadMaplibre: async () => fakeMaplibre(win),
      supportsWebGL: () => true,
      styleUrls: ['https://tiles.openfreemap.org/styles/liberty'],
      loadRoadLines: async () => [],
      timeoutMs: 200,
    })
    await ctrl.start({ container: {} as any, center: SELF, self: SELF, target: null })
    expect(ctrl.mode).toBe('maplibre')
    expect(ctrl.fitRoute()).toBe(false) // 목적지 없음
    expect(win.fitBounds).toHaveLength(0)

    const fallback = new PhoneMapController({
      supportsWebGL: () => false,
      loadRoadLines: async () => null,
      renderSketch: () => undefined,
    })
    await fallback.start({ container: null, center: SELF, self: SELF, target: TARGET })
    expect(fallback.mode).toBe('dot-sketch')
    expect(fallback.fitRoute()).toBe(false)
  })

  it('fallback roads-sketch — self 는 (144,72) 가운데, target 은 따로 그려진다(내 점이 화장실 자리에 그려지던 버그 수정)', async () => {
    const rendered: any[] = []
    const ctrl = new PhoneMapController({
      loadMaplibre: async () => {
        throw new Error('no webgl')
      },
      loadRoadLines: async () => [line(SELF.lat, SELF.lon - 0.002, SELF.lat, SELF.lon + 0.002)],
      renderSketch: (_mode, model) => rendered.push(model),
    })
    const mode = await ctrl.start({ container: null, center: SELF, self: SELF, target: TARGET })
    expect(mode).toBe('roads-sketch')
    const model = ctrl.lastSketch!
    expect(model.self![0]).toBeCloseTo(144, 1)
    expect(model.self![1]).toBeCloseTo(72, 1)
    expect(model.target).not.toBeNull()
    // target 은 self 와 다른 지점(동쪽 150m → 500m 폭에서 86.4px 오른쪽)
    expect(Math.hypot(model.target![0] - model.self![0], model.target![1] - model.self![1])).toBeGreaterThan(50)
    expect(model.self).not.toEqual(model.target)
  })

  it('fallback dot-sketch — self 와 target 이 분리되고, self 생략 시 center 로 간주(기존 호출 호환)', async () => {
    const ctrl = new PhoneMapController({
      supportsWebGL: () => false,
      loadRoadLines: async () => null,
      renderSketch: () => undefined,
    })
    const mode = await ctrl.start({ container: null, center: SELF, self: SELF, target: TARGET })
    expect(mode).toBe('dot-sketch')
    const dot = ctrl.lastSketch!
    expect(dot.self![0]).toBeCloseTo(144, 1)
    expect(dot.self![1]).toBeCloseTo(72, 1)
    expect(dot.target![0]).toBeGreaterThan(dot.self![0] + 50)

    const legacy = new PhoneMapController({ supportsWebGL: () => false, loadRoadLines: async () => null, renderSketch: () => undefined })
    await legacy.start({ container: null, center: SELF })
    expect(legacy.lastSketch!.self![0]).toBeCloseTo(144, 1)
    expect(legacy.lastSketch!.self![1]).toBeCloseTo(72, 1)
  })
})

// --------------------------------------------------------------------------- CompanionApp 배선
const SEOUL = { latitude: 37.5665, longitude: 126.978 }
const FACILITY: DisplayFacility = {
  id: 'osm:n1', name: '시청 화장실', lat: 37.5665, lon: 126.9792, access: 'public', opening_hours: '24/7',
  timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'],
  source_updated_at: null, location_confidence: 0.85, layer: 'odbl',
} as DisplayFacility

function locProvider(fix: GeoFix): LocationProvider {
  return { kind: 'navigator', async getOnce() { return fix }, async start() { return () => undefined } }
}

describe('v1.1.2 CompanionApp.openMap — self 중심으로 열고 `내 위치와 목적지 보기` 버튼(5개 국어) → fitRoute()', () => {
  let startSpy: any
  let fitSpy: any
  beforeEach(() => {
    startSpy = vi.spyOn(PhoneMapController.prototype, 'start').mockResolvedValue('maplibre')
    fitSpy = vi.spyOn(PhoneMapController.prototype, 'fitRoute').mockReturnValue(true)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('지도 열기 — start 옵션의 center·self 는 fix(내 위치), target 은 선택 시설 · `전체 보기` 클릭 → fitRoute()', async () => {
    const root = new FakeNode('div')
    const loader = {
      loadFacilitiesAround: async () => ({ facilities: [FACILITY], region: 'kr' }),
      loadRoadLinesAround: async () => null,
    } as unknown as ToiletDataLoader
    const app = new CompanionApp({
      root: root as unknown as HTMLElement, loader,
      location: locProvider({ latitude: SEOUL.latitude, longitude: SEOUL.longitude, accuracy: 15 }), langTag: 'ko',
    })
    await app.start()
    root.findByTag('li')[0].click() // 상세
    const mapBtn = root.findByTag('button').find((b) => b.textContent.includes('지도 열기'))!
    expect(mapBtn).toBeTruthy()
    mapBtn.click()
    for (let i = 0; i < 100 && startSpy.mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 5))
    await new Promise((r) => setTimeout(r, 10))

    expect(startSpy).toHaveBeenCalledTimes(1)
    const opts = startSpy.mock.calls[0][0]
    // v1.1.2 — 최초 진입 카메라는 목적지 화장실이 아니라 내 위치(self)
    expect(opts.center).toEqual({ lat: SEOUL.latitude, lon: SEOUL.longitude })
    expect(opts.self).toEqual({ lat: SEOUL.latitude, lon: SEOUL.longitude })
    expect(opts.target).toEqual({ lat: FACILITY.lat, lon: FACILITY.lon })

    // v1.1.3(F-06) — `내 위치와 목적지 보기` 버튼(44px · 지도 안 고정) · 탭하면 fitRoute() (자동 fitBounds 없음)
    const fitLabel = t('ko', 'fitRoute')
    expect(fitLabel).toBe('내 위치와 목적지 보기')
    const fitBtn = root.findByTag('button').find((b) => b.textContent === fitLabel)
    expect(fitBtn).toBeTruthy()
    expect(fitBtn!.className).toBe('tn-fit-route')
    const mapWrap = root.findByTag('div').find((n) => n.className === 'tn-map-wrap')
    expect(mapWrap).toBeTruthy()
    expect(mapWrap!.children.includes(fitBtn!)).toBe(true) // 지도 래퍼 안 → 지도 안에 고정된다
    expect(fitSpy).not.toHaveBeenCalled()
    fitBtn!.click()
    expect(fitSpy).toHaveBeenCalledTimes(1)
  })

  it('`내 위치와 목적지 보기 / Show both` 문구가 5개 국어에 모두 있다(빈 문자열 없음)', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const label = t(lang, 'fitRoute')
      expect(label, lang).toBeTruthy()
      expect(typeof label).toBe('string')
    }
    expect(MESSAGES.ko.fitRoute).toBe('내 위치와 목적지 보기')
    expect(MESSAGES.en.fitRoute).toBe('Show both')
    // v1.1.3(F-06) — 실제 동작(내 위치·목적지 두 점 보기)을 설명하는 문구 — “전체 경로” 오해 문구 금지
    expect(MESSAGES.en.fitRoute).not.toBe('Fit route')
    // 5개 국어 키 집합이 같다(fitRoute 포함)
    const keys = Object.keys(MESSAGES.en).sort()
    for (const lang of SUPPORTED_LANGUAGES) expect(Object.keys(MESSAGES[lang]).sort(), lang).toEqual(keys)
  })
})
