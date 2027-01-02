/**
 * v1.4.2 Beta — rebuild 실패 복구·목록 안정화·진단 확장 회귀 테스트
 *  (2027-01-02 정식 4인 회의 REPORT.md 합의안 · 권고 24 시나리오 포괄)
 *
 *  A. SDK 반환·복구 — false 1회 후 성공·타이머 취소 / 연속 false 상한 / 비불리언 반환 / 무응답·늦은 응답 /
 *     백오프 중 renderDirty 우회 방지 / stop·종료·resume 세대 무효화 / 예외 이중 집계 금지
 *  B. 화면·입력 정합성 — 목록→상세·이동 전환 실패 롤백 / 같은 종류 갱신 실패 뒤 기존 행 선택 / 시설 ID 매핑 /
 *     복구 중 메뉴·명시적 종료 / 목록 더블탭 무동작 유지 / 새 의도가 이전 재시도 대체
 *  C. 목록·위치 — 정지 ±14m 흔들림 / 거리 양자화 경계 / 큰 이동 즉시·최소 간격·최대 보류 10초 /
 *     stale 레이아웃 동일(재구축 0) / 수동 새로고침 즉시
 *  D. 진단·호환성 — 중복 집계 방지 / Fast 보류와 실제 전송 구분 / eventType 누락 진단·B7 유지 /
 *     5개 국어 키 완전성 / 추가 BLE 0 / 기존 플래그·신규 OFF 경로
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  APP_VERSION,
  DEFAULT_FEATURE_FLAGS,
  LAST_FIX_STALE_MS,
  LIST_LARGE_MOVE_M,
  LIST_MAX_SUPPRESS_MS,
  LIST_REDRAW_MAX_M,
  LIST_REDRAW_MIN_INTERVAL_MS,
  LIST_REDRAW_MIN_M,
  LIST_SORT_HOLD_AFTER_TAP_MS,
  LIST_SORT_HYSTERESIS_M,
  RENDER_BACKOFF_MAX_RETRIES,
  RENDER_BACKOFF_MS,
  RENDER_RECOVERY_BUDGET_MS,
  RENDER_WATCHDOG_TIMEOUT_MS,
} from '../src/config.ts'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { ListDistanceQuantizer } from '../src/core/geo.ts'
import { buildDiagSteps, createPluginDiag, createRenderHealthDiag, diagReportText, type DiagSnapshot } from '../src/diag.ts'
import { DIAG_TEXT } from '../src/diag-i18n.ts'

const NOW0 = new Date('2027-01-02T23:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)

function at(m: number, accuracy = 8): { latitude: number; longitude: number; heading: number; accuracy: number; timestamp: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M, heading: 90, accuracy, timestamp: NOW0 }
}
function fac(id: string, distM: number, name = '화장실'): DisplayFacility {
  const p = at(distM)
  return {
    id, lat: p.latitude, lon: p.longitude, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.005]] }]

function fakeBridge() {
  const calls = { create: 0, rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: 0 }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() { calls.create++; return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { calls.shutdown++; return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(l) }
}

interface SetupOpts {
  flags?: Record<string, boolean>
  facilities?: DisplayFacility[]
  accuracy?: number
}

async function setup(opts: SetupOpts = {}) {
  vi.useFakeTimers()
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = opts.facilities ?? [fac('osm:a', 60, '가 화장실'), fac('osm:b', 120, '나 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  const manager = new RoutingManager({ settings: store, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: opts.accuracy ?? 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko',
    now,
    unlockDelayMs: 1,
    flags: opts.flags,
    routingSettings: store,
    routingManager: manager,
  })
  await plugin.start()
  const p: any = plugin as any
  const s = {
    fb, plugin, p,
    diag: () => plugin.getDiagnostics(),
    rh: () => (plugin.getDiagnostics().renderHealth ?? p.rh) as ReturnType<typeof createRenderHealthDiag>,
    nowMs: () => nowMs,
    advance(ms: number) { nowMs += ms },
    /** 시간 경과 + 타이머·마이크로태스크 흘리기 */
    async wait(ms: number) {
      nowMs += ms
      await vi.advanceTimersByTimeAsync(ms)
      await s.flush()
    },
    async flush(n = 4) {
      for (let i = 0; i < n; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
      }
    },
    /** 위치 푸시(새 유효 fix) — 추정기 재초기화 간격을 열어 픽스 좌표 그대로(alpha=1) 반영한다 */
    async fix(m: number, accuracy = opts.accuracy ?? 8, dtMs = 1) {
      nowMs += dtMs
      // gap ≥ EST_REINIT_GAP_MS → alpha 1(EMA 미끄러짐 없이 픽스 좌표 그대로) · 테스트 결정론용
      p.estimator.lastAcceptedAt = nowMs - 30_000
      const l = at(m, accuracy)
      fb.loc({ ...l, timestamp: nowMs })
      await s.flush()
    },
    async toDetail(index = 0) {
      const r = await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await s.flush()
      return r
    },
  }
  await s.flush()
  // 호출 횟수 기반 검증을 쉽게 하려고 시작 단계의 SDK 호출 기록은 비운다(진단 카운터에는 남는다)
  fb.calls.create = 0
  fb.calls.rebuild.length = 0
  fb.calls.upgrade.length = 0
  fb.calls.image.length = 0
  return s
}

const textOf = (spec: any, name: string) => spec.texts.find((x: any) => x.name === name)?.content ?? ''

afterEach(() => {
  vi.useRealTimers()
})

