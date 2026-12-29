import v1 from '../native-v1.json' with { type: 'json' };

// Apply the first updating clients' constraints only to their v1 feeds.
// Older clients only read the single-file list.
export function nativeFeeds(catalog, chat, formats = v1) {
  const included = pin => !formats.excluded_model_ids.includes(pin.id);
  const eligible = catalog.local_chat.models.filter(pin => included(pin)
    && formats.architectures.includes(pin.architecture));
  const supported = pin => formats.quantizations.includes(pin.quantization?.replace(/^UD-/, ''));
  const models = eligible.filter(pin => !pin.shards && supported(pin));
  const split_models = eligible.filter(pin => pin.shards?.length === 2
    && (supported(pin) || formats.split_quantizations.includes(pin.quantization)));
  const ids = new Set(models.map(pin => pin.id));
  const splitIDs = new Set(split_models.map(pin => pin.id));
  const decisions = catalog.local_decision.models.filter(pin => included(pin)
    && ['ollaya', 'bosun', 'pplx'].includes(pin.engine ?? 'ollaya'));
  const fritz = { ...catalog, native_schema: 1, native_feed: 'fritz',
    local_chat: { ...catalog.local_chat, models, split_models },
    local_decision: { ...catalog.local_decision, models: decisions } };
  const hancho = { native_schema: 1, native_feed: 'hancho', catalog_version: catalog.catalog_version,
    models: chat.filter(pin => ids.has(pin.id)), split_models: chat.filter(pin => splitIDs.has(pin.id)) };
  return { fritz, hancho };
}
