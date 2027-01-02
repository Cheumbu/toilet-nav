/**
 * v0.5.1 — G2 제스처 계약 v1 (Interaction Contract) 검증
 *
 *  · 탭 = 핵심 정방향 행동 1개 / 더블탭 = 한 단계 뒤로(루트만 종료 확인) / 탭 후 길게 = OS 컨텍스트 메뉴(menuObject)
 *  · 단독 롱프레스(9·10) 기록만 / FOREGROUND_EXIT(5)를 종료·초기화로 쓰지 않음 / exitPending 잠금
 *  · 모든 create·rebuild payload에 menuObject 강제 포함 / 힌트 줄 y=252 · h=27 · tc1 통일
 */
import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { en, ja, ko, type MessageKey } from '../src/i18n/index.ts'
import { textWidthPx } from '../src/glasses/metrics.ts'
import {
  EXIT_CONFIRM_MODE,
  GESTURE_CONTRACT_VERSION,
  eventTypeOf,
  gestureKindOf,
  validateMenuItems,
} from '../src/glasses/gesture-contract.ts'
import { contextMenuFor, type ToiletMenuState } from '../src/glasses/gesture-menu.ts'
import { utf8ByteLength } from '../src/glasses/text-guard.ts'
import {
  ToiletGlassesPlugin,
  toPagePayload,
  toSdkPage,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'

const NOW0 = new Date('2026-12-27T16:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 } // 부산역
const CLICK = 0
const SCROLL_TOP = 1
const SCROLL_BOTTOM = 2
const DOUBLE = 3
const FOREGROUND_ENTER = 4
const FOREGROUND_EXIT = 5
const ABNORMAL_EXIT = 6
const SYSTEM_EXIT = 7
const IMU = 8
const LONG_PRESS = 9
const LONG_PRESS_RELEASE = 10

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  const la = lat + northM / 110540
  const lo = lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320)
  return [lo, la]
}
const F1_COORD = offset(BASE.lat, BASE.lon, 80, 40)

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.9,
    layer: 'odbl', ...over,
  } as DisplayFacility
}
const F1 = fac({ id: 'osm:n1', lat: F1_COORD[1], lon: F1_COORD[0] })
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.044]] }]

function syntheticRoute(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const lat = req.origin[1]
  const lon = req.origin[0]
  const p0 = req.origin
  const p1 = offset(lat, lon, 50, 0)
  const p2 = offset(lat, lon, 50, 40)
  const p3 = offset(lat, lon, 80, 40)
  return {
    provider,
    distance: 120,
    duration: 90,
    polyline: [p0, p1, p2, p3],
    steps: [
      { distance: 50, duration: 37, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
      { distance: 40, duration: 30, maneuverType: 'right', instruction: { ko: '40m 후 우회전', en: 'Turn right in 40m', ja: '40m先を右折', 'zh-Hans': 'Turn right in 40m', 'zh-Hant': 'Turn right in 40m' }, geometryIndex: 1, location: p1 },
      { distance: 30, duration: 23, maneuverType: 'left', instruction: { ko: '30m 후 좌회전', en: 'Turn left in 30m', ja: '30m先を左折', 'zh-Hans': 'Turn left in 30m', 'zh-Hant': 'Turn left in 30m' }, geometryIndex: 2, location: p2 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착 · 주변 확인', en: 'Arrived · look around', ja: '到着 · 周りを確認', 'zh-Hans': 'Arrived · look around', 'zh-Hant': 'Arrived · look around' }, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1,
    origin: req.origin,
    destination: req.destination,
    attribution: provider === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
  }
}

function fakeBridge(initialLocation: any = null) {
  const calls = {
    create: [] as any[],
    rebuild: [] as any[],
    upgrade: [] as any[],
    image: [] as any[],
    shutdown: [] as number[],
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 0 },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1) }
    },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { return withAcc(initialLocation) },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => { locCb = null }
    },
  }
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(withAcc(l)) }
}

interface SetupOpts {
  lang?: string
  key?: string | null
  consent?: boolean
  provider?: ProviderId
  facilities?: DisplayFacility[]
  loadFacilities?: (lat: number, lon: number, r?: number) => Promise<{ facilities: DisplayFacility[]; region: string | null }>
  initialLocation?: any
  roads?: RoadLine[] | null
  routeImpl?: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult>
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  const provider = opts.provider ?? 'ors'
  await store.setProvider(provider)
  if (opts.key !== null) await store.setKey(provider, opts.key ?? 'eyTESTKEY1234567890')
  if (opts.consent !== false) await store.setConsent()