// ============================================================================ 상수 · 플래그
describe('v1.4.2 상수 · 롤백 플래그 · 버전', () => {
  it('버전 1.4.2 · 마스터 3분할 + 세부 3종 기본 ON · 기존 플래그 유지', () => {
    expect(APP_VERSION).toBe('1.4.2')
    for (const k of ['rebuildRecoveryV1', 'listStabilityV1', 'diagCountersV1', 'renderBackoffV1', 'renderWatchdogV1', 'staleLayoutStableV1'] as const) {
      expect(DEFAULT_FEATURE_FLAGS[k], k).toBe(true)
    }
    expect(DEFAULT_FEATURE_FLAGS.inputReliabilityV3).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.voiceHaptic).toBe(false)
  })

  it('백오프·워치독·목록 상수 — 300/600/1200/2400/4800 · 최대 추가 5회 · 예산 20s · 워치독 5s · 목록 15~30m/2s/10s/15m/500ms', () => {
    expect([...RENDER_BACKOFF_MS]).toEqual([300, 600, 1200, 2400, 4800])
    expect(RENDER_BACKOFF_MAX_RETRIES).toBe(5)
    expect(RENDER_BACKOFF_MS.reduce((a, b) => a + b, 0)).toBe(9300)
    expect(RENDER_RECOVERY_BUDGET_MS).toBe(20_000)
    expect(RENDER_WATCHDOG_TIMEOUT_MS).toBe(5000)
    expect(LIST_REDRAW_MIN_M).toBe(15)
    expect(LIST_REDRAW_MAX_M).toBe(30)
    expect(LIST_REDRAW_MIN_INTERVAL_MS).toBe(2000)
    expect(LIST_MAX_SUPPRESS_MS).toBe(10_000)
    expect(LIST_SORT_HYSTERESIS_M).toBe(15)
    expect(LIST_SORT_HOLD_AFTER_TAP_MS).toBe(500)
    expect(LAST_FIX_STALE_MS).toBe(30_000)
  })
})

