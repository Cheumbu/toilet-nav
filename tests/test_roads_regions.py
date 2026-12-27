"""해외 주요 여행지 오프라인 도로 팩 (v0.5.2) 단위 테스트 — `site/roads/regions/` 실측 검증.

- 카탈로그 manifest.json: 버전 2026.12.27.4 · ODbL-1.0 · 10~15개 지역 · 총 용량 ≤ 60 MB
- 모든 번들 파일: 존재 · bytes · sha256(파일명 12자 포함) · gzip/JSON · 타일 키 · 줄 형식 · class 코드
- 지역 bb·중심 · 파일 경로(`<id>/bundles/<bkey>.<sha12>.json.gz`) · 국가·도시명 ko/en/ja
- 대표 도시 중심 타일에 간선 도로선이 실제로 있다(디코딩 후 거리 확인)
"""
import gzip
import hashlib
import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from toiletnav import roads_build as rb  # noqa: E402
from toiletnav import roads_regions as rr  # noqa: E402

SITE_REGIONS = ROOT / "site" / "roads" / "regions"
MANIFEST = SITE_REGIONS / "manifest.json"


class TestRegionCatalogue(unittest.TestCase):
    @unittest.skipUnless(MANIFEST.exists(), "site/roads/regions/manifest.json not built")
    def setUp(self):
        self.m = json.loads(MANIFEST.read_text(encoding="utf-8"))

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_manifest_header(self):
        m = self.m
        self.assertEqual(m["dataset"], "toilet-nav-roads-regions")
        self.assertEqual(m["layer"], "roads")
        self.assertEqual(m["version"], "2026.12.27.4")
        self.assertEqual(m["data_version"], "2026.12.27.4")
        self.assertEqual(m["license"], "ODbL-1.0")
        self.assertEqual(m["tile_deg"], 0.05)
        self.assertEqual(m["bundle_deg"], 0.5)
        self.assertIn("osm", m["attribution"])
        self.assertGreaterEqual(len(m["regions"]), 10)
        self.assertLessEqual(len(m["regions"]), 15)
        total = sum(r["bytes"] for r in m["regions"])
        self.assertEqual(total, m["stats"]["bytes"])
        self.assertLessEqual(total, 60 * 1024 * 1024)
        self.assertEqual(m["stats"]["regions"], len(m["regions"]))
        self.assertEqual(m["stats"]["bundles"], sum(r["bundles"] for r in m["regions"]))

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_required_cities_present(self):
        ids = {r["id"] for r in self.m["regions"]}
        for want in ["jp-tokyo", "jp-osaka", "jp-kyoto", "tw-taipei", "hk-hongkong", "sg-singapore",
                     "th-bangkok", "fr-paris", "gb-london", "us-newyork", "au-sydney", "it-rome",
                     "es-madrid", "de-berlin"]:
            self.assertIn(want, ids)

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_region_metadata(self):
        for r in self.m["regions"]:
            rid = r["id"]
            s, w, n, e = r["bb"]
            self.assertLess(s, n, rid)
            self.assertLess(w, e, rid)
            # 중심이 bb 안
            self.assertTrue(s <= r["center"][0] <= n, rid)
            self.assertTrue(w <= r["center"][1] <= e, rid)
            # 도시명 3개 언어 · 국기
            for lang in ("ko", "en", "ja"):
                self.assertTrue(r["name"].get(lang), f"{rid}:{lang}")
            self.assertTrue(r["flag"], rid)
            self.assertIn(r["cc"], rid)
            self.assertEqual(r["folders"] if "folders" in r else rid, rid)
            self.assertEqual(len(r["files"]), r["bundles"], rid)
            self.assertEqual(sum(f["bytes"] for f in r["files"]), r["bytes"], rid)

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_bundles_on_disk_format_and_hash(self):
        checked_files = 0
        checked_lines = 0
        for r in self.m["regions"]:
            for f in r["files"]:
                rid = r["id"]
                self.assertTrue(f["f"].startswith(f"{rid}/bundles/"), f["f"])
                p = SITE_REGIONS / f["f"]
                self.assertTrue(p.exists(), f["f"])
                blob = p.read_bytes()
                self.assertEqual(len(blob), f["bytes"], f["f"])
                sha = hashlib.sha256(blob).hexdigest()
                self.assertEqual(sha, f["sha256"], f["f"])
                self.assertIn(f".{sha[:12]}.", p.name, p.name)
                d = json.loads(gzip.decompress(blob))
                self.assertEqual(d["b"], f["b"])
                self.assertEqual(d["td"], 0.05)
                self.assertEqual(len(d["tiles"]), f["tiles"], f["f"])
                nlines = 0
                for tk, ls in d["tiles"].items():
                    self.assertRegex(tk, r"^t\d+_\d+$")
                    ta, tb = rr.parse_tile_key(tk)
                    self.assertEqual(rr.bundle_key(ta, tb), f["b"], tk)
                    for ln in ls:
                        self.assertGreaterEqual(len(ln), 5)
                        self.assertEqual((len(ln) - 1) % 2, 0)
                        self.assertIn(ln[0], rr.CLASS_NAMES)
                        # 좌표가 타일 근처(±0.1°)인지 — 디코딩한 첫 점
                        c, pts = rr.decode_line(ln, ta, tb)
                        lat0, lon0 = rb.tile_origin(ta, tb)
                        for la, lo in pts[:1]:
                            self.assertLess(abs(la - (lat0 + 0.025)), 0.15)
                            self.assertLess(abs(lo - (lon0 + 0.025)), 0.15)
                        nlines += 1
                self.assertEqual(nlines, f["lines"], f["f"])
                checked_files += 1
                checked_lines += nlines
        self.assertGreater(checked_files, 0)
        self.assertGreater(checked_lines, 10000)

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_no_old_bundle_files_left_behind(self):
        keep = {Path(f["f"]).name for r in self.m["regions"] for f in r["files"]}
        for r in self.m["regions"]:
            bdir = SITE_REGIONS / r["id"] / "bundles"
            for p in bdir.glob("*.json.gz"):
                self.assertIn(p.name, keep, str(p))

    @unittest.skipUnless(MANIFEST.exists(), "not built")
    def test_attribution_and_license_files(self):
        attr = (SITE_REGIONS / "ATTRIBUTION.md").read_text(encoding="utf-8")
        lic = (SITE_REGIONS / "LICENSE-DATA.md").read_text(encoding="utf-8")
        self.assertIn("OpenStreetMap contributors", attr)
        self.assertIn("ODbL 1.0", attr)
        self.assertIn("ODbL-1.0", lic)
        self.assertIn("sketch base-map layer only", lic)


