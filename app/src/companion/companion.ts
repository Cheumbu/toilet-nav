/**
 * 웹 동반 빌드(Companion) — G2 패키지에는 포함되지 않는 별도 빌드(`npm run build:web`).
 * 목록·상세·지도(OpenFreeMap → roads 약도 → 점 약도). 위치는 메모리에서만.
 *  - 위치 없음 → 기본 지역(부산역)으로 대체하지 않고 "위치를 찾을 수 없음" + 재시도
 *  - 위치 갱신은 디바운스(100m 이상 이동 + 15초 간격) — 매 갱신마다 재요청하지 않는다
 *  - 요청 세대 번호로 늦게 온 옛 응답이 최신 화면을 덮지 않게
 *  - v0.5.0 글로벌: 어느 좌표에서든 글로벌 공간 인덱스로 주변 팩을 찾는다(서울 레이어는 한국일 때만).
 */
import type { DisplayFacility } from '../core/dedupe.ts'
import { arrivalState, formatDistance, haversineM, prefersImperial } from '../core/geo.ts'
import { sortByDistance, type NearbyFacility } from '../core/pack.ts'
import { buildSketchModel } from '../core/roads.ts'
import type { ToiletDataLoader } from '../data/loader.ts'
import { detailStatusText, evaluationOf, facilityName, facilityTags, isExcludedAccess, shortStatus } from '../glasses/view.ts'
import { formatClockInZone } from '../core/opening-hours.ts'
import { LANGUAGE_LABELS as I18N_LANGUAGE_LABELS, SUPPORTED_LANGUAGES, resolveLanguage, t, type Lang } from '../i18n/index.ts'
import { FEEDBACK_FORM_URL, FEEDBACK_ISSUES_URL } from '../config.ts'
import type { GeoFix, LocationProvider } from './location.ts'
import { PhoneMapController, type MapMode } from './map.ts'
import { drawSketchToCanvas } from './sketch-canvas.ts'

/** v0.6.1 — 5개 국어 라벨(ko·en·ja·zh-Hans·zh-Hant)은 i18n 단일 출처를 그대로 쓴다 */
export const LANGUAGE_LABELS: Record<Lang, string> = I18N_LANGUAGE_LABELS

const DEBOUNCE_MIN_METERS = 100
const DEBOUNCE_MIN_INTERVAL_MS = 15_000

/** 위치 갱신으로 다시 불러올 가치가 있는가 — 100m 이상 이동 + 15초 이상 간격 */
export function shouldReloadLocation(
  last: { latitude: number; longitude: number; at: number } | null, fix: GeoFix, nowMs: number,
  minMeters = DEBOUNCE_MIN_METERS, minIntervalMs = DEBOUNCE_MIN_INTERVAL_MS,
): boolean {
  if (!last) return true
  if (nowMs - last.at < minIntervalMs) return false
  return haversineM(last.latitude, last.longitude, fix.latitude, fix.longitude) >= minMeters
}

function h(tag: string, attrs: Record<string, unknown> = {}, ...children: Array<Node | string | null | undefined>): HTMLElement {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = String(v)
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener)
    else if (v != null) el.setAttribute(k, String(v))
  }
  for (const c of children) {
    if (c == null) continue
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
  }
  return el
}

export interface CompanionDeps {
  root: HTMLElement
  loader: ToiletDataLoader
  location: LocationProvider
  langTag?: string | null
  now?: () => Date
}

export class CompanionApp {
  lang: Lang
  private root: HTMLElement
  private loader: ToiletDataLoader
  private location: LocationProvider
  private now: () => Date
  private rawLangTag: string | null

  private fix: GeoFix | null = null
  private region: string | null = null
  private entries: Array<NearbyFacility<DisplayFacility>> = []
  private selectedId: string | null = null
  private view: 'list' | 'detail' | 'map' = 'list'
  private mapMode: MapMode | null = null
  private mapController: PhoneMapController | null = null
  private loading = true
  private error: string | null = null
  private stopWatch: (() => void) | null = null
  private lastLoad: { latitude: number; longitude: number; at: number } | null = null
  private requestSeq = 0

  constructor(deps: CompanionDeps) {
    this.root = deps.root
    this.loader = deps.loader
    this.location = deps.location
    this.now = deps.now ?? (() => new Date())
    this.rawLangTag = deps.langTag ?? null
    this.lang = resolveLanguage(this.rawLangTag)
  }

