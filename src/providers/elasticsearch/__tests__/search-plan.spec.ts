import type { Logger, SearchTypes } from '@medusajs/framework/types'
import { ElasticsearchSearchProviderService } from '../service'
import { buildSearchBody } from '../utils/query'
import { planSearch } from '../utils/search-plan'

const index = {
  physical_name: 'products',
  primary_key: 'id',
  fields: {
    title: { type: 'text', searchable: true, sortable: true },
    status: { type: 'keyword', filterable: true },
    embedding: { type: 'vector', dimensions: 2, embed: true },
  },
  settings: {},
} as unknown as SearchTypes.ResolvedSearchIndexDefinition
const input = (
  search_options: SearchTypes.SearchOptions,
  rest: Partial<SearchTypes.ProviderSearchQuery> = {}
) =>
  ({
    index,
    attributes_to_retrieve: ['title'],
    filters: { status: 'live' },
    search_options,
    ...rest,
  }) as SearchTypes.ProviderSearchQuery
const embedQuery = jest.fn(async () => [1, 0])
const live = [{ terms: { status: ['live'] } }]

describe('search planning', () => {
  beforeEach(() => embedQuery.mockClear())

  it('runs a plain keyword search for semantic_ratio 0', async () => {
    const plan = await planSearch(
      input({ vector: { query: 'x', semantic_ratio: 0 } }, { q: 'shoe' }),
      embedQuery
    )
    expect(plan.bodies).toEqual([
      buildSearchBody(input({}, { q: 'shoe' })).body,
    ])
    expect(embedQuery).not.toHaveBeenCalled()
  })

  it('filters inside the kNN query and counts separately', async () => {
    const { bodies } = await planSearch(
      input({ vector: { query: 'x' } }, { pagination: { skip: 40, take: 20 } }),
      embedQuery
    )
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).toMatchObject({ from: 40, size: 20 })
    expect(bodies[0].query?.knn).toEqual({
      field: 'embedding',
      query_vector: [1, 0],
      k: 200,
      num_candidates: 1000,
      filter: live,
    })
    expect(bodies[1]).toEqual({
      size: 0,
      track_total_hits: true,
      query: {
        bool: { filter: [...live, { exists: { field: 'embedding' } }] },
      },
    })
  })

  it('keeps provider options from breaking hybrid paging', async () => {
    const { bodies } = await planSearch(
      input(
        {
          vector: { query: 'x' },
          count: 'none',
          provider_options: { elasticsearch: { timeout: '1s', size: 1 } },
        },
        { q: 'shoe' }
      ),
      embedQuery
    )
    expect(bodies).toHaveLength(2)
    for (const body of bodies)
      expect(body).toMatchObject({ from: 0, size: 100, timeout: '1s' })
  })

  it.each<[string, SearchTypes.SearchOptions, object]>([
    ['field order', {}, { pagination: { order: { title: 'ASC' } } }],
    ['deep pages', {}, { pagination: { skip: 9990, take: 20 } }],
    ['unknown field', { vector: { field: 'title', query: 'x' } }, {}],
    ['query and value', { vector: { query: 'x', value: [1, 0] } }, {}],
    ['neither query nor value', { vector: {} }, {}],
    ['wrong dimensions', { vector: { value: [1] } }, {}],
  ])('rejects %s', async (_, options, rest) => {
    await expect(
      planSearch(
        input({ vector: { query: 'x' }, ...options }, rest),
        embedQuery
      )
    ).rejects.toMatchObject({
      type: expect.stringMatching(/not_allowed|invalid_data/),
    })
  })
})

describe('missing embedder', () => {
  const provider = new ElasticsearchSearchProviderService(
    { logger: console as unknown as Logger },
    { config: { node: 'http://localhost:1' } }
  )

  it.each<[string, () => Promise<unknown>]>([
    ['creating the index', () => provider.upsertIndex({ index })],
    [
      'indexing documents',
      () =>
        provider.upsertDocuments({
          index: 'products',
          definition: index,
          documents: [{ id: '1', embedding: 'text' }],
        }),
    ],
    ['searching', () => provider.search(input({ vector: { query: 'x' } }))],
  ])('is reported when %s', async (_, action) => {
    await expect(action()).rejects.toThrow(/requires the "embedder" option/)
  })
})
