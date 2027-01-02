/**
 * v1.1.2 Beta — E-70 Camera Anchor Hybrid plugin 통합 테스트.
 *
 *  · 경로 첫 프레임은 항상 가운데(0.5, self=(144,72)) — 걷는 중에 열어도
 *  · 신뢰 이동(2초·3m·0.6 m/s) 뒤 기존 예약 전송 기회에만 0.6 → 0.7 로 한 단계씩 (전송 없이 단계가 넘어가지 않는다)
 *  · 실제 전송이 실패(보류)하면 단계를 넘기지 않는다
 *  · 다음 회전 진행·재탐색(reroute)에도 앵커(0.7) 유지
 *  · 롤백 플래그 routeCameraAnchorV1=false → v1.1.1 중간 중심·2.2d 축척·단계 없음
 */
import { describe, expect, it } from 'vitest'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'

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
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], getAppLocation: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  let sketchFail = false
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) {
      if (sketchFail && d?.containerID === CID.sketch) throw new Error('ble busy')
      calls.image.push(d)
      return 0
    },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation(o?: unknown) { calls.getAppLocation.push(o ?? {}); return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return {
    bridge, calls, storage,
    loc: (l: any) => locCb?.(l),
    setSketchFail: (v: boolean) => { sketchFail = v },
  }
}

/** 동쪽 300m 직선 경로 · 150m 지점에 우회전 지침(다음 회전) · 300m 지점 도착 */
function routeFor(): RouteResult {
  return {
    provider: 'ors', distance: 300, duration: 240,
    polyline: [
      [BASE.lon, BASE.lat] as Coord,
      [BASE.lon + 150 * LON_PER_M, BASE.lat] as Coord,
      [BASE.lon + 300 * LON_PER_M, BASE.lat] as Coord,
    ],
    steps: [
      { distance: 150, duration: 120, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: [BASE.lon, BASE.lat] as Coord },
      { distance: 150, duration: 120, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: offset(BASE.lat, BASE.lon, 150, 0) as Coord },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2, location: offset(BASE.lat, BASE.lon, 300, 0) as Coord },
    ],
    fetchedAt: 1, origin: [BASE.lon, BASE.lat] as Coord, destination: { lat: BASE.lat, lon: BASE.lon + 300 * LON_PER_M } as unknown as Coord,
    attribution: 'ORS · OSM 도보경로',
  }
}

