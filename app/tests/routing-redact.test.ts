import { describe, expect, it } from 'vitest'
import { REDACTED, redactSecrets } from '../src/core/routing/redact.ts'
import { collectDiagErrors, createPluginDiag, diagReportText, errorText, type DiagSnapshot } from '../src/diag.ts'

describe('시크릿 마스킹 필터 — REDACTED (v0.4.0)', () => {
  it('알려진 키 문자열을 전부 REDACTED 로 지운다(긴 키부터)', () => {
    const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload.sig123456'
    const out = redactSecrets(`요청 실패: key=${key} (다시 ${key})`, [key, 'short'])
    expect(out).not.toContain(key)
    expect(out).not.toContain('secretpayload')
    expect(out).toContain(REDACTED)
  })

  it('Authorization / appKey / x-api-key 헤더 꼴 — 값만 REDACTED', () => {
    // (감사 규칙에 걸리지 않게 Bearer 다음 토큰은 짧게 둔다)
    const s = 'Authorization: Bearer abc.def appKey: tm-1234 x-api-key=sk-987654321'
    const out = redactSecrets(s)
    expect(out).not.toContain('abc.def')
    expect(out).not.toContain('tm-1234')
    expect(out).not.toContain('sk-987654321')
    expect(out).toContain('Authorization: ' + REDACTED)
    expect(out).toContain('appKey: ' + REDACTED)
    expect(out).toContain('x-api-key=' + REDACTED)
  })

  it('Authorization 헤더 raw 키(접두어 없음)도 지운다', () => {
    const out = redactSecrets('headers {"Authorization":"eyJabc.def-ghi"}')
    expect(out).not.toContain('eyJabc')
    expect(out).toContain(REDACTED)
  })

  it('쿼리 파라미터 key= · access_token= · apiKey= · api_key= · appKey=', () => {
    const out = redactSecrets('https://x.test/a?key=AAA111&access_token=BBB222&apiKey=CCC333&api_key=DDD444&appKey=EEE555&ok=1')
    for (const secret of ['AAA111', 'BBB222', 'CCC333', 'DDD444', 'EEE555']) expect(out).not.toContain(secret)
    expect(out).toContain('key=' + REDACTED)
    expect(out).toContain('access_token=' + REDACTED)
    expect(out).toContain('apiKey=' + REDACTED)
    expect(out).toContain('ok=1')
  })

  it('JWT 꼴(eyJ...) 토큰을 라벨 없이도 가린다', () => {
    const jwt = 'eyJvcmciOiJIZWlHSVQifQ.eyJ1c2VyIjoiYWJjIn0.c2lnbmF0dXJlLTEyMzQ1Ng'
    const out = redactSecrets(`failed with ${jwt} on api.heigit.org`)
    expect(out).not.toContain(jwt.slice(0, 20))
    expect(out).toContain(REDACTED)
  })

  it('일반 문장은 그대로 — 빈 문자열·키 없는 오류 메시지', () => {
    expect(redactSecrets('')).toBe('')
    expect(redactSecrets('네트워크 연결 실패 (timeout 6000ms)')).toBe('네트워크 연결 실패 (timeout 6000ms)')
  })

  it('errorText — Error·문자열·객체의 키를 마스킹한다', () => {
    expect(errorText(new Error('GET https://api.heigit.org/x?key=SECRET123 failed'))).not.toContain('SECRET123')
    expect(errorText(new Error('GET https://api.heigit.org/x?key=SECRET123 failed'))).toContain(REDACTED)
    expect(errorText('appKey: TMAPSECRET')).not.toContain('TMAPSECRET')
    expect(errorText({ headers: { Authorization: 'RAWKEY999' } })).not.toContain('RAWKEY999')
  })

  it('진단 수집·보고문도 오류 원문의 키를 마스킹한다', () => {
    const snap: DiagSnapshot = {
      version: '0.4.0',
      bridge: { status: 'ok', attempts: 1, elapsedMs: 10, error: null },
      plugin: {
        ...createPluginDiag(),
        errors: ['route: Authorization: secret-key-0001'],
        dataError: 'fetch https://api.heigit.org/x?apiKey=SECRET777 실패',
        locationError: 'appKey=TMAP-8888 거부',
      },
      bootErrors: ['boot: access_token=BOOT999'],
      startedAt: 1,
      updatedAt: 2,
    }
    const errs = collectDiagErrors(snap).join('\n')
    const report = diagReportText(snap)
    for (const secret of ['secret-key-0001', 'SECRET777', 'TMAP-8888', 'BOOT999']) {
      expect(errs).not.toContain(secret)
      expect(report).not.toContain(secret)
    }
    expect(errs).toContain(REDACTED)
    expect(report).toContain(REDACTED)
  })
})

