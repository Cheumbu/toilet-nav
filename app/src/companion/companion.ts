/**
 * 폰 동반 앱(Companion) — 목록·상세·지도(OpenFreeMap → roads 약도 → 점 약도).
 * 언어 선택은 여기서 1회(기본: 폰 시스템 언어, 지원 8개 밖이면 en). 위치는 메모리에서만.
 */
import { OPENFREEMAP_ORIGIN } from '../config.ts'
import type { DisplayFacility } from '../core/dedupe.ts'
import { arrivalState, formatDistance, prefersImperial } from '../core/geo.ts'
import { sortByDistance, type NearbyFacility } from '../core/pack.ts'
import { buildSketchModel } from '../core/roads.ts'
import type { ToiletDataLoader } from '../data/loader.ts'
import { detailStatusText, evaluationOf, facilityTags, shortStatus } from '../glasses/view.ts'
import { formatClockInZone } from '../core/opening-hours.ts'
import { SUPPORTED_LANGUAGES, resolveLanguage, t, type Lang } from '../i18n/index.ts'
import type { GeoFix, LocationProvider } from './location.ts'
import { PhoneMapController, type MapMode } from './map.ts'
import { drawSketchToCanvas } from './sketch-canvas.ts'

export const LANGUAGE_LABELS: Record<Lang, string> = {
  en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', zh: '中文', ja: '日本語', ko: '한국어',
}

