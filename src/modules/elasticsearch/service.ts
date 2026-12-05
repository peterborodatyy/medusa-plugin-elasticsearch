import { Client, ClientOptions } from '@elastic/elasticsearch'
import {
  ElasticsearchPluginOptions,
  IndexConfig,
  SearchOptions,
} from './types.js'
import {
  getSalesChannelIds,
  transformProduct,
  transformCategory,
} from '../../utils/transformer.js'
import { resolveIndexConfigs } from './defaults.js'

type InjectedDependencies = Record<string, unknown>

export default class ElasticsearchModuleService {
  protected readonly options_: ElasticsearchPluginOptions
  protected readonly client_: Client
  protected readonly indexConfigs_: Record<string, IndexConfig>

  constructor(_: InjectedDependencies, options: ElasticsearchPluginOptions) {
    this.options_ = options
    this.indexConfigs_ = resolveIndexConfigs(options.settings)
    this.client_ = new Client(options.config as ClientOptions)
  }

  async createIndex(indexName: string, options?: Record<string, unknown>) {
    return this.client_.indices.create({
      index: indexName,
      ...options,
    })
  }

  async getIndex(indexName: string) {
    return this.client_.indices.get({ index: indexName })
  }

  async indexData(documents: Record<string, unknown>[], type: string) {
    const indexName = this.getIndexName(type)
    const transformed = this.getTransformedDocuments(type, documents)

    if (!transformed.length) {
      return
    }

    return this.client_.bulk({
      refresh: true,
      operations: transformed.flatMap((doc) => [
        { index: { _index: indexName, _id: doc.id as string } },
        doc,
      ]),
    })
  }

  async search(query: string, type: string, options?: SearchOptions) {
    const indexName = this.getIndexName(type)
    const { paginationOptions, filter, filters, additionalOptions } =
      options || {}
    const indexConfig = this.indexConfigs_[type]
    const allFilters = [
      ...(filter ? (Array.isArray(filter) ? filter : [filter]) : []),
      ...(filters ?? []),
    ]
    const qClause = query
      ? [
          {
            simple_query_string: {
              query,
              ...(indexConfig?.searchableAttributes
                ? { fields: indexConfig.searchableAttributes }
                : {}),
            },
          },
        ]
      : [{ match_all: {} }]

    return this.client_.search({
      index: indexName,
      query: {
        bool: {
          must: qClause,
          ...(allFilters.length ? { filter: allFilters } : {}),
        },
      },
      ...(indexConfig?.attributesToRetrieve
        ? { _source: indexConfig.attributesToRetrieve }
        : {}),
      ...(paginationOptions?.offset !== undefined
        ? { from: paginationOptions.offset }
        : {}),
      ...(paginationOptions?.limit !== undefined
        ? { size: paginationOptions.limit }
        : {}),
      ...additionalOptions,
    })
  }

  async retrieveFromIndex(objectIDs: string[], type: string) {
    const indexName = this.getIndexName(type)

    return this.client_.mget({
      index: indexName,
      ids: objectIDs,
    })
  }

  async deleteFromIndex(objectIDs: string[], type: string) {
    const indexName = this.getIndexName(type)

    if (!objectIDs.length) {
      return
    }

    return this.client_.bulk({
      refresh: true,
      operations: objectIDs.flatMap((id) => [
        { delete: { _index: indexName, _id: id } },
      ]),
    })
  }

  async deleteAllDocuments(type: string) {
    const indexName = this.getIndexName(type)

    return this.client_.deleteByQuery({
      index: indexName,
      query: {
        match_all: {},
      },
    })
  }

  async recreateIndex(indexName: string, config: IndexConfig) {
    const { mappings, settings } = config

    const exists = await this.client_.indices.exists({
      index: indexName,
    })

    if (exists) {
      await this.client_.indices.delete({
        index: indexName,
      })
    }

    return this.createIndex(indexName, {
      mappings,
      settings,
    })
  }

  /** @deprecated use recreateIndex */
  async updateSettings(indexName: string, config: IndexConfig) {
    return this.recreateIndex(indexName, config)
  }

  async initializeIndexes() {
    const configs = this.indexConfigs_
    const result: {
      created: string[]
      updated: string[]
      conflicted: { index: string; error: string }[]
    } = { created: [], updated: [], conflicted: [] }

    for (const [indexName, config] of Object.entries(configs)) {
      const exists = await this.client_.indices.exists({ index: indexName })
      if (!exists) {
        await this.createIndex(indexName, {
          mappings: config.mappings,
          settings: config.settings,
        })
        result.created.push(indexName)
        continue
      }

      if (config.mappings) {
        try {
          await this.client_.indices.putMapping({
            index: indexName,
            ...config.mappings,
          })
        } catch (error) {
          // Incompatible change to an existing field: still add fields the
          // index does not have yet (e.g. sales_channel_ids), so they are not
          // dynamically mapped as text on the next sync.
          await this.addMissingProperties(indexName, config).catch(() => {})
          result.conflicted.push({
            index: indexName,
            error: error instanceof Error ? error.message : String(error),
          })
          continue
        }
      }
      result.updated.push(indexName)
    }

    return result
  }

  private async addMissingProperties(indexName: string, config: IndexConfig) {
    const properties = config.mappings?.properties
    if (!properties) return

    const current = await this.client_.indices.getMapping({ index: indexName })
    const existing = Object.values(current)[0]?.mappings?.properties ?? {}
    const missing = Object.fromEntries(
      Object.entries(properties).filter(([field]) => !(field in existing))
    )

    if (Object.keys(missing).length) {
      await this.client_.indices.putMapping({
        index: indexName,
        properties: missing,
      })
    }
  }

  async recreateIndexes() {
    const configs = this.indexConfigs_
    await Promise.all(
      Object.entries(configs).map(([indexName, config]) =>
        this.recreateIndex(indexName, config)
      )
    )
  }

  getIndexName(type: string): string {
    return type
  }

  private getTransformedDocuments(
    type: string,
    documents: Record<string, unknown>[]
  ): Record<string, unknown>[] {
    if (!documents?.length) {
      return []
    }

    const indexConfig = this.indexConfigs_[type]
    const customTransformer = indexConfig?.transformer

    if (customTransformer) {
      return documents.map((document) => {
        const transformed = customTransformer(document)
        if (
          type === 'products' &&
          !('sales_channel_ids' in transformed) &&
          'sales_channels' in document
        ) {
          transformed.sales_channel_ids = getSalesChannelIds(document)
        }
        return transformed
      })
    }

    if (type === 'products') {
      return documents.map(transformProduct)
    }

    if (type === 'categories') {
      return documents.map(transformCategory)
    }

    return documents
  }
}
