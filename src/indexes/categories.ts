import {
  defineSearchIndex,
  graphConsume,
  graphSeed,
  search,
} from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'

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

export type CategorySearchIndexOptions = {
  name?: string
  provider?: string
  fields?: SearchTypes.SearchSchema
  events?: string[]
  /** Extra `query.graph` fields to read, e.g. for fields added through `fields`. */
  graph_fields?: string[]
}

export function defineCategorySearchIndex(
  options: CategorySearchIndexOptions = {}
) {
  const fields = search.define({
    ...categoryFields.schema,
    ...(options.fields ?? {}),
  })
  const read = [...new Set([...graphFields, ...(options.graph_fields ?? [])])]
  return defineSearchIndex({
    name: options.name ?? 'product_category',
    entity: 'product_category',
    provider: options.provider ?? 'search-elasticsearch',
    primary_key: 'id',
    fields,
    events: options.events ?? [
      'product-category.created',
      'product-category.updated',
      'product-category.deleted',
    ],
    seed: graphSeed<typeof fields, CategoryGraphRow>({
      fields: read,
      transform: transformCategories,
    }),
    consume: graphConsume<typeof fields, CategoryGraphRow>({
      fields: read,
      transform: transformCategories,
    }),
  })
}
