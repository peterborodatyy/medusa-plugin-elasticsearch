import type { SearchTypes } from '@medusajs/framework/types'
import { MedusaError } from '@medusajs/framework/utils'
import { MAX_WINDOW } from '../utils/cursor'
import { planSearch } from '../utils/search-plan'

type Hit = { _id: string; sort?: unknown[] }

const index = {
  name: 'product',
  primary_key: 'id',
  fields: {
    id: { type: 'keyword', filterable: true },
    title: { type: 'text', searchable: true, sortable: true },
    created_at: { type: 'date', sortable: true },
    rank: { type: 'integer', sortable: true },
    active: { type: 'boolean', sortable: true },
    stamp: {
      type: 'date',
      sortable: true,
      provider_options: { elasticsearch: { type: 'date_nanos' } },
    },
    embedding: { type: 'vector', dimensions: 2 },
  },
  settings: {},
} as unknown as SearchTypes.ResolvedSearchIndexDefinition

const vector = { field: 'embedding', value: [1, 0] }
const plan = (
  pagination: SearchTypes.SearchPagination = {},
  search_options: SearchTypes.SearchOptions = {},
  q?: string
) =>
  planSearch(
    {
      index,
      q,
      attributes_to_retrieve: ['id'],
      pagination,
      search_options,
    } as SearchTypes.ProviderSearchQuery,
    async () => [1, 0]
  )
const hits = (count: number): Hit[] =>
  Array.from({ length: count }, (_, i) => ({
    _id: `p${i}`,
    sort: [i, `p${i}`],
  }))
/** Runs a search that finds `found` hits, and returns its result. */
const answer = async (found: number, ...args: Parameters<typeof plan>) => {
  const { bodies, toResult } = await plan(...args)
  return toResult(
    bodies.map((body) => ({
      took: 1,
      hits: { total: { value: found }, hits: hits(found).slice(0, body.size) },
    })) as never
  )
}
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = (cursor: string | undefined) =>
  JSON.parse(Buffer.from(cursor!, 'base64url').toString())

describe('sort order', () => {
  it('ends with the primary key', async () => {
    const sort = async (order?: SearchTypes.SearchPagination['order']) =>
      (await plan({ order })).bodies[0].sort
    expect(await sort()).toEqual([{ _score: { order: 'desc' } }, { id: 'asc' }])
    expect(await sort({ title: 'DESC' })).toEqual([
      { 'title.keyword': 'desc' },
      { id: 'asc' },
    ])
  })

  it('gives missing dates and integers a value a cursor can hold', async () => {
    const { bodies } = await plan({
      order: { created_at: 'ASC', rank: 'DESC', stamp: 'ASC' },
    })
    expect(bodies[0].sort).toEqual([
      { created_at: { order: 'asc', missing: Number.MAX_SAFE_INTEGER } },
      { rank: { order: 'desc', missing: -Number.MAX_SAFE_INTEGER } },
      { stamp: 'asc' },
      { id: 'asc' },
    ])
  })

  it('sorts booleans as numbers, for the same reason', async () => {
    const { bodies } = await plan({ order: { active: 'DESC' } })
    expect(bodies[0].sort).toEqual([
      {
        active: {
          order: 'desc',
          missing: -Number.MAX_SAFE_INTEGER,
          numeric_type: 'long',
        },
      },
      { id: 'asc' },
    ])
  })

  it('keeps a requested order next to an override', async () => {
    const provider_options = { elasticsearch: { collapse: { field: 'rank' } } }
    const { bodies } = await plan(
      { order: { _score: 'ASC' } },
      { vector, provider_options }
    )
    expect(bodies[0].sort).toEqual([{ _score: { order: 'asc' } }])
  })

  it('leaves the order to overrides that set or exclude it', async () => {
    for (const elasticsearch of [{ sort: ['rank'] }, { rescore: {} }])
      for (const options of [{}, { vector }]) {
        const { bodies } = await plan(
          {},
          { ...options, provider_options: { elasticsearch } }
        )
        expect(bodies[0].sort).toEqual(elasticsearch.sort)
      }
  })
})

