/**
 * v1.3.2 Beta — G2 지도 깜빡임 완화 P0 5종 + 항목별 롤백 플래그 (4인 회의 2027-01-02 18:05 정본).
 *
 *  P0-1 fixedDialLayout        — dialLabel 폭을 5개 국어 최대 실측 폭 기준으로 고정 → '회전까지'↔'여기서'↔'' 에서도
 *                                layoutSignature 불변 · rebuildPageContainer 0회 · 다국어 글자 잘림 없음
 *  P0-2 heartbeatDecoupled · urgentBudgetReserved — 하트비트 2,000→4,000ms · 조건부(변화 있을 때만) · 긴급 토큰버킷과 완전 분리
 *                                (하트비트 긴급 토큰 소비 0회 · 이탈 전이/임박 회전 긴급 약도가 하트비트에 밀리지 않음)
 *  P0-3 flowDepthHysteresis    — F2↔E 최소 유지 8초 비대칭(PRECISION 진입 즉시 · 해제는 기존 조건 + 8초) + 이탈 배너 해제 뒤 정상 상태 5초 유예
 *  P0-4 bannerHysteresis       — 배너 거리 5m/10m 양자화 유지 + 경계 2m/3m 히스테리시스 · 복귀 화살표 ±30°·1초(60°↑ 즉시)
 *  P0-5 adaptiveSketchInterval — 정지 생략 / 저속·정지 후 5s / 도보 4s / 빠른 걸음·TTC≤5s 3s + 재기준 5m + 출발 감지 첫 프레임 즉시
 *  롤백                         — 개별 플래그 OFF → 그 항목만 v1.3.1 동작 · 마스터 sketchStabilityV2 OFF → 전부 v1.3.1
 */
import { describe, expect, it } from 'vitest'
import {
  BANNER_ARROW_HOLD_MS,
  BANNER_DIST_FAR_THRESHOLD_M,
  DEFAULT_FEATURE_FLAGS,
  DIAL_WIDTH,
  FLOW_DEPTH_BANNER_RELEASE_GRACE_MS,
  FLOW_DEPTH_MIN_DWELL_MS,
  HEARTBEAT_SKETCH_BUDGET,
  HEARTBEAT_SKETCH_BURST,
  LEGACY_FLOW_DEPTH_MIN_DWELL_MS,
  LEGACY_SKETCH_HEARTBEAT_MS,
  RENDER_SKETCH_MOVE_M,
  SKETCH_ADAPTIVE_AFTER_STOP_MS,
  SKETCH_ADAPTIVE_FAST_MS,
  SKETCH_ADAPTIVE_SLOW_MS,
  SKETCH_ADAPTIVE_WALK_MS,
  SKETCH_HEARTBEAT_MS,
  SKETCH_IMAGE_BYTES,
  URGENT_SKETCH_BURST,
  V131_RENDER_SKETCH_MOVE_M,
} from '../src/config.ts'
import {
  ToiletGlassesPlugin,
  CID,
  DIAL_LABEL_TEXT_KEYS,
  fixedDialLabelGeometry,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'
import { RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { FlowDepthModeMachine } from '../src/core/navigation/flow-depth-mode.ts'
import { BannerDistanceQuantizer, RejoinArrowHysteresis } from '../src/core/routing/rejoin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { SUPPORTED_LANGUAGES, glassesLanguage, t } from '../src/i18n/index.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'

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
  const calls = { image: [] as any[], rebuild: [] as any[], upgrade: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  let sketchFail = false
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) {
      if (sketchFail && d?.containerID === CID.sketch) throw new Error('ble busy')
      calls.image.push(d)
      return 0
    },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, storage, loc: (l: any) => locCb?.(l), setSketchFail: (v: boolean) => { sketchFail = v } }
}

