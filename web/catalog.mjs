const theme = document.querySelector('.theme');
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'fritz.catalog.theme';
let preference;
try {
  preference = localStorage.getItem(themeKey);
} catch { /* Storage is optional in private browsing. */ }

function applyTheme() {
  const mode = preference || (systemDark.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = mode;
  for (const button of theme.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.theme === mode));
  }
}

for (const button of theme.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    preference = button.dataset.theme;
    applyTheme();
    try {
      localStorage.setItem(themeKey, preference);
    } catch { /* Keep the choice for this page. */ }
  });
}
systemDark.addEventListener('change', applyTheme);
applyTheme();
theme.hidden = false;

const snapshot = document.querySelector('main.catalog').dataset.snapshot;
const forMac = 'For This Mac';
for (const section of document.querySelectorAll('[data-catalog-location]')) enableCatalog(section);

const navigation = document.querySelector('.catalog-nav');
if (navigation) {
  const links = [...navigation.querySelectorAll('a')];
  const sections = links.map((link) => document.getElementById(link.hash.slice(1)));
  function showLocation() {
    const active = links.find((link) => link.hash === location.hash) ?? links[0];
    for (const [index, link] of links.entries()) {
      if (link === active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      sections[index].hidden = link !== active;
    }
  }
  for (const link of links) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.hash !== link.hash) history.pushState(null, '', link.hash);
      showLocation();
    });
  }
  window.addEventListener('hashchange', showLocation);
  showLocation();
}

// The Worker returns only positions in this immutable page, plus fit and
// group information. Keep DOM elements alive across searches and reorders.
function readRow(element, headings) {
  for (const [index, cell] of [...element.cells].entries()) cell.dataset.label = headings[index].textContent;
  const { row, creator, version } = element.dataset;
  return {
    n: Number(row), element, creator, version, family: creator.trim().toLowerCase(),
    provider: element.querySelector('[data-label="Provider"]')?.dataset.value,
    name: element.cells[0].dataset.value, fit: element.querySelector('.fit'),
  };
}

