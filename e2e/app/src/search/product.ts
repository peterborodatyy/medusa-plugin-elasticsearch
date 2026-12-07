import { search } from '@medusajs/framework/utils'
import { defineProductSearchIndex } from 'medusa-plugin-elasticsearch/indexes'

// `material` exercises extending the built-in fields through `graph_fields`.
export default defineProductSearchIndex({
  fields: { material: search.keyword().filterable() },
  graph_fields: ['material'],
})
