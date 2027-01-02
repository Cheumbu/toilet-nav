/**
 * v1.3.0 Beta — P0 5종 구조 개선 plugin 통합 테스트.
 *
 *  · P0-5 지속 이탈: OFF_ROUTE 약도 억제 없음 · 긴급 약도 즉시 · 위치 추종 · 20초 뒤 투영 동결 · 빈 프레임 미전송
 *  · P0-1 자동 재탐색 v2: 20m·5초 뒤 5~8초 내 자동 재탐색 · 이동당 3회 영구 강등 없음 · 429 쿼터 중단 · 기존 경로 유지
 *  · P0-3 4단 폴백: 재탐색 실패(경로 유지 2단) · 키 없음(로컬 우회 3단) · 최초 실패(직선 4단 · 직전 도로선 유지)
 *  · P0-4 자동 줌: 400m 상한 · 먼 회전 경계 쉐브론 · 배너 등장에도 span 불변 · 수동 전체 경로 보기 600m+
 *  · P0-5 blankFrame 방지: 마지막 정상 프레임 유지 · 지도 일시 지연 표시 · 진단 카운터
 */
import { describe, expect, it } from 'vitest'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingError, type Coord, type ProviderId, type RouteRequest, type RouteResult, type RoutingProvider } from '../src/core/routing/types.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine, SketchModel } from '../src/core/roads.ts'
import { computeTurnIndicator } from '../src/glasses/sketch.ts'

const NOW0 = new Date('2027-01-02T12:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
const LAT_PER_M = 1 / 110540
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M }
}
/** BASE 기준 동쪽 eastM · 북쪽 northM 위치(lat, lon) */
function offset(eastM: number, northM: number): [number, number] {
  return [BASE.lat + northM * LAT_PER_M, BASE.lon + eastM * LON_PER_M]
}
function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.005]] }]

function fakeBridge() {
  const calls = { image: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer() { return true },
    async textContainerUpgrade() { return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, storage, loc: (l: any) => locCb?.(l) }
}

/** BASE 에서 동쪽으로 turnM 지점에 우회전, totalM 지점 도착 — 요청 origin 에서 시작하는 직선 경로 */
function routeFrom(req: RouteRequest, provider: ProviderId, turnM = 40, totalM = 300): RouteResult {
  const [ox, oy] = req.origin
  const dest = req.destination
  const dEast = (dest[0] - ox) * Math.cos((BASE.lat * Math.PI) / 180) * 111320
  const dNorth = (dest[1] - oy) * 110540
  const len = Math.max(30, Math.hypot(dEast, dNorth))
  const turn = Math.min(turnM, len * 0.5)
  const ux = dEast / len
  const uy = dNorth / len
  const tm = [ox + (ux * turn) / (Math.cos((BASE.lat * Math.PI) / 180) * 111320), oy + (uy * turn) / 110540] as Coord
  const d2 = [ox + (ux * len) / (Math.cos((BASE.lat * Math.PI) / 180) * 111320), oy + (uy * len) / 110540] as Coord
  void totalM
  return {
    provider, distance: len, duration: Math.round(len / 1.3), polyline: [req.origin as Coord, tm, d2],
    steps: [
      { distance: turn, duration: 30, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: req.origin as Coord },
      { distance: len - turn, duration: 180, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: tm },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2, location: d2 },
    ],
    fetchedAt: 1, origin: req.origin as Coord, destination: dest, attribution: 'ORS · OSM 도보경로',
  }
}

