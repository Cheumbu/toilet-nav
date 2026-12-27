# Toilet Nav — Even Realities G2 공공 화장실 내비

[English README](README.md) · 저장소: `https://github.com/Cheumbu/toilet-nav` · 사이트: `https://cheumbu.github.io/toilet-nav/`

> **비공식 오픈소스 프로젝트.** Even Realities, OpenStreetMap, 서울특별시, 어느 공공데이터 제공기관과도 제휴·후원·보증 관계가 없습니다.
> **한국 우선 베타 빌드(v0.3.0, 데이터 `2026.12.27.2`) — GitHub 저장소·Pages 공개 + Even Hub에는 비공개(Private) 빌드 v0.2.0·v0.2.1·v0.3.0만 올려 개발자 본인 안경에서 시험 중입니다(공개 배포 아님).**

**Toilet Nav**는 Even Realities G2 스마트 안경용 무료 오픈소스 동반 앱입니다.
폰이 계산하고(Even Hub 브리지) 안경은 표시만 합니다 — 가까운 공공 화장실 목록, 거리·방향, 작은 도로 약도를 보여 줍니다.
계정 없음, 광고 없음, **정확한 위치는 서버로 보내거나 저장하지 않습니다**.

## 기능 (v0.3.0 G2 빌드 · B안 UI/UX)

1. **가까운 공공 화장실 우선** — 한국에서 현재 위치 기준 정렬. 운영 상태는 **운영시간상 열림 / 운영시간상 닫힘 / 운영시간 미확인**
   (시설 위치의 시간대로 공개 일정을 계산한 값이며, 실시간 개방 확인이 아님).
2. **안경 UI (v0.3.0 B안)** — 목록 5줄(헤더 `가까운 화장실` · 구분선 · 테두리 리스트 · 밝기 위계), 상세(카드: 이름·방향/거리/상태 +
   본문 3줄 이내 + 구분선 + 출처 + 힌트 = 텍스트 8줄 이내, 스크롤 없음), 이동 화면은 **큰 픽셀 화살표 다이얼(16방향) + 거리 숫자**,
   **heading-up 회전 약도**(heading 이 없거나 30초 넘게 오래되면 north-up · 절대 8방위), 1줄 상대 8구간 어휘(`왼쪽 앞` 등) ·
   2줄 상태 · 3줄 기준 라벨, 시설 ◎/◆ 표식과 2px 점선 연결, 진행 막대(`도착까지 ██▁▁`), “약도 · 안내 아님” 고지.
   20~30m 안이면 `곧 도착 · 주변 확인`, 20m 안이면 `도착 · 주변 확인`(GPS 정확도 반영, 입구 도착이라 단정하지 않음).
   **모든 화면에서 더블탭 = 종료**(`shutDownPageContainer(1)`), 단일 탭 = 상세 열기 · 이동 시작 · 뒤로 가기.
3. **표기를 정직하게** — 휠체어 `limited`는 “휠체어 제한 이용”, 요금 미확인은 “요금 미확인”, `access=customers`는 “고객 전용”,
   `private`/`no`는 검색에서 기본 제외. 1.5km 안에 없으면 “주변에 없음”을 보여 주고 장거리 자동 추천은 하지 않습니다(사용자가 눌러야 확장).
4. **한국 우선 베타** — 위치가 한국으로 신뢰성 있게 판정될 때만 검색합니다. 해외이거나 위치를 확인할 수 없으면
   “아직 지원 전인 지역”으로 안내하고 기본 지역(예: 부산역)으로 대체하지 않습니다.
5. **3개 언어** — 영어·한국어·일본어(안경 UI·스토어 설명). 폰 시스템 언어로 고릅니다.
6. **웹 동반 빌드(소스만, G2 패키지에 미포함)** — MapLibre GL JS + OpenFreeMap 폰 지도는 별도 빌드(`npm run build:web`)로 보존하며
   v0.2.1 `.ehpk`에는 들어가지 않습니다.
7. **폰 진단 페이지(v0.2.1)** — 안경은 브리지로만 그리기 때문에 폰 WebView는 빈 화면 대신 진행 상태를 보여 줍니다:
   브리지 · 안경 시작 화면 · 위치 · 데이터 · 현재 안경 화면 · 이벤트 · 오류 원문 그대로.
   **이동 화면 따라오기(v0.3.0):** 마지막으로 그린 위치 기준 누적 약 8m 이동마다, 또는 평활한 heading 이 15° 이상 바뀌면 다시 그리고,
   바뀐 텍스트만 `textContainerUpgrade`, 화살표 단계가 바뀌면 다이얼 이미지, 8m 이동/15° 회전이면 약도 이미지만 보냅니다
   (이미지 전송은 한 번에 1건, 컨테이너별 최신 1개만 대기, 최소 1초 간격). heading 은 원형 EMA(α=0.3)·화살표 히스테리시스 5°·
   약도 최소 회전 15°·끊겼다 복구되면 연속 2회 유효 수신 뒤 사용으로 지터를 줄였습니다.
   롤백용 플래그(`largeArrow` · `headingUp` · `measuredTextLayout`, 기본 true)로 v0.2.1 화면으로 되돌릴 수 있습니다.

## 데이터 (`site/`, 데이터 버전 `2026.12.27.2`)

