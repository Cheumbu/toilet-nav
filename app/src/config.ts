/**
 * App configuration — public deployment values.
 * `scripts/configure_owner.py` substitutes owner/repo/data tag/package id for forks.
 *
 * - `PUBLIC_OWNER` / `PUBLIC_REPO` build the GitHub Pages data base URL.
 * - `DATA_TAG` is the git tag holding the published data on jsDelivr (fallback mirror),
 *   e.g. `data-2026.12.27.3`. Published tags are immutable — never overwrite one; publish a new tag.
 */
import type { LayerId } from './data/types.ts'

export const PUBLIC_OWNER = 'Cheumbu'
export const PUBLIC_REPO = 'toilet-nav'
/** Data tag for the jsDelivr mirror (set by scripts/configure_owner.py --data-tag). */
export const DATA_TAG = 'data-2026.12.27.4'

/** GitHub Pages host — DNS hostnames are lowercase (https://cheumbu.github.io) */
export const PAGES_HOST = `${PUBLIC_OWNER.toLowerCase()}.github.io`
/** Primary data source (1st): GitHub Pages project site */
export const PAGES_DATA_BASE = `https://${PAGES_HOST}/${PUBLIC_REPO}`
/** Fallback (2nd): jsDelivr mirror of the same data tag (plain GET, no custom headers) */
export const JSDELIVR_DATA_BASE = `https://cdn.jsdelivr.net/gh/${PUBLIC_OWNER}/${PUBLIC_REPO}@${DATA_TAG}`

export interface DataSource {
  id: 'github-pages' | 'jsdelivr'
  baseUrl: string
}

export const DATA_SOURCES: DataSource[] = [
  { id: 'github-pages', baseUrl: PAGES_DATA_BASE },
  { id: 'jsdelivr', baseUrl: JSDELIVR_DATA_BASE },
]

/** Per-layer sub-path (layers are separate files, manifests and cache keys) */
export const LAYER_PATHS: Record<LayerId, string> = {
  odbl: 'odbl',
  'public-seoul': 'public-seoul',
}

export const ROADS_KR_MANIFEST_PATH = 'roads/kr/manifest.json'

/** v0.5.2 — 해외 주요 여행지 오프라인 도로 팩(도시권) 카탈로그 · 파일 경로 접두 */
export const ROADS_REGIONS_MANIFEST_PATH = 'roads/regions/manifest.json'
export const ROADS_REGIONS_PATH_PREFIX = 'roads/regions/'

/** v0.5.2 — 오프라인 도로 팩 저장 상한(50 MiB). 일반 LRU 캐시(20 MiB)와 분리된 별도 스토어. */
export const OFFLINE_ROADS_MAX_BYTES = 50 * 1024 * 1024

/** v0.5.2 — 오프라인 팩 지역 판정 여유(도) — 지역 bb 경계 바로 밖에서도 저장된 팩을 쓴다 */
export const ROADS_REGION_MARGIN_DEG = 0.01

/** 글로벌 공간 인덱스(v0.5.0) — odbl 레이어의 `geoindex.<sha12>.json.gz`. manifest.geoindex.file 우선. */
export const GEOINDEX_DEFAULT_FILE = 'geoindex.json.gz'

/**
 * v0.6.0 — 한국 판정 상자들 [south, west, north, east] (제주·울릉도·독도 포함).
 *  - v0.5.x 의 단일 사각형 [33.0, 124.0, 39.0, 132.5] 은 쓰시마(34.1~34.7N, 129.2~129.5E)와
 *    규슈·야마구치·히로시마(33.0~34.8N, 130~132.5E)까지 포함해 isKorea 가 오판했다(감사 지적).
 *  - 본토는 위도 띠로 나눠 남해안(33.9~35.0N)은 거제(128.85E)까지, 동해안은 129.7E 까지만 포함한다.
 *    → 쓰시마 최서단(129.17E)은 남해안 띠 밖, 규슈·혼슈 서단은 위도 띠 밖.
 */
export const KR_BBOXES: Array<[number, number, number, number]> = [
  [33.90, 125.00, 35.00, 128.85], // 남해안 본토 — 제주·거제 포함, 쓰시마 제외
  [35.00, 124.50, 36.60, 129.65], // 충청·경상 남부 (부산·울산·포항)
  [36.60, 124.50, 38.65, 129.70], // 수도권·강원 (백령도 포함)
  [33.05, 126.10, 33.62, 127.00], // 제주도
  [37.40, 130.70, 37.60, 131.00], // 울릉도
  [37.20, 131.80, 37.30, 131.90], // 독도
]
/** 한국 상자들의 바깥 상자(문서·개요용 — isKorea 판정에는 쓰지 않는다) */
export const KR_BBOX: [number, number, number, number] = [33.05, 124.50, 38.65, 131.90]

/** Network timeouts (audit P1-6): per-host 4 s, whole request (all fallbacks) 15 s. */
export const HOST_TIMEOUT_MS = 4000
export const TOTAL_TIMEOUT_MS = 15000

/** OpenFreeMap — single origin (free, no API key). Phone map (web companion build) + v0.5.2 live z13 road sketch. */
export const OPENFREEMAP_ORIGIN = 'https://tiles.openfreemap.org'
export const OPENFREEMAP_STYLE_URL = `${OPENFREEMAP_ORIGIN}/styles/liberty`
export const OPENFREEMAP_STYLE_FALLBACKS = [`${OPENFREEMAP_ORIGIN}/styles/bright`, `${OPENFREEMAP_ORIGIN}/styles/positron`]

// --------------------------------------------------------------------------- v0.5.2 OpenFreeMap 실시간 z13 도로 약도
/** OpenFreeMap TileJSON — `tiles: ["<origin>/planet/<date>_pt/{z}/{x}/{y}.pbf"]` 템플릿을 준다(1시간 캐시). */
export const OFM_TILEJSON_URL = `${OPENFREEMAP_ORIGIN}/planet`
/** TileJSON 조회 실패 시에만 쓰는 마지막 실측 템플릿(2026-12-27 실측). */
export const OFM_TILE_TEMPLATE_FALLBACK = `${OPENFREEMAP_ORIGIN}/planet/20261220_080001_pt/{z}/{x}/{y}.pbf`
/** 실시간 도로 타일 줌 — z13 고정(z14 상시 조회·z15 금지). */
export const OFM_ROADS_ZOOM = 13
/** 약도 bbox 와 교차하는 타일 최대 개수(1~4개, 3×3 일괄 금지). */
export const OFM_MAX_TILES = 4
/** 동시 요청 상한(≤2, OpenFreeMap 오프라인 조건 4 이하). */
export const OFM_TILE_CONCURRENCY = 2
/** 도로선 단순화 허용오차(m) — 오프라인 팩과 같은 DP 20 m. */
export const OFM_SIMPLIFY_TOL_M = 20
/** 실시간 타일 IndexedDB 캐시 레이어 이름(일반 20 MiB LRU 공용). */
export const OFM_CACHE_LAYER = 'ofm'

/**
 * v0.9.1 — z14 상세 약도 정책(MAP_POLICY) — 4인 회의 REPORT.md 정본.
 *  · 상세 약도(건물·골목·보행로·공원)는 기본 z13(z13 간선·한국 roads/kr) 위에 **병행 합성**하는 제한 조회다.
 *  · z14 전면 상시 조회·z15 금지. 상세 캐시는 공용 20 MiB LRU 와 별도 레이어(`ofm-detail`)로 두고
 *    6 MiB 상한을 강제한다(detailCacheMaxBytes). 세션 메모리(원본 타일 바이트)는 8 MiB 상한(sessionMemMaxBytes).
 *  · 요청 실패·오프라인·고밀도 초과 시 즉시 기존 z13/roads/kr 간선 약도로 무중단 폴백한다.
 *  · 렌더 상한: 건물 최소 면적 20~50㎡(30㎡)·화면 면적 ≥9px²·최대 120개·전체 정점 8,000개,
 *    골목/보행로 최소 2px·밝기 5~6·단순화 5m, 공원 채움 1, 건물 채움 2·외곽선 4,
 *    POI 제외, 라벨(역 이름 또는 핵심 도로명) 최대 1개·최소 11px·회전 없음, 적응형 축척바(25/50/100m) 1개.
 */
export const MAP_POLICY = {
  baseZoom: 13,
  detailZoom: 14,
  maxTiles: 4,
  concurrency: 2,
  detailCacheLayer: 'ofm-detail',
  detailCacheMaxBytes: 6 * 1024 * 1024,
  sessionMemMaxBytes: 8 * 1024 * 1024,
  /** v0.9.2 — 상세 타일 실패 백오프(타일 키별 30s → 2배 → 최대 300s) */
  detailRetryBaseMs: 30_000,
  detailRetryMaxMs: 300_000,
  allowZoom15: false,
  /** 온라인 실시간(자동 받기)이 허용되면 한국에서도 roads/kr 위에 z14 상세를 병행한다 */
  allowDetailInKorea: true,
  /** 배경 선반입 없음 — 화면에 보이는 약도 기준으로만 상세를 요청한다 */
  allowBackgroundPrefetch: false,
  // 건물
  buildingMinAreaM2: 30,
  buildingMinScreenPx2: 9,
  buildingMaxCount: 120,
  buildingMaxVertices: 8000,
  buildingFillBrightness: 2,
  buildingOutlineBrightness: 4,
  // 골목·이면·보행로
  detailSimplifyTolM: 5,
  minorMinPx: 2,
  minorBrightness: 5,
  minorFootwayBrightness: 6,
  minorMaxLines: 240,
  minorMaxVertices: 6000,
  // 공원·물
  parkBrightness: 1,
  parkMinScreenPx2: 4,
  parkMaxCount: 40,
  waterBrightness: 2,
  // 라벨·축척바
  labelMaxCount: 1,
  labelMinPx: 11,
  scaleBarStepsM: [25, 50, 100] as const,
  scaleBarMinPx: 24,
  scaleBarMaxPx: 64,
} as const
/** 실시간 도로 자동 받기 기본값(켜짐). 설정 OFF → 저장된 오프라인 팩만 사용. */
export const DEFAULT_AUTO_LIVE_ROADS = true

/** IndexedDB per-layer cache cap (20 MB total, LRU) */
export const CACHE_MAX_BYTES = 20 * 1024 * 1024

/** v0.6.0 — IndexedDB 스키마 이름·버전 (v1 → v2: 메타 스토어·stats·[layer, at] 인덱스 추가, 무손실 마이그레이션) */
export const CACHE_DB_NAME = 'toilet-nav-cache'
export const CACHE_DB_VERSION = 2
export const OFFLINE_ROADS_DB_NAME = 'toilet-nav-offline-roads'
export const OFFLINE_ROADS_DB_VERSION = 2

/** v0.6.0 — 한국 roads/kr 번들 디코드 결과 LRU 메모 캐시 (반복 IndexedDB 읽기·gzip 재해제 제거) */
export const BUNDLE_MEMO_MAX_ENTRIES = 12
export const BUNDLE_MEMO_MAX_BYTES = 8 * 1024 * 1024
/** 디코드 메모리 추정 배수(압축 크기 × 3) — 디코드 JSON 은 압축보다 대략 2~3배 */
export const BUNDLE_DECODE_WEIGHT_FACTOR = 3
/** v0.6.0 — OpenFreeMap 타일 디코드 메모 캐시 상한(항목 수, LRU) */
export const OFM_TILE_MEMO_MAX_ENTRIES = 48
/** v0.6.0 — TileJSON 조회 실패 후 재시도까지 기다리는 시간(ms) — 1회 실패로 세션 내내 고정되지 않는다 */
export const OFM_TILEJSON_RETRY_MS = 60_000

/** G2 glasses screen and sketch image size */
export const G2_SCREEN_WIDTH = 576
export const G2_SCREEN_HEIGHT = 288
export const SKETCH_WIDTH = 288
export const SKETCH_HEIGHT = 144

/** v0.3.0 B안 — 이동 화면 다이얼 이미지(큰 픽셀 화살표 + 큰 거리 숫자) 크기 (x=0, y=0) */
export const DIAL_WIDTH = 132
export const DIAL_HEIGHT = 144

/** v0.5.3 — 로딩 화면 1안(위치 핀 + 화장실 픽토그램 + 리플) 아트 이미지 컨테이너 (가운데 정렬 · SDK 한도 288×144 이내) */
export const LOADING_ART_WIDTH = 96
export const LOADING_ART_HEIGHT = 110
export const LOADING_ART_Y = 12
/** v0.5.3 — 로딩 점 3개(`● ○ ○` → `○ ● ○` → `○ ○ ●`) 순환 간격(ms). v0.5.4 — 600→1,000 ms (G2 ≈800 ms 갱신보다 느리게, 요청 40% 감소) */
export const LOADING_DOTS_INTERVAL_MS = 1000

/** v0.3.0 방향 스무딩·지터 방지 기본값 */
/** 원형 EMA 계수(sin/cos 평활 → atan2) */
export const HEADING_EMA_ALPHA = 0.3
/** 화살표 16방향 전환 히스테리시스(도) */
export const ARROW_HYSTERESIS_DEG = 5
/** 약도 최소 회전 각(도) — 이보다 작은 heading 변화로는 약도를 다시 그리지 않는다 */
export const SKETCH_MIN_ROTATE_DEG = 15
/** 같은 이미지 컨테이너(다이얼·약도) 최소 갱신 간격(ms) */
export const IMAGE_MIN_INTERVAL_MS = 1000
/** heading 복구: 끊겼다가 다시 들어올 때 연속 유효 수신 횟수 */
export const HEADING_RECOVER_FIXES = 2

