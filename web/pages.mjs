import { localSpecs } from './local-comparison.mjs';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const price = (value) => typeof value === 'number' ? `$${value.toLocaleString('en-US', { maximumFractionDigits: 6 })}` : 'Unavailable';
const number = (value) => typeof value === 'number' ? value.toLocaleString('en-US') : 'Unavailable';
const providerNames = {
  openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google Gemini', openrouter: 'OpenRouter',
  'amazon-bedrock-runtime': 'Amazon Bedrock',
};
const creatorNames = {
  ...providerNames,
  gemini: 'Google', google: 'Google', qwen: 'Qwen', meta: 'Meta', 'meta-llama': 'Meta',
  mistralai: 'Mistral AI', deepseek: 'DeepSeek', 'x-ai': 'xAI', 'z-ai': 'Z.ai',
  moonshotai: 'Moonshot AI', nvidia: 'NVIDIA', nousresearch: 'Nous Research',
};
const decimal = value => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const fileSize = bytes => bytes < 1e9 ? `${decimal(bytes / 1e6)} MB` : `${decimal(bytes / 1e9)} GB`;
const parameters = value => value < 0.5 ? `${decimal(value * 1000)}M` : `${decimal(value)}B`;
const compactTokens = value => value >= 999500 ? `${Math.round(value / 1e5) / 10}M`
  : value >= 1000 ? `${Math.round(value / 1000)}k` : number(value);
const ollamaURL = (id) => `https://ollama.com/library/${encodeURIComponent(id)}`;
const ollamaLink = (id) => `<a href="${ollamaURL(id)}">Ollama</a>`;

const icons = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>',
  laptop: '<rect x="4" y="4" width="16" height="13" rx="2"/><path d="M2 20h20"/>',
  cloud: '<path d="M7 19a5 5 0 0 1-1-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8Z"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  filters: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  shuffle: '<path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.4 5-3.5m4-5C15.5 7.4 17 6 19 6h2m-3-3 3 3-3 3"/>',
  archive: '<path d="M4 9v11h16V9M3 4h18v5H3zM10 13h4"/>',
  down: '<path d="M12 4v16m-6-6 6 6 6-6"/>',
  download: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10m-4-4 4 4 4-4"/>',
  close: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  verified: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  warning: '<path d="M12 3 1.5 21h21L12 3Zm0 6v5m0 3v.2"/>',
};

function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">${icons[name]}</svg>`;
}

function localEvaluation(model, hancho) {
  const result = model.local_evaluation;
  if (result?.suite !== '2026-12-14') return '';
  const label = model.category === 'decision' ? 'Reminder intent' : 'Chat and file actions';
  const report = (hancho ? 'https://getfritz.app' : '') + '/local-model-results/#model-' + encodeURIComponent(model.id);
  return `<p><a href="${report}">${label} · ${result.passed.length} of 5 passed</a> in one local run</p>`;
}

function hardwareResults(model) {
  const runs = model.hardware_verifications?.filter(run => run.weights_sha256 === model.sha256 && run.measurements.length);
  if (!runs?.length) return { summary: '', details: '' };
  const first = runs[0];
  const low = Math.min(...first.measurements.map(result => result.minimum_available_gib));
  const chip = first.chip.replace(/^Apple /, '');
  const apps = new Set(first.measurements.map(result => result.app));
  const scope = apps.size === 1 ? ` in ${escape(first.measurements[0].app)}` : '';
  const summary = `<span class="hardware-summary visually-hidden">Verified on ${escape(chip)} · ${number(first.memory_gb)} GB · ${low.toFixed(2)} GiB left${scope}</span>`;
  const details = runs.map(run => {
    const rows = run.measurements.map(result => {
      const cache = result.kv_cache === 'q8_0' ? '8-bit' : 'Standard';
      return `<dt>${escape(result.app)} · ${cache} KV</dt><dd>${result.start_available_gib.toFixed(2)} → ${result.minimum_available_gib.toFixed(2)} GiB</dd>`;
    }).join('');
    return `<div class="hardware-results">
      <strong>Verified on ${escape(run.chip)} · ${number(run.memory_gb)} GB</strong>
      <small>${escape(run.verified_at)} · ${number(run.context_tokens)}-token window</small>
      <p>Estimated available memory at start → lowest during chat</p>
      <dl>${rows}</dl>
      <small>Other apps affect available memory.</small>
    </div>`;
  }).join('');
  return { summary, details };
}

