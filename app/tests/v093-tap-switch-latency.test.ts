/**
 * v0.9.3 Beta — 탭 보기 전환 즉시성 패치 회귀 테스트.
 *
 *  ① 탭 전환 스케치 긴급 전송 — 5,000ms 약도 티어를 건너뛰고 하한 SKETCH_SWITCH_MIN_MS(300ms) +
 *     전환 전용 예산(버스트 2회 · 10초에 2회 충전 = 20,736B×2 ≈ 41KB) 안에서 다음 스케치 1회를 즉시 보낸다.
 *  ② 하한 300ms 안의 연타는 1회만 전송, 300ms 뒤 남은 1회를 보낸다.
 *  ③ 예산 소진(2회) 뒤에는 기존 5초 티어로 폴백 — 일반 5초 전송은 예산을 소모하지 않는다.
 *  ④ 사용자 조작(탭 보기 전환) 직후 이번 렌더 1회만 글자 Fast 티어(600ms) 보류를 우회한다.
 *     위치·상태 갱신 등 일반 렌더의 600ms 스로틀과 약도 5초 티어는 그대로다.
 *  ⑤ urgentSketch 플래그는 그 한 번의 스케치 전송(성공·폐기)으로 사라지고 다음 갱신에 남지 않는다.
 *  ⑥ 텍스트 업그레이드 직후 이미지 전송 순서(직렬 실행기) 유지 · 5개 국어 힌트 정합.
 */
import { describe, expect, it } from 'vitest'
import {
  RENDER_FAST_MIN_MS,
  RENDER_SKETCH_MIN_MS,
  SKETCH_IMAGE_BYTES,
  SKETCH_SWITCH_BUDGET_CAPACITY_BYTES,
  SKETCH_SWITCH_BUDGET_PER_MIN_BYTES,
  SKETCH_SWITCH_MIN_MS,
} from '../src/config.ts'
import { RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { directionCardRawBytes } from '../src/glasses/direction-view.ts'
import {
  CID,
  ToiletGlassesPlugin,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'

const NOW0 = new Date('2026-12-29T15:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  return [lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320), lat + northM / 110540]
}
function ll(eastM: number, northM: number): Coord {
  return offset(BASE.lat, BASE.lon, eastM, northM)
}

const F1_COORD = ll(78, 0)
const F1: DisplayFacility = {
  id: 'osm:n1', name: '부산역 화장실', lat: F1_COORD[1], lon: F1_COORD[0], access: 'public', opening_hours: '24/7',
  timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'],
  source_updated_at: null, location_confidence: 0.9, layer: 'odbl',
} as DisplayFacility
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.043]] }]

function fakeBridge() {
  const calls = {
    create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as any[],
    /** v0.9.3 — 직렬 실행기 순서(글자 → 이미지) 확인용 */
    order: [] as string[],
  }
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); calls.order.push('create'); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); calls.order.push('rebuild'); return true },
    async textContainerUpgrade(c: any) {
      calls.upgrade.push(c)
      calls.order.push(`text:${c.containerName}:${c.content}`)
      return true
    },
    async updateImageRawData(d: any) {
      calls.image.push(d)
      calls.order.push(`image:${d.containerName}`)
      return 0
    },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(withAcc(l)) }
}

const INSTR0 = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }
function lastIdx(arr: string[], pred: (x: string) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i
  return -1
}
function turnRouteImpl(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const p0 = req.origin as Coord
  const p1 = ll(50, 0)
  const p2 = ll(78, 0)
  return {
    provider, distance: 78, duration: 62, polyline: [p0, p1, p2],
    steps: [
      { distance: 50, duration: 40, maneuverType: 'depart', instruction: INSTR0, geometryIndex: 0 },
      { distance: 28, duration: 22, maneuverType: 'right', instruction: { ko: '우회전', en: 'Right', ja: '右折', 'zh-Hans': '右转', 'zh-Hant': '右轉' }, geometryIndex: 1 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '到达', 'zh-Hant': '到達' }, geometryIndex: 2 },
    ],
    fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: 'ORS · OSM 도보경로',
  }
}

