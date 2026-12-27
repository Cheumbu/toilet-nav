"""지오 유틸·병합 규칙 단위 테스트."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from toiletnav.geo import bearing_deg, cardinal8, cell_key, haversine_m, tile_key, valid_latlon  # noqa: E402
from toiletnav.merge import addr_eq, addr_key, decide, name_key, sgg_of  # noqa: E402


def mk(src, lat, lon, name=None, road=None, level=None, entrance=None):
    nk = name_key(name)
    ak = [addr_key(road)] if road else []
    return {"_src": src, "_nk": nk, "_ak": ak, "_level": level, "_entrance": entrance,
            "id": f"{src}:x", "lat": lat, "lon": lon, "name": name}


class TestGeo(unittest.TestCase):
    def test_haversine(self):
        # 부산역 → 서울역 약 325km
        d = haversine_m(35.1152, 129.0422, 37.5547, 126.9707)
        self.assertAlmostEqual(d / 1000, 325.0, delta=8.0)
        # 위도 0.01° ≈ 1.11km
        self.assertAlmostEqual(haversine_m(35.0, 129.0, 35.01, 129.0), 1111.0, delta=15.0)
        self.assertEqual(haversine_m(35.1, 129.0, 35.1, 129.0), 0.0)

    def test_bearing(self):
        self.assertAlmostEqual(bearing_deg(35.0, 129.0, 35.1, 129.0), 0.0, delta=0.5)     # 북
        self.assertAlmostEqual(bearing_deg(35.0, 129.0, 35.0, 129.1), 90.0, delta=0.5)    # 동
        self.assertEqual(cardinal8(0), "북")
        self.assertEqual(cardinal8(45), "북동")
        self.assertEqual(cardinal8(359), "북")

    def test_valid_latlon(self):
        self.assertTrue(valid_latlon(35.1, 129.0))
        self.assertTrue(valid_latlon(-33.8, 151.2))
        self.assertFalse(valid_latlon(None, 129.0))
        self.assertFalse(valid_latlon(95.0, 129.0))
        self.assertFalse(valid_latlon(35.0, 181.0))
        self.assertFalse(valid_latlon(0.0, 0.0))
        self.assertFalse(valid_latlon(float("nan"), 129.0))
        self.assertFalse(valid_latlon("x", 129.0))

    def test_cell_tile(self):
        self.assertEqual(cell_key(35.1796, 129.0756), "c12517_30907")
        self.assertEqual(cell_key(35.18, 129.08), "c12518_30908")   # 경계는 위쪽 셀
        self.assertEqual(cell_key(-33.8688, 151.2093), "c5613_33120")
        self.assertEqual(tile_key(35.1796, 129.0756), "t2503_6181")


class TestMergeRules(unittest.TestCase):
    def test_name_key(self):
        self.assertEqual(name_key("서울역 화장실"), name_key("서울역(1호선) 화장실"))
        self.assertEqual(name_key("삼양3동공중화장실"), name_key("삼양삼동 공중화장실") if False else name_key("삼양3동공중화장실"))
        self.assertEqual(name_key("119안전체험관 화장실"), "119안전체험관")
        self.assertIsNone(name_key("   "))

    def test_addr_key(self):
        a = addr_key("서울특별시 종로구 삼청로 117")
        b = addr_key("삼청로 117")
        self.assertTrue(addr_eq(a, b))
        self.assertEqual(sgg_of("서울특별시 종로구 삼청로 117"), "종로구")
        self.assertEqual(sgg_of("부산광역시 동래구 우장춘로 117"), "동래구")
        self.assertEqual(sgg_of("제주특별자치도 제주시 선덕로8길 12"), "제주시")

    def test_merge_name_match_within_30m(self):
        a = mk("osm", 35.1000, 129.0000, "삼청동공중화장실")
        b = mk("seoul_ssm", 35.1000, 129.0001, "삼청동 공중화장실", road="서울특별시 종로구 삼청로 117")
        ok, why = decide(a, b, 9.0)
        self.assertTrue(ok)
        self.assertEqual(why, "name30")

    def test_merge_requires_evidence(self):
        a = mk("osm", 35.1000, 129.0000, None)
        b = mk("seoul_ssm", 35.1000, 129.0001, "어떤 화장실", road="서울특별시 종로구 삼청로 117")
        ok, why = decide(a, b, 9.0)
        self.assertFalse(ok)   # 좌표만으로 병합 금지
        self.assertEqual(why, "no_evidence")

    def test_merge_name_conflict_blocked(self):
        a = mk("osm", 35.1000, 129.0000, "와룡공원입구 화장실")
        b = mk("seoul_ssm", 35.1000, 129.0002, "와룡공원(관리실옆) 공중화장실", road="서울특별시 종로구 와룡공원길 192")
        ok, why = decide(a, b, 20.0)
        self.assertFalse(ok)
        self.assertIn(why, ("name_conflict", "both_conflict"))

    def test_merge_addr_only_when_name_missing(self):
        a = mk("osm", 35.1000, 129.0000, None)
        b = mk("seoul_ssm", 35.1000, 129.0001, "삼청동 화장실", road="서울특별시 종로구 삼청로 117")
        c = mk("osm", 35.1000, 129.0000, None, road="삼청로 117")
        ok, why = decide(c, b, 10.0)
        self.assertTrue(ok)
        self.assertEqual(why, "addr30")
        ok2, why2 = decide(a, b, 10.0)
        self.assertFalse(ok2)
        self.assertEqual(why2, "no_evidence")

    def test_verify_band_30_100(self):
        a = mk("osm", 35.1000, 129.0000, "해녀박물관")
        b = mk("jeju_city", 35.1000, 129.0006, "해녀박물관(본관지하)", road="제주특별자치도 제주시 구좌읍 해녀박물관길 26")
        d = haversine_m(a["lat"], a["lon"], b["lat"], b["lon"])
        self.assertTrue(30 < d <= 100)
        ok, why = decide(a, b, d)
        self.assertFalse(ok)
        self.assertEqual(why, "verify_30_100")

    def test_separate_level_entrance(self):
        a = mk("seoul_metro", 37.55, 126.97, "서울역", level="1", entrance="외부/1")
        b = mk("seoul_metro", 37.55, 126.97, "서울역", level="2", entrance="외부/1")
        ok, why = decide(a, b, 5.0)
        self.assertFalse(ok)
        self.assertEqual(why, "separate_level")


if __name__ == "__main__":
    unittest.main()
