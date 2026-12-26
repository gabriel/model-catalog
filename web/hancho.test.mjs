import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";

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
    assert.equal(cells.length, 7);
    assert.equal(cells[0].dataset.value, model.name);
    assert.equal(cells[1].dataset.value, model.release_date);
    assert.equal(Number(cells[2].dataset.value), model.bytes);
    assert.ok(Number(cells[3].dataset.value) > 0);
    assert.equal(Number(cells[4].dataset.value), model.tokens);
    assert.match(cells[6].querySelector("a").href, /^https:\/\/huggingface\.co\//);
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
    ["Model", "Released", "Download", "Est. RAM", "Context", "Capabilities", "Source"]);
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

test("Hancho's recommendations and report links belong to exact native pins", () => {
  assert.equal(catalog.querySelector("a[href^='/local-model-results/']"), null);
  assert.ok(catalog.querySelector("a[href^='https://getfritz.app/local-model-results/#model-']"));
  const pin = models.find(m => m.id === "qwen4-35b-a3b-iq3_xxs");
  const row = catalog.querySelector(`tr[data-model-id="${pin.id}"]`);
  assert.ok(row.querySelector(".metadata").textContent.includes(`Recommended Mac memory · ${pin.memory_gb} GB`));
  assert.match(row.textContent, /Hancho · Standard KV19\.69 → 3\.43 GiB/);
  assert.equal(catalog.querySelector("tr[data-model-id='qwen4-35b-a3b-ollama-q4_k_m']"), null);
});
