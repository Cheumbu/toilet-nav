"""한국 간선 roads 팩 단위 테스트 — DP 단순화·인코딩 왕복·번들 키·빌드 산출물."""
import gzip
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from toiletnav import roads_build as rb  # noqa: E402


class TestDpSimplify(unittest.TestCase):
    def test_collinear_points_collapse(self):
        pts = [(35.0, 129.0 + i * 0.0001) for i in range(20)]   # 동쪽으로 일직선
        out = rb.dp_simplify(pts, 20.0)
        self.assertEqual(out, [pts[0], pts[-1]])

    def test_bend_kept_and_small_wiggle_dropped(self):
        # 100m 동진 후 북으로 30m 꺾이는 점 → 허용오차 20m 에서 꺾임 유지
        a = (35.00000, 129.00000)
        b = (35.00000, 129.00100)   # 약 91m 동쪽
        c = (35.00027, 129.00100)   # 약 30m 북쪽
        out = rb.dp_simplify([a, b, c], 20.0)
        self.assertIn(b, out)
        # 5m 정도의 잔물결은 제거
        pts = [a, b, (b[0] + 0.00004, b[1] + 0.00002), c]
        out2 = rb.dp_simplify(pts, 20.0)
        self.assertNotIn((b[0] + 0.00004, b[1] + 0.00002), out2)

    def test_short_input_unchanged(self):
        self.assertEqual(rb.dp_simplify([(35.0, 129.0)], 20.0), [(35.0, 129.0)])
        p = [(35.0, 129.0), (35.001, 129.001)]
        self.assertEqual(rb.dp_simplify(p, 20.0), p)


class TestEncoding(unittest.TestCase):
    def test_round_trip(self):
        ta, tb = 2503, 6181
        lat0, lon0 = rb.tile_origin(ta, tb)
        pts = [(lat0 + 0.00123, lon0 + 0.00234), (lat0 + 0.00199, lon0 + 0.00301),
               (lat0 + 0.00250, lon0 + 0.00200)]
        ln = rb.encode_run(4, pts, ta, tb)
        self.assertIsNotNone(ln)
        self.assertEqual(ln[0], 4)
        c, dec = rb.decode_line(ln, ta, tb)
        self.assertEqual(c, 4)
        for (a, b), (x, y) in zip(pts, dec):
            self.assertAlmostEqual(a, x, places=5)
            self.assertAlmostEqual(b, y, places=5)

    def test_encode_needs_two_distinct_points(self):
        ta, tb = 2503, 6181
        lat0, lon0 = rb.tile_origin(ta, tb)
        self.assertIsNone(rb.encode_run(1, [(lat0 + 0.01, lon0 + 0.01), (lat0 + 0.01, lon0 + 0.01)], ta, tb))
        ln = rb.encode_run(1, [(lat0 + 0.01, lon0 + 0.01), (lat0 + 0.011, lon0 + 0.01)], ta, tb)
        self.assertEqual(len(ln), 5)   # [class, x0, y0, dx1, dy1]

    def test_bundle_key_and_origin(self):
        from toiletnav.geo import tile_index
        ta, tb = tile_index(35.1152, 129.0422)   # 부산역
        self.assertEqual(rb.bundle_key(ta, tb), "b250_618")
        ta2, tb2 = tile_index(37.5759, 126.9769)  # 광화문
        self.assertEqual(rb.bundle_key(ta2, tb2), "b255_613")
        self.assertEqual(rb.tile_origin(2500, 6180), (35.0, 129.0))

    def test_class_codes(self):
        self.assertEqual(rb.HIGHWAY_CLASS["motorway"], 1)
        self.assertEqual(rb.HIGHWAY_CLASS["tertiary"], 5)
        self.assertEqual(rb.HIGHWAY_CLASS["primary_link"], 13)
        self.assertNotIn("residential", rb.HIGHWAY_CLASS)
        self.assertNotIn("footway", rb.HIGHWAY_CLASS)


SITE_ROADS = Path(__file__).resolve().parents[1] / "site" / "roads" / "kr"


class TestBuiltRoadsIfPresent(unittest.TestCase):
    def _dir(self) -> Path:
        # Published location first (site/roads/kr), then the local build output (dist/roads/kr).
        return SITE_ROADS if (SITE_ROADS / "manifest.json").exists() else rb.OUT_DIR

    def test_manifest(self):
        out_dir = self._dir()
        p = out_dir / "manifest.json"
        if not p.exists():
            self.skipTest("roads/kr not built")
        m = json.loads(p.read_text(encoding="utf-8"))
        self.assertEqual(m["dataset"], "toilet-nav-roads")
        self.assertEqual(m["license"], "ODbL-1.0")
        self.assertEqual(m["tile_deg"], 0.05)
        self.assertEqual(m["bundle_deg"], 0.5)
        self.assertIn("osm", m["attribution"])
        self.assertEqual(m["stats"]["bundles"], len(m["bundles"]))
        self.assertLessEqual(m["stats"]["bundle_bytes"], 11_400_000)
        # 첫 번들 gzip/JSON·해시 형식
        b = m["bundles"][0]
        blob = (out_dir / b["f"]).read_bytes()
        self.assertEqual(len(blob), b["bytes"])
        d = json.loads(gzip.decompress(blob))
        self.assertEqual(d["b"], b["b"])


if __name__ == "__main__":
    unittest.main()
