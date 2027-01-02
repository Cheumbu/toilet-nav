#!/usr/bin/env python3
"""v0.9.1 → v1.4.1 — z14 상세 약도 라벨(최대 1개 · 최소 11px · 회전 없음)용 비트맵 글리프 생성기.

G2 약도 이미지는 288×144 4-bit 픽셀이다(텍스트 컨테이너는 8개 한도로 이미 꽉 차 있음).
그래서 라벨은 약도 픽셀 안에 직접 그린다 — 12px Noto Sans CJK 글리프를 1-bit 로 굳힌다.

v1.4.1 (labelFontKoExpandV1 / mapLabelLocaleV2) — 사용자 보고 `좌천역 → Jwacheon` 폴백의 원인인
한글 14자 제한을 없애기 위해, 부산·전국 주요 역명·지명·도로명에 나오는 한글 서브셋을 대폭 확충한다.
  · 전체 현대 한글 11,172자를 그대로 넣지 않고(빌드 크기 급증) 실제 지명·역명·도로명 빈출 글자만 선별한다.
  · 글리프 행은 hex 비트열로 압축 저장하고 로드 시 rows 로 복원한다(`PACKED`, 15행 × w비트 → 4비트/hex).
    같은 1-bit 데이터라 픽셀은 동일하고 파일 크기는 글자당 약 1/4 로 줄어든다.
- 실행: python3 scripts/gen_label_font.py  (저장소 루트 기준)
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "src" / "glasses" / "label-font.generated.ts"
FONT_PATH = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"

FONT_SIZE = 12
THRESHOLD = 120

# --------------------------------------------------------------------------- v1.4.1 한글 서브셋
# 사용자 보고·감사 필수 목록(좌천·범일·부산·서면·남포·해운대·광안·동래·연산·덕천·사상·김해·중앙·
# 초량·수정·문현·대연·경성·부경·전포·양정·시청·교대·동백·장산·센텀·수영)을 포함한다.
LABEL_SAMPLES = [
    # 부산 도시철도 1호선·2호선·3호선·4호선·동해선·부산김해경전철 역명
    "다대포해수욕장", "다대포항", "낫개", "신장림", "장림", "동매", "신평", "하단", "당리", "사하", "괴정",
    "대티", "서대신", "동대신", "토성", "자갈치", "남포", "중앙", "부산역", "초량", "좌천", "범일", "부산진",
    "포토", "부전", "양정", "시청", "연산", "교대", "동래", "명륜", "온천장", "부산대", "장전", "구서", "두실",
    "남산", "범어사", "노포", "동원", "율리", "화명", "수정", "덕천", "구명", "구남", "모라", "모덕", "덕포",
    "사상", "감전", "주례", "냉정", "개금", "동의대", "가야", "부암", "서면", "부전", "범내골", "대연", "못골",
    "지게골", "문현", "국제금융센터", "부산은행", "전포", "가야", "사직", "종합운동장", "거제", "교대", "연산",
    "물만골", "배산", "망미", "광안", "금련산", "남천", "경성대", "부경대", "대연", "동백", "해운대", "중동",
    "장산", "신해운대", "송정", "오시리아", "기장", "일광", "좌동", "부산원동", "안락", "재송", "센텀", "벡스코",
    "반여", "미남", "만덕", "숙등", "미남", "동래", "수안", "낙민", "충렬사", "명장", "서동", "금사", "반여농산물",
    "석대", "영산대", "윗반송", "고촌", "안평", "괘법르네시떼", "김해대학", "인제대", "김해시청", "부원", "봉황",
    "수로왕릉", "박물관", "연지공원", "장신대", "가야대", "김해공항", "공항", "대저", "덕두", "등구", "평강",
    # 부산 주요 지명·도로·산·해변
    "부산", "해운대", "광안리", "송도", "다대포", "영도", "태종대", "흰여울", "감천", "문화마을", "서면",
    "남포동", "자갈치", "국제시장", "용두산", "중앙공원", "부산시청", "연제", "동래", "금정", "사상", "사하",
    "서구", "중구", "동구", "남구", "북구", "영도구", "수영구", "연제구", "해운대구", "금정구", "기장군",
    "부산진구", "강서구", "백양산", "금정산", "황령산", "금련산", "장산", "승학산", "아미산", "구덕산",
    "봉래산", "을숙도", "낙동강", "수영강", "온천천", "동천", "서전로", "중앙대로", "해운대로", "동래로",
    "가야대로", "충장대로", "만덕대로", "수영로", "광안해변로", "센텀중앙로", "센텀남대로", "번영로",
    "황령대로", "진남로", "신선로", "고분로", "서면문화로", "부전로", "새싹로", "달구벌대로", "동천로",
    "서전로", "중앙대로", "번길", "대로", "역", "공원", "시장", "해수욕장", "유원지", "터미널", "병원",
    "대학교", "초등학교", "중학교", "고등학교", "도서관", "박물관", "미술관", "체육관", "운동장", "주민센터",
    # 전국 주요 도시·역명
    "서울", "서울역", "용산", "노량진", "대방", "신길", "영등포", "신도림", "구로", "가산", "독산", "금천",
    "관악", "봉천", "숭실대", "상도", "장승배기", "신대방", "대림", "신림", "서울대", "낙성대", "사당",
    "방배", "서초", "강남", "역삼", "선릉", "삼성", "잠실", "신천", "건대", "성수", "뚝섬", "한양대",
    "왕십리", "청량리", "제기동", "신설동", "동묘", "동대문", "종로", "광화문", "경복궁", "안국", "북촌",
    "한성대", "혜화", "충무로", "명동", "회현", "숙대", "삼각지", "녹사평", "이태원", "한강진", "약수",
    "금호", "옥수", "응봉", "군자", "아차산", "구의", "광나루", "천호", "강동", "길동", "명일", "고덕",
    "상일동", "둔촌동", "올림픽공원", "방이", "오금", "개롱", "거여", "마천", "송파", "석촌", "가락시장",
    "경찰병원", "문정", "장지", "복정", "산성", "남한산성", "단대오거리", "신흥", "수진", "모란", "태평",
    "가천대", "인천", "부천", "수원", "성남", "판교", "정자", "미금", "죽전", "수지", "광교", "안양",
    "과천", "군포", "의왕", "산본", "안산", "시흥", "광명", "평촌", "범계", "대구", "동대구", "대전",
    "서대전", "유성", "광주", "송정", "상무", "울산", "창원", "마산", "진주", "포항", "경주", "구미",
    "전주", "군산", "익산", "여수", "순천", "목포", "나주", "천안", "아산", "청주", "충주", "원주",
    "춘천", "강릉", "속초", "삼척", "동해", "제주", "서귀포", "중문", "연동", "노형", "신제주",
    # 행정·도로·방위 빈출 글자
    "동서남북", "중앙", "신구", "옛", "새", "큰", "작은", "윗", "아랫", "안", "밖", "앞", "뒤", "위", "아래",
    "상하", "좌우", "전후", "내외", "제일", "이삼사오육칠팔구십백천만", "성남", "남여", "어린이", "대부모",
    "자형제", "누나", "우리", "한빛", "햇살", "푸른", "맑은", "밝은", "가람", "다솜", "미래", "희망", "사랑",
    "평화", "자유", "정의", "행복", "건강", "안전", "편리", "쾌적", "조용", "깨끗", "아름", "고운", "예쁜",
    "높은", "낮은", "긴", "짧은", "넓은", "좁은", "둥근", "곧은", "바른", "참", "빛", "별", "달", "해", "솔",
    "숲", "꽃", "나무", "풀", "물", "불", "흙", "돌", "길", "문", "집", "마을", "동네", "고을", "나루", "다리",
    "교", "터널", "지하", "지상", "고가", "입구", "출구", "사거리", "오거리", "삼거리", "네거리", "분기점",
    "교차로", "광장", "로터리", "정류장", "주차장", "화장실", "편의점", "약국", "은행", "우체국", "경찰서",
    "소방서", "구청", "시청", "군청", "법원", "검찰", "세무서", "등기소", "역전", "앞", "건너", "옆",
    "방면", "방향", "쪽", "위치", "번지", "호", "층", "지하",
    # 자주 쓰는 행정·도로 음절(기본 자모 조합)
    "가나다라마바사아자차카타파하", "거너더러머버서어저처커퍼허", "고노도로모보소오조초코토포호",
    "구누두루무부수우주추쿠투푸후", "그느드르므브스으즈츠크트프흐", "기니디리미비시이지치키티피히",
    "갸냐댜랴먀뱌샤야쟈챠캬탸퍄햐", "겨녀뎌려며벼셔여져쳐켜텨펴혀", "교뇨됴료묘뵤쇼요죠쵸쿄툐표효",
    "규뉴듀류뮤뷰슈유쥬츄큐튜퓨휴", "그느드르므브스으즈츠크트프흐",
    # 받침 있는 흔한 지명·도로 음절
    "강객건걸검게격견결경계곡골공과관광교구국군궁권귀규균극근금급길김", "깍깔깜깡깨꼬꼭꼴꽃꿈끄끝끼",
    "낙난날남납낭낮냉넉널넘넓넷녁년념녕녹논놀농높뇌누눈눌늄늘능늦", "닥단달담답당닭댐덕던덜덤덧덩덮데덴",
    "독돈돌돔동돼되된될됨두둑둔둘둠둥뒤뒷듀득든들듬듭등디딕딘딜딤딥딩", "따딱딴딸땀땅때떠떡떤떨떼또똑똘똥",
    "라락란랄람랍랑래랙랜램랩랫랭략량려력련렬렴렵령례록론롤롬롭롱료룡루룩룬룰룸룹룻룽류륙륜률륨릉",
    "막만말맑맘맛망맞매맥맨맵맹머먹먼멀멈멋멍메멘멜멧멩며면멸명모목몫몬몰몸못몽묘무묵묶문묻물묽뭄뭇뭉미민믿밀밈밉밌밍밑",
    "박밖반받발밝밤밥방밭배백밴밸뱀뱃뱅버벅번벌범법벗벙베벡벤벨벳벵벽변별병복본볼봄봉봐봤뵈부북분불붉붐붓붕붙브블비빈빌빔빗빙빛",
    "빠빨빵빼뺄뺑뻐뻔뻗뻘뻥뽀뽑뽕뿌뿐뿔뿜뿡쁘쁜쁠쁨삐삔삘삠삥",
    "사삭산살삶삼삽상새색샌샐샘생샤샨샬샴샵샷서석선설섬섭섯성세섹센셀셈셋셍셔션셜셤셥셧셨셰소속솎손솔솜솔송솥쇄쇠쇼수숙순술숨숩숫숭숲쉬쉴쉼쉽스슨슬슭슴습슷승시식신실싫심십싱싶싸싹쌀쌈쌍쌓쌔썩썬썰썸썹써쎄쏘쏙쏟쏠쏭쑤쑥쑤쓰쓱쓴쓸씀씁씨씩씬씰씸씹씻씽",
    "아악안앉않알암압았앙앞애액앤앨앰앱앳앴앵야약얀얄얌양얕얘어억언얹얻얼얽엄업없었엉엌엎에엑엔엘엠엡엣엥여역연열엷염엽엿였영옅옆예옌옐옛오옥온올옳옴옵옷옹와왁완왈왐왑왔왕왜왼외요욕욘욜욤욥욧용우욱운울움웃웅워원월웜웠웨웬웰웸웹위윈윌윔윗윙유육윤율윰융으은을음읍응의이익인일읽잃임입있잉잊잎",
    "자작잔잘잠잡잣잤장잦재잭잰잼잿쟁저적전절젊점접젓정젖제젠젤젬젯젱져젼졍조족존졸좀좁종좋좌죄죠주죽준줄줌줍중줘줬쥐쥔쥘쥠쥬즈즉즌즐즘즙증지직진질짐집짓징짖짙짚짜짝짠짤짧짬짱째쨀쨈쨌쩍쩐쩔쩜쩝쩡쩨쪄쪼쪽쫀쫄쫌쫑쫠쫴쬐쬔쭈쭉쭌쭐쭘쭝쭤쭸쮜쮸쯔쯤쯩찌찍찐찔찜찝찡찢차착찬찮찰참찹찼창찾채책챈챌챔챕챗챘챙처척천철첨첩첫첬청체첵첸첼쳄쳅쳇쳉쳐쳤초촉촌촐촘촙촛총최쵠쵤쵬쵸추축춘출춤춥춧충춰췄췌취췬췰췸츄츈츌츔츙츠측츤츨츰츱층치칙친칠침칩칫칭",
    "카칵칸칼캄캉캐캔캘캠캡캣캥캬커컥컨컬컴컵컷컸컹케켄켈켐켓켕켜켠켤켬켰코콕콘콜콤콥콧콩콰콱콴콸쾅쾌쿄쿠쿡쿤쿨쿰쿱쿳쿵쿼퀀퀄퀘퀴퀵퀸퀼큄큅큐큔큘큠크큭큰클큼큽킁키킥킨킬킴킵킷킹",
    "타탁탄탈탐탑탓탔탕태택탠탤탬탭탯탰탱터턱턴털텀텁텃텄텅테텍텐텔템텝텟텡텨톄토톡톤톨톰톱톳통퇴툐투툭툰툴툼툽툿퉁퉤튀튄튈튐튕튜튠튤튬트특튼틀틈틉틋틔틴틸팀팁팅",
    "파팍판팔팜팝팟팠팡팰팸팹팻팼팽퍼퍽펀펄펌펍펏펐펑페펙펜펠펨펩펫펭펴편펼폄폈평폐폔폘폡포폭폰폴폼폽폿퐁표푸푹푼풀품풉풋풍퓨퓰프픈플픔픕픗피픽핀필핍핏핑",
    "하학한할함합항해핵핸햄햇했행향허헉헌헐험헙헛헝헤헥헨헬헴헵헷헹혀혁현혈혐혓혔형혜호혹혼홀홈홉홋홍화확환활황홰홱홴회획횐횔횝횡효후훅훈훌훑훔훗훙훠훤훨훼휀휘휙휜휠휨휩휫휴휵휸휼흄흉흐흑흔흘흙흠흡흣흥흩희흰흴흽히힉힌힐힘힙힛힝",
]


def charset() -> list[str]:
    chars = [chr(c) for c in range(32, 127)]
    used = {ch for s in LABEL_SAMPLES for ch in s if not (" " <= ch <= "~")}
    extra = sorted(ch for ch in used if ch not in chars)
    return chars + extra


def render_glyph(font: ImageFont.FreeTypeFont, ascent: int, descent: int, ch: str) -> tuple[int, list[str]]:
    adv = int(round(font.getlength(ch)))
    if ch == " ":
        return max(2, adv), ["0" * max(2, adv) for _ in range(ascent + descent)]
    w = max(1, adv)
    h = ascent + descent
    im = Image.new("L", (w + 4, h), 0)
    d = ImageDraw.Draw(im)
    d.text((0, 0), ch, font=font, fill=255)
    px = im.load()
    rows: list[str] = []
    for y in range(h):
        rows.append("".join("1" if px[x, y] >= THRESHOLD else "0" for x in range(w)))
    if not any("1" in r for r in rows):
        im2 = Image.new("L", (w + 8, h), 0)
        ImageDraw.Draw(im2).text((0, 0), ch, font=font, fill=255)
        px2 = im2.load()
        cols = [x for x in range(w + 8) if any(px2[x, y] >= THRESHOLD for y in range(h))]
        if cols:
            lo, hi = min(cols), max(cols)
            cw = hi - lo + 1
            rows = ["".join("1" if px2[lo + x, y] >= THRESHOLD else "0" for x in range(cw)) for y in range(h)]
            w = cw
    return w, rows


def pack_rows(w: int, rows: list[str]) -> str:
    """행 문자열(1-bit) → hex 비트열(행 우선 · MSB first · 마지막 니블은 0 채움)."""
    bits = "".join(r.ljust(w, "0")[:w] for r in rows)
    pad = (-len(bits)) % 4
    bits += "0" * pad
    hexs = []
    for i in range(0, len(bits), 4):
        hexs.append("0123456789abcdef"[int(bits[i:i + 4], 2)])
    return "".join(hexs)


def main() -> int:
    try:
        font = ImageFont.truetype(FONT_PATH, FONT_SIZE)
    except OSError as e:  # pragma: no cover
        print(f"font not found: {FONT_PATH}: {e}", file=sys.stderr)
        return 1
    ascent, descent = font.getmetrics()
    height = ascent + descent
    if height < 11:
        print(f"glyph height {height}px < 11px minimum", file=sys.stderr)
        return 1
    chars = charset()
    glyphs: dict[str, tuple[int, list[str]]] = {}
    missing: list[str] = []
    for ch in chars:
        w, rows = render_glyph(font, ascent, descent, ch)
        glyphs[ch] = (w, rows)
        if ch != " " and not any("1" in r for r in rows):
            missing.append(ch)
    if missing:
        print(f"empty glyphs: {missing}", file=sys.stderr)
        return 1

    lines: list[str] = []
    lines.append("/**")
    lines.append(" * AUTO-GENERATED by scripts/gen_label_font.py — 손으로 고치지 마세요.")
    lines.append(f" * v1.4.1 약도 라벨용 1-bit 비트맵 글리프(Noto Sans CJK KR {FONT_SIZE}px · threshold {THRESHOLD}).")
    lines.append(" * `rows`: 줄마다 '0'/'1' 문자열(1 = 밝은 픽셀). 폭은 `w`(advance px).")
    lines.append(" * v1.4.1(labelFontKoExpandV1 / mapLabelLocaleV2) — 한글 서브셋 확충 + 행을 hex 비트열로 압축 저장(PACKED)")
    lines.append(" *  하고 로드 시 rows 로 복원한다. 픽셀 데이터는 같고 파일 크기만 줄인다.")
    lines.append(" */")
    lines.append(f"export const LABEL_FONT_HEIGHT = {height}")
    lines.append("export interface LabelGlyph { w: number; rows: string[] }")
    lines.append("const PACKED: Record<string, string> = {")
    for ch in chars:
        w, rows = glyphs[ch]
        key = ch.replace("\\", "\\\\").replace("'", "\\'")
        lines.append(f"  '{key}': '{w},{pack_rows(w, rows)}',")
    lines.append("}")
    lines.append("export const LABEL_FONT: Record<string, LabelGlyph> = (() => {")
    lines.append("  const out: Record<string, LabelGlyph> = {}")
    lines.append("  for (const [ch, spec] of Object.entries(PACKED)) {")
    lines.append("    const i = spec.indexOf(',')")
    lines.append("    const w = parseInt(spec.slice(0, i), 10)")
    lines.append("    const hex = spec.slice(i + 1)")
    lines.append("    const rows: string[] = []")
    lines.append("    let bit = 0")
    lines.append("    for (let y = 0; y < LABEL_FONT_HEIGHT; y++) {")
    lines.append("      let row = ''")
    lines.append("      for (let x = 0; x < w; x++) {")
    lines.append("        const nib = parseInt(hex[bit >> 2] ?? '0', 16)")
    lines.append("        row += (nib >> (3 - (bit & 3))) & 1 ? '1' : '0'")
    lines.append("        bit++")
    lines.append("      }")
    lines.append("      rows.push(row)")
    lines.append("    }")
    lines.append("    out[ch] = { w, rows }")
    lines.append("  }")
    lines.append("  return out")
    lines.append("})()")
    lines.append("")
    OUT.write_text("\n".join(lines), encoding="utf-8")
    ko = [c for c in chars if '\uac00' <= c <= '\ud7a3']
    print(f"wrote {OUT} ({len(chars)} glyphs · ko {len(ko)} · height {height}px · {OUT.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