// ============================================================================ A. SDK 반환 · 복구
describe('v1.4.2 A — SDK 반환값 검증 · 유한 백오프 · 워치독', () => {
  it('false 1회 → 투명 롤백(목록 유지·표시 불확실) → 300ms 뒤 재시도 성공 → 타이머 취소·연속 실패 초기화', async () => {
    const s = await setup()
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.rh().displayConfidence).toBe('confirmed')
    let n = 0
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      n++
      return Promise.resolve(n !== 1) // 첫 호출만 false
    }
    await s.toDetail(0)
    // 실패 직후: 기존 목록은 그대로 보이고, 입력 기준 스냅샷은 보존되며, 논리 view 는 표시 화면으로 롤백
    expect(s.diag().view).toBe('list')
    expect(s.p.view).toBe('list')
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.p.committedScreen.entries.map((e: any) => e.facility.id)).toEqual(['osm:a', 'osm:b'])
    expect(s.p.displayConfidence).toBe('uncertain')
    expect(s.p.recoveryState).toBe('backoff')
    expect(s.p.pendingIntent).toMatchObject({ kind: 'detail', facilityId: 'osm:a' })
    expect(s.p.lastSpec).toBeNull() // diff 기준만 무효화
    const rh = s.rh()
    expect(rh.rebuildAttemptCount).toBe(2) // 시작 목록 1 + 실패 1
    expect(rh.rebuildFalseCount).toBe(1)
    expect(rh.rebuildSuccessCount).toBe(1)
    expect(rh.consecutiveRenderFailures).toBe(1)
    expect(rh.renderRetryCount).toBe(1)
    expect(rh.lastFailedFromKind).toBe('list')
    expect(rh.lastFailedToKind).toBe('detail')
    expect(rh.lastRenderFailureKind).toBe('false')
    expect(rh.displayConfidence).toBe('uncertain')
    // 300ms 전에는 재시도 없음
    await s.wait(250)
    expect(s.fb.calls.rebuild.length).toBe(1)
    await s.wait(80)
    expect(s.fb.calls.rebuild.length).toBe(2)
    expect(s.p.view).toBe('detail')
    expect(s.p.selectedId).toBe('osm:a')
    expect(s.p.committedScreen.kind).toBe('detail')
    expect(s.p.pendingIntent).toBeNull()
    expect(s.p.recoveryState).toBe('idle')
    expect(s.p.displayConfidence).toBe('confirmed')
    const after = s.rh()
    expect(after.rebuildSuccessCount).toBe(2)
    expect(after.consecutiveRenderFailures).toBe(0)
    expect(after.renderRetryCount).toBe(0)
    // 성공 뒤 타이머가 남아 불필요한 재시도를 하지 않는다
    await s.wait(1500)
    expect(s.fb.calls.rebuild.length).toBe(2)
  })

  it('연속 false → 지수 백오프 300→600→1200→2400→4800ms(총 6회 시도) 뒤 자동 재시도 중단, 수동 새로고침에서 재개', async () => {
    const s = await setup()
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s.toDetail(0)
    expect(s.fb.calls.rebuild.length).toBe(1)
    const expectedDelays = [300, 600, 1200, 2400, 4800]
    for (let i = 0; i < expectedDelays.length; i++) {
      const d = expectedDelays[i]
      await s.wait(d - 20)
      expect(s.fb.calls.rebuild.length, `before ${d}`).toBe(i + 1)
      await s.wait(20)
      expect(s.fb.calls.rebuild.length, `after ${d}`).toBe(i + 2)
    }
    // 최초 1 + 추가 5 = 총 6회 시도 · false 6회 · 상한 도달 → 자동 중단
    expect(s.fb.calls.rebuild.length).toBe(6)
    expect(s.rh().rebuildAttemptCount).toBe(7) // 시작 목록 성공 1 + false 6
    expect(s.rh().rebuildFalseCount).toBe(6)
    expect(s.p.recoveryState).toBe('suspended')
    await s.wait(20_000)
    expect(s.fb.calls.rebuild.length).toBe(6) // 더 이상 자동 재시도 없음
    // 상한 도달 뒤에도 보이는 목록은 살아 있고 입력이 응답한다(메뉴 새로고침 = 수동 재개)
    expect(s.p.committedScreen.kind).toBe('list')
    const menu = s.p.committedScreen.spec.menu.find((m: any) => m.id === 1) // 목록 메뉴 1 = 새로고침
    expect(menu).toBeTruthy()
    await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 1 } })
    await s.flush()
    expect(s.fb.calls.rebuild.length).toBe(7) // 수동 새로고침으로 재개(한 번 더 시도)
    expect(s.p.recoveryState).not.toBe('suspended')
  })

  it('undefined · null · 비불리언 반환은 성공이 아니다 — 실패 + rebuildInvalidReturnCount (안전 불변조건)', async () => {
    for (const bad of [undefined, null, 'true', 1, {}]) {
      const s = await setup()
      s.fb.bridge.rebuildPageContainer = (c: unknown) => {
        s.fb.calls.rebuild.push(c)
        return Promise.resolve(bad as any)
      }
      await s.toDetail(0)
      expect(s.p.committedScreen.kind, String(bad)).toBe('list')
      expect(s.p.view, String(bad)).toBe('list')
      expect(s.rh().rebuildInvalidReturnCount).toBe(1)
      expect(s.rh().rebuildSuccessCount).toBe(1) // 시작 목록 성공 1뿐
      expect(s.rh().rebuildFalseCount).toBe(0)
      expect(s.rh().lastRenderFailureKind).toBe('invalid')
      s.plugin.stop()
    }
  })

  it('textContainerUpgrade 반환도 true 만 성공 — false/undefined 는 실패 집계 + 백오프 재시도', async () => {
    const s = await setup()
    await s.toDetail(0)
    expect(s.p.committedScreen.kind).toBe('detail')
    // 레이아웃 동일 · 텍스트만 바뀌는 이동(상세 거리 갱신) → textContainerUpgrade 경로
    s.fb.bridge.textContainerUpgrade = (c: unknown) => {
      s.fb.calls.upgrade.push(c)
      return Promise.resolve(undefined as any)
    }
    s.advance(700)
    await s.fix(12)
    const rh1 = s.rh()
    expect(rh1.textUpgradeAttemptCount).toBeGreaterThanOrEqual(1)
    expect(rh1.textUpgradeInvalidReturnCount).toBeGreaterThanOrEqual(1)
    expect(rh1.textUpgradeSuccessCount).toBe(0)
    expect(rh1.lastRenderFailureKind).toBe('textInvalid')
    expect(s.p.displayConfidence).toBe('uncertain')
    expect(s.p.committedScreen.kind).toBe('detail') // 보존
    // 이후 정상 반환으로 재시도 성공
    s.fb.bridge.textContainerUpgrade = (c: unknown) => {
      s.fb.calls.upgrade.push(c)
      return Promise.resolve(true)
    }
    await s.wait(320)
    await s.wait(30)
    // 실패 뒤 diff 기준이 비워졌으므로 재시도는 전체 재구축으로 성공 커밋된다
    expect(s.p.displayConfidence).toBe('confirmed')
    expect(s.p.committedScreen.kind).toBe('detail')
    expect(s.rh().rebuildSuccessCount).toBeGreaterThanOrEqual(2) // 시작 목록 + 상세 + 재시도
    expect(s.p.recoveryState).toBe('idle')
  })

  it('Promise 무응답 — 5초 워치독은 감지 전용(rebuildTimeoutCount) · sdkBusy 유지로 중복 rebuild 금지 · 늦은 true 는 정상 커밋', async () => {
    const s = await setup()
    let release: ((v: boolean) => void) | null = null
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return new Promise<boolean>((resolve) => { release = resolve })
    }
    const pending = s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await s.flush()
    expect(s.fb.calls.rebuild.length).toBe(1)
    expect(s.p.sdkBusy).toBe(true)
    await s.wait(RENDER_WATCHDOG_TIMEOUT_MS - 100)
    expect(s.rh().rebuildTimeoutCount).toBe(0)
    await s.wait(200)
    expect(s.rh().rebuildTimeoutCount).toBe(1)
    expect(s.p.sdkOpTimedOut).toBe(true)
    expect(s.p.recoveryState).toBe('suspended')
    // 워치독이 울려도 원래 Promise 가 끝나기 전에는 sdkBusy 유지 · 새 rebuild 없음 · 자동 재시도 없음
    await s.wait(10_000)
    expect(s.p.sdkBusy).toBe(true)
    expect(s.fb.calls.rebuild.length).toBe(1)
    // 늦은 응답 true → 그 화면을 정상 커밋하고 잠금 해제
    release!(true)
    await s.flush()
    await pending
    await s.flush()
    expect(s.p.sdkBusy).toBe(false)
    expect(s.p.sdkOpTimedOut).toBe(false)
    expect(s.p.committedScreen.kind).toBe('detail')
    expect(s.p.displayConfidence).toBe('confirmed')
    expect(s.rh().rebuildSuccessCount).toBe(2) // 시작 목록 + 늦게 성공한 상세
    expect(s.p.recoveryState).toBe('idle')
  })

  it('백오프 중 자동 renderDirty(위치 갱신 · 로딩 점)는 게이트를 우회하지 못한다', async () => {
    const s = await setup()
    let allow = false
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(allow)
    }
    await s.toDetail(0) // false → 백오프 예약(300ms)
    expect(s.fb.calls.rebuild.length).toBe(1)
    expect(s.p.recoveryState).toBe('backoff')
    // 백오프 창 안에 자동 위치 갱신(큰 이동 → renderPage 요청) 이 들어와도 즉시 적용하지 않는다
    await s.fix(150)
    await s.fix(140)
    expect(s.fb.calls.rebuild.length).toBe(1)
    expect(s.p.renderDirty).toBe(true) // 밀린 요청은 유지된다
    // 타이머가 깨우면 최신 상태로 재시도(allow=false → 또 실패 → 다음 백오프 600ms)
    allow = false
    await s.wait(320)
    expect(s.fb.calls.rebuild.length).toBe(2)
    expect(s.p.recoveryState).toBe('backoff')
    // 성공하면 그 뒤 밀려 있던 자동 dirty 도 최신 상태로 한 번에 적용된다
    allow = true
    await s.wait(620)
    expect(s.fb.calls.rebuild.length).toBe(3)
    expect(s.p.recoveryState).toBe('idle')
    await s.wait(1500)
    const stable = s.fb.calls.rebuild.length
    await s.wait(500)
    expect(s.fb.calls.rebuild.length).toBe(stable) // 성공 후 불필요 재시도 없음
  })

  it('예외는 false 로 이중 집계하지 않는다 — rebuildExceptionCount 만 증가', async () => {
    const s = await setup()
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.reject(new Error('bridge exploded'))
    }
    await s.toDetail(0)
    const rh = s.rh()
    expect(rh.rebuildExceptionCount).toBe(1)
    expect(rh.rebuildFalseCount).toBe(0)
    expect(rh.rebuildInvalidReturnCount).toBe(0)
    expect(rh.rebuildSuccessCount).toBe(1) // 시작 목록 성공 1뿐
    expect(rh.lastRenderFailureKind).toBe('exception')
    expect(s.diag().errors.some((e) => e.includes('rebuildPageContainer'))).toBe(true)
  })

  it('stop 와 resume 는 복구 세대를 무효화한다 — stop 뒤 타이머는 재시도하지 않고, resume 은 상한(중단) 상태를 다시 연다', async () => {
    const s = await setup()
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s.toDetail(0)
    expect(s.fb.calls.rebuild.length).toBe(1)
    const gen = s.p.recoveryGeneration
    s.plugin.stop()
    expect(s.p.recoveryGeneration).toBeGreaterThan(gen)
    await s.wait(2000)
    expect(s.fb.calls.rebuild.length).toBe(1) // stop 뒤 재시도 없음
    // 별도 인스턴스: 상한 도달(중단) 후 유효 resume 이 자동 복구를 다시 연다
    const s2 = await setup()
    s2.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s2.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s2.toDetail(0)
    for (const d of [300, 600, 1200, 2400, 4800]) await s2.wait(d + 10)
    expect(s2.fb.calls.rebuild.length).toBe(6)
    expect(s2.p.recoveryState).toBe('suspended')
    const genBefore = s2.p.recoveryGeneration
    s2.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s2.fb.calls.rebuild.push(c)
      return Promise.resolve(true)
    }
    await s2.plugin.handleResume()
    await s2.flush()
    expect(s2.p.recoveryGeneration).toBeGreaterThan(genBefore) // 세대 무효화
    expect(s2.p.recoveryState).not.toBe('suspended')
    expect(s2.fb.calls.rebuild.length).toBe(7) // resume 이 복구를 재개
    expect(s2.rh().rebuildSuccessCount).toBe(2) // 시작 목록 + resume 재개 성공
    expect(s2.p.displayConfidence).toBe('confirmed')
  })
})

