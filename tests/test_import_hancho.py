"""Import real measurements into private snapshots with no model downloads."""
import copy
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest

from scripts import catalog_source as source
from scripts.import_hancho import import_reports, read


class HanchoImportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "catalog/data"
        self.database = Path(tmp.name) / source.DATABASE
        self.database.parent.mkdir(parents=True)
        shutil.copytree(source.DATA, self.data)
        shutil.copyfile(source.ROOT / source.DATABASE, self.database)
        # Recover one two-part success and one failure from the normalized rows.
        samples = read(self.data, "chat_test_results")
        passed = next(r for r in samples if r["status"] == "pass" and len(r["file_sha256s"]) == 2)
        missed = next(r for r in samples if r["status"] == "mismatch" and r["run_id"] == passed["run_id"])
        run = next(r for r in read(self.data, "chat_test_runs") if r["id"] == passed["run_id"])
        machine = next(m for m in read(self.data, "test_machines") if m["id"] == run["machine_id"])
        test = next(t for t in read(self.data, "chat_tests") if t["id"] == run["test_id"])
        results = []
        with sqlite3.connect(self.database) as db:
            db.row_factory = sqlite3.Row
            for result in (passed, missed):
                args = [result["model_id"]]
                pin = db.execute("SELECT display_name, repository, quantization, archived FROM chat_downloads WHERE id=?",
                                 args).fetchone()
                parts = db.execute("SELECT filename, size_bytes, sha256 FROM artifacts WHERE model_id=? ORDER BY ordinal",
                                   args).fetchall()
                result.pop("run_id")
                result.pop("file_sha256s")
                results.append(result | dict(pin) | {"archived": bool(pin["archived"]), "files": list(map(dict, parts))})
        db.close()
        # Give the fixture its own machine, run and day so the legacy memory
        # grouping is distinct even on a Mac with the same chip and RAM.
        run["id"] = "fixture"
        machine["id"] = run["machine_id"] = "fixture-mac"
        for result in results:
            result["tested_at"] = "2026-01-01" + result["tested_at"][10:]
        self.report = dict(schema_version=1, machine=machine, test=test, run=run, results=results)

    def snapshot(self):
        return {p.name: p.read_bytes() for p in [*self.data.glob("*.jsonl"), self.database]}

    def test_atomic_and_idempotent_import_keeps_failures_out_of_verified_hardware(self):
        [before] = read(self.data, "catalog")
        import_reports([self.report], self.data)
        after = self.snapshot()
        import_reports([self.report], self.data)
        self.assertEqual(self.snapshot(), after)
        self.assertEqual(read(self.data, "catalog")[0]["catalog_version"], before["catalog_version"] + 1)
        observed = [r for r in read(self.data, "chat_test_results") if r["run_id"] == "fixture"]
        self.assertEqual([r["status"] for r in observed], ["pass", "mismatch"])
        self.assertEqual(observed[0]["file_sha256s"], [p["sha256"] for p in self.report["results"][0]["files"]])
        [sample] = [s for s in read(self.data, "hardware_measurements") if s.get("machine_id") == "fixture-mac"]
        self.assertEqual(sample["model_id"], observed[0]["model_id"])
        self.assertEqual(sample["minimum_available_gib"], round(observed[0]["min_available_bytes"] / 2**30, 2))
        for table in ["runtime_checks", "evaluations", "capability_tests", "benchmark_scores"]:
            self.assertEqual((self.data / f"{table}.jsonl").read_bytes(), (source.DATA / f"{table}.jsonl").read_bytes())
        changed = copy.deepcopy(self.report)
        changed["machine"]["model"] = "Other Mac"
        with self.assertRaisesRegex(ValueError, "Duplicate keys"):
            import_reports([changed], self.data)
        self.assertEqual(self.snapshot(), after)

    def test_repeat_runs_keep_both_trials_in_one_release(self):
        second = copy.deepcopy(self.report)
        second["run"]["id"] += "-repeat"
        second["results"] = second["results"][:1]
        [before] = read(self.data, "catalog")
        import_reports([self.report, second], self.data)
        self.assertEqual(read(self.data, "catalog")[0]["catalog_version"], before["catalog_version"] + 1)
        samples = [r for r in read(self.data, "chat_test_results") if r["run_id"].startswith("fixture")]
        self.assertEqual(len(samples), 3)
        self.assertEqual(len([h for h in read(self.data, "hardware_measurements")
                              if h.get("machine_id") == "fixture-mac"]), 1)

    def test_malformed_data_cannot_partially_replace_the_snapshot(self):
        original = self.snapshot()
        for change in [
            lambda r: r.update(schema_version=2),
            lambda r: r["run"].update(machine_id="unrelated"),
            lambda r: r["test"].update(expected="other"),
            lambda r: r["results"].append(r["results"][0]),
            lambda r: r["results"][0]["files"].reverse(),
            lambda r: r["results"][0]["files"][1].update(sha256="0" * 64),
            lambda r: r["results"][0].update(quantization="other"),
            lambda r: r["results"][0].update(status="memory"),
            lambda r: r["results"][0].update(load_method="file"),
            lambda r: r["results"][0].update(ttft_ns=0),
            lambda r: r["results"][1].update(answer=r["test"]["expected"]),
        ]:
            report = copy.deepcopy(self.report)
            change(report)
            with self.subTest(report=report["run"]["id"]), self.assertRaises(ValueError):
                import_reports([report], self.data)
            self.assertEqual(self.snapshot(), original)
