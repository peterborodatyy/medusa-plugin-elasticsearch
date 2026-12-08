import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import type { FieldPlan } from './mapping'

type ValueFacetRequest = {
  field: string
  type: 'value'
  limit?: number
  sort?: 'count' | 'alpha'
  query?: string
}
type RangeFacetRequest = {
  field: string
  type: 'range'
  ranges: { key?: string; from?: number | string; to?: number | string }[]
}
type StatsFacetRequest = { field: string; type: 'stats' }
type NormalizedFacetRequest =
  | ValueFacetRequest
  | RangeFacetRequest
  | StatsFacetRequest

export type NormalizedFacet = {
  field: string
  type: 'value' | 'range' | 'stats'
  target: string
  request: NormalizedFacetRequest
}

export function normalizeFacets(
  requests: (string | SearchTypes.SearchFacetRequest)[] | undefined,
  plan: FieldPlan
): NormalizedFacet[] {
  return (requests ?? []).map((raw) => {
    let request: NormalizedFacetRequest
    if (typeof raw === 'string') request = { field: raw, type: 'value' }
    else if (raw.type === 'range' || raw.type === 'stats') request = raw
    else request = { ...raw, type: 'value' }
    const field = plan.fields.get(request.field)
    if (!field || !field.field.facetable)
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Field "${request.field}" is not facetable`
      )
    if (request.type === 'stats' && !['integer', 'float'].includes(field.type))
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Stats facets require a numeric field ("${request.field}")`
      )
    if (
      request.type === 'range' &&
      !['integer', 'float', 'date'].includes(field.type)
    )
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Range facets require a numeric or date field ("${request.field}")`
      )
    return {
      field: request.field,
      type: request.type,
      target: field.target,
      request,
    }
  })
}

function regexEscape(v: string) {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildFacetAggregations(
  facets: NormalizedFacet[]
): Record<string, estypes.AggregationsAggregationContainer> {
  const out: Record<string, estypes.AggregationsAggregationContainer> = {}
  for (const [i, facet] of facets.entries()) {
    const { request, target } = facet
    const key = `facet_${i}`
    if (request.type === 'stats') out[key] = { stats: { field: target } }
    else if (request.type === 'range') {
      const ranges = request.ranges.map((range) => ({
        key: range.key,
        ...(range.from === undefined ? {} : { from: range.from }),
        ...(range.to === undefined ? {} : { to: range.to }),
      }))
      out[key] = {
        [typeof request.ranges[0]?.from === 'string' ? 'date_range' : 'range']:
          { field: target, ranges },
      } as estypes.AggregationsAggregationContainer
    } else {
      const terms: estypes.AggregationsTermsAggregation = {
        field: target,
        size: request.limit ?? 10,
        order: request.sort === 'alpha' ? { _key: 'asc' } : { _count: 'desc' },
      }
      if (request.query)
        terms.include = `.*${regexEscape(String(request.query))}.*`
      out[key] = { terms }
    }
  }
  return out
}

export function mapFacetResults(
  facets: NormalizedFacet[],
  aggregations: Record<string, estypes.AggregationsAggregate> | undefined
): Record<string, SearchTypes.SearchFacetResult> | undefined {
  if (!facets.length) return undefined
  const result: Record<string, SearchTypes.SearchFacetResult> = {}
  facets.forEach((facet, i) => {
    const agg = aggregations?.[`facet_${i}`]
    if (facet.type === 'stats') {
      const stats = agg as estypes.AggregationsStatsAggregate | undefined
      result[facet.field] = {
        type: 'stats',
        min: stats?.min ?? 0,
        max: stats?.max ?? 0,
        avg: stats?.avg ?? 0,
        sum: stats?.sum ?? 0,
        count: stats?.count ?? 0,
      }
    } else if (facet.type === 'range') {
      const rawBuckets =
        (agg as estypes.AggregationsRangeAggregate | undefined)?.buckets ?? []
      const buckets = Array.isArray(rawBuckets)
        ? rawBuckets
        : Object.values(rawBuckets)
      result[facet.field] = {
        type: 'range',
        ranges: buckets.map((bucket, n) => {
          const input = (facet.request as RangeFacetRequest).ranges[n]!
          return {
            key: String(
              bucket.key ??
                input.key ??
                `${input.from ?? '*'}-${input.to ?? '*'}`
            ),
            ...(input.from === undefined ? {} : { from: input.from }),
            ...(input.to === undefined ? {} : { to: input.to }),
            count: bucket.doc_count ?? 0,
          }
        }),
      }
    } else {
      const terms = agg as estypes.AggregationsStringTermsAggregate | undefined
      const rawBuckets = terms?.buckets ?? []
      const buckets = Array.isArray(rawBuckets)
        ? rawBuckets
        : Object.values(rawBuckets)
      result[facet.field] = {
        type: 'value',
        values: buckets.map((bucket) => ({
          value: String(bucket.key_as_string ?? bucket.key),
          count: bucket.doc_count ?? 0,
        })),
        other_count: terms?.sum_other_doc_count ?? 0,
      }
    }
  })
  return result
}
