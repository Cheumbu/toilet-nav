/**
 * G2 안경 표시 계층(Even Hub Plugin) — "폰이 계산·안경은 표시".
 *
 * 화면 흐름: 목록(가까운 순) → 상세 → 이동(화살표 + 거리 + 도로 약도) → `도착 · 주변 확인`
 *  - **어느 화면에서든 더블탭 → shutDownPageContainer(1) 로 종료**(목록·상세·이동·로딩·오류).
 *  - 목록: 탭 → 상세. 상세: 탭 → 이동, 길게 → 목록. 이동: 탭 → 상세(뒤로).
 *  - 선택한 시설은 인덱스가 아니라 **시설 id** 로 고정 — 걸어가며 순서가 바뀌어도 대상이 바뀌지 않는다.
 *  - 한국 우선 베타: 위치가 한국으로 신뢰성 있게 판정될 때만 검색하고, 아니면 "아직 지원 전인 지역" 안내.
 *  - 위치 없음 → 부산역 같은 기본 지역으로 대체하지 않고 "위치를 찾을 수 없음" 안내(탭: 재시도).
 *  - 반경 1.5km 안에 없으면 "주변에 없음" 안내 — 장거리 자동 추천 없음(탭해야 5km 로 확장).
 *  - 출처 표시: 상세 화면에 `© OpenStreetMap contributors (ODbL)` + (서울이면) `서울: 공공누리 제1유형`.
 *  - 위치는 브리지(getAppLocation/startAppLocationUpdates)에서 받아 메모리에서만 쓴다(저장 0).
 */
import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk'
import { EXPANDED_SEARCH_RADIUS_M, NEARBY_SEARCH_RADIUS_M, SKETCH_HEIGHT, SKETCH_WIDTH } from '../config.ts'
import type { DisplayFacility } from '../core/dedupe.ts'
import { bearingDeg, haversineM, headingIsFresh } from '../core/geo.ts'
import { sortByDistance, type NearbyFacility } from '../core/pack.ts'
import { buildSketchModel, type RoadLine, type SketchModel } from '../core/roads.ts'
import { glassesLanguage, t, type MessageKey } from '../i18n/index.ts'
import { isKorea } from '../data/loader.ts'
import { sketchRawBytes } from './sketch.ts'
import { guardText } from './text-guard.ts'
import { buildDetailLines, buildListRows, buildMoveFooter, buildMoveHeader, isExcludedAccess } from './view.ts'

export interface AppLocationLike {
  latitude: number
  longitude: number
  accuracy?: number
  heading?: number
  timestamp?: number | string
}

export interface GlassesBridgeLike {
  createStartUpPageContainer(container: unknown): Promise<unknown>
  rebuildPageContainer(container: unknown): Promise<boolean>
  textContainerUpgrade(container: unknown): Promise<boolean>
  updateImageRawData?(data: unknown): Promise<unknown>
  onEvenHubEvent(callback: (event: any) => void): () => void
  shutDownPageContainer?(exitMode?: number): Promise<boolean>
  getAppLocation?(options?: unknown): Promise<AppLocationLike | null>
  startAppLocationUpdates?(options?: unknown): Promise<boolean>
  stopAppLocationUpdates?(): Promise<boolean>
  onAppLocationChanged?(cb: (loc: AppLocationLike) => void): () => void
}

export interface LoadedFacilities {
  facilities: DisplayFacility[]
  region: string | null
}

export interface ToiletPluginDeps {
  bridge: GlassesBridgeLike
  /** 주변 시설(레이어 로더 결과 — 표시 묶음 포함). radiusM 반경 기준. */
  loadFacilities: (lat: number, lon: number, radiusM?: number) => Promise<LoadedFacilities>
  /** 약도 도로선(현재 위치 주변). null/실패 → 점 약도 fallback */
  loadRoadLines?: (lat: number, lon: number) => Promise<RoadLine[] | null>
  lang?: string
  now?: () => Date
  imperial?: boolean
  unlockDelayMs?: number
  /** 기본 검색 반경(m) — 이 안에 없으면 자동 확장하지 않는다 */
  radiusM?: number
  /** 사용자가 눌러 확장할 때의 반경(m) */
  expandedRadiusM?: number
  /** 재그리기 최소 이동 거리(m) — 25m */
  redrawDistanceM?: number
  /** 이만큼 이동하면 현재 팩 범위를 벗어난 것으로 보고 다시 받는다(m) — 600m */
  reloadDistanceM?: number
  /** 테스트용: 초기 위치 주입 */
  initialLocation?: AppLocationLike | null
}

