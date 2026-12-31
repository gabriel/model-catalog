"""Discovery snapshots are public facts, isolated from every native request control."""
import copy
from pathlib import Path
import runpy
import shutil
import sqlite3
import tempfile
import unittest

from scripts import catalog_source as source, river

update = runpy.run_path(str(source.ROOT / "scripts/update-model-catalog.py"))
import_info = update["import_info"]


def feed():
    return {key: {"models": {"same": {"id": "same", "name": "Example"}}}
            for key in ("google", "anthropic", "openai", "openrouter")}


class DiscoveryTests(unittest.TestCase):
    def test_any_models_dev_provider_can_be_discovered_but_cannot_grant_access(self):
        upstream = feed()
        upstream["example.ai"] = {
            "name": "Example", "adapter": "responses", "env": ["EXAMPLE_API_KEY"],
            "models": {"same": {
                "id": "same", "name": "Another", "provider": {"api": "https://example.org"},
                "catalog_only": False, "api_method": "Override", "access": "verified",
                "reasoning_options": [{"type": "toggle", "default": "on"}],
                "verified_at": "2026-01-02", "interleaved": True, "tool_call": True,
            }},
        }
        original = copy.deepcopy(upstream)
        imported = import_info(upstream, {})
        self.assertEqual(upstream, original)
        self.assertNotIn("google", imported)
        self.assertIn("gemini", imported)
        self.assertEqual(imported["example.ai"], {"name": "Example", "models": {"same": {
            "id": "same", "name": "Another", "catalog_only": True, "reasoning_options": [{"type": "toggle"}],
            "interleaved": True, "tool_call": True,
        }}})
        for key in ("river", "gemini", "jev", "amazon-bedrock-runtime"):
            with self.assertRaisesRegex(ValueError, "reserved"):
                import_info(upstream | {key: upstream["example.ai"]}, {})

    def test_reject_invalid_feeds_and_cross_provider_price_overrides(self):
        for bad in ({}, feed() | {"sample": {"name": "sample", "models": {}}},
                    feed() | {"sample": {"name": "sample", "models": {"same": {"id": "other"}}}}):
            with self.assertRaises(ValueError):
                import_info(bad, {})
        for extra in ({"provider_id": "openai"}, {"model_id": "other"}, {"input": True}, {"output": -0.1}):
            cost = {"input": 0, "output": 1, **extra}
            with self.assertRaisesRegex(ValueError, "Invalid base price"):
                source.route_rows({"example": {"models": {"same": {"cost": cost}}}})

    def test_discovery_changes_do_not_rewrite_clients_and_missing_routes_keep_their_price(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "catalog/data"
            db = Path(tmp) / source.DATABASE
            db.parent.mkdir(parents=True)
            shutil.copytree(source.DATA, data)
            before = source.load(data)
            model = {"id": "sample", "name": "Test", "catalog_only": True, "interleaved": True,
                     "limit": {"input": 4096, "output": 128}, "cost": {"input": 0, "output": 0.2,
                     "tiers": [{"tier": {"type": "context", "size": 2048}, "input": 1, "output": 2}]}}
            group = {"name": "Provider", "models": {"sample": model}}
            groups = {"one": group, "two": group}

            def refresh(incoming):
                original = source.load(data)
                source.refresh(original, original, data, discovery={"https://example.org": incoming})
                return db.read_bytes()

            def query(sql):
                connection = sqlite3.connect(db)
                try:
                    return connection.execute(sql).fetchall()
                finally:
                    connection.close()

            first = refresh(groups)
            self.assertEqual(first, refresh(groups))
            river_rows = query("SELECT * FROM remote_models WHERE provider_id='river' ORDER BY id")
            self.assertTrue(river_rows)
            after = source.load(data)
            for key in ("providers", "reviewed_openai", "remote_decision", "local_chat", "local_decision"):
                self.assertEqual(before[key], after[key])
            self.assertEqual(before["model_info"]["providers"], after["model_info"]["providers"])
            self.assertEqual(after["catalog_version"], before["catalog_version"] + 1)
            self.assertEqual(query("SELECT provider_id,interleaved FROM remote_models WHERE id='sample' ORDER BY 1"),
                             [("one", "true"), ("two", "true")])
            self.assertEqual(query("SELECT input,output,threshold_tokens FROM prices WHERE provider_id='one' ORDER BY 3"),
                             [(0, 0.2, 0), (1, 2, 2048)])
            changed = {"name": "Renamed", "models": {"sample": {**model, "cost": {"input": 1, "output": 2}}}}
            second = refresh({"one": changed})
            self.assertEqual(second, refresh({"one": changed}))
            self.assertEqual(query("SELECT provider_id,unlisted FROM remote_models WHERE id='sample' ORDER BY 1"),
                             [("one", 0), ("two", 1)])
            self.assertEqual(query("SELECT input FROM prices WHERE provider_id='one'"), [(1,)])
            self.assertEqual(query("SELECT input FROM prices WHERE provider_id='two' ORDER BY threshold_tokens"),
                             [(0,), (1,)])
            self.assertEqual(query("SELECT name FROM providers WHERE id='one'"), [("Renamed",)])
            with self.assertRaisesRegex(ValueError, "another source"):
                refresh({"openai": group})
            self.assertEqual(db.read_bytes(), second)
            refresh(groups)
            self.assertEqual(query("SELECT unlisted FROM remote_models WHERE id='sample'"), [(0,), (0,)])
            self.assertEqual(river_rows, query("SELECT * FROM remote_models WHERE provider_id='river' ORDER BY id"))


class RiverTests(unittest.TestCase):
    price = {"model": "org/Model", "input": 0, "cached_input": 0.0024, "output": 2}
    guide = """All models support streaming, reasoning, and function calling.

| Model ID | Context (input + output) | Maximum output |
| --- | ---: | ---: |
| `org/Model` | 1,048,576 tokens | 128K tokens |

| `unrelated` | some other table |
"""

    def test_official_inference_prices_only_and_no_guessed_limits(self):
        data = {"inference": [self.price, self.price | {"model": "new"}],
                "training_and_sampling": [{"model": "training"}]}
        models = river.provider(data, self.guide)["models"]
        self.assertEqual(set(models), {"org/Model", "new"})
        self.assertNotIn("limit", models["new"])
        model = models["org/Model"]
        self.assertEqual(model["limit"], {"context": 1048576, "output": 131072})
        self.assertEqual(model["cost"], {"input": 0, "cache_read": 0.0024, "output": 2})
        self.assertEqual(model["cost_source_url"], river.PRICING)
        self.assertTrue(model["catalog_only"])
        self.assertTrue(model["tool_call"])
        self.assertNotIn("tool_call", river.provider(data, self.guide.replace("All models", "Some models"))["models"]["new"])

    def test_bad_or_inconsistent_responses_abort(self):
        for rows in ([], [self.price, self.price], [self.price | {"input": -1}],
                     [self.price | {"output": False}], [self.price | {"model": "different"}]):
            with self.assertRaises(ValueError):
                river.provider({"inference": rows}, self.guide)
        for guide in ("", self.guide.replace("128K", "bad"), self.guide.replace("128K", "2000K")):
            with self.assertRaises(ValueError):
                river.provider({"inference": [self.price]}, guide)
