# Direct API and pricing review

January 1, 2027 UTC · Catalog 62 · [Current discovery report](provider-discovery.md)

Of the 62 candidates in [catalog 61](https://github.com/gabriel/model-catalog/blob/032b3a1dbb749148343637a3f54c0ebcc7450698/docs/provider-discovery.md), **27 providers qualified for 498 model listings**. Of the 35 deferred, eight need stronger API or price evidence, 17 use other billing units, currencies or plans, and 10 lack a confirmed standalone offer. Tencent was already marked ambiguous and falls outside these 62.

Each listing pairs a provider’s own API model ID with a public USD rate. A gateway qualifies when it publishes its own request IDs and prices. A model sold by several providers counts once per provider. The 25 additional context tiers affect prices only.

**All 498 listings are for discovery only.** The review used public documentation and model metadata without credentials or inference calls. Some vendors require account approval. No adapters, request controls or app verification results changed.

## Added providers

Provider links open model or API documentation. Example IDs link to the price source. The two numbers are uncached input and output in USD per million tokens. Counts cover the reviewed subset. [Query all listings](sqlite.md#inspect-direct-provider-prices) for cache rates, context tiers and per-model sources.

| Provider | Listings | Example ID | Input / output | Coverage |
| --- | ---: | --- | --- | --- |
| [AI21](https://docs.ai21.com/docs/jamba-foundation-models) | 2 | [`jamba-mini`](https://www.ai21.com/pricing/) | $0.20 / $0.40 | The two current Jamba aliases cover both Studio foundation models. Dated versions would duplicate them. |
| [Aion Labs](https://api.aionlabs.ai/docs/models/) | 6 | [`aion-labs/aion-3.5`](https://api.aionlabs.ai/v1/models) | $3.00 / $6.00 | The public feed quotes USD per token. Its six prices agree with the per-million rates in the docs. |
| [AkashML](https://akashml.com/docs/platform/models) | 9 | [`Qwen/Qwen4-35B-A3B`](https://akashml.com/docs/platform/models) | $0.06 / $0.36 | Text models include cache read rates. The image model uses a separate per-request formula. |
| [Alchemy Inference](https://inference.alchemy.com/open-models/glm-5-3) | 3 | [`zai-org/GLM-5.3`](https://inference.alchemy.com/sign-in) | $1.19 / $3.74 | The public sign-in page displays three rates. Each model page supplies its API ID. Access is still by request. |
| [AssemblyAI](https://www.assemblyai.com/docs/llm-gateway/available-models) | 59 | [`glm-5.3-flash`](https://www.assemblyai.com/docs/llm-gateway/available-models) | $0.15 / $0.50 | Global LLM Gateway rates with the default cache duration. The review excludes announced retirements, regional overrides and accelerated service. |
| [Atlas Cloud](https://www.atlascloud.ai/models/llm) | 64 | [`xiaomi/mimo-v2.6-pro`](https://www.atlascloud.ai/pricing/models) | $0.435 / $0.87 | Published chat rates for text, including context tiers where listed. Audio and optional extended cache storage have separate prices. |
| [Avian](https://api.avian.io/v1/models) | 19 | [`deepseek/deepseek-v4.1-flash`](https://api.avian.io/v1/models) | $0.1275 / $0.51 | The public models API includes token limits and per-million inference rates. |
| [Baidu Qianfan](https://intl.cloud.baidu.com/en/doc/qianfan/s/7m95lyy43-intl-en) | 13 | [`ernie-5.5-flash-preview`](https://intl.cloud.baidu.com/en/doc/qianfan/s/Jm8r1826a-intl-en) | $0.28 / $1.13 | International pay-as-you-go rates for exact endpoint IDs. ERNIE 5.1 was absent from the active model list. |
| [Celeris](https://docs.celeris.ai/models) | 3 | [`celeris-1`](https://docs.celeris.ai/pricing) | $0.20 / $0.70 | Two chat models and one model for the Decisions API. Decision output is free. |
| [Claude Platform on AWS](https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws) | 15 | [`claude-sonnet-5-6`](https://platform.claude.com/docs/en/about-claude/pricing) | $2.00 / $10.00 | Anthropic operates this service separately from Bedrock. Rates are in USD before conversion to Claude Consumption Units. They include the Haiku 5.5 long-prompt tier and five-minute cache writes. Opus 4.5 is deprecated. |
| [Darkbloom](https://docs.darkbloom.dev/billing/pricing) | 19 | [`gpt-oss-20b`](https://api.darkbloom.dev/v1/pricing) | $0.017 / $0.085 | The API lists named models in microdollars per million tokens. Dividing by 1,000,000 gives USD per million. The fallback rate and compute charges are excluded. |
| [Decart Cogito](https://docs.cogito.decart.ai/getting-started/models) | 2 | [`moonshotai/kimi-k2.6`](https://cogito.decart.ai/pricing) | $0.66 / $3.41 | Cogito standard inference. Two models have posted rates. Other models and reserved capacity require quotes. |
| [Featherless AI](https://featherless.ai/docs/api-reference-models) | 46 | [`Qwen/Qwen4-35B-A3B`](https://api.featherless.ai/v1/models) | $0.06 / $0.36 | Of the 50 trending models, four use audio or embeddings. Five listings require Hugging Face approval. Two models exceed the [256K plan limit](https://featherless.ai/pricing). Rotation out of the sample alone cannot establish a withdrawal. |
| [Hyperbolic](https://www.hyperbolic.ai/docs/inference/overview.md) | 10 | [`glm-5.3`](https://www.hyperbolic.ai/docs/inference/overview.md) | $1.40 / $4.40 | The [inference guide](https://www.hyperbolic.ai/docs/inference/overview) gives limits and rates. Its October table lacks a price for the separate 1214 revision. |
| [Inworld](https://docs.inworld.ai/api-reference/modelsAPI/modelservice/list-models.md) | 115 | [`inworld/models/inkling-2-mini`](https://inworld.ai/models) | $0.075 / $0.30 | Text generation and [input-only Decisions](https://docs.inworld.ai/router/decisions). Groq and DeepInfra have distinct GPT OSS IDs and prices. The count excludes scheduled retirements, speech and generated media. |
| [KT Token Factory](https://tokenfactory.kt.com/docs) | 7 | [`kt/midm-k-3.0-pro`](https://tokenfactory.kt.com/models) | $0.20 / $0.80 | KT-hosted routes at USD list prices before VAT and conversion to KRW. The [December discount](https://tokenfactory.kt.com/notices/660e18a2-d94b-4895-8e16-9eeb96cf3cf2) including the [Kimi addition](https://tokenfactory.kt.com/notices/2a0442ea-7120-4a9b-9314-72305e77d179) has expired. |
| [Nextbit](https://api.nextbit256.com/v1/models) | 14 | [`deepseek:v4.1-flash`](https://api.nextbit256.com/v1/models) | $0.21 / $0.84 | Global model list and USD rates before EUR wallet conversion. The EU endpoint offers a subset. |
| [Parasail](https://www.parasail.io/models) | 32 | [`parasail-kimi-k31-pro`](https://www.parasail.io/models/kimi-k31-pro) | $2.00 / $10.00 | Each listing links to a model card with a request example and dated serverless rates. Some other cards lack prices. |
| [Particle AI](https://docs.particle.ai/models) | 8 | [`particle-ai/particle-1`](https://platform.particle.ai/api/pricing?scope=public) | $0.07 / $0.50 | Each standard price matches an ID or accepted alias in the [model catalog](https://docs.particle.ai/models). Web search and fast processing cost extra. |
| [Pearl Research](https://platform.pearlresearch.ai/docs) | 9 | [`zai-org/GLM-5.4`](https://pearlresearch.ai/pricing) | $1.08 / $3.40 | Public serverless launch rates. These prices may change when the promotion ends. |
| [Perceptron](https://www.perceptron.inc/developers) | 1 | [`perceptron-mk1.5`](https://www.perceptron.inc/developers) | $0.15 / $1.50 | The Mk1.5 SDK example and token calculator give both rates. The count per image or video varies with preprocessing. |
| [QuiverAI](https://docs.quiver.ai/developers/models/arrow-2-5) | 2 | [`arrow-2.5`](https://docs.quiver.ai/developers/pricing) | $4.00 / $20.00 | Arrow 2.5 and Telos use token billing for SVG. Earlier releases are scheduled to retire on January 7. |
| [Reka](https://docs.reka.ai/pricing) | 13 | [`reka-flash-3`](https://developer.reka.ai/models) | $0.10 / $0.20 | Public Reka Gateway rates. Video services have separate charges. |
| [Relace](https://relace.ai/models) | 3 | [`moonshotai/kimi-k3.1-pro`](https://relace.ai/models) | $1.50 / $7.50 | Three open-weight API models. The rate table is dated December 22 and includes cached reads. |
| [Sail Research](https://docs.sailresearch.com/quickstart) | 11 | [`moonshotai/Kimi-K3.1-Pro`](https://docs.sailresearch.com/pricing) | $1.50 / $10.00 | Default inference tier only. Balanced, Flex and Sailbox compute have separate rates. |
| [ScaleDown](https://docs.scaledown.ai/quickstart) | 4 | [`summarize`](https://scaledown.ai/llms.txt) | $0.05 / $0.00 | The [text rate](https://scaledown.ai/llms.txt) covers input only. Image tokens cost more. Compress has no request model ID. |
| [Voyage AI](https://docs.voyageai.com/docs/embeddings) | 9 | [`voyage-4`](https://docs.voyageai.com/docs/pricing) | $0.06 / $0.00 | Text embedding, [contextual embedding](https://docs.voyageai.com/docs/contextualized-chunk-embeddings) and [reranking](https://docs.voyageai.com/docs/reranker) after any free allowance. Only input is billed. The review excludes pixel billing and older generations. |

## Deferred providers

These entries remain in the [OpenRouter directory](https://openrouter.ai/api/v1/providers). A missing price stays unknown. No exchange rates, estimated token counts or OpenRouter resale prices were substituted.

### More API or pricing evidence needed (8)

| Candidate and evidence | Finding |
| --- | --- |
| [Clarifai](https://docs.clarifai.com/control/account-billing/) | Pay-as-you-go inference is documented. Confirm the live price per token for a specific model version. |
| [Inferact vLLM](https://inferact.ai/pricing) | Public rates identify families, including two DeepSeek revisions. The [quickstart](https://docs.inferact.ai/quickstart) asks the customer to copy the exact model ID and regional URL from the app. |
| [Inflection](https://developers.inflection.ai/docs/pricing) | Pi model names appear in older [API docs](https://developers.inflection.ai/api/docs). The developer site was unreachable during review. Confirm current availability and base rates. |
| [Makora](https://docs.makora.com/inference/api/models.html) | The authenticated catalog returns account-specific models. [Billing](https://docs.makora.com/inference/pay-as-you-go.html) explains the formula. Public model rates remain unconfirmed. |
| [Nex AGI](https://nex-agi.com/api/model-lineup.html) | Weaver publishes the supported models and [USD rates](https://nex-agi.com/platform/usage-billing-quota.html) in each organization’s console. A public inference rate card is missing. |
| [Nscale](https://www.nscale.com/blog/kimi-k2-5) | A launch post prices Kimi K2.5. Confirm the current request ID and rates from the [accessible models API](https://docs.nscale.com/api-reference/models/list-accessible-models) before listing. |
| [OpenInference](https://www.openinference.ai/terms/index.html) | The terms describe an API. A first-party list of request IDs with current rates remains unconfirmed. |
| [StreamLake](https://streamlake.ai/document/DOC/mgrnm4xm362hvp5wyce) | Public USD prices and a [model list](https://www.streamlake.ai/document/DOC/mh1gbfvrdn6hpbzxixv) exist. The [API](https://streamlake.ai/document/DOC/mj9z6fh8lxn87i86jrp) takes a [customer-created endpoint ID](https://www.streamlake.ai/document/DOC/mgrm41pindmnfe5wgmj) as its model argument. |

### Different billing units, currencies or plans (17)

| Candidate and evidence | Finding |
| --- | --- |
| [Ant Digital](https://developer.ant-ling.com/en/docs/models/price) | Direct Ling pricing is in CNY. The USD section quotes other platforms. |
| [Black Forest Labs](https://docs.bfl.ai/quick_start/pricing) | FLUX image pricing depends on the model, image count and resolution. |
| [Cosine](https://cosine.sh/docs/billing) | The credit conversion depends on the team plan. Agent usage can include execution as well as model tokens. |
| [Deepgram](https://deepgram.com/pricing) | Speech is billed by audio time or character. [Text Intelligence](https://developers.deepgram.com/docs/text-summarization) selects summarization through `summarize=true` without a separate model ID. |
| [DekaLLM](https://www.cloudeka.id/products/deka-llm/) | The [model catalog](https://docs.cloudeka.ai/guideline-for-enterprise/deka-llm/model-catalog) has API IDs. Published rates are in Indonesian rupiah. |
| [ElevenLabs](https://elevenlabs.io/pricing/api) | Voice and audio products use characters, audio time or credits. Agent minute rates can include separate LLM usage. |
| [Fish Audio](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits) | Production text-to-speech charges per UTF-8 byte of input. |
| [HeyGen](https://help.heygen.com/en/articles/10060327-heygen-api-pricing-credits-explained) | Video calls use output duration and credits. |
| [Infermatic](https://infermatic.ai/pricing/) | Plans include API access and [premium model credits](https://ui.infermatic.ai/docs). Account-specific rates appear in the model picker. |
| [Juice](https://tryjuice.ai/pricing) | Design cost depends on the size and number of images generated. |
| [Krea](https://www.krea.ai/app/api/pricing) | Media APIs consume model-specific compute units. |
| [Mancer 2](https://mancer.tech/models) | Tokens are quoted in credits. [Credit packs](https://mancer.tech/pricing) do not establish one standard USD conversion. |
| [Parallel](https://parallel.ai/products/chat) | Chat has a fixed charge per request, including search. |
| [Recraft](https://www.recraft.ai/en/pricing?tab=api) | Raster and vector generation have per-image rates. |
| [Runway](https://docs.dev.runwayml.com/guides/pricing/) | The developer API charges credits by media type and duration. |
| [Sourceful](https://www.sourceful.com/pricing) | The design product quotes credits per image or mockup. Direct API token pricing remains unconfirmed. |
| [Speechify](https://speechify.ai/pricing) | Speech synthesis uses character counts and transcription uses audio time. |

### No confirmed standalone model offer (10)

| Candidate and evidence | Finding |
| --- | --- |
| [Anyscale](https://www.anyscale.com/pricing) | The published plans cover compute and customer deployments. Public per-model rates for hosted inference remain unconfirmed. |
| [Cirrascale](https://www.cirrascale.com/pricing) | [Inference Cloud](https://www.cirrascale.com/inference-cloud-qualcomm) supports deployment. Public pricing covers infrastructure and quotes. |
| [Crucible](https://openrouter.ai/provider/crucible) | The directory has no active models. The name alone does not identify a provider with an official API and pricing page. |
| [Ionstream](https://ionstream.ai/solutions) | The published offers cover dedicated GPU capacity by the hour. |
| [LangChain](https://docs.langchain.com/langsmith/llm-gateway) | LangSmith Gateway can route with a customer’s upstream credentials. Those providers set their own model prices. |
| [Mara](https://www.mara.com/) | The prior cloud plans URL now redirects to a missing page. No current MARA-specific list of models and prices was confirmed. |
| [Ornn](https://ornn.com/product/data) | The product publishes compute market indices. Index values do not establish rates for calling a model. |
| [ParetoAlpha](https://paretoalphainference.com/) | The provider page says coming soon. A similar name is insufficient evidence of a connection to Pareto Inference. |
| [Recursive](https://docs.recursive.com/) | Flint documentation covers running weights locally and on a GPU. No priced first-party hosted endpoint was confirmed. |
| [Switchpoint](https://openrouter.ai/switchpoint/router) | The routed model is visible through OpenRouter. The linked provider site could not be reached to confirm a direct endpoint and price. |

## Maintaining this snapshot

This table records the manual review for catalog 62. Starting with catalog 63, the [daily importer](catalog.md#direct-provider-updates) checks all 27 providers. See the [latest report](provider-discovery.md#direct-provider-refresh) for coverage and retained listings and [query SQLite](sqlite.md#inspect-direct-provider-prices) for current prices. Recheck promotional pricing, service tiers and announced retirements when a source changes. The two USD columns exclude taxes, add-ons and optional service tiers. Zero output indicates no output charge, including input-only workloads. An absent cache rate or limit is unknown.

To revisit a candidate, confirm a public request ID and a directly comparable tariff. Follow the [catalog editing steps](catalog.md#provider-discovery) and preserve the same provider ID. Any change to verified support requires separate app testing.
