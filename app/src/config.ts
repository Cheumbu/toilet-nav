/**
 * App configuration — public deployment values.
 * `scripts/configure_owner.py` substitutes owner/repo/data tag/package id for forks.
 *
 * - `PUBLIC_OWNER` / `PUBLIC_REPO` build the GitHub Pages data base URL.
 * - `DATA_TAG` is the git tag holding the published data on jsDelivr (fallback mirror),
 *   e.g. `data-2026.12.27.2`. Published tags are immutable — never overwrite one; publish a new tag.
 */
import type { LayerId } from './data/types.ts'

export const PUBLIC_OWNER = 'Cheumbu'
export const PUBLIC_REPO = 'toilet-nav'
/** Data tag for the jsDelivr mirror (set by scripts/configure_owner.py --data-tag). */
export const DATA_TAG = 'data-2026.12.27.2'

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

/** Arrival thresholds — never claims "at the entrance"; shows "Arrived · look around" */
export const ARRIVE_CONFIRM_M = 20
export const ARRIVE_NEAR_M = 30

/** Nearby search radius (m). No automatic expansion beyond this — user must tap to expand. */
export const NEARBY_SEARCH_RADIUS_M = 1500
export const EXPANDED_SEARCH_RADIUS_M = 5000

/** App version shown on the phone diagnostic page (matches app.json / package.json). */
export const APP_VERSION = '0.2.1'

/**
 * Move-screen follow (v0.2.1): redraw after about this much walking (~8 m), or when the
 * heading turns by at least HEADING_REDRAW_DEG even with little distance change.
 * Thresholds are compared with the last rendered location, so 5–7 m GPS steps accumulate.
 */
export const MOVE_REDRAW_DISTANCE_M = 8
export const HEADING_REDRAW_DEG = 15

/** A heading older than this is treated as stale and the arrow falls back to north-up (absolute). */
export const HEADING_MAX_AGE_MS = 30_000

/** Accuracy above this gets an "~" prefix on distances. */
export const APPROX_DISTANCE_ACCURACY_M = 50

export const APP_LABEL = '공공 화장실 내비'
