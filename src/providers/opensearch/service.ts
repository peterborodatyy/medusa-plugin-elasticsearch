import type { Logger } from '@medusajs/framework/types'
import { ElasticsearchSearchProviderService } from '../elasticsearch/service'
import type { ElasticsearchSearchProviderOptions } from '../elasticsearch/types'
import { OpenSearchClientAdapter } from './client'
import { opensearchDialect } from './dialect'
import type { OpenSearchSearchProviderOptions } from './types'

export class OpenSearchSearchProviderService extends ElasticsearchSearchProviderService {
  static identifier = 'search-opensearch'

  constructor(
    deps: { logger: Logger },
    options: OpenSearchSearchProviderOptions
  ) {
    super(
      deps,
      options as unknown as ElasticsearchSearchProviderOptions,
      new OpenSearchClientAdapter(options.config),
      opensearchDialect
    )
  }
}