// Keep the full SQL result intact. The shorter view contains entire groups,
// so sorting, variant counts and the family outline keep their original order.
function browseScope(form, local, initial, byNumber, applyFilters) {
  const menu = local ? form.elements.creator : form.elements.provider;
  const search = form.elements.query;
  const placeholder = search.placeholder;
  const toggle = form.querySelector('.catalog-scope');
  const shortcuts = form.querySelector('.featured-groups');
  const [any, ...options] = menu.options;
  const allLabel = any.textContent;
  const noun = local ? 'families' : 'providers';
  const key = row => local ? row.family : row.provider;
  const counts = new Map();
  for (const [n] of initial) {
    const value = key(byNumber.get(n));
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const all = options.filter(option => counts.has(option.value));
  const featured = all.filter(option => option.hasAttribute('data-featured'));
  const keys = new Set(featured.map(option => option.value));
  const enabled = featured.length > 0 && featured.length < all.length;
  let expanded = false, limited = false, current;
  for (const option of featured) {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = option.value;
    const total = counts.get(option.value);
    const count = document.createElement('span');
    count.textContent = total;
    button.setAttribute('aria-label', `${option.textContent}, ${total} ${total === 1 ? 'model' : 'models'}`);
    button.append(option.textContent, ' ', count);
    button.addEventListener('click', () => {
      menu.value = menu.value === button.value ? '' : button.value;
      applyFilters();
    });
    shortcuts.append(button);
  }
  toggle.addEventListener('click', () => {
    expanded = !expanded;
    applyFilters();
  });

  function update(browsing) {
    const selected = menu.value;
    limited = enabled && browsing && !expanded && (!selected || keys.has(selected));
    toggle.hidden = !enabled || !browsing || !!selected;
    search.placeholder = toggle.hidden ? placeholder : local ? 'Search all models' : 'Search all models and providers';
    shortcuts.hidden = !limited;
    for (const button of shortcuts.children) button.setAttribute('aria-pressed', String(button.value === selected));
    // Preserve an explicit selection from another source or the archive even
    // when it has no active downloads in the default inventory.
    const choices = !browsing || (selected && !counts.has(selected)) ? options : limited ? featured : all;
    if (current !== choices) {
      any.textContent = limited ? (local ? 'Featured Families' : 'Featured providers') : allLabel;
      menu.replaceChildren(any, ...choices);
      menu.value = selected;
      current = choices;
    }
    toggle.textContent = limited ? 'Show All' : 'Show Featured';
    toggle.title = limited ? `Show all ${all.length} ${noun}` : `Show ${featured.length} featured ${noun}`;
    return {
      includes: row => !limited || keys.has(key(row)),
      description: toggle.hidden ? '' : `${limited ? featured.length + ' of ' : ''}${all.length} ${noun}`,
    };
  }
  return { update, get limited() { return limited; } };
}

function enableCatalog(section) {
  const local = section.id === 'local';
  const form = section.querySelector('form');
  const status = section.querySelector('.catalog-status');
  const clear = form.querySelector('[type="reset"]');
  const more = form.querySelector('.more');
  const extra = form.querySelector('.extra');
  const count = more.querySelector('span');
  more.addEventListener('click', () => {
    extra.hidden = !extra.hidden;
    more.setAttribute('aria-expanded', String(!extra.hidden));
  });
  const groups = form.querySelectorAll('.pills:not(.features)');
  const features = [...form.querySelectorAll('.features button')];
  for (const feature of features) {
    feature.addEventListener('click', () => {
      feature.setAttribute('aria-pressed', String(feature.getAttribute('aria-pressed') !== 'true'));
      applyFilters();
    });
  }
  function selectPill(group, value) {
    group.querySelector('input').value = value;
    for (const button of group.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.value === value));
    }
  }
  for (const group of groups) {
    group.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      selectPill(group, button.getAttribute('aria-pressed') === 'true' ? '' : button.value);
      applyFilters();
    });
  }

  const table = section.querySelector('table');
  const headings = [...table.tHead.rows[0].cells];
  const body = table.tBodies[0];
  const rows = [...body.rows].map(element => readRow(element, headings));
  const byNumber = new Map(rows.map(row => [row.n, row]));
  if (!local) {
    const routes = section.querySelector('#discovery');
    for (const { n, ...model } of JSON.parse(routes.textContent)) byNumber.set(n, { n, provider: model.provider, model });
    routes.remove();
  }
  const initial = section.dataset.initial.split(',').filter(Boolean).map(n => [Number(n), 0, null]);
  const scope = browseScope(form, local, initial, byNumber, applyFilters);
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.hidden = true;
  status.after(retry);
  let pending, timer, last;
  const defaults = local ? 'Score' : 'Released';
  const outline = local ? localOutline(section, rows, applyFilters, scope) : null;
  const show = local ? outline.show : batchedRows(body, headings);
  const sortMenu = form.querySelector('.sort-menu') ?? document.createElement('select');
  if (!local) {
    sortMenu.setAttribute('aria-label', 'Sort models');
    for (const { textContent: name } of headings) {
      sortMenu.add(new Option(`${name} ↑`, `${name}:1`));
      sortMenu.add(new Option(`${name} ↓`, `${name}:-1`));
    }
    form.querySelector('.results').append(sortMenu);
  }
  let column, direction;
  function sort(name, order) {
    column = name;
    direction = order;
    sortMenu.value = local ? name : `${name}:${order}`;
    for (const option of sortMenu.options) option.defaultSelected = option.selected;
    for (const heading of headings) {
      if (heading.textContent === name) heading.setAttribute('aria-sort', order > 0 ? 'ascending' : 'descending');
      else heading.removeAttribute('aria-sort');
    }
    if (local) {
      const reverse = form.querySelector('.reverse');
      reverse.disabled = name === forMac;
      reverse.classList.toggle('ascending', order > 0);
      reverse.setAttribute('aria-label', `Sort ${name} ${order > 0 ? 'descending' : 'ascending'}`);
      outline.saveSort(name, order);
    }
    applyFilters();
  }
  function choose(name) {
    const descending = column === name ? direction > 0 : ['Score', 'Popularity', 'Version', 'Released'].includes(name);
    sort(name, descending ? -1 : 1);
  }
  for (const heading of headings) {
    const button = heading.querySelector('button');
    button.disabled = false;
    button.addEventListener('click', () => choose(heading.textContent));
  }
  sortMenu.addEventListener('change', () => {
    if (local) choose(sortMenu.value);
    else {
      const [name, order] = sortMenu.value.split(':');
      sort(name, Number(order));
    }
  });
  form.querySelector('.reverse')?.addEventListener('click', () => sort(column, -direction));

  function applyFilters({ keepScroll = false, debounce = false, shuffle = null } = {}) {
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    const data = new FormData(form);
    const filters = Object.fromEntries(data);
    if (local) {
      outline.updateFilters(filters, column);
      if (column === forMac && !filters.ram) return sort('Score', -1);
    }
    const active = [...extra.querySelectorAll('input, select')].filter(control =>
      control.type === 'checkbox' ? control.checked : control.value);
    count.hidden = !active.length;
    count.textContent = active.length;
    const required = features.filter(button => button.getAttribute('aria-pressed') === 'true').map(button => button.value);
    // Both the local checkboxes and the remote single-choice menu use this name.
    required.push(...data.getAll('capability').filter(Boolean));
    clear.hidden = !required.length && !Object.entries(filters).some(([name, value]) =>
      name === 'source' ? value !== 'Local' : value);
    const request = {
      snapshot, area: section.id, column, direction, required, query: filters.query.trim(),
      type: filters.type, creator: filters.creator, provider: filters.provider, source: filters.source,
      memory: filters.memory ? Number(filters.memory) : null, ram: Number(filters.ram || 0),
      cpu: filters.hardware === 'cpu', abliterated: !!filters.abliterated, archive: filters.archive,
      runnable: filters.runnable, grouped: outline?.grouped(), shuffle,
      collapsed: shuffle === null ? undefined : outline?.collapsed(),
    };
    const key = JSON.stringify(request);
    // Searches, filters, archives, Mac picks and other sources always use
    // their full inventory. Clearing them returns to the chosen browse view.
    const browsing = !request.query && (local || !request.creator)
      && !request.type && request.memory === null && !request.ram
      && !request.cpu && !request.abliterated && !request.archive && !required.length
      && (form.elements.source ? request.source === 'Local' : true);
    const ordinary = browsing && !request.creator && !request.provider
      && column === defaults && direction === -1 && !request.grouped;
    const busy = active => section.setAttribute('aria-busy', String(active));
    retry.hidden = true;

    function display(result) {
      if (shuffle !== null) {
        if (result.rows.length) outline.pick(byNumber.get(result.rows[0][0]));
        return;
      }
      const view = scope.update(browsing);
      const results = [];
      for (const [n, state, familySize] of result.rows) {
        const row = byNumber.get(n);
        if (!row) throw new Error('Unknown catalog row');
        if (!view.includes(row)) continue;
        if (request.grouped && !(Number.isInteger(familySize) && familySize > 0)) throw new Error('Invalid group');
        row.familySize = familySize;
        if (local) updateFit(row, request.ram, state, result);
        results.push(row);
      }
      show(results, filters, column, keepScroll, result);
      const matches = results.length;
      status.classList.toggle('empty', !matches);
      status.textContent = local || matches
        ? `${matches.toLocaleString('en-US')} ${filters.archive ? 'archived ' : ''}${matches === 1 ? 'model' : 'models'}`
        : 'No models match your filters.';
      if (view.description) {
        const groups = document.createElement('span');
        groups.textContent = view.description;
        status.append(' ', groups);
      }
      table.parentElement.hidden = matches === 0;
      last = { key, result };
    }

    // Default results are the Worker’s SQL projection embedded in the page.
    // Expanding and collapsing a family reuses the last ordered result.
    if (shuffle === null && (ordinary || last?.key === key)) {
      display(ordinary ? { rows: initial, total: initial.length, picks: 0 } : last.result);
      busy(false);
      return;
    }
    // A returning visitor may have a saved sort or family layout. Keep the
    // embedded default list navigable until that first request succeeds.
    if (!last && form.hidden) {
      const view = scope.update(true);
      show(initial.map(([n]) => byNumber.get(n)).filter(view.includes), {}, defaults, true, { initial: true });
    }
    busy(true);
    const controller = pending = new AbortController();
    async function run() {
      let changed = false;
      try {
        const response = await fetch('/catalog/query', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: key, credentials: 'omit',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        changed = response.status === 409 || (response.ok && response.headers.get('X-Catalog-Snapshot') !== snapshot);
        if (!response.ok || changed) throw new Error('Catalog query failed');
        const result = await response.json();
        if (pending === controller) display(result);
      } catch {
        if (pending !== controller) return;
        // Keep the last good rows and disclosure when offline. An open tab
        // must never apply positions from a newer release to the old table.
        status.textContent = changed ? 'A new catalog is available.' : 'Could not update the list.';
        retry.textContent = changed ? 'Reload catalog' : 'Try again';
        retry.onclick = () => changed ? location.reload() : applyFilters({ shuffle });
        retry.hidden = false;
      } finally {
        if (pending === controller) {
          pending = undefined;
          busy(false);
        }
      }
    }
    if (debounce) timer = setTimeout(run, 100);
    else run();
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', event => {
    if (event.target !== sortMenu) applyFilters({ debounce: ['query', 'memory'].includes(event.target.name) });
  });
  // The reset event fires before the browser restores the controls.
  form.addEventListener('reset', () => requestAnimationFrame(() => {
    for (const group of groups) selectPill(group, group.querySelector('[name=source]') ? 'Local' : '');
    for (const feature of features) feature.setAttribute('aria-pressed', 'false');
    outline?.reset();
    applyFilters();
    form.elements.query.focus();
  }));
  const saved = outline?.sort;
  if (saved && (saved.name === 'Version' || saved.name === 'Score' || headings.some(heading => heading.textContent === saved.name))
      && [1, -1].includes(saved.order)) {
    sort(saved.name, saved.order);
  } else sort(defaults, -1);
  form.hidden = false;
}

