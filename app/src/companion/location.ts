/**
 * 위치·방위 어댑터 — Even Hub 브리지 `getAppLocation`/`startAppLocationUpdates` 인터페이스 우선,
 * 없으면 브라우저 `navigator.geolocation` 폴백.
 * 위치는 **메모리에서만** 사용한다(서버·로컬 저장 0).
 */
import type { AppLocationLike } from '../glasses/plugin.ts'
import { LOCATION_DISTANCE_FILTER_M, LOCATION_UPDATE_INTERVAL_MS } from '../config.ts'

export interface GeoFix {
  latitude: number
  longitude: number
  accuracy?: number
  heading?: number | null
  speed?: number
  timestamp?: number
}

export interface GeoBridgeLike {
  getAppLocation?: (options?: unknown) => Promise<AppLocationLike | null>
  startAppLocationUpdates?: (options?: unknown) => Promise<boolean>
  stopAppLocationUpdates?: () => Promise<boolean>
  onAppLocationChanged?: (cb: (loc: AppLocationLike) => void) => () => void
}

export interface LocationProvider {
  readonly kind: 'bridge' | 'navigator' | 'none'
  getOnce(): Promise<GeoFix | null>
  /** 위치 구독 시작 → 해제 함수 반환 */
  start(cb: (fix: GeoFix) => void): Promise<() => void>
}

export function normalizeFix(loc: AppLocationLike | GeoFix | null | undefined): GeoFix | null {
  if (!loc) return null
  const lat = Number((loc as AppLocationLike).latitude)
  const lon = Number((loc as AppLocationLike).longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const h = (loc as GeoFix).heading
  return {
    latitude: lat,
    longitude: lon,
    accuracy: (loc as GeoFix).accuracy ?? undefined,
    heading: h != null && Number.isFinite(h) ? h : null,
    speed: (loc as GeoFix).speed ?? undefined,
    timestamp: (loc as GeoFix).timestamp ?? undefined,
  }
}

function fromGeolocationPosition(p: GeolocationPosition): GeoFix {
  return normalizeFix({
    latitude: p.coords.latitude,
    longitude: p.coords.longitude,
    accuracy: p.coords.accuracy,
    heading: p.coords.heading,
    speed: p.coords.speed ?? undefined,
    timestamp: p.timestamp,
  }) as GeoFix
}

export function createLocationProvider(opts: { bridge?: GeoBridgeLike | null; geolocation?: Geolocation | null } = {}): LocationProvider {
  const bridge = opts.bridge ?? null
  if (bridge && typeof bridge.getAppLocation === 'function') {
    return {
      kind: 'bridge',
      async getOnce() {
        try {
          return normalizeFix(await bridge.getAppLocation!({ accuracy: 'high', timeoutMs: 4000 }))
        } catch {
          return null
        }
      },
      async start(cb) {
        const unsubs: Array<() => void> = []
        if (bridge.onAppLocationChanged) {
          unsubs.push(bridge.onAppLocationChanged((loc) => {
            const f = normalizeFix(loc)
            if (f) cb(f)
          }))
        }
        try {
          await bridge.startAppLocationUpdates?.({ intervalMs: LOCATION_UPDATE_INTERVAL_MS, distanceFilter: LOCATION_DISTANCE_FILTER_M })
        } catch {
          /* ignore */
        }
        return () => {
          for (const u of unsubs) {
            try {
              u()
            } catch {
              /* ignore */
            }
          }
          void bridge.stopAppLocationUpdates?.().catch(() => false)
        }
      },
    }
  }
  const geo = opts.geolocation ?? (typeof navigator !== 'undefined' && 'geolocation' in navigator ? navigator.geolocation : null)
  if (geo) {
    return {
      kind: 'navigator',
      getOnce() {
        return new Promise<GeoFix | null>((resolve) => {
          try {
            geo.getCurrentPosition(
              (p) => resolve(fromGeolocationPosition(p)),
              () => resolve(null),
              { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
            )
          } catch {
            resolve(null)
          }
        })
      },
      async start(cb) {
        try {
          const id = geo.watchPosition(
            (p) => cb(fromGeolocationPosition(p)),
            () => undefined,
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 },
          )
          return () => geo.clearWatch(id)
        } catch {
          return () => undefined
        }
      },
    }
  }
  return {
    kind: 'none',
    async getOnce() {
      return null
    },
    async start() {
      return () => undefined
    },
  }
}
