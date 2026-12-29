import type { ClientOptions } from '@opensearch-project/opensearch'
import type { ElasticsearchSearchEmbedder } from '../elasticsearch/types'

export type OpenSearchSearchProviderOptions = {
  config: ClientOptions
  index_settings?: Record<string, unknown>
  embedder?: ElasticsearchSearchEmbedder
}
