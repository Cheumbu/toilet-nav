/**
 * v0.6.2 — 폰 UI/UX 전면 개편 회귀 테스트 (가짜 DOM).
 *
 *  - 최상단 헤더(앱 이름 + 버전 + 3×2 언어 선택 바: 6버튼, 자동+5개 국어)
 *  - 접이식 상태 요약: 정상 = 기본 접힘(`✓ 안경 연결 정상 · 상세 보기`) · 오류/경고 = 자동 펼침 · 사용자가 연 뒤엔 유지
 *  - 섹션 순서: 상태 요약 → 1 오프라인 지도 → 2 도보 경로 → 3 피드백 · 정보
 *  - 오프라인 지도: 용량 게이지 바 · 카드 A(내 주변 바로 저장) · 카드 B(여행지 도시 미리 받기 + 자동 토글 + 접이식 목록)
 *  - 내 주변 바로 저장: 성공(핀 목록 · 게이지 갱신) · 위치 없음 · 정확도 불량 · 한국 안내 · 용량 초과 · 실패 · 삭제 · 진행률
 *  - 도보 경로: 기본 직선 ↔ 본인 키 2단 전환 · 키 저장 초록 배지 상단 배치
 *  - 피드백 · 정보: Google Form · GitHub Issues · 개인정보처리방침 · 출처/라이선스
 *  - 5개 국어(ko/en/ja/zh-Hans/zh-Hant) 새 문구
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ATTRIBUTION_URL,
  FEEDBACK_FORM_URL,
  FEEDBACK_ISSUES_URL,
  OFFLINE_ROADS_MAX_BYTES,
  PRIVACY_POLICY_URL,
} from '../src/config.ts'
import { createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { diagText } from '../src/diag-i18n.ts'
import { RoadSettingsStore, type RoadSettingsStorageLike } from '../src/core/roads-settings.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import {
  LOCAL_PIN_SCHEMA,
  isLocalPinMeta,
  localPinId,
  type LocalPinProgress,
} from '../src/data/local-pins.ts'
import {
  MemoryOfflineRoadPackStore,
  type RoadsRegionsManifest,
  type StoredRoadPackMeta,
} from '../src/data/roads-regions.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'
import {
  ROAD_PACKS_TEXT,
  formatPinTime,
  mountPhoneRoadPacks,
  type PhoneGeoLocation,
} from '../src/phone-road-packs.ts'
import { mountPhoneRoutingSettings } from '../src/phone-routing-settings.ts'

// ---- Fake DOM --------------------------------------------------------------------------------
class FakeEl {
  tagName: string
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  open = false
  disabled = false
  checked = false
  type = ''
  name = ''
  value = ''
  placeholder = ''
  href = ''
  target = ''
  rel = ''
  listeners: Record<string, Array<(e?: unknown) => void>> = {}
  parent: FakeEl | null = null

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
  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null
  }
  appendChild(c: FakeEl): FakeEl {
    c.parent = this
    this.children.push(c)
    return c
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.appendChild(n)
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c)
    if (i >= 0) this.children.splice(i, 1)
    return c
  }
  replaceChildren(...nodes: FakeEl[]): void {
    this.children = []
    for (const n of nodes) this.appendChild(n)
  }
  remove(): void {
    this.parent?.removeChild(this)
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null
  }
  addEventListener(type: string, cb: (e?: unknown) => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  click(): void {
    for (const cb of this.listeners.click ?? []) cb()
  }
  fire(type: string): void {
    for (const cb of this.listeners[type] ?? []) cb()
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
  allByClass(cls: string): FakeEl[] {
    const out: FakeEl[] = []
    const walk = (e: FakeEl): void => {
      if (e.className.split(/\s+/).includes(cls)) out.push(e)
      for (const c of e.children) walk(c)
    }
    walk(this)
    return out
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const root = fileURLToPath(new URL('..', import.meta.url))
const indexHtml = readFileSync(`${root}/index.html`, 'utf-8')
const css = (indexHtml.match(/<style>([\s\S]*?)<\/style>/) ?? ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, '')
const cssRule = (selector: string): string => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  if (!m) throw new Error(`rule not found: ${selector}`)
  return m[1]
}

function snapshot(over: Partial<DiagSnapshot> = {}, pluginOver: Partial<ReturnType<typeof createPluginDiag>> = {}): DiagSnapshot {
  return {
    version: '0.6.2',
    bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null },
    plugin: {
      ...createPluginDiag(),
      startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 1,
      location: 'ok', locationAccuracyM: 10, locationUpdates: 2, locationUpdatesActive: true,
      data: 'ok', dataFacilities: 4, dataDetail: '시설 4곳 · 반경 1.5km · 지역 kr',
      view: 'list', glassesSummary: '4줄', renderCount: 2, eventsReceived: 1, lastEvent: '목록 · 탭',
      ...pluginOver,
    },
    bootErrors: [],
    startedAt: 1000,
    updatedAt: 4000,
    ...over,
  }
}

const TOKYO = { lat: 35.6812, lon: 139.7671 }
const SEOUL = { lat: 37.5665, lon: 126.978 }

function tinyCatalog(n = 2): RoadsRegionsManifest {
  const all: RoadsRegionsManifest['regions'] = [
    {
      id: 'jp-tokyo', cc: 'jp', flag: '🇯🇵', name: { ko: '도쿄', en: 'Tokyo', ja: '東京' },
      center: [35.6812, 139.7671], bb: [35.5, 139.5, 35.9, 140.0], bytes: 300 * 1024, bundles: 1, tiles: 1, lines: 1, points: 2,
      files: [{ b: 'b251_639', f: 'jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', bytes: 300 * 1024, sha256: 'x', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] }],
    },
    {
      id: 'fr-paris', cc: 'fr', flag: '🇫🇷', name: { ko: '파리', en: 'Paris', ja: 'パリ' },
      center: [48.8566, 2.3522], bb: [48.7, 2.2, 49.0, 2.5], bytes: 1024 * 1024, bundles: 1, tiles: 1, lines: 1, points: 2,
      files: [{ b: 'b277_364', f: 'fr-paris/bundles/b277_364.cccc55556666.json.gz', bytes: 1024 * 1024, sha256: 'z', tiles: 1, lines: 1, points: 2, bb: [48.7, 2.2, 49.0, 2.5] }],
    },
  ]
  return {
    dataset: 'toilet-nav-roads-regions', layer: 'roads', version: '2026.12.27.4', license: 'ODbL-1.0',
    tile_deg: 0.05, bundle_deg: 0.5, regions: all.slice(0, n),
  }
}

function memSettings(): { settings: RoadSettingsStore; storage: RoadSettingsStorageLike & { dump(): Record<string, string> } } {
  const map = new Map<string, string>()
  const storage = {
    async setLocalStorage(k: string, v: string) {
      map.set(k, v)
      return true
    },
    async getLocalStorage(k: string) {
      return map.get(k) ?? ''
    },
    dump() {
      return Object.fromEntries(map.entries())
    },
  }
  return { settings: new RoadSettingsStore(storage), storage }
}

/** 9타일 × 128 KiB(총 1.125 MiB) 핀을 실제 저장소에 원자적 staging 으로 써넣는 가짜 savePin */
function makeFakeSavePin(store: MemoryOfflineRoadPackStore, opts: { now?: number; onStart?: (opts: { signal?: AbortSignal; onProgress?: (p: LocalPinProgress) => void }) => void } = {}) {
  return async (lat: number, lon: number, o?: { signal?: AbortSignal; onProgress?: (p: LocalPinProgress) => void }): Promise<StoredRoadPackMeta> => {
    opts.onStart?.(o ?? {})
    const id = localPinId(lat, lon)
    const nowMs = opts.now ?? 1_700_000_000_000
    const handle = await store.beginReplacement(id, nowMs)
    const files: string[] = []
    let bytes = 0
    const total = 9
    for (let i = 0; i < total; i++) {
      const data = new Uint8Array(128 * 1024).fill(i + 1)
      const key = `z13/${7000 + i}/${3300 + i}.pbf`
      await store.putReplacementBundle(handle, key, data)
      files.push(key)
      bytes += data.byteLength
      o?.onProgress?.({ done: i + 1, total, ok: i + 1 })
    }
    const meta: StoredRoadPackMeta & { kind: string; center: [number, number]; zoom: number; tileCount: number; expectedTiles: number } = {
      id, version: LOCAL_PIN_SCHEMA, bytes, files, downloadedAt: nowMs,
      kind: 'local-pin', center: [lat, lon], zoom: 13, tileCount: files.length, expectedTiles: total,
    }
    await store.commitReplacement(handle, meta)
    return meta
  }
}

