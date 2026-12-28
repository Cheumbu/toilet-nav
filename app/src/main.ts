/**
 * G2 진입점 (Even Hub 패키지 빌드 — `npm run build`) — v0.2.1.
 *
 *  - 웹 동반 앱(companion, MapLibre 포함)은 이 번들에 들어가지 않는다 — 별도 빌드 `src/web.ts`.
 *  - Even Hub 브리지가 아직 없으면 **재시도**한다(3초 × 4회, 총 ~12초).
 *  - v0.2.1: 폰 WebView 화면은 빈 화면 대신 **진단 상태 페이지**를 보여 준다
 *    (브리지 · 안경 시작 화면 · 위치 · 데이터 · 안경 화면 · 이벤트 + 오류 원문 + 다시 시도).
 *    안경에 그리는 화면은 v0.2.0 과 같다 — 폰 화면은 진행 상황 표시용이다.
 *  - 브리지가 없거나 부팅 중 예외가 나도 폰 화면에 그대로 보인다(빈 화면 없음).
 */
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { APP_VERSION } from './config.ts'
import { prefersImperial } from './core/geo.ts'
import { RoadSettingsStore } from './core/roads-settings.ts'
import { RoutingManager } from './core/routing/manager.ts'
import { RoutingSettingsStore } from './core/routing/settings.ts'
import { createLayerCache } from './data/cache.ts'
import { ToiletDataLoader } from './data/loader.ts'
import { createOfflineRoadPackStore } from './data/roads-regions.ts'
import { errorText, type DiagSnapshot } from './diag.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from './glasses/plugin.ts'
import { mountPhoneDiag, type PhoneDiagOptions, type PhoneDiagView } from './phone-diag.ts'
import { browserLocalStorage, createLangPrefStore, effectiveLanguage, type LangPref } from './ui-lang.ts'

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
  /** 진단 표시용: 시도 시작마다 호출(1부터) */
  onAttempt?: (attempt: number, maxAttempts: number) => void
  /** 진단 표시용: 시도가 오류로 끝날 때 호출 */
  onError?: (err: unknown, attempt: number) => void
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
    opts.onAttempt?.(attempt + 1, maxAttempts)
    try {
      const result = await Promise.race([
        wait(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), attemptMs)),
      ])
      if (result) return result as GlassesBridgeLike
    } catch (e) {
      opts.onError?.(e, attempt + 1)
    }
    if (attempt < maxAttempts - 1) await sleep(retryDelayMs)
  }
  return null
}

