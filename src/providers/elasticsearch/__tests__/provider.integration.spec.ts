import { Client } from '@elastic/elasticsearch'
import { MedusaError } from '@medusajs/framework/utils'
import type { Logger, SearchTypes } from '@medusajs/framework/types'
import { ElasticsearchSearchProviderService } from '../service'
import { wrapElasticsearchError } from '../utils/errors'

const node = process.env.ELASTIC_NODE || 'http://localhost:9200'
const index = `test_esprov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
const client = new Client({ node, requestTimeout: 3000 })
const provider = new ElasticsearchSearchProviderService(
  { logger: console as unknown as Logger },
  {
    config: { node },
    index_settings: { number_of_replicas: 0 },
  }
)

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
  created_at: { type: 'date', filterable: true, sortable: true },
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
      elasticsearch: { settings: { refresh_interval: '1s' } },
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

describe('Elasticsearch provider integration', () => {
  beforeAll(async () => {
    try {
      await client.ping()
      reachable = true
    } catch (error) {
      if (process.env.CI !== undefined) {
        throw new Error(
          `Elasticsearch at ${node} is unreachable in CI: ${String(error)}`
        )
      }
      console.warn(
        `Skipping Elasticsearch integration assertions: no node reachable at ${node}`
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
    await client.close()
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
          provider: 'search-elasticsearch',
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

    it('highlights default and custom field/tag selections', async () => {
      if (!(await ifOnline())) return
      const defaultHighlight = await search({
        q: 'blue',
        search_options: { highlight: true },
      })
      expect(
        defaultHighlight.hits.some((hit) =>
          hit.highlights?.title?.[0]?.includes('<em>')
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

    it('rejects vector, locale, and cursor search options', async () => {
      if (!(await ifOnline())) return
      for (const searchOptions of [
        { vector: { value: [0.1, 0.2] } },
        { locales: ['en'] },
      ]) {
        await expect(
          search({ q: 'blue', search_options: searchOptions })
        ).rejects.toMatchObject({ type: MedusaError.Types.NOT_ALLOWED })
      }
      await expect(
        search({ pagination: { cursor: 'opaque' } })
      ).rejects.toMatchObject({
        type: MedusaError.Types.NOT_ALLOWED,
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
