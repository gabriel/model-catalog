// Match FritzChatCore.LocalModelComparison. Names can supply missing labels,
// but never the benchmark or popularity of a different file.
const positive = value => Number.isFinite(value) && value > 0 ? value : undefined;
const billions = (value, unit) => positive(Number(value) * ({ M: 0.001, B: 1, T: 1000 })[unit]);

export function localSpecs(model) {
  const specs = model.model_specs ?? {};
  const labels = [model.name, model.file].filter(Boolean).map(label => label.toUpperCase());
  const match = pattern => labels.map(label => label.match(pattern)).find(Boolean);
  const parameters = match(/(?:^|[\s._(-])(\d+(?:\.\d+)?)([BMT])(?:[-_ ]+A(\d+(?:\.\d+)?)([BMT]))?(?=$|[^A-Z0-9])/);
  const total = parameters && billions(parameters[1], parameters[2]);
  const active = parameters && billions(parameters[3], parameters[4]);
  const size = positive(specs.parameters_b) ?? total;
  const quant = model.quantization || match(/(?:^|[^A-Z0-9])((?:UD-)?(?:(?:I|T|PT)?Q_?\d{1,2}(?:_K)?(?:_[0-9A-Z]{1,3})?|BF16|F16|F32|F8_E4M3|MXFP4_MOE|NVFP4))(?=$|[^A-Z0-9])/)?.[1];
  const full = quant?.toUpperCase().replace('Q_', 'Q');
  const variant = full?.match(/_(XXS|XS|S|M|L|XL|XXL)$/)?.[1];
  return {
    version: specs.version ?? labels.map(versionFromName).find(Boolean),
    size,
    active: positive(specs.active_parameters_b) ?? (total === size && active <= total ? active : undefined),
    full, quant: variant ? full.slice(0, -variant.length - 1) : full, variant,
  };
}

function versionFromName(label) {
  const pattern = /(?:^|[\s._(\/-])([A-Z]{2,})[ _-]*V?(\d{1,3}(?:\.\d+)*)([BMT])?(?=$|[\s_)-]|\.GGUF)/g;
  for (const [, stem, version, unit] of label.matchAll(pattern)) {
    if (!['IQ', 'TQ', 'PTQ', 'BF', 'FP', 'F'].includes(stem)) return unit ? undefined : version;
  }
}

export function chatChecks(model) {
  const trial = model.local_evaluation;
  if (model.category === 'decision' || trial?.suite !== '2026-12-14' || !Array.isArray(trial.passed)) return;
  return ['handoff', 'revision', 'departure'].filter(task => trial.passed.includes(task)).length;
}

// The legacy benchmark_score and the repository's popularity never affect it.
export function localScore(model, size = localSpecs(model).size) {
  const specs = model.model_specs ?? {};
  const data = specs.kingy;
  const scores = data?.measurements?.map(run => run.score);
  const exact = data?.file_sha256 != null;
  const useKingy = data?.edition?.startsWith('v2-js0.3-') && scores?.length
    && scores.every(score => Number.isFinite(score) && score >= 0 && score <= 100)
    && (!exact || (/^[0-9a-f]{64}$/i.test(data.file_sha256) && data.file_sha256 === model.sha256));
  const index = specs.artificial_analysis;
  if (Number.isFinite(index?.score) && index.score >= 0 && index.score <= 100) {
    return { value: index.score, estimate: true, index, benchmark: useKingy ? data : undefined,
      basis: `Artificial Analysis Intelligence Index for ${index.model} before quantization (${index.as_of})` };
  }
  let baseline, basis;
  if (useKingy) {
    scores.sort((a, b) => a - b);
    const mid = Math.floor(scores.length / 2);
    baseline = (scores[mid] + scores[Math.floor((scores.length - 1) / 2)]) / 2;
    if (exact) return { value: Math.round(baseline * 10) / 10, estimate: false, basis: 'Kingy AI on this file', benchmark: data };
    basis = `Kingy AI median ${Math.round(baseline * 10) / 10} for other builds of this model`;
  } else if (Number.isFinite(specs.base_eci?.score)) {
    baseline = Math.min(100, Math.max(0, specs.base_eci.score - 60));
    basis = `Epoch AI ECI ${specs.base_eci.score} for ${specs.base_eci.model} before quantization (${specs.base_eci.as_of})`;
  } else {
    baseline = size > 0 ? Math.min(70, Math.max(25, 50 + 5 * Math.log2(size / 4))) : 50;
    basis = size > 0 ? 'Parameter count' : 'Neutral starting value with unknown size';
  }
  const passed = chatChecks(model);
  if (passed != null) {
    baseline = 0.7 * baseline + 10 * passed;
    basis += ' · ' + passed + '/3 chat checks on this file';
  }
  const scale = useKingy ? 10 : 1;
  return { value: Math.round(baseline * scale) / scale, estimate: true, basis, benchmark: useKingy ? data : undefined };
}