/** 이동 화면 진행 막대 칸 수 (█ 채움 / ▁ 빈칸) */
export const PROGRESS_BAR_CELLS = 20
/** 이동 시작 거리가 이보다 짧으면 진행 막대를 그리지 않는다 (도착 판정 20m 보다 약간 위) */
export const MOVE_START_PROGRESS_MIN_M = 15

/** 약도 표시 폭 자동 축척 범위(m) — 시설 거리 × 4, 300~1000m */
export const SKETCH_SPAN_MIN_M = 300
export const SKETCH_SPAN_MAX_M = 1000

/**
 * v0.9.6 — 지나온 길(passed) 꼬리 길이(m). 현재 위치(진행 지점)에서 거꾸로 실제 지리 거리 25m 까지만 남긴다.
 * (픽셀 거리가 아니라 미터 기준 — 줌/축척이 바뀌어도 꼬리 길이가 일관된다. 시작점이 25m 이내면 시작점까지 전부 유지.)
 */
export const SKETCH_PASSED_TAIL_M = 25

/** 롤백용 기능 플래그(v0.3.0 B안) — 기본 모두 true */
export interface FeatureFlags {
  /** 이동 화면 큰 화살표 다이얼 + 분할 텍스트 레이아웃. false → v0.2.1 이동 화면(글리프 화살표 + 약도 중앙) */
  largeArrow: boolean
  /** heading-up 약도 회전·상대 방위. false → 항상 north-up + 절대 방위 */
  headingUp: boolean
  /** 실측 폭 줄바꿈·위계(textColor) 레이아웃. false → v0.2.1 26단위 가드 */
  measuredTextLayout: boolean
  /** v0.8.1 — 내비급 방향·헤딩 엔진(core/heading). false → v0.8.0 원형 EMA(v0.3.0) 경로로 롤백 */
  headingEngineV2: boolean
  /** v0.8.1 → v1.0.0 — 보수적 변위 벡터 heading 보조(기본 ON · ≥12m 누적 변위 + acc/speed 게이트) */
  headingDisplacement: boolean
  /**
   * v0.9.0 — 폰 나침반 융합(축소안 A: 정지·저속 + 손에 든 폰). 코드 게이트 활성(true).
   * 실제 동작은 사용자 opt-in 토글 `compassEnabled`(기본 OFF)와 함께일 때만 시작한다.
   */
  compassFusionV1: boolean
  /** v0.9.1 — z14 상세 약도(건물·골목·공원·축척·라벨) 합성. false → 기존 간선 약도만 */
  detailSketchV1: boolean
  /** v0.9.1 — 한국 roads/kr 위에 OFM z14 상세 병행(온라인 허용 시). false → 한국은 상세 없음 */
  ofmDetailKoreaV1: boolean

  // ------------------------------------------------------------------ v1.0.0 통합 실시간 내비 패치 — 항목별 롤백 플래그
  /** #1 약도 티어 3초·3m·최대 대기 6초. false → v0.9.6(5초·10m·15초) */
  adaptiveSketch: boolean
  /** #2 긴급 약도 예산(1,500ms · 41,472B/min · 20,736B 버스트). false → 긴급 약도 없음 */
  urgentSketch: boolean
  /** #3 공통 이미지 예산 상한(550KB/min) · latest-wins · 여정 ID 폐기. false → v0.9.6 그대로 */
  unifiedScheduler: boolean
  /** #4 폴링 공백 단축(2s 공백 → 1.5s 폴링). false → 3s·2s */
  fastLocationFallback: boolean
  /** #5 변위 벡터 헤딩 기본 ON 롤백 스위치. false → headingDisplacement 무시(기본 OFF 와 같음) */
  autoHeadingFusion: boolean
  /** #6 첫 이동 시작 시 나침반 opt-in 안내 카드 1회. false → 카드 없음(자동 켜기 없음) */
  compassPrompt: boolean
  /** #7 단일 통합 뷰(기본 약도 상시 · 방향 카드 탭 보조 · 왼쪽 열 다음 행동). false → v0.9.6 */
  unifiedNavView: boolean
  /** #8 단계형 회전 카운트다운 · 곧(30m) · 여기서(5m·acc≤25·2 fix). false → v0.9.6(10m·15m·acc≤15) */
  adaptiveTurnDistance: boolean
  /** #9 위치 신선도 표시(`GPS 지연 · N초 전` 등) · 마지막 fix vs BLE 전송 성공 시각 분리. false → v0.7.1 문구 */
  freshnessUI: boolean
  /** #10 자동 재탐색 기본 ON(미저장 시 true) · max(35m,2×acc) · HOLD 금지 · 40/50 예약. false → v0.9.6 기본 OFF·35m */
  autoRerouteDefault: boolean
  /** #11 이탈 배너 로컬 복귀 방향 화살표(API 0). false → `메뉴에서 재탐색` 문구 */
  localRejoinHint: boolean
  /** #12 도착 v2(30m 근처 · 15m 입구 확인 · 확인 후 도착 · 정확도 불량 확인 중). false → v0.7.1 도착 상태 머신 */
  arrivalV2: boolean
  /** #13 진동·TTS 탐지·호출부 — **기본 OFF**(실기기 검증 전) */
  voiceHaptic: boolean
  /** #14 더 가까운 화장실 빠른 전환(메뉴 → 확인 → 직선 안내, API 0). false → 메뉴 항목 없음 */
  quickDestinationSwitch: boolean

  // ------------------------------------------------------------------ v1.1.0 포켓 내비게이션 + 달리기 적응형 안내 엔진 — P0(기본 ON)
  /** P0-1 올블랙 포켓 모드(안내 시작 자동 진입 · 길게 눌러 해제 · '폰 화면을 켜 두세요' 1회). false → 포켓 모드 없음 */
  pocketModeV1: boolean
  /** P0-2 Screen Wake Lock 지원 감지·획득·해제·실패 폴백. false → Wake Lock 요청 0회 */
  wakeLockV1: boolean
  /** P0-3 hidden 유예(1.5초) · BACKGROUND_RISK · 복귀 RECOVERING 재동기화. false → v1.0.0 즉시 해제 정책 */
  pocketHiddenPolicyV1: boolean
  /** P0-4 속도별 위치 신선도 임계값 · 복귀(resume) 가드. false → v1.0.0 임계값(3/5/10초) */
  locationFreshnessV1: boolean
  /** P0-5 3단계 속도 프로필(WALK/FAST/RUN) 자동 전환(히스테리시스·저신뢰 보류). false → 항상 WALK */
  speedProfileV1: boolean
  /** P0-6 TTC(시간 기준) 회전 단계(곧/준비/즉시) · 회전 ID 단계 고정 · '여기서' 는 거리·신뢰도 제한 유지. false → v1.0.0 고정 30m */
  ttcManeuverV1: boolean
  /** P0-7 BLE 우선순위(latest-wins) 큐 · 회전 임박 시 약도 억제. false → v1.0.0 순서 그대로 */
  blePriorityV1: boolean
  /** P0-8 RUN/FAST 적응형 안경 UI(큰 화살표 + 남은 초 + 거리 + 상태 줄, 5개 국어). false → v1.0.0 레이아웃 */
  runUiV1: boolean

  // ------------------------------------------------------------------ v1.1.0 P1 — 실기기 검증 전까지 기본 OFF
  /** P1-1 속도·정확도 적응형 EMA α(프로필별). **기본 OFF** */
  adaptiveEmaV1: boolean
  /** P1-2 단기 예측 위치(표시 전용 — 도착·이탈·회전 완료 판정 절대 금지). **기본 OFF** */
  positionPredictionV1: boolean
  /** P1-3 속도별 GPS:나침반 헤딩 가중 역전 · 원형 평균(FAST/RUN·포켓). **기본 OFF** */
  speedHeadingFusionV1: boolean
  /** P1-4 약도 전방 치우침 look-ahead(60/70/80%). **기본 OFF** */
  sketchLookAheadV1: boolean
  /** P1-5 회전 12~15초 전 다음 회전 약도 선제 렌더. **기본 OFF** */
  sketchPreRenderV1: boolean

  // ------------------------------------------------------------------ v1.1.2 E-70 Camera Anchor Hybrid
  /** v1.1.2 — 경로 약도 카메라 앵커(첫 프레임 가운데 → 신뢰 이동 뒤 단계적으로 0.7 전방 앵커 · 회전축 self). false → v1.1.1 중간 중심 동작. `sketchLookAheadV1` 과 조합하지 않는다 */
  routeCameraAnchorV1: boolean

  // ------------------------------------------------------------------ v1.2.0 G2 FlowDepth Adaptive (F2, k=0.40) — 적응형 2.5D 약도
  /** v1.2.0 최상위 플래그 — 적응형 2.5D(완만 원근 + 수직 [WC] 비콘 + 선택 블록 + 상태 전환). false → v1.1.3 평면 E-70 경로 그대로(바이트 동일) */
  flowDepthAdaptive: boolean
  /** 하위 롤백 — 완만 원근 투영(k=0.40). false → 원근 없이 평면 E 렌더(수직 핀·테이퍼 리본 유지) */
  perspectiveProjection: boolean
  /** 하위 롤백 — 수직 [WC] 비콘 핀. false → 바닥 [WC] 뱃지 */
  verticalWCBeacon: boolean
  /** 하위 롤백 — 선택 솔리드 블록(최대 3개). false → 입체 블록 없음 */
  selectiveExtrusion: boolean
  /** 하위 롤백 — 자동 모드 전환. false → 항상 WALK(F2) 고정 */
  automaticModeSwitch: boolean

  // ------------------------------------------------------------------ v1.3.0 Beta — P0 5종 구조 개선(4인 회의 2027-01-02 결론) — 항목별 롤백 플래그
  /** P0-1 이탈 감지·재탐색 게이트 v2(20m·5초 · 40m 2fix 즉시 · 쿨다운 10초+백오프 · 60초 3회/10분 6회+디듀프 · 자동 200/예약 50 · 단말 하드캡 800 · headingHold 분리 · 429 자동 중단 · 이동당 3회 폐지). false → v1.2.0 그대로(35m·10초 · 30초 · 3회 · 40/50) */
  rerouteV2: boolean
  /** P0-2 실제 위치·경로 투영 분리(창 ±100m 확장 · 이탈 확정 시 전역 최근접 · 20초 뒤 투영 동결). false → v1.2.0 순방향 창·offLong 규칙 그대로 */
  positionTrackingV2: boolean
  /** P0-2 estimator soft-hold(poor 2연속 감쇠 EMA · hold >50m 도 속도·헤딩 일관성 시 제한 반영). false → v1.2.0 poor 3연속 재초기화·hold 완전 고정 */
  estimatorSoftHold: boolean
  /** P0-4 자동 줌 안정화(배너 top 12px 고정 · 자동 상한 400m · ±20% 변화율 + 5초 유지 · 정지 시 span 유지 · 모드 전환 3초 디바운스·승계). false → v1.2.0 축척식(600m 상한) */
  stableZoomV2: boolean
  /** P0-5 지속 이탈 시 지도 꺼짐 방지(OFF_ROUTE 약도 억제 제외 · 최대 2초 하트비트 · blankFrame 미전송·마지막 정상 프레임 유지). false → v1.2.0 OFF_ROUTE 5초 억제 그대로 */
  continuousSketchV2: boolean

  // ------------------------------------------------------------------ v1.3.2 Beta — G2 지도 깜빡임 완화 P0 5종(4인 회의 2027-01-02 18:05) — 마스터 + 항목별 롤백 플래그
  /** v1.3.2 최상위 마스터 플래그. false → 아래 6개 항목 전부 v1.3.1 동작으로 롤백 */
  sketchStabilityV2: boolean
  /** P0-1 dialLabel 폭 고정(5개 국어 최대 실측 폭 기준 x/w 고정 · 도착 '' 포함) → 문구 변화로 layoutSignature 가 바뀌지 않아 rebuildPageContainer 0회. false → v1.3.1 동적 폭 */
  fixedDialLayout: boolean
  /** P0-5 속도·상황 적응형 약도 간격(정지 생략 · 저속/정지 후 5,000ms · 도보 4,000ms · 빠른 걸음/TTC≤5초 3,000ms) + 위치 재기준 3m → 5m + 출발 감지 첫 프레임 즉시. false → v1.3.1(3,000ms 고정 · 3m) */
  adaptiveSketchInterval: boolean
  /** P0-2 하트비트 2,000ms → 4,000ms + 조건부(변화 있을 때만) · 자체 하트비트 예산 사용. false → v1.3.1(2,000ms · 긴급 예산 경유) */
  heartbeatDecoupled: boolean
  /** P0-2 긴급 토큰버킷 보존 — urgentSketchBudget 은 이탈 전이·임박 회전·큰 회전(≥45°)·재탐색 전용(하트비트가 소비 0회 · 별도 heartbeatSketchBudget). false → v1.3.1(하트비트가 긴급 예산 소모) */
  urgentBudgetReserved: boolean
  /** P0-3 F2↔E 비대칭 최소 유지 3,000ms → 8,000ms(PRECISION 진입 즉시 · 해제는 기존 조건 + 최소 8초) + 이탈 배너 해제 뒤 정상 상태 연속 5초 유예. false → v1.3.1(3초 · 유예 없음) */
  flowDepthHysteresis: boolean
  /** P0-4 배너 거리 5m/10m 양자화 유지 + 경계 2m/3m 히스테리시스 · 복귀 화살표 ±30°·1초 히스테리시스(60°↑ 큰 변화 즉시). false → v1.3.1(무히스테리시스) */
  bannerHysteresis: boolean

