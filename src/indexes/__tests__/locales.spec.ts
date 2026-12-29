import { search } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import { defineCategorySearchIndex } from '../categories'
import { parseLocales, type LocaleOptions } from '../locales'
import { defineProductSearchIndex } from '../products'

type SearchEvent = Parameters<
  NonNullable<SearchTypes.SearchIndexDefinition['consume']>
>[0]
type GraphQuery = {
  entity: string
  filters: Record<string, string[]>
  pagination?: { take: number }
}
type Rows = Record<string, Record<string, unknown>[]>

const product = {
  id: 'prod_1',
  title: 'Shoes',
  description: 'For walking',
  status: 'published',
  collection: { id: 'col_1', title: 'Summer', handle: 'summer' },
  categories: [
    { id: 'cat_1', name: 'Footwear', handle: 'footwear' },
    { id: 'cat_2', name: 'Sale', handle: 'sale' },
  ],
  variants: [{ id: 'var_1', title: 'Large', sku: 'SKU-1' }],
}

const translation = (
  reference_id: string,
  locale_code: string,
  translations: Record<string, unknown>
) => ({ reference_id, locale_code, translations })

/** A `query.graph` that answers with the rows given per entity. */
const graphOf = (rows: Rows) =>
  jest.fn(async ({ entity }: GraphQuery) => ({ data: rows[entity] ?? [] }))

const consume = (
  definition: SearchTypes.SearchIndexDefinition,
  graph: jest.Mock,
  name: string,
  data: unknown
) =>
  definition.consume!(
    { name, data } as SearchEvent,
    {
      container: { query: { graph } },
      index: { primary_key: 'id', entity: definition.entity, name: 'index' },
    } as unknown as SearchTypes.SearchIngestionContext
  )

const localizedOf = (mutations: SearchTypes.SearchMutation[]) => {
  const [mutation] = mutations
  if (mutation?.action !== 'upsert') throw new Error('expected an upsert')
  return mutation.documents.map(
    (document) => document.localized as Record<string, unknown>
  )
}

beforeAll(() => {
  Object.assign(global, { MedusaModule: { setSearchIndex: jest.fn() } })
})

describe('locale options', () => {
  it('picks an analyzer per language and normalizes codes', () => {
    expect(parseLocales(['de-de', 'pt-BR', 'pt', 'ja', 'xx'])).toEqual([
      { code: 'de-DE', analyzer: 'german' },
      { code: 'pt-BR', analyzer: 'brazilian' },
      { code: 'pt', analyzer: 'portuguese' },
      { code: 'ja', analyzer: 'cjk' },
      { code: 'xx', analyzer: undefined },
    ])
    expect(parseLocales({ de: { analyzer: 'custom' } })).toEqual([
      { code: 'de', analyzer: 'custom' },
    ])
  })

  it('keeps codes that have a newer name, as Medusa stores them', () => {
    const codes = ['tl-PH', 'ZH-hant-tw'].map(
      (locale) => parseLocales([locale])[0].code
    )
    expect(codes).toEqual(['tl-PH', 'zh-Hant-TW'])
  })

  it('rejects invalid and duplicate codes', () => {
    expect(() => parseLocales(['de.DE'])).toThrow('Invalid locale "de.DE"')
    expect(() => parseLocales(['de-DE', 'DE-de'])).toThrow('Duplicate locale')
  })
})

