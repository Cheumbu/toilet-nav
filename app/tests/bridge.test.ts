import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BRIDGE_ATTEMPT_MS, BRIDGE_MAX_ATTEMPTS, waitForBridge } from '../src/main.ts'
import { DATA_SOURCES, DATA_TAG } from '../src/config.ts'
import { fetchBinaryWithFallback, DataLoadError, dataUrl } from '../src/data/sources.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('Even Hub 브리지 대기 — 재시도(1.2초 1회 타임아웃 제거)', () => {
  it('초기 시도가 실패/타임아웃해도 재시도해 붙으면 성공', async () => {
    let calls = 0
    const bridge = await waitForBridge({
      attemptMs: 20,
      maxAttempts: 4,
      retryDelayMs: 1,
      wait: async () => {
        calls++
        if (calls < 4) throw new Error('bridge not ready')
        return { ok: true }
      },
    })
    expect(bridge).toEqual({ ok: true })
    expect(calls).toBe(4)
  })

  it('매번 타임아웃이어도 다른 시도에서 붙으면 성공', async () => {
    let calls = 0
    const bridge = await waitForBridge({
      attemptMs: 10,
      maxAttempts: 3,
      retryDelayMs: 1,
      wait: () => {
        calls++
        if (calls === 1) return new Promise(() => {}) // 영원히 안 옴 → 타임아웃
        return Promise.resolve({ ok: true })
      },
    })
    expect(bridge).toEqual({ ok: true })
    expect(calls).toBe(2)
  })

  it('모든 시도 실패 → null (호출부는 재시도 가능한 오류 화면)', async () => {
    let calls = 0
    const bridge = await waitForBridge({
      attemptMs: 5,
      maxAttempts: 3,
      retryDelayMs: 1,
      wait: async () => {
        calls++
        throw new Error('no bridge')
      },
    })
    expect(bridge).toBeNull()
    expect(calls).toBe(3)
  })

  it('기본 시도 간격/횟수 — 3초 × 4회', () => {
    expect(BRIDGE_ATTEMPT_MS).toBe(3000)
    expect(BRIDGE_MAX_ATTEMPTS).toBe(4)
  })

  it('진단용 onAttempt/onError 콜백 — 시도 번호와 마지막 오류를 전달한다', async () => {
    const attempts: number[] = []
    const errors: string[] = []
    const bridge = await waitForBridge({
      attemptMs: 20,
      maxAttempts: 3,
      retryDelayMs: 1,
      wait: async () => { throw new Error('bridge not ready') },
      onAttempt: (n) => attempts.push(n),
      onError: (e) => errors.push(e instanceof Error ? e.message : String(e)),
    })
    expect(bridge).toBeNull()
    expect(attempts).toEqual([1, 2, 3])
    expect(errors).toEqual(['bridge not ready', 'bridge not ready', 'bridge not ready'])
  })
})

