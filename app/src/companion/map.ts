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
  center: { lat: number; lon: number }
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
            this.addFacilityMarkers(ml, map, opts.facilities ?? [], opts.onSelect)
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
    let lines: RoadLine[] | null = null
    try {
      lines = await this.deps.loadRoadLines(opts.center.lat, opts.center.lon)
    } catch {
      lines = null
    }
    if (lines && lines.length > 0) {
      const model = buildSketchModel({ center: opts.center, self: opts.center, target: opts.target ?? null, lines, spanM: 500 })
      this.lastSketch = model
      this.deps.renderSketch?.('roads', model)
      this.mode = model.mode === 'roads' ? 'roads-sketch' : 'dot-sketch'
      return this.mode
    }
    const dot = buildSketchModel({ center: opts.center, self: opts.center, target: opts.target ?? null, lines: null, spanM: 500 })
    this.lastSketch = dot
    this.deps.renderSketch?.('dots', dot)
    this.mode = 'dot-sketch'
    return this.mode
  }

  private addFacilityMarkers(ml: any, map: any, facilities: DisplayFacility[], onSelect?: (f: DisplayFacility) => void): void {
    const Marker = ml.Marker
    if (!Marker) return
    for (const f of facilities.slice(0, 30)) {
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
    this.mode = null
  }
}
