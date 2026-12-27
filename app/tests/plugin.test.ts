import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { arrivalState, formatDistance, haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  ToiletGlassesPlugin, resolveListEventIndex, toSdkPage, type GlassesBridgeLike, type PluginEventResult,
} from '../src/glasses/plugin.ts'
import { utf8ByteLength } from '../src/glasses/text-guard.ts'

const NOW = new Date('2026-12-27T07:00:00+09:00') // 일요일 아침 KST

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

// 부산역(35.1152, 129.0422) 기준
const F1 = fac({ id: 'osm:n1', lat: 35.1152, lon: 129.0433, name: '부산역 화장실' }) // 약 100m 동쪽
const F2 = fac({ id: 'pub:seoul-ssm:r2', lat: 35.11745, lon: 129.0422, name: '초량 화장실', opening_hours: null, fee: null, wheelchair: null, layer: 'public-seoul', sourceBadge: 'seoul-detail' }) // 약 250m 북쪽
const F3 = fac({ id: 'osm:n3', lat: 35.1152, lon: 129.0400, name: '서면 화장실', opening_hours: 'Mo-Fr 09:00-18:00', fee: 'no', wheelchair: null }) // 약 200m 서쪽

const loaded = (list: DisplayFacility[], region: string | null = 'kr') => async () => ({ facilities: list, region })

function fakeBridge(initialLocation: any = null) {
  const calls: { create: any[]; rebuild: any[]; upgrade: any[]; image: any[]; shutdown: number[] } = {
    create: [], rebuild: [], upgrade: [], image: [], shutdown: [],
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      return 0
    },
    async rebuildPageContainer(c: unknown) {
      calls.rebuild.push(c)
      return true
    },
    async textContainerUpgrade(c: unknown) {
      calls.upgrade.push(c)
      return true
    },
    async updateImageRawData(d: unknown) {
      calls.image.push(d)
      return 0
    },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => {
        const i = listeners.indexOf(cb)
        if (i >= 0) listeners.splice(i, 1)
      }
    },
    async shutDownPageContainer(mode?: number) {
      calls.shutdown.push(mode ?? 0)
      return true
    },
    async getAppLocation() {
      return initialLocation
    },
    async startAppLocationUpdates() {
      return true
    },
    async stopAppLocationUpdates() {
      return true
    },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => {
        locCb = null
      }
    },
  }
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(l) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const flat = (s: string) => s.replace(/\n/g, '')
const DOUBLE = 3
const CLICK = 0
const LONG_PRESS = 9

function makePlugin(fb: ReturnType<typeof fakeBridge>, list: DisplayFacility[], opts: Partial<ConstructorParameters<typeof ToiletGlassesPlugin>[0]> = {}) {
  return new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0, timestamp: NOW.getTime() },
    loadFacilities: loaded(list),
    loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }] as RoadLine[],
    lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    ...opts,
  })
}

