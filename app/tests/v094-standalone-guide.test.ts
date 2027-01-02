/**
 * v0.9.4 Beta — 단독 실행 안내(B안) + 절충안(`마지막 위치 기준` 목록) 회귀 테스트.
 *
 * ① 상수·문구(5개 국어): 안내 카드 3종(위치 잡는 중 … · 위치 권한이 꺼져 있어요 · 폰에서 앱을 한 번 열어 주세요)의
 *    카드 제목·다음 행동(≤500px)·힌트와 `마지막 위치 기준` 배지·상태 줄·상세 힌트 병기가 잘리지 않고 들어간다.
 * ② 시작 상태 머신: 첫 요청(4초) 실패 → `위치 잡는 중…` 카드(오류 카드 아님) → 자동 재시도(3초 × 최대 5회=15초)
 *    · 푸시·재시도 성공 → 목록 · 재시도 중 권한 오류 → 권한 카드 · 시간 초과 → 폰 먼저 열기 카드(탭=재시도 루프 재시작).
 * ③ 절충안: 이 세션에서 최근 픽스(10분 이내)를 받은 적이 있으면, 위치가 끊겼을 때 메시지 카드 대신
 *    마지막 픽스 기준 목록(4줄) + 헤더 `마지막 위치 기준` 배지 + 상태 줄(`위치 다시 잡는 중… 탭: 다시 시도`),
 *    백그라운드 재확보(3초)로 새 픽스가 오면 자동으로 일반 목록 · 새 픽스가 없으면 10분 뒤 안내 카드.
 * ④ 위치 저장 0 원칙: 절충안은 세션 메모리(lastLocationFixAt · location)만 쓴다 — 새 실행에서는 배지 없이 안내 카드부터.
 */
import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import {
  LAST_FIX_MAX_AGE_MS,
  LAST_FIX_STALE_MS,
  LOCATION_FIRST_REQUEST_MS,
  LOCATION_RETRY_INTERVAL_MS,
  LOCATION_RETRY_MAX_ATTEMPTS,
  LOCATION_RETRY_REQUEST_MS,
  LOCATION_RETRY_TOTAL_MS,
  NEARBY_SEARCH_RADIUS_M,
  STALE_PROBE_TIMEOUT_MS,
  STALE_RETRY_INTERVAL_MS,
  STALE_RETRY_REQUEST_MS,
} from '../src/config.ts'
import {
  CID,
  ToiletGlassesPlugin,
  toPagePayload,
  toSdkPage,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'
import {
  LOCATION_GUIDE_CARDS,
  classifyLocationError,
  errorToSearchText,
  isFixStale,
  isLastFixUsable,
  startRetryExhausted,
} from '../src/glasses/location-guide.ts'
import {
  LIST_STALE_STATUS_Y,
  MESSAGE_CARD_TEXT_PX,
  buildDetailView,
  buildLastLocationBadge,
  buildLastLocationStatus,
  buildListView,
  buildMessageView,
} from '../src/glasses/view.ts'
import { textWidthPx } from '../src/glasses/metrics.ts'
import { SUPPORTED_LANGUAGES, en, glassesLanguage, ko, ja, t, zhHans, zhHant, type MessageKey } from '../src/i18n/index.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

const NOW0 = new Date('2026-12-29T20:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function fac(id: string, eastM: number, name = '화장실'): DisplayFacility {
  const lon = BASE.lon + eastM / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
  return {
    id, name, lat: BASE.lat, lon, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul',
    fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
// 6곳 — 일반 목록 5줄 · 마지막 위치 기준 목록 4줄 확인용
const FACILITIES = [1, 2, 3, 4, 5, 6].map((i) => fac(`osm:v94-${i}`, 40 * i, `화장실 ${i}`))
const ROADS = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.043]] }]

type LocFn = () => Promise<any>

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], shutdown: [] as number[], getLoc: 0 }
  let locFn: LocFn = async () => null
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData() { return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { calls.getLoc++; return locFn() },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return {
    bridge, calls,
    setLocFn(fn: LocFn) { locFn = fn },
    push(l: any) { locCb?.(withAcc(l)) },
  }
}