| 레이어 | 내용 | 용량 | 라이선스 |
|---|---|---:|---|
| `odbl/` (기본) | OpenStreetMap `amenity=toilets`(216개국 영역 조회 → 212개 지역 코드) + 이용 제한 없는 한국 공공데이터(행안부·서울교통공사·제주시·부산 동래구·부산 갈맷길). **533,304곳**, 팩 446개 | 13.38MB gzip | **ODbL 1.0** — Share-Alike |
| `public-seoul/` (분리) | 스마트서울맵 테마 100106 + 서울 OA-22586(+ 행안부 속성 보강). **4,579곳**, 팩 5개. ODbL DB와 합치지 않음 | 0.16MB gzip | **KOGL 제1유형(출처표시)** — 2014년(테마 100106)·2025년(OA-22586) 고지문은 `ATTRIBUTION.md` |
| `roads/kr/` | 한국 간선도로 OSM(고속·간선·주요·보조·3차 및 링크): **283,713 way, 122,093km**, DP 20m, 0.05° 타일 5,144개 → **번들 87개** | 3.36MB gzip | **ODbL 1.0** |

- **한국 화면 표시 11,095곳** = 한국 ODbL 6,574 + 서울 4,579 − 화면에서 묶는 중복 58.
- 팩 컬럼 13개: `id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table, source_refs, source_updated_at, location_confidence`.
- **데이터 버전 규칙:** 공개한 태그(`data-2026.12.27.1`)는 덮어쓰지 않고, 정정은 새 태그(`data-2026.12.27.2`)로 냅니다. 앱의 `DATA_TAG`도 새 태그를 봅니다.
- 레이어 분리·좌표 게이트는 CI의 `scripts/verify_layer_separation.py`가 전수 검사합니다(odbl에 서울 제1유형 ref 0, public-seoul에 osm ref 0,
  id 겹침 0, 팩 SHA-256·JSON·좌표 무결성, 원천 접두별 좌표·시간대 게이트, 지역 bbox 면적 상한).

### `2026.12.27.2` 정정 내역

- **원천 CSV 자체의 좌표 오기 9건 제외**(파싱 오류 아님): 감사에서 찾은 `pub:seoul-metro:15` 청량리역, `pub:seoul-metro:38` 역삼역,
  `pub:jeju:PT0056` 제주 문화예술진흥원 + 새 게이트가 찾은 6건(`pub:seoul-metro:143` 송정역, `pub:jeju:PT0073`, `pub:jeju:PT0218`,
  `pub:jeju:PT0286`, `pub:busan-dongnae:40`, `pub:busan-dongnae:84`). 공식 출처로 정확한 좌표를 확인하지 못해 추측으로 고치지 않고 제외했습니다.
- 결과: `kr` 지역 bbox가 `33.11–38.59°N, 124.74–130.91°E`로 정리(이전 66.5°N 오염 제거) → 하얼빈·창춘 등 중국 도시가 더 이상 `kr`로 잡히지 않음.
- 새 게이트 `src/toiletnav/coord_gate.py`: 원천 접두별 좌표 상자 + 시간대(`Asia/Seoul`) 검사, 시간대 누락 카운트, 지역 bbox 면적 상한(120 deg², 정당하게 큰 38개 지역 예외).

## 정직한 한계

- **운영시간 보유율(이 데이터 실측):** ODbL 전 세계 4.63%, 한국 ODbL 20.0%, 서울 94.0%, **한국 화면 기준 50.2%**(5,572/11,095).
  나머지는 “운영시간 미확인”. 실시간 점유·고장 데이터는 없습니다.
- **무명 시설 93.6%**(503,520/537,883, 한국 화면 기준 43.9%) — 목록은 거리·방향·태그로 구분합니다.
- 안경 약도는 **길 안내(턴바이턴)가 아니며** 거리는 직선거리, 도로 약도는 한국만 수록.
- **한국 우선 베타:** 해외에서는 “아직 지원 전인 지역”으로 안내합니다(글로벌 공간 인덱스는 후속).
- **실기기 미확인:** Even Hub WebView 위치 브리지, 4-bit 약도 업로드, G2 글자 줄바꿈, 잠금 화면 동작, `.ehpk` 설치. `.ehpk`는 Even Hub에 업로드하지 않았습니다.

## 빌드·테스트

```bash
python3 -m unittest discover -s tests -v        # 파이프라인 단위 테스트
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

cd app && npm ci && npm run typecheck && npm test
npm run build          # app/dist/  (G2 패키지 — MapLibre 번들 없음)
npm run build:web      # app/dist-web/ (웹 동반 빌드 — 폰 지도 포함, 소스 전용)
cd .. && bash scripts/build_ehpk.sh   # 선택: 로컬 .ehpk 패키징
```

## 라이선스

- 코드(파이프라인·앱·스크립트): MIT (`LICENSE`, 순수 MIT 본문 — 데이터는 포함하지 않음)
- 데이터: 별도 (`LICENSE-DATA.md`, `ATTRIBUTION.md`) — `odbl/`·`roads/kr/` ODbL 1.0(© OpenStreetMap contributors, Share-Alike),
  `public-seoul/` KOGL 제1유형(출처표시, 분리 레이어)

## 개인정보

`PRIVACY.md`·`site/privacy.html` 참고. 요약: **정확한 위치는 휴대폰 메모리에서만 사용**, 계정·추적 없음,
네트워크 요청은 `https://cheumbu.github.io`(폴백 `https://cdn.jsdelivr.net`) 두 오리진뿐입니다. 데이터 호스트가 받는 것은
요청 IP와 지역 코드가 포함된 팩 파일 경로이며, 정확한 좌표는 전송되지 않습니다. v0.2.1 G2 빌드는 지도 타일 제공자에 요청하지 않습니다.
