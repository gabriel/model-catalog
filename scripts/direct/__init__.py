"""Refresh reviewed discovery providers from fixed public sources, without credentials."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from http.client import HTTPException
from urllib.error import HTTPError

from . import api, catalogs, guides, pages
from .common import Listings, download

SOURCES = api.SOURCES | catalogs.SOURCES | guides.SOURCES | pages.SOURCES


@dataclass
class Check:
    observed: int
    retained: int
    error: str = ""


@dataclass
class Update:
    sources: dict = field(default_factory=dict)
    checks: dict[str, Check] = field(default_factory=dict)

    def summary(self):
        issues = [f"{key} ({c.error}, kept {c.retained})" for key, c in self.checks.items() if c.error]
        seen = sum(c.observed for c in self.checks.values())
        total = len(self.checks)
        lines = [f"Direct providers · {total - len(issues)} of {total} refreshed · {seen} models priced"]
        if issues:
            lines.append("Needs review · " + ", ".join(issues))
        partial = [f"{key} ({c.retained})" for key, c in self.checks.items() if c.retained and not c.error]
        if partial:
            lines.append("Kept listings absent from partial sources · " + ", ".join(partial))
        return lines

    def report(self, changes):
        counts = {label: Counter(p for p, _ in ids) for label, ids in changes.items()}
        lines = ["## Direct provider refresh", "",
                 "Priced models have a current public rate. Retained models keep their previous rate. "
                 "Only complete inventories can mark missing IDs unlisted. "
                 "[Refresh policy](catalog.md#direct-provider-updates)", "",
                 "| Provider | Source | Priced | Retained | Result | Changes |", "| --- | --- | ---: | ---: | --- | --- |"]
        for key, check in self.checks.items():
            url, _, complete = SOURCES[key]
            kind = "API" if key in api.SOURCES else "Catalog" if key in catalogs.SOURCES else "Rate card"
            status = check.error or ("Complete inventory" if complete else "Selected listings")
            delta = ", ".join(f"{n[key]} {label}" for label, n in counts.items() if n[key])
            lines.append(f"| [{key}]({url}) | {kind} | {check.observed} | {check.retained} | {status} | {delta or '—'} |")
        return lines + [""]


def fetch(providers, models, selected=None, *, get=download):
    keys = sorted(set(selected or SOURCES))
    unknown = set(keys) - SOURCES.keys()
    if unknown:
        raise ValueError("Unknown direct provider: " + ", ".join(sorted(unknown)))
    registered = {p["id"]: p for p in providers}
    owners = Counter(p.get("source_url") for p in registered.values())
    previous = {key: {} for key in keys}
    for key in keys:
        url = SOURCES[key][0]
        provider = registered.get(key, {})
        if (provider.get("kind") != "discovery" or provider.get("adapter")
                or provider.get("source_url") != url or owners[url] != 1):
            raise ValueError(f"Check discovery ownership for {key}")
    for row in models:
        key = row["provider_id"]
        if key in previous:
            if row.get("catalog_only") is not True:
                raise ValueError(f"Expected only discovery rows for {key}")
            previous[key][row["id"]] = row

    def read(key):
        url, parse, complete = SOURCES[key]
        feed = Listings(url, previous[key], get)
        active = {k for k, model in feed.previous.items() if not model.get("unlisted")}
        try:
            parse(feed)
            missing = active - feed.models.keys()
            if not feed.models or (complete and len(missing) * 2 > len(active)):
                return None, Check(0, len(active), "Empty or unexpectedly small inventory")
            group = {"name": registered[key]["name"], "models": feed.models, "partial": not complete}
            return group, Check(len(feed.models), 0 if complete else len(missing))
        except HTTPError as exc:
            error = f"HTTP {exc.code}"
        except (OSError, HTTPException):
            error = "Download failed"
        except (ValueError, ArithmeticError, LookupError, TypeError, AttributeError, RecursionError):
            # Do not echo untrusted response text or publish a half-read table.
            error = "Check format, IDs or units"
        return None, Check(0, len(active), error)

    update = Update()
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key, (group, check) in zip(keys, pool.map(read, keys)):
            update.checks[key] = check
            if group is not None:
                update.sources[SOURCES[key][0]] = {key: group}
    return update
