// No user input is SQL. Only identifiers from these maps and the two fixed
// directions below enter the statement. Search is a literal substring.
const common = { Model: 'model', Released: 'released', Context: 'context' };
export const headings = {
  local: { ...common, Score: 'score', Popularity: 'popularity', Family: 'family', Version: 'version',
    Size: 'size', Active: 'active', Quant: 'quant', Variant: 'grade', 'Mac RAM': 'recommended',
    'Est. RAM': 'memory', Download: 'bytes', 'For This Mac': 'fit' },
  remote: { ...common, Provider: 'provider', Input: 'input', Output: 'output', 'Cache read': 'cache_read',
    Capabilities: 'tag_label' },
};

export class InvalidQuery extends Error {}

const fields = new Set(['snapshot', 'area', 'column', 'direction', 'query', 'creator', 'provider', 'type', 'source',
  'ram', 'memory', 'required', 'grouped', 'archive', 'runnable', 'abliterated', 'cpu', 'shuffle', 'collapsed']);
const isText = value => typeof value === 'string' && !value.includes('\0');

export function parameters(site, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !fields.has(key))) throw new InvalidQuery();
  const { area, column, direction, query = '', creator = '', provider = '', type = '', source = '',
    ram = 0, memory = null, required = [], grouped = false, archive = false, runnable = false,
    abliterated = false, cpu = false, shuffle = null, collapsed = [] } = input;
  if (![query, creator, provider, type, source, column, area].every(v => isText(v) && v.length <= 512)
      || !['local', 'remote'].includes(area) || (site === 'hancho' && area !== 'local')
      || ![1, -1].includes(direction)
      || !['', 'Local', 'Ollama'].includes(source)
      || ![grouped, archive, runnable, abliterated, cpu].every(v => typeof v === 'boolean')
      || !Number.isSafeInteger(ram) || ram < 0 || ram > 1048576
      || !(memory === null || (Number.isFinite(memory) && memory >= 0))
      || ((runnable || column === 'For This Mac') && !ram)
      || !Array.isArray(required) || required.length > 64 || !Array.isArray(collapsed) || collapsed.length > 512
      || ![...required, ...collapsed].every(v => isText(v) && v.length <= 128)
      || !(shuffle === null || Number.isSafeInteger(shuffle))) throw new InvalidQuery();
  const picks = column === 'For This Mac';
  return { column, direction, values: {
    $area: area, $hancho: Number(site === 'hancho'), $q: query.trim().toLowerCase(),
    $creator: creator, $provider: provider, $type: type, $source: source,
    $ram: ram, $memory: memory, $required: JSON.stringify(required),
    $grouped: Number(grouped && !creator), $archive: Number(archive),
    $runnable: Number(runnable), $abliterated: Number(abliterated), $cpu: Number(cpu),
    $picks: Number(picks), $shuffle: shuffle, $collapsed: JSON.stringify(collapsed),
  } };
}

// Retain the native recommendation policy. Filter first, then promote at
// most one fully tested, runnable model from each of three distinct families.
export const querySQL = `
    WITH limits AS (
      SELECT max(0,min($ram*0.75, $ram-4)) AS metal_budget, max(0,min($ram*0.75, $ram-2)) AS cpu_budget
    ), budgets AS (
      SELECT *, CASE WHEN metal THEN (SELECT metal_budget FROM limits)
                     ELSE (SELECT cpu_budget FROM limits) END AS budget
      FROM cards
      WHERE area=$area AND (NOT $hancho OR hancho) AND archived=$archive
        AND (NOT length($q) OR instr(search,$q))
        AND (NOT length($creator) OR $creator=CASE WHEN area='local' THEN family ELSE creator END)
        AND (NOT length($provider) OR provider=$provider)
        AND (NOT length($type) OR type=$type)
        AND ($source!='Local' OR kind!='library') AND ($source!='Ollama' OR ollama)
        AND ($memory IS NULL OR memory<=$memory)
        AND (NOT $cpu OR NOT metal) AND (NOT $abliterated OR abliterated)
        AND NOT EXISTS (SELECT 1 FROM json_each($required) want
                        WHERE want.value NOT IN (SELECT value FROM json_each(cards.tags)))
    ), fits AS (
      SELECT *, CASE WHEN recommended IS NULL OR $ram<recommended THEN 0
                     WHEN resident>=budget THEN 1 WHEN memory>=budget THEN 2 ELSE 3 END AS state
      FROM budgets
    ), ranked AS (
      SELECT n, family, series, state, state=3 AS fits, checks, verified,
             row_number() OVER (ORDER BY /* order */, model, n) AS position
      FROM (SELECT *, state=3 AS fit FROM fits) WHERE NOT $runnable OR fit
    ), picks AS (
      SELECT min(position) AS position FROM ranked
      WHERE $picks AND fits AND checks=3 AND verified IS NOT 0 AND NOT $archive
      GROUP BY family ORDER BY position LIMIT 3
    ), promoted AS (
      SELECT *, position IN (SELECT position FROM picks) AS pick FROM ranked
    ), grouped AS (
      SELECT *, min(CASE WHEN pick THEN position-(SELECT count(*) FROM ranked) ELSE position END)
                    OVER (PARTITION BY family) AS first,
             count(*) OVER (PARTITION BY family) AS family_size
      FROM promoted
    ), ordered AS (
      SELECT n, state, pick, CASE WHEN $grouped THEN family_size END AS family_size
      FROM grouped
      WHERE $shuffle IS NULL OR (n!=$shuffle AND
            (NOT $grouped OR NOT EXISTS (SELECT 1 FROM json_each($collapsed)
             WHERE value IN (family, family || '/' || series))))
      ORDER BY CASE WHEN $shuffle IS NOT NULL THEN random() END,
               CASE WHEN $grouped THEN first END, pick DESC, position
      LIMIT CASE WHEN $shuffle IS NULL THEN -1 ELSE 1 END
    )
    SELECT count(*) AS total, coalesce(sum(pick),0) AS picks,
           (SELECT metal_budget FROM limits) AS metal, (SELECT cpu_budget FROM limits) AS cpu,
           json_group_array(json_array(n,state,family_size)) AS rows
    FROM ordered`;

export function queryCards(db, { column, direction, values }, sql = querySQL, columns = headings) {
  const allowed = columns[values.$area];
  if (!Object.hasOwn(allowed, column)) throw new InvalidQuery();
  const order = values.$picks
    ? 'fit DESC, coalesce(checks*2,3) DESC, released DESC NULLS LAST'
    : allowed[column] + (direction === 1 ? ' ASC' : ' DESC') + ' NULLS LAST';
  const [result] = db.all(sql.replace('/* order */', order), values);
  return { ...result, rows: JSON.parse(result.rows) };
}
