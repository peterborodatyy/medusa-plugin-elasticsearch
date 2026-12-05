import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { ELASTICSEARCH_MODULE } from '../../../../modules/elasticsearch'
import type ElasticsearchModuleService from '../../../../modules/elasticsearch/service'
import { validateStoreFilter } from '../../../../utils/store-filter'

type SearchBody = {
  q: string
  offset?: number
  limit?: number
  filter?: Record<string, unknown>
}

export async function POST(
  req: MedusaRequest<SearchBody>,
  res: MedusaResponse
) {
  const elasticsearchService: ElasticsearchModuleService =
    req.scope.resolve(ELASTICSEARCH_MODULE)

  const { q, offset, limit, filter } = req.body
  const filterError = filter ? validateStoreFilter(filter) : null
  if (filterError)
    throw new MedusaError(MedusaError.Types.INVALID_DATA, filterError)
  if ((offset ?? 0) + (limit ?? 20) > 10000) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      'offset + limit must not exceed 10000'
    )
  }
  const salesChannelIds = (
    req as MedusaRequest & {
      publishable_key_context?: { sales_channel_ids?: unknown }
    }
  ).publishable_key_context?.sales_channel_ids

  const results = await elasticsearchService.search(q, 'products', {
    paginationOptions: {
      offset: offset ?? 0,
      limit: limit ?? 20,
    },
    filter,
    filters:
      Array.isArray(salesChannelIds) && salesChannelIds.length
        ? [
            {
              bool: {
                should: [
                  { terms: { sales_channel_ids: salesChannelIds } },
                  {
                    bool: {
                      must_not: { exists: { field: 'sales_channel_ids' } },
                    },
                  },
                ],
                minimum_should_match: 1,
              },
            },
          ]
        : [],
  })

  res.json(results)
}
