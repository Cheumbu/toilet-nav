/**
 * v0.5.4 UX-10 — 폰 진단 화면(diag.ts · phone-diag.ts · plugin 진단 문자열) 다국어(ko/en/ja).
 *
 * - 폰 WebView DOM 글자라 G2 글리프 제약과 무관하다(i18n 사전과 분리 — G2 번들 글리프 검사 대상 아님).
 * - 기본 언어는 'ko' (지정하지 않으면 기존 한국어 문구 그대로 — 단위 테스트·호환 유지).
 */
import { resolveLanguage, type Lang } from './i18n/index.ts'

export type DiagStatus = 'pending' | 'ok' | 'warn' | 'fail' | 'skip'

export interface DiagText {
  appTitle: string
  // ── 6단계 라벨
  bridgeLabel: string
  startupLabel: string
  locationLabel: string
  dataLabel: string
  glassesLabel: string
  eventsLabel: string
  // ── 브리지
  bridgeOk(attempts: number, secs: string): string
  bridgeFail(attempts: number, secs: string, err: string | null): string
  bridgePending(attempts: number, secs: string): string
  bridgeDefaultError: string
  // ── 시작 화면
  startupOk(containers: string, attempts: number): string
  startupFail(attempts: number, code: string, err: string | null): string
  startupPending(attempts: number): string
  startupStarting: string
  // ── 위치
  locationOk(acc: string, updates: number, updatesOff: boolean): string
  locationAccKnown(m: number): string
  locationAccUnknown: string
  locationUpdatesOffNote: string
  locationUnavailable(err: string | null): string
  locationPending: string
  /** v0.7.1 F-04 — 스트림 상태·최근 1분 BLE 수신 횟수·재구독 횟수 진단 문구 */
  locationStream(phase: string, bleFixesLastMin: number, resubscribes: number, backoffSec: number): string
  // ── 데이터
  dataOk(detail: string, err: string | null): string
  dataEmpty(detail: string): string
  dataError(err: string | null): string
  dataSkipped(detail: string): string
  dataPending(detail: string): string
  dataFacilities(n: number): string
  dataRadius(km: string): string
  dataRegion(text: string): string
  dataLayers(text: string): string
  dataSources(text: string): string
  dataRequesting(km: string): string
  dataNoLocation: string
  // ── 안경 화면
  glassesStartupFail: string
  glassesOk(view: string, summary: string, renderCount: number): string
  /** v1.4.2(diagCountersV1) — 실제 전송+보류 합산 renderCount 를 `화면 적용 집계`로 정정한 문구 */
  glassesOkApplied(view: string, summary: string, n: number): string
  /** v1.4.2(diagCountersV1) — 하단 상세(화면 적용·복구) 라벨·문구 5개 국어 */
  runtimeLabel: string
  recoveryPhaseLabel(state: string): string
  confidenceLabel(c: string): string
  failureKindLabel(k: string | null): string
  renderReasonLabel(r: string | null): string
  rhApplyLine(startup: number, attempt: number, ok: number, wrong: number, exc: number, invalid: number, timeout: number): string
  rhTextLine(attempt: number, ok: number, wrong: number, exc: number): string
  rhOtherLine(fastDeferred: number, suppressed: number, staleIn: number, staleOut: number): string
  rhRecoveryLine(retry: number, consecutive: number, state: string, confidence: string): string
  rhLastFailLine(from: string, to: string, failure: string, reason: string): string
  // ── 이벤트
  eventsPending: string
  eventsOk(count: number, last: string): string
  lastUnknown: string
  // ── 대기(플러그인 없음)
  waitingBridge: string
  waiting: string
  // ── 라벨
  statusLabel(st: DiagStatus): string
  viewLabel(view: string): string
  osEventLabel(type: number | null | undefined): string
  reportTitle(version: string): string
  reportUpdated(iso: string, secs: string): string
  reportErrorsHeader: string
  secs(ms: number): string
  // ── 폰 DOM (phone-diag.ts)
  lead: string
  retryBtn: string
  copyBtn: string
  copiedBtn: string
  copyFailedBtn: string
  errorsTitle: string
  overallPrefix: string
  footer(updated: string, elapsed: string): string
  // ── 이벤트 출처(handleEvent 진단)
  sourceMenu: string
  sourceList: string
  sourceText: string
  sourceSys: string
  sourceOther: string
  menuItemPicked: string
  // ── v0.6.1 폰 화면 언어 선택 바 + 피드백 링크
  langLabel: string
  langAuto: string
  /** v0.6.3 — 저장·다운로드 진행 중 언어 변경을 잠시 보류하는 안내 */
  langBusyNote: string
  feedbackTitle: string
  feedbackForm: string
  feedbackIssues: string
  feedbackNote: string
  // ── v0.6.2 접이식 상태 요약 + 피드백 · 정보 링크
  statusSummaryOk: string
  statusSummaryWarn: string
  statusSummaryFail: string
  statusSummaryPending: string
  statusDetails: string
  privacyLink: string
  attributionLink: string
  /** v0.7.1 F-14 — 안경에서 키 설정 안내가 필요할 때 폰 화면 상단 배너 */
  keyHelpBanner: string
  keyHelpOpen: string
}