async function setupRoadPacks(opts: {
  lang?: string
  store?: MemoryOfflineRoadPackStore
  catalog?: RoadsRegionsManifest | null | 'pending'
  getLocation?: () => Promise<PhoneGeoLocation | null>
  savePin?: (lat: number, lon: number, o?: { signal?: AbortSignal; onProgress?: (p: LocalPinProgress) => void }) => Promise<StoredRoadPackMeta>
  now?: () => number
} = {}) {
  const { settings } = memSettings()
  await settings.load()
  const store = opts.store ?? new MemoryOfflineRoadPackStore()
  const container = new FakeEl('div')
  const view = mountPhoneRoadPacks(container as unknown as HTMLElement, {
    lang: opts.lang ?? 'ko',
    loadCatalog: async () => {
      if (opts.catalog === 'pending') return new Promise<null>(() => undefined)
      if (opts.catalog === undefined) return tinyCatalog()
      return opts.catalog
    },
    fetchFile: async () => new Uint8Array(1024).fill(1),
    store,
    settings,
    getLocation: opts.getLocation ?? (async () => ({ lat: TOKYO.lat, lon: TOKYO.lon, accuracy: 12 })),
    savePin: opts.savePin ?? makeFakeSavePin(store, { now: opts.now ? opts.now() : 1_700_000_000_000 }),
    now: opts.now ?? (() => 1_700_000_000_000),
  })
  await sleep(10)
  return { container, view, store, settings }
}

