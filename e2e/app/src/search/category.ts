import { defineCategorySearchIndex } from 'medusa-plugin-elasticsearch/indexes'

export default defineCategorySearchIndex({
  provider:
    process.env.SEARCH_ENGINE === 'opensearch'
      ? 'search-opensearch'
      : 'search-elasticsearch',
  locales: ['de-DE', 'fr-FR'],
})
