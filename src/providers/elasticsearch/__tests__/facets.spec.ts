import { buildFieldPlan } from '../utils/mapping'
import {
  buildFacetAggregations,
  mapFacetResults,
  normalizeFacets,
} from '../utils/facets'

const plan = buildFieldPlan({
  status: { type: 'keyword', facetable: true },
  price: { type: 'float', facetable: true },
} as any)
describe('Elasticsearch facets', () => {
  it('builds aggregations and maps value buckets', () => {
    const facets = normalizeFacets(['status'], plan)
    expect(buildFacetAggregations(facets).facet_0.terms.field).toBe('status')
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
