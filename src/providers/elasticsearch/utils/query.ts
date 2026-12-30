import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { planPage, type Page } from './cursor'
import { buildFacetAggregations, normalizeFacets } from './facets'
import { compileFilters } from './filters'
import {
  declaredLocales,
  localizedPaths,
  requestedLocalePaths,
  sourcePaths,
} from './locales'
import { buildFieldPlan, type PlannedField } from './mapping'
import { elasticsearchDialect, type SearchDialect } from './dialect'

const SEARCH_SCORE_KEY = '_score'

function weighted(field: PlannedField): string {
  const weight =
    typeof field.field.searchable === 'object'
      ? field.field.searchable.weight
      : undefined
  return weight ? `${field.path}^${weight}` : field.path
}

const MAX_CHECKED_TERMS = 8

const anyOf = (
  clauses: (estypes.QueryDslQueryContainer | undefined)[]
): estypes.QueryDslQueryContainer => ({
  bool: {
    should: clauses.filter((clause) => clause !== undefined),
    minimum_should_match: 1,
  },
})

const fail = (message: string): never => {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}

/** Whether a provider override decides the order, or cannot work with a sort. */
export function overridesOrder(overrides: Record<string, unknown>): boolean {
  return [
    'sort',
    'search_after',
    'collapse',
    'rescore',
    'retriever',
    'knn',
  ].some((key) => key in overrides)
}

function sortBy(
  field: PlannedField,
  order: 'asc' | 'desc',
  dialect: SearchDialect
): estypes.SortCombinations {
  const remapped = field.field.provider_options?.[dialect.key]?.type
  if (!['date', 'integer', 'boolean'].includes(field.type) || remapped)
    return { [field.target]: order }
  // Missing values sort as the largest 64-bit integer, which JavaScript cannot
  // represent, so a cursor could not continue after them.
  const missing =
    order === 'asc' ? Number.MAX_SAFE_INTEGER : -Number.MAX_SAFE_INTEGER
  return {
    [field.target]: {
      order,
      missing,
      // As booleans, the engines would not accept that number.
      ...(field.type === 'boolean' ? { numeric_type: 'long' as const } : {}),
    },
  }
}