  // ------------------------------------------------------------------ v1.4.0 Beta — FlowDepth Adaptive 2.0(4인 회의 2027-01-02 결론 · 후보 A) — 마스터 + 항목별 롤백 플래그
  /** v1.4.0 최상위 마스터 플래그. false → 아래 5개 항목 전부 v1.3.3 동작으로 롤백(k=0.40·ty=12·V≥0.85 · 진입 30m/8 즉시 · 첫 프레임 dots · 모드 배지 없음) */
  flowDepthV2: boolean
  /** 후보 A 투영 — k=0.50 · ty=8 (false → v1.3.3 k=0.40 · ty=12) */
  flowDepthTiltV2: boolean
  /** 블록 채택 상단 압축 하한 V 0.85 → 0.80 (false → v1.3.3 0.85) */
  flowDepthBlockV2: boolean
  /** PRECISION 진입 기준 완화(회전 20m/TTC 8초 · 골목 12+3초 지속 · 빠른 걸음 2초 지속 · 해제 회전 >30m·골목 ≤9). false → v1.3.3(30m/40m · 8/6 즉시 · 1.9 즉시) */
  flowDepthPrecisionEntryV2: boolean
  /** 첫 화면 준비 상태 분리(INITIALIZING · `지도 준비 중` · 직전 정상 프레임 유지 · dots 빈 프레임 미노출). false → v1.3.3 첫 프레임 dots */
  flowDepthInitialReadyV2: boolean
  /** 실제 렌더러 기준 짧은 모드 배지(`2.5D`/`평면`) + 폰 설정 토글 명칭 `적응형 입체 지도`. false → v1.3.3 배지 없음 · 옛 토글 이름 */
  flowDepthModeBadgeV2: boolean

  // ------------------------------------------------------------------ v1.4.1 Beta — 통합 안정성 패치(4인 버그 감사 2027-01-02 확정 P0+P1+P2) — 마스터 + 항목별 롤백 플래그
  /** v1.4.1 최상위 마스터 플래그. false → 아래 15개 항목 전부 v1.4.0 동작으로 롤백(영구 잠금 방지 안전장치·시설 ID 검증은 OFF에서도 유지) */
  inputReliabilityV3: boolean
  /** K2 — 종료 전용 상태 머신(exitGeneration·요청 시각·다이얼로그 등장 여부·4/5/7 분리·늦은 이전 세대 이벤트 무효화). false → v1.4.0 단일 불리언(안전 워치독은 유지) */
  exitLifecycleV2: boolean
  /** K2 — 복구 워치독 타이머(요청 타임아웃 4초 / 다이얼로그 워치독 10초 분리). false → 단순 안전 해제 타이머만(12초) */
  exitWatchdogV1: boolean
  /** K3 — 화면 스냅샷 원자적 커밋(CommittedScreen: screenId·pageEpoch·kind·spec·entries). false → v1.4.0 개별 상태 */
  screenCommitV2: boolean
  /** K3 — 목록 탭 인덱스를 커밋된 스냅샷에서 시설 ID 로 변환 후 열기(이전 목록 오선택 차단). false → v1.4.0 인덱스 직접 */
  listSnapshotAtomicV1: boolean
  /** K4 — 루트 화면 더블탭 정책 통일(목록 유지 · 로딩/오류는 이전 유효 화면 · 종료는 명시 메뉴) + 힌트 문구. false → v1.4.0 루트 더블탭=종료 확인 */
  gesturePolicyV3: boolean
  /** B1·C10 — 전역 400ms 시간 잠금 폐지 → 동작별 실행 잠금 + 화면 세대 종속 최대 1건·짧은 TTL 큐. false → v1.4.0 전역 locked */
  lockQueueV1: boolean
  /** B2 — 목록 선택·화면 전환 직후 350ms 더블탭 가드(상세→목록 튕김 방지). false → v1.4.0 즉시 뒤로 */
  doubleTapGuardV1: boolean
  /** B4·B9 — 여정·시설 약도 프레임 격리(완성 이미지 캐시는 여정·목적지·프레임 세대 일치 시만 재사용 · 도로 데이터 캐시와 분리 · QuickSwitch 응답 세대 검증). false → v1.4.0 크기만 확인 */
  tripFrameIsolationV2: boolean
  /** B4 — 약도 세션 범위(준비 상태 키·프레임 캐시를 시설·여정·화면 세대로 범위 지정 · 전환 시 완성 이미지 캐시 초기화). false → v1.4.0 전역 캐시 */
  sketchSessionScopeV1: boolean
  /** K1 — 한글 지도 라벨 로케일 v2(NFC 정규화 · 현지어 우선 · 미지원 폴백 진단 카운터). false → v1.4.0 원문 그대로 */
  mapLabelLocaleV2: boolean
  /** K1 — 한글 라벨 글리프 대폭 확충(부산·전국 주요 역명·지명·도로명 서브셋). false → v1.4.0 한글 14자 제한 */
  labelFontKoExpandV1: boolean
  /** B3 — 지도 준비 단계적 표시(0~1.5초 즉시 안내 · 1.5~5초 `지도 준비 중…` · 5초 초과 `도로 지도 없음`). false → v1.4.0 무기한 준비 */
  mapReadinessV3: boolean
  /** B3 — 준비 단계 워치독 타이머(1.5초·5초 경계에서 다시 그리기 · 화면 세대 검사). false → 경계 전환 타이머 없음 */
  initWatchdogV1: boolean
  /** B5 — 모드 배지를 실제 전송된 프레임 렌더러 기준으로 표기(전송 전·준비 중에는 2.5D 표기 없음). false → v1.4.0 의도 모드 기준 */
  badgeActualFrameV1: boolean
  /** B6 — 정지 후 2~5m 출발 감지 시 재기준·dirty 를 함께 갱신해 첫 프레임 지연 해소. false → v1.4.0 시계만 초기화 */
  departureReanchorV1: boolean

  // ------------------------------------------------------------------ v1.4.2 Beta — rebuild 실패 복구·목록 안정화·진단 확장 마스터 3분할 + 세부 3종
  /** v1.4.2 마스터 ① — 스냅샷 분리 보존(committedScreen 유지·lastSpec 무효화·displayConfidence·pendingIntent·입력은 보이는 화면 기준·전환 실패 롤백). false → v1.4.1 복구 정책(실패 시 둘 다 폐기) · 안전 불변조건은 유지 */
  rebuildRecoveryV1: boolean
  /** v1.4.2 마스터 ② — 목록 전용 안정화(거리 양자화·적응형 이동 임계·최소 간격·최대 보류·안정 정렬·탭 유예 500ms). false → v1.4.1 목록 정책(8m·1m 표기·즉시 정렬) · 이동 화면 8m 정책은 항상 유지 */
  listStabilityV1: boolean
  /** v1.4.2 마스터 ③ — 진단 확장(renderHealth 카운터·하단 상세·`화면 적용 집계` 문구·Fast 보류 glassesSummary 정정). false → v1.4.1 표시 */
  diagCountersV1: boolean
  /** 세부 — 지수 백오프·상한·예산(300→600→1,200→2,400→4,800ms · 최대 추가 5회 · 총 6회 · 예산 20초) + drainSdkQueue 복구 게이트. false → 300ms 고정 재시도(안전 상한 유지) */
  renderBackoffV1: boolean
  /** 세부 — 무응답 감지 워치독(rebuildPageContainer 5초). 장애 감지 전용(원 Promise 종료 전 sdkBusy 해제·중복 rebuild 금지). false → 타임아웃 감지 없음 */
  renderWatchdogV1: boolean
  /** 세부 — stale 레이아웃 안정화(정상·stale 동일 컨테이너·행 수 → 상태 문구만 텍스트 갱신 · stale 30초 진입 유지). false → v1.4.1 배지·상태 줄·4행 레이아웃 */
  staleLayoutStableV1: boolean
}
export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  largeArrow: true,
  headingUp: true,
  measuredTextLayout: true,
  headingEngineV2: true,
  headingDisplacement: true,
  compassFusionV1: true,
  detailSketchV1: true,
  ofmDetailKoreaV1: true,
  adaptiveSketch: true,
  urgentSketch: true,
  unifiedScheduler: true,
  fastLocationFallback: true,
  autoHeadingFusion: true,
  compassPrompt: true,
  unifiedNavView: true,
  adaptiveTurnDistance: true,
  freshnessUI: true,
  autoRerouteDefault: true,
  localRejoinHint: true,
  arrivalV2: true,
  voiceHaptic: false,
  quickDestinationSwitch: true,
  // v1.1.0 P0 — 기본 ON
  pocketModeV1: true,
  wakeLockV1: true,
  pocketHiddenPolicyV1: true,
  locationFreshnessV1: true,
  speedProfileV1: true,
  ttcManeuverV1: true,
  blePriorityV1: true,
  runUiV1: true,
  // v1.1.0 P1 — **기본 OFF**(실기기 검증 후 켠다)
  adaptiveEmaV1: false,
  positionPredictionV1: false,
  speedHeadingFusionV1: false,
  sketchLookAheadV1: false,
  sketchPreRenderV1: false,
  // v1.1.2 E-70 — 기본 ON(롤백 플래그)
  routeCameraAnchorV1: true,
  // v1.2.0 G2 FlowDepth Adaptive — 기본 ON(폰 설정 토글로 1탭 OFF → v1.1.3 평면 E-70 복귀)
  flowDepthAdaptive: true,
  perspectiveProjection: true,
  verticalWCBeacon: true,
  selectiveExtrusion: true,
  automaticModeSwitch: true,
  // v1.3.0 P0 5종 — 기본 ON(항목별 롤백 플래그)
  rerouteV2: true,
  positionTrackingV2: true,
  estimatorSoftHold: true,
  stableZoomV2: true,
  continuousSketchV2: true,
  // v1.3.2 지도 깜빡임 완화 P0 5종 — 기본 ON(마스터 + 항목별 롤백 플래그)
  sketchStabilityV2: true,
  fixedDialLayout: true,
  adaptiveSketchInterval: true,
  heartbeatDecoupled: true,
  urgentBudgetReserved: true,
  flowDepthHysteresis: true,
  bannerHysteresis: true,
  // v1.4.0 FlowDepth Adaptive 2.0 — 기본 ON(마스터 + 항목별 롤백 플래그)
  flowDepthV2: true,
  flowDepthTiltV2: true,
  flowDepthBlockV2: true,
  flowDepthPrecisionEntryV2: true,
  flowDepthInitialReadyV2: true,
  flowDepthModeBadgeV2: true,
  // v1.4.1 통합 안정성 패치 — 기본 ON(마스터 + 항목별 롤백 플래그)
  inputReliabilityV3: true,
  exitLifecycleV2: true,
  exitWatchdogV1: true,
  screenCommitV2: true,
  listSnapshotAtomicV1: true,
  gesturePolicyV3: true,
  lockQueueV1: true,
  doubleTapGuardV1: true,
  tripFrameIsolationV2: true,
  sketchSessionScopeV1: true,
  mapLabelLocaleV2: true,
  labelFontKoExpandV1: true,
  mapReadinessV3: true,
  initWatchdogV1: true,
  badgeActualFrameV1: true,
  departureReanchorV1: true,
  // v1.4.2 rebuild 복구·목록 안정화·진단 확장 — 기본 ON(마스터 3분할 + 세부 3종)
  rebuildRecoveryV1: true,
  listStabilityV1: true,
  diagCountersV1: true,
  renderBackoffV1: true,
  renderWatchdogV1: true,
  staleLayoutStableV1: true,
}

/** Arrival thresholds — never claims "at the entrance"; shows "Arrived · look around" */
export const ARRIVE_CONFIRM_M = 20
export const ARRIVE_NEAR_M = 30

/** Nearby search radius (m). No automatic expansion beyond this — user must tap to expand. */
export const NEARBY_SEARCH_RADIUS_M = 1500
export const EXPANDED_SEARCH_RADIUS_M = 5000

/** App version shown on the phone diagnostic page (matches app.json / package.json). */
export const APP_VERSION = '1.4.2'

/** v0.5.4 UX-07 — `주변에 없음` 화면에서 자동 재검색: 마지막 검색 위치에서 이만큼 이동하고 이 시간이 지나면 1회 */
export const NO_NEARBY_RESEARCH_MOVE_M = 100
export const NO_NEARBY_RESEARCH_INTERVAL_MS = 15_000

/**
 * v0.9.4 — 단독 실행 안내(시작 상태 머신). G2 에서 앱을 단독으로 켜면(폰 앱을 먼저 열지 않으면) 위치가 오지 않는다.
 *  첫 요청(4초) 실패 → `위치 잡는 중…` 카드 → 자동 재시도(3초 간격 · 최대 5회 = 15초) → `폰에서 앱을 한 번 열어 주세요` 카드.
 *  재시도 중 브리지가 권한 오류를 돌려주면 `위치 권한이 꺼져 있어요` 카드(자동 재시도 중단 · 탭하면 재시도).
 */
export const LOCATION_FIRST_REQUEST_MS = 4000
export const LOCATION_RETRY_INTERVAL_MS = 3000
export const LOCATION_RETRY_REQUEST_MS = 3000
export const LOCATION_RETRY_TOTAL_MS = 15_000
export const LOCATION_RETRY_MAX_ATTEMPTS = 5
/**
 * v0.9.4 — 절충안(`마지막 위치 기준` 목록): 이 시간(ms) 넘게 새 픽스가 없으면 위치가 끊긴 것으로 보고
 * 목록 헤더에 배지 + 상태 줄을 띄우고 백그라운드 재확보를 시작한다. 세션 메모리만 쓴다(저장 0).
 */
