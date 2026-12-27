"""Offline tests for the normal catalog refresh against a synthetic public Hub."""
import datetime
import copy
import io
import json
import os
from pathlib import Path
import runpy
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "update-model-catalog.py"


def gguf(split_count, architecture=b"llama", file_type=15):
    def string(value):
        return struct.pack("<Q", len(value)) + value

    fields = {
        b"general.architecture": architecture,
        b"general.file_type": file_type,
        architecture + b".context_length": 16384,
        b"tokenizer.chat_template": b"{{ messages }}",
        b"split.count": split_count,
    }
    data = struct.pack("<4sIQQ", b"GGUF", 3, 1, len(fields))
    for key, value in fields.items():
        data += string(key)
        data += struct.pack("<II", 4, value) if isinstance(value, int) else struct.pack("<I", 8) + string(value)
    return data


class HubRefreshTests(unittest.TestCase):
    def test_downloads_cover_the_repository_and_preserve_real_zeroes(self):
        refresh = runpy.run_path(str(SCRIPT))["refresh_hub_downloads"]
        models = [
            {"repository": "a/gguf", "model_specs": {"version": "4"}},
            {"repository": "a/gguf", "archived": True},
            {"repository": "b/gguf"}, {"repository": "library/c", "ollama_tag": "latest"}, {},
        ]
        catalog = {"local_chat": {"models": models}}

        def response(url, timeout):
            source = url.removeprefix("https://huggingface.co/api/models/").removesuffix("?expand=downloadsAllTime")
            count = {"a/gguf": 3_500_000_000, "b/gguf": 0}[source]
            return io.BytesIO(json.dumps({"id": source, "downloads": 42, "downloadsAllTime": count}).encode())

        with patch("urllib.request.urlopen", side_effect=response) as request:
            self.assertTrue(refresh(catalog))
            self.assertEqual(request.call_count, 2)
            self.assertFalse(refresh(catalog))
        self.assertEqual(models[0]["model_specs"]["version"], "4")
        first, other, zero = [m["model_specs"]["hugging_face_downloads"] for m in models[:3]]
        self.assertEqual(first, other)
        self.assertEqual(first["all_time"], 3_500_000_000)
        datetime.date.fromisoformat(first["as_of"])
        self.assertEqual(zero["all_time"], 0)
        self.assertTrue(all("model_specs" not in m for m in models[3:]))

    def test_invalid_download_totals_leave_the_previous_snapshot_intact(self):
        refresh = runpy.run_path(str(SCRIPT))["refresh_hub_downloads"]
        before = {"local_chat": {"models": [{"repository": "a/one"}, {"repository": "b/two"}]}}
        for invalid in [None, False, -1, 1.5, "5", 2**53]:
            def response(url, timeout):
                data = {"id": "a/one", "downloadsAllTime": 31} if "a/one" in url else {
                    "id": "b/two", "downloadsAllTime": invalid}
                return io.BytesIO(json.dumps(data).encode())
            catalog = copy.deepcopy(before)
            with patch("urllib.request.urlopen", side_effect=response), self.assertRaises(ValueError):
                refresh(catalog)
            self.assertEqual(catalog, before)

    def test_feed_updates_do_not_expand_reviewed_effort_choices(self):
        refresh = runpy.run_path(str(SCRIPT))["import_info"]
        choices = [{"type": "effort", "values": ["high"], "default": "high"}]
        previous = {"openrouter": {"models": {"known": {"reasoning_options": choices}}}}
        feeds = {key: {"models": {"example": {}}} for key in ("google", "anthropic", "openai")}
        feeds["openrouter"] = {"models": {
            model: {"reasoning_options": [{"type": "effort", "values": ["low", "high"], "default": "low"}]}
            for model in ("known", "new")
        }}
        models = refresh(feeds, previous)["openrouter"]["models"]
        self.assertEqual(models["known"]["reasoning_options"], choices)
        self.assertNotIn("default", models["new"]["reasoning_options"][0])

    def test_nine_character_tool_id_templates_use_structured_emulation(self):
        capabilities = runpy.run_path(str(SCRIPT))["chat_capabilities"]
        template = "{% if tools %}{% if tool_call.id|length != 9 %}error{% endif %}{% endif %}"
        self.assertEqual(capabilities({"tokenizer.chat_template": template}, "Example"), ["Emulated tools"])
        self.assertEqual(capabilities({"tokenizer.chat_template": "{{ tools }}"}, "Example"), ["Native tools"])

    def test_qwen4_requires_a_lookup_table_and_reports_lazy_weights(self):
        read = runpy.run_path(str(SCRIPT))["gguf_metadata"]
        def tensor(name, offset):
            return struct.pack("<Q", len(name)) + name + struct.pack("<IQIQ", 1, 32, 0, offset)

        header = gguf(1, b"qwen4exp")
        with self.assertRaisesRegex(ValueError, "missing Qwen4"):
            read(header + tensor(b"output.weight", 0))
        header = header[:8] + struct.pack("<Q", 2) + header[16:]
        fields = read(header + tensor(b"per_layer_token_embd.weight", 0) + tensor(b"output.weight", 6 << 30))
        self.assertEqual(fields["disk_backed_weight_bytes"], 6 << 30)

    def test_capability_probe_is_bound_to_the_exact_weights_and_tool_mode(self):
        apply = runpy.run_path(str(SCRIPT))["apply_probe_results"]
        pin = {"id": "example", "sha256": "a" * 64, "capabilities": ["Emulated tools"]}
        catalog = {"local_chat": {"models": [pin]}}
        report = {"id": "example", "sha256": "a" * 64, "tool_mode": "emulated",
                  "structured_output": True, "tool_selection": False}
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder) / "probe.log"
            for change in ({"sha256": "b" * 64}, {"tool_mode": "native"}, {"tool_result": "yes"}):
                log.write_text("FRITZ_CAPABILITIES " + json.dumps(report | change))
                with self.assertRaises(ValueError):
                    apply(catalog, log)
                self.assertNotIn("capability_tests", pin)
            log.write_text("FRITZ_CAPABILITIES " + json.dumps(report))
            self.assertTrue(apply(catalog, log))
            self.assertEqual(pin["capability_tests"], {"structured_output": True, "tool_selection": False})
            self.assertNotIn("runtime_verified", pin)
            self.assertFalse(apply(catalog, log))

    def test_bare_q4_k_uses_header_type_and_skips_dflash(self):
        pin = runpy.run_path(str(SCRIPT))["hub_pin"]
        weights = "Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf"
        revision = "a" * 40
        files = [{"path": name, "size": 1024, "lfs": {"oid": "b" * 64, "size": 1024},
                  "lastCommit": {"date": "2026-12-18", "id": revision}}
                 for name in ("dflash-" + weights, weights)]

        def read(file_type=14, requested=""):
            with patch.dict(pin.__globals__, hub_json=lambda url: files if "/tree/" in url else {"sha": revision}), \
                    patch("urllib.request.urlopen", return_value=io.BytesIO(gguf(1, b"muse-glimmer", file_type))):
                return pin("meta-models/Muse-Glimmer-1.5-30B-GGUF", requested, {"muse-glimmer"},
                           {14: "Q4_K_S", 15: "Q4_K_M", 7: "Q8_0"})

        model = read()
        self.assertEqual(model["file"], weights)
        self.assertEqual(model["quantization"], "Q4_K_S")
        self.assertFalse(model["runtime_verified"])
        with self.assertRaisesRegex(ValueError, "Q4_K filename"):
            read(7)
        with self.assertRaisesRegex(ValueError, "no matching standalone GGUF"):
            read(requested="dflash-" + weights)

    def test_normal_refresh_keeps_unverified_single_files_and_preserves_verified_pins(self):
        revision = "a" * 40
        today = datetime.date.today().isoformat()
        models = [{"id": "publisher/" + name, "createdAt": today, "pipeline_tag": "text-generation"}
                  for name in ("missing", "large", "split", "gated", "projector", "duplicate", "draft")]
        origins = {key: {"models": {"example": {}}} for key in ("google", "anthropic", "openai", "openrouter")}

        def response(request, timeout):
            url = request if isinstance(request, str) else request.full_url
            if url.endswith("/missing"):
                raise HTTPError(url, 404, "unavailable", {}, None)
            if url == "https://models.dev/api.json":
                result = origins
            elif "/api/models?" in url:
                result = models
            elif "/tree/" in url:
                name = "mmproj-Q4_K_M.gguf" if "/projector/" in url else "large-Q4_K_M.gguf"
                if "/draft/" in url:
                    name = "dspark-Example-Q8_0.gguf"
                result = [{"path": name, "size": 90 << 30, "lfs": {"oid": "b" * 64, "size": 90 << 30},
                           "lastCommit": {"date": today, "id": revision}}]
            elif "/resolve/" in url:
                self.assertNotIn("/draft/", url)
                self.assertIn("/resolve/" + revision + "/", url)
                self.assertTrue(request.get_header("Range").startswith("bytes=0-"))
                return io.BytesIO(gguf(2 if "/split/" in url else 1))
            else:
                result = {"sha": revision, "gated": url.endswith("/gated")}
            return io.BytesIO(json.dumps(result).encode())

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "catalog.json"
            path.write_text(json.dumps({"catalog_version": 1, "local_chat": {"models": []},
                                        "model_info": {"providers": {}}}))
            (root / "include").mkdir()
            (root / "src").mkdir()
            (root / "include/llama.h").write_text("LLAMA_FTYPE_MOSTLY_Q4_K_M = 15,")
            (root / "src/llama-arch.cpp").write_text('{ LLM_ARCH_LLAMA, "llama" }')
            main = runpy.run_path(str(SCRIPT))["main"]
            with patch.dict(main.__globals__, CATALOG=path), patch.dict(os.environ, FRITZ_LLAMA_SOURCE=directory), \
                    patch.object(sys, "argv", [str(SCRIPT)]), patch("urllib.request.urlopen", response):
                main()
                catalog = json.loads(path.read_text())
                (model,) = catalog["local_chat"]["models"]
                self.assertEqual(model["repository"], "publisher/large")
                self.assertEqual(model["limit"]["context"], 16384)
                self.assertNotIn("automatic_target", model["limit"])
                self.assertFalse(model["runtime_verified"])
                model["runtime_verified"] = True
                path.write_text(json.dumps(catalog))
                main()
                self.assertEqual(json.loads(path.read_text()), catalog)
                with patch.object(sys, "argv", [str(SCRIPT), "--hugging-face", "publisher/large:large-Q4_K_M.gguf"]):
                    main()
                    self.assertEqual(json.loads(path.read_text()), catalog)
                with patch.object(sys, "argv", [str(SCRIPT), "--hugging-face", "publisher/split"]):
                    with self.assertRaisesRegex(SystemExit, "split"):
                        main()
                    self.assertEqual(json.loads(path.read_text()), catalog)


class InstalledFilesTests(unittest.TestCase):
    def test_new_pins_and_metadata_are_allowed_but_existing_files_are_stable(self):
        check = runpy.run_path(str(SCRIPT))["check_installed_files"]
        source = {"local_chat": {"models": [{"id": "original", "file": "one.gguf",
                    "size": 10, "sha256": "a" * 64}]}, "local_decision": {"models": []}}
        updated = copy.deepcopy(source)
        row = updated["local_chat"]["models"][0]
        updated["local_chat"]["models"].append(dict(row, id="new", file="new.gguf"))
        row["description"] = "Corrected metadata"
        check(source, updated)
        row["sha256"] = "b" * 64
        with self.assertRaisesRegex(SystemExit, "new ID"):
            check(source, updated)
        updated["local_chat"]["models"].pop(0)
        with self.assertRaisesRegex(SystemExit, "saved chats"):
            check(source, updated)


if __name__ == "__main__":
    unittest.main()
