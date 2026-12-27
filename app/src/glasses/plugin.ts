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
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk'
import {
  EXPANDED_SEARCH_RADIUS_M,
  HEADING_REDRAW_DEG,
  MOVE_REDRAW_DISTANCE_M,
  NEARBY_SEARCH_RADIUS_M,
  SKETCH_HEIGHT,
  SKETCH_WIDTH,
} from '../config.ts'
import { createPluginDiag, errorText, osEventLabel, type PluginDiag } from '../diag.ts'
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
  /** 진단 표시용(선택) — 로더 결과를 그대로 전달할 수 있다 */
  layersLoaded?: string[]
  sourcesUsed?: string[]
  errors?: string[]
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
  /** 다시 그리는 최소 이동 거리(m) — v0.2.1 기본 8m(마지막으로 그린 위치 기준으로 누적) */
  redrawDistanceM?: number
  /** 이동·상세 화면에서 방위가 이만큼(도) 바뀌면 거리 변화가 작아도 다시 그린다 — 기본 15° */
  headingRedrawDeg?: number
  /** 이만큼 이동하면 현재 팩 범위를 벗어난 것으로 보고 다시 받는다(m) — 600m */
  reloadDistanceM?: number
  /** 시작 화면(createStartUpPageContainer) 실패 시 총 시도 횟수(기본 3)와 간격(기본 400ms) */
  createRetryCount?: number
  createRetryDelayMs?: number
  /** 폰 진단 화면으로 상태 변화를 알린다(v0.2.1) */
  onDiag?: (diag: PluginDiag) => void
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

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 두 방위(도) 사이의 최소 각도(0~180) — 어느 쪽이 null 이면 0(변화 없음 취급) */
export function headingDeltaDeg(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return 0
  const d = Math.abs((((b - a) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

/** 시작 화면 생성 결과 코드 설명(진단 화면용) */
export function describeStartupResult(code: number | null): string {
  switch (code) {
    case 0:
      return '성공(0)'
    case 1:
      return 'invalid(1) — 컨테이너 구성이 잘못됨'
    case 2:
      return 'oversize(2) — 화면 크기 초과'
    case 3:
      return 'outOfMemory(3) — 안경 메모리 부족'
    default:
      return code == null ? '응답 없음' : `알 수 없는 코드(${code})`
  }
}

/** 안경 화면 요약(폰 진단용) — 그려진 페이지의 첫 줄/행 수 */
export function summarizeSpec(spec: PageSpec): string {
  if (spec.kind === 'list' && spec.list) return `${spec.list.items.length}줄`
  const first = spec.texts[0]?.content ?? ''
  const line = first.split('\n')[0] ?? ''
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

/** 페이지 → SDK 호출 본문 — 작동 중인 Even Hub 앱들처럼 이미지가 있을 때만 imageObject 를 넗는다 */
export function toPagePayload(page: ReturnType<typeof toSdkPage>) {
  const base = { containerTotalNum: page.containerTotalNum, textObject: page.textObject, listObject: page.listObject }
  return page.imageObject.length > 0 ? { ...base, imageObject: page.imageObject } : base
}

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
  private headingRedrawDeg: number
  private reloadDistanceM: number
  private createRetryCount: number
  private createRetryDelayMs: number

  private diag: PluginDiag = createPluginDiag()
  /** 마지막으로 화면에 그린 위치 — 이동 거리는 이 값 기준으로 누적한다 */
  private lastRenderedLoc: { lat: number; lon: number; heading: number | null } | null = null
  private pendingLocation: AppLocationLike | null = null
  private locationProcessing = false
  private sketchPushing = false
  private sketchDirty = false
  private pushedSketchKey = ''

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
    this.redrawDistanceM = deps.redrawDistanceM ?? MOVE_REDRAW_DISTANCE_M
    this.headingRedrawDeg = deps.headingRedrawDeg ?? HEADING_REDRAW_DEG
    this.reloadDistanceM = deps.reloadDistanceM ?? 600
    this.createRetryCount = Math.max(1, deps.createRetryCount ?? 3)
    this.createRetryDelayMs = deps.createRetryDelayMs ?? 400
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

  /** 폰 진단 화면용 상태 복사본(v0.2.1) */
  getDiagnostics(): PluginDiag {
    return { ...this.diag, errors: [...this.diag.errors] }
  }

  private publishDiag(): void {
    if (!this.deps.onDiag) return
    try {
      this.deps.onDiag({ ...this.diag, errors: [...this.diag.errors] })
    } catch {
      /* 진단 표시 실패는 앱 동작에 영향을 주지 않는다 */
    }
  }

  private recordError(where: string, e: unknown): void {
    const msg = `${where}: ${errorText(e)}`
    if (!this.diag.errors.includes(msg)) this.diag.errors.push(msg)
    if (this.diag.errors.length > 12) this.diag.errors.splice(0, this.diag.errors.length - 12)
    this.publishDiag()
  }

  /** heading 이 신선할 때만(>30초 아니면 null) 값 — 아니면 절대 방위(북쪽 고정) 기준 */
  private freshHeadingOf(loc: AppLocationLike | null): number | null {
    if (!loc) return null
    if (!headingIsFresh(loc, this.now().getTime())) return null
    const h = loc.heading
    return typeof h === 'number' && Number.isFinite(h) ? h : null
  }

  private noteLocationFix(loc: AppLocationLike): void {
    this.diag.location = 'ok'
    this.diag.locationError = null
    this.diag.locationAccuracyM =
      typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) ? loc.accuracy : this.diag.locationAccuracyM
    this.diag.locationUpdates++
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

  /** 시작 — createStartUpPageContainer 는 정확히 1회 호출(실패하면 재시도 후 폰 진단 화면에 오류를 남긴다) */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.unsubscribers.push(
      this.bridge.onEvenHubEvent((ev) => {
        void this.handleEvent(ev).catch((e) => this.recordError('handleEvent', e))
      }),
    )
    if (this.bridge.onAppLocationChanged) {
      this.unsubscribers.push(this.bridge.onAppLocationChanged((loc) => this.queueLocation(loc)))
    }
    this.location = this.deps.initialLocation ?? null
    if (this.location) this.noteLocationFix(this.location)
    this.view = 'loading'
    this.diag.view = 'loading'
    this.publishDiag()

    // 첫 화면(로딩) — 생성 결과 코드를 확인한다(0 이 아니면 재시도, 그래도 실패하면 폰 진단 화면이 오류를 보여 준다)
    const created = await this.renderPage()
    if (!created) return

    try {
      if (!this.location && this.bridge.getAppLocation) {
        const loc = await this.bridge.getAppLocation({ timeoutMs: 4000 })
        if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
          this.location = loc
          this.noteLocationFix(loc)
        }
      }
      if (this.bridge.startAppLocationUpdates) {
        const started = await this.bridge.startAppLocationUpdates({ intervalMs: 1000, distanceFilter: 5 }).catch((e) => {
          this.diag.locationError = errorText(e)
          return false
        })
        this.diag.locationUpdatesActive = started !== false
      }
    } catch (e) {
      // 위치 실패는 아래에서 메시지로 안내
      this.diag.locationError = errorText(e)
    }
    if (this.location) {
      this.diag.location = 'ok'
      this.publishDiag()
    } else {
      this.diag.location = 'unavailable'
      this.publishDiag()
      this.showMessage('locationUnavailable', 'locationUnavailableSub')
      await this.renderPage()
      return
    }
    await this.loadAndRenderList()
  }

  /**
   * 앱이 다시 포그라운드로 돌아왔을 때(v0.2.1) — Even Hub 문서: 백그라운드에서 위치 스트림이 끊길 수 있다.
   * 위치 갱신을 다시 구독하고, 현재 위치를 받아 지금 화면을 갱신한다.
   */
  async handleResume(): Promise<void> {
    if (!this.created) return
    try {
      if (this.bridge.startAppLocationUpdates) {
        const started = await this.bridge.startAppLocationUpdates({ intervalMs: 1000, distanceFilter: 5 }).catch((e) => {
          this.diag.locationUpdatesActive = false
          this.recordError('startAppLocationUpdates(resume)', e)
          return false
        })
        this.diag.locationUpdatesActive = started !== false
      }
      if (this.bridge.getAppLocation) {
        const loc = await this.bridge.getAppLocation({ timeoutMs: 4000 }).catch(() => null)
        if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) await this.onLocation(loc)
      }
      this.publishDiag()
    } catch (e) {
      this.recordError('handleResume', e)
    }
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

  /** 데이터 단계 진단 값 갱신(폰 진단 화면) */
  private noteDataResult(res: LoadedFacilities, radiusM: number): void {
    this.diag.dataFacilities = res.facilities.length
    const parts: string[] = [`시설 ${res.facilities.length}곳`, `반경 ${Math.round((radiusM / 1000) * 10) / 10}km`]
    if (res.region) parts.push(`지역 ${res.region}`)
    if (res.layersLoaded && res.layersLoaded.length > 0) parts.push(`레이어 ${res.layersLoaded.join('+')}`)
    if (res.sourcesUsed && res.sourcesUsed.length > 0) parts.push(`소스 ${res.sourcesUsed.join('+')}`)
    this.diag.dataDetail = parts.join(' · ')
    this.diag.dataError = res.errors && res.errors.length > 0 ? res.errors.join(' | ') : null
    this.diag.data = res.facilities.length === 0 ? 'empty' : 'ok'
  }

  private async loadAndRenderList(): Promise<void> {
    const loc = this.location
    if (!loc) {
      this.diag.data = 'skipped'
      this.diag.dataDetail = '위치가 없어 데이터를 요청하지 않았습니다'
      this.publishDiag()
      this.showMessage('locationUnavailable', 'locationUnavailableSub')
      await this.renderPage()
      return
    }
    const gen = ++this.requestSeq
    if (!this.reliablyInKorea(loc)) {
      this.region = null
      this.entries = []
      this.diag.data = 'skipped'
      this.diag.dataDetail = '위치가 한국으로 확인되지 않아 검색하지 않았습니다'
      this.publishDiag()
      this.showMessage('koreaOnly', 'koreaOnlySub')
      await this.renderPage()
      return
    }
    try {
      this.diag.data = 'pending'
      this.diag.dataDetail = `주변 ${Math.round(this.searchRadiusM / 100) / 10}km 데이터를 요청하는 중…`
      this.publishDiag()
      const res = await this.deps.loadFacilities(loc.latitude, loc.longitude, this.searchRadiusM)
      if (gen !== this.requestSeq) return // 늦게 온 옛 응답은 버린다
      this.region = res.region
      if (res.region !== 'kr') {
        this.entries = []
        this.diag.data = 'skipped'
        this.diag.dataDetail = `지역 ${res.region ?? '없음'} — 한국이 아니라 검색하지 않았습니다`
        this.publishDiag()
        this.showMessage('koreaOnly', 'koreaOnlySub')
        await this.renderPage()
        return
      }
      this.noteDataResult(res, this.searchRadiusM)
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
    } catch (e) {
      if (gen !== this.requestSeq) return
      this.entries = []
      this.diag.data = 'error'
      this.diag.dataError = errorText(e)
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

  /**
   * 위치 갱신 입구(v0.2.1) — 한 번에 하나씩 처리하고 그사이 들어온 값은 최신 것 하나로 합친다.
   * (위치 이벤트가 빠르게 겹칠 때 renderPage/약도 전송이 동시에 돌지 않게)
   */
  private queueLocation(loc: AppLocationLike): void {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    this.pendingLocation = loc
    if (this.locationProcessing) return
    this.locationProcessing = true
    void (async () => {
      try {
        while (this.pendingLocation) {
          const next = this.pendingLocation
          this.pendingLocation = null
          await this.onLocation(next)
        }
      } catch (e) {
        this.recordError('onLocation', e)
      } finally {
        this.locationProcessing = false
      }
    })()
  }

  private async onLocation(loc: AppLocationLike): Promise<void> {
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
    this.location = loc
    this.noteLocationFix(loc)
    this.publishDiag()

    // 마지막으로 **그린** 위치 기준으로 비교한다 — 5~7m 씩 오는 GPS 갱신이 누적되어 8m 이상이 되면 다시 그린다.
    const base = this.lastRenderedLoc
    const moved = base ? haversineM(base.lat, base.lon, loc.latitude, loc.longitude) : Infinity
    const headingChanged = base ? headingDeltaDeg(base.heading, this.freshHeadingOf(loc)) >= this.headingRedrawDeg : false
    const headingMatters = this.view === 'move' || this.view === 'detail'
    if (moved < this.redrawDistanceM && !(headingChanged && headingMatters)) return

    // 위치가 없다가 처음 위치가 들어오면(권한 허용 직후 등) 자동으로 다시 불러온다
    if (this.view === 'message') {
      if (this.messageMain === 'locationUnavailable' || this.messageMain === 'koreaOnly') await this.loadAndRenderList()
      return
    }

    // 현재 팩 범위를 벗어날 만큼 이동 → 다시 받기(세대 번호로 옛 응답 무시)
    if (this.loadedCenter && haversineM(this.loadedCenter.lat, this.loadedCenter.lon, loc.latitude, loc.longitude) >= this.reloadDistanceM) {
      // 선택 고정: selectedId/selectedFacility 는 건드리지 않는다
      if (this.view === 'detail' || this.view === 'move') {
        // 이동 화면이면 대상을 유지한 채 새 위치로 거리만 갱신하고, 목록 데이터는 백그라운드로 다시 받는다
        const entry = this.selectedEntry()
        if (entry && this.view === 'move') await this.prepareSketchIfNeeded(entry)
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
      if (this.view === 'move') await this.prepareSketchIfNeeded(entry)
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
      this.noteDataResult(res, this.searchRadiusM)
      this.publishDiag()
      this.facilities = res.facilities.filter((f) => !isExcludedAccess(f))
      this.loadedCenter = { lat: loc.latitude, lon: loc.longitude }
      this.entries = sortByDistance(this.facilities, loc.latitude, loc.longitude, this.searchRadiusM).slice(0, 30)
      if (this.view === 'list') {
        if (this.entries.length === 0) {
          this.showMessage(this.expanded ? 'noNearbyAll' : 'noNearby', this.expanded ? 'noNearbyAllSub' : 'noNearbySub', this.expanded ? 'retry' : 'expand')
        }
        await this.renderPage()
      }
    } catch (e) {
      /* 재시도 실패는 현재 화면 유지 */
      this.diag.dataError = errorText(e)
      this.publishDiag()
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
        if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
          this.location = loc
          this.noteLocationFix(loc)
          this.publishDiag()
        }
      } catch (e) {
        this.diag.locationError = errorText(e)
        this.publishDiag()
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

  private sketchKeyFor(loc: { latitude: number; longitude: number }, facilityId: string): string {
    return `${Math.round(loc.latitude * 1e4)}_${Math.round(loc.longitude * 1e4)}_${facilityId}`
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
    this.sketchKey = this.sketchKeyFor(loc, entry.facility.id)
  }

  /** 약도 재생성은 위치·대상이 바뀐 경우에만 — 방위만 바뀌었을 때는 텍스트(화살표)만 갱신한다 */
  private async prepareSketchIfNeeded(entry: NearbyFacility<DisplayFacility>): Promise<void> {
    const loc = this.location
    if (!loc) return
    const key = this.sketchKeyFor(loc, entry.facility.id)
    if (this.sketch && this.sketchKey === key) return
    await this.prepareSketch(entry)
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
    const evAny = listEvent ?? textEvent ?? sys
    this.diag.eventsReceived++
    this.diag.lastEvent = `${listEvent ? '목록' : textEvent ? '텍스트' : sys ? '시스템' : '기타'} · ${osEventLabel(evAny?.eventType ?? OsEventTypeList.CLICK_EVENT)}`
    this.publishDiag()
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

  /**
   * 시작 화면 생성(v0.2.1) — 반환 코드를 확인한다.
   * 0(success) 이 아니면 재시도하고, 그래도 실패하면 폰 진단 화면에 결과 코드·메시지를 남긴다.
   */
  private async createStartUpPage(page: ReturnType<typeof toSdkPage>): Promise<boolean> {
    const payload = new CreateStartUpPageContainer(toPagePayload(page))
    let lastCode: number | null = null
    let lastError: string | null = null
    for (let attempt = 1; attempt <= this.createRetryCount; attempt++) {
      this.diag.startupAttempts = attempt
      this.diag.startupResultCode = null
      this.diag.startupError = null
      this.diag.startup = 'pending'
      this.publishDiag()
      lastCode = null
      lastError = null
      try {
        const raw = await this.bridge.createStartUpPageContainer(payload)
        lastCode = StartUpPageCreateResult.normalize(raw)
        if (lastCode === StartUpPageCreateResult.success) {
          this.created = true
          this.diag.startup = 'ok'
          this.diag.startupResultCode = 0
          this.diag.startupContainerTotalNum = page.containerTotalNum
          this.diag.startupError = null
          this.publishDiag()
          return true
        }
      } catch (e) {
        lastError = errorText(e)
      }
      if (attempt < this.createRetryCount) await defaultSleep(this.createRetryDelayMs)
    }
    this.diag.startup = 'fail'
    this.diag.startupResultCode = lastCode
    this.diag.startupContainerTotalNum = page.containerTotalNum
    this.diag.startupError =
      lastError ?? `createStartUpPageContainer 실패 — ${describeStartupResult(lastCode)}`
    this.publishDiag()
    return false
  }

  async renderPage(): Promise<boolean> {
    const spec = this.buildSpec()
    const page = toSdkPage(spec)
    try {
      if (!this.created) {
        const ok = await this.createStartUpPage(page)
        if (!ok) return false
        this.lastSpec = spec
        this.pushedSketchKey = ''
      } else {
        const prev = this.lastSpec
        const layoutChanged = !prev || this.layoutSignature(prev) !== this.layoutSignature(spec)
        const listChanged = JSON.stringify(prev?.list?.items ?? null) !== JSON.stringify(spec.list?.items ?? null)
        if (layoutChanged || listChanged) {
          const rebuilt = await this.bridge.rebuildPageContainer(new RebuildPageContainer(toPagePayload(page)))
          if (rebuilt === false) this.recordError('rebuildPageContainer', 'false 반환')
          this.pushedSketchKey = ''
          this.lockFor()
        } else if (prev) {
          for (const tx of spec.texts) {
            const old = prev.texts.find((o) => o.id === tx.id)
            if (!old || old.content !== tx.content) {
              try {
                const upgraded = await this.bridge.textContainerUpgrade(
                  new TextContainerUpgrade({ containerID: tx.id, containerName: tx.name, content: tx.content }),
                )
                if (upgraded === false) this.recordError('textContainerUpgrade', `${tx.name} false 반환`)
              } catch (e) {
                this.recordError('textContainerUpgrade', e)
              }
            }
          }
        }
        this.lastSpec = spec
      }
      if (spec.image) await this.pushSketch()
    } catch (e) {
      this.recordError('renderPage', e)
      return false
    }
    const loc = this.location
    if (loc) this.lastRenderedLoc = { lat: loc.latitude, lon: loc.longitude, heading: this.freshHeadingOf(loc) }
    this.diag.renderCount++
    this.diag.view = this.view
    this.diag.glassesSummary = summarizeSpec(spec)
    this.publishDiag()
    return true
  }

  /**
   * 약도 이미지 전송 — updateImageRawData 는 동시 전송 금지(Even Hub 문서).
   * 전송 중 새 약도가 준비되면 끝난 뒤 최신 약도 한 번만 보낸다. 같은 약도는 다시 보내지 않는다.
   */
  private async pushSketch(): Promise<void> {
    if (!this.sketch || !this.bridge.updateImageRawData) return
    if (this.pushedSketchKey && this.pushedSketchKey === this.sketchKey) return
    if (this.sketchPushing) {
      this.sketchDirty = true
      return
    }
    this.sketchPushing = true
    try {
      do {
        this.sketchDirty = false
        const key = this.sketchKey
        const raw = sketchRawBytes(this.sketch, SKETCH_WIDTH, SKETCH_HEIGHT)
        await this.bridge.updateImageRawData(
          new ImageRawDataUpdate({ containerID: CONTAINER.image, containerName: 'sketch', imageData: raw }),
        )
        this.pushedSketchKey = key
      } while (this.sketchDirty && this.sketch && this.bridge.updateImageRawData)
    } catch (e) {
      /* 약도 전송 실패는 화면 텍스트로 계속 동작 */
      this.recordError('updateImageRawData', e)
    } finally {
      this.sketchPushing = false
    }
  }
}
