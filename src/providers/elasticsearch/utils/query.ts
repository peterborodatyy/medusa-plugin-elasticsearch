import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import { buildFacetAggregations, normalizeFacets } from './facets'
import { compileFilters } from './filters'
import { buildFieldPlan, type PlannedField } from './mapping'

const SEARCH_SCORE_KEY = '_score'

function weighted(field: PlannedField): string {
  const weight =
    typeof field.field.searchable === 'object'
      ? field.field.searchable.weight
      : undefined
  return weight ? `${field.path}^${weight}` : field.path
}

const fail = (message: string): never => {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}
export function buildSearchBody(input: SearchTypes.ProviderSearchQuery): {
  body: Record<string, any>
  facets: ReturnType<typeof normalizeFacets>
  count: string
} {
  const index = input.index
  const plan = buildFieldPlan(index.fields, index.primary_key)
  const options: any = input.search_options ?? {}
  if (options.locales?.length)
    fail('Query-time locales are not supported by the Elasticsearch provider')
  if (options.vector)
    fail('Vector search is not supported by the Elasticsearch provider')
  if (input.pagination?.cursor)
    fail('Cursor pagination is not supported by the Elasticsearch provider')
  const q = input.q?.trim() ?? ''
  const searchable = [...plan.fields.values()].filter((f) => f.field.searchable)
  for (const name of options.attributes_to_search_on ?? []) {
    if (!plan.fields.get(name)?.field.searchable)
      fail(`Field "${name}" is not searchable`)
  }
  const fields: string[] = (
    options.attributes_to_search_on
      ? searchable.filter((f) =>
          options.attributes_to_search_on.includes(f.path)
        )
      : searchable
  ).map(weighted)
  const typo = index.settings?.typo_tolerance as any
  const fuzzyEnabled =
    typo?.enabled !== false && options.typo_tolerance !== false
  const fuzziness = `AUTO:${typo?.min_word_size_for_one_typo ?? 5},${typo?.min_word_size_for_two_typos ?? 9}`
  const exactFields = fields.filter((f: string) =>
    (typo?.disabled_on_attributes ?? []).includes(f.split('^')[0])
  )
  const fuzzyFields = fields.filter((f: string) => !exactFields.includes(f))
  let textClause: any = { match_all: {} }
  if (q) {
    const strategy = options.match_strategy ?? 'all'
    const make = (text: string, fs: string[], extra: any = {}) => ({
      multi_match: {
        query: text,
        fields: fs,
        operator: 'and',
        ...(fuzzyEnabled ? { fuzziness } : {}),
        ...extra,
      },
    })
    const exact = (text: string) =>
      exactFields.length ? make(text, exactFields, { fuzziness: 0 }) : undefined
    if (!fields.length) textClause = { match_none: {} }
    else if (strategy === 'any')
      textClause = {
        bool: {
          should: [
            make(q, fuzzyFields, { operator: 'or' }),
            exact(q),
            { multi_match: { query: q, fields, type: 'phrase' } },
          ].filter(Boolean),
          minimum_should_match: 1,
        },
      }
    else {
      const terms: string[] = q.split(/\s+/).filter(Boolean)
      const must = terms.map((term, i) => ({
        bool: {
          should: [
            make(
              term,
              fuzzyFields,
              strategy === 'last' && i === terms.length - 1
                ? { type: 'bool_prefix' }
                : {}
            ),
            exact(term),
          ].filter(Boolean),
          minimum_should_match: 1,
        },
      }))
      textClause = {
        bool: {
          must,
          should: [{ multi_match: { query: q, fields, type: 'phrase' } }],
        },
      }
    }
  }
  const filters = compileFilters(input.filters, plan).bool.filter
  const query = { bool: { must: [textClause], filter: filters } }
  const count = options.count ?? 'exact'
  const body: Record<string, any> = {
    query,
    _source: input.attributes_to_retrieve.length
      ? input.attributes_to_retrieve
      : false,
    from: input.pagination?.skip ?? 0,
    size: input.pagination?.take ?? 20,
    ...(count === 'exact'
      ? { track_total_hits: true }
      : count === 'none'
        ? { track_total_hits: false }
        : {}),
  }
  if (options.min_score !== undefined) body.min_score = options.min_score
  const order = input.pagination?.order as Record<string, string> | undefined
  if (order)
    body.sort = Object.entries(order).map(([field, direction]) => {
      if (field === SEARCH_SCORE_KEY) return { _score: direction.toLowerCase() }
      const planned = plan.fields.get(field)
      if (!planned?.field.sortable) fail(`Field "${field}" is not sortable`)
      return { [planned!.target]: direction.toLowerCase() }
    })
  const distinct = options.distinct ?? index.settings?.distinct_attribute
  if (distinct) {
    const planned = plan.fields.get(distinct)
    if (!planned) fail(`Unknown distinct field "${distinct}"`)
    body.collapse = { field: planned!.target }
    body.aggs = {
      ...(body.aggs ?? {}),
      distinct_count: { cardinality: { field: planned!.target } },
    }
  }
  const facets = normalizeFacets(options.facets, plan)
  Object.assign(
    body,
    facets.length
      ? { aggs: { ...(body.aggs ?? {}), ...buildFacetAggregations(facets) } }
      : {}
  )
  if (q && options.highlight) {
    const highlight =
      options.highlight === true ? { fields: [] } : options.highlight
    const snippet = highlight.snippet
    const highlightFields: string[] = highlight.fields?.length
      ? highlight.fields
      : fields.map((f: string) => f.split('^')[0])
    body.highlight = {
      fields: Object.fromEntries(
        highlightFields.map((f: string) => [
          f,
          snippet
            ? {
                fragment_size:
                  typeof snippet === 'object' ? snippet.length : 100,
              }
            : { number_of_fragments: 0 },
        ])
      ),
      pre_tags: [highlight.pre_tag ?? '<em>'],
      post_tags: [highlight.post_tag ?? '</em>'],
    }
  }
  Object.assign(body, options.provider_options?.elasticsearch ?? {})
  return { body, facets, count }
}