// Build rows for catalog-only providers as they enter a visible batch. All
// strings from the upstream model directories are text, including markup.
function discoveryElement({ n, model }, headings) {
  const tr = document.createElement('tr');
  const { id, name, creator, provider, type, capabilities, released, context } = model;
  Object.assign(tr.dataset, { row: n, modelId: id, creator, type, capabilities: capabilities.join(', ') });
  function append(parent, tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
  }
  function cell(value, text = value ?? '—') {
    const td = tr.insertCell();
    td.dataset.value = value ?? '';
    td.dataset.label = headings[td.cellIndex].textContent;
    td.textContent = text;
    return td;
  }
  const details = append(cell(name, ''), 'details');
  const title = append(append(details, 'summary'), 'span', name + ' ', 'identity');
  append(title, 'span', type + ' · Catalog only', 'model-type');
  const metadata = append(details, 'div', '', 'metadata');
  append(metadata, 'small', creator + ' · ' + id);
  append(metadata, 'p', 'Catalog only · No verified app support', 'guidance');
  if (model.description) append(metadata, 'p', model.description, 'guidance');
  const technical = append(metadata, 'details');
  append(technical, 'summary', 'Technical details');
  append(technical, 'pre', JSON.stringify(model, null, 2));
  cell(released);
  cell(provider);
  for (const rate of [model.input, model.output, model.cache_read]) {
    cell(rate, rate == null ? '—' : '$' + rate.toLocaleString('en-US', { maximumFractionDigits: 6 }));
  }
  cell(context, context?.toLocaleString('en-US') ?? '—');
  const text = capabilities.filter(tag => tag !== 'Tools' || !capabilities.includes('Native tools')).join(', ');
  const tags = cell(text, '');
  tags.className = 'capabilities';
  append(tags, 'span', text || '—').title = text;
  return tr;
}