function reasoningSummary(model) {
  const reviewed = model.reviewed_request_capabilities;
  const option = model.reasoning_options?.find(item => item.default &&
    (!item.tags || item.tags.includes(model.reference_variant?.tag ?? 'latest')));
  const selected = reviewed?.defaultReasoning ?? option?.default;
  if (!selected) {
    return model.reasoning || model.capabilities?.some(tag => tag === 'Reasoning' || tag === 'thinking')
      ? 'Reasoning managed by the model' : '';
  }
  const values = reviewed?.reasoningEfforts ?? (option.type === 'toggle' ? ['none', 'on'] : option.values);
  const names = { none: 'Off', xhigh: 'Extra High' };
  const label = value => names[value] ?? value[0].toUpperCase() + value.slice(1);
  const levels = values.length === 1 ? `${label(selected)} only`
    : values.map(value => label(value) + (value === selected ? ' (default)' : '')).join(', ');
  return `Reasoning effort · ${levels}`;
}

function scoreDetails(score) {
  if (!score) return '';
  const result = score.benchmark;
  const label = score.index
    ? `<a href="https://artificialanalysis.ai/models/${encodeURIComponent(score.index.slug)}">${escape(score.basis)}</a> · ${number(score.value)}`
    : `${score.estimate ? 'Estimated score' : 'Score'} ${number(score.value)}/100 · ${escape(score.basis)}`;
  if (!result) return `<p>${label}</p>`;
  return `<p>${label} · <a href="https://kingy.ai/local-ai-scoreboard/">Kingy AI Scoreboard</a></p>
    <ul class="benchmarks" aria-label="Benchmark results">${result.measurements.map(run =>
      `<li><strong>${number(run.score)}/100</strong><span>${number(run.tokens_per_second)} tokens/s</span>
      <span>${escape(run.hardware)}</span><span>${escape(run.file)}</span><time>${escape(run.tested)}</time></li>`).join('')}</ul>`;
}

function modelDetails({ id, name, creator, type, metadata, listing = metadata, hancho, capabilities, local }, release) {
  const hardware = hardwareResults(metadata);
  const downloads = metadata.model_specs?.hugging_face_downloads;
  const popularity = downloads && `${number(downloads.all_time)} all-time downloads across ${metadata.repository} on Hugging Face as of ${downloads.as_of}.`;
  const guidance = [metadata.description ?? listing.description, reasoningSummary(metadata), popularity]
    .filter(Boolean).map(text => `<p class="guidance">${escape(text)}</p>`).join('');
  const verification = metadata.runtime_verified === false
    ? `<span class="verification" title="Unverified chat">${icon('warning')}<span class="visually-hidden">Unverified</span></span>` : '';
  const verified = local && capabilities.includes('Verified tools')
    ? `<span class="verified" title="Verified tools">${icon('verified')}<span class="visually-hidden">Verified tools</span></span>` : '';
  const sources = metadata.weight_variants ?? listing.weight_variants ?? [{ url: metadata.weights_url ?? listing.weights_url }];
  const weights = sources.filter(({ url }) => url?.startsWith('https://huggingface.co/'))
    .map(({ format, url }) => `<p><a href="${escape(url)}">${format ? `${escape(format)} weights` : 'Weights'} on Hugging Face</a></p>`).join('');
  const variants = listing.variants?.map(({ tag, download_sizes: sizes }) =>
    `<li><a href="${ollamaURL(`${listing.id ?? id}:${tag}`)}">${escape(tag)}</a> · ${escape(sizes.join('–'))}</li>`).join('');
  const tags = variants ? `<details><summary>Ollama tags</summary><ul aria-label="Ollama tags">${variants}</ul></details>` : '';
  const technical = `<details><summary>Technical details</summary><pre>${escape(JSON.stringify(metadata, null, 2))}</pre></details>`;
  const identity = `<small>${escape(creator)} · ${escape(id)}</small>`;
  if (!local) {
    return `<details><summary>
    <span class="identity">${escape(name || id)} <span class="model-type">${escape(type)}</span></span>
    </summary><div class="metadata">${identity}${guidance}${weights}${technical}</div></details>`;
  }

  const { specs, score, maximum, download, memory, memoryHelp, source } = local;
  const metrics = [
    specs.version && `Version ${specs.version}`, specs.size && `Size ${parameters(specs.size)}`,
    specs.active && `Active ${parameters(specs.active)}`, specs.full, download && `Download ${download}`,
    maximum && `Context ${number(maximum)} tokens`,
  ].filter(Boolean).map(escape);
  if (release) metrics.push(`Released ${release}`);
  const tagsText = capabilities.filter(tag => tag !== 'Tools' || !capabilities.some(item => item.endsWith(' tools'))).join(' · ');
  const compact = [specs.full, memory != null && `${number(Math.round(memory * 2) / 2)}G RAM`, download].filter(Boolean);
  return `<details name="local-model"><summary>
    <span class="identity" title="${escape(name)}">${escape(name)}<span class="compact-metrics">${escape(compact.join(' · '))}</span></span>${type === 'LLM' ? '' : `<span class="model-type">${type}</span>`}${verification}${verified}${hardware.summary}
    </summary><div class="metadata">
    <div class="model-facts"><strong>${escape(name)}</strong><span>${metrics.join(' · ')}</span></div>
    ${scoreDetails(score)}
    <div class="model-info"><div>${guidance}
      <p>${identity} · ${source}</p>
      ${metadata.memory_gb ? `<p>Recommended Mac memory · ${number(metadata.memory_gb)} GB</p>` : ''}
      ${memoryHelp ? `<p>${escape(memoryHelp)}</p>` : ''}
      ${tagsText ? `<p>${escape(tagsText)}</p>` : ''}
      ${localEvaluation(metadata, hancho)}${weights}
    </div>${hardware.details}</div>
    ${tags}${technical}</div></details>`;
}

