# Medusa Elasticsearch E2E fixture

This minimal Medusa application installs the plugin from a locally packed tarball, seeds a small catalog, and runs the Elasticsearch end-to-end checks against a real Medusa server.

## Prerequisites

- PostgreSQL
- Elasticsearch 9
- Node.js 24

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

Use a fresh database and Elasticsearch: the checks create, recreate and delete the `products` and `categories` indexes. If Elasticsearch is not on port 9200, set both `ELASTIC_NODE` (for Medusa) and `ES` (for the checks).

The script also accepts `MEDUSA`, `ES`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` environment variables. `DATABASE_URL` is used by both Medusa and the checks.

CI runs this fixture in the **E2E (Medusa)** job.
