/**
 * v0.5.2 — 휴대폰 WebView `[오프라인 도로 팩]` 설정 화면 테스트 (가짜 DOM).
 *  - 자동 도로 정보 받기(OFM 실시간) 토글 · 저장 용량 `사용량 / 50.0 MB` · best-effort 안내
 *  - 지역 목록(국기·도시명·예상 용량·저장됨 배지·진행률 `% / MB`·다운로드/다시 받기/삭제)
 *  - 저장 공간 부족 · 다운로드 실패 · 삭제 · ko/en/ja 문구 · 하단 attribution
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFLINE_ROADS_MAX_BYTES } from '../src/config.ts'
import { RoadSettingsStore, type RoadSettingsStorageLike } from '../src/core/roads-settings.ts'
import { MemoryOfflineRoadPackStore, type RoadsRegionsManifest } from '../src/data/roads-regions.ts'
import { ROAD_PACKS_TEXT, mountPhoneRoadPacks } from '../src/phone-road-packs.ts'

class FakeEl {
  tagName: string
  id = ''
  className = ''
  private _text = ''
  children: FakeEl[] = []
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  style: Record<string, string> = {}
  hidden = false
  type = ''
  name = ''
  value = ''
  checked = false
  disabled = false
  placeholder = ''
  listeners: Record<string, Array<() => void>> = {}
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
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.appendChild(n)
  }
  appendChild(c: FakeEl): FakeEl {
    c.parent = this
    this.children.push(c)
    return c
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
  addEventListener(type: string, cb: () => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  click(): void {
    for (const cb of this.listeners.click ?? []) cb()
  }
  fire(type: string): void {
    for (const cb of this.listeners[type] ?? []) cb()
  }
  byClass(cls: string): FakeEl | null {
    const out = this.allByClass(cls)
    return out[0] ?? null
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
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this
    for (const c of this.children) {
      const hit = c.find(pred)
      if (hit) return hit
    }
    return null
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function tinyCatalog(): RoadsRegionsManifest {
  return {
    dataset: 'toilet-nav-roads-regions', layer: 'roads', version: '2026.12.27.4', license: 'ODbL-1.0',
    tile_deg: 0.05, bundle_deg: 0.5,
    regions: [
      {
        id: 'jp-tokyo', cc: 'jp', flag: '🇯🇵', name: { ko: '도쿄', en: 'Tokyo', ja: '東京' },
        center: [35.6812, 139.7671], bb: [35.5, 139.5, 35.9, 140.0], bytes: 300 * 1024, bundles: 2, tiles: 2, lines: 2, points: 4,
        files: [
          { b: 'b251_639', f: 'jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', bytes: 100 * 1024, sha256: 'x', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] },
          { b: 'b251_640', f: 'jp-tokyo/bundles/b251_640.bbbb33334444.json.gz', bytes: 200 * 1024, sha256: 'y', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] },
        ],
      },
      {
        id: 'fr-paris', cc: 'fr', flag: '🇫🇷', name: { ko: '파리', en: 'Paris', ja: 'パリ' },
        center: [48.8566, 2.3522], bb: [48.7, 2.2, 49.0, 2.5], bytes: 1024 * 1024, bundles: 1, tiles: 1, lines: 1, points: 2,
        files: [
          { b: 'b277_364', f: 'fr-paris/bundles/b277_364.cccc55556666.json.gz', bytes: 1024 * 1024, sha256: 'z', tiles: 1, lines: 1, points: 2, bb: [48.7, 2.2, 49.0, 2.5] },
        ],
      },
    ],
  }
}

function makeStorage(): RoadSettingsStorageLike & { dump(): Record<string, string>; fail?: boolean } {
  const map = new Map<string, string>()
  const s: RoadSettingsStorageLike & { dump(): Record<string, string>; fail?: boolean } = {
    async setLocalStorage(k: string, v: string) {
      if (s.fail) return false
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
  return s
}

async function setup(opts: { lang?: string; store?: MemoryOfflineRoadPackStore; fetchFile?: (f: string) => Promise<Uint8Array>; storage?: RoadSettingsStorageLike; catalog?: RoadsRegionsManifest | null } = {}) {
  const storage = opts.storage ?? makeStorage()
  const settings = new RoadSettingsStore(storage)
  await settings.load()
  const store = opts.store ?? new MemoryOfflineRoadPackStore()
  const files: string[] = []
  const fetchFile = async (f: string): Promise<Uint8Array> => {
    files.push(f)
    if (opts.fetchFile) return opts.fetchFile(f)
    const region = tinyCatalog().regions.find((r) => r.files.some((x) => x.f === f))
    const size = region?.files.find((x) => x.f === f)?.bytes ?? 10
    return new Uint8Array(size).fill(7)
  }
  const container = new FakeEl('div')
  const view = mountPhoneRoadPacks(container as unknown as HTMLElement, {
    lang: opts.lang ?? 'ko',
    loadCatalog: async () => (opts.catalog === undefined ? tinyCatalog() : opts.catalog),
    fetchFile,
    store,
    settings,
    now: () => 1234567890,
  })
  await sleep(10)
  return { container, view, store, settings, storage, files }
}

describe('v0.5.2 오프라인 도로 팩 설정 화면 (휴대폰 WebView)', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('섹션 구조 — 제목 · 자동 받기 토글(기본 ON) · 사용량 / 50.0 MiB · best-effort 안내 · attribution', async () => {
    const s = await setup()
    const root = s.container
    expect(root.byClass('tn-packs-title')!.textContent).toBe('오프라인 지도')
    const toggle = root.byClass('tn-packs-toggle')!
    expect(toggle.type).toBe('checkbox')
    expect(toggle.checked).toBe(true) // 기본 ON
    expect(root.byClass('tn-packs-toggle-text')!.textContent).toBe('자동 도로 정보 받기 (OFM 실시간)')
    expect(root.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.0 / 50.0 MiB')
    expect(root.textContent).toContain('기기 저장공간 정리 시 삭제될 수 있으며 다시 받을 수 있습니다.')
    expect(root.byClass('tn-packs-attr')!.textContent).toBe('© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles')
    expect(OFFLINE_ROADS_MAX_BYTES).toBe(50 * 1024 * 1024)
  })

  it('지역 목록 — 국기·도시명·예상 용량·저장됨 배지(처음엔 숨김)·다운로드 버튼', async () => {
    const s = await setup()
    const items = s.container.allByClass('tn-packs-item')
    expect(items).toHaveLength(2)
    const tokyo = items[0]
    expect(tokyo.dataset.region).toBe('jp-tokyo')
    expect(tokyo.dataset.stored).toBe('false')
    expect(tokyo.byClass('tn-packs-flag')!.textContent).toBe('🇯🇵')
    expect(tokyo.byClass('tn-packs-city')!.textContent).toBe('도쿄')
    expect(tokyo.byClass('tn-packs-size')!.textContent).toBe('0.3 MiB')
    expect(tokyo.byClass('tn-packs-badge')!.textContent).toBe('저장됨')
    expect(tokyo.byClass('tn-packs-badge')!.hidden).toBe(true)
    expect(tokyo.byClass('tn-packs-download')!.textContent).toBe('저장')
    expect(tokyo.byClass('tn-packs-download')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-redownload')!.textContent).toBe('다시 저장')
    expect(tokyo.byClass('tn-packs-redownload')!.hidden).toBe(true)
    expect(tokyo.byClass('tn-packs-delete')!.textContent).toBe('삭제')
    expect(tokyo.byClass('tn-packs-delete')!.hidden).toBe(true)
  })

  it('다운로드 → 진행률 `% · MB / MB` → 저장됨 배지·다시 받기·삭제 버튼·사용량 갱신', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    let calls = 0
    const s = await setup({
      fetchFile: async (f) => {
        calls++
        if (calls === 2) await gate
        const size = tinyCatalog().regions[0].files.find((x) => x.f === f)!.bytes
        return new Uint8Array(size).fill(1)
      },
    })
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(5)
    // 첫 번들(100B / 300B = 33%) 받는 중 진행률
    expect(tokyo.byClass('tn-packs-progress')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-progress')!.textContent).toMatch(/^33% · 0\.1 \/ 0\.3 MiB$/)
    expect(tokyo.dataset.busy).toBe('true')
    expect(tokyo.byClass('tn-packs-download')!.disabled).toBe(true)
    release()
    await sleep(10)
    expect(tokyo.dataset.stored).toBe('true')
    expect(tokyo.byClass('tn-packs-badge')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-download')!.hidden).toBe(true)
    expect(tokyo.byClass('tn-packs-redownload')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-delete')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-progress')!.hidden).toBe(true)
    expect(s.container.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.3 / 50.0 MiB')
    expect(s.container.byClass('tn-packs-status')!.textContent).toBe('도쿄 팩을 저장했어요.')
    // 저장소에 메타 + 번들 2개
    const meta = await s.store.getMeta('jp-tokyo')
    expect(meta?.version).toBe('2026.12.27.4')
    expect(meta?.bytes).toBe(300 * 1024)
    expect(meta?.files).toHaveLength(2)
    expect(await s.store.bytesUsed()).toBe(300 * 1024)
    expect(s.files).toEqual(['jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', 'jp-tokyo/bundles/b251_640.bbbb33334444.json.gz'])
  })

  it('삭제 → 저장됨 해제·용량 0.0·다운로드 버튼 복귀', async () => {
    const s = await setup()
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(15)
    expect(tokyo.dataset.stored).toBe('true')
    tokyo.byClass('tn-packs-delete')!.click()
    await sleep(10)
    expect(tokyo.dataset.stored).toBe('false')
    expect(tokyo.byClass('tn-packs-badge')!.hidden).toBe(true)
    expect(tokyo.byClass('tn-packs-download')!.hidden).toBe(false)
    expect(tokyo.byClass('tn-packs-redownload')!.hidden).toBe(true)
    expect(tokyo.byClass('tn-packs-delete')!.hidden).toBe(true)
    expect(s.container.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.0 / 50.0 MiB')
    expect(s.container.byClass('tn-packs-status')!.textContent).toBe('도쿄 팩을 삭제했어요.')
    expect(await s.store.getMeta('jp-tokyo')).toBeNull()
    expect(await s.store.bytesUsed()).toBe(0)
  })

  it('다시 받기 — 저장된 팩을 새로 받아 교체한다', async () => {
    const s = await setup()
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(15)
    const before = s.files.length
    tokyo.byClass('tn-packs-redownload')!.click()
    await sleep(15)
    expect(s.files.length).toBe(before + 2)
    expect(tokyo.dataset.stored).toBe('true')
    expect(await s.store.bytesUsed()).toBe(300 * 1024)
  })

  it('토글 OFF → 설정 저장(host storage) · 저장된 오프라인 팩만 사용', async () => {
    const storage = makeStorage()
    const s = await setup({ storage })
    const toggle = s.container.byClass('tn-packs-toggle')!
    toggle.checked = false
    toggle.fire('change')
    await sleep(5)
    expect(s.settings.autoLive).toBe(false)
    expect(storage.dump()['tn.roads.v1.autoLive']).toBe('0')
    // 다시 켜기
    toggle.checked = true
    toggle.fire('change')
    await sleep(5)
    expect(s.settings.autoLive).toBe(true)
    expect(storage.dump()['tn.roads.v1.autoLive']).toBe('1')
  })

  it('저장 공간 부족 — 50 MiB 상한을 넘는 팩은 받기 전에 거절한다', async () => {
    const store = new MemoryOfflineRoadPackStore(1000)
    const s = await setup({ store })
    const paris = s.container.allByClass('tn-packs-item')[1] // 1.0 MB > 1000 B
    paris.byClass('tn-packs-download')!.click()
    await sleep(10)
    expect(paris.dataset.stored).toBe('false')
    expect(s.container.byClass('tn-packs-status')!.textContent).toContain('저장 공간이 부족해요')
    expect(await store.bytesUsed()).toBe(0)
    expect(s.files).toEqual([])
  })

  it('다운로드 실패 → 받기 실패 안내 · 부분 저장 정리', async () => {
    let n = 0
    const s = await setup({
      fetchFile: async () => {
        n++
        if (n === 2) throw new Error('network down')
        return new Uint8Array(100 * 1024)
      },
    })
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(15)
    expect(tokyo.dataset.stored).toBe('false')
    expect(tokyo.byClass('tn-packs-progress')!.textContent).toBe('저장 실패 · 다시 시도')
    expect(await s.store.getMeta('jp-tokyo')).toBeNull()
    expect(await s.store.bytesUsed()).toBe(0)
  })

  it('카탈로그 실패 → 연결 안내(목록 비어 있음)', async () => {
    const s = await setup({ catalog: null })
    expect(s.container.allByClass('tn-packs-item')).toHaveLength(0)
    expect(s.container.byClass('tn-packs-status')!.textContent).toBe('지역 목록을 불러오지 못했어요. 연결을 확인해 주세요.')
  })

  it('ko/en/ja/zh-Hans/zh-Hant 문구 — 제목·버튼·배지·attribution', async () => {
    for (const lang of ['en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      const s = await setup({ lang })
      const T = ROAD_PACKS_TEXT[lang]
      expect(s.container.byClass('tn-packs-title')!.textContent).toBe(T.title)
      const tokyo = s.container.allByClass('tn-packs-item')[0]
      expect(tokyo.byClass('tn-packs-download')!.textContent).toBe(T.download)
      expect(tokyo.byClass('tn-packs-redownload')!.textContent).toBe(T.redownload)
      expect(tokyo.byClass('tn-packs-delete')!.textContent).toBe(T.delete)
      expect(tokyo.byClass('tn-packs-badge')!.textContent).toBe(T.saved)
      expect(tokyo.byClass('tn-packs-city')!.textContent).toBe(lang === 'en' ? 'Tokyo' : lang === 'zh-Hans' ? '东京' : '東京')
      expect(s.container.byClass('tn-packs-attr')!.textContent).toBe('© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles')
      expect(T.gauge).toContain('{used} / {cap} MiB')
      expect(T.progress).toContain('{pct}%')
      expect(T.progress).toContain('{mb} / {total} MiB')
    }
  })
})

describe('v0.6.0 오프라인 도로 팩 접근성 — 진행률 aria-live · 국기 aria-hidden + 국가명 병기', () => {
  let origDocument: any
  beforeEach(() => {
    origDocument = (globalThis as any).document
    ;(globalThis as any).document = {
      createElement: (tag: string) => new FakeEl(tag),
      body: new FakeEl('body'),
    }
  })
  afterEach(() => {
    ;(globalThis as any).document = origDocument
  })

  it('다운로드 진행률 요소에 role="status" · aria-live="polite" 가 있다', async () => {
    const s = await setup()
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    const progress = tokyo.byClass('tn-packs-progress')!
    expect(progress.getAttribute('role')).toBe('status')
    expect(progress.getAttribute('aria-live')).toBe('polite')
    // 진행 중에도 그대로 유지(텍스트만 바뀜)
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(15)
    expect(tokyo.dataset.stored).toBe('true')
    expect(tokyo.byClass('tn-packs-progress')!.getAttribute('role')).toBe('status')
  })

  it('국기 이모지는 aria-hidden="true" 이고 화면 낭독기용 국가명을 도시명 옆에 병기한다(ko/en/ja/zh-Hans/zh-Hant)', async () => {
    const expected: Record<string, string> = { ko: '일본', en: 'Japan', ja: '日本', 'zh-Hans': '日本', 'zh-Hant': '日本' }
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      const s = await setup({ lang })
      const tokyo = s.container.allByClass('tn-packs-item')[0]
      const flag = tokyo.byClass('tn-packs-flag')!
      expect(flag.textContent).toBe('🇯🇵')
      expect(flag.getAttribute('aria-hidden')).toBe('true')
      const country = tokyo.byClass('tn-packs-country')!
      expect(country.textContent).toBe(expected[lang])
      expect(country.className.split(/\s+/)).toContain('tn-sr-only')
      expect(tokyo.byClass('tn-packs-country')!.textContent).not.toBe(tokyo.byClass('tn-packs-city')!.textContent)
    }
  })

  it('QuotaExceededError 는 일반 실패와 구분해 `저장 공간이 부족해요` 안내를 보여 준다', async () => {
    class QuotaStore extends MemoryOfflineRoadPackStore {
      private n = 0
      async putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
        this.n += 1
        if (this.n === 2) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        return super.putBundle(id, file, bytes)
      }
    }
    const store = new QuotaStore()
    const s = await setup({ store })
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(20)
    expect(tokyo.dataset.stored).toBe('false')
    expect(tokyo.byClass('tn-packs-progress')!.textContent).toBe(ROAD_PACKS_TEXT.ko.noSpace)
    expect(s.container.byClass('tn-packs-status')!.textContent).toBe(ROAD_PACKS_TEXT.ko.noSpace)
    expect(tokyo.byClass('tn-packs-progress')!.textContent).not.toBe(ROAD_PACKS_TEXT.ko.failed)
    // 부분 저장 정리(abortPack)
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.getMeta('jp-tokyo')).toBeNull()
  })

  it('저장 상한(OfflineStorageFullError) 던져도 같은 `저장 공간이 부족해요` 안내', async () => {
    const store = new MemoryOfflineRoadPackStore(150 * 1024) // 도쿄(300KB) 도중 한도 초과
    const s = await setup({ store })
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(20)
    expect(tokyo.dataset.stored).toBe('false')
    expect(s.container.byClass('tn-packs-status')!.textContent).toBe(ROAD_PACKS_TEXT.ko.noSpace)
    expect(await store.bytesUsed()).toBe(0)
  })

  it('다운로드 중 destroy(중단) → 부분 저장 번들·staging 을 정리한다', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => { release = r })
    let calls = 0
    const s = await setup({
      fetchFile: async (f) => {
        calls++
        if (calls === 2) await gate
        const size = tinyCatalog().regions[0].files.find((x) => x.f === f)!.bytes
        return new Uint8Array(size).fill(3)
      },
    })
    const tokyo = s.container.allByClass('tn-packs-item')[0]
    tokyo.byClass('tn-packs-download')!.click()
    await sleep(5)
    expect(await s.store.bytesUsed()).toBe(100 * 1024) // 첫 번들만 저장(staging)
    s.view.destroy()
    release()
    await sleep(15)
    expect(await s.store.bytesUsed()).toBe(0)
    expect(await s.store.getMeta('jp-tokyo')).toBeNull()
  })

  it('첫 렌더 시 고아 번들 정리(cleanupOrphans)를 호출한다', async () => {
    const store = new MemoryOfflineRoadPackStore()
    // 크래시 잔여: staging 없이 메타도 없는 번들
    await store.putBundle('us-newyork', 'old.json.gz', new Uint8Array(1234))
    expect(await store.bytesUsed()).toBe(1234)
    const s = await setup({ store })
    await sleep(10)
    expect(await store.bytesUsed()).toBe(0)
    expect(s.container.byClass('tn-packs-usage')!.textContent).toBe('사용 중 0.0 / 50.0 MiB')
  })
})
