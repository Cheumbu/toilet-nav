/**
 * 폰 설정 화면 — BYOK 도보 경로 3단계 온보딩 (v0.4.0).
 *
 *  ① 서비스 선택: `ORS / HeiGIT`(전 세계 · 카드 불필요 · 2,000건/일) · `TMAP`(한국 전용 · 카드 불필요 · 1,000건/일)
 *     + 계정 발급 페이지 직링크(앱은 키를 대신 만들지 않는다 — ORS BYOK 정책)
 *  ② API 키 입력(type="password") + "키는 이 기기에만 저장되고 개발자 서버로 가지 않아요." + 1회 좌표 전송 동의
 *  ③ `키 테스트`(명시적 탭 1회 · 호출 예산 포함 · 고정 공개 좌표) · `저장` · `키 삭제` + 일일 사용량 `N / 50`
 *
 * v0.4.2 — 키 저장 상태 시인성:
 *  - 카드 맨 위 요약 배지(`tn-routing-summary-badge`): 저장됨이면 초록 `✓ ORS 키 저장됨 (ey...****)`, 없으면 중립 `저장된 키 없음 · 직선 방향 모드`
 *  - 서비스 라디오 라벨 끝에 키가 있는 provider 만 작은 초록 `저장됨` 배지(`tn-routing-tag-saved`)
 *  - 입력란 바로 위 초록 상태 박스(`tn-routing-key-saved-banner`) + placeholder 동적 전환 + 저장된 키 없으면 `키 삭제` 비활성
 *
 * - 팝업·강요 없음. 키 없는 사용자는 이 섹션을 열지 않아도 기본 직선 방향 앱이 그대로 동작한다.
 * - 키는 화면·상태 문구·오류에 원문으로 나오지 않는다(마스킹 `ey...****`, 오류는 redact).
 */
import { ORS_DASHBOARD_URL, ORS_SIGNUP_URL, TMAP_PORTAL_URL, TMAP_SIGNUP_URL } from './config.ts'
import { formatDistance } from './core/geo.ts'
import type { RoutingManager } from './core/routing/manager.ts'
import { redactSecrets } from './core/routing/redact.ts'
import type { RoutingSettingsStore } from './core/routing/settings.ts'
import type { ProviderId } from './core/routing/types.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

export interface PhoneRoutingDeps {
  settings: RoutingSettingsStore
  manager: RoutingManager
  lang?: string
  onChanged?: () => void
}

export interface PhoneRoutingView {
  root: HTMLElement
  refresh(): void
  destroy(): void
}

interface PhoneText {
  title: string
  lead: string
  modeAria: string
  modeBasic: string
  modeKey: string
  step1: string
  ors: string
  tmap: string
  orsLink: string
  tmapLink: string
  step2: string
  keyPlaceholder: string
  keyPlaceholderSaved: string
  summarySaved: string
  summaryEmpty: string
  tagSaved: string
  savedBanner: string
  keyNote: string
  consent: string
  step3: string
  test: string
  save: string
  del: string
  usage: string
  savedKey: string
  noKey: string
  needKey: string
  needConsent: string
  saveOk: string
  saveFail: string
  deleteOk: string
  deleteFail: string
  testing: string
  testOk: string
  testFailKey: string
  testFailForbidden: string
  testFailLimited: string
  testFailDaily: string
  testFailNetwork: string
  testFailTimeout: string
  testFailBad: string
  consentNote: string
  attributionNote: string
  /** v0.7.1 F-05 — 동의 철회 버튼과 피드백 */
  withdraw: string
  withdrawOk: string
  withdrawFail: string
  /** v0.7.1 F-08 고지 정합 — 기본 직선 안내가 `경로 API 0회`일 뿐 `네트워크 0회`가 아님을 명확히 */
  networkNote: string
  /** v0.8.0 — 옵트인 자동 재탐색 토글(기본 OFF) 라벨·설명 */
  autoTitle: string
  autoDesc: string
}

