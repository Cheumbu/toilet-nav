/** 공유 타입 — 라이선스 레이어·팩·지역 인덱스·manifest */

export const LAYERS = ['odbl', 'public-seoul'] as const
export type LayerId = (typeof LAYERS)[number]

/** 팩 항목 13컬럼(순서 고정, README/PIPELINE.md 와 동일) */
export const PACK_COLUMNS = [
  'id', 'lat', 'lon', 'name', 'access', 'opening_hours', 'timezone', 'fee',
  'wheelchair', 'changing_table', 'source_refs', 'source_updated_at', 'location_confidence',
] as const

export interface Facility {
  id: string
  lat: number
  lon: number
  name: string | null
  access: string | null
  opening_hours: string | null
  timezone: string | null
  fee: string | null
  wheelchair: string | null
  changing_table: string | null
  source_refs: string[]
  source_updated_at: string | null
  location_confidence: number | null
  /** 이 항목이 실려 온 라이선스 레이어 */
  layer: LayerId
  /** 선택 필드: 팩에 있으면 표시 묶음 제외 판정에 쓴다 */
  level?: string | null
  entrance?: string | null
  data_version?: string | null
}

export interface PackItemRow extends Array<unknown> {}

export interface PackFile {
  p: string
  f: string
  b: number
  n: number
  bb: [number, number, number, number]
}

export interface RegionIndex {
  region: string
  name?: string | null
  data_version: string
  cell_deg: number
  tile_deg: number
  count: number
  columns: string[]
  packs: PackFile[]
  layer?: LayerId
  license?: string
  dataset?: string
  source_note?: string
}

export interface RegionManifestEntry {
  name: string
  data_version: string
  index: string
  index_v?: string
  packs: number
  items: number
  pack_bytes: number
  unchanged_in_this_version?: boolean
}

export interface GeoIndexManifestMeta {
  schema_version?: number
  /** odbl 레이어 루트 기준 파일명 (예: geoindex.<sha12>.json.gz) */
  file: string
  sha256?: string
  bytes?: number
  grid_deg?: number
  tile_deg?: number
  packs?: number
  cells?: number
  pack_refs?: number
  max_packs_per_cell?: number
  built_at?: string
  note?: string
}

export interface LayerManifest {
  layer: LayerId
  dataset: string
  license: string
  attribution: Record<string, string>
  license_components?: Record<string, string>
  source_note?: string
  schema_version: number
  version: string
  data_version: string
  generated_at: string
  osm_base?: string | null
  cell_deg: number
  tile_deg: number
  columns: string[]
  stats: { regions: number; items: number; packs: number; pack_bytes: number }
  /** v0.5.0 — odbl 글로벌 공간 인덱스(0.25° 셀 → 팩) 메타 */
  geoindex?: GeoIndexManifestMeta
  regions: Record<string, RegionManifestEntry>
}
