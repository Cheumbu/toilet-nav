"""레이어 분리(odbl / public-seoul) 단위 테스트."""
import sys
import unittest
from collections import Counter
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from toiletnav import layers, merge, packs  # noqa: E402


def rec(id_, src, lat, lon, name=None, refs=None):
    return {"id": id_, "lat": lat, "lon": lon, "name": name, "access": "public", "opening_hours": None,
            "timezone": "Asia/Seoul", "fee": None, "wheelchair": None, "changing_table": None,
            "source_refs": refs if refs is not None else [id_], "source_updated_at": None,
            "location_confidence": 0.85, "data_version": None, "region": "kr", "_src": src}


class TestLayerDefs(unittest.TestCase):
    def test_public_keys_disjoint(self):
        odbl = set(layers.layer_public_keys("odbl"))
        seoul = set(layers.layer_public_keys("public-seoul"))
        self.assertEqual(odbl & seoul, set())
        self.assertEqual(seoul, {"seoul_ssm", "seoul_oa22586"})
        self.assertEqual(odbl, {"seoul_metro", "jeju_city", "busan_dongnae", "busan_galmaetgil"})

    def test_layer_defs(self):
        o = layers.layer_def("odbl")
        s = layers.layer_def("public-seoul")
        self.assertTrue(o["include_osm"])
        self.assertFalse(s["include_osm"])
        self.assertEqual(o["license"], "ODbL-1.0")
        self.assertEqual(s["license"], "KOGL-1.0-Attribution")
        self.assertEqual(o["dataset"], "toilet-nav")
        self.assertEqual(s["dataset"], "toilet-nav-seoul")
        self.assertEqual(o["moe"], "merge")
        self.assertEqual(s["moe"], "independent-copy")
        with self.assertRaises(ValueError):
            layers.layer_def("unknown")

    def test_manifest_fields(self):
        m = layers.manifest_fields("odbl")
        self.assertEqual(m["layer"], "odbl")
        self.assertEqual(m["dataset"], "toilet-nav")
        self.assertEqual(m["license"], "ODbL-1.0")
        self.assertIsInstance(m["attribution"], dict)
        self.assertIn("osm", m["attribution"])
        ms = layers.manifest_fields("public-seoul")
        self.assertEqual(ms["layer"], "public-seoul")
        self.assertEqual(ms["license"], "KOGL-1.0-Attribution")
        self.assertIn("seoul_kogl", ms["attribution"])
        self.assertNotIn("osm", ms["attribution"])
        # 레이어 manifest 필드는 서로의 금지 토큰을 포함하지 않는다
        import json
        self.assertEqual(layers.check_text("odbl", json.dumps(m, ensure_ascii=False)), {})
        self.assertEqual(layers.check_text("public-seoul", json.dumps(ms, ensure_ascii=False)), {})

    def test_packs_manifest_extra(self):
        extra = packs.build_manifest_extra("public-seoul")
        self.assertEqual(extra["license"], "KOGL-1.0-Attribution")
        self.assertEqual(extra["layer"], "public-seoul")

    def test_attribution_docs_clean(self):
        for layer in layers.LAYERS:
            for doc in (layers.layer_attribution_md(layer), layers.layer_license_notice_md(layer)):
                self.assertEqual(layers.check_text(layer, doc), {}, layer)


class TestLayerScan(unittest.TestCase):
    def test_odbl_rejects_seoul_tokens(self):
        clean = '{"id":"osm:n1","source_refs":["osm:n1","moe:123"]}'
        dirty = '{"id":"pub:seoul-ssm:rest1","source_refs":["pub:seoul-oa22586:9"]}'
        self.assertEqual(layers.check_text("odbl", clean), {})
        hits = layers.check_text("odbl", dirty)
        self.assertEqual(hits.get("pub:seoul-ssm:"), 1)
        self.assertEqual(hits.get("pub:seoul-oa22586:"), 1)

    def test_public_seoul_rejects_osm_refs(self):
        clean = '{"id":"pub:seoul-ssm:rest1","source_refs":["pub:seoul-ssm:rest1","moe:123"]}'
        dirty = '{"id":"osm:n1","source_refs":["osm:n1"]}'
        self.assertEqual(layers.check_text("public-seoul", clean), {})
        hits = layers.check_text("public-seoul", dirty)
        self.assertEqual(hits.get("regex:osm:"), 2)

    def test_record_violations(self):
        o = rec("pub:seoul-ssm:r1", "seoul_ssm", 37.55, 126.97)
        s = rec("osm:n1", "osm", 37.55, 126.97)
        self.assertTrue(layers.record_violations("odbl", o))
        self.assertEqual(layers.record_violations("odbl", s), [])
        self.assertTrue(layers.record_violations("public-seoul", s))
        self.assertEqual(layers.record_violations("public-seoul", o), [])
        # moe ref 는 양쪽 레이어 모두 허용
        m = rec("pub:seoul-oa22586:1", "seoul_oa22586", 37.55, 126.97, refs=["pub:seoul-oa22586:1", "moe:77"])
        self.assertEqual(layers.record_violations("public-seoul", m), [])

    def test_find_violations(self):
        bad = [rec("pub:seoul-ssm:x", "seoul_ssm", 37.5, 127.0), rec("osm:n2", "osm", 37.5, 127.0)]
        v = layers.find_violations("odbl", bad)
        self.assertEqual(len(v), 1)
        self.assertEqual(v[0]["id"], "pub:seoul-ssm:x")


