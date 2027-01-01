"""Small synthetic rate cards with the headers and units each provider publishes."""
import json
import unittest

from scripts import direct
from scripts.direct.common import Listings


def table(*rows):
    return "<table>" + "".join("<tr><td>" + row.replace("|", "</td><td>") + "</td></tr>" for row in rows) + "</table>"


def markdown(header, *rows):
    return "\n".join("|" + row + "|" for row in (header, "---|" * header.count("|") + "---", *rows)) + "\n"


def catalog(*models, field="models"):
    data = json.dumps({field: models}, separators=(",", ":"))
    return "".join(f"<script>self.__next_f.push([1,{json.dumps(part)}])</script>" for part in (data[:9], data[9:]))


def read(provider, *pages):
    url, load, _ = direct.SOURCES[provider]
    responses = iter(pages)
    feed = Listings(url, {}, lambda _: next(responses))
    load(feed)
    return feed.models


class CatalogTests(unittest.TestCase):
    def test_atlas_context_tiers_do_not_mix_with_storage_or_audio(self):
        def component(name, amount):
            return {"row_id": name, "our_price": amount, "requires_quote": False, "estimated": False,
                    "billing_unit": "/1M tokens"}

        rates = [component("input", 1), component("output", 3), component("cache-write", 2),
                 component("cache-write-1h", 5), component("input-threshold-200000", 2),
                 component("output-threshold-200000", 4)]
        model = {"type": "chat", "id": "org/chat", "name": "Chat", "display": True, "price_rows": rates}
        rows = read("atlas-cloud", catalog(model, model | {"price_rows": [{"row_id": "audio"}]}, {"type": "video"}))
        self.assertEqual(rows["org/chat"]["cost"], {"input": 1, "output": 3, "cache_write": 2,
                         "tiers": [{"input": 2, "output": 4, "tier": {"type": "context", "size": 200000}}]})
        for patch in ({"requires_quote": True}, {"estimated": True}, {"billing_unit": "/1K tokens"}):
            with self.assertRaises(ValueError):
                read("atlas-cloud", catalog(model | {"price_rows": [rates[0] | patch, rates[1]]}))

    def test_inworld_free_output_requires_explicit_billing_evidence(self):
        decision = {"spec": {"contextLength": 777, "deprecationDate": None}, "modelType": "Decision",
                    "pricing": {"inputPer1M": 0.1, "outputPer1M": None}, "title": "One", "apiModelId": "one"}
        page = catalog(decision, decision | {"apiModelId": "two"}, decision | {"spec": {"deprecationDate": "soon"}})
        rows = read("inworld", page, "Decisions bill input tokens only")
        self.assertEqual(set(rows), {"one", "two"})
        self.assertEqual(rows["two"]["type"], "decision")
        self.assertEqual(rows["one"]["cost"], {"input": 0.1, "output": 0})
        with self.assertRaises(ValueError):
            read("inworld", page, "Contact sales")

    def test_pearl_launch_notice_and_reka_text_tiers(self):
        page = catalog({"id": "one", "inputPricePerMTokUsd": "0.08", "outputPricePerMTokUsd": "3.00",
                        "displayName": "Lab: One"}, field="rows")
        self.assertIn("Promotional", read("pearl-research", "special launch discounts" + page)["one"]["description"])
        self.assertNotIn("Promotional", read("pearl-research", page)["one"]["description"])
        record = {"group": "text", "price": {"unit": "Mtok"}, "name": "Two", "id": "two",
                  "rates": {"input": 2, "output": 3}, "tiers": []}
        self.assertEqual(set(read("reka", catalog(record, {"group": "video"}))), {"two"})
        with self.assertRaises(ValueError):
            read("reka", catalog(record | {"tiers": ["extra"]}))
        with self.assertRaises(ValueError):
            read("reka", catalog(record) * 2)