  const calls: Array<{ req: RouteRequest; provider: ProviderId }> = []
  const impl = opts.routeImpl ?? (async (req: RouteRequest) => syntheticRoute(req, provider))
  const mk = (id: ProviderId): RoutingProvider => ({
    id,
    attribution: id === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
    fetchRoute: (req, signal, key) => { calls.push({ req, provider: id }); return impl(req, signal, key) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  let loadCalls = 0
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: opts.initialLocation === null ? null : withAcc(opts.initialLocation ?? { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: async (lat, lon, r) => {
      loadCalls++
      if (opts.loadFacilities) return opts.loadFacilities(lat, lon, r)
      return { facilities: opts.facilities ?? [F1], region: 'kr' }
    },
    loadRoadLines: async () => (opts.roads === undefined ? ROADS : opts.roads),
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    routingSettings: store,
    routingManager: manager,
    // v1.4.1 — 이 파일은 제스처 계약 v1(루트 더블탭=종료 확인·옛 힌트)을 고정한다 → v1.4.1 정책 롤백
    flags: { inputReliabilityV3: false },
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, store, manager, calls,
    loadCalls: () => loadCalls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const hintText = (spec: PageSpec): string => {
  const hint = spec.texts.find((x) => x.id === (spec.kind === 'list' ? 4 : spec.kind === 'detail' ? 5 : spec.kind === 'loading' ? 4 : spec.kind === 'message' ? 2 : 8))
  return hint?.content ?? ''
}
const menuOf = (spec: PageSpec) => (spec.menu ?? []).map((m) => `${m.id}:${m.name}`)

async function toDetail(plugin: ToiletGlassesPlugin, index = 0) {
  await sleep(5)
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
  await sleep(5)
}
async function toMove(plugin: ToiletGlassesPlugin, index = 0) {
  await toDetail(plugin, index)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(5)
}
async function tap(plugin: ToiletGlassesPlugin, source: 'text' | 'sys' = 'text') {
  await sleep(5)
  return plugin.handleEvent(source === 'text' ? { textEvent: { eventType: CLICK } } : { sysEvent: { eventType: CLICK } })
}
async function doubleTap(plugin: ToiletGlassesPlugin, source: 'text' | 'sys' = 'text') {
  await sleep(5)
  return plugin.handleEvent(source === 'text' ? { textEvent: { eventType: DOUBLE } } : { sysEvent: { eventType: DOUBLE } })
}
async function menu(plugin: ToiletGlassesPlugin, itemID: number) {
  await sleep(5)
  return plugin.handleEvent({ menuItemClickEvent: { itemID } })
}

function expectValidPayload(spec: PageSpec): void {
  const page = toSdkPage(spec)
  const payload = toPagePayload(page) as any
  expect(payload.menuObject).toBeTruthy()
  expect(payload.menuObject.menuItems.length).toBeGreaterThanOrEqual(1)
  expect(validateMenuItems(payload.menuObject.menuItems.map((m: any) => ({ itemName: m.itemName, itemID: m.itemID })))).toEqual({ ok: true, errors: [] })
  expect(validateEvenHubPageContainer(payload)).toEqual({ valid: true })
}

// ---------------------------------------------------------------------------------------------
describe('제스처 계약 v1 — 순수 규칙·메뉴 선언', () => {
  it('버전·종료 확인 모드는 공식 계약(루트 더블탭 = shutDownPageContainer(1)) 고정', () => {
    expect(GESTURE_CONTRACT_VERSION).toBe('v1')
    expect(EXIT_CONFIRM_MODE).toBe(1)
  })

  it('gestureKindOf — 0 탭, 1·2 스크롤, 3 더블탭, 4·5·6·7 라이프사이클, 9·10 롱프레스(기록만)', () => {
    expect(gestureKindOf(0)).toBe('tap')
    expect(gestureKindOf(1)).toBe('scroll')
    expect(gestureKindOf(2)).toBe('scroll')
    expect(gestureKindOf(3)).toBe('double')
    expect(gestureKindOf(4)).toBe('exit_dialog')
    expect(gestureKindOf(5)).toBe('exit_cancel')
    expect(gestureKindOf(6)).toBe('abnormal_exit')
    expect(gestureKindOf(7)).toBe('exit_confirm')
    expect(gestureKindOf(8)).toBe('imu')
    expect(gestureKindOf(9)).toBe('long_press_start')
    expect(gestureKindOf(10)).toBe('long_press_release')
    expect(gestureKindOf(99)).toBe('other')
  })

  it('eventTypeOf — protobuf 0값 생략은 탭(0), 해석 불가 값은 -1', () => {
    expect(eventTypeOf({})).toBe(0)
    expect(eventTypeOf({ eventType: undefined })).toBe(0)
    expect(eventTypeOf({ eventType: 3 })).toBe(3)
    expect(eventTypeOf({ eventType: 'x' })).toBe(-1)
    expect(eventTypeOf(null)).toBe(0)
  })

  it('validateMenuItems — 1~10개, 0 아닌 유일 itemID, 32 UTF-8바이트 이하', () => {
    expect(validateMenuItems([{ itemName: '새로고침', itemID: 1 }]).ok).toBe(true)
    expect(validateMenuItems([]).ok).toBe(false)
    expect(validateMenuItems([{ itemName: 'x', itemID: 0 }]).ok).toBe(false)
    expect(validateMenuItems([{ itemName: 'a', itemID: 1 }, { itemName: 'b', itemID: 1 }]).ok).toBe(false)
    expect(validateMenuItems([{ itemName: '가'.repeat(11), itemID: 1 }]).ok).toBe(false) // 33B > 32B
    expect(validateMenuItems([{ itemName: '가'.repeat(10), itemID: 1 }]).ok).toBe(true) // 30B
    expect(validateMenuItems(Array.from({ length: 11 }, (_, i) => ({ itemName: `항목${i}`, itemID: i + 1 }))).ok).toBe(false)
  })

  it('화면별 메뉴 슬롯 — 계획 표 그대로(1=뒤로/복귀 → 2~3=보조/전환 → 마지막=새로고침/재시도)', () => {
    const states: Array<[ToiletMenuState, string[]]> = [
      [{ kind: 'loading' }, ['새로고침']],
      [{ kind: 'message', expanded: false }, ['다시 시도', '5km 확장 검색']],
      [{ kind: 'message', expanded: true }, ['다시 시도']],
      [{ kind: 'list', expanded: false }, ['새로고침', '5km 확장 검색']],
      [{ kind: 'list', expanded: true }, ['새로고침']],
      [{ kind: 'detail' }, ['목록으로', '이동 시작', '도보 경로 시작']],
      [{ kind: 'move-straight', hasKey: false }, ['뒤로', '직선 재탐색', '키 설정 안내']],
      [{ kind: 'move-straight', hasKey: true }, ['뒤로', '경로 탐색', '직선 재탐색']],
      [{ kind: 'move-requesting' }, ['요청 취소']],
      [{ kind: 'move-route', arrived: false }, ['뒤로', '경로 재탐색', '직선으로 전환', '위치 새로고침']],
      [{ kind: 'move-route', arrived: true }, ['직선으로 전환']],
      [{ kind: 'move-fallback' }, ['재시도', '직선 유지']],
    ]
    for (const [state, labels] of states) {
      const items = contextMenuFor(state)
      expect(items.map((m) => ko[m.labelKey]), state.kind).toEqual(labels)
      // itemID 는 화면 안 표시 순번 1..N
      expect(items.map((m) => m.id)).toEqual(labels.map((_, i) => i + 1))
      expect(items.length).toBeGreaterThanOrEqual(1)
      expect(items.length).toBeLessThanOrEqual(5)
      // 종료 항목·중복 itemID 금지
      for (const it of items) {
        const label = ko[it.labelKey]
        expect(label).not.toMatch(/종료|닫기|끄기|나가기/)
        expect(label).not.toMatch(/^Close/i)
      }
      for (const lang of ['ko', 'en', 'ja'] as const) {
        const dict: Record<MessageKey, string> = lang === 'ko' ? ko : lang === 'en' ? en : ja
        const payload = items.map((m) => ({ itemName: dict[m.labelKey], itemID: m.id }))
        for (const p of payload) {
          expect(utf8ByteLength(p.itemName), `${lang} ${p.itemName}`).toBeLessThanOrEqual(32)
          expect(p.itemName).not.toContain('\n')
          expect(p.itemName).not.toContain('×')
        }
        expect(validateMenuItems(payload).ok, `${lang} ${state.kind}`).toBe(true)
      }
    }
  })
})

// ---------------------------------------------------------------------------------------------
describe('제스처 계약 v1 — 플러그인 화면 전이(탭·더블탭·롱프레스·메뉴)', () => {
  it('목록(루트) — 탭=상세 열기, 더블탭=종료 확인(1), 메뉴=[1 새로고침, 2 5km 확장 검색]', async () => {
    const s = await setup()
    let spec = s.plugin.buildSpec()
    expect(spec.kind).toBe('list')
    expect(menuOf(spec)).toEqual(['1:새로고침', '2:5km 확장 검색'])
    expect(hintText(spec)).toBe('탭: 열기 · 더블탭: 종료')
    expectValidPayload(spec)
    expect(s.plugin.snapshot().view).toBe('list')

    // 탭(listEvent 인덱스) = 상세 열기
    const opened = await tapList(s.plugin, 0)
    expect(opened).toBe('opened')
    expect(s.plugin.snapshot().view).toBe('detail')
    // 상세 더블탭 = 목록으로
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    // 루트 더블탭 = 종료 확인 대화상자(mode 1)
    expect(await doubleTap(s.plugin)).toBe('exited')
    expect(s.fb.calls.shutdown).toEqual([1])
  })

  it('탭은 뒤로·종료를 하지 않는다 — 상세 탭=이동 시작, 이동(직선·키 없음) 탭=키 설정 안내', async () => {
    const s = await setup({ key: null })
    await toDetail(s.plugin)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(await tap(s.plugin, 'sys')).toBe('moved')
    expect(s.plugin.snapshot().view).toBe('move')
    // 이동 직선·키 없음: 탭 = 키 설정 안내(no_key 폴백 안내) — 상세로 돌아가지 않는다
    const res = await tap(s.plugin)
    expect(res).toBe('route_failed')
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    expect(s.calls).toHaveLength(0) // API 호출 0
    expect(s.fb.calls.shutdown).toEqual([])
    // 더블탭 = 상세로
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('이동(직선·키 있음) 탭 = 길 따라 시작(도보 경로 요청) — 이후 탭은 보기 전환(재탐색은 메뉴에서만)', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 탐색', '3:직선 재탐색'])
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 경로 탐색 · 더블탭: 뒤로')
    expect(await tap(s.plugin)).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 재탐색', '3:직선으로 전환', '4:위치 새로고침'])
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 방향 보기 · 더블탭: 뒤로')

    // v0.9.1 — 30초 쿨다운 + 35m 이동 뒤에도 단일 탭은 보기 전환 고정(도보 API 호출 0)
    const moved = offset(BASE.lat, BASE.lon, 35, 0)
    s.fb.loc({ latitude: moved[1], longitude: moved[0], heading: 90, timestamp: s.nowMs() })
    await sleep(12)
    s.advance(31_000)
    expect(await tap(s.plugin)).toBe('updated')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 지도 보기 · 더블탭: 뒤로')
    expect(await tap(s.plugin)).toBe('updated')
    expect(s.plugin.snapshot().moveViewMode).toBe('map')
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(s.calls).toHaveLength(1)

    // 재탐색은 OS 컨텍스트 메뉴 2번에서만 — 여정당 3회 제한 유지
    expect(await menu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.manager.manualReroutesUsed()).toBe(1)
  })

  it('이동(길 따라) 도착 — 탭 무시, 메뉴는 [직선으로 전환] 하나, 힌트 `도착 · 더블탭: 뒤로`', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await tap(s.plugin)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    // along 105m (동 50 → 북 40 → 동 15) → 도착
    const p = offset(BASE.lat, BASE.lon, 65, 40)
    s.advance(5000)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    // v0.7.0 — 도착 상태 머신: 연속 2 fix 일치에서 arrived 확정
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().routeArrived).toBe(true)
    const spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:직선으로 전환'])
    expect(hintText(spec)).toBe('도착 · 더블탭: 뒤로')
    expectValidPayload(spec)
    const callsBefore = s.calls.length
    expect(await tap(s.plugin)).toBe('ignored') // 도착 후 탭 무시(불필요한 API 호출 없음)
    expect(s.calls).toHaveLength(callsBefore)
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('이동(경로 요청 중) — 탭 무시, 메뉴 [요청 취소], 더블탭은 요청 취소 후 상세로', async () => {
    const rel: { fn: null | ((r: RouteResult) => void) } = { fn: null }
    const s = await setup({
      routeImpl: (req) => new Promise<RouteResult>((resolve) => { rel.fn = () => resolve(syntheticRoute(req)) }),
    })
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(10)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    let spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:요청 취소'])
    expect(hintText(spec)).toBe('경로 요청 중 · 더블탭: 뒤로') // v0.7.0 — 탐색 중 더블탭 뒤로가기 표시
    // 요청 중 탭 = 무시
    expect(await tap(s.plugin)).toBe('ignored')
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')

    // 메뉴 `요청 취소` = 요청만 취소, 이동 화면 유지(직선 상태로 되돌림)
    expect(await menu(s.plugin, 1)).toBe('cancelled')
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 탐색', '3:직선 재탐색'])
    rel.fn?.(syntheticRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    expect(s.plugin.snapshot().moveMode).toBe('straight') // 늦은 응답은 쓰지 않는다
    expect(s.plugin.snapshot().routeStatus).toBe('idle')

    // 두 번째: 요청 중 더블탭 → 요청 취소 후 상세로
    await sleep(5)
    s.advance(31_000) // 쿨다운(30초) 지나 다시 요청
    const p2 = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(10)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    rel.fn?.(syntheticRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p2).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('경로 실패 폴백 — 탭=재시도(키 안내), 메뉴 [1 재시도, 2 직선 유지], 더블탭=상세로', async () => {
    const s = await setup({
      routeImpl: async () => { throw new Error('offline') },
    })
    await toMove(s.plugin)
    expect(await tap(s.plugin)).toBe('route_failed')
    expect(s.plugin.snapshot().routeStatus).toBe('fallback')
    let spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:재시도', '2:직선 유지'])
    expect(hintText(spec)).toBe('탭: 재시도 · 더블탭: 뒤로')
    expectValidPayload(spec)

    // 메뉴 `직선 유지` — 실패 안내를 닫고 직선 방향 안내로 복귀(API 호출 0)
    const callsBefore = s.calls.length
    expect(await menu(s.plugin, 2)).toBe('updated')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().routeFallbackKind).toBeNull()
    expect(s.calls).toHaveLength(callsBefore)
    spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:뒤로', '2:경로 탐색', '3:직선 재탐색'])
    expect(hintText(spec)).toBe('탭: 경로 탐색 · 더블탭: 뒤로')
  })

  it('롱프레스(9·10)·스크롤(1·2)·IMU(8)는 기록만 하고 아무 행동도 하지 않는다', async () => {
    const s = await setup()
    // 목록
    for (const type of [LONG_PRESS, LONG_PRESS_RELEASE, SCROLL_TOP, SCROLL_BOTTOM, IMU]) {
      expect(await s.plugin.handleEvent({ textEvent: { eventType: type } })).toBe('ignored')
    }
    expect(s.plugin.snapshot().view).toBe('list')
    // 상세 — 예전에는 길게 = 목록으로였지만 이제 기록만
    await toDetail(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS } })).toBe('ignored')
    expect(await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS_RELEASE } })).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    // 이동 — 예전에는 길게 = 길 따라/재탐색이었지만 이제 기록만(API 호출 0)
    await tap(s.plugin, 'sys')
    expect(s.plugin.snapshot().view).toBe('move')
    await sleep(5)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS } })).toBe('ignored')
    expect(await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS_RELEASE } })).toBe('ignored')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    // 진단에는 마지막 이벤트로 남는다
    expect(s.plugin.getDiagnostics().lastEvent).toBe('텍스트 · 길게 누르기 해제')
  })
})

