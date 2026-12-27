import type { SearchTypes } from '@medusajs/framework/types'
import { defineProductSearchIndex, resolveProductIds } from '../products'

type SearchEvent = Parameters<
  NonNullable<SearchTypes.SearchIndexDefinition['consume']>
>[0]

const event = (name: string, data: unknown): SearchEvent =>
  ({ name, data }) as SearchEvent

const makeContext = (graph: jest.Mock) =>
  ({
    container: {
      query: {
        graph,
        search: jest.fn(),
      },
    },
  }) as unknown as SearchTypes.SearchIngestionContext

describe('product index event resolution', () => {
  it('resolves prices_added from deduplicated price sets and products', async () => {
    const graph = jest.fn().mockResolvedValueOnce({
      data: [
        { variant: { product_id: 'product_1' } },
        { variant: { product_id: 'product_1' } },
        { variant: { product_id: 'product_2' } },
      ],
    })
    const context = makeContext(graph)

    await expect(
      resolveProductIds(
        event('price-list.prices_added', [
          { price_set_ids: ['set_1', 'set_1'] },
          { price_set_ids: ['set_2'] },
        ]),
        context
      )
    ).resolves.toEqual(['product_1', 'product_2'])

    expect(graph).toHaveBeenCalledTimes(1)
    expect(graph).toHaveBeenCalledWith({
      entity: 'product_variant_price_set',
      fields: ['variant.product_id'],
      filters: { price_set_id: ['set_1', 'set_2'] },
    })
  })

  it.each(['price-list.created', 'price-list.updated'])(
    '%s reads list prices without deleted rows',
    async (name) => {
      const graph = jest
        .fn()
        .mockResolvedValueOnce({ data: [{ price_set_id: 'set_1' }] })
        .mockResolvedValueOnce({
          data: [{ variant: { product_id: 'product_1' } }],
        })
      const context = makeContext(graph)

      await expect(
        resolveProductIds(event(name, [{ id: 'list_1' }]), context)
      ).resolves.toEqual(['product_1'])
      expect(graph).toHaveBeenNthCalledWith(1, {
        entity: 'price',
        fields: ['price_set_id'],
        filters: { price_list_id: ['list_1'] },
        withDeleted: false,
      })
      expect(graph).toHaveBeenNthCalledWith(2, {
        entity: 'product_variant_price_set',
        fields: ['variant.product_id'],
        filters: { price_set_id: ['set_1'] },
      })
    }
  )

  it('includes deleted prices when resolving a deleted list', async () => {
    const graph = jest
      .fn()
      .mockResolvedValueOnce({ data: [{ price_set_id: 'set_1' }] })
      .mockResolvedValueOnce({
        data: [{ variant: { product_id: 'product_1' } }],
      })

    await resolveProductIds(
      event('price-list.deleted', { id: 'list_1' }),
      makeContext(graph)
    )

    expect(graph).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ withDeleted: true })
    )
  })

  it('returns no products and skips the link query when a list has no prices', async () => {
    const graph = jest.fn().mockResolvedValueOnce({ data: [] })

    await expect(
      resolveProductIds(
        event('price-list.created', { id: 'list_1' }),
        makeContext(graph)
      )
    ).resolves.toEqual([])
    expect(graph).toHaveBeenCalledTimes(1)
    expect(graph).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'price' })
    )
  })

  it('resolves multiple event rows together', async () => {
    const graph = jest
      .fn()
      .mockResolvedValueOnce({
        data: [{ price_set_id: 'set_1' }, { price_set_id: 'set_2' }],
      })
      .mockResolvedValueOnce({
        data: [
          { variant: { product_id: 'product_1' } },
          { variant: { product_id: 'product_2' } },
        ],
      })

    await expect(
      resolveProductIds(
        event('price-list.updated', [{ id: 'list_1' }, { id: 'list_2' }]),
        makeContext(graph)
      )
    ).resolves.toEqual(['product_1', 'product_2'])
    expect(graph).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        filters: { price_list_id: ['list_1', 'list_2'] },
      })
    )
    expect(graph).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ filters: { price_set_id: ['set_1', 'set_2'] } })
    )
  })
})