describe('안경 Plugin — 목록 → 상세 → 이동(약도) → 도착, 더블탭 종료', () => {
  it('시작: createStartUpPageContainer 1회, 목록 헤더 "운영시간 기준"·행 표기', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F2, F3])
    await plugin.start()
    expect(fb.calls.create).toHaveLength(1)
    expect(plugin.snapshot().view).toBe('list')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('list')
    expect(spec.texts.find((x) => x.name === 'header')!.content).toBe('운영시간 기준 · 가까운 순')
    const rows = spec.list!.items
    expect(rows).toHaveLength(3)
    const d = (f: DisplayFacility) => formatDistance(haversineM(35.1152, 129.0422, f.lat, f.lon))
    expect(rows[0]).toBe(`${d(F1)} · 열림 · 무료`)
    expect(rows[1]).toBe(`${d(F3)} · 닫힘 09:00에 열림`)
    expect(rows[2]).toBe(`${d(F2)} · 시간 미상`) // 요금·휠체어 미확인 → 목록 태그 없음
    expect(d(F1)).toBe('100m')
    expect(d(F3)).toBe('200m')
    expect(d(F2)).toBe('250m')
  })

  it('상세: 이름·거리·상태·태그·운영시간·출처(ODbL+KOGL)·조작 안내', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F2, F3])
    await plugin.start()
    await sleep(5)
    expect(await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(plugin.snapshot().view).toBe('detail')
    const detail = flat(plugin.buildSpec().texts[0].content)
    expect(detail).toContain('부산역 화장실')
    expect(detail).toContain('→ 100m')
    expect(detail).toContain('열림')
    expect(detail).toContain('운영시간상 열림')
    expect(detail).toContain('무료 · 휠체어 가능 · 공공 이용')
    expect(detail).toContain('운영시간: 24/7')
    expect(detail).toContain('© OpenStreetMap contributors (ODbL)')
    expect(detail).toContain('탭: 이동 · 길게: 목록 · 더블탭: 종료')
    // 서울 레이어 시설 상세에는 서울 KOGL 출처 줄이 추가된다
    await sleep(5)
    await plugin.handleEvent({ textEvent: { eventType: LONG_PRESS } }) // 길게: 목록
    expect(plugin.snapshot().view).toBe('list')
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 2, eventType: CLICK } }) // F2 (서울) — 250m 3위
    const seoulDetail = flat(plugin.buildSpec().texts[0].content)
    expect(seoulDetail).toContain('서울: 공공누리 제1유형')
    expect(seoulDetail).toContain('요금 미확인')
  })

  it('상세 탭 → 이동(↗/→ 100m + 약도 20,736B), 탭 → 뒤로', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F2, F3])
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    expect(await plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('moved')
    expect(plugin.snapshot().view).toBe('move')
    expect(plugin.snapshot().sketchMode).toBe('roads')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('move')
    const top = spec.texts[0].content.split('\n')
    expect(top[0]).toBe('→ 100m')
    expect(top[1]).toContain('동')
    expect(top[1]).toContain('진행 방향 기준') // heading 이 신선하므로 heading 기준임을 화면에 명시
    expect(spec.texts[1].content).toContain('약도 · 안내 아님')
    expect(spec.texts[1].content).toContain('탭: 뒤로 · 더블탭: 종료')
    expect(spec.image).toMatchObject({ x: 144, y: 56, w: 288, h: 144 })
    expect(fb.calls.image).toHaveLength(1)
    const img = fb.calls.image[0]
    expect(Array.isArray(img.imageData)).toBe(true)
    expect(img.imageData).toHaveLength(20736)
    const lastPage = fb.calls.rebuild.at(-1) ?? fb.calls.create.at(-1)
    expect(lastPage.imageObject?.[0]?.width).toBe(288)
    // 이동 화면 단일 탭 → 상세로 뒤로
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('back')
    expect(plugin.snapshot().view).toBe('detail')
  })

  it('heading 이 없으면 절대 방위(북쪽 고정) — 화면에 "북쪽 기준" 표기', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1], { initialLocation: { latitude: 35.1152, longitude: 129.0422 } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const top = plugin.buildSpec().texts[0].content.split('\n')
    expect(top[0]).toBe('→ 100m')
    expect(top[1]).toContain('북쪽 기준')
  })

  it('heading 이 오래됐으면(>30초) 신선도 검사로 북쪽 기준으로 떨어진다', async () => {
    const fb = fakeBridge()
    const stale = NOW.getTime() - 120_000
    const plugin = makePlugin(fb, [F1], { initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 45, timestamp: stale } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const top = plugin.buildSpec().texts[0].content.split('\n')
    expect(top[0]).toBe('→ 100m') // heading 45 대신 절대 방위(동쪽 →)
    expect(top[1]).toContain('북쪽 기준')
  })

  it('이동 화면에서 20~30m 안 → 도착 · 주변 확인', async () => {
    const near = fac({ id: 'osm:n9', lat: 35.1152, lon: 129.04245, name: '역 앞 화장실' }) // 약 22m
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [near], {
      initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 90, timestamp: NOW.getTime() },
      loadRoadLines: async () => null,
    })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const head = plugin.buildSpec().texts[0].content
    expect(head).toContain('곧 도착 · 주변 확인')
    expect(plugin.snapshot().sketchMode).toBe('dots')
  })

  it('목록·상세·이동·로딩·오류 어느 화면에서든 더블탭 → shutDownPageContainer(1)', async () => {
    // 목록
    let fb = fakeBridge()
    let plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    expect(await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    // 상세
    fb = fakeBridge()
    plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    // 이동
    await sleep(5)
    fb = fakeBridge()
    plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    // 오류(위치 없음)
    fb = fakeBridge(null)
    plugin = makePlugin(fb, [F1], { initialLocation: null })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
  })

  it('로딩 화면에서도 더블탭 → 종료', async () => {
    const fb = fakeBridge()
    let resolveLoad: (v: { facilities: DisplayFacility[]; region: string | null }) => void = () => {}
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 35.1152, longitude: 129.0422 },
      loadFacilities: () => new Promise((resolve) => { resolveLoad = resolve }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    const p = plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('loading')
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    resolveLoad({ facilities: [F1], region: 'kr' })
    await p
  })

  it('위치 없음 → "위치를 찾을 수 없음" 안내(부산역 기본값 없음), 단일 탭 재시도', async () => {
    const fb = fakeBridge(null)
    const plugin = makePlugin(fb, [F1], { initialLocation: null })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('위치를 찾을 수 없음')
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('탭: 다시 시도 · 더블탭: 종료')
    expect(await plugin.handleEvent({ sysEvent: { eventType: CLICK } })).not.toBe('exited')
  })

  it('한국 밖 위치(파리) → "아직 지원 전인 지역" (자동 추천 없음)', async () => {
    const fb = fakeBridge()
    let calls = 0
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 48.8566, longitude: 2.3522 },
      loadFacilities: async () => { calls++; return { facilities: [F1], region: 'fr' } },
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('아직 지원 전인 지역입니다')
    expect(calls).toBe(0)
  })

  it('선택 시설은 인덱스가 아니라 id 로 고정 — 걸어가며 순서가 바뀌어도 대상이 바뀌지 않는다', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F3])
    await plugin.start()
    await sleep(5)
    // 처음엔 F1 이 100m 로 1위 → 상세 열기
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(plugin.snapshot().selected).toBe('osm:n1')
    expect(plugin.buildSpec().texts[0].content).toContain('부산역 화장실')
    // 서쪽으로 150m 이동 → 이제 F3 이 더 가까워 순서가 뒤집힌다
    fb.loc({ latitude: 35.1152, longitude: 129.04055, heading: 270 })
    await sleep(15)
    expect(plugin.buildSpec().texts[0].content).toContain('부산역 화장실') // 대상 유지
    expect(plugin.buildSpec().texts[0].content).not.toContain('서면 화장실')
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 이동 화면
    const top = plugin.buildSpec().texts[0].content
    expect(plugin.buildSpec().texts[1].content).toContain('부산역 화장실')
    expect(top).toContain('m')
  })

  it('위치 업데이트 25m 이상 이동 시 목록 거리 갱신(rebuild)', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F3])
    await plugin.start()
    await sleep(5)
    const before = plugin.buildSpec().list!.items
    const rebuilds = fb.calls.rebuild.length
    fb.loc({ latitude: 35.1152, longitude: 129.0428 }) // 약 54m 동쪽 이동
    await sleep(15)
    const after = plugin.buildSpec().list!.items
    expect(fb.calls.rebuild.length).toBeGreaterThan(rebuilds)
    expect(after[0]).not.toBe(before[0])
    expect(after[0]).toBe('45m · 열림 · 무료')
  })

  it('반경 1.5km 에 없으면 "주변에 없음" — 자동 장거리 추천 없음, 탭하면 5km 로 확장', async () => {
    const far = fac({ id: 'osm:far', lat: 35.1652, lon: 129.0422, name: '먼 화장실' }) // 약 5.5km 북쪽
    const fb = fakeBridge()
    const radii: number[] = []
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 35.1152, longitude: 129.0422 },
      loadFacilities: async (_lat, _lon, radiusM) => {
        if (radiusM) radii.push(radiusM)
        const r = radiusM ?? 1500
        return { facilities: haversineM(35.1152, 129.0422, far.lat, far.lon) <= r ? [far] : [], region: 'kr' }
      },
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(plugin.snapshot().entries).toBe(0)
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('1.5km 안에 화장실이 없습니다')
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('탭: 5km까지 검색')
    // 먼 시설이 목록에 자동으로 들어오지 않았다
    expect(plugin.snapshot().view).not.toBe('list')
    // 탭 → 5km 확장 → 먼 시설이 있으니 5.5km 면 제외, 다시 "5km 안에도 없음"
    const r = await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(r).toBe('expanded')
    expect(radii).toContain(5000)
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('5km 안에도 화장실이 없습니다')
  })

  it('접근 제한(private/no) 시설은 검색에서 제외, customers 는 "고객 전용" 표시', async () => {
    const priv = fac({ id: 'osm:priv', lat: 35.1152, lon: 129.0423, name: '비공개', access: 'private' })
    const noAcc = fac({ id: 'osm:no', lat: 35.1152, lon: 129.0424, name: '불가', access: 'no' })
    const cust = fac({ id: 'osm:cust', lat: 35.1152, lon: 129.0426, name: '고객용', access: 'customers' })
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [priv, noAcc, cust])
    await plugin.start()
    const rows = plugin.buildSpec().list!.items
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('36m') // 고객용 ~ 36m
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(flat(plugin.buildSpec().texts[0].content)).toContain('고객 전용')
  })

  it('휠체어 limited → "휠체어 제한 이용"으로 구분 표시', async () => {
    const lim = fac({ id: 'osm:lim', lat: 35.1152, lon: 129.0433, name: '제한 화장실', wheelchair: 'limited', fee: null })
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [lim])
    await plugin.start()
    expect(plugin.buildSpec().list!.items[0]).toBe('100m · 열림 · 휠체어 제한')
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    const detail = flat(plugin.buildSpec().texts[0].content)
    expect(detail).toContain('휠체어 제한 이용')
    expect(detail).not.toContain('휠체어 가능')
    expect(detail).toContain('요금 미확인')
  })

  it('roads 로딩 실패 → 점 약도로 계속 동작', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1], { loadRoadLines: async () => { throw new Error('roads 404') } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(plugin.snapshot().view).toBe('move')
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(fb.calls.image).toHaveLength(1)
  })

  it('상세 상태 문구는 26단위에서 잘리지 않고 줄바꿈된다', async () => {
    const enFac = fac({ id: 'osm:en', lat: 35.1152, lon: 129.0433, name: 'Station toilet', opening_hours: 'Mo-Su 06:00-22:00', fee: 'no', wheelchair: 'yes' })
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [enFac], { lang: 'en' })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    const detail = plugin.buildSpec().texts[0].content
    expect(flat(detail)).toContain('Hours-based open')
    expect(detail).not.toContain('…')
    expect(detail.split('\n').every((line) => line.length > 0)).toBe(true)
  })
})