describe('v0.6.0 — redactSecrets 회귀 보강(타임아웃·JSON 파싱 오류·예외 스택·JSON 덤프)', () => {
  it('타임아웃 오류 메시지의 URL 쿼리 키(api_key=·key=)를 지운다', () => {
    const timeout = 'TimeoutError: The operation was aborted due to timeout after 6000ms: GET https://api.heigit.org/v2/directions/foot-walking?api_key=SECRET123&start=1'
    const out = redactSecrets(timeout)
    expect(out).not.toContain('SECRET123')
    expect(out).toContain('api_key=' + REDACTED)
    expect(out).toContain('TimeoutError')
    expect(out).toContain('6000ms')
  })

  it('JSON 파싱 오류 메시지 안의 응답 조각(JSON 덤프)의 key · appKey · token 값을 지운다', () => {
    const parseErr = 'SyntaxError: Unexpected token < in JSON at position 0: {"key":"SECRET123","appKey":"TMAP456","token":"tok-789"}'
    const out = redactSecrets(parseErr)
    for (const s of ['SECRET123', 'TMAP456', 'tok-789']) expect(out).not.toContain(s)
    expect(out).toContain('"key":"' + REDACTED + '"')
    expect(out).toContain('"appKey":"' + REDACTED + '"')
    expect(out).toContain('"token":"' + REDACTED + '"')
    expect(out).toContain('Unexpected token <')
  })

  it('이스케이프된 JSON(\\"Authorization\\":\\"...\\")도 헤더·키로 가린다', () => {
    const escaped = '{\\"Authorization\\":\\"Bearer tok12345\\",\\"apiKey\\":\\"SECRET123\\"}'
    const out = redactSecrets(escaped)
    expect(out).not.toContain('tok12345')
    expect(out).not.toContain('SECRET123')
    expect(out).toContain(REDACTED)
  })

  it('예외 스택 문자열에 섞인 Authorization · appKey 헤더를 지운다', () => {
    const err = new Error('request failed')
    err.stack = 'Error: request failed\n    at fetchRoute (/app/routing.ts:10:5)\n    headers: { Authorization: Bearer tok12345, appKey: TMAP4567 }'
    const out = redactSecrets(String(err.stack))
    expect(out).not.toContain('tok12345')
    expect(out).not.toContain('TMAP4567')
    expect(out).toContain('Authorization: ' + REDACTED)
    expect(out).toContain('appKey: ' + REDACTED)
    expect(out).toContain('at fetchRoute')
  })

  it('라벨 없이 나오는 Bearer 토큰 · JWT 를 가린다', () => {
    const out = redactSecrets('upstream said: bearer tok12345 then eyJvcmciOiJIZWlHSVQifQ.eyJ1c2VyIjoiYWJjIn0.c2lnLTEyMw')
    expect(out).not.toContain('tok12345')
    expect(out).not.toContain('eyJvcmci')
    expect(out).toContain('bearer ' + REDACTED)
  })

  it('키 없는 일반 문장·단어는 건드리지 않는다(keyboard · monkey · TimeoutError)', () => {
    const plain = 'TimeoutError: keyboard monkey timeout after 6000ms — Unexpected token < in JSON'
    expect(redactSecrets(plain)).toBe(plain)
  })

  it('errorText — 타임아웃·JSON 파싱 오류 Error 객체의 키를 마스킹한다', () => {
    const e1 = errorText(new Error('timeout: https://api.heigit.org/x?api_key=SECRET123 timed out'))
    expect(e1).not.toContain('SECRET123')
    expect(e1).toContain(REDACTED)
    const e2 = errorText('SyntaxError: Unexpected token < in JSON: {"key":"SECRET123"}')
    expect(e2).not.toContain('SECRET123')
    expect(e2).toContain(REDACTED)
  })
})