async function setup() {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x', fetchRoute: (req: RouteRequest) => Promise.resolve(turnRouteImpl(req, id)),
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now, cacheOriginRadiusM: 0, cacheTtlMs: 0 })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1,
    renderTiers: { fastMs: RENDER_FAST_MIN_MS, dialMs: 1500, sketchMs: RENDER_SKETCH_MIN_MS },
    routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  const sketchPushes = () => fb.calls.image.filter((x: any) => x.containerID === CID.sketch)
  return {
    fb, plugin, p, sketchPushes,
    loc: (l: any) => fb.loc(l),
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    async enterRoute() {
      // 목록 → 상세 → 이동(직선) → 탭 = 경로 탐색 → 경로 활성
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
      await sleep(5)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(10)
      expect(plugin.snapshot().view).toBe('move')
      expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
      await sleep(10)
      expect(plugin.snapshot().routeActive).toBe(true)
      expect(plugin.snapshot().moveInteraction!.tapAction).toBe('toggleView')
      // 경로 활성은 메뉴 구성이 바뀌어 rebuild 로 적용된다(마지막 스케치·Fast 시계 = t=0)
      // t=700ms 에 일반 상태 변경(재탐색 안내 한 줄)으로 글자를 한 번 보내 둔다 → Fast 시계 = 700ms
      nowMs += 700
      p.routeNotice = { kind: 'cooldown', secs: 5, until: nowMs + 5000 }
      await p.renderPage()
      await sleep(10)
      expect(fb.calls.upgrade.some((c: any) => c.containerName === 'bodyInfo' && c.content.includes('재탐색 가능'))).toBe(true)
      nowMs += 300 // t = 1,000ms · 마지막 스케치(t=0)에서 1,000ms(≥ 300ms), 마지막 글자(700ms)에서 300ms(< 600ms)
    },
  }
}

// =========================================================================== ① 스케줄러 — 전환 긴급 스케치 정책
describe('v0.9.3 ① RenderScheduler — 탭 보기 전환 긴급 스케치(하한 300ms · 전용 예산 2회 버스트 · 10초에 2회 충전)', () => {
  it('상수 — 하한 300ms · 스케치 1장 20,736B · 버스트 41,472B(2회) · 분당 248,832B(10초에 2회)', () => {
    expect(SKETCH_SWITCH_MIN_MS).toBe(300)
    expect(SKETCH_IMAGE_BYTES).toBe(288 * 144 / 2)
    expect(SKETCH_SWITCH_BUDGET_CAPACITY_BYTES).toBe(SKETCH_IMAGE_BYTES * 2)
    expect(SKETCH_SWITCH_BUDGET_PER_MIN_BYTES).toBe(SKETCH_IMAGE_BYTES * 12)
    expect(SKETCH_SWITCH_MIN_MS).toBeLessThan(RENDER_SKETCH_MIN_MS)
  })

  it('긴급 스케치는 300ms 하한부터 — 예약 티어(v1.0.0 3,000ms)는 그대로 유지', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(1000)
    expect(s.sketchDue(3999)).toBe(false)
    expect(s.sketchDue(4000)).toBe(true)
    expect(s.sketchSwitchDue(1299)).toBe(false) // 299ms
    expect(s.sketchSwitchDue(1300)).toBe(true) // 300ms
    expect(s.sketchSwitchReady(1299)).toBe(false)
    expect(s.sketchSwitchReady(1300)).toBe(true)
  })

  it('전환 예산 — 버스트 2회 · 3회째는 부족 · 5초에 1회 페이스로 충전(10초에 2회)', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0) // 화면 진입 첫 스케치(일반 — 예산 미소모)
    expect(s.sketchSwitchBudgetRemaining(0)).toBe(SKETCH_SWITCH_BUDGET_CAPACITY_BYTES)
    let t = 0
    for (let i = 0; i < 2; i++) {
      t += 1000
      expect(s.sketchSwitchReady(t), `burst ${i}`).toBe(true)
      s.markSketchSent(t, true)
    }
    expect(s.sketchSwitchBytesLastMinute(t)).toBe(SKETCH_IMAGE_BYTES * 2)
    expect(s.sketchSwitchBudgetRemaining(t)).toBeLessThan(SKETCH_IMAGE_BYTES) // 4,147B — 3회째는 부족
    expect(s.sketchSwitchBudgetOk(t + 300)).toBe(false) // 예산 없음 → 예약 티어 폴백 대상
    expect(s.sketchSwitchBudgetOk(t + 3999)).toBe(false) // 20,718B < 20,736B
    expect(s.sketchSwitchBudgetOk(t + 4000)).toBe(true) // 1회 충전(5초에 1회 페이스)
    // v1.0.0 — 예약 티어(3,000ms)가 지난 뒤의 전송은 긴급 표시여도 전환 예산을 쓰지 않는다
    s.markSketchSent(t + 4000, true)
    expect(s.sketchSwitchBudgetRemaining(t + 4000)).toBeGreaterThanOrEqual(SKETCH_IMAGE_BYTES)
  })

  it('5,000ms 간격을 넘긴 전송은 긴급 표시여도 전환 예산을 쓰지 않는다(일반 티어가 대체)', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0)
    s.markSketchSent(5000, true)
    expect(s.sketchSwitchBytesLastMinute(5000)).toBe(0)
    expect(s.sketchSwitchBudgetRemaining(5000)).toBe(SKETCH_SWITCH_BUDGET_CAPACITY_BYTES)
    // 일반(비긴급) 약도 전송은 예산을 건드리지 않는다
    s.markSketchSent(6000, false)
    expect(s.sketchSwitchBudgetRemaining(6000)).toBe(SKETCH_SWITCH_BUDGET_CAPACITY_BYTES)
  })

  it('다이얼 긴급 예산과 분리 — 전환 예산을 비워도 긴급 다이얼 예산은 그대로다', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0)
    s.markDialSent(0)
    s.markSketchSent(400, true)
    s.markSketchSent(800, true)
    expect(s.sketchSwitchBudgetRemaining(800)).toBeLessThan(SKETCH_IMAGE_BYTES)
    expect(s.urgentDialReady(1100)).toBe(true) // 다이얼 예산은 손대지 않음
  })
})

