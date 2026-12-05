import { loadEnv, defineConfig } from '@medusajs/framework/utils'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

const cors = process.env.STORE_CORS || 'http://localhost:9000'

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    ...(process.env.REDIS_URL ? { redisUrl: process.env.REDIS_URL } : {}),
    http: {
      storeCors: cors,
      adminCors: process.env.ADMIN_CORS || 'http://localhost:9000',
      authCors: process.env.AUTH_CORS || 'http://localhost:9000',
      jwtSecret: process.env.JWT_SECRET || 'supersecret',
      cookieSecret: process.env.COOKIE_SECRET || 'supersecret',
    },
  },
  admin: { disable: true },
  plugins: [{ resolve: 'medusa-plugin-elasticsearch', options: {} }],
  modules: [
    {
      resolve: 'medusa-plugin-elasticsearch/modules/elasticsearch',
      options: {
        config: { node: process.env.ELASTIC_NODE || 'http://localhost:9200' },
        settings: {
          products: {
            searchableAttributes: ['title^3', 'description', 'variant_sku', 'tags_value'],
          },
        },
      },
    },
  ],
})
