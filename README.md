<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://images.contentstack.io/v3/assets/bltefdd0b53724fa2ce/blt8807621f74b861bb/5c98d800acf2956c56cb19a6/elastic-logo-white.svg" />
    <img alt="Elastic" src="https://images.contentstack.io/v3/assets/bltefdd0b53724fa2ce/blt280217a63b82a734/6202d3378b1f312528798412/elastic-logo.svg" width="200" />
  </picture>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://opensearch.org/wp-content/uploads/2025/01/opensearch_logo_darkmode.svg" />
    <img alt="OpenSearch" src="https://opensearch.org/wp-content/uploads/2025/01/opensearch_logo_default.svg" width="280" />
  </picture>
</p>

# Medusa Elasticsearch and OpenSearch Provider

<p>
	<a href="https://www.npmjs.com/package/medusa-plugin-elasticsearch"><img alt="NPM Version" src="https://img.shields.io/npm/v/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://www.npmjs.com/package/medusa-plugin-elasticsearch"><img alt="NPM Downloads" src="https://img.shields.io/npm/dm/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/actions/workflows/tests.yml/badge.svg" height="20"/></a>
	<a href="https://codecov.io/gh/peterborodatyy/medusa-plugin-elasticsearch"><img alt="Coverage" src="https://codecov.io/gh/peterborodatyy/medusa-plugin-elasticsearch/graph/badge.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/peterborodatyy/medusa-plugin-elasticsearch" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/graphs/contributors"><img alt="Contributors" src="https://img.shields.io/github/contributors/peterborodatyy/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/issues"><img alt="Issues" src="https://img.shields.io/github/issues/peterborodatyy/medusa-plugin-elasticsearch?style=flat" height="20"/></a>
	<a href="https://x.com/intent/tweet?text=Checkout%20the%20Medusa.js%20Elasticsearch%20provider&url=https://github.com/peterborodatyy/medusa-plugin-elasticsearch&hashtags=medusa,elastic,elasticsearch"><img alt="Share on X" src="https://img.shields.io/badge/share-on%20X-black?logo=x&logoColor=white" height="20"/></a>
	<a href="https://www.reddit.com/submit?url=https://github.com/peterborodatyy/medusa-plugin-elasticsearch&title=Medusa%20Elasticsearch%20Search%20Provider"><img alt="Share on Reddit" src="https://img.shields.io/badge/share-on%20Reddit-FF4500?logo=reddit&logoColor=white" height="20"/></a>
</p>

Elasticsearch and OpenSearch providers for Medusa's Search Module. Version 2.0.0 supports Medusa **2.23 and later** and uses Medusa's index definitions, store search route, and admin reindex APIs.

## Features

