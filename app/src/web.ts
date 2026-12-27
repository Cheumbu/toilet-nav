/**
 * 웹 동반 빌드 진입점 (`npm run build:web` → dist-web/).
 * G2 패키지(dist/)에는 들어가지 않는다 — MapLibre GL JS + OpenFreeMap 폰 지도는 이 빌드 전용.
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import { CompanionApp } from './companion/companion.ts'
import { createLocationProvider } from './companion/location.ts'
import { createLayerCache } from './data/cache.ts'
import { ToiletDataLoader } from './data/loader.ts'

async function bootWeb(): Promise<void> {
  const root = document.getElementById('app')
  if (!root) return
  const loader = new ToiletDataLoader({ cache: createLayerCache() })
  const langTag = typeof navigator !== 'undefined' ? navigator.language : 'en'
  const app = new CompanionApp({ root, loader, location: createLocationProvider({}), langTag })
  await app.start()
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  void bootWeb()
}
