/**
 * 데이터 원천 접근 — GitHub Pages 우선 → jsDelivr 폴백.
 * 단순 GET, 커스텀 헤더 없음(Pages 캐시 10분·preflight 회피).
 *
 * 네트워크 규칙(감사 P1-6):
 *  - 호스트별 타임아웃 4초, 전체(모든 폴백 포함) 15초
 *  - AbortController 로 취소 가능(외부 signal + 타임아웃)
 */
import type { DataSource } from '../config.ts'
import { DATA_SOURCES, HOST_TIMEOUT_MS, TOTAL_TIMEOUT_MS } from '../config.ts'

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
  hostTimeoutMs?: number
  totalTimeoutMs?: number
  /** 외부 취소 신호(위치 갱신·화면 전환 시 이전 요청 무효화) */
  signal?: AbortSignal
}

function errName(e: unknown): string {
  return e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : ''
}

/** 소스 순서대로 단순 GET 시도(호스트 타임아웃·전체 마감 포함). 모두 실패하면 DataLoadError. */
export async function fetchBinaryWithFallback(path: string, opts: FetchBinaryOpts = {}): Promise<FetchBinaryResult> {
  const sources = opts.sources ?? DATA_SOURCES
  const f = opts.fetchImpl ?? fetch
  const hostMs = opts.hostTimeoutMs ?? HOST_TIMEOUT_MS
  const totalMs = opts.totalTimeoutMs ?? TOTAL_TIMEOUT_MS
  const deadline = Date.now() + totalMs
  const attempts: AttemptFailure[] = []
  for (const src of sources) {
    const url = dataUrl(src, path)
    if (opts.signal?.aborted) {
      attempts.push({ source: src.id, url, error: 'aborted' })
      break
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      attempts.push({ source: src.id, url, error: 'total timeout' })
      continue
    }
    const timeout = Math.max(1, Math.min(hostMs, remaining))
    const ctrl = new AbortController()
    const onOuterAbort = () => ctrl.abort()
    opts.signal?.addEventListener('abort', onOuterAbort)
    const timer = setTimeout(() => ctrl.abort(), timeout)
    try {
      const res = await f(url, { signal: ctrl.signal })
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? 'n/a'}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      return { bytes: buf, source: src, url, attempts }
    } catch (e) {
      const timedOut = errName(e) === 'AbortError' || ctrl.signal.aborted
      attempts.push({
        source: src.id,
        url,
        error: timedOut ? `timeout ${timeout}ms` : e instanceof Error ? e.message : String(e),
      })
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onOuterAbort)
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