- Two providers with the same features: Elasticsearch and OpenSearch.
- Ready-made product and category index definitions, kept in sync by Medusa's Search Module, with zero-downtime reindexing.
- Optional per-currency price fields on products (min, max, original price, on sale) for price sorting, filters and facets.
- Works next to Medusa's Postgres search provider; each index picks its provider.
- Weighted free text search and typo tolerance.
- Search by locale: indexes Medusa's translations with each language's own rules, and returns results in the shopper's language.
- Vector and hybrid (keyword plus vector) search with your own embedding model. Works on Elasticsearch's free Basic license.
- `all`, `any`, and `last` match strategies.
- Filter operators: `$eq`, `$ne`, `$in`, `$nin`, `$gt`, `$gte`, `$lt`, `$lte`, `$exists`, `$contains`, `$overlaps`, `$prefix`, and `$like`; grouping with `$and`, `$or`, and `$not`.
- Works with [InstantSearch](#instantsearch) widgets through Medusa's official adapter, including search inside filters and highlighting.
- Sorting, value/range/stats facets, highlighting, distinct values, minimum score, and scores.
- Cursor pagination, also past 10,000 results.
- Elasticsearch and OpenSearch index settings and mappings customization.

## Prerequisites

- Medusa 2.23 or later.
- Elasticsearch 9.x, OpenSearch 2.19 or 3.x, or Elastic Cloud.

Tested end to end with Medusa 2.23.2 and the latest release (2.25.7 at the time of writing), Elasticsearch 9.0.0 and 9.5.7, and OpenSearch 2.19.9 and 3.10.1. Also checked with security enabled: Elasticsearch 9.5.7 with an API key, and OpenSearch 3.10.1 over HTTPS with a [restricted login](#restricted-logins).

## Installation

Install the package:

```bash
npm install medusa-plugin-elasticsearch
```

Register it as a Search Module provider in `medusa-config.ts`. Medusa registers a Postgres search provider by default, and configuring the Search Module replaces that default, so list both and make Elasticsearch the default:

```ts
import { defineConfig } from '@medusajs/framework/utils'

export default defineConfig({
  modules: [
    {
      resolve: '@medusajs/medusa/search',
      options: {
        default_provider: 'search-elasticsearch',
        providers: [
          // Medusa's default provider. Keep it so indexes that move to
          // Elasticsearch can drop their old Postgres versions.
          {
            resolve: '@medusajs/medusa/search-postgres',
            id: 'postgres',
            options: { engine: 'native' },
          },
          {
            resolve: 'medusa-plugin-elasticsearch/providers/elasticsearch',
            id: 'elasticsearch',
            options: {
              config: {
                node: process.env.ELASTIC_NODE ?? 'http://localhost:9200',
              },
            },
          },
        ],
      },
    },
  ],
})
```

Indexes without a `provider` use `default_provider`. An index can still opt into Postgres with `provider: 'search-postgres'`.

The Elasticsearch provider identifier is `search-elasticsearch`.

For Elastic Cloud or a secured cluster, pass the Elasticsearch client's `cloud` (or `node`) and `auth` options. `auth` takes `{ username, password }` or an API key, `{ apiKey: process.env.ELASTIC_API_KEY }`:

```ts
options: {
  config: {
    cloud: { id: process.env.ELASTIC_CLOUD_ID! },
    auth: {
      username: process.env.ELASTIC_USER_NAME!,
      password: process.env.ELASTIC_PASSWORD!,
    },
  },
}
```

## OpenSearch

The OpenSearch provider supports OpenSearch 2.19 and 3.x. Register it with the OpenSearch client options:

```ts
{
  resolve: 'medusa-plugin-elasticsearch/providers/opensearch',
  id: 'opensearch',
  options: {
    config: {
      node: process.env.OPENSEARCH_NODE ?? 'http://localhost:9200',
      auth: {
        username: process.env.OPENSEARCH_USERNAME!,
        password: process.env.OPENSEARCH_PASSWORD!,
      },
    },
  },
}
```

Set `default_provider: 'search-opensearch'`, or pass `provider: 'search-opensearch'` to `defineProductSearchIndex` and `defineCategorySearchIndex`. OpenSearch-specific field mappings, index settings, and query overrides use `provider_options.opensearch`.

For Amazon OpenSearch Service with IAM, spread the client's request signer into `config`:

```ts
import { defaultProvider } from '@aws-sdk/credential-provider-node'
import { AwsSigv4Signer } from '@opensearch-project/opensearch/aws-v3'

config: {
  ...AwsSigv4Signer({
    region: 'eu-central-1',
    service: 'es',
    getCredentials: () => defaultProvider()(),
  }),
  node: process.env.OPENSEARCH_NODE,
}
```

Everything else in this README applies to both engines, including vector and hybrid search.

## Restricted logins

The provider does not need an admin login. Physical indexes are named after the index definition, such as `product_v1` and `product_category_v1`, so the ready-made indexes all start with `product`. Add a pattern for each index of your own. If you set the Search Module's `index_prefix`, it comes first: with `prod`, the pattern is `prod_product*`.

For Elasticsearch, create an API key with these privileges:

```json
{
  "cluster": ["monitor"],
  "indices": [{ "names": ["product*"], "privileges": ["all"] }]
}
```

For OpenSearch, use a role with these permissions:

```json
{
  "cluster_permissions": ["cluster_composite_ops", "cluster_monitor"],
  "index_permissions": [
    { "index_patterns": ["product*"], "allowed_actions": ["indices_all"] },
    {
      "index_patterns": ["*"],
      "allowed_actions": ["indices_monitor", "indices:admin/mappings/get"]
    }
  ]
}
```

The second entry lets the provider list its indexes, without reading documents of others. If it is missing, Medusa logs "Failed to seed search indexes" when it restarts, and does not rebuild indexes that changed.

## Index definitions

Create `src/search/product.ts` and `src/search/category.ts`:

```ts
import { defineProductSearchIndex } from 'medusa-plugin-elasticsearch/indexes'

export default defineProductSearchIndex()
```

```ts
import { defineCategorySearchIndex } from 'medusa-plugin-elasticsearch/indexes'

export default defineCategorySearchIndex()
```

Then create the Elasticsearch indexes and start Medusa:

```bash
npx medusa db:migrate
npx medusa develop
```

`db:migrate` creates a versioned physical index (for example `product_v1`). On startup, Medusa fills empty indexes from the database and then keeps them in sync through product and category events. When you change an index definition, run `db:migrate` again: Medusa builds a new version, fills it, and swaps it in.

These helpers define indexes named `product` and `product_category`:

| Index | Fields |
| --- | --- |
| `product` | `id`, `title`, `subtitle`, `description`, `handle`, `status`, `thumbnail`, `created_at`, `updated_at`, `collection` (`id`, `title`, `handle`), `type` (`id`, `value`), `categories[]` (`id`, `name`, `handle`), `tags[]` (`id`, `value`), `variants[]` (`id`, `title`, `sku`, `barcode`), `options` (option values), `sales_channel_ids`; optionally `min_price_<currency>`, `max_price_<currency>`, `original_price_<currency>`, and `on_sale_<currency>` |
| `product_category` | `id`, `name`, `handle`, `description`, `is_active`, `is_internal`, `parent_category_id`, `rank`, `created_at` |

Filterable: `id`, `handle`, `status`, `created_at`, `updated_at`, `collection.*`, `type.*`, `categories.*`, `tags.*`, `variants.id`/`sku`/`barcode`, `options`, `sales_channel_ids` on products; `id`, `handle`, `is_active`, `is_internal`, `parent_category_id` on categories. Facetable: `status`, `collection.title`, `type.value`, `categories.id`, `categories.name`, `tags.value`, `options`. Sortable: `title`, `created_at`, `updated_at` (products); `name`, `rank` (categories).

Pass `provider: 'search-opensearch'` to either helper to use OpenSearch for that index. The product index holds products of every status; Medusa filters storefront results (see below). The category index holds only active, non-internal categories, because Medusa does not scope category searches.

Their options accept `name`, `provider`, `fields`, `graph_fields`, and `events`. The product helper also accepts `currencies`; it defaults to no currencies and adds no price fields unless configured. Each currency adds four fields: `min_price_<currency>` and `max_price_<currency>` are filterable, sortable, retrievable floats with range and stats facets; `original_price_<currency>` is a retrievable float; and `on_sale_<currency>` is a filterable, facetable, retrievable boolean. These amounts are calculated by Medusa's Pricing Module for the currency without region or customer context. Adding a currency changes the product index schema, so run `db:migrate` again.

With `currencies` set, the product helper follows the six price list events and reindexes affected products. A price list starting or ending (`starts_at`/`ends_at`) still emits no event in Medusa, so schedule a reindex around those dates, for example with `{ "strategy": "in_place" }`. Without `currencies`, the product helper does not subscribe to price list events.

Fields you pass are added to, or replace, the built-in ones (including price fields); list the matching `query.graph` fields in `graph_fields` so they are read from the database:

```ts
import { search } from '@medusajs/framework/utils'
import { defineProductSearchIndex } from 'medusa-plugin-elasticsearch/indexes'

export default defineProductSearchIndex({
  currencies: ['usd', 'eur'],
  fields: {
    material: search.keyword().searchable().filterable().facetable(),
  },
  graph_fields: ['material'],
})
```

For example, a product index can be exposed through `POST /store/search` after enabling the route middleware described below. Keep `status` and `sales_channel_ids` filterable on the product index so Medusa can scope storefront results to published products and the request's sales channels.

## Storefront search

Opt the indexes into the public search endpoint with `configureStoreSearch` in `src/api/middlewares.ts`:

```ts
import { configureStoreSearch, defineMiddlewares } from '@medusajs/framework/http'

export default defineMiddlewares({
  routes: [
    {
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({
          allowed_indexes: { product: true, product_category: true },
        }),
      ],
    },
  ],
})
```

Send a publishable API key and a Search Module query:

```http
POST /store/search
x-publishable-api-key: pk_...
Content-Type: application/json
```

```json
{
  "entity": "product",
  "filters": { "q": "hoodie", "categories.name": "Apparel" },
  "pagination": { "skip": 0, "take": 20, "order": { "title": "ASC" } },
  "search_options": { "facets": ["categories.name"] }
}
```

The response contains a `results` array. Each result has `hits`, `facets` when requested, and `metadata`:

```json
{
  "results": [
    {
      "hits": [{ "id": "prod_...", "document": { "title": "Classic Hoodie" } }],
      "facets": { "categories.name": { "type": "value", "values": [{ "value": "Apparel", "count": 1 }] } },
      "metadata": { "skip": 0, "take": 20, "count": 1 }
    }
  ]
}
```

Product searches are scoped by Medusa to published products and the sales channels attached to the request's publishable key, provided the index declares the corresponding filterable fields.

### Cursor pagination

While there are more results, a response has a `metadata.next_cursor`. Send it back as `pagination.cursor` to get the next page:

```ts
let cursor: string | undefined
const products = []

do {
  const { results } = await sdk.client.fetch('/store/search', {
    method: 'POST',
    body: {
      entity: 'product',
      filters: { q: 'hoodie' },
      pagination: { take: 20, ...(cursor ? { cursor } : {}) },
    },
  })
  products.push(...results[0].hits)
  cursor = results[0].metadata.next_cursor
} while (cursor)
```

- Keep `q`, `order`, `distinct`, `locales` and the filters the same on every page. A cursor that belongs to another `q`, `order`, `distinct` or `locales` is rejected, and so is a cursor together with `skip`.
- A cursor can page past the search engine's limit of 10,000 results, which `skip` cannot. Searches with `distinct` or a vector, and those that override the sort through `provider_options`, still end there.
- Vector and hybrid searches ordered by ascending `_score` have no cursor, and their pages can overlap.
- New and changed products do not shift the pages of a search ordered by a field that stays the same. Relevance scores can change slightly while the index is being updated.

### InstantSearch

Medusa's [`@medusajs/instantsearch-adapter`](https://docs.medusajs.com/resources/instantsearch) connects [InstantSearch](https://www.algolia.com/doc/guides/building-search-ui/what-is-instantsearch/js/) widgets to `POST /store/search`, so a storefront gets a search box, filters and a price slider without its own search code. Install it in the storefront:

```bash
npm install @medusajs/instantsearch-adapter react-instantsearch@7 instantsearch.js@4 algoliasearch@5
```

InstantSearch is made by Algolia and needs its `algoliasearch` package, but no Algolia account: searches go only to your Medusa server.

Use these major versions for now. With `react-instantsearch` 8 and `instantsearch.js` 5, searching inside a filter fails, because Medusa's adapter (2.25.7) does not support their new request format yet.

This example uses the ready-made product index with `currencies: ['usd']`:

```tsx
import { createInstantSearchAdapter } from '@medusajs/instantsearch-adapter'
import {
  Configure,
  Highlight,
  Hits,
  InstantSearch,
  Pagination,
  RangeInput,
  RefinementList,
  SearchBox,
  SortBy,
} from 'react-instantsearch'
import type { Hit } from 'instantsearch.js'
import { sdk } from './sdk' // Your Medusa JS SDK instance.

// In strict TypeScript the adapter's types don't match the SDK and the widgets
// yet, hence `as never` here and below. Leave it out in JavaScript.
const { searchClient } = createInstantSearchAdapter({
  sdk: sdk as never,
  path: '/store/search',
  numericAttributes: ['min_price_usd'],
})

// Without a match in the title there is nothing to highlight.
const Product = ({ hit }: { hit: Hit }) =>
  hit._highlightResult?.title ? (
    <Highlight attribute="title" hit={hit} />
  ) : (
    <>{hit.title}</>
  )

export const ProductSearch = () => (
  <InstantSearch indexName="product" searchClient={searchClient as never}>
    <Configure hitsPerPage={20} attributesToHighlight={['title']} />
    <SearchBox />
    <SortBy
      items={[
        { label: 'Relevance', value: 'product' },
        { label: 'Price', value: 'product/sort/min_price_usd:asc' },
      ]}
    />
    <RefinementList attribute="categories.name" searchable />
    <RangeInput attribute="min_price_usd" />
    <Hits hitComponent={Product} />
    <Pagination />
  </InstantSearch>
)
```

- `Highlight` shows nothing for a hit without highlights, so fall back to the field itself, as above. That happens without a search text, and when a product was found by another field, such as its SKU. Fields also have to be listed in `attributesToHighlight`.
- `RefinementList` needs a facetable field, and `SortBy` a sortable one. See [Index definitions](#index-definitions) for the fields that are.
- Range widgets need the field in `numericAttributes` and `stats` facets on it. The price fields have them; for your own fields, use `facetable({ types: ['range', 'stats'] })`.
- Searching inside a `RefinementList` ignores upper and lower case, but not accents: "elan" does not find "Élan".

## Vector and hybrid search

Vector search finds products by meaning, so "carryall" can find a tote bag. Hybrid search combines it with keyword search. Both work on Elasticsearch's free Basic license: the provider merges the two rankings itself, because Elasticsearch's own `rrf` and `linear` retrievers need a paid one.

### Set up

Add an `embedder` to the provider options. It takes a text and returns its vector, like the `embedder` of Medusa's Postgres provider, and can call any embedding service or local model:

```ts
const embedder = async (text: string): Promise<number[]> => {
  const response = await fetch(process.env.EMBEDDINGS_URL!, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.EMBEDDINGS_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: process.env.EMBEDDINGS_MODEL, input: text }),
  })
  if (!response.ok) {
    // With `status` set, a reindex waits and retries after a rate limit (429).
    throw Object.assign(new Error(`Embeddings API returned ${response.status}`), {
      status: response.status,
    })
  }
  const { data } = await response.json()
  return data[0].embedding
}
```

Then turn on `embedding` in the product index, with the number of dimensions your model returns:

```ts
export default defineProductSearchIndex({ embedding: { dimensions: 1536 } })
```

This adds an `embedding` field built from the title, subtitle, description, type, collection, categories, and tags. To embed something else, pass `text`. It receives the product as read from the database, including any `graph_fields`:

```ts
export default defineProductSearchIndex({
  graph_fields: ['material'],
  embedding: {
    dimensions: 1536,
    text: (product) => `${product.title} ${product.material ?? ''}`,
  },
})
```

In your own index definitions, declare `search.vector(1536).embed()` and put the text on that field. If you compute vectors yourself, declare `search.vector(1536)` and put the numbers on it; no `embedder` is needed. A vector field cannot be an array or sit inside an array of objects.

### Search

Vector search only:

```json
{
  "entity": "product",
  "search_options": { "vector": { "query": "something to carry groceries in" } }
}
```

Hybrid search, with a keyword query in `filters.q`:

```json
{
  "entity": "product",
  "filters": { "q": "bag" },
  "search_options": { "vector": { "query": "bag", "semantic_ratio": 0.6 } }
}
```

| Option | Description |
| --- | --- |
| `query` | Text to embed and search with. |
| `value` | A vector to search with, instead of `query`. |
| `semantic_ratio` | Weight of the vector ranking: `0` is keyword only, `1` is vector only. Defaults to `0.5` with `filters.q` and `1` without. |
| `field` | The vector field. Needed only when the index has more than one. |

### Good to know

- **Order.** Results can only be ordered by relevance (`_score`), and `skip + take` can be at most 10,000.
- **Count and facets.** They cover every match of the filters that has a vector (or, in hybrid search, matches the keywords), not only close matches. `min_score` does not change them.
- **Scores.** Hybrid scores come from rank positions and are at most about 0.016, so a `min_score` for keyword search does not fit hybrid search.
- **Embedding calls.** Every product update embeds the product's text again, even if only a price changed, and so does a reindex. If your service charges per call, cache vectors by text in your `embedder`.
- **Failed embedding calls.** If the `embedder` fails while a product update is indexed, the index keeps the old document, and by default Medusa does not try again. Turn on [event retries](#production-notes), or repair the index with an `in_place` reindex. Keyword search keeps working while the embedding service is down; vector and hybrid searches return an error.
- **Public endpoint.** `/store/search` is public, and each request with `vector.query` calls your `embedder`. Rate limit the route.
- **Changing the model.** If the number of dimensions changes, run `db:migrate`, and the next start rebuilds the index. If it stays the same, reindex.
- **Ranking precision.** Elasticsearch compares compressed vectors by default, so on some versions (9.0.0 in our tests) products with nearly equal scores can swap places.

## Search by locale

If your store uses Medusa's [Translation Module](https://docs.medusajs.com/resources/commerce-modules/translation), the product and category indexes can hold the translations too. A shopper can then search in German with German language rules: "Schuh" finds "Schuhe".

List the locales in the index definition and run `npx medusa db:migrate`:

```ts
export default defineProductSearchIndex({ locales: ['de-DE', 'fr-FR'] })
```

Each locale uses the search engine's built-in analyzer for its language, if there is one. To use another one, name it:

```ts
export default defineProductSearchIndex({
  locales: { 'de-DE': { analyzer: 'my_german' }, 'fr-FR': {} },
})
```

Then ask for a locale in the query:

```json
{
  "entity": "product",
  "filters": { "q": "Schuhe" },
  "search_options": { "locales": ["de-DE"] }
}
```

Hits come back in that language, at the usual paths (`title`, `categories.name`), and so do highlights. Sorting by `title` uses the translated title. Text without a translation is searched and returned in the original.

- **Matching.** `de` or `de-AT` also finds `de-DE`. With several locales, all of them are searched and hits are shown in the first. A query fails if none of its locales is in the index.
- **Default language.** Without `locales`, a query searches the original text as before. Add your default locale to the list only if you want its language rules.
- **Common words.** Language analyzers drop words such as "the" or "für", so a search for nothing else finds nothing. If such a word matters in your store, name an analyzer that keeps it.
- **Filters and facets.** They use the original values, so filter by id or handle where you can.
- **What is translated.** Every searchable field except SKUs, including the ones you add. Option values and product types are not searchable by default, so they stay in the original.
- **Size.** Each locale adds a copy of the searchable text to the index. Vector search keeps using the original text.

## Admin

The dashboard's **Settings → Search** page lists the indexes with their provider, status, and fields, and can reindex or delete them. The same is available through the API: `GET /admin/search-indexes`, and `POST /admin/search-indexes/:id/reindex`, for example:

```bash
# Full rebuild into a new index version, swapped in when it is complete.
curl -X POST "$MEDUSA/admin/search-indexes/product/reindex" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{}'

# Refresh only what changed since a point in time, in the live index.
curl -X POST "$MEDUSA/admin/search-indexes/product/reindex" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"strategy":"in_place","since":"2026-12-07T09:00:00Z"}'

# Refresh specific documents.
curl -X POST "$MEDUSA/admin/search-indexes/product/reindex" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"strategy":"in_place","filters":{"id":["prod_..."]}}'
```

## Production notes

- **Event throughput.** Index updates run as event subscribers. Medusa's Redis event bus handles one event at a time by default; raise it with `workerOptions: { concurrency: 10 }` in the `@medusajs/medusa/event-bus-redis` options if large imports sync slowly. In our tests this roughly doubled live sync speed. A full reindex does not depend on it (5,000 products reindex in about 11 seconds on a single node).
- **Imports through scripts.** A `medusa exec` script can exit before the events of its last workflow are sent, so the last batch is not indexed. After an import, run an `in_place` reindex with `since` set to the import start (see [Admin](#admin)).
- **Sales channel links.** Linking products to a sales channel through `POST /admin/sales-channels/:id/products` emits no product event, so the product documents keep their old `sales_channel_ids` until the product changes or the index is reindexed. Channels set when a product is created are indexed right away.
- **Event retries.** Medusa runs each index update once by default, so an update that fails, for example during an outage of Elasticsearch or your embedding service, is lost until the next change or reindex. Set `jobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 1000 } }` in the `@medusajs/medusa/event-bus-redis` options to retry it. This applies to all events, so your other subscribers must be safe to run again.
- **Rate limits.** When Elasticsearch rejects writes with HTTP 429, the provider reports them as rate limits, and a reindex retries them with backoff. Live updates need event retries, described above.
- **Facets on numbers.** Medusa allows only `range` facets on numeric and date fields by default. To also get `stats` or `value` facets, list them: `search.float().facetable({ types: ['range', 'stats', 'value'] })`.

## Provider options

| Option | Description |
| --- | --- |
| `config` | Elasticsearch JavaScript client's connection options, such as `node`, `cloud`, and `auth`. |
| `index_settings` | Optional Elasticsearch `IndicesIndexSettings` merged into each index. |
| `embedder` | Async function `(text) => number[]` that turns text into a vector. Needed for fields declared with `embed` and for `vector.query`; see [Vector and hybrid search](#vector-and-hybrid-search). |

On a single-node cluster, set `index_settings: { number_of_replicas: 0 }` to keep indexes green.

For per field Elasticsearch mapping/options, use `provider_options.elasticsearch` on that field. For index level Elasticsearch settings or mappings, use `settings.provider_options.elasticsearch.settings` and `settings.provider_options.elasticsearch.mappings` in the index definition. These are escape hatches for Elasticsearch specific configuration.

## Upgrading from 1.x

Version 2.0 removes the standalone Medusa module and its plugin registration, custom store search routes, admin settings UI and sync route, workflows, subscribers, and scheduled job. The package now implements Medusa's Search Module provider API and requires Medusa 2.23 or later. The 1.x release line remains available for Medusa versions below 2.23.

Steps:

1. Remove the `medusa-plugin-elasticsearch` entry from `plugins` and the `medusa-plugin-elasticsearch/modules/elasticsearch` module from `medusa-config.ts`.
2. Register the Search Module providers as shown in [Installation](#installation).
3. Add index definitions under `src/search/` and opt them into `/store/search` with `configureStoreSearch`.
4. Run `npx medusa db:migrate`, then start Medusa. If your store already had a Medusa search index on Postgres (the Medusa starter ships `src/search/product.ts`), migrate moves it to Elasticsearch and the first start fills it.
5. Delete the 1.x indexes, which 2.0 no longer uses: `curl -X DELETE "$ELASTIC_NODE/products,categories"` (or your custom 1.x index names).

In the storefront, replace the old `POST /store/products/search` and `POST /store/categories/search` calls with `POST /store/search`: send `entity: "product"` or `entity: "product_category"`, the text as `filters.q`, field filters in `filters`, paging and sorting in `pagination`, and facets and highlighting in `search_options` (see [Storefront search](#storefront-search)).

## Roadmap

- Recipes for synonyms, autocomplete and custom analyzers.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and contribution guidance.

## License

MIT
