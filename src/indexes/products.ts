import {
  defineSearchIndex,
  graphConsume,
  graphSeed,
  search,
} from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import {
  defineLocalization,
  translatedEntities,
  translationEvents,
  type LocaleOptions,
} from './locales'
import {
  loadPricing,
  normalizeCurrencies,
  priceFields,
  toProductPricing,
  type PricingByProduct,
} from './pricing'

const productFields = search.define({
  id: search.keyword().filterable(),
  title: search.text().searchable({ weight: 5 }).sortable(),
  subtitle: search.text().searchable({ weight: 2 }),
  description: search.text().searchable({ weight: 2 }),
  handle: search.keyword().filterable(),
  status: search.keyword().filterable().facetable(),
  thumbnail: search.keyword().retrievable(),
  created_at: search.date().filterable().sortable(),
  updated_at: search.date().filterable().sortable(),
  collection: search.object({
    id: search.keyword().filterable(),
    title: search.text().searchable().filterable().facetable(),
    handle: search.keyword().filterable(),
  }),
  type: search.object({
    id: search.keyword().filterable(),
    value: search.keyword().filterable().facetable(),
  }),
  categories: search
    .object({
      id: search.keyword().filterable().facetable(),
      name: search.text().searchable({ weight: 2 }).filterable().facetable(),
      handle: search.keyword().filterable(),
    })
    .array(),
  tags: search
    .object({
      id: search.keyword().filterable(),
      value: search.keyword().filterable().facetable().searchable(),
    })
    .array(),
  variants: search
    .object({
      id: search.keyword().filterable(),
      title: search.text().searchable(),
      sku: search.keyword().filterable().searchable({ weight: 4 }),
      barcode: search.keyword().filterable(),
    })
    .array(),
  options: search.keyword().array().filterable().facetable(),
  sales_channel_ids: search.keyword().array().filterable(),
})

// Every event that can change a product document. Creating a tag, type,
// collection or category links no products yet, so only updates and deletes
// of those are followed.
const events = [
  'product.created',
  'product.updated',
  'product.deleted',
  'product-variant.created',
  'product-variant.updated',
  'product-variant.deleted',
  'product-option.created',
  'product-option.updated',
  'product-option.deleted',
  'product-option-value.updated',
  'product-option-value.deleted',
  'product-category.updated',
  'product-category.deleted',
  'product-collection.updated',
  'product-collection.deleted',
  'product-tag.updated',
  'product-tag.deleted',
  'product-type.updated',
  'product-type.deleted',
  'sales-channel.deleted',
]

// Price list changes alter calculated prices, so they are followed only when
// the index has price fields (`currencies` is set). A price list starting or
// ending emits no event; schedule a reindex for that.
const priceListEvents = [
  'price-list.created',
  'price-list.updated',
  'price-list.deleted',
  'price-list.prices_added',
  'price-list.prices_updated',
  'price-list.prices_removed',
]

const graphFields = [
  'id',
  'title',
  'subtitle',
  'description',
  'handle',
  'status',
  'thumbnail',
  'created_at',
  'updated_at',
  'collection.id',
  'collection.title',
  'collection.handle',
  'type.id',
  'type.value',
  'categories.id',
  'categories.name',
  'categories.handle',
  'tags.id',
  'tags.value',
  'variants.id',
  'variants.title',
  'variants.sku',
  'variants.barcode',
  'options.values.value',
  'sales_channels.id',
]

type RelatedProductRow = {
  product_id?: string | null
  option?: { product_id?: string | null } | null
  products?: ({ id?: string | null } | null)[] | null
}
export type ProductGraphRow = Record<string, unknown> & {
  id: string
  options?:
    | ({ values?: ({ value?: string | null } | null)[] | null } | null)[]
    | null
  sales_channels?: ({ id?: string | null } | null)[] | null
}
type PriceRow = { price_set_id?: string | null } | null
type VariantPriceSetRow = {
  variant?: { product_id?: string | null } | null
} | null
type SearchEvent = Parameters<
  NonNullable<SearchTypes.SearchIndexDefinition['consume']>
>[0]

const isString = (value: unknown): value is string => typeof value === 'string'

/**
 * Map price list events to products: price sets → variants (through the
 * `product_variant_price_set` link) → products. `prices_*` events carry the
 * affected `price_set_ids`; for the others, read the list's prices first
 * (including soft-deleted ones once the list is deleted).
 */