class TestLayerBuildRules(unittest.TestCase):
    def _clusters(self, items):
        stats: Counter = Counter()
        cands: list = []
        return [merge.build_merged(cl, stats) for cl in merge.cluster(items, stats, cands)]

    def test_same_spot_facilities_never_share_a_layer(self):
        # 같은 좌표·같은 이름이어도 레이어별로 따로 군집화하면 서로 섞이지 않는다
        osm_item = rec("osm:n100", "osm", 37.5500, 126.9700, "광화문 공중화장실")
        seoul_item = rec("pub:seoul-ssm:rest9", "seoul_ssm", 37.55002, 126.97002, "광화문 공중화장실")
        odbl_clusters = self._clusters([osm_item])
        seoul_clusters = self._clusters([seoul_item])
        self.assertEqual(len(odbl_clusters), 1)
        self.assertEqual(len(seoul_clusters), 1)
        self.assertEqual(odbl_clusters[0]["id"], "osm:n100")
        self.assertEqual(seoul_clusters[0]["id"], "pub:seoul-ssm:rest9")
        self.assertEqual(layers.record_violations("odbl", odbl_clusters[0]), [])
        self.assertEqual(layers.record_violations("public-seoul", seoul_clusters[0]), [])
        self.assertEqual(len({odbl_clusters[0]["id"], seoul_clusters[0]["id"]}), 2)

    def test_apply_moe_layer_modes(self):
        merged_kr = [rec("pub:seoul-ssm:r1", "seoul_ssm", 37.55, 126.97, "A")]
        members = {m["id"]: [dict(m, _nk=merge.name_key(m["name"]), _ak=[], _sgg=None)] for m in merged_kr}
        seen = {}

        def fake_match_moe(target, kr_members, stats, conflicts_out):
            seen["target"] = target
            seen["same_object"] = target is merged_kr
            for m in target:
                m["source_refs"].append("moe:1")
            return {"held": [], "matched": {m["id"]: ["1"] for m in target}}

        with mock.patch.object(merge, "match_moe", side_effect=fake_match_moe):
            out, _ = merge.apply_moe_for_layer("public-seoul", merged_kr, members, Counter(), [])
            self.assertFalse(seen["same_object"])          # B안: 입력 복제본에 적용
            self.assertEqual(merged_kr[0]["source_refs"], ["pub:seoul-ssm:r1"])  # 원본 불변
            self.assertIn("moe:1", out[0]["source_refs"])
            out2, _ = merge.apply_moe_for_layer("odbl", merged_kr, members, Counter(), [])
            self.assertTrue(seen["same_object"])           # odbl: 직접 적용
            self.assertIn("moe:1", out2[0]["source_refs"])


class TestBuiltLayersIfPresent(unittest.TestCase):
    """실제 분리 빌드가 있으면 manifest 필드·교차 토큰만 빠르게 확인한다(전수 검사는 스크립트)."""

    def test_built_manifests(self):
        import json
        root = Path(__file__).resolve().parents[1]
        for layer in layers.LAYERS:
            # Published location first (site/<layer>), then the local build output (dist/<layer>).
            site_manifest = root / "site" / layer / "manifest.json"
            p = site_manifest if site_manifest.exists() else layers.layer_dist_dir(layer) / "manifest.json"
            if not p.exists():
                self.skipTest(f"{layer} dist not built")
            m = json.loads(p.read_text(encoding="utf-8"))
            self.assertEqual(m["layer"], layer)
            self.assertEqual(m["license"], layers.layer_def(layer)["license"])
            self.assertEqual(m["dataset"], layers.layer_def(layer)["dataset"])
            self.assertIsInstance(m["attribution"], dict)
            self.assertEqual(layers.check_text(layer, p.read_text(encoding="utf-8")), {})


if __name__ == "__main__":
    unittest.main()
