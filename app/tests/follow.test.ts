import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  ToiletGlassesPlugin,
  headingDeltaDeg,
  type GlassesBridgeLike,
} from '../src/glasses/plugin.ts'
import type { PluginDiag } from '../src/diag.ts'

const NOW = new Date('2026-12-27T07:00:00+09:00')

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

// 부산역 기준 — F1 은 정동쪽 약 100m
const B = { latitude: 35.1152, longitude: 129.0422 }
const F1 = fac({ id: 'osm:n1', lat: 35.1152, lon: 129.0433, name: '부산역 화장실' })
// 이 위도에서 경도 1e-5도 ≈ 0.91m → 1m 당 경도 변화
const LON_PER_M = 0.00001 / 0.91

const loaded = (list: DisplayFacility[]) => async () => ({ facilities: list, region: 'kr' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function fakeBridge(opts: { initialLocation?: any; createResults?: Array<number | 'throw'>; startUpdates?: 'ok' | 'throw' | 'false' } = {}) {
  const calls = {
    create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as number[],
    getAppLocation: 0, startUpdates: 0,
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  let createIdx = 0
  let locResponse: any = opts.initialLocation ?? null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      const res = opts.createResults ? opts.createResults[Math.min(createIdx++, opts.createResults.length - 1)] : 0
      if (res === 'throw') throw new Error('bridge create threw')
      return res
    },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 'success' },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1) }
    },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { calls.getAppLocation++; return locResponse },
    async startAppLocationUpdates() {
      calls.startUpdates++
      if (opts.startUpdates === 'throw') throw new Error('location updates unavailable')
      return opts.startUpdates !== 'false'
    },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => { locCb = null }
    },
  }
  return {
    bridge, calls,
    emit: (ev: any) => listeners.forEach((l) => l(ev)),
    loc: (l: any) => locCb?.(l),
    setLocResponse: (l: any) => { locResponse = l },
  }
}

const heading0 = () => ({ ...B, heading: 0, timestamp: NOW.getTime() })

function makePlugin(fb: ReturnType<typeof fakeBridge>, list: DisplayFacility[], opts: Partial<ConstructorParameters<typeof ToiletGlassesPlugin>[0]> = {}) {
  const diags: PluginDiag[] = []
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: heading0(),
    loadFacilities: loaded(list),
    loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }] as RoadLine[],
    lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    createRetryDelayMs: 1,
    onDiag: (d) => diags.push(d),
    ...opts,
  })
  return { plugin, diags }
}

async function openMove(plugin: ToiletGlassesPlugin) {
  await sleep(5)
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } }) // 상세
  await sleep(5)
  await plugin.handleEvent({ sysEvent: { eventType: 0 } }) // 이동
  expect(plugin.snapshot().view).toBe('move')
}

const topLines = (plugin: ToiletGlassesPlugin) => plugin.buildSpec().texts[0].content.split('\n')

