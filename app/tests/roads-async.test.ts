/**
 * v0.5.2 — 도로 약도 비동기 로드 (점 약도 먼저 → 도로 약도 교체 · 회전 재요청 금지 · 요청 세대/취소).
 */
import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { CID, ToiletGlassesPlugin, type GlassesBridgeLike } from '../src/glasses/plugin.ts'

const NOW = new Date('2026-12-27T20:00:00+09:00')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

// 도쿄역 기준 — 시설은 동쪽 약 100m
const B = { latitude: 35.6812, longitude: 139.7671 }
const F1 = fac({ id: 'osm:tokyo1', lat: 35.6812, lon: 139.7683, name: '도쿄역 화장실' })
const LON_PER_M = 0.00001 / 0.91

function roadsNear(lat: number, lon: number): RoadLine[] {
  return [
    { classCode: 3, points: [[lat, lon - 0.0006], [lat, lon + 0.0006]] },
    { classCode: 4, points: [[lat - 0.0004, lon], [lat + 0.0004, lon]] },
  ]
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 'success' },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => undefined
    },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => { locCb = null }
    },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(withAcc(l)) }
}

function makePlugin(fb: ReturnType<typeof fakeBridge>, opts: {
  loadRoadLines?: (lat: number, lon: number, o?: { spanM?: number; signal?: AbortSignal }) => Promise<RoadLine[] | null>
  initialLocation?: any
  flags?: Record<string, boolean>
} = {}) {
  return new ToiletGlassesPlugin({
    bridge: fb.bridge,
    lang: 'ko',
    flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
    now: () => NOW,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    initialLocation: withAcc(opts.initialLocation ?? { ...B, heading: 0, timestamp: NOW.getTime() }),
    loadFacilities: async () => ({ facilities: [F1], region: 'jp' }),
    ...(opts.loadRoadLines ? { loadRoadLines: opts.loadRoadLines } : {}),
  })
}

async function openMove(plugin: ToiletGlassesPlugin) {
  await sleep(5)
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
  await sleep(5)
  await plugin.handleEvent({ sysEvent: { eventType: 0 } })
  expect(plugin.snapshot().view).toBe('move')
}

const textOf = (plugin: ToiletGlassesPlugin, name: string) => plugin.buildSpec().texts.find((x) => x.name === name)?.content ?? ''

