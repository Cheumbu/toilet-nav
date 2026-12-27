"""글로벌 공간 인덱스(geoindex, v0.5.0) 게시물 정합성 테스트.

`site/odbl/geoindex.<sha12>.json.gz` 와 `manifest.geoindex`·지역 인덱스·팩 `tiles` 가 서로 맞는지,
그리고 0.25° 셀 계산이 앱(`app/src/data/geoindex.ts`)과 같은 규칙인지 확인한다.
"""
import gzip
import hashlib
import importlib.util
import json
import math
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ODBL = ROOT / "site" / "odbl"
GRID = 0.25
FACTOR = int(round(GRID / 0.05))  # 5


def _load_gen():
    spec = importlib.util.spec_from_file_location("gen_geoindex", ROOT / "scripts" / "gen_geoindex.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestGeoindexPublished(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((ODBL / "manifest.json").read_text(encoding="utf-8"))
        cls.meta = cls.manifest["geoindex"]
        cls.path = ODBL / cls.meta["file"]
        cls.blob = cls.path.read_bytes()
        cls.raw = gzip.decompress(cls.blob)
        cls.geo = json.loads(cls.raw)

    def test_manifest_geoindex_metadata(self):
        m, meta = self.manifest, self.meta
        self.assertEqual(m["version"], "2026.12.27.3")
        self.assertEqual(m["data_version"], m["version"])
        self.assertEqual(self.geo["version"], m["version"])
        self.assertEqual(self.geo["grid_deg"], GRID)
        self.assertEqual(self.geo["layer"], "odbl")
        self.assertEqual(self.geo["license"], "ODbL-1.0")
        self.assertEqual(meta["grid_deg"], GRID)
        self.assertEqual(meta["bytes"], len(self.blob))
        self.assertEqual(meta["sha256"], hashlib.sha256(self.blob).hexdigest())
        # 내용 해시 파일명 — 앱이 SHA-256 앞 12자와 대조한다
        self.assertEqual(Path(meta["file"]).name, f"geoindex.{meta['sha256'][:12]}.json.gz")
        self.assertEqual(meta["packs"], len(self.geo["packs"]))
        self.assertEqual(meta["cells"], len(self.geo["cells"]))
        self.assertEqual(meta["pack_refs"], sum(len(v.split(",")) for v in self.geo["cells"].values()))

    def test_pack_table_matches_region_indexes(self):
        listed = {(p[0], p[1]): p for p in self.geo["packs"]}
        n = 0
        for cc, entry in self.manifest["regions"].items():
            idx = json.loads((ODBL / entry["index"]).read_text(encoding="utf-8"))
            for p in idx["packs"]:
                key = (cc, p["p"])
                self.assertIn(key, listed)
                row = listed[key]
                self.assertEqual(row[2], p["f"])
                self.assertEqual(row[3], p["b"])
                self.assertEqual(row[4], p["n"])
                self.assertEqual(row[5], [round(float(x), 4) for x in p["bb"]])
                n += 1
        self.assertEqual(n, len(self.geo["packs"]))
        self.assertEqual(n, self.manifest["stats"]["packs"])

    def test_cells_equal_pack_tiles_rebuild(self):
        """모든 팩의 0.05° tiles 를 0.25° 셀로 접은 결과가 게시한 cells 와 같아야 한다."""
        by_key = {(p[0], p[1]): i for i, p in enumerate(self.geo["packs"])}
        rebuilt: dict[str, set[int]] = {}
        for cc, entry in self.manifest["regions"].items():
            idx = json.loads((ODBL / entry["index"]).read_text(encoding="utf-8"))
            for p in idx["packs"]:
                i = by_key[(cc, p["p"])]
                d = json.loads(gzip.open(ODBL / "regions" / cc / p["f"], "rb").read())
                for tk in d.get("tiles", []):
                    a, b = (int(x) for x in tk[1:].split("_"))
                    rebuilt.setdefault(f"{a // FACTOR}_{b // FACTOR}", set()).add(i)
        published = {k: {int(x) for x in v.split(",")} for k, v in self.geo["cells"].items()}
        self.assertEqual(set(published), set(rebuilt))
        self.assertEqual(published, rebuilt)

    def test_gen_script_stats_match(self):
        gen = _load_gen()
        built = gen.build_geoindex(ODBL)
        self.assertEqual(built["cells"], self.geo["cells"])
        self.assertEqual(built["packs"], self.geo["packs"])
        st = built["stats"]
        self.assertEqual(st["packs"], self.meta["packs"])
        self.assertEqual(st["cells"], self.meta["cells"])
        self.assertEqual(st["pack_refs"], self.meta["pack_refs"])
        self.assertEqual(st["max_packs_per_cell"], self.meta["max_packs_per_cell"])
        self.assertLessEqual(st["max_packs_per_cell"], 4)

    def test_cell_lookup_samples(self):
        """앱 규칙: row=floor((lat+90)/0.25), col=floor((lon+180)/0.25) → 셀 값은 팩 인덱스."""
        packs = self.geo["packs"]

        def cell(lat, lon):
            r = math.floor((lat + 90) / GRID)
            c = math.floor((lon + 180) / GRID)
            v = self.geo["cells"].get(f"{r}_{c}")
            return [packs[int(i)] for i in v.split(",")] if v else []

        seoul = cell(37.5665, 126.978)
        self.assertTrue(any(p[0] == "kr" for p in seoul))
        paris = cell(48.8566, 2.3522)
        self.assertTrue(any(p[0] == "fr" for p in paris))
        hk = cell(22.2783, 114.1747)
        self.assertTrue(len(hk) > 0 and all(p[0] == "cn" for p in hk))  # hk 별도 코드 없음 — cn 팩
        mo = cell(22.1987, 113.5439)
        self.assertTrue(len(mo) > 0 and all(p[0] == "cn" for p in mo))
        sg = cell(1.3521, 103.8198)
        self.assertTrue(any(p[0] == "sg" for p in sg))
        self.assertEqual(cell(0, -150), [])  # 대양 — 팩 없음
        # 국경 셀: 스트라스부르는 FR·DE 팩이 함께
        stras = cell(48.5734, 7.7521)
        self.assertEqual({p[0] for p in stras}, {"fr", "de"})

    def test_versions_snapshot_and_state(self):
        state = json.loads((ODBL / "state" / "region_versions.json").read_text(encoding="utf-8"))
        self.assertEqual(state["latest"], "2026.12.27.3")
        self.assertEqual(state["versions"], ["2026.12.27.2", "2026.12.27.3"])
        snap = ODBL / "versions" / "2026.12.27.3"
        self.assertTrue((snap / "manifest.json").exists())
        self.assertEqual(len(list((snap / "regions").glob("*/index.json"))), 212)
        for cc, entry in self.manifest["regions"].items():
            self.assertEqual(entry["index_v"], f"versions/2026.12.27.3/regions/{cc}/index.json")
            self.assertTrue(entry.get("unchanged_in_this_version"))


if __name__ == "__main__":
    unittest.main()
