import { describe, expect, it } from 'vitest'
import { RoutingManager, KEY_TEST_REQUEST, type RouteOutcome } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingError, type Coord, type ProviderId, type RouteRequest, type RouteResult, type RoutingProvider } from '../src/core/routing/types.ts'

const T0 = new Date('2026-12-27T15:00:00+09:00').getTime()
const ORIGIN: Coord = [126.978, 37.5665]
const DEST: Coord = [126.979, 37.567]

function routeResult(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  return {
    provider,
    distance: 100,
    duration: 75,
    polyline: [req.origin, [(req.origin[0] + req.destination[0]) / 2, (req.origin[1] + req.destination[1]) / 2], req.destination],
    steps: [
      { distance: 100, duration: 75, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrive', ja: '到着', 'zh-Hans': 'Arrive', 'zh-Hant': 'Arrive' }, geometryIndex: 2 },
    ],
    fetchedAt: 1,
    origin: req.origin,
    destination: req.destination,
    attribution: 'test',
  }
}

interface FakeProvider {
  provider: RoutingProvider
  calls: Array<{ req: RouteRequest; key: string; signal: AbortSignal }>
  setImpl(fn: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult>): void
}

function fakeProvider(id: ProviderId = 'ors'): FakeProvider {
  const calls: FakeProvider['calls'] = []
  let impl: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult> = async (req) => routeResult(req, id)
  return {
    provider: {
      id,
      attribution: 'test',
      fetchRoute: (req, signal, key) => {
        calls.push({ req, key, signal })
        return impl(req, signal, key)
      },
    },
    calls,
    setImpl(fn) {
      impl = fn
    },
  }
}

async function setup(opts: {
  provider?: ProviderId
  key?: string | null
  consent?: boolean
  online?: () => boolean
  timeoutMs?: number
  dailyCap?: number
  managerOpts?: Partial<ConstructorParameters<typeof RoutingManager>[0]>
} = {}) {
  let nowMs = T0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider(opts.provider ?? 'ors')
  if (opts.key !== null) await store.setKey(opts.provider ?? 'ors', opts.key ?? 'test-key-1234')
  if (opts.consent !== false) await store.setConsent()
  const ors = fakeProvider('ors')
  const tmap = fakeProvider('tmap')
  const manager = new RoutingManager({
    settings: store,
    providers: { ors: ors.provider, tmap: tmap.provider },
    now,
    online: opts.online,
    timeoutMs: opts.timeoutMs,
    dailyCap: opts.dailyCap,
    ...opts.managerOpts,
  })
  return {
    store,
    ors,
    tmap,
    manager,
    advance(ms: number) {
      nowMs += ms
    },
  }
}

const input = (over: Partial<{ origin: Coord; destination: Coord; destinationId: string }> = {}) => ({
  origin: ORIGIN,
  destination: DEST,
  destinationId: 'osm:n1',
  ...over,
})

describe('Routing Manager — 호출 정책·캐시·예산 (v0.4.0)', () => {
  it('처음 요청 1회 — 선택한 provider 키로만 호출, 일일 카운터 1', async () => {
    const { manager, ors, tmap, store } = await setup()
    const out = await manager.requestRoute(input())
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.cached).toBe(false)
    expect(ors.calls).toHaveLength(1)
    expect(ors.calls[0].key).toBe('test-key-1234')
    expect(tmap.calls).toHaveLength(0)
    expect(manager.getDailyUsage()).toMatchObject({ count: 1, cap: 50 })
    expect(store.getDailyUsage().count).toBe(1)
  })

  it('캐시 — 같은 시설·provider·출발지 25m 내, 5분 안이면 호출 0회로 재사용', async () => {
    const { manager, ors, advance } = await setup()
    const a = await manager.requestRoute(input())
    expect(a.ok).toBe(true)
    advance(10_000)
    const b = await manager.requestRoute(input({ origin: [ORIGIN[0] + 0.0001, ORIGIN[1]] })) // ~9m
    expect(b.ok).toBe(true)
    if (b.ok) expect(b.cached).toBe(true)
    expect(ors.calls).toHaveLength(1)
    // 5분 지나면 캐시 만료 → 새 호출
    advance(5 * 60_000)
    const c = await manager.requestRoute(input())
    expect(c.ok).toBe(true)
    if (c.ok) expect(c.cached).toBe(false)
    expect(ors.calls).toHaveLength(2)
  })

  it('캐시 — 출발지가 25m 밖이면 재사용하지 않는다', async () => {
    const { manager, ors, advance } = await setup()
    await manager.requestRoute(input())
    advance(31_000)
    // 위도 +0.0004 ≈ 44m
    const b = await manager.requestRoute(input({ origin: [ORIGIN[0], ORIGIN[1] + 0.0004] }))
    expect(b.ok).toBe(true)
    if (b.ok) expect(b.cached).toBe(false)
    expect(ors.calls).toHaveLength(2)
  })

  it('캐시 — 출발지가 캐시된 경로에서 60m 넘게 떨어져 있으면 재사용하지 않는다(연결성 검사)', async () => {
    const { manager, ors, advance } = await setup()
    // 경로가 요청 출발지보다 북쪽 40m 지점을 지나도록 가짜 provider 를 바꾼다
    ors.setImpl(async (req) => {
      const shifted: RouteResult = routeResult(req)
      shifted.polyline = [
        [req.origin[0], req.origin[1] + 0.00036], // ~40m north
        [req.destination[0], req.destination[1] + 0.00036],
      ]
      return shifted
    })
    await manager.requestRoute(input())
    advance(31_000)
    // 첫 출발지에서 24m 남쪽(25m 안) 이지만 경로선(북쪽 40m)에서 ~64m 떨어짐
    const b = await manager.requestRoute(input({ origin: [ORIGIN[0], ORIGIN[1] - 0.00022] }))
    expect(b.ok).toBe(true)
    if (b.ok) expect(b.cached).toBe(false)
    expect(ors.calls).toHaveLength(2)
  })

  it('요청 최소 간격 30초 — 다른 목적지인데 30초 안이면 호출 없이 cooldown', async () => {
    const { manager, ors, advance } = await setup()
    await manager.requestRoute(input())
    const b = await manager.requestRoute(input({ destinationId: 'osm:n2', destination: [126.98, 37.568] }))
    expect(b).toMatchObject({ ok: false, kind: 'cooldown' })
    expect(ors.calls).toHaveLength(1)
    advance(30_000)
    const c = await manager.requestRoute(input({ destinationId: 'osm:n2', destination: [126.98, 37.568] }))
    expect(c.ok).toBe(true)
    expect(ors.calls).toHaveLength(2)
  })

  it('진행 중 중복 요청은 호출 없이 busy — 한 번만 호출', async () => {
    const { manager, ors } = await setup()
    let release!: (r: RouteResult) => void
    ors.setImpl((req) => new Promise<RouteResult>((resolve) => { release = () => resolve(routeResult(req)) }))
    const p1 = manager.requestRoute(input())
    await new Promise((r) => setTimeout(r, 5))
    expect(manager.isBusy()).toBe(true)
    const p2 = await manager.requestRoute(input())
    expect(p2).toMatchObject({ ok: false, kind: 'busy' })
    expect(ors.calls).toHaveLength(1)
    release(routeResult({ origin: ORIGIN, destination: DEST }))
    const r1 = await p1
    expect(r1.ok).toBe(true)
  })

  it('목적지를 바꾼 뒤 늦게 온 이전 응답은 버린다 — AbortController + requestId', async () => {
    const { manager, ors, advance } = await setup()
    let releaseA!: (r: RouteResult) => void
    let call = 0
    ors.setImpl((req) => {
      call++
      if (call === 1) return new Promise<RouteResult>((resolve) => { releaseA = () => resolve(routeResult(req)) })
      return Promise.resolve(routeResult(req))
    })
    const pA = manager.requestRoute(input())
    await new Promise((r) => setTimeout(r, 5))
    expect(ors.calls[0].signal.aborted).toBe(false)
    manager.cancelRoute()
    expect(ors.calls[0].signal.aborted).toBe(true)
    advance(31_000)
    const b = await manager.requestRoute(input({ destinationId: 'osm:n2', destination: [126.98, 37.568] }))
    expect(b.ok).toBe(true)
    if (b.ok) expect(b.result.destination).toEqual([126.98, 37.568])
    releaseA(routeResult({ origin: ORIGIN, destination: DEST }))
    const a = await pA
    expect(a).toMatchObject({ ok: false, kind: 'cancelled' })
    expect(manager.cachedRoute()?.destination).toEqual([126.98, 37.568])
  })

  it('앱 자체 일일 상한(테스트에서는 2회) — 3번째는 호출 없이 daily_cap', async () => {
    const { manager, ors, advance } = await setup({ dailyCap: 2 })
    await manager.requestRoute(input())
    advance(31_000)
    await manager.requestRoute(input({ destinationId: 'osm:n2', destination: [126.98, 37.568] }))
    advance(31_000)
    const c = await manager.requestRoute(input({ destinationId: 'osm:n3', destination: [126.981, 37.569] }))
    expect(c).toMatchObject({ ok: false, kind: 'daily_cap' })
    expect(ors.calls).toHaveLength(2)
    expect(manager.getDailyUsage()).toMatchObject({ count: 2, cap: 2 })
  })

  it('키 없음 → no_key · 오프라인 → offline (호출 0회)', async () => {
    const s1 = await setup({ key: null })
    expect(await s1.manager.requestRoute(input())).toMatchObject({ ok: false, kind: 'no_key' })
    expect(s1.ors.calls).toHaveLength(0)
    const s2 = await setup({ online: () => false })
    expect(await s2.manager.requestRoute(input())).toMatchObject({ ok: false, kind: 'offline' })
    expect(s2.ors.calls).toHaveLength(0)
  })

  it('키 삭제 뒤에는 캐시가 있어도 no_key — 즉시 차단', async () => {
    const { manager, store, ors } = await setup()
    await manager.requestRoute(input())
    await store.deleteKey('ors')
    const out = await manager.requestRoute(input())
    expect(out).toMatchObject({ ok: false, kind: 'no_key' })
    expect(ors.calls).toHaveLength(1)
  })

  it('타임아웃 6초 기본값 — 시간이 지나면 abort 하고 timeout', async () => {
    const { manager, ors } = await setup({ timeoutMs: 25 })
    ors.setImpl((_req, signal) =>
      new Promise<RouteResult>((_res, rej) => {
        signal.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          rej(e)
        })
      }),
    )
    const out = await manager.requestRoute(input())
    expect(out).toMatchObject({ ok: false, kind: 'timeout' })
    expect(ors.calls[0].signal.aborted).toBe(true)
    expect(ors.calls).toHaveLength(1) // 자동 재시도 없음
    expect(manager.isBusy()).toBe(false)
  })

  it('provider 오류는 종류 그대로 전달되고 자동 재시도·다른 provider 전환 없음', async () => {
    for (const kind of ['unauthorized', 'forbidden', 'rate_limited', 'network_error', 'bad_response'] as const) {
      const { manager, ors, tmap } = await setup()
      ors.setImpl(async () => {
        throw new RoutingError(kind, 'fail', kind === 'rate_limited' ? 429 : kind === 'forbidden' ? 403 : kind === 'unauthorized' ? 401 : undefined)
      })
      const out = await manager.requestRoute(input())
      expect(out).toMatchObject({ ok: false, kind })
      expect(ors.calls).toHaveLength(1)
      expect(tmap.calls).toHaveLength(0)
    }
  })

  it('수동 재계산은 여정당 최대 3회 — 4번째는 호출 없이 manual_limit, 새 여정이면 초기화', async () => {
    const { manager, ors, advance } = await setup()
    manager.beginTrip('trip-1')
    await manager.requestRoute(input({ destinationId: 'trip-1' }), { reason: 'initial' })
    expect(ors.calls).toHaveLength(1)
    const origins: Coord[] = [
      [126.9783, 37.5665],
      [126.9786, 37.5665],
      [126.9789, 37.5665],
      [126.9792, 37.5665],
    ]
    for (let i = 0; i < 3; i++) {
      advance(31_000)
      const out = await manager.requestRoute(input({ destinationId: 'trip-1', origin: origins[i] }), { reason: 'reroute' })
      expect(out.ok).toBe(true)
    }
    expect(ors.calls).toHaveLength(4)
    advance(31_000)
    const over = await manager.requestRoute(input({ destinationId: 'trip-1', origin: origins[3] }), { reason: 'reroute' })
    expect(over).toMatchObject({ ok: false, kind: 'manual_limit' })
    expect(ors.calls).toHaveLength(4)
    // 새 여정은 초기화
    advance(31_000)
    const fresh = await manager.requestRoute(input({ destinationId: 'trip-2', destination: [126.982, 37.569] }), { reason: 'initial' })
    expect(fresh.ok).toBe(true)
    expect(ors.calls).toHaveLength(5)
  })

  it('키 테스트 — 고정 공개 좌표로만 1회 호출(사용자 위치 미전송) + 호출 예산 포함', async () => {
    const { manager, ors, store } = await setup()
    const out = await manager.testKey('ors', 'candidate-key')
    expect(out.ok).toBe(true)
    expect(ors.calls).toHaveLength(1)
    expect(ors.calls[0].req.origin).toEqual(KEY_TEST_REQUEST.origin)
    expect(ors.calls[0].req.destination).toEqual(KEY_TEST_REQUEST.destination)
    expect(ors.calls[0].key).toBe('candidate-key')
    expect(store.getDailyUsage().count).toBe(1)
    // 테스트 호출은 라우팅 최소 간격(lastRequestAt)을 막지 않는다
    const route = await manager.requestRoute(input())
    expect(route.ok).toBe(true)
    expect(store.getDailyUsage().count).toBe(2)
  })

  it('키 테스트 실패 — 401/403 은 unauthorized·forbidden, 빈 키는 no_key (호출 없음)', async () => {
    const { manager, ors } = await setup()
    expect(await manager.testKey('ors', '   ')).toMatchObject({ ok: false, kind: 'no_key' })
    ors.setImpl(async () => {
      throw new RoutingError('unauthorized', 'bad key', 401)
    })
    const bad = await manager.testKey('ors', 'wrong')
    expect(bad).toMatchObject({ ok: false, kind: 'unauthorized' })
    expect(ors.calls).toHaveLength(1)
  })

  it('testKey 도 일일 상한을 지킨다', async () => {
    const { manager, ors } = await setup({ dailyCap: 1 })
    expect((await manager.testKey('ors', 'k')).ok).toBe(true)
    const second = await manager.testKey('ors', 'k')
    expect(second).toMatchObject({ ok: false, kind: 'daily_cap' })
    expect(ors.calls).toHaveLength(1)
  })
})
