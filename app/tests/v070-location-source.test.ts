/**
 * v0.7.0 — ① 위치 입력 관리자(LocationInputManager) 회귀 테스트
 *  - PUSH_LIVE(폴링 0회) → PUSH_DEGRADED(3s 공백, 2s 폴링) → PUSH_DEAD(10s 또는 타임아웃 3연속, 3→6→12→15s 백오프 + 15s 재구독)
 *  - 푸시 2연속 신선하면 폴링 종료(LIVE 복귀)
 *  - getAppLocation single-flight — 동시 요청이 같은 Promise 를 공유한다
 *  - 워치독(timeoutMs + 200ms) + pollEpoch — 늦은 응답 폐기, 완료 후 setTimeout 예약(고정 setInterval 없음)
 *  - 이동 화면 이탈·종료 시 타이머·대기 요청 정리(누수 0), visibility hidden 만으로 끊지 않음(세션 유지)
 */
import { afterEach, describe, expect, it } from 'vitest'
import { LocationInputManager } from '../src/core/location/source.ts'
import type { LocationFix } from '../src/core/location/estimator.ts'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const fix = (lat = 35.1152, lon = 129.0422): LocationFix => ({ latitude: lat, longitude: lon, accuracy: 5 })
const FAR = { latitude: 35.1152, longitude: 129.0432 }

const managers: LocationInputManager[] = []
function make(opts: Partial<ConstructorParameters<typeof LocationInputManager>[0]> = {}) {
  let nowMs = 100_000
  const calls = { get: 0, start: 0, stop: 0 }
  let response: LocationFix | null = fix()
  let getImpl: (() => Promise<LocationFix | null>) | null = null
  const fixes: Array<{ fix: LocationFix; reason: string; poll: boolean }> = []
  const phases: string[] = []
  const mgr = new LocationInputManager({
    bridge: {
      getAppLocation: async () => {
        calls.get++
        if (getImpl) return getImpl()
        return response
      },
      startAppLocationUpdates: async () => {
        calls.start++
        return true
      },
      stopAppLocationUpdates: async () => {
        calls.stop++
        return true
      },
    },
    now: () => nowMs,
    tickMs: 5,
    pollIntervalMs: 2000,
    watchdogMs: 30,
    onFix: (f, meta) => fixes.push({ fix: f, reason: meta.reason, poll: meta.poll }),
    onPhaseChange: (p) => phases.push(p),
    ...opts,
  })
  managers.push(mgr)
  return {
    mgr,
    calls,
    fixes,
    phases,
    advance(ms: number) {
      nowMs += ms
    },
    now: () => nowMs,
    setResponse(f: LocationFix | null) {
      response = f
    },
    setGetImpl(fn: (() => Promise<LocationFix | null>) | null) {
      getImpl = fn
    },
  }
}

afterEach(() => {
  for (const m of managers.splice(0)) m.dispose()
})

