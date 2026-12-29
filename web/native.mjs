import formats from '../native-v1.json' with { type: 'json' };

// Keep the v1 projection compatible with the engine shipped in the first
// updating clients. A future feed can target a different runtime independently.
export function nativeFeeds(catalog, chat) {
  const supported = pin => (pin.minimum_native_runtime ?? 1) <= 1;
  const models = catalog.local_chat.models.filter(pin => supported(pin) && !pin.shards
    && formats.architectures.includes(pin.architecture)
    && formats.quantizations.includes(pin.quantization?.replace(/^UD-/, '')));
  const ids = new Set(models.map(pin => pin.id));
  // Older v1 clients only read models. Never offer them a partial GGUF.
  const split_models = catalog.local_chat.models.filter(pin => pin.shards && pin.minimum_native_runtime === 2
    && formats.architectures.includes(pin.architecture));
  const splitIDs = new Set(split_models.map(pin => pin.id));
  const decisions = catalog.local_decision.models.filter(pin => supported(pin)
    && ['ollaya', 'bosun', 'pplx'].includes(pin.engine ?? 'ollaya'));
  const fritz = { ...catalog, native_schema: 1, native_feed: 'fritz',
    local_chat: { ...catalog.local_chat, models, split_models },
    local_decision: { ...catalog.local_decision, models: decisions } };
  const hancho = { native_schema: 1, native_feed: 'hancho', catalog_version: catalog.catalog_version,
    models: chat.filter(pin => ids.has(pin.id)), split_models: chat.filter(pin => splitIDs.has(pin.id)) };
  return { fritz, hancho };
}