describe('v0.6.2 폰 UI — 접이식 상태 요약 (정상 기본 접힘 · 오류 자동 펼침)', () => {
  let rootEl: FakeEl
  const origDocument = (globalThis as any).document
  beforeEach(() => {
    rootEl = new FakeEl('div')
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('정상이면 기본 접힘 — 한 줄 `✓ 안경 연결 정상 · 상세 보기` · 6단계·다시 시도·진단 복사는 상세 안', () => {
    const view = mountPhoneDiag(rootEl as any, { onRetry: () => {}, lang: 'ko' })
    view.update(snapshot())
    const acc = rootEl.byClass('tn-status-acc')!
    expect(acc.tagName).toBe('DETAILS')
    expect(acc.open).toBe(false) // 기본 접힘
    expect(acc.dataset.status).toBe('ok')
    const summary = acc.byClass('tn-status-summary')!
    expect(summary.tagName).toBe('SUMMARY')
    expect(summary.textContent).toBe('✓ 안경 연결 정상 · 상세 보기')
    // 상세 안에 6단계 · 다시 시도 · 진단 복사 · 전체 상태
    const body = acc.byClass('tn-status-body')!
    expect(body.byClass('tn-diag-steps')!.children).toHaveLength(6)
    expect(body.byClass('tn-diag-btn-primary')!.textContent).toBe('다시 시도')
    expect(body.allByClass('tn-diag-btn').map((b) => b.textContent)).toEqual(['다시 시도', '진단 복사'])
    expect(body.byClass('tn-diag-overall')!.textContent).toBe('전체 상태: 정상')
  })

  it('오류·경고가 생기면 자동 펼침 → 정상으로 돌아오면 다시 접힘', () => {
    const view = mountPhoneDiag(rootEl as any, { onRetry: () => {}, lang: 'ko' })
    const acc = rootEl.byClass('tn-status-acc')!
    view.update(snapshot())
    expect(acc.open).toBe(false)

    // 경고(위치 없음) → 자동 펼침
    view.update(snapshot({}, { location: 'unavailable', locationError: 'timeout' }))
    expect(acc.dataset.status).toBe('warn')
    expect(acc.open).toBe(true)
    expect(acc.byClass('tn-status-summary')!.textContent).toBe('! 일부 항목 확인 필요 · 상세 보기')

    // 정상으로 복귀 → 접힘
    view.update(snapshot())
    expect(acc.dataset.status).toBe('ok')
    expect(acc.open).toBe(false)

    // 실패(시작 화면 생성 실패) → 자동 펼침
    view.update(snapshot({}, { startup: 'fail', startupResultCode: 1, startupAttempts: 3, startupError: 'invalid(1)' }))
    expect(acc.dataset.status).toBe('fail')
    expect(acc.open).toBe(true)
    expect(acc.byClass('tn-status-summary')!.textContent).toBe('✕ 연결에 문제가 있어요 · 상세 보기')
    expect(acc.byClass('tn-diag-errors')!.hidden).toBe(false)
    expect(acc.byClass('tn-diag-errors-pre')!.textContent).toContain('startup: invalid(1)')

    // 다시 정상 → 접힘
    view.update(snapshot())
    expect(acc.open).toBe(false)
  })

  it('사용자가 한 번 직접 열고 닫으면 그 뒤 정상 갱신으로 임의로 닫지 않는다', () => {
    const view = mountPhoneDiag(rootEl as any, { onRetry: () => {}, lang: 'ko' })
    const acc = rootEl.byClass('tn-status-acc')!
    view.update(snapshot())
    expect(acc.open).toBe(false)
    // 사용자가 요약 줄을 눌러 직접 펼침
    acc.byClass('tn-status-summary')!.click()
    acc.open = true
    view.update(snapshot())
    expect(acc.open).toBe(true) // 사용자가 연 상태 유지
  })

  it('5개 국어 — 요약 한 줄·상세 보기 라벨', () => {
    const exp: Record<string, { ok: string; details: string; fail: string }> = {
      ko: { ok: '안경 연결 정상', details: '상세 보기', fail: '연결에 문제가 있어요' },
      en: { ok: 'Glasses connected', details: 'Details', fail: 'Connection problem' },
      ja: { ok: 'グラス接続正常', details: '詳細を見る', fail: '接続に問題があります' },
      'zh-Hans': { ok: '眼镜连接正常', details: '查看详情', fail: '连接出现问题' },
      'zh-Hant': { ok: '眼鏡連線正常', details: '查看詳情', fail: '連線發生問題' },
    }
    for (const [lang, e] of Object.entries(exp)) {
      const r = new FakeEl('div')
      const view = mountPhoneDiag(r as any, { onRetry: () => {}, lang })
      view.update(snapshot())
      expect(r.byClass('tn-status-summary')!.textContent).toBe(`✓ ${e.ok} · ${e.details}`)
      view.update(snapshot({}, { startup: 'fail', startupResultCode: 0 }))
      expect(r.byClass('tn-status-summary')!.textContent).toBe(`✕ ${e.fail} · ${e.details}`)
      expect(r.byClass('tn-status-acc')!.open).toBe(true)
    }
  })
})

describe('v0.6.2 폰 UI — 최상단 헤더 · 3×2 언어 선택 바 · 섹션 순서', () => {
  let rootEl: FakeEl
  const origDocument = (globalThis as any).document
  beforeEach(() => {
    rootEl = new FakeEl('div')
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('언어 선택 바는 3열 × 2줄 격자(6버튼) — 繁體中文 하나만 다음 줄로 떨어지지 않는다', () => {
    const bar = cssRule('.tn-langbar')
    expect(bar).toMatch(/display\s*:\s*grid/)
    expect(bar).toMatch(/grid-template-columns\s*:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/)
    expect(cssRule('.tn-lang-btn')).toMatch(/min-height\s*:\s*44px/)
    const view = mountPhoneDiag(rootEl as any, { onRetry: () => {}, lang: 'ko', langPref: 'auto' })
    view.update(snapshot())
    const header = rootEl.byClass('tn-diag-head')!
    expect(header.children.map((c) => c.className)).toEqual(['tn-diag-title-row', 'tn-langbar', 'tn-lang-busy-note'])
    const btns = header.byClass('tn-langbar')!.allByClass('tn-lang-btn')
    expect(btns.map((b) => b.dataset.pref)).toEqual(['auto', 'en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect(btns.map((b) => b.textContent)).toEqual(['자동 (시스템 언어)', 'English', '한국어', '日本語', '简体中文', '繁體中文'])
  })

  it('섹션 순서 — 헤더 → 상태 요약 → 1 오프라인 지도 → 2 도보 경로 → 3 피드백 · 정보', async () => {
    const { settings: roadSettings } = memSettings()
    const routingSettings = new RoutingSettingsStore(createMemoryRoutingStorage())
    const manager = new RoutingManager({ settings: routingSettings })
    const store = new MemoryOfflineRoadPackStore()
    const view = mountPhoneDiag(rootEl as any, {
      onRetry: () => {},
      lang: 'ko',
      roadPacks: {
        loadCatalog: async () => tinyCatalog(),
        fetchFile: async () => new Uint8Array(1),
        store,
        settings: roadSettings,
        lang: 'ko',
      },
      routing: { settings: routingSettings, manager, lang: 'ko' },
    })
    view.update(snapshot())
    await sleep(10)
    const wrap = rootEl.children[0]
    expect(wrap.children.map((c) => c.className)).toEqual([
      'tn-diag-head', 'tn-status-acc', 'tn-keyhelp-banner', 'tn-packs-wrap', 'tn-routing-wrap', 'tn-feedback', // v0.7.1 F-14 — 키 설정 배너
    ])
    expect(rootEl.byClass('tn-packs-title')!.textContent).toBe('오프라인 지도')
    expect(rootEl.byClass('tn-routing-title')!.textContent).toBe('도보 경로 (선택 사항)')
    expect(rootEl.byClass('tn-feedback-title')!.textContent).toBe('피드백 · 정보')
  })
})

describe('v0.6.2 오프라인 지도 — 용량 게이지 · 카드 A/B', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('용량 게이지 바 — progressbar · `사용 중 0.0 / 50.0 MiB` · 채움 폭', async () => {
    const s = await setupRoadPacks()
    const c = s.container
    expect(OFFLINE_ROADS_MAX_BYTES).toBe(50 * 1024 * 1024)
    expect(c.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.0 / 50.0 MiB')
    const track = c.byClass('tn-gauge-track')!
    expect(track.getAttribute('role')).toBe('progressbar')
    expect(track.getAttribute('aria-valuemin')).toBe('0')
    expect(track.getAttribute('aria-valuemax')).toBe('50.0')
    expect(track.getAttribute('aria-valuenow')).toBe('0.0')
    expect(track.getAttribute('aria-label')).toBe('오프라인 저장 용량')
    expect(c.byClass('tn-gauge-fill')!.style.width).toBe('0%')
    expect(c.byClass('tn-gauge-pct')!.textContent).toBe('0%')
  })

  it('카드 A `내 주변 바로 저장` — 제목·태그·1줄 설명·큰 강조 버튼', async () => {
    const s = await setupRoadPacks()
    const c = s.container
    expect(c.byClass('tn-pin-title')!.textContent).toBe('내 주변 바로 저장')
    expect(c.byClass('tn-pin-tag')!.textContent).toBe('전 세계 어디서나')
    expect(c.byClass('tn-pin-desc')!.textContent).toBe('지금 있는 곳 주변 도로를 기기에 저장해요')
    const btn = c.byClass('tn-pin-save')!
    expect(btn.textContent).toBe('현재 위치 주변 도로 저장')
    expect(btn.type).toBe('button')
    expect(c.byClass('tn-pin-geo')!.hidden).toBe(true)
    expect(c.byClass('tn-pin-list')!.hidden).toBe(true)
    // CSS: 큰 강조 버튼(min-height 52px · 기본 버튼 토큰)
    const rule = cssRule('.tn-pin-save')
    expect(rule).toMatch(/min-height\s*:\s*52px/)
    expect(rule).toMatch(/background-color\s*:\s*var\(--tn-btn-bg-primary\)/)
  })

  it('카드 B `여행지 도시 미리 저장 (15개 도시)` — 1줄 설명 · 자동 토글 · 접이식 도시 목록', async () => {
    // 카탈로그 로드 전에는 기본 15개 도시로 표시
    const pending = await setupRoadPacks({ catalog: 'pending' })
    expect(pending.container.byClass('tn-city-title')!.textContent).toBe('여행지 도시 미리 저장 (15개 도시)')
    expect(pending.container.byClass('tn-cities-summary')!.textContent).toBe('도시 목록 보기 (15개)')
    // 카탈로그가 오면 실제 도시 수
    const s = await setupRoadPacks()
    const c = s.container
    expect(c.byClass('tn-city-title')!.textContent).toBe('여행지 도시 미리 저장 (2개 도시)')
    expect(c.byClass('tn-city-desc')!.textContent).toBe('출발 전에 도시 통째로 한 번에 저장해 두세요')
    expect(c.byClass('tn-packs-toggle-text')!.textContent).toBe('자동 도로 정보 받기 (OFM 실시간)')
    expect(c.byClass('tn-packs-toggle')!.checked).toBe(true)
    const acc = c.byClass('tn-cities-acc')!
    expect(acc.tagName).toBe('DETAILS')
    expect(acc.open).toBe(false) // 저장된 도시 없음 → 접힘
    expect(acc.byClass('tn-cities-summary')!.textContent).toBe('도시 목록 보기 (2개)')
    expect(acc.allByClass('tn-packs-item')).toHaveLength(2)
    expect(cssRule('.tn-cities-summary')).toMatch(/min-height\s*:\s*44px/)
  })

  it('v0.6.3 UX-06 — 저장된 도시가 있어도 도시 목록은 자동으로 펼치지 않는다(사용자 접힘 존중)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const h = await store.beginReplacement('jp-tokyo', 1)
    await store.putReplacementBundle(h, 'jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', new Uint8Array(300 * 1024).fill(1))
    await store.commitReplacement(h, { id: 'jp-tokyo', version: '2026.12.27.4', bytes: 300 * 1024, files: ['jp-tokyo/bundles/b251_639.aaaa11112222.json.gz'], downloadedAt: 1 })
    const s = await setupRoadPacks({ store })
    const acc = s.container.byClass('tn-cities-acc')!
    expect(acc.open).toBe(false)
    // 사용자가 열어 둔 상태는 refresh 뒤에도 유지된다
    acc.open = true
    s.view.refresh()
    await sleep(5)
    expect(acc.open).toBe(true)
  })
})

describe('v0.6.2 내 주변 바로 저장 — 저장·오프라인 핀 목록·삭제·오류 안내', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('성공 — 게이지 갱신 · 핀 목록(현재 위치 주변 · 저장 시각 · 타일 9개 · MB) · 삭제', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({ store, now: () => 1_700_000_000_000 })
    s.container.byClass('tn-pin-save')!.click()
    await sleep(20)
    const status = s.container.byClass('tn-pin-status')!
    expect(status.textContent).toBe('주변 도로 타일 9개를 저장했어요. 오프라인에서도 약도가 보여요.')
    expect(status.dataset.kind).toBe('ok')
    // 저장소에 local-pin:* 메타
    const pinId = localPinId(TOKYO.lat, TOKYO.lon)
    const meta = await store.getMeta(pinId)
    expect(isLocalPinMeta(meta)).toBe(true)
    expect(meta?.bytes).toBe(9 * 128 * 1024)
    // 핀 목록 항목
    const items = s.container.allByClass('tn-pin-item')
    expect(items).toHaveLength(1)
    expect(items[0].dataset.pin).toBe(pinId)
    expect(items[0].byClass('tn-pin-name')!.textContent).toBe('현재 위치 주변')
    expect(items[0].byClass('tn-pin-coords')!.textContent).toBe('35.681, 139.767')
    const metaText = items[0].byClass('tn-pin-meta')!.textContent
    expect(metaText).toContain(formatPinTime(1_700_000_000_000, 'ko'))
    expect(metaText).toContain('타일 9개')
    expect(metaText).toContain('1.1 MiB')
    expect(items[0].byClass('tn-pin-delete')!.textContent).toBe('삭제')
    expect(s.container.byClass('tn-pin-list')!.hidden).toBe(false)
    // 게이지: 9 × 128 KiB = 1.125 MiB → 1.1 / 50.0 MiB (2.3%)
    expect(s.container.byClass('tn-packs-usage')!.textContent).toBe('사용 중 1.1 / 50.0 MiB')
    expect(s.container.byClass('tn-gauge-fill')!.style.width).toBe('2.3%')
    expect(s.container.byClass('tn-gauge-track')!.getAttribute('aria-valuenow')).toBe('1.1')
    // 해외(도쿄) → 한국 안내 숨김
    expect(s.container.byClass('tn-pin-geo')!.hidden).toBe(true)

    // 삭제 — v0.6.3: 첫 탭은 확인을 묻고, 확인 버튼을 눌렀을 때만 지운다
    s.container.byClass('tn-pin-delete')!.click()
    await sleep(5)
    expect(s.container.byClass('tn-pin-confirm-text')!.textContent).toBe('이 주변 지역을 삭제할까요?')
    expect(s.container.byClass('tn-pin-cancel')!.textContent).toBe('취소')
    expect(await store.getMeta(pinId)).not.toBeNull() // 확인 전에는 지워지지 않는다
    // 취소 → 그대로
    s.container.byClass('tn-pin-cancel')!.click()
    await sleep(5)
    expect(s.container.byClass('tn-pin-confirm')).toBeNull()
    expect(await store.getMeta(pinId)).not.toBeNull()
    // 다시 삭제 → 확인 → 지운다
    s.container.byClass('tn-pin-delete')!.click()
    await sleep(5)
    s.container.byClass('tn-pin-delete-confirm')!.click()
    await sleep(15)
    expect(await store.getMeta(pinId)).toBeNull()
    expect(s.container.allByClass('tn-pin-item')).toHaveLength(0)
    expect(s.container.byClass('tn-pin-list')!.hidden).toBe(true)
    expect(s.container.byClass('tn-pin-status')!.textContent).toBe('저장한 주변 지역을 삭제했어요.')
    expect(s.container.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.0 / 50.0 MiB')
    expect(s.container.byClass('tn-gauge-fill')!.style.width).toBe('0%')
  })

  it('진행률 — 저장 중에는 버튼 비활성 · `타일 n / 9 저장 중…`', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      savePin: async (lat, lon, o) => {
        o?.onProgress?.({ done: 3, total: 9, ok: 3 })
        await gate
        return makeFakeSavePin(store)(lat, lon, o)
      },
    })
    const btn = s.container.byClass('tn-pin-save')!
    btn.click()
    await sleep(5)
    expect(btn.disabled).toBe(true)
    expect(btn.textContent).toBe('저장하는 중…')
    expect(s.container.byClass('tn-pin-status')!.textContent).toBe('타일 3 / 9 저장 중…')
    release()
    await sleep(20)
    expect(btn.disabled).toBe(false)
    expect(btn.textContent).toBe('현재 위치 주변 도로 저장')
    expect(s.container.byClass('tn-pin-status')!.dataset.kind).toBe('ok')
  })

  it('위치를 확인할 수 없으면 안내만 — 저장 호출 0회', async () => {
    let called = 0
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      getLocation: async () => null,
      savePin: async (lat, lon, o) => {
        called += 1
        return makeFakeSavePin(store)(lat, lon, o)
      },
    })
    s.container.byClass('tn-pin-save')!.click()
    await sleep(10)
    expect(called).toBe(0)
    const st = s.container.byClass('tn-pin-status')!
    expect(st.textContent).toBe(ROAD_PACKS_TEXT.ko.pinNoLocation)
    expect(st.dataset.kind).toBe('error')
    expect(await store.listMeta()).toHaveLength(0)
    expect(s.container.byClass('tn-pin-save')!.disabled).toBe(false)
  })

  it('위치 정확도 불량(±500m) → 저장하지 않고 안내', async () => {
    let called = 0
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      getLocation: async () => ({ lat: TOKYO.lat, lon: TOKYO.lon, accuracy: 500 }),
      savePin: async (lat, lon, o) => {
        called += 1
        return makeFakeSavePin(store)(lat, lon, o)
      },
    })
    s.container.byClass('tn-pin-save')!.click()
    await sleep(10)
    expect(called).toBe(0)
    const st = s.container.byClass('tn-pin-status')!
    expect(st.textContent).toBe('위치 정확도가 낮아요(±500m). 잠시 후 다시 시도해 주세요.')
    expect(st.dataset.kind).toBe('error')
    expect(await store.listMeta()).toHaveLength(0)
  })

  it('한국 위치면 `한국은 기본 도로 팩에 포함돼 있어요` 안내를 보여 주고 저장도 된다', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      getLocation: async () => ({ lat: SEOUL.lat, lon: SEOUL.lon, accuracy: 15 }),
    })
    const geo = s.container.byClass('tn-pin-geo')!
    expect(geo.hidden).toBe(true)
    s.container.byClass('tn-pin-save')!.click()
    await sleep(20)
    expect(geo.hidden).toBe(false)
    expect(geo.textContent).toBe(ROAD_PACKS_TEXT.ko.pinKoreaNote)
    expect(geo.textContent).toContain('한국은 기본 도로 팩에 포함돼 있어요')
    expect(s.container.byClass('tn-pin-status')!.dataset.kind).toBe('ok')
    expect(await store.getMeta(localPinId(SEOUL.lat, SEOUL.lon))).not.toBeNull()
  })

  it('용량 초과(QuotaExceededError) → `저장 공간이 부족해요` 안내 · 부분 저장 정리', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      savePin: async () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      },
    })
    s.container.byClass('tn-pin-save')!.click()
    await sleep(10)
    const st = s.container.byClass('tn-pin-status')!
    expect(st.textContent).toBe(ROAD_PACKS_TEXT.ko.noSpace)
    expect(st.dataset.kind).toBe('error')
    expect(await store.listMeta()).toHaveLength(0)
    expect(s.container.byClass('tn-pin-save')!.disabled).toBe(false)
  })

  it('저장 실패(네트워크) → 다시 시도 안내', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const s = await setupRoadPacks({
      store,
      savePin: async () => {
        throw new Error('local pin: no tiles fetched')
      },
    })
    s.container.byClass('tn-pin-save')!.click()
    await sleep(10)
    const st = s.container.byClass('tn-pin-status')!
    expect(st.textContent).toBe(ROAD_PACKS_TEXT.ko.pinFailed)
    expect(st.dataset.kind).toBe('error')
  })

  it('5개 국어 — 카드 A/B 문구가 그 언어로 표시된다', async () => {
    const exp: Record<string, { title: string; pinSave: string; pinTitle: string; citiesPrefix: string }> = {
      ko: { title: '오프라인 지도', pinSave: '현재 위치 주변 도로 저장', pinTitle: '내 주변 바로 저장', citiesPrefix: '여행지 도시 미리 저장' },
      en: { title: 'Offline map', pinSave: 'Save roads around my location', pinTitle: 'Save around me now', citiesPrefix: 'Save travel cities ahead' },
      ja: { title: 'オフライン地図', pinSave: '現在地の周辺の道路を保存', pinTitle: '現在地の周辺を保存', citiesPrefix: '旅行先の都市を先に保存' },
      'zh-Hans': { title: '离线地图', pinSave: '保存当前位置周边道路', pinTitle: '保存当前位置周边', citiesPrefix: '提前下载旅行城市' },
      'zh-Hant': { title: '離線地圖', pinSave: '儲存目前位置周邊道路', pinTitle: '儲存目前位置周邊', citiesPrefix: '提前下載旅行城市' },
    }
    for (const [lang, e] of Object.entries(exp)) {
      const s = await setupRoadPacks({ lang })
      const T = ROAD_PACKS_TEXT[lang as keyof typeof ROAD_PACKS_TEXT]
      expect(s.container.byClass('tn-packs-title')!.textContent).toBe(e.title)
      expect(s.container.byClass('tn-pin-title')!.textContent).toBe(e.pinTitle)
      expect(s.container.byClass('tn-pin-save')!.textContent).toBe(e.pinSave)
      expect(s.container.byClass('tn-city-title')!.textContent).toContain(e.citiesPrefix)
      expect(s.container.byClass('tn-pin-desc')!.textContent).toBe(T.pinDesc)
      expect(s.container.byClass('tn-city-desc')!.textContent).toBe(T.citiesDesc)
      expect(s.container.byClass('tn-gauge-track')!.getAttribute('aria-label')).toBe(T.gaugeAria)
      expect(s.container.byClass('tn-packs-attr')!.textContent).toBe('© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles')
    }
  })
})