describe('G2 빌드 분리 — 진입점이 companion/MapLibre 를 끌어오지 않는다', () => {
  const main = readFileSync(`${root}/src/main.ts`, 'utf-8')
  const vite = readFileSync(`${root}/vite.config.ts`, 'utf-8')
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf-8'))

  it('main.ts 는 companion·maplibre 를 import 하지 않는다', () => {
    // v0.9.0 — G2 번들에 들어가는 순수 센서 어댑터(companion/compass-sensor.ts)만 예외 — 나머지 companion 은 웹 동반 빌드(maplibre)
    // v1.1.0 — 포켓 모드·Wake Lock 도 DOM/브라우저 API 만 쓰는 순수 모듈(companion/pocket-mode.ts · companion/wake-lock.ts)이라 예외에 넣는다.
    //  (companion.ts · map.ts · location.ts · sketch-canvas.ts 같은 웹 동반 빌드 모듈은 여전히 금지 — G2 번들에 MapLibre 가 들어가지 않는다)
    const pureCompanion = /from\s+['"][^'"]*companion\/(?:compass-sensor|pocket-mode|wake-lock)(?:\.ts)?['"]/g
    const mainWithoutSensor = main.replace(pureCompanion, '')
    expect(mainWithoutSensor).not.toMatch(/from\s+['"][^'"]*companion/)
    expect(main).not.toMatch(/from\s+['"][^'"]*maplibre/i)
    expect(main).not.toMatch(/import\s+['"][^'"]*(maplibre|openfreemap)/i)
    expect(main).not.toMatch(/from\s+['"][^'"]*(maplibre|web\.ts)/i)
    const sensor = readFileSync(`${root}/src/companion/compass-sensor.ts`, 'utf-8')
    expect(sensor).not.toMatch(/maplibre|from\s+['"][^'"]*companion\.ts|from\s+['"][^'"]*\/map\.ts/)
    // v1.1.0 — 포켓 모드·Wake Lock 모듈도 MapLibre·웹 동반 앱을 끌어오지 않는다
    for (const f of ['pocket-mode.ts', 'wake-lock.ts']) {
      const src = readFileSync(`${root}/src/companion/${f}`, 'utf-8')
      expect(src, f).not.toMatch(/maplibre|from\s+['"][^'"]*companion\.ts|from\s+['"][^'"]*\/map\.ts|from\s+['"][^'"]*\/location\.ts/)
    }
  })

  it('기본 빌드는 G2(index.html → main.ts), 웹 동반은 별도 빌드(build:web → web.html)', () => {
    expect(pkg.scripts.build).toContain('vite build')
    expect(pkg.scripts.build).not.toContain('--config')
    expect(pkg.scripts['build:web']).toContain('vite.web.config.ts')
    expect(vite).not.toMatch(/web\.html/)
  })

  it('app.json 네트워크 허용 목록은 정적 팩 2개 + OpenFreeMap 실시간(1개) + BYOK 라우팅 2개(총 5개)', () => {
    const appJson = JSON.parse(readFileSync(`${root}/app.json`, 'utf-8'))
    const net = appJson.permissions.find((p: any) => p.name === 'network')
    expect(net.whitelist).toEqual([
      `https://${DATA_SOURCES[0].baseUrl.split('/')[2]}`,
      'https://cdn.jsdelivr.net',
      'https://tiles.openfreemap.org',
      'https://api.heigit.org',
      'https://apis.openapi.sk.com',
    ])
    expect(appJson.permissions.some((p: any) => JSON.stringify(p).includes('openfreemap'))).toBe(true)
    expect(DATA_TAG).toBe('data-2026.12.27.4')
  })
})

describe('소스 타임아웃 — 호스트 4초·전체 15초, AbortController', () => {
  const src = { id: 'github-pages' as const, baseUrl: 'https://a.example' }
  const src2 = { id: 'jsdelivr' as const, baseUrl: 'https://b.example' }

  it('호스트가 응답 없으면 타임아웃 후 다음 소스로 폴백', async () => {
    const seen: string[] = []
    const fakeFetch = ((url: string, init?: RequestInit) => {
      seen.push(String(url))
      if (String(url).startsWith('https://a.example')) {
        return new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => {
            const e = new Error('aborted')
            e.name = 'AbortError'
            rej(e)
          })
        })
      }
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    }) as unknown as typeof fetch
    const r = await fetchBinaryWithFallback('x.json', { sources: [src, src2], fetchImpl: fakeFetch, hostTimeoutMs: 30, totalTimeoutMs: 500 })
    expect(r.source.id).toBe('jsdelivr')
    expect(seen).toEqual(['https://a.example/x.json', 'https://b.example/x.json'])
    expect(r.attempts[0].error).toContain('timeout')
  })

  it('전체 마감이 지나면 남은 소스를 기다리지 않고 실패', async () => {
    const fakeFetch = ((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          rej(e)
        })
      })
    }) as unknown as typeof fetch
    await expect(
      fetchBinaryWithFallback('x.json', { sources: [src, src2], fetchImpl: fakeFetch, hostTimeoutMs: 25, totalTimeoutMs: 40 }),
    ).rejects.toBeInstanceOf(DataLoadError)
  })

  it('외부 signal 로 취소하면 즉시 중단', async () => {
    const ctrl = new AbortController()
    const fakeFetch = ((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          rej(e)
        })
      })
    }) as unknown as typeof fetch
    const p = fetchBinaryWithFallback('x.json', { sources: [src, src2], fetchImpl: fakeFetch, hostTimeoutMs: 5000, totalTimeoutMs: 10000, signal: ctrl.signal })
    ctrl.abort()
    await expect(p).rejects.toBeInstanceOf(DataLoadError)
  })

  it('dataUrl — 앞뒤 슬래시 정리', () => {
    expect(dataUrl(src, '/a/b.json')).toBe('https://a.example/a/b.json')
  })
})
