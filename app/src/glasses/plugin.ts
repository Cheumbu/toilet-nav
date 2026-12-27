/**
 * G2 안경 표시 계층(Even Hub Plugin) — "폰이 계산·안경은 표시".
 *
 * 화면 흐름: 목록(가까운 순) → 상세 → [이동](`↗ 120m` + 도로 약도 B안, 실패 시 점 약도) → `도착 · 주변 확인`
 *  - 루트(목록)에서 더블탭 → shutDownPageContainer(1) 로 앱 종료
 *  - 목록 행: `120m · 열림 · 무료` (열림/시간 미상/닫힘 구분, 무료·휠체어·기저귀는 태그 있을 때만)
 *  - 상세: 이름·방위/거리/상태·태그·운영시간·출처(서울시 상세 배지)
 *  - 이동: `↗ 120m` + 288×144 4-bit 약도 이미지(북쪽 고정) + `약도 · 안내 아님`
 *  - 위치는 브리지(getAppLocation/startAppLocationUpdates)에서 받아 메모리에서만 쓴다(저장 0)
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
import { SKETCH_HEIGHT, SKETCH_WIDTH } from '../config.ts'
import type { DisplayFacility } from '../core/dedupe.ts'
import { haversineM } from '../core/geo.ts'
import { sortByDistance, type NearbyFacility } from '../core/pack.ts'
import { buildSketchModel, type RoadLine, type SketchModel } from '../core/roads.ts'
import { glassesLanguage, t } from '../i18n/index.ts'
import { sketchRawBytes } from './sketch.ts'
import { guardText } from './text-guard.ts'
import { buildDetailLines, buildListRows, buildMoveFooter, buildMoveHeader } from './view.ts'

export interface AppLocationLike {
  latitude: number
  longitude: number
  accuracy?: number
  heading?: number
  timestamp?: number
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

export interface ToiletPluginDeps {
  bridge: GlassesBridgeLike
  /** 주변 시설(레이어 로더 결과 — 표시 묶음 포함) */
  loadFacilities: (lat: number, lon: number) => Promise<DisplayFacility[]>
  /** 약도 도로선(현재 위치 주변). null/실패 → 점 약도 fallback */
  loadRoadLines?: (lat: number, lon: number) => Promise<RoadLine[] | null>
  lang?: string
  now?: () => Date
  imperial?: boolean
  unlockDelayMs?: number
  radiusM?: number
  /** 재그리기 최소 이동 거리(m) — 20~30m */
  redrawDistanceM?: number
  /** 테스트용: 초기 위치 주입 */
  initialLocation?: AppLocationLike | null
}

