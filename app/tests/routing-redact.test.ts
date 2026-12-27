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
