import { describe, expect, it } from 'vitest'
import {
  buildDiagSteps,
  collectDiagErrors,
  createPluginDiag,
  diagReportText,
  diagStatusLabel,
  osEventLabel,
  overallStatus,
  viewLabel,
  type DiagSnapshot,
  type PluginDiag,
} from '../src/diag.ts'
import { APP_VERSION, HEADING_REDRAW_DEG, MOVE_REDRAW_DISTANCE_M } from '../src/config.ts'

function snapshot(over: Partial<DiagSnapshot> = {}, pluginOver: Partial<PluginDiag> | null = {}): DiagSnapshot {
  const plugin: PluginDiag | null = pluginOver === null ? null : { ...createPluginDiag(), ...pluginOver }
  return {
    version: '0.2.1',
    bridge: { status: 'pending', attempts: 0, elapsedMs: 0, error: null },
    plugin,
    bootErrors: [],
    startedAt: 1000,
    updatedAt: 4000,
    ...over,
  }
}

describe('폰 진단 상태 — 단계 목록(폰 화면용)', () => {
  it('브리지 대기 중에는 6단계가 모두 대기 상태다', () => {
    const steps = buildDiagSteps(snapshot({ bridge: { status: 'pending', attempts: 2, elapsedMs: 3200, error: null } }, null))
    expect(steps.map((s) => s.key)).toEqual(['bridge', 'startup', 'location', 'data', 'glasses', 'events'])
    expect(steps.every((s) => s.status === 'pending')).toBe(true)
    expect(steps[0].text).toContain('시도 2회')
    expect(steps[0].text).toContain('3.2초')
    expect(overallStatus(steps)).toBe('pending')
  })

  it('브리지 연결 실패는 오류 문자열을 그대로 보여 준다', () => {
    const steps = buildDiagSteps(snapshot({ bridge: { status: 'fail', attempts: 4, elapsedMs: 12100, error: 'bridge not ready' } }, null))
    expect(steps[0].status).toBe('fail')
    expect(steps[0].text).toContain('연결 실패')
    expect(steps[0].text).toContain('bridge not ready')
    expect(overallStatus(steps)).toBe('fail')
  })

  it('정상 흐름: 브리지·시작 화면·위치·데이터·안경 화면·이벤트가 모두 정상', () => {
    const s = snapshot(
      { bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null } },
      {
        startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 1,
        location: 'ok', locationAccuracyM: 12.4, locationUpdates: 3, locationUpdatesActive: true,
        data: 'ok', dataFacilities: 6, dataDetail: '시설 6곳 · 반경 1.5km · 지역 kr · 레이어 odbl · 소스 github-pages',
        eventsReceived: 2, lastEvent: '목록 · 탭', view: 'list', glassesSummary: '6줄', renderCount: 2,
      },
    )
    const steps = buildDiagSteps(s)
    expect(steps.map((x) => x.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok'])
    expect(steps[0].text).toBe('연결됨 · 시도 1회 · 0.1초')
    expect(steps[1].text).toContain('결과 0')
    expect(steps[1].text).toContain('컨테이너 1개')
    expect(steps[2].text).toContain('±12m')
    expect(steps[2].text).toContain('갱신 3회')
    expect(steps[3].text).toContain('시설 6곳')
    expect(steps[4].text).toContain('목록 화면')
    expect(steps[4].text).toContain('6줄')
    expect(steps[5].text).toBe('2회 수신 · 마지막: 목록 · 탭')
    expect(overallStatus(steps)).toBe('ok')
  })

  it('시작 화면 생성 실패: 결과 코드와 오류 원문, 안경 화면 단계 실패', () => {
    const err = 'createStartUpPageContainer 실패 — invalid(1) — 컨테이너 구성이 잘못됨'
    const s = snapshot({ bridge: { status: 'ok', attempts: 1, elapsedMs: 100, error: null } }, {
      startup: 'fail', startupResultCode: 1, startupAttempts: 3, startupContainerTotalNum: 1, startupError: err,
    })
    const steps = buildDiagSteps(s)
    expect(steps[1].status).toBe('fail')
    expect(steps[1].text).toContain('시도 3회')
    expect(steps[1].text).toContain('결과 코드 1')
    expect(steps[1].text).toContain(err)
    expect(steps[4].status).toBe('fail')
    expect(collectDiagErrors(s)).toContain(`startup: ${err}`)
    expect(overallStatus(steps)).toBe('fail')
  })

  it('위치 응답 없음 · 자동 갱신 실패 · 데이터 일부 오류는 주의(warn)로 표시', () => {
    const unavail = buildDiagSteps(snapshot({}, { startup: 'ok', location: 'unavailable' }))
    expect(unavail[2].status).toBe('warn')
    expect(unavail[2].text).toContain('응답 없음')
    expect(unavail[2].text).toContain('위치 권한')

    const updatesOff = buildDiagSteps(snapshot({}, { startup: 'ok', location: 'ok', locationAccuracyM: 8, locationUpdates: 1, locationUpdatesActive: false }))
    expect(updatesOff[2].status).toBe('warn')
    expect(updatesOff[2].text).toContain('자동 위치 갱신 시작 안 됨')

    const partial = buildDiagSteps(snapshot({}, { startup: 'ok', data: 'ok', dataFacilities: 3, dataDetail: '시설 3곳', dataError: 'public-seoul: timeout' }))
    expect(partial[3].status).toBe('warn')
    expect(partial[3].text).toContain('일부 오류: public-seoul: timeout')
    expect(overallStatus(partial)).toBe('warn')
  })

  it('데이터 실패·건너뜀·없음 문구', () => {
    const fail = buildDiagSteps(snapshot({}, { startup: 'ok', data: 'error', dataError: 'network down' }))
    expect(fail[3].status).toBe('fail')
    expect(fail[3].text).toBe('실패 — network down')

    const skip = buildDiagSteps(snapshot({}, { startup: 'ok', data: 'skipped', dataDetail: '위치 없음 — 검색하지 않음' }))
    expect(skip[3].status).toBe('skip')
    expect(skip[3].text).toBe('위치 없음 — 검색하지 않음')

    const empty = buildDiagSteps(snapshot({}, { startup: 'ok', data: 'empty', dataDetail: '시설 0곳 · 반경 1.5km' }))
    expect(empty[3].status).toBe('warn')
    expect(empty[3].text).toContain('시설 0곳')
  })

  it('오류 수집은 중복을 빼고 원문 그대로 — 복사용 보고문에 모든 단계와 오류가 들어간다', () => {
    const s = snapshot(
      { bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null }, bootErrors: ['boot: something broke'] },
      {
        startup: 'ok', location: 'ok', locationAccuracyM: 20, locationUpdates: 1,
        data: 'ok', dataFacilities: 1, dataDetail: '시설 1곳', dataError: 'public-seoul: timeout',
        errors: ['handleEvent: boom', 'updateImageRawData: sendFailed', 'handleEvent: boom'],
      },
    )
    const errs = collectDiagErrors(s)
    expect(errs).toEqual(['boot: something broke', 'data: public-seoul: timeout', 'handleEvent: boom', 'updateImageRawData: sendFailed'])
    const report = diagReportText(s)
    expect(report).toContain('공공 화장실 내비 v0.2.1 진단')
    expect(report).toContain('[정상] Even Hub 브리지: 연결됨 · 시도 1회 · 0.1초')
    expect(report).toContain('[주의] 데이터:')
    expect(report).toContain('--- 오류 ---')
    expect(report).toContain('handleEvent: boom')
    expect(report).toContain('boot: something broke')
    expect(report).toContain('시작 후 3.0초')
  })

  it('보조 라벨: 상태·화면·OS 이벤트 이름', () => {
    expect(diagStatusLabel('ok')).toBe('정상')
    expect(diagStatusLabel('fail')).toBe('실패')
    expect(diagStatusLabel('pending')).toBe('대기')
    expect(diagStatusLabel('warn')).toBe('주의')
    expect(diagStatusLabel('skip')).toBe('건너뜀')
    expect(viewLabel('move')).toBe('이동 화면')
    expect(viewLabel('message')).toBe('안내 메시지')
    expect(osEventLabel(0)).toBe('탭')
    expect(osEventLabel(3)).toBe('더블탭')
    expect(osEventLabel(9)).toBe('길게 누르기')
    expect(osEventLabel(undefined)).toBe('이벤트 ?')
  })
})

