"""opening_hours 간단 파서·평가기.

지원 범위:
  - 24/7
  - 요일 + 시간 범위: "Mo-Fr 09:00-18:00", "Mo-Su 06:00-22:00", "Mo,We,Fr 09:00-12:00"
  - 자정 넘김: "Fr-Sa 20:00-02:00" (시작 요일 기준으로 다음 날 종료 시각까지 열림)
  - 닫힘 규칙: "Su off", "24/7; Su off"
  - 규칙 여러 개는 ';' 로 구분, 뒤 규칙이 앞 규칙을 덮어쓴다.

해석할 수 없는 값(PH off, sunrise-sunset, "영업시작~종료", "정시", 불규칙 등)은
None → 호출부에서 "미상(unknown)"으로 표시한다. 추정하지 않는다.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta

DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
_DAY_IX = {d: i for i, d in enumerate(DAYS)}
_DAY_KO = {"월": 0, "화": 1, "수": 2, "목": 3, "금": 4, "토": 5, "일": 6}
_DAY_KO_LONG = {"월요일": 0, "화요일": 1, "수요일": 2, "목요일": 3, "금요일": 4, "토요일": 5, "일요일": 6}

_DAY_TOKEN = r"(?:Mo|Tu|We|Th|Fr|Sa|Su)"
_DAY_SPEC = rf"{_DAY_TOKEN}(?:\s*[-–]\s*{_DAY_TOKEN})?(?:\s*,\s*{_DAY_TOKEN}(?:\s*[-–]\s*{_DAY_TOKEN})?)*"
_TIME = r"(\d{1,2}):(\d{2})"
_RANGE = rf"{_TIME}\s*-\s*{_TIME}"
_RE_DAYS = re.compile(rf"^({_DAY_SPEC})\s*(.*)$")
_RE_RANGE_LIST = re.compile(rf"^{_RANGE}(?:\s*,\s*{_RANGE})*$")


class UnsupportedHours(ValueError):
    pass


@dataclass
class TimeRange:
    start: int          # 분(0..1440)
    end: int            # 분(0..1440). end<=start 이면 자정 넘김
    overnight: bool = field(init=False)

    def __post_init__(self) -> None:
        self.overnight = self.end <= self.start


@dataclass
class Rule:
    days: frozenset[int]
    ranges: list[TimeRange]
    closed: bool = False


@dataclass
class Schedule:
    rules: list[Rule]

    def matches(self, rule: Rule, wd: int, minute: int) -> bool:
        """wd: 0=Mon..6=Sun, minute: 0..1439"""
        if rule.closed:
            return wd in rule.days and bool(rule.ranges and _in_rule_range(rule, wd, minute))
        for tr in rule.ranges:
            if not tr.overnight:
                if wd in rule.days and tr.start <= minute < tr.end:
                    return True
            else:
                # 시작 요일 당일의 start 이후, 또는 다음 날 새벽 end 이전
                if wd in rule.days and minute >= tr.start:
                    return True
                if ((wd - 1) % 7) in rule.days and minute < tr.end:
                    return True
        return False

    def state_at(self, dt: datetime) -> str:
        wd = dt.weekday()
        minute = dt.hour * 60 + dt.minute
        state = "closed"
        for rule in self.rules:
            if self.matches(rule, wd, minute):
                state = "closed" if rule.closed else "open"
        return state

    def next_change(self, dt: datetime, max_days: int = 8) -> tuple[datetime, str] | None:
        """다음 상태 전환 시각(분 단위)과 그때 상태. 최대 max_days 일 탐색."""
        cur = self.state_at(dt)
        probe = dt.replace(second=0, microsecond=0)
        limit = probe + timedelta(days=max_days)
        while probe < limit:
            probe += timedelta(minutes=1)
            st = self.state_at(probe)
            if st != cur:
                return probe, st
        return None


def _parse_days(spec: str) -> set[int]:
    out: set[int] = set()
    for part in spec.split(","):
        part = part.strip()
        if "-" in part or "–" in part:
            a, b = re.split(r"[-–]", part)
            a, b = _DAY_IX[a.strip()], _DAY_IX[b.strip()]
            if a <= b:
                out.update(range(a, b + 1))
            else:  # 예: Fr-Mo
                out.update(list(range(a, 7)) + list(range(0, b + 1)))
        else:
            out.add(_DAY_IX[part.strip()])
    return out


def _parse_ranges(text: str) -> list[TimeRange]:
    ranges: list[TimeRange] = []
    for m in re.finditer(rf"{_TIME}\s*-\s*{_TIME}", text):
        sh, sm, eh, em = (int(x) for x in m.groups())
        if sh > 24 or eh > 24 or sm > 59 or em > 59:
            raise UnsupportedHours("time out of range")
        start = sh * 60 + sm
        end = eh * 60 + em
        if start == 1440:
            raise UnsupportedHours("start 24:00")
        if end == 0 and eh == 0 and em == 0:
            end = 1440  # 00:00 종료 = 자정
        ranges.append(TimeRange(start, end))
    return ranges


def _in_rule_range(rule: Rule, wd: int, minute: int) -> bool:
    for tr in rule.ranges:
        if not tr.overnight and tr.start <= minute < tr.end:
            return True
        if tr.overnight and minute >= tr.start:
            return True
    return False


def parse(expr: str | None) -> Schedule | None:
    """opening_hours 문자열 → Schedule. 해석 불가/빈 값이면 None."""
    if expr is None:
        return None
    text = str(expr).strip()
    if not text:
        return None
    # PH(공휴일)·일출/일몰·자유서술(open/closed)은 해석하지 않는다 → 미상
    if re.search(r"\bPH\b", text) or re.search(r"sunrise|sunset|dawn|dusk", text, re.I) \
            or re.search(r"\b(open|closed)\b", text, re.I):
        return None
    try:
        return _parse_rules(text)
    except UnsupportedHours:
        return None


def _parse_rules(text: str) -> Schedule:
    rules: list[Rule] = []
    parts = [p.strip() for p in text.split(";") if p.strip()]
    if not parts:
        raise UnsupportedHours("empty")
    for part in parts:
        if part in ("24/7", "24x7"):
            rules.append(Rule(frozenset(range(7)), [TimeRange(0, 1440)]))
            continue
        m = _RE_DAYS.match(part)
        days: set[int] = set(range(7))
        rest = part
        if m and re.match(rf"^{_DAY_TOKEN}", part):
            days = _parse_days(m.group(1))
            rest = m.group(2).strip()
        if rest in ("24/7", ""):
            if rest == "24/7":
                rules.append(Rule(frozenset(days), [TimeRange(0, 1440)]))
            else:
                raise UnsupportedHours(f"no time in rule: {part!r}")
            continue
        if re.fullmatch(r"(off|closed)", rest, re.I):
            rules.append(Rule(frozenset(days), [TimeRange(0, 1440)], closed=True))
            continue
        # 시간 범위만 있는지 확인(해석 못 하는 수식어가 남으면 미상)
        cleaned = rest
        if not _RE_RANGE_LIST.match(cleaned):
            raise UnsupportedHours(f"unsupported rule: {part!r}")
        ranges = _parse_ranges(cleaned)
        if not ranges:
            raise UnsupportedHours("no ranges")
        rules.append(Rule(frozenset(days), ranges))
    if not rules:
        raise UnsupportedHours("no rules")
    return Schedule(rules)


def evaluate(expr: str | None, dt: datetime) -> str:
    """'open' | 'closed' | 'unknown'."""
    sch = parse(expr)
    if sch is None:
        return "unknown"
    return sch.state_at(dt)


# ---------------------------------------------------------------------------
# 한국 공공데이터 자유서술 개방시간 → opening_hours 구문 정규화
# ---------------------------------------------------------------------------
_KO_RE_TIME = re.compile(r"(\d{1,2})\s*[:시]\s*(\d{2})?\s*[~\-–]\s*(\d{1,2})\s*[:시]\s*(\d{2})?")
_KO_CLOSED = {
    "토요일": "Sa", "일요일": "Su", "월요일": "Mo", "화요일": "Tu",
    "수요일": "We", "목요일": "Th", "금요일": "Fr",
    "토": "Sa", "일": "Su", "월": "Mo", "화": "Tu", "수": "We", "목": "Th", "금": "Fr",
}


def normalize_ko_hours(raw: str | None, detail: str | None = None) -> str | None:
    """한국 공공데이터 개방시간(자유서술)을 opening_hours 구문으로.

    확실한 패턴만 변환, 불확실하면 None(미상). 임의 추정 금지.
    """
    texts = [t.strip() for t in (raw, detail) if t and str(t).strip()]
    if not texts:
        return None
    joined = " ".join(texts)
    flat = joined.replace(" ", "")

    if any(k in flat for k in ("24시간", "24시", "00:00~24:00", "00:00-24:00", "상시개방", "연중무휴24")):
        return "24/7"
    if flat in ("상시", "상시(24시간)|", "상시(24시간)") or flat.startswith("상시(") and "24시간" in flat:
        return "24/7"
    if "미개방" in flat or "불규칙" in flat:
        return None
    if flat in ("정시", "정시|", "기타", "기타|"):
        return None

    weekday_only = False
    if "평일" in flat or "월-금" in flat or "월~금" in flat or "월~토" in flat and False:
        weekday_only = True

    closed_days: list[str] = []
    for m in re.finditer(r"([월화수목금토일])요일폐쇄|폐쇄:?([월화수목금토일])요일", flat):
        d = m.group(1) or m.group(2)
        code = _KO_CLOSED.get(d + "요일")
        if code and code not in closed_days:
            closed_days.append(code)
    if "공휴일" in flat or "둘째" in flat or "넷째" in flat:
        # 공휴일·격주 휴관은 모델링하지 않음 → 규칙 전체 미상 처리(부분 추정 금지)
        return None

    m = _KO_RE_TIME.search(joined)
    if not m:
        return None
    sh = int(m.group(1)); sm = int(m.group(2) or 0)
    eh = int(m.group(3)); em = int(m.group(4) or 0)
    if not (0 <= sh <= 24 and 0 <= eh <= 24 and sm < 60 and em < 60):
        return None
    if sh == 24 or (sh == 0 and eh == 0):
        return None
    if sh == 0 and eh == 24 and sm == 0 and em == 0:
        return "24/7"
    time_part = f"{sh:02d}:{sm:02d}-{eh:02d}:{em:02d}"
    if weekday_only:
        time_part = f"Mo-Fr {time_part}"
    rules = [time_part]
    if closed_days:
        rules.append(f"{','.join(closed_days)} off")
    return "; ".join(rules)


def normalize_ko_closed_days(tokens: list[str]) -> tuple[list[str], bool]:
    """휴관일 목록([토요일, 일요일, 공휴일...]) → (요일 코드 목록, 미지원 항목 포함 여부)."""
    codes: list[str] = []
    unsupported = False
    for tok in tokens:
        t = tok.strip()
        if not t:
            continue
        if t in _DAY_KO_LONG:
            code = DAYS[_DAY_KO_LONG[t]]
            if code not in codes:
                codes.append(code)
        elif t in _KO_CLOSED and (t + "요일") in _DAY_KO_LONG:
            code = _KO_CLOSED[t + "요일"]
            if code not in codes:
                codes.append(code)
        else:
            unsupported = True
    return codes, unsupported
