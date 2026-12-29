import type { Logger } from '@medusajs/framework/types'
import { OpenSearchSearchProviderService } from '../../opensearch/service'
import { ElasticsearchSearchProviderService } from '../service'
import type { ElasticsearchSearchProviderOptions } from '../types'

// The integration tests run against the engine that `SEARCH_ENGINE` names.
export const engine =
  process.env.SEARCH_ENGINE === 'opensearch' ? 'opensearch' : 'elasticsearch'
export const node =
  engine === 'opensearch'
    ? process.env.OPENSEARCH_NODE || 'http://localhost:9200'
    : process.env.ELASTIC_NODE || 'http://localhost:9200'

export const createProvider = (
  options: Omit<ElasticsearchSearchProviderOptions, 'config'> = {}
) => {
  const Service =
    engine === 'opensearch'
      ? OpenSearchSearchProviderService
      : ElasticsearchSearchProviderService
  return new Service(
    { logger: console as unknown as Logger },
    {
      config: { node },
      ...options,
      index_settings: { number_of_replicas: 0, ...options.index_settings },
    }
  )
}
