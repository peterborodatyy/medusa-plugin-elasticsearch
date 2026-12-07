import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { FieldPlan } from './mapping'

export type NormalizedFacet = {
  field: string
  type: 'value' | 'range' | 'stats'
  target: string
  request: any
}
export function normalizeFacets(
  requests: any[] | undefined,
  plan: FieldPlan
): NormalizedFacet[] {
  return (requests ?? []).map((raw) => {
    const request =
      typeof raw === 'string'
        ? { field: raw, type: 'value' }
        : { type: 'value', ...raw }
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
): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [i, facet] of facets.entries()) {
    const { request, target } = facet
    const key = `facet_${i}`
    if (facet.type === 'stats') out[key] = { stats: { field: target } }
    else if (facet.type === 'range') {
      const ranges = request.ranges.map((r: any) => ({
        key: r.key,
        ...(r.from === undefined ? {} : { from: r.from }),
        ...(r.to === undefined ? {} : { to: r.to }),
      }))
      out[key] = {
        [request.type === 'range' &&
        typeof request.ranges?.[0]?.from === 'string'
          ? 'date_range'
          : 'range']: { field: target, ranges },
      }
    } else {
      const terms: any = {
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
  aggregations: any
): Record<string, SearchTypes.SearchFacetResult> | undefined {
  if (!facets.length) return undefined
  const result: Record<string, any> = {}
  facets.forEach((facet, i) => {
    const agg = aggregations?.[`facet_${i}`] ?? {}
    if (facet.type === 'stats')
      result[facet.field] = {
        type: 'stats',
        min: agg.min ?? 0,
        max: agg.max ?? 0,
        avg: agg.avg ?? 0,
        sum: agg.sum ?? 0,
        count: agg.count ?? 0,
      }
    else if (facet.type === 'range')
      result[facet.field] = {
        type: 'range',
        ranges: (agg.buckets ?? []).map((b: any, n: number) => {
          const input = facet.request.ranges[n]
          return {
            key: String(
              b.key ?? input.key ?? `${input.from ?? '*'}-${input.to ?? '*'}`
            ),
            ...(input.from === undefined ? {} : { from: input.from }),
            ...(input.to === undefined ? {} : { to: input.to }),
            count: b.doc_count ?? 0,
          }
        }),
      }
    else
      result[facet.field] = {
        type: 'value',
        values: (agg.buckets ?? []).map((b: any) => ({
          value: String(b.key_as_string ?? b.key),
          count: b.doc_count ?? 0,
        })),
        other_count: agg.sum_other_doc_count ?? 0,
      }
  })
  return result
}
