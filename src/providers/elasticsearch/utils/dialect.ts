import type { estypes } from '@elastic/elasticsearch'

/** What differs between the search engines this package supports. */
export type SearchDialect = {
  key: 'elasticsearch' | 'opensearch'
  label: 'Elasticsearch' | 'OpenSearch'
  vectorMapping: (
    dimensions: number,
    fieldOptions?: Record<string, unknown>
  ) => Record<string, unknown>
  knnQuery: (input: {
    field: string
    vector: number[]
    k: number
    numCandidates: number
    filter: estypes.QueryDslQueryContainer[]
  }) => estypes.QueryDslQueryContainer
  /** Settings an index with vector fields needs, unless the user set them. */
  vectorIndexSettings: (
    userSettings: Record<string, unknown>
  ) => Record<string, unknown>
  /** Whether a vector field with these provider options compares by cosine. */
  usesCosine: (fieldOptions: Record<string, unknown> | undefined) => boolean
}

export const elasticsearchDialect: SearchDialect = {
  key: 'elasticsearch',
  label: 'Elasticsearch',
  vectorMapping: (dimensions, fieldOptions) => ({
    type: 'dense_vector',
    dims: dimensions,
    index: true,
    similarity: 'cosine',
    ...fieldOptions,
  }),
  knnQuery: ({ field, vector, k, numCandidates, filter }) => ({
    knn: {
      field,
      query_vector: vector,
      k,
      num_candidates: numCandidates,
      ...(filter.length ? { filter } : {}),
    },
  }),
  vectorIndexSettings: () => ({}),
  usesCosine: (options) => (options?.similarity ?? 'cosine') === 'cosine',
}
