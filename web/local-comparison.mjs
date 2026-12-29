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
