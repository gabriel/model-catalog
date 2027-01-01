"""Public JSON feeds. Only model IDs, token limits and standard token rates are imported."""
from decimal import Decimal
import re

from .common import model_id, price, rate, tokens
from .tables import dollars, markdown


def pricing(row, unit):
    data = row["pricing"]
    if data.get("currency", "USD") != "USD" or data.get("unit", unit) != unit:
        raise ValueError("unexpected API currency or billing unit")
    return data


def per_token(feed, url=None):
    # Aion and Nextbit publish decimal USD per token, including cache reads.
    for row in feed.rows(url):
        if row.get("expires_at"):
            continue
        p = pricing(row, "per_token")
        architecture = row.get("architecture", {})
        if (rate(p.get("request", 0)) or rate(p.get("image", 0))
                or architecture.get("output_modalities", ["text"]) != ["text"]
                or not architecture.get("modality", "text->text").endswith("->text")):
            if row["id"] in feed.previous:
                raise ValueError("review changed billing for a listed model")
            continue
        cost = price(p["prompt"], p["completion"], p.get("input_cache_read"), factor=1_000_000)
        feed.add(row["id"], cost, name=row["name"].removeprefix("AionLabs: "), pricing=url,
                 context=row.get("context_length"), output=row.get("max_completion_tokens"))


def avian(feed):
    for row in feed.rows():
        p = pricing(row, "per_million_tokens")
        feed.add(row["id"], price(p["input_per_million"], p["output_per_million"], p.get("cache_read_per_million")),
                 name=row.get("display_name"), context=row.get("context_length"), output=row.get("max_output"))


def darkbloom(feed):
    url = "https://api.darkbloom.dev/v1/pricing"
    for row in feed.rows(url, "prices"):
        # Integer microdollars per million are more precise than the formatted *_usd strings.
        amounts = (row["input_price"], row["output_price"], row.get("cache_read_price"))
        if any(type(p) is not int for p in amounts if p is not None):
            raise ValueError("expected integer microdollars")
        cost = price(*amounts, factor=Decimal("0.000001"))
        for key, value in cost.items():
            label = key + "_usd"
            if label in row and abs(dollars(row[label]) - value) > 0.000050001:
                raise ValueError("inconsistent Darkbloom microdollar price")
        feed.add(row["model"], cost, source=url)


def featherless(feed):
    # The default sample rotates. Look up previously seen models in the active
    # list as well, without importing the long tail or inferring withdrawals.
    url = "https://api.featherless.ai/v1/models"
    trending = feed.rows(url)
    known = feed.previous.keys() - {r["id"] for r in trending}
    if known:
        trending.extend(row for row in feed.rows(url + "?all=true") if row["id"] in known)
    for row in trending:
        key = row["id"]
        features = row.get("features", {})
        if features.get("audio_output") or features.get("classifier") or "embed" in key.lower():
            continue
        p = row["pricing"]
        if rate(p.get("request", 0)) or rate(p.get("image", 0)):
            continue
        # The two per-token strings may round their last significant digit.
        cost = price(p["input"], p["output"])
        for label, token in (("input", "prompt"), ("output", "completion")):
            if abs(cost[label] - rate(p[token], 1_000_000)) > 0.000050001:
                raise ValueError("inconsistent Featherless rate units")
        note, evidence = None, None
        if row.get("is_gated"):
            note = "Requires access to the gated model through a linked Hugging Face account."
            evidence = feed.source
        elif tokens(row["context_length"]) > 262144:
            note = "Model context shown. The pay-as-you-go plan limits context to 256K."
            evidence = "https://featherless.ai/pricing"
        feed.add(key, cost, source=url, context=row["context_length"],
                 output=row.get("max_completion_tokens"), description=note, description_source=evidence)


def assembly_tiers(row, cost):
    """Use only the default upstream's global tier, never regional or priority pricing."""
    for provider in row.get("providers", []):
        if provider["id"] != row["default_provider"]["id"]:
            continue
        for item in provider["prices"]:
            if item["geo"] != "global" or item["tier"] != "default":
                continue
            prompt, completion = item["input"], item["output"]
            if price(prompt[0]["price"], completion[0]["price"]) != {k: cost[k] for k in ("input", "output")}:
                raise ValueError("conflicting AssemblyAI base rates")
            if len(prompt) == len(completion) == 1:
                if prompt[0]["prompt_size"] != "all" or completion[0]["prompt_size"] != "all":
                    raise ValueError("incomplete AssemblyAI price tier")
                continue
            if (len(prompt) != 2 or len(completion) != 2 or "tiers" in cost
                    or [p["prompt_size"] for p in prompt] != [p["prompt_size"] for p in completion]):
                raise ValueError("unsupported AssemblyAI price tiers")
            size = re.fullmatch(r"(\d+)K\+", prompt[1]["prompt_size"])
            if not size or prompt[0]["prompt_size"] != f"0-{size[1]}K":
                raise ValueError("unexpected AssemblyAI token threshold")
            tier = price(prompt[1]["price"], completion[1]["price"])
            tier["tier"] = {"type": "context", "size": tokens(int(size[1]) * 1000)}
            cost["tiers"] = [tier]