interface SetupOpts {
  initialLocation?: any
  lang?: string
  /** 시작 재시도 타이밍(기본: 테스트용으로 짧게) */
  guide?: { firstRequestMs?: number; retryIntervalMs?: number; retryRequestMs?: number; retryTotalMs?: number; maxAttempts?: number }
  policy?: { staleMs?: number; maxAgeMs?: number; retryIntervalMs?: number; retryRequestMs?: number; probeTimeoutMs?: number }
  /** 시작 전에 정해 두는 getAppLocation 응답 함수 */
  locFn?: LocFn
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const fb = fakeBridge()
  if (opts.locFn) fb.setLocFn(opts.locFn)
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: opts.initialLocation === undefined ? null : opts.initialLocation,
    loadFacilities: async () => ({ facilities: FACILITIES, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS as any,
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    locationGuide: { firstRequestMs: 30, retryIntervalMs: 10, retryRequestMs: 30, retryTotalMs: 200, maxAttempts: 3, ...(opts.guide ?? {}) },
    lastFixPolicy: { staleMs: 1000, maxAgeMs: 60_000, retryIntervalMs: 10, retryRequestMs: 30, probeTimeoutMs: 30, ...(opts.policy ?? {}) },
    // v1.4.1 — 이 파일은 루트 더블탭=종료 확인·옛 힌트 계약 고정
    flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
  })
  return {
    fb, plugin, p: plugin as any,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    async start() { await plugin.start(); await sleep(5) },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const validPage = (plugin: ToiletGlassesPlugin) =>
  expect(validateEvenHubPageContainer(toPagePayload(toSdkPage(plugin.buildSpec())))).toEqual({ valid: true })

async function waitFor(pred: () => boolean, ms = 400): Promise<void> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return
    await sleep(3)
  }
  expect(pred()).toBe(true)
}

const FIX_AT_BASE = { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }

