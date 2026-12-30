import { Client } from '@elastic/elasticsearch'
import { Client as OpenSearchClient } from '@opensearch-project/opensearch'
import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import { createProvider, engine, node } from '../__fixtures__/engine'
import { OpenSearchClientAdapter } from '../../opensearch/client'
import { wrapElasticsearchError } from '../utils/errors'

const index = `test_esprov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
type TestClient = {
  ping: () => Promise<unknown>
  close: () => Promise<void>
  indices: {
    delete: (params: { index: string }) => Promise<unknown>
    getMapping: (params: { index: string }) => Promise<
      Record<
        string,
        {
          mappings: {
            _meta?: Record<string, unknown>
            dynamic?: unknown
            properties?: Record<string, unknown>
          }
        }
      >
    >
    getSettings: (params: {
      index: string
    }) => Promise<Record<string, { settings: Record<string, unknown> }>>
    create: (params: { index: string }) => Promise<unknown>
  }
}
const rawClient =
  engine === 'opensearch'
    ? new OpenSearchClient({ node, requestTimeout: 3000 })
    : new Client({ node, requestTimeout: 3000 })
const openSearchClient =
  engine === 'opensearch'
    ? new OpenSearchClientAdapter(
        { node, requestTimeout: 3000 },
        rawClient as OpenSearchClient
      )
    : undefined
const client = (engine === 'opensearch'
  ? {
      ping: () => openSearchClient!.ping(),
      close: () => openSearchClient!.close(),
      indices: {
        delete: (params: { index: string }) =>
          openSearchClient!.indices.delete(params),
        getMapping: async (params: { index: string }) =>
          openSearchClient!.indices.getMapping(params),
        getSettings: (params: { index: string }) =>
          openSearchClient!.getSettings(params),
        create: (params: { index: string }) =>
          openSearchClient!.indices.create(params),
      },
    }
  : rawClient) as unknown as TestClient
const provider = createProvider()

const fields = {
  id: { type: 'keyword', filterable: true },
  title: { type: 'text', searchable: { weight: 3 }, sortable: true },
  description: { type: 'text', searchable: true },
  handle: { type: 'keyword', filterable: true },
  status: { type: 'keyword', filterable: true, facetable: true },
  price: {
    type: 'float',
    filterable: true,
    sortable: true,
    facetable: { types: ['value', 'range', 'stats'] },
  },
  created_at: {
    type: 'date',
    filterable: true,
    sortable: true,
    facetable: { types: ['range'] },
  },
  tags: { type: 'keyword', array: true, filterable: true, facetable: true },
  categories: {
    type: 'object',
    array: true,
    fields: {
      id: { type: 'keyword', filterable: true },
      name: { type: 'text', searchable: true, facetable: true },
    },
  },
  brand: { type: 'keyword', filterable: true },
  sku: { type: 'keyword', searchable: true },
}

const definition = {
  physical_name: index,
  name: 'integration',
  primary_key: 'id',
  definition_hash: `hash-${index}`,
  settings: {
    typo_tolerance: { enabled: true },
    provider_options: {
      [engine]: { settings: { refresh_interval: '1s' } },
    },
  },
  fields,
} as unknown as SearchTypes.ResolvedSearchIndexDefinition

const documents: SearchTypes.SearchDocument[] = [
  {
    id: 'p1',
    title: 'Blue leather shoe',
    description: 'Comfortable running footwear',
    handle: 'blue-leather-shoe',
    status: 'active',
    price: 25,
    created_at: '2024-01-01T00:00:00.000Z',
    tags: ['blue', 'leather', 'sale'],
    categories: [{ id: 'cat-shoes', name: 'Footwear' }],
    brand: 'acme',
    sku: 'SKU-001',
  },
  {
    id: 'p2',
    title: 'Red running sneaker',
    description: 'Lightweight blue running shoe',
    handle: 'red-running-sneaker',
    status: 'active',
    price: 50,
    created_at: '2024-02-01T00:00:00.000Z',
    tags: ['red', 'sport'],
    categories: [{ id: 'cat-shoes', name: 'Footwear' }],
    brand: 'acme',
    sku: 'SKU-002',
  },
  {
    id: 'p3',
    title: 'Green wool hat',
    description: 'Warm winter cap',
    handle: 'green-wool-hat',
    status: 'draft',
    price: 15,
    created_at: '2024-03-01T00:00:00.000Z',
    tags: ['green', 'winter'],
    categories: [{ id: 'cat-hats', name: 'Apparel' }],
    brand: 'north',
    sku: 'SKU-003',
  },
  {
    id: 'p4',
    title: 'Blue ceramic mug',
    description: 'Handmade coffee cup',
    handle: 'blue-mug',
    status: 'active',
    price: 10,
    created_at: '2024-04-01T00:00:00.000Z',
    tags: ['blue', 'home'],
    categories: [{ id: 'cat-home', name: 'Kitchen' }],
    sku: 'SKU-004',
  },
  {
    id: 'p5',
    title: 'Black running shoe',
    description: 'Trail footwear for sport',
    handle: 'black-running-shoe',
    status: 'archived',
    price: 80,
    created_at: '2024-05-01T00:00:00.000Z',
    tags: ['black', 'sport', 'trail'],
    categories: [{ id: 'cat-shoes', name: 'Athletic' }],
    brand: 'summit',
    sku: 'SKU-005',
  },
  {
    id: 'p6',
    title: 'Yellow cotton shirt',
    description: 'Soft summer apparel',
    handle: 'yellow-cotton-shirt',
    status: 'draft',
    price: 35,
    created_at: '2024-06-01T00:00:00.000Z',
    tags: ['yellow', 'summer'],
    categories: [{ id: 'cat-apparel', name: 'Clothing' }],
    brand: 'north',
    sku: 'SKU-006',
  },
  {
    id: 'p7',
    title: 'Blue running jacket',
    description: 'Waterproof trail layer',
    handle: 'blue-running-jacket',
    status: 'active',
    price: 65,
    created_at: '2024-07-01T00:00:00.000Z',
    tags: ['blue', 'sport', 'outerwear'],
    categories: [{ id: 'cat-apparel', name: 'Clothing' }],
    brand: 'summit',
    sku: 'SKU-007',
  },
  {
    id: 'p8',
    title: 'Leather wallet',
    description: 'Slim card holder',
    handle: 'leather-wallet',
    status: 'archived',
    price: 20,
    created_at: '2024-08-01T00:00:00.000Z',
    tags: ['leather', 'accessories'],
    categories: [{ id: 'cat-accessories', name: 'Wallets' }],
    sku: 'SKU-008',
  },
]

let reachable = false

async function seed() {
  const task = await provider.upsertDocuments({
    index,
    definition,
    documents,
  })
  await provider.waitForTask(task)
}

async function search(input: Partial<SearchTypes.ProviderSearchQuery> = {}) {
  return provider.search({
    index: definition,
    attributes_to_retrieve: ['id', 'title', 'description', 'brand'],
    pagination: { take: 20 },
    ...input,
  } as SearchTypes.ProviderSearchQuery)
}

async function ids(filters: SearchTypes.SearchFilters) {
  const result = await search({ filters })
  return result.hits.map((hit) => hit.id).sort()
}

async function ifOnline() {
  if (!reachable) return false
  return true
}

afterAll(() => client.close())

describe(`${engine === 'opensearch' ? 'OpenSearch' : 'Elasticsearch'} provider integration`, () => {
  beforeAll(async () => {
    try {
      await client.ping()
      reachable = true
    } catch (error) {
      if (process.env.CI !== undefined) {
        throw new Error(
          `Search engine at ${node} is unreachable in CI: ${String(error)}`
        )
      }
      console.warn(
        `Skipping search integration assertions: no node reachable at ${node}`
      )
      reachable = false
      return
    }
    await provider.upsertIndex({ index: definition })
    await seed()
  }, 30000)

  afterAll(async () => {
    if (reachable) {
      try {
        await client.indices.delete({ index })
      } catch {
        /* Index may already have been deleted. */
      }
    }
  }, 30000)

  describe('index lifecycle and listing', () => {
    it('creates expected mappings and applies provider settings', async () => {
      if (!(await ifOnline())) return
      const mappings = await client.indices.getMapping({ index })
      const response = mappings[index]!
      expect(response.mappings._meta).toMatchObject({
        medusa_search: true,
        definition_hash: definition.definition_hash,
      })
      expect(String(response.mappings.dynamic)).toBe('false')
      const keyword = { fields: { keyword: { type: 'keyword' } } }
      expect(response.mappings).toMatchObject({
        properties: {
          title: keyword,
          categories: { properties: { name: keyword } },
        },
      })
      const settingsByIndex = await client.indices.getSettings({ index })
      expect(settingsByIndex[index]?.settings).toMatchObject({
        index: { number_of_replicas: '0', refresh_interval: '1s' },
      })
    })

    it('keeps documents for an unchanged hash and recreates for a changed hash', async () => {
      if (!(await ifOnline())) return
      await provider.upsertIndex({ index: definition })
      expect(await ids({ status: 'active' })).toHaveLength(4)

      await provider.upsertIndex({
        index: {
          ...definition,
          definition_hash: `${definition.definition_hash}-changed`,
        },
      })
      const mappings = await client.indices.getMapping({ index })
      const mapping = mappings[index]!
      expect(mapping.mappings._meta?.definition_hash).toBe(
        `${definition.definition_hash}-changed`
      )
      expect((await search()).hits).toHaveLength(0)
      await provider.upsertIndex({ index: definition })
      await seed()
    })

    it('lists only Medusa indexes with the provider id and document count', async () => {
      if (!(await ifOnline())) return
      const rawIndex = `${index}_raw`
      await client.indices.create({ index: rawIndex })
      try {
        const found = (await provider.listIndexes()).find(
          (entry) => entry.name === index
        )
        expect(found).toEqual({
          name: index,
          provider: `search-${engine}`,
          document_count: documents.length,
        })
        expect(
          (await provider.listIndexes()).some(
            (entry) => entry.name === rawIndex
          )
        ).toBe(false)
      } finally {
        await client.indices.delete({ index: rawIndex })
      }
    })
  })

  describe('filters', () => {
    it('supports shorthand values, array membership, null, and scalar operators', async () => {
      if (!(await ifOnline())) return
      expect(await ids({ status: 'draft' })).toEqual(['p3', 'p6'])
      expect(await ids({ status: ['active', 'archived'] })).toEqual([
        'p1',
        'p2',
        'p4',
        'p5',
        'p7',
        'p8',
      ])
      expect(await ids({ tags: 'sale' })).toEqual(['p1'])
      expect(await ids({ brand: null })).toEqual(['p4', 'p8'])
      expect(await ids({ status: { $eq: 'active' } })).toEqual([
        'p1',
        'p2',
        'p4',
        'p7',
      ])
      expect(await ids({ status: { $ne: 'active' } })).toEqual([
        'p3',
        'p5',
        'p6',
        'p8',
      ])
      expect(await ids({ brand: { $ne: 'acme' } })).toEqual([
        'p3',
        'p4',
        'p5',
        'p6',
        'p7',
        'p8',
      ])
      expect(await ids({ status: { $in: ['draft', 'archived'] } })).toEqual([
        'p3',
        'p5',
        'p6',
        'p8',
      ])
      expect(await ids({ status: { $nin: ['draft', 'archived'] } })).toEqual([
        'p1',
        'p2',
        'p4',
        'p7',
      ])
    })

    it('supports numeric and date ranges with all four comparison operators', async () => {
      if (!(await ifOnline())) return
      expect(await ids({ price: { $gt: 50 } })).toEqual(['p5', 'p7'])
      expect(await ids({ price: { $gte: 50 } })).toEqual(['p2', 'p5', 'p7'])
      expect(await ids({ price: { $lt: 20 } })).toEqual(['p3', 'p4'])
      expect(await ids({ price: { $lte: 20 } })).toEqual(['p3', 'p4', 'p8'])
      expect(
        await ids({ created_at: { $gt: '2024-06-01T00:00:00.000Z' } })
      ).toEqual(['p7', 'p8'])
      expect(
        await ids({ created_at: { $gte: '2024-06-01T00:00:00.000Z' } })
      ).toEqual(['p6', 'p7', 'p8'])
      expect(
        await ids({ created_at: { $lt: '2024-03-01T00:00:00.000Z' } })
      ).toEqual(['p1', 'p2'])
      expect(
        await ids({ created_at: { $lte: '2024-03-01T00:00:00.000Z' } })
      ).toEqual(['p1', 'p2', 'p3'])
    })

    it('supports exists, array containment, and overlap', async () => {
      if (!(await ifOnline())) return
      expect(await ids({ brand: { $exists: true } })).toEqual([
        'p1',
        'p2',
        'p3',
        'p5',
        'p6',
        'p7',
      ])
      expect(await ids({ brand: { $exists: false } })).toEqual(['p4', 'p8'])
      expect(await ids({ tags: { $contains: ['blue', 'sport'] } })).toEqual([
        'p7',
      ])
      expect(await ids({ tags: { $overlaps: ['winter', 'sale'] } })).toEqual([
        'p1',
        'p3',
      ])
    })

    it('supports case-sensitive prefixes, SQL-like wildcards, and nested paths', async () => {
      if (!(await ifOnline())) return
      expect(await ids({ handle: { $prefix: 'blue-' } })).toEqual([
        'p1',
        'p4',
        'p7',
      ])
      expect(await ids({ handle: { $prefix: 'Blue-' } })).toEqual([])
      expect(await ids({ handle: { $like: '%running-sneaker' } })).toEqual([
        'p2',
      ])
      expect(await ids({ handle: { $like: 'blue-%shoe' } })).toEqual(['p1'])
      expect(await ids({ handle: { $like: 'Blue-%shoe' } })).toEqual([])
      expect(await ids({ handle: { $like: 'blue-_ug' } })).toEqual(['p4'])
      expect(await ids({ 'categories.id': 'cat-shoes' })).toEqual([
        'p1',
        'p2',
        'p5',
      ])
    })

    it('supports boolean filter trees and rejects invalid fields and array ranges', async () => {
      if (!(await ifOnline())) return
      expect(
        await ids({ $and: [{ status: 'active' }, { price: { $gte: 50 } }] })
      ).toEqual(['p2', 'p7'])
      expect(
        await ids({ $or: [{ status: 'draft' }, { brand: 'summit' }] })
      ).toEqual(['p3', 'p5', 'p6', 'p7'])
      expect(await ids({ $not: { status: 'active' } })).toEqual([
        'p3',
        'p5',
        'p6',
        'p8',
      ])
      await expect(
        search({ filters: { unknown_field: 'x' } })
      ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
      await expect(
        search({ filters: { tags: { $gt: 'blue' } } })
      ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
    })
  })

  describe('text search', () => {
    it('supports all, any, and last-term prefix matching', async () => {
      if (!(await ifOnline())) return
      expect(
        (await search({ q: 'blue running' })).hits.map((h) => h.id).sort()
      ).toEqual(['p1', 'p2', 'p7'])
      expect(
        (
          await search({
            q: 'blue running',
            search_options: { match_strategy: 'any' },
          })
        ).hits.length
      ).toBeGreaterThan(2)
      const last = await search({
        q: 'blue run',
        search_options: {
          match_strategy: 'last',
          attributes_to_search_on: ['title'],
        },
      })
      expect(last.hits.map((hit) => hit.id)).toContain('p7')
    })

    it('honors typo tolerance switches and searchable field restrictions', async () => {
      if (!(await ifOnline())) return
      expect((await search({ q: 'runnning' })).hits.length).toBeGreaterThan(0)
      expect(
        (
          await search({
            q: 'runnning',
            search_options: { typo_tolerance: false },
          })
        ).hits
      ).toHaveLength(0)
      expect(
        (
          await search({
            q: 'waterproof',
            search_options: { attributes_to_search_on: ['title'] },
          })
        ).hits
      ).toHaveLength(0)
      expect(
        (
          await search({
            q: 'waterproof',
            search_options: { attributes_to_search_on: ['description'] },
          })
        ).hits.map((hit) => hit.id)
      ).toEqual(['p7'])
      const noIndexTypos = {
        ...definition,
        settings: {
          ...definition.settings,
          typo_tolerance: { enabled: false },
        },
      }
      const result = await provider.search({
        index: noIndexTypos,
        q: 'runnning',
        attributes_to_retrieve: ['id'],
        search_options: { typo_tolerance: true },
      } as SearchTypes.ProviderSearchQuery)
      expect(result.hits).toHaveLength(0)
    })

    it('uses field weights for ranking and combines text with filters', async () => {
      if (!(await ifOnline())) return
      const ranked = await search({ q: 'shoe' })
      expect(
        ranked.hits
          .slice(0, 2)
          .map((hit) => hit.id)
          .sort()
      ).toEqual(['p1', 'p5'])
      expect(
        (
          await search({ q: 'blue running', filters: { status: 'active' } })
        ).hits
          .map((hit) => hit.id)
          .sort()
      ).toEqual(['p1', 'p2', 'p7'])
    })
  })

  describe('pagination, sorting, and counts', () => {
    it('paginates and sorts by numeric, text, and relevance fields', async () => {
      if (!(await ifOnline())) return
      const page = await search({
        pagination: { skip: 2, take: 3, order: { price: 'ASC' } },
      })
      expect(page.hits.map((hit) => hit.id)).toEqual(['p8', 'p1', 'p6'])
      expect(
        (
          await search({ pagination: { take: 3, order: { price: 'DESC' } } })
        ).hits.map((hit) => hit.id)
      ).toEqual(['p5', 'p7', 'p2'])
      const title = await search({
        pagination: { take: 8, order: { title: 'ASC' } },
      })
      expect(title.hits[0].document.title).toBe('Black running shoe')
      const scored = await search({
        q: 'blue',
        pagination: { take: 5, order: { _score: 'DESC' } },
      })
      expect(scored.hits.length).toBeGreaterThan(0)
    })

    it('returns exact totals and null count for count none', async () => {
      if (!(await ifOnline())) return
      expect(
        (await search({ search_options: { count: 'exact' } })).metadata.count
      ).toBe(8)
      expect(
        (await search({ search_options: { count: 'none' } })).metadata.count
      ).toBeNull()
    })
  })

  describe('facets and highlighting', () => {
    it('returns value, numeric range, stats, and nested value facets', async () => {
      if (!(await ifOnline())) return
      const result = await search({
        search_options: {
          facets: [
            { field: 'status', limit: 2, sort: 'alpha' },
            {
              field: 'price',
              type: 'range',
              ranges: [
                { key: 'under-20', to: 20 },
                { key: '20-50', from: 20, to: 50 },
                { key: '50-plus', from: 50 },
              ],
            },
            { field: 'categories.name', limit: 10, sort: 'alpha' },
          ],
        },
      })
      expect(result.facets?.status).toMatchObject({
        type: 'value',
        values: [
          { value: 'active', count: 4 },
          { value: 'archived', count: 2 },
        ],
      })
      expect(result.facets?.price).toMatchObject({
        type: 'range',
        ranges: [
          { key: 'under-20', count: 2 },
          { key: '20-50', count: 3 },
          { key: '50-plus', count: 3 },
        ],
      })
      const stats = await search({
        search_options: { facets: [{ field: 'price', type: 'stats' }] },
      })
      expect(stats.facets?.price).toMatchObject({
        type: 'stats',
        min: 10,
        max: 80,
        count: 8,
      })
      const categoryFacet = result.facets?.['categories.name']
      expect(
        categoryFacet?.type === 'value' ? categoryFacet.values : undefined
      ).toEqual([
        { value: 'Apparel', count: 1 },
        { value: 'Athletic', count: 1 },
        { value: 'Clothing', count: 2 },
        { value: 'Footwear', count: 2 },
        { value: 'Kitchen', count: 1 },
        { value: 'Wallets', count: 1 },
      ])
    })

    it('keeps the order and bounds of the requested ranges', async () => {
      if (!(await ifOnline())) return
      const result = await search({
        search_options: {
          facets: [
            {
              field: 'price',
              type: 'range',
              ranges: [{ from: 50 }, { to: 20 }, { from: 20, to: 50 }],
            },
            {
              field: 'created_at',
              type: 'range',
              ranges: [
                { to: '2024-06-01T00:00:00.000Z' },
                { from: '2024-06-01T00:00:00.000Z' },
              ],
            },
          ],
        },
      })
      expect(result.facets?.price).toEqual({
        type: 'range',
        ranges: [
          { key: '50-*', from: 50, count: 3 },
          { key: '*-20', to: 20, count: 2 },
          { key: '20-50', from: 20, to: 50, count: 3 },
        ],
      })
      const dates = result.facets?.created_at
      const counts =
        dates?.type === 'range' ? dates.ranges.map((r) => r.count) : []
      expect(counts).toHaveLength(2)
      expect(counts[0]).toBeGreaterThan(0)
      expect(counts[0] + counts[1]).toBe(8)
    })

    it.each([
      ['wear', ['Footwear']],
      ['CLOTH', ['Clothing']],
      ['foot', ['Footwear']],
      // Special characters of the engines' regular expressions.
      ['<1-9>', []],
      ['"&@#~.*', []],
      // Too long for the engines' regular expressions, unless it is cut.
      ['clothing'.repeat(200), []],
      ['𐐨'.repeat(300), []],
    ])('searches facet values for %s in any case', async (query, expected) => {
      if (!(await ifOnline())) return
      const result = await search({
        search_options: { facets: [{ field: 'categories.name', query }] },
      })
      const facet = result.facets?.['categories.name']
      expect(
        facet?.type === 'value' ? facet.values.map((v) => v.value) : undefined
      ).toEqual(expected)
    })

    it('highlights default and custom field/tag selections', async () => {
      if (!(await ifOnline())) return
      const defaultHighlight = await search({
        q: 'blue',
        search_options: { highlight: true },
      })
      expect(
        defaultHighlight.hits.some((hit) =>
          hit.highlights?.title?.[0]?.includes('<mark>')
        )
      ).toBe(true)
      const custom = await search({
        q: 'blue',
        search_options: {
          highlight: {
            fields: ['title'],
            pre_tag: '<strong>',
            post_tag: '</strong>',
          },
        },
      })
      expect(custom.hits[0].highlights?.title?.[0]).toContain('<strong>')
      expect(custom.hits[0].highlights?.title?.[0]).toContain('</strong>')
    })
  })

  describe('other search options', () => {
    it('collapses distinct brands, includes scores, and applies minimum score', async () => {
      if (!(await ifOnline())) return
      const distinct = await search({ search_options: { distinct: 'brand' } })
      const brands = distinct.hits.map((hit) => hit.document.brand)
      expect(new Set(brands).size).toBe(brands.length)
      expect(brands).toHaveLength(4)
      const scored = await search({
        q: 'blue',
        search_options: { include_score: true },
      })
      expect(typeof scored.hits[0].score).toBe('number')
      expect(
        (await search({ q: 'blue', search_options: { min_score: 10000 } })).hits
      ).toHaveLength(0)
    })

    it('projects only requested source fields', async () => {
      if (!(await ifOnline())) return
      const result = await search({ attributes_to_retrieve: ['id', 'title'] })
      expect(Object.keys(result.hits[0].document).sort()).toEqual([
        'id',
        'title',
      ])
    })

    it('returns searchMany responses in input order', async () => {
      if (!(await ifOnline())) return
      const results = await provider.searchMany([
        {
          index: definition,
          q: 'wallet',
          attributes_to_retrieve: ['id'],
          pagination: { take: 5 },
          search_options: {},
        },
        {
          index: definition,
          filters: { status: 'draft' },
          attributes_to_retrieve: ['id'],
          pagination: { take: 5 },
          search_options: {},
        },
      ])
      expect(results.map((result) => result.hits.map((hit) => hit.id))).toEqual(
        [['p8'], ['p3', 'p6']]
      )
    })

    it('rejects vector search without a vector field, locales, and cursors', async () => {
      if (!(await ifOnline())) return
      for (const searchOptions of [
        { vector: { value: [0.1, 0.2] } },
        { locales: ['en'] }, // This index declares no locales.
      ]) {
        await expect(
          search({ q: 'blue', search_options: searchOptions })
        ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
      }
      await expect(
        search({ pagination: { cursor: 'garbage' } })
      ).rejects.toMatchObject({
        type: MedusaError.Types.INVALID_DATA,
      })
    })
  })

  describe('document deletion and error wrapping', () => {
    it('deletes by ids and by non-id filters, then clears the index', async () => {
      if (!(await ifOnline())) return
      await provider.deleteDocuments({
        index,
        filters: { id: ['p1', 'p2'] },
      })
      expect(await ids({ status: 'active' })).toEqual(['p4', 'p7'])
      await provider.deleteDocuments({
        index,
        filters: { status: 'draft' },
      })
      expect(await ids({ status: 'draft' })).toEqual([])
      await seed()
      await provider.clearIndex({ index })
      expect((await search()).hits).toHaveLength(0)
    })

    it('preserves a 429 status when wrapping Elasticsearch errors', () => {
      expect(() =>
        wrapElasticsearchError({ statusCode: 429, message: 'x' })
      ).toThrow(expect.objectContaining({ status: 429 }))
    })
  })
})

describe('vector and hybrid search integration', () => {
  const vectorIndex = `${index}_vector`
  const concepts = ['cat', 'dog', 'shoe', 'mug']
  // Counts concept words; a number in the text moves the vector a little.
  const embedder = jest.fn(async (text: string) => {
    const shift = Number(text.match(/\d+/)?.[0] ?? 0)
    return concepts.map(
      (word, i) =>
        0.01 + text.split(word).length - 1 + ((shift * (i + 3)) % 7) / 100
    )
  })
  const vectorProvider = createProvider({ embedder })
  const vectorDefinition = {
    physical_name: vectorIndex,
    name: 'vector-integration',
    primary_key: 'id',
    definition_hash: `hash-${vectorIndex}`,
    settings: { typo_tolerance: { enabled: false } },
    fields: {
      id: { type: 'keyword', filterable: true },
      title: { type: 'text', searchable: true, sortable: true },
      group: { type: 'keyword', facetable: true, filterable: true },
      embedding: { type: 'vector', dimensions: 4, embed: true },
    },
  } as unknown as SearchTypes.ResolvedSearchIndexDefinition
  // 300 cats crowd the space around "cat"; the few other documents are only
  // reachable when filters apply before the nearest-neighbour cut.
  const vectorDocuments: SearchTypes.SearchDocument[] = [
    ...Array.from({ length: 300 }, (_, i) => ({
      id: `cat-${String(i).padStart(3, '0')}`,
      title: `Whiskers ${i}`,
      group: 'animal',
      embedding: `cat ${i % 100}`,
    })),
    { id: 'dog', title: 'Barker', group: 'pet', embedding: 'dog' },
    { id: 'shoe', title: 'Sneaker', group: 'wear', embedding: 'shoe' },
    { id: 'boot', title: 'Boot', group: 'wear', embedding: 'shoe shoe dog' },
    { id: 'mug', title: 'Cup for a sneaker', group: 'home', embedding: 'mug' },
    { id: 'blank', title: 'Sneaker laces', group: 'wear', embedding: '  ' },
  ]
  const query = (
    input: Partial<SearchTypes.ProviderSearchQuery> = {}
  ): SearchTypes.ProviderSearchQuery =>
    ({
      index: vectorDefinition,
      attributes_to_retrieve: ['title', 'group'],
      ...input,
    }) as SearchTypes.ProviderSearchQuery
  const run = (input: Partial<SearchTypes.ProviderSearchQuery>) =>
    vectorProvider.search(query(input))
  const ids = (result: SearchTypes.SearchResult) =>
    result.hits.map((hit) => hit.id)
  let online = false

  beforeAll(async () => {
    online = await ifOnline()
    if (!online) return
    await vectorProvider.upsertIndex({ index: vectorDefinition })
    const task = await vectorProvider.upsertDocuments({
      index: vectorIndex,
      definition: vectorDefinition,
      documents: vectorDocuments,
    })
    await vectorProvider.waitForTask(task)
  })

  afterAll(async () => {
    if (online) await vectorProvider.deleteIndex({ index: vectorIndex })
  })

  it('embeds each distinct text once when indexing', () => {
    if (!online) return
    const calls = embedder.mock.calls.map(([text]) => text)
    expect(calls).toHaveLength(104)
    expect(new Set(calls).size).toBe(104)
  })

  it('finds the nearest documents by text and by vector', async () => {
    if (!online) return
    const byText = await run({
      search_options: { vector: { query: 'shoe' }, include_score: true },
      pagination: { take: 2 },
    })
    expect(ids(byText)).toEqual(['shoe', 'boot'])
    expect(byText.hits[0].score).toBeGreaterThan(byText.hits[1].score!)
    expect(byText.hits[0].document).toEqual({ title: 'Sneaker', group: 'wear' })
    const byVector = await run({
      search_options: { vector: { field: 'embedding', value: [0, 0, 0, 1] } },
      pagination: { take: 1 },
    })
    expect(ids(byVector)).toEqual(['mug'])
  })

  it('applies filters before picking the nearest documents', async () => {
    if (!online) return
    const result = await run({
      search_options: { vector: { query: 'cat' } },
      filters: { group: { $in: ['wear', 'home'] } },
    })
    expect(ids(result).sort()).toEqual(['boot', 'mug', 'shoe'])
    expect(result.metadata.count).toBe(3)
  })

  it('balances keyword and vector rankings with semantic_ratio', async () => {
    if (!online) return
    const ranked = async (semantic_ratio?: number) =>
      ids(
        await run({
          q: 'sneaker',
          filters: { group: { $ne: 'animal' } },
          search_options: { vector: { query: 'dog', semantic_ratio } },
        })
      )
    // "boot" only matches by meaning, "blank" only by keyword.
    const order = async (ratio: number) =>
      (await ranked(ratio)).filter((id) => id === 'boot' || id === 'blank')
    expect(await order(0.9)).toEqual(['boot', 'blank'])
    expect(await order(0.1)).toEqual(['blank', 'boot'])
    expect(await ranked()).toEqual(await ranked(0.5))
    expect(await ranked(0)).toEqual(
      ids(await run({ q: 'sneaker', filters: { group: { $ne: 'animal' } } }))
    )
    // Without a text query there is nothing to balance.
    const options = { vector: { query: 'dog', semantic_ratio: 0.2 } }
    const noText = await run({
      search_options: { ...options, distinct: 'group', min_score: 0.7 },
    })
    expect(ids(noText)).toEqual(['dog', 'boot'])
  })

  it('finds documents without a vector by keyword only', async () => {
    if (!online) return
    const hybrid = await run({
      q: 'laces',
      search_options: { vector: { query: 'mug' }, highlight: true },
      pagination: { take: 5 },
    })
    expect(ids(hybrid).slice(0, 2).sort()).toEqual(['blank', 'mug'])
    const blank = hybrid.hits.find((hit) => hit.id === 'blank')
    expect(blank?.highlights?.title).toEqual(['Sneaker <mark>laces</mark>'])
    const vector = await run({
      search_options: { vector: { query: 'mug' } },
      filters: { group: 'wear' },
    })
    expect(ids(vector)).not.toContain('blank')
  })

  it('counts and facets every match, not only the candidates', async () => {
    if (!online) return
    const groups = (result: SearchTypes.SearchResult) =>
      Object.fromEntries(
        (
          result.facets?.group as Extract<
            SearchTypes.SearchFacetResult,
            { type: 'value' }
          >
        ).values.map(({ value, count }) => [value, count])
      )
    const vector = await run({
      search_options: { vector: { query: 'cat' }, facets: ['group'] },
      pagination: { take: 1 },
    })
    expect(vector.metadata.count).toBe(304)
    expect(groups(vector)).toEqual({ animal: 300, wear: 2, home: 1, pet: 1 })
    const facetsOnly = await run({
      q: 'sneaker',
      search_options: { vector: { query: 'cat' }, facets: ['group'] },
      pagination: { take: 0 },
    })
    expect(facetsOnly.hits).toEqual([])
    expect(facetsOnly.metadata.count).toBe(305)
    expect(groups(facetsOnly).wear).toBe(3)
    const uncounted = await run({
      search_options: { vector: { query: 'cat' }, count: 'none' },
      pagination: { take: 0 },
    })
    expect(uncounted.metadata).toMatchObject({
      count: null,
      processing_time_ms: 0,
    })
  })

  it.each([undefined, 'sneaker'])(
    'returns one hit per distinct value (q: %s)',
    async (q) => {
      if (!online) return
      const result = await run({
        q,
        search_options: { vector: { query: 'shoe' }, distinct: 'group' },
        filters: { group: { $ne: 'animal' } },
      })
      expect(result.hits.map((hit) => hit.document.group).sort()).toEqual([
        'home',
        'pet',
        'wear',
      ])
      expect(result.metadata.count).toBe(3)
    }
  )

  it.each([undefined, 'whiskers'])(
    'pages without repeating or skipping hits (q: %s)',
    async (q) => {
      if (!online) return
      const seen: string[] = []
      for (let skip = 0; skip < 50; skip += 10)
        seen.push(
          ...ids(
            await run({
              q,
              search_options: { vector: { query: 'cat' } },
              pagination: { skip, take: 10 },
            })
          )
        )
      const whole = await run({
        q,
        search_options: { vector: { query: 'cat' } },
        pagination: { take: 50 },
      })
      expect(new Set(seen).size).toBe(50)
      expect(seen).toEqual(ids(whole))
    }
  )

  it.each([undefined, 'group'])(
    'pages a hybrid search to the end with a cursor (distinct: %s)',
    async (distinct) => {
      if (!online) return
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const result = await run({
          q: 'whiskers',
          search_options: { vector: { query: 'cat 7' }, distinct },
          pagination: { take: distinct ? 1 : 35, cursor },
        })
        seen.push(...ids(result))
        cursor = result.metadata.next_cursor
      } while (cursor)
      expect(new Set(seen).size).toBe(seen.length)
      if (!distinct) expect(seen).toHaveLength(304)
    }
  )

  it.each([undefined, 'whiskers'])(
    'orders by ascending score without a cursor (q: %s)',
    async (q) => {
      if (!online) return
      const { hits, metadata } = await run({
        q,
        search_options: { vector: { query: 'cat 7' }, include_score: true },
        pagination: { take: 120, order: { _score: 'ASC' } },
      })
      const scores = hits.map((hit) => hit.score!)
      expect(scores).toHaveLength(120)
      expect(scores).toEqual([...scores].sort((a, b) => a - b))
      expect(metadata).not.toHaveProperty('next_cursor')
    }
  )

  it('highlights every hybrid hit that the keywords found', async () => {
    if (!online) return
    const { hits } = await run({
      q: 'whiskers',
      search_options: { vector: { query: 'cat 7' }, highlight: true },
      pagination: { take: 300 },
    })
    const cats = hits.filter((hit) => hit.id.startsWith('cat-'))
    expect(cats.length).toBeGreaterThan(200)
    for (const cat of cats) expect(cat.highlights?.title).toHaveLength(1)
  })

  it('answers mixed batches like single searches, embedding a query once', async () => {
    if (!online) return
    const inputs = [
      query({ q: 'sneaker' }),
      query({ search_options: { vector: { query: 'shoe' } } }),
      query({ q: 'sneaker', search_options: { vector: { query: 'shoe' } } }),
    ]
    const single = await Promise.all(
      inputs.map((input) => vectorProvider.search(input))
    )
    embedder.mockClear()
    const many = await vectorProvider.searchMany(inputs)
    expect(many.map(ids)).toEqual(single.map(ids))
    expect(many.map((result) => result.metadata.count)).toEqual(
      single.map((result) => result.metadata.count)
    )
    expect(embedder).toHaveBeenCalledTimes(1)
  })
})

describe('cursor pagination integration', () => {
  const cursorIndex = `${index}_cursor`
  const cursorDefinition = {
    physical_name: cursorIndex,
    name: 'cursor-integration',
    primary_key: 'id',
    definition_hash: `hash-${cursorIndex}`,
    settings: {},
    fields: {
      // Not sortable, like the primary keys of the product and category index.
      id: { type: 'keyword', filterable: true },
      title: { type: 'text', searchable: true, sortable: true },
      created_at: { type: 'date', sortable: true },
      rank: { type: 'integer', sortable: true },
      price: { type: 'float', sortable: true },
      active: { type: 'boolean', sortable: true },
      group: { type: 'keyword', filterable: true, facetable: true },
      embedding: { type: 'vector', dimensions: 2 },
    },
  } as unknown as SearchTypes.ResolvedSearchIndexDefinition
  const cursorDocuments = Array.from({ length: 25 }, (_, i) => ({
    id: `cursor-${String(i).padStart(2, '0')}`,
    ...(i % 7 === 0 ? {} : { title: `Title ${i % 4}` }),
    ...(i % 6 === 0
      ? {}
      : { created_at: `2024-01-${String((i % 20) + 1).padStart(2, '0')}` }),
    ...(i % 5 === 0 ? {} : { rank: i % 3 }),
    ...(i % 4 === 0 ? {} : { price: i % 2 ? 1.5 : 2.5 }),
    ...(i % 3 === 0 ? {} : { active: i % 2 === 0 }),
    group: `group-${i % 8}`,
    embedding: i % 2 ? [1, 0] : [0, 1],
  })) as SearchTypes.SearchDocument[]
  let online = false

  const run = (rest: Partial<SearchTypes.ProviderSearchQuery> = {}) =>
    provider.search({
      index: cursorDefinition,
      attributes_to_retrieve: ['id', 'title'],
      pagination: { take: 100 },
      ...rest,
    } as SearchTypes.ProviderSearchQuery)

  const walk = async (rest: Partial<SearchTypes.ProviderSearchQuery>) => {
    const ids: string[] = []
    let cursor: string | undefined
    do {
      const result = await run({
        ...rest,
        pagination: { ...(rest.pagination ?? {}), take: 4, cursor },
      })
      ids.push(...result.hits.map((hit) => hit.id))
      cursor = result.metadata.next_cursor
    } while (cursor)
    return ids
  }

  beforeAll(async () => {
    if (!(await ifOnline())) return
    online = true
    await provider.upsertIndex({ index: cursorDefinition })
    const task = await provider.upsertDocuments({
      index: cursorIndex,
      definition: cursorDefinition,
      documents: cursorDocuments,
    })
    await provider.waitForTask(task)
  }, 30000)

  afterAll(async () => {
    if (online) await client.indices.delete({ index: cursorIndex })
  }, 30000)

  it.each([
    ['default relevance', {}],
    ['date ascending', { pagination: { order: { created_at: 'ASC' } } }],
    ['date descending', { pagination: { order: { created_at: 'DESC' } } }],
    ['integer ascending', { pagination: { order: { rank: 'ASC' } } }],
    ['integer descending', { pagination: { order: { rank: 'DESC' } } }],
    ['float ascending', { pagination: { order: { price: 'ASC' } } }],
    ['float descending', { pagination: { order: { price: 'DESC' } } }],
    ['boolean ascending', { pagination: { order: { active: 'ASC' } } }],
    ['boolean descending', { pagination: { order: { active: 'DESC' } } }],
    ['title ascending', { pagination: { order: { title: 'ASC' } } }],
    ['title descending', { pagination: { order: { title: 'DESC' } } }],
    [
      'two field order',
      { pagination: { order: { rank: 'ASC', title: 'DESC' } } },
    ],
    ['distinct', { search_options: { distinct: 'group' } }],
    [
      'vector',
      { search_options: { vector: { field: 'embedding', value: [1, 0] } } },
    ],
    [
      'hybrid',
      {
        q: 'Title',
        search_options: {
          vector: { field: 'embedding', value: [1, 0], semantic_ratio: 0.5 },
        },
      },
    ],
  ] as [string, Partial<SearchTypes.ProviderSearchQuery>][])(
    '%s pages without gaps or repeats',
    async (_, rest) => {
      if (!online) return
      const whole = await run({
        ...rest,
        pagination: { ...rest.pagination, take: 100 },
      })
      expect(whole.metadata.next_cursor).toBeUndefined()
      const paged = await walk(rest)
      expect(paged).toEqual(whole.hits.map((hit) => hit.id))
      expect(new Set(paged).size).toBe(paged.length)
      expect(paged.length).toBeGreaterThan(4)
    }
  )

  it('continues from a skipped page and reports the position', async () => {
    if (!online) return
    const order = { title: 'ASC' } as const
    const all = (await run({ pagination: { take: 100, order } })).hits
    const skipped = await run({ pagination: { skip: 8, take: 4, order } })
    expect(skipped.hits).toEqual(all.slice(8, 12))
    const next = await run({
      pagination: { take: 4, order, cursor: skipped.metadata.next_cursor },
    })
    expect(next.hits).toEqual(all.slice(12, 16))
    expect(next.metadata).toMatchObject({ skip: 12, take: 4, count: 25 })
  })

  it('keeps counts, facets and searchMany working with a cursor', async () => {
    if (!online) return
    const first = await run({ pagination: { take: 4 } })
    const cursor = first.metadata.next_cursor
    const query = (take: number) =>
      ({
        index: cursorDefinition,
        attributes_to_retrieve: ['id'],
        pagination: { skip: 0, take, cursor },
        search_options: { facets: ['group'] },
      }) as unknown as SearchTypes.ProviderSearchQuery
    const [page, facetsOnly] = await provider.searchMany([query(4), query(0)])
    expect(page.hits).toHaveLength(4)
    expect(facetsOnly.hits).toHaveLength(0)
    expect(facetsOnly.metadata.next_cursor).toBeUndefined()
    expect(facetsOnly.metadata.count).toBe(25)
    expect(facetsOnly.facets).toEqual(page.facets)
  })

  it('pages past 10,000 results with search_after', async () => {
    if (!online) return
    const largeIndex = `${cursorIndex}_large`
    const largeDefinition = {
      ...cursorDefinition,
      physical_name: largeIndex,
      fields: { id: { type: 'keyword', filterable: true } },
    } as unknown as SearchTypes.ResolvedSearchIndexDefinition
    await provider.upsertIndex({ index: largeDefinition })
    try {
      for (let start = 0; start < 10050; start += 1000) {
        const documents = Array.from(
          { length: Math.min(1000, 10050 - start) },
          (_, offset) => ({
            id: `large-${String(start + offset).padStart(5, '0')}`,
          })
        ) as SearchTypes.SearchDocument[]
        const task = await provider.upsertDocuments({
          index: largeIndex,
          definition: largeDefinition,
          documents,
        })
        await provider.waitForTask(task)
      }
      const ids: string[] = []
      let cursor: string | undefined
      do {
        const result = await provider.search({
          index: largeDefinition,
          attributes_to_retrieve: ['id'],
          pagination: { take: 1000, cursor },
        } as SearchTypes.ProviderSearchQuery)
        ids.push(...result.hits.map((hit) => hit.id))
        cursor = result.metadata.next_cursor
      } while (cursor)
      expect(ids).toHaveLength(10050)
      expect(new Set(ids).size).toBe(10050)

      // The last page that `skip` can reach still works, and leads on.
      const page = (
        pagination: SearchTypes.SearchPagination,
        distinct?: string
      ) =>
        provider.search({
          index: largeDefinition,
          attributes_to_retrieve: ['id'],
          pagination,
          search_options: { distinct },
        } as SearchTypes.ProviderSearchQuery)
      const last = await page({ skip: 9990, take: 10 })
      expect(last.hits.map((hit) => hit.id)).toEqual(ids.slice(9990, 10000))
      const beyond = await page({
        take: 10,
        cursor: last.metadata.next_cursor,
      })
      expect(beyond.hits.map((hit) => hit.id)).toEqual(ids.slice(10000, 10010))

      // Medusa counts disjunctive facets with the cursor of the page.
      const counted = await page({
        take: 0,
        cursor: beyond.metadata.next_cursor,
      })
      expect(counted.metadata.count).toBe(10050)

      // Distinct results are paged by offset, which ends there.
      const distinct = await page({ skip: 9990, take: 10 }, 'id')
      expect(distinct.hits).toHaveLength(10)
      await expect(
        page({ take: 10, cursor: distinct.metadata.next_cursor }, 'id')
      ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
    } finally {
      await client.indices.delete({ index: largeIndex })
    }
  }, 120000)
})
