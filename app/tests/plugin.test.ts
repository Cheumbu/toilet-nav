import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { formatDistance, haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  ToiletGlassesPlugin, resolveListEventIndex, toSdkPage, type GlassesBridgeLike, type PluginEventResult,
} from '../src/glasses/plugin.ts'

const NOW = new Date('2026-12-27T07:00:00+09:00') // 일요일 아침 KST

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

const F1 = fac({ id: 'osm:n1', lat: 35.1152, lon: 129.0433, name: '부산역 화장실' }) // 약 100m 동쪽
const F2 = fac({ id: 'pub:seoul-ssm:r2', lat: 35.11745, lon: 129.0422, name: '초량 화장실', opening_hours: null, fee: null, wheelchair: null, layer: 'public-seoul', sourceBadge: 'seoul-detail' }) // 약 250m 북쪽
const F3 = fac({ id: 'osm:n3', lat: 35.1152, lon: 129.0400, name: '서면 화장실', opening_hours: 'Mo-Fr 09:00-18:00', fee: 'no', wheelchair: null }) // 약 200m 서쪽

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

describe('안경 Plugin — 목록 → 상세 → 이동(약도) → 도착 판정, 루트 더블탭 종료', () => {
  it('시작: createStartUpPageContainer 1회, 목록 행에 열림/시간 미상/태그 구분', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0 },
      loadFacilities: async () => [F1, F2, F3], loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }],
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    expect(fb.calls.create).toHaveLength(1)
    expect(plugin.snapshot().view).toBe('list')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('list')
    const rows = spec.list!.items
    expect(rows).toHaveLength(3)
    // 가까운 순: F1 (~100m) → F3 (~200m) → F2 (~249m)
    const d = (f: DisplayFacility) => formatDistance(haversineM(35.1152, 129.0422, f.lat, f.lon))
    expect(rows[0]).toBe(`${d(F1)} · 열림 · 무료`)
    expect(rows[1]).toBe(`${d(F3)} · 닫힘 09:00에 열림`)
    expect(rows[2]).toBe(`${d(F2)} · 시간 미상`) // 태그 없음 → 거리·상태만
    expect(d(F1)).toBe('100m')
    expect(d(F3)).toBe('200m')
    expect(d(F2)).toBe('250m')
  })

  it('목록 탭 → 상세(이름·거리·상태·태그·운영시간·출처), 탭 → 이동(↗ 100m + 약도 이미지 20,736B)', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0 },
      loadFacilities: async () => [F1, F2, F3],
      loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }],
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    const r1 = await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    expect(r1).toBe('opened')
    expect(plugin.snapshot().view).toBe('detail')
    const detail = plugin.buildSpec().texts[0].content
    expect(detail).toContain('부산역 화장실')
    expect(detail).toContain('→ ' + formatDistance(haversineM(35.1152, 129.0422, F1.lat, F1.lon))) // F1 은 정동쪽 → →
    expect(detail).toContain('열림')
    expect(detail).toContain('무료 · 휠체어 · 공공 이용')
    expect(detail).toContain('운영시간: 24/7')
    expect(detail).toContain('OSM')

    await sleep(5)
    const r2 = await plugin.handleEvent({ textEvent: { eventType: 0 } })
    expect(r2).toBe('moved')
    expect(plugin.snapshot().view).toBe('move')
    expect(plugin.snapshot().sketchMode).toBe('roads')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('move')
    expect(spec.texts[0].content.split('\n')[0]).toBe('→ ' + formatDistance(haversineM(35.1152, 129.0422, F1.lat, F1.lon)))
    expect(spec.texts[1].content).toContain('약도 · 안내 아님')
    expect(spec.image).toMatchObject({ x: 144, y: 56, w: 288, h: 144 })
    expect(fb.calls.image).toHaveLength(1)
    const img = fb.calls.image[0]
    expect(Array.isArray(img.imageData)).toBe(true)
    expect(img.imageData).toHaveLength(20736) // 288×144 4-bit
    // 이미지 컨테이너가 rebuild/create 컨테이너에 들어갔다
    const lastPage = fb.calls.rebuild.at(-1) ?? fb.calls.create.at(-1)
    expect(lastPage.imageObject?.[0]?.width).toBe(288)
  })

  it('이동 화면에서 20~30m 안 → 도착 · 주변 확인', async () => {
    const near = fac({ id: 'osm:n9', lat: 35.1152, lon: 129.04245, name: '역 앞 화장실' }) // 약 22m
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 90 },
      loadFacilities: async () => [near], loadRoadLines: async () => null,
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    await sleep(5)
    await plugin.handleEvent({ textEvent: { eventType: 0 } })
    // 22m → near, 30m 이내 → 도착 안내 문구
    const head = plugin.buildSpec().texts[0].content
    expect(head).toContain('주변 확인')
    // 도로 데이터 없음 → 점 약도 fallback
    expect(plugin.snapshot().sketchMode).toBe('dots')
  })

  it('이동 → 더블탭 뒤로 → 상세 → 더블탭 → 목록', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 0 },
      loadFacilities: async () => [F1, F2], loadRoadLines: async () => null, lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    await sleep(5)
    await plugin.handleEvent({ textEvent: { eventType: 0 } })
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: 3 } })).toBe('back')
    expect(plugin.snapshot().view).toBe('detail')
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: 3 } })).toBe('back')
    expect(plugin.snapshot().view).toBe('list')
  })

  it('루트(목록)에서 더블탭 → shutDownPageContainer(1)', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422 },
      loadFacilities: async () => [F1], loadRoadLines: async () => null, lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    const res = await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 3 } })
    expect(res).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
  })

  it('roads 로딩 실패 → 점 약도로 계속 동작', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422 },
      loadFacilities: async () => [F1], loadRoadLines: async () => { throw new Error('roads 404') },
      lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    await sleep(5)
    await plugin.handleEvent({ textEvent: { eventType: 0 } })
    expect(plugin.snapshot().view).toBe('move')
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(fb.calls.image).toHaveLength(1)
  })

  it('위치 없음 → 안내 메시지 화면(크래시 없음)', async () => {
    const fb = fakeBridge(null)
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, loadFacilities: async () => [F1], loadRoadLines: async () => null, lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    expect(plugin.snapshot().view).toBe('message')
    expect(plugin.buildSpec().texts[0].content).toContain('위치를 찾을 수 없음')
  })

  it('위치 업데이트 25m 이상 이동 시 목록 거리 갱신(rebuild)', async () => {
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge, initialLocation: { latitude: 35.1152, longitude: 129.0422 },
      loadFacilities: async () => [F1, F3], loadRoadLines: async () => null, lang: 'ko', now: () => NOW, unlockDelayMs: 1,
    })
    await plugin.start()
    await sleep(5)
    const before = plugin.buildSpec().list!.items
    const rebuilds = fb.calls.rebuild.length
    fb.loc({ latitude: 35.1152, longitude: 129.0428 }) // 약 54m 동쪽 이동
    await sleep(15)
    const after = plugin.buildSpec().list!.items
    expect(fb.calls.rebuild.length).toBeGreaterThan(rebuilds)
    expect(after[0]).not.toBe(before[0])
    expect(after[0]).toBe('45m · 열림 · 무료') // 새 위치에서 F1 까지 약 45m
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
        { id: 3, name: 'moveBottom', x: 0, y: 204, w: 576, h: 84, content: 'b' },
      ],
      image: { id: 2, name: 'sketch', x: 144, y: 56, w: 288, h: 144 },
    })
    expect(p.containerTotalNum).toBe(3)
    expect(p.imageObject).toHaveLength(1)
    expect(p.textObject).toHaveLength(2)
    expect(p.listObject).toHaveLength(0)
  })
})

export const _unused: PluginEventResult = 'ignored'