/** 요청 origin 에서 동쪽으로 turnM 지점에 우회전, 목적지까지 직선 경로 */
function routeFrom(req: RouteRequest, provider: ProviderId, turnM = 40): RouteResult {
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
  flags?: Record<string, boolean>
  turnM?: number
  destM?: number
  autoReroute?: boolean
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(opts.destM ?? 300).latitude, east(opts.destM ?? 300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  if (opts.autoReroute === false) await store.setAutoReroute(false)
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => Promise.resolve(routeFrom(req, id, opts.turnM ?? 40)),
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
    async routeIt(): Promise<any> {
      const r = await plugin.handleEvent({ textEvent: { eventType: CLICK } })
      await sleep(20)
      return r
    },
    /** 1초마다 (eastM, northM) 에서 (dEast, dNorth) m 씩 이동하며 fix */
    async walk(eastM: number, northM: number, steps: number, dEast: number, dNorth = 0, heading = 90) {
      let e = eastM
      let n = northM
      for (let i = 0; i < steps; i++) {
        this.advance(1000)
        const [la, lo] = offset(e, n)
        this.loc({ latitude: la, longitude: lo, heading, timestamp: nowMs })
        await sleep(15)
        e += dEast
        n += dNorth
      }
      return { e, n }
    },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const sketchImages = (fb: ReturnType<typeof fakeBridge>) => fb.calls.image.filter((d) => d.containerID === CID.sketch)

// ============================================================================ 상수·플래그
describe('v1.3.2 상수 · P0 5종 롤백 플래그 기본 ON', () => {
  it('마스터 sketchStabilityV2 + 개별 6개 플래그 모두 기본 true', () => {
    expect(DEFAULT_FEATURE_FLAGS.sketchStabilityV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.fixedDialLayout).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.adaptiveSketchInterval).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.heartbeatDecoupled).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.urgentBudgetReserved).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthHysteresis).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.bannerHysteresis).toBe(true)
  })

  it('회의 확정 수치 — 하트비트 4,000 · 재기준 5m · 최소 체류 8,000 · 배너 유예 5,000 · 적응형 3/4/5초', () => {
    expect(SKETCH_HEARTBEAT_MS).toBe(4000)
    expect(LEGACY_SKETCH_HEARTBEAT_MS).toBe(2000)
    expect(RENDER_SKETCH_MOVE_M).toBe(5)
    expect(V131_RENDER_SKETCH_MOVE_M).toBe(3)
    expect(FLOW_DEPTH_MIN_DWELL_MS).toBe(8000)
    expect(LEGACY_FLOW_DEPTH_MIN_DWELL_MS).toBe(3000)
    expect(FLOW_DEPTH_BANNER_RELEASE_GRACE_MS).toBe(5000)
    expect(SKETCH_ADAPTIVE_FAST_MS).toBe(3000)
    expect(SKETCH_ADAPTIVE_WALK_MS).toBe(4000)
    expect(SKETCH_ADAPTIVE_SLOW_MS).toBe(5000)
    expect(SKETCH_ADAPTIVE_AFTER_STOP_MS).toBe(5000)
    expect(HEARTBEAT_SKETCH_BURST).toBe(SKETCH_IMAGE_BYTES)
    expect(HEARTBEAT_SKETCH_BUDGET).toBeGreaterThan(0)
  })
})

// ============================================================================ P0-1 dialLabel 폭 고정
describe('v1.3.2 P0-1 fixedDialLayout — dialLabel 폭 고정(rebuildPageContainer 원천 차단)', () => {
  it('5개 국어 최대 실측 폭 기준 x/w 고정 · DIAL_WIDTH 이내 · 어떤 국어도 잘리지 않는다', () => {
    const g = fixedDialLabelGeometry()
    expect(g.x).toBeGreaterThanOrEqual(0)
    expect(g.w).toBeLessThanOrEqual(DIAL_WIDTH)
    expect(g.x + g.w).toBeLessThanOrEqual(DIAL_WIDTH)
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const key of DIAL_LABEL_TEXT_KEYS) {
        const s = t(l, key)
        const fitted = fitLinePx(s, DIAL_WIDTH)
        expect(fitted.endsWith('…'), `${lang}:${key} 잘림 없음`).toBe(false)
        expect(textWidthPx(s), `${lang}:${key} 실측 폭 ≤ 고정 폭`).toBeLessThanOrEqual(g.w)
        expect(textWidthPx(fitted), `${lang}:${key} fitted 폭 ≤ 고정 폭`).toBeLessThanOrEqual(g.w)
      }
    }
    // 도착 '' 도 같은 x/w — 문구가 비어도 컨테이너 기하는 그대로
    expect(g.w).toBeGreaterThan(0)
  })

  it('plugin — 목적지까지 → 회전까지 → 여기서 → 도착(\'\') 문구 변화에 dialLabel x/w 고정 · 기하 서명 불변 · rebuild 0회', async () => {
    const s = await setup({ turnM: 12, destM: 30 })
    await s.toMove()
    const geom = (spec: PageSpec) => {
      const j = JSON.parse((s.p as any).layoutSignature(spec))
      return JSON.stringify([j.t, j.l, j.img])
    }
    const box = (spec: PageSpec) => {
      const x = spec.texts.find((o) => o.name === 'dialLabel')!
      return [x.id, x.name, x.x, x.y, x.w, x.h]
    }
    const straight = s.plugin.buildSpec()
    expect(textOf(straight, 'dialLabel')).toBe('목적지까지')
    // 직선 → 경로: menu 는 정상적으로 바뀐다(그래서 menu 제외 기하만 비교). 라벨 상자 자체는 그대로
    expect(await s.routeIt()).toBe('routed')
    const turnSpec = s.plugin.buildSpec()
    expect(textOf(turnSpec, 'dialLabel')).toBe('회전까지')
    expect(box(turnSpec)).toEqual(box(straight))
    const rebuildsAtRoute = s.fb.calls.rebuild.length

    let hereSpec: PageSpec | null = null
    let arrivedSpec: PageSpec | null = null
    let rebuildsAtHere: number | null = null
    for (let i = 1; i <= 10; i++) {
      s.advance(1000)
      const [la, lo] = offset(2.5 * i, 0)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
      const sp = s.plugin.buildSpec()
      const lbl = textOf(sp, 'dialLabel')
      if (lbl === '여기서' && hereSpec == null) {
        hereSpec = sp
        rebuildsAtHere = s.fb.calls.rebuild.length
      }
      if (lbl === '' && arrivedSpec == null) arrivedSpec = sp
      if (hereSpec != null && arrivedSpec != null) break
    }
    expect(hereSpec).not.toBeNull()
    expect(textOf(hereSpec!, 'dialLabel')).toBe('여기서')
    expect(arrivedSpec).not.toBeNull()
    expect(textOf(arrivedSpec!, 'dialLabel')).toBe('')
    // 라벨 상자·기하 서명 모두 문구와 무관하게 그대로
    expect(box(hereSpec!)).toEqual(box(turnSpec))
    expect(box(arrivedSpec!)).toEqual(box(turnSpec))
    expect(geom(hereSpec!)).toBe(geom(turnSpec))
    expect(geom(arrivedSpec!)).toBe(geom(turnSpec))
    // '회전까지' ↔ '여기서' 전환 동안 전체 화면 재구축 0회
    expect(rebuildsAtHere).toBe(rebuildsAtRoute)
  })

  it('롤백 — fixedDialLayout=false 면 v1.3.1 동적 폭(문구별로 x/w 변경)', async () => {
    const s = await setup({ flags: { fixedDialLayout: false } })
    await s.toMove()
    const straight = s.plugin.buildSpec().texts.find((o) => o.name === 'dialLabel')!
    expect(textOf(s.plugin.buildSpec(), 'dialLabel')).toBe('목적지까지')
    expect(await s.routeIt()).toBe('routed')
    const route = s.plugin.buildSpec().texts.find((o) => o.name === 'dialLabel')!
    expect(textOf(s.plugin.buildSpec(), 'dialLabel')).toBe('회전까지')
    expect(straight.w).not.toBe(route.w)
    expect(route.x).toBeGreaterThan(0) // 가운데 정렬 동적 x
  })
})