export async function bootG2(): Promise<void> {
  const root = typeof document !== 'undefined' ? document.getElementById('app') : null
  const startedAt = Date.now()
  const state: DiagSnapshot = {
    version: APP_VERSION,
    bridge: { status: 'pending', attempts: 0, elapsedMs: 0, error: null },
    plugin: null,
    bootErrors: [],
    startedAt,
    updatedAt: startedAt,
  }

  const diagRef: { current: PhoneDiagView | null } = { current: null }
  const publish = (): void => {
    state.updatedAt = Date.now()
    state.bridge.elapsedMs = state.updatedAt - startedAt
    diagRef.current?.update(state)
  }

  // v0.4.0 BYOK 도보 경로 — 설정 저장소·관리자를 먼저 만들고 브리지 획득 뒤 host 저장소를 붙인다.
  const routingSettings = new RoutingSettingsStore(null)
  const routingManager = new RoutingManager({ settings: routingSettings })
  // v0.5.2 — 해외 실시간 도로 설정(자동 받기 토글) · 휴대폰 오프라인 도로 팩 저장소(별도 IndexedDB 50 MiB) · 데이터 로더
  const roadSettings = new RoadSettingsStore(null)
  const offlineRoads = createOfflineRoadPackStore()
  const loader = new ToiletDataLoader({ cache: createLayerCache(), offlineStore: offlineRoads })
  const uiLang = typeof navigator !== 'undefined' ? navigator.language : 'en'

  // v0.6.1 — 폰 최상단 언어 선택(자동 + 5개 국어). 저장된 선택 → 없으면 시스템 로케일 자동 감지.
  //  placeholder: 브리지 확보 전에는 localStorage, 확보 뒤에는 host localStorage(bridge.setLocalStorage)를 쓴다.
  const langStoreDeps: { bridge?: { getLocalStorage?(k: string): Promise<string | null | undefined> | string | null | undefined; setLocalStorage?(k: string, v: string): Promise<boolean | void> | boolean | void } | null; local?: ReturnType<typeof browserLocalStorage> } = {
    bridge: null,
    local: browserLocalStorage(),
  }
  const langStore = createLangPrefStore(langStoreDeps)
  let langPref: LangPref = 'auto'
  let effectiveLang = effectiveLanguage(langPref, uiLang)
  const pluginRef: { current: ToiletGlassesPlugin | null } = { current: null }
  // v0.6.2 — 폰 `내 주변 바로 저장` 이 쓰는 현재 위치(브리지 획득 뒤 설정)
  let bridgeRef: GlassesBridgeLike | null = null

  const diagOptions = (): PhoneDiagOptions => ({
    onRetry: () => {
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') window.location.reload()
      else void bootG2()
    },
    lang: effectiveLang, // v0.5.4 UX-10 — 진단 화면 다국어 · v0.6.1 5개 국어
    langPref,
    onLanguageChange: (pref) => {
      void changeLanguage(pref, true)
    },
    routing: {
      settings: routingSettings,
      manager: routingManager,
      lang: effectiveLang,
      // v0.6.3 LN-02 — 도보 경로 모드가 'basic' 으로 바뀌면 안경 쪽 진행 중 요청을 즉시 취소한다
      onChanged: () => {
        diagRef.current?.refreshRouting()
        void pluginRef.current?.applyRoutingMode()
      },
    },
    roadPacks: {
      loadCatalog: () => loader.loadRoadsRegionsManifest(),
      fetchFile: (file, signal) => loader.fetchRoadRegionFile(file, signal),
      store: offlineRoads,
      settings: roadSettings,
      lang: effectiveLang,
      // v0.6.2 — 현재 위치 주변 도로 저장(전 세계) · 현재 위치는 브리지 getAppLocation(메모리만 — 저장 안 함)
      getLocation: async () => {
        const b = bridgeRef
        if (!b || typeof b.getAppLocation !== 'function') return null
        try {
          const loc = await b.getAppLocation({ timeoutMs: 4000 })
          if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return null
          return {
            lat: loc.latitude,
            lon: loc.longitude,
            accuracy: typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) ? loc.accuracy : null,
          }
        } catch {
          return null
        }
      },
      savePin: (lat, lon, opts) => loader.saveLocalPinAround(lat, lon, opts),
      onChanged: () => diagRef.current?.refreshRoadPacks(),
    },
  })

  /** 폰 화면 전체를 현재 언어로 다시 그린다(진단·도보 경로 설정·오프라인 도로 팩·피드백 링크·오류 안내) */
  const remountDiag = (): void => {
    if (!root) return
    diagRef.current?.destroy()
    diagRef.current = mountPhoneDiag(root, diagOptions())
    publish()
    diagRef.current.refreshRouting()
    diagRef.current.refreshRoadPacks()
  }

  /**
   * 언어 선택 변경 — 저장(선택) + 폰 전체 즉시 재렌더 + G2 안경 화면 즉시 반영
   * v0.6.3 LN-01 — 저장·다운로드 진행 중에는 remount 하지 않는다(remount 의 destroy → abortPack 으로 인한 소실 방지).
   * 폰의 언어 버튼은 진행 중 비활성화되고(phone-diag), 여기서도 보류를 한 번 더 막는다.
   */
  const changeLanguage = async (pref: LangPref, persist: boolean): Promise<void> => {
    if (diagRef.current?.isBusy()) return
    langPref = pref
    effectiveLang = effectiveLanguage(pref, uiLang)
    if (persist) {
      try {
        await langStore.save(pref)
      } catch {
        /* 저장 실패가 화면 전환을 막지 않는다 */
      }
    }
    remountDiag()
    pluginRef.current?.setLang(effectiveLang)
  }

  remountDiag()

  const bridge = await waitForBridge({
    onAttempt: (n) => {
      state.bridge.attempts = n
      state.bridge.status = 'pending'
      publish()
    },
    onError: (e) => {
      state.bridge.error = errorText(e)
      publish()
    },
  })
  if (!bridge) {
    state.bridge.status = 'fail'
    state.bridge.error =
      state.bridge.error ?? `${(BRIDGE_ATTEMPT_MS * BRIDGE_MAX_ATTEMPTS) / 1000}초 안에 Even Hub 브리지를 얻지 못했습니다`
    publish()
    return
  }
  state.bridge.status = 'ok'
  bridgeRef = bridge
  publish()

  // Even Hub host-backed localStorage 에 붙여 저장된 키·동의·사용량·도로 설정을 읽는다(키는 기기에만).
  routingSettings.attachStorage(bridge as unknown as { setLocalStorage?(k: string, v: string): Promise<boolean>; getLocalStorage?(k: string): Promise<string> })
  roadSettings.attachStorage(bridge as unknown as { setLocalStorage?(k: string, v: string): Promise<boolean>; getLocalStorage?(k: string): Promise<string> })
  // v0.6.1 — 브리지 확보 뒤 저장된 언어 선택을 읽어 우선 적용(없거나 'auto' 면 시스템 로케일 유지)
  langStoreDeps.bridge = bridge as unknown as typeof langStoreDeps.bridge
  try {
    const savedPref = await langStore.load()
    // 저장된 언어는 boot 때(진행 중 저장·다운로드 없음) 적용 — busy 가드와 무관하게 반영
    if (savedPref !== langPref) {
      langPref = savedPref
      effectiveLang = effectiveLanguage(savedPref, uiLang)
      remountDiag()
      pluginRef.current?.setLang(effectiveLang)
    }
  } catch (e) {
    state.bootErrors.push(`ui-lang: ${errorText(e)}`)
    publish()
  }
  try {
    await routingSettings.load()
  } catch (e) {
    state.bootErrors.push(`routing: ${errorText(e)}`)
    publish()
  }
  try {
    await roadSettings.load()
  } catch (e) {
    state.bootErrors.push(`roads-settings: ${errorText(e)}`)
    publish()
  }
  diagRef.current?.refreshRouting()
  diagRef.current?.refreshRoadPacks()

  try {
    const langTag = uiLang
    const plugin = new ToiletGlassesPlugin({
      bridge,
      lang: effectiveLang,
      imperial: prefersImperial(langTag),
      routingSettings,
      routingManager,
      onDiag: (d) => {
        state.plugin = d
        publish()
      },
      loadFacilities: async (lat, lon, radiusM) => {
        const r = await loader.loadFacilitiesAround(lat, lon, { radiusM })
        return {
          facilities: r.facilities,
          region: r.region,
          regions: r.regions,
          layersLoaded: r.layersLoaded,
          sourcesUsed: r.sourcesUsed,
          errors: r.errors,
        }
      },
      loadRoadLines: (lat, lon, opts) =>
        loader.loadRoadLinesAround(lat, lon, { ...(opts ?? {}), autoLive: roadSettings.autoLive }),
      // v0.7.1 F-16 — 로딩 중 `오프라인 도로 팩` 권장 안내는 첫 실행이거나 저장된 오프라인 팩이 없을 때만 보인다
      showLoadingNotice: async () => {
        const flagKey = 'tn.loading.notice.seen.v1'
        try {
          let seen: string | null = null
          if (typeof bridge.getLocalStorage === 'function') {
            try {
              seen = (await bridge.getLocalStorage(flagKey)) ?? null
            } catch {
              seen = null
            }
          }
          if (!seen) {
            if (typeof bridge.setLocalStorage === 'function') {
              await bridge.setLocalStorage(flagKey, '1').catch(() => false)
            }
            return true
          }
          const packs = await offlineRoads.listMeta().catch(() => [])
          return packs.length === 0
        } catch {
          return true
        }
      },
    })
    pluginRef.current = plugin
    // 백그라운드에서 돌아오면 위치 스트림이 끊겼을 수 있다 — Even Hub 문서 권고대로 재구독한다.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void plugin.handleResume()
      })
    }
    await plugin.start()
  } catch (e) {
    state.bootErrors.push(`boot: ${errorText(e)}`)
    publish()
  }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  void bootG2()
}
