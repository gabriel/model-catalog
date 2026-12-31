"""Public River inference prices and limits. No API key or account access."""
import json
import math
import re
from urllib.request import Request, urlopen

SOURCE = "https://docs.river.ai/guides/inference-models/"
PRICING = "https://console.river.ai/api/public/pricing"
LIMITS = SOURCE.rstrip("/") + ".md"


def tokens(text):
    match = re.fullmatch(r"([0-9]+(?:,[0-9]{3})*)(K?) tokens", text)
    if not match:
        raise ValueError(f"Invalid River token limit: {text}")
    return int(match[1].replace(",", "")) * (1024 if match[2] else 1)


def provider(payload, guide):
    # Training, sampling and fine-tuning prices are not inference routes.
    rows = payload["inference"]
    if not isinstance(rows, list) or not rows:
        raise ValueError("Missing River inference prices")
    limits = {}
    table = re.search(r"^\|\s*Model ID\s*\|\s*Context[^|]*\|\s*Maximum output\s*\|[^\n]*\n"
                      r"\|[-: |]+\n((?:\|[^\n]+(?:\n|$))+)", guide, re.MULTILINE)
    if not table:
        raise ValueError("Missing River inference limits")
    for line in table[1].splitlines():
        model, context, output = map(str.strip, line.strip("|").split("|"))
        model = model.strip("`")
        context, output = tokens(context), tokens(output)
        if not model or model in limits or not 0 < output <= context:
            raise ValueError(f"Invalid River limits for {model}")
        limits[model] = {"context": context, "output": output}
    all_tools = "All models support streaming, reasoning, and function calling." in guide
    models = {}
    for row in rows:
        model = row["model"]
        cost = {"input": row["input"], "output": row["output"], "cache_read": row["cached_input"]}
        if (not isinstance(model, str) or not model.strip() or model in models or any(
                type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in cost.values())):
            raise ValueError(f"Invalid or duplicate River price for {model}")
        record = {"id": model, "name": model.split("/")[-1], "cost": cost, "cost_source_url": PRICING,
                  "source_url": SOURCE, "catalog_only": True}
        if all_tools:
            record.update(reasoning=True, tool_call=True)
        # The price feed can list a new route before its documentation arrives.
        if model in limits:
            record["limit"] = limits[model]
        models[model] = record
    if not models.keys() & limits.keys():
        raise ValueError("River limits and pricing have no models in common")
    return {"name": "River.ai", "models": models}


def fetch():
    headers = {"User-Agent": "model-catalog (+https://github.com/gabriel/model-catalog)"}
    with urlopen(Request(PRICING, headers=headers), timeout=30) as response:
        payload = json.load(response)
    with urlopen(Request(LIMITS, headers=headers), timeout=30) as response:
        return provider(payload, response.read().decode())