// ============================================================================ P0-2 하트비트 · 긴급 토큰 분리
describe('v1.3.2 P0-2 heartbeatDecoupled · urgentBudgetReserved — 하트비트 4초 · 긴급 토큰버킷 분리', () => {
  const on = { master: true, heartbeatDecoupled: true, urgentBudgetReserved: true }

  it('기본(플래그 없음)은 v1.3.1 — 2,000ms · 긴급 예산 경유', () => {
    const s = new RenderScheduler()
    expect(s.sketchHeartbeatIntervalMs()).toBe(2000)
    expect(s.heartbeatSeparate()).toBe(false)
    s.markSketchSent(0)
    expect(s.sketchHeartbeatDue(1999)).toBe(false)
    expect(s.sketchHeartbeatDue(2000)).toBe(true)
    // 하트비트가 긴급 예산(sketchUrgentReady)을 쓴다 — v1.3.1 동작
    expect(s.sketchHeartbeatReady(2000)).toBe(true)
    s.markSketchSent(2000, true, 'urgent')
    expect(s.sketchUrgentBytesLastMinute(2000)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.heartbeatSketchBytesLastMinute(2000)).toBe(0)
  })

  it('heartbeatDecoupled + urgentBudgetReserved — 4,000ms · 별도 예산 · 긴급 토큰 소비 0회', () => {
    const s = new RenderScheduler({}, { stability: on })
    expect(s.sketchHeartbeatIntervalMs()).toBe(4000)
    expect(s.heartbeatSeparate()).toBe(true)
    s.markSketchSent(0)
    expect(s.sketchHeartbeatDue(3999)).toBe(false)
    expect(s.sketchHeartbeatDue(4000)).toBe(true)
    expect(s.sketchHeartbeatReady(3999)).toBe(false)
    expect(s.sketchHeartbeatReady(4000)).toBe(true)
    // 예약 티어(3,000ms)보다 이른 하트비트 전송 — 하트비트 전용 예산만 소모(긴급 예산 0)
    s.markSketchSent(1500, true, 'heartbeat')
    expect(s.heartbeatSketchBytesLastMinute(1500)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.heartbeatSketchBudgetRemaining(1500)).toBe(HEARTBEAT_SKETCH_BURST - SKETCH_IMAGE_BYTES)
    expect(s.sketchUrgentBytesLastMinute(1500)).toBe(0) // 하트비트 긴급 토큰 소비 0회
    expect(s.sketchUrgentBudgetRemaining(1500)).toBe(URGENT_SKETCH_BURST)
  })

  it('긴급 토큰버킷이 비어도 하트비트는 전용 예산으로 나간다 · 직후 진짜 긴급 전이도 밀리지 않는다', () => {
    // 적응형 ON(저속 5,000ms 예약) — 하트비트 4,000ms 는 예약보다 이르므로 전용 예산에서 소모된다
    const s = new RenderScheduler({}, { stability: { ...on, adaptiveSketchInterval: true } })
    s.setSketchAdaptiveContext({ nowMs: 0, paused: false, speedMps: 0.6, speedReliable: true, ttcSec: null })
    expect(s.sketchIntervalMs()).toBe(5000)
    s.markSketchSent(0)
    // 진짜 긴급 전이 1장 — 긴급 토큰버킷 소진(1장/30초)
    s.markSketchSent(1500, true, 'urgent')
    expect(s.sketchUrgentBytesLastMinute(1500)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.sketchUrgentBudgetOk(1500 + 4000)).toBe(false)
    // 긴급 예산이 비어도 억제 상태 하트비트는 전용 예산(그대로 full)으로 나간다
    expect(s.sketchHeartbeatReady(1500 + 4000)).toBe(true)
    s.markSketchSent(1500 + 4000, true, 'heartbeat')
    expect(s.heartbeatSketchBytesLastMinute(1500 + 4000)).toBe(SKETCH_IMAGE_BYTES)
    // 긴급 토큰 소비는 1,500 의 진짜 긴급 1장뿐(하트비트 추가 소비 0)
    expect(s.sketchUrgentBytesLastMinute(1500 + 4000)).toBe(SKETCH_IMAGE_BYTES)
  })

  it('urgentBudgetReserved=false(하트비트 4초만) 면 하트비트가 긴급 토큰버킷 자격을 그대로 본다 — 항목별 롤백', () => {
    const legacy = new RenderScheduler({}, { stability: { ...on, urgentBudgetReserved: false } })
    expect(legacy.sketchHeartbeatIntervalMs()).toBe(4000)
    expect(legacy.heartbeatSeparate()).toBe(false)
    legacy.markSketchSent(0)
    legacy.markSketchSent(1500, true, 'urgent') // 긴급 예산 1장 소진(1장/30초)
    expect(legacy.sketchUrgentBudgetOk(1500 + 4000)).toBe(false)
    expect(legacy.sketchHeartbeatReady(1500 + 4000)).toBe(false) // 긴급 예산이 없어 하트비트 불가(v1.3.1 경합)
  })

  it('plugin — 억제 상태에서 4초 뒤 실제 변화 프레임 1장 하트비트 · 긴급 토큰 0 소비 · 이후 긴급 약도가 먼저 나간다', async () => {
    // v1.4.0 — 이 시나리오는 빠른 걸음 첫 fix 즉시 PRECISION(v1.3.3 진입 기준)으로 키가 바뀌는 것을 전제한다 → 항목 롤백 플래그로 그 기준을 고정
    const s = await setup({ flags: { flowDepthPrecisionEntryV2: false } })
    await s.toMove()
    const before = sketchImages(s.fb).length
    expect(before).toBeGreaterThan(0)
    const t0 = s.nowMs()
    // 억제 상태(RECOVERING — 5초 창)로 만들고, 실제 변화(위치 이동 → 키 변경)를 만들어 둔다
    s.p.scheduler.setCriticalStatus('RECOVERING', t0)
    expect(s.p.scheduler.sketchSuppressed(t0)).toBe(true)
    await s.walk(0, 0, 3, 2.5, 0, 90) // t0+3000 — 새 키 대기(억제 중이라 하트비트 전 4,000ms 전)
    expect(sketchImages(s.fb).length).toBe(before)
    // t0+4000 — 억제 창(5초) 안, 마지막 전송에서 4,000ms 경과 → 하트비트 1장
    s.advance(1000)
    const t4 = s.nowMs()
    expect(t4 - t0).toBe(4000)
    await s.p.renderPage()
    await sleep(25)
    expect(sketchImages(s.fb).length).toBe(before + 1)
    expect(s.plugin.snapshot().heartbeatSketchCount).toBe(1)
    expect(s.p.scheduler.sketchUrgentBytesLastMinute(t4)).toBe(0)
    expect(s.p.scheduler.sketchUrgentBudgetRemaining(t4)).toBe(URGENT_SKETCH_BURST)
    // 이후 진짜 긴급 전이 — 긴급 슬롯(1,500ms)으로 하트비트에 밀리지 않고 나간다
    s.p.markUrgentSketch(s.nowMs())
    // t0+5000 — 큰 회전(90→180°)으로 키가 바뀌지만 1,000ms < 1,500ms 이라 아직
    await s.walk(7.5, 0, 1, 2.5, 0, 180)
    const afterTurn = sketchImages(s.fb).length
    // t0+6000 — 2,000ms 경과 → 긴급 슬롯 + 긴급 예산(하트비트가 쓰지 않아 full)으로 전송
    await s.walk(10, 0, 1, 2.5, 0, 180)
    await sleep(20)
    expect(sketchImages(s.fb).length).toBeGreaterThan(afterTurn)
    expect(s.p.scheduler.sketchUrgentBytesLastMinute(s.nowMs())).toBe(SKETCH_IMAGE_BYTES)
  })
})