def assemblyai(feed):
    url = "https://llmgw.us.assemblyai.com/v1/models"
    published = None
    for row in feed.rows(url):
        if row.get("retirement_date"):
            continue
        p = row["pricing"]["global"]
        cost = price(p["prompt"], p["completions"], p.get("input_cache_read"), p.get("input_cache_write"))
        assembly_tiers(row, cost)
        pricing = url
        # The global API sometimes omits cached input. Use the documented
        # standard rate only if the same ID and all other charges agree.
        if "cache_read" not in cost:
            if published is None:
                published = {}
                for _, key, prompt, output, read, write, *_ in markdown(
                        feed.get(feed.source + ".md"), "Model", "Parameter", "Prompt (per 1M)",
                        "Completion (per 1M)", "Cache read (per 1M)", "Cache write (per 1M)"):
                    if key in published:
                        raise ValueError("duplicate AssemblyAI rate")
                    published[key] = (prompt, output, read, write)
            if row["id"] in published:
                prompt, output, read, write = published[row["id"]]
                if read and cost == price(dollars(prompt), dollars(output), write=dollars(write) if write else None):
                    cost["cache_read"] = dollars(read)
                    pricing = feed.source
        feed.add(row["id"], cost, source=url, pricing=pricing, name=row.get("name"), context=row.get("context_length"),
                 output=row.get("top_provider", {}).get("max_completion_tokens"))


def particle(feed):
    url = "https://platform.particle.ai/api/pricing?scope=public"
    # Price keys can be request aliases. Resolve them against the public docs,
    # never against account-specific deployment names or a fuzzy name match.
    catalog = feed.get(feed.source + ".md")
    aliases, limits = {}, {}
    for section in catalog.split("| Public model ID |")[1:]:
        table = section.split("\n\n", 1)[0]
        entry, = re.findall(r"`([^`]+)`", table.splitlines()[0].split(" — ")[0])
        key = model_id(entry)
        if key in limits or aliases.setdefault(key, key) != key:
            raise ValueError("duplicate Particle model")
        context = re.search(r"\| Context window \| ([0-9,]+) tokens", table)
        cap = re.search(r"\| Output ceiling \| .*?clamped to ([0-9,]+)", table)
        limits[key] = (context[1] if context else None, cap[1] if cap else None)
        for line in table.splitlines():
            if line.startswith(("| Request alias |", "| Accepted aliases |")):
                for alias in re.findall(r"`([^`]+)`", line.split(" — ")[0]):
                    if aliases.setdefault(alias, key) != key:
                        raise ValueError("ambiguous Particle model alias")
    for row in feed.rows(url, "prices"):
        if row["period"] != "standard":
            continue
        key = aliases[row["model"]]
        context, output = limits[key]
        feed.add(key, price(row["inputUsdPerMillion"], row["outputUsdPerMillion"],
                            row.get("cachedInputUsdPerMillion")), pricing=url, context=context, output=output)


# Keys are reviewed catalog provider IDs. True means that a complete inventory
# can retire missing IDs. A price list, rotating sample or partial table cannot.
SOURCES = {
    "aion-labs": ("https://api.aionlabs.ai/docs/models/",
                  lambda feed: per_token(feed, "https://api.aionlabs.ai/v1/models"), True),
    "assemblyai": ("https://www.assemblyai.com/docs/llm-gateway/available-models", assemblyai, True),
    "avian": ("https://api.avian.io/v1/models", avian, True),
    "darkbloom": ("https://docs.darkbloom.dev/billing/pricing", darkbloom, False),
    "featherless": ("https://featherless.ai/docs/api-reference-models", featherless, False),
    "nextbit": ("https://api.nextbit256.com/v1/models", per_token, True),
    "particle-ai": ("https://docs.particle.ai/models", particle, False),
}
