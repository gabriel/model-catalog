"""Exercise public API units, source ownership and the daily publication boundary offline."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from scripts import catalog_source as source, direct, openrouter
from scripts.direct import common


def payload(*rows, **attrs):
    return json.dumps({"data": rows, **attrs})


def avian(key, amount=0.4):
    return {"id": key, "pricing": {"input_per_million": amount, "output_per_million": 2},
            "context_length": 65536, "max_output": 4096}


def parse(provider, *responses, previous=None):
    url, loader, _ = direct.SOURCES[provider]
    get = Mock(side_effect=responses)
    feed = common.Listings(url, previous or {}, get)
    loader(feed)
    return feed.models


class PublicAPITests(unittest.TestCase):
    def test_per_token_and_microdollar_conversion_no_upstream_controls(self):
        row = {"id": "lab/a", "name": "A", "pricing": {"prompt": "0.00000037", "completion": "1e-6",
               "input_cache_read": "0.00000002"}, "context_length": 5000, "max_completion_tokens": 192,
               "adapter": "responses", "verified": True, "catalog_only": False, "base_url": "https://bad.invalid",
               "provider_id": "openai", "tool_call": True, "request_profile": "evil"}
        for provider in ("aion-labs", "nextbit"):
            models = parse(provider, payload(row, row | {"id": "old", "expires_at": "2026-12-01"}))
            self.assertEqual(set(models), {"lab/a"})
            model = models["lab/a"]
            self.assertEqual(model["cost"], {"input": 0.37, "output": 1, "cache_read": 0.02})
            self.assertTrue(model["catalog_only"])
            self.assertEqual(model["output_tokens"], 192)
            self.assertFalse({"adapter", "verified", "base_url", "provider_id", "tool_call", "request_profile"} & model.keys())
        micro = {"model": "one", "input_price": 17000, "output_price": 85000, "cache_read_price": 0}
        models = parse("darkbloom", json.dumps({"prices": [micro], "fallback_input_price": 1000}))
        self.assertEqual(models["one"]["cost"], {"input": 0.017, "output": 0.085, "cache_read": 0})
        with self.assertRaises(ValueError):
            parse("darkbloom", json.dumps({"prices": [micro | {"input_price": 0.017}]}))
        with self.assertRaises(ValueError):
            parse("darkbloom", json.dumps({"prices": [micro | {"input_usd": "$17.0000"}]}))
        for charge in ({"unit": "per_million_tokens"}, {"currency": "EUR"}, {"request": 1}):
            with self.assertRaises(ValueError):
                parse("nextbit", payload(row | {"pricing": row["pricing"] | charge}), previous={"lab/a": {}})

    def test_assembly_uses_global_default_rates_and_matching_documented_cache_prices(self):
        def tiers(a, b):
            return [{"price": a, "prompt_size": "0-100K"}, {"price": b, "prompt_size": "100K+"}]

        prices = [{"geo": "us", "tier": "default"}, {"geo": "global", "tier": "fast"},
                  {"geo": "global", "tier": "default", "input": tiers(1, 3), "output": tiers(2, 5)}]
        row = {"id": "one", "default_provider": {"id": "main"}, "providers": [{"id": "main", "prices": prices}],
               "pricing": {"global": {"prompt": 1, "completions": 2, "input_cache_read": 0.1}, "us": {"prompt": 9}}}
        base = {"id": "two", "pricing": {"global": {"prompt": 1, "completions": 2}}}
        guide = r"""| Model | Parameter | Prompt (per 1M) | Completion (per 1M) | Cache read (per 1M) | Cache write (per 1M) |
| --- | --- | --- | --- | --- | --- |
| Two | two | \$1 | \$2 | \$0.1 | |
| Three | three | \$3 | \$4 | \$0.3 | |
"""
        result = parse("assemblyai", payload(row, base, base | {"id": "three"}, {"retirement_date": "2027-01-10"}), guide)
        self.assertEqual(result["one"]["cost"]["tiers"], [
            {"input": 3, "output": 5, "tier": {"type": "context", "size": 100000}}])
        self.assertEqual(result["two"]["cost"], {"input": 1, "output": 2, "cache_read": 0.1})
        self.assertEqual(result["two"]["cost_source_url"], direct.SOURCES["assemblyai"][0])
        self.assertNotIn("cache_read", result["three"]["cost"])
        prices[-1]["output"][1]["prompt_size"] = "200K+"
        with self.assertRaises(ValueError):
            parse("assemblyai", payload(row))

    def test_particle_joins_only_exact_standard_aliases(self):
        guide = """| Public model ID | `lab/model` — listed by `/v1/models` |
