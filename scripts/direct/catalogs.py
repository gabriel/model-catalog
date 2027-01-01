"""Read structured pricing data embedded in first-party public catalogs."""
from collections import defaultdict
from decimal import Decimal
import json
import re

from .common import price, rate, tokens


def catalog(feed, url, field="models"):
    # Parse only the JSON payloads in the page. Never execute any page script.
    decoder = json.JSONDecoder(parse_float=Decimal)
    page = feed.get(url)
    chunks = [decoder.raw_decode(page, match.end())[0]
              for match in re.finditer(r"self\.__next_f\.push\(\[1,", page)]
    text = "".join(chunks)
    marker = f'"{field}":['
    if text.count(marker) != 1:
        raise ValueError("missing or ambiguous public model list")
    rows, _ = decoder.raw_decode(text, text.index(marker) + len(marker) - 1)
    if not rows:
        raise ValueError("empty public model list")
    return rows


def atlas(feed):
    url = "https://www.atlascloud.ai/pricing/models"
    for model in catalog(feed, url):
        if model["type"] != "chat" or not model["display"]:
            continue
        rows = model["price_rows"]
        if any("audio" in p["row_id"] for p in rows):
            continue
        # Distinguish a context threshold from storage duration. Only the
        # default cache write belongs in the catalog's single cache_write field.
        prices = defaultdict(dict)
        extended = False
        for p in rows:
            if p["billing_unit"] != "/1M tokens" or p["requires_quote"] or p["estimated"]:
                raise ValueError("unexpected Atlas Cloud billing rate")
            label, _, threshold = p["row_id"].partition("-threshold-")
            label = label.replace("-", "_")
            if label in ("cache_write_30m", "cache_write_1h", "cache_write_12h"):
                extended = True
                continue
            tier = prices[tokens(threshold) if threshold else 0]
            if label not in ("input", "output", "cache_read", "cache_write") or label in tier:
                raise ValueError("unknown or duplicate Atlas Cloud price component")
            tier[label] = rate(p["our_price"])
        if any(not {"input", "output"} <= cost.keys() for cost in prices.values()):
            raise ValueError("incomplete Atlas Cloud tier")
        cost = prices.pop(0)
        if prices:
            cost["tiers"] = [p | {"tier": {"type": "context", "size": size}}
                             for size, p in sorted(prices.items())]
        feed.add(model["id"], cost, name=model["name"], source=url, context=model.get("context_length"),
                 output=model.get("max_output_length"),
                 description="Base token rate. Extended cache storage is separate." if extended else None)


def inworld(feed):
    url = "https://inworld.ai/models"
    decisions = "https://docs.inworld.ai/router/decisions.md"
    for row in catalog(feed, url):
        spec = row["spec"]
        if row["modelType"] not in ("Reasoning", "LLM", "Decision") or spec["deprecationDate"]:
            continue
        p = row["pricing"]
        decision = row["modelType"] == "Decision"
        output = p["outputPer1M"]
        if decision and output is None:
            # Only the Decisions contract explicitly makes output free.
            if "Decisions bill input tokens only" not in feed.get(decisions):
                raise ValueError("check Inworld decision billing")
            output = 0
        cost = price(p["inputPer1M"], output, p.get("cacheReadPer1M"), p.get("cacheWritePer1M"))
        feed.add(row["apiModelId"], cost, source=url, name=row["title"], context=spec.get("contextLength"),
                 output=spec.get("maxCompletionTokens"), kind="decision" if decision else None,
                 description="Decisions API preview. Only input tokens are billed." if decision and not output else None)


def pearl(feed):
    url = "https://pearlresearch.ai/pricing"
    page = feed.get(url).lower()
    promo = "launch pricing" in page or "special launch discounts" in page
    for row in catalog(feed, url, "rows"):
        cost = price(row["inputPricePerMTokUsd"], row["outputPricePerMTokUsd"], row.get("cachedInputPricePerMTokUsd"))
        feed.add(row["id"], cost, name=row["displayName"].split(": ")[-1], source=url, context=row.get("contextWindow"),
                 description="Promotional serverless launch rates." if promo else "Serverless inference rates.")


def reka(feed):
    url = "https://developer.reka.ai/models"
    for row in catalog(feed, url):
        if row["group"] != "text":
            continue
        if row["price"]["unit"] != "Mtok" or row["tiers"]:
            raise ValueError("unsupported Reka pricing")
        p = row["rates"]
        feed.add(row["id"], price(p["input"], p["output"], p.get("cacheRead")), source=url, name=row["name"],
                 context=row.get("contextTokens"), output=row.get("maxOutput"))


SOURCES = {
    "atlas-cloud": ("https://www.atlascloud.ai/models/llm", atlas, False),
    "inworld": ("https://docs.inworld.ai/api-reference/modelsAPI/modelservice/list-models.md", inworld, False),
    "pearl-research": ("https://platform.pearlresearch.ai/docs", pearl, False),
    "reka": ("https://docs.reka.ai/pricing", reka, False),
}