describe('buildSpec 계약 — G2 한도(★)', () => {
  it('모든 화면: 텍스트 ≤ 999B, 리스트 ≤ 20항목·항목 ≤ 63B, 이미지 288×144, 페이지당 eventCapture 정확히 1개, 컨테이너 수 한도', async () => {
    const fb = fakeBridge()
    const longName = '아주 아주 긴 이름의 공공 화장실 시설 이름 테스트용 시설명입니다 '.repeat(4).trim()
    const f = fac({ id: 'osm:long', lat: 35.1152, lon: 129.0433, name: longName, opening_hours: 'Mo-Fr 06:00-22:00; Sa,Su 08:00-20:00', fee: 'yes', wheelchair: 'limited', access: 'customers', changing_table: 'yes' })
    const plugin = makePlugin(fb, [f])
    await plugin.start()
    await sleep(5)
    const pages: any[] = []
    pages.push(plugin.buildSpec())
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    pages.push(plugin.buildSpec())
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    pages.push(plugin.buildSpec())
    for (const spec of pages) {
      const page = toSdkPage(spec)
      expect(page.containerTotalNum).toBeLessThanOrEqual(12)
      expect(page.textObject.length).toBeLessThanOrEqual(8)
      expect(page.imageObject.length).toBeLessThanOrEqual(4)
      const captures = [...page.textObject.filter((t: any) => t.isEventCapture === 1), ...page.listObject].length
      expect(captures).toBe(1)
      for (const t of page.textObject as any[]) {
        expect(utf8ByteLength(t.content)).toBeLessThanOrEqual(999)
        expect(t.content).not.toMatch(/[\u{1F000}-\u{1FAFF}]/u)
        expect(t.xPosition).toBeGreaterThanOrEqual(0)
        expect(t.xPosition + t.width).toBeLessThanOrEqual(576)
        expect(t.yPosition + t.height).toBeLessThanOrEqual(288)
      }
      for (const l of page.listObject as any[]) {
        expect(l.itemContainer.itemCount).toBeLessThanOrEqual(20)
        for (const it of l.itemContainer.itemName) expect(utf8ByteLength(it)).toBeLessThanOrEqual(63)
      }
      for (const im of page.imageObject as any[]) {
        expect(im.width).toBe(288)
        expect(im.height).toBe(144)
        expect(im.width).toBeLessThanOrEqual(288)
        expect(im.height).toBeLessThanOrEqual(144)
      }
    }
  })
})