// =========================================================================== ① 상수 · 문구(5개 국어)
describe('v0.9.4 ① 상수 · 5개 국어 안내 문구', () => {
  it('상수 — 첫 요청 4초 · 재시도 3초 간격 × 5회 = 15초(12~20초 범위) · 마지막 픽스 30초 끊김 / 10분 유효', () => {
    expect(LOCATION_FIRST_REQUEST_MS).toBe(4000)
    expect(LOCATION_RETRY_INTERVAL_MS).toBe(3000)
    expect(LOCATION_RETRY_REQUEST_MS).toBe(3000)
    expect(LOCATION_RETRY_MAX_ATTEMPTS).toBe(5)
    expect(LOCATION_RETRY_TOTAL_MS).toBe(LOCATION_RETRY_INTERVAL_MS * LOCATION_RETRY_MAX_ATTEMPTS)
    expect(LOCATION_RETRY_TOTAL_MS).toBeGreaterThanOrEqual(12_000)
    expect(LOCATION_RETRY_TOTAL_MS).toBeLessThanOrEqual(20_000)
    expect(LAST_FIX_STALE_MS).toBe(30_000)
    expect(LAST_FIX_MAX_AGE_MS).toBe(600_000)
    expect(STALE_RETRY_INTERVAL_MS).toBe(3000)
    expect(STALE_RETRY_REQUEST_MS).toBe(3000)
    expect(STALE_PROBE_TIMEOUT_MS).toBe(3000)
    // 첫 요청 + 자동 재시도 합계(약 19초)도 20초 안
    expect(LOCATION_FIRST_REQUEST_MS + LOCATION_RETRY_TOTAL_MS).toBeLessThanOrEqual(20_000)
    expect(NEARBY_SEARCH_RADIUS_M).toBe(1500)
  })

  it('5개 국어 키 패리티 — 새 키 8개가 다섯 사전에 모두 있고 빈 문자열이 없다', () => {
    const dicts = { ko, en, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant } as Record<string, Record<MessageKey, string>>
    const keys: MessageKey[] = [
      'locationGuideLocating', 'locationGuidePermissionOff', 'locationGuidePhoneFirst',
      'cardActionLocating', 'cardActionPermission', 'cardActionPhoneFirst',
      'lastLocationBadge', 'lastLocationRetrying',
    ]
    for (const k of keys) expect(k in en, `en.${k}`).toBe(true)
    for (const lang of SUPPORTED_LANGUAGES) {
      const d = dicts[lang]
      for (const k of keys) {
        expect(typeof d[k], `${lang}.${k}`).toBe('string')
        expect(d[k].trim().length, `${lang}.${k}`).toBeGreaterThan(0)
      }
      // 기존 locationUnavailable 호환 키는 그대로
      expect(d.locationUnavailable.length).toBeGreaterThan(0)
      expect(d.locationUnavailableSub.length).toBeGreaterThan(0)
    }
    // 확정 한국어 문구(시안 그대로)
    expect(ko.locationGuideLocating).toBe('위치 잡는 중…')
    expect(ko.cardActionLocating).toBe('휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요')
    expect(ko.locationGuidePermissionOff).toBe('위치 권한이 꺼져 있어요')
    expect(ko.cardActionPermission).toBe('휴대폰 설정에서 위치 권한을 켜 주세요')
    expect(ko.locationGuidePhoneFirst).toBe('폰에서 앱을 한 번 열어 주세요')
    expect(ko.cardActionPhoneFirst).toBe('휴대폰 공공 화장실 앱을 열면 바로 시작해요')
    expect(ko.lastLocationBadge).toBe('마지막 위치 기준')
    expect(ko.lastLocationRetrying).toBe('위치 다시 잡는 중… 탭: 다시 시도')
    expect(en.lastLocationBadge).toBe('Based on last location')
  })

  it('안내 카드 3종 — 제목·다음 행동·힌트가 5개 국어 500px · 572px 안에 잘리지 않는다', () => {
    const ACTION_KEYS: Record<'locating' | 'permission' | 'phoneFirst', MessageKey> = {
      locating: 'cardActionLocating', permission: 'cardActionPermission', phoneFirst: 'cardActionPhoneFirst',
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const state of ['locating', 'permission', 'phoneFirst'] as const) {
        const card = LOCATION_GUIDE_CARDS[state]
        const v = buildMessageView(lang, card.main, card.hint, card.action)
        expect(v.title, `${lang}.${state} title`).toBe(t(l, card.main))
        expect(v.action, `${lang}.${state} action`).toBe(t(l, ACTION_KEYS[state]))
        expect(textWidthPx(v.title), `${lang}.${state}`).toBeLessThanOrEqual(MESSAGE_CARD_TEXT_PX)
        expect(textWidthPx(v.action), `${lang}.${state}`).toBeLessThanOrEqual(MESSAGE_CARD_TEXT_PX)
        expect(textWidthPx(t(l, card.hint)), `${lang}.${state} hint`).toBeLessThanOrEqual(572)
      }
      // 힌트: locating 은 로딩과 같은 더블탭: 종료 · 나머지는 탭 다시 시도 · 더블탭: 종료(기존 형식)
      expect(LOCATION_GUIDE_CARDS.locating.hint).toBe('hintLoading')
      expect(LOCATION_GUIDE_CARDS.permission.hint).toBe('locationUnavailableSub')
      expect(LOCATION_GUIDE_CARDS.phoneFirst.hint).toBe('locationUnavailableSub')
    }
  })

  it('절충안 배지·상태 줄·상세 힌트 — 5개 국어에서 잘리지 않고 목록 헤더/행 예산 안에 든다', () => {
    const e = { facility: FACILITIES[0], distanceM: 40, bearingDeg: 90 }
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      const badge = buildLastLocationBadge(lang)
      expect(badge.text, `${lang} badge`).toBe(t(l, 'lastLocationBadge'))
      expect(badge.x).toBeGreaterThanOrEqual(0)
      expect(badge.x + badge.w).toBeLessThanOrEqual(576)
      // 헤더 제목이 배지 왼쪽 예산 안에 다 들어간다(잘림 없음)
      expect(textWidthPx(t(l, 'listTitle')), `${lang} header`).toBeLessThanOrEqual(badge.headerPx)
      expect(badge.headerPx).toBeGreaterThanOrEqual(60)
      // 상태 줄 — 가운데 정렬, 576 안, 572px 이하
      const status = buildLastLocationStatus(lang)
      expect(status.text, `${lang} status`).toBe(t(l, 'lastLocationRetrying'))
      expect(textWidthPx(status.text), `${lang} status`).toBeLessThanOrEqual(572)
      expect(status.x).toBeGreaterThanOrEqual(0)
      expect(status.x + status.w).toBeLessThanOrEqual(576)
      expect(LIST_STALE_STATUS_Y).toBe(212)
      // 상세 힌트 병기 — 잘리지 않고 552px 안
      const dv = buildDetailView(e as any, { lang, now: new Date(NOW0), staleLastFix: true })
      expect(dv.hint, `${lang} detail hint`).toBe(`${t(l, 'lastLocationBadge')} · ${t(l, 'hintDetail')}`)
      expect(textWidthPx(dv.hint), `${lang} detail hint`).toBeLessThanOrEqual(552)
      // 일반 상세 힌트는 그대로
      expect(buildDetailView(e as any, { lang, now: new Date(NOW0) }).hint).toBe(t(l, 'hintDetail'))
      // 목록 행 예산(≤560px) — 4줄 스냅샷도 기존 행 포맷 그대로
      const lv = buildListView([e as any], { lang, now: new Date(NOW0) })
      for (const r of lv.rows) expect(textWidthPx(r)).toBeLessThanOrEqual(560)
    }
  })

  it('기존 locationUnavailable 카드 호환 유지 — buildMessageView 그대로', () => {
    const v = buildMessageView('ko', 'locationUnavailable', 'locationUnavailableSub', 'location')
    expect(v.title).toBe('위치를 찾을 수 없음')
    expect(v.action).toBe('폰 설정에서 위치 권한을 켜 주세요')
    expect(v.sub).toBe('탭: 다시 시도 · 더블탭: 종료')
  })
})

