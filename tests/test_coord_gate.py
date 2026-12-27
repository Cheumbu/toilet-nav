"""좌표·시간대 게이트 테스트 — 부패 좌표(원천 오기) 격리와 국가 bbox 면적 상한."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from toiletnav import coord_gate  # noqa: E402


def rec(id_, lat, lon, tz="Asia/Seoul", refs=None):
    return {"id": id_, "lat": lat, "lon": lon, "timezone": tz,
            "name": id_, "source_refs": refs if refs is not None else [id_]}


class CoordinateGateTest(unittest.TestCase):
    def test_good_records_pass(self):
        good = [
            rec("pub:seoul-ssm:rest2025_0448", 37.5457315, 127.1412225),
            rec("pub:seoul-oa22586:290041", 37.4405653, 126.9075272),
            rec("pub:seoul-metro:1", 37.556878, 126.972578),
            rec("pub:jeju:PT0001", 33.484509, 126.500513),
            rec("pub:jeju:PT0289", 33.9623194, 126.2896183),      # 추자도(제주시 추자면)
            rec("pub:busan-dongnae:1", 35.217962, 129.073619),
            rec("pub:busan-galmaetgil:1", 35.14, 129.05),
            rec("moe:1", 36.5, 127.5),
            rec("osm:n1", 48.8566, 2.3522, "Europe/Paris"),        # OSM 은 접두 규칙 없음
        ]
        for r in good:
            self.assertEqual(coord_gate.check_record(r), [], r["id"])

    def test_audit_corrupted_records_are_dropped(self):
        bad = [
            rec("pub:seoul-metro:15", 57.580037, 127.044727, "Asia/Yakutsk",
                ["moe:202430500000100039", "pub:seoul-metro:15"]),   # 청량리역
            rec("pub:seoul-metro:38", 57.5006744, 127.0364694, "Asia/Yakutsk",
                ["moe:202232200000100159", "pub:seoul-metro:38"]),   # 역삼역
            rec("pub:jeju:PT0056", 66.504444, 126.5351724, "Asia/Yakutsk"),  # 제주 문화예술진흥원
        ]
        kept, dropped, counts = coord_gate.filter_records(bad + [rec("pub:seoul-ssm:x", 37.55, 126.99)])
        self.assertEqual(len(kept), 1)
        self.assertEqual(len(dropped), 3)
        self.assertEqual(counts["dropped_records"], 3)
        ids = {d["id"] for d in dropped}
        self.assertEqual(ids, {"pub:seoul-metro:15", "pub:seoul-metro:38", "pub:jeju:PT0056"})

    def test_more_source_typos_are_dropped(self):
        # 원천 CSV 자릿수 오기 — 서울/제주/동래구 상자 밖
        bad = [
            rec("pub:seoul-metro:143", 36.344485, 126.875648),   # 송정역 5호선 (강서구 → 실제 ~37.56)
            rec("pub:jeju:PT0073", 37.5002142, 126.5322175),     # 제주시청 시민화장실 (→ 33.50)
            rec("pub:jeju:PT0218", 37.5599068, 126.7299129),     # 목지코지 (→ 33.55)
            rec("pub:jeju:PT0286", 33.0091123, 126.34013),       # 횡간도2 (→ 34.009)
            rec("pub:busan-dongnae:40", 35.362703, 128.920499),  # 부산원동역 (→ 동래구)
            rec("pub:busan-dongnae:84", 37.5587828, 126.8100743),  # 동래구보건소 (→ 35.2, 129.08)
        ]
        kept, dropped, _ = coord_gate.filter_records(bad)
        self.assertEqual(kept, [])
        self.assertEqual(len(dropped), 6)

    def test_timezone_mismatch_is_dropped_even_inside_box(self):
        r = rec("pub:seoul-ssm:x", 37.55, 126.99, "Asia/Tokyo")
        reasons = coord_gate.check_record(r)
        self.assertTrue(any("timezone" in x for x in reasons))

    def test_region_bbox_area_cap(self):
        # kr 상자를 부패 좌표로 늘린 경우(66.5°N) → 상한 초과로 실패
        polluted = {"kr": {"packs": [{"bb": [37.5502, 124.7433, 66.5044, 129.1174]}]}}
        issues = coord_gate.check_region_bboxes(polluted)
        self.assertEqual([i["region"] for i in issues], ["kr"])

        fixed = {"kr": {"packs": [
            {"bb": [33.0091, 125.0961, 35.199, 129.1242]},
            {"bb": [35.151, 126.2855, 36.6558, 129.5772]},
            {"bb": [36.6512, 126.1393, 37.5982, 130.9129]},
            {"bb": [37.5502, 124.7433, 37.6, 129.1174]},
        ]}}
        self.assertEqual(coord_gate.check_region_bboxes(fixed), [])

        # 해외 영토로 정당하게 큰 프랑스·미국은 예외
        big = {"fr": {"packs": [{"bb": [-49.48, -152.24, 51.08, 168.03]}]},
               "us": {"packs": [{"bb": [-14.32, -170.72, 68.63, 145.82]}]}}
        self.assertEqual(coord_gate.check_region_bboxes(big), [])


if __name__ == "__main__":
    unittest.main()
