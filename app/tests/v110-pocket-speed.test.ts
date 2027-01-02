/**
 * v1.1.0 Beta — 포켓 내비게이션 + 달리기 적응형 안내 엔진 단위 테스트.
 *
 *  ① 롤백 플래그 기본값 (P0 8개 ON · P1 5개 OFF)
 *  ② speedProfileV1 — 3단계 속도 프로필 히스테리시스 · 저신뢰 보류 · 정지 · 프로필 표
 *  ③ SpeedSampler — 위치 차분/GPS speed · 정확도 게이트 · 4.0 m/s 는 이상치 아님(12 m/s 초과만)
 *  ④ ttcManeuverV1 — TTC 단계(WALK/FAST/RUN) · 회전 ID 단계 고정(latch) · 엔진 스냅샷 · '여기서' 거리·신뢰도 게이트
 *  ⑤ wakeLockV1 — 획득 · 미지원/거부 폴백(던지지 않음·가짜 성공 금지) · 해제 · 자동 해제 후 재획득
 *  ⑥ pocketModeV1 — 자동 진입 · 길게 눌러 해제 · 수동 토글 · 정직 문구 · 5개 국어
 *  ⑦ pocketHiddenPolicyV1 — hidden 유예 · BACKGROUND_RISK · 복귀 RECOVERING 재동기화 · 새 fix 해제
 *  ⑧ locationFreshnessV1 — 속도별 신선도 임계값 · 상태 문구
 *  ⑨ blePriorityV1 — latest-wins 우선순위 큐 · 회전 임박(TTC ≤ 3초) 약도 억제 · 임계 상태 우선 창
 *  ⑩ runUiV1 — RUN 큰 화살표+남은 초+거리 · FAST 화살표 중심 · WALK 기존 · 5개 국어 · `○○ 준비`
 *  ⑪ P1 헬퍼(기본 OFF) — 예측 위치(표시 전용) · 헤딩 가중 · 원형 평균 · look-ahead · 선제 렌더 창
 */