// ============================================================================ P0-3 F2↔E 히스테리시스
describe('v1.3.2 P0-3 flowDepthHysteresis — 비대칭 8초 + 이탈 배너 해제 5초 유예', () => {
  const step = (m: FlowDepthModeMachine, nowMs: number, speedMps: number | null, turn: number | null = null, density = 4, banner = false) =>
    m.update({ nowMs, speedMps, distanceToNextTurnM: turn, alleyDensity: density, banner })

  it('PRECISION 진입은 즉시 · 해제는 기존 조건 + 최소 8초 유지', () => {
    const m = new FlowDepthModeMachine({ hysteresisV2: true })
    expect(step(m, 0, 1.3, 60)).toBe('WALK')
    expect(step(m, 1000, 1.3, 30)).toBe('PRECISION') // 진입 즉시
    // 다음 회전 >40m · 빠른 걸음 아님(속도 표본 없음) — 기존 조건은 t=1000 에 이미 충족
    expect(step(m, 2000, null, 45)).toBe('PRECISION')
    expect(step(m, 8999, null, 45)).toBe('PRECISION') // 체류 7.999초 < 8초
    expect(step(m, 9000, null, 45)).toBe('WALK') // 체류 8초 → 해제
  })

  it('해제 조건이 하나라도 남아 있으면 8초를 넘겨도 유지한다(기존 조건 유지)', () => {
    const m = new FlowDepthModeMachine({ hysteresisV2: true })
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    // 빠른 걸음(1.95 m/s)으로 진입한 상태 — <1.6 m/s 5초 유지가 필요하다
    expect(step(m, 9000, 1.9, 100)).toBe('PRECISION') // 빠른 걸음 유지 중
    expect(step(m, 10000, 1.5, 100)).toBe('PRECISION') // fastBelowSince = 10000
    expect(step(m, 14999, 1.5, 100)).toBe('PRECISION')
    expect(step(m, 15000, 1.5, 100)).toBe('WALK')
  })

  it('이탈 배너 중 E 강제 유지 · 배너 해제 뒤 정상 상태 연속 5초 유예 후 F2 복귀', () => {
    const m = new FlowDepthModeMachine({ hysteresisV2: true })
    expect(step(m, 0, null, 100, 4, true)).toBe('PRECISION') // 배너 → E 강제
    expect(step(m, 10000, null, 100, 4, true)).toBe('PRECISION')
    // 배너 해제(t=20000) — 정상 상태(회전 멂 · 골목 한산 · 빠른 걸음 아님)
    expect(step(m, 20000, null, 100, 4, false)).toBe('PRECISION')
    expect(step(m, 24999, null, 100, 4, false)).toBe('PRECISION') // 유예 4.999초 < 5초
    expect(step(m, 25000, null, 100, 4, false)).toBe('WALK') // 정상 상태 5초 → F2 복귀
  })

  it('롤백(기본) 머신은 v1.3.1 — 최소 체류 3초 · 배너 입력 무시', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    expect(step(m, 3000, null, 45)).toBe('WALK')
    const m2 = new FlowDepthModeMachine()
    expect(step(m2, 0, 1.3, 100, 4, true)).toBe('WALK') // 배너는 모드에 영향 없음(v1.3.1: 렌더러가 E)
  })

  it('plugin — 이탈 배너가 뜨면 flowDepthMode 가 E(PRECISION) · 배너 해제 뒤에도 5초 동안 E 유지', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    await s.walk(0, 0, 2, 2.5, 0, 90)
    // 이탈 — 북쪽 25m 평행선
    let e = 5
    let off = false
    for (let i = 0; i < 8 && !off; i++) {
      s.advance(1000)
      e += 2.5
      const [la, lo] = offset(e, 25)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(15)
      off = s.plugin.snapshot().routeOffRoute === true
    }
    expect(off).toBe(true)
    s.advance(1000)
    await s.p.renderPage()
    await sleep(20)
    expect(s.p.flowDepthMode).toBe('PRECISION')
    expect(s.plugin.snapshot().flowDepthRenderer).toBe('E')
  })
})

