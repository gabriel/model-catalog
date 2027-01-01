"""Join model IDs to published USD token tables in provider documentation."""
from collections import defaultdict
import re

from .common import price, tokens
from .tables import Page, dollars, markdown, one, require


def akash(feed):
    sheet = feed.get(feed.source + ".md")
    require("Text models — per 1M tokens" in sheet, "unknown AkashML price unit")
    for key, _, prompt, output, cache, *_ in markdown(sheet, "Model ID", "Context", "Input", "Output", "Cache read"):
        feed.add(key, price(dollars(prompt), dollars(output), dollars(cache) if cache != "—" else None))


def hyperbolic(feed):
    guide = feed.get(feed.source)
    require("USD per million tokens" in guide, "unknown Hyperbolic price unit")
    limits = {key: (ctx, out) for key, ctx, out in markdown(guide, "Model ID", "Context window", "Max output")}
    for key, prompt, cache, completion in markdown(guide, "Model ID", "Input", "Cached input", "Output"):
        ctx, cap = limits[key]
        feed.add(key, price(dollars(prompt), dollars(completion), dollars(cache)), context=ctx, output=cap)


def claude_aws(feed):
    # Claude Platform on AWS uses the standard Anthropic schedule before CCU conversion.
    url = "https://platform.claude.com/docs/en/about-claude/pricing"
    models = markdown(feed.get(feed.source + ".md"), "Model", "Model ID")
    table = markdown(feed.get(url + ".md"), "Model", "Base input tokens", "5m cache writes",
                     "1h cache writes", "Cache hits and refreshes", "Output tokens")
    prices = defaultdict(list)
    names = {name for name, _ in models}
    for label, prompt, write, _, read, output in table:
        name = label.split(" (")[0]
        if name not in names:
            continue
        values = []
        for value in (prompt, output, read, write):
            amount = re.fullmatch(r"(\$[\d.]+) / MTok(?:<sup>\d+</sup>)?", value)
            require(amount, "unknown Claude billing unit")
            values.append(dollars(amount[1]))
        prices[name].append((label, price(*values)))
    for name, key in models:
        if "deprecated" in name.lower():
            continue
        first, *more = prices[name]
        label, cost = first
        if more:
            label2, tier = one(more)
            size = re.fullmatch(re.escape(name) + r" \(for prompts up to ([\d,]+) tokens\)", label)
            require(size and label2 == label.replace("up to", "over"), "ambiguous Claude prompt thresholds")
            cost["tiers"] = [tier | {"tier": {"type": "context", "size": tokens(size[1])}}]
        else:
            require(label == name, "incomplete Claude price tiers")
        feed.add(key, cost, name=name, pricing=url,
                 description="Claude Platform on AWS. Standard USD rate before AWS Marketplace conversion. "
                             "Cache writes use the five-minute rate.")


def quiver(feed):
    url = "https://docs.quiver.ai/developers/pricing"
    sheet = feed.get(url + ".md")
    require("USD per 1 million tokens" in sheet, "unknown QuiverAI rate unit")
    prices = markdown(sheet, "Model", "Input", "Cached input", "Cache write", "Output")
    # Only current Arrow releases. An older release may still have a public price.
    model_doc = feed.get(feed.source + ".md")
    names = [s.strip() for s in one(l for l in model_doc.splitlines() if l.startswith("| Property ")).split("|")[2:-1]]
    fields = {k: v for k, *v in markdown(model_doc, "Property", *names)}
    for i, name in enumerate(names):
        label = f"[{name}](/developers/models/arrow-2-5)"
        _, prompt, read, write, output = one(p for p in prices if p[0] == label)
        require(fields["Output modality"][i] == "SVG", "unexpected Quiver output type")
        feed.add(fields["API model ID"][i], price(*map(dollars, (prompt, output, read, write))), name=name,
                 context=fields["Context window"][i].removesuffix(" tokens"),
                 output=fields["Maximum output"][i].removesuffix(" tokens"), pricing=url,
                 kind="image", modalities=(["text", "image", "svg"], ["svg"]))


def sail(feed):
    url = "https://docs.sailresearch.com/pricing"
    page = Page(feed.get(url))
    require("USD · per 1M tokens" in page.text, "unknown Sail Research pricing unit")
    for table in page.tables:
        if table[0] != ["Model", "Tier", "Input", "Cached", "Output"]:
            continue
        for row in table[1:]:
            if len(row) == 5 and row[1] == "Default (ASAP)":
                label, _, prompt, read, completion = row
                name, key = label.rsplit(" ", 1)
                feed.add(key, price(dollars(prompt), dollars(completion), dollars(read)), name=name, source=url)


def scaledown(feed):
    url = "https://scaledown.ai/llms.txt"
    text = feed.get(url)
    charge = re.search(r"Public API, per 1M input tokens:\s*- Text: (\$[0-9.]+)", text)
    require(charge and "Output tokens are never billed" in text, "check ScaleDown billing")
    for key, kind, page in (("classify", "decision", "classify-overview"), ("extract", "extraction", "extract"),
                            ("summarize", "summarization", "summarize"), ("toolcall", "tool selection", "toolcall")):
        source = f"https://docs.scaledown.ai/api-reference/{page}.md"
        require(f'"{key}"' in feed.get(source), "missing ScaleDown request model")
        feed.add(key, price(dollars(charge[1]), 0), source=source, pricing=url, name=key.title(), kind=kind,
                 description="Text input rate. Image tokens have a separate rate. Output tokens are free.")


def voyage(feed):
    url = "https://docs.voyageai.com/docs/pricing"
    sheet = feed.get(url + ".md").split("## Older models")[0]
    for title, pages, kind in (
        ("Text Embeddings", ["embeddings", "contextualized-chunk-embeddings"], "embedding"),
        ("Rerankers", ["reranker"], "reranking"),
    ):
        table = markdown(sheet.split("# " + title, 1)[1], "Model", "Price per thousand tokens", "Price per million tokens")
        costs = {}
        for keys, _, amount, *_ in table:
            for key in keys.replace("`", "").split("<br />"):
                require(key not in costs, "duplicate Voyage rate")
                costs[key] = price(dollars(amount), 0)
        for page in pages:
            source = "https://docs.voyageai.com/docs/" + page
            # The first table is current. Subsequent tables include legacy IDs.
            header, *models = Page(feed.get(source)).tables[0]
            require(header[0] == "Model" and "Context" in header[1], "unexpected Voyage model table")
            for key, context, *_ in models:
                feed.add(key, costs.pop(key), context=context, source=source, pricing=url, kind=kind,
                         description="Processed input after the free allowance. Query tokens count once per document."
                         if kind == "reranking" else "Input pricing after the free allowance.")


SOURCES = {
    "akashml": ("https://akashml.com/docs/platform/models", akash, False),
    "claude-on-aws": ("https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws", claude_aws, False),
    "hyperbolic": ("https://www.hyperbolic.ai/docs/inference/overview.md", hyperbolic, False),
    "quiver": ("https://docs.quiver.ai/developers/models/arrow-2-5", quiver, False),
    "sail-research": ("https://docs.sailresearch.com/quickstart", sail, False),
    "scaledown": ("https://docs.scaledown.ai/quickstart", scaledown, False),
    "voyageai": ("https://docs.voyageai.com/docs/embeddings", voyage, False),
}
