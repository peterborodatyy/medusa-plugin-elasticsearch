import {
  defineSearchIndex,
  graphConsume,
  graphSeed,
  search,
} from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import {
  defineLocalization,
  translatedEntities,
  translationEvents,
  type LocaleOptions,
} from './locales'

const categoryFields = search.define({
  id: search.keyword().filterable(),
  name: search.text().searchable({ weight: 5 }).sortable(),
  handle: search.keyword().filterable(),
  description: search.text().searchable(),
  is_active: search.boolean().filterable(),
  is_internal: search.boolean().filterable(),
  parent_category_id: search.keyword().filterable(),
  rank: search.integer().sortable(),
  created_at: search.date(),
})

const graphFields = [
  'id',
  'name',
  'handle',
  'description',
  'is_active',
  'is_internal',
  'parent_category_id',
  'rank',
  'created_at',
]

// `/store/search` does not scope category indexes, so inactive and internal
// categories are kept out of the index. The graph helpers delete a category
// once this drops it.
type CategoryGraphRow = Record<string, unknown> & {
  id: string
  is_active?: boolean | null
  is_internal?: boolean | null
}

function transformCategories(rows: CategoryGraphRow[]) {
  return rows.filter((row) => row.is_active && !row.is_internal)
}

type SearchEvent = Parameters<
  NonNullable<SearchTypes.SearchIndexDefinition['consume']>
>[0]

const isTranslationEvent = (event: SearchEvent) =>
  event.name.startsWith('translation.')

async function resolveCategoryIds(
  event: SearchEvent,
  context: SearchTypes.SearchIngestionContext
): Promise<string[]> {
  const ids = [event.data]
    .flat()
    .map((row: { id?: string } | undefined) => row?.id)
    .filter((id): id is string => typeof id === 'string')
  if (!isTranslationEvent(event)) return ids
  const entities = await translatedEntities(ids, context)
  return entities
    .filter(({ reference }) => reference === 'product_category')
    .map(({ reference_id }) => reference_id)
}

export type CategorySearchIndexOptions = {
  name?: string
  provider?: string
  fields?: SearchTypes.SearchSchema
  events?: string[]
  /** Extra `query.graph` fields to read, e.g. for fields added through `fields`. */
  graph_fields?: string[]
  /**
   * Languages to index translations for, e.g. `['de-DE']`, optionally with the
   * Elasticsearch analyzer to use. Needs Medusa's Translation Module.
   */
  locales?: LocaleOptions
}

export function defineCategorySearchIndex(
  options: CategorySearchIndexOptions = {}
) {
  const baseFields = search.define({
    ...categoryFields.schema,
    ...(options.fields ?? {}),
  })
  const localization = defineLocalization(
    baseFields.toFields(),
    options.locales
  )
  const fields = {
    toFields: () => ({ ...baseFields.toFields(), ...localization?.fields }),
  }
  const transform = async (
    rows: CategoryGraphRow[],
    context: SearchTypes.SearchIngestionContext
  ) => {
    const categories = transformCategories(rows)
    return localization?.translate(categories, context) ?? categories
  }
  const read = [...new Set([...graphFields, ...(options.graph_fields ?? [])])]
  return defineSearchIndex({
    name: options.name ?? 'product_category',
    entity: 'product_category',
    provider: options.provider ?? 'search-elasticsearch',
    primary_key: 'id',
    fields,
    settings: localization?.settings,
    events: options.events ?? [
      'product-category.created',
      'product-category.updated',
      'product-category.deleted',
      ...(localization ? translationEvents : []),
    ],
    seed: graphSeed<typeof fields, CategoryGraphRow>({
      fields: read,
      transform,
    }),
    consume: graphConsume<typeof fields, CategoryGraphRow>({
      fields: read,
      transform,
      resolve_ids: resolveCategoryIds,
      // A deleted translation leaves the category in place.
      is_delete: (event) =>
        event.name.endsWith('.deleted') && !isTranslationEvent(event),
    }),
  })
}
