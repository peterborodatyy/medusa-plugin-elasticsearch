import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import { ELASTICSEARCH_MODULE } from '../../../../modules/elasticsearch/index.js'
import type ElasticsearchModuleService from '../../../../modules/elasticsearch/service.js'

export async function POST(
  req: MedusaRequest<{ recreate?: boolean }>,
  res: MedusaResponse
) {
  const recreated = req.body?.recreate === true
  if (recreated) {
    const elasticsearchService: ElasticsearchModuleService =
      req.scope.resolve(ELASTICSEARCH_MODULE)
    await elasticsearchService.recreateIndexes()
  }
  const eventModuleService = req.scope.resolve(Modules.EVENT_BUS)

  await eventModuleService.emit({
    name: 'elasticsearch.sync',
    data: {},
  })

  res.json({
    message: recreated
      ? 'Recreated indexes and syncing products to Elasticsearch'
      : 'Syncing products to Elasticsearch',
  })
}
