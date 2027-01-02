import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { arrivalState, formatDistance, haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import {
  CID, ToiletGlassesPlugin, resolveListEventIndex, toPagePayload, toSdkPage, type GlassesBridgeLike, type PageSpec, type PluginEventResult,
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
      return withAcc(initialLocation)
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
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(withAcc(l)) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)
const flat = (s: string) => s.replace(/\n/g, '')
const DOUBLE = 3
const CLICK = 0
const LONG_PRESS = 9

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const allText = (spec: PageSpec): string => spec.texts.map((x) => x.content).join('\n')

function makePlugin(fb: ReturnType<typeof fakeBridge>, list: DisplayFacility[], opts: Partial<ConstructorParameters<typeof ToiletGlassesPlugin>[0]> = {}) {
  const { initialLocation: initLoc, ...rest } = opts
  return new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: initLoc === null ? null : withAcc(initLoc ?? { latitude: 35.1152, longitude: 129.0422, heading: 0, timestamp: NOW.getTime() }),
    loadFacilities: loaded(list),
    loadRoadLines: async () => [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }] as RoadLine[],
    lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
    // v1.4.1 — 이 파일은 v1.4.0 제스처·힌트 계약을 고정한다
    flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false, ...(rest.flags ?? {}) },
    ...rest,
  })
}