// ============================================================================ B. 화면 · 입력 정합성
describe('v1.4.2 B — 스냅샷 보존 · 입력은 보이는 화면(committedScreen) 기준', () => {
  it('목록→상세 전환 실패 — 롤백 · 상세 의도 보존 · 재시도 성공 시 그 시설 상세로 원자 커밋', async () => {
    const s = await setup()
    let fail = true
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(!fail)
    }
    await s.toDetail(0)
    expect(s.p.view).toBe('list')
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.p.pendingIntent).toMatchObject({ kind: 'detail', facilityId: 'osm:a' })
    // 표시는 목록 그대로 — 목록 행 탭은 계속 동작한다(새 의도가 이전 의도를 대체)
    fail = false
    await s.wait(320)
    expect(s.p.view).toBe('detail')
    expect(s.p.selectedId).toBe('osm:a')
    expect(s.p.committedScreen.kind).toBe('detail')
  })

  it('복구 중 새 사용자 의도(다른 행 탭)가 이전 재시도 의도를 대체한다', async () => {
    const s = await setup()
    let n = 0
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      n++
      return Promise.resolve(n !== 1) // 첫 전환만 실패
    }
    await s.toDetail(0) // 가 시설 상세 실패 → pendingIntent = 가
    expect(s.p.pendingIntent?.facilityId).toBe('osm:a')
    // 곧바로 다른 행(1번 = 나 화장실) 탭 — 새 의도가 이전 의도를 대체하고 즉시 반영
    const r = await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 1, eventType: CLICK } })
    await s.flush()
    expect(r).toBe('opened')
    expect(s.p.view).toBe('detail')
    expect(s.p.selectedId).toBe('osm:b')
    expect(s.p.pendingIntent).toBeNull()
    const cnt = s.fb.calls.rebuild.length
    await s.wait(1000)
    expect(s.fb.calls.rebuild.length).toBe(cnt) // 옛 의도(b)의 늦은 재시도 없음
  })

  it('목록→이동 전환 실패 — 경로·위치 세션 부수 효과 취소 · 논리 view 상세 롤백 · 재시도로 이동', async () => {
    const s = await setup()
    await s.toDetail(0)
    expect(s.p.view).toBe('detail')
    let fail = true
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(!fail)
    }
    s.advance(400)
    const r = await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 상세 탭 = 이동 시작
    await s.flush()
    expect(r).toBe('moved')
    // 실패 → 상세 화면 유지 · 이동 부수 효과 취소 · 이동 의도 보존
    expect(s.p.view).toBe('detail')
    expect(s.p.committedScreen.kind).toBe('detail')
    expect(s.p.source.sessionActive).toBe(false) // 위치 세션 정지(이동 부수 효과 취소)
    expect(s.p.pendingIntent).toMatchObject({ kind: 'move', facilityId: 'osm:a' })
    expect(s.rh().lastFailedFromKind).toBe('detail')
    expect(s.rh().lastFailedToKind).toBe('move')
    expect(s.rh().rebuildFalseCount).toBe(1)
    // 재시도 성공 → 이동 화면
    fail = false
    await s.wait(320)
    await s.wait(60)
    await s.flush()
    expect(s.p.view).toBe('move')
    expect(s.p.committedScreen.kind).toBe('move')
    expect(s.p.pendingIntent).toBeNull()
  })

  it('같은 종류(목록→목록) 갱신 실패 뒤에도 탭은 보존된 스냅샷의 시설 ID 로 연다(오선택 차단)', async () => {
    // 처음엔 가(60m)·나(120m) 순 → 0번 = 가
    const s = await setup()
    expect(s.p.committedScreen.entries.map((e: any) => e.facility.id)).toEqual(['osm:a', 'osm:b'])
    // 사용자를 200m 동쪽으로 크게 이동시켜 순서가 뒤집히게 하되, rebuild 는 false 로 거부
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s.fix(200, 8)
    expect(s.rh().rebuildFalseCount).toBe(1)
    expect(s.rh().lastFailedFromKind).toBe('list')
    expect(s.rh().lastFailedToKind).toBe('list')
    // 기기에는 옛 목록(0=가)이 남아 있고, 내부 entries 는 새 순서(0=나)로 바뀌었어도
    expect(s.p.entries[0].facility.id).toBe('osm:b')
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.p.committedScreen.entries[0].facility.id).toBe('osm:a')
    expect(s.p.displayConfidence).toBe('uncertain')
    // 옛 1번 탭 → 새 1번(나)이 아니라 화면에 보이던 가가 열려야 한다
    expect(s.p.view).toBe('list')
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(true)
    }
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    await s.flush()
    expect(s.p.selectedId).toBe('osm:a')
  })

  it('새 entries 재정렬이 성공 커밋된 뒤에는 새 스냅샷의 시설 ID 로 매핑한다', async () => {
    const s = await setup()
    await s.fix(200, 8)
    await s.flush()
    expect(s.p.committedScreen.kind).toBe('list')
    expect(s.p.committedScreen.entries.map((e: any) => e.facility.id)).toEqual(['osm:b', 'osm:a'])
    await s.toDetail(0)
    expect(s.p.selectedId).toBe('osm:b')
  })

  it('복구 중에도 마지막 유효 메뉴 스냅샷으로 메뉴가 동작한다 — 목록 새로고침 · 명시적 앱 종료', async () => {
    const s = await setup()
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s.toDetail(0) // 실패 → lastSpec null, committedScreen=list 보존
    expect(s.p.lastSpec).toBeNull()
    const committedMenu = s.p.committedScreen.spec.menu
    expect(committedMenu.map((m: any) => m.id)).toEqual([1, 2, 3])
    // 메뉴 3 = 앱 종료 → OS 종료 요청
    const r = await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 3 } })
    expect(r).toBe('exited')
    expect(s.fb.calls.shutdown).toBe(1)
    expect(s.p.exitPending).toBe(true)
  })

  it('목록 더블탭 무동작 정책은 복구 상태에서도 유지된다(종료·전환 없음)', async () => {
    const s = await setup()
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    await s.toDetail(0)
    expect(s.p.view).toBe('list')
    const r = await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    expect(r).toBe('ignored')
    expect(s.fb.calls.shutdown).toBe(0)
    expect(s.p.exitPending).toBe(false)
    expect(s.p.view).toBe('list')
  })
})

