"""Public OpenRouter directory observations. These never create inference routes."""
from collections import defaultdict
import datetime
import json
import re
from urllib.request import Request, urlopen

SOURCE = "https://openrouter.ai/api/v1/providers"

# These are provider identities, not endpoint mappings. A general suffix rule
# would collapse regional products, coding plans and unrelated companies.
ALIASES = {
    "amazon-nova": "nova",
    "arcee-ai": "arcee",
    "cloudflare": "cloudflare-workers-ai",
    "fireworks": "fireworks-ai",
    "google-ai-studio": "gemini",
    "inference-net": "inference",
    "modelrun": "modular",
    "novita": "novita-ai",
    "ollama": "ollama-cloud",
    "primeintellect": "prime",
    "seed": "byteplus",  # The Seed listing links to BytePlus terms.
    "stepfun": "stepfun-ai",  # The .ai service is global, unlike Models.dev's 'stepfun'.
    "subquadratic": "subq",
    "together": "togetherai",
}
EXCLUDED = {"fake-provider": "test entry", "stealth": "anonymous routing label"}
MATCH_LABELS = {"id": "Exact ID", "alias": "Reviewed alias", "normalized": "Normalized ID or name"}


def fetch():
    request = Request(SOURCE, headers={"User-Agent": "model-catalog (+https://github.com/gabriel/model-catalog)"})
    with urlopen(request, timeout=30) as response:
        return Directory(json.load(response))


def normalized(value):
    return "".join(c for c in value.casefold() if c.isalnum())


