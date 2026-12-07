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

The provider source lives under `src/providers/`; reusable index definitions live under `src/indexes/`. The `e2e/app` directory is a minimal Medusa application used to exercise the published package layout and runtime API.

## Development checks

```bash
yarn format
yarn lint
yarn test:integration
```

The package build uses `medusa plugin:build` to prepare `.medusa/server/src`, which is the target of the package exports. For a full runtime check, follow [the E2E fixture guide](e2e/README.md).

## Pull requests

- Keep changes focused and explain their user impact.
- Include relevant validation steps in the pull request description.
- Do not commit generated build output or local fixture dependencies.

## Reporting issues

Include your Medusa and Elasticsearch versions, steps to reproduce, expected and actual behaviour, and any error output.

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
