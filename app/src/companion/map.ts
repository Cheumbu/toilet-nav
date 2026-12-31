/**
 * 폰 동반 앱 지도 — MapLibre GL JS + OpenFreeMap(무료·무키·단일 오리진 https://tiles.openfreemap.org).
 * 장애 체인: OpenFreeMap/MapLibre 실패 → 자체 roads 약도(Canvas) → 점 약도 → 오프라인 안내.
 * 지도 장애가 나도 검색(목록)은 계속 동작한다.
 */
import { OPENFREEMAP_STYLE_FALLBACKS, OPENFREEMAP_STYLE_URL } from '../config.ts'
import type { DisplayFacility } from '../core/dedupe.ts'
import { buildSketchModel, type RoadLine, type SketchModel } from '../core/roads.ts'

export type MapMode = 'maplibre' | 'roads-sketch' | 'dot-sketch'

export interface MapStartOptions {
  container: HTMLElement | null
  /** 카메라 중심 — v1.1.2 부터 최초 진입은 내 위치(self)다(목적지 화장실이 아님) */
  center: { lat: number; lon: number }
  /**
   * v1.1.2 — 내 위치(사용자). center(카메라)와 분리한다. 생략하면 center 와 같다고 본다(기존 호출 호환).
   * 실패 시 fallback 약도(buildSketchModel)에서 내 점과 목적지가 같은 자리에 그려지던 버그를 고친다.
   */
  self?: { lat: number; lon: number } | null
  target?: { lat: number; lon: number } | null
  facilities?: DisplayFacility[]
  /** 지도 마커 탭 → 시설 선택 */
  onSelect?: (facility: DisplayFacility) => void
}

export interface PhoneMapDeps {
  /** MapLibre 동적 import(기본: import('maplibre-gl')) */
  loadMaplibre?: () => Promise<any>
  supportsWebGL?: () => boolean
  /** 자체 roads 약도 도로선 — null/빈 배열이면 점 약도 */
  loadRoadLines: (lat: number, lon: number) => Promise<RoadLine[] | null>
  /** 약도 렌더(Canvas) — 기본은 companion/sketch-canvas.ts */
  renderSketch?: (mode: 'roads' | 'dots', model: SketchModel) => void
  styleUrls?: string[]
  timeoutMs?: number
}

async function defaultLoadMaplibre(): Promise<any> {
  const mod: any = await import('maplibre-gl')
  return mod?.default ?? mod
}

