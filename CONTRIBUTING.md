# Contributing

Thanks for contributing to the Medusa Elasticsearch Search Module provider.

## Requirements

- Node.js 24 and Yarn 3.
- Elasticsearch 9 for integration and end-to-end checks.
- PostgreSQL for the Medusa E2E fixture.
- Medusa 2.23 or later.

## Setup

```bash
corepack enable
yarn install
```

## Layout

- `src/providers/elasticsearch/`: the Search Module provider (`service.ts`) and its helpers in `utils/` (mappings, filter compiler, query builder, facets, results, errors).
- `src/indexes/`: the `defineProductSearchIndex` and `defineCategorySearchIndex` helpers.
- `src/admin/`: empty on purpose; `medusa plugin:build` needs the folder.
- `e2e/`: a headless Medusa app and a check script that run against the packed package (see [the E2E guide](e2e/README.md)).

The build (`medusa plugin:build`) writes to `.medusa/server/src`, which the package exports point to.

## Development checks

```bash
yarn build
yarn format:check   # or `yarn format` to fix
yarn lint
ELASTIC_NODE=http://localhost:9200 yarn test:integration
```

The provider tests need a running Elasticsearch 9 (security off); they are skipped locally when it is unreachable and fail in CI. CI also runs the E2E fixture against Elasticsearch 9.0.0 and the latest 9.x.

## Pull requests

- Keep changes focused and explain their user impact.
- Include relevant validation steps in the pull request description.
- Do not commit generated build output or local fixture dependencies.

## Reporting issues

Include your Medusa and Elasticsearch versions, steps to reproduce, expected and actual behaviour, and any error output.

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