const TEXT: Record<Lang, PhoneText> = {
  ko: {
    title: '도보 경로 (선택 사항)',
    lead: '기본은 직선 방향 안내예요. 키를 넣으면 실제 걷는 길을 안내해요.',
    modeAria: '도보 경로 방식',
    modeBasic: '기본 직선 안내 (무료 · 키 불필요)',
    modeKey: '본인 키로 실제 도보 경로 (ORS / TMAP)',
    step1: '1. 경로 서비스 선택',
    ors: 'ORS / HeiGIT · 전 세계 · 카드 불필요 · 2,000건/일',
    tmap: 'TMAP · 한국 전용 · 카드 불필요 · 1,000건/일',
    orsLink: 'HeiGIT 계정 페이지 열기 (무료 가입 → 대시보드에서 키 복사)',
    tmapLink: 'SK open API 가입 / 마이페이지 > 앱 > appKey',
    step2: '2. 발급받은 키를 붙여넣으세요',
    keyPlaceholder: 'API 키 붙여넣기',
    keyPlaceholderSaved: '새 키로 교체할 때만 입력',
    summarySaved: '✓ {provider} 키 저장됨 ({masked})',
    summaryEmpty: '저장된 키 없음 · 직선 방향 모드',
    tagSaved: '저장됨',
    savedBanner: '✓ 현재 저장된 키: {masked} · 바꿀 때만 새 키를 입력하세요',
    keyNote: '키는 이 기기에만 저장되고 개발자 서버로 가지 않아요.',
    consent: '경로 안내를 누를 때만 현재 위치와 목적지 좌표가 선택한 외부 서비스(HeiGIT / TMAP)로 전송되는 것에 동의해요. 키와 좌표는 개발자 서버로 보내지 않아요.',
    step3: '3. 확인하고 저장',
    test: '키 테스트',
    save: '저장',
    del: '키 삭제',
    usage: '오늘 사용 {n} / {cap}',
    savedKey: '저장된 키: {masked}',
    noKey: '저장된 키 없음',
    needKey: '키를 먼저 붙여넣어 주세요.',
    needConsent: '좌표 전송 동의에 체크해 주세요.',
    saveOk: '저장했어요. 이제 안경 이동 화면에서 탭하면 경로 탐색을 시작해요.',
    saveFail: '저장하지 못했어요. 다시 시도해 주세요.',
    deleteOk: '저장된 키를 삭제했어요.',
    deleteFail: '삭제하지 못했어요. 다시 시도해 주세요.',
    testing: '키를 확인하는 중…',
    testOk: '연결됐어요. 이제 도보 경로를 쓸 수 있어요',
    testFailKey: '키가 맞지 않아요. 다시 붙여넣어 주세요.',
    testFailForbidden: '키 권한 또는 오늘 무료 한도를 확인해 주세요.',
    testFailLimited: '호출이 많아요. 잠시 후 다시 시도해 주세요.',
    testFailDaily: '오늘 무료 한도를 다 썼어요. 직선 방향으로 안내할게요.',
    testFailNetwork: '연결이 없어 직선 방향으로 안내해요.',
    testFailTimeout: '응답이 늦어요. 다시 시도해 주세요.',
    testFailBad: '응답을 이해할 수 없어요. 잠시 후 다시 시도해 주세요.',
    consentNote: '키 테스트는 고정된 공개 좌표로만 요청해요(현재 위치를 보내지 않아요).',
    attributionNote: '도보 경로·지도 데이터: © OpenStreetMap contributors (ODbL) · HeiGIT/ORS · TMAP SK open API. 응답은 저장하지 않고 이 세션에서만 표시합니다.',
    withdraw: '동의 철회',
    withdrawOk: '좌표 전송 동의를 철회했어요. 이제 경로 서비스로 좌표를 보내지 않아요.',
    withdrawFail: '철회하지 못했어요. 다시 시도해 주세요.',
    networkNote: '기본 직선 안내는 도보 경로 API(ORS/TMAP)를 부르지 않지만, 주변 화장실·지도 타일·도로 데이터는 네트워크로 받아요.',
    autoTitle: '자동 재탐색',
    autoDesc: '켜면 경로를 크게 벗어났을 때 키로 새 길을 자동으로 찾습니다. 30초 간격·이동당 최대 3회.',
  },
  en: {
    title: 'Walking directions (optional)',
    lead: 'The default is a straight-line guide. With your own key, real walking routes.',
    modeAria: 'Walking route mode',
    modeBasic: 'Basic straight-line guide (free · no key)',
    modeKey: 'Real walking routes with your own key (ORS / TMAP)',
    step1: '1. Choose a routing service',
    ors: 'ORS / HeiGIT · worldwide · no card · 2,000/day',
    tmap: 'TMAP · Korea only · no card · 1,000/day',
    orsLink: 'Open the HeiGIT account page (free sign-up, copy the key from the dashboard)',
    tmapLink: 'SK open API sign-up / My page > Apps > appKey',
    step2: '2. Paste your API key',
    keyPlaceholder: 'Paste API key',
    keyPlaceholderSaved: 'Enter new key to replace',
    summarySaved: '✓ {provider} key saved ({masked})',
    summaryEmpty: 'No saved key · direct mode',
    tagSaved: 'saved',
    savedBanner: '✓ Saved key: {masked} · Enter a new key only to replace it',
    keyNote: 'The key is stored on this device only and never sent to the developer server.',
    consent: 'I agree that the current location and destination coordinates are sent to the chosen external service (HeiGIT / TMAP) only when I tap a walking route. The key and coordinates are never sent to the developer server.',
    step3: '3. Test and save',
    test: 'Test key',
    save: 'Save',
    del: 'Delete key',
    usage: 'Today: {n} / {cap}',
    savedKey: 'Saved key: {masked}',
    noKey: 'No saved key',
    needKey: 'Paste a key first.',
    needConsent: 'Please tick the coordinate transfer consent.',
    saveOk: 'Saved. Now tap on the glasses move screen to find a route.',
    saveFail: 'Could not save. Please try again.',
    deleteOk: 'Saved key deleted.',
    deleteFail: 'Could not delete. Please try again.',
    testing: 'Checking the key…',
    testOk: 'Connected. Walking directions are ready',
    testFailKey: 'The key is not valid. Paste it again.',
    testFailForbidden: 'Check the key permissions or today’s free quota.',
    testFailLimited: 'Too many requests. Try again shortly.',
    testFailDaily: 'Today’s free limit is used up. The direct guide will be shown.',
    testFailNetwork: 'No connection. The direct guide will be shown.',
    testFailTimeout: 'The response was slow. Try again.',
    testFailBad: 'Could not read the response. Try again shortly.',
    consentNote: 'The key test uses fixed public coordinates only (your location is not sent).',
    attributionNote: 'Route and map data: © OpenStreetMap contributors (ODbL) · HeiGIT/ORS · TMAP SK open API. Responses are not stored, only shown in this session.',
    withdraw: 'Withdraw consent',
    withdrawOk: 'Coordinate transfer consent withdrawn. The routing service will no longer receive your coordinates.',
    withdrawFail: 'Could not withdraw. Please try again.',
    networkNote: 'The basic straight-line guide makes no walking-route API (ORS/TMAP) calls, but nearby toilets, map tiles and road data are still fetched over the network.',
    autoTitle: 'Auto reroute',
    autoDesc: 'When on, finds a new route with your key if you go far off course. 30 s apart · up to 3 per trip.',
  },
  ja: {
    title: '徒歩ルート（任意）',
    lead: '基本は直線方向の案内です。キーを入れると実際に歩くルートを案内します。',
    modeAria: '徒歩ルートの方式',
    modeBasic: '基本の直線案内（無料・キー不要）',
    modeKey: '自分のキーで実際の徒歩ルート（ORS / TMAP）',
    step1: '1. ルートサービスを選択',
    ors: 'ORS / HeiGIT · 全世界 · カード不要 · 2,000件/日',
    tmap: 'TMAP · 韓国専用 · カード不要 · 1,000件/日',
    orsLink: 'HeiGIT アカウントページを開く（無料登録 → ダッシュボードでキーをコピー）',
    tmapLink: 'SK open API 登録 / マイページ > アプリ > appKey',
    step2: '2. APIキーを貼り付けてください',
    keyPlaceholder: 'APIキーを貼り付け',
    keyPlaceholderSaved: '変更する場合のみ入力',
    summarySaved: '✓ {provider} キー保存済み ({masked})',
    summaryEmpty: 'キー未保存 · 直線方向モード',
    tagSaved: '保存済み',
    savedBanner: '✓ 保存済みキー: {masked} · 変更するときのみ入力してください',
    keyNote: 'キーはこの端末にのみ保存され、開発者サーバーには送られません。',
    consent: 'ルート検索を押したときだけ、現在地と目的地の座標が選択した外部サービス（HeiGIT / TMAP）に送られることに同意します。キーと座標は開発者サーバーには送られません。',
    step3: '3. 確認して保存',
    test: 'キーをテスト',
    save: '保存',
    del: 'キーを削除',
    usage: '本日 {n} / {cap}',
    savedKey: '保存済みキー: {masked}',
    noKey: '保存済みキーなし',
    needKey: '先にキーを貼り付けてください。',
    needConsent: '座標送信の同意にチェックしてください。',
    saveOk: '保存しました。グラスの移動画面でタップするとルート検索になります。',
    saveFail: '保存できませんでした。もう一度お試しください。',
    deleteOk: '保存済みキーを削除しました。',
    deleteFail: '削除できませんでした。もう一度お試しください。',
    testing: 'キーを確認中…',
    testOk: '接続しました。徒歩ルートが使えます',
    testFailKey: 'キーが正しくありません。貼り付け直してください。',
    testFailForbidden: 'キーの権限または本日の無料枠を確認してください。',
    testFailLimited: 'リクエストが多すぎます。少し待ってください。',
    testFailDaily: '本日の無料上限を使い切りました。直線方向で案内します。',
    testFailNetwork: '接続がありません。直線方向で案内します。',
    testFailTimeout: '応答が遅いです。もう一度お試しください。',
    testFailBad: '応答を読み取れませんでした。少し待ってからお試しください。',
    consentNote: 'キーテストは固定の公開座標だけでリクエストします（現在地は送りません）。',
    attributionNote: 'ルート・地図データ: © OpenStreetMap contributors (ODbL) · HeiGIT/ORS · TMAP SK open API。応答は保存せず、このセッションでのみ表示します。',
    withdraw: '同意を取り消す',
    withdrawOk: '座標送信の同意を取り消しました。ルートサービスに座標を送信しません。',
    withdrawFail: '取り消せませんでした。もう一度お試しください。',
    networkNote: '基本の直線案内は徒歩ルートAPI（ORS/TMAP）を使いませんが、周辺トイレ・地図タイル・道路データはネットワークから取得します。',
    autoTitle: '自動再検索',
    autoDesc: 'オンにすると経路を大きく外れたときキーで新しい道を自動で探します。30秒間隔・移動ごとに最大3回。',
  },
  // v0.6.1 — 简体中文
  'zh-Hans': {
    title: '步行路线（可选）',
    lead: '默认是直线方向指引。填入密钥后可获取真实步行路线。',
    modeAria: '步行路线方式',
    modeBasic: '默认直线指引（免费 · 无需密钥）',
    modeKey: '用我的密钥走真实步行路线（ORS / TMAP）',
    step1: '1. 选择路线服务',
    ors: 'ORS / HeiGIT · 全球 · 无需银行卡 · 2,000次/天',
    tmap: 'TMAP · 仅限韩国 · 无需银行卡 · 1,000次/天',
    orsLink: '打开 HeiGIT 账户页面（免费注册 → 在控制台复制密钥）',
    tmapLink: 'SK open API 注册 / 我的页面 > 应用 > appKey',
    step2: '2. 粘贴已获取的密钥',
    keyPlaceholder: '粘贴 API 密钥',
    keyPlaceholderSaved: '仅在更换新密钥时输入',
    summarySaved: '✓ 已保存 {provider} 密钥 ({masked})',
    summaryEmpty: '未保存密钥 · 直线方向模式',
    tagSaved: '已保存',
    savedBanner: '✓ 当前保存的密钥: {masked} · 仅在更换时输入新密钥',
    keyNote: '密钥仅保存在此设备上，不会发送到开发者服务器。',
    consent: '我同意仅在点按路线指引时，将当前位置和目的地坐标发送到所选的外部服务 (HeiGIT / TMAP)。密钥和坐标不会发送到开发者服务器。',
    step3: '3. 确认并保存',
    test: '测试密钥',
    save: '保存',
    del: '删除密钥',
    usage: '今日已用 {n} / {cap}',
    savedKey: '已保存密钥: {masked}',
    noKey: '未保存密钥',
    needKey: '请先粘贴密钥。',
    needConsent: '请勾选坐标发送同意。',
    saveOk: '已保存。现在在眼镜移动画面点按即可开始路线搜索。',
    saveFail: '保存失败。请重试。',
    deleteOk: '已删除保存的密钥。',
    deleteFail: '删除失败。请重试。',
    testing: '正在检查密钥…',
    testOk: '已连接。现在可以使用步行路线',
    testFailKey: '密钥不正确。请重新粘贴。',
    testFailForbidden: '请检查密钥权限或今日免费额度。',
    testFailLimited: '请求过多。请稍后再试。',
    testFailDaily: '今日免费额度已用完。将使用直线方向指引。',
    testFailNetwork: '没有网络连接。将使用直线方向指引。',
    testFailTimeout: '响应超时。请重试。',
    testFailBad: '无法读取响应。请稍后再试。',
    consentNote: '密钥测试仅使用固定的公开坐标（不会发送当前位置）。',
    attributionNote: '路线与地图数据: © OpenStreetMap contributors (ODbL) · HeiGIT/ORS · TMAP SK open API。响应不会保存，仅在此会话中显示。',
    withdraw: '撤回同意',
    withdrawOk: '已撤回坐标发送同意。不会再向路线服务发送坐标。',
    withdrawFail: '撤回失败。请重试。',
    networkNote: '默认直线指引不会调用步行路线 API (ORS/TMAP)，但附近厕所、地图瓦片和道路数据仍会通过网络获取。',
    autoTitle: '自动重新规划',
    autoDesc: '开启后，大幅偏离路线时用密钥自动寻找新路线。间隔30秒·每次移动最多3次。',
  },
  // v0.6.1 — 繁體中文
  'zh-Hant': {
    title: '步行路線（選填）',
    lead: '預設是直線方向指引。填入金鑰後可取得真實步行路線。',
    modeAria: '步行路線方式',
    modeBasic: '預設直線指引（免費 · 免金鑰）',
    modeKey: '用自己的金鑰走真實步行路線（ORS / TMAP）',
    step1: '1. 選擇路線服務',
    ors: 'ORS / HeiGIT · 全球 · 免信用卡 · 2,000次/天',
    tmap: 'TMAP · 僅限韓國 · 免信用卡 · 1,000次/天',
    orsLink: '開啟 HeiGIT 帳戶頁面（免費註冊 → 在控制台複製金鑰）',
    tmapLink: 'SK open API 註冊 / 我的頁面 > 應用程式 > appKey',
    step2: '2. 貼上取得的金鑰',
    keyPlaceholder: '貼上 API 金鑰',
    keyPlaceholderSaved: '僅在更換新金鑰時輸入',
    summarySaved: '✓ 已儲存 {provider} 金鑰 ({masked})',
    summaryEmpty: '未儲存金鑰 · 直線方向模式',
    tagSaved: '已儲存',
    savedBanner: '✓ 目前儲存的金鑰: {masked} · 僅在更換時輸入新金鑰',
    keyNote: '金鑰僅儲存在此裝置上，不會傳送到開發者伺服器。',
    consent: '我同意僅在點按路線指引時，將目前位置與目的地座標傳送到所選的外部服務（HeiGIT / TMAP）。金鑰與座標不會傳送到開發者伺服器。',
    step3: '3. 確認並儲存',
    test: '測試金鑰',
    save: '儲存',
    del: '刪除金鑰',
    usage: '今日已用 {n} / {cap}',
    savedKey: '已儲存金鑰: {masked}',
    noKey: '未儲存金鑰',
    needKey: '請先貼上金鑰。',
    needConsent: '請勾選座標傳送同意。',
    saveOk: '已儲存。現在在眼鏡移動畫面點按即可開始路線搜尋。',
    saveFail: '儲存失敗。請再試一次。',
    deleteOk: '已刪除儲存的金鑰。',
    deleteFail: '刪除失敗。請再試一次。',
    testing: '正在檢查金鑰…',
    testOk: '已連線。現在可以使用步行路線',
    testFailKey: '金鑰不正確。請重新貼上。',
    testFailForbidden: '請檢查金鑰權限或今日免費額度。',
    testFailLimited: '請求過多。請稍後再試。',
    testFailDaily: '今日免費額度已用完。將使用直線方向指引。',
    testFailNetwork: '沒有網路連線。將使用直線方向指引。',
    testFailTimeout: '回應逾時。請再試一次。',
    testFailBad: '無法讀取回應。請稍後再試。',
    consentNote: '金鑰測試僅使用固定的公開座標（不會傳送目前位置）。',
    attributionNote: '路線與地圖資料: © OpenStreetMap contributors (ODbL) · HeiGIT/ORS · TMAP SK open API。回應不會儲存，僅在此工作階段中顯示。',
    withdraw: '撤回同意',
    withdrawOk: '已撤回座標傳送同意。不會再向路線服務傳送座標。',
    withdrawFail: '撤回失敗。請再試一次。',
    networkNote: '預設直線指引不會呼叫步行路線 API（ORS/TMAP），但附近廁所、地圖圖磚與道路資料仍會透過網路取得。',
    autoTitle: '自動重新規劃',
    autoDesc: '開啟後，大幅偏離路線時用金鑰自動尋找新路線。間隔30秒·每次移動最多3次。',
  },
}

