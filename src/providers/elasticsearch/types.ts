import type { ClientOptions, estypes } from '@elastic/elasticsearch'

export type ElasticsearchSearchProviderOptions = {
  config: ClientOptions
  index_settings?: estypes.IndicesIndexSettings
  /** Converts document text into a vector for fields declared with `embed: true`. */
  embedder?: ElasticsearchSearchEmbedder
}

export type ElasticsearchSearchEmbedder = (text: string) => Promise<number[]>