// =========================================================================== ② 순수 규칙
describe('v0.9.4 ② 위치 오류 판별 · 재시도 판정 순수 함수', () => {
  it('classifyLocationError — 권한 관련 단서만 permission · 나머지(시간 초과·네트워크·빈 값)는 null', () => {
    expect(classifyLocationError(new Error('Location permission denied'))).toBe('permission')
    expect(classifyLocationError('ACCESS_FINE_LOCATION permission not granted')).toBe('permission')
    expect(classifyLocationError({ code: 'PERMISSION_DENIED', message: 'denied' })).toBe('permission')
    expect(classifyLocationError('Location services are disabled')).toBe('permission')
    expect(classifyLocationError('GPS is off')).toBe('permission')
    expect(classifyLocationError('위치 권한이 거부되었습니다')).toBe('permission')
    expect(classifyLocationError('Location not authorized')).toBe('permission')
    expect(classifyLocationError('timeout')).toBeNull()
    expect(classifyLocationError('network error')).toBeNull()
    expect(classifyLocationError(null)).toBeNull()
    expect(classifyLocationError(undefined)).toBeNull()
    expect(classifyLocationError('')).toBeNull()
    expect(classifyLocationError(42)).toBeNull()
    expect(errorToSearchText({ code: 'X', message: 'boom' })).toContain('boom')
  })

  it('isLastFixUsable · isFixStale · startRetryExhausted — 경계값', () => {
    expect(isLastFixUsable(0, 1000, 600_000)).toBe(false)
    expect(isLastFixUsable(1000, 1000, 600_000)).toBe(true)
    expect(isLastFixUsable(1000, 1000 + 600_000, 600_000)).toBe(true)
    expect(isLastFixUsable(1000, 1001 + 600_000, 600_000)).toBe(false)
    expect(isLastFixUsable(5000, 4000, 600_000)).toBe(false) // 시계 역행은 쓰지 않는다
    expect(isFixStale(1000, 30_999, 30_000)).toBe(false)
    expect(isFixStale(1000, 31_000, 30_000)).toBe(true)
    expect(isFixStale(0, 31_000, 30_000)).toBe(false)
    expect(startRetryExhausted(4, 12_000, 5, 15_000)).toBe(false)
    expect(startRetryExhausted(5, 12_000, 5, 15_000)).toBe(true) // 횟수 도달
    expect(startRetryExhausted(2, 15_000, 5, 15_000)).toBe(true) // 시간 도달
  })
})

