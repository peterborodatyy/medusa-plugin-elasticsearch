import {
  defineMiddlewares,
  configureStoreSearch,
} from '@medusajs/framework/http'

export default defineMiddlewares({
  routes: [
    {
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({
          allowed_indexes: {
            product: true,
            product_category: true,
            product_collection: true,
          },
        }),
      ],
    },
  ],
})
