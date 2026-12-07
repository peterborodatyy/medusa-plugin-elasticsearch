<p align="center">
  <img src="https://images.contentstack.io/v3/assets/bltefdd0b53724fa2ce/blt280217a63b82a734/6202d3378b1f312528798412/elastic-logo.svg" width="200" height="auto" />
</p>

# Medusa Elasticsearch Search Provider

<p>
	<a href="https://www.npmjs.com/package/medusa-plugin-elasticsearch"><img alt="NPM Version" src="https://img.shields.io/npm/v/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://www.npmjs.com/package/medusa-plugin-elasticsearch"><img alt="NPM Downloads" src="https://img.shields.io/npm/dm/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/actions/workflows/tests.yml/badge.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/peterborodatyy/medusa-plugin-elasticsearch" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/graphs/contributors"><img alt="Contributors" src="https://img.shields.io/github/contributors/peterborodatyy/medusa-plugin-elasticsearch.svg" height="20"/></a>
	<a href="https://github.com/peterborodatyy/medusa-plugin-elasticsearch/issues"><img alt="Issues" src="https://img.shields.io/github/issues/peterborodatyy/medusa-plugin-elasticsearch?style=flat" height="20"/></a>
	<a href="https://x.com/intent/tweet?text=Checkout%20the%20Medusa.js%20Elasticsearch%20provider&url=https://github.com/peterborodatyy/medusa-plugin-elasticsearch&hashtags=medusa,elastic,elasticsearch"><img alt="Share on X" src="https://img.shields.io/badge/share-on%20X-black?logo=x&logoColor=white" height="20"/></a>
	<a href="https://www.reddit.com/submit?url=https://github.com/peterborodatyy/medusa-plugin-elasticsearch&title=Medusa%20Elasticsearch%20Search%20Provider"><img alt="Share on Reddit" src="https://img.shields.io/badge/share-on%20Reddit-FF4500?logo=reddit&logoColor=white" height="20"/></a>
</p>

Elasticsearch provider for Medusa's Search Module. Version 2.0.0 supports Medusa **2.23 and later** and uses Medusa's index definitions, store search route, and admin reindex APIs.

## Features

- Product and product category indexes with event driven synchronization.
- Weighted free text search and typo tolerance.
- `all`, `any`, and `last` match strategies.
- Filter operators: `$eq`, `$ne`, `$in`, `$nin`, `$gt`, `$gte`, `$lt`, `$lte`, `$exists`, `$contains`, `$overlaps`, `$prefix`, and `$like`; grouping with `$and`, `$or`, and `$not`.
- Sorting, value/range/stats facets, highlighting, distinct values, minimum score, and scores.
- Elasticsearch index settings and mappings customization.
- **Not supported yet:** vector or semantic search, cursor pagination, and query time locales.

## Prerequisites

- Medusa 2.23 or later.
- Elasticsearch 9.x or Elastic Cloud.

## Installation

Install the package:

```bash
npm install medusa-plugin-elasticsearch
```

Register it as the Search Module provider in `medusa-config.ts`:

```ts
import { defineConfig } from '@medusajs/framework/utils'

export default defineConfig({
  modules: [
    {
      resolve: '@medusajs/medusa/search',
      options: {
        providers: [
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

If the Postgres provider is also registered, select Elasticsearch by default in the Search Module options:

```ts
options: {
  default_provider: 'search-elasticsearch',
  providers: [
    // Keep your existing Postgres provider registration here.
    {
      resolve: 'medusa-plugin-elasticsearch/providers/elasticsearch',
      id: 'elasticsearch',
      options: { config: { node: process.env.ELASTIC_NODE ?? 'http://localhost:9200' } },
    },
  ],
}
```

The Elasticsearch provider identifier is `search-elasticsearch`.

For Elastic Cloud, pass the Elasticsearch client's cloud and auth options:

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
| `product` | `id`, `title`, `subtitle`, `description`, `handle`, `status`, `thumbnail`, `created_at`, `updated_at`, `collection` (`id`, `title`, `handle`), `type` (`id`, `value`), `categories[]` (`id`, `name`, `handle`), `tags[]` (`id`, `value`), `variants[]` (`id`, `title`, `sku`, `barcode`), `options` (option values), `sales_channel_ids` |
| `product_category` | `id`, `name`, `handle`, `description`, `is_active`, `is_internal`, `parent_category_id`, `rank`, `created_at` |

The product index holds products of every status; Medusa filters storefront results (see below). The category index holds only active, non-internal categories, because Medusa does not scope category searches.

Their options accept `name`, `provider`, `fields`, `graph_fields`, and `events`. Fields you pass are added to, or replace, the built-in ones; list the matching `query.graph` fields in `graph_fields` so they are read from the database:

```ts
import { search } from '@medusajs/framework/utils'
import { defineProductSearchIndex } from 'medusa-plugin-elasticsearch/indexes'

export default defineProductSearchIndex({
  fields: {
    material: search.keyword().searchable().filterable().facetable(),
  },
  graph_fields: ['material'],
})
```

For documents built differently (prices, data from other modules), write your own index with Medusa's `defineSearchIndex` and set `provider: 'search-elasticsearch'`.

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

## Admin

Medusa's `GET /admin/search-indexes` lists registered indexes and their providers. Rebuild an index with `POST /admin/search-indexes/:id/reindex`, for example `POST /admin/search-indexes/product/reindex`. These routes use Medusa admin authentication and authorization.

## Provider options

| Option | Description |
| --- | --- |
| `config` | Elasticsearch JavaScript client's connection options, such as `node`, `cloud`, and `auth`. |
| `index_settings` | Optional Elasticsearch `IndicesIndexSettings` merged into each index. |

On a single-node cluster, set `index_settings: { number_of_replicas: 0 }` to keep indexes green.

For per field Elasticsearch mapping/options, use `provider_options.elasticsearch` on that field. For index level Elasticsearch settings or mappings, use `settings.provider_options.elasticsearch.settings` and `settings.provider_options.elasticsearch.mappings` in the index definition. These are escape hatches for Elasticsearch specific configuration.

## Upgrading from 1.x

Version 2.0 removes the standalone Medusa module and its plugin registration, custom store search routes, admin settings UI and sync route, workflows, subscribers, and scheduled job. The package now implements Medusa's Search Module provider API and requires Medusa 2.23 or later. The 1.x release line remains available for Medusa versions below 2.23.

Replace the old `POST /store/products/search` and `POST /store/categories/search` routes with `POST /store/search`. Send `entity: "product"` or `entity: "product_category"`, and express text and field filters through `filters`, pagination through `pagination`, and facets/highlighting through `search_options`. Define indexes under `src/search/`, register the Search Module provider, and opt public indexes in with `configureStoreSearch`.

## Roadmap

- Vector and semantic search.
- Cursor pagination.
- Query time locales.
- OpenSearch support.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and contribution guidance.

## License

MIT