describe('안경 Plugin — 목록 → 상세 → 이동(다이얼+약도) → 도착, 더블탭 종료 (v0.3.0 B안)', () => {
  it('시작: createStartUpPageContainer 1회, 목록 헤더 "가까운 화장실"·구분선·5줄 이하·행 표기', async () => {
    const fb = fakeBridge()
    const F4 = fac({ id: 'osm:n4', lat: 35.1180, lon: 129.0422, name: '북쪽 300m' })
    const F5 = fac({ id: 'osm:n5', lat: 35.1185, lon: 129.0422, name: '북쪽 360m' })
    const F6 = fac({ id: 'osm:n6', lat: 35.1190, lon: 129.0422, name: '북쪽 420m' })
    const plugin = makePlugin(fb, [F1, F2, F3, F4, F5, F6])
    await plugin.start()
    expect(fb.calls.create).toHaveLength(1)
    expect(plugin.snapshot().view).toBe('list')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('list')
    expect(textOf(spec, 'listHeader')).toBe('가까운 화장실')
    expect(textOf(spec, 'listSep')).toBe('─'.repeat(28))
    const rows = spec.list!.items
    expect(rows).toHaveLength(5) // 6곳이 있어도 목록은 5줄
    const d = (f: DisplayFacility) => formatDistance(haversineM(35.1152, 129.0422, f.lat, f.lon))
    expect(rows[0]).toBe(`${d(F1)} · 부산역 화장실 · 열림 · 무료`)
    expect(rows[1]).toBe(`${d(F3)} · 서면 화장실 · 닫힘 09:00에 열림 · 무료`)
    expect(rows[2]).toBe(`${d(F2)} · 초량 화장실 · 시간 미상`) // 요금·휠체어 미확인 → 목록 태그 없음
    expect(d(F1)).toBe('100m')
    expect(d(F3)).toBe('200m')
    expect(d(F2)).toBe('250m')
    // v0.5.4 UX-06 — LIST_Y 56 → 48 (5줄 끝 y=248, 힌트 y=252 와 4px 간격)
    expect(spec.list).toMatchObject({ x: 0, y: 48, w: 576, borderWidth: 1, borderColor: 8, borderRadius: 6, paddingLength: 4 })
    expect(spec.list!.y + spec.list!.h).toBeLessThanOrEqual(252 - 4)
    expect(spec.list!.h).toBe(5 * 40)
  })

  it('상세: 카드(이름·방향/거리/상태) + 본문(상태·운영시간·태그) + 구분선 + 출처(ODbL+KOGL) + 힌트, 텍스트 8줄 이내', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F2, F3])
    await plugin.start()
    await sleep(5)
    expect(await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(plugin.snapshot().view).toBe('detail')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('detail')
    expect(spec.texts.map((x) => x.name)).toEqual(['detailCard', 'detailBody', 'detailSep', 'detailCredit', 'detailHint'])
    const card = textOf(spec, 'detailCard')
    expect(card).toContain('부산역 화장실')
    expect(card).toContain('→ 100m · 동 · 열림')
    const detail = flat(allText(spec))
    expect(detail).toContain('운영시간상 열림')
    expect(detail).toContain('무료 · 휠체어 가능 · 공공 이용')
    expect(detail).toContain('운영시간: 24/7')
    // v0.5.4 UX-11 — 본문 순서: 상태 → 운영시간 → 태그
    const body = textOf(spec, 'detailBody')
    expect(body.indexOf('운영시간상 열림')).toBeLessThan(body.indexOf('운영시간: 24/7'))
    expect(body.indexOf('운영시간: 24/7')).toBeLessThan(body.indexOf('무료 · 휠체어 가능 · 공공 이용'))
    expect(detail).toContain('© OpenStreetMap contributors (ODbL)')
    expect(detail).toContain('탭: 이동 · 더블탭: 뒤로')
    // 구분선 제외 텍스트 줄 수 = 카드 2 + 본문 ≤3 + 출처 ≤2 + 힌트 1 ≤ 8
    const lineCount = spec.texts.filter((x) => x.name !== 'detailSep').reduce((n, x) => n + x.content.split('\n').length, 0)
    expect(lineCount).toBeLessThanOrEqual(8)
    expect(textOf(spec, 'detailSep')).toBe('─'.repeat(28))
    // 카드 테두리·밝기 위계
    expect(spec.texts[0]).toMatchObject({ textColor: 4, borderWidth: 1, borderColor: 9, borderRadius: 6, paddingLength: 6 })
    expect(textOf(spec, 'detailHint')).toBe('탭: 이동 · 더블탭: 뒤로')
    // v0.7.1 F-17 — 힌트 줄은 최하단 1줄(y=252, h=27, tc2)
    expect(spec.texts.find((x) => x.name === 'detailHint')).toMatchObject({ y: 252, h: 27, textColor: 2 })
    // 서울 레이어 시설 상세에는 서울 KOGL 출처 줄이 추가된다 — 더블탭 = 한 단계 뒤로(목록)
    await sleep(5)
    await plugin.handleEvent({ textEvent: { eventType: DOUBLE } }) // 더블탭: 목록
    expect(plugin.snapshot().view).toBe('list')
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 2, eventType: CLICK } }) // F2 (서울) — 250m 3위
    const seoulSpec = plugin.buildSpec()
    expect(textOf(seoulSpec, 'detailCredit')).toContain('서울: 공공누리 제1유형')
    expect(allText(seoulSpec)).toContain('요금 미확인')
  })

  it('상세 탭 → 이동: 다이얼(132×144)+방향 열(상대 어휘)+약도(288×144)+하단 정보, 탭 → 뒤로', async () => {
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
    // v0.5.4 — 컨테이너 9개: 이미지 2 + 텍스트 7(방향·거리 2줄 분리 dirDist 추가), 캡처 1개, 모두 zOrderIndex 명시
    expect(spec.images).toHaveLength(2)
    expect(spec.texts).toHaveLength(8) // v0.7.1 F-09 — dialLabel 추가
    expect(spec.images).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'dial', x: 0, y: 0, w: 132, h: 144 }),
      expect.objectContaining({ name: 'sketch', x: 288, y: 0, w: 288, h: 144 }),
    ]))
    // heading 0(북) 기준: 목표가 동쪽(90°) → 상대 8구간 '오른쪽'
    expect(textOf(spec, 'dirWord')).toBe('오른쪽')
    expect(textOf(spec, 'dirDist')).toBe('직선 안내') // v0.5.4 — 직선 모드 배지
    expect(textOf(spec, 'dirState')).toBe('이동 중')
    expect(textOf(spec, 'dirBasis')).toBe('진행 방향')
    expect(textOf(spec, 'bodyName')).toBe('부산역 화장실')
    const info = textOf(spec, 'bodyInfo').split('\n')
    expect(info[0]).toBe('운영시간상 열림')
    expect(info[1]).toMatch(/^도착까지 [█▁]{20}$/)
    expect(info[2]).toBe('약도 · 안내 아님 · ▲ 나 · [WC] 화장실 · 2.5D') // v0.7.1 #55093 — 약도 1줄 범례 · v1.4.0 모드 배지
    expect(textOf(spec, 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    // 밝기 위계 4/3/2/1
    expect(spec.texts.find((x) => x.name === 'dirWord')!.textColor).toBe(4)
    expect(spec.texts.find((x) => x.name === 'dirState')!.textColor).toBe(3)
    expect(spec.texts.find((x) => x.name === 'dirBasis')!.textColor).toBe(2)
    expect(spec.texts.find((x) => x.name === 'bodyName')!.textColor).toBe(3)
    expect(spec.texts.find((x) => x.name === 'bodyInfo')!.textColor).toBe(2)
    expect(spec.texts.find((x) => x.name === 'hintMove')!.textColor).toBe(2)
    // zOrderIndex 0..8 유일 (v0.5.4 — dirDist 추가로 9컨테이너)
    const zs = [...spec.texts.map((x) => x.zOrderIndex), ...(spec.images ?? []).map((x) => x.zOrderIndex)].sort((a, b) => (a as number) - (b as number))
    expect(zs).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    // 방향/거리 2줄 분리 — dirWord y=0, dirDist y=27, dirState y=54, dirBasis y=108 (모두 156px 열, y≤135)
    expect(spec.texts.find((x) => x.name === 'dirWord')).toMatchObject({ x: 132, y: 0, w: 156, h: 27, textColor: 4 })
    expect(spec.texts.find((x) => x.name === 'dirDist')).toMatchObject({ x: 132, y: 27, w: 156, h: 27, textColor: 3 })
    expect(spec.texts.find((x) => x.name === 'dirState')).toMatchObject({ x: 132, y: 54, w: 156, h: 54 })
    expect(spec.texts.find((x) => x.name === 'dirBasis')).toMatchObject({ x: 132, y: 108, w: 156, h: 27 })
    // 캡처 정확히 1개 (dirState)
    expect(spec.texts.filter((x) => x.capture)).toHaveLength(1)
    expect(spec.texts.find((x) => x.capture)!.name).toBe('dirState')
    await sleep(10)
    // 이미지: dial 132×144 → 9,504B · sketch 288×144 → 20,736B
    // v0.5.4 단일 SDK 실행기 — 즉시 끝나는 도로선이면 점 약도 프레임은 최신(도로) 약도로 합쳐질 수 있다(1~2장, 마지막은 도로 약도)
    const dial = fb.calls.image.find((x) => x.containerID === CID.dial)
    const sketches = fb.calls.image.filter((x) => x.containerID === CID.sketch)
    const sketch = sketches[sketches.length - 1]
    expect(dial.imageData).toHaveLength((132 * 144) / 2)
    expect(sketch.imageData).toHaveLength(20736)
    expect(sketches.length).toBeGreaterThanOrEqual(1)
    expect(sketches.length).toBeLessThanOrEqual(2)
    // v0.5.3 — 첫 로딩 화면의 핀 아트(loadingArt) 1장 + 다이얼 + 약도
    expect(fb.calls.image.filter((x) => x.containerID === CID.loadingArt)).toHaveLength(1)
    expect(fb.calls.image.length).toBe(1 + 1 + sketches.length)
    expect(fb.calls.image.filter((x) => x.containerID !== CID.loadingArt && x.containerID !== CID.dial && x.containerID !== CID.sketch)).toHaveLength(0)
    const lastPage = fb.calls.rebuild.at(-1) ?? fb.calls.create.at(-1)
    expect(lastPage.imageObject).toHaveLength(2)
    expect(lastPage.imageObject.map((x: any) => x.width)).toEqual([132, 288])
    // 이동 화면 더블탭 → 상세로 한 단계 뒤로(v0.5.1 — 탭은 뒤로가 아니다)
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('back')
    expect(plugin.snapshot().view).toBe('detail')
  })

  it('heading 이 없으면 절대 8방위(동) + "북쪽 기준", 다이얼 화살표도 절대 방위', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1], { initialLocation: { latitude: 35.1152, longitude: 129.0422 } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('동')
    expect(textOf(spec, 'dirBasis')).toBe('북쪽 기준')
    expect(plugin.snapshot().arrowIndex16).toBe(4) // 90° = 22.5° × 4
    expect(plugin.snapshot().heading).toBeNull()
    // 약도는 north-up (headingDeg 없음)
    expect(plugin.snapshot().sketchMode).toBe('roads')
  })

  it('heading 이 오래됐으면(>30초) 신선도 검사로 북쪽 기준으로 떨어진다 — 얼려 두지 않는다', async () => {
    const fb = fakeBridge()
    const stale = NOW.getTime() - 120_000
    const plugin = makePlugin(fb, [F1], { initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 45, timestamp: stale } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('동') // heading 45 대신 절대 방위(동쪽)
    expect(textOf(spec, 'dirBasis')).toBe('북쪽 기준')
    expect(plugin.snapshot().heading).toBeNull()
  })

  it('이동 화면에서 20~30m 안 → "곧 도착 · 주변 확인", 다이얼은 점 약도 fallback 유지', async () => {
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
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toContain('곧 도착 · 주변 확인')
    expect(textOf(spec, 'dirWord')).toBe('바로 앞') // 목표가 heading 과 같은 방향
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(plugin.snapshot().dialMode).toBe('arrow')
  })

  it('도착(≤20m): 다이얼은 목표 ◆ 아이콘, 1줄 "도착" · 2줄 "주변 확인", 진행 막대 숨김', async () => {
    const here = fac({ id: 'osm:n10', lat: 35.1152, lon: 129.0423, name: '코앞 화장실' }) // 약 9m
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [here], { initialLocation: { latitude: 35.1152, longitude: 129.0422, heading: 90, timestamp: NOW.getTime() } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    // v0.7.0 — 도착 상태 머신: 목적지 20m 안에서 연속 2 fix 일치(정확도 양호)에 arrived 확정
    fb.loc({ latitude: 35.1152, longitude: 129.0422, heading: 90, timestamp: NOW.getTime() })
    await sleep(10)
    const spec = plugin.buildSpec()
    expect(plugin.snapshot().dialMode).toBe('target')
    expect(textOf(spec, 'dirWord')).toBe('도착')
    expect(textOf(spec, 'dirState')).toBe('주변 확인')
    expect(textOf(spec, 'bodyInfo')).not.toContain('도착까지')
    expect(textOf(spec, 'bodyInfo')).toContain('약도 · 안내 아님')
    await sleep(10)
    // 도착 상태에서도 다이얼 이미지(목표 아이콘)가 전송됐다
    expect(fb.calls.image.some((x) => x.containerID === CID.dial)).toBe(true)
  })

  it('루트(목록·로딩·오류)에서만 더블탭 → shutDownPageContainer(1), 상세·이동 더블탭은 한 단계 뒤로', async () => {
    // 목록(루트)
    let fb = fakeBridge()
    let plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    expect(await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    // 상세 — 더블탭 = 목록으로(종료 아님)
    fb = fakeBridge()
    plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    expect(plugin.snapshot().view).toBe('list')
    expect(fb.calls.shutdown).toEqual([])
    // 이동 — 더블탭 = 상세로(종료 아님)
    await sleep(5)
    fb = fakeBridge()
    plugin = makePlugin(fb, [F1])
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(5)
    expect(await plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('back')
    expect(plugin.snapshot().view).toBe('detail')
    expect(fb.calls.shutdown).toEqual([])
    // 오류(위치 없음) — 루트 → 종료 확인
    fb = fakeBridge(null)
    plugin = makePlugin(fb, [F1], { initialLocation: null })
    await plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('message')
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
  })

  it('로딩 화면에서도 더블탭 → 종료 (v0.5.3 1안: 핀 아트 + 앱 이름 + 로딩 점 3개 + 안내 2줄 + 힌트)', async () => {
    const fb = fakeBridge()
    let resolveLoad: (v: { facilities: DisplayFacility[]; region: string | null }) => void = () => {}
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      loadFacilities: () => new Promise((resolve) => { resolveLoad = resolve }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
      flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
      // 데이터 로딩이 끝나기 전까지 첫 화면('loading')이 표시된다
      initialLocation: { latitude: 35.1152, longitude: 129.0422 },
    })
    const p = plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('loading')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('loading')
    expect(textOf(spec, 'loadingTitle')).toBe('공공 화장실 내비')
    expect(textOf(spec, 'loadingDots')).toBe('● ○ ○')
    expect(textOf(spec, 'loadingNotice1')).toBe('더 자세한 안내를 위해 휴대폰에서')
    expect(textOf(spec, 'loadingNotice2')).toBe('오프라인 도로 팩을 받아 두시는 걸 권장합니다.') // v0.5.4 UX-01 — 용어 통일
    expect(textOf(spec, 'loadingHint')).toBe('더블탭: 종료')
    expect(spec.texts.find((x) => x.name === 'loadingHint')).toMatchObject({ y: 252, h: 27, textColor: 2 })
    // v0.5.3 1안 — 텍스트 5개(앱 이름·로딩 점·안내 2줄·힌트) + 핀 아트 이미지 1개(96×110 · 가운데 x=240 · y=12)
    expect(spec.texts).toHaveLength(5)
    expect(spec.images).toEqual([
      expect.objectContaining({ id: CID.loadingArt, name: 'loadingArt', x: 240, y: 12, w: 96, h: 110 }),
    ])
    // 시작 화면 생성에 이미지 컨테이너가 들어가고(96×110), 핀 아트 픽셀 5,280B 가 전송된다
    const created = fb.calls.create[0]
    expect(created.imageObject).toHaveLength(1)
    expect(created.imageObject[0]).toMatchObject({ containerID: CID.loadingArt, containerName: 'loadingArt', width: 96, height: 110, xPosition: 240, yPosition: 12 })
    await sleep(10)
    const art = fb.calls.image.find((x) => x.containerID === CID.loadingArt)
    expect(art).toBeTruthy()
    expect(art.containerName).toBe('loadingArt')
    expect(art.imageData).toHaveLength(5280) // 96×110 4-bit · 2픽셀/바이트
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(fb.calls.shutdown).toEqual([1])
    resolveLoad({ facilities: [F1], region: 'kr' })
    await p
    // 목록으로 넘어가면 로딩 점 순환 정지 — 로딩 점 컨테이너 업그레이드가 더 일어나지 않는다
    const upgrades = fb.calls.upgrade.filter((x) => x.containerName === 'loadingDots').length
    await sleep(20)
    expect(fb.calls.upgrade.filter((x) => x.containerName === 'loadingDots').length).toBe(upgrades)
  })

  it('v0.5.3 로딩 점 3개 순환 — ● ○ ○ → ○ ● ○ → ○ ○ ● (textContainerUpgrade · 로딩 화면에 떠 있는 동안만)', async () => {
    const fb = fakeBridge()
    let resolveLoad: (v: { facilities: DisplayFacility[]; region: string | null }) => void = () => {}
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      loadFacilities: () => new Promise((resolve) => { resolveLoad = resolve }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
      flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
      loadingDotsIntervalMs: 15,
      initialLocation: { latitude: 35.1152, longitude: 129.0422 },
    })
    const dotsCalls = () => fb.calls.upgrade.filter((x) => x.containerName === 'loadingDots')
    const p = plugin.start()
    // CPU 부하와 무관하게 3프레임이 다 돌 때까지 기다린다
    for (let i = 0; i < 400 && dotsCalls().length < 3; i++) await sleep(5)
    expect(plugin.snapshot().view).toBe('loading')
    const dots = dotsCalls()
    expect(dots.length).toBeGreaterThanOrEqual(3)
    expect(dots[0]).toMatchObject({ containerID: CID.loadingDots, containerName: 'loadingDots', content: '○ ● ○' })
    expect(dots[1].content).toBe('○ ○ ●')
    expect(dots[2].content).toBe('● ○ ○') // 3프레임을 돌고 처음으로
    // 모든 업그레이드는 3프레임 중 하나이고 같은 글자폭 → 가운데 정렬이 흔들리지 않는다
    for (const d of dots) expect(['● ○ ○', '○ ● ○', '○ ○ ●']).toContain(d.content)
    resolveLoad({ facilities: [F1], region: 'kr' })
    await p
    expect(plugin.snapshot().view).toBe('list')
    await sleep(20) // 진행 중이던 업그레이드가 끝날 여유
    const countAfterList = dotsCalls().length
    await sleep(60)
    expect(dotsCalls().length).toBe(countAfterList)
    plugin.stop()
  })

  it('v0.5.3 로딩 점 순환 끄기(loadingDotsIntervalMs: 0) — 업그레이드 0회 · 첫 프레임 고정', async () => {
    const fb = fakeBridge()
    let resolveLoad: (v: { facilities: DisplayFacility[]; region: string | null }) => void = () => {}
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      loadFacilities: () => new Promise((resolve) => { resolveLoad = resolve }),
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
      flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
      loadingDotsIntervalMs: 0,
      initialLocation: { latitude: 35.1152, longitude: 129.0422 },
    })
    const p = plugin.start()
    await sleep(30)
    expect(fb.calls.upgrade.filter((x) => x.containerName === 'loadingDots')).toHaveLength(0)
    expect(textOf(plugin.buildSpec(), 'loadingDots')).toBe('● ○ ○')
    resolveLoad({ facilities: [F1], region: 'kr' })
    await p
    plugin.stop()
  })

  it('위치 없음 → 바로 오류 카드가 아니라 "위치 잡는 중…" 안내 카드(v0.9.4 — 단독 실행 안내), 단일 탭 재시도', async () => {
    const fb = fakeBridge(null)
    const plugin = makePlugin(fb, [F1], { initialLocation: null })
    await plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('message')
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('message')
    // v0.9.4 — 4초 안에 위치가 없다고 바로 `위치를 찾을 수 없음` 오류 카드를 띄우지 않는다: `위치 잡는 중…` 카드 뒤 자동 재시도
    expect(textOf(spec, 'msgCard')).toBe('위치 잡는 중…\n휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요')
    expect(textOf(spec, 'msgHint')).toBe('더블탭: 종료')
    // 테두리 카드(제목 tc4) + 최하단 힌트 1줄(y=252, tc1→tc2)
    expect(spec.texts[0]).toMatchObject({ textColor: 4, borderWidth: 1, borderColor: 9, borderRadius: 8, paddingLength: 14, capture: true })
    expect(spec.texts[1]).toMatchObject({ y: 252, h: 27, textColor: 2 })
    expect(await plugin.handleEvent({ sysEvent: { eventType: CLICK } })).not.toBe('exited')
    plugin.stop()
  })

  it('한국 밖 위치(파리) → 글로벌 검색: 로더를 호출해 현지 목록을 보여 준다 (koreaOnly 게이트 제거)', async () => {
    const fb = fakeBridge()
    let calls = 0
    const paris = fac({ id: 'osm:w9', lat: 48.8566, lon: 2.3527, name: 'Paris toilet', timezone: 'Europe/Paris', opening_hours: null, fee: null, wheelchair: null })
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 48.8566, longitude: 2.3522 },
      loadFacilities: async () => { calls++; return { facilities: [paris], region: 'fr', regions: ['fr'] } },
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
      flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
    })
    await plugin.start()
    await sleep(5)
    expect(calls).toBe(1)
    expect(plugin.snapshot().view).toBe('list')
    expect(plugin.snapshot().region).toBe('fr')
    expect(plugin.snapshot().entries).toBe(1)
    // 목록 행에는 이름이 없고(거리·상태·태그), 상세에서 이름을 보여 준다
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(textOf(plugin.buildSpec(), 'detailCard')).toContain('Paris toilet')
  })

  it('v0.7.1 목록·상세·이동 화면의 힌트 줄은 모두 최하단 y=252 · h=27 · textColor 2 다(F-17)', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F2])
    await plugin.start()
    await sleep(5)
    const listHint = plugin.buildSpec().texts.find((x) => x.name === 'listHint')!
    expect(listHint).toMatchObject({ y: 252, h: 27, textColor: 2 })
    expect(listHint.content).toBe('탭: 열기 · 더블탭: 종료')
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    const detailHint = plugin.buildSpec().texts.find((x) => x.name === 'detailHint')!
    expect(detailHint).toMatchObject({ y: 252, h: 27, textColor: 2 })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const moveHint = plugin.buildSpec().texts.find((x) => x.name === 'hintMove')!
    expect(moveHint).toMatchObject({ y: 252, h: 27, textColor: 2 })
  })

  it('해외 위치 + 도로 없음(loadRoadLines null) → 이동 화면 점 약도 + "도로 약도 없음 · 직선 안내"', async () => {
    const fb = fakeBridge()
    const paris = fac({ id: 'osm:w9', lat: 48.8566, lon: 2.3527, name: 'Paris toilet', timezone: 'Europe/Paris', opening_hours: null })
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: { latitude: 48.8566, longitude: 2.3522 },
      loadFacilities: async () => ({ facilities: [paris], region: 'fr', regions: ['fr'] }),
      loadRoadLines: async () => null,
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
    })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } }) // 상세
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 이동
    await sleep(5)
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('move')
    expect(plugin.snapshot().sketchMode).toBe('dots')
    expect(flat(allText(spec))).toContain('도로 약도 없음 · 직선 안내')
    expect(flat(allText(spec))).not.toContain('약도 · 안내 아님')
  })

  it('선택 시설은 인덱스가 아니라 id 로 고정 — 걸어가며 순서가 바뀌어도 대상이 바뀌지 않는다', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1, F3])
    await plugin.start()
    await sleep(5)
    // 처음엔 F1 이 100m 로 1위 → 상세 열기
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(plugin.snapshot().selected).toBe('osm:n1')
    expect(textOf(plugin.buildSpec(), 'detailCard')).toContain('부산역 화장실')
    // 서쪽으로 150m 이동 → 이제 F3 이 더 가까워 순서가 뒤집힌다
    fb.loc({ latitude: 35.1152, longitude: 129.04055, heading: 270, timestamp: NOW.getTime() })
    await sleep(15)
    expect(allText(plugin.buildSpec())).toContain('부산역 화장실') // 대상 유지
    expect(allText(plugin.buildSpec())).not.toContain('서면 화장실')
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 이동 화면
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'bodyName')).toBe('부산역 화장실')
    expect(textOf(spec, 'dirState')).toBe('이동 중')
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
    expect(after[0]).toBe('45m · 부산역 화장실 · 열림 · 무료')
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
      lang: 'ko', now: () => NOW, unlockDelayMs: 1, imageMinIntervalMs: 0,
    })
    await plugin.start()
    await sleep(5)
    expect(plugin.snapshot().view).toBe('message')
    expect(plugin.snapshot().entries).toBe(0)
    expect(flat(allText(plugin.buildSpec()))).toContain('1.5km 안에 화장실이 없습니다')
    expect(flat(allText(plugin.buildSpec()))).toContain('탭: 5km까지 검색')
    // 먼 시설이 목록에 자동으로 들어오지 않았다
    expect(plugin.snapshot().view).not.toBe('list')
    // 탭 → 5km 확장 → 먼 시설이 있으니 5.5km 면 제외, 다시 "5km 안에도 없음"
    const r = await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    expect(r).toBe('expanded')
    expect(radii).toContain(5000)
    expect(flat(allText(plugin.buildSpec()))).toContain('5km 안에도 화장실이 없습니다')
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
    expect(flat(allText(plugin.buildSpec()))).toContain('고객 전용')
  })

  it('휠체어 limited → "휠체어 제한 이용"으로 구분 표시', async () => {
    const lim = fac({ id: 'osm:lim', lat: 35.1152, lon: 129.0433, name: '제한 화장실', wheelchair: 'limited', fee: null })
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [lim])
    await plugin.start()
    expect(plugin.buildSpec().list!.items[0]).toBe('100m · 제한 화장실 · 열림 · 휠체어 제한')
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    const detail = flat(allText(plugin.buildSpec()))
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
    await sleep(10)
    expect(fb.calls.image.filter((x) => x.containerID !== CID.loadingArt)).toHaveLength(2) // dial + dots sketch (+ 로딩 핀 아트 1장)
    expect(fb.calls.image.filter((x) => x.containerID === CID.loadingArt)).toHaveLength(1)
  })

  it('상세 상태 문구는 실측 폭으로 줄바꿈되어 잘리지 않는다 (English)', async () => {
    const enFac = fac({ id: 'osm:en', lat: 35.1152, lon: 129.0433, name: 'Station toilet', opening_hours: 'Mo-Su 06:00-22:00', fee: 'no', wheelchair: 'yes' })
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [enFac], { lang: 'en' })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    const spec = plugin.buildSpec()
    const body = textOf(spec, 'detailBody')
    expect(flat(body)).toContain('Hours-based open')
    expect(body).not.toContain('…')
    expect(body.split('\n').every((line) => line.length > 0)).toBe(true)
    expect(textOf(spec, 'detailCredit')).toContain('© OpenStreetMap contributors (ODbL)')
  })
})