function batchedRows(body, headings) {
  let results;
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting && entry.target === body.lastElementChild)) appendBatch();
  }, { rootMargin: '500px 0px' });

  function appendBatch() {
    observer.disconnect();
    const start = body.rows.length;
    body.append(...results.slice(start, start + 50).map(row =>
      row.element ??= discoveryElement(row, headings)));
    if (body.rows.length < results.length) observer.observe(body.lastElementChild);
  }

  return rows => {
    results = rows;
    body.replaceChildren();
    appendBatch();
  };
}

// Fit classifications and both budgets come from the same SQL query that
// filters runnable models and ranks the recommendations.
function updateFit(row, ram, state, result) {
  const cell = row.fit;
  if (!cell?.dataset.value) return;
  const recommended = Number(cell.dataset.value);
  const label = `${recommended.toLocaleString('en-US')} GB rec.`;
  const budget = row.element.hasAttribute('data-metal') ? result.metal : result.cpu;
  const text = [label, 'Low memory', 'Less context', 'Likely fits'][state];
  if (cell.textContent !== text) cell.textContent = text;
  cell.title = ram ? `${label} · Estimated budget of ${budget} GiB on a ${ram} GB Mac` : 'Recommended Mac memory';
  cell.classList.toggle('caution', !!ram && state !== 3);
}