// =========================================================================== ② 시작 상태 머신 — 플러그인
describe('v0.9.4 ③ 시작 상태 머신 — 잡는 중 → 목록 · 권한 카드 · 폰 먼저 열기', () => {
  it('위치 없음 → 곧바로 오류 카드가 아니라 `위치 잡는 중…` 카드 · 힌트 더블탭: 종료 · 페이지 검증 통과', async () => {
    const s = await setup()
    s.fb.setLocFn(async () => null)
    await s.start()
    expect(s.plugin.snapshot().view).toBe('message')
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    const spec = s.plugin.buildSpec()
    expect(spec.kind).toBe('message')
    expect(textOf(spec, 'msgCard')).toBe('위치 잡는 중…\n휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요')
    expect(textOf(spec, 'msgHint')).toBe('더블탭: 종료')
    expect(spec.texts.some((x) => x.content.includes('위치를 찾을 수 없음'))).toBe(false) // 오류 카드 아님
    validPage(s.plugin)
    s.plugin.stop()
  })

  it('잡는 중 → 푸시(onAppLocationChanged)로 위치가 오면 즉시 목록 · 안내 상태 해제', async () => {
    const s = await setup()
    s.fb.setLocFn(async () => null)
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    s.fb.push(FIX_AT_BASE)
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().locationGuide).toBe('none')
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    expect(s.plugin.snapshot().entries).toBe(6)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'listHeader')).toBe('가까운 화장실')
    expect(textOf(spec, 'listHeader')).not.toBe('')
    expect(spec.texts.some((x) => x.name === 'listBadge')).toBe(false)
    expect(spec.list!.items).toHaveLength(5) // 일반 목록은 5줄
    expect(s.plugin.getDiagnostics().location).toBe('ok')
    validPage(s.plugin)
    s.plugin.stop()
  })

  it('잡는 중 → 자동 재시도가 위치를 얻으면 목록(재시도 횟수 기록)', async () => {
    let n = 0
    const s = await setup({
      guide: { retryIntervalMs: 8, maxAttempts: 5 },
      locFn: async () => {
        n++
        return n >= 3 ? withAcc(FIX_AT_BASE) : null
      },
    })
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    await waitFor(() => s.plugin.snapshot().view === 'list')
    expect(s.plugin.snapshot().locationGuide).toBe('none')
    expect(s.p.guideAttempts).toBeGreaterThanOrEqual(2) // 시작 요청(1회) 뒤 재시도 2번째에 성공
    expect(s.fb.calls.getLoc).toBeGreaterThanOrEqual(3)
    s.plugin.stop()
  })

  it('잡는 중 → 자동 재시도(최대 횟수)를 다 쓰고도 위치가 없으면 `폰에서 앱을 한 번 열어 주세요` 카드 · 탭=재시도 루프 재시작 · 더블탭=종료', async () => {
    const s = await setup({ guide: { retryIntervalMs: 8, maxAttempts: 2 } })
    s.fb.setLocFn(async () => null)
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    await waitFor(() => s.plugin.snapshot().locationGuide === 'phoneFirst')
    expect(s.plugin.snapshot().view).toBe('message')
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'msgCard')).toBe('폰에서 앱을 한 번 열어 주세요\n휴대폰 공공 화장실 앱을 열면 바로 시작해요')
    expect(textOf(spec, 'msgHint')).toBe('탭: 다시 시도 · 더블탭: 종료')
    expect(s.p.guideAttempts).toBe(2)
    validPage(s.plugin)
    await sleep(5)
    // 탭 = 다시 시도 → 재시도 루프 재시작(잡는 중 카드로 돌아가고 횟수 초기화)
    const r = await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(r).toBe('retried')
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    expect(s.p.guideAttempts).toBe(0)
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'msgCard')).toBe('위치 잡는 중…\n휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요')
    // 다시 2회 재시도 후 폰 먼저 열기 카드
    await waitFor(() => s.plugin.snapshot().locationGuide === 'phoneFirst')
    // 그때 푸시가 오면(폰 앱을 실제로 연 경우) 자동 시작
    s.fb.push(FIX_AT_BASE)
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('list')
    // 새 실행에서 폰 먼저 열기 카드의 더블탭 = 종료(기존 루트 종료 확인)
    const s2 = await setup({ guide: { retryIntervalMs: 8, maxAttempts: 1 } })
    s2.fb.setLocFn(async () => null)
    await s2.start()
    await waitFor(() => s2.plugin.snapshot().locationGuide === 'phoneFirst')
    await sleep(5)
    expect(await s2.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(s2.fb.calls.shutdown).toEqual([1])
    s.plugin.stop()
    s2.plugin.stop()
  })

  it('첫 요청이 권한 오류로 거부되면 곧바로 `위치 권한이 꺼져 있어요` 카드(자동 재시도 없음)', async () => {
    const s = await setup()
    s.fb.setLocFn(async () => { throw new Error('Location permission denied') })
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('permission')
    expect(s.plugin.snapshot().view).toBe('message')
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'msgCard')).toBe('위치 권한이 꺼져 있어요\n휴대폰 설정에서 위치 권한을 켜 주세요')
    expect(textOf(spec, 'msgHint')).toBe('탭: 다시 시도 · 더블탭: 종료')
    const locCalls = s.fb.calls.getLoc
    await sleep(60)
    expect(s.fb.calls.getLoc).toBe(locCalls) // 자동 재시도 없음
    expect(s.p.guideAttempts).toBe(0)
    validPage(s.plugin)
    await sleep(5)
    // 탭 = 다시 시도 → 잡는 중 카드 뒤 재시도 → 여전히 권한 오류면 권한 카드로
    const r = await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(r).toBe('retried')
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    await waitFor(() => s.plugin.snapshot().locationGuide === 'permission')
    expect(textOf(s.plugin.buildSpec(), 'msgCard')).toBe('위치 권한이 꺼져 있어요\n휴대폰 설정에서 위치 권한을 켜 주세요')
    s.plugin.stop()
  })

  it('재시도 중 권한 오류를 돌려주면 그때부터 권한 카드(자동 재시도 중단)', async () => {
    let n = 0
    const s = await setup({
      guide: { retryIntervalMs: 8, maxAttempts: 5 },
      locFn: async () => {
        n++
        if (n === 1) return null
        throw new Error('PERMISSION_DENIED: location permission is off')
      },
    })
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    await waitFor(() => s.plugin.snapshot().locationGuide === 'permission')
    expect(textOf(s.plugin.buildSpec(), 'msgCard')).toBe('위치 권한이 꺼져 있어요\n휴대폰 설정에서 위치 권한을 켜 주세요')
    const locCalls = s.fb.calls.getLoc
    await sleep(50)
    expect(s.fb.calls.getLoc).toBe(locCalls)
    s.plugin.stop()
  })

  it('시작 요청이 오류 없이 null 만 돌려주면(판별 불가) 권한 카드가 아니라 잡는 중 → 폰 먼저 열기로 간다', async () => {
    const s = await setup({ guide: { retryIntervalMs: 8, maxAttempts: 1 } })
    s.fb.setLocFn(async () => null)
    await s.start()
    expect(s.plugin.snapshot().locationGuide).toBe('locating') // 권한 카드 아님
    await waitFor(() => s.plugin.snapshot().locationGuide === 'phoneFirst')
    s.plugin.stop()
  })
})

