import {
  createApiKeysWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  updateStoresWorkflow,
} from '@medusajs/medusa/core-flows'
import {
  ContainerRegistrationKeys,
  ProductStatus,
} from '@medusajs/framework/utils'
import type { ExecArgs } from '@medusajs/framework/types'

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

  const { data: existingProducts } = await query.graph({
    entity: 'product',
    fields: ['handle'],
  })
  const existingHandles = new Set(
    existingProducts.map((product) => product.handle)
  )
  const catalog = [
    ['Classic Hoodie', 'classic-hoodie', 'Apparel'],
    ['Everyday Hoodie', 'everyday-hoodie', 'Apparel'],
    ['Essential Hoodie', 'essential-hoodie', 'Apparel'],
    ['Cotton Tee', 'cotton-tee', 'Apparel'],
    ['Relaxed Tee', 'relaxed-tee', 'Apparel'],
    ['Graphic Tee', 'graphic-tee', 'Apparel'],
    ['Canvas Cap', 'canvas-cap', 'Accessories'],
    ['Baseball Cap', 'baseball-cap', 'Accessories'],
    ['Knit Beanie', 'knit-beanie', 'Accessories'],
    ['Utility Tote', 'utility-tote', 'Accessories'],
    ['Crew Socks', 'crew-socks', 'Accessories'],
    ['Zip Hoodie', 'zip-hoodie', 'Apparel'],
  ] as const
  const products = catalog
    .filter(([, handle]) => !existingHandles.has(handle))
    .map(([title, handle, category]) => ({
      title,
      handle,
      description: `${title} from the E2E demo catalog.`,
      status: ProductStatus.PUBLISHED,
      category_ids: [categoryIds.get(category)!],
      sales_channels: [{ id: defaultChannel.id }],
      options: [{ title: 'Size', values: ['S', 'M'] }],
      variants: ['S', 'M'].map((size) => ({
        title: size,
        sku: `${handle}-${size.toLowerCase()}`,
        options: { Size: size },
        prices: [{ amount: 25, currency_code: 'usd' }],
      })),
    }))
  if (products.length) {
    await createProductsWorkflow(container).run({ input: { products } })
    created.push(`${products.length} published products`)
  }

  logger.info(
    created.length
      ? `E2E seed created: ${created.join(', ')}`
      : 'E2E seed already complete.'
  )
}