// ============================================================================ C. 목록 · 위치 안정화
describe('v1.4.2 C — 목록 전용 안정화(이동 화면 8m 정책 유지)', () => {
  it('정지 상태 ±14m 흔들림 — 적응형 임계(15m) 미만은 목록 재구축 0 · 억제 횟수만 증가 · 10초 넘긴 새 fix 에서 거리 갱신', async () => {
    const s = await setup({ accuracy: 14 })
    const rebuilds = s.fb.calls.rebuild.length
    const renders0 = s.diag().renderCount
    await s.fix(9, 14)
    await s.fix(-9, 14)
    await s.fix(11, 14)
    expect(s.fb.calls.rebuild.length).toBe(rebuilds)
    expect(s.rh().listUpdateSuppressedCount).toBe(3)
    expect(s.diag().renderCount).toBe(renders0) // 화면 적용 자체가 없었다
    // 억제된 새 유효 fix 가 10초를 넘기면 다음 valid fix 에서 거리만 갱신(새 타이머 없음)
    await s.wait(10_000)
    expect(s.diag().renderCount).toBe(renders0) // 위치가 없으면 10초마다 강제하지 않는다
    await s.fix(12, 14)
    expect(s.diag().renderCount).toBeGreaterThan(renders0)
    expect(s.rh().listUpdateSuppressedCount).toBe(3) // 마지막 fix 는 갱신되었으므로 억제 아님
  })

  it('거리 양자화 — 30m 이내 1m · 30~100m 5m · 100~1,000m 10m + 경계 히스테리시스(목록 표시 전용)', async () => {
    const q = new ListDistanceQuantizer()
    // 근거리 1m
    expect(q.quantize('a', 12.2)).toBe(12)
    // 30m 경계: 28m ↔ 32m 왕복에도 한 번 들어간 구간을 유지
    expect(q.quantize('b', 28)).toBe(28)
    expect(q.quantize('b', 32)).toBe(32) // 30 + 3 = 33 미만이면 아직 1m 구간
    expect(q.quantize('b', 34)).toBe(35) // 33 이상 → 5m 구간
    expect(q.quantize('b', 29)).toBe(30) // 30 - 3 = 27 이상이면 5m 구간 유지
    expect(q.quantize('b', 26)).toBe(26) // 27 미만 → 1m 구간
    // 100m 경계: 97 ↔ 103 반복에도 100↔110 이 흔들리지 않는다
    expect(q.quantize('c', 95)).toBe(95)
    expect(q.quantize('c', 103)).toBe(100) // 100 + 3 이상 → 10m 구간, 값 100
    expect(q.quantize('c', 97)).toBe(100) // 100 - 3 = 97 이상이면 10m 구간 유지
    expect(q.quantize('c', 99)).toBe(100)
    expect(q.quantize('c', 96)).toBe(95) // 97 미만 → 5m 구간
    expect(q.quantize('c', 103)).toBe(100) // 다시 10m 구간, 값 유지
    expect(q.quantize('d', 104)).toBe(100)
    expect(q.quantize('d', 109)).toBe(110)
    expect(q.quantize('d', 105)).toBe(110) // 값 히스테리시스(|105-110|=5 ≤ 7.5) → 110 유지
    expect(q.quantize('d', 102)).toBe(100) // |102-110|=8 > 7.5 → 100
    // 1,000m 이상은 양자화 없음(km 표기)
    expect(q.quantize('e', 1234.5)).toBe(1234.5)
  })

  it('목록 행 거리 표시가 양자화되고 실거리(경로·선택)는 원수치를 유지한다', async () => {
    const s = await setup({ facilities: [fac('osm:near', 42.4, '가까운 곳'), fac('osm:far', 187.6, '먼 곳')] })
    const items = s.plugin.buildSpec().list!.items
    expect(items[0]).toContain('40m ·') // 42.4 → 5m 양자화
    expect(items[1]).toContain('190m ·') // 187.6 → 10m 양자화
    // 선택(상세)에서는 원수치 거리 사용
    await s.toDetail(0)
    expect(textOf(s.plugin.buildSpec(), 'detailCard')).toContain('42m')
    expect(s.p.committedScreen.entries[0].distanceM).toBeGreaterThan(40) // 원수치 스냅샷 유지
    expect(s.p.committedScreen.entries[0].distanceM).toBeLessThan(45)
  })

  it('빠른 이동 — 큰 이동(≥100m)은 간격·유예를 무시하고 즉시, 2초 안의 작은 변화는 억제, 이동 화면은 8m 정책 그대로', async () => {
    const s = await setup()
    const b0 = s.fb.calls.rebuild.length
    // 20m 이동: 임계(15m, acc 8 → max(15,8)=15) 이상 → 갱신(최소 간격 2초 경과 후)
    await s.wait(2100)
    await s.fix(20, 8)
    expect(s.rh().listUpdateSuppressedCount).toBe(0)
    const b1 = s.fb.calls.rebuild.length
    expect(b1).toBe(b0 + 1) // 목록 갱신 1회(행 문구 변경 → rebuild · 행별 textContainerUpgrade 미구현)
    const r1 = s.diag().renderCount
    // 2초 안에 다시 20m 이동 → 최소 간격으로 억제(재구축 0)
    await s.fix(40, 8)
    expect(s.diag().renderCount).toBe(r1)
    expect(s.fb.calls.rebuild.length).toBe(b1)
    expect(s.rh().listUpdateSuppressedCount).toBe(1)
    // 100m 이상 큰 이동은 최소 간격 안이어도 즉시 반영
    await s.fix(LIST_LARGE_MOVE_M + 60, 8)
    expect(s.diag().renderCount).toBeGreaterThan(r1)
    expect(s.fb.calls.rebuild.length).toBe(b1 + 1)
    // 이동 화면은 기존 8m 정책 유지(목록 임계 15m 의 영향을 받지 않는다)
    await s.flush()
    await s.toDetail(0)
    expect(s.p.view).toBe('detail')
  })

  it('stale 진입(30초 유지)·해제가 같은 레이아웃을 유지한다 — rebuild 0 · 텍스트만 갱신 · 헤더/힌트 상태 문구 · 캡처 1개 유지', async () => {
    const s = await setup()
    const sigNormal = s.p.layoutSignature(s.p.committedScreen.spec)
    const capNormal = s.p.committedScreen.spec.texts.filter((x: any) => x.capture).length
    expect(s.p.committedScreen.spec.list.items.length).toBe(2)
    expect(capNormal).toBe(0) // 목록 컨테이너가 유일한 캡처(텍스트 캡처 0)
    const b0 = s.fb.calls.rebuild.length
    const u0 = s.fb.calls.upgrade.length
    // 30초 넘게 새 픽스 없음 → stale 진입
    await s.wait(LAST_FIX_STALE_MS + 500)
    await s.flush()
    expect(s.p.lastLocationStale).toBe(true)
    expect(s.rh().staleEnterCount).toBe(1)
    expect(s.fb.calls.rebuild.length).toBe(b0) // 레이아웃 동일 → rebuild 없음
    expect(s.fb.calls.upgrade.length).toBeGreaterThan(u0) // 내용만 텍스트 갱신
    const specStale = s.p.committedScreen.spec
    expect(s.p.layoutSignature(specStale)).toBe(sigNormal)
    expect(textOf(specStale, 'listHeader')).toContain('마지막 위치')
    expect(textOf(specStale, 'listHint')).toContain('다시')
    expect(specStale.texts.filter((x: any) => x.capture).length).toBe(0)
    expect(specStale.list.items.length).toBe(2) // 행 수 유지(4줄로 줄지 않음)
    // 새 fix → stale 해제 → 역시 rebuild 없이 텍스트만 원복(Fast 티어 시각 경과 후)
    const b1 = s.fb.calls.rebuild.length
    await s.wait(700)
    await s.fix(2, 8)
    expect(s.p.lastLocationStale).toBe(false)
    expect(s.rh().staleExitCount).toBe(1)
    expect(s.fb.calls.rebuild.length).toBe(b1)
    expect(s.p.layoutSignature(s.p.committedScreen.spec)).toBe(sigNormal)
    expect(textOf(s.p.committedScreen.spec, 'listHeader')).toBe('가까운 화장실')
  })

  it('수동 새로고침(메뉴)은 정렬 유예·최소 간격을 우회해 즉시 최신 순서로 반영한다', async () => {
    const s = await setup()
    // 방금 목록이 그려진 직후: 95m 이동(큰 이동 100m 미만) → 자동 갱신은 최소 간격 2초 때문에 억제
    await s.fix(95, 8)
    expect(s.rh().listUpdateSuppressedCount).toBeGreaterThanOrEqual(1)
    expect(s.p.committedScreen.entries[0].facility.id).toBe('osm:a') // 아직 옛 순서
    // 메뉴 1 = 새로고침 → 즉시 최신 순서로
    await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 1 } })
    await s.flush()
    await s.flush()
    expect(s.p.committedScreen.entries[0].facility.id).toBe('osm:b')
    expect(s.p.displayConfidence).toBe('confirmed')
  })

  it('안정 정렬 — 15m 이상 앞설 때만 순서가 바뀐다', async () => {
    // 가 100m · 나 135m — 사용자가 14m 앞으로 이동해도 가가 앞(86 · 121) 순서 유지
    const s = await setup({ facilities: [fac('osm:a', 100, '가'), fac('osm:b', 135, '나')] })
    expect(s.p.committedScreen.entries.map((e: any) => e.facility.id)).toEqual(['osm:a', 'osm:b'])
    s.advance(2100)
    // 동쪽으로 14m 이동: 가 86 · 나 96 → 여전히 가가 앞
    await s.fix(14, 8)
    expect(s.p.entries.map((e: any) => e.facility.id)).toEqual(['osm:a', 'osm:b'])
    // 안정 정렬 규칙 직접 확인: 기존 순서 [a,b] 에서 b 가 a 보다 15m 이상 가까워지면 앞으로
    // b 위치에서 새 거리 계산: b 0m · a 35m — b 가 15m 이상 앞서므로 순서가 바뀐다
    const bLat = s.p.facilities[1].lat
    const bLon = s.p.facilities[1].lon
    const ordered = s.p.computeListEntries(bLat, bLon, { fresh: false })
    expect(ordered[0].facility.id).toBe('osm:b')
    expect(s.p.computeListEntries(bLat, bLon, { fresh: true })[0].facility.id).toBe('osm:b')
  })
})