class Directory:
    def __init__(self, payload, observed_on=None):
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, list) or not data:
            raise ValueError("Empty or invalid OpenRouter provider directory")
        self.observed_on = observed_on or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        self.names = {}
        for item in data:
            if not isinstance(item, dict):
                raise ValueError("Invalid OpenRouter provider")
            slug, name = item.get("slug"), item.get("name")
            if (not isinstance(slug, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}", slug)
                    or not isinstance(name, str) or not name.isprintable() or not name.strip() or len(name) > 256):
                raise ValueError("Invalid OpenRouter provider slug or name")
            slug, name = slug.lower(), name.strip()
            if self.names.setdefault(slug, name) != name:
                raise ValueError(f"Conflicting OpenRouter provider names for {slug}")
        if not self.names.keys() - EXCLUDED.keys():
            raise ValueError("Empty OpenRouter provider directory after exclusions")

    def reconcile(self, providers, previous):
        """Match slugs to catalog identities using the complete staged provider set."""
        index = defaultdict(set)
        for key, provider in providers.items():
            for label in (key, provider.get("name")):
                if label:
                    index[normalized(label)].add(key)

        def match(slug, name):
            if slug in ALIASES:
                target = ALIASES[slug]
                return (target, "alias") if target in providers else (None, "ambiguous")
            if slug in providers:
                return slug, "id"
            matches = index[normalized(slug)] | index[normalized(name)]
            if len(matches) == 1:
                return matches.pop(), "normalized"
            # A shared brand like Tencent does not identify one of its plans.
            if matches or sum(k.startswith(slug + "-") for k in providers) > 1:
                return None, "ambiguous"
            return None, "candidate"

        old = {row["slug"]: row for row in previous}
        active = self.names.keys() - EXCLUDED.keys()
        rows = []
        for slug in sorted(active):
            name = self.names[slug]
            provider, kind = match(slug, name)
            row = {"slug": slug, "name": name, "first_seen": old.get(slug, {}).get("first_seen", self.observed_on),
                   "match_kind": kind}
            if provider is not None:
                row["provider_id"] = provider
            rows.append(row)
        rows.extend(old[slug] | {"unlisted": True} for slug in sorted(old.keys() - active))
        return rows

    def report(self, before, after, version, *, direct=None):
        previous = {p["slug"]: p for p in before["openrouter_providers"]}
        old = {k for k, row in previous.items() if not row.get("unlisted")}
        current = {p["slug"]: p for p in after["openrouter_providers"] if not p.get("unlisted")}
        first = current.keys() - previous.keys()
        returned = current.keys() - old - first
        removed = old - current.keys()
        changed = {k for k in current.keys() & old if current[k] != previous[k]}
        linked = defaultdict(list)
        candidates = defaultdict(list)
        for slug, row in sorted(current.items()):
            if row.get("provider_id"):
                linked[row["provider_id"]].append(slug)
            else:
                candidates[normalized(row["name"]) or slug].append(slug)
        excluded = sorted(self.names.keys() & EXCLUDED.keys())
        matched = sum(len(group) for group in linked.values())
        resolved = {k for k in changed | returned if current[k].get("provider_id") and not previous[k].get("provider_id")}
        review = sum(not current[k].get("provider_id") for k in first)
        summary = [
            f"OpenRouter directory · {len(self.names)} listed · {matched} matched · {len(excluded)} excluded",
            f"Distinct providers · {len(linked)} in the catalog · {len(candidates)} for review",
            f"Directory changes · {len(first)} first seen · {len(returned)} returned · "
            f"{len(removed)} removed · {len(changed)} renamed or rematched",
            f"Review changes · {review} new unmatched entries · {len(resolved)} newly matched",
        ]
        changes = model_changes(before, after)
        summary.append("Remote models · " + " · ".join(f"{label.capitalize()} {len(rows)}" for label, rows in changes.items()))
        if direct is not None:
            summary.extend(direct.summary())
        lines = ["# Provider discovery", "", f"Daily update for catalog {version} · {self.observed_on} UTC", "",
                 f"[OpenRouter directory]({SOURCE}) · [How matching works](catalog.md#provider-discovery) · "
                 "[Direct API and pricing review](provider-review.md)", "",
                 *["- " + line for line in summary], "",
                 "A directory listing gives no evidence of direct API access, prices or verified app support. "
                 "First seen is the UTC date the catalog first observed a slug, regardless of launch date.", ""]

        def links(slugs):
            return ", ".join(f"[{slug}](https://openrouter.ai/provider/{slug})" for slug in sorted(slugs))

        if previous:
            for title, slugs in (("First seen", first), ("Returned", returned),
                                 ("Removed", removed), ("Newly matched", resolved),
                                 ("Renamed or rematched", changed - resolved)):
                if slugs:
                    lines.extend([f"**{title}** · {links(slugs)}", ""])
        else:
            lines.extend(["This first scan establishes the baseline for future daily comparisons.", ""])
        if excluded:
            lines.extend(["**Excluded** · " + ", ".join(f"{k} ({EXCLUDED[k]})" for k in excluded), ""])

        new_providers = {r["id"] for r in after.get("providers", [])} - {r["id"] for r in before.get("providers", [])}
        if new_providers:
            lines.extend(["**New direct listings** · " + ", ".join(map(safe, sorted(new_providers))), ""])
        if any(changes.values()):
            lines.extend(["## Remote model changes", "",
                          "Prices and limits come from the existing model sources. Changes are counted per provider and model.", ""])
            for label, rows in changes.items():
                if rows:
                    values = [safe(p) + " / " + safe(m) for p, m in sorted(rows)[:12]]
                    if len(rows) > len(values):
                        values.append(f"and {len(rows) - len(values)} more")
                    lines.extend([f"**{label.capitalize()}** · " + ", ".join(values), ""])

        if direct is not None:
            lines.extend(direct.report(changes))
        lines.extend(["## Unmatched providers", "",
                      "Check the [review notes](provider-review.md) for earlier findings. "
                      "Confirm the provider’s API model IDs and prices before adding a listing. "
                      "Ambiguous names need an identity check first.", "",
                      "| Provider | OpenRouter | First seen | Status |", "| --- | --- | --- | --- |"])
        by_date = sorted(candidates.values(), key=lambda keys: min(current[k]["first_seen"] for k in keys), reverse=True)
        for slugs in by_date:
            rows = [current[k] for k in slugs]
            name = safe(rows[0]["name"])
            date = min(r["first_seen"] for r in rows)
            status = "Ambiguous" if any(r["match_kind"] == "ambiguous" for r in rows) else "Candidate"
            lines.append(f"| {name} | {links(slugs)} | {date} | {status} |")
        lines.extend(["", "## Existing catalog providers", "",
                      "Each catalog ID appears once, including providers listed under multiple OpenRouter slugs.", "",
                      "| Catalog ID | OpenRouter | Match |", "| --- | --- | --- |"])
        for key, slugs in sorted(linked.items()):
            kinds = ", ".join(sorted({MATCH_LABELS[current[k]["match_kind"]] for k in slugs}))
            lines.append(f"| {safe(key)} | {links(slugs)} | {kinds} |")
        return "\n".join(summary), "\n".join(lines) + "\n"


def safe(value):
    """Keep external names and IDs literal in a Markdown report."""
    return re.sub(r"[^\w .-]", lambda m: f"&#{ord(m[0])};", value)


def model_changes(before, after):
    def snapshot(batch):
        models = {(m["provider_id"], m["id"]): m for m in batch.get("remote_models", [])}
        rates = defaultdict(dict)
        for row in batch.get("prices", []):
            rates[row["provider_id"], row["model_id"]][row["kind"], row.get("threshold_tokens", 0)] = row
        return models, rates

    old, old_rates = snapshot(before)
    new, new_rates = snapshot(after)
    same = old.keys() & new.keys()
    limits = ("input_tokens", "context_tokens", "output_tokens")
    return {
        "added": new.keys() - old.keys(),
        "unlisted": {k for k in same if new[k].get("unlisted") and not old[k].get("unlisted")},
        "relisted": {k for k in same if old[k].get("unlisted") and not new[k].get("unlisted")},
        "price changes": {k for k in same if old_rates[k] != new_rates[k]},
        "limit changes": {k for k in same if any(old[k].get(f) != new[k].get(f) for f in limits)},
    }