interface SetupOpts {
  autoReroute?: boolean
  routeOk?: boolean
  turnM?: number
  flags?: Record<string, boolean>
  key?: boolean
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(300).latitude, east(300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  if (opts.key !== false) await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  if (opts.autoReroute === false) await store.setAutoReroute(false)
  let mode: 'ok' | 'fail' | 'rate' = opts.routeOk === false ? 'fail' : 'ok'
  const calls: RouteRequest[] = []
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => {
      calls.push(req)
      if (mode === 'fail') return Promise.reject(new Error('network down'))
      if (mode === 'rate') return Promise.reject(new RoutingError('rate_limited', 'TMAP 호출 제한', 429))
      return Promise.resolve(routeFrom(req, id, opts.turnM ?? 40))
    },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1, flags: opts.flags,
    routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  return {
    fb, plugin, p, store, manager, calls,
    setMode(m: 'ok' | 'fail' | 'rate') { mode = m },
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    loc(l: any) { fb.loc({ accuracy: 8, ...l }) },
    async toMove(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(15)
    },
    async routeIt(): Promise<any> {
      const r = await plugin.handleEvent({ textEvent: { eventType: CLICK } })
      await sleep(20)
      return r
    },
    /** 1초마다 2.5m 씩 (eastM, northM) 에서 북쪽/동쪽으로 이동하며 fix */
    async walk(eastM: number, northM: number, steps: number, dEast = 0, dNorth = 2.5, heading = 0) {
      let e = eastM
      let n = northM
      for (let i = 0; i < steps; i++) {
        this.advance(1000)
        const [la, lo] = offset(e, n)
        this.loc({ latitude: la, longitude: lo, heading, timestamp: nowMs })
        await sleep(14)
        e += dEast
        n += dNorth
      }
      return { e, n }
    },
  }
}

const textOf = (spec: { texts: Array<{ name: string; content: string }> }, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const sketchImages = (fb: ReturnType<typeof fakeBridge>) => fb.calls.image.filter((d) => d.containerID === CID.sketch)

// =========================================================================== P0-5 · P0-2 지속 이탈
describe('v1.3.0 P0-5 지속 이탈 시 지도 꺼짐 방지 + P0-2 위치 추종(plugin)', () => {
  it('20m·5초 이탈 확정 → OFF_ROUTE 약도 억제 없음 · 긴급 약도 즉시(20,736B · 빈 프레임 아님) · 위치 추종 · 20초 뒤 투영 동결', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    // 경로를 조금 따라간 뒤(동 5m → 7.5m) 북쪽 25m 평행선으로 이탈해 계속 동쪽으로 걸음(2.5m/s)
    await s.walk(0, 0, 2, 2.5, 0, 90)
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    // 첫 이탈 fix (동 5m, 북 25m)
    s.advance(1000)
    {
      const [la, lo] = offset(5, 25)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(15)
    }
    expect(s.plugin.snapshot().routeOffRoute).toBe(false) // 아직 5초 전
    const countBeforeConfirm = sketchImages(s.fb).length
    let e = 5
    const n = 25
    let offAtStep = -1
    for (let i = 0; i < 8; i++) {
      s.advance(1000)
      e += 2.5
      const [la, lo] = offset(e, n)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(15)
      if (s.plugin.snapshot().routeOffRoute && offAtStep < 0) offAtStep = i + 1
    }
    expect(offAtStep).toBeGreaterThan(0)
    expect(offAtStep).toBeLessThanOrEqual(5) // 20m·5초 — 예전 30m·10초보다 빠르다
    const snap = s.plugin.snapshot() as any
    expect(snap.criticalStatus).toBe('OFF_ROUTE')
    // P0-5 — OFF_ROUTE 는 약도 억제 대상이 아니다(예전에는 진입 뒤 5초 억제)
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(false)
    expect(snap.sketchSuppressed).toBe(false)
    // 긴급 약도가 실제로 전송된다(20,736B · 전부 0 인 빈 프레임 아님 · 상단 배너 띠 포함)
    s.advance(1600)
    await s.p.renderPage()
    await sleep(30)
    const imgs = sketchImages(s.fb)
    expect(imgs.length).toBeGreaterThan(countBeforeConfirm)
    const bytes = Array.from(imgs[imgs.length - 1].imageData ?? []) as number[]
    expect(bytes.length).toBe(20_736)
    expect(bytes.some((v) => v !== 0)).toBe(true)
    expect(bytes[0] >> 4).toBe(15) // 4-bit packed — 상단 반전 띠 배너(y=0 밝기 15)
    // 위치 추종 — 이탈이 지속돼도 앵커·내 위치 점이 실측 위치를 따라 움직인다
    const anchor1 = { lat: s.p.sketchAnchor.lat, lon: s.p.sketchAnchor.lon }
    for (let i = 0; i < 12; i++) {
      s.advance(1000)
      e += 2.5
      const [la, lo] = offset(e, n)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(14)
    }
    const anchor2 = { lat: s.p.sketchAnchor.lat, lon: s.p.sketchAnchor.lon }
    const movedAnchor = Math.hypot((anchor2.lon - anchor1.lon) / LON_PER_M, (anchor2.lat - anchor1.lat) / LAT_PER_M)
    expect(movedAnchor).toBeGreaterThan(20) // 앵커가 멈추지 않는다
    const [curLa, curLo] = offset(e, n)
    const anchorGapM = Math.hypot((anchor2.lon - curLo) / LON_PER_M, (anchor2.lat - curLa) / LAT_PER_M)
    expect(anchorGapM).toBeLessThan(15) // 현재 실측 위치 근처
    expect(s.p.sketch.self).not.toBeNull()
    expect(Math.abs(s.p.sketch.self[0] - 144)).toBeLessThan(1)
    // 20초 이상 이탈 — 경로 투영은 동결되지만 위치·약도는 계속 따라간다
    const st = s.p.routeState as any
    expect(st.offRoute).toBe(true)
    expect(st.projectionFrozen).toBe(true)
    const frozenAlong = st.alongM
    const anchorBefore = { lat: s.p.sketchAnchor.lat, lon: s.p.sketchAnchor.lon }
    for (let i = 0; i < 4; i++) {
      s.advance(1000)
      e += 2.5
      const [la, lo] = offset(e, n)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(14)
    }
    const st2 = s.p.routeState as any
    expect(st2.projectionFrozen).toBe(true)
    expect(st2.alongM).toBeCloseTo(frozenAlong, 5) // 투영은 동결
    const anchorAfter = { lat: s.p.sketchAnchor.lat, lon: s.p.sketchAnchor.lon }
    const movedAfterFreeze = Math.hypot((anchorAfter.lon - anchorBefore.lon) / LON_PER_M, (anchorAfter.lat - anchorBefore.lat) / LAT_PER_M)
    expect(movedAfterFreeze).toBeGreaterThan(5) // 실측 위치 추종은 계속
  })

  it('blankFrame 미전송 — 약도 렌더가 예외로 실패하면 마지막 정상 프레임 유지 + 지도 일시 지연 표시 + 진단 카운터', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    await s.routeIt()
    await s.walk(0, 0, 2, 2.5, 0, 90)
    // 마지막 정상 전송 약도 확보
    s.advance(1600)
    await s.p.renderPage()
    await sleep(30)
    const sent = sketchImages(s.fb)
    expect(sent.length).toBeGreaterThan(0)
    const expectedLast = Array.from(s.p.lastValidSketchRaw ?? []) as number[]
    expect(expectedLast.length).toBe(20_736)
    expect(expectedLast.some((v) => v !== 0)).toBe(true)
    // 렌더 중 예외가 나는 모델
    const poison = { mode: 'routes', width: 288, height: 144, spanM: 300, mPerPx: 300 / 288, lines: [], target: null, self: null, headingDeg: null, northDeg: 0 } as unknown as SketchModel
    Object.defineProperty(poison, 'lines', { get() { throw new Error('render-boom') }, enumerable: true, configurable: true })
    const out = s.p.nextSketchRaw(poison, 288, 144, 'WALK', {})
    // 빈 프레임이 아니라 마지막 정상 프레임이 그대로 나온다
    expect(Array.isArray(out)).toBe(true)
    expect(out.length).toBe(20_736)
    expect(out.some((v: number) => v !== 0)).toBe(true)
    expect(Array.from(out)).toEqual(expectedLast)
    const diag = s.plugin.getDiagnostics()
    expect(diag.blankFramePreventedCount).toBeGreaterThanOrEqual(1)
    expect(diag.renderFailureCount).toBeGreaterThanOrEqual(1)
    expect(diag.lastRenderFailReason).toBe('render-boom')
    expect(diag.mapDelayed).toBe(true)
    const snap = s.plugin.snapshot() as any
    expect(snap.mapDelayed).toBe(true)
    // 화면 문구 — `지도 일시 지연 · N초`
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toMatch(/^지도 일시 지연 · \d+초$/)
    // 마지막 정상 프레임이 없는 첫 실패도 빈 프레임 대신 최소 약도를 돌려준다
    s.p.lastValidSketchRaw = null
    const out2 = s.p.nextSketchRaw(poison, 288, 144, 'WALK', {})
    expect(out2.length).toBe(20_736)
    expect(out2.some((v: number) => v !== 0)).toBe(true)
    // 정상 프레임이 다시 오면 지연 표시가 사라진다
    s.p.sketch = null
    const ok = s.p.nextSketchRaw(
      { mode: 'dots', width: 288, height: 144, spanM: 300, mPerPx: 300 / 288, lines: [], target: null, self: null, headingDeg: null, northDeg: 0 },
      288, 144, 'FALLBACK', {},
    )
    expect(ok.some((v: number) => v !== 0)).toBe(true)
    expect(s.p.mapDelayedSince).toBe(0)
  })
})

