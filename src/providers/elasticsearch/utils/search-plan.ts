import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { MAX_WINDOW, planPage, type Page } from './cursor'
import { validateVector } from './embeddings'
import { wrapElasticsearchError } from './errors'
import { mapFacetResults } from './facets'
import { fuseRanks, type RankedHit } from './fusion'
import { buildFieldPlan, type FieldPlan, type PlannedField } from './mapping'
import { buildSearchBody, overridesOrder } from './query'
import { mapSearchResult } from './results'
import { elasticsearchDialect, type SearchDialect } from './dialect'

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

const fail = (message: string): never => {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}

export async function planSearch(
  input: SearchTypes.ProviderSearchQuery,
  embedQuery: EmbedQuery,
  dialect: SearchDialect = elasticsearchDialect
): Promise<SearchPlan> {
  const vector = input.search_options?.vector
  const ratio = vector
    ? (vector.semantic_ratio ?? (input.q?.trim() ? 0.5 : 1))
    : 0
  return vector && ratio > 0
    ? planVectorSearch(input, vector, ratio, embedQuery, dialect)
    : planKeywordSearch(input, dialect)
}

function planKeywordSearch(
  input: SearchTypes.ProviderSearchQuery,
  dialect: SearchDialect
): SearchPlan {
  const { body, facets, count, page } = buildSearchBody(input, dialect)
  return {
    bodies: [body],
    toResult: ([response]) =>
      mapSearchResult(unwrap(response), input, facets, count, page, dialect),
  }
}