// ============================================================================ P0-4 배너 거리 · 화살표 히스테리시스
describe('v1.3.2 P0-4 bannerHysteresis — 거리 2m/3m · 화살표 ±30°·1초(60°↑ 즉시)', () => {
  it('5m 구간 경계 ±2m 히스테리시스 — 경계 흔들림에 문구가 떨지 않는다', () => {
    const q = new BannerDistanceQuantizer()
    expect(q.quantize(40)).toBe(40)
    // 40↔45 경계 42.5 + 2m = 44.5 — 44.5 까지 유지, 넘으면 45
    expect(q.quantize(42)).toBe(40)
    expect(q.quantize(44.5)).toBe(40)
    expect(q.quantize(44.6)).toBe(45)
    // 45↔40 경계 42.5 − 2m = 40.5 — 40.5 이상은 45 유지, 아래로 내려가면 40
    expect(q.quantize(41)).toBe(45)
    expect(q.quantize(40.6)).toBe(45)
    expect(q.quantize(40.4)).toBe(40)
    // 멱등 — 같은 값을 반복해도 변하지 않는다
    expect(q.quantize(40.4)).toBe(40)
    expect(q.quantize(40.4)).toBe(40)
  })

  it('10m 구간 경계 ±3m · 100m 경계 3m/2m 히스테리시스', () => {
    // 10m 구간(≥100m): 중심 100, 다음 110 경계 105 + 3m = 108
    const q = new BannerDistanceQuantizer()
    expect(q.quantize(100)).toBe(100)
    expect(q.quantize(107.9)).toBe(100)
    expect(q.quantize(108.1)).toBe(110)
    // 110 → 100 경계 105 − 3m = 102
    expect(q.quantize(103)).toBe(110)
    expect(q.quantize(101.9)).toBe(100)
    // 100m 구간 전환: 10m(100) → 5m 로는 100−2=98 미만에서만
    expect(q.quantize(BANNER_DIST_FAR_THRESHOLD_M - 1)).toBe(100)
    expect(q.quantize(BANNER_DIST_FAR_THRESHOLD_M - 2.5)).toBe(95)
    // 5m 구간(95) → 10m 전환은 100+3m 이상에서
    const q2 = new BannerDistanceQuantizer()
    expect(q2.quantize(95)).toBe(95)
    expect(q2.quantize(102)).toBe(95) // 100+3 미만 → 5m 구간 유지
    expect(q2.quantize(103.1)).toBe(100)
  })

  it('8방향 화살표 ±30° 히스테리시스 — 경계 흔들림(22.5~52.5°)은 유지 · 52.5~60° 는 1초 유지 후 · 60°↑ 즉시', () => {
    const h = new RejoinArrowHysteresis()
    expect(h.update(0, 0)).toBe('↑')
    // 30° — 8방향 경계(22.5°)를 넘었지만 여유각 30° 안(≤52.5°) → 유지
    expect(h.update(30, 100)).toBe('↑')
    expect(h.update(52.5, 200)).toBe('↑')
    // 55° — 52.5 < 55 < 60 → 후보. 첫 관측은 유지, 1초 유지되면 전환
    expect(h.update(55, 1000)).toBe('↑')
    expect(h.update(55, 1000 + BANNER_ARROW_HOLD_MS - 1)).toBe('↑')
    expect(h.update(55, 1000 + BANNER_ARROW_HOLD_MS)).toBe('↗')
    // 이제 중심은 45° — 45° 기준 ±52.5 안이면 유지
    expect(h.update(97, 3000)).toBe('↗')
    // 60°↑ 큰 방향 변화는 즉시 — 45° 중심에서 110°(차 65°) → → (90°)
    expect(h.update(110, 3001)).toBe('→')
    // 반대 전환(160° 차)도 즉시 — 90° 중심에서 290° → ← (270°)
    expect(h.update(290, 3002)).toBe('←')
  })

  it('plugin — 이탈 배너 거리·화살표 히스테리시스 상태 사용 · 롤백(bannerHysteresis=false)은 v1.3.1 양자화 그대로', async () => {
    const s = await setup({ autoReroute: false })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    await s.walk(0, 0, 2, 2.5, 0, 90)
    let e = 5
    let off = false
    for (let i = 0; i < 8 && !off; i++) {
      s.advance(1000)
      e += 2.5
      const [la, lo] = offset(e, 25)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(15)
      off = s.plugin.snapshot().routeOffRoute === true
    }
    expect(off).toBe(true)
    s.advance(1000)
    await s.p.renderPage()
    await sleep(20)
    const banner = s.plugin.snapshot().routeBanner
    expect(banner).toContain('경로 이탈')
    expect(s.p.bannerDistQuantizer.value).not.toBeNull()
    expect(s.p.bannerArrowHysteresis.current).not.toBeNull()
    // 정규화된 거리도 5m 단위
    expect(s.p.bannerDistQuantizer.value % 5).toBe(0)

    // 롤백 — 히스테리시스 상태를 쓰지 않는다
    const leg = await setup({ autoReroute: false, flags: { bannerHysteresis: false } })
    await leg.toMove()
    expect(await leg.routeIt()).toBe('routed')
    await leg.walk(0, 0, 2, 2.5, 0, 90)
    let e2 = 5
    let off2 = false
    for (let i = 0; i < 8 && !off2; i++) {
      leg.advance(1000)
      e2 += 2.5
      const [la, lo] = offset(e2, 25)
      leg.loc({ latitude: la, longitude: lo, heading: 90, timestamp: leg.nowMs() })
      await sleep(15)
      off2 = leg.plugin.snapshot().routeOffRoute === true
    }
    expect(off2).toBe(true)
    leg.advance(1000)
    await leg.p.renderPage()
    await sleep(20)
    expect(leg.plugin.snapshot().routeBanner).toContain('경로 이탈')
    expect(leg.p.bannerDistQuantizer.value).toBeNull()
    expect(leg.p.bannerArrowHysteresis.current).toBeNull()
  })
})