function cell(value, format = escape, className = '') {
  return `<td${className ? ` class="${className}"` : ''} data-value="${escape(value)}">${value == null ? '—' : format(value)}</td>`;
}

function capabilityCell(capabilities) {
  if (capabilities.includes('Native tools') || capabilities.includes('Emulated tools')) {
    capabilities = capabilities.filter(tag => tag !== 'Tools');
  }
  return cell(capabilities.join(', ') || null, (text) => `<span title="${escape(text)}">${escape(text)}</span>`, 'capabilities');
}

function releaseLink(model) {
  const date = model.release_date;
  if (typeof date !== 'string' || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)) return '';
  const label = /^\d{4}$/.test(date) ? date : `<time datetime="${date}">${date}</time>`;
  const source = model.release_date_source_url;
  const hint = model.release_date_basis === 'weight_publication' ? ' title="Publisher weight publication"' : '';
  return typeof source === 'string' && source.startsWith('https://')
    ? `<a href="${escape(source)}"${hint}>${label}</a>` : label;
}

const localColumns = [
  ['Model', 'text'], ['Score', 'number', 'Scores use different benchmarks. Expand a model to see how its score was determined.'],
  ['Popularity', 'number', 'All-time downloads across the Hugging Face repository'],
  ['Family', 'text'], ['Size', 'number', 'Total parameters in billions (B) or millions (M)'],
  ['Active', 'number', 'Parameters active per token'], ['Quant', 'text', 'Quantization format'],
  ['Variant', 'grade', 'Quantization grade, from XXS to XXL'], ['Mac RAM', 'number', 'Recommended Mac memory'],
  ['Released', 'text'], ['Est. RAM', 'number', 'Estimated memory in GiB at the reference window'],
  ['Context', 'number', 'Published maximum in tokens'], ['Download', 'number', 'File size'],
];

function comparisonCells({ specs, score }, model, family) {
  const downloads = model.model_specs?.hugging_face_downloads;
  const quality = cell(score?.value, value =>
    `<span title="${score.index ? 'Base model' : score.estimate ? 'Estimated' : 'Measured'} · ${escape(score.basis)}">${number(value)}</span>`, 'score');
  const popularity = cell(downloads?.all_time, count =>
    `<span title="All-time Hugging Face downloads for ${escape(model.repository)} as of ${escape(downloads.as_of)}">${number(count)}</span>`, 'popularity');
  const quantLabel = value => `<span title="${escape(specs.full)}">${escape(value)}</span>`;
  return quality + popularity + cell(family, name => `<span title="${escape(name)}">${escape(name)}</span>`)
    + cell(specs.size, parameters) + cell(specs.active, parameters)
    + cell(specs.quant, quantLabel) + cell(specs.variant, quantLabel)
    + cell(model.memory_gb, value => `${number(value)} GB rec.`, 'fit');
}

