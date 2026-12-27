import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { planPage } from '../utils/cursor'
import { elasticsearchDialect } from '../utils/dialect'
import { mapSearchResult } from '../utils/results'

it('maps Elasticsearch hits and metadata', () => {
  const input = {
    index: {},
    q: 'shoe',
    pagination: {},
    search_options: { include_score: true },
  } as SearchTypes.ProviderSearchQuery
  const result = mapSearchResult(
    {
      took: 3,
      hits: {
        total: { value: 2 },
        hits: [{ _id: 'p1', _source: { id: 'p1' }, _score: 1.4 }],
      },
    } as unknown as estypes.SearchResponse<Record<string, unknown>>,
    input,
    [],
    'exact',
    planPage(input, elasticsearchDialect),
    elasticsearchDialect
  )
  expect(result.hits[0]).toMatchObject({
    id: 'p1',
    score: 1.4,
    document: { id: 'p1' },
  })
  expect(result.metadata).toMatchObject({
    count: 2,
    query: 'shoe',
    processing_time_ms: 3,
  })
})
