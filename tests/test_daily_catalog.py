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
        self.river = self.main.__globals__["river"]
        self.openrouter = self.main.__globals__["openrouter"]
        self.direct = self.main.__globals__["direct"]
        self.updates = self.direct.Update(checks={"avian": self.direct.Check(2, 0)})
        self.directory = self.openrouter.Directory({"data": [{"slug": "example", "name": "Example"}]})
        self.public = {"name": "River.ai", "models": {"test": {"id": "test", "catalog_only": True}}}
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
        self.feed = {key: {"models": {"current": {"id": "current", "cost": {"input": 2, "output": 3}}}}
                     for key in ("google", "anthropic", "openai", "openrouter")}
        self.feed["new-provider"] = {"name": "Example", "models": {"current": {"id": "current", "name": "A"}}}
        self.discovery = {
            self.river.SOURCE: {"river": self.public},
            self.main.__globals__["MODELS_DEV"]: {"new-provider": {"name": "Example", "models": {
                "current": {"id": "current", "name": "A", "catalog_only": True}}}},
        }

    def run_daily(self, count, river_error=None, directory_error=None):
        with patch.object(sys, "argv", [str(SCRIPT), "--daily"]), \
                patch.object(self.source, "load", return_value=self.catalog), \
                patch.object(self.source, "refresh", self.save), \
                patch.object(self.direct, "fetch", return_value=self.updates), \
                patch.object(self.river, "fetch", return_value=self.public, side_effect=river_error), \
                patch.object(self.openrouter, "fetch", return_value=self.directory, side_effect=directory_error), \
                patch.dict(self.main.__globals__, ollama_local=lambda: self.listings, hub_downloads=count), \
                patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(self.feed).encode())):
            self.main()

    def test_one_update_preserves_reviews_and_repeated_snapshot_is_a_noop(self):
        original = copy.deepcopy(self.catalog)
        self.run_daily(lambda repo: 123)
        self.save.assert_called_once()
        updated, previous = self.save.call_args.args
        self.assertEqual(self.save.call_args.kwargs["discovery"], self.discovery)
        self.assertIs(self.save.call_args.kwargs["directory"], self.directory)
        self.assertIs(self.save.call_args.kwargs["direct"], self.updates)
        self.assertNotIn("avian", updated["model_info"]["providers"])
        self.assertNotIn("new-provider", updated["model_info"]["providers"])
        self.assertNotIn("river", updated["model_info"]["providers"])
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
        # v2-only discovery is compared to source rows by refresh.
        self.assertEqual(self.save.call_args.args, (updated, updated))
        self.assertEqual(self.save.call_args.kwargs["discovery"], self.discovery)

    def test_failed_river_request_cannot_publish_a_partial_models_dev_update(self):
        old = copy.deepcopy(self.catalog)
        with self.assertRaises(TimeoutError):
            self.run_daily(lambda repo: 123, river_error=TimeoutError)
        self.save.assert_not_called()
        self.assertEqual(self.catalog, old)

    def test_failed_directory_leaves_the_batch_untouched(self):
        old = copy.deepcopy(self.catalog)
        with self.assertRaises(TimeoutError):
            self.run_daily(lambda repo: 123, directory_error=TimeoutError)
        self.save.assert_not_called()
        self.assertEqual(self.catalog, old)

    def test_river_refresh_skips_openrouter(self):
        with patch.object(sys, "argv", [str(SCRIPT), "--river"]), \
                patch.object(self.source, "load", return_value=self.catalog), \
                patch.object(self.source, "refresh", self.save), \
                patch.object(self.river, "fetch", return_value=self.public), \
                patch.object(self.openrouter, "fetch") as directory:
            self.main()
        directory.assert_not_called()
        self.assertIsNone(self.save.call_args.kwargs["directory"])
        self.assertIsNone(self.save.call_args.kwargs["direct"])

    def test_direct_refresh_only_reads_selected_public_sources(self):
        with patch.object(sys, "argv", [str(SCRIPT), "--direct", "avian", "aion-labs"]), \
                patch.object(self.source, "load", return_value=self.catalog), \
                patch.object(self.source, "refresh", self.save), \
                patch.object(self.direct, "fetch", return_value=self.updates) as fetch, \
                patch("urllib.request.urlopen", side_effect=AssertionError("unexpected network request")):
            self.main()
        self.assertEqual(fetch.call_args.args[2], ["avian", "aion-labs"])
        self.save.assert_called_once_with(self.catalog, self.catalog, discovery={}, directory=None, direct=self.updates)

    def test_failed_last_feed_leaves_all_tables_unchanged(self):
        old = copy.deepcopy(self.catalog)
        with self.assertRaises(TimeoutError):
            self.run_daily(Mock(side_effect=TimeoutError))
        self.save.assert_not_called()
        self.assertEqual(self.catalog, old)
