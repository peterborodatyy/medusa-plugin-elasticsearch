import { resolveIndexConfigs } from '../defaults'

describe('resolveIndexConfigs', () => {
  it('includes built-in indexes and merges mapping properties by name', () => {
    const result = resolveIndexConfigs({
      products: {
        mappings: {
          properties: {
            id: { type: 'text' },
            title: { type: 'text' },
          },
          dynamic: false,
        },
        searchableAttributes: ['title'],
      },
      custom: { settings: { number_of_shards: 2 } },
    })

    expect(result.products.mappings?.properties).toEqual({
      id: { type: 'text' },
      handle: { type: 'keyword' },
      status: { type: 'keyword' },
      sales_channel_ids: { type: 'keyword' },
      collection_handle: { type: 'keyword' },
      type_value: { type: 'keyword' },
      tags_value: { type: 'keyword' },
      variant_sku: { type: 'keyword' },
      title: { type: 'text' },
    })
    expect(result.products.mappings?.dynamic).toBe(false)
    expect(result.products.searchableAttributes).toEqual(['title'])
    expect(result.categories.mappings?.properties?.id).toEqual({
      type: 'keyword',
    })
    expect(result.custom.settings).toEqual({ number_of_shards: 2 })
  })
})
