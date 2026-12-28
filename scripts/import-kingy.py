"""Replay the reviewed subset of Kingy AI's CC BY 4.0 scores.csv. See Kingy-AI.txt."""
import csv
import datetime
import hashlib
import json
from pathlib import Path
import sys

CATALOG = Path(__file__).resolve().parents[1] / "Sources" / "ModelCatalog" / "ModelCatalog.json"
EDITION = "v2-js0.3-2026-12-27-r2"
CSV_SHA256 = "4127e2a6e8638e0e851d89fd846a3bbda489025c9fd4f64f674849c94d2f9203"

# Full LFS digests checked at each scoreboard row's hf_revision. The public
# CSV only includes 12 hex digits. Match files even across repository updates.
FILES = {
    "qwen3-4b-q4km": "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5",
    "qwen3-8b-q4km": "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785",
    "qwen3.8-27b-q4km": "322e194ff79741c7baa497c240f677f54b201b0efab44ca8e50f122b39123482",
    "glimmer1.5-30b-ista-iq3xxs": "744d7b43e7b256047920671588dc3e6ad6fb23b99f5cc68e512cfc856c620762",
    "glimmer1.5-30b-meta-q4k": "ded20b3bb3e98b9872a53e6e4c59b4b2e4c77d793c9559ac5c534d415addeb91",
}

# Reviewed upstream releases only. Never infer a match from a family or size.
QWEN4 = ("qwen4-35b-a3b-ud-iq2xxs", "qwen4-35b-a3b-ud-q4km")
OTHER_BUILDS = {
    "qwen4-35b-a3b-iq3_xxs": QWEN4,
    "qwen4-35b-a3b-iq1_m": QWEN4,
    "inkling-2-mini-ud-iq3_xxs": ("inkling2-mini-q4km",),
    "gguf-918bf98a2073289d": ("glimmer1.5-30b-ista-iq3xxs",),
}


def measurement(row):
    chip = row["chip"].removeprefix("Apple ").split(",")[0]
    if row["machine_id"] == "gaming-laptop":
        chip = "RTX 5070 Laptop"
    else:
        chip = row["machine"].split(" (")[0] + " · " + chip
    return {
        "file": Path(row["hf_file"]).name,
        "hardware": chip + " · " + row["memory"].removesuffix(" shared"),
        "tested": row["tested"],
        "score": float(row["score"]),
        "tokens_per_second": float(row["tokens_per_second"]),
    }


def apply_scores(models, rows):
    exact = {digest: model for model, digest in FILES.items()}
    for pin in models:
        matching = exact.get(pin.get("sha256"))
        ids = (matching,) if matching else OTHER_BUILDS.get(pin["id"])
        specs = pin.get("model_specs", {})
        if not ids:
            specs.pop("kingy", None)
            continue
        selected = [r for r in rows if r["model_id"] in ids and r["job_set"] == "0.3"
                    and r["grading_edition"] == "2026-12-27" and r["rented"] == "no"
                    and r["engine_name"] == "llama.cpp"]
        selected = [r for r in selected if r["machine_id"].startswith("mac")] or selected
        if {r["model_id"] for r in selected} != set(ids):
            raise ValueError(f"Missing benchmark for {pin['id']}")
        result = {"edition": EDITION}
        if matching:
            if any(r["file_sha256_first12"] != pin["sha256"][:12] or r["second_file_sha256_first12"]
                   or r["hf_file"] != pin.get("source_file", pin["file"])
                   or r["hf_repo"] != pin["repository"] for r in selected):
                raise ValueError(f"File mismatch for {pin['id']}")
            result["file_sha256"] = pin["sha256"]
        result["measurements"] = [measurement(r) for r in selected]
        pin.setdefault("model_specs", {})["kingy"] = result


if __name__ == "__main__":
    source = Path(sys.argv[1])
    if hashlib.sha256(source.read_bytes()).hexdigest() != CSV_SHA256:
        raise SystemExit("Review the edition, files and matching rules before changing the source.")
    original = CATALOG.read_text()
    catalog = json.loads(original)
    with source.open(newline="") as stream:
        apply_scores(catalog["local_chat"]["models"], list(csv.DictReader(stream)))
    if catalog != json.loads(original):
        catalog["catalog_version"] += 1
        catalog["generated_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        CATALOG.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