export const LAST_FIX_STALE_MS = 30_000
/** v0.9.4 — 절충안: 마지막 픽스를 기준으로 쓸 수 있는 최대 나이(ms). 넘으면 안내 카드로 돌아간다 */
export const LAST_FIX_MAX_AGE_MS = 10 * 60 * 1000
/** v0.9.4 — 절충안: 끊긴 동안 백그라운드 재확보 시도 간격 · 1회 요청 타임아웃 · 끊김 확인 프로브 타임아웃(ms) */
export const STALE_RETRY_INTERVAL_MS = 3000
export const STALE_RETRY_REQUEST_MS = 3000
export const STALE_PROBE_TIMEOUT_MS = 3000

/** v0.5.4 — 재탐색 거절·안내(routeNotice)를 보여 주는 시간(ms) */
export const ROUTE_NOTICE_MS = 5000

/** v0.5.4 — rebuild/textContainerUpgrade 실패 후 안전 재시도까지 기다리는 시간(ms) */
export const RENDER_RETRY_DELAY_MS = 300

/**
 * Move-screen follow (v0.2.1): redraw after about this much walking (~8 m), or when the
 * heading turns by at least HEADING_REDRAW_DEG even with little distance change.
 * Thresholds are compared with the last rendered location, so 5–7 m GPS steps accumulate.
 * v0.6.5 — this 8 m threshold now only governs heavy work (sketch rebuild / road-line refetch).
 * The move screen's distance text and dial update on every live-distance bucket change below.
 */
export const MOVE_REDRAW_DISTANCE_M = 8
export const HEADING_REDRAW_DEG = 15

// --------------------------------------------------------------------------- v0.6.5 이동 중 실시간 거리 갱신
/**
 * v0.6.5 — 이동 화면 실시간 거리 갱신: 화면의 거리 표기(formatDistance, 1 m 단위)가 걷는 대로 바로 줄어들도록
 * 렌더 기준을 낮춘다. 100 m 미만은 2 m, 100 m 이상은 5 m 버킷이 바뀌면 텍스트·다이얼을 갱신한다(로컬 계산만, API 0회).
 */
export const MOVE_LIVE_NEAR_THRESHOLD_M = 100
export const MOVE_LIVE_BUCKET_NEAR_M = 2
export const MOVE_LIVE_BUCKET_FAR_M = 5
/** v0.6.5 — 위치 스트림 구독 옵션: 1초 간격 · 2 m 이동마다(기존 5 m → 2 m) */
export const LOCATION_UPDATE_INTERVAL_MS = 1000
export const LOCATION_DISTANCE_FILTER_M = 2
/** v0.6.5 — 이동 화면 백업 위치 폴링: 2초 주기, 마지막 위치 수신 후 2초 이상 새 푸시가 없을 때만 getAppLocation 1회 */
export const MOVE_LOCATION_POLL_MS = 2000
export const MOVE_LOCATION_STALE_MS = 2000
export const MOVE_LOCATION_POLL_TIMEOUT_MS = 2000

/** A route older than this is treated as stale and the arrow falls back to north-up (absolute). */
export const HEADING_MAX_AGE_MS = 30_000

// --------------------------------------------------------------------------- v0.8.1 내비급 방향·헤딩 엔진(core/heading)
/** 최단각 보간 — θ' = wrap360(θ + α·δ), δ ∈ [-180, 180) */
/** τ 시간상수(초): 직진 |δ|<15° / 일반 15~45° / 급회전 ≥45° */
export const HEADING_TAU_STRAIGHT_S = 2.5
export const HEADING_TAU_TURN_S = 1.2
export const HEADING_TAU_SHARP_S = 0.7
/** α = clamp(1 − exp(−Δt/τ), 0.10, 0.55) · Δt clamp 0.25~5.0 s */
export const HEADING_ALPHA_MIN = 0.1
export const HEADING_ALPHA_MAX = 0.55
export const HEADING_DT_MIN_S = 0.25
export const HEADING_DT_MAX_S = 5.0
/** Turn-detector: 오차 ≥45° 관측이 2 fix 일치(확산 ≤20° · 5초 내)하면 스냅. |δ|≥165° 는 첫 관측에서 방향을 움직이지 않는다 */
export const HEADING_TURN_THRESHOLD_DEG = 45
export const HEADING_TURN_SPREAD_MAX_DEG = 20
export const HEADING_TURN_MAX_AGE_MS = 5000
export const HEADING_AMBIGUOUS_REVERSAL_DEG = 165
/** 신뢰 fix 기준 — confidence ≥0.65(accuracy ≤15m · poor/hold 제외)만 급회전 스냅·일관 복구에 쓴다 */
export const HEADING_RELIABLE_CONFIDENCE = 0.65
export const HEADING_ACC_TRUST_M = 15
/** HOLD 최대 유지 = clamp(2.2·median(Δt), 4, 7)초 */
export const HEADING_HOLD_DT_FACTOR = 2.2
export const HEADING_HOLD_MIN_MS = 4000
export const HEADING_HOLD_MAX_MS = 7000
/** NORTH 최소 유지 1.5초(◎↔▲ 깜빡임 방지) · 정지 확정 후 15초 방향 해제 */
export const HEADING_NORTH_MIN_HOLD_MS = 1500
export const HEADING_STATIONARY_RELEASE_MS = 15_000
/** RECOVERING: 일관 신뢰 fix 2회(차 ≤30°) → TRACKING (횟수는 위 HEADING_RECOVER_FIXES 와 같다) */
export const HEADING_RECOVER_DELTA_MAX_DEG = 30
/** 정지 중 같은 옛 course 반복 무효 판정 허용 오차(도) */
export const HEADING_STALE_COURSE_EPS_DEG = 2
/** 보수적 변위 벡터 fallback 게이트(기본 OFF) — 3m 변위 금지 */
export const HEADING_DISP_ACC_CUR_MAX_M = 15
export const HEADING_DISP_ACC_PREV_MAX_M = 20
export const HEADING_DISP_DT_MIN_S = 0.8
export const HEADING_DISP_DT_MAX_S = 8
export const HEADING_DISP_SPEED_MIN_MPS = 0.7
export const HEADING_DISP_MOVE_MIN_M = 12
export const HEADING_DISP_WINDOW = 6
/** v0.8.1 긴급 다이얼 갱신 — 중요 회전 이벤트 한정 하한 1,000ms · 추가 예산 분당 60KB · 버스트 32KB (약도는 5초 유지) */
export const URGENT_DIAL_MIN_MS = 1000
export const URGENT_BUDGET_CAPACITY_BYTES = 32_000
export const URGENT_BUDGET_PER_MIN_BYTES = 60_000
export const DIAL_IMAGE_BYTES = 9_504

// --------------------------------------------------------------------------- v0.9.0 폰 나침반 융합 (축소안 A — 정지·저속 + 손에 든 폰 · 기본 OFF)
/**
 * Android `deviceorientationabsolute` 단독 어댑터 — 실측 36.5 Hz 원시 이벤트를 최대 12.5 Hz(80 ms)로 다운샘플하고
 * 원형 EMA(α 0.6)로 스무딩한다. `plain`(deviceorientation) 이벤트는 절대 구독하지 않고 `absolute === true` 만 수용한다.
 */
export const COMPASS_SAMPLE_MIN_INTERVAL_MS = 80
export const COMPASS_SAMPLE_EMA_ALPHA = 0.6
/** 시작 뒤 이 시간(ms) 안에 유효한 절대 방향 이벤트가 없으면 일시 상태(stale)로 두고 재시도한다(v1.1.1 — 미지원 확정 아님) */
export const COMPASS_START_TIMEOUT_MS = 2000
/** v1.1.1 — 일시적 첫 샘플 무응답 뒤 자동 재시도 백오프(ms): 첫 재시도 2초 · 두 번째 5초 */
export const COMPASS_RETRY_BACKOFF_MS: readonly number[] = [2000, 5000]
/** v1.1.1 — 자동 재시도 상한(최초 시도 포함 총 3회 ≈ 13초). 소진 뒤에는 stale 유지 · 자동 재시도 중단 */
export const COMPASS_MAX_AUTO_RETRIES = 2
/** 신선도: 마지막 유효 관측 후 이 시간(ms)까지는 가중치 100% */
export const COMPASS_FRESH_FULL_MS = 500
/** 신선도: 이 시간(ms) 이상 지나면 가중치 0 (그 사이 선형 감쇠) */
export const COMPASS_FRESH_ZERO_MS = 2000
/** 손에 든 폰 판정 히스테리시스 — 화면 켜짐 + 허용 기울기가 이만큼(ms) 유지돼야 handheld */
export const COMPASS_POSE_HOLD_MS = 3000
/** handheld 허용 기울기: beta(세로 기울기, 도) 범위 — 실기기 손 파지 실측 15~19° 를 포함한다 */
export const COMPASS_BETA_MIN_DEG = 8
export const COMPASS_BETA_MAX_DEG = 82
/** handheld 허용 기울기: |gamma| 상한(도) — 옆으로 크게 기울이면 주머니/가방 추정 */
export const COMPASS_GAMMA_MAX_DEG = 40
/** 축소안 A 가중치 — STOPPED 는 나침반 단독(0.80 · GPS 0.00), SLOW 는 나침반 우세(0.65 · GPS 0.25) */
export const COMPASS_W_STOPPED = 0.80
export const COMPASS_W_SLOW = 0.65
export const COMPASS_W_GPS_SLOW = 0.25
/** SLOW 판정 속도 범위(m/s) — 0.3 ≤ v < 0.7. 그 밖(빠른 보행)은 GNSS 우위 유지(w_cmp = 0) */
export const COMPASS_SLOW_SPEED_MIN_MPS = 0.3
export const COMPASS_SLOW_SPEED_MAX_MPS = 0.7
/** 자기 간섭·발산 차단: |gps − compass| > 45° 가 3연속이면 w_cmp = 0 + 20초 쿨다운 */
export const COMPASS_DIVERGENCE_DEG = 45
export const COMPASS_DIVERGENCE_COUNT = 3
export const COMPASS_COOLDOWN_MS = 20_000
/** HeadingEngine 나침반 관측 갱신 상한(4 Hz) — 센서 이벤트(12.5 Hz)에서 엔진까지는 이 간격으로만 전달 */
export const COMPASS_ENGINE_MIN_INTERVAL_MS = 250
/** 원형 일관성 R 하한 — 이보다 낮으면 평균을 폐기하고 우선 소스 단독 사용 */
export const COMPASS_R_MIN = 0.65
/** 나침반 관측 유효 기간(ms) — 이 동안 정지 15초 NORTH 해제를 유예한다 */
export const COMPASS_VALID_MS = 2000
/** 나침반 전용 필터 시간상수(초) — 정지 중 회전을 2초 안에 부드럽게 따라가도록 GNSS 보다 짧다 */
export const COMPASS_TAU_STRAIGHT_S = 0.35
export const COMPASS_TAU_TURN_S = 0.28
export const COMPASS_TAU_SHARP_S = 0.2
export const COMPASS_ALPHA_MIN = 0.1
export const COMPASS_ALPHA_MAX = 0.6
/** 나침반 단독 관측 신뢰도(0.65 이상 → turn-detector 스냅 신뢰 관측) */
export const COMPASS_CONFIDENCE = 0.8
/** 교정(8자) 안내를 폰 화면에 보여 주는 시간(ms) — 쿨다운과 같다 */
export const COMPASS_CALIBRATION_HINT_MS = 20_000
/** 사용자 opt-in 토글 저장 키(선택 여부만 저장 — 센서값·오프셋은 저장하지 않는다) */
export const COMPASS_ENABLED_STORAGE_KEY = 'tn.heading.v1.compassEnabled'
/** v1.1.3(F-02) — 1회성 나침반 복구 안내를 이미 닫았거나 다시 켰다는 로컬 표시('1') */
export const COMPASS_RECOVERY_NOTICE_STORAGE_KEY = 'tn.heading.v1.recoveryNoticeDone'

// --------------------------------------------------------------------------- v0.4.0 BYOK 도보 경로
/** API 요청 타임아웃(ms) */
export const ROUTE_TIMEOUT_MS = 6000
/** 앱 자체 일일 호출 상한 */
export const ROUTE_DAILY_CAP = 50
/** 요청 최소 간격(ms) */
export const ROUTE_MIN_INTERVAL_MS = 30_000
/** 세션 메모리 캐시 유효시간(ms) */
export const ROUTE_CACHE_TTL_MS = 5 * 60_000
/** 캐시 재사용: 같은 출발지로 보는 반경(m) */
export const ROUTE_CACHE_ORIGIN_RADIUS_M = 25
/** 수동 재계산 여정당 최대 횟수 */
export const ROUTE_MAX_MANUAL_REROUTES = 3
/** 경로 이탈 판정: 경로에서 벗어난 거리(m) · 지속 시간(ms) */
export const ROUTE_DEVIATION_M = 30
export const ROUTE_DEVIATION_HOLD_MS = 10_000
/** 도보 경로 모드 약도 표시 폭(m) 범위 */
export const ROUTE_SKETCH_SPAN_MIN_M = 150
export const ROUTE_SKETCH_SPAN_MAX_M = 600
/** 폴백 뒤 `직선 방향으로 전환` 문구를 잠깐 보여 주는 시간(ms) */
export const ROUTE_FALLBACK_SWITCH_MS = 6000

/** BYOK 발급 링크(앱은 키를 대신 만들지 않는다 — 사용자가 계정 페이지에서 발급) */
export const ORS_SIGNUP_URL = 'https://account.heigit.org/signup'
export const ORS_DASHBOARD_URL = 'https://account.heigit.org'
export const TMAP_SIGNUP_URL = 'https://openapi.sk.com/user/signUp'
export const TMAP_PORTAL_URL = 'https://openapi.sk.com/'