export function buildSearchBody(
  input: SearchTypes.ProviderSearchQuery,
  dialect: SearchDialect = elasticsearchDialect
): {
  body: estypes.SearchRequest
  facets: ReturnType<typeof normalizeFacets>
  count: string
  page: Page
} {
  const index = input.index
  const plan = buildFieldPlan(index.fields, index.primary_key)
  const options = input.search_options ?? {}
  const localePaths = requestedLocalePaths(input, dialect)
  const localize = (path: string) => localizedPaths(path, localePaths, plan)
  const q = input.q?.trim() ?? ''
  const translatedCopies = Object.values(declaredLocales(index, dialect))
  const searchable = [...plan.fields.values()].filter(
    (f) =>
      f.field.searchable &&
      // Translations are only searched when a query asks for their locale.
      !translatedCopies.some((path) => f.path.startsWith(`${path}.`))
  )
  for (const name of options.attributes_to_search_on ?? []) {
    if (!plan.fields.get(name)?.field.searchable)
      fail(`Field "${name}" is not searchable`)
  }
  const fields: string[] = (
    options.attributes_to_search_on
      ? searchable.filter((f) =>
          options.attributes_to_search_on?.includes(f.path)
        )
      : searchable
  )
    .flatMap((f) => localize(f.path))
    .map((path) => weighted(plan.fields.get(path)!))
  const typo = index.settings?.typo_tolerance
  const fuzzyEnabled =
    typo?.enabled !== false && options.typo_tolerance !== false
  const fuzziness = `AUTO:${typo?.min_word_size_for_one_typo ?? 5},${typo?.min_word_size_for_two_typos ?? 9}`
  const exactPaths = (typo?.disabled_on_attributes ?? []).flatMap(localize)
  const exactFields = fields.filter((f: string) =>
    exactPaths.includes(f.split('^')[0])
  )
  const fuzzyFields = fields.filter((f: string) => !exactFields.includes(f))
  let textClause: estypes.QueryDslQueryContainer = { match_all: {} }
  if (q) {
    const strategy = options.match_strategy ?? 'all'
    const make = (
      text: string,
      fs: string[],
      extra: Record<string, unknown> = {}
    ): estypes.QueryDslQueryContainer =>
      ({
        multi_match: {
          query: text,
          fields: fs,
          operator: 'and',
          ...(fuzzyEnabled ? { fuzziness } : {}),
          ...extra,
        },
      }) as estypes.QueryDslQueryContainer
    const exact = (text: string, extra: Record<string, unknown> = {}) =>
      exactFields.length
        ? make(text, exactFields, { fuzziness: 0, ...extra })
        : undefined
    if (!fields.length) textClause = { match_none: {} }
    else if (strategy === 'any')
      textClause = anyOf([
        make(q, fuzzyFields, { operator: 'or' }),
        exact(q),
        { multi_match: { query: q, fields, type: 'phrase' } },
      ])
    else {
      const terms: string[] = q.split(/\s+/).filter(Boolean)
      const last = strategy === 'last' ? { type: 'bool_prefix' } : {}
      // Language analyzers drop words such as "the". Every term has to match, so
      // a dropped one must not rule out all documents.
      const dropped = localePaths.length ? { zero_terms_query: 'all' } : {}
      const must = terms.map((term, i) =>
        anyOf([
          make(term, fuzzyFields, {
            ...(i === terms.length - 1 ? last : {}),
            ...dropped,
          }),
          exact(term, dropped),
        ])
      )
      // It must not let in all of them either, so one word has to match for
      // real. Checking the longest ones is enough: dropped words are short.
      const checked = [...new Set(terms)]
        .sort((a, b) => b.length - a.length)
        .slice(0, MAX_CHECKED_TERMS)
      const cheap = { fuzzy_rewrite: 'constant_score' }
      const filter = localePaths.length
        ? anyOf([
            ...checked.flatMap((term) => [
              make(term, fuzzyFields, cheap),
              exact(term, cheap),
            ]),
            // The start of a word can look like one that is dropped.
            ...(strategy === 'last'
              ? [
                  make(terms.at(-1)!, fields, last),
                  make(terms.at(-1)!, fields, {
                    ...last,
                    analyzer: 'standard',
                  }),
                ]
              : []),
          ])
        : undefined
      textClause = {
        bool: {
          must,
          ...(filter ? { filter } : {}),
          should: [{ multi_match: { query: q, fields, type: 'phrase' } }],
        },
      }
    }
  }
  const compiledFilters = compileFilters(input.filters, plan)
  const filters =
    compiledFilters && 'bool' in compiledFilters
      ? (compiledFilters.bool?.filter ?? [])
      : []
  const query = { bool: { must: [textClause], filter: filters } }
  const count = options.count ?? 'exact'
  const body: estypes.SearchRequest = {
    query,
    _source: input.attributes_to_retrieve.length
      ? sourcePaths(input.attributes_to_retrieve, localePaths[0])
      : false,
    ...(count === 'exact'
      ? { track_total_hits: true }
      : count === 'none'
        ? { track_total_hits: false }
        : {}),
  }
  if (options.min_score !== undefined) body.min_score = options.min_score
  const order = input.pagination?.order
  const sort = Object.entries(order ?? {}).map(
    ([field, direction]): estypes.SortCombinations => {
      const directionKey = direction.toLowerCase() as 'asc' | 'desc'
      if (field === SEARCH_SCORE_KEY) return { _score: { order: directionKey } }
      const planned = plan.fields.get(field)
      if (!planned?.field.sortable) fail(`Field "${field}" is not sortable`)
      const [path] = localize(field)
      return sortBy(plan.fields.get(path)!, directionKey, dialect)
    }
  )
  const distinct = options.distinct ?? index.settings?.distinct_attribute
  // Ends every order with the primary key, so that equal hits keep their
  // places from page to page.
  const primaryKey = plan.fields.get(index.primary_key)
  const overrides = options.provider_options?.[dialect.key] ?? {}
  const totalOrder = Boolean(primaryKey) && !overridesOrder(overrides)
  if (totalOrder) {
    if (!sort.length) sort.push({ _score: { order: 'desc' } })
    if (!order?.[index.primary_key])
      sort.push(sortBy(primaryKey!, 'asc', dialect))
  }
  if (sort.length) body.sort = sort
  // Elasticsearch cannot continue after a hit when it collapses results.
  const page = planPage(
    input,
    dialect,
    totalOrder && !distinct ? sort.length : undefined
  )
  body.size = page.size
  if (page.after) body.search_after = page.after as estypes.SortResults
  // Without hits to fetch, a position past the window would only be an error.
  else body.from = page.take ? page.position : 0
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
      ? highlight.fields.flatMap(localize)
      : fields.map((f) => f.split('^')[0])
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
      pre_tags: [highlight.pre_tag ?? '<mark>'],
      post_tags: [highlight.post_tag ?? '</mark>'],
    }
  }
  Object.assign(body, overrides)
  return { body, facets, count, page }
}