describe('next cursor', () => {
  it('is returned while there are more hits, which it does not reveal', async () => {
    const more = await answer(3, { take: 2 })
    expect(more.hits.map((hit) => hit.id)).toEqual(['p0', 'p1'])
    expect(decode(more.metadata.next_cursor)).toMatchObject({
      k: 'after',
      n: 2,
      s: [1, 'p1'],
    })
    const last = await answer(2, { take: 2 })
    expect(last.hits).toHaveLength(2)
    expect(last.metadata).not.toHaveProperty('next_cursor')
  })

  it('continues after the last hit, without an offset', async () => {
    const { metadata } = await answer(9, { skip: 4, take: 2 })
    const cursor = metadata.next_cursor
    const { bodies } = await plan({ skip: 0, take: 2, cursor })
    expect(bodies[0]).toMatchObject({ size: 3, search_after: [1, 'p1'] })
    expect(bodies[0]).not.toHaveProperty('from')
    expect((await answer(1, { take: 2, cursor })).metadata.skip).toBe(6)
  })

  it('leaves plain paging as it was', async () => {
    expect((await plan({ skip: 40, take: 20 })).bodies[0]).toMatchObject({
      from: 40,
      size: 21,
    })
  })

  it.each<[string, SearchTypes.SearchOptions, string]>([
    ['distinct', { distinct: 'title' }, ''],
    ['vector', { vector }, ''],
    ['hybrid', { vector }, 'shoe'],
    [
      'a sort override',
      { provider_options: { elasticsearch: { sort: ['rank'] } } },
      '',
    ],
  ])('is an offset for %s searches', async (_, options, q) => {
    const { hits, metadata } = await answer(9, { take: 2 }, options, q)
    expect(hits).toHaveLength(2)
    const cursor = metadata.next_cursor
    expect(decode(cursor)).toMatchObject({ k: 'offset', n: 2 })
    const next = await answer(9, { take: 2, cursor }, options, q)
    expect(next.metadata.skip).toBe(2)
    expect(decode(next.metadata.next_cursor).n).toBe(4)
  })

  it('reaches the result window, but offsets end there', async () => {
    const edge = { skip: MAX_WINDOW - 10, take: 10 }
    const distinct = { distinct: 'title' }
    expect((await plan(edge)).bodies[0].size).toBe(10)
    const { hits, metadata } = await answer(10, edge, distinct)
    expect(hits).toHaveLength(10)
    await expect(
      plan({ take: 10, cursor: metadata.next_cursor }, distinct)
    ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
    const after = (await answer(10, edge)).metadata.next_cursor
    expect((await plan({ take: 10, cursor: after })).bodies[0].size).toBe(11)
  })

  it('is ignored when only counts and facets are wanted', async () => {
    const cursor = (await answer(9, { take: 2 })).metadata.next_cursor
    const { bodies } = await plan({ take: 0, cursor })
    expect(bodies[0]).toMatchObject({ from: 0, size: 0 })
    expect(bodies[0]).not.toHaveProperty('search_after')
  })

  it('is not offered when an override sets the page', async () => {
    const options = { provider_options: { elasticsearch: { size: 2 } } }
    const { metadata } = await answer(9, { take: 2 }, options)
    expect(metadata).not.toHaveProperty('next_cursor')
    const cursor = (await answer(9, { take: 2 })).metadata.next_cursor
    await expect(plan({ cursor }, options)).rejects.toThrow('override')
  })
})

describe('cursor validation', () => {
  const first = () =>
    answer(9, { take: 2, order: { rank: 'ASC', title: 'ASC' } }, {}, 'shoe')

  it('rejects a cursor of another search', async () => {
    const cursor = (await first()).metadata.next_cursor
    const order = { rank: 'ASC', title: 'ASC' } as const
    await expect(plan({ cursor, order }, {}, 'shoe')).rejects.toThrow('Invalid')
    for (const args of [
      [{ cursor, order }, {}, 'boot'],
      [{ cursor, order: { title: 'ASC', rank: 'ASC' } }, {}, 'shoe'],
      [{ cursor, order }, { distinct: 'title' }, 'shoe'],
      [{ cursor }, { vector }, 'shoe'],
    ] as Parameters<typeof plan>[])
      await expect(plan(...args)).rejects.toThrow('belongs to another search')
  })

  it('rejects a cursor with skip', async () => {
    const cursor = (await answer(9, { take: 2 })).metadata.next_cursor
    await expect(plan({ skip: 1, cursor })).rejects.toThrow('not both')
  })

  it('rejects anything that is not one of our cursors', async () => {
    const cursor = decode((await answer(9, { take: 2 })).metadata.next_cursor)
    await expect(plan({ cursor: encode(cursor) })).resolves.toBeDefined()
    for (const bad of [
      'garbage',
      encode(null),
      encode([]),
      encode({ ...cursor, v: 2 }),
      encode({ ...cursor, k: 'x' }),
      encode({ ...cursor, n: -1 }),
      encode({ ...cursor, n: '1' }),
      encode({ ...cursor, s: undefined }),
      encode({ ...cursor, s: [1] }),
      encode({ ...cursor, s: [{ a: 1 }, 'p1'] }),
      encode({ ...cursor, s: [1, 'x'.repeat(5000)] }),
    ])
      await expect(plan({ cursor: bad })).rejects.toMatchObject({
        type: MedusaError.Types.INVALID_DATA,
      })
  })
})