/** Accuracy above this gets an "~" prefix on distances. */
export const APPROX_DISTANCE_ACCURACY_M = 50

/** v0.6.1 — 피드백 채널(0원 · 개인 연락처 0건). Google Form 은 5개 국어 분기 · 비로그인 공개. */
export const FEEDBACK_FORM_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSdlbQx_zLJhudVB3uTfB-gL2teoAdJ1F7zybMHW9gkx9XXLQw/viewform'
/** v0.6.1 — GitHub Issue 템플릿 선택 페이지(버그 / 화장실 정보 오류 / 기능·사용성 제안) */
export const FEEDBACK_ISSUES_URL = `https://github.com/${PUBLIC_OWNER}/${PUBLIC_REPO}/issues/new/choose`
/** v0.6.1 — 폰 화면 언어 선택(사용자 지정) 저장 키 — host localStorage(bridge.setLocalStorage) 우선, 없으면 localStorage */
export const UI_LANG_STORAGE_KEY = 'tn.ui.lang.v1'

/** v0.6.2 — 폰 하단 `피드백 · 정보` 링크(공개 GitHub Pages 정적 페이지) */
export const PRIVACY_POLICY_URL = `${PAGES_DATA_BASE}/privacy.html`
export const ATTRIBUTION_URL = `${PAGES_DATA_BASE}/attribution.html`

export const APP_LABEL = '공공 화장실 내비'

// --------------------------------------------------------------------------- v0.7.0 내비게이션 엔진 5단 분리
// ① 위치 입력 관리자 (LocationInputManager) — Push + 상태 머신 적응 폴링 · single-flight
/** 마지막 푸시가 이 시간 안이면 PUSH_LIVE(폴링 0회) */
export const LOC_PUSH_LIVE_MS = 2500
/** 이만큼 푸시 공백이면 PUSH_DEGRADED(백업 폴링 시작) — v1.0.0(#4) 2,000ms (롤백 3,000ms) */
export const LOC_PUSH_DEGRADED_GAP_MS = 2000
export const LEGACY_LOC_PUSH_DEGRADED_GAP_MS = 3000
/** 이만큼 푸시 공백(또는 폴링 타임아웃 3연속)이면 PUSH_DEAD(백오프 + 재구독) */
export const LOC_PUSH_DEAD_MS = 10_000
/** PUSH_DEGRADED 백업 폴링 간격(ms) — v1.0.0(#4) 1,500ms (롤백 2,000ms). single-flight·워치독·재개 중복 방지 유지 */
export const LOC_POLL_INTERVAL_MS = 1500
export const LEGACY_LOC_POLL_INTERVAL_MS = 2000
/** getAppLocation 타임아웃(ms) */
export const LOC_POLL_TIMEOUT_MS = 2000
/** 외부 가드 타이머 — timeoutMs + 200ms, 만료 시 pollEpoch++ 로 늦은 응답 폐기 */
export const LOC_POLL_WATCHDOG_MS = 200
/** PUSH_DEAD 백오프(ms) — 3 → 6 → 12 → 15초 */
export const LOC_DEAD_BACKOFF_MS = [3000, 6000, 12_000, 15_000] as const
/** PUSH_DEAD 에서 startAppLocationUpdates 재구독 간격(ms) */
export const LOC_RESUBSCRIBE_MS = 15_000
/** 폴링 타임아웃 연속 실패 횟수 — 이만큼이면 PUSH_DEAD */
export const LOC_DEAD_POLL_FAILURES = 3
/** 푸시가 다시 살아났다고 볼 연속 신선 푸시 수(2~3) */
export const LOC_FRESH_PUSH_RECOVER = 2
/** 정지 추정 시 폴링 간격(ms) — 5~10초 */
export const LOC_POLL_STATIONARY_MS = 6000

// ② 위치 추정기 (LocationEstimator) — accuracy 게이트 · 적응형 EMA · 이상치 격리 · 이동/정지
/** 이하 정확도면 good */
export const EST_ACC_GOOD_M = 8
/** 이하 정확도면 fair */
export const EST_ACC_FAIR_M = 15
/** 이하 정확도면 보수적 반영(poor) — 초과면 갱신 보류 + `~` */
export const EST_ACC_POOR_M = 25
/** 초과면 실내 고정(hold) — 위치 고정 + `~` */
export const EST_ACC_HOLD_M = 50
/** 데드존: moved < 1.5m && acc > 15m 이면 무시 */
export const EST_DEADZONE_M = 1.5
export const EST_DEADZONE_ACC_M = 15
/** 적응형 EMA α — 정확·이동 0.65~0.80 / 보통 0.40~0.60 / 낮음 0.20~0.35 / 정지 0.10~0.20 / 재초기화 1.00 */
export const EST_EMA_ALPHA_GOOD_MOVING = 0.72
export const EST_EMA_ALPHA_FAIR_MOVING = 0.5
/**
 * accuracy 미제공(unknown) — 0m 로 가정하지 않는다. v0.7.1 안전 정책: poor 처럼 낮은 신뢰도로 다룬다
 * (`~`·`위치 약함`·보수적 α·이상치/데드존 게이트·도착 추가 확인). 일괄 hold 는 하지 않는다(앱이 멈추지 않게).
 */
export const EST_EMA_ALPHA_UNKNOWN = 0.4
export const EST_EMA_ALPHA_LOW = 0.3
export const EST_EMA_ALPHA_STATIONARY = 0.15
export const EST_EMA_ALPHA_REINIT = 1.0
/** 이상치 격리: v > 12 m/s 이고 accuracy > 20m 이면 1회 보류 후 2~3 fix 지지 확인 */
export const EST_OUTLIER_SPEED_MPS = 12
export const EST_OUTLIER_ACC_M = 20
export const EST_OUTLIER_CONFIRM_FIXES = 3
/** 한 번의 이동이 이보다 크고 속도가 도보 범위면 EMA 없이 따라간다(명확한 실제 이동) */
export const EST_SNAP_MOVE_M = 15
/** 이동→정지: 이만큼(5~8초) 유의미한 이동이 없으면 정지 */
export const EST_STATIONARY_MS = 6000
export const EST_STATIONARY_MOVE_M = 1.5
/** 정지→이동: 이만큼 연속 fix 에서 이동이 확인되면 이동 */
export const EST_STATIONARY_CONFIRM_FIXES = 2
/** 이 시간 이상 공백 뒤 첫 fix 는 재초기화(α=1.00) */
export const EST_REINIT_GAP_MS = 20_000
/** accuracy > 25m 인 일관된 fix 가 이만큼 연속이면 제한적으로 재초기화 */
export const EST_POOR_REINIT_FIXES = 3
/** 이 시간(ms) 이상 유효 fix 가 없으면 stale(위치 보정 중 — 이전 거리 유지) */
export const EST_STALE_MS = 10_000
/** v0.7.1 F-03 — 위치 수신 지연 중간 안내: 3~5초 `위치 갱신 지연`, 5~10초 `위치 확인 중`, 10초 이상 `위치 보정 중` */
export const LOC_DELAY_MS = 3000
export const LOC_CHECKING_MS = 5000
/** v0.7.1 F-03 — 지연·보정 상태에서 새 fix 가 오면 잠깐 보여 주는 `위치 복구` 표시(ms) */
export const LOC_RECOVER_SHOW_MS = 3000

// ③ 불변 NavigationSnapshot — 표시 양자화 · 히스테리시스
/** 거리 표시 단위(m): 정확도 적응 — good 100m 미만 2m / 이상 5m, fair 5m, poor·unknown 10m */
export const NAV_DISPLAY_STEP_NEAR_M = 2
export const NAV_DISPLAY_STEP_FAR_M = 5
export const NAV_DISPLAY_STEP_FAIR_M = 5
export const NAV_DISPLAY_STEP_POOR_M = 10
export const NAV_DISPLAY_FAR_THRESHOLD_M = 100
/** 표시 히스테리시스: |est - prev| < step/2 + 0.25*step 이면 유지 */
export const NAV_DISPLAY_HYSTERESIS_FRAC = 0.25
/** 늘어나는 방향(후퇴)은 연속 확인 후 반영 */
export const NAV_GROW_CONFIRM_FIXES = 2
/** 다음 회전까지 거리 표시 단위(m) — 10m, 최소 10m (v0.7.1 고정 단계 · adaptiveTurnDistance 롤백용) */
export const NAV_NEXT_TURN_STEP_M = 10
export const NAV_NEXT_TURN_MIN_M = 10
/**
 * v1.0.0(#8 adaptiveTurnDistance) — 단계형 회전 카운트다운: ≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m.
 * 정확도 불량(poor·hold·unknown)은 보수적으로 10m/5m 반올림을 유지한다.
 */
export const NAV_NEXT_TURN_STEP_FAR_M = 10
export const NAV_NEXT_TURN_STEP_MID_M = 5
export const NAV_NEXT_TURN_STEP_NEAR_M = 2
export const NAV_NEXT_TURN_STEP_CLOSE_M = 1
export const NAV_NEXT_TURN_FAR_M = 100
export const NAV_NEXT_TURN_MID_MIN_M = 30
export const NAV_NEXT_TURN_NEAR_MIN_M = 10
/**
 * v0.7.1 F-10 — 행동 시점(`여기서 ○○`)은 **표시용 반올림 숫자와 분리**: 원시 distanceToNextStepM ≤ 5m 이고
 * 신뢰도가 양호(good/fair ≤15m)·신선(지연 아님)일 때만 `here` 상태를 켠다. minM=5 로 낮추는 꼼수는 쓰지 않는다.
 * v1.0.0(#8) — `곧 ○○` = 30m 이내(도보 약 20초) · `여기서 ○○` = 5m 이내 + 정확도 ≤25m + 연속 2 fix 일관성.
 */
export const MANEUVER_HERE_M = 5
export const MANEUVER_IMMINENT_M = 30
/** v0.7.1 롤백 값 — adaptiveTurnDistance=false 면 15m·15m 로 돌아간다 */
export const LEGACY_MANEUVER_IMMINENT_M = 15
export const LEGACY_MANEUVER_HERE_MAX_ACC_M = 15
/** v1.0.0(#8) — `여기서` 판정 정확도 상한(15 → 25) + 연속 일관성 fix 수 */
export const MANEUVER_HERE_MAX_ACC_M = 25
export const MANEUVER_HERE_CONFIRM_FIXES = 2
/** v0.7.1 F-12 — 경로 이탈 확정(30m · 10s) 전 최소 방어: 신뢰 fix 로 이탈 의심이 이만큼 지속되면 `경로 확인` */
export const ROUTE_SUSPECT_HOLD_MS = 4000
export const ROUTE_SUSPECT_ACC_MAX_M = 15

// --------------------------------------------------------------------------- v0.8.0 경로 이탈 반자동 배너 · 옵트인 자동 재탐색 3중 안전장치
/** 반자동 배너 진입에 쓰는 신뢰 fix 기준(accuracy ≤ 15m · unknown·poor·hold 제외) */
export const ROUTE_OFFROUTE_ACC_MAX_M = 15
/** 복귀(해제) 히스테리시스: 경로에서 이만큼(m) 이하인 fix 가 연속 2번이면 offRoute 해제 */
export const ROUTE_OFFROUTE_RELEASE_M = 20
export const ROUTE_OFFROUTE_RELEASE_FIXES = 2
/** 옵트인 자동 재탐색 3중 안전장치 — ① 이탈 조건 강화(35m 이상 · 10초 연속) ② 최소 30초 쿨다운 ③ 이동당 최대 3회 */
export const ROUTE_AUTO_OFFROUTE_M = 35
export const ROUTE_AUTO_OFFROUTE_HOLD_MS = 10_000
export const ROUTE_AUTO_COOLDOWN_MS = 30_000
export const ROUTE_AUTO_MAX_PER_TRIP = 3
/** v1.0.0(#10) — 정확도 보정 게이트: max(35m, 2×accuracy) · 일일 상한 50회 중 자동은 40회까지만(10회는 명시 요청 예약) */
export const ROUTE_AUTO_ACC_FACTOR = 2
export const ROUTE_AUTO_DAILY_CAP = 40
export const ROUTE_AUTO_RESERVE = ROUTE_DAILY_CAP - ROUTE_AUTO_DAILY_CAP
/** v0.8.0 A안 — 약도 상단 반전 띠 배너 높이(px, y=0..23) · 배너가 떠 있을 때 우상단 `N` 나침반 중심 y(px) */
export const SKETCH_BANNER_H = 24
export const COMPASS_CY_OFFROUTE = 38

// ④ 단일 렌더 스케줄러 3-tier
/** Fast 텍스트 최소 간격(ms) — 500~1,000 */
export const RENDER_FAST_MIN_MS = 600
/** Medium 다이얼 최소 간격(ms) — 1,500 */
export const RENDER_DIAL_MIN_MS = 1500
/**
 * Slow 약도 최소 간격(ms) — v1.0.0(#1 adaptiveSketch) 3,000(도보 1.3m/s 에서 3m ≈ 2.3초 · 3초 상한).
 *  롤백(adaptiveSketch=false)은 LEGACY_* 값(5,000 · 10m · 15,000)을 쓴다.
 */
export const RENDER_SKETCH_MIN_MS = 3000
export const LEGACY_RENDER_SKETCH_MIN_MS = 5000
/**
 * v0.9.3 — 탭 보기 전환(지도↔방향) 스케치 긴급 전송 하한(ms). 전환 직후 다음 스케치 1회만 5초 티어를 건너뛰되
 * 이 하한으로 연타 핑퐁 전송을 막는다.
 */