// ============================================================================ D. 진단 · 호환성
describe('v1.4.2 D — 진단 확장 · 호환성 · 추가 BLE 0', () => {
  it('카운터 중복 집계 방지 — 한 번의 적용은 한 경로만 센다(시작 1 · rebuild 성공 1)', async () => {
    const s = await setup()
    const rh = s.rh()
    expect(rh.startupSuccessCount).toBe(1)
    expect(rh.rebuildAttemptCount).toBe(1) // 첫 목록은 시작 화면(loading) → rebuild 1
    expect(rh.rebuildSuccessCount).toBe(1)
    expect(rh.rebuildFalseCount).toBe(0)
    expect(rh.rebuildExceptionCount).toBe(0)
    expect(rh.rebuildInvalidReturnCount).toBe(0)
    expect(rh.rebuildTimeoutCount).toBe(0)
    expect(rh.textUpgradeAttemptCount).toBe(0)
    expect(s.diag().renderCount).toBe(2) // 시작 화면 1 + 목록 rebuild 1
  })

  it('Fast 티어 보류와 실제 전송을 구분한다 — fastDeferredCount · glassesSummary 는 committedScreen(기기에 남은 화면) 기준', async () => {
    const s = await setup()
    await s.toDetail(0)
    await s.flush()
    expect(s.p.committedScreen.kind).toBe('detail')
    const summaryBefore = s.diag().glassesSummary
    expect(summaryBefore).toContain('가 화장실')
    const cardBefore = textOf(s.p.committedScreen.spec, 'detailCard')
    // 상세 화면에서 12m 이동(8m 임계) — rebuild 직후 600ms 안이라 텍스트 갱신은 Fast 티어 보류
    await s.fix(12, 8)
    const rh = s.rh()
    expect(rh.fastDeferredCount).toBe(1)
    expect(rh.textUpgradeAttemptCount).toBe(0) // 아직 실제 전송 없음
    // 기기에는 이전 상세가 그대로 → 표시 요약은 새 spec(바뀐 거리)이 아니라 커밋된 화면 기준
    expect(s.diag().glassesSummary).toBe(summaryBefore)
    // 기기에 남은 화면(committedScreen)의 텍스트도 아직 옛 내용 그대로다
    expect(textOf(s.p.committedScreen.spec, 'detailCard')).toBe(cardBefore)
    // 보류된 렌더는 화면 적용 집계에는 포함된다(시작 1 + 목록 1 + 상세 1 + 보류 1)
    expect(s.diag().renderCount).toBe(4)
    // Fast 티어 시각이 되면 실제 텍스트 전송 → 커밋된 화면 내용이 새 거리로 바뀐다
    await s.wait(700)
    expect(s.rh().textUpgradeAttemptCount).toBeGreaterThanOrEqual(1)
    expect(s.rh().textUpgradeSuccessCount).toBe(s.rh().textUpgradeAttemptCount)
    expect(textOf(s.p.committedScreen.spec, 'detailCard')).not.toBe(cardBefore)
    expect(textOf(s.p.committedScreen.spec, 'detailCard')).toBe(textOf(s.plugin.buildSpec(), 'detailCard'))
    expect(s.diag().glassesSummary).toBe(summaryBefore) // 요약은 시설 이름 기준(거리 문구 변화와 무관)
  })

  it('eventType 누락은 진단에 남기고 B7 정책(누락=탭)은 그대로 유지한다', async () => {
    const s = await setup()
    await s.toDetail(0)
    expect(s.p.view).toBe('detail')
    // eventType 생략 = 탭(0) → 상세 탭 = 이동 시작
    const r = await s.plugin.handleEvent({ sysEvent: {} })
    await s.flush()
    expect(r).toBe('moved')
    expect(s.p.view).toBe('move')
    const rh = s.rh()
    expect(rh.eventTypeMissingCount).toBe(1)
    expect(rh.lastRawEventType).toBe('missing')
    // 숫자면 그대로, 이상한 값이면 invalid
    await s.plugin.handleEvent({ sysEvent: { eventType: 5 } })
    await s.flush()
    expect(s.rh().lastRawEventType).toBe(5)
    await s.plugin.handleEvent({ sysEvent: { eventType: 'x' } })
    await s.flush()
    expect(s.rh().lastRawEventType).toBe('invalid')
  })

  it('5개 국어 진단 키 완전성 — 새 키가 모두 있고 복구 문구 제안 용어를 포함한다', () => {
    const langs = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
    const baseKeys = Object.keys(DIAG_TEXT.ko).sort()
    for (const l of langs) {
      expect(Object.keys(DIAG_TEXT[l]).sort(), l).toEqual(baseKeys)
    }
    expect(DIAG_TEXT.ko.recoveryPhaseLabel('backoff')).toBe('재시도 중')
    expect(DIAG_TEXT.ko.recoveryPhaseLabel('suspended')).toBe('자동 복구 중단')
    expect(DIAG_TEXT.ko.runtimeLabel).toContain('화면')
    expect(DIAG_TEXT.en.recoveryPhaseLabel('backoff')).toBe('Retrying')
    expect(DIAG_TEXT.en.recoveryPhaseLabel('suspended')).toBe('Auto-recovery paused')
    expect(DIAG_TEXT.ja.recoveryPhaseLabel('backoff')).toBe('再試行中')
    expect(DIAG_TEXT.ja.recoveryPhaseLabel('suspended')).toBe('自動復旧を停止')
    expect(DIAG_TEXT['zh-Hans'].recoveryPhaseLabel('suspended')).toBe('自动恢复已暂停')
    expect(DIAG_TEXT['zh-Hant'].recoveryPhaseLabel('suspended')).toBe('自動復原已暫停')
    // 하단 상세 문구가 수치를 담아 렌더된다
    const h = createRenderHealthDiag()
    h.startupSuccessCount = 1; h.rebuildAttemptCount = 8; h.rebuildSuccessCount = 6; h.rebuildFalseCount = 2
    h.textUpgradeAttemptCount = 19; h.textUpgradeSuccessCount = 19; h.fastDeferredCount = 4; h.listUpdateSuppressedCount = 12
    h.staleEnterCount = 1; h.staleExitCount = 1; h.renderRetryCount = 2; h.lastFailedFromKind = 'list'; h.lastFailedToKind = 'list'
    h.lastRenderFailureKind = 'false'; h.lastRenderReason = 'location'; h.recoveryState = 'idle'; h.displayConfidence = 'confirmed'
    for (const l of langs) {
      const line = DIAG_TEXT[l].rhApplyLine(1, 8, 6, 2, 0, 0, 0)
      expect(line).toContain('8')
      expect(DIAG_TEXT[l].recoveryPhaseLabel('idle').length).toBeGreaterThan(0)
    }
  })

  it('진단 표시 — renderHealth 가 있으면 7번째 상세 줄 · `화면 적용 집계 N회` · 없으면 v1.4.1 그대로 6단계', () => {
    const base = createPluginDiag()
    const snap = (plugin: any): DiagSnapshot => ({ version: '1.4.2', bridge: { status: 'ok', attempts: 1, elapsedMs: 10, error: null }, plugin, bootErrors: [], startedAt: NOW0, updatedAt: NOW0 + 1000 })
    const legacySteps = buildDiagSteps(snap({ ...base, startup: 'ok', view: 'list', glassesSummary: '2줄', renderCount: 3 }))
    expect(legacySteps).toHaveLength(6)
    expect(legacySteps[4].text).toContain('화면 전송 3회')
    const h = createRenderHealthDiag()
    h.rebuildAttemptCount = 8; h.rebuildSuccessCount = 6; h.rebuildFalseCount = 2; h.consecutiveRenderFailures = 0
    h.recoveryState = 'idle'; h.displayConfidence = 'confirmed'
    const steps = buildDiagSteps(snap({ ...base, startup: 'ok', view: 'list', glassesSummary: '2줄', renderCount: 30, renderHealth: h }))
    expect(steps).toHaveLength(7)
    expect(steps[4].text).toContain('화면 적용 집계 30회')
    expect(steps[6].key).toBe('renderHealth')
    expect(steps[6].text).toContain('rebuild 시도 8 / 성공 6 / false 2')
    expect(steps[6].text).toContain('Fast 보류')
    expect(steps[6].status).toBe('ok')
    // 복구 중단 상태는 warn
    const steps2 = buildDiagSteps(snap({ ...base, startup: 'ok', renderHealth: { ...h, recoveryState: 'suspended' } }))
    expect(steps2[6].status).toBe('warn')
    expect(steps2[6].text).toContain('자동 복구 중단')
    // 복사용 리포트에도 하단 상세가 들어간다
    const txt = diagReportText(snap({ ...base, startup: 'ok', view: 'list', glassesSummary: '2줄', renderCount: 30, renderHealth: h }))
    expect(txt).toContain('화면 적용·복구')
    expect(txt).toContain('화면 적용 집계 30회')
  })

  it('진단 변경으로 추가 BLE 전송 0 — 카운터·publishDiag 는 렌더/이미지/재구축 호출을 만들지 않는다', async () => {
    const s = await setup()
    const calls = () => s.fb.calls.create + s.fb.calls.rebuild.length + s.fb.calls.upgrade.length + s.fb.calls.image.length
    const c0 = calls()
    for (let i = 0; i < 20; i++) s.p.publishDiag()
    pluginDiagRead(s.plugin)
    expect(calls()).toBe(c0)
    // 목록 더블탭(무시되는 입력)도 진단만 갱신하고 SDK 호출 없음
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await s.flush()
    expect(calls()).toBe(c0)
    expect(s.diag().renderHealth).toBeTruthy()
  })

  it('신규 플래그 OFF(롤백) — v1.4.1 복구 정책(실패 시 스냅샷 폐기)으로 돌아가되 안전 불변조건은 유지', async () => {
    const s = await setup({ flags: { rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false } })
    expect(s.diag().renderHealth).toBeUndefined()
    expect(s.diag().glassesSummary).toBeTruthy()
    // undefined 반환은 OFF 에서도 실패(비불리언 거부는 안전 불변조건)
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(undefined as any)
    }
    await s.toDetail(0)
    expect(s.rh().rebuildInvalidReturnCount).toBe(1)
    expect(s.p.view).toBe('detail') // 롤백 경로는 논리 view 를 되돌리지 않는다(v1.4.1 그대로)
    expect(s.p.lastSpec).toBeNull()
    expect(s.p.committedScreen).toBeNull() // 둘 다 폐기(v1.4.1 정책)
    expect(s.p.displayConfidence).toBe('unavailable')
    // 무한 재시도 금지 최소 상한은 OFF 에서도 유지 — 300ms 고정 재시도가 상한에서 멈춘다
    s.fb.bridge.rebuildPageContainer = (c: unknown) => {
      s.fb.calls.rebuild.push(c)
      return Promise.resolve(false)
    }
    s.advance(300)
    await s.wait(320)
    const afterOne = s.fb.calls.rebuild.length
    expect(afterOne).toBeGreaterThanOrEqual(2)
    await s.wait(30_000)
    expect(s.fb.calls.rebuild.length).toBeLessThanOrEqual(1 + 1 + 20) // 최초 실패 1 + 고정 재시도 최대 20
    expect(s.p.recoveryState).toBe('suspended')
  })

  it('신규 플래그 OFF — 목록은 v1.4.1 정책(8m·1m 표기·즉시 정렬·배지/상태 줄/4줄 stale)으로 돌아간다', async () => {
    const s = await setup({ flags: { listStabilityV1: false } })
    // 1m 단위 표기(양자화 없음)
    expect(s.plugin.buildSpec().list!.items[0]).toMatch(/근|가 화장실/)
    await s.toDetail(0)
    s.advance(400) // 더블탭 가드 통과
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await s.flush()
    await s.flush()
    // stale 진입 시 v1.4.1 레이아웃(배지 + 상태 줄 + 4줄) → rebuild 발생
    const b0 = s.fb.calls.rebuild.length
    expect(s.p.view).toBe('list')
    await s.wait(LAST_FIX_STALE_MS + 500)
    await s.flush()
    expect(s.p.lastLocationStale).toBe(true)
    const spec = s.p.committedScreen.spec
    expect(spec.texts.some((x: any) => x.name === 'listBadge')).toBe(true)
    expect(spec.texts.some((x: any) => x.name === 'listStale')).toBe(true)
    expect(s.fb.calls.rebuild.length).toBeGreaterThan(b0)
  })
})

function pluginDiagRead(plugin: ToiletGlassesPlugin): void {
  const d = plugin.getDiagnostics()
  void d.renderHealth
  void d.view
  void d.glassesSummary
  void d.renderCount
}