// =========================================================================== ③ 절충안 — 마지막 위치 기준 목록
describe('v0.9.4 ④ 절충안 — 마지막 위치 기준 목록 · 배지 · 자동 복귀', () => {
  async function staleSetup(extra: Partial<SetupOpts> = {}) {
    const s = await setup({ initialLocation: withAcc(FIX_AT_BASE), ...extra })
    await s.start()
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    return s
  }

  it('끊김 감지 — 30초 넘게 새 픽스가 없고 재확보도 실패하면 목록이 마지막 위치 기준으로 바뀐다(배지·상태 줄·4줄)', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    // 아직 30초 전 — 평가해도 그대로
    s.advance(500)
    expect(await s.p.checkLocationStale()).toBe(false)
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    // 30초 경과 → 조용한 재확보 실패 → 절충안 전환
    s.advance(600)
    expect(await s.p.checkLocationStale()).toBe(true)
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    const spec = s.plugin.buildSpec()
    expect(spec.kind).toBe('list')
    const badge = spec.texts.find((x) => x.id === CID.listBadge)!
    expect(badge.name).toBe('listBadge')
    expect(badge.content).toBe('마지막 위치 기준')
    expect(badge.x + badge.w).toBeLessThanOrEqual(576)
    expect(textWidthPx(badge.content)).toBeLessThanOrEqual(badge.w)
    const header = spec.texts.find((x) => x.id === CID.listHeader)!
    expect(header.content).toBe('가까운 화장실')
    expect(header.x + header.w).toBeLessThanOrEqual(badge.x) // 헤더가 배지와 겹치지 않는다
    const status = spec.texts.find((x) => x.id === CID.listStale)!
    expect(status.name).toBe('listStale')
    expect(status.content).toBe('위치 다시 잡는 중… 탭: 다시 시도')
    expect(status.capture).toBe(true) // 상태 줄만 탭 이벤트 캡처
    expect(status.y).toBe(212)
    expect(status.x + status.w).toBeLessThanOrEqual(576)
    // 4줄 목록(48..208) → 상태 줄(212) → 힌트(252), 겹침 없음
    expect(spec.list!.items).toHaveLength(4)
    expect(spec.list!.h).toBe(4 * 40)
    expect(spec.list!.y + spec.list!.h).toBeLessThanOrEqual(status.y)
    const hint = spec.texts.find((x) => x.id === CID.listHint)!
    expect(hint.y).toBe(252)
    expect(hint.content).toBe('탭: 열기 · 더블탭: 종료')
    validPage(s.plugin)
    s.plugin.stop()
  })

  it('끊김 평가의 프로브가 위치를 얻으면 배지 없이 일반 목록 유지(정지 중이라 푸시만 없었던 경우)', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => withAcc({ ...FIX_AT_BASE, timestamp: s.nowMs() }))
    s.advance(1500)
    expect(await s.p.checkLocationStale()).toBe(false)
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    const spec = s.plugin.buildSpec()
    expect(spec.texts.some((x) => x.name === 'listBadge')).toBe(false)
    expect(spec.list!.items).toHaveLength(5)
    s.plugin.stop()
  })

  it('절충안 목록의 상태 줄 탭 = 지금 바로 재확보 · 성공하면 배지 제거 + 일반 목록(5줄)', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    s.advance(1500)
    await s.p.checkLocationStale()
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    await sleep(5)
    const before = s.fb.calls.getLoc
    // 실패하는 탭 — 그대로 마지막 위치 기준 + 다시 시도 루프 재장전
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(s.fb.calls.getLoc).toBeGreaterThan(before)
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    // 이제 새 픽스가 온다 → 탭 한 번으로 복귀
    await sleep(5)
    s.fb.setLocFn(async () => withAcc({ ...FIX_AT_BASE, timestamp: s.nowMs() }))
    const r = await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(r).toBe('updated')
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    const spec = s.plugin.buildSpec()
    expect(spec.texts.some((x) => x.name === 'listBadge')).toBe(false)
    expect(spec.texts.some((x) => x.name === 'listStale')).toBe(false)
    expect(spec.list!.items).toHaveLength(5)
    validPage(s.plugin)
    s.plugin.stop()
  })

  it('절충안 중 새 픽스 푸시가 오면 자동으로 일반 목록(배지 제거) — 탭 없이', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    s.advance(1500)
    await s.p.checkLocationStale()
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    await sleep(5)
    s.fb.push({ ...FIX_AT_BASE, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    const spec = s.plugin.buildSpec()
    expect(spec.texts.some((x) => x.name === 'listBadge')).toBe(false)
    expect(spec.list!.items).toHaveLength(5)
    s.plugin.stop()
  })

  it('백그라운드 재확보 루프 — 끊긴 뒤 3초(테스트 10ms) 간격 재시도가 새 픽스를 만나면 배지를 지운다', async () => {
    const s = await staleSetup()
    let fixed: any = null
    s.fb.setLocFn(async () => fixed)
    s.advance(1500)
    await s.p.checkLocationStale()
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    fixed = withAcc({ ...FIX_AT_BASE, timestamp: s.nowMs() })
    await waitFor(() => s.plugin.snapshot().lastLocationStale === false)
    expect(s.plugin.buildSpec().texts.some((x) => x.name === 'listBadge')).toBe(false)
    s.plugin.stop()
  })

  it('절충안 목록에서 항목 탭 → 상세(마지막 기준) → 상세 힌트에 `마지막 위치 기준` 병기 · 더블탭 뒤로 → 목록 배지 유지', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    s.advance(1500)
    await s.p.checkLocationStale()
    await sleep(5)
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().view).toBe('detail')
    await sleep(5)
    const dspec = s.plugin.buildSpec()
    expect(textOf(dspec, 'detailHint')).toBe('마지막 위치 기준 · 탭: 이동 · 더블탭: 뒤로')
    validPage(s.plugin)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    const lspec = s.plugin.buildSpec()
    expect(textOf(lspec, 'listBadge')).toBe('마지막 위치 기준')
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    s.plugin.stop()
  })

  it('마지막 픽스가 10분을 넘으면 절충안 종료 → `폰에서 앱을 한 번 열어 주세요` 카드(저장 없음 — 이 실행 메모리 기준)', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    s.advance(1500)
    await s.p.checkLocationStale()
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    s.advance(61_000) // 정책 덮어쓰기 maxAgeMs 60,000ms 초과
    await waitFor(() => s.plugin.snapshot().locationGuide === 'phoneFirst')
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    expect(s.plugin.snapshot().view).toBe('message')
    expect(textOf(s.plugin.buildSpec(), 'msgCard')).toBe('폰에서 앱을 한 번 열어 주세요\n휴대폰 공공 화장실 앱을 열면 바로 시작해요')
    s.plugin.stop()
  })

  it('백그라운드 복귀(handleResume)에서 위치를 못 받고 최근 픽스가 있으면 마지막 위치 기준 목록', async () => {
    const s = await staleSetup()
    s.fb.setLocFn(async () => null)
    s.advance(1500)
    await s.plugin.handleResume()
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().lastLocationStale).toBe(true)
    expect(textOf(s.plugin.buildSpec(), 'listBadge')).toBe('마지막 위치 기준')
    expect(textOf(s.plugin.buildSpec(), 'listStale')).toBe('위치 다시 잡는 중… 탭: 다시 시도')
    s.plugin.stop()
  })

  it('새 실행(메모리 비어 있음)은 절충안이 아니라 안내 카드부터 — 위치를 저장하지 않는다', async () => {
    const s = await setup()
    s.fb.setLocFn(async () => null)
    await s.start()
    // 이전 실행의 픽스가 남지 않는다 → 위치 없음 = 단독 실행 안내(잡는 중)
    expect(s.plugin.snapshot().location).toBeNull()
    expect(s.plugin.snapshot().lastLocationStale).toBe(false)
    expect(s.plugin.snapshot().locationGuide).toBe('locating')
    // localStorage / IndexedDB 사용 코드 없음(bridge 저장소 호출 0)
    expect((s.fb.bridge as any).setLocalStorage).toBeUndefined()
    expect((s.fb.bridge as any).getLocalStorage).toBeUndefined()
    expect(typeof (globalThis as any).indexedDB).toBe('undefined')
    s.plugin.stop()
  })

  it('5개 국어 절충안 목록 — 배지·상태 줄·헤더가 각 언어 문구로 잘리지 않고 렌더 검증 통과', async () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const s = await staleSetup({ lang })
      s.fb.setLocFn(async () => null)
      s.advance(1500)
      await s.p.checkLocationStale()
      const spec = s.plugin.buildSpec()
      const l = glassesLanguage(lang)
      expect(textOf(spec, 'listBadge'), lang).toBe(t(l, 'lastLocationBadge'))
      expect(textOf(spec, 'listStale'), lang).toBe(t(l, 'lastLocationRetrying'))
      expect(textOf(spec, 'listHeader'), lang).toBe(t(l, 'listTitle'))
      expect(spec.list!.items).toHaveLength(4)
      validPage(s.plugin)
      s.plugin.stop()
    }
  })
})