export const SKETCH_SWITCH_MIN_MS = 300
/** v0.9.3 — 스케치 1장 전송 크기(288×144 4-bit = 20,736 B) — 전환 전용 예산 계산 기준 */
export const SKETCH_IMAGE_BYTES = 20_736
/**
 * v0.9.3 — 보기 전환 전용 토큰 예산(다이얼 긴급 예산과 분리): 버스트 2회 · 10초에 2회 충전(20,736×2 ≈ 41KB).
 * 소모는 전송 성공 시에만(전송이 일반 5초 티어보다 이른 경우) 하고, 예산이 없으면 5초 티어로 폴백한다.
 */
export const SKETCH_SWITCH_BUDGET_CAPACITY_BYTES = SKETCH_IMAGE_BYTES * 2
export const SKETCH_SWITCH_BUDGET_PER_MIN_BYTES = SKETCH_IMAGE_BYTES * 12
/** Slow 약도 이동 기준(m) — v1.3.2(sketchStabilityV2 · adaptiveSketchInterval) 5m · 롤백은 V131 3m(v1.0.0 원값) · adaptiveSketch=false 롤백은 10m */
export const RENDER_SKETCH_MOVE_M = 5
export const V131_RENDER_SKETCH_MOVE_M = 3
export const LEGACY_RENDER_SKETCH_MOVE_M = 10
/** Slow 약도 회전 기준(도) — 15~20 */
export const RENDER_SKETCH_ROTATE_DEG = 15
/** 약도가 오래 밀리지 않게 하는 최대 대기(ms) — 기아 방지(v1.0.0 6,000 · 롤백 15,000) */
export const RENDER_SKETCH_MAX_WAIT_MS = 6000
export const LEGACY_RENDER_SKETCH_MAX_WAIT_MS = 15_000
/**
 * v1.0.0(#2 urgentSketch) — 긴급 약도 슬롯(큰 회전 ≥45° · 다음 회전 임박 · 이탈 · 재탐색 · 목적지 변경).
 *  하한 1,500ms · 추가 예산 41,472B/min(2장) · 버스트 20,736B(1장). 탭 전환 전용 예산과 분리한다.
 */
export const URGENT_SKETCH_MIN_MS = 1500
export const URGENT_SKETCH_BUDGET = 41_472
export const URGENT_SKETCH_BURST = 20_736
/** v1.0.0(#2) — 이보다 큰 heading 변화(도)는 긴급 약도 트리거 */
export const URGENT_SKETCH_TURN_DEG = 45
/** v1.0.0(#2) — BLE 적체로 판정하면 긴급 약도를 끄고 이 간격(5초)으로 폴백한다 */
export const URGENT_SKETCH_CONGESTED_INTERVAL_MS = 5000
/** v1.0.0(#2) — 이미지 1건 전송 소요가 이(ms)를 넘으면 BLE 적체로 본다(적체 유지 15초) */
export const BLE_CONGESTION_SEND_MS = 1500
export const BLE_CONGESTION_HOLD_MS = 15_000
/**
 * v1.0.0(#3 unifiedScheduler) — 모든 이미지(다이얼·약도·긴급·전환)를 합친 공통 상한(잠정 550KB/min).
 *  넘으면 긴급 슬롯부터 멈추고 예약 티어만 보낸다(기능별 독립 증설 금지).
 */
export const SHARED_IMAGE_BUDGET_PER_MIN_BYTES = 550 * 1024
/** 직선 약도 고정 축척 단계(m) + 경계 15% 히스테리시스 */
export const SKETCH_SCALE_STEPS_M = [300, 500, 750, 1000] as const
export const SKETCH_SCALE_HYSTERESIS = 0.15
/** 다이얼 방향 구간(도) — 16방향 22.5° */
export const DIAL_DIRECTION_STEP_DEG = 22.5

// ⑥ RouteTracker · 도착 상태 머신 · 거리 보정
/** 순방향 탐색 창: 뒤 max(15, 2a) · 앞 max(25, 3Δt + 2a) */
export const TRACK_WINDOW_BACK_MIN_M = 15
export const TRACK_WINDOW_FWD_MIN_M = 25
export const TRACK_WINDOW_FWD_PER_SEC_M = 3
/** 후퇴: 1~3m 보류 · 3~8m 후속 확인(3 fix) */
export const TRACK_BACK_HOLD_M = 3
export const TRACK_BACK_CONFIRM_M = 8
export const TRACK_BACK_CONFIRM_FIXES = 3
/** 회전 통과 후보 +4m · 경계 구간 확정 2 fix(10m 이상 넘으면 즉시 통과) */
export const TRACK_TURN_PASS_CANDIDATE_M = 4
export const TRACK_TURN_PASS_CONFIRM_FIXES = 2
export const TRACK_TURN_PASS_CLEAR_M = 10
/** 도착 상태 머신: 진입 ≤20m(정확도 양호 + 2 fix 일치) · 해제 >32m */
export const ARRIVE_ENTER_M = 20
export const ARRIVE_EXIT_M = 32
export const ARRIVE_CONFIRM_FIXES = 2
export const ARRIVE_ACC_MAX_M = 25
/** v0.7.1 F-02 — accuracy 미제공(unknown)은 정확도 양호가 아니다: 도착은 추가 일관성 확인(연속 4 fix)을 요구한다 */
export const ARRIVE_UNKNOWN_CONFIRM_FIXES = 4
/** v0.7.1 F-02 — near 의 정확도 감산(d − acc ≤ 20)은 정확도가 양호(≤15m)일 때만 허용한다(역설 제거) */
export const ARRIVE_NEAR_SUBTRACT_MAX_ACC_M = 15
/**
 * v1.0.0(#12 arrivalV2) — 30m `화장실 근처` · 15m `입구를 확인하세요` · 연속 확인(2 fix) 또는 사용자 확인 → 도착.
 *  정확도 불량(poor · acc > 25m 또는 미제공)이면 도착시키지 않고 `목적지 근처 · 위치 확인 중`(checking)으로만 둔다.
 *  GPS 반경만으로 자동 종료하지 않는다(화장실 좌표가 건물 중심점일 수 있음).
 */
export const ARRIVE_ENTRANCE_M = 15
export const ARRIVE_NEAR_V2_M = 30
export const ARRIVE_CHECKING_ACC_M = 25
export const ARRIVE_V2_CONFIRM_FIXES = 2

/** v1.0.0(#6 compassPrompt) — 첫 이동 시작 시 1회만 보여 준 나침반 opt-in 안내 카드 저장 키(나머지 상태는 저장하지 않는다) */
export const COMPASS_PROMPT_STORAGE_KEY = 'tn.heading.v1.compassPromptShown'
/** v1.0.0(#13 voiceHaptic) — 회전 20~30m 전 안내 문구를 내는 거리 창(ms 아님 · m) */
export const VOICE_TURN_SOON_MIN_M = 20
export const VOICE_TURN_SOON_MAX_M = 30

// =========================================================================== v1.1.0 포켓 내비게이션 + 달리기 적응형 안내 엔진
// --------------------------------------------------------------------------- P0-1·2 포켓 모드 · Wake Lock
/** 포켓 모드 오버레이 배경(OLED 순수 검정 — 표시 전력 절감은 OLED 패널 한정, GPS/CPU/BLE 는 별도) */
export const POCKET_BG_HEX = '#000000'
/**
 * 포켓 모드 상태·안내 글자색 — v1.3.3에서 '#2a2a2a' → 중간 회색 '#8a8a8a' 로 밝힘. 배경 #000000 위 명암비 약 6:1로
 * 실내·야외에서 읽기 편하고, 순백(#ffffff) 눈부심·번인은 피한다. (배경 POCKET_BG_HEX 는 OLED 순수 검정 유지)
 */
export const POCKET_DIM_TEXT_HEX = '#8a8a8a'
/** 길게 눌러 잠금 해제에 필요한 누름 유지 시간(ms) — 주머니 오터치 방지 */
export const POCKET_UNLOCK_HOLD_MS = 1200
/** 포켓 모드 진입/복귀 때 `폰 화면을 켜 두세요` 안내를 보여 주는 시간(ms) — 1회성 */
export const POCKET_BANNER_MS = 6000
/** 번인 완화용 미세 위치 이동 주기(ms) — 아주 작게(2px) 글자 위치를 흔든다 */
export const POCKET_BURN_SHIFT_MS = 60_000

// --------------------------------------------------------------------------- P0-3 hidden 유예 · 복귀 재동기화
/**
 * active navigation 중 `document.hidden` 이 와도 즉시 센서를 해제하지 않고 이 시간(ms)까지 유지한다.
 * 유예가 지나도 hidden 이면 BACKGROUND_RISK(`화면이 꺼져 안내 지연`) 로 표시하고 센서를 정리한다.
 * (WebView 단독으로 물리적 화면 OFF 상태의 무중단 안내는 보장할 수 없다 — UI·문서에 정직하게 고지)
 */
export const POCKET_HIDDEN_GRACE_MS = 1500
/** 복귀 뒤 새 위치 fix 가 이 시간(ms) 안에 오지 않아도 계속 `위치 다시 맞추는 중` 을 유지한다(resume 요청 타임아웃) */
export const POCKET_RESUME_REQUEST_TIMEOUT_MS = 4000

// --------------------------------------------------------------------------- P0-4 속도별 위치 신선도 임계값
/** WALK — v1.0.0 기존 값(3~5초 지연 · 5~10초 확인 · 10초 이상 locating) */
export const FRESH_WALK_DELAY_MS = 3000
export const FRESH_WALK_CHECKING_MS = 5000
export const FRESH_WALK_STALE_MS = 10_000
/** FAST — 2초 지연 · 3.5초 확인 · 7초 이상 locating */
export const FRESH_FAST_DELAY_MS = 2000
export const FRESH_FAST_CHECKING_MS = 3500
export const FRESH_FAST_STALE_MS = 7000
/** RUN — 정상 ≤1초 · 주의 1~2초 · 불확실 >2초 · 장기 중단 >5초 (RUN 2초 공백 ≈ 7~8m) */
export const FRESH_RUN_DELAY_MS = 1000
export const FRESH_RUN_CHECKING_MS = 2000
export const FRESH_RUN_STALE_MS = 5000

// --------------------------------------------------------------------------- P0-5 3단계 속도 프로필
export const SPEED_WALK_MPS = 1.3
export const SPEED_FAST_MIN_MPS = 1.7
export const SPEED_FAST_MAX_MPS = 2.5
export const SPEED_RUN_MIN_MPS = 2.5
export const SPEED_RUN_MAX_MPS = 4.0
/** 정지 판정 속도(m/s) */
export const SPEED_STOP_MPS = 0.3
/** WALK→FAST: ≥1.7 m/s 가 1.5초 */
export const SPEED_WALK_TO_FAST_MPS = 1.7
export const SPEED_WALK_TO_FAST_HOLD_MS = 1500
/** FAST→RUN(그리고 WALK→RUN): ≥2.5 m/s 가 1.0초 */
export const SPEED_FAST_TO_RUN_MPS = 2.5
export const SPEED_FAST_TO_RUN_HOLD_MS = 1000
/** RUN→FAST: ≤2.2 m/s 가 3.0초 */
export const SPEED_RUN_TO_FAST_MPS = 2.2
export const SPEED_RUN_TO_FAST_HOLD_MS = 3000
/** FAST→WALK: ≤1.4 m/s 가 3.0초 */
export const SPEED_FAST_TO_WALK_MPS = 1.4
export const SPEED_FAST_TO_WALK_HOLD_MS = 3000
/** 정지 판정 유지 2.0초 */
export const SPEED_STOP_HOLD_MS = 2000

// --------------------------------------------------------------------------- P0-6 TTC 회전 단계
/** WALK: 곧 12s · 준비 5s · 즉시 2s */
export const TTC_WALK_SOON_SEC = 12
export const TTC_WALK_PREPARE_SEC = 5
export const TTC_WALK_NOW_SEC = 2
/** FAST: 곧 14s · 준비 6s · 즉시 2.5s */
export const TTC_FAST_SOON_SEC = 14
export const TTC_FAST_PREPARE_SEC = 6
export const TTC_FAST_NOW_SEC = 2.5
/** RUN: 곧 15s · 준비 6s · 즉시 3s */
export const TTC_RUN_SOON_SEC = 15
export const TTC_RUN_PREPARE_SEC = 6
export const TTC_RUN_NOW_SEC = 3
/** 단계 되돌림(latch) 여유 — 같은 회전 안에서 TTC 가 이 배수를 넘어서야 한 단계 내린다 */
export const TTC_LATCH_RELEASE_MARGIN = 1.15
/** 회전 완료·이탈·재탐색·후퇴 시 TTC 단계 초기화에 쓰는 거리 후퇴 여유(m) */
export const TTC_RETREAT_MARGIN_M = 5

// --------------------------------------------------------------------------- P0-7 BLE 우선순위
/** 회전 임박(TTC 이하) 이면 약도(20,736B) 전송을 억제해 글자·화살표를 먼저 보낸다 */
export const BLE_TURN_IMMINENT_TTC_SEC = 3
/** 억제는 이만큼(ms) 유지 후 자동 해제(회전 임박이 계속되면 갱신) */
export const BLE_TURN_SUPPRESS_HOLD_MS = 4000
/** 상태 경고(BACKGROUND_RISK·RECOVERING·이탈) 우선 창(ms) — 이 동안 약도를 낮은 우선순위로 미룬다 */
export const BLE_CRITICAL_STATUS_HOLD_MS = 5000

