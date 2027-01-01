"""Offline provider matching, daily reports and publication boundaries."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from scripts import catalog_source as source, openrouter


def directory(*items, date="2026-12-31"):
    return openrouter.Directory({"data": [{"slug": slug, "name": name} for slug, name in items]}, date)


class DirectoryTests(unittest.TestCase):
    def test_only_the_public_directory_is_fetched_and_only_identity_fields_are_imported(self):
        record = {"slug": "River", "name": "River", "provider_id": "openai", "verified": True,
                  "adapter": "responses", "api": "https://example.test", "models": ["new"]}
        with patch.object(openrouter, "urlopen", return_value=io.BytesIO(json.dumps({"data": [record]}).encode())) as get:
            listing = openrouter.fetch()
        get.assert_called_once()
        request = get.call_args.args[0]
        self.assertEqual(request.full_url, "https://openrouter.ai/api/v1/providers")
        self.assertFalse(request.has_header("Authorization"))
        self.assertEqual(listing.reconcile({"river": {"name": "River.ai"}}, []), [
            {"slug": "river", "name": "River", "first_seen": listing.observed_on, "match_kind": "id",
             "provider_id": "river"}])

    def test_deduplicate_aliases_while_preserving_products_and_ambiguous_names(self):
        known = {key: {"name": name} for key, name in [
            ("gemini", "Google"), ("google-vertex", "Vertex"), ("fireworks-ai", "Fireworks AI"),
            ("novita-ai", "Novita AI"), ("modular", "Modular"), ("stepfun", "StepFun (China)"),
            ("stepfun-ai", "StepFun (Global)"), ("zai", "Z.AI"), ("zai-coding-plan", "Z.AI Coding Plan"),
            ("one", "A-B"), ("two", "A B"),
        ]}
        records = [("google-ai-studio", "Google AI Studio"), ("google-vertex", "Google"),
                   ("fireworks", "Fireworks"), ("novita", "Novita"), ("modular", "Modular"),
                   ("modelrun", "ModelRun"), ("stepfun", "StepFun"), ("z-ai", "Z.AI"),
                   ("ab", "A B"), ("new-lab", "New Lab"), ("NEW-LAB", "New Lab"),
                   ("fake-provider", "FakeProvider"), ("stealth", "Stealth")]
        listing = directory(*records)
        rows = listing.reconcile(known, [])
        self.assertEqual(rows, directory(*reversed(records)).reconcile(known, []))
        self.assertEqual({p["slug"]: p.get("provider_id") for p in rows}, {
            "google-ai-studio": "gemini", "google-vertex": "google-vertex", "fireworks": "fireworks-ai",
            "novita": "novita-ai", "modelrun": "modular", "modular": "modular", "stepfun": "stepfun-ai",
            "z-ai": "zai", "ab": None, "new-lab": None,
        })
        self.assertEqual(rows[0]["match_kind"], "ambiguous")
        summary, report = listing.report({"openrouter_providers": []}, {"openrouter_providers": rows}, 61)
        self.assertIn("8 matched", summary)
        self.assertIn("7 in the catalog", summary)
        self.assertIn("2 for review", summary)
        self.assertIn("2 excluded", summary)
        self.assertEqual(report.count("| modular |"), 1)
        self.assertIn("[modelrun]", report)
        self.assertIn("[modular]", report)

    def test_reject_empty_malformed_and_conflicting_responses(self):
        for data in (None, [], {}, "bad", [None], [{}], [{"slug": "../bad", "name": "Bad"}],
                     [{"slug": "unknown", "name": "a\nb"}], [{"slug": "fake-provider", "name": "Fake"}],
                     [{"slug": "same", "name": "One"}, {"slug": "SAME", "name": "Two"}]):
            with self.subTest(data=data), self.assertRaises(ValueError):
                openrouter.Directory({"data": data})

    def test_provider_brands_are_distinct_from_individual_plans(self):
        known = {key: {} for key in ("tencent-tokenhub", "tencent-coding-plan", "nova", "byteplus")}
        listing = directory(("tencent", "Tencent"), ("amazon-nova", "Amazon Nova"), ("seed", "Seed"))
        rows = {r["slug"]: r for r in listing.reconcile(known, [])}
        self.assertEqual(rows["tencent"]["match_kind"], "ambiguous")
        self.assertNotIn("provider_id", rows["tencent"])
        self.assertEqual(rows["amazon-nova"]["provider_id"], "nova")
        self.assertEqual(rows["seed"]["provider_id"], "byteplus")

    def test_report_escapes_untrusted_names_and_counts_tier_changes_once(self):
        listing = directory(("example", "[click](https://example.test) | <b>@team"))
        rows = listing.reconcile({}, [])
        model = {"provider_id": "example", "id": "a"}
        rate = {"provider_id": "example", "model_id": "a", "kind": "base", "input": 0}
        old = {"openrouter_providers": [], "remote_models": [model, model | {"id": "b", "unlisted": True}],
               "prices": [rate]}
        new = {"openrouter_providers": rows,
               "remote_models": [model | {"context_tokens": 8192, "unlisted": True},
                                 model | {"id": "b"}, model | {"id": "c"}],
               "prices": [rate | {"input": 2}, rate | {"kind": "context", "threshold_tokens": 4096}]}
        summary, report = listing.report(old, new, 61)
        self.assertNotIn("https://example.test", report)
        self.assertNotIn("<b>", report)
        self.assertNotIn("@team", report)
        for label in ("added", "unlisted", "relisted", "price changes", "limit changes"):
            self.assertIn(label.capitalize() + " 1", summary)


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "catalog/data"
        self.db = Path(tmp.name) / source.DATABASE
        self.db.parent.mkdir(parents=True)
        self.report = Path(tmp.name) / "docs/provider-discovery.md"
        shutil.copytree(source.DATA, self.data)
        (self.data / "openrouter_providers.jsonl").write_text("")
        self.original = source.load(self.data)
        self.listing = directory(("river", "River"), ("test-host", "Test Host"))

    def refresh(self, listing, discovery=None):
        original = source.load(self.data)
        with redirect_stdout(io.StringIO()) as output:
            source.refresh(original, original, self.data, discovery=discovery, directory=listing)
        return output.getvalue()

    def snapshot(self):
        return {f.name: f.read_bytes() for f in [*self.data.glob("*.jsonl"), self.report, self.db]}

    def test_directory_only_change_is_one_release_and_never_changes_native_support(self):
        summary = self.refresh(self.listing)
        self.assertIn("2 first seen", summary)
        self.assertIn("1 in the catalog", summary)
        self.assertIn("Test Host", self.report.read_text())
        db = sqlite3.connect(self.db)
        try:
            self.assertEqual(db.execute("SELECT slug,provider_id FROM openrouter_providers ORDER BY slug").fetchall(),
                             [("river", "river"), ("test-host", None)])
            self.assertEqual(db.execute("SELECT count(*) FROM providers WHERE id='test-host'").fetchone(), (0,))
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
        finally:
            db.close()
        current = source.load(self.data)
        self.assertEqual(current["catalog_version"], self.original["catalog_version"] + 1)
        for key in self.original.keys() - {"catalog_version", "generated_at"}:
            self.assertEqual(current[key], self.original[key], key)
        before = self.snapshot()
        replay = directory(("test-host", "Test Host"), ("river", "River"))
        self.assertIn("No changes", self.refresh(replay))
        self.assertEqual(self.snapshot(), before)

    def test_first_seen_survives_removal_and_same_day_direct_listing_resolves_a_candidate(self):
        self.refresh(self.listing)
        first = dict((r["slug"], r["first_seen"]) for r in source.read_rows(self.data, "openrouter_providers"))
        self.assertIn("1 removed", self.refresh(directory(("river", "River"))))
        self.assertIn("**Removed**", self.report.read_text())
        rows = list(source.read_rows(self.data, "openrouter_providers"))
        self.assertTrue(next(r for r in rows if r["slug"] == "test-host")["unlisted"])
        later = directory(("test-host", "Test Host"), date="2030-01-01")
        self.assertEqual(later.reconcile({}, rows)[0]["first_seen"], first["test-host"])
        group = {"name": "Test Host", "models": {"m": {"name": "Test Model", "catalog_only": True}}}
        summary = self.refresh(self.listing, {"https://example.org": {"test-api": group}})
        self.assertIn("1 returned", summary)
        self.assertIn("1 newly matched", summary)
        self.assertIn("Added 1", summary)
        text = self.report.read_text()
        self.assertIn("| test-api | [test-host]", text)
        self.assertIn("**New direct listings** · test-api", text)
        self.assertNotIn("| Test Host |", text)
        current = source.load(self.data)
        self.assertEqual(current["providers"], self.original["providers"])
        self.assertEqual(current["model_info"]["providers"], self.original["model_info"]["providers"])

    def test_invalid_staged_route_leaves_directory_report_and_database_untouched(self):
        self.refresh(self.listing)
        before = self.snapshot()
        bad = {"name": "Test Host", "models": {"m": {"name": "Test", "catalog_only": False}}}
        with self.assertRaisesRegex(ValueError, "Invalid discovery route"):
            self.refresh(directory(("other", "Other")), {"https://example.org": {"test-host": bad}})
        self.assertEqual(self.snapshot(), before)

    def test_direct_rates_survive_a_later_models_dev_listing(self):
        direct = "https://example.org/pricing"
        model = {"name": "Test Model", "catalog_only": True, "cost": {"input": .05, "output": 0},
                 "source_url": "https://example.org/models", "cost_source_url": direct}
        group = {"name": "Test Host", "models": {"m": model}}
        self.refresh(self.listing, {direct: {"test-host": group}})
        other = {"name": "Other", "models": {"m": model | {"cost": {"input": 4, "output": 8}}}}
        # Simulate a complete feed while leaving the repository fixtures alone.
        feed = "https://example.org/directory"
        with patch.object(source, "MODELS_DEV", feed):
            incoming = {feed: {"test-host": other, "second": other}}
            self.assertIn("Review Models.dev overlap for test-host", self.refresh(self.listing, incoming))
            before = self.snapshot()
            self.assertIn("No changes", self.refresh(self.listing, incoming))
            self.assertEqual(self.snapshot(), before)
        db = sqlite3.connect(self.db)
        try:
            found = db.execute("""SELECT p.id,p.name,p.source_url,p.adapter,m.catalog_only,c.input,c.output
                FROM providers p JOIN remote_models m ON m.provider_id=p.id
                JOIN prices c ON c.provider_id=p.id AND c.model_id=m.id
                WHERE p.id IN ('test-host','second') ORDER BY p.id""").fetchall()
            self.assertEqual(found, [("second", "Other", feed, None, 1, 4, 8),
                                     ("test-host", "Test Host", direct, None, 1, .05, 0)])
        finally:
            db.close()
        self.assertIn("Direct API and pricing review", self.report.read_text())
        self.assertEqual(source.load(self.data)["providers"], self.original["providers"])
