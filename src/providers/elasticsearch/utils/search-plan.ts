import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { validateVector } from './embeddings'
import { wrapElasticsearchError } from './errors'
import { mapFacetResults } from './facets'
import { fuseRanks, type RankedHit } from './fusion'
import { localizeHit } from './locales'
import { buildFieldPlan, type FieldPlan, type PlannedField } from './mapping'
import { buildSearchBody } from './query'
import { mapSearchResult } from './results'

type Document = Record<string, unknown>
type Response = estypes.SearchResponse<Document>
type Query = estypes.QueryDslQueryContainer

/** One entry of a multi-search response: a result or an error. */
export type SearchResponseItem = estypes.MsearchResponseItem<Document>

/** The Elasticsearch searches one query needs, and how to read their responses. */
export type SearchPlan = {
  bodies: estypes.SearchRequest[]
  toResult: (responses: SearchResponseItem[]) => SearchTypes.SearchResult
}

export type EmbedQuery = (
  text: string,
  field: PlannedField
) => Promise<number[]>

// Elasticsearch's default `max_result_window`, and its limit for `k`.
const MAX_WINDOW = 10000

const fail = (message: string): never => {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}

export async function planSearch(
  input: SearchTypes.ProviderSearchQuery,
  embedQuery: EmbedQuery
): Promise<SearchPlan> {
  const vector = input.search_options?.vector
  const ratio = vector
    ? (vector.semantic_ratio ?? (input.q?.trim() ? 0.5 : 1))
    : 0
  return vector && ratio > 0
    ? planVectorSearch(input, vector, ratio, embedQuery)
    : planKeywordSearch(input)
}

function planKeywordSearch(input: SearchTypes.ProviderSearchQuery): SearchPlan {
  const { body, facets, count } = buildSearchBody(input)
  return {
    bodies: [body],
    toResult: ([response]) =>
      mapSearchResult(unwrap(response), input, facets, count),
  }
}

async function planVectorSearch(
  input: SearchTypes.ProviderSearchQuery,
  vector: SearchTypes.SearchVectorOptions,
  ratio: number,
  embedQuery: EmbedQuery
): Promise<SearchPlan> {
  const options = input.search_options ?? {}
  const overrides = options.provider_options?.elasticsearch ?? {}
  const plan = buildFieldPlan(input.index.fields, input.index.primary_key)
  const field = resolveVectorField(vector, plan)
  const hybrid = Boolean(input.q?.trim()) && ratio < 1
  const skip = input.pagination?.skip ?? 0
  const take = input.pagination?.take ?? 20
  const order = input.pagination?.order ?? {}
  const otherOrder = Object.keys(order).filter((key) => key !== '_score')
  // Only the nearest candidates are fetched, so sorting them by another field
  // would look right while leaving out better matches.
  if (otherOrder.length)
    fail(
      `Vector search results can only be ordered by "_score" (got "${otherOrder.join('", "')}")`
    )
  if (skip + take > MAX_WINDOW)
    fail(`Vector search cannot page past ${MAX_WINDOW} results`)

  // The keyword builder also validates and compiles everything both kinds of
  // search share: filters, facets, distinct, source fields and count mode.
  const { body, facets, count } = buildSearchBody({
    ...input,
    q: hybrid ? input.q : undefined,
    search_options: { ...options, provider_options: undefined },
  })
  const filter = (body.query?.bool?.filter ?? []) as Query[]
  const distinct = body.collapse?.field

  const bodies: estypes.SearchRequest[] = []
  if (take > 0) {
    const queryVector = vector.value
      ? validateVector(vector.value, field)
      : await embedQuery(vector.query!, field)
    const window = candidateWindow(skip + take)
    const knn: Query = {
      knn: {
        field: field.path,
        query_vector: queryVector,
        k: window,
        // The vector index is approximate. Looking at more candidates than are
        // kept avoids missing close matches among many similar products.
        num_candidates: Math.min(MAX_WINDOW, window * 5),
        // Inside `knn`, so filters apply before the nearest-neighbour cut.
        ...(filter.length ? { filter } : {}),
      },
    }
    if (hybrid) {
      const arm: estypes.SearchRequest = {
        from: 0,
        size: window,
        track_total_hits: false,
        _source: body._source,
        ...(distinct ? { fields: [distinct] } : {}),
      }
      bodies.push(
        {
          ...overrides,
          ...arm,
          query: body.query,
          ...(body.highlight ? { highlight: body.highlight } : {}),
        },
        { ...overrides, ...arm, query: knn }
      )
    } else
      bodies.push({
        query: knn,
        from: skip,
        size: take,
        track_total_hits: false,
        _source: body._source,
        ...(body.min_score === undefined ? {} : { min_score: body.min_score }),
        ...(body.sort ? { sort: body.sort } : {}),
        ...(body.collapse ? { collapse: body.collapse } : {}),
        ...overrides,
      })
  }

  // A kNN search only counts the neighbours it returns, so totals and facets
  // need a search over everything that can match.
  const counted = count !== 'none' || facets.length > 0
  if (counted) {
    const hasVector: Query = { exists: { field: field.path } }
    bodies.push({
      size: 0,
      query: {
        bool: {
          filter: [
            ...filter,
            hybrid
              ? {
                  bool: {
                    should: [body.query!, hasVector],
                    minimum_should_match: 1,
                  },
                }
              : hasVector,
          ],
        },
      },
      ...(body.track_total_hits === undefined
        ? {}
        : { track_total_hits: body.track_total_hits }),
      ...(body.aggs ? { aggs: body.aggs } : {}),
    })
  }

  return {
    bodies,
    toResult: (items) => {
      const responses = items.map(unwrap)
      const totals = counted ? responses.pop() : undefined
      const base = mapSearchResult(
        {
          took: Math.max(0, ...items.map((item) => unwrap(item).took ?? 0)),
          hits: {
            total: totals?.hits?.total,
            hits: hybrid ? [] : (responses[0]?.hits?.hits ?? []),
          },
          aggregations: totals?.aggregations,
        } as Response,
        input,
        [],
        count
      )
      return {
        ...base,
        ...(hybrid && take > 0
          ? { hits: hybridHits(responses, input, ratio, distinct) }
          : {}),
        ...(facets.length
          ? { facets: mapFacetResults(facets, totals?.aggregations) }
          : {}),
      }
    },
  }
}

