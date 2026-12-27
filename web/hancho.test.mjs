import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { localScore } from "./local-score.mjs";

const root = new URL("../dist/", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8");
const models = JSON.parse(read("models.json"));
const { document: catalog } = parseHTML(read("hancho.html"));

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
    assert.equal(cells.length, 9);
    assert.equal(cells[0].dataset.value, model.name);
    const score = localScore(model);
    assert.equal(cells[1].dataset.value, String(score.value));
    assert.equal(cells[1].textContent, (score.estimate ? "≈" : "") + score.value);
    const downloads = model.model_specs?.hugging_face_downloads;
    assert.equal(cells[2].dataset.value, String(downloads.all_time));
    assert.equal(cells[2].textContent, downloads.all_time.toLocaleString("en-US"));
    assert.ok(cells[2].querySelector("span").title.includes(downloads.as_of));
    assert.equal(cells[3].dataset.value, model.release_date);
    assert.equal(Number(cells[4].dataset.value), model.bytes);
    assert.ok(Number(cells[5].dataset.value) > 0);
    assert.equal(Number(cells[6].dataset.value), model.tokens);
    assert.match(cells[8].querySelector("a").href, /^https:\/\/huggingface\.co\//);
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
    ["Model", "Score", "Popularity", "Released", "Download", "Est. RAM", "Context", "Capabilities", "Source"]);
  assert.equal(catalog.querySelectorAll('th[data-sort-type=number]').length, 5);
  for (const name of ["query", "creator", "memory", "capability", "abliterated", "archive"]) {
    assert.ok(catalog.querySelector(`form [name="${name}"]`));
  }
  for (const selector of ['.features button[value="Reasoning"]', '[type="reset"]', '[role="status"]',
    '.theme [data-theme="dark"]', 'a[href="/models.json"]', 'a[href="https://github.com/gabriel/hancho"]']) {
    assert.ok(catalog.querySelector(selector), selector);
  }
  assert.equal(catalog.querySelector("#remote, [name=provider], [name=hardware], [name=source]"), null);
  assert.ok(catalog.querySelector('script[src^="/catalog.mjs"]'));
});

test("popularity is independent of estimated and measured capability", () => {
  const pin = id => models.find(model => model.id === id);
  const iq3 = pin("qwen4-35b-a3b-iq3_xxs");
  assert.equal(localScore(iq3).value, 97.3);
  assert.equal(localScore(iq3).estimate, true);
  assert.equal(localScore(pin("qwen4-35b-a3b-iq1_m")).value, 67.3);
  const measured = pin("qwen3.8-27b-ud-q4_k_m");
  assert.equal(localScore(measured).value, 93);
  assert.equal(localScore(measured).estimate, false);
  assert.equal(localScore({ ...measured, sha256: "0".repeat(64) }).estimate, true);
  const other = structuredClone(iq3);
  other.model_specs.hugging_face_downloads.all_time = 0;
  assert.deepEqual(localScore(other), localScore(iq3));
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
  assert.match(row.textContent, /Hancho · Standard KV19\.69 → 3\.43 GiB/);
  assert.equal(catalog.querySelector("tr[data-model-id='qwen4-35b-a3b-ollama-q4_k_m']"), null);
});
