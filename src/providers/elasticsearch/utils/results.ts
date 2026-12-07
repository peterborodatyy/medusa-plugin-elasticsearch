import type { SearchTypes } from '@medusajs/framework/types'
import { mapFacetResults, type NormalizedFacet } from './facets'

export function mapSearchResult(
  response: any,
  input: SearchTypes.ProviderSearchQuery,
  facets: NormalizedFacet[],
  countMode: string
): SearchTypes.SearchResult {
  const total = response.hits?.total
  const count =
    countMode === 'none'
      ? null
      : (response.aggregations?.distinct_count?.value ??
        (typeof total === 'number' ? total : (total?.value ?? 0)))
  return {
    hits: (response.hits?.hits ?? []).map((hit: any) => ({
      id: hit._id,
      document: hit._source ?? {},
      ...(input.search_options?.include_score ? { score: hit._score } : {}),
      ...(hit.highlight ? { highlights: hit.highlight } : {}),
    })),
    metadata: {
      skip: input.pagination?.skip ?? 0,
      take: input.pagination?.take ?? 20,
      count,
      query: input.q,
      processing_time_ms: response.took,
    },
    ...(facets.length
      ? { facets: mapFacetResults(facets, response.aggregations) }
      : {}),
  }
}
