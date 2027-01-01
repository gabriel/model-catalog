"""Shared validation for public, unverified direct listings."""
from decimal import Decimal
from functools import lru_cache
from http.client import HTTPException
import json
import math
import re
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BYTES = 8 * 1024 * 1024
UNSET = object()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Never follow a public feed to an unreviewed host or an account page.
        return None


def download(url):
    request = Request(url, headers={"User-Agent": "model-catalog (+https://github.com/gabriel/model-catalog)"})
    for attempt in range(2):
        try:
            with build_opener(NoRedirect).open(request, timeout=20) as response:
                if response.status != 200:
                    raise ValueError("incomplete HTTP response")
                data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise ValueError("response exceeded size limit")
                return data.decode("utf-8")
        except (OSError, HTTPException) as exc:
            if isinstance(exc, HTTPError):
                exc.close()
            if attempt or isinstance(exc, HTTPError) and exc.code not in (408, 429, 500, 502, 503, 504):
                raise
            time.sleep(1)


def rate(value, factor=1):
    """Convert decimal strings before rounding to the SQLite REAL representation."""
    if type(value) not in (int, float, Decimal, str) or not re.fullmatch(
            r"\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?", str(value)):
        raise ValueError("invalid token rate")
    amount = Decimal(str(value)) * factor
    result = float(amount)
    if not math.isfinite(result) or (amount and result == 0):
        raise ValueError("token rate out of range")
    return int(result) if result.is_integer() and result < 2**53 else result


def price(prompt, completion, read=None, write=None, *, factor=1):
    cost = {"input": rate(prompt, factor), "output": rate(completion, factor)}
    for key, value in (("cache_read", read), ("cache_write", write)):
        if value is not None:
            cost[key] = rate(value, factor)
    return cost


def tokens(value):
    if type(value) is str and re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*", value):
        value = int(value.replace(",", ""))
    if type(value) is not int or not 0 < value < 2**53:
        raise ValueError("invalid token limit")
    return value


def model_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_./:+-]{0,255}", value):
        raise ValueError("invalid API model ID")
    return value


class Listings:
    """Collect a provider in memory. The loader never copies an upstream route or control."""

    def __init__(self, source, previous, get):
        self.source = source
        self.previous = previous

        # One cache per provider, so several entries can share one rate card
        # without making a request for each row. Bound link crawls as well.
        @lru_cache(maxsize=4)
        def read(url):
            if read.cache_info().misses > 100:
                raise ValueError("too many linked model pages")
            return get(url)

        self.get = read
        self.models = {}

    def json(self, url=None):
        data = json.loads(self.get(url or self.source), parse_float=Decimal)
        if not isinstance(data, dict) or any(data.get(k) for k in
                                             ("error", "has_more", "next", "next_page", "next_cursor")):
            raise ValueError("invalid or incomplete model feed")
        return data

    def rows(self, url=None, key="data"):
        data = self.json(url)
        rows = data[key]
        if (not isinstance(rows, list) or not rows or data.get("pagination")
                or data.get("total", len(rows)) != len(rows)):
            raise ValueError("empty or paginated model feed")
        return rows

    def add(self, key, cost, *, name=None, source=None, pricing=None, context=None, output=None,
            kind=None, description=UNSET, description_source=None, modalities=None):
        key = model_id(key)
        if key in self.models:
            raise ValueError("duplicate API model ID")
        # Preserve hand-edited labels, descriptions and attribution outside the feed.
        old = self.previous.get(key, {})
        label = old.get("name") or name or key.split("/")[-1]
        if not isinstance(label, str) or not label.isprintable() or not label.strip() or len(label) > 256:
            raise ValueError("invalid model name")
        row = {k: v for k, v in old.items() if k not in ("provider_id", "id", "unlisted")}
        row.update(name=label, catalog_only=True, cost=cost, source_url=source or self.source,
                   cost_source_url=pricing or source or self.source)
        if context is not None:
            row["context_tokens"] = tokens(context)
        if output is not None:
            row["output_tokens"] = tokens(output)
        if row.get("output_tokens", 0) > row.get("context_tokens", math.inf):
            raise ValueError("output exceeds context")
        if kind:
            row["type"] = kind
        if description is not UNSET:
            # A dynamic note, e.g. a gating requirement, can cease to apply.
            row.pop("description", None)
            row.pop("description_source_url", None)
            if description:
                row["description"] = description
        if description_source:
            row["description_source_url"] = description_source
        if modalities:
            row["input_modalities"], row["output_modalities"] = modalities
        self.models[key] = row