| Request alias | `model` |
| Context window | 100,000 tokens |
| Output ceiling | requests clamped to 64,000 |
"""
        row = {"period": "standard", "model": "model", "inputUsdPerMillion": 0.07,
               "outputUsdPerMillion": 0.5, "cachedInputUsdPerMillion": 0.01}
        rates = json.dumps({"prices": [row, {"period": "fast"}], "skuPrices": [{"id": "web-search"}]})
        item = parse("particle-ai", guide, rates)["lab/model"]
        self.assertEqual(item["cost"], {"input": 0.07, "output": 0.5, "cache_read": 0.01})
        self.assertEqual(item["output_tokens"], 64000)
        with self.assertRaises(ValueError):
            parse("particle-ai", guide + guide.replace("lab/model", "other"), rates)

    def test_rotating_sample_rechecks_existing_ids_without_importing_every_active_model(self):
        row = {"id": "new", "pricing": {"input": 1, "output": 2, "prompt": "1e-6", "completion": "2e-6"},
               "context_length": 4096, "features": {}}
        result = parse("featherless", payload(row, {"id": "text-embed"}, row | {"id": "sound", "features": {
            "audio_output": True}}), payload(row | {"id": "known"}, row | {"id": "other"}), previous={"known": {}})
        self.assertEqual(set(result), {"known", "new"})
        old = {"new": {"description": "Gated", "description_source_url": "https://example.org"}}
        updated = parse("featherless", payload(row), previous=old)
        self.assertNotIn("description", updated["new"])
        self.assertNotIn("description_source_url", updated["new"])
        with self.assertRaises(ValueError):
            parse("featherless", payload(row | {"pricing": row["pricing"] | {"input": 1e-6}}))

    def test_reject_missing_and_invalid_rates_limits_and_incomplete_feeds(self):
        for amount in (None, "unknown", True, -1, "1e999", "1e-999", float("nan"), float("inf")):
            with self.subTest(amount=amount), self.assertRaises(ValueError):
                parse("avian", payload(avian("bad", amount)))
        row = avian("a")
        for data in (payload(), payload(row, row), payload(row, total=2), payload(row, has_more=True),
                     payload(row, next_cursor="page2"), payload(avian("invalid id")), payload(row | {"max_output": 0}),
                     payload(row | {"context_length": 100}), payload(row | {"context_length": True})):
            with self.subTest(data=data[:100]), self.assertRaises(ValueError):
                parse("avian", data)

    def test_public_download_retries_transient_errors_once_and_does_not_follow_redirects(self):
        url = direct.SOURCES["avian"][0]
        with patch.object(common, "build_opener") as build, patch.object(common.time, "sleep") as sleep:
            response = io.BytesIO(b"{}")
            response.status = 200
            request = build.return_value.open
            request.side_effect = [TimeoutError(), response]
            self.assertEqual(common.download(url), "{}")
            self.assertEqual(request.call_count, 2)
            sleep.assert_called_once()
            sent = request.call_args.args[0]
            self.assertEqual(sent.full_url, url)
            self.assertFalse(sent.has_header("Authorization"))
            build.assert_called_with(common.NoRedirect)
            self.assertIsNone(common.NoRedirect().redirect_request(sent, None, 302, "", {}, "https://bad.invalid"))
            request.side_effect = HTTPError(url, 403, "Forbidden", {}, None)
            with self.assertRaises(HTTPError):
                common.download(url)
            self.assertEqual(request.call_count, 3)


class PublicationTests(unittest.TestCase):
    def fetch(self, get, ids, data=source.DATA):
        return direct.fetch(source.read_rows(data, "providers"), source.read_rows(data, "remote_models"), ids, get=get)

    def test_reviewed_sources_only(self):
        registered = list(source.read_rows(source.DATA, "providers"))
        for key, (url, _, _) in direct.SOURCES.items():
            entry, = [p for p in registered if p.get("source_url") == url]
            self.assertEqual((entry["id"], entry["kind"]), (key, "discovery"))
        provider = next(p for p in registered if p["id"] == "avian")
        get = Mock()
        for bad in ({"kind": "inference"}, {"adapter": "a"}, {"source_url": "https://bad.invalid"}):
            with self.assertRaises(ValueError):
                direct.fetch([provider | bad], [], ["avian"], get=get)
        with self.assertRaises(ValueError):
            direct.fetch(registered, [], ["openai"], get=get)
        with self.assertRaises(ValueError):
            direct.fetch(registered, [{"provider_id": "avian", "catalog_only": False}], ["avian"], get=get)
        get.assert_not_called()

    def test_bad_or_truncated_source_cannot_publish_partial_results(self):
        for data in (payload(avian("only-one")), payload(avian("ok"), {"id": "incomplete"}), "<html>error</html>"):
            result = self.fetch(lambda url: data, ["avian"])
            self.assertFalse(result.sources)
            self.assertTrue(result.checks["avian"].error)
            self.assertGreater(result.checks["avian"].retained, 0)

    def test_one_atomic_release_and_replay_with_partial_and_unavailable_providers(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "catalog/data"
            shutil.copytree(source.DATA, data)
            db = Path(tmp) / source.DATABASE
            db.parent.mkdir(parents=True)
            report = Path(tmp) / "docs/provider-discovery.md"
            original = source.load(data)
            rows = list(source.read_rows(data, "remote_models"))
            keys = [m["id"] for m in rows if m["provider_id"] == "avian" and not m.get("unlisted")]
            dark = [m["id"] for m in rows if m["provider_id"] == "darkbloom" and not m.get("unlisted")]
            listing = openrouter.Directory({"data": [{"slug": p["slug"], "name": p["name"]}
                                                    for p in source.read_rows(data, "openrouter_providers")
                                                    if not p.get("unlisted")]})

            def download(url):
                if url == direct.SOURCES["avian"][0]:
                    return payload(*(avian(k, 1.5) for k in keys[1:]), avian("just-added"))
                if url == "https://api.darkbloom.dev/v1/pricing":
                    return json.dumps({"prices": [{"model": dark[0], "input_price": 20000, "output_price": 90000}]})
                if url == "https://tokenfactory.kt.com/models":
                    raise HTTPError(url, 403, "ignored | untrusted", {}, None)
                self.fail(url)

            def refresh():
                current = source.load(data)
                updates = self.fetch(download, ["kt", "darkbloom", "avian", "avian"], data)
                with redirect_stdout(io.StringIO()) as out:
                    source.refresh(current, current, data, direct=updates, directory=listing)
                self.assertIn("2 of 3 refreshed", out.getvalue())
                self.assertIn("kt (HTTP 403", out.getvalue())
                return db.read_bytes(), report.read_text()

            first = refresh()
            self.assertIn("Direct provider refresh", first[1])
            self.assertNotIn("untrusted", first[1])
            self.assertIn("avian / just-added", first[1])
            self.assertEqual(first, refresh())
            result = source.load(data)
            self.assertEqual(result["catalog_version"], original["catalog_version"] + 1)
            self.assertEqual(result["model_info"], original["model_info"])
            models = {(m["provider_id"], m["id"]): m for m in source.read_rows(data, "remote_models")}
            self.assertTrue(models["avian", "just-added"]["catalog_only"])
            self.assertTrue(models["avian", keys[0]]["unlisted"])
            self.assertFalse(models["darkbloom", dark[1]].get("unlisted"))
            for row in rows:
                if row["provider_id"] not in ("avian", "darkbloom"):
                    self.assertEqual(models[row["provider_id"], row["id"]], row)
            for row in source.read_rows(source.DATA, "prices"):
                if (row["provider_id"], row["model_id"]) in (("avian", keys[0]), ("darkbloom", dark[1]), ("kt", "kt/midm-k-3.0-pro")):
                    self.assertIn(row, source.read_rows(data, "prices"))
            for table in ("request_profiles", "provider_verifications", "providers"):
                filename = table + ".jsonl"
                self.assertEqual((data / filename).read_bytes(), (source.DATA / filename).read_bytes())
