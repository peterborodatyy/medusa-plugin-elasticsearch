import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { mapFacetResults, type NormalizedFacet } from './facets'
import { localizeHit } from './locales'

export function mapSearchResult(
  response: estypes.SearchResponse<Record<string, unknown>>,
  input: SearchTypes.ProviderSearchQuery,
  facets: NormalizedFacet[],
  countMode: string
): SearchTypes.SearchResult {
  const total = response.hits?.total
  const distinctCount = response.aggregations?.distinct_count as
    | estypes.AggregationsCardinalityAggregate
    | undefined
  const count =
    countMode === 'none'
      ? null
      : (distinctCount?.value ??
        (typeof total === 'number' ? total : (total?.value ?? 0)))
  return {
    hits: (response.hits?.hits ?? []).map((hit) => {
      const { document, highlight } = localizeHit(hit, input)
      return {
        id: hit._id as string,
        document,
        ...(input.search_options?.include_score
          ? { score: hit._score as number | undefined }
          : {}),
        ...(highlight ? { highlights: highlight } : {}),
      }
    }),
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