async function setup(opts: { flags?: Record<string, boolean> } = {}) {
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
    /** 1.3 m/s 로 1초마다 1.3m 전진 — 신뢰 이동 fix */
    async walk(seconds: number, fromM: number, stages?: number[]) {
      for (let i = 1; i <= seconds; i++) {
        const m = fromM + 1.3 * i
        this.advance(1000)
        const pt = east(m)
        this.loc({ latitude: pt.latitude, longitude: pt.longitude, heading: 90, timestamp: nowMs })
        await sleep(25)
        if (stages) stages.push(plugin.snapshot().cameraAnchorStage as number)
      }
      return fromM + 1.3 * seconds
    },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

describe('v1.1.2 E-70 plugin — 첫 프레임 가운데 → 신뢰 이동 뒤 전송 기회에만 0.6 → 0.7', () => {
  it('경로 첫 프레임은 가운데(0.5, self=(144,72)) · 1.3 m/s 로 걸으면 단계가 0.6 → 0.7 로 한 번에 한 칸씩 오른다', async () => {
    const s = await setup()
    await s.toMove()
    await s.routeIt()
    expect(s.plugin.snapshot().moveMode).toBe('route')
    const snap0 = s.plugin.snapshot()
    expect(snap0.cameraAnchorStage).toBe(0)
    expect(snap0.cameraAnchorRatio).toBe(0.5)
    // 첫 프레임 — self 가 정확히 가운데 (144, 72)
    expect(s.p.sketch.self[0]).toBeCloseTo(144, 1)
    expect(s.p.sketch.self[1]).toBeCloseTo(72, 1)

    const stages: number[] = []
    await s.walk(15, 0, stages)
    // 목표(0.7)에 도달
    expect(stages[stages.length - 1]).toBe(2)
    expect(s.plugin.snapshot().cameraAnchorRatio).toBe(0.7)
    // 한 번에 한 단계씩만 오른다(14.4px/프레임 — 0 → 2 로 건너뛰지 않음)
    for (let i = 1; i < stages.length; i++) expect(stages[i] - stages[i - 1]).toBeLessThanOrEqual(1)
    expect(stages).toContain(1)
    // 0.7 전방 앵커 — self = (144, 100.8)
    expect(s.p.sketch.self[0]).toBeCloseTo(144, 1)
    expect(s.p.sketch.self[1]).toBeCloseTo(100.8, 1)
    // 첫 프레임을 포함해 모든 프레임은 전송 성공 뒤에만 다음 단계가 됐다 — 전송 기록 수 ≥ 단계 전환 수
    expect(s.fb.calls.image.filter((d) => d.containerID === CID.sketch).length).toBeGreaterThanOrEqual(3)
  })

  it('실제로 전송되지 않은(실패·보류) 프레임은 단계를 넘기지 않는다', async () => {
    // v1.3.2 — 이 테스트는 v1.1.2 시점(3m 재기준 · 3,000ms 간격) 전송 타이밍을 고정한다(롤백 플래그)
    const s = await setup({ flags: { sketchStabilityV2: false } })
    await s.toMove()
    await s.routeIt()
    // 5초 이동 — t=5s 에 전방 목표(신뢰 이동 2초·3m·0.6 m/s)가 되지만 아직 전송 전
    await s.walk(5, 0)
    const snapBefore = s.plugin.snapshot()
    expect(snapBefore.cameraAnchorTargetRatio).toBe(0.7)
    // 전방 목표(0.7)는 됐지만 아직 전송 전 → 단계는 0
    const before = s.plugin.snapshot().cameraAnchorStage as number
    expect(before).toBe(0)
    // 이번 fix 의 약도 전송을 실패시킨다 → 전송 성공이 아니므로 단계가 오르지 않는다
    s.fb.setSketchFail(true)
    s.advance(1000)
    const pt = east(5 * 1.3 + 1.3)
    s.loc({ latitude: pt.latitude, longitude: pt.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(25)
    expect(s.plugin.snapshot().cameraAnchorStage as number).toBe(before) // 실패한 프레임은 단계를 넘기지 않는다
    expect(s.p.routeCameraAnchor.stage).toBe(0)
    // 실패가 끝나고 다음 fix 에서 실제로 전송되면 딱 한 단계만 오른다
    s.fb.setSketchFail(false)
    s.advance(1000)
    const pt2 = east(6 * 1.3 + 1.3)
    s.loc({ latitude: pt2.latitude, longitude: pt2.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(25)
    expect(s.plugin.snapshot().cameraAnchorStage as number).toBe(before + 1)
  })

  it('다음 회전 진행·재탐색에도 앵커(0.7)를 유지한다', async () => {
    const s = await setup()
    await s.toMove()
    await s.routeIt()
    let stages: number[] = []
    await s.walk(15, 0, stages)
    expect(s.plugin.snapshot().cameraAnchorStage).toBe(2)
    const nextIdxBefore = (s.p.routeState as any).nextStepIndex
    expect(nextIdxBefore).toBe(1)

    // 재탐색 — 앵커 유지(가운데로 튀지 않는다)
    expect(await s.plugin.requestWalkingRoute('reroute')).toBe('routed')
    await sleep(10)
    expect(s.plugin.snapshot().cameraAnchorStage).toBe(2)
    expect(s.plugin.snapshot().cameraAnchorRatio).toBe(0.7)
    expect(s.p.sketch.self[1]).toBeCloseTo(100.8, 1)

    // 다음 회전(150m)을 지나 nextStepIndex 가 바뀌어도 앵커 유지 — 9 m/s(이상치 12 m/s 미만)로 빠르게 전진
    let along = 15 * 1.3
    for (let i = 0; i < 20 && (s.p.routeState as any).nextStepIndex === 1; i++) {
      along += 9
      s.advance(1000)
      const pt = east(along)
      s.loc({ latitude: pt.latitude, longitude: pt.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
    }
    expect((s.p.routeState as any).nextStepIndex).not.toBe(1)
    expect(s.plugin.snapshot().cameraAnchorStage).toBe(2)
    expect(s.p.sketch.self[1]).toBeCloseTo(100.8, 1)
    expect(s.plugin.snapshot().cameraAnchorRatio).toBe(0.7)
  })
})

describe('v1.1.2 E-70 plugin — 롤백 플래그 routeCameraAnchorV1=false 는 v1.1.1 동작', () => {
  it('중간 중심(144,72 아님) · 2.2d 축척 · 단계 없음(cameraAnchorStage null)', async () => {
    const s = await setup({ flags: { routeCameraAnchorV1: false, stableZoomV2: false } })
    await s.toMove()
    await s.routeIt()
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().cameraAnchorStage).toBeNull()
    expect(s.plugin.snapshot().cameraAnchorRatio).toBeNull()
    // v1.1.1 중간 중심: viewCenter 가 다음 회전(150m)과 self 의 중간(75m) → self 는 중심에서 61.6px 떨어져 있다
    const self = s.p.sketch.self as [number, number]
    const off = Math.hypot(self[0] - 144, self[1] - 72)
    expect(off).toBeGreaterThan(50)
    expect(s.p.sketch.spanM).toBe(350) // routeSketchSpanForDistance(150) = 350 (2.2d)
    expect((s.p.sketchAnchor as any).cameraStage ?? 0).toBe(0)
    // 이동해도 단계 기계는 돌지 않는다
    const stages: number[] = []
    await s.walk(10, 0, stages)
    expect(stages.every((v) => v === null)).toBe(true)
    expect(s.p.routeCameraAnchor.stage).toBe(0)
    // v1.1.1 렌더·키 형태 유지(카메라 단계 토큰 없음)
    expect(String(s.plugin.snapshot().sketchAnchorKey)).not.toMatch(/\|c[12]/)
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).not.toMatch(/camera/i)
  })
})