describe('plugin 보조 함수', () => {
  it('resolveListEventIndex — 인덱스 누락은 첫 항목 0', () => {
    expect(resolveListEventIndex(undefined, 3)).toBe(0)
    expect(resolveListEventIndex(null, 3)).toBe(0)
    expect(resolveListEventIndex(2, 3)).toBe(2)
    expect(resolveListEventIndex(3, 3)).toBeNull()
    expect(resolveListEventIndex(1.5, 3)).toBeNull()
    expect(resolveListEventIndex(0, 0)).toBeNull()
  })

  it('toSdkPage — 컨테이너 수·컨테이너 ID', () => {
    const p = toSdkPage({
      kind: 'move',
      texts: [
        { id: 1, name: 'moveTop', x: 0, y: 0, w: 576, h: 56, content: 'a', capture: true },
        { id: 3, name: 'moveBottom', x: 0, y: 200, w: 576, h: 88, content: 'b' },
      ],
      image: { id: 2, name: 'sketch', x: 144, y: 56, w: 288, h: 144 },
    })
    expect(p.containerTotalNum).toBe(3)
    expect(p.imageObject).toHaveLength(1)
    expect(p.textObject).toHaveLength(2)
    expect(p.listObject).toHaveLength(0)
  })

  it('arrivalState — 정확도가 나쁘면 도착 단정 대신 near', () => {
    expect(arrivalState(15, 10)).toBe('arrived')
    expect(arrivalState(15, 100)).toBe('near')
    expect(arrivalState(25, 0)).toBe('near')
    expect(arrivalState(120, 10)).toBe('approach')
    expect(arrivalState(60, 50)).toBe('near')
  })
})

export const _unused: PluginEventResult = 'ignored'