function modelRow(row) {
  const { id, name, creator, type, metadata, listing, abliterated, metal, capabilities, local, cells } = row;
  const publication = metadata.release_date ? metadata : listing ?? metadata;
  const release = releaseLink(publication);
  const model = `<td data-value="${escape(name || id)}">${modelDetails(row, release)}</td>`;
  const released = cell(release ? publication.release_date : null, local ? escape : () => release);
  const attributes = [
    metadata.archived && 'data-archived', abliterated && 'data-abliterated', metal && 'data-metal',
    capabilities.length && `data-capabilities="${escape(capabilities.join(', '))}"`,
    local?.library && 'data-library', (local?.library || metadata.ollama_tag) && 'data-ollama',
    local?.specs.version && `data-version="${escape(local.specs.version)}"`,
    local?.checks != null && `data-checks="${local.checks}"`,
    local?.resident != null && `data-resident="${local.resident}"`,
  ].filter(Boolean).map(attr => ' ' + attr).join('');
  return {
    html: `<tr data-row="${row.n}" data-creator="${escape(creator)}" data-type="${type}" data-model-id="${escape(id)}"${attributes}>${model}${local ? comparisonCells(local, metadata, creator) : ''}${released}${cells}</tr>`,
  };
}

function table(title, headings, models) {
  const columns = headings.map(([heading, mode, help]) =>
    `<th scope="col" data-sort-type="${mode}" data-label="${escape(heading)}"><button type="button"${help ? ` title="${escape(help)}"` : ''} disabled>${escape(heading)}</button></th>`).join('');
  return `<div class="catalog-table" role="region" aria-label="${escape(title)}">
    <table><thead><tr>${columns}</tr></thead><tbody>${models.map(({ html }) => html).join('')}</tbody></table></div>`;
}

const linkedOllamaID = (model) => model.ollama_library_id
  ?? (model.ollama_tag ? model.repository.split('/').at(-1) : undefined);

function localModel(row, card, hancho) {
  const { metadata, specs, download, source } = row;
  const { context: maximum, bytes, memory, resident, checks, kv } = card;
  const library = row.kind === 'library';
  const memoryHelp = library
    ? memory == null ? '' : `Est. RAM · about ${row.lastSize} for weights based on the Ollama download size. Runtime overhead varies.`
    : kv ? `Est. RAM · ${decimal(memory)} GiB for resident weights and standard KV cache at ${number(metadata.kv_cache_estimate.tokens)} tokens`
      : `Est. RAM · ${decimal(resident)} GiB for resident weights only. Cache estimate unavailable.`;
  return modelRow({
    ...row, hancho, n: card.n, metal: card.metal, abliterated: card.abliterated,
    local: { specs, score: scoreLabel(metadata, card), checks, maximum, download, source, library, resident, memory, memoryHelp },
    cells: [
      cell(memory, gib => `<span title="${escape(memoryHelp)}">${number(Math.round(gib * 2) / 2)}G</span>`),
      cell(maximum, tokens => `<span title="${number(tokens)} tokens">${compactTokens(tokens)}</span>`),
      cell(bytes, () => `${icon('download')}${escape(download)}`, 'download'),
    ].join(''),
  });
}

// The value, aggregation and test weighting come from the website SQL index.
function scoreLabel(metadata, card) {
  if (card.score == null) return null;
  const specs = metadata.model_specs;
  const benchmark = card.measured == null ? undefined : specs.kingy;
  const index = card.intelligence == null ? undefined : specs.artificial_analysis;
  const exact = !index && card.exact;
  let basis;
  if (index) basis = `Artificial Analysis Intelligence Index for ${index.model} before quantization (${index.as_of})`;
  else if (exact) basis = 'Kingy AI on this file';
  else {
    if (benchmark) basis = `Kingy AI median ${Math.round(card.measured * 10) / 10} for other builds of this model`;
    else if (card.eci != null) basis = `Epoch AI ECI ${card.eci} for ${specs.base_eci.model} before quantization (${specs.base_eci.as_of})`;
    else basis = card.size ? 'Parameter count' : 'Neutral starting value with unknown size';
    if (card.checks != null) basis += ` · ${card.checks}/3 chat checks on this file`;
  }
  return { value: card.score, estimate: !exact, index, benchmark, basis };
}

function libraryTags(listing) {
  return (listing?.capabilities ?? []).map(tag => tag === 'thinking' ? 'Reasoning' : tag[0].toUpperCase() + tag.slice(1));
}