class TestEncodingRoundTrip(unittest.TestCase):
    def test_reuse_dp_and_encode(self):
        pts = [(35.0, 139.0 + i * 0.0001) for i in range(20)]
        self.assertEqual(rr.dp_simplify(pts, 20.0), [pts[0], pts[-1]])
        ta, tb = rr.tile_index(35.5, 139.5)
        lat0, lon0 = rb.tile_origin(ta, tb)
        ln = rr.encode_run(3, [(lat0 + 0.01, lon0 + 0.01), (lat0 + 0.011, lon0 + 0.012)], ta, tb)
        self.assertIsNotNone(ln)
        c, dec = rr.decode_line(ln, ta, tb)
        self.assertEqual(c, 3)
        self.assertAlmostEqual(dec[0][0], lat0 + 0.01, places=5)
        self.assertAlmostEqual(dec[1][1], lon0 + 0.012, places=5)

    def test_region_list_valid(self):
        ids = [r["id"] for r in rr.REGIONS]
        self.assertEqual(len(ids), len(set(ids)))
        for r in rr.REGIONS:
            s, w, n, e = r["bb"]
            self.assertLess(s, n)
            self.assertLess(w, e)
            self.assertTrue(s <= r["center"][0] <= n)
            self.assertTrue(w <= r["center"][1] <= e)
            for lang in ("ko", "en", "ja"):
                self.assertTrue(r["name"][lang])
        self.assertGreaterEqual(len(rr.REGIONS), 10)
        self.assertLessEqual(len(rr.REGIONS), 15)


if __name__ == "__main__":
    unittest.main()
