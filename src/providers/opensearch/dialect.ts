import type { estypes } from '@elastic/elasticsearch'
import type { SearchDialect } from '../elasticsearch/utils/dialect'

export const opensearchDialect: SearchDialect = {
  key: 'opensearch',
  label: 'OpenSearch',
  // OpenSearch compares by Euclidean distance unless told otherwise, so a custom
  // `method` keeps the space type.
  vectorMapping: (dimensions, fieldOptions) => ({
    type: 'knn_vector',
    dimension: dimensions,
    ...fieldOptions,
    method: {
      name: 'hnsw',
      space_type: spaceType(fieldOptions),
      // Not every engine has every option, so a custom method picks its own.
      ...((fieldOptions?.method as object | undefined) ?? { engine: 'lucene' }),
    },
  }),
  knnQuery: ({ field, vector, k, numCandidates, filter }) =>
    ({
      knn: {
        [field]: {
          vector,
          k,
          method_parameters: { ef_search: Math.max(k, numCandidates) },
          ...(filter.length ? { filter: { bool: { filter } } } : {}),
        },
      },
    }) as unknown as estypes.QueryDslQueryContainer,
  // OpenSearch rejects a setting that is given in two notations.
  vectorIndexSettings: (userSettings) =>
    'index.knn' in userSettings || 'knn' in userSettings
      ? {}
      : { index: { knn: true } },
  usesCosine: (fieldOptions) => spaceType(fieldOptions) === 'cosinesimil',
}

function spaceType(fieldOptions: Record<string, unknown> | undefined): string {
  const { method, space_type } = (fieldOptions ?? {}) as {
    method?: { space_type?: string }
    space_type?: string
  }
  return method?.space_type ?? space_type ?? 'cosinesimil'
}