// ============================================================================ P0-5 적응형 약도 간격 + 5m 재기준
describe('v1.3.2 P0-5 adaptiveSketchInterval — 정지 생략 · 5s/4s/3s · 재기준 5m · 출발 즉시', () => {
  const on = { master: true, adaptiveSketchInterval: true }
  const ctx = (s: RenderScheduler, nowMs: number, o: { paused?: boolean; speed?: number | null; reliable?: boolean; ttc?: number | null }) =>
    s.setSketchAdaptiveContext({
      nowMs,
      paused: o.paused === true,
      speedMps: o.speed ?? null,
      speedReliable: o.reliable !== false,
      ttcSec: o.ttc ?? null,
    })

  it('페이스별 간격 — 일반 도보 4,000 · 저속 5,000 · 빠른 걸음(≥1.9)/TTC≤5초 3,000 · 정지 생략(∞)', () => {
    const s = new RenderScheduler({}, { stability: on })
    ctx(s, 0, { speed: 1.3 })
    expect(s.sketchPace()).toBe('walk')
    expect(s.sketchIntervalMs()).toBe(4000)
    ctx(s, 1000, { speed: 0.6 })
    expect(s.sketchPace()).toBe('slow')
    expect(s.sketchIntervalMs()).toBe(5000)
    ctx(s, 2000, { speed: 1.9 })
    expect(s.sketchPace()).toBe('fast')
    expect(s.sketchIntervalMs()).toBe(3000)
    // 일반 도보라도 TTC ≤ 5초면 3,000ms
    ctx(s, 3000, { speed: 1.3, ttc: 4.5 })
    expect(s.sketchPace()).toBe('fast')
    expect(s.sketchIntervalMs()).toBe(3000)
    ctx(s, 4000, { speed: 1.3, ttc: 5.1 })
    expect(s.sketchPace()).toBe('walk')
    // 정지(위치 변화 없음) → 생략
    ctx(s, 5000, { paused: true })
    expect(s.sketchPace()).toBe('stop')
    expect(s.sketchIntervalMs()).toBe(Infinity)
    ctx(s, 6000, { speed: 0.2 })
    expect(s.sketchPace()).toBe('stop')
    expect(s.sketchIntervalMs()).toBe(Infinity)
  })

  it('정지 중에는 위치 이동만으로 재기준하지 않는다(생략) · 내용 변화 프레임은 5초 티어로 1장', () => {
    const s = new RenderScheduler({ sketchMoveM: 5 }, { stability: on })
    const a = (lon: number, over: Record<string, unknown> = {}) => ({
      lat: BASE.lat, lon, headingDeg: 0, spanM: 300, modal: 'straight' as const, facilityId: 'osm:n1',
      routeRevision: 1, nextStepIndex: null, offRoute: false, arrived: false, roadTag: 'R1D', ...over,
    })
    const prev = a(BASE.lon)
    ctx(s, 0, { paused: true })
    expect(s.needsReanchor(prev, a(BASE.lon + 12 * LON_PER_M))).toBe(false) // 12m 이동인데도 생략
    // 내용 변화(배너 문구)는 정지 중에도 재기준
    expect(s.needsReanchor(prev, a(BASE.lon, { bannerText: '경로 이탈 25m · 복귀 방향으로 ↑' }))).toBe(true)
    // 정지 중 내용 변화 프레임 — 5초 티어
    s.markSketchSent(1000)
    expect(s.sketchDue(1000 + 60000)).toBe(false) // 내용 변화 없음 → 생략
    s.noteSketchAnchorChanged()
    expect(s.sketchIntervalMs()).toBe(5000)
    expect(s.sketchDue(1000 + 4999)).toBe(false)
    expect(s.sketchDue(1000 + 5000)).toBe(true)
    // 보낸 뒤에는 다시 생략
    s.markSketchSent(1000 + 5000)
    expect(s.sketchDue(1000 + 5000 + 60000)).toBe(false)
  })

  it('위치 재기준 5m — 4.9m 는 유지 · 5m 이상 재기준 · 롤백(플래그 없음)은 3m', () => {
    const s = new RenderScheduler({ sketchMoveM: 5 }, { stability: on })
    const p = {
      lat: BASE.lat, lon: BASE.lon, headingDeg: 0, spanM: 300, modal: 'straight' as const, facilityId: 'osm:n1',
      routeRevision: 1, nextStepIndex: null, offRoute: false, arrived: false, roadTag: 'R1D',
    }
    ctx(s, 0, { speed: 1.3 })
    expect(s.needsReanchor(p, { ...p, lon: p.lon + 4.9 * LON_PER_M })).toBe(false)
    expect(s.needsReanchor(p, { ...p, lon: p.lon + 5.1 * LON_PER_M })).toBe(true)
    // 레거시(적응형 OFF) — 3m 이상
    const legacy = new RenderScheduler({ sketchMoveM: 3 })
    expect(legacy.needsReanchor(p, { ...p, lon: p.lon + 3.1 * LON_PER_M })).toBe(true)
  })

  it('출발 감지 — 즉시 첫 프레임(간격 시계 초기화) · 정지 후 5,000ms 유예 · 유예 지나면 도보 4,000ms', () => {
    const s = new RenderScheduler({}, { stability: on })
    s.markSketchSent(1000)
    ctx(s, 2000, { paused: true })
    expect(s.sketchDue(10000)).toBe(false) // 정지 — 생략
    // 출발(t=10000) — 첫 프레임 즉시
    s.noteSketchDeparture(10000)
    expect(s.sketchDue(10000)).toBe(true)
    s.markSketchSent(10000)
    // 정지 후 유예 5초 — 속도가 1.3 이어도 5,000ms
    ctx(s, 10500, { speed: 1.3 })
    expect(s.sketchPace()).toBe('slow')
    expect(s.sketchIntervalMs()).toBe(5000)
    expect(s.sketchDue(14999)).toBe(false)
    expect(s.sketchDue(15000)).toBe(true)
    // 유예가 끝나면 일반 도보 4,000ms
    ctx(s, 16000, { speed: 1.3 })
    expect(s.sketchPace()).toBe('walk')
    expect(s.sketchIntervalMs()).toBe(4000)
    s.markSketchSent(16000)
    expect(s.sketchDue(19999)).toBe(false)
    expect(s.sketchDue(20000)).toBe(true)
  })

  it('plugin — 기본 ON: 재기준 5m · 도보 4,000ms · 롤백 sketchStabilityV2=false → v1.3.1(3m · 3,000ms · 하트비트 2,000ms)', async () => {
    const onP = await setup()
    expect(onP.p.scheduler.intervals.sketchMoveM).toBe(5)
    await onP.toMove()
    await onP.walk(0, 0, 5, 1.3, 0, 90) // 1.3m/s 도보
    expect(onP.p.scheduler.adaptiveSketchOn()).toBe(true)
    expect(onP.plugin.snapshot().sketchPace).toBe('walk')
    expect(onP.plugin.snapshot().sketchIntervalMs).toBe(4000)
    expect(onP.plugin.snapshot().sketchHeartbeatIntervalMs).toBe(4000)

    const off = await setup({ flags: { sketchStabilityV2: false } })
    expect(off.p.scheduler.intervals.sketchMoveM).toBe(3)
    await off.toMove()
    expect(off.p.scheduler.adaptiveSketchOn()).toBe(false)
    expect(off.plugin.snapshot().sketchIntervalMs).toBe(3000)
    expect(off.plugin.snapshot().sketchHeartbeatIntervalMs).toBe(2000)
    expect(off.p.scheduler.heartbeatSeparate()).toBe(false)
  })

  it('plugin — 정지(위치 변화 없음) 뒤 출발하면 첫 프레임이 간격과 무관하게 즉시 나간다', async () => {
    const s = await setup()
    await s.toMove()
    // 먼저 이동(2.5m/s · 2초: (0,0)→(2.5,0)) — 추정기가 moving 이 된다 · 앵커는 0m 그대로(2.5m < 5m)
    await s.walk(0, 0, 2, 2.5, 0, 90)
    const n0 = sketchImages(s.fb).length
    // 정지 — 같은 자리(2.5m) fix 를 7초 반복 → 추정기 stationary(paused)
    for (let i = 0; i < 7; i++) {
      s.advance(1000)
      const [la, lo] = offset(2.5, 0)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(10)
    }
    expect(s.plugin.snapshot().navPaused).toBe(true)
    expect(s.p.scheduler.sketchPace()).toBe('stop')
    // 정지 중 — 미세 지터(0.5m)로는 새 약도가 나가지 않는다(위치 재기준 생략)
    for (let i = 0; i < 4; i++) {
      s.advance(1000)
      const [la, lo] = offset(i % 2 === 0 ? 3.0 : 2.5, 0)
      s.loc({ latitude: la, longitude: lo, accuracy: 10, heading: 90, timestamp: s.nowMs() })
      await sleep(10)
    }
    expect(sketchImages(s.fb).length).toBe(n0)
    // 출발 — 1초에 1.5m 이동(신뢰 속도 ≥0.8, 도보 저속 페이스) → 출발 감지로 간격 시계 초기화
    s.advance(1000)
    {
      const [la, lo] = offset(4.0, 0)
      s.loc({ latitude: la, longitude: lo, heading: 90, timestamp: s.nowMs() })
      await sleep(15)
    }
    expect(s.p.sketchWasStopped).toBe(false) // 출발 감지됨
    expect((s.p.scheduler as any).lastSketchAt).toBe(-Infinity) // 첫 프레임 즉시(간격 시계 초기화)
    expect(s.p.scheduler.sketchDue(s.nowMs())).toBe(true)
    expect(s.p.scheduler.sketchPace()).toBe('slow')
    expect(s.p.scheduler.sketchIntervalMs()).toBe(5000) // 정지 후 유예 5초(도보 4초보다 느리다)
    // 이어서 5m 재기준을 넘는 fix(추정 위치 ≥5m)에서 첫 프레임이 바로 나간다(정지 후 유예 중이라도 첫 프레임 즉시)
    await s.walk(5.5, 0, 1, 1.5, 0, 90)
    await s.walk(7.0, 0, 1, 1.5, 0, 90)
    await sleep(20)
    expect(sketchImages(s.fb).length).toBeGreaterThan(n0)
  })
})