export type PluginView = 'loading' | 'list' | 'detail' | 'move' | 'message'
export type PluginEventResult = 'ignored' | 'locked' | 'opened' | 'moved' | 'back' | 'exited' | 'retried' | 'updated' | 'rendered' | 'expanded'

interface TextSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  content: string
  capture?: boolean
}

interface ListSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  items: string[]
}

interface ImageSpec {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
}

interface PageSpec {
  kind: 'list' | 'text' | 'move'
  texts: TextSpec[]
  list?: ListSpec
  image?: ImageSpec
}

const CONTAINER = { list: 2, image: 2, moveTop: 1, moveBottom: 3, body: 1, header: 1, hint: 3 }

export function resolveListEventIndex(rawIndex: unknown, rowCount: number): number | null {
  if (rowCount <= 0) return null
  if (rawIndex === undefined || rawIndex === null) return 0
  if (typeof rawIndex !== 'number' || !Number.isInteger(rawIndex)) return null
  if (rawIndex < 0 || rawIndex >= rowCount) return null
  return rawIndex
}

export function toSdkPage(spec: PageSpec) {
  const textObject = spec.texts.map(
    (tx) =>
      new TextContainerProperty({
        xPosition: tx.x,
        yPosition: tx.y,
        width: tx.w,
        height: tx.h,
        containerID: tx.id,
        containerName: tx.name,
        isEventCapture: tx.capture ? 1 : 0,
        content: tx.content,
      }),
  )
  const listObject = spec.list
    ? [
        new ListContainerProperty({
          xPosition: spec.list.x,
          yPosition: spec.list.y,
          width: spec.list.w,
          height: spec.list.h,
          containerID: spec.list.id,
          containerName: spec.list.name,
          isEventCapture: 1,
          itemContainer: new ListItemContainerProperty({
            itemCount: spec.list.items.length,
            itemName: spec.list.items,
            isItemSelectBorderEn: 1,
          }),
        }),
      ]
    : []
  const imageObject = spec.image
    ? [
        new ImageContainerProperty({
          xPosition: spec.image.x,
          yPosition: spec.image.y,
          width: spec.image.w,
          height: spec.image.h,
          containerID: spec.image.id,
          containerName: spec.image.name,
        }),
      ]
    : []
  return { containerTotalNum: textObject.length + listObject.length + imageObject.length, textObject, listObject, imageObject }
}

export class ToiletGlassesPlugin {
  private bridge: GlassesBridgeLike
  private deps: ToiletPluginDeps
  private lang: string
  private now: () => Date
  private unlockDelayMs: number
  private radiusM: number
  private expandedRadiusM: number
  private redrawDistanceM: number
  private reloadDistanceM: number

  private started = false
  private unsubscribers: Array<() => void> = []
  private created = false
  private locked = false
  private unlockTimer: ReturnType<typeof setTimeout> | null = null
  private lastSpec: PageSpec | null = null

  private view: PluginView = 'loading'
  private location: AppLocationLike | null = null
  private facilities: DisplayFacility[] = []
  private entries: Array<NearbyFacility<DisplayFacility>> = []
  private loadedCenter: { lat: number; lon: number } | null = null
  private region: string | null = null
  private searchRadiusM: number
  private expanded = false
  private selectedId: string | null = null
  private selectedFacility: DisplayFacility | null = null
  private messageMain: MessageKey = 'loading'
  private messageSub: MessageKey | null = null
  private messageAction: 'retry' | 'expand' = 'retry'
  private sketch: SketchModel | null = null
  private sketchKey = ''
  private requestSeq = 0

  constructor(deps: ToiletPluginDeps) {
    this.deps = deps
    this.bridge = deps.bridge
    this.lang = deps.lang ?? 'en'
    this.now = deps.now ?? (() => new Date())
    this.unlockDelayMs = deps.unlockDelayMs ?? 400
    this.radiusM = deps.radiusM ?? NEARBY_SEARCH_RADIUS_M
    this.expandedRadiusM = deps.expandedRadiusM ?? EXPANDED_SEARCH_RADIUS_M
    this.redrawDistanceM = deps.redrawDistanceM ?? 25
    this.reloadDistanceM = deps.reloadDistanceM ?? 600
    this.searchRadiusM = this.radiusM
  }