async function tapList(plugin: ToiletGlassesPlugin, index: number) {
  await sleep(5)
  return plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
}

// ---------------------------------------------------------------------------------------------
describe('제스처 계약 v1 — 메뉴 항목별 행동', () => {
  it('상세 메뉴 — 1 목록으로 · 2 이동 시작 · 3 도보 경로 시작(키 있으면 호출, 없으면 폰 키 안내 폴백)', async () => {
    // 키 없음
    let s = await setup({ key: null })
    await toDetail(s.plugin)
    let spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:목록으로', '2:이동 시작', '3:도보 경로 시작'])
    expect(hintText(spec)).toBe('탭: 이동 · 더블탭: 뒤로')
    expectValidPayload(spec)
    expect(await menu(s.plugin, 3)).toBe('route_failed') // 키 없으면 폰 키 설정 안내 폴백
    expect(s.calls).toHaveLength(0) // API 호출 0
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    // 폴백 상태의 메뉴는 [재시도, 직선 유지] — 상세로는 더블탭으로
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:재시도', '2:직선 유지'])
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
    // 1 목록으로
    expect(await menu(s.plugin, 1)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')

    // 키 있음 — 3 도보 경로 시작 → 바로 길 따라
    s = await setup()
    await toDetail(s.plugin)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:목록으로', '2:이동 시작', '3:도보 경로 시작'])
    expect(await menu(s.plugin, 3)).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().moveMode).toBe('route')

    // 2 이동 시작 → 직선 이동 화면
    const s2 = await setup()
    await toDetail(s2.plugin)
    expect(await menu(s2.plugin, 2)).toBe('moved')
    expect(s2.plugin.snapshot().view).toBe('move')
    expect(s2.plugin.snapshot().moveMode).toBe('straight')
    expect(s2.calls).toHaveLength(0)
  })

  it('목록 메뉴 — 1 새로고침(같은 반경 재조회) · 2 5km 확장 검색(확장 후 메뉴에서 사라짐)', async () => {
    const s = await setup()
    const before = s.loadCalls()
    expect(await menu(s.plugin, 1)).toBe('updated')
    expect(s.loadCalls()).toBe(before + 1)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().searchRadiusM).toBe(1500)

    expect(await menu(s.plugin, 2)).toBe('expanded')
    expect(s.plugin.snapshot().expanded).toBe(true)
    expect(s.plugin.snapshot().searchRadiusM).toBe(5000)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:새로고침']) // 이미 확장 → 확장 항목 없음
  })

  it('메시지 메뉴 — 1 다시 시도(반경 유지) · 2 5km 확장 검색, 탭은 재시도·확장', async () => {
    const mid = fac({ id: 'osm:mid', lat: 35.1422, lon: 129.0422, name: '3km 화장실' }) // 약 3km 북쪽
    const s = await setup({
      loadFacilities: async (_lat, _lon, radiusM) => {
        const r = radiusM ?? 1500
        return { facilities: r >= 3000 ? [mid] : [], region: 'kr' }
      },
    })
    expect(s.plugin.snapshot().view).toBe('message')
    let spec = s.plugin.buildSpec()
    expect(menuOf(spec)).toEqual(['1:다시 시도', '2:5km 확장 검색'])
    expect(hintText(spec)).toBe('탭: 5km까지 검색 · 더블탭: 종료')
    expectValidPayload(spec)

    // 1 다시 시도 — 반경 유지(1.5km) → 여전히 없음 안내
    expect(await menu(s.plugin, 1)).toBe('retried')
    expect(s.plugin.snapshot().view).toBe('message')
    expect(s.plugin.snapshot().expanded).toBe(false)
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 5km까지 검색 · 더블탭: 종료')

    // 2 5km 확장 검색 → 결과 표시
    expect(await menu(s.plugin, 2)).toBe('expanded')
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().searchRadiusM).toBe(5000)
    expect(s.plugin.snapshot().entries).toBe(1)
  })

  it('이동(직선·키 없음) 메뉴 — 1 뒤로 · 2 직선 재탐색(로컬 재계산, API 0) · 3 키 설정 안내', async () => {
    const s = await setup({ key: null })
    await toMove(s.plugin)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:직선 재탐색', '3:키 설정 안내'])
    expect(hintText(s.plugin.buildSpec())).toBe('탭: 키 안내 · 더블탭: 뒤로')
    expectValidPayload(s.plugin.buildSpec())

    expect(await menu(s.plugin, 2)).toBe('updated')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().moveMode).toBe('straight')

    expect(await menu(s.plugin, 3)).toBe('route_failed')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    // 폴백 상태가 되면 메뉴가 [재시도, 직선 유지]로 바뀐다
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:재시도', '2:직선 유지'])
    // 2 직선 유지 → 직선·키 없음 상태로 복귀
    expect(await menu(s.plugin, 2)).toBe('updated')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:직선 재탐색', '3:키 설정 안내'])
    // 1 뒤로
    expect(await menu(s.plugin, 1)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('이동(직선·키 있음) 메뉴 — 1 뒤로 · 2 길 따라 시작 · 3 직선 재탐색', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 탐색', '3:직선 재탐색'])
    expect(await menu(s.plugin, 3)).toBe('updated')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(await menu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(await menu(s.plugin, 1)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('이동(길 따라·이동/이탈) 메뉴 — 1 뒤로 · 2 경로 재탐색(3회 제한 유지) · 3 직선으로 전환 · 4 위치 새로고침', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await tap(s.plugin)
    expect(s.calls).toHaveLength(1)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 재탐색', '3:직선으로 전환', '4:위치 새로고침'])

    // 2 경로 재탐색 — 위치를 35m 옮기고 쿨다운(30초) 뒤 1회, 여정당 3회 제한 유지
    const moved = offset(BASE.lat, BASE.lon, 35, 0)
    s.fb.loc({ latitude: moved[1], longitude: moved[0], heading: 90, timestamp: s.nowMs() })
    await sleep(12)
    s.advance(31_000)
    expect(await menu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.manager.manualReroutesUsed()).toBe(1)

    // 4 새로고침 — 위치·약도만 갱신, 도보 API 0회
    expect(await menu(s.plugin, 4)).toBe('updated')
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().moveMode).toBe('route')

    // 3 직선으로 전환 — v0.9.2(D-09) 경로 안내를 끝내고 직선 안내로 복귀(도보 API 0회)
    expect(await menu(s.plugin, 3)).toBe('switched')
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeActive).toBe(false)
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
  })

  it('이동(길 따라·도착) 메뉴 [1 직선으로 전환] → 직선 안내 복귀, 도착 상태 초기화', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await tap(s.plugin)
    const p = offset(BASE.lat, BASE.lon, 65, 40)
    s.advance(5000)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    // v0.7.0 — 도착 상태 머신: 연속 2 fix 일치에서 arrived 확정
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().routeArrived).toBe(true)
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:직선으로 전환'])
    expect(await menu(s.plugin, 1)).toBe('switched')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    // v1.0.0(#12) — 도착 근처(30m 이내)면 직선 화면 메뉴에 `도착 확인`이 함께 뜬다
    expect(menuOf(s.plugin.buildSpec())).toEqual(['1:뒤로', '2:경로 탐색', '3:도착 확인', '4:직선 재탐색'])
  })

  it('메뉴 선택은 현재 화면의 itemID 와 다시 대조한다 — 없는 ID·다른 화면 ID 는 무시', async () => {
    const s = await setup()
    expect(await menu(s.plugin, 99)).toBe('ignored')
    await toDetail(s.plugin)
    // 목록 메뉴 2번(5km 확장)은 상세의 2번(이동 시작)으로 해석된다(표시 순번 = itemID)
    expect(await menu(s.plugin, 2)).toBe('moved')
    expect(s.plugin.snapshot().view).toBe('move')
    // 이동(직선·키 있음)에는 1 상세로·2 길 따라 시작·3 직선 재탐색 — 4번 없음
    expect(await menu(s.plugin, 4)).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('move')
  })
})

