#!/usr/bin/env python3
"""Replay the one-time SQLite migration from a final v1 JSON snapshot in a new directory."""
import argparse
import datetime
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

import catalog_source as source


def tables(catalog):
    info = catalog["model_info"]
    reviewed = catalog["reviewed_openai"]
    adapters = {p["id"]: p["adapter"] for p in catalog["providers"]}
    providers = []
    for provider, group in info["providers"].items():
        row = {"id": provider, "kind": "inference"}
        if provider in adapters:
            row["adapter"] = adapters[provider]
        if "source" in group:
            row["source_url"] = group["source"]
        providers.append(row)
    for provider, model in catalog["remote_decision"].items():
        providers.append({"id": provider, "kind": "decision", "name": model["provider_name"]})

    profiles = []
    for model_id, model in reviewed["models"].items():
        profile = {
            "provider_id": "openai", "model_id": model_id, "display_name": model["displayName"],
            "status": model["status"], "reasoning_efforts": model["reasoningEfforts"],
            "default_reasoning": model["defaultReasoning"], "speeds": model["speeds"],
            "default_speed": model["defaultSpeed"],
        }
        if "source" in model:
            profile["source_url"] = model["source"]
        if "status_source_url" in model:
            profile["status_source_url"] = model["status_source_url"]
        if "limit" in model:
            limit = model["limit"]
            profile.update(context_tokens=limit["context"], output_tokens=limit["output"],
                           limit_source_url=limit["source_url"])
        profiles.append(profile)

    rows = {
        "catalog": [{
            "schema_version": 2, "catalog_version": catalog["catalog_version"],
            "generated_at": catalog["generated_at"], "metadata_source": info["source"],
            "imported_at": info["imported_at"], "currency": info["currency"],
            "price_unit": info["unit"], "ollama_source": catalog["ollama_local"]["source"],
        }],
        "providers": providers,
        "provider_verifications": [
            {"provider_id": p["id"], "model_id": m["id"], "contract_id": "provider_chat",
             "display_name": m["display_name"], "verified_at": m["verified_at"], **m["capabilities"]}
            for p in catalog["providers"] for m in p["models"]
        ],
        "review_sets": [{"provider_id": "openai", "revision": reviewed["revision"], "reviewed_at": reviewed["reviewedAt"]}],
        "request_profiles": profiles,
    }
    rows.update(source.remote_rows(catalog))
    rows.update(source.local_rows(catalog))
    rows.update(source.listing_rows(catalog["ollama_local"]["models"]))
    return rows


def migrate(catalog, destination, generated_at):
    if catalog["schema_version"] != 1 or destination.exists():
        raise ValueError("Expected a schema 1 catalog and a new output directory")
    catalog["catalog_version"] += 1
    catalog["generated_at"] = generated_at
    catalog.pop("minimum_rel_version", None)
    catalog["local_chat"].pop("verified_on", None)
    for pin in catalog["local_chat"]["models"]:
        if pin.pop("minimum_native_runtime", 1) != (2 if pin.get("shards") else 1):
            raise ValueError(f"Review the v1 runtime policy for {pin['id']} in native-v1.json")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        staged = Path(tmp) / "candidate"
        data = staged / "catalog/data"
        data.mkdir(parents=True)
        # These definitions first appeared in v2.
        for name in ("benchmarks.jsonl", "verification_contracts.jsonl", "test_machines.jsonl"):
            shutil.copyfile(source.DATA / name, data / name)
        # A legacy feed has no directory, checkpoints or per-run chat probes.
        for name in ("openrouter_providers", "chat_tests", "chat_test_runs", "chat_test_results",
                     "chat_test_exclusions", "checkpoints", "checkpoint_files"):
            (data / f"{name}.jsonl").touch()
        for name, records in tables(catalog).items():
            (data / f"{name}.jsonl").write_text("".join(map(source.encode, records)))
        candidate = source.load(data)
        catalog["verification_contract"] = candidate["verification_contract"]
        # The SQLite view adds an optional derived field to original v1 pins.
        for old, new in zip(catalog["local_chat"]["models"], candidate["local_chat"]["models"]):
            score = new["model_specs"].get("catalog_score")
            if score is not None:
                old["model_specs"].setdefault("catalog_score", score)
        if candidate != catalog:
            missing = object()
            changed = sorted(k for k in candidate.keys() | catalog.keys()
                             if candidate.get(k, missing) != catalog.get(k, missing))
            raise ValueError(f"Migration changed v1 records in {changed}")
        database = staged / source.DATABASE
        database.parent.mkdir(parents=True)
        subprocess.run(["node", source.BUILDER, "--build", data, database], check=True)
        staged.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=argparse.FileType("r"), help="v1 JSON file or - for stdin")
    parser.add_argument("destination", type=Path, help="New directory for reviewable rows and the database")
    parser.add_argument("--generated-at", default=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"))
    args = parser.parse_args()
    with args.snapshot:
        migrate(json.load(args.snapshot), args.destination, args.generated_at)
