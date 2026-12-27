import { Client, type ClientOptions } from '@opensearch-project/opensearch'
import type { SearchClient } from '../elasticsearch/service'

export class OpenSearchClientAdapter implements SearchClient {
  private client: Client

  constructor(options: ClientOptions, client?: Client) {
    this.client = client ?? new Client(options)
  }

  ping(): Promise<unknown> {
    return this.client.ping()
  }

  close(): Promise<void> {
    return this.client.close()
  }

  async getSettings(params: {
    index: string
  }): Promise<Record<string, { settings: Record<string, unknown> }>> {
    return (await this.client.indices.getSettings(params)).body as Record<
      string,
      { settings: Record<string, unknown> }
    >
  }

  indices: SearchClient['indices'] = {
    exists: async ({ index }) =>
      (await this.client.indices.exists({ index })).body,
    getMapping: async (params) =>
      (await this.client.indices.getMapping(params as { index: string }))
        .body as Awaited<ReturnType<SearchClient['indices']['getMapping']>>,
    delete: async ({ index }) => this.client.indices.delete({ index }),
    create: async ({ index, settings, mappings }) =>
      this.client.indices.create({
        index: String(index),
        body: { settings, mappings },
      } as never),
    refresh: async ({ index }) => this.client.indices.refresh({ index }),
  }

  cat: SearchClient['cat'] = {
    indices: async (params) =>
      (await this.client.cat.indices(params as { format: 'json' }))
        .body as Awaited<ReturnType<SearchClient['cat']['indices']>>,
  }

  bulk: SearchClient['bulk'] = async ({ operations, refresh }) =>
    (await this.client.bulk({ body: operations, refresh })).body as Awaited<
      ReturnType<SearchClient['bulk']>
    >

  deleteByQuery: SearchClient['deleteByQuery'] = async (params) => {
    const { index, query, ...options } = params
    return this.client.deleteByQuery({
      index: String(index),
      body: { query } as never,
      ...options,
    })
  }

  search: SearchClient['search'] = async (params) => {
    const { index, ...body } = params
    return (await this.client.search({ index: String(index), body }))
      .body as Awaited<ReturnType<SearchClient['search']>>
  }

  msearch: SearchClient['msearch'] = async ({ searches }) =>
    (await this.client.msearch({ body: searches as never[] })).body as Awaited<
      ReturnType<SearchClient['msearch']>
    >
}
