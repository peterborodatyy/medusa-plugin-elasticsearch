import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import type { Page } from './cursor'
import type { SearchDialect } from './dialect'
import { mapFacetResults, type NormalizedFacet } from './facets'
import { localizeHit } from './locales'

export function mapSearchResult(
  response: estypes.SearchResponse<Record<string, unknown>>,
  input: SearchTypes.ProviderSearchQuery,
  facets: NormalizedFacet[],
  countMode: string,
  page: Page,
  dialect: SearchDialect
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
  const hits = response.hits?.hits ?? []
  const nextCursor = page.next(hits)
  return {
    hits: (nextCursor ? hits.slice(0, page.take) : hits).map((hit) => {
      const { document, highlight } = localizeHit(hit, input, dialect)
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
      skip: page.position,
      take: page.take,
      count,
      ...(nextCursor ? { next_cursor: nextCursor } : {}),
      query: input.q,
      processing_time_ms: response.took,
    },
    ...(facets.length
      ? { facets: mapFacetResults(facets, response.aggregations) }
      : {}),
  }
}