function hybridHits(
  [keyword, vector]: Response[],
  input: SearchTypes.ProviderSearchQuery,
  ratio: number,
  distinct: string | undefined
): SearchTypes.SearchResult['hits'] {
  const options = input.search_options ?? {}
  const skip = input.pagination?.skip ?? 0
  const take = input.pagination?.take ?? 20
  let ranked: RankedHit[] = fuseRanks(
    keyword.hits.hits,
    vector.hits.hits,
    ratio
  )
  if (distinct) {
    // Like `collapse`, documents without a value form one group.
    const seen = new Set<unknown>()
    ranked = ranked.filter(({ hit }) => {
      const value = (hit.fields?.[distinct] as unknown[] | undefined)?.[0]
      if (seen.has(value)) return false
      seen.add(value)
      return true
    })
  }
  const minScore = options.min_score
  if (minScore !== undefined)
    ranked = ranked.filter(({ score }) => score >= minScore)
  if (input.pagination?.order?._score === 'ASC') ranked.reverse()
  return ranked.slice(skip, skip + take).map(({ hit, score }) => {
    const { document, highlight } = localizeHit(hit, input)
    return {
      id: hit._id as string,
      document,
      ...(options.include_score ? { score } : {}),
      ...(highlight ? { highlights: highlight } : {}),
    }
  })
}

/**
 * How many candidates to rank for a page ending at `end`. Grows in steps, so
 * neighbouring pages rank the same candidates and do not repeat or skip hits.
 */
function candidateWindow(end: number): number {
  return Math.min(MAX_WINDOW, Math.ceil(end / 50) * 100)
}

function resolveVectorField(
  vector: SearchTypes.SearchVectorOptions,
  plan: FieldPlan
): PlannedField {
  const vectors = [...plan.fields.values()].filter((f) => f.type === 'vector')
  const field = vector.field
    ? vectors.find((f) => f.path === vector.field)
    : vectors.length === 1
      ? vectors[0]
      : undefined
  if (!field)
    return fail(
      vector.field
        ? `Field "${vector.field}" is not a vector field`
        : vectors.length
          ? 'search_options.vector.field is required when the index has more than one vector field'
          : 'search_options.vector requires a vector field on the index'
    )
  if (Boolean(vector.value) === Boolean(vector.query))
    fail('Vector search requires either "value" or "query", and not both')
  if (vector.query && !field.field.embed)
    fail(
      `search_options.vector.query requires vector field "${field.path}" to declare "embed"`
    )
  return field
}

function unwrap(item: SearchResponseItem): Response {
  if ('error' in item && item.error)
    return wrapElasticsearchError(
      Object.assign(
        new Error(item.error.reason ?? 'Elasticsearch multi-search failed'),
        { statusCode: item.status, meta: { body: { error: item.error } } }
      )
    )
  return item as Response
}
