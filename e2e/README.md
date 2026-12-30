# Medusa Elasticsearch E2E fixture

This Medusa 2.23.2 application installs the package from a locally packed tarball, registers Elasticsearch and native Postgres Search Module providers, defines product, category, and collection indexes, seeds a small catalog, and runs the checks against a live Medusa server and Elasticsearch.

## Prerequisites

- PostgreSQL
- Elasticsearch 9
- Node.js 24
- Yarn 3 at the repository root and npm in `e2e/app`

## Run locally

From the repository root:

```bash
yarn build && npm pack --pack-destination e2e
cd e2e/app
npm install
npm install --no-save ../medusa-plugin-elasticsearch-*.tgz
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/medusa_e2e
export ELASTIC_NODE=http://localhost:9200
npx medusa db:migrate
npm run seed
npx medusa user -e admin@e2e.local -p supersecret
npx medusa start > /tmp/medusa-e2e.log 2>&1 &
../elasticsearch-plugin.sh
```

Use a fresh database and Elasticsearch instance. The checks create, reindex, and delete products and categories. If Elasticsearch is not on port 9200, set both `ELASTIC_NODE` (for Medusa) and `ES` (for the checks).

The script also accepts `MEDUSA`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. `DATABASE_URL` is used by Medusa and the checks. For a cluster with security enabled, set `ELASTIC_API_KEY` (read by the fixture's `medusa-config.ts`) and put credentials in `ES` for the checks, e.g. `ES=http://elastic:password@localhost:9200`.

The fixture opts `product`, `product_category`, and `product_collection` into `POST /store/search` through `configureStoreSearch`. Product and category indexes use Elasticsearch; the collection index uses native Postgres. The product index embeds its default product text into an eight-dimensional vector using a deterministic local fixture embedder. The idempotent seed creates a default sales channel, publishable key, categories, two collections, two product types, tags, and twelve published products with weights, variants, and related entities.

The checks cover index registration and reindexing; admin provider listing; Store Search access control, provider routing and batch queries; filter operators, facets, sorting, distinct, typo tolerance, SKU search, pagination, vector and hybrid search, search by locale; product/category/related-entity and price list event synchronization; sales-channel scoping and deletion; and collection-index create/delete synchronization. Asynchronous indexing assertions poll with `wait_for`.

Assumptions verified from the installed Medusa routes and validators: `/store/search` accepts `{ "queries": [...] }`; sales-channel product links use `POST /admin/sales-channels/:id/products` with `{ "add": [product_id] }`; product collection mutations use `/admin/collections/:id`; and product variant updates use `/admin/products/:id/variants/:variant_id`. The sales-channel link route emits `product.updated` for the linked products, so the script checks that the link reaches the index on its own, then tests the followed `sales-channel.deleted` event. All related-entity update checks restore the seeded values after observing synchronization.

### Check summary

- Provider and index checks: Elasticsearch product/category and Postgres collection provider registration; admin auth; product reindex acceptance, active physical-index swap, product document count, mapping fields, and Medusa mapping metadata.
- Store endpoint checks: publishable-key requirement, published-product visibility, handle and combined text/field filters, `$in`, `$prefix`, `$or`, `$not`, `$exists`, `$like`, numeric ranges, title/weight sorting, category/type/range/stats facets, disjunctive weight facets, collection distinct, last-token prefix matching, typo tolerance on/off, variant SKU search, pagination and count metadata, unknown-field rejection, and hidden-index 404.
- InstantSearch checks (`app/instantsearch.mjs`): real InstantSearch widgets, run in Node through `@medusajs/instantsearch-adapter`: product count, price slider, pages, category filter and the search inside it, sorting, highlights and snippets.
- Provider routing checks: searchable Postgres collection index and a two-query product/collection request.
- Vector checks: eight-dimensional mapping, vector-only and hybrid ranking, filters, facets and count, precomputed vector values, rejected ordering and dimensions, keyword/vector batching, and live description-to-vector synchronization.
- Visibility and lifecycle checks: separate sales-channel publishable key, published/draft product visibility, product update and deletion, category create/delete, variant SKU update, tag/type/collection updates, category rename, temporary sales-channel removal from an indexed product, and price list create/update/delete with price add/update/remove and activation changes.
- Locale checks: product and category translations created, changed and deleted through the admin API, searched by locale and by language, and an unknown locale.
- Postgres collection live-sync checks: create/search/delete.

CI runs this fixture through the reusable `.github/workflows/e2e.yml`: on every pull request in the **E2E (Medusa, Elasticsearch …)** jobs, once per Elasticsearch version in the matrix, likewise for OpenSearch, and in the **E2E (latest Medusa, …)** jobs against Medusa's latest stable release; and twice a week against Medusa's upcoming release in **Medusa preview** (`.github/workflows/medusa-preview.yml`). The preview run sets the fixture's `@medusajs/*` packages to the `preview` dist-tag and installs with `--legacy-peer-deps`, because prerelease versions don't satisfy the plugin's `^2.23.0` peer range. Start it by hand from the Actions tab with any dist-tag or version (`snapshot`, `latest`, `2.24.0`, ...).

To try a Medusa prerelease locally, run `npm pkg set "dependencies.@medusajs/<pkg>=<version>"` for `admin-sdk`, `cli`, `framework`, `instantsearch-adapter`, and `medusa` in `e2e/app`, then use `npm install --legacy-peer-deps` in the steps above.
