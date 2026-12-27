/**
 * 데이터 원천 접근 — GitHub Pages 우선 → jsDelivr 폴백.
 * 단순 GET, 커스텀 헤더 없음(Pages 캐시 10분·preflight 회피).
 */
import type { DataSource } from '../config.ts'
import { DATA_SOURCES } from '../config.ts'

export interface AttemptFailure {
  source: string
  url: string
  error: string
}

export class DataLoadError extends Error {
  attempts: AttemptFailure[]
  constructor(path: string, attempts: AttemptFailure[]) {
    super(`data load failed: ${path} (${attempts.map((a) => `${a.source}:${a.error}`).join(' | ')})`)
    this.name = 'DataLoadError'
    this.attempts = attempts
  }
}

export function dataUrl(source: DataSource, path: string): string {
  return `${source.baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export interface FetchBinaryResult {
  bytes: Uint8Array
  source: DataSource
  url: string
  attempts: AttemptFailure[]
}

export interface FetchBinaryOpts {
  sources?: DataSource[]
  fetchImpl?: typeof fetch
}

/** 소스 순서대로 단순 GET 시도. 모두 실패하면 DataLoadError(시도별 원인 포함). */
export async function fetchBinaryWithFallback(path: string, opts: FetchBinaryOpts = {}): Promise<FetchBinaryResult> {
  const sources = opts.sources ?? DATA_SOURCES
  const f = opts.fetchImpl ?? fetch
  const attempts: AttemptFailure[] = []
  for (const src of sources) {
    const url = dataUrl(src, path)
    try {
      const res = await f(url)
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? 'n/a'}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      return { bytes: buf, source: src, url, attempts }
    } catch (e) {
      attempts.push({ source: src.id, url, error: e instanceof Error ? e.message : String(e) })
    }
  }
  throw new DataLoadError(path, attempts)
}

export interface FetchJsonResult<T> {
  data: T
  source: DataSource
  url: string
  attempts: AttemptFailure[]
}

export async function fetchJsonWithFallback<T>(path: string, opts: FetchBinaryOpts = {}): Promise<FetchJsonResult<T>> {
  const r = await fetchBinaryWithFallback(path, opts)
  const text = new TextDecoder('utf-8').decode(r.bytes)
  try {
    return { data: JSON.parse(text) as T, source: r.source, url: r.url, attempts: r.attempts }
  } catch (e) {
    throw new DataLoadError(path, [...r.attempts, { source: r.source.id, url: r.url, error: `JSON parse: ${String(e)}` }])
  }
}
