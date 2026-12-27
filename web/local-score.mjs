// Keep the catalog's numeric sort key in sync with LocalModelComparison.Score.
// The legacy benchmark_score and the repository's popularity never affect it.
export function localScore(model) {
  const specs = model.model_specs ?? {};
  const data = specs.kingy;
  const scores = data?.measurements?.map(run => run.score);
  const exact = data?.file_sha256 != null;
  const useKingy = data?.edition?.startsWith('v2-js0.3-') && scores?.length
    && scores.every(score => Number.isFinite(score) && score >= 0 && score <= 100)
    && (!exact || (/^[0-9a-f]{64}$/i.test(data.file_sha256) && data.file_sha256 === model.sha256));
  let baseline, basis;
  if (useKingy) {
    scores.sort((a, b) => a - b);
    const mid = Math.floor(scores.length / 2);
    baseline = (scores[mid] + scores[Math.floor((scores.length - 1) / 2)]) / 2;
    if (exact) return { value: Math.round(baseline * 10) / 10, estimate: false, basis: 'Kingy AI on this file' };
    basis = 'Kingy AI on other builds of this model';
  } else if (Number.isFinite(specs.base_eci?.score)) {
    baseline = Math.min(100, Math.max(0, specs.base_eci.score - 60));
    basis = 'Upstream Epoch AI ECI';
  } else {
    const size = specs.parameters_b ?? parameterCount(model.name) ?? parameterCount(model.file);
    baseline = size > 0 ? Math.min(70, Math.max(25, 50 + 5 * Math.log2(size / 4))) : 50;
    basis = size > 0 ? 'Parameter count' : 'Neutral starting value with unknown size';
  }
  const trial = model.local_evaluation;
  if (trial?.suite === '2026-12-14' && Array.isArray(trial.passed)) {
    const passed = ['handoff', 'revision', 'departure'].filter(task => trial.passed.includes(task)).length;
    baseline = 0.7 * baseline + 10 * passed;
    basis += ' · ' + passed + '/3 chat checks on this file';
  }
  const scale = useKingy ? 10 : 1;
  return { value: Math.round(baseline * scale) / scale, estimate: true, basis };
}

function parameterCount(name) {
  const match = name?.toUpperCase().match(/(?:^|[\s._(-])([0-9]+(?:\.[0-9]+)?)([BMT])(?=$|[^A-Z0-9])/);
  return match && Number(match[1]) * ({ B: 1, M: 0.001, T: 1000 })[match[2]];
}