function localRow(model, ollamaListings) {
  const type = model.category === 'decision' ? 'Decision' : 'LLM';
  const { benchmark_score, ...metadata } = model;
  const ollamaID = linkedOllamaID(model);
  const listing = ollamaListings.get(ollamaID);
  const tests = model.capability_tests ?? {};
  const verified = tests.tool_selection && tests.tool_arguments && tests.tool_result;
  const tags = model.capabilities ?? [];
  const capabilities = [...new Set([
    ...tags, verified && 'Verified tools', tests.structured_output && 'Structured output',
    tests.reasoning_control && 'Verified reasoning control',
    ...libraryTags(listing).filter(tag => tag !== 'Tools'),
    tags.some(tag => tag.endsWith(' tools')) && 'Tools',
    model.runtime_verified === true && 'Verified chat', model.runtime_verified === false && 'Unverified chat',
  ].filter(Boolean))];
  const source = model.ollama_tag && ollamaID ? ollamaLink(ollamaID) : model.repository
    ? `<a href="https://huggingface.co/${model.repository.split('/').map(encodeURIComponent).join('/')}">Hugging Face</a>` : 'Local';
  return {
    kind: 'pin', id: model.id, name: model.name, creator: model.family, type, capabilities, metadata, listing,
    specs: localSpecs(metadata), source, download: fileSize(model.size),
  };
}

// Match OllamaModelListing.Kind in the app.
function ollamaType(id, capabilities) {
  if (capabilities.includes('decision')) return 'Decision';
  if (capabilities.includes('embedding')) return 'Embedding';
  if (id === 'phonon') return 'Speech';
  if (id === 'glm-ocr' || id === 'deepseek-ocr') return 'OCR';
  return 'LLM';
}

function ollamaRow(model) {
  const { id, reference_variant: variant } = model;
  const capabilities = libraryTags(model);
  const sizes = variant?.download_sizes ?? [];
  function sizeInBytes(label) {
    const size = /^(\d+(?:\.\d+)?) ([KMGT])B$/.exec(label);
    return size ? Number(size[1]) * 1000 ** ('KMGT'.indexOf(size[2]) + 1) : null;
  }
  const context = /^(\d+(?:\.\d+)?)([KM])?$/.exec(variant?.context_window);
  const maximum = context ? Number(context[1]) * ({ K: 1e3, M: 1e6 }[context[2]] ?? 1) : null;
  const download = sizes.length > 1 && sizes[0].split(' ')[1] === sizes.at(-1).split(' ')[1]
    ? `${sizes[0].split(' ')[0]}–${sizes.at(-1)}` : sizes.join('–');
  return {
    kind: 'library', id: `ollama:${id}`, name: model.name, creator: model.family, type: ollamaType(id, model.capabilities),
    capabilities, metadata: model, specs: localSpecs(model), download, source: ollamaLink(id),
    firstBytes: sizeInBytes(sizes[0]), lastBytes: sizeInBytes(sizes.at(-1)), lastSize: sizes.at(-1), window: maximum,
  };
}

function remoteCreator(provider, id) {
  const namespace = provider === 'openrouter' && id.includes('/') ? id.split('/')[0].replace(/^~/, '') : provider;
  if (Object.hasOwn(creatorNames, namespace)) return creatorNames[namespace];
  return namespace.replace(/(^|-)([a-z])/g, (_, boundary, letter) =>
    `${boundary ? ' ' : ''}${letter.toUpperCase()}`);
}

function remoteRow(provider, id, model, reviewed) {
  const creator = model.provider_name
    ? provider === 'openai-decisions' ? 'OpenAI' : model.provider_name
    : model.creator ?? remoteCreator(provider, id);
  const type = model.provider_name ? 'Decision' : model.api_method === 'BidiGenerateContent' ? 'Speech' : 'LLM';
  const emulated = provider === 'openrouter' && model.tool_call === false
    && model.structured_output === true && model.modalities?.output?.includes('text');
  const capabilities = [
    model.reasoning && 'Reasoning', model.tool_call && 'Native tools', emulated && 'Emulated tools',
    (model.tool_call || emulated) && 'Tools',
    model.modalities?.input?.includes('image') && 'Vision', model.structured_output && 'Structured output',
    /code[r]?|coding/i.test(model.name) && 'Coding', model.attachment && 'Attachments',
    ...(model.modalities?.input ?? []).map((value) => `${value} input`),
    ...(model.modalities?.output ?? []).map((value) => `${value} output`),
  ].filter(Boolean);
  const metadata = reviewed ? { ...model, reviewed_request_capabilities: reviewed } : model;
  return {
    kind: 'remote', id, name: model.name, creator, type, capabilities, metadata, provider,
    providerLabel: model.provider_name ?? providerNames[provider] ?? provider,
  };
}

function remoteModel(row, card) {
  return modelRow({
    ...row, n: card.n,
    cells: [
      cell(row.providerLabel), cell(card.input, price), cell(card.output, price),
      cell(card.cache_read, price), cell(card.context, number), capabilityCell(row.capabilities),
    ].join(''),
  });
}

function select(label, name, entries) {
  return `<label><span>${escape(label)}</span><select name="${name}">${entries.map(([value, text]) =>
    `<option value="${escape(value)}">${escape(text)}</option>`).join('')}</select></label>`;
}