  private tr(key: Parameters<typeof t>[1], params?: Record<string, string | number>): string {
    return t(this.lang, key, params)
  }

  private dist(m: number, accuracyM = 0): string {
    return formatDistance(m, { imperial: prefersImperial(this.rawLangTag), accuracyM })
  }

  async start(): Promise<void> {
    this.render()
    await this.locateAndLoad()
    try {
      this.stopWatch = await this.location.start((f) => {
        this.fix = f
        const nowMs = Date.now()
        if (shouldReloadLocation(this.lastLoad, f, nowMs)) {
          void this.locateAndLoad(f)
        } else {
          this.render()
        }
      })
    } catch {
      /* ignore */
    }
  }

  stop(): void {
    this.stopWatch?.()
    this.stopWatch = null
    this.mapController?.destroy()
  }

  setLanguage(lang: Lang): void {
    this.lang = lang
    this.render()
  }

  /** 현재 위치 확인 후 주변 로드 — 위치가 없으면 기본 지역으로 대체하지 않는다 */
  async locateAndLoad(prefetched?: GeoFix): Promise<void> {
    this.loading = true
    this.error = null
    this.render()
    try {
      this.fix = prefetched ?? (await this.location.getOnce())
    } catch {
      this.fix = null
    }
    if (!this.fix) {
      this.entries = []
      this.loading = false
      this.error = this.tr('locationUnavailable')
      this.render()
      return
    }
    await this.loadFacilities()
  }

  private async loadFacilities(): Promise<void> {
    const fix = this.fix
    if (!fix) return
    const gen = ++this.requestSeq
    this.loading = true
    this.error = null
    this.render()
    const nowMs = Date.now()
    this.lastLoad = { latitude: fix.latitude, longitude: fix.longitude, at: nowMs }
    try {
      const res = await this.loader.loadFacilitiesAround(fix.latitude, fix.longitude, { radiusM: 3000 })
      if (gen !== this.requestSeq) return // 늦게 온 옛 응답은 버린다
      this.region = res.region
      this.entries = sortByDistance(res.facilities.filter((f) => !isExcludedAccess(f)), fix.latitude, fix.longitude, 3000).slice(0, 30)
    } catch (e) {
      this.entries = []
      this.error = e instanceof Error ? e.message : String(e)
    }
    this.loading = false
    this.render()
  }

  private selected(): NearbyFacility<DisplayFacility> | null {
    if (!this.selectedId || !this.fix) return null
    const f = this.entries.find((e) => e.facility.id === this.selectedId)?.facility
    if (!f) return null
    const d = haversineM(this.fix.latitude, this.fix.longitude, f.lat, f.lon)
    return { facility: f, distanceM: d, bearingDeg: 0 }
  }

  private openDetail(entry: NearbyFacility<DisplayFacility>): void {
    this.selectedId = entry.facility.id
    this.view = 'detail'
    this.render()
  }

