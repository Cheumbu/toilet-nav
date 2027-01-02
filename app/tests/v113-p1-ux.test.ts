/**
 * v1.1.3 Beta — v1.1.2 사용성 감사 P1 8건(F-01~F-08) 통합 회귀 테스트.
 *
 *  F-01 포켓 모드 수동 종료(exitManual) 뒤 재진입 버튼 — 안내 활성 + off 일 때만 · 44px+ · 5개 국어 · reenter() 직결
 *  F-02 1회성 나침반 복구 안내 — 꺼짐 + 아직 닫거나 다시 켜지 않았을 때만 · 닫기/다시 켜기로 자동 소거 · 자동 ON 복원 금지
 *  F-03 z14 상세 커버리지 포함 판정 — span 완전 일치 대신 지리적 포함 · 앵커 단계/배너로 span 이 바뀌어도 상세 재사용(재요청 0)
 *  F-04 화면 밖 다음 회전 경계 방향 표시 — 실제 nextTurn 좌표는 그대로 · 안전 영역 밖이면 배너를 넘지 않는 빈 쉐브론
 *  F-05 정지·hidden 복귀 dt 버그 — hidden/공백 시간은 정지 타이머에 합산하지 않음 · 속도 노이즈/지터 허용
 *  F-06 폰 지도 목적지 WC 강조 마커 · 전체 보기 버튼 44px 지도 안 고정 · 5개 국어 명확한 문구(내 위치와 목적지 보기 / Show both)
 *  F-07 나침반 denied 상태 실제 배선 — Permissions API 거부 · 리스너 예외(SecurityError/NotAllowedError) · requestPermission 거부 → 즉시 terminal denied(재시도 0)
 *  F-08 span 확대 중 직전 도로선 유지(stale-while-revalidate) — 캐시 도로선이 있으면 dots 로 강등하지 않는다
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_FEATURE_FLAGS,
  ROUTE_CAMERA_ANCHOR_MAX_FIX_GAP_MS,
  ROUTE_CAMERA_ANCHOR_STOP_NOISE_M,
  ROUTE_CAMERA_ANCHOR_STOP_NOISE_MS,
  SKETCH_BANNER_H,
  SKETCH_TURN_EDGE_MARGIN_PX,
  SKETCH_TURN_EDGE_TOP_PX,
} from '../src/config.ts'
import { PocketSession, POCKET_REENTER_BAR_ID, POCKET_REENTER_BTN_MIN_HEIGHT_PX, createDomPocketOverlay } from '../src/companion/pocket-mode.ts'
import { COMPASS_RECOVERY_NOTICE_KEY, CompassSettingsStore, createMemoryCompassStorage } from '../src/core/heading/compass-settings.ts'
import { mountPhoneHeadingSettings, PHONE_HEADING_TEXT, headingStatusLine } from '../src/phone-heading-settings.ts'
import { createCompassSensor, isCompassPermissionDenialError, type CompassSensorEnv, type CompassSensorState } from '../src/companion/compass-sensor.ts'
import type { DeviceOrientationLike } from '../src/companion/compass-probe.ts'
import { detailCoverageCovers, detailFetchBbox, buildRouteSketchModel, type RoadLine, type SketchModel } from '../src/core/roads.ts'
import { RouteCameraAnchor, routeCameraAnchorRatioForStage } from '../src/core/navigation/route-camera-anchor.ts'
import { computeTurnIndicator, drawTurnEdgeIndicator, renderSketchGray4, turnSafeViewport } from '../src/glasses/sketch.ts'
import { PhoneMapController } from '../src/companion/map.ts'
import { CompanionApp } from '../src/companion/companion.ts'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { DetailLoadResult, DetailTileCoverage } from '../src/data/ofm-detail.ts'
import type { ToiletDataLoader } from '../src/data/loader.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import type { RouteTracker, TrackerState } from '../src/core/routing/tracker.ts'
import type { RouteStep } from '../src/core/routing/types.ts'
import { EARTH_R_M } from '../src/core/geo.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const mainSrc = readFileSync(`${root}/src/main.ts`, 'utf-8')
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// =========================================================================== 작은 가짜 DOM
class FakeEl {
  tagName: string
  className = ''
  id = ''
  _text = ''
  children: FakeEl[] = []
  attrs: Record<string, string> = {}
  hidden = false
  checked = false
  disabled = false
  type = ''
  parentNode: FakeEl | null = null
  style: Record<string, string> = {}
  listeners: Record<string, Array<(e?: any) => void>> = {}
  nodeType = 1
  constructor(tag: string) {
    this.tagName = tag.toUpperCase()
  }
  get textContent(): string {
    if (this.children.length > 0 && !this._text) return this.children.map((c) => c.textContent).join('')
    return this._text
  }
  set textContent(v: string) {
    this._text = v == null ? '' : String(v)
    this.children = []
  }
  appendChild(c: FakeEl): FakeEl {
    c.parentNode = this
    this.children.push(c)
    return c
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.appendChild(n)
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c)
    if (i >= 0) this.children.splice(i, 1)
    c.parentNode = null
    return c
  }
  remove(): void {
    this.parentNode?.removeChild(this)
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  addEventListener(type: string, cb: (e?: any) => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  emit(type: string, e?: any): void {
    for (const cb of this.listeners[type] ?? []) cb(e)
  }
  click(): void {
    this.emit('click', { stopPropagation() {} })
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this
    for (const c of this.children) {
      const hit = c.find(pred)
      if (hit) return hit
    }
    return null
  }
  byClass(cls: string): FakeEl | null {
    return this.find((e) => e.className.split(/\s+/).includes(cls))
  }
  byId(id: string): FakeEl | null {
    return this.find((e) => e.id === id)
  }
}

const origDocument = (globalThis as any).document
function installFakeDocument(): FakeEl {
  const body = new FakeEl('body')
  ;(globalThis as any).document = {
    createElement: (tag: string) => new FakeEl(tag),
    createTextNode: (s: string) => {
      const n = new FakeEl('#text')
      n.nodeType = 3
      n.textContent = s
      return n
    },
    body,
    documentElement: body,
  }
  return body
}
afterEach(() => {
  ;(globalThis as any).document = origDocument
})

// =========================================================================== F-01 포켓 모드 재진입 UI
describe('v1.1.3 F-01 — 포켓 모드 수동 종료(exitManual) 뒤 재진입 버튼', () => {
  function makeSession(lang = 'ko') {
    let now = 1_000_000
    let seq = 1
    const timers = new Map<number, { at: number; cb: () => void }>()
    const views: any[] = []
    const session = new PocketSession({
      now: () => now,
      setTimer: (cb, ms) => {
        const id = seq++
        timers.set(id, { at: now + ms, cb })
        return id
      },
      clearTimer: (h) => {
        timers.delete(h as number)
      },
      getLang: () => lang,
      onRender: (v) => views.push(v),
    })
    return {
      session, views,
      advance(ms: number) {
        now += ms
        for (const [id, tm] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
          if (tm.at <= now && timers.has(id)) {
            timers.delete(id)
            tm.cb()
          }
        }
      },
    }
  }

  it('reenter 는 안내 활성이면서 수동 종료(off)일 때만 true — 잠금·해제·안내 종료에서는 false', () => {
    const h = makeSession()
    expect(h.session.view().reenter).toBe(false)
    h.session.startNavigation()
    expect(h.session.view().reenter).toBe(false) // locked
    h.session.unlock()
    expect(h.session.view().reenter).toBe(false) // unlocked
    h.session.exitManual()
    const v = h.session.view()
    expect(v.visible).toBe(false)
    expect(v.phase).toBe('off')
    expect(v.reenter).toBe(true)
    expect(v.reenterLabel).toBe('포켓 모드 다시 켜기')
    // reenter() → 잠금 상태로 복귀(목적지·경로·앵커는 세션 밖 상태라 그대로) · 버튼은 사라진다
    h.session.reenter()
    expect(h.session.phase).toBe('locked')
    expect(h.session.view().visible).toBe(true)
    expect(h.session.view().reenter).toBe(false)
    expect(h.session.view().reenterLabel).toBeNull()
    // 안내 종료 뒤에는 수동 종료 상태여도 버튼이 아니다
    h.session.exitManual()
    expect(h.session.view().reenter).toBe(true)
    h.session.stopNavigation()
    expect(h.session.view().reenter).toBe(false)
    expect(h.session.view().reenterLabel).toBeNull()
  })

  it('5개 국어 문구가 모두 있다 — pocketReenter', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(t(lang, 'pocketReenter').trim().length, lang).toBeGreaterThan(0)
    }
    expect(t('ko', 'pocketReenter')).toBe('포켓 모드 다시 켜기')
    expect(t('en', 'pocketReenter')).toBe('Turn on pocket mode again')
  })

  it('DOM 오버레이 — off+안내 중에만 고정 하단 바와 44px 이상 버튼을 보여 주고 클릭이 onReenter 로 직결된다', () => {
    const body = installFakeDocument()
    const calls = { reenter: 0, exit: 0, relock: 0 }
    const port = createDomPocketOverlay((globalThis as any).document, {
      onPointerDown: () => undefined,
      onPointerUp: () => undefined,
      onExit: () => { calls.exit++ },
      onRelock: () => { calls.relock++ },
      onReenter: () => { calls.reenter++ },
    })
    const h = makeSession()
    h.session.startNavigation()
    // locked: 전체 화면 검정 오버레이만 보이고 다시 켜기 바는 숨김
    port.render(h.session.view())
    const bar = body.byId(POCKET_REENTER_BAR_ID)!
    const btn = bar.byId('tn-pocket-reenter-btn')!
    expect(btn).toBeTruthy()
    expect(bar.style.display).toBe('none')
    // exitManual → 오버레이는 숨고 다시 켜기 바가 보인다
    h.session.unlock()
    h.session.exitManual()
    port.render(h.session.view())
    expect(bar.style.display).toBe('flex')
    expect(btn.textContent).toBe('포켓 모드 다시 켜기')
    expect(btn.type).toBe('button')
    // 최소 44px 높이 — 48px 인라인 스타일
    expect(POCKET_REENTER_BTN_MIN_HEIGHT_PX).toBeGreaterThanOrEqual(44)
    expect(btn.style.cssText).toContain(`min-height:${POCKET_REENTER_BTN_MIN_HEIGHT_PX}px`)
    expect(btn.style.cssText).toContain('width:100%')
    // 클릭 → onReenter (main.ts 가 pocketSession.reenter() 로 배선) · 버튼은 다시 숨는다
    btn.click()
    expect(calls.reenter).toBe(1)
    h.session.reenter()
    port.render(h.session.view())
    expect(bar.style.display).toBe('none')
    // 안내 종료 → 바도 숨김 · destroy 가 바를 제거
    h.session.exitManual()
    port.render(h.session.view())
    expect(bar.style.display).toBe('flex')
    h.session.stopNavigation()
    port.render(h.session.view())
    expect(bar.style.display).toBe('none')
    port.destroy()
    expect(body.byId(POCKET_REENTER_BAR_ID)).toBeNull()
    expect(calls.exit).toBe(0)
  })

  it('main.ts 배선 — onReenter 가 pocketSession.reenter() 를 직접 부른다', () => {
    expect(mainSrc).toMatch(/onReenter:\s*\(\)\s*=>\s*pocketSession\.reenter\(\)/)
  })
})

// =========================================================================== F-02 1회성 나침반 복구 안내
describe('v1.1.3 F-02 — 1회성 나침반 복구 안내(자동 ON 복원 금지)', () => {
  beforeEach(() => {
    installFakeDocument()
  })

  it('CompassSettingsStore — 안내 완료 플래그 기본 false · 닫기 저장 · 다시 켜면 자동 완료 · 재로드해도 유지', async () => {
    const storage = createMemoryCompassStorage()
    const store = new CompassSettingsStore(storage)
    await store.load()
    expect(store.recoveryNoticeDone).toBe(false) // 꺼짐 + 아직 안내 안 봄
    expect(COMPASS_RECOVERY_NOTICE_KEY).toBe('tn.heading.v1.recoveryNoticeDone')
    await store.dismissRecoveryNotice()
    expect(store.recoveryNoticeDone).toBe(true)
    expect(storage.dump()[COMPASS_RECOVERY_NOTICE_KEY]).toBe('1')
    // 다시 불러와도 유지 · 설정은 꺼진 그대로(자동 ON 복원 없음)
    const store2 = new CompassSettingsStore(storage)
    await store2.load()
    expect(store2.recoveryNoticeDone).toBe(true)
    expect(store2.enabled).toBe(false)
    // 마커가 없으면 아직 안 봤다
    const storage2 = createMemoryCompassStorage()
    const store3 = new CompassSettingsStore(storage2)
    await store3.load()
    expect(store3.recoveryNoticeDone).toBe(false)
    await store3.setEnabled(true) // 다시 켜면 자동으로 안내 완료
    expect(store3.recoveryNoticeDone).toBe(true)
    expect(storage2.dump()[COMPASS_RECOVERY_NOTICE_KEY]).toBe('1')
  })

  it('UI — 꺼짐 + 미완료일 때만 안내를 보여 주고, 확인을 누르면 사라지고 다시 보이지 않는다', () => {
    const store = new CompassSettingsStore(null)
    const wrap = new FakeEl('div')
    let dismissed = 0
    const view = mountPhoneHeadingSettings(wrap as unknown as HTMLElement, {
      lang: 'ko', settings: store,
      onToggle: (on) => { void store.setEnabled(on) },
      onDismissNotice: () => { dismissed++; void store.dismissRecoveryNotice() },
      getStatus: () => ({ sensorState: 'idle' }),
    })
    const box = wrap.byClass('tn-heading-recovery') as unknown as FakeEl
    const text = wrap.byClass('tn-heading-recovery-text') as unknown as FakeEl
    const btn = wrap.byClass('tn-heading-recovery-dismiss') as unknown as FakeEl
    expect(box).toBeTruthy()
    expect(box.hidden).toBe(false)
    expect(text.textContent).toBe('이전 버전에서 나침반 설정이 꺼졌을 수 있어요. 필요하면 다시 켜 주세요.')
    expect(btn.textContent).toBe('확인')
    expect(btn.type).toBe('button')
    // 자동 ON 복원 없음 — 꺼진 상태 유지
    expect(store.enabled).toBe(false)
    // 확인 → 닫기 핸들러 + 저장 → 숨김
    btn.click()
    view.refresh()
    expect(dismissed).toBe(1)
    expect(box.hidden).toBe(true)
    view.destroy()

    // 다시 켜면 자동으로 사라진다(두 번째 뷰 — 새 설정)
    const store2 = new CompassSettingsStore(null)
    const wrap2 = new FakeEl('div')
    const view2 = mountPhoneHeadingSettings(wrap2 as unknown as HTMLElement, {
      lang: 'ko', settings: store2,
      onToggle: (on) => { void store2.setEnabled(on) },
      getStatus: () => ({ sensorState: 'starting' }),
    })
    const box2 = wrap2.byClass('tn-heading-recovery') as unknown as FakeEl
    expect(box2.hidden).toBe(false)
    const toggle = wrap2.byClass('tn-heading-toggle') as unknown as FakeEl
    toggle.checked = true
    toggle.emit('change')
    view2.refresh()
    expect(store2.enabled).toBe(true)
    expect(store2.recoveryNoticeDone).toBe(true)
    expect(box2.hidden).toBe(true)
    view2.destroy()
  })

  it('5개 국어 안내·확인 문구가 모두 있고 서로 구분된다', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const T = PHONE_HEADING_TEXT[lang as keyof typeof PHONE_HEADING_TEXT]
      expect(T.notice.trim().length, lang).toBeGreaterThan(0)
      expect(T.noticeDismiss.trim().length, lang).toBeGreaterThan(0)
      // 안내는 상태 1줄(idle)과 다른 별도 문구
      expect(T.notice, lang).not.toBe(headingStatusLine(T, 'idle'))
    }
    expect(PHONE_HEADING_TEXT.ko.notice).toContain('이전 버전')
    expect(PHONE_HEADING_TEXT.en.notice).toContain('earlier version')
  })

  it('CSS — 안내 박스·44px 닫기 버튼 규칙이 있고 토큰만 쓴다', () => {
    expect(indexHtml).toMatch(/\.tn-heading-recovery\s*\{[^}]*var\(--tn-warn-bg\)/)
    expect(indexHtml).toMatch(/\.tn-heading-recovery\[hidden\]\s*\{[^}]*display\s*:\s*none/)
    expect(indexHtml).toMatch(/\.tn-heading-recovery-dismiss\s*\{[^}]*min-height\s*:\s*44px/)
  })

  it('main.ts 배선 — onDismissNotice 가 dismissRecoveryNotice 를 저장하고 방향 섹션을 다시 그린다 · 자동 ON 복원 없음', () => {
    expect(mainSrc).toMatch(/onDismissNotice:\s*\(\)\s*=>\s*\{[\s\S]{0,160}compassSettings\.dismissRecoveryNotice\(\)[\s\S]{0,120}refreshHeading\(\)/)
    // 부팅 시 저장된 '1' 을 강제로 다시 켜는 코드가 없다 — compassSettings.load() 뒤 enabled 일 때만 start()
    expect(mainSrc).not.toMatch(/compassSettings\.setEnabled\(true\)/)
  })
})

// =========================================================================== F-03 z14 상세 커버리지 포함
describe('v1.1.3 F-03 — detailCoverageCovers — span 완전 일치 대신 지리적 포함 판정', () => {
  const BASE = { lat: 35.1152, lon: 129.0422 }
  const M_LAT = 1 / 110540
  const M_LON = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)

  it('detailFetchBbox — 표시 폭의 회전 대각선 반지름 + 30m (loader sketchBbox 와 같은 공식)', () => {
    const bb = detailFetchBbox(BASE.lat, BASE.lon, 500)
    const r = Math.hypot(250, 125) + 30
    expect((bb[2] - bb[0]) / 2).toBeCloseTo(r * M_LAT, 9)
    expect((bb[3] - bb[1]) / 2).toBeCloseTo(r * M_LON, 9)
  })

  it('받아 둔 커버리지(fetch 1.5배) 안이면 span 이 바뀌어도 재사용 — 밖으로 나가거나 1.5배 넘게 넓어지면 새로 받는다', () => {
    const loaded = { lat: BASE.lat, lon: BASE.lon, spanM: 400, fetchSpanM: 600 }
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon, 400)).toBe(true) // 같은 span
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon, 300)).toBe(true) // 좁아짐(앵커 0.5→0.6→0.7)
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon, 250)).toBe(true)
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon, 600)).toBe(true) // 1.5배까지 커버
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon, 700)).toBe(false) // 1.5배 초과로 넓어짐 → 새 요청
    // 이동 (좁은 화면은 조금 움직여도 여전히 안)
    expect(detailCoverageCovers(loaded, BASE.lat + 40 * M_LAT, BASE.lon, 300)).toBe(true)
    expect(detailCoverageCovers(loaded, BASE.lat + 250 * M_LAT, BASE.lon, 400)).toBe(false) // 밖으로 나감
    expect(detailCoverageCovers(loaded, BASE.lat, BASE.lon + 200 * M_LON, 300)).toBe(false)
    expect(detailCoverageCovers(null, BASE.lat, BASE.lon, 400)).toBe(false)
  })
})

// =========================================================================== 공용 플러그인 harness (경로 + 상세)
const NOW0 = new Date('2026-12-31T12:00:00+09:00').getTime()
const PBASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const LON_PER_M = 1 / (Math.cos((PBASE.lat * Math.PI) / 180) * 111320)
const LAT_PER_M = 1 / 110540

const OK_TILE: DetailTileCoverage = {
  key: '14/14065/6480', z: 14, x: 14065, y: 6480,
  bbox: [PBASE.lat - 0.002, PBASE.lon - 0.002, PBASE.lat + 0.0001, PBASE.lon + 0.002], status: 'ok',
}
const DETAIL_SOURCE = {
  buildings: [[[PBASE.lat, PBASE.lon], [PBASE.lat + 0.00005, PBASE.lon], [PBASE.lat + 0.00005, PBASE.lon + 0.00005], [PBASE.lat, PBASE.lon + 0.00005]] as Array<[number, number]>],
  parks: [], water: [], minor: [], label: { text: '부산역', lat: PBASE.lat + 0.0001, lon: PBASE.lon, kind: 'station' as const },
}

function east(m: number): { latitude: number; longitude: number } {
  return { latitude: PBASE.lat, longitude: PBASE.lon + m * LON_PER_M }
}
function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
const ROUTE_ROADS: RoadLine[] = [{ classCode: 3, points: [[PBASE.lat, PBASE.lon - 0.003], [PBASE.lat, PBASE.lon + 0.005]] }]
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(l) }
}

/** 동쪽 300m 직선 경로 · 150m 지점에 우회전 지침(다음 회전) · 300m 지점 도착 */
function routeFor(): RouteResult {
  return {
    provider: 'ors', distance: 300, duration: 240,
    polyline: [
      [PBASE.lon, PBASE.lat] as Coord,
      [PBASE.lon + 150 * LON_PER_M, PBASE.lat] as Coord,
      [PBASE.lon + 300 * LON_PER_M, PBASE.lat] as Coord,
    ],
    steps: [
      { distance: 150, duration: 120, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: [PBASE.lon, PBASE.lat] as Coord },
      { distance: 150, duration: 120, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: [PBASE.lon + 150 * LON_PER_M, PBASE.lat] as Coord },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2, location: [PBASE.lon + 300 * LON_PER_M, PBASE.lat] as Coord },
    ],
    fetchedAt: 1, origin: [PBASE.lon, PBASE.lat] as Coord, destination: { lat: PBASE.lat, lon: PBASE.lon + 300 * LON_PER_M } as unknown as Coord,
    attribution: 'ORS · OSM 도보경로',
  }
}

