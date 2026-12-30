// Drives real InstantSearch widgets, without a browser, against the running
// Medusa app through Medusa's InstantSearch adapter. Called by
// ../elasticsearch-plugin.sh, which counts the PASS and FAIL lines.
//
// InstantSearch 5 searches facet values in a way that Medusa's adapter does not
// support yet (checked with 2.25.7), so this uses version 4.
import { createInstantSearchAdapter } from '@medusajs/instantsearch-adapter'
import pkg from 'instantsearch.js'
import connectors from 'instantsearch.js/cjs/connectors/index.js'

const {
  connectConfigure,
  connectHits,
  connectPagination,
  connectRange,
  connectRefinementList,
  connectSearchBox,
  connectSortBy,
  connectStats,
} = connectors
// Version 4 is CommonJS, whose own default export Node does not unwrap.
const instantsearch = pkg.default ?? pkg

const { searchClient } = createInstantSearchAdapter({
  baseUrl: process.env.MEDUSA ?? 'http://localhost:9000',
  path: '/store/search',
  publishableApiKey: process.env.PK,
  numericAttributes: ['min_price_usd'],
})

const search = instantsearch({ indexName: 'product', searchClient })
let failure
search.on('error', ({ error }) => (failure = error.message))

// The latest state of every widget, as a storefront would draw it.
const ui = {}
const widget = (name, connector, params = {}) =>
  connector((state) => (ui[name] = state))(params)

search.addWidgets([
  widget('configure', connectConfigure, {
    searchParameters: { hitsPerPage: 5, attributesToHighlight: ['title'] },
  }),
  widget('box', connectSearchBox),
  widget('hits', connectHits),
  widget('stats', connectStats),
  widget('pages', connectPagination),
  widget('categories', connectRefinementList, {
    attribute: 'categories.name',
    operator: 'or',
  }),
  widget('price', connectRange, { attribute: 'min_price_usd' }),
  widget('sort', connectSortBy, {
    items: [
      { label: 'Relevance', value: 'product' },
      { label: 'Price', value: 'product/sort/min_price_usd:asc' },
    ],
  }),
])
search.start()

/** Waits until the widgets show the expected value. */
async function check(name, read, expected) {
  const want = JSON.stringify(expected)
  let got
  for (let i = 0; i < 50; i++) {
    try {
      got = JSON.stringify(read())
    } catch {
      got = undefined // Not drawn yet.
    }
    if (got === want) return console.log(`  PASS ${name}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  console.log(
    `  FAIL ${name} (expected ${want}, got ${got}${failure ? `, ${failure}` : ''})`
  )
}

const published = Number(process.env.PUBLISHED)
const titles = () => ui.hits.items.map((hit) => hit.title)
const category = (name) => ui.categories.items.find((c) => c.value === name)

await check('shows every product', () => ui.stats.nbHits, published)
await check('price slider has its bounds', () => ui.price.range, {
  min: 5,
  max: 120,
})
const apparel = category('Apparel')?.count
const categories = ui.categories.items.length
const firstPage = titles()

ui.pages.refine(1)
await check(
  'second page has other products',
  () =>
    ui.pages.currentRefinement === 1 &&
    titles().length === 5 &&
    titles().every((title) => !firstPage.includes(title)),
  true
)

ui.categories.searchForItems('app')
await check(
  'category filter is searchable in any case',
  () => ui.categories.items.map((c) => c.value),
  ['Apparel']
)
ui.categories.searchForItems('')
await check(
  'clearing that search brings the categories back',
  () => ui.categories.items.length,
  categories
)

ui.categories.refine('Apparel')
await check('category filter matches its count', () => ui.stats.nbHits, apparel)
await check(
  'other categories stay visible',
  () => [category('Apparel').isRefined, ui.categories.items.length],
  [true, categories]
)
ui.categories.refine('Apparel')

ui.price.refine([10, 69])
await check('price slider filters', () => ui.stats.nbHits, 5)
ui.price.refine([undefined, undefined])
await check('clearing the filters', () => ui.stats.nbHits, published)

ui.sort.refine('product/sort/min_price_usd:asc')
await check(
  'sorts by price',
  () => ui.hits.items.map((hit) => hit.min_price_usd),
  [5, 20, 30, 40, 50]
)
ui.sort.refine('product')

ui.box.refine('hoodie')
await check('search box finds products', () => ui.stats.nbHits, 4)
await check(
  'matches are highlighted',
  () =>
    ui.hits.items.every((hit) =>
      /<mark>hoodie<\/mark>/i.test(hit._highlightResult.title.value)
    ),
  true
)

ui.configure.refine({ hitsPerPage: 5, attributesToSnippet: ['title:20'] })
await check(
  'snippets are highlighted',
  () =>
    ui.hits.items.length === 4 &&
    ui.hits.items.every((hit) =>
      /<mark>hoodie<\/mark>/i.test(hit._snippetResult.title.value)
    ),
  true
)

search.dispose()
