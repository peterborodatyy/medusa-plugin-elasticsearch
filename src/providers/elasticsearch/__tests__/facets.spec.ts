import type { SearchTypes } from '@medusajs/framework/types'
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

  it('tells range buckets apart by the order of the request', () => {
    const facets = normalizeFacets(
      [
        {
          field: 'price',
          type: 'range',
          ranges: [{ from: 100 }, { key: 'cheap', to: 10 }, { from: 1, to: 2 }],
        },
      ],
      plan
    )
    expect(
      mapFacetResults(facets, {
        facet_0: {
          buckets: [
            { key: '1', to: 10, doc_count: 4 },
            { key: '0', from: 100, doc_count: 7 },
          ],
        },
      })?.price
    ).toEqual({
      type: 'range',
      ranges: [
        { key: '100-*', from: 100, count: 7 },
        { key: 'cheap', to: 10, count: 4 },
        { key: '1-2', from: 1, to: 2, count: 0 },
      ],
    })
  })

  it.each([
    ['aB', '.*[aA][Bb].*'],
    ['7ß', '.*7ß.*'],
    ['a.b', '.*[aA]\\.[bB].*'],
    ['<"&~', '.*\\<\\"\\&\\~.*'],
  ])('searches values for %s in any case', (query, include) => {
    const facets = normalizeFacets([{ field: 'status', query }], plan)
    expect(buildFacetAggregations(facets).facet_0?.terms?.include).toBe(include)
  })
})
