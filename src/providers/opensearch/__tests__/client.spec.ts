import { OpenSearchClientAdapter } from '../client'
import type { Client } from '@opensearch-project/opensearch'

describe('OpenSearch client adapter', () => {
  it('moves request parameters into body and unwraps response bodies', async () => {
    const fake = {
      indices: {
        exists: jest.fn().mockResolvedValue({ body: true }),
        getMapping: jest.fn().mockResolvedValue({ body: { products: {} } }),
        delete: jest.fn().mockResolvedValue({ body: {} }),
        create: jest.fn().mockResolvedValue({ body: {} }),
        refresh: jest.fn().mockResolvedValue({ body: {} }),
      },
      cat: { indices: jest.fn().mockResolvedValue({ body: [{ index: 'p' }] }) },
      bulk: jest.fn().mockResolvedValue({ body: { errors: false, items: [] } }),
      deleteByQuery: jest.fn().mockResolvedValue({ body: {} }),
      search: jest.fn().mockResolvedValue({ body: { hits: { hits: [] } } }),
      msearch: jest.fn().mockResolvedValue({ body: { responses: [] } }),
    } as unknown as Client
    const adapter = new OpenSearchClientAdapter({}, fake)

    await expect(adapter.indices.exists({ index: 'p' })).resolves.toBe(true)
    await adapter.indices.create({
      index: 'p',
      settings: { shards: 1 },
      mappings: { properties: {} },
    })
    expect(fake.indices.create).toHaveBeenCalledWith({
      index: 'p',
      body: { settings: { shards: 1 }, mappings: { properties: {} } },
    })
    await adapter.bulk({
      operations: [{ index: { _index: 'p' } }],
      refresh: false,
    })
    expect(fake.bulk).toHaveBeenCalledWith({
      body: [{ index: { _index: 'p' } }],
      refresh: false,
    })
    await adapter.msearch({
      searches: [{ index: 'p' }, { query: { match_all: {} } }],
    })
    expect(fake.msearch).toHaveBeenCalledWith({
      body: [{ index: 'p' }, { query: { match_all: {} } }],
    })
  })
})
