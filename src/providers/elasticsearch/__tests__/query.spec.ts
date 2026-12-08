import type { SearchTypes } from '@medusajs/framework/types'
import { buildSearchBody } from '../utils/query'

const input = {
  index: {
    physical_name: 'products',
    primary_key: 'id',
    fields: {
      title: { type: 'text', searchable: { weight: 2 }, sortable: true },
      status: { type: 'keyword', filterable: true },
    },
    settings: {},
  },
  q: 'blue shoe',
  filters: { status: 'live' },
  attributes_to_retrieve: ['title'],
  pagination: { take: 8, order: { title: 'ASC' } },
  search_options: { count: 'exact' },
} as unknown as SearchTypes.ProviderSearchQuery
type TestQuery = {
  bool?: {
    must?: TestQuery[]
    filter?: TestQuery[]
  }
}
describe('Elasticsearch query builder', () => {
  it('builds text query, filters, sorting, and projection', () => {
    const { body } = buildSearchBody(input)
    expect(body.size).toBe(8)
    expect(body._source).toEqual(['title'])
    expect(body.track_total_hits).toBe(true)
    expect(body.sort).toEqual([{ 'title.keyword': 'asc' }])
    const query = body.query as unknown as TestQuery
    expect(query.bool?.must?.[0].bool?.must).toHaveLength(2)
  })
})