function secsText(ms: number, unit: string): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}${unit}`
}

const KO: DiagText = {
  appTitle: '공공 화장실 내비',
  bridgeLabel: 'Even Hub 브리지',
  startupLabel: '안경 시작 화면',
  locationLabel: '위치',
  dataLabel: '데이터',
  glassesLabel: '안경 화면',
  eventsLabel: '안경 이벤트',
  bridgeOk: (a, s) => `연결됨 · 시도 ${a}회 · ${s}`,
  bridgeFail: (a, s, err) => `연결 실패 · 시도 ${a}회 · ${s} — ${err ?? 'Even Hub 브리지가 응답하지 않았습니다'}`,
  bridgePending: (a, s) => `연결 확인 중… (시도 ${a}회 · ${s} 경과)`,
  bridgeDefaultError: 'Even Hub 브리지가 응답하지 않았습니다',
  startupOk: (c, a) => `생성 성공 · 결과 0 · 컨테이너 ${c}개 · 시도 ${a}회`,
  startupFail: (a, code, err) => `생성 실패 · 시도 ${a}회 · 결과 코드 ${code} — ${err ?? `createStartUpPageContainer 실패 — 결과 코드 ${code}`}`,
  startupPending: (a) => `createStartUpPageContainer 호출 중… (시도 ${a}회)`,
  startupStarting: '시작 화면을 만드는 중…',
  locationOk: (acc, n, off) => `확인됨 · ${acc} · 갱신 ${n}회${off ? ' · 자동 위치 갱신 시작 안 됨' : ''}`,
  locationAccKnown: (m) => `정확도 ±${m}m`,
  locationAccUnknown: '정확도 정보 없음',
  locationUpdatesOffNote: '자동 위치 갱신 시작 안 됨',
  locationUnavailable: (err) =>
    err
      ? `응답 없음 — ${err}`
      : '응답 없음 (위치 권한이 거부됐거나 시간 초과) · 폰 설정에서 위치 권한을 켜 주세요 · 안경에 "위치를 찾을 수 없음"이 뜨고, 안경을 탭하면 다시 시도합니다',
  locationPending: '위치를 요청하는 중…',
  locationStream: (phase, ble, resub, backoffSec) => {
    const p = phase === 'push_live' ? 'LIVE' : phase === 'push_degraded' ? 'POLL' : phase === 'push_dead' ? 'DEAD' : '대기'
    return `스트림 ${p}${phase === 'push_dead' && backoffSec > 0 ? ` (백오프 ${backoffSec}초)` : ''} · 최근 1분 BLE ${ble}회 · 재구독 ${resub}회`
  },
  dataOk: (detail, err) => `받음 · ${detail}${err ? ` · 일부 오류: ${err}` : ''}`,
  dataEmpty: (detail) => `받았지만 표시할 시설 없음 · ${detail}`,
  dataError: (err) => `실패 — ${err ?? '원인 문자열 없음'}`,
  dataSkipped: (detail) => detail || '검색을 건너뜀',
  dataPending: (detail) => detail || '주변 화장실 데이터를 요청하는 중…',
  dataFacilities: (n) => `시설 ${n}곳`,
  dataRadius: (km) => `반경 ${km}km`,
  dataRegion: (text) => `지역 ${text}`,
  dataLayers: (text) => `레이어 ${text}`,
  dataSources: (text) => `소스 ${text}`,
  dataRequesting: (km) => `주변 ${km}km 데이터를 요청하는 중…`,
  dataNoLocation: '위치가 없어 데이터를 요청하지 않았습니다',
  glassesStartupFail: '시작 화면 생성에 실패해 안경에 그리지 못했습니다',
  glassesOk: (view, summary, n) => `${view}${summary} · 화면 전송 ${n}회`,
  glassesOkApplied: (view, summary, n) => `${view}${summary} · 화면 적용 집계 ${n}회`,
  runtimeLabel: '화면 적용·복구',
  recoveryPhaseLabel: (st) => (st === 'idle' ? '정상' : st === 'backoff' ? '재시도 중' : st === 'applying' ? '화면 복구 중' : st === 'suspended' ? '자동 복구 중단' : st),
  confidenceLabel: (c) => (c === 'confirmed' ? '확인됨' : c === 'uncertain' ? '불확실' : c === 'unavailable' ? '없음' : c),
  failureKindLabel: (k) =>
    k === 'false' ? 'false 반환' : k === 'exception' ? '예외' : k === 'invalid' ? '비정상 반환' : k === 'timeout' ? '무응답 감지' : k === 'textFalse' ? '텍스트 false' : k === 'textException' ? '텍스트 예외' : k === 'textInvalid' ? '텍스트 비정상 반환' : '없음',
  renderReasonLabel: (r) =>
    r === 'location' ? '위치' : r === 'stale' ? '위치 끊김' : r === 'loading' ? '로딩' : r === 'user' ? '사용자' : r === 'resume' ? '복귀' : r === 'retry' ? '재시도' : r === 'imageBadge' ? '이미지 배지' : '-',
  rhApplyLine: (startup, attempt, ok, wrong, exc, invalid, timeout) =>
    `시작 화면 성공 ${startup}회 · rebuild 시도 ${attempt} / 성공 ${ok} / false ${wrong} / 예외 ${exc} / 비정상 반환 ${invalid} / 무응답 ${timeout}`,
  rhTextLine: (attempt, ok, wrong, exc) => `텍스트 갱신 시도 ${attempt} / 성공 ${ok} / false ${wrong} / 예외 ${exc}`,
  rhOtherLine: (fastDeferred, suppressed, staleIn, staleOut) =>
    `Fast 보류 ${fastDeferred}회 · 목록 갱신 억제 ${suppressed}회 · stale 진입 ${staleIn} / 해제 ${staleOut}`,
  rhRecoveryLine: (retry, consecutive, state, confidence) =>
    `복구 재시도 ${retry}회 · 연속 실패 ${consecutive}회 · 복구 상태 ${state} · 표시 신뢰도 ${confidence}`,
  rhLastFailLine: (from, to, failure, reason) => `마지막 실패: ${from}→${to} / ${failure} · 사유 ${reason}`,
  eventsPending: '아직 없음 (안경 탭 · 더블탭을 기다리는 중)',
  eventsOk: (n, last) => `${n}회 수신 · 마지막: ${last}`,
  lastUnknown: '알 수 없음',
  waitingBridge: '브리지 연결을 기다리는 중…',
  waiting: '대기 중…',
  statusLabel: (st) => (st === 'ok' ? '정상' : st === 'warn' ? '주의' : st === 'fail' ? '실패' : st === 'skip' ? '건너뜀' : '대기'),
  viewLabel: (view) =>
    view === 'loading' ? '로딩 화면' : view === 'list' ? '목록 화면' : view === 'detail' ? '상세 화면' : view === 'move' ? '이동 화면' : view === 'message' ? '안내 메시지' : view || '화면 없음',
  osEventLabel: (type) => {
    switch (type) {
      case 0: return '탭'
      case 1: return '위로 스크롤'
      case 2: return '아래로 스크롤'
      case 3: return '더블탭'
      case 4: return '포그라운드 진입'
      case 5: return '포그라운드 이탈'
      case 6: return '비정상 종료'
      case 7: return '시스템 종료'
      case 8: return 'IMU 보고'
      case 9: return '길게 누르기'
      case 10: return '길게 누르기 해제'
      default: return `이벤트 ${type == null ? '?' : type}`
    }
  },
  reportTitle: (v) => `공공 화장실 내비 v${v} 진단`,
  reportUpdated: (iso, s) => `갱신 ${iso} · 시작 후 ${s}`,
  reportErrorsHeader: '--- 오류 ---',
  secs: (ms) => secsText(ms, '초'),
  lead: '안경(G2)에 화면이 뜨는 게 정상 동작입니다. 이 화면은 폰에서 진행 단계와 오류를 보여 주는 진단 화면이에요.',
  retryBtn: '다시 시도',
  copyBtn: '진단 복사',
  copiedBtn: '복사됨 ✓',
  copyFailedBtn: '복사 실패',
  errorsTitle: '오류 (원문 그대로)',
  overallPrefix: '전체 상태: ',
  footer: (updated, elapsed) => `갱신 ${updated} · 시작 후 ${elapsed}초`,
  sourceMenu: '메뉴',
  sourceList: '목록',
  sourceText: '텍스트',
  sourceSys: '시스템',
  sourceOther: '기타',
  menuItemPicked: '항목 선택',
  langLabel: '언어',
  langAuto: '자동 (시스템 언어)',
  langBusyNote: '저장이 진행 중이에요 — 끝나면 언어를 바꿀 수 있어요.',
  feedbackTitle: '피드백 · 정보',
  feedbackForm: '피드백 보내기',
  feedbackIssues: 'GitHub Issues',
  feedbackNote: '로그인 없이 보내기 · 개인정보는 적지 마세요',
  statusSummaryOk: '안경 연결 정상',
  statusSummaryWarn: '일부 항목 확인 필요',
  statusSummaryFail: '연결에 문제가 있어요',
  statusSummaryPending: '확인 중…',
  statusDetails: '상세 보기',
  privacyLink: '개인정보처리방침',
  attributionLink: '출처 · 라이선스',
  keyHelpBanner: '안경에서 도보 경로를 쓰려면 아래 [도보 경로]에서 키를 설정해 주세요.',
  keyHelpOpen: '도보 경로 설정으로 이동',
}

const EN: DiagText = {
  appTitle: 'Public Toilet Navigator',
  bridgeLabel: 'Even Hub bridge',
  startupLabel: 'Glasses start screen',
  locationLabel: 'Location',
  dataLabel: 'Data',
  glassesLabel: 'Glasses screen',
  eventsLabel: 'Glasses events',
  bridgeOk: (a, s) => `Connected · attempt ${a} · ${s}`,
  bridgeFail: (a, s, err) => `Connection failed · attempt ${a} · ${s} — ${err ?? 'Even Hub bridge did not respond'}`,
  bridgePending: (a, s) => `Checking connection… (attempt ${a} · ${s} elapsed)`,
  bridgeDefaultError: 'Even Hub bridge did not respond',
  startupOk: (c, a) => `Created · result 0 · ${c} containers · attempt ${a}`,
  startupFail: (a, code, err) => `Create failed · attempt ${a} · result code ${code} — ${err ?? `createStartUpPageContainer failed — result code ${code}`}`,
  startupPending: (a) => `Calling createStartUpPageContainer… (attempt ${a})`,
  startupStarting: 'Creating the start screen…',
  locationOk: (acc, n, off) => `OK · ${acc} · ${n} updates${off ? ' · automatic updates not started' : ''}`,
  locationAccKnown: (m) => `accuracy ±${m}m`,
  locationAccUnknown: 'no accuracy info',
  locationUpdatesOffNote: 'automatic location updates not started',
  locationUnavailable: (err) =>
    err
      ? `No response — ${err}`
      : 'No response (location permission denied or timed out) · Turn on location permission in phone settings · the glasses show "Location unavailable"; tap the glasses to retry',
  locationPending: 'Requesting location…',
  locationStream: (phase, ble, resub, backoffSec) => {
    const p = phase === 'push_live' ? 'LIVE' : phase === 'push_degraded' ? 'POLL' : phase === 'push_dead' ? 'DEAD' : 'idle'
    return `Stream ${p}${phase === 'push_dead' && backoffSec > 0 ? ` (backoff ${backoffSec}s)` : ''} · BLE last 1 min ${ble} · resubscribes ${resub}`
  },
  dataOk: (detail, err) => `Received · ${detail}${err ? ` · partial error: ${err}` : ''}`,
  dataEmpty: (detail) => `Received but no facilities to show · ${detail}`,
  dataError: (err) => `Failed — ${err ?? 'no error text'}`,
  dataSkipped: (detail) => detail || 'Search skipped',
  dataPending: (detail) => detail || 'Requesting nearby toilet data…',
  dataFacilities: (n) => `${n} facilities`,
  dataRadius: (km) => `radius ${km}km`,
  dataRegion: (text) => `region ${text}`,
  dataLayers: (text) => `layers ${text}`,
  dataSources: (text) => `source ${text}`,
  dataRequesting: (km) => `Requesting data within ${km}km…`,
  dataNoLocation: 'No location — data was not requested',
  glassesStartupFail: 'Start screen creation failed — nothing was drawn on the glasses',
  glassesOk: (view, summary, n) => `${view}${summary} · ${n} screen sends`,
  glassesOkApplied: (view, summary, n) => `${view}${summary} · ${n} screen apply events`,
  runtimeLabel: 'Screen apply & recovery',
  recoveryPhaseLabel: (st) => (st === 'idle' ? 'Normal' : st === 'backoff' ? 'Retrying' : st === 'applying' ? 'Screen recovery' : st === 'suspended' ? 'Auto-recovery paused' : st),
  confidenceLabel: (c) => (c === 'confirmed' ? 'Confirmed' : c === 'uncertain' ? 'Uncertain' : c === 'unavailable' ? 'Unavailable' : c),
  failureKindLabel: (k) =>
    k === 'false' ? 'false return' : k === 'exception' ? 'exception' : k === 'invalid' ? 'invalid return' : k === 'timeout' ? 'no response' : k === 'textFalse' ? 'text false' : k === 'textException' ? 'text exception' : k === 'textInvalid' ? 'text invalid return' : 'None',
  renderReasonLabel: (r) =>
    r === 'location' ? 'location' : r === 'stale' ? 'stale fix' : r === 'loading' ? 'loading' : r === 'user' ? 'user' : r === 'resume' ? 'resume' : r === 'retry' ? 'retry' : r === 'imageBadge' ? 'image badge' : '-',
  rhApplyLine: (startup, attempt, ok, wrong, exc, invalid, timeout) =>
    `Startup OK ${startup} · rebuild attempts ${attempt} / ok ${ok} / false ${wrong} / exception ${exc} / invalid ${invalid} / timeout ${timeout}`,
  rhTextLine: (attempt, ok, wrong, exc) => `Text upgrades attempts ${attempt} / ok ${ok} / false ${wrong} / exception ${exc}`,
  rhOtherLine: (fastDeferred, suppressed, staleIn, staleOut) =>
    `Fast deferred ${fastDeferred} · list updates suppressed ${suppressed} · stale enter ${staleIn} / exit ${staleOut}`,
  rhRecoveryLine: (retry, consecutive, state, confidence) =>
    `Recovery retries ${retry} · consecutive failures ${consecutive} · recovery ${state} · display ${confidence}`,
  rhLastFailLine: (from, to, failure, reason) => `Last failure: ${from}→${to} / ${failure} · reason ${reason}`,
  eventsPending: 'None yet (waiting for a glasses tap · double-tap)',
  eventsOk: (n, last) => `${n} received · last: ${last}`,
  lastUnknown: 'unknown',
  waitingBridge: 'Waiting for the bridge connection…',
  waiting: 'Waiting…',
  statusLabel: (st) => (st === 'ok' ? 'OK' : st === 'warn' ? 'Warn' : st === 'fail' ? 'Fail' : st === 'skip' ? 'Skip' : 'Pending'),
  viewLabel: (view) =>
    view === 'loading' ? 'Loading screen' : view === 'list' ? 'List screen' : view === 'detail' ? 'Detail screen' : view === 'move' ? 'Move screen' : view === 'message' ? 'Message' : view || 'no screen',
  osEventLabel: (type) => {
    switch (type) {
      case 0: return 'tap'
      case 1: return 'scroll up'
      case 2: return 'scroll down'
      case 3: return 'double-tap'
      case 4: return 'foreground enter'
      case 5: return 'foreground exit'
      case 6: return 'abnormal exit'
      case 7: return 'system exit'
      case 8: return 'IMU report'
      case 9: return 'long press'
      case 10: return 'long press release'
      default: return `event ${type == null ? '?' : type}`
    }
  },
  reportTitle: (v) => `Toilet Nav v${v} diagnostics`,
  reportUpdated: (iso, s) => `updated ${iso} · ${s} since start`,
  reportErrorsHeader: '--- errors ---',
  secs: (ms) => secsText(ms, 's'),
  lead: 'It is normal that the screen appears on the G2 glasses. This page shows the steps and errors on your phone for diagnostics.',
  retryBtn: 'Try again',
  copyBtn: 'Copy diagnostics',
  copiedBtn: 'Copied ✓',
  copyFailedBtn: 'Copy failed',
  errorsTitle: 'Errors (verbatim)',
  overallPrefix: 'Overall: ',
  footer: (updated, elapsed) => `updated ${updated} · ${elapsed}s since start`,
  sourceMenu: 'menu',
  sourceList: 'list',
  sourceText: 'text',
  sourceSys: 'system',
  sourceOther: 'other',
  menuItemPicked: 'item picked',
  langLabel: 'Language',
  langAuto: 'Auto (system language)',
  langBusyNote: 'Saving is in progress — you can change the language when it finishes.',
  feedbackTitle: 'Feedback & info',
  feedbackForm: 'Send feedback',
  feedbackIssues: 'GitHub Issues',
  feedbackNote: 'No login needed · Please do not include personal info',
  statusSummaryOk: 'Glasses connected',
  statusSummaryWarn: 'Some checks need attention',
  statusSummaryFail: 'Connection problem',
  statusSummaryPending: 'Checking…',
  statusDetails: 'Details',
  privacyLink: 'Privacy policy',
  attributionLink: 'Attribution & licenses',
  keyHelpBanner: 'To use walking routes on the glasses, set a key in [Walking directions] below.',
  keyHelpOpen: 'Go to walking directions',
}

const JA: DiagText = {
  appTitle: '公衆トイレナビ',
  bridgeLabel: 'Even Hub ブリッジ',
  startupLabel: 'グラス開始画面',
  locationLabel: '位置',
  dataLabel: 'データ',
  glassesLabel: 'グラス画面',
  eventsLabel: 'グラスイベント',
  bridgeOk: (a, s) => `接続済み · 試行 ${a}回 · ${s}`,
  bridgeFail: (a, s, err) => `接続失敗 · 試行 ${a}回 · ${s} — ${err ?? 'Even Hub ブリッジが応答しませんでした'}`,
  bridgePending: (a, s) => `接続確認中… (試行 ${a}回 · ${s} 経過)`,
  bridgeDefaultError: 'Even Hub ブリッジが応答しませんでした',
  startupOk: (c, a) => `作成成功 · 結果 0 · コンテナ ${c}個 · 試行 ${a}回`,
  startupFail: (a, code, err) => `作成失敗 · 試行 ${a}回 · 結果コード ${code} — ${err ?? `createStartUpPageContainer 失敗 — 結果コード ${code}`}`,
  startupPending: (a) => `createStartUpPageContainer 呼び出し中… (試行 ${a}回)`,
  startupStarting: '開始画面を作成中…',
  locationOk: (acc, n, off) => `確認済み · ${acc} · 更新 ${n}回${off ? ' · 自動位置更新は開始されていません' : ''}`,
  locationAccKnown: (m) => `精度 ±${m}m`,
  locationAccUnknown: '精度情報なし',
  locationUpdatesOffNote: '自動位置更新は開始されていません',
  locationUnavailable: (err) =>
    err
      ? `応答なし — ${err}`
      : '応答なし（位置権限が拒否されたかタイムアウト） · スマホの設定で位置情報を許可してください · グラスに「位置を取得できません」と表示され、タップすると再試行します',
  locationPending: '位置を要求中…',
  locationStream: (phase, ble, resub, backoffSec) => {
    const p = phase === 'push_live' ? 'LIVE' : phase === 'push_degraded' ? 'POLL' : phase === 'push_dead' ? 'DEAD' : '待機'
    return `ストリーム ${p}${phase === 'push_dead' && backoffSec > 0 ? ` (バックオフ ${backoffSec}秒)` : ''} · 直近1分 BLE ${ble}回 · 再購読 ${resub}回`
  },
  dataOk: (detail, err) => `受信 · ${detail}${err ? ` · 一部エラー: ${err}` : ''}`,
  dataEmpty: (detail) => `受信したが表示できる施設なし · ${detail}`,
  dataError: (err) => `失敗 — ${err ?? '原因文字列なし'}`,
  dataSkipped: (detail) => detail || '検索をスキップしました',
  dataPending: (detail) => detail || '周辺トイレのデータを要求中…',
  dataFacilities: (n) => `施設 ${n}件`,
  dataRadius: (km) => `半径 ${km}km`,
  dataRegion: (text) => `地域 ${text}`,
  dataLayers: (text) => `レイヤー ${text}`,
  dataSources: (text) => `ソース ${text}`,
  dataRequesting: (km) => `周辺 ${km}km のデータを要求中…`,
  dataNoLocation: '位置がないためデータを要求しませんでした',
  glassesStartupFail: '開始画面の作成に失敗しグラスに描画できませんでした',
  glassesOk: (view, summary, n) => `${view}${summary} · 画面送信 ${n}回`,
  glassesOkApplied: (view, summary, n) => `${view}${summary} · 画面適用 集計 ${n}回`,
  runtimeLabel: '画面適用・復旧',
  recoveryPhaseLabel: (st) => (st === 'idle' ? '正常' : st === 'backoff' ? '再試行中' : st === 'applying' ? '画面の復旧' : st === 'suspended' ? '自動復旧を停止' : st),
  confidenceLabel: (c) => (c === 'confirmed' ? '確認済み' : c === 'uncertain' ? '不確実' : c === 'unavailable' ? 'なし' : c),
  failureKindLabel: (k) =>
    k === 'false' ? 'false 返却' : k === 'exception' ? '例外' : k === 'invalid' ? '不正な返却' : k === 'timeout' ? '応答なし' : k === 'textFalse' ? 'テキスト false' : k === 'textException' ? 'テキスト例外' : k === 'textInvalid' ? 'テキスト不正返却' : 'なし',
  renderReasonLabel: (r) =>
    r === 'location' ? '位置' : r === 'stale' ? '位置途絶' : r === 'loading' ? '読み込み' : r === 'user' ? 'ユーザー' : r === 'resume' ? '復帰' : r === 'retry' ? '再試行' : r === 'imageBadge' ? '画像バッジ' : '-',
  rhApplyLine: (startup, attempt, ok, wrong, exc, invalid, timeout) =>
    `開始画面 成功 ${startup}回 · rebuild 試行 ${attempt} / 成功 ${ok} / false ${wrong} / 例外 ${exc} / 不正返却 ${invalid} / 無応答 ${timeout}`,
  rhTextLine: (attempt, ok, wrong, exc) => `テキスト更新 試行 ${attempt} / 成功 ${ok} / false ${wrong} / 例外 ${exc}`,
  rhOtherLine: (fastDeferred, suppressed, staleIn, staleOut) =>
    `Fast 保留 ${fastDeferred}回 · リスト更新抑制 ${suppressed}回 · stale 進入 ${staleIn} / 解除 ${staleOut}`,
  rhRecoveryLine: (retry, consecutive, state, confidence) =>
    `復旧再試行 ${retry}回 · 連続失敗 ${consecutive}回 · 復旧状態 ${state} · 表示信頼度 ${confidence}`,
  rhLastFailLine: (from, to, failure, reason) => `最後の失敗: ${from}→${to} / ${failure} · 理由 ${reason}`,
  eventsPending: 'まだなし（グラスのタップ・ダブルタップ待ち）',
  eventsOk: (n, last) => `${n}回受信 · 最後: ${last}`,
  lastUnknown: '不明',
  waitingBridge: 'ブリッジ接続を待機中…',
  waiting: '待機中…',
  statusLabel: (st) => (st === 'ok' ? '正常' : st === 'warn' ? '注意' : st === 'fail' ? '失敗' : st === 'skip' ? 'スキップ' : '待機'),
  viewLabel: (view) =>
    view === 'loading' ? '読み込み画面' : view === 'list' ? '一覧画面' : view === 'detail' ? '詳細画面' : view === 'move' ? '移動画面' : view === 'message' ? '案内メッセージ' : view || '画面なし',
  osEventLabel: (type) => {
    switch (type) {
      case 0: return 'タップ'
      case 1: return '上スクロール'
      case 2: return '下スクロール'
      case 3: return 'ダブルタップ'
      case 4: return 'フォアグラウンド進入'
      case 5: return 'フォアグラウンド退出'
      case 6: return '異常終了'
      case 7: return 'システム終了'
      case 8: return 'IMU 報告'
      case 9: return '長押し'
      case 10: return '長押し解除'
      default: return `イベント ${type == null ? '?' : type}`
    }
  },
  reportTitle: (v) => `公衆トイレナビ v${v} 診断`,
  reportUpdated: (iso, s) => `更新 ${iso} · 開始から ${s}`,
  reportErrorsHeader: '--- エラー ---',
  secs: (ms) => secsText(ms, '秒'),
  lead: 'G2 グラスに画面が出れば正常です。この画面はスマホで進行状況とエラーを表示する診断画面です。',
  retryBtn: '再試行',
  copyBtn: '診断コピー',
  copiedBtn: 'コピー済み ✓',
  copyFailedBtn: 'コピー失敗',
  errorsTitle: 'エラー（原文のまま）',
  overallPrefix: '全体状態: ',
  footer: (updated, elapsed) => `更新 ${updated} · 開始から ${elapsed}秒`,
  sourceMenu: 'メニュー',
  sourceList: '一覧',
  sourceText: 'テキスト',
  sourceSys: 'システム',
  sourceOther: 'その他',
  menuItemPicked: '項目選択',
  langLabel: '言語',
  langAuto: '自動（システム言語）',
  langBusyNote: '保存中です — 完了すると言語を変更できます。',
  feedbackTitle: 'フィードバック・情報',
  feedbackForm: 'フィードバックを送る',
  feedbackIssues: 'GitHub Issues',
  feedbackNote: 'ログイン不要 · 個人情報は書かないでください',
  statusSummaryOk: 'グラス接続正常',
  statusSummaryWarn: '要確認の項目があります',
  statusSummaryFail: '接続に問題があります',
  statusSummaryPending: '確認中…',
  statusDetails: '詳細を見る',
  privacyLink: 'プライバシーポリシー',
  attributionLink: '出典・ライセンス',
  keyHelpBanner: 'グラスで徒歩ルートを使うには、下の[徒歩ルート]でキーを設定してください。',
  keyHelpOpen: '徒歩ルート設定へ',
}


const ZH_HANS: DiagText = {
  appTitle: '公共厕所导航',
  bridgeLabel: 'Even Hub 桥接',
  startupLabel: '眼镜启动画面',
  locationLabel: '位置',
  dataLabel: '数据',
  glassesLabel: '眼镜屏幕',
  eventsLabel: '眼镜事件',
  bridgeOk: (a, s) => `已连接 · 尝试 ${a}次 · ${s}`,
  bridgeFail: (a, s, err) => `连接失败 · 尝试 ${a}次 · ${s} — ${err ?? 'Even Hub 桥接未响应'}`,
  bridgePending: (a, s) => `正在确认连接… (尝试 ${a}次 · 已过 ${s})`,
  bridgeDefaultError: 'Even Hub 桥接未响应',
  startupOk: (c, a) => `创建成功 · 结果 0 · 容器 ${c}个 · 尝试 ${a}次`,
  startupFail: (a, code, err) => `创建失败 · 尝试 ${a}次 · 结果代码 ${code} — ${err ?? `createStartUpPageContainer 失败 — 结果代码 ${code}`}`,
  startupPending: (a) => `正在调用 createStartUpPageContainer… (尝试 ${a}次)`,
  startupStarting: '正在创建启动画面…',
  locationOk: (acc, n, off) => `已确认 · ${acc} · 更新 ${n}次${off ? ' · 未启动自动位置更新' : ''}`,
  locationAccKnown: (m) => `精度 ±${m}m`,
  locationAccUnknown: '无精度信息',
  locationUpdatesOffNote: '未启动自动位置更新',
  locationUnavailable: (err) =>
    err
      ? `无响应 — ${err}`
      : '无响应 (位置权限被拒绝或超时) · 请在手机设置中开启位置权限 · 眼镜显示"无法获取位置"，点按眼镜可重试',
  locationPending: '正在请求位置…',
  locationStream: (phase, ble, resub, backoffSec) => {
    const p = phase === 'push_live' ? 'LIVE' : phase === 'push_degraded' ? 'POLL' : phase === 'push_dead' ? 'DEAD' : '空闲'
    return `数据流 ${p}${phase === 'push_dead' && backoffSec > 0 ? ` (退避 ${backoffSec}秒)` : ''} · 最近1分钟 BLE ${ble}次 · 重新订阅 ${resub}次`
  },
  dataOk: (detail, err) => `已接收 · ${detail}${err ? ` · 部分错误: ${err}` : ''}`,
  dataEmpty: (detail) => `已接收但没有可显示的设施 · ${detail}`,
  dataError: (err) => `失败 — ${err ?? '无错误文本'}`,
  dataSkipped: (detail) => detail || '已跳过搜索',
  dataPending: (detail) => detail || '正在请求附近的厕所数据…',
  dataFacilities: (n) => `设施 ${n}处`,
  dataRadius: (km) => `半径 ${km}km`,
  dataRegion: (text) => `区域 ${text}`,
  dataLayers: (text) => `图层 ${text}`,
  dataSources: (text) => `来源 ${text}`,
  dataRequesting: (km) => `正在请求周边 ${km}km 的数据…`,
  dataNoLocation: '没有位置，未请求数据',
  glassesStartupFail: '启动画面创建失败，无法在眼镜上显示',
  glassesOk: (view, summary, n) => `${view}${summary} · 画面发送 ${n}次`,
  glassesOkApplied: (view, summary, n) => `${view}${summary} · 屏幕应用计数 ${n}次`,
  runtimeLabel: '屏幕应用与恢复',
  recoveryPhaseLabel: (st) => (st === 'idle' ? '正常' : st === 'backoff' ? '正在重试' : st === 'applying' ? '屏幕恢复' : st === 'suspended' ? '自动恢复已暂停' : st),
  confidenceLabel: (c) => (c === 'confirmed' ? '已确认' : c === 'uncertain' ? '不确定' : c === 'unavailable' ? '无' : c),
  failureKindLabel: (k) =>
    k === 'false' ? 'false 返回' : k === 'exception' ? '异常' : k === 'invalid' ? '异常返回' : k === 'timeout' ? '无响应' : k === 'textFalse' ? '文本 false' : k === 'textException' ? '文本异常' : k === 'textInvalid' ? '文本异常返回' : '无',
  renderReasonLabel: (r) =>
    r === 'location' ? '位置' : r === 'stale' ? '位置中断' : r === 'loading' ? '加载' : r === 'user' ? '用户' : r === 'resume' ? '回到前台' : r === 'retry' ? '重试' : r === 'imageBadge' ? '图像徽标' : '-',
  rhApplyLine: (startup, attempt, ok, wrong, exc, invalid, timeout) =>
    `启动画面成功 ${startup}次 · rebuild 尝试 ${attempt} / 成功 ${ok} / false ${wrong} / 异常 ${exc} / 异常返回 ${invalid} / 无响应 ${timeout}`,
  rhTextLine: (attempt, ok, wrong, exc) => `文本更新 尝试 ${attempt} / 成功 ${ok} / false ${wrong} / 异常 ${exc}`,
  rhOtherLine: (fastDeferred, suppressed, staleIn, staleOut) =>
    `Fast 暂缓 ${fastDeferred}次 · 列表更新抑制 ${suppressed}次 · stale 进入 ${staleIn} / 解除 ${staleOut}`,
  rhRecoveryLine: (retry, consecutive, state, confidence) =>
    `恢复重试 ${retry}次 · 连续失败 ${consecutive}次 · 恢复状态 ${state} · 显示可信度 ${confidence}`,
  rhLastFailLine: (from, to, failure, reason) => `最后失败: ${from}→${to} / ${failure} · 原因 ${reason}`,
  eventsPending: '暂无 (等待眼镜点按 · 双击)',
  eventsOk: (n, last) => `${n}次接收 · 最后: ${last}`,
  lastUnknown: '未知',
  waitingBridge: '正在等待桥接连接…',
  waiting: '等待中…',
  statusLabel: (st) => (st === 'ok' ? '正常' : st === 'warn' ? '注意' : st === 'fail' ? '失败' : st === 'skip' ? '跳过' : '等待'),
  viewLabel: (view) =>
    view === 'loading' ? '加载画面' : view === 'list' ? '列表画面' : view === 'detail' ? '详情画面' : view === 'move' ? '移动画面' : view === 'message' ? '提示消息' : view || '无画面',
  osEventLabel: (type) => {
    switch (type) {
      case 0: return '点按'
      case 1: return '向上滚动'
      case 2: return '向下滚动'
      case 3: return '双击'
      case 4: return '进入前台'
      case 5: return '离开前台'
      case 6: return '异常退出'
      case 7: return '系统退出'
      case 8: return 'IMU 上报'
      case 9: return '长按'
      case 10: return '长按松开'
      default: return `事件 ${type == null ? '?' : type}`
    }
  },
  reportTitle: (v) => `公共厕所导航 v${v} 诊断`,
  reportUpdated: (iso, s) => `更新 ${iso} · 启动后 ${s}`,
  reportErrorsHeader: '--- 错误 ---',
  secs: (ms) => secsText(ms, '秒'),
  lead: '眼镜 (G2) 上出现画面即为正常。此页面在手机上显示进度和错误，供诊断使用。',
  retryBtn: '重试',
  copyBtn: '复制诊断',
  copiedBtn: '已复制 ✓',
  copyFailedBtn: '复制失败',
  errorsTitle: '错误 (原文)',
  overallPrefix: '整体状态: ',
  footer: (updated, elapsed) => `更新 ${updated} · 启动后 ${elapsed}秒`,
  sourceMenu: '菜单',
  sourceList: '列表',
  sourceText: '文本',
  sourceSys: '系统',
  sourceOther: '其他',
  menuItemPicked: '选择项目',
  langLabel: '语言',
  langAuto: '自动（系统语言）',
  langBusyNote: '正在保存 — 完成后可以切换语言。',
  feedbackTitle: '反馈 · 信息',
  feedbackForm: '发送反馈',
  feedbackIssues: 'GitHub Issues',
  feedbackNote: '无需登录 · 请勿填写个人信息',
  statusSummaryOk: '眼镜连接正常',
  statusSummaryWarn: '有项目需要检查',
  statusSummaryFail: '连接出现问题',
  statusSummaryPending: '正在检查…',
  statusDetails: '查看详情',
  privacyLink: '隐私政策',
  attributionLink: '来源与许可',
  keyHelpBanner: '要在眼镜上使用步行路线，请在下方[步行路线]中设置密钥。',
  keyHelpOpen: '前往步行路线设置',
}

const ZH_HANT: DiagText = {
  appTitle: '公共廁所導航',
  bridgeLabel: 'Even Hub 橋接',
  startupLabel: '眼鏡啟動畫面',
  locationLabel: '位置',
  dataLabel: '資料',
  glassesLabel: '眼鏡螢幕',
  eventsLabel: '眼鏡事件',
  bridgeOk: (a, s) => `已連線 · 嘗試 ${a}次 · ${s}`,
  bridgeFail: (a, s, err) => `連線失敗 · 嘗試 ${a}次 · ${s} — ${err ?? 'Even Hub 橋接未回應'}`,
  bridgePending: (a, s) => `正在確認連線… (嘗試 ${a}次 · 已過 ${s})`,
  bridgeDefaultError: 'Even Hub 橋接未回應',
  startupOk: (c, a) => `建立成功 · 結果 0 · 容器 ${c}個 · 嘗試 ${a}次`,
  startupFail: (a, code, err) => `建立失敗 · 嘗試 ${a}次 · 結果代碼 ${code} — ${err ?? `createStartUpPageContainer 失敗 — 結果代碼 ${code}`}`,
  startupPending: (a) => `正在呼叫 createStartUpPageContainer… (嘗試 ${a}次)`,
  startupStarting: '正在建立啟動畫面…',
  locationOk: (acc, n, off) => `已確認 · ${acc} · 更新 ${n}次${off ? ' · 未啟動自動位置更新' : ''}`,
  locationAccKnown: (m) => `精度 ±${m}m`,
  locationAccUnknown: '無精度資訊',
  locationUpdatesOffNote: '未啟動自動位置更新',
  locationUnavailable: (err) =>
    err
      ? `無回應 — ${err}`
      : '無回應 (位置權限被拒絕或逾時) · 請在手機設定中開啟位置權限 · 眼鏡顯示"無法取得位置"，點按眼鏡可重試',
  locationPending: '正在請求位置…',
  locationStream: (phase, ble, resub, backoffSec) => {
    const p = phase === 'push_live' ? 'LIVE' : phase === 'push_degraded' ? 'POLL' : phase === 'push_dead' ? 'DEAD' : '閒置'
    return `資料流 ${p}${phase === 'push_dead' && backoffSec > 0 ? ` (退避 ${backoffSec}秒)` : ''} · 最近1分鐘 BLE ${ble}次 · 重新訂閱 ${resub}次`
  },
  dataOk: (detail, err) => `已接收 · ${detail}${err ? ` · 部分錯誤: ${err}` : ''}`,
  dataEmpty: (detail) => `已接收但沒有可顯示的設施 · ${detail}`,
  dataError: (err) => `失敗 — ${err ?? '無錯誤文字'}`,
  dataSkipped: (detail) => detail || '已略過搜尋',
  dataPending: (detail) => detail || '正在請求附近的廁所資料…',
  dataFacilities: (n) => `設施 ${n}處`,
  dataRadius: (km) => `半徑 ${km}km`,
  dataRegion: (text) => `區域 ${text}`,
  dataLayers: (text) => `圖層 ${text}`,
  dataSources: (text) => `來源 ${text}`,
  dataRequesting: (km) => `正在請求周邊 ${km}km 的資料…`,
  dataNoLocation: '沒有位置，未請求資料',
  glassesStartupFail: '啟動畫面建立失敗，無法在眼鏡上顯示',
  glassesOk: (view, summary, n) => `${view}${summary} · 畫面傳送 ${n}次`,
  glassesOkApplied: (view, summary, n) => `${view}${summary} · 畫面套用計數 ${n}次`,
  runtimeLabel: '畫面套用與復原',
  recoveryPhaseLabel: (st) => (st === 'idle' ? '正常' : st === 'backoff' ? '正在重試' : st === 'applying' ? '畫面復原' : st === 'suspended' ? '自動復原已暫停' : st),
  confidenceLabel: (c) => (c === 'confirmed' ? '已確認' : c === 'uncertain' ? '不確定' : c === 'unavailable' ? '無' : c),
  failureKindLabel: (k) =>
    k === 'false' ? 'false 回傳' : k === 'exception' ? '例外' : k === 'invalid' ? '異常回傳' : k === 'timeout' ? '無回應' : k === 'textFalse' ? '文字 false' : k === 'textException' ? '文字例外' : k === 'textInvalid' ? '文字異常回傳' : '無',
  renderReasonLabel: (r) =>
    r === 'location' ? '位置' : r === 'stale' ? '位置中斷' : r === 'loading' ? '載入' : r === 'user' ? '使用者' : r === 'resume' ? '回到前景' : r === 'retry' ? '重試' : r === 'imageBadge' ? '圖像徽章' : '-',
  rhApplyLine: (startup, attempt, ok, wrong, exc, invalid, timeout) =>
    `啟動畫面成功 ${startup}次 · rebuild 嘗試 ${attempt} / 成功 ${ok} / false ${wrong} / 例外 ${exc} / 異常回傳 ${invalid} / 無回應 ${timeout}`,
  rhTextLine: (attempt, ok, wrong, exc) => `文字更新 嘗試 ${attempt} / 成功 ${ok} / false ${wrong} / 例外 ${exc}`,
  rhOtherLine: (fastDeferred, suppressed, staleIn, staleOut) =>
    `Fast 暫緩 ${fastDeferred}次 · 列表更新抑制 ${suppressed}次 · stale 進入 ${staleIn} / 解除 ${staleOut}`,
  rhRecoveryLine: (retry, consecutive, state, confidence) =>
    `復原重試 ${retry}次 · 連續失敗 ${consecutive}次 · 復原狀態 ${state} · 顯示可信度 ${confidence}`,
  rhLastFailLine: (from, to, failure, reason) => `最後失敗: ${from}→${to} / ${failure} · 原因 ${reason}`,
  eventsPending: '尚無 (等待眼鏡點按 · 雙擊)',
  eventsOk: (n, last) => `${n}次接收 · 最後: ${last}`,
  lastUnknown: '未知',
  waitingBridge: '正在等待橋接連線…',
  waiting: '等待中…',
  statusLabel: (st) => (st === 'ok' ? '正常' : st === 'warn' ? '注意' : st === 'fail' ? '失敗' : st === 'skip' ? '略過' : '等待'),
  viewLabel: (view) =>
    view === 'loading' ? '載入畫面' : view === 'list' ? '列表畫面' : view === 'detail' ? '詳情畫面' : view === 'move' ? '移動畫面' : view === 'message' ? '提示訊息' : view || '無畫面',
  osEventLabel: (type) => {
    switch (type) {
      case 0: return '點按'
      case 1: return '向上捲動'
      case 2: return '向下捲動'
      case 3: return '雙擊'
      case 4: return '進入前景'
      case 5: return '離開前景'
      case 6: return '異常結束'
      case 7: return '系統結束'
      case 8: return 'IMU 回報'
      case 9: return '長按'
      case 10: return '長按放開'
      default: return `事件 ${type == null ? '?' : type}`
    }
  },
  reportTitle: (v) => `公共廁所導航 v${v} 診斷`,
  reportUpdated: (iso, s) => `更新 ${iso} · 啟動後 ${s}`,
  reportErrorsHeader: '--- 錯誤 ---',
  secs: (ms) => secsText(ms, '秒'),
  lead: '眼鏡 (G2) 上出現畫面即為正常。此頁面在手機上顯示進度與錯誤，供診斷使用。',
  retryBtn: '重試',
  copyBtn: '複製診斷',
  copiedBtn: '已複製 ✓',
  copyFailedBtn: '複製失敗',
  errorsTitle: '錯誤 (原文)',
  overallPrefix: '整體狀態: ',
  footer: (updated, elapsed) => `更新 ${updated} · 啟動後 ${elapsed}秒`,
  sourceMenu: '選單',
  sourceList: '列表',
  sourceText: '文字',
  sourceSys: '系統',
  sourceOther: '其他',
  menuItemPicked: '選擇項目',
  langLabel: '語言',
  langAuto: '自動（系統語言）',
  langBusyNote: '正在儲存 — 完成後可以切換語言。',
  feedbackTitle: '意見回饋 · 資訊',
  feedbackForm: '傳送意見回饋',
  feedbackIssues: 'GitHub Issues',
  feedbackNote: '無需登入 · 請勿填寫個人資料',
  statusSummaryOk: '眼鏡連線正常',
  statusSummaryWarn: '有項目需要檢查',
  statusSummaryFail: '連線發生問題',
  statusSummaryPending: '正在檢查…',
  statusDetails: '查看詳情',
  privacyLink: '隱私權政策',
  attributionLink: '來源與授權',
  keyHelpBanner: '要在眼鏡上使用步行路線，請在下方[步行路線]中設定金鑰。',
  keyHelpOpen: '前往步行路線設定',
}

export const DIAG_TEXT: Record<Lang, DiagText> = { ko: KO, en: EN, ja: JA, 'zh-Hans': ZH_HANS, 'zh-Hant': ZH_HANT }

/** 언어 태그 → 지원 5개 언어(ko/en/ja/zh-Hans/zh-Hant). 지정하지 않으면 'ko'(기존 문구 호환). */
export function diagLang(lang?: string | null): Lang {
  if (lang == null || String(lang).trim() === '') return 'ko'
  return resolveLanguage(lang)
}

export function diagText(lang?: string | null): DiagText {
  return DIAG_TEXT[diagLang(lang)]
}
