import { loadEnv, defineConfig } from '@medusajs/framework/utils'
import { embedder } from './src/lib/embedder'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

const cors = process.env.STORE_CORS || 'http://localhost:9000'
const searchEngine =
  process.env.SEARCH_ENGINE === 'opensearch' ? 'opensearch' : 'elasticsearch'
const searchProvider =
  searchEngine === 'opensearch' ? 'search-opensearch' : 'search-elasticsearch'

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
  featureFlags: { translation: true },
  modules: [
    { resolve: '@medusajs/medusa/translation' },
    {
      resolve: '@medusajs/medusa/search',
      options: {
        providers: [
          {
            resolve: '@medusajs/medusa/search-postgres',
            id: 'postgres',
            options: { engine: 'native' },
          },
          {
            resolve: `medusa-plugin-elasticsearch/providers/${searchEngine}`,
            id: searchEngine,
            options: {
              embedder,
              config: {
                node:
                  searchEngine === 'opensearch'
                    ? process.env.OPENSEARCH_NODE || 'http://localhost:9200'
                    : process.env.ELASTIC_NODE || 'http://localhost:9200',
                // Optional, for checks against a secured cluster.
                ...(process.env.ELASTIC_API_KEY
                  ? { auth: { apiKey: process.env.ELASTIC_API_KEY } }
                  : {}),
                ...(process.env.OPENSEARCH_USERNAME
                  ? {
                      auth: {
                        username: process.env.OPENSEARCH_USERNAME,
                        password: process.env.OPENSEARCH_PASSWORD,
                      },
                    }
                  : {}),
              },
            },
          },
        ],
        default_provider: searchProvider,
      },
    },
  ],
})