describe('buildSpec 계약 — G2 한도(★)', () => {
  it('모든 화면: 텍스트 ≤ 999B, 컨테이너 수 한도, 캡처 정확히 1개, zOrderIndex 전부·유일, SDK 페이지 검증 통과', async () => {
    const fb = fakeBridge()
    const longName = '아주 아주 긴 이름의 공공 화장실 시설 이름 테스트용 시설명입니다 '.repeat(4).trim()
    const f = fac({ id: 'osm:long', lat: 35.1152, lon: 129.0433, name: longName, opening_hours: 'Mo-Fr 06:00-22:00; Sa,Su 08:00-20:00', fee: 'yes', wheelchair: 'limited', access: 'customers', changing_table: 'yes' })
    for (const lang of ['ko', 'en', 'ja']) {
      const plugin = makePlugin(fb, [f], { lang })
      await plugin.start()
      await sleep(5)
      const pages: PageSpec[] = []
      pages.push(plugin.buildSpec()) // 로딩은 이미 지나 list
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
        // zOrderIndex: 전부 지정·유일
        const zs = [...page.textObject, ...page.listObject, ...page.imageObject].map((c: any) => c.zOrderIndex)
        expect(zs.every((z: any) => typeof z === 'number')).toBe(true)
        expect(new Set(zs).size).toBe(zs.length)
        // SDK 자체 검증(zOrder·textColor·메뉴) 통과
        const payload = toPagePayload(page) as any
        expect(validateEvenHubPageContainer(payload)).toEqual({ valid: true })
        for (const t of page.textObject as any[]) {
          expect(utf8ByteLength(t.content)).toBeLessThanOrEqual(999)
          expect(t.content).not.toMatch(/[\u{1F000}-\u{1FAFF}]/u)
          expect(t.xPosition).toBeGreaterThanOrEqual(0)
          expect(t.xPosition + t.width).toBeLessThanOrEqual(576)
          expect(t.yPosition + t.height).toBeLessThanOrEqual(288)
          if (t.textColor != null) {
            expect(t.textColor).toBeGreaterThanOrEqual(0)
            expect(t.textColor).toBeLessThanOrEqual(4)
          }
        }
        for (const l of page.listObject as any[]) {
          expect(l.itemContainer.itemCount).toBeLessThanOrEqual(20)
          expect(l.itemContainer.itemCount).toBeLessThanOrEqual(5)
          for (const it of l.itemContainer.itemName) expect(utf8ByteLength(it)).toBeLessThanOrEqual(63)
        }
        for (const im of page.imageObject as any[]) {
          expect(im.width).toBeGreaterThanOrEqual(20)
          expect(im.width).toBeLessThanOrEqual(288)
          expect(im.height).toBeGreaterThanOrEqual(20)
          expect(im.height).toBeLessThanOrEqual(144)
        }
      }
      plugin.stop()
    }
  })

  it('롤백 플래그: largeArrow=false → v0.2.1 이동 화면(글리프 화살표·약도 중앙·컨테이너 3개)', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1], { flags: { largeArrow: false } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const spec = plugin.buildSpec()
    expect(spec.kind).toBe('move')
    expect(spec.images).toEqual([expect.objectContaining({ name: 'sketch', x: 144, y: 48, w: 288, h: 144 })])
    expect(textOf(spec, 'moveTop').split('\n')[0]).toBe('→ 100m · 진행 방향')
    expect(textOf(spec, 'moveBottom')).toContain('약도 · 안내 아님')
    await sleep(10)
    // v1.4.0 — 첫 화면 준비 상태(INITIALIZING): dots 빈 프레임은 보내지 않고 도로 도착 뒤 F2 1장만 전송 · v0.5.3 로딩 핀 아트 포함 총 2장
    expect(fb.calls.image).toHaveLength(2)
    expect(fb.calls.image.filter((x) => x.containerID !== CID.loadingArt)).toHaveLength(1)
  })

  it('롤백 플래그: headingUp=false → heading 이 있어도 항상 north-up·절대 방위', async () => {
    const fb = fakeBridge()
    const plugin = makePlugin(fb, [F1], { flags: { headingUp: false } })
    await plugin.start()
    await sleep(5)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    const spec = plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('동')
    expect(textOf(spec, 'dirBasis')).toBe('북쪽 기준')
    expect(plugin.snapshot().heading).toBeNull()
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

  it('toSdkPage — 컨테이너 수·컨테이너 ID·zOrderIndex 자동 부여, menuObject 포함', () => {
    const p = toSdkPage({
      kind: 'move',
      texts: [
        { id: 1, name: 'moveTop', x: 0, y: 0, w: 576, h: 56, content: 'a', capture: true },
        { id: 3, name: 'moveBottom', x: 0, y: 200, w: 576, h: 88, content: 'b' },
      ],
      images: [{ id: 2, name: 'sketch', x: 144, y: 56, w: 288, h: 144 }],
      menu: [{ id: 1, name: '새로고침' }],
    })
    expect(p.containerTotalNum).toBe(3)
    expect(p.imageObject).toHaveLength(1)
    expect(p.textObject).toHaveLength(2)
    expect(p.listObject).toHaveLength(0)
    expect(p.menuObject.menuItems).toHaveLength(1)
    expect(p.menuObject.menuItems![0]).toMatchObject({ itemName: '새로고침', itemID: 1 })
    expect([...(p.textObject as any[]), ...(p.imageObject as any[])].map((x) => x.zOrderIndex)).toEqual([0, 1, 2])
  })

  it('arrivalState — 정확도가 나쁘면 도착 단정 대신 near', () => {
    expect(arrivalState(15, 10)).toBe('arrived')
    expect(arrivalState(15, 100)).toBe('near')
    expect(arrivalState(25, 0)).toBe('near')
    expect(arrivalState(120, 10)).toBe('approach')
    expect(arrivalState(60, 50)).toBe('approach') // v0.7.1 F-02 — 나쁜 정확도로 감산하지 않는다
  })
})

export const _unused: PluginEventResult = 'ignored'
