import { Client } from '@elastic/elasticsearch'
import ElasticsearchModuleService from '../modules/elasticsearch/service'

const TEST_INDEX = 'test_products'
const TEST_CATEGORIES_INDEX = 'test_categories'
const DEFAULT_TEST_INDEXES = ['products', 'categories']

describe('ElasticsearchModuleService', () => {
  let service: ElasticsearchModuleService
  let client: Client
  let preexistingDefaultIndexes: string[] = []

  beforeAll(async () => {
    const options = {
      config: {
        node: process.env.ELASTIC_NODE || 'http://localhost:9200',
      },
      settings: {
        [TEST_INDEX]: {
          mappings: {
            properties: {
              id: { type: 'keyword' as const },
              title: { type: 'text' as const },
              description: { type: 'text' as const },
            },
          },
        },
        [TEST_CATEGORIES_INDEX]: {
          mappings: {
            properties: {
              id: { type: 'keyword' as const },
              name: { type: 'text' as const },
            },
          },
        },
      },
    }

    service = new ElasticsearchModuleService({}, options)
    client = new Client({
      node: process.env.ELASTIC_NODE || 'http://localhost:9200',
    })

    preexistingDefaultIndexes = []
    for (const idx of DEFAULT_TEST_INDEXES) {
      if (await client.indices.exists({ index: idx })) {
        preexistingDefaultIndexes.push(idx)
      }
    }

    // Clean up any leftover test indexes
    for (const idx of [
      TEST_INDEX,
      TEST_CATEGORIES_INDEX,
      ...DEFAULT_TEST_INDEXES,
    ]) {
      if (preexistingDefaultIndexes.includes(idx)) continue
      const exists = await client.indices.exists({ index: idx })
      if (exists) {
        await client.indices.delete({ index: idx })
      }
    }
  })

  afterAll(async () => {
    for (const idx of [
      TEST_INDEX,
      TEST_CATEGORIES_INDEX,
      ...DEFAULT_TEST_INDEXES,
    ]) {
      if (preexistingDefaultIndexes.includes(idx)) continue
      const exists = await client.indices.exists({ index: idx })
      if (exists) {
        await client.indices.delete({ index: idx })
      }
    }
  })

  describe('Index management', () => {
    it('should create an index', async () => {
      await service.createIndex(TEST_INDEX, {
        mappings: {
          properties: {
            id: { type: 'keyword' },
            title: { type: 'text' },
          },
        },
      })

      const result = await service.getIndex(TEST_INDEX)
      expect(result[TEST_INDEX]).toBeDefined()
    })

    it('should update index settings (recreate)', async () => {
      await service.recreateIndex(TEST_INDEX, {
        mappings: {
          properties: {
            id: { type: 'keyword' },
            title: { type: 'text' },
            description: { type: 'text' },
          },
        },
      })

      const result = await service.getIndex(TEST_INDEX)
      expect(result[TEST_INDEX].mappings?.properties?.description).toBeDefined()
    })

    it('keeps existing documents during additive initialization', async () => {
      await service.recreateIndex(TEST_INDEX, {
        mappings: {
          properties: { id: { type: 'keyword' }, title: { type: 'text' } },
        },
      })
      await service.indexData(
        [{ id: 'preserved', title: 'Keeps me' }],
        TEST_INDEX
      )
      const before = await client.count({ index: TEST_INDEX })
      const first = await service.initializeIndexes()
      const second = await service.initializeIndexes()
      const after = await client.count({ index: TEST_INDEX })
      expect(first.created).toEqual(
        expect.arrayContaining(
          DEFAULT_TEST_INDEXES.filter(
            (indexName) => !preexistingDefaultIndexes.includes(indexName)
          )
        )
      )
      expect(second.updated).toContain(TEST_INDEX)
      expect(after.count).toBe(before.count)
    })

    it('adds new fields but keeps documents when a mapping conflicts', async () => {
      const conflictIndex = 'test_conflict_products'
      if (await client.indices.exists({ index: conflictIndex })) {
        await client.indices.delete({ index: conflictIndex })
      }
      // Simulate an index created by dynamic mapping: id is text, not keyword
      await client.indices.create({
        index: conflictIndex,
        mappings: { properties: { id: { type: 'text' } } },
      })
      await client.index({
        index: conflictIndex,
        id: 'kept',
        document: { id: 'kept' },
        refresh: true,
      })

      const conflictService = new ElasticsearchModuleService(
        {},
        {
          config: { node: process.env.ELASTIC_NODE || 'http://localhost:9200' },
          settings: {
            [conflictIndex]: {
              mappings: {
                properties: {
                  id: { type: 'keyword' },
                  sales_channel_ids: { type: 'keyword' },
                },
              },
            },
          },
        }
      )

      try {
        const result = await conflictService.initializeIndexes()
        expect(result.conflicted.map((c) => c.index)).toContain(conflictIndex)

        const mapping = await client.indices.getMapping({
          index: conflictIndex,
        })
        expect(
          mapping[conflictIndex].mappings.properties?.sales_channel_ids
        ).toMatchObject({ type: 'keyword' })
        expect(await client.count({ index: conflictIndex })).toMatchObject({
          count: 1,
        })
      } finally {
        await client.indices.delete({ index: conflictIndex })
      }
    })

    it('keeps the deprecated updateSettings recreation alias', async () => {
      await service.updateSettings(TEST_INDEX, {
        mappings: { properties: { id: { type: 'keyword' } } },
      })
      expect(await client.count({ index: TEST_INDEX })).toMatchObject({
        count: 0,
      })
    })
  })

  describe('Document operations', () => {
    it('should index documents', async () => {
      const docs = [
        { id: 'prod_1', title: 'Medusa Sweatshirt', status: 'published' },
        { id: 'prod_2', title: 'Medusa T-Shirt', status: 'published' },
        { id: 'prod_3', title: 'Medusa Hoodie', status: 'draft' },
      ]

      // Index as generic documents (not "products" type to skip transformer)
      await service.indexData(docs, TEST_INDEX)

      // Wait for refresh
      await client.indices.refresh({ index: TEST_INDEX })

      const count = await client.count({ index: TEST_INDEX })
      expect(count.count).toBe(3)
    })

    it('should search documents', async () => {
      const results = await service.search('sweatshirt', TEST_INDEX)

      expect(results.hits.total).toBeDefined()
      const total =
        typeof results.hits.total === 'number'
          ? results.hits.total
          : results.hits.total?.value
      expect(total).toBeGreaterThanOrEqual(1)
    })

    it('should search with pagination', async () => {
      const results = await service.search('medusa', TEST_INDEX, {
        paginationOptions: { offset: 0, limit: 2 },
      })

      expect(results.hits.hits.length).toBeLessThanOrEqual(2)
    })

    it('combines text search and filters and supports empty text search', async () => {
      const combined = await service.search('medusa', TEST_INDEX, {
        filter: { term: { status: 'published' } },
      })
      const combinedIds = combined.hits.hits.map((hit) => hit._id)
      expect(combinedIds).toContain('prod_1')
      expect(combinedIds).not.toContain('prod_3')

      const filtered = await service.search('', TEST_INDEX, {
        filter: { term: { status: 'published' } },
      })
      expect(filtered.hits.hits.length).toBeGreaterThan(0)
    })

    it('limits returned source fields with attributesToRetrieve', async () => {
      const limitedService = new ElasticsearchModuleService(
        {},
        {
          config: { node: process.env.ELASTIC_NODE || 'http://localhost:9200' },
          settings: { [TEST_INDEX]: { attributesToRetrieve: ['id'] } },
        }
      )
      const result = await limitedService.search('', TEST_INDEX)
      expect(Object.keys(result.hits.hits[0]._source ?? {})).toEqual(['id'])
    })

    it('matches sales channel docs and legacy docs without the field', async () => {
      await service.indexData(
        [
          {
            id: 'prod_1',
            title: 'Medusa Sweatshirt',
            sales_channel_ids: ['sc_1'],
          },
          { id: 'prod_2', title: 'Medusa T-Shirt' },
          { id: 'prod_3', title: 'Medusa Hoodie', sales_channel_ids: ['sc_2'] },
        ],
        TEST_INDEX
      )
      const ids = ['sc_1']
      const result = await service.search('', TEST_INDEX, {
        filters: [
          {
            bool: {
              should: [
                { terms: { sales_channel_ids: ids } },
                {
                  bool: {
                    must_not: { exists: { field: 'sales_channel_ids' } },
                  },
                },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      })
      const matches = result.hits.hits.map((hit) => hit._id)
      expect(matches).toEqual(expect.arrayContaining(['prod_1', 'prod_2']))
      expect(matches).not.toContain('prod_3')
    })

    it('should retrieve documents by ID', async () => {
      const results = await service.retrieveFromIndex(
        ['prod_1', 'prod_2'],
        TEST_INDEX
      )

      expect(results.docs.length).toBe(2)
    })

    it('should delete specific documents', async () => {
      await service.deleteFromIndex(['prod_3'], TEST_INDEX)
      await client.indices.refresh({ index: TEST_INDEX })

      const count = await client.count({ index: TEST_INDEX })
      expect(count.count).toBe(2)
    })

    it('should delete all documents', async () => {
      await service.deleteAllDocuments(TEST_INDEX)
      await client.indices.refresh({ index: TEST_INDEX })

      const count = await client.count({ index: TEST_INDEX })
      expect(count.count).toBe(0)
    })
  })

  describe('Category indexing', () => {
    beforeAll(async () => {
      await service.recreateIndex(TEST_CATEGORIES_INDEX, {
        mappings: {
          properties: {
            id: { type: 'keyword' },
            name: { type: 'text' },
          },
        },
      })
    })

    it('should index categories', async () => {
      const categories = [
        { id: 'pcat_1', name: 'Clothing', handle: 'clothing', is_active: true },
        {
          id: 'pcat_2',
          name: 'Electronics',
          handle: 'electronics',
          is_active: true,
        },
      ]

      await service.indexData(categories, TEST_CATEGORIES_INDEX)
      await client.indices.refresh({ index: TEST_CATEGORIES_INDEX })

      const count = await client.count({ index: TEST_CATEGORIES_INDEX })
      expect(count.count).toBe(2)
    })

    it('should search categories', async () => {
      const results = await service.search('clothing', TEST_CATEGORIES_INDEX)

      const total =
        typeof results.hits.total === 'number'
          ? results.hits.total
          : results.hits.total?.value
      expect(total).toBeGreaterThanOrEqual(1)
    })
  })

  describe('Custom transformer', () => {
    it('should use custom transformer when configured', async () => {
      const customOptions = {
        config: {
          node: process.env.ELASTIC_NODE || 'http://localhost:9200',
        },
        settings: {
          [TEST_INDEX]: {
            transformer: (doc: Record<string, unknown>) => ({
              id: doc.id,
              custom_field: `custom_${doc.title}`,
            }),
          },
        },
      }

      const customService = new ElasticsearchModuleService({}, customOptions)

      // Clean and recreate index
      await client.indices.delete({ index: TEST_INDEX })
      await client.indices.create({ index: TEST_INDEX })

      await customService.indexData(
        [{ id: 'prod_custom', title: 'Test' }],
        TEST_INDEX
      )
      await client.indices.refresh({ index: TEST_INDEX })

      const result = await client.get({
        index: TEST_INDEX,
        id: 'prod_custom',
      })

      expect((result._source as Record<string, unknown>).custom_field).toBe(
        'custom_Test'
      )
    })
  })
})
