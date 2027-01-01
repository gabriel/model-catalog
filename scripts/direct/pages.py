"""Provider rate cards with a separate, explicit request ID check."""
import re

from .common import price
from .tables import Page, dollars, markdown, one, require


def ai21(feed):
    url = "https://www.ai21.com/pricing/"
    text = Page(feed.get(url)).text
    models = markdown(feed.get(feed.source + ".md"), "Model", "Model Size", "Max Tokens", "Version",
                      "Snapshot", "API Endpoint")
    for name, *_, key in models:
        if key == "N/A":
            continue
        values = one(re.findall(re.escape(name) + r" [^$]{0,200}(\$[\d.]+) / 1M input tokens "
                                r"(\$[\d.]+) / 1M output tokens", text))
        feed.add(key, price(*map(dollars, values)), name=name, pricing=url)


def alchemy(feed):
    url = "https://inference.alchemy.com/sign-in"
    text = Page(feed.get(url)).text
    table = text.split("New models per 1M tokens Input Output Context ")[1].split("vs closed models")[0]
    for path, name in Page(feed.get(feed.source)).links.items():
        if not re.fullmatch(r"/open-models/[a-z0-9-]+", path) or not name:
            continue
        rates = re.findall(re.escape(name) + r" [^$]{0,40}(\$[\d.]+) (\$[\d.]+) ", table)
        if not rates:
            continue
        source = "https://inference.alchemy.com" + path
        card = Page(feed.get(source)).text
        require("Token Based APIs : available" in card, "check Alchemy availability")
        key = one(re.findall(r"Model ID (\S+)", card))
        feed.add(key, price(*map(dollars, one(rates))), name=name, source=source, pricing=url,
                 description="Early access. Standard Alchemy Inference token rates.")


def baidu(feed):
    url = "https://intl.cloud.baidu.com/en/doc/qianfan/s/Jm8r1826a-intl-en"
    costs = {}
    for header, *items in Page(feed.get(url)).tables:
        if header != ["Model Name", "Version Name", "Service Content", "Sub-item", "Online Inference", "Unit"]:
            continue
        for i, row in enumerate(items):
            if len(row) != 6 or row[3] != "Input":
                continue
            cache, output = items[i + 1:i + 3]
            require(cache[0] == "Cache Hit" and output[0] == "Output"
                    and row[-1] == cache[-1] == output[-1] == "$/M tokens", "unexpected Qianfan rate table")
            key = row[1].lower()
            cost = price(row[4], output[1], cache[1])
            require(costs.setdefault(key, cost) == cost, "conflicting Qianfan rates")
    for header, *items in Page(feed.get(feed.source)).tables:
        if "model Parameter Endpoint ID" not in header:
            continue
        index = header.index("model Parameter Endpoint ID")
        for row in items:
            key = row[index]
            if key not in costs or key in feed.models:
                continue
            cap = re.fullmatch(r"\[1,\s*([0-9]+)\]", row[header.index("Max Output (token)")])
            feed.add(key, costs[key], pricing=url, name=row[index - 1], output=cap[1] if cap else None)


def celeris(feed):
    def token_price(cell):
        if cell == "Free":
            return 0
        require(cell.startswith("US$") and cell.endswith(" per million"), "unknown Celeris unit")
        return dollars(cell[2:].removesuffix(" per million"))

    url = "https://docs.celeris.ai/pricing"
    guide = Page(feed.get(feed.source))
    listed = dict(guide.table("Model", "What it's for"))
    limits = {}
    for header, *items in guide.tables:
        if header == ["Property", "Value"]:
            info = dict(items)
            cap = re.match(r"([\d,]+) tokens", info["Max output ( max_tokens )"])
            limits[info["Model name ( model field)"]] = info["Context window"].split()[0], cap[1] if cap else None
    for key, prompt, read, output in Page(feed.get(url)).table(
            "Model", "Input tokens", "Cached input tokens", "Output tokens"):
        require(key in listed, "undocumented Celeris model")
        decision = "decisions" in listed[key].lower()
        context, cap = limits.get(key, (None, None))
        if decision:
            context = one(re.findall(re.escape(key) + r" [^.]{1,130}\. Its context window is ([\d,]+) tokens", guide.text))
        feed.add(key, price(*map(token_price, (prompt, output, read))), pricing=url, context=context, output=cap,
                 kind="decision" if decision else None)