async function resolvePriceListProductIds(
  event: SearchEvent,
  rows: Record<string, unknown>[],
  { container }: SearchTypes.SearchIngestionContext
): Promise<string[]> {
  let priceSetIds = rows.flatMap((row) =>
    Array.isArray(row.price_set_ids) ? row.price_set_ids.filter(isString) : []
  )
  if (!event.name.startsWith('price-list.prices_')) {
    const listIds = rows.map((row) => row.id).filter(isString)
    if (!listIds.length) return []
    const { data = [] } = await container.query.graph({
      entity: 'price',
      fields: ['price_set_id'],
      filters: { price_list_id: listIds },
      withDeleted: event.name === 'price-list.deleted',
    })
    priceSetIds = (data as PriceRow[])
      .map((price) => price?.price_set_id)
      .filter(isString)
  }
  if (!priceSetIds.length) return []
  const { data = [] } = await container.query.graph({
    entity: 'product_variant_price_set',
    fields: ['variant.product_id'],
    filters: { price_set_id: [...new Set(priceSetIds)] },
  })
  return [
    ...new Set(
      (data as VariantPriceSetRow[])
        .map((link) => link?.variant?.product_id)
        .filter(isString)
    ),
  ]
}

export async function resolveProductIds(
  event: SearchEvent,
  context: SearchTypes.SearchIngestionContext
): Promise<string[]> {
  const { container } = context
  const rows = (Array.isArray(event.data) ? event.data : [event.data]).filter(
    (row): row is Record<string, unknown> =>
      typeof row === 'object' && row !== null
  )
  const ids = rows
    .map((row) => row.id)
    .filter((id): id is string => typeof id === 'string')
  if (event.name.startsWith('product.')) return ids
  if (event.name.startsWith('translation.')) {
    const entities = await translatedEntities(ids, context)
    const products = await Promise.all(
      entities
        .filter(({ reference }) => reference.startsWith('product'))
        .map(({ reference, reference_id }) =>
          resolveProductIds(
            {
              ...event,
              name: `${reference.replaceAll('_', '-')}.updated`,
              data: { id: reference_id },
            },
            context
          )
        )
    )
    return [...new Set(products.flat())]
  }
  if (event.name.startsWith('price-list.')) {
    return resolvePriceListProductIds(event, rows, context)
  }
  if (event.name === 'sales-channel.deleted') {
    // The channel's product links are gone by now; the index still has them.
    if (!ids.length) return []
    const found: string[] = []
    for (let skip = 0; ; skip += 200) {
      const { search_result: result } = await container.query.search({
        entity: 'product',
        fields: ['id'],
        filters: { sales_channel_ids: ids },
        pagination: { skip, take: 200 },
      })
      found.push(
        ...result.hits
          .map((hit) => hit.id)
          .filter((id): id is string => typeof id === 'string')
      )
      if (result.hits.length < 200) return found
    }
  }
  const related: Record<
    string,
    {
      entity: string
      fields: string[]
      pick: (row: RelatedProductRow) => (string | null | undefined)[]
    }
  > = {
    'product-variant': {
      entity: 'product_variant',
      fields: ['product_id'],
      pick: (row) => [row.product_id],
    },
    'product-option': {
      entity: 'product_option',
      fields: ['product_id'],
      pick: (row) => [row.product_id],
    },
    'product-option-value': {
      entity: 'product_option_value',
      fields: ['option.product_id'],
      pick: (row) => [row.option?.product_id],
    },
    'product-category': {
      entity: 'product_category',
      fields: ['products.id'],
      pick: (row) => (row.products ?? []).map((p) => p?.id),
    },
    'product-collection': {
      entity: 'product_collection',
      fields: ['products.id'],
      pick: (row) => (row.products ?? []).map((p) => p?.id),
    },
    'product-tag': {
      entity: 'product_tag',
      fields: ['products.id'],
      pick: (row) => (row.products ?? []).map((p) => p?.id),
    },
    'product-type': {
      entity: 'product_type',
      fields: ['products.id'],
      pick: (row) => (row.products ?? []).map((p) => p?.id),
    },
  }
  const mapping = related[event.name.split('.')[0]]
  if (!mapping || !ids.length) return []
  const { data = [] } = await container.query.graph({
    entity: mapping.entity,
    fields: mapping.fields,
    filters: { id: ids },
    withDeleted: event.name.endsWith('.deleted'),
  })
  return (data as RelatedProductRow[])
    .filter(Boolean)
    .flatMap((row) => mapping.pick(row))
    .filter((id): id is string => typeof id === 'string')
}

