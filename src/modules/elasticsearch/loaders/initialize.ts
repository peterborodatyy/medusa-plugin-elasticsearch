import { LoaderOptions, Logger } from '@medusajs/framework/types'
import ElasticsearchModuleService from '../service.js'
import { ElasticsearchPluginOptions } from '../types.js'

export default async function initializeElasticsearchLoader({
  container,
  options,
}: LoaderOptions<ElasticsearchPluginOptions>) {
  const logger = container.resolve<Logger>('logger')

  if (!options?.config) {
    logger.warn(
      'Elasticsearch: no `config` option provided, skipping index initialization'
    )
    return
  }

  try {
    // The module service is not registered yet while module loaders run,
    // so use a short-lived instance built from the same options.
    const service = new ElasticsearchModuleService({}, options)
    const result = await service.initializeIndexes()

    if (result.created.length) {
      logger.info(
        `Elasticsearch: created indexes ${result.created.join(', ')}; run a full sync (POST /admin/elasticsearch/sync) to populate`
      )
    }
    for (const conflict of result.conflicted) {
      logger.warn(
        `Elasticsearch: mapping update conflicted for ${conflict.index}: ${conflict.error}; call POST /admin/elasticsearch/sync with body { "recreate": true }`
      )
    }
  } catch (err) {
    logger.warn(`Elasticsearch: failed to initialize indexes - ${err}`)
  }
}