// =========================================================================== P0-1 자동 재탐색 v2
describe('v1.3.0 P0-1 자동 재탐색 v2(plugin) — 빠른 감지 · 5~8초 내 자동 재탐색 · 3회 영구 강등 없음 · 429 중단', () => {
  it('이탈 조건 충족(20m·5초) 뒤 수 초 안에 자동 재탐색 · 지연 진단 기록', async () => {
    const s = await setup({ autoReroute: true })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    expect(s.calls.length).toBe(1)
    expect(s.plugin.snapshot().autoRerouteActive).toBe(true)
    // 북쪽으로 2.5m/s 이탈 — 20m 를 넘는 시점을 기록
    let crossingAt = -1
    let autoAt = -1
    for (let i = 1; i <= 30; i++) {
      const r = await s.walk(10, 2.5 * i, 1, 0, 0.0001, 0)
      void r
      const offDist = s.plugin.snapshot().routeOffRouteDistanceM ?? 0
      if (crossingAt < 0 && offDist > 20) crossingAt = s.nowMs()
      if (s.plugin.snapshot().autoRerouteCount >= 1) {
        autoAt = s.nowMs()
        break
      }
    }
    expect(crossingAt).toBeGreaterThan(0)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(1)
    await sleep(40) // 자동 재탐색 응답 처리
    expect(s.calls.length).toBe(2)
    expect(autoAt - crossingAt).toBeLessThanOrEqual(8000) // 이탈 조건 충족 뒤 5~8초 이내
    const snap = s.plugin.snapshot() as any
    expect(snap.routeOffRoute).toBe(false) // 새 경로 적용
    expect(snap.autoLimitReached).toBe(false)
    const diag = s.plugin.getDiagnostics()
    expect(diag.rerouteLatencyMs).not.toBeNull()
    expect(diag.rerouteLatencyMs!).toBeLessThanOrEqual(8000)
    expect(diag.rerouteFailReason).toBeNull()
    expect(s.manager.autoReroutesUsed()).toBe(1)
    expect(s.manager.manualReroutesUsed()).toBe(0)
  })

  it('10회 이탈해도 영구 강등 없다 — 4회 연속 자동 재탐색(이동당 3회 상한 폐지) · 상한 배너 없음', async () => {
    const s = await setup({ autoReroute: true })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    let north = 0
    let e = 10
    let cycles = 0
    for (let cycle = 1; cycle <= 4; cycle++) {
      // 60초 창 예산(3회)을 비우기 위해 자동 재탐색 사이에 가짜 시계를 61초 넘긴다
      if (cycle > 1) {
        s.advance(61_000)
        await sleep(10)
      }
      let fired = false
      for (let i = 0; i < 40 && !fired; i++) {
        north += 2.5
        e += 0.3
        s.advance(1000)
        const [la, lo] = offset(e, north)
        s.loc({ latitude: la, longitude: lo, heading: 0, timestamp: s.nowMs() })
        await sleep(8)
        if (s.plugin.snapshot().autoRerouteCount >= cycle) fired = true
      }
      expect(fired, `cycle ${cycle}`).toBe(true)
      await sleep(40) // 응답 처리
      cycles = cycle
      expect(s.plugin.snapshot().routeOffRoute).toBe(false)
      expect(s.plugin.snapshot().autoLimitReached).toBe(false)
    }
    expect(cycles).toBe(4)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(4)
    expect(s.manager.autoReroutesUsed()).toBe(4)
    expect(s.calls.length).toBe(5) // 초기 1 + 자동 4
    expect(s.plugin.snapshot().routeBanner ?? null).toBeNull()
  })

  it('429(rate_limited) → 쿼터 초기화까지 자동 재탐색 중단 · 기존 경로 유지 + 한도 안내', async () => {
    const s = await setup({ autoReroute: true })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    s.setMode('rate') // 이후 모든 요청 429
    let done = false
    let north = 0
    for (let i = 0; i < 40 && !done; i++) {
      north += 2.5
      s.advance(1000)
      const [la, lo] = offset(10, north)
      s.loc({ latitude: la, longitude: lo, heading: 0, timestamp: s.nowMs() })
      await sleep(10)
      if (s.plugin.snapshot().autoRerouteCount >= 1) done = true
    }
    await sleep(40)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(1)
    expect(s.calls.length).toBe(2)
    const snap = s.plugin.snapshot() as any
    const diag = s.plugin.getDiagnostics()
    expect(diag.rerouteFailReason).toBe('rate_limited')
    expect(snap.autoRerouteQuotaResetAt).toBe(new Date('2027-01-03T00:00:00+09:00').getTime())
    // 기존 경로 유지 — 경로 모드·활성·경로 상태 그대로, 한도 안내 한 줄
    expect(snap.routeActive).toBe(true)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('호출 한도 초과')
    // 쿼터 중에는 계속 이탈로 걸어도 자동 호출이 더 나가지 않는다
    for (let i = 0; i < 15; i++) {
      north += 2.5
      s.advance(1000)
      const [la, lo] = offset(10, north)
      s.loc({ latitude: la, longitude: lo, heading: 0, timestamp: s.nowMs() })
      await sleep(8)
    }
    expect(s.calls.length).toBe(2)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(1)
  })
})

