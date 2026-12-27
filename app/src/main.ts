/**
 * G2 진입점 (Even Hub 패키지 빌드 — `npm run build`).
 *
 *  - 웹 동반 앱(companion, MapLibre 포함)은 이 번들에 들어가지 않는다 — 별도 빌드 `src/web.ts`.
 *  - Even Hub 브리지가 아직 없으면 **재시도**한다(옛 1.2초 1회 타임아웃 제거 — companion 오부팅·안경 빈 화면 방지).
 *  - 그래도 붙지 않으면 재시도 가능한 오류 화면(HTML 버튼)을 보여 주고, 다시 시도할 수 있다.
 */
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { prefersImperial } from './core/geo.ts'
import { createLayerCache } from './data/cache.ts'
import { ToiletDataLoader } from './data/loader.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from './glasses/plugin.ts'

export const BRIDGE_ATTEMPT_MS = 3000
export const BRIDGE_MAX_ATTEMPTS = 4
export const BRIDGE_RETRY_DELAY_MS = 400

export interface WaitBridgeOpts {
  attemptMs?: number
  maxAttempts?: number
  retryDelayMs?: number
  /** 테스트용: 브리지 대기 함수 주입(기본 waitForEvenAppBridge) */
  wait?: () => Promise<unknown>
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Even Hub 브리지 획득 — 시도당 3초 × 최대 4회(총 ~12초), 실패 시 null */
export async function waitForBridge(opts: WaitBridgeOpts = {}): Promise<GlassesBridgeLike | null> {
  const attemptMs = opts.attemptMs ?? BRIDGE_ATTEMPT_MS
  const maxAttempts = opts.maxAttempts ?? BRIDGE_MAX_ATTEMPTS
  const retryDelayMs = opts.retryDelayMs ?? BRIDGE_RETRY_DELAY_MS
  const wait = opts.wait ?? (() => waitForEvenAppBridge() as Promise<unknown>)
  const sleep = opts.sleep ?? defaultSleep
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const result = await Promise.race([
        wait(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), attemptMs)),
      ])
      if (result) return result as GlassesBridgeLike
    } catch {
      /* 다음 시도 */
    }
    if (attempt < maxAttempts - 1) await sleep(retryDelayMs)
  }
  return null
}

/** 브리지 실패 시 재시도 가능한 오류 화면(폰 WebView 위 HTML) */
export function renderBridgeError(root: HTMLElement | null, onRetry: () => void): void {
  if (!root) return
  root.innerHTML = ''
  const box = document.createElement('div')
  box.style.cssText = 'max-width:520px;margin:24px auto;padding:16px;font-family:system-ui,sans-serif;text-align:center'
  const title = document.createElement('h1')
  title.style.fontSize = '18px'
  title.textContent = 'Even Hub 연결 대기 중…'
  const desc = document.createElement('p')
  desc.style.cssText = 'font-size:14px;opacity:.75'
  desc.textContent = '안경 연결이 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.'
  const btn = document.createElement('button')
  btn.textContent = '다시 시도'
  btn.style.cssText = 'padding:8px 16px;border-radius:8px'
  btn.addEventListener('click', onRetry)
  box.appendChild(title)
  box.appendChild(desc)
  box.appendChild(btn)
  root.appendChild(box)
}

export async function bootG2(): Promise<void> {
  const root = typeof document !== 'undefined' ? document.getElementById('app') : null
  const bridge = await waitForBridge()
  if (!bridge) {
    renderBridgeError(root, () => void bootG2())
    return
  }
  if (root) root.innerHTML = ''
  const loader = new ToiletDataLoader({ cache: createLayerCache() })
  const langTag = typeof navigator !== 'undefined' ? navigator.language : 'en'
  const plugin = new ToiletGlassesPlugin({
    bridge,
    lang: langTag,
    imperial: prefersImperial(langTag),
    loadFacilities: async (lat, lon, radiusM) => {
      const r = await loader.loadFacilitiesAround(lat, lon, { radiusM })
      return { facilities: r.facilities, region: r.region }
    },
    loadRoadLines: (lat, lon) => loader.loadRoadLinesAround(lat, lon),
  })
  await plugin.start()
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  void bootG2()
}
