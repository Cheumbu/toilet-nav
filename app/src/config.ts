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

/** 롤백용 기능 플래그(v0.3.0 B안) — 기본 모두 true */
export interface FeatureFlags {
  /** 이동 화면 큰 화살표 다이얼 + 분할 텍스트 레이아웃. false → v0.2.1 이동 화면(글리프 화살표 + 약도 중앙) */
  largeArrow: boolean
  /** heading-up 약도 회전·상대 방위. false → 항상 north-up + 절대 방위 */
  headingUp: boolean
  /** 실측 폭 줄바꿈·위계(textColor) 레이아웃. false → v0.2.1 26단위 가드 */
  measuredTextLayout: boolean
}
export const DEFAULT_FEATURE_FLAGS: FeatureFlags = { largeArrow: true, headingUp: true, measuredTextLayout: true }

/** Arrival thresholds — never claims "at the entrance"; shows "Arrived · look around" */
export const ARRIVE_CONFIRM_M = 20
export const ARRIVE_NEAR_M = 30

/** Nearby search radius (m). No automatic expansion beyond this — user must tap to expand. */
export const NEARBY_SEARCH_RADIUS_M = 1500
export const EXPANDED_SEARCH_RADIUS_M = 5000

/** App version shown on the phone diagnostic page (matches app.json / package.json). */
export const APP_VERSION = '0.6.5'

/** v0.5.4 UX-07 — `주변에 없음` 화면에서 자동 재검색: 마지막 검색 위치에서 이만큼 이동하고 이 시간이 지나면 1회 */
export const NO_NEARBY_RESEARCH_MOVE_M = 100
export const NO_NEARBY_RESEARCH_INTERVAL_MS = 15_000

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