async function setupRoute(opts: { loadDetail?: boolean; flags?: Record<string, boolean> } = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(300).latitude, east(300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const route = routeFor()
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (_req: RouteRequest) => Promise.resolve({ ...route, provider: id }),
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  let detailCalls = 0
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: PBASE.lat, longitude: PBASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROUTE_ROADS,
    ...(opts.loadDetail
      ? {
          loadDetail: async (): Promise<DetailLoadResult> => {
            detailCalls++
            return { status: 'ready', source: DETAIL_SOURCE as any, tiles: [OK_TILE], missing: [], retryAt: null }
          },
          detailAutoLive: () => true,
        }
      : {}),
    lang: 'ko', now, unlockDelayMs: 1, flags: opts.flags ?? {}, routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  return {
    fb, plugin, p,
    detailCalls: () => detailCalls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    loc(l: any) { fb.loc({ accuracy: 8, ...l }) },
    async toMove(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(15)
    },
    async routeIt() {
      expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
      await sleep(10)
    },
    async walk(seconds: number, fromM: number) {
      for (let i = 1; i <= seconds; i++) {
        const m = fromM + 1.3 * i
        this.advance(1000)
        const pt = east(m)
        this.loc({ latitude: pt.latitude, longitude: pt.longitude, heading: 90, timestamp: nowMs })
        await sleep(25)
      }
      return fromM + 1.3 * seconds
    },
    /** 정지 — 같은 자리에서 speed 로 초당 fix */
    async stopAt(m: number, seconds: number, speed = 0.1) {
      for (let i = 1; i <= seconds; i++) {
        this.advance(1000)
        const pt = east(m)
        this.loc({ latitude: pt.latitude, longitude: pt.longitude, speed, heading: 90, timestamp: nowMs })
        await sleep(25)
      }
    },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

// =========================================================================== F-03 plugin 통합
describe('v1.1.3 F-03 — 앵커 단계·배너로 span 이 바뀌어도 z14 상세를 재사용한다(재요청 0 · 깜빡임 0)', () => {
  it('직선(span 1000) → 경로(600) → 앵커 0.7(450): 상세가 계속 켜져 있고 detailCalls 는 1회 그대로', async () => {
    // v1.3.0 — 이 테스트는 v1.2 축척식(600 → 450)을 고정한다(롤백 플래그 stableZoomV2=false)
    const s = await setupRoute({ loadDetail: true, flags: { stableZoomV2: false } })
    await s.toMove()
    await sleep(15)
    expect(s.detailCalls()).toBe(1)
    expect(s.p.sketch.detail).not.toBeNull()
    expect(s.p.sketchAnchor.spanM).toBe(1000)

    await s.routeIt()
    await sleep(15)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.p.sketchAnchor.spanM).toBe(600)
    expect(s.p.sketch.detail).not.toBeNull() // span 1000 → 600 : 캐시 재사용
    expect(s.detailCalls()).toBe(1)

    await s.walk(15, 0)
    expect(s.plugin.snapshot().cameraAnchorStage).toBe(2)
    expect(s.p.sketchAnchor.spanM).toBe(450) // 600 → 450 (앵커 0.7)
    expect(s.p.sketch.detail).not.toBeNull() // v1.1.2 완전 일치 조건이면 null 이 됐다
    expect(s.detailCalls()).toBe(1)
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
  })

  it('커버리지 밖으로 나가거나 1.5배 넘게 넓어지면 새로 요청한다(detailCoversSpan false)', async () => {
    const s = await setupRoute({ loadDetail: true })
    await s.toMove()
    await sleep(15)
    expect(s.detailCalls()).toBe(1)
    // 직선 초기 span 1000, fetchSpan 1500 → fetch bbox 반지름 ≈ 868m
    expect(s.p.detailCoversSpan(PBASE.lat, PBASE.lon, 1000)).toBe(true)
    expect(s.p.detailCoversSpan(PBASE.lat, PBASE.lon, 500)).toBe(true)
    expect(s.p.detailCoversSpan(PBASE.lat, PBASE.lon, 1500)).toBe(true)
    expect(s.p.detailCoversSpan(PBASE.lat, PBASE.lon, 1600)).toBe(false) // 1.5배 초과
    expect(s.p.detailCoversSpan(PBASE.lat + 1000 * LAT_PER_M, PBASE.lon, 500)).toBe(false) // 밖
  })
})

// =========================================================================== F-04 화면 밖 다음 회전 경계 방향 표시
describe('v1.1.3 F-04 — 화면 밖 다음 회전은 경계 빈 쉐브론으로 방향을 보여 준다(배너 침범 금지)', () => {
  it('computeTurnIndicator — 안전 영역 안이면 ring(실좌표), 밖이면 경계(edge)로 잘라 방향 각도를 준다', () => {
    const W = 288, H = 144
    const origin: [number, number] = [144, 100.8]
    const rect = turnSafeViewport(W, H, false)
    expect(rect).toEqual({ minX: SKETCH_TURN_EDGE_MARGIN_PX, maxX: W - 1 - SKETCH_TURN_EDGE_MARGIN_PX, minY: SKETCH_TURN_EDGE_TOP_PX, maxY: H - 1 - SKETCH_TURN_EDGE_MARGIN_PX })
    // 안 — 그대로 회전 링
    const near = computeTurnIndicator([144, 40], origin, W, H, false)
    expect(near.kind).toBe('ring')
    expect(near.x).toBe(144)
    expect(near.y).toBe(40)
    // 정면 멀리(위로 화면 밖) — 상단 경계 y=8 · 방향 위(−π/2)
    const farUp = computeTurnIndicator([144, -40], origin, W, H, false)
    expect(farUp.kind).toBe('edge')
    expect(farUp.y).toBe(SKETCH_TURN_EDGE_TOP_PX)
    expect(farUp.x).toBe(144)
    expect(farUp.angleRad).toBeCloseTo(-Math.PI / 2, 5)
    // 배너가 있으면 상단 경계가 배너 아래(BANNER_H + 여백) — 배너를 절대 넘지 않는다
    const farUpBanner = computeTurnIndicator([144, -40], origin, W, H, true)
    expect(farUpBanner.kind).toBe('edge')
    expect(farUpBanner.y).toBe(SKETCH_BANNER_H + SKETCH_TURN_EDGE_TOP_PX)
    expect(farUpBanner.y).toBeGreaterThan(SKETCH_BANNER_H)
    // 오른쪽 멀리 — 오른쪽 경계 x=maxX · 방향 0
    const farRight = computeTurnIndicator([500, 100.8], origin, W, H, false)
    expect(farRight.kind).toBe('edge')
    expect(farRight.x).toBe(W - 1 - SKETCH_TURN_EDGE_MARGIN_PX)
    expect(farRight.y).toBe(101) // 100.8 반올림
    expect(farRight.angleRad).toBeCloseTo(0, 5)
    // 아래·왼쪽 대각도 경계 안
    const farDiag = computeTurnIndicator([-200, 400], origin, W, H, false)
    expect(farDiag.kind).toBe('edge')
    expect(farDiag.x).toBeGreaterThanOrEqual(rect.minX)
    expect(farDiag.x).toBeLessThanOrEqual(rect.maxX)
    expect(farDiag.y).toBeGreaterThanOrEqual(rect.minY)
    expect(farDiag.y).toBeLessThanOrEqual(rect.maxY)
    expect(farDiag.angleRad).toBeCloseTo(Math.atan2(400 - origin[1], -200 - origin[0]), 5)
  })

  it('모델의 실제 nextTurn 좌표는 자르지 않는다(v1.1.2 테스트와 동일) — 경계 클램프는 렌더러에서만', () => {
    const W = 288, H = 144
    // roads.ts 투영과 같은 상수(110540 m/deg lat · 111320·cos m/deg lon)
    const ll = (eastM: number, northM: number) => ({ lat: PBASE.lat + northM / 110540, lon: PBASE.lon + eastM / (111320 * Math.cos((PBASE.lat * Math.PI) / 180)) })
    const turn = ll(0, 400)
    const step: RouteStep = { distance: 40, duration: 30, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: [turn.lon, turn.lat] }
    const state = {
      hasFix: true, alongM: 0, remainingM: 400, totalM: 400, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
      arrived: false, near: false, t: 0, nextStepIndex: 1, nextStep: step, nextManeuver: 'right',
      distanceToNextStepM: 400, etaSec: 0, segIndex: 0, snapped: ll(0, 0),
    } as unknown as TrackerState
    const model = buildRouteSketchModel({
      center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM: 600, headingDeg: 0,
      tracker: { points: [ll(0, 0), ll(0, 400)] } as unknown as RouteTracker,
      state, anchorYRatio: 0.7,
    })
    // 100.8 − 400·(288/600) = −91.2 — 화면 위로 나간 실제 투영 그대로
    expect(model.route!.nextTurn![1]).toBeLessThan(0)
    expect(model.route!.nextTurn![1]).toBeCloseTo(100.8 - 400 * (W / 600), 0)
    // 렌더러 판정 — 배너 있으면 경계 y ≥ 24 아래 · 없으면 y=8
    const indBanner = computeTurnIndicator(model.route!.nextTurn!, model.self as [number, number], W, H, true)
    expect(indBanner.kind).toBe('edge')
    expect(indBanner.y).toBeGreaterThanOrEqual(SKETCH_BANNER_H)
    const indNoBanner = computeTurnIndicator(model.route!.nextTurn!, model.self as [number, number], W, H, false)
    expect(indNoBanner.kind).toBe('edge')
    expect(indNoBanner.y).toBe(SKETCH_TURN_EDGE_TOP_PX)
  })

  it('렌더 — 배너가 있으면 경계 쉐브론이 배너 영역(y < 24)을 건드리지 않는다', () => {
    const W = 288, H = 144
    const mk = (banner: string | null): SketchModel => ({
      mode: 'dots', width: W, height: H, spanM: 600, mPerPx: 600 / W, lines: [], target: null,
      self: [144, 100.8], northDeg: 0,
      route: { passed: [], ahead: [[144, 100.8], [144, 0]], nextTurn: [144, -40] },
      banner,
    })
    const on = renderSketchGray4(mk('경로 이탈 20m'))
    const off = renderSketchGray4(mk('경로 이탈 20m'))
    // 같은 모델 → 같은 픽셀(결정적). 이제 nextTurn 을 지운 모델과 비교해 표시 영역만 다르다
    const noTurn = renderSketchGray4({ ...mk('경로 이탈 20m'), route: { passed: [], ahead: [[144, 100.8], [144, 0]], nextTurn: null } })
    let diffBelowBanner = 0
    let diffInBanner = 0
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (on[y * W + x] !== noTurn[y * W + x]) {
          if (y < SKETCH_BANNER_H) diffInBanner++
          else diffBelowBanner++
        }
      }
    }
    expect(diffBelowBanner).toBeGreaterThan(6) // 쉐브론이 안전 영역(배너 아래)에 그려졌다
    expect(diffInBanner).toBe(0) // 배너 띠는 건드리지 않는다
    expect(Array.from(on)).toEqual(Array.from(off)) // 결정적 렌더
    // 경계점(144, BANNER_H + TOP) 부근에 밝기 15 픽셀이 있다(쉐브론 꼭짓점)
    const ey = SKETCH_BANNER_H + SKETCH_TURN_EDGE_TOP_PX
    let lit = 0
    for (let y = ey - 1; y <= ey + 3; y++) for (let x = 138; x <= 150; x++) if (on[y * W + x] === 15) lit++
    expect(lit).toBeGreaterThan(0)
  })

  it('렌더 — 안전 영역 안의 다음 회전은 기존 회전 링(고리) 그대로', () => {
    const W = 288, H = 144
    const model: SketchModel = {
      mode: 'dots', width: W, height: H, spanM: 600, mPerPx: 600 / W, lines: [], target: null,
      self: [144, 100.8], northDeg: 0,
      route: { passed: [], ahead: [[144, 100.8], [144, 40]], nextTurn: [144, 40] },
    }
    const px = renderSketchGray4(model)
    // 링 중심은 검정 헤일로, 반지름 3 고리 픽셀은 밝기 15
    expect(px[40 * W + 144]).toBe(0)
    expect(px[40 * W + 144 + 3]).toBe(15)
    expect(px[40 * W + 144 - 3]).toBe(15)
  })

  it('drawTurnEdgeIndicator 는 빈 쉐브론(꼭짓점 + 두 날개) — 링처럼 닫힌 원이 아니다', () => {
    const px = new Uint8Array(288 * 144)
    drawTurnEdgeIndicator(px, 288, 144, 144, 40, -Math.PI / 2)
    // 꼭짓점(144,40) 밝기 15 · 위 방향 쉐브론의 양 날개는 (144±5, 48) 부근
    expect(px[40 * 288 + 144]).toBe(15)
    expect(px[48 * 288 + 139]).toBeGreaterThan(0)
    expect(px[48 * 288 + 149]).toBeGreaterThan(0)
    // 닫힌 원이라면 (144, 37) 위쪽도 밝을 것 — 빈 쉐브론은 비어 있다
    expect(px[37 * 288 + 144]).toBe(0)
  })
})