// =========================================================================== P0-3 4단 폴백
describe('v1.3.0 P0-3 재탐색 실패 4단 폴백(plugin) — 경로 유지 · 로컬 우회 · 직선 방위', () => {
  it('재탐색 실패(네트워크) → 기존 경로 유지 + `재탐색 실패 · 경로 유지` (2단)', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    await s.routeIt()
    const beforeRoute = s.p.routeResult
    s.setMode('fail')
    s.manager.invalidateCache() // 같은 출발지 캐시 적중을 피해 실제 실패 응답을 받는다
    s.advance(11_000)
    const res = await s.p.requestWalkingRoute('reroute')
    await sleep(20)
    expect(res).toBe('ignored')
    const snap = s.plugin.snapshot() as any
    expect(snap.routeActive).toBe(true)
    expect(snap.moveMode).toBe('route')
    expect(snap.routeStatus).toBe('active')
    expect(snap.routeFallbackStage).toBe(2)
    expect(s.p.routeResult).toBe(beforeRoute) // 기존 경로 보존
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('재탐색 실패 · 경로 유지')
  })

  it('키 없음 이탈 → 3단(로컬 간이 우회 방향) · 복귀 방향 화살표는 로컬 계산(API 0회)', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    await s.routeIt()
    // 이탈 확정까지 북쪽으로 걷는다
    let north = 0
    for (let i = 0; i < 12 && !s.plugin.snapshot().routeOffRoute; i++) {
      north += 2.5
      s.advance(1000)
      const [la, lo] = offset(10, north)
      s.loc({ latitude: la, longitude: lo, heading: 0, timestamp: s.nowMs() })
      await sleep(12)
    }
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    const callsBefore = s.calls.length
    // 키가 사라지면(설정 반영 없이도 routingAvailable=false) 수동 재탐색은 no_key 거절(기존 경로 유지) → 3단
    await s.store.deleteKey('ors')
    await sleep(10)
    const res = await s.p.requestWalkingRoute('reroute')
    await sleep(20)
    expect(res).toBe('ignored')
    const snap = s.plugin.snapshot() as any
    expect(snap.routeActive).toBe(true)
    expect(snap.routeFallbackStage).toBe(3)
    expect(snap.routeBanner).toMatch(/복귀 방향으로 [↑↗→↘↓↙←↖]/)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('키')
    expect(s.calls.length).toBe(callsBefore) // API 호출 0회
  })

  it('최초 탐색 실패 → 4단(직선 방위·거리) · 직전 도로선 유지(점 약도 강등 금지)', async () => {
    const s = await setup({ routeOk: false })
    await s.toMove()
    expect(await s.routeIt()).toBe('route_failed')
    const snap = s.plugin.snapshot() as any
    expect(snap.moveMode).toBe('straight')
    expect(snap.routeFallbackStage).toBe(4)
    expect(snap.sketchMode).toBe('roads') // 캐시 도로선이 있으면 점 약도로 떨어지지 않는다
    expect((s.p.sketch as SketchModel).lines.length).toBeGreaterThan(0)
    expect(s.calls.length).toBe(1)
  })
})

