import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  CID,
  ToiletGlassesPlugin,
  headingDeltaDeg,
  headingDisplayChanged,
  type GlassesBridgeLike,
  type PageSpec,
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
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

interface BridgeOpts {
  initialLocation?: any
  createResults?: Array<number | 'throw'>
  startUpdates?: 'ok' | 'throw' | 'false'
  imageDelayMs?: number
}

function fakeBridge(opts: BridgeOpts = {}) {
  const calls = {
    create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as number[],
    getAppLocation: 0, startUpdates: 0,
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  let createIdx = 0
  let locResponse: any = opts.initialLocation ?? null
  let inFlight = 0
  let maxInFlight = 0
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      const res = opts.createResults ? opts.createResults[Math.min(createIdx++, opts.createResults.length - 1)] : 0
      if (res === 'throw') throw new Error('bridge create threw')
      return res
    },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (opts.imageDelayMs) await sleep(opts.imageDelayMs)
      calls.image.push(d)
      inFlight--
      return 'success'
    },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1) }
    },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { calls.getAppLocation++; return withAcc(locResponse) },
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
    loc: (l: any) => locCb?.(withAcc(l)),
    setLocResponse: (l: any) => { locResponse = withAcc(l) },
    maxInFlight: () => maxInFlight,
  }
}

const heading0 = () => withAcc({ ...B, heading: 0, timestamp: NOW.getTime() })

function makePlugin(fb: ReturnType<typeof fakeBridge>, list: DisplayFacility[], opts: Partial<ConstructorParameters<typeof ToiletGlassesPlugin>[0]> = {}) {
  const diags: PluginDiag[] = []
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc(opts.initialLocation ?? heading0()),
    loadFacilities: loaded(list),
    loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }] as RoadLine[],
    lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    createRetryDelayMs: 1,
    imageMinIntervalMs: 0,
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
  await sleep(10)
}

const textOf = (plugin: ToiletGlassesPlugin, name: string) => plugin.buildSpec().texts.find((x) => x.name === name)?.content ?? ''
const dialTextOf = (plugin: ToiletGlassesPlugin): string => {
  const spec: PageSpec = plugin.buildSpec()
  return spec.texts.find((x) => x.name === 'dirWord')?.content ?? ''
}