describe('product index price list subscriptions', () => {
  it('subscribes to price list events only when currencies are configured', () => {
    const medusaGlobal = globalThis as unknown as {
      MedusaModule?: { setSearchIndex?: jest.Mock }
    }
    const previousMedusaModule = medusaGlobal.MedusaModule
    medusaGlobal.MedusaModule = { setSearchIndex: jest.fn() }

    try {
      const withoutCurrencies = defineProductSearchIndex()
      const withCurrencies = defineProductSearchIndex({ currencies: ['usd'] })
      const suppliedEvents = ['product.updated']
      const customEvents = defineProductSearchIndex({ events: suppliedEvents })

      expect(withoutCurrencies.events).not.toEqual(
        expect.arrayContaining(['price-list.created', 'price-list.updated'])
      )
      expect(withCurrencies.events).toEqual(
        expect.arrayContaining([
          'price-list.created',
          'price-list.updated',
          'price-list.deleted',
          'price-list.prices_added',
          'price-list.prices_updated',
          'price-list.prices_removed',
        ])
      )
      expect(customEvents.events).toBe(suppliedEvents)
    } finally {
      medusaGlobal.MedusaModule = previousMedusaModule
    }
  })
})

describe('product index embeddings', () => {
  const define = (options?: Parameters<typeof defineProductSearchIndex>[0]) => {
    const medusaGlobal = globalThis as unknown as {
      MedusaModule?: { setSearchIndex?: jest.Mock }
    }
    const previousMedusaModule = medusaGlobal.MedusaModule
    medusaGlobal.MedusaModule = { setSearchIndex: jest.fn() }
    try {
      return defineProductSearchIndex(options)
    } finally {
      medusaGlobal.MedusaModule = previousMedusaModule
    }
  }

  const consume = async (
    options: Parameters<typeof defineProductSearchIndex>[0],
    row: Record<string, unknown>
  ) => {
    const definition = define(options)
    const graph = jest.fn().mockResolvedValue({ data: [row] })
    const context = {
      ...makeContext(graph),
      index: { entity: 'product', primary_key: 'id' },
    } as SearchTypes.SearchIngestionContext
    const mutations = await definition.consume?.(
      event('product.updated', { id: 'product_1' }),
      context
    )
    return { definition, mutations }
  }

  it('adds an embedded vector field and joins default product text', async () => {
    const { definition, mutations } = await consume(
      { embedding: { dimensions: 8 } },
      {
        id: 'product_1',
        title: '  Tee ',
        subtitle: 'Soft cotton',
        description: '',
        collection: { title: 'Summer' },
        type: { value: 'Apparel' },
        categories: [{ name: 'Clothing' }],
        tags: [{ value: 'Organic' }],
      }
    )

    expect(definition.fields.embedding).toBeDefined()
    expect(JSON.stringify(mutations)).toContain(
      'Tee\\nSoft cotton\\nApparel\\nSummer\\nClothing\\nOrganic'
    )
  })

  it('uses custom text and omits blank embedding input', async () => {
    const { mutations } = await consume(
      {
        embedding: {
          dimensions: 8,
          text: (product) => String(product.material ?? ''),
        },
      },
      { id: 'product_1', material: 'linen' }
    )
    expect(JSON.stringify(mutations)).toContain('linen')

    const blank = await consume(
      { embedding: { dimensions: 8, text: () => '  ' } },
      { id: 'product_1', title: 'Ignored' }
    )
    expect(JSON.stringify(blank.mutations)).not.toContain('embedding')
  })

  it('rejects a custom embedding field when embedding is configured', () => {
    expect(() =>
      define({
        embedding: { dimensions: 8 },
        fields: { embedding: {} as never },
      })
    ).toThrow('field "embedding" is reserved')
  })

  it('does not add an embedding field by default', () => {
    expect(define().fields).not.toHaveProperty('embedding')
  })
})