// =========================================================================== P0-4 자동 줌 안정화
describe('v1.3.0 P0-4 자동 줌 안정화(plugin) — 400m 상한 · 먼 회전 경계 쉐브론 · 배너 무영향 · 수동 전체 보기', () => {
  it('먼 회전(300m)은 자동 상한 400m 에서 멈추고 화면 밖 회전은 경계 쉐브론으로 안내', async () => {
    const s = await setup({ autoReroute: false, turnM: 300 })
    await s.toMove()
    await s.routeIt()
    const anchor = s.p.sketchAnchor
    expect(anchor.spanM).toBeLessThanOrEqual(400)
    expect(anchor.spanM).toBe(400)
    const model = s.p.sketch as SketchModel
    expect(model.route?.nextTurn).not.toBeNull()
    const self = model.self as [number, number]
    const nt = model.route!.nextTurn as [number, number]
    // 회전 지점이 화면 세로 범위 밖 — 억지로 넣지 않고 경계 쉐브론
    expect(nt[1] < 0 || nt[1] > 144).toBe(true)
    const ind = computeTurnIndicator(nt, self, 288, 144, false)
    expect(ind.kind).toBe('edge')
    // 상단 방향·거리 숫자는 그대로 유지
    const spec = s.plugin.buildSpec()
    const dirWord = textOf(spec, 'dirWord')
    const dirDist = textOf(spec, 'dirDist')
    expect(dirWord.length).toBeGreaterThan(0)
    expect(dirDist).toMatch(/\d/)
  })

  it('이탈 배너가 떠도 span 은 그대로(배너 top 고정) · 400m 상한 유지', async () => {
    const s = await setup({ autoReroute: false, turnM: 300 })
    await s.toMove()
    await s.routeIt()
    expect(s.p.sketchAnchor.spanM).toBe(400)
    let north = 0
    for (let i = 0; i < 12 && !s.plugin.snapshot().routeOffRoute; i++) {
      north += 2.5
      s.advance(1000)
      const [la, lo] = offset(10, north)
      s.loc({ latitude: la, longitude: lo, heading: 0, timestamp: s.nowMs() })
      await sleep(12)
    }
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(String(s.plugin.snapshot().routeBanner)).toMatch(/경로 이탈/)
    expect(s.p.sketchAnchor.spanM).toBe(400) // 배너 등장만으로 줌이 바뀌지 않는다
    expect((s.p.sketch as SketchModel).banner).toBe(s.plugin.snapshot().routeBanner)
  })

  it('수동 전체 경로 보기만 600m+ — 켜면 즉시 넓어지고 끄면 5초 뒤 자동 상한으로 돌아온다', async () => {
    const s = await setup({ autoReroute: false, turnM: 40 })
    await s.toMove()
    await s.routeIt()
    expect(s.p.sketchAnchor.spanM).toBeLessThanOrEqual(400)
    s.plugin.setRouteOverview(true)
    await sleep(30)
    expect((s.plugin.snapshot() as any).routeOverview).toBe(true)
    expect(s.p.sketchAnchor.spanM).toBeGreaterThanOrEqual(600)
    expect(s.p.sketchAnchor.spanM).toBe(600) // 경로 300m → 최소 600m
    s.plugin.setRouteOverview(false)
    // 5초 유지 — 아직 600m (걸어서 정지(paused)가 아니게 유지)
    s.advance(1000)
    let [la, lo] = offset(5, 0)
    s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.p.sketchAnchor.spanM).toBeGreaterThanOrEqual(600)
    // 5초 경과 → 자동 상한(≤400)으로 복귀
    s.advance(5000)
    ;[la, lo] = offset(30, 0)
    s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.p.sketchAnchor.spanM).toBeLessThanOrEqual(400)
    expect((s.plugin.snapshot() as any).routeOverview).toBe(false)
  })
})
