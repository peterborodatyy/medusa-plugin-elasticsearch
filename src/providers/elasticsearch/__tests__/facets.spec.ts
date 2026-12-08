import { buildFieldPlan } from '../utils/mapping'
import {
  buildFacetAggregations,
  mapFacetResults,
  normalizeFacets,
} from '../utils/facets'

const plan = buildFieldPlan({
  status: { type: 'keyword', facetable: true },
  price: { type: 'float', facetable: true },
} as Record<string, SearchTypes.SearchFieldDefinition>)
describe('Elasticsearch facets', () => {
  it('builds aggregations and maps value buckets', () => {
    const facets = normalizeFacets(['status'], plan)
    const aggregation = buildFacetAggregations(facets).facet_0
    expect(
      aggregation && 'terms' in aggregation
        ? aggregation.terms?.field
        : undefined
    ).toBe('status')
    expect(
      mapFacetResults(facets, {
        facet_0: {
          buckets: [{ key: 'live', doc_count: 4 }],
          sum_other_doc_count: 1,
        },
      })
    ).toEqual({
      status: {
        type: 'value',
        values: [{ value: 'live', count: 4 }],
        other_count: 1,
      },
    })
  })
})
import type { SearchTypes } from '@medusajs/framework/types'