// --------------------------------------------------------------------------- P1-4·5 전방 치우침 · 선제 렌더
/** 회전 선제 렌더 창(초) — 이 시간 전에 다음 회전 포함 약도를 만든다(P1, 기본 OFF) */
export const SKETCH_PRERENDER_SOON_SEC = 15
export const SKETCH_PRERENDER_LATE_SEC = 12
/** 회전 2~3초 전 전체 약도 억제(P1) */
export const SKETCH_PRERENDER_BLOCK_SEC = 3

// =========================================================================== v1.1.2 E-70 Camera Anchor Hybrid
/** 첫 프레임·정지·도착의 가운데 앵커 비율 — self = (144, 72) */
export const ROUTE_CAMERA_ANCHOR_CENTER_RATIO = 0.5
/** 이동 중 전방 앵커 비율 — self = (144, 100.8). 아래 43.2px, 전방 여유 +48% */
export const ROUTE_CAMERA_ANCHOR_FORWARD_RATIO = 0.7
/** 단계 간격(비율) — 144px × 0.1 = 프레임당 최대 14.4px */
export const ROUTE_CAMERA_ANCHOR_STEP_RATIO = 0.1
/** 단계 수 — 0.5 → 0.6 → 0.7 (두 단계) */
export const ROUTE_CAMERA_ANCHOR_STAGE_MAX = 2
/** 전방 전환에 필요한 신뢰 이동 시간(ms) */
export const ROUTE_CAMERA_ANCHOR_MOVE_MIN_MS = 2000
/** 전방 전환에 필요한 변위(m) */
export const ROUTE_CAMERA_ANCHOR_MOVE_MIN_M = 3
/** 전방 전환에 필요한 최소 속도(m/s) */
export const ROUTE_CAMERA_ANCHOR_MOVE_MIN_MPS = 0.6
/** 정지 판정 속도(m/s) — 이하가 짧게(≈2초) 유지돼도 앵커 유지 */
export const ROUTE_CAMERA_ANCHOR_STOP_MPS = 0.3
/** 짧은 정지 창(ms) — 신호등 정도의 정지(2~15초)는 앵커를 유지한다 */
export const ROUTE_CAMERA_ANCHOR_SHORT_STOP_MS = 2000
/** 장시간 정지(ms) — 이 이상 ≤0.3 m/s 면 가운데 앵커로 복귀 */
export const ROUTE_CAMERA_ANCHOR_LONG_STOP_MS = 15000
/** v1.1.3(F-05) — 신뢰 fix 사이 간격이 이보다 크면 관측하지 못한 공백(hidden·백그라운드)으로 보고 dt 를 합산하지 않는다(ms) */
export const ROUTE_CAMERA_ANCHOR_MAX_FIX_GAP_MS = 5000
/** v1.1.3(F-05) — 정지 중 GPS 속도 노이즈 허용 창(ms) — 이만큼 연속으로 움직임이 확인돼야 정지 누적을 리셋한다 */
export const ROUTE_CAMERA_ANCHOR_STOP_NOISE_MS = 2500
/** v1.1.3(F-05) — 정지 중 지터 허용 변위(m) — 정지 지점에서 이 이상 멀어져야 실제 재출발로 본다 */
export const ROUTE_CAMERA_ANCHOR_STOP_NOISE_M = 4
/** v1.1.3(F-04) — 화면 밖 다음 회전 방향 표시의 안전 영역 여백(px, 좌우·하단) */
export const SKETCH_TURN_EDGE_MARGIN_PX = 8
/** v1.1.3(F-04) — 화면 밖 다음 회전 방향 표시의 상단 안전 여백(px) — 배너가 있으면 배너 아래(BANNER_H + 여백) */
export const SKETCH_TURN_EDGE_TOP_PX = 8
/** self-앵커 최소 축척 계산의 상단 안전 여백(px) — 다음 회전 링·표식이 들어갈 자리 */
export const ROUTE_SKETCH_ANCHOR_TOP_PX = 12
/** 상단 이탈 배너가 있을 때의 상단 안전 여백(px) — 배너 24px + 여유 9px */
export const ROUTE_SKETCH_ANCHOR_BANNER_TOP_PX = 33
/** self-앵커 최소 축척의 올림 단위(m) */
export const ROUTE_SKETCH_ANCHOR_SPAN_STEP_M = 50

// =========================================================================== v1.2.0 G2 FlowDepth Adaptive (F2, k=0.40)
/**
 * v1.4.0 FlowDepth Adaptive 2.0 — 후보 A 투영 파라미터(k=0.50 · ty=8 · s0=1.10 · yBot=132).
 *  · 2027-01-02 4인 회의 합의: k=0.40 유지 반대 → k=0.50 우선 검증 · ty=8 에서 도보 씬 블록 3/3 채택 · 가림 0px.
 *  · 야간 복잡 골목 씬의 상단 [WC] 핀 여유는 planWcPin 의 안전 클램프(topY ≥ FLOW_DEPTH_SAFE_TOP_PX = 6)로 보장한다.
 *  · 소실점 y = ty − (H−ty)/k = 8 − 136/0.5 = −264 (화면 위 외부).
 */
export const FLOW_DEPTH_TILT = { yBot: 132, ty: 8, k: 0.5, s0: 1.1 } as const
/** v1.4.0 롤백(flowDepthV2=false 또는 flowDepthTiltV2=false) — v1.3.3 값(k=0.40 · ty=12 · s0=1.10 · yBot=132) */
export const LEGACY_FLOW_DEPTH_TILT = { yBot: 132, ty: 12, k: 0.4, s0: 1.1 } as const
/** 수직 [WC] 비콘 꼭대기 뱃지의 상단 최소 안전 여백(px) */
export const FLOW_DEPTH_SAFE_TOP_PX = 6
export const FLOW_DEPTH_POLE_MIN_PX = 6
export const FLOW_DEPTH_POLE_MAX_PX = 18
/** 꼭대기 [WC] 뱃지 — 기존 drawWcBadge(19×13) 규격을 그대로 쓴다 */
export const FLOW_DEPTH_PIN_BADGE_W = 19
export const FLOW_DEPTH_PIN_BADGE_H = 12
/** 선택 솔리드 블록 — 최대 3개, 높이 3~4px (면적→높이 환산 금지) */
export const FLOW_DEPTH_MAX_BLOCKS = 3
/** v1.4.0 — 블록 채택 상단 압축 하한 V 0.85 → 0.80(도보 씬 3/3 채택 · 보호 마스크는 완화하지 않는다) · 롤백은 v1.3.3 0.85 */
export const FLOW_DEPTH_BLOCK_TOP_MIN_V = 0.8
export const LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V = 0.85
export const FLOW_DEPTH_BLOCK_H_MIN = 3
export const FLOW_DEPTH_BLOCK_H_MAX = 4
/** 보호 반경(px) — self 8 · 회전 지점 6 · 목적지 접지점 7 */
export const FLOW_DEPTH_PROTECT_RADII = { self: 8, turn: 6, targetFoot: 7 } as const
/** 테이퍼 경로 리본 — 가까운 쪽 5px → 먼 쪽 3px · 중심선 3px·밝기 15 · 외곽 밝기 10 */
export const FLOW_DEPTH_RIBBON_W_NEAR = 5
export const FLOW_DEPTH_RIBBON_W_FAR = 3
export const FLOW_DEPTH_RIBBON_CORE_PX = 3
export const FLOW_DEPTH_RIBBON_OUTER_V = 10
export const FLOW_DEPTH_RIBBON_CORE_V = 15
export const FLOW_DEPTH_E_CHEVRON_SPACING_PX = 27
export const FLOW_DEPTH_E_CHEVRON_FIRST_PX = 18
export const FLOW_DEPTH_F2_CHEVRON_SPACING_PX = 20
export const FLOW_DEPTH_F2_CHEVRON_FIRST_PX = 14
/** 원근 모드 거리 틱(m) — 축척바 대신 수평 거리 틱을 그린다 */
export const FLOW_DEPTH_TICK_METERS = [25, 50] as const

// 상태 머신(전환 애니메이션 금지 · 추가 BLE 프레임 0)
/** OVERVIEW 진입 — 정지 ≤0.35 m/s 가 5초 유지 */
export const FLOW_DEPTH_STOP_MPS = 0.35
export const FLOW_DEPTH_STOP_HOLD_MS = 5000
/** OVERVIEW 해제 — >0.65 m/s 가 2초 유지 */
export const FLOW_DEPTH_STOP_RELEASE_MPS = 0.65
export const FLOW_DEPTH_STOP_RELEASE_HOLD_MS = 2000
/** PRECISION — v1.4.0 다음 회전 ≤20m 진입 · >30m 해제(또는 다음 회전 없음) · 롤백은 v1.3.3 30m/40m */
export const FLOW_DEPTH_PRECISION_TURN_M = 20
export const FLOW_DEPTH_PRECISION_TURN_RELEASE_M = 30
export const LEGACY_FLOW_DEPTH_PRECISION_TURN_M = 30
export const LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M = 40
/** v1.4.0 — 신뢰 가능한 TTC(다음 회전 도달 예상 시간) ≤8초 병행 진입(거리 기준 20m와 함께) */
export const FLOW_DEPTH_PRECISION_TTC_SEC = 8
/** PRECISION — v1.4.0 빠른 걸음 ≥1.9 m/s 가 2초 지속돼야 진입 · <1.6 m/s 5초 해제(유지) */
export const FLOW_DEPTH_FAST_ENTER_MPS = 1.9
export const FLOW_DEPTH_FAST_ENTER_HOLD_MS = 2000
export const FLOW_DEPTH_FAST_RELEASE_MPS = 1.6
export const FLOW_DEPTH_FAST_RELEASE_HOLD_MS = 5000
/** PRECISION — v1.4.0 복잡한 골목(도로/골목 밀도 · 100m 당 개수): 진입 ≥12 가 3초 지속 · 해제 ≤9 · 롤백은 v1.3.3 8/6 즉시 */
export const FLOW_DEPTH_ALLEY_DENSITY_ENTER = 12
export const FLOW_DEPTH_ALLEY_DENSITY_EXIT = 9
export const FLOW_DEPTH_ALLEY_ENTER_HOLD_MS = 3000
export const LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER = 8
export const LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT = 6
/** RUN — ≥2.5 m/s 2초 진입 · <2.1 m/s 5초 해제 */
export const FLOW_DEPTH_RUN_ENTER_MPS = 2.5
export const FLOW_DEPTH_RUN_ENTER_HOLD_MS = 2000
export const FLOW_DEPTH_RUN_RELEASE_MPS = 2.1
export const FLOW_DEPTH_RUN_RELEASE_HOLD_MS = 5000
/** 일반 모드 최소 체류(ms) — v1.3.2(flowDepthHysteresis) 8,000ms 비대칭(PRECISION 진입 즉시 · 해제·복귀는 최소 8초 유지). 롤백은 LEGACY 3,000ms(v1.2.0 원값) */
export const FLOW_DEPTH_MIN_DWELL_MS = 8000
export const LEGACY_FLOW_DEPTH_MIN_DWELL_MS = 3000
/** v1.3.2(flowDepthHysteresis) — 이탈 배너 해제 뒤 F2 복귀 유예: 정상 상태 연속 5초(배너 중 E 강제 유지) */
export const FLOW_DEPTH_BANNER_RELEASE_GRACE_MS = 5000
/** 폰 설정 토글 저장 키 — '0' 이면 OFF(v1.1.3 평면 E-70 복귀), 없거나 그 밖이면 기본 ON */
export const FLOW_DEPTH_ENABLED_STORAGE_KEY = 'tn.flowDepthAdaptive.v1'
/** v1.4.0 — 첫 화면 준비 상태(INITIALIZING) 문구/판정: 도로 데이터가 아직 없고 요청이 진행 중일 때 dots 프레임을 노출하지 않는다 */
export const FLOW_DEPTH_MAP_PREPARING_TEXT_KEY = 'mapPreparing' as const

// =========================================================================== v1.3.0 Beta — P0 5종 구조 개선(4인 회의 2027-01-02 결론)
// --------------------------------------------------------------------------- P0-1 이탈 감지 · 재탐색 게이트 v2 (rerouteV2 · positionTrackingV2)
/** P0-1 — 이탈 확정 거리(m) · 지속(ms): 신뢰 fix(acc ≤ 15m) 기준 20m · 5초 연속 */
export const ROUTE_V2_DEVIATION_M = 20
export const ROUTE_V2_DEVIATION_HOLD_MS = 5000
/** 저신뢰 fix(acc > 15m)는 이 배수까지 거리 기준을 올린다 — max(20m, 1.5×acc) */
export const ROUTE_V2_ACC_FACTOR = 1.5
/** 명백한 이탈 — 40m 이상 · 신뢰 fix 2회면 5초를 기다리지 않고 즉시 확정 */
export const ROUTE_V2_OBVIOUS_M = 40
export const ROUTE_V2_OBVIOUS_FIXES = 2
/** 반대 방향·멀어지는 이동 — 15m 이상 5초 연속이면 조기 판정(보수적 보조 규칙) */
export const ROUTE_V2_RECEDING_M = 15
/** 재탐색 성공 후 쿨다운(ms) · 연속 실패 시 지수 백오프(10→20→40→60초) */
export const ROUTE_V2_COOLDOWN_MS = 10_000
export const ROUTE_V2_BACKOFF_MS = [10_000, 20_000, 40_000, 60_000] as const
/** 단기 예산 — 최근 60초 3회 · 최근 10분 6회 (이동당 3회 영구 강등 폐지) */
export const ROUTE_V2_SHORT_WINDOW_MS = 60_000
export const ROUTE_V2_SHORT_WINDOW_MAX = 3
export const ROUTE_V2_LONG_WINDOW_MS = 600_000
export const ROUTE_V2_LONG_WINDOW_MAX = 6
/** 디듀프 캐시 — 같은 목적지 · 15m 반경 · 같은 방위(±45°)면 같은 요청으로 본다 */
export const ROUTE_V2_DEDUPE_RADIUS_M = 15
export const ROUTE_V2_DEDUPE_HEADING_DEG = 45
export const ROUTE_V2_DEDUPE_WINDOW_MS = 120_000
/** 일일 상한 — 자동 200건 + 명시 요청 예약 50건, 단말 하드캡 800건/일(TMAP Free 1,000/일의 80%) */
export const ROUTE_V2_DAILY_AUTO_CAP = 200
export const ROUTE_V2_DAILY_RESERVE = 50
export const ROUTE_V2_DAILY_CAP = 800
/** 429(rate_limited) — 제공자 일일 쿼터 초기화 시점(다음 00:00 KST)까지 자동 재탐색 중단 */
export const ROUTE_V2_QUOTA_TZ_OFFSET_MIN = 9 * 60
/** 이탈 확정 후 경로 투영을 멈추고 실측 좌표 자유 추적으로 두는 시간(ms) */
export const ROUTE_V2_OFFROUTE_FREEZE_MS = 20_000
/** 이탈 의심 시 탐색 창 확장 반경(±100m) */
export const ROUTE_V2_WINDOW_EXPAND_M = 100

