"""Translate upstream records into the reviewable rows used by the v2 database."""
from collections import defaultdict
import datetime
import json
import math
from pathlib import Path
import sqlite3
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "catalog/data"
DATABASE = Path("Sources/ModelCatalog/catalog-v2.sqlite")
BUILDER = ROOT / "scripts/database.mjs"
MODELS_DEV = "https://models.dev/api.json"
RATE_FIELDS = {"input", "output", "cache_read", "cache_write", "reasoning", "input_audio", "output_audio"}


def encode(row):
    return json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"


def load(data=DATA):
    """Read the working tree, including unbuilt edits, using the shared projection."""
    return json.loads(subprocess.check_output(["node", BUILDER, "--export-v1", data]))


def remote_rows(catalog):
    providers = dict(catalog["model_info"]["providers"])
    for provider, record in catalog["remote_decision"].items():
        model = dict(record)
        model.pop("provider_name")
        providers[provider] = {"models": {model["id"]: model}}
    return route_rows(providers)


def price_row(provider, model_id, kind, values, **threshold):
    # A nested price object must never be able to redirect its row.
    if (not {"input", "output"} <= values.keys() <= RATE_FIELDS or any(
            type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in values.values())):
        raise ValueError(f"Invalid {kind} price for {provider}/{model_id}")
    return {"provider_id": provider, "model_id": model_id, "kind": kind, **threshold, **values}


def route_rows(providers):
    models, prices = [], []
    for provider, group in providers.items():
        for model_id, record in group["models"].items():
            model = dict(record)
            if model.pop("id", model_id) != model_id:
                raise ValueError(f"Provider model ID mismatch: {provider}/{model_id}")
            if "cost" in model:
                cost = dict(model.pop("cost"))
                tiers = cost.pop("tiers", [])
                # Older readers use a redundant alias for a single long-context rate.
                legacy = cost.pop("context_over_200k", None)
                if legacy and not tiers:
                    tiers = [legacy | {"tier": {"type": "context", "size": 200000}}]
                prices.append(price_row(provider, model_id, "base", cost))
                for rate in tiers:
                    rate = dict(rate)
                    tier = rate.pop("tier")
                    if tier["type"] != "context" or (legacy and (
                            len(tiers) != 1 or legacy != rate or tier["size"] < 200000)):
                        raise ValueError(f"Unsupported pricing tier for {provider}/{model_id}")
                    prices.append(price_row(provider, model_id, "context", rate, threshold_tokens=tier["size"]))
            if "audio_cost" in model:
                prices.append(price_row(provider, model_id, "audio", model.pop("audio_cost")))
            limits = {f"{k}_tokens": v for k, v in model.pop("limit", {}).items() if v is not None}
            modes = {f"{k}_modalities": v for k, v in model.pop("modalities", {}).items()}
            models.append({"provider_id": provider, "id": model_id} | model | limits | modes)
    return {"remote_models": models, "prices": prices}