describe('v0.6.2 도보 경로 — 2단 전환 · 초록 배지 상단', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  async function setupRouting() {
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date('2026-12-27T23:00:00+09:00') })
    await store.load()
    const manager = new RoutingManager({ settings: store })
    const container = new FakeEl('div')
    const view = mountPhoneRoutingSettings(container as unknown as HTMLElement, { settings: store, manager, lang: 'ko' })
    return { container, view, store }
  }

  it('기본은 `기본 직선 안내` 모드(키 패널 접힘) · 키 없으면 초록 배지 없음(중립) · 제목 바로 아래 상단 배치', async () => {
    const s = await setupRouting()
    const c = s.container
    expect(c.byClass('tn-routing-title')!.textContent).toBe('도보 경로 (선택 사항)')
    const rootR = c.byClass('tn-routing')!
    expect(rootR.children.map((x) => x.className)).toEqual([
      'tn-routing-title', 'tn-routing-summary-badge', 'tn-routing-lead', 'tn-routing-note tn-routing-network-note', 'tn-routing-mode', 'tn-routing-keypanel', // v0.7.1 F-08 고지 정합
    ])
    expect(c.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('empty')
    expect(c.byClass('tn-routing-mode-basic')!.checked).toBe(true)
    expect(c.byClass('tn-routing-mode-key')!.checked).toBe(false)
    expect(c.byClass('tn-routing-keypanel')!.hidden).toBe(true)
    expect(c.byClass('tn-routing-mode')!.getAttribute('role')).toBe('radiogroup')
    expect(c.byClass('tn-routing-mode-text')!.textContent).toBe('기본 직선 안내 (무료 · 키 불필요)')
  })

  it('`본인 키로 실제 도보 경로` 를 고르면 키 입력 패널이 펼쳐지고, 저장하면 초록 배지가 상단에 뜬다', async () => {
    const s = await setupRouting()
    const keyRadio = s.container.byClass('tn-routing-mode-key')!
    keyRadio.checked = true
    keyRadio.fire('change')
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    expect(keyRadio.checked).toBe(true)

    // 키 저장
    s.container.byClass('tn-routing-key')!.value = 'eySUPERKEY1234567890'
    s.container.byClass('tn-routing-consent-box')!.checked = true
    s.container.byClass('tn-routing-save')!.click()
    await sleep(10)
    const badge = s.container.byClass('tn-routing-summary-badge')!
    expect(badge.dataset.kind).toBe('saved')
    expect(badge.textContent).toBe('✓ ORS 키 저장됨 (ey...****)')
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(false)
    // 패널이 있으면 요약 배지가 lead 보다 위(상단)
    const rootR = s.container.byClass('tn-routing')!
    const names = rootR.children.map((x) => x.className)
    expect(names.indexOf('tn-routing-summary-badge')).toBeLessThan(names.indexOf('tn-routing-lead'))
    expect(names.indexOf('tn-routing-lead')).toBeLessThan(names.indexOf('tn-routing-mode'))

    // 기본 직선 모드로 되돌리면 패널이 접히고 배지(키 저장 상태)는 그대로 보인다
    const basicRadio = s.container.byClass('tn-routing-mode-basic')!
    basicRadio.checked = true
    basicRadio.fire('change')
    expect(s.container.byClass('tn-routing-keypanel')!.hidden).toBe(true)
    expect(s.container.byClass('tn-routing-summary-badge')!.dataset.kind).toBe('saved')
  })
})