class GuideTests(unittest.TestCase):
    def test_akash_and_hyperbolic_use_the_specified_units(self):
        prices = markdown("Model ID|Context|Input|Output|Cache read", "one|64K|$1|$2|—")
        self.assertEqual(read("akashml", "Text models — per 1M tokens\n" + prices)["one"]["cost"],
                         {"input": 1, "output": 2})
        with self.assertRaises(ValueError):
            read("akashml", "per thousand tokens\n" + prices)
        guide = "USD per million tokens\n" + markdown("Model ID|Context window|Max output", "two|8,192|2,048")
        guide += "\n" + markdown("Model ID|Input|Cached input|Output", "two|$0.4|$0.02|$1.2")
        model = read("hyperbolic", guide)["two"]
        self.assertEqual((model["context_tokens"], model["output_tokens"], model["cost"]["cache_read"]), (8192, 2048, 0.02))

    def test_aws_five_minute_cache_and_paired_context_threshold(self):
        ids = markdown("Model|Model ID", "New|v2", "Old (deprecated)|v1")
        prices = markdown("Model|Base input tokens|5m cache writes|1h cache writes|Cache hits and refreshes|Output tokens",
                          "New (for prompts up to 200,000 tokens)|$1 / MTok|$2 / MTok|$9 / MTok|$0.1 / MTok|$5 / MTok",
                          "New (for prompts over 200,000 tokens)|$2 / MTok|$4 / MTok|$9 / MTok|$0.2 / MTok|$10 / MTok")
        cost = read("claude-on-aws", ids, prices)["v2"]["cost"]
        self.assertEqual(cost["cache_write"], 2)
        self.assertEqual(cost["tiers"][0]["tier"]["size"], 200000)
        with self.assertRaises(ValueError):
            read("claude-on-aws", ids, prices.replace("over 200", "over 300"))

    def test_quiver_svg_and_sail_default_tier(self):
        prices = "USD per 1 million tokens\n" + markdown("Model|Input|Cached input|Cache write|Output",
                    "[One](/developers/models/arrow-2-5)|$1|$0.1|$2|$5")
        ids = markdown(" Property | One ", "API model ID|one", "Output modality|SVG",
                       "Context window|128,000 tokens", "Maximum output|4,096 tokens")
        self.assertEqual(read("quiver", prices, ids)["one"]["output_modalities"], ["svg"])
        tiers = "USD · per 1M tokens" + table("Model|Tier|Input|Cached|Output", "One one|Default (ASAP)|$1|$0.1|$5",
                                            "One one|Flex|$0.2|$0.01|$1")
        self.assertEqual(read("sail-research", tiers)["one"]["cost"]["output"], 5)

    def test_input_only_services_use_exact_model_ids(self):
        page = "Public API, per 1M input tokens:\n- Text: $0.05\nOutput tokens are never billed"
        models = read("scaledown", page, '"classify"', '"extract"', '"summarize"', '"toolcall"')
        self.assertEqual(models["summarize"]["cost"], {"input": 0.05, "output": 0})
        header = "Model|Price per thousand tokens|Price per million tokens"
        rates = "# Text Embeddings\n" + markdown(header, "embed<br />chunk|$0.001|$1")
        rates += "\n# Rerankers\n" + markdown(header, "rank|$0.003|$3")
        entries = read("voyageai", rates, *(table("Model|Context window", key + "|32,000")
                                           for key in ("embed", "chunk", "rank")))
        self.assertEqual(entries["rank"]["type"], "reranking")
        self.assertEqual(entries["chunk"]["cost"], {"input": 1, "output": 0})


