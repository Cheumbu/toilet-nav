/**
 * 진입점 — Even Hub 브리지가 있으면 안경 Plugin, 없으면(일반 브라우저) 폰 동반 앱(Companion)을 띄운다.
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { CompanionApp } from './companion/companion.ts'
import { createLocationProvider } from './companion/location.ts'
import { prefersImperial } from './core/geo.ts'
import { createLayerCache } from './data/cache.ts'
import { ToiletDataLoader } from './data/loader.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from './glasses/plugin.ts'

export async function waitForBridge(timeoutMs = 1200): Promise<GlassesBridgeLike | null> {
  if (typeof window === 'undefined') return null
  try {
    const result = await Promise.race([
      waitForEvenAppBridge(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ])
    return (result as unknown as GlassesBridgeLike) ?? null
  } catch {
    return null
  }
}

async function boot(): Promise<void> {
  const loader = new ToiletDataLoader({ cache: createLayerCache() })
  const langTag = typeof navigator !== 'undefined' ? navigator.language : 'en'
  const bridge = await waitForBridge()
  if (bridge) {
    const plugin = new ToiletGlassesPlugin({
      bridge,
      lang: langTag,
      imperial: prefersImperial(langTag),
      loadFacilities: async (lat, lon) => (await loader.loadFacilitiesAround(lat, lon)).facilities,
      loadRoadLines: (lat, lon) => loader.loadRoadLinesAround(lat, lon),
    })
    await plugin.start()
    return
  }
  const root = document.getElementById('app')
  if (!root) return
  const app = new CompanionApp({ root, loader, location: createLocationProvider({}), langTag })
  await app.start()
}

void boot()