async function transformProducts(
  rows: ProductGraphRow[],
  context: SearchTypes.SearchIngestionContext,
  currencies: string[],
  embedding?: ProductSearchIndexOptions['embedding']
) {
  const pricing: Map<string, PricingByProduct> = currencies.length
    ? await loadPricing(
        rows
          .map((row) => row.id)
          .filter((id): id is string => typeof id === 'string'),
        currencies,
        context
      )
    : new Map<string, PricingByProduct>()

  return rows.map((row) => {
    const { sales_channels, ...document } = row
    const text = embedding
      ? embedding.text
        ? embedding.text(row)
        : defaultProductEmbeddingText(row)
      : undefined
    return {
      ...document,
      ...(embedding && typeof text === 'string' && text.trim()
        ? { embedding: text }
        : {}),
      options: (row.options ?? []).flatMap((option) =>
        (option?.values ?? [])
          .map((value) => value?.value)
          .filter((value): value is string => typeof value === 'string')
      ),
      sales_channel_ids: (sales_channels ?? [])
        .map((channel) => channel?.id)
        .filter((id): id is string => typeof id === 'string'),
      ...toProductPricing(currencies, row.id ? pricing.get(row.id) : undefined),
    }
  })
}

const defaultProductEmbeddingText = (row: ProductGraphRow) =>
  [
    row.title,
    row.subtitle,
    row.description,
    (row.type as { value?: unknown } | null | undefined)?.value,
    (row.collection as { title?: unknown } | null | undefined)?.title,
    ...((row.categories as { name?: unknown }[] | null | undefined) ?? []).map(
      (category) => category?.name
    ),
    ...((row.tags as { value?: unknown }[] | null | undefined) ?? []).map(
      (tag) => tag?.value
    ),
  ]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean)
    .join('\n')

export type ProductSearchIndexOptions = {
  name?: string
  provider?: string
  fields?: SearchTypes.SearchSchema
  events?: string[]
  /** Currency codes to include as calculated, per-currency product price fields. */
  currencies?: string[]
  embedding?: {
    dimensions: number
    text?: (product: ProductGraphRow) => string | null | undefined
  }
  /** Extra `query.graph` fields to read, e.g. for fields added through `fields`. */
  graph_fields?: string[]
  /**
   * Languages to index translations for, e.g. `['de-DE']`, optionally with the
   * Elasticsearch analyzer to use. Needs Medusa's Translation Module.
   */
  locales?: LocaleOptions
}

export function defineProductSearchIndex(
  options: ProductSearchIndexOptions = {}
) {
  const currencies = normalizeCurrencies(options.currencies ?? [])
  const baseFields = search.define({
    ...productFields.schema,
    ...priceFields(currencies),
    ...(options.embedding
      ? { embedding: search.vector(options.embedding.dimensions).embed() }
      : {}),
    ...(options.fields ?? {}),
  })
  if (options.embedding && options.fields && 'embedding' in options.fields) {
    throw new Error(
      'The product index field "embedding" is reserved when embedding is configured.'
    )
  }
  const localization = defineLocalization(
    baseFields.toFields(),
    options.locales
  )
  const fields = {
    toFields: () => ({ ...baseFields.toFields(), ...localization?.fields }),
  }
  const read = [...new Set([...graphFields, ...(options.graph_fields ?? [])])]
  const transform = async (
    rows: ProductGraphRow[],
    context: SearchTypes.SearchIngestionContext
  ) => {
    const documents = await transformProducts(
      rows,
      context,
      currencies,
      options.embedding
    )
    return localization?.translate(documents, context) ?? documents
  }
  return defineSearchIndex({
    name: options.name ?? 'product',
    entity: 'product',
    provider: options.provider ?? 'search-elasticsearch',
    primary_key: 'id',
    fields,
    settings: localization?.settings,
    events: options.events ?? [
      ...events,
      ...(currencies.length ? priceListEvents : []),
      ...(localization ? translationEvents : []),
    ],
    seed: graphSeed<typeof fields, ProductGraphRow>({
      fields: read,
      transform,
    }),
    consume: graphConsume<typeof fields, ProductGraphRow>({
      fields: read,
      transform,
      resolve_ids: resolveProductIds,
      is_delete: (event) => event.name === 'product.deleted',
    }),
  })
}