describe('v0.6.2 피드백 · 정보 — Google Form · GitHub Issues · 개인정보처리방침 · 출처', () => {
  let rootEl: FakeEl
  const origDocument = (globalThis as any).document
  beforeEach(() => {
    rootEl = new FakeEl('div')
    ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('하단 `피드백 · 정보` — 링크 4개(href) · 새 창 noopener · 44px', () => {
    const view = mountPhoneDiag(rootEl as any, { onRetry: () => {}, lang: 'ko' })
    view.update(snapshot())
    const sec = rootEl.byClass('tn-feedback')!
    expect(sec.byClass('tn-feedback-title')!.textContent).toBe('피드백 · 정보')
    const main = sec.allByClass('tn-feedback-link')
    expect(main.map((a) => a.textContent)).toEqual(['피드백 보내기', 'GitHub Issues'])
    expect(main[0].getAttribute('href')).toBe(FEEDBACK_FORM_URL)
    expect(main[1].getAttribute('href')).toBe(FEEDBACK_ISSUES_URL)
    for (const a of main) {
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toContain('noopener')
    }
    const info = sec.allByClass('tn-feedback-info-link')
    expect(info.map((a) => a.textContent)).toEqual(['개인정보처리방침', '출처 · 라이선스'])
    expect(info[0].getAttribute('href')).toBe(PRIVACY_POLICY_URL)
    expect(info[1].getAttribute('href')).toBe(ATTRIBUTION_URL)
    expect(PRIVACY_POLICY_URL).toBe('https://cheumbu.github.io/toilet-nav/privacy.html')
    expect(ATTRIBUTION_URL).toBe('https://cheumbu.github.io/toilet-nav/attribution.html')
    expect(cssRule('.tn-feedback-info-link')).toMatch(/min-height\s*:\s*44px/)
    expect(cssRule('.tn-feedback-info-link')).toMatch(/color\s*:\s*var\(--tn-accent\)/)
  })

  it('5개 국어 — 피드백 · 정보 제목 · 개인정보처리방침 · 출처 링크 라벨', () => {
    const exp: Record<string, { title: string; privacy: string; attribution: string }> = {
      ko: { title: '피드백 · 정보', privacy: '개인정보처리방침', attribution: '출처 · 라이선스' },
      en: { title: 'Feedback & info', privacy: 'Privacy policy', attribution: 'Attribution & licenses' },
      ja: { title: 'フィードバック・情報', privacy: 'プライバシーポリシー', attribution: '出典・ライセンス' },
      'zh-Hans': { title: '反馈 · 信息', privacy: '隐私政策', attribution: '来源与许可' },
      'zh-Hant': { title: '意見回饋 · 資訊', privacy: '隱私權政策', attribution: '來源與授權' },
    }
    for (const [lang, e] of Object.entries(exp)) {
      const r = new FakeEl('div')
      const view = mountPhoneDiag(r as any, { onRetry: () => {}, lang })
      view.update(snapshot())
      const sec = r.byClass('tn-feedback')!
      expect(sec.byClass('tn-feedback-title')!.textContent).toBe(e.title)
      expect(sec.allByClass('tn-feedback-info-link').map((a) => a.textContent)).toEqual([e.privacy, e.attribution])
      const T = diagText(lang)
      expect(T.statusDetails.length).toBeGreaterThan(0)
      expect(T.statusSummaryOk.length).toBeGreaterThan(0)
    }
  })
})
