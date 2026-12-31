"""Offline checks for the v2 authoring and import path, using disposable data."""
import copy
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from scripts import catalog_source as source


def read(path):
    db = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        sql = (source.ROOT / source.DATABASE.with_name("v1.sql")).read_text()
        return json.loads(db.execute(sql).fetchone()[0])
    finally:
        db.close()


class CatalogSourceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = read(source.ROOT / source.DATABASE)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "catalog/data"
        self.db = Path(tmp.name) / source.DATABASE
        self.db.parent.mkdir(parents=True)
        shutil.copytree(source.DATA, self.data)
        shutil.copyfile(source.ROOT / source.DATABASE, self.db)

    def changed(self):
        return {p.stem for p in self.data.glob("*.jsonl") if p.read_bytes() != (source.DATA / p.name).read_bytes()}

    def test_migration_replays_a_final_v1_release_and_refuses_lossy_changes(self):
        legacy = copy.deepcopy(self.original)
        legacy["catalog_version"] -= 1
        legacy["minimum_rel_version"] = "0.1.11"
        legacy["verification_contract"] = "Original provider verification description"
        legacy["local_chat"]["verified_on"] = "2026-09-21"
        for pin in legacy["local_chat"]["models"]:
            pin["model_specs"].pop("catalog_score", None)
            if pin.get("shards"):
                pin["minimum_native_runtime"] = 2
        destination = self.data.parent / "migration"
        cmd = [sys.executable, source.ROOT / "scripts/migrate-v1.py", "-", destination,
               "--generated-at", self.original["generated_at"]]
        unsupported = legacy | {"unknown_metadata": [1, 2, 3]}
        failure = subprocess.run(cmd, input=json.dumps(unsupported), text=True, capture_output=True)
        self.assertNotEqual(failure.returncode, 0)
        self.assertIn("unknown_metadata", failure.stderr)
        self.assertFalse(destination.exists())
        subprocess.run(cmd, input=json.dumps(legacy), text=True, check=True)
        self.assertEqual(read(destination / source.DATABASE), self.original)
        self.assertEqual(self.changed(), set())

    def test_projected_records_round_trip_to_reviewable_rows(self):
        tables = source.local_rows(self.original) | source.remote_rows(self.original)
        tables.update(source.listing_rows(self.original["ollama_local"]["models"]))
        providers = map(json.loads, (self.data / "providers.jsonl").read_text().splitlines())
        discovery = {p["id"] for p in providers if p["kind"] == "discovery"}
        for table, records in tables.items():
            with self.subTest(table=table):
                path = self.data / f"{table}.jsonl"
                rows = map(json.loads, path.read_text().splitlines())
                self.assertCountEqual(records, [r for r in rows if r.get("provider_id") not in discovery])

    def test_refresh_only_changes_one_fact_and_updates_bundled_database(self):
        updated = copy.deepcopy(self.original)
        updated["local_chat"]["models"][2]["description"] = "A revised description."
        source.refresh(updated, self.original, self.data)
        self.assertEqual(self.changed(), {"local_models", "catalog"})
        old = (source.DATA / "local_models.jsonl").read_text().splitlines()
        new = (self.data / "local_models.jsonl").read_text().splitlines()
        self.assertEqual([i for i, (a, b) in enumerate(zip(old, new)) if a != b], [2])
        result = read(self.db)
        self.assertEqual(result["catalog_version"], self.original["catalog_version"] + 1)
        self.assertEqual(result["local_chat"], updated["local_chat"])
        self.assertEqual(result["reviewed_openai"], self.original["reviewed_openai"])
        self.assertEqual(result["providers"], self.original["providers"])
        snapshot = self.db.read_bytes()
        source.refresh(result, result, self.data)
        self.assertEqual(snapshot, self.db.read_bytes())

    def test_failed_refresh_does_not_publish_any_changes(self):
        original = self.db.read_bytes()
        updated = copy.deepcopy(self.original)
        updated["local_chat"]["models"][0]["sha256"] = "x" * 64
        updated["local_chat"]["models"][0]["description"] = "Do not write this"
        with self.assertRaisesRegex(ValueError, "Invalid catalog update"):
            source.refresh(updated, self.original, self.data)
        self.assertEqual(self.changed(), set())
        self.assertEqual(self.db.read_bytes(), original)

    def test_new_model_does_not_rewrite_later_providers_or_claim_verification(self):
        updated = copy.deepcopy(self.original)
        models = updated["model_info"]["providers"]["openai"]["models"]
        models["new-api-id"] = {"id": "new-api-id", "name": "New", "limit": {"context": 1024},
                                "cost": {"input": 0.5, "output": 0}}
        source.refresh(updated, self.original, self.data)
        for table in ("remote_models", "prices"):
            previous = (source.DATA / (table + ".jsonl")).read_bytes()
            self.assertTrue((self.data / (table + ".jsonl")).read_bytes().startswith(previous))
        result = read(self.db)
        self.assertEqual(result["model_info"], updated["model_info"])
        self.assertEqual(result["providers"], self.original["providers"])
        self.assertNotIn("new-api-id", result["reviewed_openai"]["models"])

    def test_remote_refresh_preserves_unrelated_revision_and_evidence(self):
        updated = copy.deepcopy(self.original)
        provider = updated["model_info"]["providers"]["openai"]
        provider["models"]["gpt-6-luna"]["cost"]["input"] = 0.123
        source.refresh(updated, self.original, self.data)
        self.assertEqual(self.changed(), {"catalog", "prices"})
        result = read(self.db)
        self.assertEqual(result["model_info"], updated["model_info"])
        self.assertEqual(result["remote_decision"], self.original["remote_decision"])
        self.assertEqual(result["providers"], self.original["providers"])
        self.assertEqual(result["reviewed_openai"], self.original["reviewed_openai"])