// Reserve space for model names first. Keep the chosen sort visible before
// adding secondary columns, as LocalModelLine does when the window narrows.
function fitColumns(table, rows, detail) {
  const headings = [...table.tHead.rows[0].cells];
  const widths = {
    Popularity: 5, Download: 7.4, 'Mac RAM': 6.8, 'Est. RAM': 5,
    Size: 3.65, Active: 3.75, Context: 4.8, Released: 6.2, Quant: 5.3, Variant: 4.15, Family: 7.3,
  };
  const container = table.parentElement;
  let lastWidth;
  function resize() {
    lastWidth = container.clientWidth;
    if (!lastWidth) return;
    const width = lastWidth / parseFloat(getComputedStyle(document.documentElement).fontSize);
    const compact = width < 38;
    const shown = new Set(['Model', 'Popularity']);
    const sorted = table.querySelector('th[aria-sort]')?.dataset.label;
    if (!compact) {
      let spare = width - 15 - widths.Popularity;
      const extra = table.classList.contains('grouped') ? [] : ['Size', 'Active', 'Context', 'Released'];
      for (const name of [sorted, 'Download', 'Mac RAM', 'Est. RAM', ...extra]) {
        if (!name || shown.has(name) || widths[name] > spare) continue;
        spare -= widths[name];
        shown.add(name);
      }
    }
    for (const [index, heading] of headings.entries()) {
      const name = heading.dataset.label;
      const hidden = !shown.has(name);
      const size = compact ? { Popularity: 4.6 }[name] : widths[name];
      if (size) heading.style.width = size + 'rem';
      if (hidden === heading.hidden) continue;
      heading.hidden = hidden;
      for (const row of rows) row.element.cells[index].hidden = hidden;
      for (const row of table.querySelectorAll('.variants')) row.cells[index].hidden = hidden;
    }
    // An oversized colspan creates anonymous columns in a fixed table,
    // leaving only a fraction of the remaining width for the model name.
    detail.colSpan = shown.size;
    for (const heading of table.querySelectorAll('.group-heading th')) heading.colSpan = shown.size;
  }
  new ResizeObserver(() => {
    if (lastWidth !== container.clientWidth) requestAnimationFrame(resize);
  }).observe(container);
  return resize;
}