describe('localized product index', () => {
  const define = (
    options: Parameters<typeof defineProductSearchIndex>[0] = {}
  ) => defineProductSearchIndex({ locales: ['de-DE', 'fr-FR'], ...options })

  it('copies searchable fields per locale, hidden and without SKUs', () => {
    const { fields, settings } = define()
    const german = fields.localized.fields!['de-DE'].fields!
    expect(Object.keys(german)).toEqual([
      'title',
      'subtitle',
      'description',
      'collection',
      'categories',
      'tags',
      'variants',
    ])
    expect(german.title).toEqual({
      type: 'text',
      searchable: { weight: 5 },
      sortable: true,
      retrievable: false,
      provider_options: {
        elasticsearch: { analyzer: 'german' },
        opensearch: { analyzer: 'german' },
      },
    })
    expect(german.categories).toMatchObject({ array: true, retrievable: false })
    expect(Object.keys(german.variants.fields!)).toEqual(['title'])
    expect(settings).toEqual({
      provider_options: {
        elasticsearch: {
          locales: { 'de-DE': 'localized.de-DE', 'fr-FR': 'localized.fr-FR' },
        },
        opensearch: {
          locales: { 'de-DE': 'localized.de-DE', 'fr-FR': 'localized.fr-FR' },
        },
      },
    })
  })

  const titleOptions = (
    locales: LocaleOptions,
    provider_options?: Record<string, Record<string, unknown>>
  ) => {
    const title = search.text().searchable()
    const { fields } = define({
      locales,
      fields: {
        title: provider_options
          ? title.providerOptions(provider_options)
          : title,
      },
    })
    return Object.values(fields.localized.fields!)[0].fields!.title
      .provider_options
  }

  it('leaves out built-in analyzers that OpenSearch does not have', () => {
    expect(titleOptions(['sr-RS'])).toEqual({
      elasticsearch: { analyzer: 'serbian' },
      opensearch: {},
    })
    expect(titleOptions({ 'sr-RS': { analyzer: 'serbian' } })).toEqual({
      elasticsearch: { analyzer: 'serbian' },
      opensearch: { analyzer: 'serbian' },
    })
  })

  it("keeps a field's own mapping, except for the analyzer", () => {
    const elasticsearch = {
      analyzer: 'synonyms',
      search_analyzer: 'synonyms_search',
      similarity: 'boolean',
      copy_to: 'everything',
    }
    expect(titleOptions(['pl-PL'], { elasticsearch })).toEqual({
      elasticsearch: {
        analyzer: 'synonyms',
        search_analyzer: 'synonyms_search',
        similarity: 'boolean',
      },
      opensearch: {},
    })
    expect(titleOptions(['de-DE'], { elasticsearch })).toEqual({
      elasticsearch: { analyzer: 'german', similarity: 'boolean' },
      opensearch: { analyzer: 'german' },
    })
    expect(
      titleOptions(['de-DE'], { elasticsearch: { type: 'keyword' } })
    ).toEqual({
      elasticsearch: { type: 'keyword' },
      opensearch: { analyzer: 'german' },
    })
  })

  it('follows translation events unless events are given', () => {
    expect(define().events).toEqual(
      expect.arrayContaining(['product.updated', 'translation.deleted'])
    )
    expect(define({ events: ['product.updated'] }).events).toEqual([
      'product.updated',
    ])
    expect(defineProductSearchIndex().events).not.toContain(
      'translation.created'
    )
  })

  it('stores translations and falls back to the original values', async () => {
    const graph = graphOf({
      product: [product],
      translation: [
        translation('prod_1', 'de-DE', {
          title: 'Schuhe',
          description: ' ',
          status: 'veröffentlicht',
        }),
        translation('cat_2', 'de-DE', { name: 'Angebote' }),
        translation('col_1', 'fr-FR', { title: 'Été' }),
      ],
    })
    const [localized] = localizedOf(
      await consume(define(), graph, 'product.updated', { id: 'prod_1' })
    )
    expect(localized['de-DE']).toEqual({
      title: 'Schuhe',
      description: 'For walking',
      collection: { title: 'Summer' },
      categories: [{ name: 'Footwear' }, { name: 'Angebote' }],
      variants: [{ title: 'Large' }],
    })
    expect(localized['fr-FR']).toMatchObject({
      title: 'Shoes',
      collection: { title: 'Été' },
    })
  })

  it('keeps translations of every batch when a page has many ids', async () => {
    const products = Array.from({ length: 200 }, (_, i) => ({
      id: `prod_${i}`,
      title: `Product ${i}`,
      variants: [{ id: `var_${i}`, title: 'Large' }],
    }))
    const graph = jest.fn(async ({ entity, filters }: GraphQuery) => ({
      data:
        entity === 'product'
          ? products
          : filters.reference_id.map((id) =>
              translation(id, 'de-DE', { title: `de ${id}` })
            ),
    }))
    const localized = localizedOf(
      await consume(
        define(),
        graph,
        'product.updated',
        products.map(({ id }) => ({ id }))
      )
    )
    expect(localized.map((copy) => copy['de-DE'])).toEqual(
      products.map((_, i) => ({
        title: `de prod_${i}`,
        variants: [{ title: `de var_${i}` }],
      }))
    )
    const takes = graph.mock.calls
      .filter(([query]) => query.entity === 'translation')
      .map(([query]) => query.pagination?.take)
    expect(takes).toEqual([500, 300])
  })

  it('reindexes the products of a translated category, also when deleted', async () => {
    const graph = graphOf({
      translation: [{ reference: 'product_category', reference_id: 'cat_1' }],
      product_category: [{ products: [{ id: 'prod_1' }] }],
      product: [product],
    })
    const mutations = await consume(define(), graph, 'translation.deleted', {
      id: 'trans_1',
    })
    expect(mutations).toEqual([
      expect.objectContaining({
        action: 'upsert',
        documents: [expect.objectContaining({ id: 'prod_1' })],
      }),
    ])
    expect(graph.mock.calls[0][0]).toMatchObject({
      entity: 'translation',
      filters: { id: ['trans_1'] },
      withDeleted: true,
    })
  })

  it('ignores translations of other entities', async () => {
    const graph = graphOf({
      translation: [{ reference: 'shipping_option', reference_id: 'so_1' }],
    })
    await expect(
      consume(define(), graph, 'translation.updated', { id: 'trans_1' })
    ).resolves.toEqual([])
  })

  it('explains a missing Translation Module', async () => {
    const graph = jest.fn(async ({ entity }: GraphQuery) => {
      if (entity === 'translation') throw new Error('unknown entity')
      return { data: [product] }
    })
    await expect(
      consume(define(), graph, 'product.updated', { id: 'prod_1' })
    ).rejects.toThrow(/need Medusa's Translation Module. unknown entity/)
  })

  it('reserves the "localized" field', () => {
    expect(() => define({ fields: { localized: {} as never } })).toThrow()
  })
})

describe('localized category index', () => {
  const category = {
    id: 'cat_1',
    name: 'Footwear',
    is_active: true,
    is_internal: false,
  }
  const definition = () => defineCategorySearchIndex({ locales: ['de-DE'] })
  const rows: Rows = {
    product_category: [category],
    translation: [
      {
        ...translation('cat_1', 'de-DE', { name: 'Schuhwerk' }),
        reference: 'product_category',
      },
    ],
  }

  it.each([
    'product-category.updated',
    'translation.updated',
    'translation.deleted',
  ])('reindexes the category on %s', async (name) => {
    const mutations = await consume(definition(), graphOf(rows), name, {
      id: 'cat_1',
    })
    expect(localizedOf(mutations)).toEqual([{ 'de-DE': { name: 'Schuhwerk' } }])
  })

  it('still deletes a deleted category', async () => {
    await expect(
      consume(definition(), graphOf(rows), 'product-category.deleted', {
        id: 'cat_1',
      })
    ).resolves.toEqual([{ action: 'delete', filters: { id: ['cat_1'] } }])
  })
})