// ---------------------------------------------------------------------------------------------
describe('제스처 계약 v1 — 종료 대화상자·수명 가드·menuObject 강제 포함·힌트', () => {
  it('루트 더블탭 → 종료 확인(mode 1), exitPending 동안 입력 소비·중복 종료 요청 차단, 5=\"아니오\"로 취소', async () => {
    const s = await setup()
    expect(await doubleTap(s.plugin)).toBe('exited')
    expect(s.fb.calls.shutdown).toEqual([1])
    expect(s.plugin.snapshot().exitPending).toBe(true)

    // 대화상자가 열려 있는 동안: 중복 더블탭·탭·메뉴 모두 소비(추가 종료 요청 0)
    expect(await doubleTap(s.plugin)).toBe('ignored')
    expect(await tap(s.plugin)).toBe('ignored')
    expect(await menu(s.plugin, 1)).toBe('ignored')
    expect(s.fb.calls.shutdown).toEqual([1])
    expect(s.plugin.snapshot().view).toBe('list')

    // 4=대화상자 등장(유지) · 7=종료(앱이 닫힌다) → 상태 변경 없음(멱등)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: FOREGROUND_ENTER } })).toBe('ignored')
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: SYSTEM_EXIT } })).toBe('ignored')
    expect(s.plugin.snapshot().exitPending).toBe(true)

    // 5="아니오" → 잠금 해제, 입력 재개
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: FOREGROUND_EXIT } })).toBe('ignored')
    expect(s.plugin.snapshot().exitPending).toBe(false)
    expect(await tapList(s.plugin, 0)).toBe('opened')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('FOREGROUND_EXIT(5)는 대화상자가 없을 때 종료·초기화로 쓰지 않는다', async () => {
    const s = await setup()
    await toDetail(s.plugin)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: FOREGROUND_EXIT } })).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail') // 초기화·종료 없음
    expect(s.fb.calls.shutdown).toEqual([])
    expect(s.plugin.snapshot().exitPending).toBe(false)
  })

  it('종료 확인 대화상자 동안 이미지 전송을 보류하고, 취소(5)되면 최신 프레임만 다시 보낸다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    // 직선 이동 화면의 다이얼·약도 이미지 2장이 전송됐다
    await sleep(10)
    const sentBefore = s.fb.calls.image.length
    expect(sentBefore).toBeGreaterThanOrEqual(2)

    // 루트가 아니므로 이동 화면 더블탭은 상세로(대화상자 없음)
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.fb.calls.shutdown).toEqual([])
    // 상세 더블탭 → 목록, 목록 더블탭 → 종료 확인
    expect(await doubleTap(s.plugin)).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    expect(await doubleTap(s.plugin)).toBe('exited')
    expect(s.plugin.snapshot().exitPending).toBe(true)

    // 다시 이동 화면으로 와서 위치가 바뀌어도, exitPending 동안에는 이미지가 나가지 않는다
    await s.plugin.handleEvent({ sysEvent: { eventType: FOREGROUND_EXIT } }) // 아니오 → 취소
    expect(s.plugin.snapshot().exitPending).toBe(false)
    await sleep(5)
    await tapList(s.plugin, 0)
    await sleep(5)
    await tap(s.plugin, 'sys')
    await sleep(10)
    const sentAfterMove = s.fb.calls.image.length
    expect(sentAfterMove).toBeGreaterThan(sentBefore)

    // 상세→목록→종료 확인 대화상자 열기
    expect(await doubleTap(s.plugin)).toBe('back') // detail
    expect(await doubleTap(s.plugin)).toBe('back') // list
    expect(await doubleTap(s.plugin)).toBe('exited') // exit dialog
    expect(s.plugin.snapshot().exitPending).toBe(true)
    const whilePending = s.fb.calls.image.length
    // 대화상자 동안 위치 갱신(이동 화면일 때와 같은 이미지 대기열)이 생겨도 전송하지 않는다
    const pending = (s.plugin as any).pendingImages as Map<number, unknown>
    pending.set(999, { id: 999, name: 'dial', key: 'k', raw: () => new Uint8Array(1) })
    await sleep(10)
    expect(s.fb.calls.image.length).toBe(whilePending)
    // 취소 → 보류한 최신 프레임 전송 재개
    await s.plugin.handleEvent({ sysEvent: { eventType: FOREGROUND_EXIT } })
    await sleep(15)
    expect(s.fb.calls.image.length).toBeGreaterThan(whilePending)
  })

  it('모든 create·rebuild payload에 menuObject가 포함되고 SDK 페이지 검증을 통과한다', async () => {
    const s = await setup()
    // 시작(create) — 로딩 화면: 최소 메뉴 1개
    expect(s.fb.calls.create.length).toBe(1)
    const createPayload = s.fb.calls.create[0]
    expect(createPayload.menuObject).toBeTruthy()
    expect(createPayload.menuObject.menuItems.length).toBeGreaterThanOrEqual(1)
    expect(validateMenuItems(createPayload.menuObject.menuItems.map((m: any) => ({ itemName: m.itemName, itemID: m.itemID }))).ok).toBe(true)

    // 화면을 옮기며 모든 rebuild payload 확인
    await toDetail(s.plugin)
    await tap(s.plugin, 'sys')
    await menu(s.plugin, 1) // 상세로
    await menu(s.plugin, 1) // 목록으로
    expect(s.fb.calls.rebuild.length).toBeGreaterThanOrEqual(3)
    for (const payload of s.fb.calls.rebuild) {
      expect(payload.menuObject, 'rebuild payload menuObject').toBeTruthy()
      const items = payload.menuObject.menuItems.map((m: any) => ({ itemName: m.itemName, itemID: m.itemID }))
      expect(items.length).toBeGreaterThanOrEqual(1)
      expect(validateMenuItems(items).ok).toBe(true)
      expect(validateEvenHubPageContainer(payload)).toEqual({ valid: true })
    }
    // rebuild 순서(로딩→목록→상세→이동→상세→목록) — 각 rebuild 의 menuObject 가 그 화면의 메뉴와 같다
    const menus = s.fb.calls.rebuild.map((r: any) => r.menuObject.menuItems.map((m: any) => `${m.itemID}:${m.itemName}`))
    expect(menus[0]).toEqual(['1:새로고침', '2:5km 확장 검색']) // 목록
    expect(menus).toContainEqual(['1:목록으로', '2:이동 시작', '3:도보 경로 시작']) // 상세
    expect(menus).toContainEqual(['1:뒤로', '2:경로 탐색', '3:직선 재탐색']) // 이동(직선·키 있음)
    expect(menus.at(-1)).toEqual(['1:새로고침', '2:5km 확장 검색']) // 다시 목록
  })

  it('화면을 옮기면 이전 화면의 늦은 목록 응답을 버린다 — 목록 새로고침 중 상세로 이동해도 끌려가지 않는다', async () => {
    const rel: { fn: null | ((v: { facilities: DisplayFacility[]; region: string | null }) => void) } = { fn: null }
    let calls = 0
    const s = await setup({
      loadFacilities: () => {
        calls++
        if (calls === 2) {
          return new Promise((resolve) => { rel.fn = (v) => resolve(v) })
        }
        return Promise.resolve({ facilities: [F1], region: 'kr' })
      },
    })
    expect(calls).toBe(1)
    // 목록 메뉴 `새로고침` → 느린 목록 응답 대기 중
    const p = menu(s.plugin, 1)
    await sleep(8)
    expect(calls).toBe(2)
    // 그 사이 상세로 이동
    await tapList(s.plugin, 0)
    expect(s.plugin.snapshot().view).toBe('detail')
    // 늦게 빈 목록이 도착해도 화면을 끌어가지 않는다
    rel.fn?.({ facilities: [], region: 'kr' })
    await p
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().entries).toBe(1)
  })

  it('힌트 줄이 바뀌면(같은 레이아웃이라도) rebuild 로 menuObject·힌트를 갱신한다', async () => {
    const s = await setup({ key: null })
    await toMove(s.plugin)
    const rebuildsBefore = s.fb.calls.rebuild.length
    // 키 없음 → 탭(키 설정 안내) → 폴백 상태: 같은 이동 레이아웃이지만 메뉴·힌트가 바뀐다
    await tap(s.plugin)
    expect(s.fb.calls.rebuild.length).toBeGreaterThan(rebuildsBefore)
    const last = s.fb.calls.rebuild.at(-1)
    const items = last.menuObject.menuItems.map((m: any) => `${m.itemID}:${m.itemName}`)
    expect(items).toEqual(['1:재시도', '2:직선 유지'])
  })

  it('모든 화면(ko/en/ja)의 힌트 줄 — 최하단 1줄 y=252·h=27·tc2(F-17), 한 줄, 572px 이내, × 글리프 없음', async () => {
    const expectedKo: Record<string, string> = {
      loading: '더블탭: 종료',
      list: '탭: 열기 · 더블탭: 종료',
      detail: '탭: 이동 · 더블탭: 뒤로',
      message: '더블탭: 종료', // v0.9.4 — 위치 없음 첫 화면은 `위치 잡는 중…` 대기 카드(힌트는 로딩과 같은 더블탭: 종료)
      straightNoKey: '탭: 키 안내 · 더블탭: 뒤로',
      straightKey: '탭: 경로 탐색 · 더블탭: 뒤로',
      routing: '경로 요청 중 · 더블탭: 뒤로', // v0.7.0 — 탐색 중 더블탭 뒤로가기 표시
      route: '탭: 방향 보기 · 더블탭: 뒤로',
    }
    for (const lang of ['ko', 'en', 'ja'] as const) {
      // 로딩
      const s0 = await setup({ lang })
      const loading = (s0.plugin as any).loadingSpec() as PageSpec
      checkHint(loading, 'loadingHint')
      if (lang === 'ko') expect(textOf(loading, 'loadingHint')).toBe(expectedKo.loading)

      // 목록
      const s = await setup({ lang })
      const list = s.plugin.buildSpec()
      checkHint(list, 'listHint')
      if (lang === 'ko') expect(textOf(list, 'listHint')).toBe(expectedKo.list)

      // 상세
      await toDetail(s.plugin)
      const detail = s.plugin.buildSpec()
      checkHint(detail, 'detailHint')
      if (lang === 'ko') expect(textOf(detail, 'detailHint')).toBe(expectedKo.detail)

      // 이동 직선·키 있음 → 요청 중 → 길 따라
      await tap(s.plugin, 'sys')
      const straight = s.plugin.buildSpec()
      checkHint(straight, 'hintMove')
      if (lang === 'ko') expect(textOf(straight, 'hintMove')).toBe(expectedKo.straightKey)
      const s2 = await setup({ lang, key: null })
      await toMove(s2.plugin)
      const noKey = s2.plugin.buildSpec()
      checkHint(noKey, 'hintMove')
      if (lang === 'ko') expect(textOf(noKey, 'hintMove')).toBe(expectedKo.straightNoKey)

      // 메시지(위치 없음)
      const s3 = await setup({ lang, initialLocation: null, key: null })
      const msg = s3.plugin.buildSpec()
      expect(msg.kind).toBe('message')
      checkHint(msg, 'msgHint')
      if (lang === 'ko') expect(textOf(msg, 'msgHint')).toBe(expectedKo.message)

      // 경로 요청 중 / 길 따라
      const rel: { fn: null | ((r: RouteResult) => void) } = { fn: null }
      const s4 = await setup({
        lang,
        routeImpl: (req) => new Promise<RouteResult>((resolve) => { rel.fn = () => resolve(syntheticRoute(req)) }),
      })
      await toMove(s4.plugin)
      const p = s4.plugin.handleEvent({ textEvent: { eventType: CLICK } })
      await sleep(10)
      const requesting = s4.plugin.buildSpec()
      checkHint(requesting, 'hintMove', 572)
      if (lang === 'ko') expect(textOf(requesting, 'hintMove')).toBe(expectedKo.routing)
      rel.fn?.(syntheticRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
      await p
      const route = s4.plugin.buildSpec()
      checkHint(route, 'hintMove')
      if (lang === 'ko') expect(textOf(route, 'hintMove')).toBe(expectedKo.route)
    }
  })
})

function checkHint(spec: PageSpec, name: string, maxPx = 572): void {
  const hint = spec.texts.find((x) => x.name === name)
  expect(hint, `${spec.kind} ${name}`).toBeTruthy()
  expect(hint!.y, name).toBe(252)
  expect(hint!.h, name).toBe(27)
  expect(hint!.textColor, name).toBe(2)
  expect(hint!.content, name).not.toContain('\n')
  expect(hint!.content.length, name).toBeGreaterThan(0)
  expect(hint!.content, name).not.toContain('×')
  expect(hint!.content, name).not.toMatch(/길게|Long|Hold|長押し/)
  expect(textWidthPx(hint!.content), name).toBeLessThanOrEqual(maxPx)
}