// --------------------------------------------------------------------------- P0-2 estimator soft-hold
/** >25m poor — 연속 2 fix 일관되면 감쇠 EMA(α 0.35) 로 제한 반영 */
export const EST_SOFT_POOR_FIXES = 2
export const EST_EMA_ALPHA_SOFT_POOR = 0.35
/** >50m hold — 속도·헤딩 일관성 확인 시 α 0.15 로 제한 반영(soft-hold) */
export const EST_EMA_ALPHA_SOFT_HOLD = 0.15
export const EST_SOFT_HOLD_CONFIRM_FIXES = 2
/** soft-hold 반영 시 속도 상한(m/s) — 이보다 빠른 점프는 이상치로 본다 */
export const EST_SOFT_HOLD_MAX_SPEED_MPS = 12
/** soft-hold 반영 시 헤딩 일관성 허용 각(도) */
export const EST_SOFT_HOLD_HEADING_DEG = 60

// --------------------------------------------------------------------------- P0-4 자동 줌 안정화 (stableZoomV2)
/** 자동 경로 약도 표시 폭 상한(m) — 400m(수동 전체 경로 보기만 600m+ 허용) */
export const ROUTE_V2_SPAN_MAX_M = 400
/** 한 갱신에서 표시 폭 변화율 상한(±20%) */
export const ROUTE_V2_SPAN_CHANGE_RATIO = 0.2
/** 같은 축척 단계 최소 유지(ms) */
export const ROUTE_V2_SPAN_MIN_DWELL_MS = 5000
/** 모드 전환(경로 ↔ 직선) 디바운스(ms) — 직전 span 승계 뒤 점진 조정 */
export const ROUTE_V2_MODE_SWITCH_DEBOUNCE_MS = 3000
/** span 산식의 상단 고정 top(px) — 배너 등장(24px 띠)과 무관하게 12px 고정 */
export const ROUTE_V2_SPAN_TOP_PX = 12
/** 수동 `전체 경로 보기` — 이 이상만 600m+ 허용(경로 전체 거리 기준, 50m 올림) */
export const ROUTE_V2_OVERVIEW_MIN_M = 600

// --------------------------------------------------------------------------- P0-5 지속 이탈 시 지도 꺼짐 방지 (continuousSketchV2)
/** 억제 상태(회전 임박·임계 상태)에서도 보장하는 최대 약도 갱신 간격(ms) — v1.3.2(heartbeatDecoupled) 4,000ms · 롤백은 LEGACY 2,000ms */
export const SKETCH_HEARTBEAT_MS = 4000
export const LEGACY_SKETCH_HEARTBEAT_MS = 2000
/** v1.3.2(urgentBudgetReserved) — 하트비트 전용 예산(긴급 토큰버킷과 완전 분리: 버스트 1장 · 분당 2장) */
export const HEARTBEAT_SKETCH_BURST = 20_736
export const HEARTBEAT_SKETCH_BUDGET = 41_472

// =========================================================================== v1.3.2 Beta — G2 지도 깜빡임 완화 P0 5종 (4인 회의 2027-01-02 18:05)
// --------------------------------------------------------------------------- P0-5 속도·상황 적응형 약도 간격 (adaptiveSketchInterval)
/** 빠른 걸음(≥1.9 m/s) · 회전 임박(TTC ≤5초) · 긴급 — 약도 간격 3,000ms 유지 */
export const SKETCH_ADAPTIVE_FAST_MPS = 1.9
export const SKETCH_ADAPTIVE_TTC_FAST_SEC = 5
export const SKETCH_ADAPTIVE_FAST_MS = 3000
/** 일반 도보 — 4,000ms */
export const SKETCH_ADAPTIVE_WALK_MS = 4000
/** 저속(<0.8 m/s) · 정지 후 유예 — 5,000ms */
export const SKETCH_ADAPTIVE_SLOW_MPS = 0.8
export const SKETCH_ADAPTIVE_SLOW_MS = 5000
/** 정지 판정(위치 변화 없음) — ≤0.35 m/s 또는 추정기 stationary(paused) */
export const SKETCH_ADAPTIVE_STOP_MPS = 0.35
/** 정지 후 저속 간격 유지 창(ms) — 출발 감지 뒤 이 시간 동안 5,000ms */
export const SKETCH_ADAPTIVE_AFTER_STOP_MS = 5000
/** 출발 감지 — 신뢰 이동 2m 또는 신뢰 속도 ≥0.8 m/s 이면 첫 프레임 즉시 */
export const SKETCH_ADAPTIVE_DEPART_MOVE_M = 2
export const SKETCH_ADAPTIVE_DEPART_MPS = 0.8

// --------------------------------------------------------------------------- P0-4 배너 거리·복귀 화살표 히스테리시스 (bannerHysteresis)
/** 100m 미만 5m 양자화 경계 히스테리시스(m) */
export const BANNER_DIST_HYSTERESIS_NEAR_M = 2
/** 100m 이상 10m 양자화 경계(및 100m 구간 전환) 히스테리시스(m) */
export const BANNER_DIST_HYSTERESIS_FAR_M = 3
/** 배너 거리 구간 경계(m) — 미만 5m · 이상 10m */
export const BANNER_DIST_FAR_THRESHOLD_M = 100
/** 8방향 복귀 화살표 경계 여유각(도) — ±30° */
export const BANNER_ARROW_HYSTERESIS_DEG = 30
/** 경계 여유각 안에서 방향이 바뀌었을 때 유지되는 시간(ms) */
export const BANNER_ARROW_HOLD_MS = 1000
/** 이 각도(도) 이상 큰 방향 변화·반대 전환은 히스테리시스 없이 즉시 반영 */
export const BANNER_ARROW_IMMEDIATE_DEG = 60

// =========================================================================== v1.4.1 Beta — 통합 안정성 패치(4인 버그 감사 2027-01-02 확정 P0+P1+P2)
// --------------------------------------------------------------------------- K2 종료 전용 상태 머신 (exitLifecycleV2 / exitWatchdogV1)
/** 종료 요청 API(shutDownPageContainer) 응답을 기다리는 최대 시간(ms) — 다이얼로그 등장 전 단계(3~5초) */
export const EXIT_REQUEST_TIMEOUT_MS = 4000
/** 종료 다이얼로그가 떠난 뒤 입력 잠금을 복구하는 워치독(ms) — 요청 타임아웃과 분리(8~12초). 단순 5초 무조건 해제 금지 */
export const EXIT_DIALOG_WATCHDOG_MS = 10_000
/** 플래그 OFF 에서도 유지하는 영구 잠금 방지 안전 해제 시간(ms) */
export const EXIT_SAFETY_WATCHDOG_MS = 12_000

// --------------------------------------------------------------------------- B1·B2 제스처 실행 잠금 · 빠른 두 번째 탭 가드 (lockQueueV1 / doubleTapGuardV1)
/** 동작별 실행 잠금 기본 유지 시간(ms) — 전역 400ms 시간 잠금 대신 동작(화면 전환·메뉴 실행)에만 건다 */
export const ACTION_LOCK_MS = 250
/** 화면 세대 종속 보류 입력 최대 1건의 유효 시간(ms) — 지나면 재실행하지 않고 버린다(C1) */
export const INPUT_QUEUE_TTL_MS = 200
/** 목록 선택·화면 전환 직후 더블탭 무시 창(ms) — 상세→목록 튕김(B2) 방지 */
export const DOUBLE_TAP_GUARD_MS = 350

// --------------------------------------------------------------------------- B3 지도 준비 단계 · 워치독 (mapReadinessV3 / initWatchdogV1)
/** 0~1.5초: 즉시 안내(거리·직선 방향 선출력) — 준비 문구 없음 */
export const MAP_PREPARE_TEXT_AFTER_MS = 1500
/** 1.5~5초: 제한적 안내(`지도 준비 중…`) → 5초 초과: `도로 지도 없음` 상태로 전환(무기한 대기 금지) */
export const MAP_PREPARE_LIMIT_MS = 5000
/** v1.4.1 — 도로 지도 없음 상태 문구 키(5개 국어) */
export const MAP_NO_ROAD_TEXT_KEY = 'mapNoRoad' as const

// --------------------------------------------------------------------------- C11 도로 실패 캐시 분리 · TTL
/** 도로선 요청 실패('D') 캐시를 정상 커버리지와 분리한 뒤 같은 위치에서 다시 시도하기까지의 유효 시간(ms) */
export const ROAD_FAILURE_TTL_MS = 20_000

// --------------------------------------------------------------------------- B4 여정·시설 약도 프레임 격리
/** v1.4.1 — 약도 완성 이미지 캐시(`lastValidSketchRaw`) 재사용 조건: 여정 ID · 목적지 ID · 프레임 세대가 모두 일치 */
export const SKETCH_FRAME_CACHE_SCOPE = 'tripFacilityEpoch' as const

// --------------------------------------------------------------------------- K1 한글 라벨 글리프 — v1.4.0 롤백 시 허용하던 한글 14자
export const LEGACY_KO_LABEL_GLYPHS = '길대동로면문번서앙역전중천화' as const

// =========================================================================== v1.4.2 Beta — rebuild 실패 복구·목록 안정화·진단 확장
// --------------------------------------------------------------------------- renderBackoffV1 — 유한 지수 백오프·상한·예산
/** 재시도 지연(ms) — 1차 300 → 600 → 1,200 → 2,400 → 4,800. 최초 호출 포함 최대 6회 시도, 누적 대기 9.3초 */
export const RENDER_BACKOFF_MS: readonly number[] = [300, 600, 1200, 2400, 4800] as const
/** 자동 추가 재시도 최대 횟수(=RENDER_BACKOFF_MS 길이). 최초 시도 포함 총 6회 */
export const RENDER_BACKOFF_MAX_RETRIES = RENDER_BACKOFF_MS.length
/** 전체 자동 복구 시간 예산(ms) — 첫 실패 시각부터 이 시간을 넘기면 자동 재시도를 멈춘다 */
export const RENDER_RECOVERY_BUDGET_MS = 20_000
/** renderBackoffV1 OFF(레거시 300ms 고정)에서도 유지하는 최소 안전 상한 — 무한 재시도 금지 */
export const RENDER_RETRY_LEGACY_DELAY_MS = 300
export const RENDER_RETRY_LEGACY_MAX_RETRIES = 20
export const RENDER_RETRY_LEGACY_BUDGET_MS = 30_000
/** renderWatchdogV1 — rebuildPageContainer 무응답 감지(장애 감지 전용 · 원 Promise 종료 전 재호출 금지) */
export const RENDER_WATCHDOG_TIMEOUT_MS = 5000

// --------------------------------------------------------------------------- listStabilityV1 — 목록 전용 안정화(이동 화면 8m 정책 유지)
/** 목록 자동 갱신 이동 임계 = max(15, min(30, accuracyM)) — accuracy 누락·비유효 시 기본 15m */
export const LIST_REDRAW_MIN_M = 15
export const LIST_REDRAW_MAX_M = 30
export const LIST_REDRAW_DEFAULT_ACC_M = 15
/** 목록 자동 갱신 최소 간격(ms) */
export const LIST_REDRAW_MIN_INTERVAL_MS = 2000
/** 새 유효 fix 가 억제된 경우 최대 보류(ms) — 무변화 강제 타이머 금지(새 fix 가 왔을 때만 판정) */
export const LIST_MAX_SUPPRESS_MS = 10_000
/** 큰 이동 — 보류보다 우선 갱신(정확도와 무관하게 이 이상 이동하면 즉시) */
export const LIST_LARGE_MOVE_M = 100
/** 안정 정렬 — 더 가까운 시설이 이만큼 이상 앞설 때만 순서를 바꾼다 */
export const LIST_SORT_HYSTERESIS_M = 15
/** 목록 행 탭 직후 정렬 유예(ms) */
export const LIST_SORT_HOLD_AFTER_TAP_MS = 500
/** 거리 표시 양자화 눈금 — 30m 이내 1m · 30~100m 미만 5m · 100~1,000m 미만 10m + 경계 히스테리시스 */
export const LIST_DIST_NEAR_M = 30
export const LIST_DIST_MID_M = 100
export const LIST_DIST_NEAR_STEP_M = 1
export const LIST_DIST_MID_STEP_M = 5
export const LIST_DIST_FAR_STEP_M = 10
export const LIST_DIST_ZONE_HYST_M = 3
export const LIST_DIST_VALUE_HYST_M = 1