import { describe, expect, it } from 'vitest'
import {
  BLE_CRITICAL_STATUS_HOLD_MS,
  DEFAULT_FEATURE_FLAGS,
  FRESH_FAST_CHECKING_MS,
  FRESH_RUN_CHECKING_MS,
  FRESH_RUN_DELAY_MS,
  FRESH_RUN_STALE_MS,
  FRESH_WALK_STALE_MS,
  POCKET_BG_HEX,
  POCKET_DIM_TEXT_HEX,
  POCKET_HIDDEN_GRACE_MS,
  POCKET_UNLOCK_HOLD_MS,
  TTC_FAST_SOON_SEC,
  TTC_RUN_SOON_SEC,
  TTC_WALK_SOON_SEC,
  TTC_LATCH_RELEASE_MARGIN,
} from '../src/config.ts'
import {
  SPEED_PROFILES,
  SPEED_PROFILE_IDS,
  SpeedProfileTracker,
  SpeedSampler,
  TtcStageLatch,
  circularWeightedMean,
  evaluateTtc,
  lookAheadOffsetM,
  predictDisplayPosition,
  profileEmaAlpha,
  shouldPreRenderSketch,
  speedHeadingWeights,
  speedProfileOf,
  suppressSketchForTurn,
  ttcStageFor,
  type TtcStage,
} from '../src/core/navigation/speed-profile.ts'
import { ScreenWakeLockManager, type WakeLockSentinelLike } from '../src/companion/wake-lock.ts'
import { PocketSession, type PocketCriticalStatus, type PocketView } from '../src/companion/pocket-mode.ts'
import { createCompassSensor } from '../src/companion/compass-sensor.ts'
import { freshnessLevel, freshnessStatusText, freshnessThresholds } from '../src/glasses/freshness.ts'
import { LatestWinsQueue, RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { buildAdaptiveMoveUi } from '../src/glasses/view.ts'
import { approachParts, prepareWord } from '../src/core/routing/maneuver.ts'
import { SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'

// =========================================================================== ① 플래그 기본값
describe('v1.1.0 ① 롤백 플래그 — P0 8개 기본 ON · P1 5개 기본 OFF', () => {
  it('P0 = pocketModeV1 · wakeLockV1 · pocketHiddenPolicyV1 · locationFreshnessV1 · speedProfileV1 · ttcManeuverV1 · blePriorityV1 · runUiV1 (모두 true)', () => {
    for (const f of [
      'pocketModeV1', 'wakeLockV1', 'pocketHiddenPolicyV1', 'locationFreshnessV1',
      'speedProfileV1', 'ttcManeuverV1', 'blePriorityV1', 'runUiV1',
    ] as const) {
      expect(DEFAULT_FEATURE_FLAGS[f], f).toBe(true)
    }
  })

  it('P1 = adaptiveEmaV1 · positionPredictionV1 · speedHeadingFusionV1 · sketchLookAheadV1 · sketchPreRenderV1 (모두 false)', () => {
    for (const f of ['adaptiveEmaV1', 'positionPredictionV1', 'speedHeadingFusionV1', 'sketchLookAheadV1', 'sketchPreRenderV1'] as const) {
      expect(DEFAULT_FEATURE_FLAGS[f], f).toBe(false)
    }
  })
})

// =========================================================================== ② speedProfileV1
describe('v1.1.0 ② speedProfileV1 — 3단계 속도 프로필 히스테리시스 · 저신뢰 보류', () => {
  it('프로필 표 — 대표 속도 1.3 / FAST 1.7~2.5 / RUN 2.5~4.0 · TTC 임계 12/5/2 · 14/6/2.5 · 15/6/3 · look-ahead 60/70/80%', () => {
    expect([...SPEED_PROFILE_IDS]).toEqual(['WALK', 'FAST', 'RUN'])
    expect(SPEED_PROFILES.WALK.representativeMps).toBe(1.3)
    expect(SPEED_PROFILES.FAST.representativeMps).toBeGreaterThanOrEqual(1.7)
    expect(SPEED_PROFILES.FAST.representativeMps).toBeLessThanOrEqual(2.5)
    expect(SPEED_PROFILES.RUN.representativeMps).toBeGreaterThanOrEqual(2.5)
    expect(SPEED_PROFILES.RUN.representativeMps).toBeLessThanOrEqual(4.0)
    expect([SPEED_PROFILES.WALK.ttcSoonSec, SPEED_PROFILES.WALK.ttcPrepareSec, SPEED_PROFILES.WALK.ttcNowSec]).toEqual([12, 5, 2])
    expect([SPEED_PROFILES.FAST.ttcSoonSec, SPEED_PROFILES.FAST.ttcPrepareSec, SPEED_PROFILES.FAST.ttcNowSec]).toEqual([14, 6, 2.5])
    expect([SPEED_PROFILES.RUN.ttcSoonSec, SPEED_PROFILES.RUN.ttcPrepareSec, SPEED_PROFILES.RUN.ttcNowSec]).toEqual([15, 6, 3])
    expect([SPEED_PROFILES.WALK.lookAheadRatio, SPEED_PROFILES.FAST.lookAheadRatio, SPEED_PROFILES.RUN.lookAheadRatio]).toEqual([0.6, 0.7, 0.8])
    expect(SPEED_PROFILES.WALK.gpsHeadingWeight).toBe(0.65)
    expect(SPEED_PROFILES.FAST.gpsHeadingWeight).toBe(0.85)
    expect(SPEED_PROFILES.RUN.gpsHeadingWeight).toBe(0.95)
  })

  it('WALK→FAST: ≥1.7 m/s 가 1.5초 유지돼야 전환 — 1.4초에는 아직 WALK', () => {
    const tr = new SpeedProfileTracker('WALK')
    expect(tr.update(1.8, true, 0).profile).toBe('WALK')
    expect(tr.update(1.8, true, 1499).profile).toBe('WALK')
    const r = tr.update(1.8, true, 1500)
    expect(r.profile).toBe('FAST')
    expect(r.changed).toBe(true)
  })

  it('FAST→RUN: ≥2.5 m/s 가 1.0초 · WALK→RUN 직행도 1.0초', () => {
    const tr = new SpeedProfileTracker('FAST')
    expect(tr.update(2.6, true, 0).profile).toBe('FAST')
    expect(tr.update(2.6, true, 999).profile).toBe('FAST')
    expect(tr.update(2.6, true, 1000).profile).toBe('RUN')
    const w = new SpeedProfileTracker('WALK')
    w.update(3.0, true, 0)
    expect(w.update(3.0, true, 1000).profile).toBe('RUN')
  })

  it('RUN→FAST: ≤2.2 m/s 가 3.0초 · 2.2~2.5 사이는 RUN 유지(히스테리시스)', () => {
    const tr = new SpeedProfileTracker('RUN')
    expect(tr.update(2.35, true, 0).profile).toBe('RUN')
    expect(tr.update(2.0, true, 100).profile).toBe('RUN')
    expect(tr.update(2.0, true, 3099).profile).toBe('RUN')
    expect(tr.update(2.0, true, 3100).profile).toBe('FAST')
  })

  it('FAST→WALK: ≤1.4 m/s 가 3.0초 · 1.4~1.7 사이는 FAST 유지', () => {
    const tr = new SpeedProfileTracker('FAST')
    expect(tr.update(1.55, true, 0).profile).toBe('FAST')
    expect(tr.update(1.2, true, 1000).profile).toBe('FAST')
    expect(tr.update(1.2, true, 3999).profile).toBe('FAST')
    expect(tr.update(1.2, true, 4000).profile).toBe('WALK')
  })

  it('STOP: ≤0.3 m/s 가 2.0초 → stopped · 프로필 WALK 로 내려간다 · 다시 달리면 WALK→RUN 1.0초', () => {
    const tr = new SpeedProfileTracker('RUN')
    tr.update(0.2, true, 0)
    expect(tr.isStopped).toBe(false)
    const s = tr.update(0.2, true, 2000)
    expect(s.stopped).toBe(true)
    expect(s.profile).toBe('WALK')
    tr.update(3.2, true, 3000)
    const r = tr.update(3.2, true, 4000)
    expect(r.profile).toBe('RUN')
    expect(r.stopped).toBe(false)
  })

  it('저신뢰(confidenceOk=false) — 전환을 보류(hold)하고 타이머를 진행하지 않는다', () => {
    const tr = new SpeedProfileTracker('WALK')
    expect(tr.update(2.8, false, 0).held).toBe(true)
    expect(tr.update(2.8, false, 5000).held).toBe(true)
    expect(tr.profile).toBe('WALK')
    // 신뢰가 돌아온 뒤에야 1.0초를 채워 RUN 전환
    tr.update(2.8, true, 6000)
    expect(tr.update(2.8, true, 6999).profile).toBe('WALK')
    expect(tr.update(2.8, true, 7000).profile).toBe('RUN')
  })

  it('속도 없음(null) — 프로필 유지 · held', () => {
    const tr = new SpeedProfileTracker('FAST')
    const r = tr.update(null, true, 0)
    expect(r.held).toBe(true)
    expect(r.profile).toBe('FAST')
    expect(r.speedMps).toBeNull()
  })
})

// =========================================================================== ③ SpeedSampler
describe('v1.1.0 ③ SpeedSampler — 위치 차분·GPS speed · 4.0 m/s 는 이상치 아님', () => {
  const LAT0 = 35.1152
  const LON0 = 129.0422
  const mLat = (m: number) => LAT0 + m / 110540

  it('위치 차분으로 속도(m/s) — 1초에 3m → 3.0 m/s', () => {
    const sp = new SpeedSampler({ alpha: 0.5 })
    expect(sp.update({ lat: LAT0, lon: LON0, atMs: 0, accuracyM: 8 }).reliable).toBe(false)
    const r = sp.update({ lat: mLat(3), lon: LON0, atMs: 1000, accuracyM: 8 })
    expect(r.reliable).toBe(true)
    expect(r.speedMps).toBeCloseTo(3.0, 1)
  })

  it('GPS speed 가 있으면 우선 · 4.0 m/s(최대 질주)는 이상치로 보지 않는다', () => {
    const sp = new SpeedSampler()
    sp.update({ lat: LAT0, lon: LON0, atMs: 0, accuracyM: 8 })
    const r = sp.update({ lat: LAT0, lon: LON0, atMs: 1000, gpsSpeedMps: 4.0, accuracyM: 8 })
    expect(r.reliable).toBe(true)
    expect(r.speedMps).toBeCloseTo(4.0, 2)
  })

  it('12 m/s 초과(EST_OUTLIER_SPEED_MPS) · 정확도 >25m · 간격 >5초 → 신뢰 불가', () => {
    const sp = new SpeedSampler()
    sp.update({ lat: LAT0, lon: LON0, atMs: 0, accuracyM: 8 })
    expect(sp.update({ lat: mLat(13), lon: LON0, atMs: 1000, accuracyM: 8 }).reliable).toBe(false)
    expect(sp.update({ lat: mLat(10), lon: LON0, atMs: 2000, accuracyM: 40 }).reliable).toBe(false)
    expect(sp.update({ lat: mLat(10), lon: LON0, atMs: 9000, accuracyM: 8 }).reliable).toBe(false)
  })
})

// =========================================================================== ④ TTC
describe('v1.1.0 ④ ttcManeuverV1 — TTC 단계 · 회전 ID 단계 고정(latch)', () => {
  it('프로필별 TTC 임계 — WALK 12/5/2 · FAST 14/6/2.5 · RUN 15/6/3', () => {
    expect(ttcStageFor(12, speedProfileOf('WALK'))).toBe('soon')
    expect(ttcStageFor(12.1, speedProfileOf('WALK'))).toBe('straight')
    expect(ttcStageFor(5, speedProfileOf('WALK'))).toBe('prepare')
    expect(ttcStageFor(2, speedProfileOf('WALK'))).toBe('now')
    expect(ttcStageFor(13, speedProfileOf('FAST'))).toBe('soon')
    expect(ttcStageFor(5.5, speedProfileOf('FAST'))).toBe('prepare')
    expect(ttcStageFor(2.4, speedProfileOf('FAST'))).toBe('now')
    expect(ttcStageFor(14, speedProfileOf('RUN'))).toBe('soon')
    expect(ttcStageFor(5, speedProfileOf('RUN'))).toBe('prepare')
    expect(ttcStageFor(2.9, speedProfileOf('RUN'))).toBe('now')
  })

  it('evaluateTtc — 30m / 2.2 m/s = 13.6초 → FAST soon · 정지·속도 없음 → null/straight', () => {
    const ev = evaluateTtc(30, 2.2, speedProfileOf('FAST'))
    expect(ev.ttcSec).toBeCloseTo(13.64, 1)
    expect(ev.stage).toBe('soon')
    expect(evaluateTtc(30, 0.1, speedProfileOf('FAST'))).toEqual({ ttcSec: null, stage: 'straight' })
    expect(evaluateTtc(30, null, speedProfileOf('WALK'))).toEqual({ ttcSec: null, stage: 'straight' })
    // 4.0 m/s 질주 — 60m ≈ 15초 → RUN soon
    expect(evaluateTtc(60, 4.0, speedProfileOf('RUN')).stage).toBe('soon')
  })

  it('TtcStageLatch — 같은 회전 안에서 상향은 즉시 · 하향은 임계×1.15 넘어야 · 회전 키가 바뀌면 초기화', () => {
    const p = speedProfileOf('RUN')
    const latch = new TtcStageLatch()
    expect(latch.update({ key: '1:2:right', raw: 'prepare', ttcSec: 5.5, profile: p })).toBe('prepare')
    // TTC 가 soon 범위로 돌아가도(임계×1.15 = 6.9 이하) prepare 유지(왕복 금지)
    expect(latch.update({ key: '1:2:right', raw: 'soon', ttcSec: 6.5, profile: p })).toBe('prepare')
    // prepare 임계 6 × 1.15 = 6.9 초과 → 실제 후퇴로 인정해 soon
    expect(latch.update({ key: '1:2:right', raw: 'soon', ttcSec: 7.5, profile: p })).toBe('soon')
    // 상향은 즉시 now
    expect(latch.update({ key: '1:2:right', raw: 'now', ttcSec: 2, profile: p })).toBe('now')
    // 다른 회전 ID → 초기화
    expect(latch.update({ key: '1:3:left', raw: 'straight', ttcSec: 40, profile: p })).toBe('straight')
    expect(TTC_LATCH_RELEASE_MARGIN).toBe(1.15)
  })

  it('TTC 활성인데 신호 불확실 → uncertain(거리 기반 폴백) · suppressSketchForTurn(TTC ≤ 3초)', () => {
    expect(suppressSketchForTurn(2.5)).toBe(true)
    expect(suppressSketchForTurn(3)).toBe(true)
    expect(suppressSketchForTurn(3.1)).toBe(false)
    expect(suppressSketchForTurn(null)).toBe(false)
  })
})

// =========================================================================== ⑤ Wake Lock
describe('v1.1.0 ⑤ wakeLockV1 — Screen Wake Lock 획득·실패 폴백·해제', () => {
  function sentinel(): WakeLockSentinelLike & { releaseCalls: number; fireRelease: () => void } {
    let cb: (() => void) | null = null
    const s: any = {
      released: false,
      releaseCalls: 0,
      async release() {
        s.releaseCalls++
        s.released = true
        cb?.()
      },
      addEventListener(type: string, l: () => void) { if (type === 'release') cb = l },
      removeEventListener() { cb = null },
      fireRelease() { s.released = true; cb?.() },
    }
    return s
  }

  it('미지원(navigator.wakeLock 없음) → 요청 0회 · unsupported · 던지지 않고 false', async () => {
    const wl = new ScreenWakeLockManager({ env: {} })
    expect(wl.supported).toBe(false)
    expect(await wl.acquire()).toBe(false)
    expect(wl.state).toBe('unsupported')
    expect(wl.acquireCount).toBe(0)
  })

  it('획득 성공 → held · 중복 획득은 요청 1회 · release → sentinel.release 호출 · idle', async () => {
    let requests = 0
    const s = sentinel()
    const wl = new ScreenWakeLockManager({
      env: { wakeLock: { request: async (t) => { requests++; expect(t).toBe('screen'); return s } } },
    })
    expect(await wl.acquire()).toBe(true)
    expect(wl.state).toBe('held')
    expect(wl.held).toBe(true)
    expect(wl.acquireCount).toBe(1)
    expect(await wl.acquire()).toBe(true)
    expect(requests).toBe(1)
    await wl.release()
    expect(s.releaseCalls).toBe(1)
    expect(wl.state).toBe('idle')
    expect(wl.held).toBe(false)
  })

  it('시스템이 자동 해제(release 이벤트) → released · reacquire 로 다시 획득', async () => {
    let requests = 0
    const s = sentinel()
    const wl = new ScreenWakeLockManager({
      env: { wakeLock: { request: async () => { requests++; return s } } },
    })
    await wl.acquire()
    s.fireRelease()
    expect(wl.state).toBe('released')
    expect(wl.held).toBe(false)
    expect(await wl.reacquire()).toBe(true)
    expect(requests).toBe(2)
    expect(wl.state).toBe('held')
  })

  it('거부(NotAllowedError) → denied · 그 밖 오류 → error · 던지지 않고 가짜 성공 없음', async () => {
    const denied = new ScreenWakeLockManager({
      env: { wakeLock: { request: async () => { const e = new Error('not allowed'); e.name = 'NotAllowedError'; throw e } } },
    })
    expect(await denied.acquire()).toBe(false)
    expect(denied.state).toBe('denied')
    expect(denied.rejections).toBe(1)
    expect(denied.held).toBe(false)
    const err = new ScreenWakeLockManager({
      env: { wakeLock: { request: async () => { throw new Error('boom') } } },
    })
    expect(await err.acquire()).toBe(false)
    expect(err.state).toBe('error')
  })
})

// =========================================================================== ⑥⑦ PocketSession
function makeClock(start = 1_000_000) {
  let now = start
  let seq = 1
  const timers = new Map<number, { at: number; cb: () => void }>()
  return {
    now: () => now,
    setTimer: (cb: () => void, ms: number) => {
      const id = seq++
      timers.set(id, { at: now + ms, cb })
      return id
    },
    clearTimer: (h: unknown) => { timers.delete(h as number) },
    advance(ms: number) {
      now += ms
      for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && timers.has(id)) {
          timers.delete(id)
          t.cb()
        }
      }
    },
    pending: () => timers.size,
  }
}

