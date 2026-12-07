# Medusa Elasticsearch E2E fixture

This Medusa 2.23.2 application installs the package from a locally packed tarball, registers it as the Search Module provider, defines product and category indexes, seeds a small catalog, and runs the checks against a live Medusa server and Elasticsearch.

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

The script also accepts `MEDUSA`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. `DATABASE_URL` is used by Medusa and the checks.

The fixture opts `product` and `product_category` into `POST /store/search` through `configureStoreSearch`. The seed script creates a default sales channel, publishable key, categories, and published products used by the checks.

CI runs this fixture in the **E2E (Medusa)** job.