async function planVectorSearch(
  input: SearchTypes.ProviderSearchQuery,
  vector: SearchTypes.SearchVectorOptions,
  ratio: number,
  embedQuery: EmbedQuery,
  dialect: SearchDialect
): Promise<SearchPlan> {
  const options = input.search_options ?? {}
  const overrides = options.provider_options?.[dialect.key] ?? {}
  const plan = buildFieldPlan(input.index.fields, input.index.primary_key)
  const field = resolveVectorField(vector, plan)
  const hybrid = Boolean(input.q?.trim()) && ratio < 1
  const order = input.pagination?.order ?? {}
  const ascending = order._score === 'ASC'
  const planned = planPage(input, dialect)
  // The worst candidates change with their number, which grows with the page, so
  // a cursor could not continue after them.
  const page: Page = ascending
    ? { ...planned, size: planned.take, next: () => undefined }
    : planned
  const { position, take, size } = page
  const otherOrder = Object.keys(order).filter((key) => key !== '_score')
  // Only the nearest candidates are fetched, so sorting them by another field
  // would look right while leaving out better matches.
  if (otherOrder.length)
    fail(
      `Vector search results can only be ordered by "_score" (got "${otherOrder.join('", "')}")`
    )
  if (position + take > MAX_WINDOW)
    fail(`Vector search cannot page past ${MAX_WINDOW} results`)

  // The keyword builder also validates and compiles everything both kinds of
  // search share: filters, facets, distinct, source fields and count mode.
  const { body, facets, count } = buildSearchBody(
    {
      ...input,
      q: hybrid ? input.q : undefined,
      pagination: {
        ...input.pagination,
        cursor: undefined,
        // Both rankings are fused best first, whatever the requested order.
        ...(hybrid ? { order: undefined } : {}),
      },
      search_options: { ...options, provider_options: undefined },
    },
    dialect
  )
  const filter = (body.query?.bool?.filter ?? []) as Query[]
  const distinct = body.collapse?.field
  const sorts = (body.sort ?? []) as estypes.SortCombinations[]
  // An override that decides the order leaves only what the caller asked for.
  const sort = overridesOrder(overrides)
    ? sorts.slice(0, hybrid ? 0 : Object.keys(order).length)
    : sorts

  const bodies: estypes.SearchRequest[] = []
  if (take > 0) {
    const queryVector = vector.value
      ? validateVector(vector.value, field, dialect)
      : await embedQuery(vector.query!, field)
    const window = candidateWindows(position + size).at(-1)!
    const knn = dialect.knnQuery({
      field: field.path,
      vector: queryVector,
      k: window,
      // The vector index is approximate. Looking at more candidates than are
      // kept avoids missing close matches among many similar products.
      numCandidates: Math.min(MAX_WINDOW, window * 5),
      // Inside the kNN query, so that they apply before the nearest-neighbour
      // cut.
      filter,
    })
    if (hybrid) {
      const arm: estypes.SearchRequest = {
        from: 0,
        size: window,
        track_total_hits: false,
        _source: body._source,
        ...('_source' in overrides
          ? { _source: overrides._source as typeof body._source }
          : {}),
        ...(sort.length ? { sort } : {}),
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
        from: position,
        size,
        track_total_hits: false,
        _source: body._source,
        ...(body.min_score === undefined ? {} : { min_score: body.min_score }),
        ...(sort.length ? { sort } : {}),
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
      const hits = !take
        ? []
        : hybrid
          ? hybridHits(responses, input, ratio, distinct, page)
          : responses[0].hits.hits
      const result = mapSearchResult(
        {
          took: Math.max(0, ...items.map((item) => unwrap(item).took ?? 0)),
          hits: {
            total: totals?.hits?.total,
            hits,
          },
          aggregations: totals?.aggregations,
        } as Response,
        input,
        [],
        count,
        page,
        dialect
      )
      return {
        ...result,
        ...(facets.length
          ? { facets: mapFacetResults(facets, totals?.aggregations) }
          : {}),
      }
    },
  }
}

/**
 * Ranking more candidates changes the order of all of them. So the ranking is
 * built in stages: each one adds to the results of the stage before, from twice
 * as many candidates. Every page then continues the same list.
 */
function hybridHits(
  [keyword, vector]: Response[],
  input: SearchTypes.ProviderSearchQuery,
  ratio: number,
  distinct: string | undefined,
  { position, size }: Page
): RankedHit['hit'][] {
  const minScore = input.search_options?.min_score
  const ascending = input.pagination?.order?._score === 'ASC'
  const windows = candidateWindows(position + size)
  // Only these carry highlights.
  const keywordHits = new Map(keyword.hits.hits.map((hit) => [hit._id, hit]))
  const ranked: RankedHit[] = []
  const seen = new Set<unknown>()
  for (const window of ascending ? windows.slice(-1) : windows) {
    const candidates = fuseRanks(
      keyword.hits.hits.slice(0, window),
      vector.hits.hits.slice(0, window),
      ratio
    )
    if (ascending) candidates.reverse()
    for (const { hit, score } of candidates) {
      if (!ascending && ranked.length >= stageEnd(window)) break
      // Like `collapse`, documents without a value form one group.
      const key = distinct
        ? (hit.fields?.[distinct] as unknown[] | undefined)?.[0]
        : hit._id
      if (seen.has(key) || (minScore !== undefined && score < minScore))
        continue
      seen.add(key)
      ranked.push({ hit: keywordHits.get(hit._id) ?? hit, score })
    }
  }
  return ranked
    .slice(position, position + size)
    .map(({ hit, score }) => ({ ...hit, _score: score }))
}

const FIRST_WINDOW = 100

/** How many candidates each stage ranks, to know the first `end` results. */
function candidateWindows(end: number): number[] {
  const windows = [FIRST_WINDOW]
  while (stageEnd(windows.at(-1)!) < end)
    windows.push(Math.min(MAX_WINDOW, windows.at(-1)! * 2))
  return windows
}

/** Only the better half is final, except in the last possible stage. */
function stageEnd(window: number): number {
  return window < MAX_WINDOW ? window / 2 : Infinity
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
      Object.assign(new Error(item.error.reason ?? 'Multi-search failed'), {
        statusCode: item.status,
        meta: { body: { error: item.error } },
      })
    )
  return item as Response
}
