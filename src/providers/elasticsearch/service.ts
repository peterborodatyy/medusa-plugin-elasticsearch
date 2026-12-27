import { Client, type estypes } from '@elastic/elasticsearch'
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
import {
  embedDocuments,
  embeddedFields,
  requireEmbedder,
  validateVector,
} from './utils/embeddings'
import {
  planSearch,
  type EmbedQuery,
  type SearchResponseItem,
} from './utils/search-plan'
import { isNotFound, wrapElasticsearchError } from './utils/errors'
import { elasticsearchDialect, type SearchDialect } from './utils/dialect'

type Deps = { logger: Logger }
/** The parts of the search client the provider uses. */
export type SearchClient = {
  indices: {
    exists: (params: { index: string }) => Promise<boolean>
    getMapping: (
      params: Record<string, unknown>
    ) => Promise<
      Record<string, { mappings?: { _meta?: Record<string, unknown> } }>
    >
    delete: (params: { index: string }) => Promise<unknown>
    create: (params: Record<string, unknown>) => Promise<unknown>
    refresh: (params: { index: string }) => Promise<unknown>
  }
  cat: {
    indices: (
      params: Record<string, unknown>
    ) => Promise<Record<string, string>[]>
  }
  bulk: (params: {
    operations: Record<string, unknown>[]
    refresh: boolean
  }) => Promise<{
    errors?: boolean
    items: Record<
      string,
      {
        error?: { reason?: string; status?: number }
        delete?: { error?: { reason?: string; status?: number } }
      }
    >[]
  }>
  deleteByQuery: (params: Record<string, unknown>) => Promise<unknown>
  search: (params: Record<string, unknown>) => Promise<SearchResponseItem>
  msearch: (params: {
    searches: unknown[]
  }) => Promise<{ responses: SearchResponseItem[] }>
}

export class ElasticsearchSearchProviderService extends AbstractSearchProviderService {
  static identifier = 'search-elasticsearch'
  protected logger_: Logger
  protected options_: ElasticsearchSearchProviderOptions
  protected client: SearchClient
  protected dialect: SearchDialect
  private plans = new Map<string, FieldPlan>()

  constructor(
    { logger }: Deps,
    options: ElasticsearchSearchProviderOptions,
    client?: SearchClient,
    dialect: SearchDialect = elasticsearchDialect
  ) {
    super()
    this.logger_ = logger
    this.options_ = options
    this.client =
      client ?? (new Client(options.config) as unknown as SearchClient)
    this.dialect = dialect
  }

  async upsertIndex({
    index,
  }: {
    index: SearchTypes.ResolvedSearchIndexDefinition
  }): Promise<SearchTypes.SearchTask> {
    const name = index.physical_name
    try {
      const plan = buildFieldPlan(index.fields, index.primary_key)
      // Checked before an existing index is dropped below.
      for (const field of embeddedFields(plan))
        requireEmbedder(this.options_.embedder, field, this.dialect)
      const mappings = buildMappings(index, this.dialect)
      let exists = false
      try {
        exists = await this.client.indices.exists({ index: name })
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
          this.plans.set(name, plan)
          return { index: name, status: 'succeeded' }
        }
        await this.client.indices.delete({ index: name })
      }
      const settings = deepMerge(
        this.options_.index_settings ?? {},
        (asRecord(index.settings?.provider_options?.[this.dialect.key])
          .settings as Record<string, unknown> | undefined) ?? {}
      )
      const hasVectors = [...plan.fields.values()].some(
        (field) => field.type === 'vector'
      )
      await this.client.indices.create({
        index: name,
        settings: hasVectors
          ? deepMerge(this.dialect.vectorIndexSettings(settings), settings)
          : settings,
        mappings,
      })
      this.plans.set(name, plan)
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
          provider: `search-${this.dialect.key}`,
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
      const plan = buildFieldPlan(definition.fields, definition.primary_key)
      const embedded = embeddedFields(plan)
      for (let i = 0; i < documents.length; i += 500) {
        const batch = documents.slice(i, i + 500)
        const ready = embedded.length
          ? await embedDocuments(
              batch,
              embedded,
              requireEmbedder(
                this.options_.embedder,
                embedded[0],
                this.dialect
              ),
              this.dialect
            )
          : batch
        const operations = ready.flatMap((doc) => [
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
      this.plans.set(index, plan)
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
      const plan = {
        primary_key: (meta.primary_key as string | undefined) ?? 'id',
        fields,
      }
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
      const plan = await planSearch(input, this.queryEmbedder(), this.dialect)
      const index = input.index.physical_name
      if (plan.bodies.length === 1)
        return plan.toResult([
          await this.client.search({ index, ...plan.bodies[0] }),
        ])
      return plan.toResult(
        await this.multiSearch(plan.bodies.map((body) => ({ index, body })))
      )
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  async searchMany(
    inputs: SearchTypes.ProviderSearchQuery[]
  ): Promise<SearchTypes.SearchResult[]> {
    if (!inputs.length) return []
    try {
      const embedQuery = this.queryEmbedder()
      const plans = await Promise.all(
        inputs.map((input) => planSearch(input, embedQuery, this.dialect))
      )
      const responses = await this.multiSearch(
        plans.flatMap((plan, i) =>
          plan.bodies.map((body) => ({
            index: inputs[i].index.physical_name,
            body,
          }))
        )
      )
      let offset = 0
      return plans.map((plan) =>
        plan.toResult(responses.slice(offset, (offset += plan.bodies.length)))
      )
    } catch (error) {
      return wrapElasticsearchError(error)
    }
  }

  private async multiSearch(
    searches: { index: string; body: estypes.SearchRequest }[]
  ): Promise<SearchResponseItem[]> {
    if (!searches.length) return []
    const { responses } = await this.client.msearch({
      searches: searches.flatMap(({ index, body }) => [{ index }, body]),
    })
    return responses
  }

  /**
   * Embeds query texts, each one once: storefronts send the same query several
   * times in a request, for the hits and for every facet.
   */
  private queryEmbedder(): EmbedQuery {
    const vectors = new Map<string, Promise<number[]>>()
    return async (text, field) => {
      const embedder = requireEmbedder(
        this.options_.embedder,
        field,
        this.dialect
      )
      const vector = vectors.get(text) ?? embedder(text)
      vectors.set(text, vector)
      return validateVector(await vector, field, this.dialect)
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}
