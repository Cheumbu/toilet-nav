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
export const DATA_TAG = 'data-2026.12.27.3'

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

/** 글로벌 공간 인덱스(v0.5.0) — odbl 레이어의 `geoindex.<sha12>.json.gz`. manifest.geoindex.file 우선. */
export const GEOINDEX_DEFAULT_FILE = 'geoindex.json.gz'

/** 한국(제주·울릉도·독도 포함) 대략 상자 — 서울 레이어·간선 roads 약도 로드 여부 판단용 */
export const KR_BBOX: [number, number, number, number] = [33.0, 124.0, 39.0, 132.5]

/** Network timeouts (audit P1-6): per-host 4 s, whole request (all fallbacks) 15 s. */
export const HOST_TIMEOUT_MS = 4000
export const TOTAL_TIMEOUT_MS = 15000

/** Phone map (web companion build only — never imported by the G2 entry).
 *  Single OpenFreeMap origin (free, no API key) + MapLibre GL JS. */
export const OPENFREEMAP_ORIGIN = 'https://tiles.openfreemap.org'
export const OPENFREEMAP_STYLE_URL = `${OPENFREEMAP_ORIGIN}/styles/liberty`
export const OPENFREEMAP_STYLE_FALLBACKS = [`${OPENFREEMAP_ORIGIN}/styles/bright`, `${OPENFREEMAP_ORIGIN}/styles/positron`]

/** IndexedDB per-layer cache cap (20 MB total, LRU) */
export const CACHE_MAX_BYTES = 20 * 1024 * 1024

/** G2 glasses screen and sketch image size */
export const G2_SCREEN_WIDTH = 576
export const G2_SCREEN_HEIGHT = 288
export const SKETCH_WIDTH = 288
export const SKETCH_HEIGHT = 144

/** v0.3.0 B안 — 이동 화면 다이얼 이미지(큰 픽셀 화살표 + 큰 거리 숫자) 크기 (x=0, y=0) */
export const DIAL_WIDTH = 132
export const DIAL_HEIGHT = 144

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
export const APP_VERSION = '0.5.1'

/**
 * Move-screen follow (v0.2.1): redraw after about this much walking (~8 m), or when the
 * heading turns by at least HEADING_REDRAW_DEG even with little distance change.
 * Thresholds are compared with the last rendered location, so 5–7 m GPS steps accumulate.
 */
export const MOVE_REDRAW_DISTANCE_M = 8
export const HEADING_REDRAW_DEG = 15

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

export const APP_LABEL = '공공 화장실 내비'