function pills(label, name, entries, selected = '') {
  return `<div class="pills" role="group" aria-label="${label}">
    <input type="hidden" name="${name}" value="${selected}">
    ${entries.map(([value, title]) =>
      `<button type="button" aria-pressed="${value === selected}" value="${value}">${title}</button>`).join('')}
  </div>`;
}

function localFilters({ families, capabilities }, hancho) {
  const ram = [8, 12, 16, 18, 24, 32, 36, 48, 64, 96, 128, 192, 256, 512];
  const types = [['', 'All Types'], ['LLM', 'LLMs'], ['Decision', 'Decision Models'], ['Embedding', 'Embeddings'], ['Speech', 'Speech'], ['OCR', 'OCR']];
  return `<form class="local-controls" hidden>
    <div class="local-toolbar">
      <div class="results">
        <p class="catalog-status" role="status"></p>
        <button type="reset" hidden>Clear filters</button>
        <button type="button" class="expand-all" hidden>Expand All Families</button>
      </div>
      <div class="layout" role="group" aria-label="View">
        <button type="button" value="list" aria-pressed="true">List</button>
        <button type="button" value="families" aria-pressed="false">Families</button>
      </div>
      <div class="actions">
        <button type="button" class="shuffle" aria-label="Pick a Random Model" title="Pick a Random Model">${icon('shuffle')}</button>
        <button type="button" name="archive" aria-pressed="false" aria-label="Archived Models" title="Show Archived Models">${icon('archive')}</button>
      </div>
      <label class="catalog-search">${icon('search')}<input name="query" type="search" maxlength="512" aria-label="Search Models" placeholder="Search Models"></label>
    </div>
    <div class="local-options">
      ${hancho ? '' : pills('Source', 'source', [['Local', 'Local'], ['Ollama', 'Ollama']], 'Local')}
      <div class="sort-control">
        <button type="button" class="reverse" aria-label="Reverse sort order" title="Reverse sort order">${icon('down')}</button>
        <select aria-label="Sort models" class="sort-menu">
          <option value="For This Mac" disabled>For This Mac</option>
          ${localColumns.map(([title]) => `<option>${title}</option>${title === 'Model' ? '<option>Version</option>' : ''}`).join('')}
        </select>
      </div>
      <div class="family-control">
        ${select('Model family', 'creator', [['', 'All Families'], ...families])}
        <button type="button" class="show-all" title="Show All Families" aria-label="Show All Families" hidden>${icon('close')}</button>
      </div>
      ${select('Installed Mac memory', 'ram', [['', 'Mac RAM'], ...ram.map(gb => [gb, `${gb} GB Mac`])])}
      <button type="button" class="runnable" aria-pressed="false" disabled title="Choose Mac RAM to estimate which models fit">Runnable</button>
      <button class="more" type="button" aria-expanded="false" aria-controls="local-filters">${icon('filters')} Filters <span hidden></span></button>
      ${hancho ? '' : select('Model Type', 'type', types)}
      <span class="budget" hidden></span>
    </div>
    <div class="extra" id="local-filters" hidden>
      <label>Max RAM (GiB) <input name="memory" type="number" min="0.1" step="0.1" inputmode="decimal"></label>
      ${hancho ? '' : select('Hardware', 'hardware', [['', 'Any hardware'], ['cpu', 'CPU only']])}
      <label class="check"><input name="abliterated" type="checkbox"> Abliterated</label>
      <fieldset><legend>Capabilities</legend>${capabilities.map(tag =>
        `<label><input type="checkbox" name="capability" value="${escape(tag)}"> ${escape(tag)}</label>`).join('')}</fieldset>
    </div>
  </form>`;
}

function remoteFilters({ creators, capabilities, providers }) {
  return `<form class="catalog-filters" hidden>
    <label class="catalog-search">${icon('search')}<input name="query" type="search" maxlength="512" aria-label="Search models" placeholder="Search models, creators, capabilities…"></label>
    ${select('Creator', 'creator', [['', 'All creators'], ...creators.map(name => [name, name])])}
    <button class="more" type="button" aria-expanded="false" aria-controls="remote-filters">${icon('filters')} Filters <span hidden></span></button>
    <div class="extra" id="remote-filters" hidden>
    ${select('Provider', 'provider', [['', 'All providers'], ...providers.map(name => [name, name])])}
    ${select('Capability', 'capability', [['', 'All capabilities'],
      ...capabilities.map(value => [value, value[0].toUpperCase() + value.slice(1)])])}
    </div>
    <div class="results"><p class="catalog-status" role="status"></p><button type="reset" hidden>Clear filters</button></div>
    <div class="quick">
      <div class="pills features" role="group" aria-label="Capabilities">
        ${['Reasoning', 'Tools', 'Vision', 'Coding', 'Verified tools'].filter(tag => capabilities.includes(tag))
          .map(tag => `<button type="button" aria-pressed="false" value="${tag}">${tag}</button>`).join('')}
      </div>
      ${pills('Model type', 'type', [['LLM', 'LLMs'], ['Decision', 'Decision Models'], ['Speech', 'Speech']])}
    </div>
  </form>`;
}

