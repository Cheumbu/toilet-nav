"""opening_hours 파서 단위 테스트 (unittest)."""
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from toiletnav.opening_hours import evaluate, normalize_ko_hours, parse  # noqa: E402


def dt(s: str) -> datetime:
    return datetime.fromisoformat(s)


class TestEvaluate(unittest.TestCase):
    def test_24_7(self):
        expr = "24/7"
        for t in ("2026-12-26T00:00", "2026-12-26T03:30", "2026-12-27T12:00", "2026-12-28T23:59"):
            self.assertEqual(evaluate(expr, dt(t)), "open", t)

    def test_weekday_range(self):
        expr = "Mo-Fr 09:00-18:00"
        self.assertEqual(evaluate(expr, dt("2026-12-21T08:59")), "closed")  # Mon
        self.assertEqual(evaluate(expr, dt("2026-12-21T09:00")), "open")
        self.assertEqual(evaluate(expr, dt("2026-12-25T17:59")), "open")   # Fri
        self.assertEqual(evaluate(expr, dt("2026-12-25T18:00")), "closed")
        self.assertEqual(evaluate(expr, dt("2026-12-26T10:00")), "closed")  # Sat
        self.assertEqual(evaluate(expr, dt("2026-12-27T10:00")), "closed")  # Sun

    def test_mo_su(self):
        expr = "Mo-Su 06:00-22:00"
        self.assertEqual(evaluate(expr, dt("2026-12-26T05:59")), "closed")
        self.assertEqual(evaluate(expr, dt("2026-12-26T06:00")), "open")
        self.assertEqual(evaluate(expr, dt("2026-12-26T21:59")), "open")
        self.assertEqual(evaluate(expr, dt("2026-12-26T22:00")), "closed")
        self.assertEqual(evaluate(expr, dt("2026-12-27T07:00")), "open")  # Sun

    def test_overnight_fr_sa(self):
        # 2026-12-26 is Saturday, 2026-12-25 Friday, 2026-12-27 Sunday
        expr = "Fr-Sa 20:00-02:00"
        self.assertEqual(evaluate(expr, dt("2026-12-25T19:59")), "closed")  # Fri before
        self.assertEqual(evaluate(expr, dt("2026-12-25T20:00")), "open")    # Fri night
        self.assertEqual(evaluate(expr, dt("2026-12-26T01:30")), "open")    # Sat early (Fri rule)
        self.assertEqual(evaluate(expr, dt("2026-12-26T02:00")), "closed")  # Sat 02:00 closed
        self.assertEqual(evaluate(expr, dt("2026-12-26T20:00")), "open")    # Sat night
        self.assertEqual(evaluate(expr, dt("2026-12-27T01:00")), "open")    # Sun early (Sat rule)
        self.assertEqual(evaluate(expr, dt("2026-12-27T20:00")), "closed")  # Sun night closed

    def test_overnight_midnight_end(self):
        expr = "Mo-Su 05:00-24:00"
        self.assertEqual(evaluate(expr, dt("2026-12-26T04:59")), "closed")
        self.assertEqual(evaluate(expr, dt("2026-12-26T23:59")), "open")
        self.assertEqual(evaluate(expr, dt("2026-12-27T00:00")), "closed")

    def test_off_rule(self):
        expr = "Mo-Sa 09:00-18:00; Su off"
        self.assertEqual(evaluate(expr, dt("2026-12-27T10:00")), "closed")  # Sun off
        self.assertEqual(evaluate(expr, dt("2026-12-26T10:00")), "open")
        self.assertEqual(evaluate("24/7; Su off", dt("2026-12-27T10:00")), "closed")
        self.assertEqual(evaluate("24/7; Su off", dt("2026-12-28T10:00")), "open")

    def test_unknown(self):
        for expr in (None, "", "정시", "불규칙", "PH off", "sunrise-sunset", "open",
                     "Mo-Fr sunrise-sunset", "by appointment", "09:00~18:00", "영업시작~종료"):
            self.assertEqual(evaluate(expr, dt("2026-12-26T10:00")), "unknown", repr(expr))

    def test_next_change(self):
        sch = parse("Mo-Fr 09:00-18:00")
        self.assertIsNotNone(sch)
        nxt = sch.next_change(dt("2026-12-21T10:00"))
        self.assertEqual(nxt[0], dt("2026-12-21T18:00"))
        self.assertEqual(nxt[1], "closed")


class TestKoreanNormalize(unittest.TestCase):
    def test_moe(self):
        self.assertEqual(normalize_ko_hours("상시", ""), "24/7")
        self.assertEqual(normalize_ko_hours("정시", "09:00~18:00"), "09:00-18:00")
        self.assertEqual(normalize_ko_hours("정시", "08:00-19:00+일요일폐쇄"), "08:00-19:00; Su off")
        self.assertEqual(normalize_ko_hours("정시", "(평일)09:00~18:00"), "Mo-Fr 09:00-18:00")
        self.assertEqual(normalize_ko_hours("정시", "24시간"), "24/7")
        self.assertEqual(normalize_ko_hours("정시", "00:00~24:00"), "24/7")
        self.assertIsNone(normalize_ko_hours("미개방", ""))
        self.assertIsNone(normalize_ko_hours("불규칙", ""))
        self.assertIsNone(normalize_ko_hours("정시", "8시간"))
        self.assertIsNone(normalize_ko_hours("정시", ""))

    def test_seoul_ssm_style(self):
        self.assertEqual(normalize_ko_hours("정시(09:00~18:00)|"), "09:00-18:00")
        self.assertEqual(normalize_ko_hours("정시(09:00~18:00,평일)|"), "Mo-Fr 09:00-18:00")
        self.assertEqual(normalize_ko_hours("상시(24시간)|"), "24/7")
        self.assertIsNone(normalize_ko_hours("정시(영업시작~종료)|"))
        self.assertIsNone(normalize_ko_hours("주말 10:00~17:00, 공휴일 휴관"))

    def test_jeju_style(self):
        self.assertEqual(normalize_ko_hours("상시"), "24/7")
        self.assertEqual(normalize_ko_hours("09:00~18:00"), "09:00-18:00")
        self.assertEqual(normalize_ko_hours("09:00 ~ 18:00(월-금)"), "Mo-Fr 09:00-18:00")
        self.assertIsNone(normalize_ko_hours("연중무휴"))


if __name__ == "__main__":
    unittest.main()
