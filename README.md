# Model Catalog

**[Compare local chat models at hancho.app/catalog](https://hancho.app/catalog)**

Set **Mac RAM**, turn on **Runnable**, and sort by **For This Mac** to find models likely to fit.

The catalogs open with [featured families and providers](docs/catalog.md#browsing-and-memory-estimates). Choose **Show All** to browse the full list or search directly for any model.

The [full local catalog](https://getfritz.app/catalog#local) also includes GGUFs from Mistral, DeepSeek, MiniMax, Moonshot AI (Kimi) and others that have no recorded chat pass. [Browse remote providers](https://getfritz.app/catalog#remote) to compare Models.dev listings with prices from River.ai and other providers. Choose **Verified chat** or **Verified tools** to limit results to tested provider and model pairs.

The [daily discovery report](docs/provider-discovery.md) tracks new OpenRouter providers, identity matches and changes to models, prices and limits. It shows which [direct sources](docs/catalog.md#direct-provider-updates) refreshed and which prices were retained. The [original API and pricing review](docs/provider-review.md) explains which candidates still need research.

<p>
  <a href="https://hancho.app/catalog">
    <picture>
      <source media="(max-width: 700px)" srcset="docs/images/catalog-models-mobile.png">
      <img src="docs/images/catalog-models.png" alt="Local models filtered for a 32 GB Mac, with scores and download sizes">
    </picture>
  </a>
</p>

**Score** is the [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/leaderboards/models) for the base model. A dash means no score is available. Expand a row to see the tested configuration and hardware results.

The [Hancho chat checks](https://hancho.app/evals#checks) show which GGUFs loaded and answered one arithmetic question on each tested Mac. Follow a result to see its run, reply and memory readings. You can [query the runs by machine ID](docs/sqlite.md#inspect-a-hancho-chat-check) or [import reports from another Mac](docs/catalog.md#import-hancho-chat-checks).

<p>
  <a href="https://hancho.app/catalog">
    <picture>
      <source media="(max-width: 700px)" srcset="docs/images/catalog-details-mobile.png">
      <img src="docs/images/catalog-details.png" alt="Qwen 4 35B details showing its Intelligence Index, throughput and memory measurements">
    </picture>
  </a>
</p>

Try the same catalog in [Hancho for macOS](https://hancho.app/) to download a model and chat offline on Apple silicon.

[GGUF list (JSON)](https://hancho.app/models.json) · [Full catalog (SQLite)](Sources/ModelCatalog/catalog-v2.sqlite) · [Schema and queries](docs/sqlite.md) · [Swift & Rust](docs/catalog.md) · [Contributing](docs/catalog.md#change-the-catalog) · [Publishing](docs/publishing.md) · [License](LICENSE)