export type PluginView = 'loading' | 'list' | 'detail' | 'move' | 'message'
export type PluginEventResult = 'ignored' | 'locked' | 'opened' | 'moved' | 'back' | 'exited' | 'retried' | 'updated' | 'rendered'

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
  private redrawDistanceM: number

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
  private selected = 0
  private messageLines: string[] = []
  private sketch: SketchModel | null = null
  private sketchKey = ''

  constructor(deps: ToiletPluginDeps) {
    this.deps = deps
    this.bridge = deps.bridge
    this.lang = deps.lang ?? 'en'
    this.now = deps.now ?? (() => new Date())
    this.unlockDelayMs = deps.unlockDelayMs ?? 400
    this.radiusM = deps.radiusM ?? 1500
    this.redrawDistanceM = deps.redrawDistanceM ?? 25
  }

  snapshot() {
    return {
      view: this.view, created: this.created, locked: this.locked,
      location: this.location, entries: this.entries.length, selected: this.selected,
      sketchMode: this.sketch?.mode ?? null, messageLines: [...this.messageLines],
      lastKind: this.lastSpec?.kind ?? null,
    }
  }

  private langOf() {
    return glassesLanguage(this.lang)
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
      this.messageLines = [t(this.langOf(), 'locationUnavailable'), t(this.langOf(), 'listEmpty')]
      this.view = 'message'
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

  private async loadAndRenderList(): Promise<void> {
    const loc = this.location!
    try {
      this.facilities = await this.deps.loadFacilities(loc.latitude, loc.longitude)
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.radiusM).slice(0, 30)
      if (this.entries.length === 0) {
        this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude).slice(0, 30)
      }
      if (this.entries.length === 0) {
        this.messageLines = [t(this.langOf(), 'listEmpty')]
        this.view = 'message'
      } else {
        this.view = 'list'
      }
    } catch {
      this.entries = []
      this.messageLines = [t(this.langOf(), 'loadError')]
      this.view = 'message'
    }
    await this.renderPage()
  }

  private async onLocation(loc: AppLocationLike): Promise<void> {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    const prev = this.location
    this.location = loc
    const moved = prev ? haversineM(prev.latitude, prev.longitude, loc.latitude, loc.longitude) : Infinity
    if (moved < this.redrawDistanceM) return
    if (this.view === 'list') {
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.radiusM).slice(0, 30)
      await this.renderPage()
    } else if (this.view === 'detail' || this.view === 'move') {
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.radiusM).slice(0, 30)
      const sel = this.entries[this.selected]
      if (!sel) return
      if (this.view === 'move') await this.prepareSketch(sel)
      await this.renderPage()
    }
  }

  async retry(): Promise<PluginEventResult> {
    if (!this.location) {
      try {
        const loc = await this.bridge.getAppLocation?.({ timeoutMs: 4000 })
        if (loc) this.location = loc
      } catch {
        /* ignore */
      }
    }
    if (!this.location) return 'ignored'
    await this.loadAndRenderList()
    return 'retried'
  }

  private async openDetail(index: number): Promise<void> {
    if (!this.entries[index]) return
    this.selected = index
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
    const entry = this.entries[this.selected]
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

  /** Even Hub 이벤트 처리(탭/더블탭) */
  async handleEvent(event: any): Promise<PluginEventResult> {
    if (!event) return 'ignored'
    const listEvent = event.listEvent
    const textEvent = event.textEvent
    const sys = event.sysEvent
    const typeOf = (e: any) => e.eventType ?? OsEventTypeList.CLICK_EVENT
    if (this.locked) return 'locked'

    if (listEvent) {
      if (this.view !== 'list') return 'ignored'
      const type = typeOf(listEvent)
      if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.exit()
      if (type !== OsEventTypeList.CLICK_EVENT) return 'ignored'
      const idx = resolveListEventIndex(listEvent.currentSelectItemIndex, this.entries.length)
      if (idx == null) return 'ignored'
      await this.openDetail(idx)
      return 'opened'
    }
    if (textEvent || sys) {
      const ev = textEvent ?? sys
      const type = typeOf(ev)
      if (this.view === 'message') {
        if (type === OsEventTypeList.CLICK_EVENT || type === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.retry()
        return 'ignored'
      }
      if (this.view === 'detail') {
        if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.goBack()
        if (type === OsEventTypeList.CLICK_EVENT) {
          await this.openMove()
          return 'moved'
        }
        return 'ignored'
      }
      if (this.view === 'move') {
        if (type === OsEventTypeList.DOUBLE_CLICK_EVENT || type === OsEventTypeList.CLICK_EVENT) return this.goBack()
        return 'ignored'
      }
      return 'ignored'
    }
    return 'ignored'
  }

  // ------------------------------------------------------------------------- page build
  private opts() {
    return {
      lang: this.lang,
      now: this.now(),
      imperial: this.deps.imperial,
      headingDeg: this.location?.heading ?? null,
      accuracyM: this.location?.accuracy ?? 0,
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
        texts: [{ id: CONTAINER.body, name: 'body', x: 0, y: 0, w: 576, h: 288, content: guardText(this.messageLines.join('\n')), capture: true }],
      }
    }
    if (this.view === 'list') {
      const rows = buildListRows(this.entries, this.opts(), 6)
      return {
        kind: 'list',
        texts: [
          { id: CONTAINER.header, name: 'header', x: 0, y: 0, w: 576, h: 40, content: guardText(t(lang, 'listTitle')) },
          { id: CONTAINER.hint, name: 'hint', x: 0, y: 248, w: 576, h: 36, content: guardText(t(lang, 'hintList'), { maxBytes: 200 }) },
        ],
        list: { id: CONTAINER.list, name: 'list', x: 0, y: 44, w: 576, h: 200, items: rows.map((r) => guardText(r, { maxBytes: 120, wrap: false })) },
      }
    }
    const entry = this.entries[this.selected]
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
          { id: CONTAINER.moveTop, name: 'moveTop', x: 0, y: 0, w: 576, h: 56, content: guardText(`${head.top}\n${head.sub}`, { maxBytes: 300 }), capture: true },
          { id: CONTAINER.moveBottom, name: 'moveBottom', x: 0, y: 204, w: 576, h: 84, content: guardText(footer.join('\n'), { maxBytes: 500 }) },
        ],
        image: { id: CONTAINER.image, name: 'sketch', x: (576 - SKETCH_WIDTH) / 2, y: 56, w: SKETCH_WIDTH, h: SKETCH_HEIGHT },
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
