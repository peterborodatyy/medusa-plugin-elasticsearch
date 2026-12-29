import { search } from '@medusajs/framework/utils'
import { defineProductSearchIndex } from 'medusa-plugin-elasticsearch/indexes'

// `material` exercises extending the built-in fields through `graph_fields`.
export default defineProductSearchIndex({
  provider:
    process.env.SEARCH_ENGINE === 'opensearch'
      ? 'search-opensearch'
      : 'search-elasticsearch',
  currencies: ['usd'],
  locales: ['de-DE', 'fr-FR'],
  embedding: { dimensions: 8 },
  fields: {
    material: search.keyword().filterable(),
    weight: search
      .float()
      .filterable()
      .sortable()
      .facetable({ types: ['range', 'stats', 'value'] }),
  },
  graph_fields: ['material', 'weight'],
})