// ============================================================================ 항목별 롤백 플래그
describe('v1.3.2 항목별 롤백 플래그 — 개별 OFF 는 그 항목만 v1.3.1 동작', () => {
  it('fixedDialLayout 외 항목 OFF 는 다른 항목에 영향을 주지 않는다', async () => {
    const s = await setup({ flags: { fixedDialLayout: false } })
    expect(s.p.scheduler.intervals.sketchMoveM).toBe(5)
    expect(s.p.scheduler.adaptiveSketchOn()).toBe(true)
    expect(s.p.scheduler.sketchHeartbeatIntervalMs()).toBe(4000)
    expect(s.p.scheduler.heartbeatSeparate()).toBe(true)
    expect((s.p as any).flowDepthMachine.hysteresisV2).toBe(true)
  })

  it('flowDepthHysteresis=false → 머신이 v1.3.1(최소 3초 · 배너 무시) · adaptiveSketchInterval=false → 3m', async () => {
    const s = await setup({ flags: { flowDepthHysteresis: false, adaptiveSketchInterval: false } })
    expect((s.p as any).flowDepthMachine.hysteresisV2).toBe(false)
    expect((s.p as any).flowDepthMachine.minDwellMs).toBe(3000)
    expect(s.p.scheduler.intervals.sketchMoveM).toBe(3)
    expect(s.p.scheduler.adaptiveSketchOn()).toBe(false)
    expect(s.p.scheduler.sketchHeartbeatIntervalMs()).toBe(4000)
    expect(s.p.scheduler.heartbeatSeparate()).toBe(true)
  })

  it('heartbeatDecoupled=false → 하트비트 2,000ms · urgentBudgetReserved=false → 긴급 버킷 경유(v1.3.1)', async () => {
    const a = await setup({ flags: { heartbeatDecoupled: false } })
    expect(a.p.scheduler.sketchHeartbeatIntervalMs()).toBe(2000)
    expect(a.p.scheduler.heartbeatSeparate()).toBe(true)
    const b = await setup({ flags: { urgentBudgetReserved: false } })
    expect(b.p.scheduler.sketchHeartbeatIntervalMs()).toBe(4000)
    expect(b.p.scheduler.heartbeatSeparate()).toBe(false)
  })
})
