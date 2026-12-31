import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { localSpecs } from "./local-comparison.mjs";
import { openNodeSite, site } from "./render.mjs";
import { testCatalog } from "../scripts/test-catalog.mjs";

const scores = new Map(site.cards("local", true).map(card => [card.id, card]));

const root = new URL("../dist/", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8");
const models = JSON.parse(read("models.json"));
const { document: catalog } = parseHTML(read("hancho.html"));

test("Hancho and Fritz compare each shared model using the same values", () => {
  const { document: fritz } = parseHTML(read("fritz.html"));
  const rows = page => [...page.querySelectorAll("#local tbody tr[data-model-id]")];
  const byId = new Map(rows(fritz).map(row => [row.dataset.modelId, row]));
  const comparison = row => [row.dataset.version, ...[...row.querySelectorAll("td")].map(cell => cell.dataset.value)];
  for (const row of rows(catalog)) {
    const id = row.dataset.modelId;
    assert.ok(byId.has(id), id);
    assert.deepEqual(comparison(row), comparison(byId.get(id)), id);
  }
});

test("both sites show each tested configuration once outside the download rows", () => {
  const source = JSON.parse(read("supported-models.json")).local_chat.models;
  const specs = new Map(source.map(pin => [pin.id, pin.model_specs?.catalog_score]));
  for (const app of ["fritz", "hancho"]) {
    const feed = JSON.parse(read(app + "-v1.json"));
    const group = feed.local_chat ?? feed;
    const page = app === "hancho" ? catalog : parseHTML(read("fritz.html")).document;
    const rows = new Map([...page.querySelectorAll("#local tr[data-model-id]")].map(r => [r.dataset.modelId, r]));
    for (const pin of [...group.models, ...group.split_models]) {
      const score = pin.model_specs?.catalog_score;
      assert.ok(specs.has(pin.id), pin.id);
      assert.deepEqual(score, specs.get(pin.id), pin.id);
      if (["deprecated", "discontinued", "retired", "unavailable"].includes(pin.status)) continue;
      const row = rows.get(pin.id);
      assert.ok(row, app + " " + pin.id);
      assert.equal(row.querySelector(".score"), null, pin.id);
      assert.doesNotMatch(row.textContent, /catalog_score|artificial_analysis|base_eci/);
      if (score) {
        const entries = [...page.querySelectorAll(".base-scores li")].filter(li =>
          li.querySelector("a").href === score.source_url && li.querySelector("a").textContent === score.configuration);
        assert.equal(entries.length, 1, pin.id);
        assert.equal(entries[0].querySelector("strong").textContent, String(score.points));
        assert.ok(entries[0].textContent.includes(score.source) && entries[0].textContent.includes(score.as_of));
      }
    }
  }
});

test("the website and JSON list the same in-process GGUF models", () => {
  assert.ok(models.length > 0);
  const rows = [...catalog.querySelectorAll("tbody tr")];
  assert.equal(rows.length, models.length);
  const byId = new Map(models.map(model => [model.id, model]));
  assert.equal(byId.size, models.length);
  for (const row of rows) {
    const model = byId.get(row.dataset.modelId);
    assert.ok(byId.delete(model.id));
    assert.match(model.file, /\.gguf$/);
    assert.equal(row.dataset.type, "LLM");
    assert.equal(row.hasAttribute("data-archived"), model.archived === true);
    assert.equal(row.dataset.creator, model.family);
    const cells = row.querySelectorAll("td");
    assert.equal(cells.length, 12);
    assert.equal(cells[0].dataset.value, model.name);
    const score = model.model_specs.catalog_score?.points;
    assert.equal(scores.get(model.id).score, score ?? null, model.id);
    assert.equal(cells[0].querySelector(".identity").firstChild.textContent, model.name);
    const downloads = model.model_specs?.hugging_face_downloads;
    assert.equal(cells[1].dataset.value, String(downloads.all_time));
    assert.equal(cells[1].textContent, downloads.all_time.toLocaleString("en-US",
      downloads.all_time < 1000 ? {} : { notation: "compact", minimumFractionDigits: 1, maximumFractionDigits: 1 }));
    assert.ok(cells[1].querySelector("span").title.includes(downloads.all_time.toLocaleString("en-US")));
    assert.ok(cells[1].querySelector("span").title.includes(downloads.as_of));
    assert.equal(cells[2].dataset.value, model.family);
    assert.equal(row.dataset.version, model.model_specs.version);
    assert.equal(Number(cells[3].dataset.value), model.model_specs.parameters_b);
    assert.equal(Number(cells[4].dataset.value), model.model_specs.active_parameters_b);
    assert.equal([cells[5].dataset.value, cells[6].dataset.value].filter(Boolean).join("_"), model.quantization);
    assert.equal(Number(cells[7].dataset.value), model.memory_gb);
    assert.equal(cells[8].dataset.value, model.release_date);
    const resident = model.bytes - (model.disk_backed_weight_bytes ?? 0);
    const estimate = (resident + (model.kv_cache_estimate?.standard_bytes ?? 0)) / 2 ** 30;
    assert.equal(Number(cells[9].dataset.value), estimate);
    assert.equal(cells[9].textContent, Math.round(estimate * 2) / 2 + "G");
    assert.equal(Number(cells[10].dataset.value), model.tokens);
    assert.equal(Number(cells[11].dataset.value), model.bytes);
    assert.match(row.querySelector(".model-info a").href, /^https:\/\/huggingface\.co\//);
    const pin = JSON.parse(row.querySelector(".metadata pre").textContent);
    assert.equal(pin.sha256, model.sha256);
    assert.deepEqual(model.hardware_verifications, pin.hardware_verifications, model.id);
    const runs = model.hardware_verifications ?? [];
    assert.equal(row.querySelectorAll(".hardware-results").length, runs.length, model.id);
    if (runs.length) {
      const low = Math.min(...runs[0].measurements.map(result => result.minimum_available_gib));
      assert.ok(row.querySelector("summary").textContent.includes(`${low.toFixed(2)} GiB left`), model.id);
    }
    assert.ok(row.querySelector(".guidance"));
  }
  assert.deepEqual(models, [...models].sort((a, b) => a.memory - b.memory || a.bytes - b.bytes));
});

test("the shared catalog keeps sorting, filters, capabilities and accessible controls", () => {
  assert.deepEqual([...catalog.querySelectorAll("th[data-sort-type] button")].map(b => b.textContent),
    ["Model", "Popularity", "Family", "Size", "Active", "Quant", "Variant",
      "Mac RAM", "Released", "Est. RAM", "Context", "Download"]);
  assert.ok([...catalog.querySelectorAll('.sort-menu option')].some(option => option.textContent === "Version"));
  assert.equal(catalog.querySelectorAll('th[data-sort-type=number]').length, 7);
  for (const name of ["query", "creator", "ram", "memory", "capability", "abliterated", "archive"]) {
    assert.ok(catalog.querySelector(`form [name="${name}"]`));
  }
  for (const selector of ['[name="capability"][value="Reasoning"]', '[type="reset"]', '[role="status"]',
    '.layout button[value="families"]', '.shuffle[aria-label]', '.sort-menu[aria-label]',
    '.theme [data-theme="dark"]', 'a[href="/models.json"]', 'a[href="https://github.com/gabriel/hancho"]']) {
    assert.ok(catalog.querySelector(selector), selector);
  }
  assert.equal(catalog.querySelector("#remote, [name=provider], [name=hardware], [name=source]"), null);
  assert.ok(catalog.querySelector('script[src^="/catalog.mjs"]'));
});

test("native labels distinguish parameters, active parameters, version and quantization grade", () => {
  const parsed = localSpecs({ name: "Qwen4 35B-A3B (IQ_3_XXS)" });
  assert.deepEqual(parsed, { version: "4", size: 35, active: 3, full: "IQ3_XXS", quant: "IQ3", variant: "XXS" });
  const spec = localSpecs({ name: "Example 7B-A1B 2507 Q4_0", model_specs: { version: "3.10", parameters_b: 8 } });
  assert.equal(spec.version, "3.10");
  assert.equal(spec.size, 8);
  assert.equal(spec.active, undefined);
  assert.equal(spec.quant, "Q4_0");
  assert.equal(spec.variant, undefined);
  assert.equal(localSpecs({ name: "Example 7B 2507 BF16" }).version, undefined);
  assert.equal(localSpecs({ name: "LSLM-1 253M" }).size, 0.253);
  assert.equal(localSpecs({ name: "Other", file: "Other-1.5T-A70B-UD-Q4_K_M.gguf" }).size, 1500);
  assert.equal(localSpecs({ name: "Other", quantization: "UD-Q4_K_M" }).quant, "UD-Q4_K");
});

test("only the current Artificial Analysis index supplies Score, even with other evidence", () => {
  const row = id => catalog.querySelector(`tr[data-model-id="${id}"]`);
  const qwen = row("qwen4-35b-a3b-iq3_xxs");
  assert.doesNotMatch(qwen.textContent, /Artificial Analysis/);
  assert.match(catalog.querySelector('.base-scores a[href="https://artificialanalysis.ai/models/qwen4-35b-a3b"]').textContent, /Xhigh/);
  assert.match(qwen.textContent, /Kingy AI throughput · Other builds of this model/);
  assert.match(qwen.querySelector(".benchmarks").textContent, /47.9 tokens\/s/);
  assert.doesNotMatch(qwen.textContent, /\/100|Estimated score/);

  // Has an exact Kingy run, a historical index, Epoch ECI and three passed chat checks.
  const older = row("qwen3.8-27b-ud-q4_k_m");
  assert.equal(older.dataset.checks, "3");
  assert.doesNotMatch(older.textContent, /Artificial Analysis/);
  assert.match(older.textContent, /Kingy AI throughput · This file/);
  assert.match(older.querySelector(".benchmarks").textContent, /14.9 tokens\/s/);
  assert.doesNotMatch(older.textContent, /\/100|Estimated score/);
  assert.equal(scores.get("gguf-2f60415c7d53ee5e").score, null); // Qwen Swift fine-tune.
});

test("zero is a score, missing or invalid indices stay empty and stale throughput stays hidden", t => {
  const zero = "qwen4-35b-a3b-iq1_m";
  const invalid = "inkling-2-mini-ud-iq3_xxs";
  const removed = "qwen4-35b-a3b-iq3_xxs";
  const stale = "qwen3.8-27b-ud-q4_k_m";
  const path = testCatalog(t, db => {
    const update = db.prepare("UPDATE benchmark_scores SET score=? WHERE model_id=? AND benchmark='artificial_analysis'");
    update.run(0, zero);
    update.run(101, invalid);
    db.prepare("DELETE FROM benchmark_scores WHERE model_id=? AND benchmark='artificial_analysis'").run(removed);
    db.exec("PRAGMA foreign_keys=OFF");
    db.prepare("UPDATE benchmark_runs SET file_sha256=? WHERE model_id=?").run("0".repeat(64), stale);
    db.prepare("UPDATE benchmark_runs SET edition='unreviewed' WHERE model_id=?").run(zero);
    db.exec("UPDATE repository_downloads SET all_time=0");
  });
  const changed = openNodeSite(path);
  t.after(() => changed.close());
  for (const card of changed.cards("local", true)) {
    assert.equal(card.popularity, 0);
    const expected = card.id === zero ? 0 : [invalid, removed].includes(card.id) ? null : scores.get(card.id).score;
    assert.equal(card.score, expected, card.id);
  }
  const { document } = parseHTML(changed.page(true, {}));
  const row = id => document.querySelector(`tr[data-model-id="${id}"]`);
  const points = [...document.querySelectorAll(".base-scores strong")].map(e => e.textContent);
  assert.ok(points.includes("0") && !points.includes("101"));
  for (const id of [zero, removed, invalid]) assert.equal(row(id).querySelector(".score"), null);
  for (const id of [stale, zero]) assert.equal(row(id).querySelector(".benchmarks"), null);
  assert.ok(row(removed).querySelector(".benchmarks"));
});

test("downloads belong to the exact source repository", () => {
  const bySource = new Map();
  for (const model of models) {
    const total = model.model_specs.hugging_face_downloads.all_time;
    assert.ok(Number.isSafeInteger(total) && total >= 0);
    if (bySource.has(model.repository)) assert.equal(bySource.get(model.repository), total);
    bySource.set(model.repository, total);
  }
  assert.ok(bySource.size < models.length);
});

test("Hancho's recommendations and report links belong to exact native pins", () => {
  assert.equal(catalog.querySelector("a[href^='/local-model-results/']"), null);
  assert.ok(catalog.querySelector("a[href^='https://getfritz.app/local-model-results/#model-']"));
  const pin = models.find(m => m.id === "qwen4-35b-a3b-iq3_xxs");
  const row = catalog.querySelector(`tr[data-model-id="${pin.id}"]`);
  assert.ok(row.querySelector(".metadata").textContent.includes(`Recommended Mac memory · ${pin.memory_gb} GB`));
  const original = tr => [...tr.querySelectorAll(".chat-check")].find(check =>
    check.querySelector("a").href === `https://hancho.app/evals?run=20261230-hancho-mac-01&model=${tr.dataset.modelId}#checks`);
  assert.match(original(row).textContent, /Passed.*Local Models.*addition-v1.*hancho-mac-01/s);
  const failed = catalog.querySelector('tr[data-model-id="qwen4-35b-a3b-iq1_m"]');
  assert.match(original(failed).textContent, /Token limit.*hancho-mac-01/s);
  assert.equal(failed.querySelectorAll(".hardware-results").length,
    models.find(m => m.id === failed.dataset.modelId).hardware_verifications?.length ?? 0);
  assert.match(row.textContent, /Hancho · Standard KV19\.69 → 3\.43 GiB/);
  assert.equal(catalog.querySelector("tr[data-model-id='qwen4-35b-a3b-ollama-q4_k_m']"), null);
});

test("catalog links for different machines select the matching run for each trial and exclusion", t => {
  const path = testCatalog(t, db => {
    db.exec(`INSERT INTO test_machines SELECT 'other-mac', model, 'Another chip', architecture,
      cpu_cores, performance_cores, efficiency_cores, gpu_cores, memory_bytes, metal_working_set_bytes
      FROM test_machines WHERE id='hancho-mac-01';
      INSERT INTO chat_test_runs SELECT 'other-run', 'other-mac', test_id, catalog_version,
        import_catalog_version, import_catalog_sha256, hancho_revision, fritz_revision, llama_cpp_revision,
        macos, macos_build, memory_interval_ms FROM chat_test_runs WHERE id='20261230-hancho-mac-01';
      UPDATE chat_test_results SET run_id='other-run' WHERE run_id='20261230-hancho-mac-01-recheck2';
      UPDATE chat_test_exclusions SET run_id='other-run' WHERE run_id='20261230-hancho-mac-01';`);
  });
  const other = openNodeSite(path);
  t.after(() => other.close());
  const { document } = parseHTML(other.page(false, {}));
  const rows = [...document.querySelectorAll(".chat-check")].filter(node => node.textContent.includes("other-mac"));
  assert.ok(rows.some(node => node.textContent.includes("Not tested")));
  assert.ok(rows.some(node => node.textContent.includes("Another chip")));
  for (const node of rows) {
    const href = new URL(node.querySelector("a").href);
    const id = node.closest("tr").dataset.modelId;
    assert.equal(href.searchParams.get("run"), "other-run");
    if (node.textContent.includes("Not tested")) assert.equal(href.hash, "#excluded-" + id);
    else assert.equal(href.searchParams.get("model"), id);
  }
});

test("Qwen4 split downloads include the lookup table and share only base model evidence", () => {
  const builds = models.filter(m => m.repository === "unsloth/Qwen4-35B-A3B-GGUF");
  for (const [quant, ram] of [["UD-IQ3_XXS", 24], ["UD-IQ4_XS", 32], ["UD-Q4_K_XL", 48]]) {
    assert.equal(builds.find(m => m.quantization === quant)?.memory_gb, ram);
  }
  for (const model of builds) {
    const [weights, table] = model.shards;
    assert.equal(model.size, weights.size + table.size);
    assert.equal(model.disk_backed_weight_bytes, table.size - 192);
    assert.equal(model.local_evaluation, undefined);
    for (const run of model.hardware_verifications ?? []) {
      assert.equal(run.weights_sha256, weights.sha256);
    }
    assert.equal(scores.get(model.id).score, 24);
    const row = catalog.querySelector(`tr[data-model-id="${model.id}"]`);
    assert.doesNotMatch(row.textContent, /Artificial Analysis|Xhigh before quantization/);
  }
});