def local_rows(catalog):
    rows = defaultdict(list)
    downloads = {}
    for task in ("chat", "decision"):
        for pin in catalog["local_" + task]["models"]:
            model = dict(pin)
            model_id = model["id"]
            key = {"model_id": model_id}
            model.pop("category")
            if task == "chat":
                source = "ollama" if "ollama_tag" in model else "hugging_face"
                entry = {k: model.pop(k) for k in ("file", "sha256", "size", "source_file") if k in model}
                parts = model.pop("shards", [entry])
                if any(entry[k] != parts[0][k] for k in ("file", "sha256")):
                    raise ValueError(f"Incorrect entry shard for {model_id}")
                size = entry["size"]
            else:
                source = "direct"
                parts = model.pop("files")
                size = model.pop("size")
                if model.pop("entry_file", model_id + ".onnx") != parts[0]["file"]:
                    raise ValueError(f"Entry file must be first for {model_id}")
            if sum(part["size"] for part in parts) != size:
                raise ValueError(f"Incorrect download size for {model_id}")
            for i, part in enumerate(parts, 1):
                artifact = key | {"ordinal": i, "filename": part["file"], "size_bytes": part["size"],
                                  "sha256": part["sha256"]}
                if "source_file" in part:
                    artifact["source_path"] = part["source_file"]
                if "url" in part:
                    artifact["url"] = part["url"]
                rows["artifacts"].append(artifact)
            digest = parts[0]["sha256"]
            if "local_evaluation" in model:
                rows["evaluations"].append(key | {"entry_sha256": digest} | model.pop("local_evaluation"))
            if task == "decision":
                fields = ("engine_revision", "source_revision", "compiler_sha256", "typed_mapping_revision",
                          "max_prompt_tokens", "memory_basis", "qualification")
                rows["decision_models"].append(key | {"engine": model.pop("engine", "ollaya")} |
                                               {k: model.pop(k) for k in fields if k in model})
            else:
                weights = key | {"weights_sha256": digest}
                if "runtime_verified" in model:
                    rows["runtime_checks"].append(weights | {"contract_id": "local_chat",
                                                             "verified": model.pop("runtime_verified")})
                if "capability_tests" in model:
                    rows["capability_tests"].append(weights | {"contract_id": "local_tools"} |
                                                    model.pop("capability_tests"))
                for run in model.pop("hardware_verifications", []):
                    group = {k: v for k, v in run.items() if k != "measurements"}
                    for sample in run["measurements"]:
                        rows["hardware_measurements"].append(key | group | {"harness": sample["app"]} |
                                                            {k: v for k, v in sample.items() if k != "app"})
                specs = dict(model.pop("model_specs", {}))
                # A projection of benchmark_scores, never a second editable source.
                specs.pop("catalog_score", None)
                if "hugging_face_downloads" in specs:
                    repo = model["repository"]
                    count = specs.pop("hugging_face_downloads")
                    if downloads.setdefault(repo, count) != count:
                        raise ValueError(f"Conflicting download counts for {repo}")
                if "benchmark_score" in model:
                    score = dict(model.pop("benchmark_score"))
                    rows["benchmark_scores"].append(key | {"benchmark": "intelligence_index",
                                                          "score": score.pop("points")} | score)
                for benchmark in ("base_eci", "artificial_analysis"):
                    if benchmark in specs:
                        score = dict(specs.pop(benchmark))
                        rows["benchmark_scores"].append(key | {"benchmark": benchmark,
                                                              "configuration": score.pop("model")} | score)
                if "kingy" in specs:
                    benchmark = dict(specs.pop("kingy"))
                    for run in benchmark.pop("measurements"):
                        rows["benchmark_runs"].append(key | {"benchmark": "kingy"} | benchmark | {"filename": run["file"]} |
                                                     {k: v for k, v in run.items() if k != "file"})
                tools, *capabilities = model.pop("capabilities")
                if tools not in ("Native tools", "Emulated tools"):
                    raise ValueError(f"Unknown tool mode for {model_id}")
                fields = ("architecture", "quantization", "disable_thinking", "abliterated", "disk_backed_weight_bytes",
                          "quantized_kv_cache_recommended_through_gb", "reasoning_options")
                rows["chat_models"].append(key | {k: model.pop(k) for k in fields if k in model} |
                                          specs | {"tool_mode": tools.split()[0].lower(),
                                                   "capabilities": [v.lower() for v in capabilities]})
            limits = dict(model.pop("limit"))
            model["limit_source_url"] = limits.pop("source_url")
            model.update({k + "_tokens": v for k, v in limits.items()})
            model.update({"kv_" + k: v for k, v in model.pop("kv_cache_estimate", {}).items()})
            rows["local_models"].append({"id": model_id, "task": task, "source": source} | model)
    rows["repository_downloads"] = [{"repository": repo} | count for repo, count in downloads.items()]
    return dict(rows)


def listing_rows(listings):
    models, variants = [], []
    for item in listings:
        model = dict(item)
        reference = model.pop("reference_variant")
        tags = model.pop("variants", [reference])
        if reference not in tags:
            raise ValueError(f"Inconsistent reference variant for {model['id']}")
        models.append(model | {"reference_tag": reference["tag"]})
        variants.extend({"model_id": model["id"]} | tag for tag in tags)
    return {"ollama_listings": models, "ollama_variants": variants}


def merge_rows(path, before, after):
    """Match by the actual SQLite primary key, preserving unrelated rows byte for byte."""
    db = sqlite3.connect(":memory:")
    try:
        db.executescript((ROOT / "catalog/schema.sql").read_text())
        columns = db.execute("SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk", (path.stem,))
        fields = [name for name, in columns]
    finally:
        db.close()

    def key(row):
        return tuple(row.get(k) for k in fields)

    old = {key(row): row for row in before}
    new = {key(row): row for row in after}
    if len(old) != len(before) or len(new) != len(after):
        raise ValueError(f"Duplicate keys in {path.name}")
    result = []
    for line in path.read_text().splitlines(keepends=True):
        row = json.loads(line)
        identity = key(row)
        if identity not in old and identity not in new:
            # Preserve v2 evidence outside the importer's compatibility view.
            result.append(line)
            continue
        if old.pop(identity, None) != row:
            raise ValueError(f"Concurrent or incompatible edit in {path.name}: {identity}")
        updated = new.pop(identity, None)
        if updated is not None:
            result.append(line if row == updated else encode(updated))
    if old:
        raise ValueError(f"Missing source rows in {path.name}")
    if result and not result[-1].endswith("\n"):
        result[-1] += "\n"
    return "".join(result) + "".join(map(encode, new.values()))


def read_rows(data, table):
    with (data / f"{table}.jsonl").open() as stream:
        yield from map(json.loads, stream)