describe('v0.4.0 설정 값 · v0.4.2 버전', () => {
  it('버전·이동 화면 재그리기 기준(8m · 15°)', () => {
    expect(APP_VERSION).toBe('0.6.0')
    expect(MOVE_REDRAW_DISTANCE_M).toBe(8)
    expect(HEADING_REDRAW_DEG).toBe(15)
  })
})

describe('v0.5.4 UX-10 — 폰 진단 화면 다국어(ko/en/ja)', () => {
  it('영어·일본어 단계 라벨과 문구가 번역되고, 기본(언어 생략)은 기존 한국어 그대로', () => {
    const snap = snapshot({ bridge: { status: 'ok', attempts: 1, elapsedMs: 120, error: null }, startedAt: 1000, updatedAt: 4000 }, {
      startup: 'ok', startupResultCode: 0, startupAttempts: 1, startupContainerTotalNum: 5,
      location: 'ok', locationAccuracyM: 12, locationUpdates: 2, locationUpdatesActive: true,
      data: 'ok', dataFacilities: 3, dataDetail: '시설 3곳 · 반경 1.5km · 지역 kr', view: 'list', glassesSummary: '3줄', renderCount: 2, eventsReceived: 1, lastEvent: '목록 · 탭',
    })
    const ko = buildDiagSteps(snap)
    const en = buildDiagSteps(snap, 'en')
    const ja = buildDiagSteps(snap, 'ja')
    expect(ko[0].label).toBe('Even Hub 브리지')
    expect(en[0].label).toBe('Even Hub bridge')
    expect(en[0].text).toBe('Connected · attempt 1 · 0.1s')
    expect(en[1].text).toBe('Created · result 0 · 5 containers · attempt 1')
    expect(en[2].text).toContain('accuracy ±12m')
    expect(en[4].text).toBe('List screen — 3줄 · 2 screen sends')
    expect(ja[0].label).toBe('Even Hub ブリッジ')
    expect(ja[0].text).toContain('接続済み')
    expect(ja[2].text).toContain('精度 ±12m')
    expect(ja[4].text).toContain('一覧画面')
    for (const steps of [ko, en, ja]) {
      expect(steps.map((s) => s.key)).toEqual(['bridge', 'startup', 'location', 'data', 'glasses', 'events'])
    }
    // 보조 라벨
    expect(diagStatusLabel('ok', 'en')).toBe('OK')
    expect(diagStatusLabel('fail', 'ja')).toBe('失敗')
    expect(diagStatusLabel('pending', 'en')).toBe('Pending')
    expect(viewLabel('move', 'en')).toBe('Move screen')
    expect(viewLabel('message', 'ja')).toBe('案内メッセージ')
    expect(osEventLabel(3, 'en')).toBe('double-tap')
    expect(osEventLabel(9, 'ja')).toBe('長押し')
    // 복사용 리포트 — 언어별 제목·헤더
    const enReport = diagReportText(snap, 'en')
    expect(enReport).toContain('Toilet Nav v0.2.1 diagnostics')
    expect(enReport).toContain('[OK] Even Hub bridge: Connected')
    expect(enReport).toContain('3.0s since start')
    expect(diagReportText(snap, 'ja')).toContain('公衆トイレナビ v0.2.1 診断')
    // 기본은 한국어
    expect(diagReportText(snap)).toContain('공공 화장실 내비 v0.2.1 진단')
    expect(diagReportText(snap)).toContain('[정상] Even Hub 브리지: 연결됨 · 시도 1회 · 0.1초')
  })

  it('실패·대기 상태 문구도 언어별로 나온다', () => {
    const snap = snapshot({ bridge: { status: 'fail', attempts: 3, elapsedMs: 3000, error: 'no bridge' }, startedAt: 1000, updatedAt: 4000 }, { startup: 'fail', startupResultCode: 1, startupAttempts: 3, startupError: 'invalid(1)', location: 'pending', data: 'pending', eventsReceived: 0 })
    const en = buildDiagSteps(snap, 'en')
    expect(en[0].text).toContain('Connection failed · attempt 3 · 3.0s — no bridge')
    expect(en[1].text).toContain('Create failed · attempt 3 · result code 1 — invalid(1)')
    expect(en[2].text).toBe('Requesting location…')
    expect(en[3].text).toBe('Requesting nearby toilet data…')
    expect(en[5].text).toBe('None yet (waiting for a glasses tap · double-tap)')
    const ja = buildDiagSteps(snap, 'ja')
    expect(ja[0].text).toContain('接続失敗')
    expect(ja[1].text).toContain('作成失敗')
    expect(ja[2].text).toBe('位置を要求中…')
  })
})
