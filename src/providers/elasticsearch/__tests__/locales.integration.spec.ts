import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import { defineProductSearchIndex } from '../../../indexes'
import { languages } from '../../../indexes/locales'
import { createProvider, engine, node } from '../__fixtures__/engine'

const index = `test_eslocales_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
const provider = createProvider({
  embedder: async (text) => [text.includes('Mug') ? 1 : 0.1, 0.5],
})

const products = [
  {
    id: 'shoes',
    title: 'Red shoes for men',
    description: 'Walk all day',
    categories: [{ id: 'cat', name: 'Footwear', handle: 'footwear' }],
    variants: [{ id: 'v1', title: 'Large', sku: 'SHOE-1' }],
  },
  {
    id: 'mug',
    title: 'Mug',
    description: 'For coffee',
    variants: [{ id: 'v2', title: 'One size', sku: 'MUG-1' }],
  },
  {
    id: 'lamp',
    title: 'Lamp',
    description: 'A chat light',
    // The first category has nothing to translate.
    categories: [
      { id: 'bare', name: null, handle: 'bare' },
      { id: 'cat', name: 'Footwear', handle: 'footwear' },
    ],
  },
]
const translations = [
  ['shoes', 'de-DE', { title: 'Rote Schuhe für Herren' }],
  ['shoes', 'fr-FR', { title: 'Chaussures rouges pour hommes' }],
  ['cat', 'de-DE', { name: 'Schuhwerk' }],
  ['mug', 'de-DE', { title: 'Becher' }],
  ['mug', 'fr-FR', { title: 'Tasse' }],
  ['lamp', 'de-DE', { title: 'Zimmerlampe' }],
].map(([reference_id, locale_code, values]) => ({
  reference_id,
  locale_code,
  translations: values,
}))

let definition: SearchTypes.ResolvedSearchIndexDefinition
let reachable = false

const search = (
  q: string | undefined,
  locales: string[] | undefined,
  input: Partial<SearchTypes.ProviderSearchQuery> = {}
) =>
  provider.search({
    index: definition,
    q,
    attributes_to_retrieve: ['id', 'title', 'categories.name', 'variants.sku'],
    pagination: { take: 20 },
    ...input,
    search_options: { locales, ...input.search_options },
  } as SearchTypes.ProviderSearchQuery)
const ids = async (...args: Parameters<typeof search>) =>
  (await search(...args)).hits.map((hit) => hit.id)

describe('search by locale', () => {
  beforeAll(async () => {
    try {
      await provider.listIndexes()
      reachable = true
    } catch (error) {
      if (process.env.CI !== undefined) throw error
      console.warn(`Skipping locale assertions: no node reachable at ${node}`)
      return
    }
    Object.assign(global, { MedusaModule: { setSearchIndex: jest.fn() } })
    definition = {
      settings: {},
      ...defineProductSearchIndex({
        locales: ['de-DE', 'fr-FR'],
        embedding: { dimensions: 2 },
      }),
      primary_key: 'id',
      physical_name: index,
      definition_hash: index,
    } as SearchTypes.ResolvedSearchIndexDefinition
    await provider.upsertIndex({ index: definition })
    const graph = async ({ entity }: { entity: string }) => ({
      data: entity === 'product' ? products : translations,
    })
    const [mutation] = await definition.consume!(
      {
        name: 'product.updated',
        data: products.map(({ id }) => ({ id })),
      } as Parameters<NonNullable<typeof definition.consume>>[0],
      {
        index: definition,
        container: { query: { graph } },
      } as unknown as SearchTypes.SearchIngestionContext
    )
    if (mutation.action !== 'upsert') throw new Error('expected documents')
    await provider.waitForTask(
      await provider.upsertDocuments({
        index,
        definition,
        documents: mutation.documents,
      })
    )
  }, 30000)

  afterAll(async () => {
    if (reachable) await provider.deleteIndex({ index })
  })

  const online = (name: string, test: () => Promise<void>) =>
    it(name, async () => {
      if (reachable) await test()
    })

  online('has an analyzer for every language it picks one for', async () => {
    const every = {
      settings: {},
      ...defineProductSearchIndex({ locales: languages }),
      primary_key: 'id',
      physical_name: `${index}_every`,
      definition_hash: index,
    } as SearchTypes.ResolvedSearchIndexDefinition
    // The languages together exceed the default number of fields.
    const createWith = createProvider({
      index_settings: { mapping: { total_fields: { limit: 5000 } } },
    })
    await createWith.upsertIndex({ index: every })
    await createWith.deleteIndex({ index: every.physical_name })
  })

  online('understands word forms of the language', async () => {
    expect(await ids('Schuh', ['de-DE'])).toEqual(['shoes'])
    expect(await ids('chaussure rouge', ['fr-FR'])).toEqual(['shoes'])
  })

  online('ignores words the language analyzer drops', async () => {
    for (const match_strategy of ['all', 'last', 'any'] as const)
      expect(
        await ids('Schuhe für Herren', ['de-DE'], {
          search_options: { match_strategy },
        })
      ).toEqual(['shoes'])
  })

  online('does not find everything when it drops every word', async () => {
    for (const match_strategy of ['all', 'last', 'any'] as const)
      for (const q of [
        'für',
        'für und',
        'für '.repeat(9),
        'und für '.repeat(9),
      ])
        expect(
          await ids(q, ['de-DE'], { search_options: { match_strategy } })
        ).toEqual([])
    // Still typing "Becher", when "Be" could also be dropped.
    const search_options = { match_strategy: 'last' as const }
    expect(await ids('Be', ['de-DE'], { search_options })).toEqual(['mug'])
    expect(await ids('für Be', ['de-DE'], { search_options })).toEqual(['mug'])
  })

  online('handles typos and long texts', async () => {
    expect(await ids('Bechr', ['de-DE'])).toEqual(['mug'])
    const words = Array.from({ length: 36 }, (_, i) => `Schuhe${i} für`)
    expect(await ids(words.slice(0, 18).join(' '), ['de-DE'])).toEqual([])
    const repeated = Array(36).fill('Becher').join(' ')
    expect(await ids(repeated, ['de-DE', 'fr-FR'])).toEqual(['mug'])
  })

  online('leaves a source override alone', async () => {
    const _source = ['title', 'description', 'localized.de-DE.title']
    for (const vector of [undefined, { field: 'embedding', query: 'Mug' }]) {
      const { hits } = await search('Becher', ['de-DE'], {
        attributes_to_retrieve: ['title'],
        search_options: { vector, provider_options: { [engine]: { _source } } },
      })
      expect(hits[0].document).toEqual({
        title: 'Becher',
        description: 'For coffee',
      })
    }
  })

  online('searches translations only when a locale is given', async () => {
    expect(await ids('Becher', undefined)).toEqual([])
    expect(await ids('Mug', undefined)).toEqual(['mug'])
    expect(await ids('Tasse', ['de-DE'])).toEqual([])
    expect(await ids('Tasse', ['de-DE', 'fr-FR'])).toEqual(['mug'])
  })

  online('falls back to the original where nothing is translated', async () => {
    expect(await ids('Lamp', ['fr-FR'])).toEqual(['lamp'])
    expect(await ids('coffee', ['de-DE'])).toEqual(['mug'])
  })

  online('matches by language and rejects unknown locales', async () => {
    expect(await ids('Becher', ['de'])).toEqual(['mug'])
    expect(await ids('Becher', ['de-AT', 'es'])).toEqual(['mug'])
    await expect(search('Becher', ['es'])).rejects.toMatchObject({
      type: MedusaError.Types.NOT_ALLOWED,
      message: expect.stringContaining('"es"'),
    })
  })

  online('finds SKUs in any locale', async () => {
    for (const match_strategy of ['all', 'last'] as const)
      for (const q of ['MUG-1', 'für MUG-1', 'MUG-1 für', 'Becher MUG-1'])
        expect(
          await ids(q, ['de-DE'], { search_options: { match_strategy } })
        ).toEqual(['mug'])
  })

  online('returns translated documents and highlights', async () => {
    const { hits } = await search('Schuh', ['de-DE'], {
      search_options: { highlight: { fields: ['title', 'categories.name'] } },
    })
    expect(hits).toEqual([
      {
        id: 'shoes',
        document: {
          id: 'shoes',
          title: 'Rote Schuhe für Herren',
          categories: [{ name: 'Schuhwerk' }],
          variants: [{ sku: 'SHOE-1' }],
        },
        highlights: { title: ['Rote <mark>Schuhe</mark> für Herren'] },
      },
    ])
  })

  online('translates the right one of several nested items', async () => {
    const { hits } = await search('Zimmerlampe', ['de-DE'], {
      attributes_to_retrieve: ['title', 'categories.id', 'categories.name'],
    })
    const { categories, ...rest } = hits[0].document as {
      categories: { id: string; name?: string | null }[]
    }
    expect(rest).toEqual({ title: 'Zimmerlampe' })
    expect(categories.map(({ id, name }) => [id, name ?? null])).toEqual([
      ['bare', null],
      ['cat', 'Schuhwerk'],
    ])
  })

  online('returns originals, and no copies, without a locale', async () => {
    const { hits } = await search('Mug', undefined)
    expect(hits[0].document).toEqual({
      id: 'mug',
      title: 'Mug',
      variants: [{ sku: 'MUG-1' }],
    })
  })

  online('sorts by the translated title', async () => {
    const pagination = { take: 20, order: { title: 'ASC' as const } }
    expect(await ids(undefined, undefined, { pagination })).toEqual([
      'lamp',
      'mug',
      'shoes',
    ])
    expect(await ids(undefined, ['de-DE'], { pagination })).toEqual([
      'mug',
      'shoes',
      'lamp',
    ])
  })

  online('pages through a locale with a cursor', async () => {
    const page = (cursor?: string, locale = 'de-DE') =>
      search(undefined, [locale], {
        pagination: { take: 1, cursor, order: { title: 'ASC' } },
      })
    const titles: unknown[] = []
    let cursor: string | undefined
    do {
      const { hits, metadata } = await page(cursor)
      titles.push(...hits.map((hit) => hit.document?.title))
      cursor = metadata.next_cursor
    } while (cursor)
    expect(titles).toEqual(['Becher', 'Rote Schuhe für Herren', 'Zimmerlampe'])

    const { metadata } = await page()
    await expect(page(metadata.next_cursor, 'fr-FR')).rejects.toMatchObject({
      type: MedusaError.Types.INVALID_DATA,
    })
  })

  online('works with vector and hybrid search', async () => {
    for (const q of [undefined, 'Becher']) {
      const { hits } = await search(q, ['de-DE'], {
        search_options: { vector: { field: 'embedding', query: 'Mug' } },
      })
      expect(hits[0]).toMatchObject({
        id: 'mug',
        document: { title: 'Becher' },
      })
      expect(hits[0].document).not.toHaveProperty('localized')
    }
  })
})
