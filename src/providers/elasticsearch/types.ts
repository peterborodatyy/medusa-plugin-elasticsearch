import type { ClientOptions, estypes } from '@elastic/elasticsearch'

export type ElasticsearchSearchProviderOptions = {
  config: ClientOptions
  index_settings?: estypes.IndicesIndexSettings
}
