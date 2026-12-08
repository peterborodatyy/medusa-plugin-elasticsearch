import { Client } from '@elastic/elasticsearch'
import type { Logger, SearchTypes } from '@medusajs/framework/types'
import { AbstractSearchProviderService } from '@medusajs/framework/utils'
import { MedusaError } from '@medusajs/framework/utils'
import type { ElasticsearchSearchProviderOptions } from './types'
import {
  buildFieldPlan,
  buildMappings,
  deepMerge,
  type FieldPlan,
} from './utils/mapping'
import { compileFilters } from './utils/filters'
import { buildSearchBody } from './utils/query'
import { mapSearchResult } from './utils/results'
import { isNotFound, wrapElasticsearchError } from './utils/errors'

type Deps = { logger: Logger }
export class ElasticsearchSearchProviderService extends AbstractSearchProviderService {
  static identifier = 'search-elasticsearch'
  protected logger_: Logger
  protected options_: ElasticsearchSearchProviderOptions
  protected client: Client
  private plans = new Map<string, FieldPlan>()

  constructor({ logger }: Deps, options: ElasticsearchSearchProviderOptions) {
    super()
    this.logger_ = logger
    this.options_ = options
    this.client = new Client(options.config)
  }

  async upsertIndex({
    index,
  }: {
    index: SearchTypes.ResolvedSearchIndexDefinition
  }): Promise<SearchTypes.SearchTask> {
    const name = index.physical_name
    try {
      let exists = false
      try {
        exists = (
          await this.client.indices.exists({ index: name })
        ).valueOf() as boolean
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
      if (exists) {
        const current = await this.client.indices.getMapping({
          index: name,
        })
        if (
          current[name]?.mappings?._meta?.definition_hash ===
          index.definition_hash
        ) {
          this.plans.set(name, buildFieldPlan(index.fields, index.primary_key))
          return { index: name, status: 'succeeded' }
        }
        await this.client.indices.delete({ index: name })
      }
      const settings = deepMerge(
        this.options_.index_settings ?? {},
        (asRecord(index.settings?.provider_options?.elasticsearch).settings as
          | Record<string, unknown>
          | undefined) ?? {}
      )
      await this.client.indices.create({
        index: name,
        settings,
        mappings: buildMappings(index),
      })
      this.plans.set(name, buildFieldPlan(index.fields, index.primary_key))
      return { index: name, status: 'succeeded' }
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async deleteIndex({
    index,
  }: {
    index: string
  }): Promise<SearchTypes.SearchTask> {
    this.plans.delete(index)
    try {
      await this.client.indices.delete({ index })
      return { index, status: 'succeeded' }
    } catch (error) {
      if (isNotFound(error)) return { index, status: 'succeeded' }
      return wrapElasticsearchError(error)
    }
  }

  async listIndexes(): Promise<SearchTypes.SearchIndexInfo[]> {
    try {
      const [mappings, cats] = await Promise.all([
        this.client.indices.getMapping({
          index: '*',
          expand_wildcards: 'open',
        }),
        this.client.cat.indices({ format: 'json', expand_wildcards: 'open' }),
      ])
      const counts = new Map<string, number>(
        (cats ?? [])
          .filter((row): row is typeof row & { index: string } =>
            Boolean(row.index)
          )
          .map((row) => [row.index, Number(row['docs.count'] ?? 0)])
      )
      return Object.entries(mappings)
        .filter(([, value]) => value.mappings?._meta?.medusa_search === true)
        .map(([name]) => ({
          name,
          provider: ElasticsearchSearchProviderService.identifier,
          document_count: counts.get(name) ?? 0,
        }))
    } catch (error) {
      if (isNotFound(error)) return []
      return wrapElasticsearchError(error)
    }
  }

  async upsertDocuments({
    index,
    definition,
    documents,
  }: {
    index: string
    definition: SearchTypes.ResolvedSearchIndexDefinition
    documents: SearchTypes.SearchDocument[]
  }): Promise<SearchTypes.SearchTask> {
    try {
      for (let i = 0; i < documents.length; i += 500) {
        const operations = documents.slice(i, i + 500).flatMap((doc) => [
          {
            index: {
              _index: index,
              _id: String(doc[definition.primary_key]),
            },
          },
          doc,
        ])
        if (!operations.length) continue
        const response = await this.client.bulk({ operations, refresh: false })
        if (response.errors) {
          const item = response.items.find((entry) => entry.index?.error)
          throw Object.assign(
            new Error(
              item?.index?.error?.reason ?? 'Elasticsearch bulk indexing failed'
            ),
            {
              statusCode: item?.index?.error?.status,
              meta: { body: { error: item?.index?.error } },
            }
          )
        }
      }
      this.plans.set(
        index,
        buildFieldPlan(definition.fields, definition.primary_key)
      )
      return { id: `refresh:${index}`, index, status: 'enqueued' }
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async waitForTask(
    task: SearchTypes.SearchTask
  ): Promise<SearchTypes.SearchTask> {
    if (!task.id?.startsWith('refresh:'))
      return { ...task, status: 'succeeded' }
    const index = task.index ?? task.id.slice('refresh:'.length)
    try {
      await this.client.indices.refresh({ index })
      return { ...task, status: 'succeeded' }
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  private async getPlan(index: string): Promise<FieldPlan> {
    const cached = this.plans.get(index)
    if (cached) return cached
    try {
      const mapping = await this.client.indices.getMapping({ index })
      const meta = mapping[index]?.mappings?._meta
      if (!meta?.medusa_search)
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          `Search index "${index}" was not found`
        )
      const fields = new Map(
        Object.entries(asRecord(meta.field_plan)) as [
          string,
          FieldPlan['fields'] extends Map<string, infer T> ? T : never,
        ][]
      )
      const plan = { primary_key: meta.primary_key ?? 'id', fields }
      this.plans.set(index, plan)
      return plan
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async deleteDocuments({
    index,
    filters,
  }: SearchTypes.SearchDeleteDocumentsInput): Promise<SearchTypes.SearchTask> {
    try {
      const plan = await this.getPlan(index)
      const keys = Object.keys(filters ?? {})
      const key = keys[0]
      const values = filters?.[key]
      if (
        keys.length === 1 &&
        (key === plan.primary_key || key === 'id') &&
        (typeof values === 'string' ||
          (Array.isArray(values) && values.every((v) => typeof v === 'string')))
      ) {
        const operations = (Array.isArray(values) ? values : [values]).flatMap(
          (id) => [{ delete: { _index: index, _id: id } }]
        )
        if (operations.length) {
          const response = await this.client.bulk({ operations, refresh: true })
          const failure = response.items.find(
            (entry) => entry.delete?.error && entry.delete.error.status !== 404
          )?.delete?.error
          if (failure) {
            throw Object.assign(
              new Error(failure.reason ?? 'Elasticsearch bulk delete failed'),
              {
                statusCode: failure.status,
                meta: { body: { error: failure } },
              }
            )
          }
        }
      } else {
        await this.client.deleteByQuery({
          index,
          query: compileFilters(filters, plan),
          refresh: true,
          conflicts: 'proceed',
        })
      }
      return { index, status: 'succeeded' }
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async clearIndex({
    index,
  }: {
    index: string
  }): Promise<SearchTypes.SearchTask> {
    try {
      await this.client.deleteByQuery({
        index,
        query: { match_all: {} },
        refresh: true,
        conflicts: 'proceed',
      })
      return { index, status: 'succeeded' }
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async search(
    input: SearchTypes.ProviderSearchQuery
  ): Promise<SearchTypes.SearchResult> {
    try {
      const { body, facets, count } = buildSearchBody(input)
      const response = await this.client.search<Record<string, unknown>>({
        index: input.index.physical_name,
        ...body,
      })
      return mapSearchResult(response, input, facets, count)
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async searchMany(
    inputs: SearchTypes.ProviderSearchQuery[]
  ): Promise<SearchTypes.SearchResult[]> {
    if (!inputs.length) return []
    try {
      const built = inputs.map((input) => buildSearchBody(input))
      const operations = inputs.flatMap((input, i) => [
        { index: input.index.physical_name },
        built[i].body,
      ])
      const response = await this.client.msearch<Record<string, unknown>>({
        searches: operations,
      })
      return response.responses.map((item, i) => {
        if ('error' in item && item.error) {
          const err = Object.assign(
            new Error(item.error.reason ?? 'Elasticsearch multi-search failed'),
            { statusCode: item.status, meta: { body: { error: item.error } } }
          )
          return wrapElasticsearchError(err)
        }
        return mapSearchResult(
          item as import('@elastic/elasticsearch').estypes.SearchResponse<
            Record<string, unknown>
          >,
          inputs[i],
          built[i].facets,
          built[i].count
        )
      })
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}
