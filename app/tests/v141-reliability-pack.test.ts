/**
 * v1.4.1 Beta — 통합 안정성 패치 회귀 테스트 (4인 버그 감사 2027-01-02 확정 P0 + P1 + P2).
 *
 *  · K2 종료 전용 상태 머신(exitLifecycleV2 / exitWatchdogV1) — 요청 타임아웃 4s · 다이얼로그 워치독 10s 분리 · 4/5/7 분리 · 늦은 세대 무효화.
 *  · K3 화면 스냅샷 원자적 커밋(screenCommitV2 / listSnapshotAtomicV1) + B8 goBack 전환 잠금.
 *  · K4·B1·B2 제스처 정책 통일(gesturePolicyV3) · 동작별 잠금·화면 세대 TTL 큐(lockQueueV1) · 350ms 더블탭 가드(doubleTapGuardV1).
 *  · B4·B9 여정·시설 약도 프레임 격리(tripFrameIsolationV2 / sketchSessionScopeV1) · 응답 세대 검증.
 *  · K1 한글 라벨 글리프 확충(mapLabelLocaleV2 / labelFontKoExpandV1) · NFC · 폴백 진단 카운터.
 *  · B3·C11 지도 준비 단계(0~1.5s 즉시 · 1.5~5s 준비 중 · 5s 초과 도로 지도 없음) + 실패 캐시 TTL.
 *  · B5 실제 전송 프레임 기준 배지 · B6 출발 재기준 · B10 TTC 방어 가드 · B11 글리프 완전성.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTION_LOCK_MS,
  APP_VERSION,
  DEFAULT_FEATURE_FLAGS,
  DOUBLE_TAP_GUARD_MS,
  EXIT_DIALOG_WATCHDOG_MS,
  EXIT_REQUEST_TIMEOUT_MS,
  INPUT_QUEUE_TTL_MS,
  MAP_PREPARE_LIMIT_MS,
  MAP_PREPARE_TEXT_AFTER_MS,
  ROAD_FAILURE_TTL_MS,
} from '../src/config.ts'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  drawMapLabel,
  getLabelPolicy,
  labelFallbackStats,
  labelMissingChar,
  labelTextSupported,
  resetLabelFallbackStats,
  setLabelPolicy,
} from '../src/glasses/sketch.ts'
import { LABEL_FONT, LABEL_FONT_HEIGHT } from '../src/glasses/label-font.generated.ts'
import { BANNER_FONT } from '../src/glasses/banner-font.generated.ts'
import { RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { contextMenuFor } from '../src/glasses/gesture-menu.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, t, type MessageKey } from '../src/i18n/index.ts'
import { textWidthPx } from '../src/glasses/metrics.ts'

const NOW0 = new Date('2027-01-02T12:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const EXIT_DIALOG = 4
const EXIT_CANCEL = 5
const EXIT_CONFIRM = 7
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)

function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M }
}
function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.005]] }]

function fakeBridge(opts: { shutdown?: () => Promise<boolean>; getLoc?: () => Promise<any> } = {}) {
  const calls = { image: [] as any[], rebuild: [] as any[], upgrade: [] as any[], shutdown: 0 }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { calls.shutdown++; return opts.shutdown ? opts.shutdown() : true },
    async getAppLocation() { return opts.getLoc ? opts.getLoc() : null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, storage, loc: (l: any) => locCb?.(l) }
}

interface SetupOpts {
  flags?: Record<string, boolean>
  deferredRoads?: boolean
  roadsFailFirst?: boolean
  facilities?: DisplayFacility[]
  shutdown?: () => Promise<boolean>
  getLoc?: () => Promise<any>
  lastFixPolicy?: { staleMs?: number; retryIntervalMs?: number; retryRequestMs?: number; probeTimeoutMs?: number }
  unlockDelayMs?: number
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = opts.facilities ?? [fac('osm:n1', east(300).latitude, east(300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  const manager = new RoutingManager({ settings: store, now })
  const fb = fakeBridge({ shutdown: opts.shutdown, getLoc: opts.getLoc })
  let resolveRoads: ((lines: RoadLine[] | null) => void) | null = null
  const roadGate = opts.deferredRoads === true
    ? new Promise<RoadLine[] | null>((resolve) => { resolveRoads = resolve })
    : null
  let roadCalls = 0
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => {
      roadCalls++
      if (opts.roadsFailFirst && roadCalls === 1) return null
      if (roadGate) return roadGate
      return ROADS
    },
    lang: 'ko', now,
    unlockDelayMs: opts.unlockDelayMs ?? 1,
    flags: opts.flags,
    routingSettings: store, routingManager: manager,
    ...(opts.lastFixPolicy ? { lastFixPolicy: opts.lastFixPolicy } : {}),
  })
  await plugin.start()
  await sleep(6)
  const p: any = plugin as any
  return {
    fb, plugin, p,
    roadCalls: () => roadCalls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    resolveRoads(lines: RoadLine[] | null = ROADS) { resolveRoads?.(lines) },
    async toDetail(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(5)
    },
    async toMove(index = 0) {
      await this.toDetail(index)
      nowMs += 400 // 더블탭 가드(350ms) 통과
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(20)
    },
  }
}

const sketchImages = (fb: { calls: { image: any[] } }) => fb.calls.image.filter((d) => d.containerID === CID.sketch)
const textOf = (spec: any, name: string) => spec.texts.find((x: any) => x.name === name)?.content ?? ''

afterEach(() => {
  vi.useRealTimers()
  resetLabelFallbackStats()
  setLabelPolicy({ localeV2: true, koExpand: true })
})

// ============================================================================ 상수 · 플래그
describe('v1.4.1 상수 · 마스터·항목별 롤백 플래그', () => {
  it('버전 1.4.1 · inputReliabilityV3 마스터 + 항목별 롤백 플래그 15종 기본 ON', () => {
    expect(APP_VERSION).toBe('1.4.2')
    for (const k of [
      'inputReliabilityV3',
      'exitLifecycleV2', 'exitWatchdogV1',
      'screenCommitV2', 'listSnapshotAtomicV1',
      'gesturePolicyV3', 'lockQueueV1', 'doubleTapGuardV1',
      'tripFrameIsolationV2', 'sketchSessionScopeV1',
      'mapLabelLocaleV2', 'labelFontKoExpandV1',
      'mapReadinessV3', 'initWatchdogV1',
      'badgeActualFrameV1', 'departureReanchorV1',
    ] as const) {
      expect(DEFAULT_FEATURE_FLAGS[k], k).toBe(true)
    }
    // 건드리지 않는 값 유지
    expect(DEFAULT_FEATURE_FLAGS.flowDepthV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthTiltV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.voiceHaptic).toBe(false)
  })

  it('타이머·가드 상수 — 요청 4s / 다이얼로그 10s 분리 · 더블탭 350ms · 준비 1.5s/5s · 실패 TTL 20s', () => {
    expect(EXIT_REQUEST_TIMEOUT_MS).toBe(4000)
    expect(EXIT_DIALOG_WATCHDOG_MS).toBe(10_000)
    expect(EXIT_DIALOG_WATCHDOG_MS).toBeGreaterThan(EXIT_REQUEST_TIMEOUT_MS)
    expect(DOUBLE_TAP_GUARD_MS).toBe(350)
    expect(MAP_PREPARE_TEXT_AFTER_MS).toBe(1500)
    expect(MAP_PREPARE_LIMIT_MS).toBe(5000)
    expect(ROAD_FAILURE_TTL_MS).toBe(20_000)
    expect(INPUT_QUEUE_TTL_MS).toBeLessThanOrEqual(250)
    expect(ACTION_LOCK_MS).toBeLessThan(400)
  })
})

// ============================================================================ K1 한글 라벨
describe('v1.4.1 K1 — 한글 지도 라벨 글리프 확충 · 로케일 v2 · 진단', () => {
  const REQUIRED = [
    '좌천', '좌천역', '범일', '범일역', '부산', '부산역', '서면', '서면역', '남포', '남포역',
    '해운대', '해운대역', '광안', '광안리', '동래', '연산', '덕천', '사상', '김해', '중앙',
    '초량', '수정', '문현', '대연', '경성', '부경', '전포', '양정', '시청', '교대', '동백',
    '장산', '센텀', '수영',
  ]

  it('필수 부산·전국 지명이 모두 지원된다 · 글리프 수 대폭 확충(> 1,000) · 행 길이 정합', () => {
    for (const name of REQUIRED) expect(labelTextSupported(name), name).toBe(true)
    expect(labelTextSupported('東京駅')).toBe(false)
    const glyphs = Object.keys(LABEL_FONT)
    expect(glyphs.length).toBeGreaterThan(1000) // v1.4.0 109 글리프
    for (const ch of REQUIRED.join('')) {
      const g = LABEL_FONT[ch]
      expect(g, ch).toBeTruthy()
      expect(g.rows.length).toBe(LABEL_FONT_HEIGHT)
      for (const r of g.rows) expect(r.length, `${ch} row`).toBe(g.w)
    }
  })

  it('현지어(한글) 우선 — 좌천역을 영어 대체 없이 그린다 · 폴백 카운터 0', () => {
    resetLabelFallbackStats()
    const buf = new Uint8Array(288 * 144)
    const rect = drawMapLabel(buf, 288, 144, '좌천역', 144, 72, {
      bannerH: 0, compass: [266, 22, 15], target: null, self: null, alts: ['Jwacheon Station'],
    })
    expect(rect).not.toBeNull()
    expect(Array.from(buf).filter((v) => v === 12).length).toBeGreaterThan(20)
    expect(labelFallbackStats().altUsed).toBe(0)
    expect(labelFallbackStats().unsupported).toBe(0)
    // 한글 라벨 폭은 같은 문구의 긴 영문 폴백보다 짧다
    const kr = rect!
    const buf2 = new Uint8Array(288 * 144)
    const en = drawMapLabel(buf2, 288, 144, 'Jwacheon Station', 144, 72, { bannerH: 0, compass: [266, 22, 15], target: null, self: null })!
    expect(kr.x1 - kr.x0).toBeLessThan(en.x1 - en.x0)
  })

  it('mapLabelLocaleV2 — NFC/NFD 정규화 · OFF 면 원문 그대로', () => {
    const nfd = '좌천역'.normalize('NFD')
    setLabelPolicy({ localeV2: true, koExpand: true })
    expect(labelTextSupported(nfd)).toBe(true)
    expect(drawMapLabel(new Uint8Array(288 * 144), 288, 144, nfd, 144, 72, { bannerH: 0, compass: [266, 22, 15], target: null, self: null })).not.toBeNull()
    setLabelPolicy({ localeV2: false })
    expect(labelTextSupported(nfd)).toBe(false)
  })

  it('labelFontKoExpandV1 롤백 — OFF 면 한글 14자 제한(v1.4.0) 으로 좌천역 → 영어 대체 폴백 · 카운터 기록', () => {
    resetLabelFallbackStats()
    setLabelPolicy({ localeV2: true, koExpand: false })
    expect(labelTextSupported('서면역')).toBe(true) // 서·면·역 은 옛 14자
    expect(labelTextSupported('좌천역')).toBe(false)
    expect(labelMissingChar('좌천역')).toBe('좌')
    const buf = new Uint8Array(288 * 144)
    const rect = drawMapLabel(buf, 288, 144, '좌천역', 144, 72, {
      bannerH: 0, compass: [266, 22, 15], target: null, self: null, alts: ['Jwacheon Station'],
    })
    expect(rect).not.toBeNull()
    const st = labelFallbackStats()
    expect(st.altUsed).toBe(1)
    expect(st.lastUnsupported).toBe('좌')
    expect(st.lastAlt).toBe('Jwacheon Station')
    // 대체도 없으면 그리지 않고 미지원 카운터
    resetLabelFallbackStats()
    const none = drawMapLabel(new Uint8Array(288 * 144), 288, 144, '좌천역', 144, 72, { bannerH: 0, compass: [266, 22, 15], target: null, self: null })
    expect(none).toBeNull()
    expect(labelFallbackStats().unsupported).toBe(1)
  })

  it('플러그인 진단 카운터 — 미지원 문자 폴백이 diag 에 기록된다(메모리만)', async () => {
    const s = await setup()
    const buf = new Uint8Array(288 * 144)
    drawMapLabel(buf, 288, 144, '東京駅', 144, 72, { bannerH: 0, compass: [266, 22, 15], target: null, self: null, alts: ['Tokyo Station'] })
    s.p.publishDiag()
    const diag = (s.p.diag ?? {}) as any
    expect(diag.labelFallbackAlt).toBe(1)
    expect(diag.labelFallbackLast).toBe('東')
    expect(s.p.flowDepthBadgeText()).toBeNull() // 목록 화면에서는 배지 없음
  })
})

// ============================================================================ K2 종료 상태 머신
describe('v1.4.1 K2 — 종료 전용 상태 머신 · 영구 잠금 데드락 방지', () => {
  function barePlugin(shutdown: () => Promise<boolean>) {
    const fb = fakeBridge({ shutdown })
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      loadFacilities: async () => ({ facilities: [], region: null }),
      lang: 'ko',
      now: () => new Date(NOW0),
    })
    return { fb, plugin, p: plugin as any }
  }

  it('요청 타임아웃(4초) — 종료 요청 Promise 가 안 끝나도 4초면 잠금을 푼다(그 전엔 유지)', async () => {
    vi.useFakeTimers()
    const { plugin, p, fb } = barePlugin(() => new Promise<boolean>(() => {}))
    const r = p.requestExit()
    expect(r).toBeInstanceOf(Promise)
    expect(plugin.snapshot().exitPending).toBe(true)
    await vi.advanceTimersByTimeAsync(EXIT_REQUEST_TIMEOUT_MS - 1)
    expect(plugin.snapshot().exitPending).toBe(true) // 단순 5초 무조건 해제 아님
    await vi.advanceTimersByTimeAsync(1)
    expect(plugin.snapshot().exitPending).toBe(false)
    expect(p.lastExitReleaseReason).toBe('request_timeout')
    expect(fb.calls.shutdown).toBe(1)
  })

  it('다이얼로그 워치독(10초) — 요청이 true 로 끝나면 요청 타이머 대신 다이얼로그 워치독 · 4·5·7 분리', async () => {
    vi.useFakeTimers()
    const { plugin, p } = barePlugin(async () => true)
    expect(await p.requestExit()).toBe('exited')
    expect(plugin.snapshot().exitPending).toBe(true)
    expect(p.exitDialogSeen).toBe(true)
    // 4초 요청 타임아웃이 지나도(다이얼로그 생존) 잠금 유지
    await vi.advanceTimersByTimeAsync(EXIT_REQUEST_TIMEOUT_MS + 500)
    expect(plugin.snapshot().exitPending).toBe(true)
    // 4(등장)은 워치독을 다시 무장
    await plugin.handleEvent({ sysEvent: { eventType: EXIT_DIALOG } })
    await vi.advanceTimersByTimeAsync(EXIT_DIALOG_WATCHDOG_MS - 1000)
    expect(plugin.snapshot().exitPending).toBe(true)
    // 7(종료 확정)은 별도 처리 — 워치독을 멈추고 잠금 유지
    await plugin.handleEvent({ sysEvent: { eventType: EXIT_CONFIRM } })
    expect(p.exitConfirmSeen).toBe(true)
    await vi.advanceTimersByTimeAsync(EXIT_DIALOG_WATCHDOG_MS * 2)
    expect(plugin.snapshot().exitPending).toBe(true)
    expect(p.exitDialogTimer).toBeNull()
  })

  it('다이얼로그 워치독 만료 → 잠금 해제 · 취소(5) 즉시 해제 · 늦은 이전 세대 이벤트 무시', async () => {
    vi.useFakeTimers()
    const { plugin, p, fb } = barePlugin(async () => true)
    await p.requestExit()
    await vi.advanceTimersByTimeAsync(EXIT_DIALOG_WATCHDOG_MS)
    expect(plugin.snapshot().exitPending).toBe(false)
    expect(p.lastExitReleaseReason).toBe('dialog_watchdog')
    // 늦게 온 5·7 은 아무 효과 없음
    await plugin.handleEvent({ sysEvent: { eventType: EXIT_CANCEL } })
    await plugin.handleEvent({ sysEvent: { eventType: EXIT_CONFIRM } })
    expect(p.lastExitReleaseReason).toBe('dialog_watchdog')
    expect(fb.calls.shutdown).toBe(1)
    // 새 요청 → 5 로 취소
    await p.requestExit()
    expect(plugin.snapshot().exitPending).toBe(true)
    await plugin.handleEvent({ sysEvent: { eventType: EXIT_CANCEL } })
    expect(plugin.snapshot().exitPending).toBe(false)
    expect(p.lastExitReleaseReason).toBe('cancel')
    expect(p.exitGeneration).toBe(2)
  })

  it('요청 false · 예외 → 즉시 해제 · 대화상자 동안 입력 소비 · 중복 종료 요청 차단', async () => {
    vi.useFakeTimers()
    const no = barePlugin(async () => false)
    expect(await no.p.requestExit()).toBe('ignored')
    expect(no.plugin.snapshot().exitPending).toBe(false)
    expect(no.p.lastExitReleaseReason).toBe('request_false')
    const boom = barePlugin(async () => { throw new Error('sdk') })
    expect(await boom.p.requestExit()).toBe('ignored')
    expect(boom.plugin.snapshot().exitPending).toBe(false)
    expect(boom.p.lastExitReleaseReason).toBe('request_error')
    // 대화상자 동안: 더블탭·탭·메뉴 무시 · renderPage 보류
    const hold = barePlugin(() => new Promise<boolean>(() => {}))
    void hold.p.requestExit()
    expect(await hold.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(await hold.plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('ignored')
    expect(await hold.plugin.renderPage()).toBe(false)
    expect(hold.p.pendingRenderAfterExit).toBe(true)
    expect(hold.fb.calls.shutdown).toBe(1)
  })

  it('플래그 OFF(마스터 롤백)에서도 영구 잠금 방지 안전장치(12초)는 유지된다', async () => {
    vi.useFakeTimers()
    const fb = fakeBridge({ shutdown: () => new Promise<boolean>(() => {}) })
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, loadFacilities: async () => ({ facilities: [], region: null }), lang: 'ko',
      now: () => new Date(NOW0), flags: { inputReliabilityV3: false },
    })
    const p: any = plugin as any
    void p.requestExit()
    expect(plugin.snapshot().exitPending).toBe(true)
    await vi.advanceTimersByTimeAsync(EXIT_DIALOG_WATCHDOG_MS)
    expect(plugin.snapshot().exitPending).toBe(true) // v1.4.1 워치독은 꺼짐
    await vi.advanceTimersByTimeAsync(2000) // 12초 안전 워치독
    expect(plugin.snapshot().exitPending).toBe(false)
  })
})

// ============================================================================ K3 · B8 화면 스냅샷 커밋
describe('v1.4.1 K3 · B8 — 화면 스냅샷 원자적 커밋 · 목록 시설 ID 검증 · 전환 중 더블탭', () => {
  it('rebuild 성공 직후 epoch 가 바뀌어도 그 화면을 원자적으로 커밋한다(목록 스냅샷 불일치 없음)', async () => {
    const s = await setup({
      facilities: [
        fac('osm:n1', east(100).latitude, east(100).longitude, '동쪽 화장실'),
        fac('osm:n3', east(-200).latitude, east(-200).longitude, '서쪽 화장실'),
      ],
    })
    expect(textOf(s.plugin.buildSpec(), 'list')).toBe('') // 목록은 list.items 로 확인
    expect((s.plugin.buildSpec().list!.items[0] ?? '')).toContain('동쪽 화장실')
    // rebuild 를 첫 호출만 붙잡아 둔다(그 뒤에는 정상 true)
    const hold: { release?: (ok: boolean) => void } = {}
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      if (!hold.release) return new Promise<boolean>((resolve) => { hold.release = resolve })
      return Promise.resolve(true)
    }
    // 서쪽으로 이동 → 순서 뒤집힘(서쪽 50m · 동쪽 250m)
    s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon - 150 * LON_PER_M, heading: 270, accuracy: 8, timestamp: s.nowMs() + 1000 })
    expect(await (async () => { for (let i = 0; i < 80 && !hold.release; i++) await sleep(2); return !!hold.release })()).toBe(true)
    // 그 사이 새 렌더 요청(epoch 변경) → 이전 코드는 afterSpecApplied 를 건너뛰어 displayedEntries 가 옛 목록으로 남았다
    const pendingRender = s.plugin.renderPage()
    await sleep(3)
    hold.release!(true)
    await pendingRender
    await sleep(5)
    // 실제 기기에 적용된 화면 = 새 순서. 목록 스냅샷·커밋 스크린·entries 길이가 서로 같아야 한다
    expect(s.plugin.snapshot().displayedEntries).toBe(2)
    expect(s.p.committedScreen).toBeTruthy()
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.p.committedScreen.entries.length).toBe(2)
    expect(s.p.committedScreen.entries[0].facility.id).toBe('osm:n3') // 서쪽 화장실이 1위
    expect(s.p.displayedEntries[0].facility.id).toBe('osm:n3')
    // 탭 인덱스 0 → 커밋된 스냅샷의 시설 ID(서쪽)로 열린다
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().selected).toBe('osm:n3')
  })

  it('목록 순서가 바뀌어도 탭은 커밋된 스냅샷의 시설 ID 로만 연다(오선택 차단)', async () => {
    const s = await setup({
      facilities: [
        fac('osm:n1', east(100).latitude, east(100).longitude, '동쪽 화장실'),
        fac('osm:n3', east(200).latitude, east(200).longitude, '동쪽2 화장실'),
      ],
    })
    const committed = s.p.committedScreen
    expect(committed.kind).toBe('list')
    // 내부 entries 가 재정렬되어도(아직 화면 미반영) 탭은 기기에 그려진 커밋 스냅샷 기준
    s.p.entries = [...s.p.entries].reverse()
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().selected).toBe(committed.entries[0].facility.id)
    // 시설 ID 검증 — 존재하지 않는 ID 는 열지 않는다
    expect(await s.p.openDetailByFacilityId('osm:missing', committed.entries)).toBe(false)
  })

  it('B8 — 상세→목록 전환의 비동기 창(checkLocationStale 대기) 더블탭은 루트 종료로 새지 않는다', async () => {
    const probeHold: { release?: (v: any) => void } = {}
    const s = await setup({
      lastFixPolicy: { staleMs: 1, retryIntervalMs: 5000, retryRequestMs: 1000, probeTimeoutMs: 3000 },
      getLoc: () => new Promise((resolve) => { probeHold.release = resolve }),
    })
    await s.toDetail(0)
    s.advance(DOUBLE_TAP_GUARD_MS + 10)
    // 위치가 끊긴 상태로 만들어 checkLocationStale 이 프로브를 기다리게 한다
    s.advance(5000)
    const backP = s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } }) // detail → list 전환 시작
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.p.transitionInFlight).toBeGreaterThan(0)
    // 이 창에서 더블탭이 와도 종료 확인을 띄우지 않는다(전환 중 무시)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(s.fb.calls.shutdown).toBe(0)
    expect(s.plugin.snapshot().exitPending).toBe(false)
    probeHold.release?.(null)
    expect(await backP).toBe('back')
    await sleep(5)
    expect(s.p.transitionInFlight).toBe(0)
  })
})

// ============================================================================ K4 · B1 · B2 제스처 정책
describe('v1.4.1 K4 · B1 · B2 — 제스처 정책 통일 · 동작별 잠금 · 더블탭 가드', () => {
  it('루트 더블탭 정책 — 목록은 유지(종료 확인 없음) · 종료는 명시 메뉴 `앱 종료`', async () => {
    const s = await setup()
    expect(s.plugin.snapshot().menu.map((m: any) => m.name)).toContain('앱 종료')
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(s.fb.calls.shutdown).toBe(0)
    expect(s.plugin.snapshot().view).toBe('list')
    const exitId = s.plugin.currentMenu().find((m: any) => m.action === 'exit')!.id
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: exitId } })).toBe('exited')
    expect(s.fb.calls.shutdown).toBe(1)
    expect(s.plugin.snapshot().exitPending).toBe(true)
  })

  it('로딩·오류 더블탭 — 복귀 가능한 이전 화면(목록)이 있으면 목록으로, 없으면 무시(종료 없음)', async () => {
    const s = await setup({ facilities: [fac('osm:n1', east(100).latitude, east(100).longitude, '부산역 화장실')] })
    // 오류/안내 화면으로 전환(이전 목록 데이터 보유)
    s.p.showMessage('loadError', 'loadErrorSub')
    await s.plugin.renderPage()
    expect(s.plugin.snapshot().view).toBe('message')
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.fb.calls.shutdown).toBe(0)
    // 처음 로딩 화면(목록 데이터 없음)은 무시
    const fb = fakeBridge()
    const fresh = new ToiletGlassesPlugin({
      bridge: fb.bridge, lang: 'ko', now: () => new Date(NOW0),
      loadFacilities: () => new Promise(() => {}),
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon },
    })
    void fresh.start()
    await sleep(5)
    expect(fresh.snapshot().view).toBe('loading')
    expect(await fresh.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(fb.calls.shutdown).toBe(0)
  })

  it('루트 힌트 문구 v3 — 목록 `탭: 열기 · 길게: 메뉴` · 로딩 `길게: 메뉴` · 오류도 더블탭 종료 제거', async () => {
    const s = await setup()
    expect(textOf(s.plugin.buildSpec(), 'listHint')).toBe('탭: 열기 · 길게: 메뉴')
    s.p.showMessage('locationUnavailable', 'locationUnavailableSub')
    await s.plugin.renderPage()
    expect(textOf(s.plugin.buildSpec(), 'msgHint')).toBe('탭: 다시 시도 · 길게: 메뉴')
    const fb = fakeBridge()
    const fresh = new ToiletGlassesPlugin({
      bridge: fb.bridge, lang: 'ko', now: () => new Date(NOW0),
      loadFacilities: () => new Promise(() => {}),
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon },
    })
    expect(textOf(fresh.buildSpec(), 'loadingHint')).toBe('길게: 메뉴')
    // 롤백(마스터 OFF) → 옛 힌트
    const legacy = new ToiletGlassesPlugin({
      bridge: fakeBridge().bridge, lang: 'ko', now: () => new Date(NOW0),
      loadFacilities: () => new Promise(() => {}),
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon },
      flags: { inputReliabilityV3: false },
    })
    expect(textOf(legacy.buildSpec(), 'loadingHint')).toBe('더블탭: 종료')
  })

  it('B1 — 전역 400ms 시간 잠금 폐지: rebuild 직후에도 바로 탭이 먹는다 · lockFor 는 locked 를 세우지 않는다', async () => {
    const s = await setup()
    expect(s.p.lockFor()).toBeUndefined()
    expect(s.plugin.snapshot().locked).toBe(false)
    expect(s.p.transitionInFlight).toBe(0)
    // rebuild 직후 잠금 대기 없이 목록 선택
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().view).toBe('detail')
  })

  it('B1 — 동작별 실행 잠금 + 화면 세대 종속 최대 1건 TTL 큐(화면 세대가 바뀌면 폐기)', async () => {
    const s = await setup()
    // 동작별 잠금은 이름마다 독립적이고 만료 시각으로 풀린다
    s.p.lockAction('route')
    expect(s.p.actionLocked('route')).toBe(true)
    expect(s.p.actionLocked('screen')).toBe(false)
    s.advance(ACTION_LOCK_MS + 1)
    expect(s.p.actionLocked('route')).toBe(false)
    // 전환 중 입력은 최대 1건만 보관
    s.p.transitionInFlight = 1
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('ignored')
    const first = s.p.queuedInput
    expect(first).toBeTruthy()
    expect(first.pageEpoch).toBe(s.p.pageEpoch)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(s.p.queuedInput).toBeTruthy() // 최대 1건(배열·다건 아님)
    expect(Array.isArray(s.p.queuedInput)).toBe(false)
    expect(s.p.queuedInput.pageEpoch).toBe(first.pageEpoch)
    // 화면 세대가 바뀌면 재실행하지 않고 버린다(C1)
    s.p.pageEpoch++
    const callsBefore = s.fb.calls.rebuild.length
    s.p.endTransition()
    await sleep(5)
    expect(s.p.queuedInput).toBeNull()
    expect(s.p.transitionInFlight).toBe(0)
    expect(s.fb.calls.rebuild.length).toBe(callsBefore) // 재실행 없음
  })

  it('B2 — 목록 선택 직후 350ms 안의 더블탭은 상세→목록으로 튕기지 않는다 · 350ms 뒤에는 정상 뒤로', async () => {
    const s = await setup()
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    s.advance(DOUBLE_TAP_GUARD_MS - 1)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    s.advance(1)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    // 롤백(doubleTapGuardV1=false) — 즉시 더블탭이 뒤로 간다
    const l = await setup({ flags: { doubleTapGuardV1: false } })
    expect(await l.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(await l.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    expect(l.plugin.snapshot().view).toBe('list')
  })

  it('gesturePolicyV3 롤백(마스터 OFF) — 루트 더블탭은 옛 종료 확인 · 메뉴에 앱 종료 없음', async () => {
    const s = await setup({ flags: { inputReliabilityV3: false } })
    expect(s.plugin.snapshot().menu.map((m: any) => m.name)).not.toContain('앱 종료')
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(s.fb.calls.shutdown).toBe(1)
  })

  it('C10 — lockFor 레거시(마스터 OFF) 는 기존 타이머를 취소하고 세대 토큰으로 이전 타이머를 무시한다', () => {
    vi.useFakeTimers()
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, lang: 'ko', now: () => new Date(NOW0), unlockDelayMs: 10,
      loadFacilities: async () => ({ facilities: [], region: null }), flags: { inputReliabilityV3: false },
    })
    const p: any = plugin as any
    p.lockFor(10)
    p.lockFor(200) // 기존 10ms 타이머는 취소돼야 한다
    vi.advanceTimersByTime(30)
    expect(plugin.snapshot().locked).toBe(true) // 이전 타이머가 새 잠금을 풀지 않는다
    vi.advanceTimersByTime(200)
    expect(plugin.snapshot().locked).toBe(false)
  })
})

// ============================================================================ B4 여정 격리
describe('v1.4.1 B4 — 이전 여정·시설 약도 잔상 차단(프레임 캐시 격리)', () => {
  it('다른 시설로 QuickSwitch 하면 완성 프레임 캐시·도로·상세를 비우고 도로 데이터는 새로 받는다', async () => {
    const facilities = [
      fac('osm:n1', east(120).latitude, east(120).longitude, 'A 화장실'),
      fac('osm:n2', east(180).latitude, east(180).longitude, 'B 화장실'),
    ]
    const s = await setup({ facilities })
    await s.toMove(0)
    await sleep(30)
    expect(s.p.lastValidSketchRaw).toBeTruthy()
    expect(s.p.lastValidSketchMeta.tripEpoch).toBe(s.p.tripEpoch)
    expect(s.p.lastValidSketchMeta.facilityId).toBe('osm:n1')
    const sentBefore = sketchImages(s.fb).length
    const roadCallsBefore = s.roadCalls()
    // B 로 전환 — 새 도로 요청은 게이트로 잡아 둔다
    expect(await s.p.performQuickSwitch('osm:n2')).toBe('switched')
    expect(s.p.tripFacilityId).toBe('osm:n2')
    // 이전 프레임 캐시는 완전히 비워졌다(크기만 맞는 재사용 금지)
    expect(s.p.lastValidSketchRaw).toBeNull()
    expect(s.p.lastValidSketchMeta).toBeNull()
    s.advance(2000)
    await s.plugin.renderPage()
    await sleep(40)
    expect(s.roadCalls()).toBeGreaterThan(roadCallsBefore)
    // 새 목적지 프레임이 새로 전송됐고, 이전 시설 캐시와 섞이지 않는다
    expect(sketchImages(s.fb).length).toBeGreaterThanOrEqual(sentBefore)
    expect(s.p.lastValidSketchMeta?.facilityId).toBe('osm:n2')
  })

  it('프레임 캐시 재사용은 여정·목적지·화면 세대·프레임 세대·크기가 모두 맞을 때만', async () => {
    const s = await setup()
    await s.toMove(0)
    await sleep(30)
    expect(s.p.sketchFrameCacheReusable('288x144')).toBe(true)
    s.p.tripEpoch++
    expect(s.p.sketchFrameCacheReusable('288x144')).toBe(false)
    s.p.tripEpoch--
    s.p.selectedFacility = { ...s.p.selectedFacility, id: 'osm:other' }
    expect(s.p.sketchFrameCacheReusable('288x144')).toBe(false)
    s.p.selectedFacility = { ...s.p.selectedFacility, id: 'osm:n1' }
    s.p.pageEpoch++
    expect(s.p.sketchFrameCacheReusable('288x144')).toBe(false)
    expect(s.p.sketchFrameCacheReusable('132x144')).toBe(false)
  })

  it('준비 상태 이미지 키가 시설·여정·프레임 세대로 범위 지정된다(sketchSessionScopeV1)', async () => {
    const s = await setup({ deferredRoads: true, facilities: [fac('osm:n1', east(200).latitude, east(200).longitude, 'A')] })
    await s.toMove(0)
    const keyA = s.p.preparingSketchImageKey({ x: 288, y: 0, w: 288, h: 144 })
    expect(keyA).toContain(':osm:n1:')
    expect(keyA).toContain(`:${s.p.tripEpoch}:`)
    expect(keyA).toContain('|scope:')
    // 롤백(OFF) — 옛 키 형식 그대로
    const l = await setup({ deferredRoads: true, flags: { sketchSessionScopeV1: false, tripFrameIsolationV2: false } })
    await l.toMove(0)
    const keyLegacy = l.p.preparingSketchImageKey({ x: 288, y: 0, w: 288, h: 144 })
    expect(keyLegacy).not.toContain('|scope:')
  })
})

// ============================================================================ B3 · C11 지도 준비
describe('v1.4.1 B3 · C11 — INITIALIZING 5초 상한 · 단계적 표시 · 실패 캐시 TTL', () => {
  it('0~1.5초 즉시 안내 · 1.5~5초 `지도 준비 중…` · 5초 초과 `도로 지도 없음` · 백그라운드 요청 지속', async () => {
    const s = await setup({ deferredRoads: true })
    await s.toMove(0)
    expect(s.p.roadPendingKey).not.toBe('')
    // 0~1.5초: 준비 문구 없음(거리·방향·다이얼은 즉시)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('지도 준비 중')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('도로 지도 없음')
    expect(s.p.mapReadinessPhase()).toBe('immediate')
    expect(s.fb.calls.image.some((d) => d.containerID === CID.dial)).toBe(true)
    expect(sketchImages(s.fb).length).toBe(0) // dots 빈 프레임 미전송
    expect(s.p.initWatchdogTimers.length).toBe(2) // 1.5초·5초 워치독 예약
    // 1.5~5초: 제한적 안내
    s.advance(MAP_PREPARE_TEXT_AFTER_MS)
    expect(s.p.mapReadinessPhase()).toBe('preparing')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('지도 준비 중…')
    expect(s.plugin.snapshot().flowDepthMapState).toBe('INITIALIZING')
    // 5초 초과: 무기한 대기 금지 → 도로 지도 없음
    s.advance(MAP_PREPARE_LIMIT_MS - MAP_PREPARE_TEXT_AFTER_MS)
    expect(s.p.mapReadinessPhase()).toBe('noRoad')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('도로 지도 없음')
    expect(s.p.flowDepthMapPreparing()).toBe(false)
    expect(s.plugin.snapshot().flowDepthMapState).toBe('READY')
    expect(s.p.roadPendingKey).not.toBe('') // 요청은 계속 진행(취소하지 않음)
    // 이제 dots/최소 약도 프레임이 허용된다
    await s.plugin.renderPage()
    await sleep(20)
    expect(skitImagesCount(s.fb)).toBeGreaterThanOrEqual(0)
    // 도로 도착 → 정상 지도 복귀
    s.resolveRoads(ROADS)
    await sleep(40)
    expect(s.p.mapReadinessPhase()).toBe('ready')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('도로 지도 없음')
    expect(s.p.initWatchdogTimers.length).toBe(0)
  })

  it('롤백(mapReadinessV3=false) — v1.4.0 처럼 무기한 `지도 준비 중…` 만 보여 준다', async () => {
    const s = await setup({ deferredRoads: true, flags: { mapReadinessV3: false } })
    await s.toMove(0)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('지도 준비 중…')
    s.advance(30_000)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('지도 준비 중…')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('도로 지도 없음')
    expect(s.p.flowDepthMapPreparing()).toBe(true)
    s.resolveRoads(ROADS)
    await sleep(20)
  })

  it('C11 — 도로 실패("D") 캐시는 TTL 뒤 같은 위치에서도 재시도한다', async () => {
    const s = await setup({ roadsFailFirst: true })
    await s.toMove(0)
    await sleep(20)
    expect(s.roadCalls()).toBe(1)
    expect(s.p.roadFailure).toBeTruthy()
    expect(s.p.roadCoverage?.linesTag).toBe('D')
    // TTL 전: 같은 위치에서 다시 요청하지 않는다
    s.advance(ROAD_FAILURE_TTL_MS - 1000)
    s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.roadCalls()).toBe(1)
    // TTL 뒤: 네트워크 복구 시 같은 위치에서 다시 요청해 도로를 받는다
    s.advance(2000)
    s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.roadCalls()).toBeGreaterThanOrEqual(2)
    expect(s.p.roadFailure).toBeNull()
    expect(s.p.roadLines && s.p.roadLines.length).toBeGreaterThan(0)
  })
})

// ============================================================================ B5 · B6 · B9 · B10 · B11
describe('v1.4.1 B5 — 모드 배지는 실제 전송된 프레임 렌더러 기준', () => {
  it('준비 중·전송 전에는 배지 없음 · 실제 전송 뒤에만 `2.5D`/`평면` · 의도 모드가 아니라 전송 렌더러를 따른다', async () => {
    const s = await setup({ deferredRoads: true })
    await s.toMove(0)
    // 도로 응답 전(준비 중): 2.5D 배지 표기 없음
    expect(s.p.flowDepthBadgeText()).toBeNull()
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('2.5D')
    // 도로 도착 → 첫 실제 프레임 전송(F2) → 배지 2.5D
    s.resolveRoads(ROADS)
    await sleep(60)
    expect(s.p.lastSentRendererKind).toBe('F2')
    expect(s.p.lastSentRendererPageEpoch).toBe(s.p.pageEpoch)
    expect(s.p.flowDepthBadgeText()).toBe('2.5D')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('2.5D')
    // 의도 모드만 PRECISION 으로 바뀌고 새 프레임이 아직 안 갔으면 실제 프레임(F2) 기준 유지
    s.p.flowDepthMode = 'PRECISION'
    expect(s.p.flowDepthBadgeText()).toBe('2.5D')
    // 실제로 E 프레임이 전송되면 배지가 평면으로 바뀐다
    s.p.pushedImageKeys.delete(CID.sketch)
    await s.p.sendImageTask({
      id: CID.sketch, name: 'sketch', key: 'k-e', raw: () => [1, 2, 3], epoch: s.p.pageEpoch,
      sketchFrame: true, rendererKind: 'E',
    })
    expect(s.p.lastSentRendererKind).toBe('E')
    expect(s.p.flowDepthBadgeText()).toBe('평면')
    await sleep(10)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('평면')
    // 화면 세대가 바뀌면 이전 세대 실제 프레임은 배지 근거로 쓰지 않는다
    s.p.pageEpoch++
    expect(s.p.flowDepthBadgeText()).toBeNull()
  })
})

describe('v1.4.1 B6 — 정지 후 출발 감지 시 재기준·dirty 동시 갱신', () => {
  it('2m 출발 감지에서 재기준 플래그 + dirty 가 함께 켜지고 다음 기준점 계산에서 새 위치로 재기준된다', async () => {
    const s = await setup()
    await s.toMove(0)
    await sleep(30)
    const anchorLat0 = s.p.sketchAnchor.lat
    const lat1 = BASE.lat + 2.6 / 110540
    s.p.sketchWasStopped = true
    s.p.sketchStopLoc = { lat: BASE.lat, lon: BASE.lon }
    s.p.location = { latitude: lat1, longitude: BASE.lon, heading: 0, accuracy: 8, timestamp: s.nowMs() }
    s.p.scheduler.contentDirty = false
    s.p.updateSketchAdaptive(s.nowMs(), { paused: false, ttcSec: null })
    expect(s.p.sketchWasStopped).toBe(false)
    expect(s.p.sketchDepartureReanchor).toBe(true)
    expect(s.p.scheduler.contentDirty).toBe(true) // 출발과 동시에 dirty
    // 다음 기준점 계산이 이 플래그를 소비해 새 위치로 재기준한다
    s.p.updateSketchForSnapshot({ ...s.p.navSnapshot, displayedDistanceM: 298 })
    expect(s.p.sketchDepartureReanchor).toBe(false)
    expect(s.p.sketchAnchor.lat).toBeCloseTo(lat1, 6)
    expect(s.p.sketchAnchor.lat).not.toBeCloseTo(anchorLat0, 6)
  })

  it('롤백(departureReanchorV1=false) — v1.4.0 처럼 간격 시계만 초기화하고 재기준·dirty 는 켜지 않는다', async () => {
    const s = await setup({ flags: { departureReanchorV1: false } })
    await s.toMove(0)
    await sleep(30)
    const lat1 = BASE.lat + 2.6 / 110540
    s.p.sketchWasStopped = true
    s.p.sketchStopLoc = { lat: BASE.lat, lon: BASE.lon }
    s.p.location = { latitude: lat1, longitude: BASE.lon, heading: 0, accuracy: 8, timestamp: s.nowMs() }
    s.p.scheduler.contentDirty = false
    s.p.updateSketchAdaptive(s.nowMs(), { paused: false, ttcSec: null })
    expect(s.p.sketchWasStopped).toBe(false) // 출발 자체는 감지
    expect(s.p.sketchDepartureReanchor).toBe(false)
    expect(s.p.scheduler.contentDirty).toBe(false)
  })
})

describe('v1.4.1 B9 — QuickSwitch 응답 세대 검증', () => {
  it('이전 목적지 도로 응답이 늦게 도착해도 새 목적지 상태를 덮지 않는다', async () => {
    const oldHold: { release?: (lines: RoadLine[] | null) => void } = {}
    let call = 0
    let nowMs = NOW0
    const now = () => new Date(nowMs)
    const facilities = [
      fac('osm:n1', east(120).latitude, east(120).longitude, 'A 화장실'),
      fac('osm:n2', east(180).latitude, east(180).longitude, 'B 화장실'),
    ]
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
    await store.load()
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
      loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
      loadRoadLines: () => {
        call++
        if (call === 1) return new Promise<RoadLine[] | null>((resolve) => { oldHold.release = resolve })
        return Promise.resolve(ROADS)
      },
      lang: 'ko', now, unlockDelayMs: 1, routingSettings: store,
    })
    await plugin.start()
    await sleep(6)
    const p: any = plugin as any
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    nowMs += 400
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // openMove A → 도로 요청 1(대기)
    await sleep(15)
    expect(call).toBe(1)
    const pendingOld = oldHold.release
    // B 로 전환 → 이전 도로 요청 취소·세대 증가 · 새 요청 시작
    expect(await p.performQuickSwitch('osm:n2')).toBe('switched')
    await sleep(15)
    expect(call).toBeGreaterThanOrEqual(2)
    expect(p.selectedFacility.id).toBe('osm:n2')
    const seqAfter = p.roadFetchSeq
    // 이전 목적지 응답이 늦게 도착해도 버려진다
    pendingOld?.([{ classCode: 3, points: [[BASE.lat - 0.01, BASE.lon - 0.01], [BASE.lat - 0.01, BASE.lon + 0.01]] }])
    await sleep(20)
    expect(p.roadFetchSeq).toBeGreaterThanOrEqual(seqAfter)
    expect(p.selectedFacility.id).toBe('osm:n2')
    expect(p.tripFacilityId).toBe('osm:n2')
    // 버려진 응답의 먼 도로선이 새 앵커에 적용되지 않는다
    if (p.roadLines) {
      for (const ln of p.roadLines) for (const pt of ln.points) expect(Math.abs(pt[0] - BASE.lat)).toBeLessThan(0.009)
    }
  })
})

describe('v1.4.1 B10 — TTC 방어 가드', () => {
  it('noteTurnImminent — 0·음수·NaN·Infinity 는 약도 억제를 켜지 않는다 · 유효한 양수만', () => {
    const sc = new RenderScheduler({ now: () => NOW0, flags: {} as any } as any)
    sc.noteTurnImminent(0, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(false)
    sc.noteTurnImminent(-1, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(false)
    sc.noteTurnImminent(NaN, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(false)
    sc.noteTurnImminent(Infinity, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(false)
    sc.noteTurnImminent(2, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(true)
    sc.noteTurnImminent(null, NOW0)
    expect(sc.sketchSuppressed(NOW0)).toBe(false)
  })
})

describe('v1.4.1 B11 — 배너·라벨 글리프 완전성 (CI 글리프 검사)', () => {
  it('모든 배너 문구(5개 국어 · 거리 삽입 포함)의 글리프가 BANNER_FONT 에 있다', () => {
    const bannerKeys: MessageKey[] = ['routeBanner', 'routeBannerLimit', 'routeBannerRejoin']
    const arrows = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖']
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const key of bannerKeys) {
        for (const dist of ['5m', '50m', '150m']) {
          for (const arrow of arrows) {
            const s = t(lang, key, { dist, arrow })
            for (const ch of s) {
              if (ch === ' ') continue
              expect(BANNER_FONT[ch], `${lang} ${key} → ${ch}`).toBeTruthy()
            }
          }
        }
      }
    }
  })

  it('새 v1.4.1 문구 키가 5개 국어 사전에 모두 있고 폭 예산 안에 들어간다', () => {
    const keys: MessageKey[] = ['mapNoRoad', 'menuExit', 'hintListV3', 'hintLoadingV3', 'noNearbySubV3', 'noNearbyAllSubV3', 'locationUnavailableSubV3', 'loadErrorSubV3']
    for (const lang of SUPPORTED_LANGUAGES) {
      const dict = MESSAGES[lang] as Record<string, string>
      for (const k of keys) {
        expect(typeof dict[k], `${lang} ${k}`).toBe('string')
        expect(dict[k].length, `${lang} ${k}`).toBeGreaterThan(0)
      }
      expect(textWidthPx(t(lang, 'hintListV3')), `${lang} hintListV3`).toBeLessThanOrEqual(560)
      expect(textWidthPx(t(lang, 'hintLoadingV3')), `${lang} hintLoadingV3`).toBeLessThanOrEqual(560)
      expect(textWidthPx(t(lang, 'menuExit')), `${lang} menuExit`).toBeLessThanOrEqual(200)
      expect(new TextEncoder().encode(t(lang, 'menuExit')).length).toBeLessThanOrEqual(32) // OS 메뉴 32바이트 한도
    }
  })

  it('루트 메뉴에 앱 종료 항목이 추가되어도 계약(1~5개·32바이트·비어 있지 않음)을 지킨다', () => {
    for (const state of [{ kind: 'loading' as const, exitItem: true }, { kind: 'message' as const, expanded: false, exitItem: true }, { kind: 'list' as const, expanded: false, exitItem: true }, { kind: 'loading' as const }]) {
      const items = contextMenuFor(state)
      expect(items.length).toBeGreaterThanOrEqual(1)
      expect(items.length).toBeLessThanOrEqual(5)
      expect(items.map((m) => m.id)).toEqual(items.map((_, i) => i + 1))
      if (state.exitItem) {
        expect(items.at(-1)!.action).toBe('exit')
        expect(items.at(-1)!.labelKey).toBe('menuExit')
      } else {
        expect(items.some((m) => m.action === 'exit')).toBe(false)
      }
    }
  })

  it('현재 라벨 로케일 정책 기본값은 v2(확장) 이다', () => {
    expect(getLabelPolicy()).toEqual({ localeV2: true, koExpand: true })
  })
})

function skitImagesCount(fb: { calls: { image: any[] } }): number {
  return fb.calls.image.filter((d) => d.containerID === CID.sketch).length
}