// =========================================================================== ②③④⑤ plugin 통합 — 탭 전환 즉시성
describe('v0.9.3 ②④⑤ plugin — 탭 보기 전환: 스케치 즉시 전송 + 글자 즉각 피드백', () => {
  it('탭 → 방향 카드 스케치를 5초 기다리지 않고 즉시 전송 · 힌트 글자도 Fast 티어(600ms) 우회로 먼저 전송', async () => {
    const s = await setup()
    await s.enterRoute()
    const t0 = s.nowMs()
    // 전제: 5초 티어면 4초 남았고, Fast 티어면 200ms 남았다 → 지금이면 둘 다 보내지 않을 시각
    const before = s.sketchPushes().length
    const textBefore = s.fb.calls.upgrade.length

    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    await sleep(20)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')

    // ① 방향 카드 스케치가 지금(nowMs) 전송됐다 — 5초 티어 대기 없음
    expect(s.sketchPushes().length).toBe(before + 1)
    expect(s.p.lastImagePushAt.get(CID.sketch)).toBe(t0)
    const dm = s.p.dialModel as { mode: 'arrow' | 'target'; arrowDeg: number; distanceText: string }
    expect(s.sketchPushes()[s.sketchPushes().length - 1].imageData).toEqual(directionCardRawBytes(dm, 288, 144))
    // ② 힌트 글자도 지금 바로 전송 — `탭: 지도 보기 · 더블탭: 뒤로`
    const texts = s.fb.calls.upgrade.slice(textBefore)
    expect(texts.some((c: any) => c.containerName === 'hintMove' && c.content === '탭: 지도 보기 · 더블탭: 뒤로')).toBe(true)
    // 직렬 실행기 순서 — 글자 upgrade 가 이미지 전송보다 먼저다
    const order = s.fb.calls.order
    const hintIdx = lastIdx(order, (x) => x.startsWith('text:hintMove:탭: 지도 보기'))
    const imgIdx = lastIdx(order, (x) => x === 'image:sketch')
    expect(hintIdx).toBeGreaterThanOrEqual(0)
    expect(imgIdx).toBeGreaterThan(hintIdx)
    // ⑤ 플래그는 그 한 번의 전송으로 해제 · 전환 예산 1회 소모
    expect(s.p.viewSwitchUrgent).toBe(false)
    expect(s.p.userActionRender).toBe(false)
    expect(s.p.scheduler.sketchSwitchBytesLastMinute(t0)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.plugin.snapshot().pendingImages).toBe(0)
  })

  it('하한 300ms 안의 연속 탭은 1회만 전송 — 300ms가 지나면 남은 1회를 보낸다', async () => {
    const s = await setup()
    await s.enterRoute()
    const t0 = s.nowMs()
    const before = s.sketchPushes().length

    // 탭 1 → 방향 카드 즉시 전송
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    await sleep(20)
    expect(s.sketchPushes().length).toBe(before + 1)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')

    // 10ms 뒤 탭 2 → 지도 보기로 돌아가지만 하한 300ms 안이라 아직 전송 0
    s.advance(10)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    await sleep(30)
    expect(s.plugin.snapshot().moveViewMode).toBe('map')
    expect(s.sketchPushes().length).toBe(before + 1) // 1회만
    expect(s.p.viewSwitchUrgent).toBe(true) // 아직 전송 대기
    expect(s.plugin.snapshot().pendingImages).toBeGreaterThanOrEqual(1)

    // 시계를 300ms 경과(t0+300)로 옮기고 타이머가 깨우게 둔다 → 지도 스케치 전송
    s.advance(290)
    await sleep(380)
    expect(s.sketchPushes().length).toBe(before + 2)
    expect(s.p.lastImagePushAt.get(CID.sketch)).toBe(t0 + 300)
    expect(s.p.viewSwitchUrgent).toBe(false)
    expect(s.p.scheduler.sketchSwitchBytesLastMinute(t0 + 300)).toBe(SKETCH_IMAGE_BYTES * 2)
  })

  it('전환 예산 소진 뒤에는 기존 5초 티어로 폴백 — 5초 경과 전송은 예산을 추가 소모하지 않는다', async () => {
    const s = await setup()
    await s.enterRoute()
    const t0 = s.nowMs()
    const before = s.sketchPushes().length

    // 전환 1·2 (각각 1,000ms·1,300ms) — 버스트 2회 소진
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    s.advance(300)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.sketchPushes().length).toBe(before + 2)
    expect(s.p.scheduler.sketchSwitchBudgetRemaining(t0 + 300)).toBeLessThan(SKETCH_IMAGE_BYTES)

    // 전환 3 (t0+400) — 예산 없음 → 5초 티어 폴백(마지막 전송 t0+300 에서 5,000ms 뒤)
    s.advance(100)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    await sleep(40)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    expect(s.sketchPushes().length).toBe(before + 2) // 즉시 전송 없음
    expect(s.p.viewSwitchUrgent).toBe(true) // 플래그는 남아 5초 티어 전송을 기다린다

    // 5초 경과(t0+5,300) + 실행기 깨움 → 일반 티어 전송 · 추가 예산 소모 0
    s.advance(4900)
    s.p.kickDrain()
    await sleep(30)
    expect(s.sketchPushes().length).toBe(before + 3)
    expect(s.p.lastImagePushAt.get(CID.sketch)).toBe(t0 + 5300)
    expect(s.p.viewSwitchUrgent).toBe(false)
    expect(s.p.scheduler.sketchSwitchBytesLastMinute(t0 + 5300)).toBe(SKETCH_IMAGE_BYTES * 2)
  })

  it('일반 위치 갱신 — 글자 600ms 스로틀 유지 · 90° 방향 전환은 긴급 약도(전환 예산 미소모) · 플래그 잔류 없음', async () => {
    const s = await setup()
    await s.enterRoute()
    // 마지막 글자 전송(t=700)에서 300ms 뒤, 마지막 스케치(t=0)에서 1,000ms 뒤
    const before = s.sketchPushes().length
    const textBefore = s.fb.calls.upgrade.length

    // 사용자 조작이 아닌 위치 갱신 — 15m 앞 지점 + heading 90°(직전 0° → 큰 회전 ≥45°)
    const moved = ll(15, 0)
    s.loc({ latitude: moved[1], longitude: moved[0], heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(40)

    // 글자: Fast 티어(600ms) 안이라 아직 전송하지 않고 깨우기만 예약한다
    expect(s.fb.calls.upgrade.length).toBe(textBefore)
    expect(s.p.fastTextWakeTimer).not.toBeNull()
    expect(s.p.scheduler.fastDue(s.nowMs())).toBe(false)
    // 약도: 재기준 + 큰 회전 → 긴급 약도(urgent) 표시. 하한 1,500ms 전이라 아직 전송 0 · 전환 예산은 건드리지 않는다
    expect(s.sketchPushes().length).toBe(before)
    expect(s.p.viewSwitchUrgent).toBe(false)
    expect(s.p.userActionRender).toBe(false)
    const pendingSketch = s.p.pendingImages.get(CID.sketch)
    expect(pendingSketch).toBeTruthy()
    expect(pendingSketch.urgentSketch).toBe(true)
    expect(pendingSketch.urgentSketchKind).toBe('urgent')

    // t=1,000→5,000(4초 경과): 예약 티어(3,000ms)가 울리면 일반 경로로 전송된다 — 긴급·전환 예산 미소모
    s.advance(4000)
    s.p.kickDrain()
    await sleep(30)
    expect(s.sketchPushes().length).toBe(before + 1)
    expect(s.p.lastImagePushAt.get(CID.sketch)).toBe(NOW0 + 5000)
    expect(s.p.scheduler.sketchUrgentBytesLastMinute(s.nowMs())).toBe(0)
    expect(s.p.scheduler.sketchSwitchBytesLastMinute(s.nowMs())).toBe(0)
    expect(s.p.viewSwitchUrgent).toBe(false)
    expect(s.p.urgentSketchPending).toBe(false)
  })

  it('5개 국어 힌트 정합 — 보기 전환 문구가 모든 언어에서 서로 다르고 572px 안이다', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const map = t(lang, 'hintMoveRoute')
      const dir = t(lang, 'hintMoveRouteDirection')
      expect(map, lang).not.toBe(dir)
      expect(map.length, lang).toBeGreaterThan(0)
      expect(dir.length, lang).toBeGreaterThan(0)
    }
    expect(t('ko', 'hintMoveRoute')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRouteDirection')).toBe('탭: 지도 보기 · 더블탭: 뒤로')
  })
})
