import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { gunzipBytes, inflateRaw } from '../src/core/inflate.ts'
import { gunzipJson } from '../src/core/pack.ts'

function sample(n: number): string {
  const parts: string[] = []
  for (let i = 0; i < n; i++) parts.push(`{"id":"osm:n${i}","name":"화장실 ${i % 7}","lat":35.${1000 + i},"lon":129.${2000 + i}}`)
  return `{"items":[${parts.join(',')}]}`
}

describe('DecompressionStream 미지원 폴백 — 순수 JS inflate', () => {
  it('gzip → 원문 바이트(짧은/긴/반복 텍스트)', () => {
    for (const src of ['hello', '한글 화장실 테스트 '.repeat(200), sample(300)]) {
      const gz = new Uint8Array(gzipSync(Buffer.from(src, 'utf-8')))
      const out = gunzipBytes(gz)
      expect(new TextDecoder().decode(out)).toBe(src)
    }
  })

  it('stored(무압축) 블록과 동적 허프만 블록 모두 해독', () => {
    // gzip level 0 = stored blocks
    const src = 'stored block test 한글 '.repeat(50)
    const gz = new Uint8Array(gzipSync(Buffer.from(src, 'utf-8'), { level: 0 }))
    expect(new TextDecoder().decode(gunzipBytes(gz))).toBe(src)
    const gz9 = new Uint8Array(gzipSync(Buffer.from(src, 'utf-8'), { level: 9 }))
    expect(new TextDecoder().decode(gunzipBytes(gz9))).toBe(src)
  })

  it('inflateRaw 은 gzip 헤더 뒤부터 해독한다', () => {
    const src = 'raw inflate check'
    const gz = new Uint8Array(gzipSync(Buffer.from(src, 'utf-8')))
    expect(new TextDecoder().decode(inflateRaw(gz, 10))).toBe(src)
  })

  it('gunzipJson — DecompressionStream 이 없어도 JSON 을 돌려준다', async () => {
    const obj = { p: 'p1', v: 'kr-1', items: [['osm:n1', '화장실', 35.1, 129.0]] }
    const gz = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(obj), 'utf-8')))
    const saved = (globalThis as any).DecompressionStream
    try {
      ;(globalThis as any).DecompressionStream = undefined
      await expect(gunzipJson(gz)).resolves.toEqual(obj)
    } finally {
      ;(globalThis as any).DecompressionStream = saved
    }
    await expect(gunzipJson(gz)).resolves.toEqual(obj)
  })

  it('gzip 이 아니면 오류', () => {
    expect(() => gunzipBytes(new Uint8Array([1, 2, 3, 4]))).toThrow()
  })
})