describe('v0.7.0 위치 입력 관리자 — Push + 상태 머신 적응 폴링', () => {
  it('PUSH_LIVE — 마지막 푸시가 2.5초 안이면 폴링 0회', async () => {
    const s = make()
    s.mgr.seedFixAt()
    s.mgr.startSession()
    expect(s.mgr.phase).toBe('push_live')
    s.mgr.notifyPush(fix())
    s.advance(1000)
    await sleep(30)
    s.mgr.notifyPush(fix())
    s.advance(1000)
    await sleep(30)
    expect(s.mgr.phase).toBe('push_live')
    expect(s.calls.get).toBe(0)
  })

  it('2초 공백(v1.0.0) → PUSH_DEGRADED: getAppLocation({timeoutMs:2000}) 폴링', async () => {
    const s = make()
    s.mgr.seedFixAt()
    s.mgr.startSession()
    // 1초 공백 — 아직 LIVE(폴링 없음)
    s.advance(1000)
    await sleep(30)
    expect(s.mgr.phase).toBe('push_live')
    expect(s.calls.get).toBe(0)
    // 2초 공백 → 폴링 1회
    s.advance(1000)
    await sleep(30)
    expect(s.mgr.phase).toBe('push_degraded')
    expect(s.calls.get).toBe(1)
    expect(s.fixes.filter((f) => f.poll)).toHaveLength(1)
    expect(s.mgr.stats().polls).toBe(1)
    // 같은 시각에는 다시 호출하지 않는다
    await sleep(25)
    expect(s.calls.get).toBe(1)
    // 폴링 간격(2,000ms — 명시 인자) 약 2초 뒤 다시 1회
    s.advance(2000)
    await sleep(30)
    expect(s.calls.get).toBe(2)
    // 폴링 수신은 lastPushReceivedAt 을 갱신하지 않는다(푸시로 오인 금지)
    expect(s.mgr.stats().lastPollReceivedAt).toBe(s.now())
    expect(s.mgr.stats().lastPushReceivedAt).toBe(100_000)
  })

  it('푸시가 2연속 신선하면 폴링을 멈추고 LIVE 로 돌아간다', async () => {
    const s = make()
    s.mgr.seedFixAt()
    s.mgr.startSession()
    s.advance(4000)
    await sleep(30)
    expect(s.mgr.phase).toBe('push_degraded')
    const getsAfterDegraded = s.calls.get
    // 첫 푸시(공백이 길었으니 신선 카운트 1)
    s.mgr.notifyPush(fix())
    expect(s.mgr.phase).toBe('push_degraded')
    // 두 번째 푸시(2.5초 안) → LIVE 복귀
    s.advance(1000)
    s.mgr.notifyPush(fix())
    expect(s.mgr.phase).toBe('push_live')
    s.advance(1000)
    await sleep(30)
    expect(s.calls.get).toBe(getsAfterDegraded)
  })

  it('10초 공백 → PUSH_DEAD: 백오프 3→6→12→15초 + 15초마다 startAppLocationUpdates 재구독', async () => {
    const s = make({ backoffMs: [3000, 6000, 12000, 15000], resubscribeMs: 15_000 })
    s.mgr.seedFixAt()
    s.mgr.startSession()
    // 타임아웃(응답 null) 3연속 → DEAD
    s.setResponse(null)
    s.advance(3000) // degraded → poll #1 (실패 1)
    await sleep(30)
    s.advance(2000) // poll #2 (실패 2)
    await sleep(30)
    s.advance(2000) // poll #3 (실패 3) → DEAD
    await sleep(30)
    expect(s.mgr.phase).toBe('push_dead')
    expect(s.mgr.stats().pollFailures).toBe(3)
    const getsDead = s.calls.get
    // 백오프 3초 전에는 호출하지 않는다
    s.advance(2900)
    await sleep(25)
    expect(s.calls.get).toBe(getsDead)
    // 3초 뒤 백오프 폴링
    s.setResponse(fix())
    s.advance(200)
    await sleep(30)
    expect(s.calls.get).toBe(getsDead + 1)
    // 유효 fix → DEGRADED 복귀
    expect(s.mgr.phase).toBe('push_degraded')
    // 15초 공백 → 재구독 1회
    const startsBefore = s.calls.start
    s.setResponse(null)
    s.advance(15_000)
    await sleep(30)
    expect(s.calls.start).toBeGreaterThanOrEqual(startsBefore + 1)
    expect(s.mgr.stats().resubscribes).toBeGreaterThanOrEqual(1)
    expect(s.mgr.phase).toBe('push_dead')
  })

  it('타임아웃 워치독 — timeoutMs + 200ms 안에 응답이 없으면 pollEpoch 로 늦은 응답을 버리고 실패로 기록한다', async () => {
    const s = make({ watchdogMs: 20, pollTimeoutMs: 10 })
    const d = deferred<LocationFix | null>()
    s.setGetImpl(() => d.promise)
    s.mgr.seedFixAt()
    s.mgr.startSession()
    s.advance(3000)
    await sleep(60) // 워치독(10+20ms) 만료
    expect(s.calls.get).toBe(1)
    expect(s.mgr.stats().pollFailures).toBe(1)
    expect(s.mgr.stats().pollInFlight).toBe(false)
    // 이제 늦게 도착한 응답은 폐기된다(위치 fix 로 내보내지 않음)
    d.resolve(FAR)
    await sleep(20)
    expect(s.fixes.filter((f) => f.poll)).toHaveLength(0)
  })

  it('single-flight — 동시에 요청한 getAppLocation 은 같은 Promise 를 공유하고 호출은 1회', async () => {
    const s = make({ tickMs: 1000 })
    const d = deferred<LocationFix | null>()
    s.setGetImpl(() => d.promise)
    const p1 = s.mgr.requestOnce('move-enter', 2000)
    const p2 = s.mgr.requestOnce('reroute', 2000)
    const p3 = s.mgr.requestOnce('resume', 2000)
    expect(s.calls.get).toBe(1)
    d.resolve(fix())
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1).toBe(r2)
    expect(r2).toBe(r3)
    expect(s.calls.get).toBe(1)
    // 수동 요청은 onFix 로 자동 방출하지 않는다(호출자가 반환값을 직접 처리)
    expect(s.fixes).toHaveLength(0)
  })

  it('이동 화면 이탈(stopSession)·종료(dispose) 시 타이머·대기 요청·구독을 정리한다(누수 0)', async () => {
    const s = make()
    s.mgr.seedFixAt()
    s.mgr.startSession()
    s.advance(4000)
    await sleep(30)
    expect(s.calls.get).toBeGreaterThanOrEqual(1)
    s.mgr.stopSession()
    expect(s.mgr.isSessionActive()).toBe(false)
    expect(s.mgr.phase).toBe('idle')
    const afterStop = s.calls.get
    s.advance(20_000)
    await sleep(40)
    expect(s.calls.get).toBe(afterStop)

    s.mgr.startSession()
    s.advance(4000)
    await sleep(30)
    const afterRestart = s.calls.get
    s.mgr.dispose()
    expect(s.calls.stop).toBeGreaterThanOrEqual(1)
    s.advance(20_000)
    await sleep(40)
    expect(s.calls.get).toBe(afterRestart)
  })

  it('visibility(hidden) 만으로는 추적을 끊지 않는다 — 관리자는 가시성과 무관하게 세션을 유지한다', () => {
    const s = make()
    s.mgr.seedFixAt()
    s.mgr.startSession()
    // 관리자에는 hidden 시 중지하는 경로가 없다(플러그인도 visibilitychange(hidden)로 stopSession 을 부르지 않는다)
    expect(typeof (s.mgr as unknown as { onVisibilityHidden?: unknown }).onVisibilityHidden).toBe('undefined')
    expect(s.mgr.isSessionActive()).toBe(true)
  })
})
