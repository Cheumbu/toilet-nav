/**
 * v0.6.3 — 안정 패치 회귀 테스트 (4인 기능감사 P0 7건 + 핵심 P1·UX).
 *
 *  - P0-2 LN-01: 저장·다운로드 진행 중 언어 변경 버튼 비활성 + 안내 + onLanguageChange 미호출
 *  - P0-3 LN-02: 도보 경로 mode('basic'|'key') 영구 저장 · 기본 모드에서 키 보유해도 외부 호출 0회 ·
 *                'key'→'basic' 전환 시 진행 중 요청 즉시 취소
 *  - P0-4 CA-02: 메모리 강등 시 경고 배너(5개 국어) · 정상 Resilient 면 숨김
 *  - P0-1: 도시 팩 재저장 실패에도 기존 팩 보존
 *  - LP-02: 한국 roads/kr 이 `[]` 여도 핀 폴백 허용
 *  - LP-03: 핀 타일 메모 키에 저장 세대 포함
 *  - LP-04: 부분 저장 진행률/안내 · 실제 타일 수
 *  - UI-01: 개인정보·출처 링크 target=_blank rel=noopener noreferrer (4개 링크)
 *  - UX: 상태 요약 role=status·aria-live · 자동(시스템 언어) · MiB · 저장 용어 통일 · zh 문구 · ✓ alt 텍스트
 *  - LN-04: 연속 언어 저장 직렬화(마지막 선택 우선)
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DataSource } from '../src/config.ts'
import { OFFLINE_ROADS_MAX_BYTES } from '../src/config.ts'
import { RoadSettingsStore, type RoadSettingsStorageLike } from '../src/core/roads-settings.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import {
  LOCAL_PIN_SCHEMA,
  loadLocalPinLines,
  localPinId,
  saveLocalPin,
  type LocalPinProgress,
} from '../src/data/local-pins.ts'
import {
  MemoryOfflineRoadPackStore,
  ResilientOfflineRoadPackStore,
  createOfflineRoadPackStore,
  type OfflineRoadPackStore,
  type RoadsRegionsManifest,
  type StoredRoadPackMeta,
} from '../src/data/roads-regions.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { ToiletGlassesPlugin, toPagePayload, toSdkPage, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import { ROAD_PACKS_TEXT, mountPhoneRoadPacks, type PhoneGeoLocation } from '../src/phone-road-packs.ts'
import { createLangPrefStore } from '../src/ui-lang.ts'
import { createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { FakeIndexedDBFactory, installFakeKeyRange, uninstallFakeKeyRange } from './helpers/fake-indexeddb.ts'
import { syntheticRoadTile } from './helpers/mvt.ts'

// ---- Fake DOM (v0.6.2 테스트와 같은 최소 구현) ------------------------------------------------
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  open = false
  disabled = false
  checked = false
  type = ''
  name = ''
  value = ''
  placeholder = ''
  listeners: Record<string, Array<(e?: unknown) => void>> = {}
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
  addEventListener(type: string, cb: (e?: unknown) => void): void { (this.listeners[type] ||= []).push(cb) }
  click(): void { for (const cb of this.listeners.click ?? []) cb() }
  fire(type: string): void { for (const cb of this.listeners[type] ?? []) cb() }
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this
    for (const c of this.children) { const hit = c.find(pred); if (hit) return hit }
    return null
  }
  byClass(cls: string): FakeEl | null { return this.find((e) => e.className.split(/\s+/).includes(cls)) }
  allByClass(cls: string): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (e: FakeEl): void => { if (e.className.split(/\s+/).includes(cls)) out.push(e); for (const c of e.children) walk(c) }
    walk(this)
    return out
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const root = fileURLToPath(new URL('..', import.meta.url))
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')
const cssText = (indexHtml.match(/<style>([\s\S]*?)<\/style>/) ?? ['', ''])[1]
const TOKYO = { lat: 35.6812, lon: 139.7671 }
const BUSAN = { lat: 35.1152, lon: 129.0422 }
const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]

function snapshot(over: Partial<DiagSnapshot> = {}): DiagSnapshot {
  return {
    version: '0.6.3',
    bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null },
    plugin: {
      ...createPluginDiag(),
      startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 1,
      location: 'ok', locationAccuracyM: 10, locationUpdates: 2, locationUpdatesActive: true,
      data: 'ok', dataFacilities: 4, dataDetail: '시설 4곳', view: 'list', glassesSummary: '4줄', renderCount: 2,
      eventsReceived: 1, lastEvent: '목록 · 탭',
    },
    bootErrors: [], startedAt: 1000, updatedAt: 4000, ...over,
  }
}

function tinyCatalog(): RoadsRegionsManifest {
  return {
    dataset: 'toilet-nav-roads-regions', layer: 'roads', version: '2026.12.27.4', license: 'ODbL-1.0',
    tile_deg: 0.05, bundle_deg: 0.5,
    regions: [{
      id: 'jp-tokyo', cc: 'jp', flag: '🇯🇵', name: { ko: '도쿄', en: 'Tokyo', ja: '東京' },
      center: [35.6812, 139.7671], bb: [35.5, 139.5, 35.9, 140.0], bytes: 300 * 1024, bundles: 2, tiles: 2, lines: 2, points: 4,
      files: [
        { b: 'b251_639', f: 'jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', bytes: 100 * 1024, sha256: 'x', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] },
        { b: 'b251_640', f: 'jp-tokyo/bundles/b251_640.bbbb33334444.json.gz', bytes: 200 * 1024, sha256: 'y', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] },
      ],
    }],
  }
}

function memRoadSettings(): RoadSettingsStore {
  const map = new Map<string, string>()
  const storage: RoadSettingsStorageLike = {
    async setLocalStorage(k, v) { map.set(k, v); return true },
    async getLocalStorage(k) { return map.get(k) ?? '' },
  }
  return new RoadSettingsStore(storage)
}

const origDocument = (globalThis as any).document
beforeEach(() => {
  ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
})
afterEach(() => {
  ;(globalThis as any).document = origDocument
})

// ============================================================================ P0-2 LN-01
describe('v0.6.3 P0-2 LN-01 — 저장·다운로드 진행 중 언어 변경 보류', () => {
  it('진행 중에는 언어 버튼이 비활성 + 안내 1줄, 클릭해도 onLanguageChange 0회. 끝나면 다시 활성', async () => {
    const container = new FakeEl('div')
    const store = new MemoryOfflineRoadPackStore()
    const settings = memRoadSettings()
    await settings.load()
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    let first = true
    const calls: string[] = []
    const view = mountPhoneDiag(container as unknown as HTMLElement, {
      onRetry: () => {},
      lang: 'ko',
      langPref: 'ko',
      onLanguageChange: (p) => calls.push(p),
      roadPacks: {
        loadCatalog: async () => tinyCatalog(),
        fetchFile: async () => {
          if (first) { first = false; await gate }
          return new Uint8Array(1024).fill(1)
        },
        store, settings, lang: 'ko', now: () => 1234,
      },
    })
    await sleep(10)
    const btns = () => container.allByClass('tn-lang-btn')
    const note = container.byClass('tn-lang-busy-note')!
    expect(note.hidden).toBe(true)
    expect(view.isBusy()).toBe(false)

    container.byClass('tn-packs-download')!.click()
    await sleep(5)
    expect(view.isBusy()).toBe(true)
    expect(note.hidden).toBe(false)
    expect(note.textContent).toBe('저장이 진행 중이에요 — 끝나면 언어를 바꿀 수 있어요.')
    for (const b of btns()) expect(b.disabled).toBe(true)

    // 진행 중 클릭은 무시된다(remount → abortPack 으로 인한 소실 방지)
    btns().find((b) => b.dataset.pref === 'zh-Hans')!.click()
    expect(calls).toEqual([])

    release()
    await sleep(20)
    expect(view.isBusy()).toBe(false)
    expect(note.hidden).toBe(true)
    for (const b of btns()) expect(b.disabled).toBe(false)
    btns().find((b) => b.dataset.pref === 'zh-Hans')!.click()
    expect(calls).toEqual(['zh-Hans'])
  })
})

// ============================================================================ P0-3 LN-02
describe('v0.6.3 P0-3 LN-02 — 도보 경로 2단 전환(mode) 영구 저장 · 기본 모드 외부 호출 0회', () => {
  it('RoutingSettingsStore — mode 저장/복원, 기본값은 키 유무(키 있으면 key · 없으면 basic)', async () => {
    const storage = createMemoryRoutingStorage()
    const s = new RoutingSettingsStore(storage, { now: () => new Date('2026-12-28T00:00:00Z') })
    await s.load()
    expect(s.mode).toBe('basic')
    await s.setKey('ors', 'eyTESTKEY12345678')
    expect(s.mode).toBe('key')
    expect(storage.dump()['tn.routing.v1.mode']).toBe('key')
    await s.setMode('basic')
    expect(s.mode).toBe('basic')
    expect(storage.dump()['tn.routing.v1.mode']).toBe('basic')
    expect(storage.dump()['tn.routing.v1.key.ors']).toBe('eyTESTKEY12345678') // 키는 보존

    // 재시작 후에도 basic 유지
    const s2 = new RoutingSettingsStore(storage)
    await s2.load()
    expect(s2.hasKey('ors')).toBe(true)
    expect(s2.mode).toBe('basic')

    // 저장된 모드가 없고 키만 있으면 기존 동작과 호환되게 'key'
    const storage2 = createMemoryRoutingStorage()
    await storage2.setLocalStorage!('tn.routing.v1.key.ors', 'eyOLDKEY12345678')
    const s3 = new RoutingSettingsStore(storage2)
    await s3.load()
    expect(s3.mode).toBe('key')

    // 마지막 키 삭제 → basic 으로
    await s3.deleteKey('ors')
    expect(s3.mode).toBe('basic')
    expect(storage2.dump()['tn.routing.v1.mode']).toBe('basic')
  })

  const BASE = BUSAN
  const NOW0 = new Date('2026-12-28T00:00:00+09:00').getTime()
  const CLICK = 0
  function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
    return [lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320), lat + northM / 110540]
  }
  const F1_COORD = offset(BASE.lat, BASE.lon, 80, 40)
  const F1: DisplayFacility = {
    id: 'osm:n1', name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'], source_updated_at: null, location_confidence: 0.9,
    layer: 'odbl', lat: F1_COORD[1], lon: F1_COORD[0],
  } as DisplayFacility
  const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon], [BASE.lat + 0.0004, BASE.lon + 0.002]] }]

  function syntheticRoute(req: RouteRequest): RouteResult {
    const p0 = req.origin
    const p1 = offset(BASE.lat, BASE.lon, 50, 0)
    const p2 = offset(BASE.lat, BASE.lon, 80, 40)
    return {
      provider: 'ors', distance: 120, duration: 90, polyline: [p0, p1, p2], fetchedAt: 1, origin: req.origin, destination: req.destination,
      attribution: 'ORS · OSM 도보경로',
      steps: [
        { distance: 50, duration: 37, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
        { distance: 70, duration: 53, maneuverType: 'right', instruction: { ko: '40m 후 우회전', en: 'Turn right', ja: '40m先を右折', 'zh-Hans': 'Turn right', 'zh-Hant': 'Turn right' }, geometryIndex: 1, location: p1 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착 · 주변 확인', en: 'Arrived · look around', ja: '到着 · 周りを確認', 'zh-Hans': 'Arrived', 'zh-Hant': 'Arrived' }, geometryIndex: 2, location: p2 },
      ],
    }
  }

  function fakeBridge() {
    const listeners: Array<(e: any) => void> = []
    const bridge: GlassesBridgeLike = {
      async createStartUpPageContainer() { return 0 },
      async rebuildPageContainer() { return true },
      async textContainerUpgrade() { return true },
      async updateImageRawData() { return 0 },
      onEvenHubEvent(cb: (e: any) => void) { listeners.push(cb); return () => undefined },
      async shutDownPageContainer() { return true },
      async getAppLocation() { return { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 } },
      async startAppLocationUpdates() { return true },
      async stopAppLocationUpdates() { return true },
      onAppLocationChanged() { return () => undefined },
    }
    return { bridge }
  }

  async function setupPlugin(opts: { mode?: 'basic' | 'key'; routeImpl?: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult> } = {}) {
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(NOW0) })
    await store.load()
    await store.setProvider('ors')
    await store.setKey('ors', 'eyTESTKEY1234567890')
    await store.setConsent()
    if (opts.mode) await store.setMode(opts.mode)
    const calls: Array<{ req: RouteRequest; signal: AbortSignal }> = []
    const impl = opts.routeImpl ?? (async (req: RouteRequest) => syntheticRoute(req))
    const mk = (id: ProviderId): RoutingProvider => ({
      id, attribution: 'ORS', fetchRoute: (req, signal, key) => { calls.push({ req, signal }); return impl(req, signal, key) },
    })
    const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now: () => new Date(NOW0) })
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 },
      loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
      loadRoadLines: async () => ROADS,
      lang: 'ko', now: () => new Date(NOW0), unlockDelayMs: 1, imageMinIntervalMs: 0,
      routingSettings: store, routingManager: manager,
    })
    await plugin.start()
    await sleep(5)
    // 목록 → 상세 → 이동
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(3)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(3)
    return { plugin, store, calls, manager }
  }

  function expectValidPage(plugin: ToiletGlassesPlugin): void {
    const spec: PageSpec = plugin.buildSpec()
    expect(validateEvenHubPageContainer(toPagePayload(toSdkPage(spec)))).toEqual({ valid: true })
  }

  it('기본 직선 모드 — 키·동의를 보유해도 routingAvailable=false, 탭해도 외부 도보 API 호출 0회', async () => {
    const s = await setupPlugin({ mode: 'basic' })
    expect(s.store.hasKey('ors')).toBe(true)
    expect(s.store.hasConsent()).toBe(true)
    expect(s.plugin.snapshot().routingMode).toBe('basic')
    expect(s.plugin.snapshot().routingAvailable).toBe(false)
    expectValidPage(s.plugin)
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('route_failed')
    expect(s.calls).toHaveLength(0) // 외부 호출 0회
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
  })

  it('key → basic 전환: 진행 중인 ORS 요청을 즉시 취소하고 직선 안내로 되돌린다', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    let first = true
    const s = await setupPlugin({
      mode: 'key',
      routeImpl: async (req) => {
        if (first) { first = false; await gate }
        return syntheticRoute(req)
      },
    })
    expect(s.plugin.snapshot().routingAvailable).toBe(true)
    const pending = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(5)
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')

    // 폰에서 기본 모드로 전환 → 플러그인 반영
    await s.store.setMode('basic')
    await s.plugin.applyRoutingMode()
    expect(s.calls[0].signal.aborted).toBe(true)
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routingAvailable).toBe(false)
    release()
    expect(await pending).toBe('ignored') // 늦은 응답은 버린다
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expectValidPage(s.plugin)
  })

  it('활성 경로 중 basic 전환 → 경로 상태를 비우고 직선 안내로', async () => {
    const s = await setupPlugin({ mode: 'key' })
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('routed')
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    await s.store.setMode('basic')
    await s.plugin.applyRoutingMode()
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    await s.store.setMode('key')
    await s.plugin.applyRoutingMode() // key 모드로 돌아와도 이미 직선 상태 — 추가 호출 없음
    expect(s.calls).toHaveLength(1)
  })
})

// ============================================================================ P0-4 CA-02
describe('v0.6.3 P0-4 CA-02 — 메모리 강등 경고 배너', () => {
  async function mountPacks(store: OfflineRoadPackStore, lang = 'ko') {
    const settings = memRoadSettings()
    await settings.load()
    const container = new FakeEl('div')
    const view = mountPhoneRoadPacks(container as unknown as HTMLElement, {
      lang, loadCatalog: async () => tinyCatalog(), fetchFile: async () => new Uint8Array(10),
      store, settings, now: () => 1,
    })
    await sleep(10)
    return { container, view }
  }

  it('메모리 전용 저장소(Memory·강등된 Resilient)면 5개 국어 경고 배너를 보여 준다', async () => {
    const s = await mountPacks(new MemoryOfflineRoadPackStore())
    const banner = s.container.byClass('tn-storage-warning')!
    expect(banner.hidden).toBe(false)
    expect(banner.getAttribute('role')).toBe('alert')
    expect(banner.textContent).toBe('기기 저장소를 사용할 수 없어요 — 지금 저장한 내용은 앱을 종료하면 사라질 수 있어요.')

    // 강등된 Resilient(열기 실패)
    const factory = new FakeIndexedDBFactory()
    factory.failOpenWith = new Error('SecurityError')
    installFakeKeyRange()
    try {
      const rstore = createOfflineRoadPackStore({ indexedDB: factory as unknown as IDBFactory, dbName: 'v063-degraded' })
      const s2 = await mountPacks(rstore) // 첫 연산이 실패 → 제한 재시도 뒤 강등
      expect(rstore.isDegraded).toBe(true)
      expect(s2.container.byClass('tn-storage-warning')!.hidden).toBe(false)
    } finally {
      uninstallFakeKeyRange()
    }

    // 5개 국어 문구 존재
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      expect(ROAD_PACKS_TEXT[lang].storageWarning.length).toBeGreaterThan(10)
    }
  })

  it('정상 IndexedDB(Resilient 비강등)면 배너를 숨긴다', async () => {
    const factory = new FakeIndexedDBFactory()
    installFakeKeyRange()
    try {
      const rstore = createOfflineRoadPackStore({ indexedDB: factory as unknown as IDBFactory, dbName: 'v063-healthy' })
      expect(rstore.kind).toBe('indexeddb')
      const s = await mountPacks(rstore)
      expect(s.container.byClass('tn-storage-warning')!.hidden).toBe(true)
      rstore.close?.()
    } finally {
      uninstallFakeKeyRange()
    }
  })
})

// ============================================================================ P0-1 도시 팩 재저장 실패
describe('v0.6.3 P0-1 — 도시 팩 재저장 실패에도 기존 팩 보존', () => {
  it('다시 저장이 중간에 실패해도 기존 팩·용량·저장됨 배지가 그대로다', async () => {
    const settings = memRoadSettings()
    await settings.load()
    const store = new MemoryOfflineRoadPackStore()
    let failSecond = false
    let n = 0
    const container = new FakeEl('div')
    mountPhoneRoadPacks(container as unknown as HTMLElement, {
      lang: 'ko',
      loadCatalog: async () => tinyCatalog(),
      fetchFile: async (f: string) => {
        n += 1
        if (failSecond && n === 2) throw new Error('network down')
        const size = tinyCatalog().regions[0].files.find((x) => x.f === f)!.bytes
        return new Uint8Array(size).fill(failSecond ? 2 : 1)
      },
      store, settings, now: () => 100,
    })
    await sleep(10)
    const tokyo = () => container.allByClass('tn-packs-item')[0]
    tokyo().byClass('tn-packs-download')!.click()
    await sleep(15)
    expect(tokyo().dataset.stored).toBe('true')
    expect(await store.bytesUsed()).toBe(300 * 1024)
    const oldFiles = (await store.getMeta('jp-tokyo'))!.files
    const oldFirst = await store.getBundle('jp-tokyo', oldFiles[0])
    expect(oldFirst?.[0]).toBe(1)

    // 다시 저장 → 두 번째 파일에서 실패
    failSecond = true
    n = 0
    tokyo().byClass('tn-packs-redownload')!.click()
    await sleep(20)
    const meta = await store.getMeta('jp-tokyo')
    expect(meta?.bytes).toBe(300 * 1024) // 기존 팩 그대로
    expect((await store.getBundle('jp-tokyo', oldFiles[0]))?.[0]).toBe(1)
    expect(await store.bytesUsed()).toBe(300 * 1024) // 고아 staging 없음
    expect(tokyo().dataset.stored).toBe('true')
    expect(tokyo().byClass('tn-packs-badge')!.hidden).toBe(false)
    expect(tokyo().byClass('tn-packs-progress')!.textContent).toBe('저장 실패 · 다시 시도')
  })

  it('용량 상한 근처에서 갱신(기존 팩 + 새 팩 동시 보관 불가)은 거절되고 기존 팩이 유지된다', async () => {
    const settings = memRoadSettings()
    await settings.load()
    // 기존 300 KiB 팩 + 새 300 KiB 가 동시에 안 들어가는 500 KiB 상한
    const store = new MemoryOfflineRoadPackStore(500 * 1024)
    const container = new FakeEl('div')
    mountPhoneRoadPacks(container as unknown as HTMLElement, {
      lang: 'ko',
      loadCatalog: async () => tinyCatalog(),
      fetchFile: async (f: string) => new Uint8Array(tinyCatalog().regions[0].files.find((x) => x.f === f)!.bytes).fill(1),
      store, settings, now: () => 100,
    })
    await sleep(10)
    const tokyo = () => container.allByClass('tn-packs-item')[0]
    tokyo().byClass('tn-packs-download')!.click()
    await sleep(15)
    expect(tokyo().dataset.stored).toBe('true')
    expect(await store.bytesUsed()).toBe(300 * 1024)
    // 다시 저장: used 300K + new 300K = 600K > 500K → 사전 판정에서 거절
    tokyo().byClass('tn-packs-redownload')!.click()
    await sleep(15)
    expect(container.byClass('tn-packs-status')!.textContent).toBe(ROAD_PACKS_TEXT.ko.noSpace)
    expect(await store.getMeta('jp-tokyo')).not.toBeNull()
    expect(await store.bytesUsed()).toBe(300 * 1024)
    expect(OFFLINE_ROADS_MAX_BYTES).toBe(50 * 1024 * 1024)
  })
})

// ============================================================================ LP-02 · LP-03 · LP-04
describe('v0.6.3 P1 — LP-02 한국 빈 팩 폴백 · LP-03 메모 세대 · LP-04 부분 저장', () => {
  it('LP-02 — 한국 roads/kr 이 빈 배열 [] 여도 저장한 핀(lines)·상위 폴백을 쓴다 (null 계약 유지)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    await saveLocalPin({
      store, lat: BUSAN.lat, lon: BUSAN.lon, now: () => 1000,
      fetchTile: async (tile) => syntheticRoadTile(tile, BUSAN),
    })
    const loader = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: (async () => new Response('nf', { status: 404 })) as unknown as typeof fetch,
      ofmTemplate: 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf', ofmFetchImpl: (async () => new Response('nf', { status: 404 })) as unknown as typeof fetch,
      offlineStore: store,
    })
    // 한국 팩이 [] 를 돌려주면 → 핀 폴백
    ;(loader as unknown as { loadKrRoadLines: () => Promise<RoadLine[] | null> }).loadKrRoadLines = async () => []
    const fromPin = await loader.loadRoadLinesAround(BUSAN.lat, BUSAN.lon, { autoLive: false, spanM: 500 })
    expect(fromPin).not.toBeNull()
    expect(fromPin!.length).toBeGreaterThan(0)
    // 한국 팩이 실제 도로선을 주면 그걸 먼저 쓴다(기존 우선순위 유지)
    const krLines: RoadLine[] = [{ classCode: 2, points: [[BUSAN.lat, BUSAN.lon], [BUSAN.lat + 0.001, BUSAN.lon]] }]
    ;(loader as unknown as { loadKrRoadLines: () => Promise<RoadLine[] | null> }).loadKrRoadLines = async () => krLines
    expect(await loader.loadRoadLinesAround(BUSAN.lat, BUSAN.lon, { autoLive: false, spanM: 500 })).toEqual(krLines)
    // null(매니페스트·예외 실패) 도 같은 폴백 경로
    ;(loader as unknown as { loadKrRoadLines: () => Promise<RoadLine[] | null> }).loadKrRoadLines = async () => null
    const fromPin2 = await loader.loadRoadLinesAround(BUSAN.lat, BUSAN.lon, { autoLive: false, spanM: 500 })
    expect(fromPin2!.length).toBeGreaterThan(0)
  })

  it('LP-03 — 핀 타일 메모 키에 저장 세대(저장 시각·타일 수)가 들어간다', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const keys: string[] = []
    const memo = { get: (k: string) => { keys.push(k); return undefined }, set: () => undefined }
    await saveLocalPin({ store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 1000, fetchTile: async (t) => syntheticRoadTile(t, TOKYO) })
    const l1 = await loadLocalPinLines(store, TOKYO.lat, TOKYO.lon, { spanM: 500, memo })
    expect(l1!.length).toBeGreaterThan(0)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.every((k) => k.includes('@1000|'))).toBe(true)

    keys.length = 0
    await saveLocalPin({ store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 2000, fetchTile: async (t) => syntheticRoadTile(t, TOKYO) })
    const l2 = await loadLocalPinLines(store, TOKYO.lat, TOKYO.lon, { spanM: 500, memo })
    expect(l2!.length).toBeGreaterThan(0)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.every((k) => k.includes('@2000|'))).toBe(true)
    expect(keys.some((k) => k.includes('@1000|'))).toBe(false)
  })

  it('LP-04 — 일부 타일만 저장되면 `n/total` 과 부분 저장 안내를 보여 준다', async () => {
    const settings = memRoadSettings()
    await settings.load()
    const store = new MemoryOfflineRoadPackStore()
    const container = new FakeEl('div')
    const savePin = async (lat: number, lon: number, o?: { onProgress?: (p: LocalPinProgress) => void }): Promise<StoredRoadPackMeta> => {
      const id = localPinId(lat, lon)
      const h = await store.beginReplacement(id, 1)
      const files: string[] = []
      for (let i = 0; i < 5; i++) {
        const key = `z13/${7000 + i}/${3300 + i}.pbf`
        await store.putReplacementBundle(h, key, new Uint8Array(64).fill(1))
        files.push(key)
        o?.onProgress?.({ done: i + 1, total: 9, ok: i + 1 })
      }
      const meta = { id, version: LOCAL_PIN_SCHEMA, bytes: 5 * 64, files, downloadedAt: 1, kind: 'local-pin', center: [lat, lon] as [number, number], zoom: 13, tileCount: 5, expectedTiles: 9 } as StoredRoadPackMeta
      await store.commitReplacement(h, meta)
      return meta
    }
    mountPhoneRoadPacks(container as unknown as HTMLElement, {
      lang: 'ko', loadCatalog: async () => tinyCatalog(), fetchFile: async () => new Uint8Array(1),
      store, settings, now: () => 1,
      getLocation: async (): Promise<PhoneGeoLocation> => ({ lat: TOKYO.lat, lon: TOKYO.lon, accuracy: 10 }),
      savePin,
    })
    await sleep(10)
    container.byClass('tn-pin-save')!.click()
    await sleep(20)
    const st = container.byClass('tn-pin-status')!
    expect(st.textContent).toBe('주변 도로 타일 5/9개를 저장했어요 · 일부 지역은 도로가 없을 수 있어요.')
    expect(st.dataset.kind).toBe('ok')
    expect(ROAD_PACKS_TEXT.ko.pinProgress).toContain('{done} / {total}')
  })

  it('LP-04 — 진행 중 표시의 전체 타일 수는 하드코딩 9 가 아니라 실제 타일 수(localPinTiles)를 쓴다', async () => {
    const settings = memRoadSettings()
    await settings.load()
    const store = new MemoryOfflineRoadPackStore()
    const container = new FakeEl('div')
    let seenTotal = -1
    mountPhoneRoadPacks(container as unknown as HTMLElement, {
      lang: 'ko', loadCatalog: async () => tinyCatalog(), fetchFile: async () => new Uint8Array(1),
      store, settings, now: () => 1,
      getLocation: async () => ({ lat: TOKYO.lat, lon: TOKYO.lon, accuracy: 10 }),
      savePin: async (_lat, _lon, o) => {
        // 첫 진행률 호출 전의 초기 상태를 확인
        const initial = container.byClass('tn-pin-status')!.textContent
        const m = initial.match(/타일 0 \/ (\d+) 저장 중/)
        seenTotal = m ? Number(m[1]) : -1
        o?.onProgress?.({ done: 1, total: seenTotal, ok: 1 })
        throw new Error('stop')
      },
    })
    await sleep(10)
    container.byClass('tn-pin-save')!.click()
    await sleep(15)
    expect(seenTotal).toBe(9)
  })
})

// ============================================================================ UI-01 · UX
describe('v0.6.3 UI-01 · UX — 외부 링크 정책 통일 · 접근성 · 문구', () => {
  it('UI-01 — 피드백 · 정보 링크 4개 모두 target=_blank + rel=noopener noreferrer', () => {
    const rootEl = new FakeEl('div')
    const view = mountPhoneDiag(rootEl as unknown as HTMLElement, { onRetry: () => {}, lang: 'ko' })
    view.update(snapshot())
    const main = rootEl.allByClass('tn-feedback-link')
    const info = rootEl.allByClass('tn-feedback-info-link')
    expect(main).toHaveLength(2)
    expect(info).toHaveLength(2)
    for (const a of [...main, ...info]) {
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  it('UX — 상태 요약 role=status · aria-live=polite · 자동(시스템 언어) · statusSummary aria', () => {
    const rootEl = new FakeEl('div')
    const view = mountPhoneDiag(rootEl as unknown as HTMLElement, { onRetry: () => {}, lang: 'ko' })
    view.update(snapshot())
    const summary = rootEl.byClass('tn-status-summary')!
    expect(summary.getAttribute('role')).toBe('status')
    expect(summary.getAttribute('aria-live')).toBe('polite')
    const auto = rootEl.byClass('tn-langbar')!.allByClass('tn-lang-btn').find((b) => b.dataset.pref === 'auto')!
    expect(auto.textContent).toBe('자동 (시스템 언어)')
    // ✓ 의사요소는 대체 텍스트를 비워 스크린리더 중복 낭독을 막는다
    expect(cssText).toMatch(/\.tn-lang-btn\[aria-pressed="true"\]::after\s*\{\s*content:\s*" ✓"\s*\/\s*"";\s*\}/)
    expect(cssText).toMatch(/\.tn-status-summary::after\s*\{\s*content:\s*"▾"\s*\/\s*"";/)
  })

  it('UX — MiB 단위 정합 · 저장 용어 통일 · zh 문구 · 한국 안내 문구 (5개 국어)', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      const T = ROAD_PACKS_TEXT[lang]
      expect(T.gauge).toContain('MiB')
      expect(T.progress).toContain('MiB')
      expect(T.pinMeta).toContain('MiB')
      expect(T.gauge).not.toContain(' MB')
      expect(T.pinSavedPartial).toContain('{n}')
      expect(T.pinSavedPartial).toContain('{total}')
      expect(T.pinDeleteConfirm.length).toBeGreaterThan(0)
      expect(T.cancel.length).toBeGreaterThan(0)
      expect(T.storageWarning.length).toBeGreaterThan(10)
    }
    expect(ROAD_PACKS_TEXT.ko.download).toBe('저장')
    expect(ROAD_PACKS_TEXT.ko.redownload).toBe('다시 저장')
    expect(ROAD_PACKS_TEXT.ko.failed).toBe('저장 실패 · 다시 시도')
    expect(ROAD_PACKS_TEXT.ko.citiesTitle).toContain('여행지 도시 미리 저장')
    expect(ROAD_PACKS_TEXT.ko.pinKoreaNote).toContain('한국은 기본 도로 팩에 포함돼 있어요')
    expect(ROAD_PACKS_TEXT.ko.pinKoreaNote).toContain('오프라인에서도 기본 약도가 보여요')
    expect(ROAD_PACKS_TEXT.en.download).toBe('Save')
    expect(ROAD_PACKS_TEXT.en.citiesTitle).toContain('Save travel cities ahead')
    expect(ROAD_PACKS_TEXT.ja.download).toBe('保存')
    expect(ROAD_PACKS_TEXT.ja.citiesTitle).toContain('旅行先の都市を先に保存')
    expect(ROAD_PACKS_TEXT['zh-Hans'].pinName).toBe('当前位置周边')
    expect(ROAD_PACKS_TEXT['zh-Hans'].noSpace).toContain('存储空间不足')
    expect(ROAD_PACKS_TEXT['zh-Hans'].citiesTitle).toContain('提前下载旅行城市')
    expect(ROAD_PACKS_TEXT['zh-Hant'].pinName).toBe('目前位置周邊')
    expect(ROAD_PACKS_TEXT['zh-Hant'].noSpace).toContain('儲存空間不足')
    expect(ROAD_PACKS_TEXT['zh-Hant'].citiesTitle).toContain('提前下載旅行城市')
    // 새 클래스가 CSS 에 정의돼 있다
    for (const cls of ['tn-storage-warning', 'tn-pin-confirm', 'tn-pin-confirm-text', 'tn-pin-confirm-actions', 'tn-pin-cancel', 'tn-lang-busy-note']) {
      expect(cssText, cls).toContain(`.${cls}`)
    }
  })
})

// ============================================================================ LN-04
describe('v0.6.3 LN-04 — 연속 언어 저장 직렬화(마지막 선택 우선)', () => {
  it('빠른 연속 저장이 겹치지 않고 마지막 선택이 남는다', async () => {
    const saved: string[] = []
    let active = 0
    let maxActive = 0
    const map = new Map<string, string>()
    const bridge = {
      async getLocalStorage(k: string) { return map.get(k) ?? '' },
      async setLocalStorage(k: string, v: string) {
        active += 1
        maxActive = Math.max(maxActive, active)
        await sleep(v === 'ko' ? 20 : 5)
        saved.push(v)
        map.set(k, v)
        active -= 1
        return true
      },
    }
    const store = createLangPrefStore({ bridge })
    await Promise.all([store.save('ko'), store.save('ja'), store.save('zh-Hans')])
    expect(maxActive).toBe(1)
    expect(saved[saved.length - 1]).toBe('zh-Hans')
    expect(saved.filter((v) => v === 'ja')).toHaveLength(0) // 중간 선택은 합쳐진다
    expect(await store.load()).toBe('zh-Hans')
  })
})