function localOutline(section, rows, applyFilters, scope) {
  const form = section.querySelector('form');
  const table = section.querySelector('table');
  const body = table.tBodies[0];
  const families = form.elements.creator;
  const [folderIcon, onlyIcon] = section.querySelector('.family-icons').content.children;
  const archive = form.elements.archive;
  const layouts = form.querySelectorAll('.layout button');
  const runnable = form.querySelector('.runnable');
  const abliterated = form.elements.abliterated;
  const expandAll = form.querySelector('.expand-all');
  const showAll = form.querySelector('.show-all');
  const shuffle = form.querySelector('.shuffle');
  const budget = form.querySelector('.budget');
  const empty = section.querySelector('.no-matches');
  const title = section.querySelector('h2');
  form.querySelector('.results').prepend(title);
  form.querySelector('.refresh').addEventListener('click', () => location.reload());
  const currentTitle = title.textContent;
  const storageKey = 'catalog.local.list';
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Optional preferences. */ }
  let layout = saved?.layout === 'families' ? 'families' : 'list';
  const collapsed = new Set(Array.isArray(saved?.collapsed) ? saved.collapsed : []);
  let sort = saved?.sort;
  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ layout, collapsed: [...collapsed], sort }));
    } catch { /* Browsing also works without storage. */ }
  }

  // No script: native details stay in the first cell. With JS, each summary
  // gets a button and just the selected model's metadata is in the table.
  const detail = document.createElement('tr');
  detail.className = 'model-detail';
  detail.id = 'local-model-detail';
  const content = detail.insertCell();
  const resize = fitColumns(table, rows, content);
  // Keep the headings immediately below the toolbar even when its controls wrap.
  new ResizeObserver(([entry]) => {
    section.style.setProperty('--toolbar-height', entry.borderBoxSize[0].blockSize + 'px');
  }).observe(form);
  const byElement = new Map();
  for (const row of rows) {
    const wrapper = row.element.querySelector('details');
    const button = document.createElement('button');
    button.className = 'disclosure';
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    const badges = [...wrapper.querySelectorAll('.model-type, .verified, .verification')];
    button.setAttribute('aria-label', [row.name, ...badges.map(node => node.textContent)].join(', '));
    button.append(...wrapper.querySelector('summary').children);
    const { repository, model, quant, series } = row.element.dataset;
    row.series = series;
    row.variantKey = repository && JSON.stringify([repository, model]);
    row.quant = quant;
    row.label = button.querySelector('.identity').firstChild;
    row.metrics = button.querySelector('.compact-metrics');
    row.defaultMetrics = row.metrics.textContent;
    row.metadata = wrapper.querySelector('.metadata');
    row.button = button;
    wrapper.replaceWith(button);
    byElement.set(row.element, row);
  }

  const expanded = new Set();
  let visible = [];
  let selected;
  function updateShuffle() {
    shuffle.disabled = !visible.length || (visible.length === 1 && visible[0] === selected);
  }
  function select(row, focus = false) {
    if (selected && selected !== row) {
      selected.element.classList.remove('selected');
      selected.button.setAttribute('aria-expanded', 'false');
      selected.button.removeAttribute('aria-controls');
      detail.remove();
    }
    selected = row;
    if (row) {
      row.group?.disclose(true);
      row.element.classList.add('selected');
      row.button.setAttribute('aria-expanded', 'true');
      row.button.setAttribute('aria-controls', detail.id);
      content.replaceChildren(row.metadata);
      row.element.after(detail);
    }
    for (const item of visible) item.button.tabIndex = item === (row ?? visible[0]) ? 0 : -1;
    updateShuffle();
    if (focus && row) {
      row.button.focus({ preventScroll: true });
      // A long detail may not fit. Keep the selected summary below sticky headers.
      detail.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      row.element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }
  function close(row) {
    select(null);
    if (row) {
      visible[0].button.tabIndex = -1;
      row.button.tabIndex = 0;
      row.button.focus();
    }
  }
  body.addEventListener('click', event => {
    const row = byElement.get(event.target.closest('tr'));
    if (!row || event.target.closest('a')) return;
    if (selected === row) close(row);
    else select(row, true);
  });
  body.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const row = byElement.get(event.target.closest('tr'));
    if (event.key === 'Escape' && selected) {
      event.preventDefault();
      close(selected);
      return;
    }
    if (!row) return;
    const index = visible.indexOf(row);
    switch (event.key) {
      case 'ArrowUp': select(visible[Math.max(0, index - 1)], true); break;
      case 'ArrowDown': select(visible[Math.min(visible.length - 1, index + 1)], true); break;
      case 'Home': select(visible[0], true); break;
      case 'End': select(visible.at(-1), true); break;
      case 'ArrowRight': select(row, true); break;
      case 'ArrowLeft': close(row); break;
      default: return;
    }
    event.preventDefault();
  });
  form.elements.query.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && visible.length) {
      event.preventDefault();
      select(visible[0], true);
    }
  });
  shuffle.addEventListener('click', () => {
    if (section.getAttribute('aria-busy') === 'true') return;
    if (scope.limited) {
      // The Worker's full result includes families outside this shortlist.
      const choices = visible.filter(row => row !== selected);
      if (choices.length) select(choices[Math.floor(Math.random() * choices.length)], true);
    } else applyFilters({ shuffle: selected?.n ?? -1 });
  });

  for (const button of layouts) {
    button.addEventListener('click', () => {
      layout = button.value;
      persist();
      applyFilters();
    });
  }
  function focusFamily(key) {
    families.value = key;
    applyFilters();
    families.focus();
  }
  showAll.addEventListener('click', () => focusFamily(''));
  expandAll.addEventListener('click', () => {
    collapsed.clear();
    persist();
    applyFilters();
    families.focus();
  });
  empty.querySelector('button').addEventListener('click', () => form.reset());
  const pressed = button => button.getAttribute('aria-pressed') === 'true';
  for (const button of [archive, runnable]) {
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(!pressed(button)));
      applyFilters();
    });
  }

  function updateFilters(filters, column) {
    const ram = Number(filters.ram);
    form.querySelector('.sort-menu').options[0].disabled = !ram;
    // The native Ollama view mixes managed files with reference listings.
    // Clear filters that only apply to managed downloads when entering it.
    const ollama = filters.source === 'Ollama';
    abliterated.disabled = ollama;
    if (ollama) {
      abliterated.checked = false;
      delete filters.abliterated;
    }
    runnable.disabled = !ram || ollama;
    runnable.title = ollama ? 'Switch to Local to check managed downloads'
      : ram ? 'Meets the memory recommendation and fits the estimated budget at the reference context'
      : 'Choose Mac RAM to estimate which models fit';
    if (runnable.disabled) runnable.setAttribute('aria-pressed', 'false');
    filters.archive = pressed(archive);
    filters.runnable = pressed(runnable);
    title.textContent = filters.archive ? 'Archived Models' : currentTitle;
    archive.title = filters.archive ? 'Show Current Models' : 'Show Archived Models';
    showAll.hidden = !filters.creator;
    for (const button of layouts) button.setAttribute('aria-pressed', String(button.value === layout));
  }

  // The first matching file determines position. Only values common to every
  // matching file belong on the parent, just like LocalModelResults.Variants.
  function variants(files) {
    const first = files[0];
    const key = first.variantKey;
    const tr = document.createElement('tr');
    tr.className = 'variants';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'disclosure';
    button.title = first.element.dataset.repository;
    const name = document.createElement('span');
    name.className = 'identity';
    name.textContent = first.element.dataset.model;
    const count = document.createElement('small');
    count.textContent = `${files.length} variants`;
    button.append(name, count);
    tr.insertCell().append(button);
    const shared = ['Popularity', 'Family', 'Size', 'Active', 'Released', 'Context'];
    for (const cell of [...first.element.cells].slice(1)) {
      const same = shared.includes(cell.dataset.label) &&
        files.every(file => file.element.cells[cell.cellIndex].dataset.value === cell.dataset.value);
      const copy = cell.cloneNode(same);
      copy.classList.remove('shared');
      if (!same) copy.removeAttribute('data-value');
      tr.append(copy);
      for (const file of files) file.element.cells[cell.cellIndex].classList.toggle('shared', same);
    }
    function disclose(open) {
      if (open) expanded.add(key);
      else expanded.delete(key);
      button.setAttribute('aria-expanded', String(open));
      for (const file of files) file.element.hidden = !open;
    }
    const group = { disclose };
    for (const file of files) file.group = group;
    disclose(expanded.has(key));
    tr.addEventListener('click', () => {
      if (files.includes(selected)) select(null);
      disclose(!expanded.has(key));
      button.focus({ preventScroll: true });
    });
    button.addEventListener('keydown', event => {
      if (event.key === 'ArrowRight' && expanded.has(key)) select(first, true);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        if ((event.key === 'ArrowRight') !== expanded.has(key)) button.click();
      } else return;
      event.preventDefault();
    });
    return tr;
  }

  function heading(title, subtitle, family, series = false) {
    const tr = document.createElement('tr');
    tr.className = series ? 'group-heading series' : 'group-heading';
    const th = document.createElement('th');
    th.colSpan = content.colSpan;
    const line = document.createElement('div');
    const text = document.createElement(family ? 'button' : 'strong');
    const count = document.createElement('span');
    count.textContent = subtitle;
    text.textContent = title;
    line.append(text);
    if (!series) line.append(count);
    if (family) {
      text.className = 'disclosure';
      text.setAttribute('aria-expanded', String(!collapsed.has(family)));
      text.addEventListener('click', () => {
        if (collapsed.has(family)) collapsed.delete(family);
        else collapsed.add(family);
        persist();
        applyFilters({ keepScroll: true });
        groupButtons.get(family)?.focus({ preventScroll: true });
      });
      groupButtons.set(family, text);
    }
    if (family && !series) {
      tr.classList.add('family');
      const only = document.createElement('button');
      only.className = 'only';
      text.prepend(folderIcon.cloneNode(true));
      only.append(onlyIcon.cloneNode(true));
      only.title = `Show Only ${title}`;
      only.setAttribute('aria-label', only.title);
      only.addEventListener('click', () => focusFamily(family));
      line.append(only);
    }
    th.append(line);
    tr.append(th);
    return tr;
  }

  const groupButtons = new Map();
  function show(results, filters, column, keepScroll, result) {
    budget.hidden = !filters.ram;
    budget.textContent = filters.ram ? `Up to ${result.metal} GiB for Metal models` : '';
    const label = column === forMac ? 'Mac RAM' : column;
    const additional = ['Family', 'Size', 'Active', 'Context', 'Released', 'Mac RAM'].includes(label);
    for (const row of results) {
      const value = label === 'Version' ? row.version
        : additional ? row.element.querySelector(`[data-label="${label}"]`).textContent : null;
      row.metrics.textContent = [value && `${label} ${value}`, row.defaultMetrics].filter(Boolean).join(' · ');
    }
    if (!keepScroll && !form.hidden && !section.hidden) {
      const top = section.getBoundingClientRect().top;
      if (top < 0) window.scrollBy({ top, behavior: 'instant' });
    }
    const grouped = !result.initial && layout === 'families' && !filters.creator;
    expandAll.hidden = !grouped || !collapsed.size;
    empty.hidden = results.length > 0;
    table.classList.toggle('grouped', grouped);
    resize();
    groupButtons.clear();
    const fragment = document.createDocumentFragment();
    visible = [];
    function append(items) {
      // Keep a flat comparison when sorting by file-specific measurements.
      const combine = ['Score', 'Model', 'Family', 'Version', 'Popularity', 'Size', 'Active'].includes(column);
      const listings = Map.groupBy(items, row => combine && row.variantKey || row);
      for (const files of listings.values()) {
        const multi = files.length > 1;
        if (multi) fragment.append(variants(files));
        for (const row of files) {
          if (!multi) {
            row.group = null;
            row.element.hidden = false;
            for (const cell of row.element.querySelectorAll('.shared')) cell.classList.remove('shared');
          }
          row.element.classList.toggle('variant', multi);
          row.label.textContent = multi ? row.quant : row.name;
          visible.push(row);
          fragment.append(row.element);
        }
      }
    }
    if (result.picks && layout === 'list' && !filters.query.trim() && !filters.creator && !filters.archive) {
      fragment.append(heading(`Picks for ${filters.ram} GB`, 'Passed all 3 chat checks'));
      append(results.slice(0, result.picks));
      results = results.slice(result.picks);
      if (results.length) fragment.append(heading('More models', results.length));
    }
    if (grouped) {
      for (let i = 0; i < results.length;) {
        const { family, creator, familySize } = results[i];
        fragment.append(heading(creator, familySize, family));
        if (!collapsed.has(family)) {
          const members = results.slice(i, i + familySize);
          for (const [series, items] of Map.groupBy(members, row => row.series)) {
            const key = family + '/' + series;
            fragment.append(heading(series, null, key, true));
            if (!collapsed.has(key)) append(items);
          }
        }
        i += familySize;
      }
    } else append(results);
    body.replaceChildren(fragment);
    select(visible.includes(selected) ? selected : null);
  }

  return {
    show, updateFilters, sort,
    grouped: () => layout === 'families' && !families.value,
    collapsed: () => [...collapsed],
    pick: row => { if (visible.includes(row)) select(row, true); },
    saveSort(name, order) {
      sort = { name, order };
      resize();
      persist();
    },
    reset() {
      for (const button of [archive, runnable]) button.setAttribute('aria-pressed', 'false');
    },
  };
}