// Format labels once per snapshot. SQL controls which records each site may
// expose, including duplicate provider IDs and managed Ollama replacements.
export function describe(catalog) {
  const listings = new Map(catalog.ollama_local.models.map(model => [model.id, model]));
  return [
    ...catalog.local_chat.models.concat(catalog.local_decision.models).map(model => localRow(model, listings)),
    ...catalog.ollama_local.models.map(ollamaRow),
    ...Object.entries(catalog.model_info.providers).flatMap(([provider, { models }]) =>
      Object.entries(models).map(([id, model]) => remoteRow(provider, id, model,
        provider === 'openai' ? catalog.reviewed_openai.models[id] : undefined))),
    ...Object.entries(catalog.remote_decision).map(([provider, model]) => remoteRow(provider, model.id, model)),
  ];
}

// Expand decimal runs before SQLite compares the text. For example, version
// 3.10 sorts after 3.9. Keep original spelling for display and exact filters.
const natural = text => text?.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\d+/g, n => n.padStart(18, '0'));

export function labels(row) {
  const { id, name, creator, provider, providerLabel, type, metadata, capabilities: tags,
    firstBytes, lastBytes, window, listing, specs = {} } = row;
  const hardware = metadata.hardware_verifications?.flatMap(run => [
    run.chip, run.verified_at, ...run.measurements.map(sample => sample.app),
  ]) ?? [];
  const search = [name, id, creator, providerLabel, type, tags.join(', '), specs.version, specs.full,
    metadata.description ?? listing?.description, reasoningSummary(metadata), ...hardware,
    row.kind === 'library' || metadata.ollama_tag ? 'Ollama' : metadata.repository ? 'Hugging Face' : '',
    metadata.abliterated ? 'abliterated' : ''].join(' ').toLowerCase();
  return {
    kind: row.kind, id: metadata.id ?? id, creator, family: creator.trim().toLowerCase(), provider, providerLabel,
    type, tags, tagLabel: natural(tags.filter(tag => tag !== 'Tools' || !tags.some(s => s.endsWith(' tools'))).join(', ') || undefined),
    version: natural(specs.version), size: specs.size, active: specs.active, quant: natural(specs.quant),
    grade: specs.variant && ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'].indexOf(specs.variant),
    model: natural(name || id), search, firstBytes, lastBytes, window,
  };
}