class PageTests(unittest.TestCase):
    def test_ai21_request_alias_and_alchemy_public_ids(self):
        guide = markdown("Model|Model Size|Max Tokens|Version|Snapshot|API Endpoint",
                         "Alpha|10B|4096|1|one-dated|one", "Legacy|10B|4096|0|old|N/A")
        sheet = "Alpha $0.8 / 1M input tokens $2 / 1M output tokens"
        self.assertEqual(set(read("ai21", sheet, guide)), {"one"})
        prices = "New models per 1M tokens Input Output Context New $0.5 $1.25 16K vs closed models"
        links = '<a href="https://bad.invalid/open-models/a">New</a><a href="/open-models/new">New</a>'
        page = "Token Based APIs : available Model ID org/new"
        self.assertEqual(read("alchemy", prices, links, page)["org/new"]["cost"]["input"], 0.5)

    def test_baidu_exact_matches_and_currency(self):
        rates = table("Model Name|Version Name|Service Content|Sub-item|Online Inference|Unit",
                      "One|ONE|Text|Input|1|$/M tokens", "Cache Hit|0.1|$/M tokens", "Output|4|$/M tokens")
        models = table("Name|model Parameter Endpoint ID|Max Output (token)", "One|one|[1, 6000]", "Other|other|[1, 100]")
        self.assertEqual(read("baidu", rates, models)["one"]["output_tokens"], 6000)
        with self.assertRaises(ValueError):
            read("baidu", rates.replace("$/M", "CNY/M"), models)

    def test_celeris_free_and_decart_contact_sales(self):
        guide = table("Model|What it's for", "one|chat") + table("Property|Value", "Model name ( model field)|one",
                      "Max output ( max_tokens )|100 tokens", "Context window|500 tokens")
        prices = table("Model|Input tokens|Cached input tokens|Output tokens",
                       "one|US$1 per million|US$0.1 per million|Free")
        self.assertEqual(read("celeris", guide, prices)["one"]["cost"]["output"], 0)
        cards = table("Model|$/1M input|$/1M cached|$/1M output", "One v1|$2|$0.1|$4", "Other|Contact sales")
        detail = "**Model ID** | `org/one` | **Context** | 16,000 tokens"
        result = read("decart", "| `org/one` |", "[One](https://docs.cogito.decart.ai/models/one.md)", cards, detail)
        self.assertEqual(set(result), {"org/one"})

    def test_kt_rejects_multiple_prices_discounts_and_other_hosts(self):
        prices = table("|모델|입/출력형식|개발사|컨텍스트|입력단가|출력단가|제공사",
                       "|One kt/one|text|KT|261K|₩200 $0.2 / 1M 토큰|₩800 $0.8 / 1M 토큰|KT",
                       "|Two lab/two|text|Lab|128K|$1 / 1M 토큰|$2 / 1M 토큰|Other")
        result = read("kt", prices)
        self.assertEqual(set(result), {"kt/one"})
        self.assertEqual(result["kt/one"]["cost"], {"input": 0.2, "output": 0.8})
        for bad in ("$0.1 $0.2", "₩300", "20% $0.1"):
            with self.assertRaises(ValueError):
                read("kt", prices.replace("$0.2", bad))

    def test_parasail_must_agree_across_request_examples(self):
        links = '<a href="/models/one">One</a><a href="//bad.invalid">Other</a>'
        card = ('One — Lab Pricing per 1M tokens $1 in · $3 out (as of 2026-12-28 UTC) '
                'Endpoint deployment model="lab/one" {"model": "lab/one"}')
        self.assertEqual(set(read("parasail", links, card)), {"lab/one"})
        with self.assertRaises(ValueError):
            read("parasail", links, card.replace('model="lab/one"', 'model="wrong"'))

    def test_perceptron_example_and_relace_cache_read(self):
        page = 'model = "perceptron-mk1" Cost Calculator $1 /1M in · $2 /1M out'
        self.assertIn("video", read("perceptron", page)["perceptron-mk1"]["input_modalities"])
        rates = 'US dollars per million tokens<a href="/models/one">One</a>' + table(
            "Model|Context|Modalities|Input|Cached|Output", "One lab/one|1M|text|$1|$0.2|$4")
        self.assertEqual(read("relace", rates)["lab/one"]["cost"]["cache_read"], 0.2)
