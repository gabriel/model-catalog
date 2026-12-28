"""Local download labels are shared by both sites and both native apps."""
import json
from pathlib import Path
import runpy
import unittest

ROOT = Path(__file__).resolve().parents[1]
update = runpy.run_path(str(ROOT / "scripts/update-model-catalog.py"))


class LocalNameTests(unittest.TestCase):
    def test_catalog_names_are_unique_and_match_the_reviewed_specs(self):
        catalog = json.loads((ROOT / update["CATALOG"]).read_text())
        self.assertFalse(update["normalize_names"](catalog))
        names = [pin["name"] for pin in catalog["local_chat"]["models"]]
        self.assertEqual(len(names), len(set(name.casefold() for name in names)))
        self.assertIn("Qwen 4 35B (3B-IQ3-XXS)", names)
        self.assertIn("Muse Glimmer 30B (30B-Q4_K-M)", names)
        self.assertIn("Muse Glimmer 1.5 30B (30B-Q4_K-M)", names)
        for name in names:
            self.assertEqual(name, " ".join(name.split()))

    def test_optional_labels_and_quantization_grades(self):
        specs = {"edition": "Mini", "version": "3.10.0", "parameters_b": 8, "active_parameters_b": 1.5}
        pin = {"family": "Example", "model_specs": specs, "quantization": "UD-Q4_K_M"}
        self.assertEqual(update["local_chat_name"](pin), "Example Mini 3.10.0 8B (1.5B-UD-Q4_K-M)")
        del specs["edition"], specs["version"]
        for quant in ("Q6_K", "Q8_0", "BF16"):
            pin["quantization"] = quant
            self.assertEqual(update["local_chat_name"](pin), f"Example 8B (1.5B-{quant})")