  snapshot() {
    return {
      view: this.view, created: this.created, locked: this.locked,
      location: this.location, entries: this.entries.length, selected: this.selectedId,
      sketchMode: this.sketch?.mode ?? null,
      messageLines: this.messageLines(),
      lastKind: this.lastSpec?.kind ?? null,
      region: this.region, expanded: this.expanded, searchRadiusM: this.searchRadiusM,
    }
  }

  private langOf() {
    return glassesLanguage(this.lang)
  }

  private messageLines(): string[] {
    const lines = [t(this.langOf(), this.messageMain)]
    if (this.messageSub) lines.push(t(this.langOf(), this.messageSub))
    return lines
  }

  private showMessage(main: MessageKey, sub: MessageKey | null, action: 'retry' | 'expand' = 'retry'): void {
    this.messageMain = main
    this.messageSub = sub
    this.messageAction = action
    this.view = 'message'
  }

  /** 시작 — createStartUpPageContainer 는 정확히 1회 호출 */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.unsubscribers.push(this.bridge.onEvenHubEvent((ev) => void this.handleEvent(ev)))
    if (this.bridge.onAppLocationChanged) {
      this.unsubscribers.push(this.bridge.onAppLocationChanged((loc) => void this.onLocation(loc)))
    }
    this.location = this.deps.initialLocation ?? null
    this.view = 'loading'
    await this.renderPage()
    try {
      if (!this.location && this.bridge.getAppLocation) {
        const loc = await this.bridge.getAppLocation({ timeoutMs: 4000 })
        if (loc) this.location = loc
      }
      if (this.bridge.startAppLocationUpdates) {
        await this.bridge.startAppLocationUpdates({ intervalMs: 1000, distanceFilter: 5 }).catch(() => false)
      }
    } catch {
      // 위치 실패는 아래에서 메시지로 안내
    }
    if (!this.location) {
      this.showMessage('locationUnavailable', 'locationUnavailableSub')
      await this.renderPage()
      return
    }
    await this.loadAndRenderList()
  }

  stop(): void {
    for (const u of this.unsubscribers) {
      try {
        u()
      } catch {
        /* ignore */
      }
    }
    this.unsubscribers = []
    if (this.unlockTimer) clearTimeout(this.unlockTimer)
    this.unlockTimer = null
    void this.bridge.stopAppLocationUpdates?.().catch(() => false)
  }

  private lockFor(delayMs: number = this.unlockDelayMs): void {
    this.locked = true
    if (this.unlockTimer) clearTimeout(this.unlockTimer)
    this.unlockTimer = setTimeout(() => {
      this.unlockTimer = null
      this.locked = false
    }, delayMs)
  }

  /** 위치가 한국으로 신뢰성 있게 판정되는가 — 상자 밖이거나 정확도가 너무 나쁘면 false */
  private reliablyInKorea(loc: AppLocationLike): boolean {
    if (!isKorea(loc.latitude, loc.longitude)) return false
    const acc = loc.accuracy
    if (acc != null && Number.isFinite(acc) && acc > 50_000) return false
    return true
  }

  private async loadAndRenderList(): Promise<void> {
    const loc = this.location
    if (!loc) {
      this.showMessage('locationUnavailable', 'locationUnavailableSub')
      await this.renderPage()
      return
    }
    const gen = ++this.requestSeq
    if (!this.reliablyInKorea(loc)) {
      this.region = null
      this.entries = []
      this.showMessage('koreaOnly', 'koreaOnlySub')
      await this.renderPage()
      return
    }
    try {
      const res = await this.deps.loadFacilities(loc.latitude, loc.longitude, this.searchRadiusM)
      if (gen !== this.requestSeq) return // 늦게 온 옛 응답은 버린다
      this.region = res.region
      if (res.region !== 'kr') {
        this.entries = []
        this.showMessage('koreaOnly', 'koreaOnlySub')
        await this.renderPage()
        return
      }
      this.facilities = res.facilities.filter((f) => !isExcludedAccess(f))
      this.loadedCenter = { lat: loc.latitude, lon: loc.longitude }
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (this.entries.length === 0) {
        if (!this.expanded) {
          this.showMessage('noNearby', 'noNearbySub', 'expand')
        } else {
          this.showMessage('noNearbyAll', 'noNearbyAllSub', 'retry')
        }
        await this.renderPage()
        return
      }
      this.view = 'list'
    } catch {
      if (gen !== this.requestSeq) return
      this.entries = []
      this.showMessage('loadError', 'loadErrorSub')
    }
    await this.renderPage()
  }

  private selectedEntry(): NearbyFacility<DisplayFacility> | null {
    const f = this.selectedFacility
    const loc = this.location
    if (!f || !loc) return null
    return {
      facility: f,
      distanceM: haversineM(loc.latitude, loc.longitude, f.lat, f.lon),
      bearingDeg: bearingDeg(loc.latitude, loc.longitude, f.lat, f.lon),
    }
  }

  private async onLocation(loc: AppLocationLike): Promise<void> {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    const prev = this.location
    this.location = loc
    const moved = prev ? haversineM(prev.latitude, prev.longitude, loc.latitude, loc.longitude) : Infinity
    if (moved < this.redrawDistanceM) return

    // 현재 팩 범위를 벗어날 만큼 이동 → 다시 받기(세대 번호로 옛 응답 무시)
    if (this.loadedCenter && haversineM(this.loadedCenter.lat, this.loadedCenter.lon, loc.latitude, loc.longitude) >= this.reloadDistanceM) {
      // 선택 고정: selectedId/selectedFacility 는 건드리지 않는다
      if (this.view === 'detail' || this.view === 'move') {
        // 이동 화면이면 대상을 유지한 채 새 위치로 거리만 갱신하고, 목록 데이터는 백그라운드로 다시 받는다
        const entry = this.selectedEntry()
        if (entry && this.view === 'move') await this.prepareSketch(entry)
        await this.renderPage()
        void this.reloadAroundNewLocation()
        return
      }
      if (this.view === 'list') {
        await this.reloadAroundNewLocation()
        return
      }
      return
    }

    if (this.view === 'list') {
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      await this.renderPage()
    } else if (this.view === 'detail' || this.view === 'move') {
      // 재정렬은 하되, 선택 대상은 id 로 고정된 selectedFacility 를 그대로 쓴다
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (!this.selectedFacility) return
      const entry = this.selectedEntry()
      if (!entry) return
      if (this.view === 'move') await this.prepareSketch(entry)
      await this.renderPage()
    }
  }

  /** 새 위치 주변을 다시 받아 목록만 갱신(상세·이동 화면이면 entries 만 교체) */
  private async reloadAroundNewLocation(): Promise<void> {
    const loc = this.location
    if (!loc) return
    const gen = ++this.requestSeq
    try {
      const res = await this.deps.loadFacilities(loc.latitude, loc.longitude, this.searchRadiusM)
      if (gen !== this.requestSeq) return
      if (res.region !== 'kr') return
      this.region = res.region
      this.facilities = res.facilities.filter((f) => !isExcludedAccess(f))
      this.loadedCenter = { lat: loc.latitude, lon: loc.longitude }
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (this.view === 'list') {
        if (this.entries.length === 0) {
          this.showMessage(this.expanded ? 'noNearbyAll' : 'noNearby', this.expanded ? 'noNearbyAllSub' : 'noNearbySub', this.expanded ? 'retry' : 'expand')
        }
        await this.renderPage()
      }
    } catch {
      /* 재시도 실패는 현재 화면 유지 */
    }
  }

  /** 메시지 화면에서 단일 탭 — 재시도 또는 반경 확장 */
  async retry(): Promise<PluginEventResult> {
    if (this.view === 'message' && this.messageAction === 'expand' && !this.expanded) {
      this.expanded = true
      this.searchRadiusM = this.expandedRadiusM
      await this.loadAndRenderList()
      return 'expanded'
    }
    if (!this.location) {
      try {
        const loc = await this.bridge.getAppLocation?.({ timeoutMs: 4000 })
        if (loc) this.location = loc
      } catch {
        /* ignore */
      }
    }
    if (!this.location) {
      this.showMessage('locationUnavailable', 'locationUnavailableSub')
      await this.renderPage()
      return 'ignored'
    }
    await this.loadAndRenderList()
    return 'retried'
  }

  private async openDetail(index: number): Promise<void> {
    const e = this.entries[index]
    if (!e) return
    this.selectedId = e.facility.id
    this.selectedFacility = e.facility
    this.view = 'detail'
    await this.renderPage()
  }

  private async prepareSketch(entry: NearbyFacility<DisplayFacility>): Promise<void> {
    const loc = this.location!
    const center = { lat: loc.latitude, lon: loc.longitude }
    const target = { lat: entry.facility.lat, lon: entry.facility.lon }
    let lines: RoadLine[] | null = null
    try {
      lines = this.deps.loadRoadLines ? await this.deps.loadRoadLines(center.lat, center.lon) : null
    } catch {
      lines = null
    }
    this.sketch = buildSketchModel({
      center, self: center, target, lines, width: SKETCH_WIDTH, height: SKETCH_HEIGHT, spanM: 500,
    })
    this.sketchKey = `${Math.round(loc.latitude * 1e4)}_${Math.round(loc.longitude * 1e4)}_${entry.facility.id}`
  }

  private async openMove(): Promise<void> {
    const entry = this.selectedEntry()
    if (!entry) return
    await this.prepareSketch(entry)
    this.view = 'move'
    await this.renderPage()
  }

  private async goBack(): Promise<PluginEventResult> {
    if (this.view === 'move') {
      this.view = 'detail'
      await this.renderPage()
      return 'back'
    }
    if (this.view === 'detail') {
      this.view = 'list'
      await this.renderPage()
      return 'back'
    }
    return 'ignored'
  }

  private async exit(): Promise<PluginEventResult> {
    try {
      await this.bridge.shutDownPageContainer?.(1)
    } catch {
      /* ignore */
    }
    return 'exited'
  }

  /** Even Hub 이벤트 처리(탭/더블탭/길게) — 더블탭은 어느 화면에서든 종료 */
  async handleEvent(event: any): Promise<PluginEventResult> {
    if (!event) return 'ignored'
    const listEvent = event.listEvent
    const textEvent = event.textEvent
    const sys = event.sysEvent
    const typeOf = (e: any) => e.eventType ?? OsEventTypeList.CLICK_EVENT
    if (this.locked) return 'locked'

    // 전역 규칙: 어느 화면이든 더블탭 → 종료(확인 대화상자, exitMode 1)
    const anyEvent = listEvent ?? textEvent ?? sys
    if (anyEvent && typeOf(anyEvent) === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.exit()

    if (listEvent) {
      if (this.view !== 'list') return 'ignored'
      if (typeOf(listEvent) !== OsEventTypeList.CLICK_EVENT) return 'ignored'
      const idx = resolveListEventIndex(listEvent.currentSelectItemIndex, this.entries.length)
      if (idx == null) return 'ignored'
      await this.openDetail(idx)
      return 'opened'
    }
    if (textEvent || sys) {
      const type = typeOf(textEvent ?? sys)
      if (this.view === 'message') {
        if (type === OsEventTypeList.CLICK_EVENT) return this.retry()
        return 'ignored'
      }
      if (this.view === 'detail') {
        if (type === OsEventTypeList.LONG_PRESS_EVENT) return this.goBack() // 길게: 목록
        if (type === OsEventTypeList.CLICK_EVENT) {
          await this.openMove()
          return 'moved'
        }
        return 'ignored'
      }
      if (this.view === 'move') {
        if (type === OsEventTypeList.CLICK_EVENT) return this.goBack() // 탭: 뒤로(상세)
        return 'ignored'
      }
      return 'ignored'
    }
    return 'ignored'
  }

  // ------------------------------------------------------------------------- page build
  private opts() {
    const loc = this.location
    const fresh = headingIsFresh(loc, this.now().getTime())
    return {
      lang: this.lang,
      now: this.now(),
      imperial: this.deps.imperial,
      headingFresh: fresh,
      headingDeg: fresh ? loc?.heading ?? null : null,
      accuracyM: loc?.accuracy ?? 0,
    }
  }

  buildSpec(): PageSpec {
    const lang = this.langOf()
    if (this.view === 'loading') {
      return {
        kind: 'text',
        texts: [{ id: CONTAINER.body, name: 'body', x: 0, y: 0, w: 576, h: 288, content: guardText(t(lang, 'loading')), capture: true }],
      }
    }
    if (this.view === 'message') {
      return {
        kind: 'text',
        texts: [{ id: CONTAINER.body, name: 'body', x: 0, y: 0, w: 576, h: 288, content: guardText(this.messageLines().join('\n')), capture: true }],
      }
    }
    if (this.view === 'list') {
      const rows = buildListRows(this.entries, this.opts(), 6)
      return {
        kind: 'list',
        texts: [
          { id: CONTAINER.header, name: 'header', x: 0, y: 0, w: 576, h: 40, content: guardText(t(lang, 'listTitle'), { maxBytes: 120, maxLines: 1 }) },
          { id: CONTAINER.hint, name: 'hint', x: 0, y: 234, w: 576, h: 54, content: guardText(t(lang, 'hintList'), { maxBytes: 200, maxLines: 2 }) },
        ],
        list: { id: CONTAINER.list, name: 'list', x: 0, y: 44, w: 576, h: 188, items: rows.map((r) => guardText(r, { maxBytes: 120, wrap: false })) },
      }
    }
    const entry = this.selectedEntry()
    if (this.view === 'detail' && entry) {
      const lines = buildDetailLines(entry, this.opts())
      return {
        kind: 'text',
        texts: [{ id: CONTAINER.body, name: 'body', x: 0, y: 0, w: 576, h: 288, content: guardText(lines.join('\n')), capture: true }],
      }
    }
    if (this.view === 'move' && entry) {
      const head = buildMoveHeader(entry, this.opts())
      const footer = buildMoveFooter(entry, this.opts())
      return {
        kind: 'move',
        texts: [
          { id: CONTAINER.moveTop, name: 'moveTop', x: 0, y: 0, w: 576, h: 48, content: guardText(`${head.top}\n${head.sub}`, { maxBytes: 300, maxLines: 2 }), capture: true },
          { id: CONTAINER.moveBottom, name: 'moveBottom', x: 0, y: 192, w: 576, h: 96, content: guardText(footer.join('\n'), { maxBytes: 500 }) },
        ],
        image: { id: CONTAINER.image, name: 'sketch', x: (576 - SKETCH_WIDTH) / 2, y: 48, w: SKETCH_WIDTH, h: SKETCH_HEIGHT },
      }
    }
    return {
      kind: 'text',
      texts: [{ id: CONTAINER.body, name: 'body', x: 0, y: 0, w: 576, h: 288, content: guardText(t(lang, 'loading')), capture: true }],
    }
  }

  private specSignature(spec: PageSpec): string {
    return JSON.stringify({ k: spec.kind, t: spec.texts.map((x) => [x.id, x.content]), l: spec.list?.items ?? null, img: spec.image?.id ?? null })
  }

  private layoutSignature(spec: PageSpec): string {
    return JSON.stringify({ k: spec.kind, ids: spec.texts.map((x) => x.id), l: spec.list ? spec.list.items.length : null, img: spec.image?.id ?? null })
  }

  async renderPage(): Promise<void> {
    const spec = this.buildSpec()
    const page = toSdkPage(spec)
    if (!this.created) {
      await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer({ ...page, containerTotalNum: page.containerTotalNum }))
      this.created = true
      this.lastSpec = spec
    } else {
      const prev = this.lastSpec
      const layoutChanged = !prev || this.layoutSignature(prev) !== this.layoutSignature(spec)
      const listChanged = JSON.stringify(prev?.list?.items ?? null) !== JSON.stringify(spec.list?.items ?? null)
      if (layoutChanged || listChanged) {
        await this.bridge.rebuildPageContainer(new RebuildPageContainer({ ...page, containerTotalNum: page.containerTotalNum }))
        this.lockFor()
      } else if (prev) {
        for (const tx of spec.texts) {
          const old = prev.texts.find((o) => o.id === tx.id)
          if (!old || old.content !== tx.content) {
            try {
              await this.bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: tx.id, containerName: tx.name, content: tx.content }))
            } catch {
              /* ignore */
            }
          }
        }
      }
      this.lastSpec = spec
    }
    if (spec.image) await this.pushSketch()
  }

  private async pushSketch(): Promise<void> {
    if (!this.sketch || !this.bridge.updateImageRawData) return
    const raw = sketchRawBytes(this.sketch, SKETCH_WIDTH, SKETCH_HEIGHT)
    try {
      await this.bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: CONTAINER.image, containerName: 'sketch', imageData: raw }))
    } catch {
      /* 약도 전송 실패는 화면 텍스트로 계속 동작 */
    }
  }
}