function makePocket(overrides: { lang?: string; wake?: ScreenWakeLockManager | null; env?: any } = {}) {
  const clock = makeClock()
  let lang = overrides.lang ?? 'ko'
  const views: PocketView[] = []
  const critical: Array<PocketCriticalStatus | null> = []
  let resyncs = 0
  let wakeRequests = 0
  const wake =
    overrides.wake !== undefined
      ? overrides.wake
      : new ScreenWakeLockManager({
          env: overrides.env ?? {
            wakeLock: {
              request: async () => {
                wakeRequests++
                const s: any = { released: false, async release() { s.released = true }, addEventListener() {}, removeEventListener() {} }
                return s
              },
            },
          },
        })
  const session = new PocketSession({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    wakeLock: wake,
    getLang: () => lang,
    onRender: (v) => views.push(v),
    onCriticalStatus: (s) => critical.push(s),
    onResync: () => { resyncs++ },
  })
  return { session, clock, views, critical, wake, get wakeRequests() { return wakeRequests }, setLang: (l: string) => { lang = l }, resyncCount: () => resyncs }
}

describe('v1.1.0 ⑥ pocketModeV1 — 자동 진입 · 길게 눌러 해제 · 정직 문구 · 5개 국어', () => {
  it('안내 시작 → 자동 locked 진입 · OLED 순수 검정(#000000) · 읽기 편한 회색 글자(순백 아님) · 폰 화면을 켜 두세요 1회 · Wake Lock 획득', async () => {
    const P = makePocket()
    P.session.startNavigation()
    await Promise.resolve()
    const v = P.session.view()
    expect(v.visible).toBe(true)
    expect(v.phase).toBe('locked')
    expect(v.locked).toBe(true)
    expect(v.bg).toBe('#000000')
    expect(POCKET_BG_HEX).toBe('#000000')
    expect(v.dimText).toBe(POCKET_DIM_TEXT_HEX)
    // v1.3.3 — 어두운 #2a2a2a → 읽기 편한 중간 회색 #8a8a8a(순백 눈부심은 아니다)
    expect(POCKET_DIM_TEXT_HEX).toBe('#8a8a8a')
    const hex = v.dimText.replace('#', '')
    const r = parseInt(hex.slice(0, 2), 16)
    expect(r).toBeGreaterThanOrEqual(0x80)
    expect(r).toBeLessThan(0xf0)
    expect(v.banner).toBe('폰 화면을 켜 두세요')
    expect(v.title).toBe('포켓 모드')
    expect(v.hint).toBe('길게 눌러 잠금 해제')
    expect(v.exitLabel).toBeNull()
    expect(v.honestNote).toContain('화면을 끄면')
    expect(P.wakeRequests).toBe(1)
    // 배너는 1회성 — 6초 뒤 사라진다
    P.clock.advance(6000)
    expect(P.session.view().banner).toBeNull()
  })

  it('길게 누르기(1.2초) 로만 잠금 해제 — 짧게 떼면 유지 · 해제 후 종료/다시 잠그기 버튼', () => {
    const P = makePocket()
    P.session.startNavigation()
    P.session.pointerDown()
    P.clock.advance(POCKET_UNLOCK_HOLD_MS - 10)
    P.session.pointerUp()
    P.clock.advance(200)
    expect(P.session.phase).toBe('locked')
    P.session.pointerDown()
    P.clock.advance(POCKET_UNLOCK_HOLD_MS)
    expect(P.session.phase).toBe('unlocked')
    const v = P.session.view()
    expect(v.exitLabel).toBe('포켓 모드 끄기')
    expect(v.relockLabel).toBe('다시 잠그기')
    expect(v.hint).toBeNull()
    // 다시 잠그기
    P.session.relock()
    expect(P.session.phase).toBe('locked')
    // 수동 종료 · 다시 켜기
    P.session.unlock()
    P.session.exitManual()
    expect(P.session.view().visible).toBe(false)
    expect(P.session.phase).toBe('off')
    P.session.reenter()
    expect(P.session.phase).toBe('locked')
    expect(P.session.view().visible).toBe(true)
  })

  it('안내 종료 → 오버레이 off · Wake Lock 해제 · 타이머 정리', async () => {
    const P = makePocket()
    P.session.startNavigation()
    await Promise.resolve()
    await Promise.resolve()
    expect(P.wake!.state).toBe('held')
    P.session.stopNavigation()
    await Promise.resolve()
    await Promise.resolve()
    expect(P.session.phase).toBe('off')
    expect(P.session.view().visible).toBe(false)
    expect(P.wake!.state).toBe('idle')
    expect(P.session.hasPendingTimers()).toBe(false)
  })

  it('정직 문구 5개 국어 — 폰 화면을 켜 두세요 · 화면이 꺼져 안내 지연 · 위치 다시 맞추는 중 · 포켓 모드 · 길게 눌러 잠금 해제', () => {
    expect([...SUPPORTED_LANGUAGES]).toEqual(['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    for (const l of SUPPORTED_LANGUAGES) {
      for (const k of ['pocketMode', 'pocketKeepScreenOn', 'pocketScreenOffDelay', 'pocketResyncing', 'pocketHoldToUnlock', 'pocketExit', 'pocketRelock', 'pocketHonestNote', 'pocketWakeLockOn', 'pocketWakeLockUnsupported', 'runSecLeft'] as const) {
        expect(t(l, k).trim().length, `${l}.${k}`).toBeGreaterThan(0)
      }
    }
    expect(t('ko', 'pocketKeepScreenOn')).toBe('폰 화면을 켜 두세요')
    expect(t('ko', 'pocketScreenOffDelay')).toBe('화면이 꺼져 안내 지연')
    expect(t('ko', 'pocketResyncing')).toBe('위치 다시 맞추는 중')
    expect(t('en', 'pocketKeepScreenOn')).toBe('Keep phone screen on')
    expect(t('en', 'pocketResyncing')).toBe('Resyncing location')
    expect(t('ja', 'pocketScreenOffDelay')).toBe('画面オフで案内遅延')
    expect(t('zh-Hans', 'pocketResyncing')).toBe('正在重新定位')
    expect(t('zh-Hant', 'pocketScreenOffDelay')).toBe('關螢幕中，指引延遲')
    // 어떤 언어에도 스페인어(es)는 없다
    expect(SUPPORTED_LANGUAGES.includes('es' as never)).toBe(false)
  })
})

describe('v1.1.0 ⑦ pocketHiddenPolicyV1 — hidden 유예 · BACKGROUND_RISK · 복귀 RECOVERING', () => {
  it('hidden → 유예(1.5초) 동안은 위험 표시 없음 · 유예를 넘기면 BACKGROUND_RISK + 화면이 꺼져 안내 지연', () => {
    const P = makePocket()
    P.session.startNavigation()
    P.clock.advance(10_000) // 배너 정리
    P.session.handleHidden()
    P.clock.advance(POCKET_HIDDEN_GRACE_MS - 1)
    expect(P.session.hiddenRisk).toBe(false)
    expect(P.critical.filter((s) => s === 'BACKGROUND_RISK')).toHaveLength(0)
    P.clock.advance(1)
    expect(P.session.hiddenRisk).toBe(true)
    expect(P.critical).toContain('BACKGROUND_RISK')
    expect(P.session.view().banner).toBe('화면이 꺼져 안내 지연')
  })

  it('유예 안에 복귀 → 위험·재동기화 없음(센서 유지)', () => {
    const P = makePocket()
    P.session.startNavigation()
    P.session.handleHidden()
    P.clock.advance(POCKET_HIDDEN_GRACE_MS - 100)
    expect(P.session.handleVisible()).toBe(false)
    P.clock.advance(500)
    expect(P.session.hiddenRisk).toBe(false)
    expect(P.session.recovering).toBe(false)
    expect(P.resyncCount()).toBe(0)
  })

  it('BACKGROUND_RISK 뒤 복귀 → RECOVERING · 위치 다시 맞추는 중 · Wake Lock 재획득 · 센서 재시작 요청(onResync) → 새 fix 로 해제', async () => {
    const P = makePocket()
    P.session.startNavigation()
    P.clock.advance(10_000)
    P.session.handleHidden()
    P.clock.advance(POCKET_HIDDEN_GRACE_MS)
    expect(P.session.hiddenRisk).toBe(true)
    const resumed = P.session.handleVisible()
    await Promise.resolve()
    expect(resumed).toBe(true)
    expect(P.session.recovering).toBe(true)
    expect(P.critical).toContain('RECOVERING')
    expect(P.resyncCount()).toBe(1)
    expect(P.session.view().banner).toBe('위치 다시 맞추는 중')
    // 새 유효 fix → RECOVERING 해제 + `폰 화면을 켜 두세요` 1회 다시 안내
    P.clock.advance(500)
    P.session.noteFreshFix()
    expect(P.session.recovering).toBe(false)
    expect(P.session.view().banner).toBe('폰 화면을 켜 두세요')
    expect(P.session.phase).toBe('locked')
  })

  it('비활성(안내 중 아님)에는 hidden 이벤트가 아무것도 하지 않는다', () => {
    const P = makePocket()
    P.session.handleHidden()
    P.clock.advance(5000)
    expect(P.session.hiddenRisk).toBe(false)
    expect(P.critical).toHaveLength(0)
    expect(P.session.phase).toBe('off')
  })
})

// =========================================================================== ⑧ locationFreshnessV1
describe('v1.1.0 ⑧ locationFreshnessV1 — 속도별 신선도 임계값', () => {
  it('WALK 3/5/10초 · FAST 2/3.5/7초 · RUN 정상 ≤1 / 주의 1~2 / 불확실 >2 / 중단 >5초', () => {
    expect(freshnessThresholds('WALK')).toEqual({ delayMs: 3000, checkingMs: 5000, staleMs: FRESH_WALK_STALE_MS })
    expect(freshnessThresholds('FAST')).toEqual({ delayMs: 2000, checkingMs: 3500, staleMs: 7000 })
    expect(freshnessThresholds('RUN')).toEqual({ delayMs: FRESH_RUN_DELAY_MS, checkingMs: FRESH_RUN_CHECKING_MS, staleMs: FRESH_RUN_STALE_MS })
    expect(freshnessThresholds(null)).toEqual(freshnessThresholds('WALK'))
    const run = freshnessThresholds('RUN')
    expect(freshnessLevel(999, run)).toBe('live')
    expect(freshnessLevel(1000, run)).toBe('delay')
    expect(freshnessLevel(2000, run)).toBe('checking')
    expect(freshnessLevel(5000, run)).toBe('locating')
    const fast = freshnessThresholds('FAST')
    expect(freshnessLevel(FRESH_FAST_CHECKING_MS, fast)).toBe('checking')
    const walk = freshnessThresholds('WALK')
    expect(freshnessLevel(2999, walk)).toBe('live')
    expect(freshnessLevel(3000, walk)).toBe('delay')
  })

  it('상태 문구 — 위치 갱신 중 · GPS 지연 · N초 전 · 위치 신호 대기 (기존 문구 유지)', () => {
    expect(freshnessStatusText('ko', 'delay')).toBe('위치 갱신 중')
    expect(freshnessStatusText('ko', 'checking', { ageMs: 6400 })).toBe('GPS 지연 · 6초 전')
    expect(freshnessStatusText('ko', 'locating')).toBe('위치 신호 대기')
    expect(freshnessStatusText('ko', 'live')).toBeNull()
  })
})

// =========================================================================== ⑨ blePriorityV1
describe('v1.1.0 ⑨ blePriorityV1 — latest-wins 우선순위 큐 · 회전 임박 약도 억제', () => {
  it('같은 키는 쌓지 않고 최신 1개로 교체(latest-wins) · 높은 우선순위(critical > turn > dial > sketch) 먼저 꺼낸다', () => {
    const q = new LatestWinsQueue<string>()
    q.enqueue('sketch', 'sketch', 'old-frame', 0)
    q.enqueue('sketch', 'sketch', 'new-frame', 10)
    expect(q.size).toBe(1)
    q.enqueue('dial', 'dial', 'dial-1', 20)
    q.enqueue('status', 'critical', 'BACKGROUND_RISK', 30)
    q.enqueue('turn-text', 'turn', '곧 우회전', 40)
    const order: string[] = []
    let e = q.dequeue()
    while (e) {
      order.push(`${e.priority}:${e.key}:${e.value}`)
      e = q.dequeue()
    }
    expect(order).toEqual([
      'critical:status:BACKGROUND_RISK',
      'turn:turn-text:곧 우회전',
      'dial:dial:dial-1',
      'sketch:sketch:new-frame',
    ])
    expect(q.size).toBe(0)
  })

  it('RenderScheduler — TTC ≤ 3초면 약도 억제 · TTC 가 멀어지면 해제 · 최대 4초 유지', () => {
    const rs = new RenderScheduler()
    const t0 = 100_000
    expect(rs.sketchSuppressed(t0)).toBe(false)
    rs.noteTurnImminent(2.5, t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    expect(rs.sketchSuppressed(t0 + 2499)).toBe(true)
    expect(rs.sketchSuppressWaitMs(t0)).toBe(2500)
    expect(rs.sketchSuppressed(t0 + 2500)).toBe(false)
    rs.noteTurnImminent(3, t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    rs.noteTurnImminent(12, t0 + 100) // 멀어짐 → 즉시 해제
    expect(rs.sketchSuppressed(t0 + 100)).toBe(false)
  })

  it('임계 상태(BACKGROUND_RISK · RECOVERING · OFF_ROUTE) 우선 창 동안 약도 억제 · 5초 뒤 해제', () => {
    const rs = new RenderScheduler()
    const t0 = 200_000
    rs.setCriticalStatus('BACKGROUND_RISK', t0)
    expect(rs.criticalStatusActive(t0)).toBe(true)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    expect(rs.sketchSuppressed(t0 + BLE_CRITICAL_STATUS_HOLD_MS)).toBe(false)
    rs.setCriticalStatus('RECOVERING', t0)
    expect(rs.sketchSuppressed(t0 + 1000)).toBe(true)
    rs.setCriticalStatus(null, t0 + 2000)
    expect(rs.sketchSuppressed(t0 + 3000)).toBe(false)
  })
})

// =========================================================================== ⑩ runUiV1
describe('v1.1.0 ⑩ runUiV1 — 속도 적응형 이동 화면 문구(RUN 남은 초 · FAST 화살표 중심 · 5개 국어)', () => {
  const base = { lang: 'ko', maneuverType: 'right' as const, distanceM: 35, phase: 'approach' as const, imperial: false, enabled: true }

  it('RUN — 방향 어휘 + 남은 초(남은 8초) + 거리(다이얼 큰 숫자) · 5개 국어', () => {
    const ui = buildAdaptiveMoveUi({ ...base, profile: 'RUN', ttcStage: 'soon', ttcSec: 7.6 })
    expect(ui.mode).toBe('run')
    expect(ui.dirWord).toBe('우회전')
    expect(ui.dirDist).toBe('남은 8초')
    expect(ui.remainingSec).toBe(8)
    for (const l of SUPPORTED_LANGUAGES) {
      const u = buildAdaptiveMoveUi({ ...base, lang: l, profile: 'RUN', ttcStage: 'soon', ttcSec: 8 })
      expect(u.secText, l).toBe(t(l, 'runSecLeft', { sec: 8 }))
      expect(u.mode, l).toBe('run')
    }
    expect(t('ko', 'runSecLeft', { sec: 8 })).toBe('남은 8초')
  })

  it('FAST — 화살표 중심: 방향 어휘 + 곧/준비 + 상태 줄에 남은 초 덧붙임', () => {
    const ui = buildAdaptiveMoveUi({ ...base, profile: 'FAST', ttcStage: 'prepare', ttcSec: 5.5 })
    expect(ui.mode).toBe('fast')
    expect(ui.dirWord).toBe('우회전 준비')
    expect(ui.dirDist).toBe('')
    expect(ui.statusAppend).toBe('남은 6초')
  })

  it('WALK — 기존 안내 그대로 · runUiV1 OFF(disabled) 면 프로필과 무관하게 WALK 문구', () => {
    const walk = buildAdaptiveMoveUi({ ...base, profile: 'WALK', ttcStage: 'soon', ttcSec: 9 })
    expect(walk.mode).toBe('walk')
    expect(walk.dirWord).toBe('우회전')
    expect(walk.dirDist).toBe('곧')
    const off = buildAdaptiveMoveUi({ ...base, profile: 'RUN', ttcStage: 'soon', ttcSec: 8, enabled: false })
    expect(off.mode).toBe('walk')
    expect(off.secText).toBeNull()
  })

  it('`여기서 ○○` 는 phase=here(거리 ≤5m · 정확도 · 2 fix 일관성 게이트 통과)일 때만 — TTC now 만으로는 안 나온다', () => {
    const nowOnly = buildAdaptiveMoveUi({ ...base, profile: 'RUN', ttcStage: 'now', ttcSec: 2, phase: 'approach', distanceM: 8 })
    expect(nowOnly.dirWord).not.toContain('여기서')
    const here = buildAdaptiveMoveUi({ ...base, profile: 'RUN', ttcStage: 'now', ttcSec: 1, phase: 'here', distanceM: 3 })
    expect(here.dirWord).toBe('여기서 우회전')
  })

  it('`○○ 준비` 5개 국어 — 우회전 준비 / Prepare right / 右折準備 / 准备右转 / 準備右轉', () => {
    expect(prepareWord('right', 'ko')).toBe('우회전 준비')
    expect(prepareWord('right', 'en')).toBe('Prepare right')
    expect(prepareWord('right', 'ja')).toBe('右折準備')
    expect(prepareWord('right', 'zh-Hans')).toBe('准备右转')
    expect(prepareWord('right', 'zh-Hant')).toBe('準備右轉')
    // prepare 단계에서는 `곧` 이 아닌 준비 문구
    expect(approachParts('right', 8, 'ko', 'approach', false, 'prepare')).toEqual({ dir: '우회전 준비', dist: '' })
    expect(approachParts('right', 8, 'ko', 'approach', false, 'soon')).toEqual({ dir: '우회전', dist: '곧' })
    // v1.0.0(ttcStage 없음) 거리 기반은 그대로
    expect(approachParts('right', 30, 'ko', 'approach', false, null)).toEqual({ dir: '우회전', dist: '곧' })
  })
})

// =========================================================================== ⑪ P1 헬퍼(기본 OFF)
describe('v1.1.0 ⑪ P1 헬퍼 — 표시 전용 예측 · 헤딩 가중 · look-ahead · 선제 렌더 창', () => {
  it('predictDisplayPosition — 조건 불충족이면 입력 그대로 · 충족하면 lead-time 만큼만(상한 leadSec/leadMeters) · 기본값은 아무도 부르지 않는다(P1 OFF)', () => {
    expect(DEFAULT_FEATURE_FLAGS.positionPredictionV1).toBe(false)
    const base = { lat: 35.1, lon: 129.0, headingDeg: 90, speedMps: 3.5, locationFresh: true, headingReliable: true, speedReliable: true }
    const run = predictDisplayPosition(base, 'RUN')
    expect(run.applied).toBe(true)
    expect(run.leadM).toBeLessThanOrEqual(4)
    expect(run.lon).toBeGreaterThan(base.lon)
    expect(predictDisplayPosition({ ...base, locationFresh: false }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, speedReliable: false }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, nearManeuver: true }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, offRoute: true }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, turning: true }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, speedMps: 0.1 }, 'RUN').applied).toBe(false)
    const walk = predictDisplayPosition(base, 'WALK')
    expect(walk.leadM).toBeLessThanOrEqual(1)
  })

  it('speedHeadingWeights — WALK 65:35 · FAST 85:15 · RUN 95:5 · 포켓 모드 100:0', () => {
    expect(speedHeadingWeights('WALK')).toEqual({ gps: 0.65, compass: 0.35 })
    expect(speedHeadingWeights('FAST')).toEqual({ gps: 0.85, compass: 0.15 })
    expect(speedHeadingWeights('RUN')).toEqual({ gps: 0.95, compass: 0.05 })
    expect(speedHeadingWeights('RUN', true)).toEqual({ gps: 1, compass: 0 })
    expect(DEFAULT_FEATURE_FLAGS.speedHeadingFusionV1).toBe(false)
  })

  it('circularWeightedMean — 359°와 1°의 평균은 0°(180° 아님) · 거의 반대면 null', () => {
    const m = circularWeightedMean(359, 0.5, 1, 0.5)!
    expect(Math.min(m, 360 - m)).toBeLessThan(0.01)
    expect(circularWeightedMean(0, 0.5, 180, 0.5)).toBeNull()
    const w = circularWeightedMean(350, 0.95, 90, 0.05)!
    expect(Math.min(Math.abs(w - 350), 360 - Math.abs(w - 350))).toBeLessThan(10)
  })

  it('lookAheadOffsetM 60/70/80% · shouldPreRenderSketch 15~3초 창 · profileEmaAlpha(adaptiveEmaV1 OFF)', () => {
    expect(lookAheadOffsetM(300, 'WALK')).toBe(30)
    expect(lookAheadOffsetM(300, 'FAST')).toBe(60)
    expect(lookAheadOffsetM(300, 'RUN')).toBe(90)
    expect(DEFAULT_FEATURE_FLAGS.sketchLookAheadV1).toBe(false)
    expect(shouldPreRenderSketch(15)).toBe(true)
    expect(shouldPreRenderSketch(12)).toBe(true)
    expect(shouldPreRenderSketch(3)).toBe(false)
    expect(shouldPreRenderSketch(16)).toBe(false)
    expect(DEFAULT_FEATURE_FLAGS.sketchPreRenderV1).toBe(false)
    expect(profileEmaAlpha('good', 'moving', 'RUN')).toBe(0.92)
    expect(profileEmaAlpha('fair', 'moving', 'FAST')).toBe(0.65)
    expect(profileEmaAlpha('good', 'stationary', 'RUN')).toBeNull()
    expect(profileEmaAlpha('poor', 'moving', 'RUN')).toBeNull()
    expect(DEFAULT_FEATURE_FLAGS.adaptiveEmaV1).toBe(false)
  })

  it('TTC 상수 일치 — config 상수와 프로필 표가 같다', () => {
    expect(TTC_WALK_SOON_SEC).toBe(12)
    expect(TTC_FAST_SOON_SEC).toBe(14)
    expect(TTC_RUN_SOON_SEC).toBe(15)
  })
})