def decart(feed):
    url = "https://cogito.decart.ai/pricing"
    catalog = feed.get(feed.source + ".md")
    root = "https://docs.cogito.decart.ai"
    pages = re.findall(r"\[([^\]]+)\]\(https://docs\.cogito\.decart\.ai(/models/[a-z0-9-]+)\.md\)",
                       feed.get(root + "/llms.txt"))
    for row in Page(feed.get(url)).table("Model", "$/1M input", "$/1M cached", "$/1M output"):
        if "Contact sales" in row:
            continue
        label, prompt, read, output = row
        name, path = one(p for p in pages if label.startswith(p[0] + " "))
        source = root + path
        detail = feed.get(source + ".md")
        key = one(re.findall(r"\*\*Model ID\*\* \| `([^`]+)`", detail))
        context = one(re.findall(r"\*\*Context\*\* \| ([\d,]+) tokens", detail))
        require(f"| `{key}` |" in catalog, "check Cogito catalog")
        feed.add(key, price(*map(dollars, (prompt, output, read))), source=source, pricing=url,
                 name=name, context=context)


def kt(feed):
    # The public Korean rate card mixes KT-hosted models with other providers.
    # Multiple USD amounts can indicate a temporary or time-of-day discount.
    def amount(cell):
        require(cell.count("$") == 1 and "%" not in cell, "ambiguous KT rate")
        return dollars(one(re.findall(r"(\$\s*[0-9.]+)\s*/\s*1M\s*토큰$", cell)))

    url = "https://tokenfactory.kt.com/models"
    headings = ["모델", "입/출력형식", "개발사", "컨텍스트", "입력단가", "출력단가", "제공사"]
    rows = one(t[1:] for t in Page(feed.get(url)).tables if t and t[0][-7:] == headings)
    for row in rows:
        if row[-1] != "KT":
            continue
        label, _, _, _, prompt, output, _ = row[-7:]
        require("%" not in label, "review KT promotion")
        name, key = label.rsplit(" ", 1)
        require("/" in key, "missing KT request ID")
        feed.add(key, price(amount(prompt), amount(output)), name=name, source=url,
                 description="KT list rates before VAT and conversion to KRW.")


def parasail(feed):
    for path in Page(feed.get(feed.source)).links:
        if not re.fullmatch(r"/models/[a-z0-9-]+", path):
            continue
        url = "https://www.parasail.io" + path
        card = Page(feed.get(url)).text
        if "Pricing per 1M tokens Not listed" in card or "Modality Embedding" in card:
            continue
        rates = one(re.findall(r"Pricing per 1M tokens (\$[\d.]+) in · (\$[\d.]+) out(?: · (\$[\d.]+) cache read)? "
                               r"\(as of \d{4}-\d\d-\d\d UTC\)", card))
        # The endpoint label can be a deployment slug. Use the request ID
        # agreed on by the SDK and HTTP examples instead.
        key = one(set(re.findall(r'model\s*=\s*"([^"]+)"', card)))
        require({key} == set(re.findall(r'"model":\s*"([^"]+)"', card)), "mismatched Parasail examples")
        prompt, completion, cache = rates
        feed.add(key, price(dollars(prompt), dollars(completion), dollars(cache) if cache else None),
                 name=card.split(" — ")[0], source=url)


def perceptron(feed):
    page = Page(feed.get(feed.source)).text
    key = one(set(re.findall(r'model = "(perceptron-[^"]+)"', page)))
    amounts = one(re.findall(r"Cost Calculator (\$[\d.]+) /1M in · (\$[\d.]+) /1M out", page))
    feed.add(key, price(*map(dollars, amounts)), modalities=(["image", "video", "text"], ["text"]))


def relace(feed):
    page = Page(feed.get(feed.source))
    require("US dollars per million tokens" in page.text, "unknown Relace billing unit")
    for label, _, _, prompt, read, output in page.table("Model", "Context", "Modalities", "Input", "Cached", "Output"):
        name, key = label.rsplit(" ", 1)
        path = one(url for url, title in page.links.items() if title == name and re.fullmatch(r"/models/[a-z0-9-]+", url))
        feed.add(key, price(*map(dollars, (prompt, output, read))), name=name,
                 source="https://relace.ai" + path, pricing=feed.source)


SOURCES = {
    "ai21": ("https://docs.ai21.com/docs/jamba-foundation-models", ai21, False),
    "alchemy": ("https://inference.alchemy.com/", alchemy, False),
    "baidu": ("https://intl.cloud.baidu.com/en/doc/qianfan/s/7m95lyy43-intl-en", baidu, False),
    "celeris": ("https://docs.celeris.ai/models", celeris, False),
    "decart": ("https://docs.cogito.decart.ai/getting-started/models", decart, False),
    "kt": ("https://tokenfactory.kt.com/docs", kt, False),
    "parasail": ("https://www.parasail.io/models", parasail, False),
    "perceptron": ("https://www.perceptron.inc/developers", perceptron, False),
    "relace": ("https://relace.ai/models", relace, False),
}
