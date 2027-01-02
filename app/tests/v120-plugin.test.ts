/**
 * v1.2.0 Beta — G2 FlowDepth Adaptive (F2, k=0.40) plugin 통합 테스트.
 *
 *  · 일반 보행(1.3 m/s · 다음 회전 40m) → WALK → F2(완만 원근) 약도
 *  · 다음 회전 ≤30m → PRECISION → E(평면 E-70 + 수직 핀) 약도
 *  · 2.5 m/s 이상 2초 → RUN → 평면 E-70(v1.1.3 원출력) 약도
 *  · 폰 토글 setFlowDepthEnabled(false) → 즉시 FALLBACK → 원출력과 바이트 동일 · 다시 켜면 WALK
 *  · flowDepthAdaptive=false → 항상 ORIGINAL
 */
import { describe, expect, it } from 'vitest'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { packGray4, renderSketchGray4 } from '../src/glasses/sketch.ts'
import { renderFlowDepthFrame } from '../src/glasses/flow-depth.ts'

const NOW0 = new Date('2026-12-31T12:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
const LAT_PER_M = 1 / 110540

function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M }
}
function offset(lat: number, lon: number, eastM: number, northM: number): [number, number] {
  return [lat + northM * LAT_PER_M, lon + eastM * LON_PER_M]
}
function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}

const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.005]] }]
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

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

/** 동쪽 직선 경로 — turnM 지점에 우회전, totalM 지점 도착 */
function routeFor(turnM = 40, totalM = 300): RouteResult {
  return {
    provider: 'ors', distance: totalM, duration: 240,
    polyline: [
      [BASE.lon, BASE.lat] as Coord,
      [BASE.lon + turnM * LON_PER_M, BASE.lat] as Coord,
      [BASE.lon + totalM * LON_PER_M, BASE.lat] as Coord,
    ],
    steps: [
      { distance: turnM, duration: 30, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: [BASE.lon, BASE.lat] as Coord },
      { distance: totalM - turnM, duration: 210, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: [BASE.lon + turnM * LON_PER_M, BASE.lat] as Coord },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2, location: [BASE.lon + totalM * LON_PER_M, BASE.lat] as Coord },
    ],
    fetchedAt: 1, origin: [BASE.lon, BASE.lat] as Coord, destination: { lat: BASE.lat, lon: BASE.lon + totalM * LON_PER_M } as unknown as Coord,
    attribution: 'ORS · OSM 도보경로',
  }
}

