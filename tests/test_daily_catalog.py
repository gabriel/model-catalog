"""Exercise the daily metadata batch without contacting public services."""
import copy
import io
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/update-model-catalog.py"


class DailyCatalogTests(unittest.TestCase):
    def setUp(self):
        self.save = Mock()
        self.main = runpy.run_path(str(SCRIPT))["main"]
        self.source = self.main.__globals__["catalog_source"]
        before = {"tag": "latest", "download_sizes": ["1 GB"]}
        self.after = {"tag": "latest", "download_sizes": ["2 GB"]}
        self.catalog = {
            "model_info": {"providers": {"openai": {"models": {"retired": {"id": "retired"}}}}},
            "ollama_local": {"models": [
                {"id": "reviewed", "name": "Custom", "reference_variant": before, "variants": [before]},
                {"id": "single", "reference_variant": before},
                {"id": "missing", "reference_variant": before},
            ]},
            "local_chat": {"models": [{"repository": "publisher/gguf", "sha256": "b" * 64}]},
        }
        self.listings = {"models": [{"id": key, "reference_variant": self.after}
                                   for key in ("reviewed", "single", "new")]}
        self.feed = {key: {"models": {"current": {"id": "current", "cost": {"input": 2}}}}
                     for key in ("google", "anthropic", "openai", "openrouter")}

    def run_daily(self, count):
        with patch.object(sys, "argv", [str(SCRIPT), "--daily"]), \
                patch.object(self.source, "load", return_value=self.catalog), \
                patch.object(self.source, "refresh", self.save), \
                patch.dict(self.main.__globals__, ollama_local=lambda: self.listings, hub_downloads=count), \
                patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(self.feed).encode())):
            self.main()

    def test_one_update_preserves_reviews_and_repeated_snapshot_is_a_noop(self):
        original = copy.deepcopy(self.catalog)
        self.run_daily(lambda repo: 123)
        self.save.assert_called_once()
        updated, previous = self.save.call_args.args
        self.assertEqual(previous, original)
        models = updated["model_info"]["providers"]["openai"]["models"]
        self.assertTrue(models["retired"]["unlisted"])
        self.assertEqual(models["current"]["cost"]["input"], 2)
        listings = updated["ollama_local"]["models"]
        self.assertEqual([m["id"] for m in listings], ["reviewed", "single", "missing", "new"])
        self.assertEqual(listings[0], original["ollama_local"]["models"][0])
        self.assertEqual(listings[1]["reference_variant"], self.after)
        pin, = updated["local_chat"]["models"]
        self.assertEqual(pin["sha256"], "b" * 64)
        stats = pin["model_specs"]["hugging_face_downloads"]
        self.assertEqual(stats["all_time"], 123)
        stats["as_of"] = "2020-01-01"
        self.catalog = updated
        self.save.reset_mock()
        self.run_daily(lambda repo: 123)
        self.save.assert_not_called()

    def test_failed_last_feed_leaves_all_tables_unchanged(self):
        old = copy.deepcopy(self.catalog)
        with self.assertRaises(TimeoutError):
            self.run_daily(Mock(side_effect=TimeoutError))
        self.save.assert_not_called()
        self.assertEqual(self.catalog, old)
