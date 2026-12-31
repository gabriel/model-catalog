"""Import versioned, checksum-bound Hancho chat reports as one catalog release."""

import argparse
import json
from pathlib import Path

from scripts import catalog_source as source


def read(data, table):
    return [json.loads(line) for line in (data / f"{table}.jsonl").read_text().splitlines()]


def rows_for(report, data):
    required = {"schema_version", "machine", "test", "run", "results"}
    if report.keys() - {"not_run"} != required or report["schema_version"] != 1:
        raise ValueError("Expected Hancho chat report version 1")
    machine, test, run = report["machine"], report["test"], report["run"]
    if run["machine_id"] != machine["id"] or run["test_id"] != test["id"] or not report["results"]:
        raise ValueError("Missing results or inconsistent machine or test ID")
    models = {m["id"]: m for m in read(data, "local_models")}
    chat = {m["model_id"]: m for m in read(data, "chat_models")}
    files = {}
    for file in sorted(read(data, "artifacts"), key=lambda f: f["ordinal"]):
        files.setdefault(file["model_id"], []).append({k: file[k] for k in ("filename", "size_bytes", "sha256")})
    results, hardware = [], []
    seen = set()
    for row in report["results"]:
        result = dict(row)
        model_id = result["model_id"]
        if model_id not in chat or model_id in seen or result.pop("files") != files[model_id]:
            raise ValueError(f"Unknown, duplicate or changed GGUF manifest for {model_id}")
        seen.add(model_id)
        model = models[model_id]
        for key, expected in (("display_name", model["display_name"]), ("repository", model["repository"]),
                              ("archived", model.get("archived", False)), ("quantization", chat[model_id]["quantization"])):
            if result.pop(key) != expected:
                raise ValueError(f"Wrong {key} for {model_id}")
        digests = [f["sha256"] for f in files[model_id]]
        if "run_id" in result or "file_sha256s" in result:
            raise ValueError("Report must use the batch run ID and ordered manifest")
        results.append({"run_id": run["id"], "file_sha256s": digests, **result})
        # The existing compact hardware display says "Verified". Only publish
        # a complete, correct reply there. Keep every outcome in the run table.
        if result["status"] == "pass":
            hardware.append(dict(model_id=model_id, weights_sha256=digests[0], machine_id=machine["id"],
                                 chip=machine["chip"], memory_gb=machine["memory_bytes"] // 2**30,
                                 verified_at=result["tested_at"][:10], context_tokens=result["context_tokens"],
                                 harness="Hancho", kv_cache=result["kv_cache"],
                                 start_available_gib=round(result["start_available_bytes"] / 2**30, 2),
                                 minimum_available_gib=round(result["min_available_bytes"] / 2**30, 2)))
    exclusions = []
    for entry in report.get("not_run", []):
        model_id = entry["model_id"]
        if (entry.keys() != {"model_id", "file", "reason"} or model_id not in chat or model_id in seen
                or [entry["file"]] != files[model_id]):
            raise ValueError(f"Invalid untested file for {model_id}")
        seen.add(model_id)
        exclusions.append(dict(run_id=run["id"], model_id=model_id, entry_sha256=entry["file"]["sha256"],
                               reason=entry["reason"]))
    return dict(test_machines=[machine], chat_tests=[test], chat_test_runs=[run],
                chat_test_results=results, chat_test_exclusions=exclusions, hardware_measurements=hardware)


def import_reports(reports, data=source.DATA):
    [catalog] = read(data, "catalog")
    batches = {}
    for report in reports:
        for name, rows in rows_for(report, data).items():
            combined = batches.setdefault(name, [])
            combined.extend(row for row in rows if row not in combined)
    measured = {(row["run_id"], row["model_id"]) for row in batches.get("chat_test_results", [])}
    updates = {}
    for name, new in batches.items():
        path = data / f"{name}.jsonl"
        current = read(data, name)
        if name == "hardware_measurements":
            # This legacy key has one pair per chip, day, context and cache.
            # Preserve the lowest measurement and its corresponding start.
            def key(row):
                return tuple(row[k] for k in ("model_id", "chip", "memory_gb", "verified_at",
                                              "context_tokens", "harness", "kv_cache"))
            merged = {key(row): row for row in current}
            for row in new:
                if key(row) not in merged or merged[key(row)]["minimum_available_gib"] > row["minimum_available_gib"]:
                    merged[key(row)] = row
            combined = list(merged.values())
        else:
            # Stable public aliases must never change identity. A retry with
            # the same report is a no-op. A fresh measurement needs a new run.
            if name in ("test_machines", "chat_tests", "chat_test_runs"):
                identities = {row["id"]: row for row in current}
                for row in new:
                    if identities.setdefault(row["id"], row) != row:
                        raise ValueError(f"Conflicting ID in {name}: {row['id']}. Use a new ID for changed details.")
            combined = current + [row for row in new if row not in current]
            if name == "chat_test_exclusions":
                # A resumed run can install a previously screened registry file.
                # Keep exclusions for the same pin on other runs and machines.
                combined = [row for row in combined if (row["run_id"], row["model_id"]) not in measured]
        if combined != current:
            updates[name] = source.merge_rows(path, current, combined)
    source.write_snapshot(updates, catalog["catalog_version"], data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", type=Path, nargs="+")
    args = parser.parse_args()
    import_reports(json.loads(path.read_text()) for path in args.reports)