export function renderPage(data, hancho, assets) {
  const local = data.cards('local', hancho).map(card => localModel(data.rows[card.n], card, hancho));
  const remote = hancho ? [] : data.cards('remote', false).map(card => remoteModel(data.rows[card.n], card));
  const head = hancho
    ? `<title>Local model catalog · Hancho</title><link rel="icon" href="/hancho.png">
<link rel="canonical" href="https://hancho.app/catalog">
<meta name="description" content="Compare local GGUF chat models for Hancho by score, popularity, download size, memory, context and capabilities.">`
    : '<title>Fritz model catalog</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/styles.css">';
  const wordmark = hancho
    ? '<a class="wordmark" href="/" aria-label="Hancho home"><img src="/hancho.png" width="36" height="36" alt="">Hancho</a>'
    : '<a class="wordmark" href="/" aria-label="Fritz home"><span class="raven raven--mark" aria-hidden="true"></span><span>fritz</span></a>';
  const remoteColumns = [['Model', 'text'], ['Released', 'text'], ['Provider', 'text'], ['Input', 'number'],
    ['Output', 'number'], ['Cache read', 'number'], ['Context', 'number'], ['Capabilities', 'text']];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${head}
<link rel="stylesheet" href="/catalog.css?v=${assets['catalog.css']}">${hancho ? `<link rel="stylesheet" href="/hancho-catalog.css?v=${assets['hancho-catalog.css']}">` : ''}
<script src="/catalog.mjs?v=${assets['catalog.mjs']}" type="module"></script></head>
<body><header><div class="bar">
  ${wordmark}
  <a class="github" href="https://github.com/gabriel/${hancho ? 'hancho' : 'fritz'}"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.81.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.88.51-1.08-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg><span>GitHub</span></a>
  <a class="catalog-download" href="/catalog/v2.sqlite" download="catalog-v2.sqlite" aria-label="Download the full catalog (SQLite)">${icon('download')} SQLite</a>
  <div class="theme" role="group" aria-label="Appearance" hidden>
    <button type="button" data-theme="light" aria-label="Light mode" title="Light mode">${icon('sun')}</button>
    <button type="button" data-theme="dark" aria-label="Dark mode" title="Dark mode">${icon('moon')}</button>
  </div>
</div></header>
<main class="catalog" data-snapshot="${data.hash}">
  <div class="title"><h1>${hancho ? 'Local Models' : 'Model catalog'}</h1><span class="catalog-version">Version ${escape(data.version)}</span>
    ${hancho ? '' : `<nav class="catalog-nav" aria-label="Model locations">
      <a href="#local">${icon('laptop')} Local models <span>${local.length}</span></a>
      <a href="#remote">${icon('cloud')} Remote models <span>${remote.length}</span></a>
    </nav>`}
  </div>
  <section id="local" data-catalog-location data-initial="${data.initial('local', hancho)}">
    ${hancho ? '' : '<h2>Local models</h2>'}
    ${localFilters(data.options('local', hancho), hancho)}
    <div class="no-matches" hidden>${icon('search')}<strong>No Matching Models</strong>
      <button type="button">Clear Search and Filters</button></div>
    ${table('Local models', localColumns, local)}
    ${hancho ? '' : '<p class="catalog-note"><a href="/local-model-results/">Compare local model test results</a> across five everyday tasks.</p>'}
    <details class="capability-key"><summary>About scores, popularity and capabilities</summary>
    <p>For Qwen4 35B A3B, Score shows the <a href="https://artificialanalysis.ai/models/qwen4-35b-a3b">Artificial Analysis Intelligence Index</a>
    at Xhigh. All builds share this base score. Other scores use a different scale.</p>
    <p>Direct scores use the median quality on the same file from
    <a href="https://kingy.ai/local-ai-scoreboard/">Kingy AI</a>. Estimates use results from other builds,
    <a href="https://epoch.ai/eci">Epoch AI ECI</a> or parameter count. Unknown sizes start at 50.
    Chat checks on the file contribute 30% when available. The Kingy AI and Epoch AI data is
    <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>
    <p>Popularity counts <a href="https://huggingface.co/docs/hub/models-download-stats">all-time Hugging Face downloads</a>
    across the source repository. Variants in one repository share its count. A dash means no count is available.</p>
    <p>${hancho
      ? 'Capabilities describe the models and Fritz’s tests. Hancho runs text chat locally. It doesn’t call tools or process images. Open a model to see reasoning options, test results and technical details.'
      : 'Native and emulated tools describe how Fritz requests actions. Verified tools passed a call, argument and result check. Reasoning and vision can reflect the publisher’s model. Fritz runs local GGUFs in text mode. Chat verification is separate.'}</p></details>
    <p class="catalog-note">Choose Mac RAM to estimate fit on an Apple silicon Mac. The estimate reserves at least 25% for other uses and at least 4 GiB for Metal models. Only the app can check available memory. Context shows the published maximum. ${hancho
      ? 'Hancho starts with up to 32,768 tokens and can grow to 262,144 for longer chats if the model and available memory allow.'
      : 'Fritz <a href="https://github.com/gabriel/fritz/blob/main/docs/local-models.md#context-and-memory">fits the local chat window to available memory</a> at startup.'} Est. RAM shows resident weights plus the standard KV cache when known, rounded to the nearest half GiB. Runtime buffers require additional memory.</p>
  </section>
  ${hancho ? '' : `<section id="remote" data-catalog-location data-initial="${data.initial('remote', false)}">
    <h2>Remote models</h2>
    <p class="catalog-note">Pricing from provider documentation and <a href="https://models.dev">Models.dev</a> is shown in USD per million tokens. Context limits are published snapshots. Providers can apply different limits to your account or route.</p>
    ${remoteFilters(data.options('remote', false))}
    ${table('Remote models', remoteColumns, remote)}
  </section>`}
  <p class="catalog-note">This site processes searches and filters on Cloudflare without cookies.
    <a href="${hancho ? '/models.json' : '/supported-models.json'}">View ${hancho ? 'local chat models' : 'the full catalog'} as JSON</a></p>
</main></body></html>`;
}