  private async openMap(): Promise<void> {
    const sel = this.selected()
    const fix = this.fix
    if (!fix) return
    this.view = 'map'
    this.mapMode = null
    this.mapController?.destroy()
    // v1.1.2 — 최초 진입은 내 위치(self) 중심이다(목적지 화장실이 아니다). 카메라(center)와 내 위치(self)를 분리해 넘긴다.
    const self = { lat: fix.latitude, lon: fix.longitude }
    const target = sel ? { lat: sel.facility.lat, lon: sel.facility.lon } : null
    const wrap = h('div', {})
    wrap.appendChild(h('button', { onclick: () => { this.view = 'detail'; this.render() } }, this.tr('back')))
    // v1.1.3(F-06) — 지도 + 전체 보기 버튼을 한 래퍼(`.tn-map-wrap`)에 넣어 버튼을 지도 안에 고정한다(스크롤에 밀리지 않음)
    const mapWrap = h('div', { class: 'tn-map-wrap' })
    const mapDiv = document.createElement('div')
    mapDiv.id = 'tn-map'
    mapDiv.className = 'tn-map'
    mapDiv.style.width = '100%'
    mapDiv.style.height = '320px'
    mapWrap.appendChild(mapDiv)
    // v1.1.2 — 사용자 버튼 `내 위치와 목적지 보기` — 탭할 때만 fitBounds(self, target). 최초 진입에 자동 fitBounds 는 하지 않는다.
    // v1.1.3(F-06) — 최소 44px 높이 · 지도 안 고정 · 5개 국어 명확한 문구(실제 동작 = 내 위치·목적지 두 점 보기)
    let controller: PhoneMapController | null = null
    const fitLabel = this.tr('fitRoute')
    const fitBtn = h('button', { class: 'tn-fit-route', type: 'button', 'aria-label': fitLabel, onclick: () => { controller?.fitRoute() } }, fitLabel)
    mapWrap.appendChild(fitBtn)
    wrap.appendChild(mapWrap)
    const canvasWrap = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.id = 'tn-sketch'
    canvas.style.width = '100%'
    canvas.style.maxWidth = '576px'
    canvas.style.borderRadius = '10px'
    canvas.style.background = '#000'
    canvasWrap.appendChild(canvas)
    wrap.appendChild(canvasWrap)
    const hint = h('p', { class: 'tn-hint' }, '')
    wrap.appendChild(hint)
    wrap.appendChild(h('p', { class: 'tn-hint' }, this.tr('attributionMapCredit'))) // v0.5.4 P0-12 — OpenMapTiles 출처
    if (sel) wrap.appendChild(h('p', {}, `${facilityName(sel.facility, this.lang)} · ${this.dist(sel.distanceM)}`))
    this.root.innerHTML = ''
    this.root.appendChild(wrap)

    const ctrl = new PhoneMapController({
      loadRoadLines: (lat, lon) => this.loader.loadRoadLinesAround(lat, lon),
      renderSketch: (_mode, model) => drawSketchToCanvas(canvas, model),
    })
    controller = ctrl
    this.mapController = controller
    try {
      this.mapMode = await controller.start({
        container: mapDiv,
        center: self,
        self,
        target,
        facilities: this.entries.map((e) => e.facility),
        onSelect: (f) => {
          const e = this.entries.find((x) => x.facility.id === f.id)
          if (e) this.openDetail(e)
        },
      })
    } catch {
      this.mapMode = 'dot-sketch'
    }
    // 지도가 MapLibre 로 떴으면 DOM 을 유지한다(전체 재렌더 금지)
    mapDiv.style.display = this.mapMode === 'maplibre' ? '' : 'none'
    canvasWrap.style.display = this.mapMode === 'maplibre' ? 'none' : ''
    // 전체 보기 버튼은 MapLibre 지도 + 목적지가 있을 때만 의미가 있다(fallback 약도는 이미 self 중심)
    fitBtn.style.display = this.mapMode === 'maplibre' && target ? '' : 'none'
    if (this.mapMode === 'maplibre') {
      hint.textContent = ''
    } else {
      const dotModel = buildSketchModel({ center: self, self, target, lines: null })
      drawSketchToCanvas(canvas, controller.lastSketch ?? dotModel)
      hint.textContent = `${this.mapMode === 'roads-sketch' ? this.tr('mapFallbackRoads') : this.tr('mapFallbackDots')} · ${this.tr('sketchDisclaimer')}`
    }
  }

  render(): void {
    const root = this.root
    // v0.5.4 P0-12 — 지도 화면은 MapLibre/스케치 DOM 을 그대로 유지한다(전체 재렌더로 지도가 사라지지 않게)
    if (this.view === 'map') return
    root.innerHTML = ''
    const header = h(
      'div',
      { class: 'tn-header' },
      h('h1', {}, this.tr('companionTitle')),
      h('label', { class: 'tn-hint' }, `${this.tr('languageLabel')} `, this.langSelect()),
    )
    root.appendChild(header)
    if (this.loading) {
      root.appendChild(h('p', {}, this.tr('loading')))
    } else if (this.error) {
      root.appendChild(h('p', {}, this.tr('loadError')))
      root.appendChild(h('p', { class: 'tn-hint' }, this.error))
      root.appendChild(h('button', { onclick: () => void this.locateAndLoad() }, this.tr('refresh')))
    } else if (this.view === 'list') {
      root.appendChild(this.renderList())
    } else if (this.view === 'detail') {
      root.appendChild(this.renderDetail())
    } else {
      root.appendChild(h('p', {}, this.tr('loading')))
    }
    // v0.6.1 — 피드백 링크(Google Form 5개 국어 분기 · GitHub Issues) — 0원 · 개인 연락처 0건
    root.appendChild(
      h(
        'section',
        { class: 'tn-feedback' },
        h('h2', { class: 'tn-feedback-title' }, this.tr('feedbackTitle')),
        h('div', { class: 'tn-feedback-links' },
          h('a', { class: 'tn-feedback-link tn-feedback-link-form', href: FEEDBACK_FORM_URL, target: '_blank', rel: 'noopener noreferrer' }, this.tr('feedbackForm')),
          h('a', { class: 'tn-feedback-link', href: FEEDBACK_ISSUES_URL, target: '_blank', rel: 'noopener noreferrer' }, this.tr('feedbackIssues')),
        ),
        h('p', { class: 'tn-feedback-note' }, this.tr('feedbackNote')),
      ),
    )
    root.appendChild(
      h(
        'div',
        { class: 'tn-footer' },
        h('div', {}, this.tr('attributionOsm')),
        h('div', {}, this.tr('attributionMapCredit')), // v0.5.4 P0-12 — OpenMapTiles 출처
        h('div', {}, this.tr('attributionSeoul')),
        h('div', {}, this.tr('privacyNote')),
        h('div', {}, this.tr('footerNote')),
      ),
    )
  }