describe('이동 화면 따라오기 (v0.2.1)', () => {
  it('5m 씩 여러 번 오는 GPS 갱신이 누적되어 8m 넘을 때마다 다시 그린다 — 화면은 이동 유지', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    const startUpgrades = fb.calls.upgrade.length
    const startImages = fb.calls.image.length
    const rebuildsAfterMove = fb.calls.rebuild.length

    // 1) +5m — 아직 8m 미만이라 다시 그리지 않는다
    fb.loc({ ...B, longitude: B.longitude + 5 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBe(startUpgrades)
    expect(plugin.snapshot().view).toBe('move')

    // 2) 누적 +10m — 마지막으로 그린 위치 기준이라 8m 를 넘어 다시 그린다
    fb.loc({ ...B, longitude: B.longitude + 10 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBeGreaterThan(startUpgrades)
    const lastUpgrade = fb.calls.upgrade.at(-1) as any
    expect(lastUpgrade.content).toContain('→ 90m · 진행 방향')
    expect(plugin.snapshot().view).toBe('move')
    // 약도도 새 위치로 한 번 갱신된다(동시 전송 없음)
    expect(fb.calls.image.length).toBeGreaterThan(startImages)

    // 3) +15m — 다시 그린 지 5m 뒤라 또 기다린다(누적 기준)
    const afterRedraw = fb.calls.upgrade.length
    fb.loc({ ...B, longitude: B.longitude + 15 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBe(afterRedraw)

    // 4) +20m — 이제 다시 그린다
    fb.loc({ ...B, longitude: B.longitude + 20 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBeGreaterThan(afterRedraw)
    expect((fb.calls.upgrade.at(-1) as any).content).toContain('→ 80m · 진행 방향')

    // 이동 중 목록 화면(rebuild with listObject)으로 튀지 않았다
    const laterRebuilds = (fb.calls.rebuild.slice(rebuildsAfterMove) as any[]).filter((r) => r.listObject?.length > 0)
    expect(laterRebuilds).toHaveLength(0)
    expect(plugin.snapshot().view).toBe('move')
  })

  it('방위가 15° 이상 바뀌면 거리 변화가 없어도 화살표를 다시 그린다 (15° 미만은 그대로)', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    expect(topLines(plugin)[0]).toBe('→ 100m · 진행 방향')

    // 35° 회전 (≥15°) → 상대 방위 90-35=55° → ↗
    fb.loc({ ...B, heading: 35, timestamp: NOW.getTime() })
    await sleep(10)
    expect(topLines(plugin)[0]).toBe('↗ 100m · 진행 방향')
    expect(plugin.snapshot().view).toBe('move')

    // 5° 회전 (15° 미만) → 다시 그리지 않는다
    const upgrades = fb.calls.upgrade.length
    fb.loc({ ...B, heading: 40, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBe(upgrades)

    fb.loc({ ...B, heading: 25, timestamp: NOW.getTime() }) // 기준(35°)에서 10° — 아직 미만
    await sleep(10)
    expect(fb.calls.upgrade.length).toBe(upgrades)

    // 기준(35°)에서 20° → 다시 그린다: 상대 방위 90-15=75° → →
    fb.loc({ ...B, heading: 15, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBeGreaterThan(upgrades)
    expect(topLines(plugin)[0]).toBe('→ 100m · 진행 방향')
    expect(plugin.snapshot().view).toBe('move')
  })

  it('목록 화면에서는 방위 변화만으로는 다시 그리지 않는다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    const before = fb.calls.rebuild.length + fb.calls.upgrade.length
    fb.loc({ ...B, heading: 90, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.rebuild.length + fb.calls.upgrade.length).toBe(before)
    expect(plugin.snapshot().view).toBe('list')
  })

  it('걸어가며 남은 거리가 줄고 20m 안에 들어오면 "도착 · 주변 확인" — 화면은 이동 유지', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    let step = 0
    for (; step < 14; step++) {
      const lon = B.longitude + (step + 1) * 6 * LON_PER_M
      fb.loc({ ...B, longitude: lon, heading: 0, timestamp: NOW.getTime() })
      await sleep(5)
      expect(plugin.snapshot().view).toBe('move')
    }
    // 14걸음 × 6m = 84m → 남은 ~16m
    const remaining = haversineM(B.latitude, B.longitude + 14 * 6 * LON_PER_M, F1.lat, F1.lon)
    expect(remaining).toBeLessThan(20)
    const lines = topLines(plugin)
    expect(lines[1]).toBe('도착 · 주변 확인')
    // 남은 거리는 계속 표시된다
    expect(lines[0]).toMatch(/^→ \d+m · 진행 방향$/)
    expect(plugin.snapshot().view).toBe('move')
    // 선택 시설은 id 로 고정
    expect(plugin.snapshot().selected).toBe('osm:n1')
  })

  it('600m 넘게 이동해 데이터를 다시 받아도 이동 화면을 유지한다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    const before = fb.calls.rebuild.length
    fb.loc({ latitude: B.latitude + 0.0063, longitude: B.longitude, heading: 0, timestamp: NOW.getTime() })
    await sleep(20)
    expect(plugin.snapshot().view).toBe('move')
    const listRebuilds = (fb.calls.rebuild.slice(before) as any[]).filter((r) => r.listObject?.length > 0)
    expect(listRebuilds).toHaveLength(0)
  })

  it('"위치를 찾을 수 없음" 상태에서 첫 위치가 들어오면 자동으로 목록을 불러온다', async () => {
    const fb = fakeBridge({ initialLocation: null })
    const { plugin } = makePlugin(fb, [F1], { initialLocation: null })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(plugin.getDiagnostics().location).toBe('unavailable')
    fb.loc({ ...B, heading: 0, timestamp: NOW.getTime() })
    await sleep(15)
    expect(plugin.snapshot().view).toBe('list')
    expect(plugin.getDiagnostics().location).toBe('ok')
    expect(plugin.getDiagnostics().locationUpdates).toBeGreaterThanOrEqual(1)
  })
})

describe('SDK 페이지 본문 — 이미지 컨테이너는 있을 때만', () => {
  it('텍스트·목록 페이지는 imageObject 키를 보내지 않고, 이동 화면은 보낸다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    expect('imageObject' in (fb.calls.create[0] as any)).toBe(false)
    await openMove(plugin)
    const movePage = fb.calls.rebuild.at(-1) as any
    expect(movePage.imageObject).toHaveLength(1)
  })
})

describe('시작 화면 생성 실패 처리 · 진단 (v0.2.1)', () => {
  it('createStartUpPageContainer 가 1(invalid) 을 반환하면 재시도하고, 진단에 결과 코드·메시지를 남긴다', async () => {
    const fb = fakeBridge({ createResults: [1] })
    const { plugin, diags } = makePlugin(fb, [F1], { createRetryCount: 3 })
    await plugin.start()
    expect(fb.calls.create).toHaveLength(3)
    expect(fb.calls.rebuild).toHaveLength(0)
    expect(plugin.snapshot().created).toBe(false)
    const d = plugin.getDiagnostics()
    expect(d.startup).toBe('fail')
    expect(d.startupResultCode).toBe(1)
    expect(d.startupAttempts).toBe(3)
    expect(d.startupError).toContain('invalid(1)')
    // onDiag 로 실패 상태가 전달됐다
    expect(diags.at(-1)?.startup).toBe('fail')
    expect(diags.at(-1)?.startupResultCode).toBe(1)
  })

  it('두 번째 시도에서 0(success) 이 오면 정상 진행하고 시도 횟수를 남긴다', async () => {
    const fb = fakeBridge({ createResults: [1, 0] })
    const { plugin } = makePlugin(fb, [F1], { createRetryCount: 3 })
    await plugin.start()
    expect(fb.calls.create).toHaveLength(2)
    expect(plugin.snapshot().view).toBe('list')
    const d = plugin.getDiagnostics()
    expect(d.startup).toBe('ok')
    expect(d.startupResultCode).toBe(0)
    expect(d.startupAttempts).toBe(2)
    expect(d.startupContainerTotalNum).toBe(1)
    expect(d.startupError).toBeNull()
  })

  it('createStartUpPageContainer 가 예외를 던지면 그 메시지를 진단에 그대로 남긴다', async () => {
    const fb = fakeBridge({ createResults: ['throw'] })
    const { plugin } = makePlugin(fb, [F1], { createRetryCount: 2 })
    await plugin.start()
    const d = plugin.getDiagnostics()
    expect(d.startup).toBe('fail')
    expect(d.startupError).toBe('bridge create threw')
    expect(fb.calls.create).toHaveLength(2)
  })

  it('진단: 시작 성공·위치·데이터·화면·이벤트가 단계별로 채워진다', async () => {
    const fb = fakeBridge()
    const rich = async () => ({
      facilities: [F1], region: 'kr', layersLoaded: ['odbl', 'public-seoul'], sourcesUsed: ['github-pages'],
      errors: ['public-seoul: timeout'],
    })
    const { plugin } = makePlugin(fb, [F1], { loadFacilities: rich })
    await plugin.start()
    let d = plugin.getDiagnostics()
    expect(d.startup).toBe('ok')
    expect(d.location).toBe('ok')
    expect(d.locationUpdates).toBeGreaterThanOrEqual(1)
    expect(d.locationUpdatesActive).toBe(true)
    expect(d.data).toBe('ok')
    expect(d.dataFacilities).toBe(1)
    expect(d.dataDetail).toContain('시설 1곳')
    expect(d.dataDetail).toContain('지역 kr')
    expect(d.dataDetail).toContain('레이어 odbl+public-seoul')
    expect(d.dataDetail).toContain('소스 github-pages')
    expect(d.dataError).toBe('public-seoul: timeout')
    expect(d.view).toBe('list')
    expect(d.glassesSummary).toBe('1줄')
    expect(d.eventsReceived).toBe(0)

    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    d = plugin.getDiagnostics()
    expect(d.eventsReceived).toBe(1)
    expect(d.lastEvent).toBe('목록 · 탭')
    expect(d.view).toBe('detail')
    await plugin.handleEvent({ sysEvent: { eventType: 3 } })
    d = plugin.getDiagnostics()
    expect(d.eventsReceived).toBe(2)
    expect(d.lastEvent).toBe('시스템 · 더블탭')
  })

  it('진단: 데이터 로드 실패는 원인 문자열을 그대로 남긴다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1], { loadFacilities: async () => { throw new Error('network down') } })
    await plugin.start()
    const d = plugin.getDiagnostics()
    expect(d.data).toBe('error')
    expect(d.dataError).toBe('network down')
    expect(d.view).toBe('message')
  })

  it('진단: 저수준 startAppLocationUpdates 가 던져도 앱은 계속 동작하고 상태를 남긴다', async () => {
    const fb = fakeBridge({ startUpdates: 'throw' })
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    const d = plugin.getDiagnostics()
    expect(d.locationUpdatesActive).toBe(false)
    expect(d.locationError).toBe('location updates unavailable')
    expect(plugin.snapshot().view).toBe('list')
  })
})

describe('handleResume — 포그라운드 복귀 시 위치 스트림 재구독', () => {
  it('startAppLocationUpdates 와 getAppLocation 을 다시 부르고 화면을 유지한다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    const startCalls = fb.calls.startUpdates
    const getCalls = fb.calls.getAppLocation
    await plugin.handleResume()
    expect(fb.calls.startUpdates).toBe(startCalls + 1)
    expect(fb.calls.getAppLocation).toBe(getCalls + 1)
    expect(plugin.snapshot().view).toBe('move')
  })

  it('재구독이 실패해도 예외를 밖으로 던지지 않고 진단에 남긴다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    // 이후 재구독은 실패하도록 바꾼다
    fb.bridge.startAppLocationUpdates = async () => { throw new Error('resume failed') }
    await expect(plugin.handleResume()).resolves.toBeUndefined()
    const d = plugin.getDiagnostics()
    expect(d.locationUpdatesActive).toBe(false)
    expect(d.errors.some((e) => e.includes('resume failed'))).toBe(true)
  })
})

describe('headingDeltaDeg', () => {
  it('최소 각도(0~180) — 0/360 경계를 넘어도 맞다', () => {
    expect(headingDeltaDeg(0, 15)).toBe(15)
    expect(headingDeltaDeg(350, 10)).toBe(20)
    expect(headingDeltaDeg(10, 350)).toBe(20)
    expect(headingDeltaDeg(0, 180)).toBe(180)
    expect(headingDeltaDeg(null, 30)).toBe(0)
    expect(headingDeltaDeg(30, undefined)).toBe(0)
  })
})