function defaultSupportsWebGL(): boolean {
  try {
    if (typeof document === 'undefined') return false
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

export class PhoneMapController {
  mode: MapMode | null = null
  lastSketch: SketchModel | null = null
  /** v1.1.2 — 마지막으로 시작한 내 위치·목적지(전체 보기 fitBounds 대상) */
  selfPos: { lat: number; lon: number } | null = null
  targetPos: { lat: number; lon: number } | null = null
  /** v1.1.2 — MapLibre 내 위치 마커(시설 마커와 별개의 단순 점) */
  selfMarker: any = null
  /** v1.1.3(F-06) — MapLibre 선택 목적지 전용 WC 강조 마커(일반 시설 핀과 구분) */
  targetMarker: any = null
  private map: any = null
  private deps: PhoneMapDeps
  private timeoutMs: number

  constructor(deps: PhoneMapDeps) {
    this.deps = deps
    this.timeoutMs = deps.timeoutMs ?? 8000
  }

  /**
   * 지도 시작. 성공한 모드를 돌려주고, 실패하면 다음 단계로 내려간다.
   *  - maplibre     : OpenFreeMap 스타일 로드까지 성공
   *  - roads-sketch : MapLibre/WebGL/스타일 실패 → 자체 roads 약도
   *  - dot-sketch   : 도로 데이터도 없음 → 점 약도 (확진 없이 추정 금지)
   */
  async start(opts: MapStartOptions): Promise<MapMode> {
    const self = opts.self ?? opts.center
    this.selfPos = { lat: self.lat, lon: self.lon }
    this.targetPos = opts.target ? { lat: opts.target.lat, lon: opts.target.lon } : null
    this.selfMarker = null
    this.targetMarker = null
    const supported = (this.deps.supportsWebGL ?? defaultSupportsWebGL)()
    if (supported && opts.container) {
      // v0.5.4 P0-12 — 스타일은 순서대로 시도한다(첫 번째만 쓰고 포기하지 않는다)
      const styleUrls = this.deps.styleUrls ?? [OPENFREEMAP_STYLE_URL, ...OPENFREEMAP_STYLE_FALLBACKS]
      let ml: any = null
      try {
        ml = await (this.deps.loadMaplibre ?? defaultLoadMaplibre)()
      } catch {
        ml = null
      }
      if (ml) {
        for (const styleUrl of styleUrls) {
          try {
            const map = new ml.Map({
              container: opts.container,
              style: styleUrl,
              center: [opts.center.lon, opts.center.lat],
              zoom: 16,
              attributionControl: { compact: true },
            })
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('map style timeout')), this.timeoutMs)
              map.once('load', () => {
                clearTimeout(timer)
                resolve()
              })
              map.once('error', (e: unknown) => {
                clearTimeout(timer)
                reject(e instanceof Error ? e : new Error('map error'))
              })
            })
            this.map = map
            this.addFacilityMarkers(ml, map, opts.facilities ?? [], opts.onSelect, opts.target ?? null)
            // v1.1.2 — 내 위치 마커(시설과 구분되는 단순 점) — fallback 과 달리 목적지 자리에 내 점을 그리지 않는다
            this.addSelfMarker(ml, map, self)
            // v1.1.3(F-06) — 선택한 목적지 화장실은 일반 시설 핀 대신 WC 강조 마커로 표시한다
            this.addTargetMarker(ml, map, opts.target ?? null)
            this.mode = 'maplibre'
            this.lastSketch = null
            return this.mode
          } catch {
            try {
              this.map?.remove?.()
            } catch {
              /* ignore */
            }
            this.map = null
          }
        }
      }
    }
    // Fallback 1: 자체 roads 약도 → Fallback 2: 점 약도
    // v1.1.2 — center(카메라)와 self(내 위치)를 분리해서 넘긴다(예전에는 self: opts.center → 내 점이 화장실 자리에 그려졌다)
    let lines: RoadLine[] | null = null
    try {
      lines = await this.deps.loadRoadLines(opts.center.lat, opts.center.lon)
    } catch {
      lines = null
    }
    const fallbackCenter = { lat: opts.center.lat, lon: opts.center.lon }
    if (lines && lines.length > 0) {
      const model = buildSketchModel({ center: fallbackCenter, self, target: opts.target ?? null, lines, spanM: 500 })
      this.lastSketch = model
      this.deps.renderSketch?.('roads', model)
      this.mode = model.mode === 'roads' ? 'roads-sketch' : 'dot-sketch'
      return this.mode
    }
    const dot = buildSketchModel({ center: fallbackCenter, self, target: opts.target ?? null, lines: null, spanM: 500 })
    this.lastSketch = dot
    this.deps.renderSketch?.('dots', dot)
    this.mode = 'dot-sketch'
    return this.mode
  }

  /** v1.1.2 — 내 위치 마커(시설 마커와 구별되는 단순 점). MapLibre 가 없으면 아무 것도 하지 않는다 */
  private addSelfMarker(ml: any, map: any, self: { lat: number; lon: number }): void {
    const Marker = ml.Marker
    if (!Marker) return
    try {
      let el: any = null
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        el = document.createElement('div')
        el.className = 'tn-self-marker'
        el.setAttribute('aria-label', 'self')
      }
      let marker: any
      try {
        marker = el ? new Marker({ element: el }) : new Marker()
      } catch {
        marker = new Marker()
      }
      marker.setLngLat([self.lon, self.lat]).addTo(map)
      this.selfMarker = marker
    } catch {
      /* 마커 실패는 지도 표시를 막지 않는다 */
    }
  }

  /** v1.1.3(F-06) — 선택 목적지 전용 WC 강조 마커(일반 시설 기본 핀과 형태·크기·색이 다르다) */
  private addTargetMarker(ml: any, map: any, target: { lat: number; lon: number } | null): void {
    if (!target) return
    const Marker = ml.Marker
    if (!Marker) return
    try {
      let el: any = null
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        el = document.createElement('div')
        el.className = 'tn-target-marker'
        el.setAttribute('aria-label', 'WC')
        el.textContent = 'WC'
      }
      let marker: any
      try {
        marker = el ? new Marker({ element: el }) : new Marker()
      } catch {
        marker = new Marker()
      }
      marker.setLngLat([target.lon, target.lat]).addTo(map)
      this.targetMarker = marker
    } catch {
      /* 목적지 마커 실패는 지도 표시를 막지 않는다 */
    }
  }

  /**
   * v1.1.2 — 사용자 버튼 `전체 보기` — 내 위치(self)와 목적지를 한 화면에 맞춘다(fitBounds).
   * 최초 진입에는 자동으로 부르지 않는다(먼 목적지에서 self 가 모서리로 밀리지 않게).
   */
  fitRoute(): boolean {
    if (this.mode !== 'maplibre' || !this.map || typeof this.map.fitBounds !== 'function') return false
    if (!this.selfPos || !this.targetPos) return false
    try {
      this.map.fitBounds(
        [[this.selfPos.lon, this.selfPos.lat], [this.targetPos.lon, this.targetPos.lat]],
        { padding: 40, maxZoom: 17 },
      )
      return true
    } catch {
      return false
    }
  }

  private addFacilityMarkers(
    ml: any, map: any, facilities: DisplayFacility[], onSelect?: (f: DisplayFacility) => void,
    target?: { lat: number; lon: number } | null,
  ): void {
    const Marker = ml.Marker
    if (!Marker) return
    for (const f of facilities.slice(0, 30)) {
      // v1.1.3(F-06) — 선택 목적지는 전용 WC 강조 마커로 따로 그린다(같은 자리에 기본 핀을 겹쳐 그리지 않는다)
      if (target && Math.abs(f.lat - target.lat) < 1e-7 && Math.abs(f.lon - target.lon) < 1e-7) continue
      try {
        const marker = new Marker().setLngLat([f.lon, f.lat]).addTo(map)
        if (onSelect) marker.getElement?.().addEventListener?.('click', () => onSelect(f))
      } catch {
        /* marker 실패는 무시 */
      }
    }
  }

  destroy(): void {
    try {
      this.map?.remove?.()
    } catch {
      /* ignore */
    }
    this.map = null
    this.selfMarker = null
    this.targetMarker = null
    this.mode = null
  }
}
