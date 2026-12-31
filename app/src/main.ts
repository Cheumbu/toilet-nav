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
import { APP_VERSION, COMPASS_MAX_AUTO_RETRIES, DEFAULT_FEATURE_FLAGS, POCKET_HIDDEN_GRACE_MS } from './config.ts'
import { CompassSettingsStore } from './core/heading/compass-settings.ts'
import { FlowDepthSettingsStore } from './core/flow-depth-settings.ts'
import { createCompassSensor, shouldAutoDisableCompass, type CompassSensor, type CompassSensorState } from './companion/compass-sensor.ts'
import { PocketSession, createDomPocketOverlay, type PocketOverlayPort } from './companion/pocket-mode.ts'
import { ScreenWakeLockManager } from './companion/wake-lock.ts'
import { prefersImperial } from './core/geo.ts'
import { RoadSettingsStore } from './core/roads-settings.ts'
import { RoutingManager } from './core/routing/manager.ts'
import { RoutingSettingsStore } from './core/routing/settings.ts'
import { createLayerCache } from './data/cache.ts'
import { ToiletDataLoader } from './data/loader.ts'
import { createOfflineRoadPackStore } from './data/roads-regions.ts'
import { errorText, type DiagSnapshot } from './diag.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from './glasses/plugin.ts'
import { isAbsoluteCompassSupported } from './glasses/compass-prompt.ts'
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
  // v0.9.0 — 폰 나침반 opt-in 설정(기본 OFF) · Android deviceorientationabsolute 단독 어댑터
  const compassSettings = new CompassSettingsStore(null)
  // v1.2.0 — 폰 설정 `입체 지도(2.5D)` 토글(기본 ON) — OFF 면 v1.1.3 평면 E-70 복귀
  const flowDepthSettings = new FlowDepthSettingsStore(null)
  const compassSensorRef: { current: CompassSensor | null } = { current: null }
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
    // v0.9.0 — 폰 설정 `방향` 섹션(나침반 방향 사용 · opt-in 기본 OFF)
    heading: {
      settings: compassSettings,
      lang: effectiveLang,
      available: DEFAULT_FEATURE_FLAGS.compassFusionV1 === true,
      onToggle: (enabled) => setCompassToggle(enabled),
      // v1.1.3(F-02) — 1회성 복구 안내를 닫으면 다시 보여 주지 않는다(저장). 자동 ON 복원은 하지 않는다
      onDismissNotice: () => {
        void compassSettings.dismissRecoveryNotice()
        diagRef.current?.refreshHeading()
      },
      getStatus: () =>
        pluginRef.current?.compassUiStatus() ?? {
          sensorState: compassSensorRef.current?.state ?? 'idle',
          calibrationHint: false,
          retryCount: compassSensorRef.current?.stats.retryCount ?? 0,
          maxRetries: compassSensorRef.current?.stats.maxRetries ?? COMPASS_MAX_AUTO_RETRIES,
          stats: compassSensorRef.current?.stats ?? null,
        },
    },
    // v1.2.0 — 폰 설정 `지도 표시` 섹션(입체 지도 2.5D 토글 · 기본 ON)
    flowDepth: {
      settings: flowDepthSettings,
      lang: effectiveLang,
      available: DEFAULT_FEATURE_FLAGS.flowDepthAdaptive === true,
      onToggle: (enabled) => setFlowDepthToggle(enabled),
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

  /**
   * v1.1.1 — 확정 기능 부재(terminal)일 때만 사용자 opt-in 을 자동 OFF 한다(자동 재요청 0회).
   *  일시적 무응답(stale·starting) · 일시정지(paused)는 설정을 건드리지 않는다 — 저장된 '1' 유지.
   *  중복 호출은 compassSettings.enabled 가 이미 false 라 무해하다.
   */
  const applyCompassTerminal = (state: CompassSensorState): void => {
    if (!shouldAutoDisableCompass(state)) return
    if (!compassSettings.enabled) return
    void compassSettings.setEnabled(false)
    pluginRef.current?.setCompassEnabled(false)
    diagRef.current?.refreshHeading()
  }

  /** v0.9.0 — 나침반 센서 어댑터(지연 생성 — 생성만으로는 리스너 0 · 권한 요청 0) */
  const ensureCompassSensor = (): CompassSensor => {
    if (compassSensorRef.current) return compassSensorRef.current
    const sensor = createCompassSensor({
      // v1.1.0(pocketHiddenPolicyV1) — 활성 안내 중이면 hidden 유예(1.5초) 동안 리스너를 유지한다(비활성은 기존 즉시 해제)
      holdOnHidden: () => DEFAULT_FEATURE_FLAGS.pocketHiddenPolicyV1 !== false && pluginRef.current?.navigationActive() === true,
      hiddenGraceMs: POCKET_HIDDEN_GRACE_MS,
      onSample: (sample) => {
        pluginRef.current?.onCompassSample(sample)
        pluginRef.current?.setCompassSensorStats(sensor.stats)
      },
      onState: (state) => {
        pluginRef.current?.onCompassSensorState(state)
        pluginRef.current?.setCompassSensorStats(sensor.stats)
        // v1.1.1 — 확정 기능 부재일 때만 자동 OFF. 일시적 무응답(stale)은 설정을 유지한다
        applyCompassTerminal(state)
        diagRef.current?.refreshHeading()
      },
    })
    compassSensorRef.current = sensor
    return sensor
  }

  /** v0.9.0 — 토글 제스처 핸들러: 설정 저장 + 플러그인 반영 + 센서 start/stop(동기 · 권한 요청 API 호출 0) */
  const setCompassToggle = (enabled: boolean): void => {
    const on = enabled === true && DEFAULT_FEATURE_FLAGS.compassFusionV1 === true
    void compassSettings.setEnabled(on)
    pluginRef.current?.setCompassEnabled(on)
    const sensor = ensureCompassSensor()
    if (on) {
      // v1.1.1 — 명시적 사용자 ON: terminal 래치와 재시도 예산을 정리하고 환경을 다시 검사한다(자동 권한 요청 0)
      sensor.stop()
      const st = sensor.start()
      pluginRef.current?.onCompassSensorState(st)
      pluginRef.current?.setCompassSensorStats(sensor.stats)
      applyCompassTerminal(st)
      // v1.1.3(F-07) — 명시적 사용자 ON 제스처에서만 권한 요청 결과를 확인한다(자동 요청 0)
      //  결과가 denied 이거나 요청이 거부되면 센서가 즉시 terminal denied 로 전이한다(재시도 0)
      if (st !== 'denied') {
        void sensor.requestPermission().then((after) => {
          pluginRef.current?.onCompassSensorState(after)
          pluginRef.current?.setCompassSensorStats(sensor.stats)
          applyCompassTerminal(after)
          diagRef.current?.refreshHeading()
        })
      }
    } else {
      sensor.stop()
      pluginRef.current?.onCompassSensorState(sensor.state)
      pluginRef.current?.setCompassSensorStats(sensor.stats)
    }
    diagRef.current?.refreshHeading()
  }

  /** v1.2.0 — `입체 지도(2.5D)` 토글: 설정 저장 + 안경 플러그인에 즉시 반영(1탭 OFF → 평면 E-70 복귀) */
  const setFlowDepthToggle = (enabled: boolean): void => {
    const on = enabled === true && DEFAULT_FEATURE_FLAGS.flowDepthAdaptive === true
    void flowDepthSettings.setEnabled(on)
    pluginRef.current?.setFlowDepthEnabled(on)
    diagRef.current?.refreshFlowDepth()
  }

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

  // ------------------------------------------------------------------------- v1.1.0 포켓 모드 · Wake Lock · hidden 정책
  //  포켓 모드 = 안내 시작 시 자동 진입하는 OLED 순수 검정 오버레이(터치 잠금 · 길게 눌러 해제).
  //  정직한 한계: 물리적으로 화면을 끈 채의 무중단 안내는 WebView 단독으로 보장할 수 없다.
  const wakeLock = DEFAULT_FEATURE_FLAGS.wakeLockV1 !== false ? new ScreenWakeLockManager() : null
  const pocketOverlayRef: { current: PocketOverlayPort | null } = { current: null }
  const pocketSession = new PocketSession({
    wakeLock,
    getLang: () => effectiveLang,
    onRender: (view) => {
      if (DEFAULT_FEATURE_FLAGS.pocketModeV1 === false) return
      if (typeof document === 'undefined') return
      if (!pocketOverlayRef.current) {
        pocketOverlayRef.current = createDomPocketOverlay(document, {
          onPointerDown: () => pocketSession.pointerDown(),
          onPointerUp: () => pocketSession.pointerUp(),
          onExit: () => pocketSession.exitManual(),
          onRelock: () => pocketSession.relock(),
          // v1.1.3(F-01) — 수동 종료 뒤 `포켓 모드 다시 켜기` 버튼 → reenter()(목적지·경로·앵커 유지)
          onReenter: () => pocketSession.reenter(),
        })
      }
      pocketOverlayRef.current.render(view)
    },
    onCriticalStatus: (status) => {
      // v1.1.0(pocketHiddenPolicyV1) — 유예를 넘긴 hidden = BACKGROUND_RISK, 복귀 = RECOVERING
      if (status === 'BACKGROUND_RISK') pluginRef.current?.noteBackgroundRisk()
      else if (status === 'RECOVERING') pluginRef.current?.noteRecovering()
    },
    onResync: () => {
      // 복귀 재동기화 — 나침반 센서 재시작 + 위치 스트림 재구독·새 위치 요청(handleResume)
      const sensor = compassSensorRef.current
      if (sensor && compassSettings.enabled) {
        const st = sensor.start()
        pluginRef.current?.onCompassSensorState(st)
      }
      void pluginRef.current?.handleResume()
    },
  })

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
  compassSettings.attachStorage(bridge as unknown as { setLocalStorage?(k: string, v: string): Promise<boolean>; getLocalStorage?(k: string): Promise<string> })
  flowDepthSettings.attachStorage(bridge as unknown as { setLocalStorage?(k: string, v: string): Promise<boolean>; getLocalStorage?(k: string): Promise<string> })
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
  try {
    await compassSettings.load()
  } catch (e) {
    state.bootErrors.push(`compass-settings: ${errorText(e)}`)
    publish()
  }
  try {
    await flowDepthSettings.load()
  } catch (e) {
    state.bootErrors.push(`flow-depth-settings: ${errorText(e)}`)
    publish()
  }
  diagRef.current?.refreshRouting()
  diagRef.current?.refreshRoadPacks()
  diagRef.current?.refreshHeading()
  diagRef.current?.refreshFlowDepth()

  try {
    const langTag = uiLang
    const plugin = new ToiletGlassesPlugin({
      bridge,
      lang: effectiveLang,
      imperial: prefersImperial(langTag),
      routingSettings,
      routingManager,
      // v1.0.0(#6 compassPrompt) — Android deviceorientationabsolute 지원 기기에서만 1회 안내 카드 · 동의 시 setCompassToggle(true)
      compassSupport: () =>
        isAbsoluteCompassSupported(
          typeof window !== 'undefined'
            ? (window as unknown as { DeviceOrientationEvent?: unknown; ondeviceorientationabsolute?: unknown })
            : null,
        ),
      onCompassConsent: () => setCompassToggle(true),
      // v1.2.0 — 폰 설정 `입체 지도(2.5D)` 토글(기본 ON · OFF 면 v1.1.3 평면 E-70 경로 그대로)
      flowDepthEnabled: () => flowDepthSettings.enabled,
      // v1.1.0(pocketModeV1) — 안내 시작 시 포켓 모드 자동 진입 · 종료 시 해제(Wake Lock 도 함께)
      onNavigationActivity: (active) => {
        if (active) pocketSession.startNavigation()
        else pocketSession.stopNavigation()
      },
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
      // v0.9.1 — z14 상세 약도(건물·골목·공원·라벨): 온라인 실시간(자동 받기) 허용 시에만, 기본 간선 위에 병행 합성
      // v0.9.2 — autoLive 게이트는 플러그인이 최신값으로 판단(detailAutoLive) — OFF 면 요청 자체를 하지 않는다(DZ-33·DX-03)
      loadDetail: (lat, lon, opts) => loader.loadDetailSketchAround(lat, lon, opts),
      detailAutoLive: () => roadSettings.autoLive === true,
      detailStats: () => loader.detailCacheStats(),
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
    // v1.1.0(pocketHiddenPolicyV1) — 활성 안내 중 hidden 은 1.5초 유예 뒤 BACKGROUND_RISK · 복귀 시 RECOVERING 재동기화.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          if (DEFAULT_FEATURE_FLAGS.pocketHiddenPolicyV1 !== false) {
            plugin.noteHidden()
            pocketSession.handleHidden()
          }
          return
        }
        // visible — 유예를 넘겼다면 복귀 재동기화(RECOVERING)가 handleResume 까지 이어서 부른다
        if (DEFAULT_FEATURE_FLAGS.pocketHiddenPolicyV1 !== false) {
          const resyncing = pocketSession.handleVisible()
          if (resyncing) return
        }
        void plugin.handleResume()
      })
    }
    await plugin.start()
    // v0.9.0 — 저장된 opt-in(기본 OFF)이 ON 일 때만 시작(권한 요청 API 호출 없음 · 실패 시 조용히 GPS-only)
    if (compassSettings.enabled) {
      const sensor = ensureCompassSensor()
      pluginRef.current?.setCompassEnabled(true)
      const st = sensor.start()
      pluginRef.current?.onCompassSensorState(st)
      pluginRef.current?.setCompassSensorStats(sensor.stats)
      applyCompassTerminal(st)
      diagRef.current?.refreshHeading()
    }
  } catch (e) {
    state.bootErrors.push(`boot: ${errorText(e)}`)
    publish()
  }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  void bootG2()
}