def discovery_rows(data, sources):
    """Replace each refreshed source's listings, retaining missing IDs and their last prices."""
    registered = {row["id"]: row for row in read_rows(data, "providers")}
    managed = {key: row for key, row in registered.items()
               if row["kind"] == "discovery" and row["source_url"] in sources}
    existing = [row for row in read_rows(data, "remote_models") if row["provider_id"] in managed]
    prices = [row for row in read_rows(data, "prices") if row["provider_id"] in managed]
    before = {"providers": list(managed.values()), "remote_models": existing, "prices": prices}
    providers = dict(managed)
    groups = {}
    for source, incoming in sources.items():
        for key, group in sorted(incoming.items()):
            # A direct listing may predate its first appearance on Models.dev.
            # Keep one owner for its IDs and rates until the overlap is reviewed.
            owner = registered.get(key)
            if (source == MODELS_DEV and owner and owner["kind"] == "discovery"
                    and owner["source_url"] != MODELS_DEV):
                print(f"Review Models.dev overlap for {key}. Kept direct source {owner['source_url']}")
                continue
            if key in groups or (key in registered and (
                    key not in managed or managed[key]["source_url"] != source)):
                raise ValueError(f"Provider ID belongs to another source: {key}")
            providers[key] = {"id": key, "kind": "discovery", "name": group["name"], "source_url": source}
            groups[key] = group
    after = route_rows(groups)
    after["providers"] = list(providers.values())
    listed = {(row["provider_id"], row["id"]) for row in after["remote_models"]}
    partial = {key for key, group in groups.items() if group.get("partial")}
    for row in existing:
        if (row["provider_id"], row["id"]) not in listed:
            after["remote_models"].append(row if row["provider_id"] in partial else row | {"unlisted": True})
    after["prices"].extend(row for row in prices if (row["provider_id"], row["model_id"]) not in listed)
    return before, after


def refresh(catalog, original, data=DATA, *, discovery=None, directory=None, direct=None):
    """Stage only changed tables. Discovery cannot rewrite reviews or verification history."""
    updates = {}
    before, after = {}, {}
    for keys, convert in [
        (("model_info",), remote_rows),
        (("local_chat", "local_decision"), local_rows),
        (("ollama_local",), lambda c: listing_rows(c["ollama_local"]["models"])),
    ]:
        if any(catalog[k] != original[k] for k in keys):
            before.update(convert(original))
            after.update(convert(catalog))
    if direct is not None:
        discovery = (discovery or {}) | direct.sources
    if discovery:
        for records, additions in zip((before, after), discovery_rows(data, discovery)):
            for table, rows in additions.items():
                records.setdefault(table, []).extend(rows)
    if directory is not None:
        # Include new direct providers in the same update before matching aliases.
        providers = {p["id"]: p for p in read_rows(data, "providers")}
        providers.update((p["id"], p) for p in after.get("providers", []))
        previous = list(read_rows(data, "openrouter_providers"))
        before["openrouter_providers"] = previous
        after["openrouter_providers"] = directory.reconcile(providers, previous)
    for name in before.keys() | after.keys():
        rows = after.get(name, [])
        if rows == before.get(name, []):
            continue
        path = data / f"{name}.jsonl"
        merged = merge_rows(path, before.get(name, []), rows)
        if merged != path.read_text():
            updates[name] = merged
    # A discovery-only update does not change the v1 Models.dev snapshot.
    imported = catalog["model_info"]["imported_at"]
    version = original["catalog_version"]
    report = None
    if directory is not None:
        summary, report = directory.report(before, after, version + bool(updates), direct=direct)
    write_snapshot(updates, version, data, imported, report=report)
    if directory is not None:
        print(summary)
        print("Updated docs/provider-discovery.md" if updates else "No changes. Kept the previous catalog and report.")
    elif direct is not None:
        print("\n".join(direct.summary()))


def write_snapshot(updates, version, data=DATA, imported_at=None, *, report=None):
    """Build and validate a complete candidate before replacing any source rows."""
    if not updates:
        return
    metadata = json.loads((data / "catalog.jsonl").read_text())
    if metadata["catalog_version"] != version:
        raise ValueError("Catalog changed during import")
    metadata["catalog_version"] += 1
    metadata["generated_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    if imported_at is not None:
        metadata["imported_at"] = imported_at
    updates["catalog"] = encode(metadata)
    # Prove the entire candidate builds before changing any checked-in file.
    with tempfile.TemporaryDirectory(dir=data.parent) as tmp:
        staged = Path(tmp)
        for path in data.glob("*.jsonl"):
            if path.stem in updates:
                (staged / path.name).write_text(updates[path.stem])
            else:
                (staged / path.name).write_bytes(path.read_bytes())
        build = subprocess.run(["node", BUILDER, "--build", staged, staged / DATABASE.name],
                               text=True, stderr=subprocess.PIPE)
        if build.returncode:
            raise ValueError("Invalid catalog update: " + build.stderr.strip())
        if report is not None:
            destination = data.parents[1] / "docs/provider-discovery.md"
            destination.parent.mkdir(parents=True, exist_ok=True)
            (staged / destination.name).write_text(report)
            (staged / destination.name).replace(destination)
        for name in updates:
            (staged / f"{name}.jsonl").replace(data / f"{name}.jsonl")
        (staged / DATABASE.name).replace(data.parents[1] / DATABASE)
