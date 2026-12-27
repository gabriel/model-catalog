"""Offline checks for the scope of consumer benchmark evidence."""
from pathlib import Path
import runpy
import unittest

importer = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "import-kingy.py"))


class KingyImportTests(unittest.TestCase):
    def test_only_the_reviewed_file_gets_comparable_local_results(self):
        digest = importer["FILES"]["qwen3-4b-q4km"]
        pin = {"id": "new-id", "repository": "example/model", "file": "example.gguf", "sha256": digest}
        row = {
            "model_id": "qwen3-4b-q4km", "hf_repo": pin["repository"], "hf_file": pin["file"],
            "file_sha256_first12": digest[:12], "second_file_sha256_first12": "", "rented": "no",
            "job_set": "0.3", "grading_edition": "2026-12-27", "engine_name": "llama.cpp",
            "machine_id": "mac-mini-24gb", "machine": "Mac mini (24 GB)", "chip": "Apple M6",
            "memory": "24 GB shared", "score": "50.1", "tokens_per_second": "30", "tested": "2026-12-01",
        }
        rows = [row, dict(row, rented="yes"), dict(row, machine_id="gaming-laptop"),
                dict(row, grading_edition="2026-12-04"), dict(row, job_set="0.2")]
        importer["apply_scores"]([pin], rows)
        result = pin["model_specs"]["kingy"]
        self.assertEqual(result["file_sha256"], digest)
        self.assertEqual([m["score"] for m in result["measurements"]], [50.1])

        for changed in [{"hf_repo": "another/file"}, {"file_sha256_first12": "0" * 12},
                        {"hf_file": "different.gguf"}, {"second_file_sha256_first12": "1" * 12}]:
            with self.assertRaisesRegex(ValueError, "File mismatch"):
                importer["apply_scores"]([pin], [dict(row, **changed)])
        pin["sha256"] = digest[:12] + "0" * 52
        importer["apply_scores"]([pin], rows)
        self.assertNotIn("kingy", pin["model_specs"])
