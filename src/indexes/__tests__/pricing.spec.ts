import { defineProductSearchIndex } from '../products'
import { search } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import {
  loadPricing,
  normalizeCurrencies,
  priceFields,
  toProductPricing,
  type PricedVariant,
} from '../pricing'

describe('product pricing fields', () => {
  it('normalizes, deduplicates, and validates currency codes', () => {
    expect(normalizeCurrencies([' USD ', 'usd', 'EUR'])).toEqual(['usd', 'eur'])
    expect(() => normalizeCurrencies(['US1'])).toThrow(
      'Invalid currency code "us1"'
    )
    expect(() => normalizeCurrencies(['dollar'])).toThrow(/three letters/)
  })

  it('builds the expected fields with searchable price capabilities', () => {
    const fields = priceFields(['usd'])
    expect(Object.keys(fields)).toEqual([
      'min_price_usd',
      'max_price_usd',
      'original_price_usd',
      'on_sale_usd',
    ])
    const schema = search.define(fields).toFields().min_price_usd
    expect(schema).toMatchObject({
      type: 'float',
      filterable: true,
      sortable: true,
      facetable: { types: ['range', 'stats'] },
      retrievable: true,
    })
  })

  it('projects cheapest variant pricing and sale status for multiple currencies', () => {
    const usd: PricedVariant[] = [
      { calculated_price: { calculated_amount: 15, original_amount: 20 } },
      { calculated_price: { calculated_amount: 30, original_amount: 35 } },
      { calculated_price: { calculated_amount: 10 } },
      { calculated_price: { original_amount: 99 } },
      null,
    ]
    expect(
      toProductPricing(['usd', 'eur'], {
        usd,
        eur: [
          { calculated_price: { calculated_amount: 8, original_amount: 8 } },
          { calculated_price: { calculated_amount: 18, original_amount: 20 } },
        ],
      })
    ).toEqual({
      min_price_usd: 10,
      max_price_usd: 30,
      original_price_usd: 10,
      on_sale_usd: false,
      min_price_eur: 8,
      max_price_eur: 18,
      original_price_eur: 8,
      on_sale_eur: false,
    })
    expect(
      toProductPricing(['usd'], {
        usd: [
          { calculated_price: { calculated_amount: 10, original_amount: 12 } },
        ],
      })
    ).toMatchObject({ min_price_usd: 10, on_sale_usd: true })
    expect(
      toProductPricing(['usd'], { usd: [{ calculated_price: {} }] })
    ).toEqual({})
    expect(toProductPricing(['usd'], undefined)).toEqual({})
  })

  it('loads one graph query per currency with currency context', async () => {
    const graph = jest.fn(async (_query: unknown) => ({
      data: [
        {
          id: 'product_1',
          variants: [{ calculated_price: { calculated_amount: 10 } }],
        },
      ],
    }))
    const ingestionContext = {
      container: { query: { graph } },
    } as unknown as SearchTypes.SearchIngestionContext

    const loaded = await loadPricing(
      ['product_1'],
      ['usd', 'eur'],
      ingestionContext
    )
    expect(graph).toHaveBeenCalledTimes(2)
    expect(graph).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'product',
        fields: [
          'id',
          'variants.calculated_price.calculated_amount',
          'variants.calculated_price.original_amount',
        ],
        filters: { id: ['product_1'] },
        context: {
          variants: {
            calculated_price: expect.objectContaining({ currency_code: 'usd' }),
          },
        },
      })
    )
    expect(graph.mock.calls[1][0]).toMatchObject({
      context: {
        variants: {
          calculated_price: expect.objectContaining({ currency_code: 'eur' }),
        },
      },
    })
    expect(loaded.get('product_1')).toHaveProperty('usd')
    expect(loaded.get('product_1')).toHaveProperty('eur')

    graph.mockClear()
    await loadPricing([], ['usd'], ingestionContext)
    expect(graph).not.toHaveBeenCalled()
    await loadPricing(['product_1'], [], ingestionContext)
    expect(graph).not.toHaveBeenCalled()
  })

  it('adds price fields only when currencies are configured', () => {
    const medusaGlobal = globalThis as unknown as {
      MedusaModule?: { setSearchIndex?: jest.Mock }
    }
    const previousMedusaModule = medusaGlobal.MedusaModule
    medusaGlobal.MedusaModule = { setSearchIndex: jest.fn() }
    const withoutPrices = defineProductSearchIndex()
    const withPrices = defineProductSearchIndex({ currencies: ['USD'] })
    const baseFields = Object.keys(withoutPrices.fields)
    const priceNames = [
      'min_price_usd',
      'max_price_usd',
      'original_price_usd',
      'on_sale_usd',
    ]

    expect(baseFields).not.toEqual(expect.arrayContaining(priceNames))
    expect(Object.keys(withPrices.fields)).toEqual(
      expect.arrayContaining(priceNames)
    )
    medusaGlobal.MedusaModule = previousMedusaModule
  })
})
