# Provider discovery

Daily update for catalog 63 · 2027-01-01 UTC

[OpenRouter directory](https://openrouter.ai/api/v1/providers) · [How matching works](catalog.md#provider-discovery) · [Direct API and pricing review](provider-review.md)

- OpenRouter directory · 137 listed · 99 matched · 2 excluded
- Distinct providers · 98 in the catalog · 36 for review
- Directory changes · 0 first seen · 0 returned · 0 removed · 0 renamed or rematched
- Review changes · 0 new unmatched entries · 0 newly matched
- Remote models · Added 5 · Unlisted 0 · Relisted 0 · Price changes 10 · Limit changes 59
- Direct providers · 26 of 27 refreshed · 496 models priced
- Needs review · kt (HTTP 403, kept 7)

A directory listing gives no evidence of direct API access, prices or verified app support. First seen is the UTC date the catalog first observed a slug, regardless of launch date.

**Excluded** · fake-provider (test entry), stealth (anonymous routing label)

## Remote model changes

Prices and limits come from the existing model sources. Changes are counted per provider and model.

**Added** · assemblyai / assemblyai-gemma-4-31b, assemblyai / claude-sonnet-5-6, assemblyai / deepseek-v4.1-flash-1214, assemblyai / gemini-helium, assemblyai / gpt-6.3-astra

**Price changes** · assemblyai / claude-haiku-5-5, assemblyai / claude-sonnet-5, assemblyai / gemini-2.5-pro, assemblyai / glm-5.3, assemblyai / gpt-5.5, assemblyai / gpt-5.6-luna, assemblyai / gpt-5.6-sol, assemblyai / gpt-5.6-terra, assemblyai / gpt-6-luna, assemblyai / gpt-6-sol

**Limit changes** · assemblyai / beam-1.0, assemblyai / claude-haiku-4-5-20251001, assemblyai / claude-haiku-5-5, assemblyai / claude-opus-4-6, assemblyai / claude-opus-4-7, assemblyai / claude-opus-4-8, assemblyai / claude-opus-5, assemblyai / claude-opus-5-5, assemblyai / claude-sonnet-4-5-20250929, assemblyai / claude-sonnet-4-6, assemblyai / claude-sonnet-5, assemblyai / claude-sonnet-5-5, and 47 more

## Direct provider refresh

Priced models have a current public rate. Retained models keep their previous rate. Only complete inventories can mark missing IDs unlisted. [Refresh policy](catalog.md#direct-provider-updates)

| Provider | Source | Priced | Retained | Result | Changes |
| --- | --- | ---: | ---: | --- | --- |
| [ai21](https://docs.ai21.com/docs/jamba-foundation-models) | Rate card | 2 | 0 | Selected listings | — |
| [aion-labs](https://api.aionlabs.ai/docs/models/) | API | 6 | 0 | Complete inventory | — |
| [akashml](https://akashml.com/docs/platform/models) | Rate card | 9 | 0 | Selected listings | — |
| [alchemy](https://inference.alchemy.com/) | Rate card | 3 | 0 | Selected listings | — |
| [assemblyai](https://www.assemblyai.com/docs/llm-gateway/available-models) | API | 64 | 0 | Complete inventory | 5 added, 10 price changes, 59 limit changes |
| [atlas-cloud](https://www.atlascloud.ai/models/llm) | Catalog | 64 | 0 | Selected listings | — |
| [avian](https://api.avian.io/v1/models) | API | 19 | 0 | Complete inventory | — |
| [baidu](https://intl.cloud.baidu.com/en/doc/qianfan/s/7m95lyy43-intl-en) | Rate card | 13 | 0 | Selected listings | — |
| [celeris](https://docs.celeris.ai/models) | Rate card | 3 | 0 | Selected listings | — |
| [claude-on-aws](https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws) | Rate card | 15 | 0 | Selected listings | — |
| [darkbloom](https://docs.darkbloom.dev/billing/pricing) | API | 19 | 0 | Selected listings | — |
| [decart](https://docs.cogito.decart.ai/getting-started/models) | Rate card | 2 | 0 | Selected listings | — |
| [featherless](https://featherless.ai/docs/api-reference-models) | API | 46 | 0 | Selected listings | — |
| [hyperbolic](https://www.hyperbolic.ai/docs/inference/overview.md) | Rate card | 10 | 0 | Selected listings | — |
| [inworld](https://docs.inworld.ai/api-reference/modelsAPI/modelservice/list-models.md) | Catalog | 115 | 0 | Selected listings | — |
| [kt](https://tokenfactory.kt.com/docs) | Rate card | 0 | 7 | HTTP 403 | — |
| [nextbit](https://api.nextbit256.com/v1/models) | API | 14 | 0 | Complete inventory | — |
| [parasail](https://www.parasail.io/models) | Rate card | 32 | 0 | Selected listings | — |
| [particle-ai](https://docs.particle.ai/models) | API | 8 | 0 | Selected listings | — |
| [pearl-research](https://platform.pearlresearch.ai/docs) | Catalog | 9 | 0 | Selected listings | — |
| [perceptron](https://www.perceptron.inc/developers) | Rate card | 1 | 0 | Selected listings | — |
| [quiver](https://docs.quiver.ai/developers/models/arrow-2-5) | Rate card | 2 | 0 | Selected listings | — |
| [reka](https://docs.reka.ai/pricing) | Catalog | 13 | 0 | Selected listings | — |
| [relace](https://relace.ai/models) | Rate card | 3 | 0 | Selected listings | — |
| [sail-research](https://docs.sailresearch.com/quickstart) | Rate card | 11 | 0 | Selected listings | — |
| [scaledown](https://docs.scaledown.ai/quickstart) | Rate card | 4 | 0 | Selected listings | — |
| [voyageai](https://docs.voyageai.com/docs/embeddings) | Rate card | 9 | 0 | Selected listings | — |

## Unmatched providers

Check the [review notes](provider-review.md) for earlier findings. Confirm the provider’s API model IDs and prices before adding a listing. Ambiguous names need an identity check first.

| Provider | OpenRouter | First seen | Status |
| --- | --- | --- | --- |
| Ant Digital | [antdigital](https://openrouter.ai/provider/antdigital) | 2026-12-31 | Candidate |
| Anyscale | [anyscale](https://openrouter.ai/provider/anyscale) | 2026-12-31 | Candidate |
| Black Forest Labs | [black-forest-labs](https://openrouter.ai/provider/black-forest-labs) | 2026-12-31 | Candidate |
| Cirrascale | [cirrascale](https://openrouter.ai/provider/cirrascale) | 2026-12-31 | Candidate |
| Clarifai | [clarifai](https://openrouter.ai/provider/clarifai) | 2026-12-31 | Candidate |
| Cosine | [cosine](https://openrouter.ai/provider/cosine) | 2026-12-31 | Candidate |
| Crucible | [crucible](https://openrouter.ai/provider/crucible) | 2026-12-31 | Candidate |
| Deepgram | [deepgram](https://openrouter.ai/provider/deepgram) | 2026-12-31 | Candidate |
| DekaLLM | [dekallm](https://openrouter.ai/provider/dekallm) | 2026-12-31 | Candidate |
| ElevenLabs | [elevenlabs](https://openrouter.ai/provider/elevenlabs) | 2026-12-31 | Candidate |
| Fish Audio | [fish-audio](https://openrouter.ai/provider/fish-audio) | 2026-12-31 | Candidate |
| HeyGen | [heygen](https://openrouter.ai/provider/heygen) | 2026-12-31 | Candidate |
| Inferact vLLM | [inferact-vllm](https://openrouter.ai/provider/inferact-vllm) | 2026-12-31 | Candidate |
| Infermatic | [infermatic](https://openrouter.ai/provider/infermatic) | 2026-12-31 | Candidate |
| Inflection | [inflection](https://openrouter.ai/provider/inflection) | 2026-12-31 | Candidate |
| Ionstream | [ionstream](https://openrouter.ai/provider/ionstream) | 2026-12-31 | Candidate |
| Juice | [juice](https://openrouter.ai/provider/juice) | 2026-12-31 | Candidate |
| Krea | [krea](https://openrouter.ai/provider/krea) | 2026-12-31 | Candidate |
| LangChain | [langchain](https://openrouter.ai/provider/langchain) | 2026-12-31 | Candidate |
| Makora | [makora](https://openrouter.ai/provider/makora) | 2026-12-31 | Candidate |
| Mancer 2 | [mancer](https://openrouter.ai/provider/mancer) | 2026-12-31 | Candidate |
| Mara | [mara](https://openrouter.ai/provider/mara) | 2026-12-31 | Candidate |
| Nex AGI | [nex-agi](https://openrouter.ai/provider/nex-agi) | 2026-12-31 | Candidate |
| Nscale | [nscale](https://openrouter.ai/provider/nscale) | 2026-12-31 | Candidate |
| OpenInference | [open-inference](https://openrouter.ai/provider/open-inference) | 2026-12-31 | Candidate |
| Ornn | [ornn](https://openrouter.ai/provider/ornn) | 2026-12-31 | Candidate |
| Parallel | [parallel](https://openrouter.ai/provider/parallel) | 2026-12-31 | Candidate |
| ParetoAlpha | [pareto-alpha](https://openrouter.ai/provider/pareto-alpha) | 2026-12-31 | Candidate |
| Recraft | [recraft](https://openrouter.ai/provider/recraft) | 2026-12-31 | Candidate |
| Recursive | [recursive](https://openrouter.ai/provider/recursive) | 2026-12-31 | Candidate |
| Runway | [runway](https://openrouter.ai/provider/runway) | 2026-12-31 | Candidate |
| Sourceful | [sourceful](https://openrouter.ai/provider/sourceful) | 2026-12-31 | Candidate |
| Speechify | [speechify](https://openrouter.ai/provider/speechify) | 2026-12-31 | Candidate |
| StreamLake | [streamlake](https://openrouter.ai/provider/streamlake) | 2026-12-31 | Candidate |
| Switchpoint | [switchpoint](https://openrouter.ai/provider/switchpoint) | 2026-12-31 | Candidate |
| Tencent | [tencent](https://openrouter.ai/provider/tencent) | 2026-12-31 | Ambiguous |

## Existing catalog providers

Each catalog ID appears once, including providers listed under multiple OpenRouter slugs.

| Catalog ID | OpenRouter | Match |
| --- | --- | --- |
| ai21 | [ai21](https://openrouter.ai/provider/ai21) | Exact ID |
| aion-labs | [aion-labs](https://openrouter.ai/provider/aion-labs) | Exact ID |
| akashml | [akashml](https://openrouter.ai/provider/akashml) | Exact ID |
| alchemy | [alchemy](https://openrouter.ai/provider/alchemy) | Exact ID |
| alibaba | [alibaba](https://openrouter.ai/provider/alibaba) | Exact ID |
| amazon-bedrock | [amazon-bedrock](https://openrouter.ai/provider/amazon-bedrock) | Exact ID |
| ambient | [ambient](https://openrouter.ai/provider/ambient) | Exact ID |
| anthropic | [anthropic](https://openrouter.ai/provider/anthropic) | Exact ID |
| arcee | [arcee-ai](https://openrouter.ai/provider/arcee-ai) | Reviewed alias |
| assemblyai | [assemblyai](https://openrouter.ai/provider/assemblyai) | Exact ID |
| atlas-cloud | [atlas-cloud](https://openrouter.ai/provider/atlas-cloud) | Exact ID |
| avian | [avian](https://openrouter.ai/provider/avian) | Exact ID |
| azure | [azure](https://openrouter.ai/provider/azure) | Exact ID |
| baidu | [baidu](https://openrouter.ai/provider/baidu) | Exact ID |
| baseten | [baseten](https://openrouter.ai/provider/baseten) | Exact ID |
| byteplus | [seed](https://openrouter.ai/provider/seed) | Reviewed alias |
| celeris | [celeris](https://openrouter.ai/provider/celeris) | Exact ID |
| cerebras | [cerebras](https://openrouter.ai/provider/cerebras) | Exact ID |
| chutes | [chutes](https://openrouter.ai/provider/chutes) | Exact ID |
| claude-on-aws | [claude-on-aws](https://openrouter.ai/provider/claude-on-aws) | Exact ID |
| cloudflare-workers-ai | [cloudflare](https://openrouter.ai/provider/cloudflare) | Reviewed alias |
| cohere | [cohere](https://openrouter.ai/provider/cohere) | Exact ID |
| confidential-ai | [confidential-ai](https://openrouter.ai/provider/confidential-ai) | Exact ID |
| crusoe | [crusoe](https://openrouter.ai/provider/crusoe) | Exact ID |
| darkbloom | [darkbloom](https://openrouter.ai/provider/darkbloom) | Exact ID |
| databricks | [databricks](https://openrouter.ai/provider/databricks) | Exact ID |
| decart | [decart](https://openrouter.ai/provider/decart) | Exact ID |
| deepinfra | [deepinfra](https://openrouter.ai/provider/deepinfra) | Exact ID |
| deepseek | [deepseek](https://openrouter.ai/provider/deepseek) | Exact ID |
| digitalocean | [digitalocean](https://openrouter.ai/provider/digitalocean) | Exact ID |
| doubleword | [doubleword](https://openrouter.ai/provider/doubleword) | Exact ID |
| featherless | [featherless](https://openrouter.ai/provider/featherless) | Exact ID |
| fireworks-ai | [fireworks](https://openrouter.ai/provider/fireworks) | Reviewed alias |
| friendli | [friendli](https://openrouter.ai/provider/friendli) | Exact ID |
| gemini | [google-ai-studio](https://openrouter.ai/provider/google-ai-studio) | Reviewed alias |
| gmicloud | [gmicloud](https://openrouter.ai/provider/gmicloud) | Exact ID |
| google-vertex | [google-vertex](https://openrouter.ai/provider/google-vertex) | Exact ID |
| groq | [groq](https://openrouter.ai/provider/groq) | Exact ID |
| hyperbolic | [hyperbolic](https://openrouter.ai/provider/hyperbolic) | Exact ID |
| inception | [inception](https://openrouter.ai/provider/inception) | Exact ID |
| inceptron | [inceptron](https://openrouter.ai/provider/inceptron) | Exact ID |
| inference | [inference-net](https://openrouter.ai/provider/inference-net) | Reviewed alias |
| inworld | [inworld](https://openrouter.ai/provider/inworld) | Exact ID |
| io-net | [io-net](https://openrouter.ai/provider/io-net) | Exact ID |
| jev | [typesafe](https://openrouter.ai/provider/typesafe) | Normalized ID or name |
| kt | [kt](https://openrouter.ai/provider/kt) | Exact ID |
| liquid | [liquid](https://openrouter.ai/provider/liquid) | Exact ID |
| meta | [meta](https://openrouter.ai/provider/meta) | Exact ID |
| minimax | [minimax](https://openrouter.ai/provider/minimax) | Exact ID |
| mistral | [mistral](https://openrouter.ai/provider/mistral) | Exact ID |
| modal | [modal](https://openrouter.ai/provider/modal) | Exact ID |
| modular | [modelrun](https://openrouter.ai/provider/modelrun), [modular](https://openrouter.ai/provider/modular) | Exact ID, Reviewed alias |
| moonshotai | [moonshotai](https://openrouter.ai/provider/moonshotai) | Exact ID |
| morph | [morph](https://openrouter.ai/provider/morph) | Exact ID |
| nearai | [near-ai](https://openrouter.ai/provider/near-ai) | Normalized ID or name |
| nebius | [nebius](https://openrouter.ai/provider/nebius) | Exact ID |
| nextbit | [nextbit](https://openrouter.ai/provider/nextbit) | Exact ID |
| nova | [amazon-nova](https://openrouter.ai/provider/amazon-nova) | Reviewed alias |
| novita-ai | [novita](https://openrouter.ai/provider/novita) | Reviewed alias |
| nvidia | [nvidia](https://openrouter.ai/provider/nvidia) | Exact ID |
| ollama-cloud | [ollama](https://openrouter.ai/provider/ollama) | Reviewed alias |
| openai | [openai](https://openrouter.ai/provider/openai) | Exact ID |
| parasail | [parasail](https://openrouter.ai/provider/parasail) | Exact ID |
| pareto | [pareto-inference](https://openrouter.ai/provider/pareto-inference) | Normalized ID or name |
| particle-ai | [particle-ai](https://openrouter.ai/provider/particle-ai) | Exact ID |
| pearl-research | [pearl-research](https://openrouter.ai/provider/pearl-research) | Exact ID |
| perceptron | [perceptron](https://openrouter.ai/provider/perceptron) | Exact ID |
| perplexity | [perplexity](https://openrouter.ai/provider/perplexity) | Exact ID |
| phala | [phala](https://openrouter.ai/provider/phala) | Exact ID |
| poolside | [poolside](https://openrouter.ai/provider/poolside) | Exact ID |
| primalabs | [primalabs](https://openrouter.ai/provider/primalabs) | Exact ID |
| prime | [primeintellect](https://openrouter.ai/provider/primeintellect) | Reviewed alias |
| quiver | [quiver](https://openrouter.ai/provider/quiver) | Exact ID |
| reflection | [reflection](https://openrouter.ai/provider/reflection) | Exact ID |
| reka | [reka](https://openrouter.ai/provider/reka) | Exact ID |
| relace | [relace](https://openrouter.ai/provider/relace) | Exact ID |
| respan | [respan](https://openrouter.ai/provider/respan) | Exact ID |
| river | [river](https://openrouter.ai/provider/river) | Exact ID |
| sail-research | [sail-research](https://openrouter.ai/provider/sail-research) | Exact ID |
| sakana | [sakana](https://openrouter.ai/provider/sakana) | Exact ID |
| sambanova | [sambanova](https://openrouter.ai/provider/sambanova) | Exact ID |
| scaledown | [scaledown](https://openrouter.ai/provider/scaledown) | Exact ID |
| siliconflow | [siliconflow](https://openrouter.ai/provider/siliconflow) | Exact ID |
| stepfun-ai | [stepfun](https://openrouter.ai/provider/stepfun) | Reviewed alias |
| subq | [subquadratic](https://openrouter.ai/provider/subquadratic) | Reviewed alias |
| tenstorrent | [tenstorrent](https://openrouter.ai/provider/tenstorrent) | Exact ID |
| thinkingmachines | [thinkingmachines](https://openrouter.ai/provider/thinkingmachines) | Exact ID |
| tinfoil | [tinfoil](https://openrouter.ai/provider/tinfoil) | Exact ID |
| togetherai | [together](https://openrouter.ai/provider/together) | Reviewed alias |
| unbiased | [unbiased](https://openrouter.ai/provider/unbiased) | Exact ID |
| upstage | [upstage](https://openrouter.ai/provider/upstage) | Exact ID |
| venice | [venice](https://openrouter.ai/provider/venice) | Exact ID |
| voyageai | [voyageai](https://openrouter.ai/provider/voyageai) | Exact ID |
| wafer.ai | [wafer](https://openrouter.ai/provider/wafer) | Normalized ID or name |
| wandb | [coreweave](https://openrouter.ai/provider/coreweave) | Normalized ID or name |
| xai | [xai](https://openrouter.ai/provider/xai) | Exact ID |
| xiaomi | [xiaomi](https://openrouter.ai/provider/xiaomi) | Exact ID |
| zai | [z-ai](https://openrouter.ai/provider/z-ai) | Normalized ID or name |
