/**
 * 로컬 분리 빌드 산출물 통합 검증(브라우저 없이 Node 에서) —
 * `site/{odbl,public-seoul,roads/kr}` 실제 파일을 fake fetch 로 읽어 앱 코드가 디코딩하는지 확인.
 * 빌드 산출물이 없으면 skip.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import { buildSketchModel } from '../src/core/roads.ts'
import { renderSketchGray4 } from '../src/glasses/sketch.ts'

const DIST = fileURLToPath(new URL('../../site/', import.meta.url))
const hasDist = existsSync(`${DIST}odbl/manifest.json`) && existsSync(`${DIST}roads/kr/manifest.json`)
const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]

function localFetch(): typeof fetch {
  return (async (url: string) => {
    const u = new URL(url)
    const rel = u.pathname.replace(/^\/toilet-nav\//, '')
    const p = `${DIST}${rel}`
    if (!existsSync(p)) return new Response('not found', { status: 404 })
    return new Response(new Uint8Array(readFileSync(p)), { status: 200 })
  }) as unknown as typeof fetch
}

describe.skipIf(!hasDist)('로컬 dist 통합 검증 (실제 레이어·roads 팩)', () => {
  it('부산역: odbl 레이어만 로드되고 서울 레이어 항목은 없다', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch() })
    const res = await loader.loadFacilitiesAround(35.1152, 129.0422)
    expect(res.region).toBe('kr')
    expect(res.layersLoaded).toEqual(['odbl'])
    expect(res.facilities.length).toBeGreaterThan(0)
    expect(res.facilities.every((f) => f.layer === 'odbl')).toBe(true)
    expect(res.facilities.some((f) => f.id.startsWith('osm:') || f.id.startsWith('pub:'))).toBe(true)
    expect(res.facilities.some((f) => f.id.startsWith('pub:seoul-ssm:') || f.id.startsWith('pub:seoul-oa22586:'))).toBe(false)
    // 서울시 제1유형 ref 가 섞이지 않았다
    expect(res.facilities.some((f) => f.source_refs.some((r) => r.startsWith('pub:seoul-ssm:') || r.startsWith('pub:seoul-oa22586:')))).toBe(false)
  })

  it('광화문: odbl + public-seoul 두 레이어를 각각 받아 메모리에서만 묶고 "서울시 상세" 배지를 단다', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch() })
    const res = await loader.loadFacilitiesAround(37.5759, 126.9769)
    expect(res.layersLoaded).toEqual(['odbl', 'public-seoul'])
    const seoul = res.facilities.filter((f) => f.layer === 'public-seoul')
    expect(seoul.length).toBeGreaterThan(50)
    expect(seoul.every((f) => f.sourceBadge === 'seoul-detail')).toBe(true)
    const grouped = res.facilities.filter((f) => f.alsoIn?.includes('odbl'))
    expect(grouped.length).toBeGreaterThan(0)
    expect(res.facilities.some((f) => f.layer === 'odbl' && f.id.startsWith('osm:'))).toBe(true)
    // 서울 레이어 항목에는 osm: ref 가 없다 (분리 검증의 TS 쪽 대조)
    expect(seoul.every((f) => !f.source_refs.some((r) => r.startsWith('osm:')) && !f.id.startsWith('osm:'))).toBe(true)
    // odbl 항목에는 서울 제1유형 ref 가 없다
    const odbl = res.facilities.filter((f) => f.layer === 'odbl')
    expect(odbl.every((f) => !f.source_refs.some((r) => r.startsWith('pub:seoul-ssm:') || r.startsWith('pub:seoul-oa22586:')))).toBe(true)
  })

  it('부산역·광화문 roads 번들 lazy fetch → 약도 B안 모델·픽셀', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch() })
    const lines = await loader.loadRoadLinesAround(35.1152, 129.0422)
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(20)
    const model = buildSketchModel({ center: { lat: 35.1152, lon: 129.0422 }, self: { lat: 35.1152, lon: 129.0422 }, target: { lat: 35.1155, lon: 129.0425 }, lines })
    expect(model.mode).toBe('roads')
    expect(model.lines.length).toBeGreaterThan(0)
    const px = renderSketchGray4(model)
    expect(px.some((v) => v > 0)).toBe(true)
    const seoulLines = await loader.loadRoadLinesAround(37.5759, 126.9769)
    expect(seoulLines).not.toBeNull()
    expect(seoulLines!.length).toBeGreaterThan(50)
    // 한국 밖은 null (점 약도 fallback)
    expect(await loader.loadRoadLinesAround(48.8566, 2.3522)).toBeNull()
  })

  it('캐시: 첫 로드 후 네트워크 없이도 같은 레이어를 캐시에서 읽는다', async () => {
    const cache = new MemoryLayerCache()
    const ok = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: localFetch() })
    await ok.loadFacilitiesAround(35.1152, 129.0422)
    const offline = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: (async () => new Response('x', { status: 503 })) as unknown as typeof fetch })
    const res = await offline.loadFacilitiesAround(35.1152, 129.0422)
    expect(res.sourcesUsed).toContain('cache')
    expect(res.facilities.length).toBeGreaterThan(0)
  })
})