async function setup(opts: { flags?: Record<string, boolean>; flowDepthEnabled?: () => boolean } = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(300).latitude, east(300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const route = routeFor()
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (_req: RouteRequest) => Promise.resolve({ ...route, provider: id }),
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1, flags: opts.flags,
    flowDepthEnabled: opts.flowDepthEnabled,
    routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  return {
    fb, plugin, p,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    loc(l: any) { fb.loc({ accuracy: 8, ...l }) },
    async toMove(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(15)
    },
    async routeIt() {
      expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
      await sleep(10)
    },
    /** `speedMps` m/s 로 1초마다 앞으로 — 신뢰 이동 fix */
    async move(seconds: number, fromM: number, speedMps: number) {
      let m = fromM
      for (let i = 0; i < seconds; i++) {
        m += speedMps
        this.advance(1000)
        const pt = east(m)
        this.loc({ latitude: pt.latitude, longitude: pt.longitude, heading: 90, timestamp: nowMs })
        await sleep(25)
      }
      return m
    },
  }
}

describe('v1.2.0 FlowDepth Adaptive plugin 통합', () => {
  it('일반 보행(1.3 m/s · 다음 회전 40m) → WALK/F2 · 20m 안으로 들어오면 PRECISION/E 자동 전환(v1.4.0 진입 기준 20m)', async () => {
    const s = await setup()
    await s.toMove()
    await s.routeIt()
    expect(s.plugin.snapshot().moveMode).toBe('route')
    // 1.3 m/s 로 5초(6.5m) — 다음 회전 ≈33.5m → 일반 보행 WALK → F2
    let along = await s.move(5, 0, 1.3)
    let snap = s.plugin.snapshot() as any
    expect(snap.routeDistanceToNextM).toBeGreaterThan(20)
    expect(snap.flowDepthMode).toBe('WALK')
    expect(snap.flowDepthRenderer).toBe('F2')
    expect(snap.flowDepthEnabled).toBe(true)

    // 14.3m 더 걸어(11초) 다음 회전 ≤20m → PRECISION → E (v1.3.3 의 30m 기준보다 늦게 전환)
    along = await s.move(11, along, 1.3)
    snap = s.plugin.snapshot() as any
    expect(snap.routeDistanceToNextM).toBeLessThanOrEqual(20)
    expect(snap.flowDepthMode).toBe('PRECISION')
    expect(snap.flowDepthRenderer).toBe('E')

    // 실제 전송된 약도 프레임은 모두 20,736 B
    const sketches = s.fb.calls.image.filter((d) => d.containerID === CID.sketch)
    expect(sketches.length).toBeGreaterThan(0)
    for (const sk of sketches) expect(sk.imageData?.length ?? 0).toBe(20736)
  })

  it('달리기(6 m/s · 2초 이상) → RUN → 평면 E-70 원출력과 바이트 동일한 약도', async () => {
    const s = await setup()
    await s.toMove()
    await s.routeIt()
    // 1.3 m/s 로 2초 뒤 6 m/s 로 3초 — RUN 진입(≥2.5 m/s · 2초)
    let along = await s.move(2, 0, 1.3)
    along = await s.move(3, along, 6)
    const snap = s.plugin.snapshot() as any
    expect(snap.flowDepthMode).toBe('RUN')
    expect(snap.flowDepthRenderer).toBe('ORIGINAL')
    // 미리보기 약도 픽셀 = v1.1.3 원출력(평면 E-70)과 바이트 동일
    const im = s.plugin.previewImages().find((i) => i.name === 'sketch')!
    const orig = renderSketchGray4(s.p.sketch, 288, 144)
    expect(Buffer.compare(Buffer.from(packGray4(im.pixels)), Buffer.from(packGray4(orig)))).toBe(0)
  })

  it('폰 토글 setFlowDepthEnabled(false) → 즉시 FALLBACK/ORIGINAL(원출력과 바이트 동일) · 다시 켜면 WALK/F2', async () => {
    const s = await setup()
    await s.toMove()
    await s.routeIt()
    await s.move(3, 0, 1.3)
    expect((s.plugin.snapshot() as any).flowDepthMode).toBe('WALK')

    s.plugin.setFlowDepthEnabled(false)
    let snap = s.plugin.snapshot() as any
    expect(snap.flowDepthMode).toBe('FALLBACK')
    expect(snap.flowDepthRenderer).toBe('ORIGINAL')
    expect(snap.flowDepthEnabled).toBe(false)
    let im = s.plugin.previewImages().find((i) => i.name === 'sketch')!
    const orig = renderSketchGray4(s.p.sketch, 288, 144)
    expect(Buffer.compare(Buffer.from(packGray4(im.pixels)), Buffer.from(packGray4(orig)))).toBe(0)

    s.plugin.setFlowDepthEnabled(true)
    snap = s.plugin.snapshot() as any
    expect(snap.flowDepthMode).toBe('WALK')
    expect(snap.flowDepthRenderer).toBe('F2')
    im = s.plugin.previewImages().find((i) => i.name === 'sketch')!
    const f2 = renderFlowDepthFrame(s.p.sketch, 'WALK', {})
    expect(f2.kind).toBe('F2')
    expect(Buffer.compare(Buffer.from(packGray4(im.pixels)), Buffer.from(f2.packed))).toBe(0)
  })

  it('deps.flowDepthEnabled=false → 처음부터 FALLBACK(원출력) · flowDepthAdaptive=false 도 동일', async () => {
    const a = await setup({ flowDepthEnabled: () => false })
    await a.toMove()
    await a.routeIt()
    await a.move(3, 0, 1.3)
    expect((a.plugin.snapshot() as any).flowDepthMode).toBe('FALLBACK')
    expect((a.plugin.snapshot() as any).flowDepthRenderer).toBe('ORIGINAL')

    const b = await setup({ flags: { flowDepthAdaptive: false } })
    await b.toMove()
    await b.routeIt()
    await b.move(3, 0, 1.3)
    expect((b.plugin.snapshot() as any).flowDepthMode).toBe('FALLBACK')
    expect((b.plugin.snapshot() as any).flowDepthRenderer).toBe('ORIGINAL')
  })
})