const DEFAULT_LOCATION: GeoFix = { latitude: 35.1152, longitude: 129.0422 } // 부산역(위치 없을 때 기본 표시)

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
  private usingDefaultLocation = false
  private entries: Array<NearbyFacility<DisplayFacility>> = []
  private selectedId: string | null = null
  private view: 'list' | 'detail' | 'map' = 'list'
  private mapMode: MapMode | null = null
  private mapController: PhoneMapController | null = null
  private loading = true
  private error: string | null = null
  private stopWatch: (() => void) | null = null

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

  private dist(m: number): string {
    return formatDistance(m, { imperial: prefersImperial(this.rawLangTag) })
  }

  async start(): Promise<void> {
    this.render()
    this.fix = await this.location.getOnce()
    if (!this.fix) {
      this.fix = DEFAULT_LOCATION
      this.usingDefaultLocation = true
    }
    await this.loadFacilities()
    try {
      this.stopWatch = await this.location.start((f) => {
        this.fix = f
        this.usingDefaultLocation = false
        void this.loadFacilities()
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

  private async loadFacilities(): Promise<void> {
    const fix = this.fix!
    this.loading = true
    this.error = null
    this.render()
    try {
      const res = await this.loader.loadFacilitiesAround(fix.latitude, fix.longitude)
      this.entries = sortByDistance(res.facilities, fix.latitude, fix.longitude, 3000).slice(0, 30)
    } catch (e) {
      this.entries = []
      this.error = e instanceof Error ? e.message : String(e)
    }
    this.loading = false
    this.render()
  }

  private selected(): NearbyFacility<DisplayFacility> | null {
    if (!this.selectedId) return null
    return this.entries.find((e) => e.facility.id === this.selectedId) ?? null
  }

  private openDetail(entry: NearbyFacility<DisplayFacility>): void {
    this.selectedId = entry.facility.id
    this.view = 'detail'
    this.render()
  }

  private async openMap(): Promise<void> {
    const sel = this.selected()
    this.view = 'map'
    this.mapMode = null
    this.render()
    const container = this.root.querySelector<HTMLElement>('#tn-map')
    const canvas = this.root.querySelector<HTMLCanvasElement>('#tn-sketch')
    const fix = this.fix!
    const center = sel ? { lat: sel.facility.lat, lon: sel.facility.lon } : { lat: fix.latitude, lon: fix.longitude }
    this.mapController?.destroy()
    const controller = new PhoneMapController({
      loadRoadLines: (lat, lon) => this.loader.loadRoadLinesAround(lat, lon),
      renderSketch: (_mode, model) => {
        if (canvas) drawSketchToCanvas(canvas, model)
      },
    })
    this.mapController = controller
    try {
      this.mapMode = await controller.start({
        container,
        center,
        target: sel ? { lat: sel.facility.lat, lon: sel.facility.lon } : null,
        facilities: this.entries.map((e) => e.facility),
        onSelect: (f) => {
          const e = this.entries.find((x) => x.facility.id === f.id)
          if (e) this.openDetail(e)
        },
      })
    } catch {
      const model = buildSketchModel({ center, self: { lat: fix.latitude, lon: fix.longitude }, target: sel ? center : null, lines: null })
      if (canvas) drawSketchToCanvas(canvas, model)
      this.mapMode = 'dot-sketch'
    }
    this.render()
  }

  render(): void {
    const root = this.root
    root.innerHTML = ''
    const header = h(
      'div',
      { class: 'tn-header' },
      h('h1', {}, this.tr('companionTitle')),
      h(
        'label',
        { class: 'tn-hint' },
        `${this.tr('languageLabel')} `,
        this.langSelect(),
      ),
    )
    root.appendChild(header)
    if (this.usingDefaultLocation) root.appendChild(h('p', { class: 'tn-hint' }, this.tr('unknownLocation')))
    if (this.loading) {
      root.appendChild(h('p', {}, this.tr('loading')))
    } else if (this.error) {
      root.appendChild(h('p', {}, this.tr('loadError')))
      root.appendChild(h('button', { onclick: () => void this.loadFacilities() }, this.tr('refresh')))
    } else if (this.view === 'list') {
      root.appendChild(this.renderList())
    } else if (this.view === 'detail') {
      root.appendChild(this.renderDetail())
    } else {
      root.appendChild(this.renderMapView())
    }
    root.appendChild(
      h(
        'div',
        { class: 'tn-footer' },
        h('div', {}, this.tr('attributionOsm')),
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
      wrap.appendChild(h('p', {}, this.tr('listEmpty')))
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
        h('div', {}, `${this.dist(e.distanceM)} · ${shortStatus(this.lang, ev)}${extra} `, badge),
        h('div', {}, f.name ?? this.tr('appTitle')),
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
    wrap.appendChild(h('h2', {}, f.name ?? this.tr('appTitle')))
    wrap.appendChild(h('p', {}, `${this.dist(e.distanceM)} · ${shortStatus(this.lang, ev)}`))
    wrap.appendChild(h('p', { class: 'tn-sub' }, detailStatusText(this.lang, ev, f.timezone)))
    const tags = facilityTags(f, this.lang)
    if (tags.length) wrap.appendChild(h('p', {}, tags.join(' · ')))
    wrap.appendChild(h('p', {}, `${this.tr('detailHours')}: ${f.opening_hours ?? this.tr('noData')}`))
    wrap.appendChild(h('p', {}, `${this.tr('detailSource')}: ${f.sourceBadge === 'seoul-detail' ? this.tr('sourceSeoulBadge') : this.tr('sourceOsm')}${f.alsoIn?.includes('odbl') ? ` · ${this.tr('alsoInOsm')}` : ''}`))
    const st = arrivalState(e.distanceM)
    if (st !== 'approach') wrap.appendChild(h('p', {}, this.tr(st === 'arrived' ? 'arriveConfirm' : 'nearConfirm')))
    wrap.appendChild(h('button', { onclick: () => void this.openMap() }, this.tr('openMap')))
    return wrap
  }

  private renderMapView(): HTMLElement {
    const wrap = h('div', {})
    wrap.appendChild(h('button', { onclick: () => { this.view = 'detail'; this.render() } }, this.tr('back')))
    if (this.mapMode === 'maplibre') {
      wrap.appendChild(h('div', { id: 'tn-map', class: 'tn-map' }))
    } else {
      wrap.appendChild(h('canvas', { id: 'tn-sketch', style: 'width:100%;max-width:576px;border-radius:10px;background:#000' }))
      if (this.mapMode) {
        wrap.appendChild(h('p', { class: 'tn-hint' }, this.mapMode === 'roads-sketch' ? this.tr('mapFallbackRoads') : this.tr('mapFallbackDots')))
      }
      wrap.appendChild(h('p', { class: 'tn-hint' }, this.tr('sketchDisclaimer')))
    }
    const sel = this.selected()
    wrap.appendChild(h('p', { class: 'tn-hint' }, `${this.tr('attributionOsm')} · ${OPENFREEMAP_ORIGIN.replace('https://', '')}`))
    if (sel) wrap.appendChild(h('p', {}, `${sel.facility.name ?? this.tr('appTitle')} · ${this.dist(sel.distanceM)}`))
    return wrap
  }
}
