import type { estypes } from '@elastic/elasticsearch'
import type { SearchDialect } from '../elasticsearch/utils/dialect'

export const opensearchDialect: SearchDialect = {
  key: 'opensearch',
  label: 'OpenSearch',
  vectorMapping: (dimensions) => ({
    type: 'knn_vector',
    dimension: dimensions,
    method: { name: 'hnsw', engine: 'lucene', space_type: 'cosinesimil' },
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
  usesCosine: (options) => {
    const method = options?.method as { space_type?: string } | undefined
    return (method?.space_type ?? 'cosinesimil') === 'cosinesimil'
  },
}
