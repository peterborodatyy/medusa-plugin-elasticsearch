import type { SearchTypes } from '@medusajs/framework/types'
import { QueryContext, search } from '@medusajs/framework/utils'

export type PricedVariant = {
  calculated_price?: {
    calculated_amount?: number | null
    original_amount?: number | null
  } | null
} | null

export type ProductPricingRows = Record<
  string,
  PricedVariant[] | null | undefined
>
export type PricingByProduct = Record<string, PricedVariant[] | null>
export type ProductPricing = Record<string, number | boolean>

type PriceQueryProduct = {
  id: string
  variants?: PricedVariant[] | null
}

/** Normalize currency codes before using them to name fields in the schema. */
export function normalizeCurrencies(codes: string[]): string[] {
  const currencies = [
    ...new Set(codes.map((code) => code.trim().toLowerCase())),
  ]
  const invalid = currencies.find((code) => !/^[a-z]{3}$/.test(code))
  if (invalid) {
    throw new Error(
      `Invalid currency code "${invalid}": currency codes must be exactly three letters (a-z).`
    )
  }
  return currencies
}

/** Build the four opt-in price fields for every configured currency. */
export function priceFields(
  currencies: string[]
): Record<
  string,
  ReturnType<typeof search.float> | ReturnType<typeof search.boolean>
> {
  return Object.fromEntries(
    currencies.flatMap((currency) => [
      [
        `min_price_${currency}`,
        search
          .float()
          .filterable()
          .sortable()
          .facetable({ types: ['range', 'stats'] })
          .retrievable(),
      ],
      [
        `max_price_${currency}`,
        search
          .float()
          .filterable()
          .sortable()
          .facetable({ types: ['range', 'stats'] })
          .retrievable(),
      ],
      [`original_price_${currency}`, search.float().retrievable()],
      [
        `on_sale_${currency}`,
        search.boolean().filterable().facetable().retrievable(),
      ],
    ])
  )
}

/** Convert per-currency variant rows into index fields for one product. */
export function toProductPricing(
  currencies: string[],
  rowsByCurrency: ProductPricingRows | undefined
): ProductPricing {
  const result: ProductPricing = {}
  for (const currency of currencies) {
    let cheapest: { calculated: number; original: number } | undefined
    let maxPrice: number | undefined

    for (const variant of rowsByCurrency?.[currency] ?? []) {
      const price = variant?.calculated_price
      const calculated = price?.calculated_amount
      if (typeof calculated !== 'number') continue

      const original =
        typeof price?.original_amount === 'number'
          ? price.original_amount
          : calculated
      if (maxPrice === undefined || calculated > maxPrice) maxPrice = calculated
      if (!cheapest || calculated < cheapest.calculated) {
        cheapest = { calculated, original }
      }
    }

    if (!cheapest) continue
    result[`min_price_${currency}`] = cheapest.calculated
    result[`max_price_${currency}`] = maxPrice ?? cheapest.calculated
    result[`original_price_${currency}`] = cheapest.original
    result[`on_sale_${currency}`] = cheapest.original > cheapest.calculated
  }
  return result
}

/** Load the calculated variant prices once per currency for a product batch. */
export async function loadPricing(
  ids: string[],
  currencies: string[],
  context: SearchTypes.SearchIngestionContext
): Promise<Map<string, PricingByProduct>> {
  const rowsByProduct = new Map<string, PricingByProduct>()
  if (!ids.length || !currencies.length) return rowsByProduct

  await Promise.all(
    currencies.map(async (currency) => {
      const { data } = await context.container.query.graph({
        entity: 'product',
        fields: [
          'id',
          'variants.calculated_price.calculated_amount',
          'variants.calculated_price.original_amount',
        ],
        filters: { id: ids },
        context: {
          variants: {
            calculated_price: QueryContext({ currency_code: currency }),
          },
        },
      })

      for (const product of data as PriceQueryProduct[]) {
        const pricing = rowsByProduct.get(product.id) ?? {}
        pricing[currency] = product.variants ?? null
        rowsByProduct.set(product.id, pricing)
      }
    })
  )

  return rowsByProduct
}