describe('이동 화면 따라오기 (v0.2.1 → v0.3.0)', () => {
  it('v1.0.0(#1) — 2m 단위로 거리·다이얼을 바로 갱신하고, 약도는 3m·셀 기준으로 갱신한다 — 화면은 이동 유지, 텍스트만/이미지 분리 갱신', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    const startUpgrades = fb.calls.upgrade.length
    const startDial = fb.calls.image.filter((x) => x.containerID === CID.dial).length
    const startSketch = fb.calls.image.filter((x) => x.containerID === CID.sketch).length
    const rebuildsAfterMove = fb.calls.rebuild.length
    const dialCount = () => fb.calls.image.filter((x) => x.containerID === CID.dial).length
    const sketchCount = () => fb.calls.image.filter((x) => x.containerID === CID.sketch).length

    // v0.7.0 — 적응형 EMA(good accuracy 8m → α 0.72, 2m 표시 단계)라 추정 이동이 추세를 따라가고,
    // 약도는 Slow 정책(10m · 15° · 5s) 통과 시에만 다시 만든다. 거리·다이얼은 같은 스냅샷 표시값을 공유한다.
    // 1) +5m — 표시 거리 100m→96m: 텍스트(진행 막대 19/20)·다이얼(96m)이 바로 갱신된다
    fb.loc({ ...B, longitude: B.longitude + 5 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(10)
    expect(fb.calls.upgrade.length).toBeGreaterThan(startUpgrades)
    expect(plugin.snapshot().view).toBe('move')
    expect(textOf(plugin, 'bodyInfo')).toMatch(/도착까지 █{19}▁{1}/)
    expect((plugin as any).dialModel.distanceText).toBe('96m')
    expect(dialCount()).toBe(startDial + 1)
    // v1.0.0(#1 adaptiveSketch) — 3m 기준을 넘었지만 EMA 추정 위치가 아직 같은 1e-4 셀(≈9m)이라 약도는 그대로
    expect(sketchCount()).toBe(startSketch)

    // 2) 누적 +10m — 92m: 진행 막대 18/20, 다이얼 92m. 3m 기준 + 새 셀 → 약도 1장 갱신
    fb.loc({ ...B, longitude: B.longitude + 10 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(15)
    expect(textOf(plugin, 'bodyInfo')).toMatch(/도착까지 █{18}▁{2}/)
    expect((plugin as any).dialModel.distanceText).toBe('92m')
    expect(dialCount()).toBe(startDial + 2)
    expect(sketchCount()).toBe(startSketch + 1)
    // 이동 중에는 전체 rebuild 가 일어나지 않는다
    expect(fb.calls.rebuild.length).toBe(rebuildsAfterMove)

    // 3) +15m — 88m: EMA 추정 위치가 아직 같은 셀(≈13m)이라 약도는 그대로
    fb.loc({ ...B, longitude: B.longitude + 15 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(15)
    expect((plugin as any).dialModel.distanceText).toBe('86m') // v0.7.1 — good α 0.72(구 unknown 0.65)로 2m 이른 수렴
    expect(dialCount()).toBe(startDial + 3)
    expect(sketchCount()).toBe(startSketch + 1)

    // 4) +20m — 82m(16/20칸): 추정 위치가 다음 셀로 넘어가 약도가 한 번 더 갱신된다
    fb.loc({ ...B, longitude: B.longitude + 20 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(15)
    expect(textOf(plugin, 'bodyInfo')).toMatch(/도착까지 █{16}▁{4}/)
    expect((plugin as any).dialModel.distanceText).toBe('82m')
    expect(dialCount()).toBe(startDial + 4)
    expect(sketchCount()).toBe(startSketch + 2)

    // 이동 중 목록 화면(rebuild with listObject)으로 튀지 않았다
    const laterRebuilds = (fb.calls.rebuild.slice(rebuildsAfterMove) as any[]).filter((r) => r.listObject?.length > 0)
    expect(laterRebuilds).toHaveLength(0)
    expect(plugin.snapshot().view).toBe('move')
  })

  it('heading 평활(EMA α=0.3) 뒤 15° 이상 바뀌면 화살표·약도를 다시 그리고, 15° 미만은 그대로 둔다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    await openMove(plugin)
    // heading 0(북) 기준 동쪽 목표(90°) → 16방향 인덱스 4 (90°), 어휘 '오른쪽'
    expect(plugin.snapshot().arrowIndex16).toBe(4)
    expect(dialTextOf(plugin)).toBe('오른쪽')
    expect(textOf(plugin, 'dirBasis')).toBe('진행 방향')

    // 작은 회전(5°)을 반복해도 smoothed 가 15° 를 넘지 않으면 다시 그리지 않는다
    const upgrades0 = fb.calls.upgrade.length
    const images0 = fb.calls.image.length
    for (let i = 0; i < 3; i++) {
      fb.loc({ ...B, heading: 5, timestamp: NOW.getTime() })
      await sleep(8)
    }
    expect(plugin.snapshot().heading!).toBeLessThan(15)
    expect(fb.calls.upgrade.length).toBe(upgrades0)
    expect(fb.calls.image.length).toBe(images0)

    // 큰 회전(35°) — EMA 때문에 smoothed 가 조금씩 움직인다. 15° 를 넘어서는 순간 화살표·약도가 갱신된다
    let redrew = false
    for (let i = 0; i < 10 && !redrew; i++) {
      const before = fb.calls.image.filter((x) => x.containerID === CID.dial).length
      fb.loc({ ...B, heading: 35, timestamp: NOW.getTime() })
      await sleep(10)
      redrew = fb.calls.image.filter((x) => x.containerID === CID.dial).length > before
    }
    expect(redrew).toBe(true)
    expect(plugin.snapshot().heading!).toBeGreaterThanOrEqual(15)
    expect(plugin.snapshot().heading!).toBeLessThan(35)
    // 16방향 화살표 인덱스가 4 에서 3(67.5°)으로 바뀌었다 — 다이얼 이미지가 새로 전송됐다
    expect(plugin.snapshot().arrowIndex16).toBe(3)
    const dialImages = fb.calls.image.filter((x) => x.containerID === CID.dial)
    expect(dialImages.length).toBeGreaterThanOrEqual(2)
    // 약도도 heading-up 으로 15° 이상 돌았다 — sketch 이미지 재전송
    expect(fb.calls.image.filter((x) => x.containerID === CID.sketch).length).toBeGreaterThanOrEqual(2)

    // 15° 미만의 추가 회전(현재 smoothed +3°)은 다시 그리지 않는다
    const after = fb.calls.image.length
    const hNow = plugin.snapshot().heading!
    for (let i = 0; i < 2; i++) {
      fb.loc({ ...B, heading: (hNow + 3) % 360, timestamp: NOW.getTime() })
      await sleep(8)
    }
    expect(fb.calls.image.length).toBe(after)
    expect(plugin.snapshot().view).toBe('move')
  })

  it('v0.8.1 — heading 이 한 번 끊기면 HOLD 로 잠시 유지하고, HOLD 만료 뒤 NORTH(북쪽 기준), 재획득은 일관 2회 뒤에만', async () => {
    let nowMs = NOW.getTime()
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1], { now: () => new Date(nowMs) })
    await plugin.start()
    await openMove(plugin)
    expect(textOf(plugin, 'dirBasis')).toBe('진행 방향')
    expect(plugin.snapshot().headingBasis).toBe('heading')
    expect(plugin.snapshot().headingMode).toBe('tracking')

    // 1) heading 없는 위치 갱신 1회 — 즉시 north-up 이 아니라 HOLD(최근 방향 유지 · 단일 결측에 NORTH 전환 0회)
    fb.loc({ ...B, timestamp: nowMs })
    await sleep(12)
    expect(plugin.snapshot().headingMode).toBe('hold')
    expect(plugin.snapshot().headingBasis).toBe('heading')
    expect(textOf(plugin, 'dirBasis')).toBe('진행 방향')

    // 2) HOLD 최대 유지 = clamp(2.2·median(Δt), 4, 7)초 — 이 간격(8초)이면 7초 상한 → NORTH
    //    절대 8방위 + `방향 잡는 중` / `몇 걸음 걸어 보세요`
    nowMs += 8000
    fb.loc({ ...B, timestamp: nowMs })
    await sleep(12)
    expect(plugin.snapshot().headingMode).toBe('north')
    expect(plugin.snapshot().headingBasis).toBe('north')
    expect(textOf(plugin, 'dirBasis')).toBe('북쪽 기준')
    expect(dialTextOf(plugin)).toBe('동') // 절대 8방위
    expect(textOf(plugin, 'dirState')).toContain('방향 잡는 중')
    expect(textOf(plugin, 'bodyInfo').split('\n')[0]).toBe('몇 걸음 걸어 보세요')

    // 3) NORTH 최소 유지 1.5초 뒤 첫 유효 heading → RECOVERING(방향 확인 중 · 아직 north-up)
    nowMs += 2000
    fb.loc({ ...B, heading: 90, timestamp: nowMs })
    await sleep(12)
    expect(plugin.snapshot().headingMode).toBe('recovering')
    expect(plugin.snapshot().headingBasis).toBe('north')

    // 4) 두 번째 연속 유효 heading(차 ≤30°) → TRACKING 복구: 목표(동쪽 90°)가 바로 앞
    nowMs += 1000
    fb.loc({ ...B, heading: 90, timestamp: nowMs })
    await sleep(12)
    expect(plugin.snapshot().headingMode).toBe('tracking')
    expect(plugin.snapshot().headingBasis).toBe('heading')
    expect(textOf(plugin, 'dirBasis')).toBe('진행 방향')
    expect(dialTextOf(plugin)).toBe('바로 앞')
    expect(plugin.snapshot().arrowIndex16).toBe(0)
  })

  it('heading 이 30초 넘게 오래되면 신선도 검사로 north-up 으로 떨어진다', async () => {
    let nowMs = NOW.getTime()
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1], { now: () => new Date(nowMs) })
    await plugin.start()
    await openMove(plugin)
    expect(textOf(plugin, 'dirBasis')).toBe('진행 방향')
    // 35초 경과 후 위치 갱신(마지막 heading 의 timestamp 는 35초 전)
    nowMs += 35_000
    fb.loc({ ...B, longitude: B.longitude + 10 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
    await sleep(15)
    expect(plugin.snapshot().headingBasis).toBe('north')
    expect(textOf(plugin, 'dirBasis')).toBe('북쪽 기준')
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
    // 걸어가는 동안(도착 전)에도 진행 막대가 줄어든다
    let sawProgress = false
    let step = 0
    // v0.7.0 — 도착 상태 머신: ≤20m + 연속 2 fix 일치에서 arrived 확정(EMA 추정이 2~3m 늦게 따라온다)
    for (; step < 17; step++) {
      const lon = B.longitude + (step + 1) * 6 * LON_PER_M
      fb.loc({ ...B, longitude: lon, heading: 0, timestamp: NOW.getTime() })
      await sleep(6)
      expect(plugin.snapshot().view).toBe('move')
      if (textOf(plugin, 'bodyInfo').includes('도착까지')) sawProgress = true
    }
    expect(sawProgress).toBe(true)
    // 17걸음 × 6m = 102m → 목적지(100m) 안
    const remaining = haversineM(B.latitude, B.longitude + 17 * 6 * LON_PER_M, F1.lat, F1.lon)
    expect(remaining).toBeLessThan(20)
    const spec = plugin.buildSpec()
    expect(spec.texts.find((x) => x.name === 'dirWord')!.content).toBe('도착')
    expect(spec.texts.find((x) => x.name === 'dirState')!.content).toBe('주변 확인')
    expect(plugin.snapshot().dialMode).toBe('target')
    expect(textOf(plugin, 'bodyInfo')).not.toContain('도착까지') // 도착하면 진행 막대 숨김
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

describe('이미지 전송 큐 (v0.3.0) — 동시 1건 직렬화 · 컨테이너별 최신 1개 대기 · 최소 간격 1초', () => {
  it('이미지 전송은 동시에 1건만 — 겹쳐 들어온 갱신은 최신 1개로 합쳐진다', async () => {
    const fb = fakeBridge({ imageDelayMs: 15 })
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    // v0.5.3 — 첫 로딩 화면의 핀 아트 이미지(loadingArt) 전송(가짜 브리지 15ms)이 끝난 뒤에 이동 화면으로 — 큐 타이밍 간섭 제거
    for (let i = 0; i < 40 && !fb.calls.image.some((x) => x.containerID === CID.loadingArt); i++) await sleep(5)
    expect(fb.calls.image.some((x) => x.containerID === CID.loadingArt)).toBe(true)
    await sleep(2)
    await openMove(plugin)
    // 연달아 위치를 바꿔 이미지 큐에 여러 갱신이 들어오게 한다
    for (let i = 1; i <= 4; i++) {
      fb.loc({ ...B, longitude: B.longitude + i * 10 * LON_PER_M, heading: 0, timestamp: NOW.getTime() })
      await sleep(3)
    }
    await sleep(160)
    expect(fb.maxInFlight()).toBe(1)
    // 대기는 컨테이너(다이얼·약도)별 최신 1개뿐 — 마지막으로 보낸 다이얼·약도는 최종 위치 기준
    expect(plugin.snapshot().pendingImages).toBe(0)
    const dials = fb.calls.image.filter((x) => x.containerID === CID.dial)
    const sketches = fb.calls.image.filter((x) => x.containerID === CID.sketch)
    expect(dials.length).toBeGreaterThanOrEqual(2)
    expect(sketches.length).toBeGreaterThanOrEqual(2)
    // 최종 남은 거리 ~60m → 마지막 다이얼 키가 현재 dialModel 과 맞는다
    const lastDial = dials.at(-1) as any
    expect(lastDial.imageData).toHaveLength((132 * 144) / 2)
  })

  it('최소 갱신 간격(기본 1초) — 간격 안의 이미지 갱신은 대기했다가 간격이 지나면 최신 것만 보낸다', async () => {
    let clock = NOW.getTime()
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1], { imageMinIntervalMs: 40, now: () => new Date(clock) })
    await plugin.start()
    await openMove(plugin)
    const before = fb.calls.image.length
    // 간격 안에 두 번 이동 → 텍스트는 바로 갱신되지만 이미지는 아직 대기
    clock += 10
    fb.loc({ ...B, longitude: B.longitude + 10 * LON_PER_M, heading: 0, timestamp: clock })
    await sleep(5)
    clock += 10
    fb.loc({ ...B, longitude: B.longitude + 20 * LON_PER_M, heading: 0, timestamp: clock })
    await sleep(8)
    expect(fb.calls.image.length).toBe(before)
    expect(plugin.snapshot().pendingImages).toBeGreaterThan(0)
    // 간격이 지나면(타이머) 대기하던 최신 이미지가 전송된다
    clock += 60
    await sleep(80)
    expect(fb.calls.image.length).toBeGreaterThan(before)
    expect(plugin.snapshot().pendingImages).toBe(0)
  })
})

describe('SDK 페이지 본문 — 이미지 컨테이너는 있을 때만', () => {
  it('v0.5.3 로딩 화면은 핀 아트 이미지 1개(loadingArt) · 텍스트·목록 페이지는 imageObject 키를 보내지 않고, 이동 화면은 다이얼+약도 2개를 보낸다', async () => {
    const fb = fakeBridge()
    const { plugin } = makePlugin(fb, [F1])
    await plugin.start()
    // v0.5.3 — 첫 시작 화면(로딩 1안)은 핀 아트 이미지 컨테이너 1개를 싣는다(96×110 · 가운데 x=240 · y=12)
    const loadingPage = fb.calls.create[0] as any
    expect(loadingPage.imageObject).toHaveLength(1)
    expect(loadingPage.imageObject[0]).toMatchObject({ containerName: 'loadingArt', width: 96, height: 110, xPosition: 240, yPosition: 12 })
    // 목록 rebuild — 이미지 없음(imageObject 키 생략)
    const listPage = fb.calls.rebuild.at(-1) as any
    expect('imageObject' in listPage).toBe(false)
    await openMove(plugin)
    const movePage = fb.calls.rebuild.at(-1) as any
    expect(movePage.imageObject).toHaveLength(2)
    expect(movePage.imageObject.map((x: any) => x.containerName)).toEqual(['dial', 'sketch'])
  })
})

describe('시작 화면 생성 실패 처리 · 진단 (v0.2.1 유지)', () => {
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
    expect(d.startupContainerTotalNum).toBe(6) // 로딩 화면 컨테이너 6개(핀 아트 1 + 텍스트 5 — 앱 이름·로딩 점·안내 2줄·힌트, v0.5.3)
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
    expect(d.glassesSummary).toBe('부산역 화장실')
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

describe('headingDeltaDeg · headingDisplayChanged', () => {
  it('최소 각도(0~180) — 0/360 경계를 넘어도 맞다', () => {
    expect(headingDeltaDeg(0, 15)).toBe(15)
    expect(headingDeltaDeg(350, 10)).toBe(20)
    expect(headingDeltaDeg(10, 350)).toBe(20)
    expect(headingDeltaDeg(0, 180)).toBe(180)
    expect(headingDeltaDeg(null, 30)).toBe(0)
    expect(headingDeltaDeg(30, undefined)).toBe(0)
  })

  it('north↔heading 기준 전환도 표시 변화로 본다', () => {
    expect(headingDisplayChanged(null, null, 15)).toBe(false)
    expect(headingDisplayChanged(0, null, 15)).toBe(true)
    expect(headingDisplayChanged(null, 90, 15)).toBe(true)
    expect(headingDisplayChanged(10, 24, 15)).toBe(false)
    expect(headingDisplayChanged(10, 25, 15)).toBe(true)
  })
})