  private langSelect(): HTMLElement {
    const sel = document.createElement('select')
    for (const lang of SUPPORTED_LANGUAGES) {
      const opt = document.createElement('option')
      opt.value = lang
      opt.textContent = LANGUAGE_LABELS[lang]
      if (lang === this.lang) opt.selected = true
      sel.appendChild(opt)
    }
    sel.setAttribute('aria-label', this.tr('languageLabel'))
    sel.addEventListener('change', () => this.setLanguage(sel.value as Lang))
    return sel
  }

  private renderList(): HTMLElement {
    const wrap = h('div', {})
    wrap.appendChild(h('h2', { style: 'font-size:15px' }, `${this.tr('listTitle')} (${this.entries.length})`))
    if (this.entries.length === 0) {
      wrap.appendChild(h('p', {}, this.tr('noNearby')))
      return wrap
    }
    const ul = h('ul', { class: 'tn-list' })
    const now = this.now()
    for (const e of this.entries) {
      const f = e.facility
      const ev = evaluationOf(f, now)
      const badge = f.sourceBadge === 'seoul-detail' ? h('span', { class: 'tn-badge' }, this.tr('sourceSeoulBadge')) : null
      const extra = ev.status === 'closed' && ev.nextChange?.status === 'open'
        ? ` · ${this.tr('opensAt', { time: formatClockInZone(ev.nextChange.at, f.timezone) })}`
        : ''
      const tags = facilityTags(f, this.lang).join(' · ')
      const li = h(
        'li',
        { class: 'tn-row', onclick: () => this.openDetail(e) },
        h('div', {}, `${this.dist(e.distanceM, this.fix?.accuracy)} · ${shortStatus(this.lang, ev)}${extra} `, badge),
        h('div', {}, facilityName(f, this.lang)),
        tags ? h('div', { class: 'tn-sub' }, tags) : null,
      )
      ul.appendChild(li)
    }
    wrap.appendChild(ul)
    return wrap
  }

  private renderDetail(): HTMLElement {
    const e = this.selected()
    const wrap = h('div', {})
    if (!e) return wrap
    const f = e.facility
    const now = this.now()
    const ev = evaluationOf(f, now)
    wrap.appendChild(h('button', { onclick: () => { this.view = 'list'; this.render() } }, this.tr('back')))
    wrap.appendChild(h('h2', {}, facilityName(f, this.lang)))
    wrap.appendChild(h('p', {}, `${this.dist(e.distanceM, this.fix?.accuracy)} · ${shortStatus(this.lang, ev)}`))
    wrap.appendChild(h('p', { class: 'tn-sub' }, detailStatusText(this.lang, ev, f.timezone)))
    const tags = facilityTags(f, this.lang)
    if (tags.length) wrap.appendChild(h('p', {}, tags.join(' · ')))
    wrap.appendChild(h('p', {}, `${this.tr('detailHours')}: ${f.opening_hours ?? this.tr('noData')}`))
    wrap.appendChild(h('p', {}, `${this.tr('detailSource')}: ${f.sourceBadge === 'seoul-detail' ? this.tr('sourceSeoulBadge') : this.tr('sourceOsm')}${f.alsoIn?.includes('odbl') ? ` · ${this.tr('alsoInOsm')}` : ''}`))
    const st = arrivalState(e.distanceM, this.fix?.accuracy ?? 0)
    if (st !== 'approach') wrap.appendChild(h('p', {}, this.tr(st === 'arrived' ? 'arriveConfirm' : 'nearConfirm')))
    wrap.appendChild(h('button', { onclick: () => void this.openMap() }, this.tr('openMap')))
    return wrap
  }
}
