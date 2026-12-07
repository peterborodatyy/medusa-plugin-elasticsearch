import {
  defineSearchIndex,
  graphConsume,
  graphSeed,
  search,
} from '@medusajs/framework/utils'

const fields = search.define({
  id: search.keyword().filterable(),
  title: search.text().searchable().sortable(),
  handle: search.keyword().filterable(),
})

export default defineSearchIndex({
  name: 'product_collection',
  entity: 'product_collection',
  provider: 'search-postgres',
  primary_key: 'id',
  fields,
  events: [
    'product-collection.created',
    'product-collection.updated',
    'product-collection.deleted',
  ],
  seed: graphSeed({ fields: ['id', 'title', 'handle'] }),
  consume: graphConsume({ fields: ['id', 'title', 'handle'] }),
})
