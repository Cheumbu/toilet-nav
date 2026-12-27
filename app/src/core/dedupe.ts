/**
 * 런타임 전용 메모리 중복 묶음 — ODbL 레이어 + 서울 레이어(public-seoul)를 각각 받아
 * 화면에서만 같은 시설을 하나로 묶는다. **결과를 파일로 저장·재배포하지 않는다**(표시 전용).
 *
 * 묶음 기준(LAYER_SEPARATION.md §3):
 *   - ≤ 30m 이고 name_key 가 같다(둘 다 비어 있지 않고 일치).
 *   - 층(level)·출입구(entrance)가 둘 다 있고 서로 다르면 묶지 않는다.
 *   - 대표는 서울 레이어 항목(상세 필드 우선), 출처 배지 "서울시 상세", 숨긴 ODbL 항목은 alsoIn 에 남긴다.
 */
import type { Facility, LayerId } from '../data/types.ts'
import { haversineM } from './geo.ts'
import { nameKey } from './name-key.ts'

export const DUPLICATE_RADIUS_M = 30

export interface DisplayFacility extends Facility {
  /** 서울 공공누리 제1유형 레이어 항목 — 화면에 "서울시 상세" 출처 배지 표시 */
  sourceBadge?: 'seoul-detail'
  /** 표시에서 묶여 숨겨진 다른 레이어(예: 'odbl') — 상세의 "OSM에도 있음" 안내용 */
  alsoIn?: LayerId[]
  /** 묶인 원본 항목 id들(메모리 표시 전용) */
  groupedIds?: string[]
}

function levelConflict(a: Facility, b: Facility): boolean {
  return Boolean(a.level && b.level && a.level !== b.level)
}

function entranceConflict(a: Facility, b: Facility): boolean {
  return Boolean(a.entrance && b.entrance && a.entrance !== b.entrance)
}

/** 두 시설이 같은 시설로 보이는가 — ≤30m + name_key 일치 + 층/출입구 불일치 아님 */
export function isDisplayDuplicate(a: Facility, b: Facility, distanceM?: number): boolean {
  const d = distanceM ?? haversineM(a.lat, a.lon, b.lat, b.lon)
  if (d > DUPLICATE_RADIUS_M) return false
  const ka = nameKey(a.name)
  const kb = nameKey(b.name)
  if (!ka || !kb || ka !== kb) return false
  if (levelConflict(a, b) || entranceConflict(a, b)) return false
  return true
}

function bucketKey(lat: number, lon: number): string {
  return `${Math.floor(lat * 1000)}_${Math.floor(lon * 1000)}`
}

/**
 * 두 레이어 항목을 메모리에서 표시 묶음으로 합친다. 입력 배열·항목은 변형하지 않는다.
 * 반환은 표시용 목록(정렬은 호출부에서 거리순).
 */
export function groupRuntimeDisplay(odbl: Facility[], seoul: Facility[]): DisplayFacility[] {
  const buckets = new Map<string, Facility[]>()
  for (const f of odbl) {
    const k = bucketKey(f.lat, f.lon)
    const arr = buckets.get(k)
    if (arr) arr.push(f)
    else buckets.set(k, [f])
  }
  const hidden = new Set<string>()
  const seoulDisplay: DisplayFacility[] = []

  for (const s of seoul) {
    const sk = nameKey(s.name)
    const matched: Facility[] = []
    if (sk) {
      const bi = Math.floor(s.lat * 1000)
      const bj = Math.floor(s.lon * 1000)
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const cand = buckets.get(`${bi + di}_${bj + dj}`)
          if (!cand) continue
          for (const o of cand) {
            if (hidden.has(o.id)) continue
            const ok = nameKey(o.name)
            if (!ok || ok !== sk) continue
            const d = haversineM(s.lat, s.lon, o.lat, o.lon)
            if (d > DUPLICATE_RADIUS_M) continue
            if (levelConflict(s, o) || entranceConflict(s, o)) continue
            matched.push(o)
          }
        }
      }
    }
    for (const m of matched) hidden.add(m.id)
    seoulDisplay.push({
      ...s,
      sourceBadge: 'seoul-detail',
      ...(matched.length ? { alsoIn: ['odbl' as LayerId], groupedIds: matched.map((m) => m.id) } : {}),
    })
  }

  const out: DisplayFacility[] = []
  for (const f of odbl) {
    if (hidden.has(f.id)) continue
    out.push(f)
  }
  out.push(...seoulDisplay)
  return out
}