/** v0.8.0 — 5개 국어 라벨·설명(자동 재탐색 토글 포함)을 테스트가 검사할 수 있게 내보낸다 */
export const PHONE_ROUTING_TEXT = TEXT

function fillTemplate(tpl: string, params: Record<string, string | number>): string {
  let out = tpl
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v))
  return out
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

export function providerSignupUrl(provider: ProviderId): { href: string; secondary: string } {
  return provider === 'tmap'
    ? { href: TMAP_SIGNUP_URL, secondary: TMAP_PORTAL_URL }
    : { href: ORS_SIGNUP_URL, secondary: ORS_DASHBOARD_URL }
}

/** 배지·배너에 쓰는 서비스 표시 이름 */
export function providerDisplayName(provider: ProviderId): string {
  return provider === 'tmap' ? 'TMAP' : 'ORS'
}

export function mountPhoneRoutingSettings(container: HTMLElement, deps: PhoneRoutingDeps): PhoneRoutingView {
  const lang = resolveLanguage(deps.lang) as Lang
  const T = TEXT[lang]
  container.replaceChildren()

  const root = el('section', 'tn-routing')
  const title = el('h2', 'tn-routing-title', T.title)
  // v0.4.2 — 카드 맨 위 요약 배지: 선택한 provider 의 키 저장 여부를 한눈에 (v0.6.2 — 제목 바로 아래 상단 배치)
  const summaryBadge = el('div', 'tn-routing-summary-badge')
  const lead = el('p', 'tn-routing-lead', T.lead)
  // v0.7.1 F-08 고지 정합 — 기본 직선 안내 = 경로 API 0회이지 네트워크 0회가 아님을 분명히
  const networkNote = el('p', 'tn-routing-note tn-routing-network-note', T.networkNote)

  // v0.6.2 — 기본 직선 안내 ↔ 본인 키 도보 경로 전환(간단한 2단 선택)
  const modeSwitch = el('div', 'tn-routing-mode')
  modeSwitch.setAttribute('role', 'radiogroup')
  modeSwitch.setAttribute('aria-label', T.modeAria)
  const modeBasicLabel = el('label', 'tn-routing-mode-option')
  const modeBasic = el('input', 'tn-routing-mode-radio tn-routing-mode-basic')
  modeBasic.type = 'radio'
  modeBasic.name = 'tn-routing-mode'
  modeBasic.value = 'basic'
  modeBasicLabel.append(modeBasic, el('span', 'tn-routing-mode-text', T.modeBasic))
  const modeKeyLabel = el('label', 'tn-routing-mode-option')
  const modeKey = el('input', 'tn-routing-mode-radio tn-routing-mode-key')
  modeKey.type = 'radio'
  modeKey.name = 'tn-routing-mode'
  modeKey.value = 'key'
  modeKeyLabel.append(modeKey, el('span', 'tn-routing-mode-text', T.modeKey))
  modeSwitch.append(modeBasicLabel, modeKeyLabel)

  const keyPanel = el('div', 'tn-routing-keypanel')

  // ① 서비스 선택
  const step1 = el('div', 'tn-routing-step')
  const h1 = el('div', 'tn-routing-step-title', T.step1)
  const providerName = 'tn-routing-provider'
  const radioOrs = el('input')
  radioOrs.type = 'radio'
  radioOrs.name = providerName
  radioOrs.value = 'ors'
  radioOrs.className = 'tn-routing-radio tn-routing-radio-ors'
  const lblOrs = el('label', 'tn-routing-provider-option')
  const orsTag = el('span', 'tn-routing-tag-saved', T.tagSaved)
  lblOrs.append(radioOrs, el('span', 'tn-routing-provider-label', T.ors), orsTag)
  const radioTmap = el('input')
  radioTmap.type = 'radio'
  radioTmap.name = providerName
  radioTmap.value = 'tmap'
  radioTmap.className = 'tn-routing-radio tn-routing-radio-tmap'
  const lblTmap = el('label', 'tn-routing-provider-option')
  const tmapTag = el('span', 'tn-routing-tag-saved', T.tagSaved)
  lblTmap.append(radioTmap, el('span', 'tn-routing-provider-label', T.tmap), tmapTag)
  const link = el('a', 'tn-routing-link', '')
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.setAttribute('rel', 'noopener noreferrer')
  step1.append(h1, lblOrs, lblTmap, link)

  // ② 키 입력 + 1회 동의
  const step2 = el('div', 'tn-routing-step')
  const h2 = el('div', 'tn-routing-step-title', T.step2)
  // v0.4.2 — 입력란 바로 위 초록 상태 박스(저장된 키가 있을 때만 노출)
  const keySavedBanner = el('div', 'tn-routing-key-saved-banner')
  const keyInput = el('input', 'tn-routing-key')
  keyInput.type = 'password'
  keyInput.autocomplete = 'off'
  keyInput.setAttribute('autocomplete', 'off')
  keyInput.setAttribute('spellcheck', 'false')
  keyInput.setAttribute('autocapitalize', 'off')
  keyInput.placeholder = T.keyPlaceholder
  const keyNote = el('p', 'tn-routing-note', T.keyNote)
  const consentLabel = el('label', 'tn-routing-consent')
  const consentBox = el('input', 'tn-routing-consent-box')
  consentBox.type = 'checkbox'
  consentLabel.append(consentBox, el('span', '', ` ${T.consent}`))
  const consentNote = el('p', 'tn-routing-note', T.consentNote)
  step2.append(h2, keySavedBanner, keyInput, keyNote, consentLabel, consentNote)

  // v0.8.0 — 옵트인 자동 재탐색 토글(기본 OFF · 키·동의가 있어야 켤 수 있다)
  const autoWrap = el('div', 'tn-routing-auto')
  const autoLabel = el('label', 'tn-routing-auto-option')
  const autoBox = el('input', 'tn-routing-auto-box')
  autoBox.type = 'checkbox'
  autoLabel.append(autoBox, el('span', 'tn-routing-auto-title', ` ${T.autoTitle}`))
  const autoDesc = el('p', 'tn-routing-note tn-routing-auto-desc', T.autoDesc)
  autoWrap.append(autoLabel, autoDesc)

  // ③ 테스트 · 저장 · 삭제 + 상태 + 사용량
  const step3 = el('div', 'tn-routing-step')
  const h3 = el('div', 'tn-routing-step-title', T.step3)
  const actions = el('div', 'tn-routing-actions')
  const testBtn = el('button', 'tn-routing-btn tn-routing-test', T.test)
  testBtn.type = 'button'
  const saveBtn = el('button', 'tn-routing-btn tn-routing-save', T.save)
  saveBtn.type = 'button'
  const delBtn = el('button', 'tn-routing-btn tn-routing-delete', T.del)
  delBtn.type = 'button'
  // v0.7.1 F-05 — 동의 철회: 키는 남기고 좌표 전송 동의만 거둔다(이후 신규 전송 0)
  const withdrawBtn = el('button', 'tn-routing-btn tn-routing-withdraw', T.withdraw)
  withdrawBtn.type = 'button'
  actions.append(testBtn, saveBtn, delBtn, withdrawBtn)
  const status = el('div', 'tn-routing-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const savedLine = el('div', 'tn-routing-saved')
  const usageLine = el('div', 'tn-routing-usage')
  const attributionNote = el('p', 'tn-routing-note', T.attributionNote)
  step3.append(h3, actions, status, savedLine, usageLine, attributionNote)

  keyPanel.append(step1, step2, autoWrap, step3)
  root.append(title, summaryBadge, lead, networkNote, modeSwitch, keyPanel)
  container.appendChild(root)

  let busy = false
  // v0.6.4 — 모드는 마운트 때 로컬 변수로 캡처하지 않는다. phone-diag 는 routingSettings.load() 전에 마운트되므로
  //   캡처해 두면 기본값 'basic' 이 고정되고, load() 후 refresh() 해도 UI 가 매번 'basic' 으로 되돌아간다.
  //   refresh() 가 언제나 deps.settings.mode(저장소의 최신값)를 직접 읽는다.

  function currentProvider(): ProviderId {
    return deps.settings.provider
  }

  function setStatus(text: string, kind: 'neutral' | 'ok' | 'error' = 'neutral'): void {
    status.textContent = redactSecrets(text, [deps.settings.getKey('ors'), deps.settings.getKey('tmap')])
    status.dataset.kind = kind
  }

  function refresh(): void {
    const provider = currentProvider()
    // v0.6.4 — 저장소의 최신 모드를 매번 읽는다(마운트 시점 캡처 값 사용 금지)
    const mode = deps.settings.mode
    modeBasic.checked = mode === 'basic'
    modeKey.checked = mode === 'key'
    keyPanel.hidden = mode !== 'key'
    radioOrs.checked = provider === 'ors'
    radioTmap.checked = provider === 'tmap'
    consentBox.checked = deps.settings.hasConsent() || consentBox.checked === true
    const url = providerSignupUrl(provider)
    link.href = url.href
    link.setAttribute('href', url.href)
    link.textContent = provider === 'tmap' ? T.tmapLink : T.orsLink
    const snap = deps.settings.snapshot()
    const masked = snap.maskedKey[provider]
    const hasKey = !!masked
    // v0.4.2 — 저장 상태를 요약 배지 · 라디오 태그 · 입력란 위 배너 · placeholder 로 명확히
    if (hasKey) {
      summaryBadge.textContent = fillTemplate(T.summarySaved, { provider: providerDisplayName(provider), masked })
      summaryBadge.dataset.kind = 'saved'
      keySavedBanner.textContent = fillTemplate(T.savedBanner, { masked })
      keySavedBanner.hidden = false
      keyInput.placeholder = T.keyPlaceholderSaved
    } else {
      summaryBadge.textContent = T.summaryEmpty
      summaryBadge.dataset.kind = 'empty'
      keySavedBanner.textContent = ''
      keySavedBanner.hidden = true
      keyInput.placeholder = T.keyPlaceholder
    }
    orsTag.hidden = !snap.hasKey.ors
    tmapTag.hidden = !snap.hasKey.tmap
    savedLine.textContent = masked ? fillTemplate(T.savedKey, { masked }) : T.noKey
    usageLine.textContent = fillTemplate(T.usage, { n: snap.dailyCount, cap: snap.dailyCap })
    testBtn.disabled = busy
    saveBtn.disabled = busy
    delBtn.disabled = busy || !hasKey
    withdrawBtn.disabled = busy || !deps.settings.hasConsent()
    // v0.8.0 → v1.0.0 — 자동 재탐색 토글: BYOK 키·동의가 있으면 기본 ON(미저장 시 true) · 없으면 비활성·꺼짐 표시(자동 호출 없음)
    const autoAvailable = hasKey && deps.settings.hasConsent()
    autoBox.checked = autoAvailable && deps.settings.autoReroute === true
    autoBox.disabled = busy || !autoAvailable
  }

  function onProviderChange(provider: ProviderId): void {
    void deps.settings.setProvider(provider).then(() => {
      refresh()
      deps.onChanged?.()
    })
  }
  modeBasic.addEventListener('change', () => {
    modeBasic.checked = true
    // v0.6.3 — 모드 저장 + onChanged → 안경 플러그인이 진행 중인 외부 요청을 즉시 취소한다
    // v0.6.4 — setMode 는 state.mode 를 동기 반영하므로 바로 refresh() 해도 새 모드가 보인다
    const saving = deps.settings.setMode('basic')
    refresh()
    void saving.then(() => deps.onChanged?.())
  })
  modeKey.addEventListener('change', () => {
    modeKey.checked = true
    const saving = deps.settings.setMode('key')
    refresh()
    void saving.then(() => deps.onChanged?.())
  })
  radioOrs.addEventListener('change', () => {
    radioOrs.checked = true
    onProviderChange('ors')
  })
  radioTmap.addEventListener('change', () => {
    radioTmap.checked = true
    onProviderChange('tmap')
  })

  testBtn.addEventListener('click', () => {
    if (busy) return
    const provider = currentProvider()
    const key = (keyInput.value || '').trim() || deps.settings.getKey(provider) || ''
    if (!key) {
      setStatus(T.needKey, 'error')
      return
    }
    busy = true
    refresh()
    setStatus(T.testing, 'neutral')
    void deps.manager.testKey(provider, key).then((outcome) => {
      busy = false
      if (outcome.ok) {
        setStatus(`${T.testOk} (${formatDistance(outcome.result.distance)})`, 'ok')
      } else {
        const msg =
          outcome.kind === 'unauthorized'
            ? T.testFailKey
            : outcome.kind === 'forbidden'
              ? T.testFailForbidden
              : outcome.kind === 'rate_limited' || outcome.kind === 'busy' || outcome.kind === 'cooldown'
                ? T.testFailLimited
                : outcome.kind === 'daily_cap'
                  ? T.testFailDaily
                  : outcome.kind === 'timeout'
                    ? T.testFailTimeout
                    : outcome.kind === 'bad_response'
                      ? T.testFailBad
                      : outcome.kind === 'no_key'
                        ? T.needKey
                        : T.testFailNetwork
        setStatus(msg, 'error')
      }
      refresh()
      deps.onChanged?.()
    })
  })

  saveBtn.addEventListener('click', () => {
    if (busy) return
    const provider = currentProvider()
    const key = (keyInput.value || '').trim()
    if (!key) {
      setStatus(T.needKey, 'error')
      return
    }
    if (consentBox.checked !== true) {
      setStatus(T.needConsent, 'error')
      return
    }
    busy = true
    refresh()
    void (async () => {
      const okProvider = await deps.settings.setProvider(provider)
      const okKey = await deps.settings.setKey(provider, key)
      const okConsent = okKey ? await deps.settings.setConsent() : false
      busy = false
      if (okProvider && okKey && okConsent) {
        keyInput.value = ''
        // setKey 가 mode 를 'key' 로 저장·반영한다(v0.6.3) — refresh 가 저장소에서 그 값을 읽는다
        setStatus(T.saveOk, 'ok')
      } else {
        setStatus(T.saveFail, 'error')
      }
      refresh()
      deps.onChanged?.()
    })()
  })

  delBtn.addEventListener('click', () => {
    if (busy) return
    const provider = currentProvider()
    busy = true
    refresh()
    void deps.settings.deleteKey(provider).then((ok) => {
      busy = false
      keyInput.value = ''
      setStatus(ok ? T.deleteOk : T.deleteFail, ok ? 'ok' : 'error')
      refresh()
      deps.onChanged?.()
    })
  })

  withdrawBtn.addEventListener('click', () => {
    if (busy) return
    busy = true
    refresh()
    void deps.settings.withdrawConsent().then((ok) => {
      busy = false
      setStatus(ok ? T.withdrawOk : T.withdrawFail, ok ? 'ok' : 'error')
      refresh()
      deps.onChanged?.()
    })
  })

  autoBox.addEventListener('change', () => {
    if (busy || autoBox.disabled) return
    const next = autoBox.checked === true
    const saving = deps.settings.setAutoReroute(next)
    refresh()
    void saving.then((ok) => {
      if (!ok) setStatus(T.saveFail, 'error')
      refresh()
      deps.onChanged?.()
    })
  })

  refresh()

  return {
    root,
    refresh,
    destroy() {
      root.remove()
    },
  }
}