describe('v0.5.2 도로 약도 비동기 — 점 약도 먼저 → 도로 약도 교체', () => {
  it('v1.4.0 — 도로선 응답 전(INITIALIZING)에는 dots 빈 프레임 대신 `지도 준비 중…` + 전송 보류, 도착하면 도로 약도 1장 + `약도 · 안내 아님`', async () => {
    const fb = fakeBridge()
    const d = deferred<RoadLine[] | null>()
    let calls = 0
    const plugin = makePlugin(fb, {
      loadRoadLines: async (lat, lon) => {
        calls++
        return d.promise.then((lines) => lines ?? roadsNear(lat, lon))
      },
    })
    await plugin.start()
    await openMove(plugin)
    // 즉시(응답 전) — 준비 상태(INITIALIZING): 점 약도 모델이지만 dots 프레임은 보내지 않는다
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(plugin.snapshot().flowDepthMapState).toBe('INITIALIZING')
    expect(textOf(plugin, 'bodyInfo')).toContain('지도 준비 중…')
    expect(calls).toBe(1)
    expect(fb.calls.image.filter((x: any) => x.containerID === CID.sketch).length).toBe(0)
    // 응답 도착 → 도로 약도로 교체(다음 예약 프레임 F2 1장)
    d.resolve(null)
    await sleep(10)
    expect(plugin.snapshot().sketchMode).toBe('roads')
    expect(plugin.snapshot().flowDepthMapState).toBe('READY')
    expect(textOf(plugin, 'bodyInfo')).toContain('약도 · 안내 아님')
    expect(textOf(plugin, 'bodyInfo')).not.toContain('도로 약도 없음')
    await sleep(20)
    const sketches = fb.calls.image.filter((x: any) => x.containerID === CID.sketch)
    expect(sketches.length).toBe(1)
    expect(calls).toBe(1)
  })

  it('실패(null) → 점 약도 유지(재요청 없음), 같은 중심이면 다시 묻지 않는다', async () => {
    const fb = fakeBridge()
    let calls = 0
    const plugin = makePlugin(fb, {
      loadRoadLines: async () => {
        calls++
        return null
      },
    })
    await plugin.start()
    await openMove(plugin)
    await sleep(10)
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(textOf(plugin, 'bodyInfo')).toContain('도로 약도 없음 · 직선 안내')
    expect(calls).toBe(1)
    // 같은 위치의 작은 이동(<8m)은 다시 그리지도, 다시 묻지도 않는다
    fb.loc({ ...B, longitude: B.longitude + 2 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(calls).toBe(1)
  })
})

describe('v0.5.2 회전 재요청 금지 · 요청 세대·취소', () => {
  it('heading 이 15° 이상 돌아 약도를 다시 그려도 도로선을 다시 요청하지 않는다(캐시 재사용)', async () => {
    const fb = fakeBridge()
    let calls = 0
    const plugin = makePlugin(fb, {
      loadRoadLines: async (lat, lon) => {
        calls++
        return roadsNear(lat, lon)
      },
    })
    await plugin.start()
    await openMove(plugin)
    await sleep(10)
    expect(plugin.snapshot().sketchMode).toBe('roads')
    expect(calls).toBe(1)
    const sketchStart = fb.calls.image.filter((x: any) => x.containerID === CID.sketch).length
    // heading 0 → 30° (v0.8.1 적응 필터 — 15~45° 는 τ=1.2s · Δt clamp 0.25s → α≈0.188, 4번 갱신이면 15° 이상 오른다)
    for (let i = 0; i < 4; i++) {
      fb.loc({ ...B, heading: 30, timestamp: NOW.getTime() })
      await sleep(10)
    }
    const h = plugin.snapshot().heading!
    expect(h).toBeGreaterThanOrEqual(15)
    // 약도는 다시 그려졌지만(이미지 전송 증가) 도로선 요청은 그대로 1회
    expect(fb.calls.image.filter((x: any) => x.containerID === CID.sketch).length).toBeGreaterThan(sketchStart)
    expect(calls).toBe(1)
  })

  it('새 위치 요청이 시작되면 이전 요청을 취소(AbortSignal)하고, 늦게 온 옛 응답은 현재 약도를 덮지 않는다', async () => {
    const fb = fakeBridge()
    const signals: Array<AbortSignal | undefined> = []
    const first = deferred<RoadLine[] | null>()
    let n = 0
    const plugin = makePlugin(fb, {
      // v1.3.0 — 이 테스트는 이동 20m 로 표시 폭이 바뀌어 새 요청이 나가는 v1.2 축척식을 전제한다(롤백 플래그)
      flags: { stableZoomV2: false },
      loadRoadLines: (lat, lon, o) => {
        n++
        signals.push(o?.signal)
        if (n === 1) return first.promise // 첫 요청(A) — 일부러 늦게 응답
        return Promise.resolve(roadsNear(lat, lon))
      },
    })
    await plugin.start()
    await openMove(plugin)
    expect(n).toBe(1)
    expect(signals[0]?.aborted).toBe(false)
    // 20m 이동 → 새 중심 → 새 요청(B) 시작, 이전 요청(A) 신호는 취소된다
    const moved = { ...B, longitude: B.longitude + 20 * LON_PER_M, heading: 0, timestamp: NOW.getTime() }
    fb.loc(moved)
    await sleep(15)
    expect(n).toBe(2)
    expect(signals[0]?.aborted).toBe(true)
    expect(plugin.snapshot().sketchMode).toBe('roads')
    // 이제 첫 요청(A)이 늦게 빈 결과(null → 점 약도)로 도착해도 현재 도로 약도를 덮지 않는다
    first.resolve(null)
    await sleep(10)
    expect(plugin.snapshot().sketchMode).toBe('roads')
    expect(textOf(plugin, 'bodyInfo')).toContain('약도 · 안내 아님')
  })
})