// =========================================================================== F-05 정지·hidden 복귀 dt
describe('v1.1.3 F-05 — hidden·공백 시간은 정지 타이머에 합산하지 않는다 · 속도 노이즈 허용', () => {
  const START = { lat: 35.1152, lon: 129.0422 }
  const M_LAT = (EARTH_R_M * Math.PI) / 180
  const M_LON = M_LAT * Math.cos((START.lat * Math.PI) / 180)
  function at(eastM: number): { lat: number; lon: number } {
    return { lat: START.lat, lon: START.lon + eastM / M_LON }
  }
  function toForward(): RouteCameraAnchor {
    const a = new RouteCameraAnchor()
    for (let i = 0; i <= 3; i++) a.update({ nowMs: i * 1000, ...at(i * 1.3), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(true)
    a.onSketchTransmitted()
    a.onSketchTransmitted()
    expect(a.stage).toBe(2)
    return a
  }

  it('상수 — maxFixGapMs 5000 · stopNoiseMs 2500 · stopNoiseM 4 · 기본 플래그 유지', () => {
    expect(ROUTE_CAMERA_ANCHOR_MAX_FIX_GAP_MS).toBe(5000)
    expect(ROUTE_CAMERA_ANCHOR_STOP_NOISE_MS).toBe(2500)
    expect(ROUTE_CAMERA_ANCHOR_STOP_NOISE_M).toBe(4)
    expect(DEFAULT_FEATURE_FLAGS.routeCameraAnchorV1).toBe(true)
    expect(routeCameraAnchorRatioForStage(2)).toBe(0.7)
  })

  it('hidden 동안 fix 가 없어 공백이 커도 그 시간은 정지 누적에 더해지지 않는다 — 즉시 0.5 로 튀지 않는다', () => {
    const a = toForward()
    for (let t = 4; t <= 9; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 6초 정지
    expect(a.stoppedMs).toBe(6000)
    // 화면 숨김 + 60초 공백 — breakContinuity 없이 fix 만 건너뛰어도 dt 를 합산하지 않는다
    a.update({ nowMs: 69_000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.stoppedMs).toBe(6000)
    expect(a.isForward).toBe(true)
    // 다음 1초 fix 부터 다시 정상 누적
    a.update({ nowMs: 70_000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.stoppedMs).toBe(7000)
    // 15초에 정확히 도달해야 가운데 복귀
    for (let t = 71; t <= 78; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.isForward).toBe(false) // 6000 + 9000 = 15000
  })

  it('breakContinuity(hidden·handleResume) — 짧은 숨김(3초)도 관측하지 못한 시간으로 끊고 정지 누적은 보존한다', () => {
    const a = toForward()
    for (let t = 4; t <= 9; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.stoppedMs).toBe(6000)
    a.breakContinuity()
    // 복귀 첫 fix — 3초 뒤지만 dt=0 이라 늘지 않는다
    a.update({ nowMs: 12_000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.stoppedMs).toBe(6000)
    expect(a.isForward).toBe(true)
    // 이후 정상 누적
    a.update({ nowMs: 13_000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.stoppedMs).toBe(7000)
  })

  it('가운데 앵커에서도 공백 뒤 한 번의 이동 fix 로 이동 시간이 튀지 않는다(신뢰 이동 시간 누적은 관측된 fix 만)', () => {
    const a = new RouteCameraAnchor()
    a.update({ nowMs: 0, ...at(0), speedMps: 1.3, reliable: true })
    // 60초 공백 뒤 이동 fix — dt 0 → episode 시간이 2초를 건너뛰지 않는다
    a.update({ nowMs: 60_000, ...at(80), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(false)
    expect(a.movingMs).toBe(0)
    a.update({ nowMs: 61_000, ...at(81.3), speedMps: 1.3, reliable: true })
    expect(a.movingMs).toBe(1000)
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 62_000, ...at(82.6), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(true) // 관측된 이동 2000ms + 변위 ≥3m 를 그제서야 충족
  })

  it('속도 노이즈(0.31 m/s) 1회 · speed=null 은 정지 누적을 리셋하지 않고, 연속 이동 증거(≥2.5초) 또는 변위(≥4m)만 리셋한다', () => {
    const a = toForward()
    for (let t = 4; t <= 13; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 10초
    a.update({ nowMs: 14_000, ...at(4.0), speedMps: 0.31, reliable: true }) // 노이즈 1회
    expect(a.stoppedMs).toBe(10_000)
    a.update({ nowMs: 15_000, ...at(4.0), speedMps: null, reliable: true }) // 속도 없음 → 동결
    expect(a.stoppedMs).toBe(10_000)
    expect(a.isForward).toBe(true)
    // 노이즈가 두 번 연속이어도 2.5초·4m 미만이면 리셋 아님
    a.update({ nowMs: 16_000, ...at(4.1), speedMps: 0.31, reliable: true })
    expect(a.stoppedMs).toBe(10_000)
    // 다시 정지 → 10초+5초=15초에서 가운데 복귀
    a.update({ nowMs: 17_000, ...at(3.9), speedMps: 0.1, reliable: true })
    a.update({ nowMs: 18_000, ...at(3.9), speedMps: 0.1, reliable: true })
    a.update({ nowMs: 19_000, ...at(3.9), speedMps: 0.1, reliable: true })
    a.update({ nowMs: 20_000, ...at(3.9), speedMps: 0.1, reliable: true })
    a.update({ nowMs: 21_000, ...at(3.9), speedMps: 0.1, reliable: true }) // 10000 + 5000 = 15000
    expect(a.isForward).toBe(false)
  })

  it('plugin 통합 — 0.7 전방 앵커에서 10초 정지 중 hidden·handleResume 을 거쳐도 60초 공백이 정지로 합산되지 않는다', async () => {
    const s = await setupRoute()
    await s.toMove()
    await s.routeIt()
    await s.walk(15, 0)
    expect(s.plugin.snapshot().cameraAnchorStage).toBe(2)
    expect(s.plugin.snapshot().cameraAnchorTargetRatio).toBe(0.7)
    // 현재 위치에서 10초 정지
    const m = 15 * 1.3
    await s.stopAt(m, 10)
    const stopped = s.p.routeCameraAnchor.stoppedMs as number
    // 속도 EMA 가 멈춰서 ≤0.3 m/s 로 내려간 뒤부터 누적된다
    expect(stopped).toBeGreaterThanOrEqual(6000)
    expect(stopped).toBeLessThan(15000)
    expect(s.plugin.snapshot().cameraAnchorTargetRatio).toBe(0.7)
    // 화면 숨김 + 60초 공백 → 복귀(handleResume) → 첫 fix
    s.plugin.noteHidden(s.nowMs())
    s.advance(60_000)
    await s.plugin.handleResume()
    await sleep(10)
    await s.stopAt(m, 1)
    const after = s.p.routeCameraAnchor.stoppedMs as number
    expect(after).toBeLessThan(11000) // 60초가 더해지지 않았다
    expect(after).toBeGreaterThanOrEqual(stopped) // 기존 정지 누적은 보존
    expect(s.plugin.snapshot().cameraAnchorTargetRatio).toBe(0.7) // 순식간에 가운데 복귀하지 않는다
  })

  it('plugin 소스 — noteHidden · handleResume 이 breakContinuity 를 부른다', () => {
    const pluginSrc = readFileSync(`${root}/src/glasses/plugin.ts`, 'utf-8')
    expect(pluginSrc).toMatch(/this\.routeCameraAnchor\.breakContinuity\(\)/)
    expect((pluginSrc.match(/routeCameraAnchor\.breakContinuity\(\)/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })
})

// =========================================================================== F-06 폰 지도 목적지 마커 · 전체 보기 버튼
class FakeNode {
  nodeType = 1
  tagName: string
  className = ''
  id = ''
  children: FakeNode[] = []
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  listeners: Record<string, Array<(e: any) => void>> = {}
  _text: string | null = null
  constructor(tag: string) { this.tagName = tag }
  get textContent(): string { return this.children.length > 0 ? this.children.map((c) => c.textContent).join('') : (this._text ?? '') }
  set textContent(v: string) { this.children = []; this._text = String(v) }
  get innerHTML(): string { return this.textContent }
  set innerHTML(v: string) { this.children = []; this._text = v ? v : null }
  appendChild(c: FakeNode) { this._text = null; this.children.push(c); return c }
  setAttribute(k: string, v: string) { this.attrs[k] = v; if (k === 'id') this.id = v }
  addEventListener(type: string, fn: (e: any) => void) { (this.listeners[type] ||= []).push(fn) }
  click() { for (const fn of this.listeners.click ?? []) fn({}) }
  findByTag(tag: string): FakeNode[] {
    const out: FakeNode[] = []
    const walk = (n: FakeNode) => { if (n.tagName === tag) out.push(n); n.children.forEach(walk) }
    walk(this)
    return out
  }
}

describe('v1.1.3 F-06 — 폰 지도 목적지 WC 강조 마커 · 지도 안 고정 44px 전체 보기 버튼 · 명확한 5개 국어 문구', () => {
  const SELF = { lat: 35.1152, lon: 129.0422 }
  const TARGET = { lat: 35.1152, lon: 129.0422 + 150 / (Math.cos((35.1152 * Math.PI) / 180) * 111320) }
  const OTHER = { lat: 35.117, lon: 129.045 }
  const FAC = (id: string, ll: { lat: number; lon: number }): DisplayFacility =>
    ({ id, name: id, lat: ll.lat, lon: ll.lon, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null, location_confidence: 0.9, layer: 'odbl' } as DisplayFacility)

  function fakeMaplibre(win: { center?: [number, number]; fitBounds: any[]; maps: any[] }) {
    class FakeMap {
      opts: any
      handlers: Record<string, Array<(...a: any[]) => void>> = {}
      constructor(o: any) { this.opts = o; win.center = o.center; win.maps.push(this); setTimeout(() => { for (const cb of this.handlers.load ?? []) cb() }, 0) }
      once(ev: string, cb: (...a: any[]) => void) { (this.handlers[ev] ||= []).push(cb) }
      on() {}
      remove() {}
      fitBounds(bounds: any, o: any) { win.fitBounds.push({ bounds, o }) }
    }
    const markers: Array<{ lngLat: [number, number]; map: any; element: any }> = []
    class FakeMarker {
      opts: any
      lngLat: [number, number] | null = null
      element: any = null
      constructor(o: any = {}) { this.opts = o; this.element = o?.element ?? null }
      setLngLat(ll: [number, number]) { this.lngLat = ll; return this }
      addTo(map: any) { markers.push({ lngLat: this.lngLat!, map, element: this.element }); return this }
      getElement() { return this.element }
    }
    return { Map: FakeMap, Marker: FakeMarker, markers }
  }

  it('MapLibre — 선택 목적지는 전용 WC 마커(.tn-target-marker)로 따로 그리고 · 같은 자리에 일반 핀을 겹쳐 그리지 않는다', async () => {
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeNode(tag), createTextNode: (s: string) => { const n = new FakeNode('#text'); n.nodeType = 3; n.textContent = s; return n } }
    const win = { center: undefined as [number, number] | undefined, fitBounds: [] as any[], maps: [] as any[] }
    const ml = fakeMaplibre(win)
    const ctrl = new PhoneMapController({
      loadMaplibre: async () => ml,
      supportsWebGL: () => true,
      styleUrls: ['https://tiles.openfreemap.org/styles/liberty'],
      loadRoadLines: async () => [],
      renderSketch: () => undefined,
      timeoutMs: 200,
    })
    const facilities = [FAC('target', TARGET), FAC('other', OTHER)]
    const mode = await ctrl.start({ container: {} as any, center: SELF, self: SELF, target: TARGET, facilities })
    expect(mode).toBe('maplibre')
    // 내 위치 마커
    const selfMarkers = ml.markers.filter((m) => m.element && m.element.className === 'tn-self-marker')
    expect(selfMarkers).toHaveLength(1)
    // 목적지 WC 강조 마커 — 별도 element · WC 글자 · 목적지 좌표
    expect(ctrl.targetMarker).not.toBeNull()
    const targetMarkers = ml.markers.filter((m) => m.element && m.element.className === 'tn-target-marker')
    expect(targetMarkers).toHaveLength(1)
    expect(targetMarkers[0].lngLat).toEqual([TARGET.lon, TARGET.lat])
    expect(targetMarkers[0].element.textContent).toBe('WC')
    expect(targetMarkers[0].element.attrs['aria-label']).toBe('WC')
    // 일반 시설 마커는 목적지 1곳을 빼고 1개만(기본 핀) — 목적지 자리 중복 핀 0
    const plainPins = ml.markers.filter((m) => !m.element)
    expect(plainPins).toHaveLength(1)
    expect(plainPins[0].lngLat).toEqual([OTHER.lon, OTHER.lat])
    // 자동 fitBounds 없음 · 버튼(fitRoute)은 여전히 탭으로만
    expect(win.fitBounds).toHaveLength(0)
    expect(ctrl.fitRoute()).toBe(true)
    expect(win.fitBounds).toHaveLength(1)
  })

  it('CompanionApp.openMap — 버튼은 지도 래퍼(.tn-map-wrap) 안에 있고 라벨은 5개 국어 `내 위치와 목적지 보기 / Show both`', async () => {
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeNode(tag), createTextNode: (s: string) => { const n = new FakeNode('#text'); n.nodeType = 3; n.textContent = s; return n } }
    const startSpy = vi.spyOn(PhoneMapController.prototype, 'start').mockResolvedValue('maplibre')
    const fitSpy = vi.spyOn(PhoneMapController.prototype, 'fitRoute').mockReturnValue(true)
    try {
      const rootEl = new FakeNode('div')
      const facility = FAC('osm:n1', { lat: 37.5665, lon: 126.9792 })
      const loader = {
        loadFacilitiesAround: async () => ({ facilities: [facility], region: 'kr' }),
        loadRoadLinesAround: async () => null,
      } as unknown as ToiletDataLoader
      const app = new CompanionApp({
        root: rootEl as unknown as HTMLElement, loader,
        location: { kind: 'navigator', async getOnce() { return { latitude: 37.5665, longitude: 126.978, accuracy: 15 } }, async start() { return () => undefined } },
        langTag: 'ko',
      })
      await app.start()
      rootEl.findByTag('li')[0].click()
      const mapBtn = rootEl.findByTag('button').find((b) => b.textContent.includes('지도 열기'))!
      mapBtn.click()
      for (let i = 0; i < 100 && startSpy.mock.calls.length === 0; i++) await sleep(5)
      await sleep(10)
      const fitBtn = rootEl.findByTag('button').find((b) => b.className === 'tn-fit-route')!
      expect(fitBtn.textContent).toBe('내 위치와 목적지 보기')
      expect(fitBtn.attrs['aria-label']).toBe('내 위치와 목적지 보기')
      expect(fitBtn.attrs['type']).toBe('button')
      const wrap = rootEl.findByTag('div').find((d) => d.className === 'tn-map-wrap')!
      expect(wrap).toBeTruthy()
      expect(wrap.children.includes(fitBtn)).toBe(true) // 지도 안 고정(문서 흐름 밖)
      expect(fitSpy).not.toHaveBeenCalled()
      fitBtn.click()
      expect(fitSpy).toHaveBeenCalledTimes(1)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('5개 국어 문구 — 실제 동작(내 위치·목적지 두 점)을 설명한다', () => {
    expect(MESSAGES.ko.fitRoute).toBe('내 위치와 목적지 보기')
    expect(MESSAGES.en.fitRoute).toBe('Show both')
    expect(MESSAGES.ja.fitRoute).toBe('現在地と目的地を見る')
    expect(MESSAGES['zh-Hans'].fitRoute).toBe('查看当前位置与目的地')
    expect(MESSAGES['zh-Hant'].fitRoute).toBe('查看目前位置與目的地')
    for (const lang of SUPPORTED_LANGUAGES) expect(t(lang, 'fitRoute').trim().length, lang).toBeGreaterThan(0)
  })

  it('CSS — .tn-fit-route 44px + 지도 안 absolute · .tn-target-marker 별도 마커 · .tn-self-marker 이중 고대비 링', () => {
    expect(indexHtml).toMatch(/\.tn-fit-route\s*\{[^}]*min-height\s*:\s*44px/)
    expect(indexHtml).toMatch(/\.tn-fit-route\s*\{[^}]*position\s*:\s*absolute/)
    expect(indexHtml).toMatch(/\.tn-map-wrap\s*\{[^}]*position\s*:\s*relative/)
    expect(indexHtml).toMatch(/\.tn-target-marker\s*\{[^}]*background-color\s*:\s*var\(--tn-fg\)/)
    expect(indexHtml).toMatch(/\.tn-target-marker\s*\{[^}]*box-shadow\s*:[^;]*var\(--tn-warn\)/)
    expect(indexHtml).toMatch(/\.tn-self-marker\s*\{[^}]*box-shadow\s*:[^;]*var\(--tn-bg\)[^;]*var\(--tn-accent-strong\)/)
  })
})

// =========================================================================== F-07 나침반 denied 상태 배선
describe('v1.1.3 F-07 — 나침반 권한 거부가 즉시 terminal denied 로 전이한다(재시도 0)', () => {
  interface TimerRec { id: number; fn: () => void; due: number; cleared: boolean }

  function makeSensor(overrides: Partial<CompassSensorEnv> = {}, opts: { failListen?: Error | null } = {}) {
    let nowMs = 1_000_000
    const listeners = new Set<(e: DeviceOrientationLike) => void>()
    const visListeners = new Set<() => void>()
    const target = {
      addEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
        if (opts.failListen) throw opts.failListen
        if (type === 'deviceorientationabsolute') listeners.add(fn)
      },
      removeEventListener(type: string, fn: (e: DeviceOrientationLike) => void) {
        listeners.delete(fn)
      },
    }
    const visibilityTarget = {
      addEventListener(type: string, fn: () => void) { if (type === 'visibilitychange') visListeners.add(fn) },
      removeEventListener(type: string, fn: () => void) { visListeners.delete(fn) },
    }
    const env: CompassSensorEnv = {
      isSecureContext: true, platform: 'android', hasAbsoluteEvent: true,
      target, visibilityTarget, visibility: 'visible', getVisibility: () => 'visible',
      screenOrientationAngle: 0, getScreenAngle: () => 0, now: () => nowMs,
      ...overrides,
    }
    const timers: TimerRec[] = []
    const states: CompassSensorState[] = []
    let seq = 1
    const sensor = createCompassSensor({
      env,
      onState: (s) => states.push(s),
      setTimer: (cb, ms) => { const r: TimerRec = { id: seq++, fn: cb, due: nowMs + ms, cleared: false }; timers.push(r); return r.id },
      clearTimer: (h) => { const r = timers.find((x) => x.id === h); if (r) r.cleared = true },
    })
    return {
      sensor, states, timers,
      advance(ms: number) {
        nowMs += ms
        for (const t of [...timers].sort((a, b) => a.due - b.due)) {
          if (!t.cleared && t.due <= nowMs) { t.cleared = true; t.fn() }
        }
      },
      pendingCount: () => timers.filter((t) => !t.cleared).length,
      listenerCount: () => listeners.size,
    }
  }

  const flush = async () => { await Promise.resolve(); await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)) }

  it('Permissions API 가 denied — 시작 직후(13초 재시도 없이) 즉시 terminal denied · 리스너 0 · 타이머 0 · 재시도 0', async () => {
    const queries: string[] = []
    const h = makeSensor({
      permissions: {
        query: async ({ name }) => {
          queries.push(name)
          return { state: name === 'accelerometer' ? 'denied' : 'granted' }
        },
      },
    })
    expect(h.sensor.start()).toBe('starting')
    await flush()
    expect(h.sensor.state).toBe('denied')
    expect(h.sensor.stats.terminalReason).toBe('denied')
    expect(h.states).toContain('denied')
    expect(h.listenerCount()).toBe(0)
    expect(h.pendingCount()).toBe(0)
    expect(queries[0]).toBe('accelerometer')
    // 재시도 0 — 오래 기다려도 stale/starting 로 돌아가지 않는다
    h.advance(30_000)
    expect(h.sensor.state).toBe('denied')
    expect(h.sensor.stats.retryCount).toBe(0)
    expect(h.pendingCount()).toBe(0)
    expect(h.sensor.start()).toBe('denied') // stop() 전까지 래치
    // stop() 이 래치를 푼다
    h.sensor.stop()
    expect(h.sensor.state).toBe('idle')
    expect(h.sensor.stats.terminalReason).toBeNull()
  })

  it('Permissions API 가 이름을 모르거나(promise reject) prompt/granted 면 기존 동작 그대로 — starting 유지·재시도', async () => {
    const h = makeSensor({
      permissions: {
        query: async ({ name }) => {
          if (name === 'accelerometer') throw new TypeError('unknown permission')
          return { state: 'prompt' }
        },
      },
    })
    expect(h.sensor.start()).toBe('starting')
    await flush()
    expect(h.sensor.state).toBe('starting')
    expect(h.pendingCount()).toBe(1)
    h.advance(2000)
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(0)
    h.advance(2000) // 재시도 1 (백오프 2000ms)
    expect(h.sensor.state).toBe('starting')
    expect(h.sensor.stats.retryCount).toBe(1)
  })

  it('리스너 부착이 NotAllowedError/SecurityError 를 던지면 즉시 denied · 일반 오류는 unsupported', () => {
    for (const name of ['NotAllowedError', 'SecurityError'] as const) {
      const err = new Error('permission blocked')
      err.name = name
      const h = makeSensor({}, { failListen: err })
      expect(h.sensor.start(), name).toBe('denied')
      expect(h.sensor.state, name).toBe('denied')
      expect(h.sensor.stats.terminalReason, name).toBe('denied')
      expect(h.pendingCount(), name).toBe(0)
      expect(h.listenerCount(), name).toBe(0)
      h.advance(30_000)
      expect(h.sensor.state, name).toBe('denied')
      expect(h.sensor.stats.retryCount, name).toBe(0)
    }
    const plain = new Error('listener exploded')
    const h2 = makeSensor({}, { failListen: plain })
    expect(h2.sensor.start()).toBe('unsupported')
    expect(h2.sensor.stats.terminalReason).toBe('unsupported')
    expect(isCompassPermissionDenialError(plain)).toBe(false)
    expect(isCompassPermissionDenialError(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toBe(true)
  })

  it('명시적 requestPermission() — denied 결과·거부(예외) 모두 즉시 terminal denied(재시도 0), granted 는 유지', async () => {
    // denied 결과
    const h1 = makeSensor({ hasRequestPermission: true, requestPermission: async () => 'denied' })
    expect(h1.sensor.start()).toBe('starting')
    await h1.sensor.requestPermission()
    expect(h1.sensor.state).toBe('denied')
    expect(h1.sensor.stats.terminalReason).toBe('denied')
    expect(h1.pendingCount()).toBe(0)
    expect(h1.listenerCount()).toBe(0)
    h1.advance(30_000)
    expect(h1.sensor.state).toBe('denied')
    expect(h1.sensor.stats.retryCount).toBe(0)

    // 거부(예외)
    const h2 = makeSensor({
      hasRequestPermission: true,
      requestPermission: () => Promise.reject(Object.assign(new Error('denied by user'), { name: 'NotAllowedError' })),
    })
    expect(h2.sensor.start()).toBe('starting')
    await h2.sensor.requestPermission()
    expect(h2.sensor.state).toBe('denied')
    expect(h2.pendingCount()).toBe(0)

    // 동기 예외
    const h3 = makeSensor({
      hasRequestPermission: true,
      requestPermission: () => { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }) },
    })
    expect(h3.sensor.start()).toBe('starting')
    await h3.sensor.requestPermission()
    expect(h3.sensor.state).toBe('denied')

    // granted → 상태 유지(재시도 없음)
    const h4 = makeSensor({ hasRequestPermission: true, requestPermission: async () => 'granted' })
    expect(h4.sensor.start()).toBe('starting')
    await h4.sensor.requestPermission()
    expect(h4.sensor.state).toBe('starting')
    expect(h4.pendingCount()).toBe(1)

    // API 가 없는 기기(Android WebView) — 아무 것도 하지 않는다
    const h5 = makeSensor()
    expect(h5.sensor.start()).toBe('starting')
    await h5.sensor.requestPermission()
    expect(h5.sensor.state).toBe('starting')
  })

  it('requestPermission 은 자동 호출되지 않는다 — start·stale·재시도·hidden 복귀 어디서도 호출 0', async () => {
    const spy = vi.fn(() => 'granted')
    const h = makeSensor({ hasRequestPermission: true, requestPermission: spy })
    h.sensor.start()
    await flush()
    h.advance(2000) // stale
    h.advance(2000) // 재시도 1
    h.advance(2000) // stale
    h.advance(5000) // 재시도 2
    h.advance(2000) // stale · 예산 소진
    expect(h.sensor.state).toBe('stale')
    expect(h.sensor.stats.retryCount).toBe(2)
    expect(spy).not.toHaveBeenCalled()
  })

  it('denied 는 확정 terminal — shouldAutoDisableCompass 대상(저장 "1" 자동 OFF 경로)이고 상태 이유가 `권한이 거부됐어요`', async () => {
    const { shouldAutoDisableCompass, COMPASS_TERMINAL_STATES } = await import('../src/companion/compass-sensor.ts')
    expect(COMPASS_TERMINAL_STATES).toContain('denied')
    expect(shouldAutoDisableCompass('denied')).toBe(true)
    expect(headingStatusLine(PHONE_HEADING_TEXT.ko, 'denied')).toBe('나침반 사용 불가 · 권한이 거부됐어요')
    expect(PHONE_HEADING_TEXT.ko.reasonDenied).toContain('권한')
  })

  it('main.ts 배선 — sensor.requestPermission() 은 명시적 ON 토글(setCompassToggle) 안에서 한 번만 호출된다', () => {
    expect(mainSrc.match(/sensor\.requestPermission\(\)/g) ?? []).toHaveLength(1)
    const idx = mainSrc.indexOf('sensor.requestPermission()')
    expect(idx).toBeGreaterThan(mainSrc.indexOf('const setCompassToggle'))
    expect(idx).toBeLessThan(mainSrc.indexOf('const remountDiag'))
    // applyCompassTerminal 이 denied 를 받으면 main 쪽에서 자동 OFF + 방향 섹션 갱신
    expect(mainSrc).toMatch(/onCompassSensorState\(after\)[\s\S]{0,220}applyCompassTerminal\(after\)/)
  })
})

// =========================================================================== F-08 span 확대 중 직전 도로선 유지
describe('v1.1.3 F-08 — span 이 넓어져 새 도로선이 오기 전에도 직전 도로선을 유지한다(dots 강등 금지)', () => {
  async function setupDeferredRoads() {
    let nowMs = NOW0
    const now = () => new Date(nowMs)
    const fb = fakeBridge()
    const pending: Array<{ resolve: (lines: RoadLine[] | null) => void; spanM?: number }> = []
    const facility = fac('osm:n1', PBASE.lat, PBASE.lon + 78 / 111320 / Math.cos((PBASE.lat * Math.PI) / 180), '서면 화장실')
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: PBASE.lat, longitude: PBASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
      loadFacilities: async () => ({ facilities: [facility], region: 'kr', regions: ['kr'] }),
      loadRoadLines: (lat, lon, o) => new Promise<RoadLine[] | null>((resolve) => { pending.push({ resolve, spanM: o?.spanM }) }),
      lang: 'ko', now, unlockDelayMs: 1, flags: { stableZoomV2: false },
    })
    await plugin.start()
    await sleep(5)
    return {
      fb, plugin, pending,
      p: plugin as any,
      advance(ms: number) { nowMs += ms },
      nowMs: () => nowMs,
      async toMove() {
        await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
        await sleep(6)
        await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
        await sleep(20)
      },
    }
  }

  it('첫 도로 도착 → span 확대(300→500)로 새 요청이 대기 중일 때도 직전 도로선으로 roads 약도를 그린다', async () => {
    const s = await setupDeferredRoads()
    await s.toMove()
    expect(s.pending.length).toBe(1)
    expect(s.p.sketch.mode).toBe('dots') // 아직 도로 없음 → 점 약도
    const line1: RoadLine[] = [{ classCode: 3, points: [[PBASE.lat, PBASE.lon - 0.003], [PBASE.lat, PBASE.lon + 0.005]] }]
    s.pending[0].resolve(line1)
    await sleep(20)
    expect(s.p.sketch.mode).toBe('roads')
    expect(s.p.sketch.lines).toHaveLength(1)
    expect(s.p.sketchAnchor.spanM).toBe(300)

    // 동쪽 200m 로 이동(거리 78m → 122m) — 표시 거리 증가는 연속 확인 후 반영되므로 몇 fix 를 이어 보낸다
    for (let i = 0; i < 4; i++) {
      s.advance(1000)
      s.fb.loc({ latitude: PBASE.lat, longitude: PBASE.lon + 200 * LON_PER_M, heading: 90, accuracy: 8, timestamp: s.nowMs() })
      await sleep(25)
    }
    expect(s.pending.length).toBeGreaterThanOrEqual(2) // 새 요청이 나갔고 아직 응답 전
    expect(s.pending[s.pending.length - 1].spanM).toBe(s.p.scheduler.roadFetchSpan(500)) // 넓어진 span 500 → fetch 750
    expect(s.p.sketchAnchor.spanM).toBe(500)
    // F-08 — 새 도로가 오기 전이어도 직전 도로선이 그대로 보인다(점 약도로 떨어지지 않는다)
    expect(s.p.sketch.lines).toHaveLength(1)
    expect(s.p.sketch.mode).toBe('roads')

    // 새 도로 도착 → 원자적 교체(2줄)
    const line2: RoadLine[] = [
      { classCode: 3, points: [[PBASE.lat, PBASE.lon - 0.003], [PBASE.lat, PBASE.lon + 0.008]] },
      { classCode: 4, points: [[PBASE.lat + 0.0005, PBASE.lon], [PBASE.lat + 0.0005, PBASE.lon + 0.006]] },
    ]
    s.pending[s.pending.length - 1].resolve(line2)
    await sleep(20)
    expect(s.p.sketch.lines).toHaveLength(2)
    expect(s.p.sketch.mode).toBe('roads')
  })

  it('캐시된 도로선이 정말 하나도 없을 때만 dots — 첫 진입(도로 미도착)은 점 약도 유지', async () => {
    const s = await setupDeferredRoads()
    await s.toMove()
    expect(s.p.sketch.lines ?? []).toHaveLength(0)
    expect(s.p.sketch.mode).toBe('dots')
    expect(s.p.sketch.reason).toBe('roads-unavailable')
  })
})