// =========================================================================== ⑦b compass-sensor hidden 유예
describe('v1.1.0 ⑦b compass-sensor — 활성 안내 중 hidden 유예(1.5초) · 비활성 즉시 해제', () => {
  function mkSensor(hold: () => boolean) {
    let vis: 'visible' | 'hidden' = 'visible'
    const listeners = new Set<(e: any) => void>()
    const visListeners: Array<() => void> = []
    const timers = new Map<number, { fn: () => void; ms: number }>()
    let seq = 1
    const env: any = {
      isSecureContext: true,
      platform: 'android',
      hasAbsoluteEvent: true,
      target: {
        addEventListener(type: string, fn: any) { if (type === 'deviceorientationabsolute') listeners.add(fn) },
        removeEventListener(type: string, fn: any) { if (type === 'deviceorientationabsolute') listeners.delete(fn) },
      },
      visibilityTarget: {
        addEventListener(type: string, fn: () => void) { if (type === 'visibilitychange') visListeners.push(fn) },
        removeEventListener(type: string, fn: () => void) { const i = visListeners.indexOf(fn); if (i >= 0) visListeners.splice(i, 1) },
      },
      visibility: 'visible' as const,
      getVisibility: () => vis,
      screenOrientationAngle: 0,
      getScreenAngle: () => 0,
      now: () => 1000,
    }
    const sensor = createCompassSensor({
      env,
      holdOnHidden: hold,
      hiddenGraceMs: POCKET_HIDDEN_GRACE_MS,
      setTimer: (cb, ms) => { const id = seq++; timers.set(id, { fn: cb, ms }); return id },
      clearTimer: (h) => { timers.delete(h as number) },
    })
    return {
      sensor,
      listenerCount: () => listeners.size,
      setHidden(h: boolean) { vis = h ? 'hidden' : 'visible'; [...visListeners].forEach((f) => f()) },
      emitSample() { for (const fn of [...listeners]) fn({ absolute: true, alpha: 10, beta: 10, gamma: 0 }) },
      fireTimer(ms: number) { for (const [id, t] of [...timers.entries()]) if (t.ms === ms) { timers.delete(id); t.fn() } },
    }
  }

  it('활성 안내(holdOnHidden=true): hidden 직후 리스너 유지 → 유예 안에 복귀하면 그대로 active', () => {
    const h = mkSensor(() => true)
    expect(h.sensor.start()).toBe('starting')
    h.emitSample()
    expect(h.sensor.state).toBe('active')
    expect(h.listenerCount()).toBe(1)
    h.setHidden(true)
    expect(h.listenerCount()).toBe(1) // 즉시 해제하지 않는다
    expect(h.sensor.state).toBe('active')
    h.setHidden(false) // 유예 안에 복귀
    h.fireTimer(POCKET_HIDDEN_GRACE_MS)
    expect(h.listenerCount()).toBe(1)
    expect(h.sensor.state).toBe('active')
  })

  it('활성 안내: 유예가 지나도 hidden 이면 일시정지(paused · 리스너 해제) · 복귀하면 재등록 + 샘플 검증(v1.1.1)', () => {
    const h = mkSensor(() => true)
    h.sensor.start()
    h.emitSample()
    h.setHidden(true)
    h.fireTimer(POCKET_HIDDEN_GRACE_MS)
    expect(h.sensor.state).toBe('paused')
    expect(h.listenerCount()).toBe(0)
    h.setHidden(false)
    expect(h.sensor.state).toBe('starting')
    expect(h.listenerCount()).toBe(1)
    h.emitSample()
    expect(h.sensor.state).toBe('active')
  })

  it('비활성(holdOnHidden=false): v1.0.0 처럼 즉시 리스너 해제', () => {
    const h = mkSensor(() => false)
    h.sensor.start()
    h.emitSample()
    h.setHidden(true)
    expect(h.sensor.state).toBe('paused')
    expect(h.listenerCount()).toBe(0)
  })
})
