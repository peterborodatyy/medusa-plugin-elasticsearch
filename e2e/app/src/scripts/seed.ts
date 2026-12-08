import {
  createApiKeysWorkflow,
  createProductCategoriesWorkflow,
  createCollectionsWorkflow,
  createProductsWorkflow,
  createProductTagsWorkflow,
  createProductTypesWorkflow,
  createPriceListsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  updateStoresWorkflow,
  updateProductsWorkflow,
  updateProductVariantsWorkflow,
} from '@medusajs/medusa/core-flows'
import {
  ContainerRegistrationKeys,
  ProductStatus,
} from '@medusajs/framework/utils'
import type {
  CreatePriceListWorkflowInputDTO,
  ExecArgs,
} from '@medusajs/framework/types'

export default async function seed({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const created: string[] = []

  const { data: stores } = await query.graph({
    entity: 'store',
    fields: [
      'id',
      'supported_currencies.currency_code',
      'supported_currencies.is_default',
      'default_sales_channel_id',
    ],
  })
  const store = stores[0]
  if (!store) throw new Error('No store found after Medusa initialization.')

  const currencies = store.supported_currencies ?? []
  if (!currencies.some((currency) => currency.currency_code === 'usd')) {
    await updateStoresWorkflow(container).run({
      input: {
        selector: { id: store.id },
        update: {
          supported_currencies: [
            ...currencies.map((currency) => ({
              currency_code: currency.currency_code,
              is_default: currency.is_default,
            })),
            { currency_code: 'usd', is_default: currencies.length === 0 },
          ],
        },
      },
    })
    created.push('added usd to store currencies')
  }

  const { data: regions } = await query.graph({
    entity: 'region',
    fields: ['id', 'name'],
  })
  if (!regions.length) {
    await createRegionsWorkflow(container).run({
      input: {
        regions: [
          { name: 'United States', currency_code: 'usd', countries: ['us'] },
        ],
      },
    })
    created.push('US region')
  }

  const { data: salesChannels } = await query.graph({
    entity: 'sales_channel',
    fields: ['id', 'name'],
  })
  let defaultChannel = salesChannels.find(
    (channel) => channel.name === 'Default Sales Channel'
  )
  if (!defaultChannel) {
    const { result } = await createSalesChannelsWorkflow(container).run({
      input: { salesChannelsData: [{ name: 'Default Sales Channel' }] },
    })
    defaultChannel = result[0]
    created.push('Default Sales Channel')
  }
  if (store.default_sales_channel_id !== defaultChannel.id) {
    await updateStoresWorkflow(container).run({
      input: {
        selector: { id: store.id },
        update: { default_sales_channel_id: defaultChannel.id },
      },
    })
    created.push('set store default sales channel')
  }

  const { data: apiKeys } = await query.graph({
    entity: 'api_key',
    fields: ['id', 'title', 'type', 'revoked_at'],
  })
  let defaultKey = apiKeys.find(
    (key) =>
      key.title === 'E2E Default Key' &&
      key.type === 'publishable' &&
      !key.revoked_at
  )
  if (!defaultKey) {
    const { result } = await createApiKeysWorkflow(container).run({
      input: {
        api_keys: [
          { title: 'E2E Default Key', type: 'publishable', created_by: '' },
        ],
      },
    })
    defaultKey = result[0]
    created.push('E2E Default Key')
  }
  await linkSalesChannelsToApiKeyWorkflow(container).run({
    input: { id: defaultKey.id, add: [defaultChannel.id] },
  })

  const { data: categories } = await query.graph({
    entity: 'product_category',
    fields: ['id', 'name', 'is_active', 'is_internal'],
  })
  const categoryIds = new Map(
    categories.map((category) => [category.name, category.id])
  )
  const missingCategories = ['Apparel', 'Accessories'].filter(
    (name) => !categoryIds.has(name)
  )
  if (missingCategories.length) {
    const { result } = await createProductCategoriesWorkflow(container).run({
      input: {
        product_categories: missingCategories.map((name) => ({
          name,
          is_active: true,
          is_internal: false,
        })),
      },
    })
    for (const category of result) categoryIds.set(category.name, category.id)
    created.push(...missingCategories.map((name) => `category ${name}`))
  }

  const { data: collections } = await query.graph({
    entity: 'product_collection',
    fields: ['id', 'title'],
  })
  const collectionIds = new Map(
    collections.map((item) => [item.title, item.id])
  )
  const missingCollections = ['E2E Summer', 'E2E Winter'].filter(
    (title) => !collectionIds.has(title)
  )
  if (missingCollections.length) {
    const { result } = await createCollectionsWorkflow(container).run({
      input: { collections: missingCollections.map((title) => ({ title })) },
    })
    for (const item of result) collectionIds.set(item.title, item.id)
    created.push(...missingCollections.map((title) => `collection ${title}`))
  }

  const { data: types } = await query.graph({
    entity: 'product_type',
    fields: ['id', 'value'],
  })
  const typeIds = new Map(types.map((item) => [item.value, item.id]))
  const missingTypes = ['E2E Apparel', 'E2E Accessories'].filter(
    (value) => !typeIds.has(value)
  )
  if (missingTypes.length) {
    const { result } = await createProductTypesWorkflow(container).run({
      input: { product_types: missingTypes.map((value) => ({ value })) },
    })
    for (const item of result) typeIds.set(item.value, item.id)
    created.push(...missingTypes.map((value) => `type ${value}`))
  }

  const { data: tags } = await query.graph({
    entity: 'product_tag',
    fields: ['id', 'value'],
  })
  const tagIds = new Map(tags.map((item) => [item.value, item.id]))
  const missingTags = ['E2E Featured', 'E2E Organic', 'E2E Limited'].filter(
    (value) => !tagIds.has(value)
  )
  if (missingTags.length) {
    const { result } = await createProductTagsWorkflow(container).run({
      input: { product_tags: missingTags.map((value) => ({ value })) },
    })
    for (const item of result) tagIds.set(item.value, item.id)
    created.push(...missingTags.map((value) => `tag ${value}`))
  }

  const { data: existingProducts } = await query.graph({
    entity: 'product',
    fields: ['id', 'handle', 'variants.id', 'variants.title', 'variants.sku'],
  })
  const existingHandles = new Set(
    existingProducts.map((product) => product.handle)
  )
  const catalog = [
    [
      'Classic Hoodie',
      'classic-hoodie',
      'Apparel',
      'E2E Apparel',
      'E2E Summer',
      'E2E Featured',
      100,
    ],
    [
      'Everyday Hoodie',
      'everyday-hoodie',
      'Apparel',
      'E2E Apparel',
      'E2E Summer',
      'E2E Organic',
      200,
    ],
    [
      'Essential Hoodie',
      'essential-hoodie',
      'Apparel',
      'E2E Apparel',
      'E2E Winter',
      'E2E Featured',
      300,
    ],
    [
      'Cotton Tee',
      'cotton-tee',
      'Apparel',
      'E2E Apparel',
      'E2E Summer',
      'E2E Organic',
      400,
    ],
    [
      'Relaxed Tee',
      'relaxed-tee',
      'Apparel',
      'E2E Apparel',
      'E2E Summer',
      'E2E Limited',
      500,
    ],
    [
      'Graphic Tee',
      'graphic-tee',
      'Apparel',
      'E2E Apparel',
      'E2E Winter',
      'E2E Featured',
      600,
    ],
    [
      'Canvas Cap',
      'canvas-cap',
      'Accessories',
      'E2E Accessories',
      'E2E Summer',
      'E2E Limited',
      700,
    ],
    [
      'Baseball Cap',
      'baseball-cap',
      'Accessories',
      'E2E Accessories',
      'E2E Summer',
      'E2E Featured',
      800,
    ],
    [
      'Knit Beanie',
      'knit-beanie',
      'Accessories',
      'E2E Accessories',
      'E2E Winter',
      'E2E Organic',
      900,
    ],
    [
      'Utility Tote',
      'utility-tote',
      'Accessories',
      'E2E Accessories',
      'E2E Summer',
      'E2E Limited',
      1000,
    ],
    [
      'Crew Socks',
      'crew-socks',
      'Accessories',
      'E2E Accessories',
      'E2E Winter',
      'E2E Organic',
      1100,
    ],
    [
      'Zip Hoodie',
      'zip-hoodie',
      'Apparel',
      'E2E Apparel',
      'E2E Winter',
      'E2E Featured',
      1200,
    ],
  ] as const
  const products = catalog
    .filter(([, handle]) => !existingHandles.has(handle))
    .map(([title, handle, category, type, collection, tag, weight]) => ({
      title,
      handle,
      description: `${title} from the E2E demo catalog.`,
      status: ProductStatus.PUBLISHED,
      category_ids: [categoryIds.get(category)!],
      collection_id: collectionIds.get(collection)!,
      type_id: typeIds.get(type)!,
      tag_ids: [tagIds.get(tag)!],
      weight,
      sales_channels: [{ id: defaultChannel.id }],
      options: [{ title: 'Size', values: ['S', 'M'] }],
      variants: ['S', 'M'].map((size) => ({
        title: size,
        sku: `E2E-${handle.toUpperCase()}-${size.toUpperCase()}`,
        options: { Size: size },
        prices: [
          {
            amount: weight / 10 + (size === 'M' ? 10 : 0),
            currency_code: 'usd',
          },
        ],
      })),
    }))
  if (products.length) {
    await createProductsWorkflow(container).run({ input: { products } })
    created.push(`${products.length} published products`)
  }

  // Keep a rerun against a database seeded by an older fixture version useful:
  // fill in new relationships, weights, and deterministic SKU values in place.
  const catalogByHandle = new Map(
    catalog.map(([title, handle, category, type, collection, tag, weight]) => [
      handle,
      { title, category, type, collection, tag, weight },
    ])
  )
  const productUpdates = existingProducts.flatMap((product) => {
    const row = catalogByHandle.get(product.handle)
    if (!row) return []
    return [
      {
        id: product.id,
        collection_id: collectionIds.get(row.collection)!,
        type_id: typeIds.get(row.type)!,
        tag_ids: [tagIds.get(row.tag)!],
        category_ids: [categoryIds.get(row.category)!],
        weight: row.weight,
      },
    ]
  })
  if (productUpdates.length) {
    await updateProductsWorkflow(container).run({
      input: { products: productUpdates },
    })
    for (const product of existingProducts) {
      const row = catalogByHandle.get(product.handle)
      if (!row) continue
      for (const variant of product.variants ?? []) {
        const size = variant.title === 'M' ? 'M' : 'S'
        await updateProductVariantsWorkflow(container).run({
          input: {
            selector: { id: variant.id },
            update: {
              sku: `E2E-${product.handle.toUpperCase()}-${size}`,
              prices: [
                {
                  amount: row.weight / 10 + (size === 'M' ? 10 : 0),
                  currency_code: 'usd',
                },
              ],
            },
          },
        })
      }
    }
  }

  const { data: priceLists } = await query.graph({
    entity: 'price_list',
    fields: ['id', 'title'],
    filters: { title: 'E2E Sale' },
  })
  if (!priceLists.length) {
    const firstCatalogRow = catalog[0]
    const { data: firstProducts } = await query.graph({
      entity: 'product',
      fields: ['id', 'variants.id', 'variants.title'],
      filters: { handle: firstCatalogRow[1] },
    })
    const smallVariant = firstProducts[0]?.variants?.find(
      (variant: { title?: string }) => variant.title === 'S'
    )
    if (!smallVariant) {
      throw new Error(
        'Could not find the S variant for the first E2E catalog product.'
      )
    }
    const salePriceList: CreatePriceListWorkflowInputDTO & { type: 'sale' } = {
      title: 'E2E Sale',
      description: 'Sale price for the first E2E catalog product.',
      type: 'sale',
      status: 'active',
      prices: [
        {
          variant_id: smallVariant.id,
          currency_code: 'usd',
          amount: firstCatalogRow[6] / 20,
        },
      ],
    }
    await createPriceListsWorkflow(container).run({
      input: {
        price_lists_data: [salePriceList],
      },
    })
    created.push('E2E Sale price list')
  }

  logger.info(
    created.length
      ? `E2E seed created: ${created.join(', ')}`
      : 'E2E seed already complete.'
  )
}
