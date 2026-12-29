import type { SearchTypes } from '@medusajs/framework/types'

export type LocaleOptions = string[] | Record<string, { analyzer?: string }>

type Fields = Record<string, SearchTypes.SearchFieldDefinition>
type Translations = Map<string, Record<string, unknown>>
type TranslationRow = {
  reference_id: string
  locale_code: string
  translations?: Record<string, unknown> | null
}

export const translationEvents = [
  'translation.created',
  'translation.updated',
  'translation.deleted',
]

// The engines' built-in language analyzers.
const analyzers: Record<string, string> = {
  ar: 'arabic',
  hy: 'armenian',
  eu: 'basque',
  bn: 'bengali',
  bg: 'bulgarian',
  ca: 'catalan',
  cs: 'czech',
  da: 'danish',
  nl: 'dutch',
  en: 'english',
  et: 'estonian',
  fi: 'finnish',
  fr: 'french',
  gl: 'galician',
  de: 'german',
  el: 'greek',
  hi: 'hindi',
  hu: 'hungarian',
  id: 'indonesian',
  ga: 'irish',
  it: 'italian',
  lv: 'latvian',
  lt: 'lithuanian',
  no: 'norwegian',
  nb: 'norwegian',
  nn: 'norwegian',
  fa: 'persian',
  pt: 'portuguese',
  ro: 'romanian',
  ru: 'russian',
  sr: 'serbian',
  ckb: 'sorani',
  es: 'spanish',
  sv: 'swedish',
  tr: 'turkish',
  th: 'thai',
  zh: 'cjk',
  ja: 'cjk',
  ko: 'cjk',
}

export const languages = Object.keys(analyzers)

// OpenSearch does not have these.
const elasticsearchOnly = ['serbian']

type Locale = { code: string; analyzer?: string; engines?: Engine[] }

/** What an index definition needs to hold translated copies of its fields. */
export type Localization = {
  fields: Fields
  settings: SearchTypes.SearchIndexSettings
  translate: <T extends Record<string, unknown>>(
    documents: T[],
    context: SearchTypes.SearchIngestionContext
  ) => Promise<T[]>
}

/**
 * Adds a copy of every searchable field per locale, under
 * `localized.<locale>`, and tells the provider where to find them.
 */
export function defineLocalization(
  fields: Fields,
  options: LocaleOptions | undefined
): Localization | undefined {
  const locales = parseLocales(options)
  if (!locales.length) return undefined
  if ('localized' in fields)
    throw new Error(
      'The index field "localized" is reserved when locales are configured.'
    )
  const codes = locales.map(({ code }) => code)
  const copies = searchableFields(fields)
  return {
    fields: {
      localized: hiddenObject(
        Object.fromEntries(
          locales.map((locale) => [
            locale.code,
            hiddenObject(withAnalyzer(copies, locale)),
          ])
        )
      ),
    },
    settings: {
      provider_options: forEveryEngine(() => ({
        locales: Object.fromEntries(
          codes.map((code) => [code, `localized.${code}`])
        ),
      })),
    },
    translate: async (documents, context) => {
      const byLocale = await loadTranslations(documents, codes, context)
      return documents.map((document) => ({
        ...document,
        localized: Object.fromEntries(
          codes.map((code) => [
            code,
            translatedCopy(copies, document, byLocale.get(code)!),
          ])
        ),
      }))
    },
  }
}

const engines = ['elasticsearch', 'opensearch'] as const
type Engine = (typeof engines)[number]

/** A definition does not know which provider will serve it. */
function forEveryEngine<T>(options: (engine: Engine) => T) {
  return Object.fromEntries(
    engines.map((engine) => [engine, options(engine)])
  ) as Record<Engine, T>
}

export function parseLocales(options: LocaleOptions | undefined): Locale[] {
  const entries: [string, { analyzer?: string }][] = Array.isArray(options)
    ? options.map((locale) => [locale, {}])
    : Object.entries(options ?? {})
  const seen = new Set<string>()
  return entries.map(([locale, { analyzer }]) => {
    const code = formatLocale(locale)
    if (seen.has(code)) throw new Error(`Duplicate locale "${locale}".`)
    seen.add(code)
    if (analyzer) return { code, analyzer }
    const builtIn =
      code === 'pt-BR' ? 'brazilian' : analyzers[code.split('-')[0]]
    return {
      code,
      analyzer: builtIn,
      ...(elasticsearchOnly.includes(builtIn)
        ? { engines: ['elasticsearch' as const] }
        : {}),
    }
  })
}

/**
 * The locale in its usual case, which is how Medusa stores it. The canonical
 * form of `Intl` would not do: it renames some, such as `tl-PH` to `fil-PH`.
 */
function formatLocale(locale: string): string {
  try {
    Intl.getCanonicalLocales(locale)
  } catch {
    throw new Error(
      `Invalid locale "${locale}": use a language tag such as "de-DE".`
    )
  }
  return locale
    .toLowerCase()
    .replace(/-[a-z]{2}(?=-|$)/g, (region) => region.toUpperCase())
    .replace(/-[a-z]{4}(?=-|$)/g, (script) =>
      script.replace(/[a-z]/, (letter) => letter.toUpperCase())
    )
}

function hiddenObject(fields: Fields): SearchTypes.SearchFieldDefinition {
  return { type: 'object', fields, retrievable: false }
}

/** The fields worth translating. SKUs are searchable, but not language. */
function searchableFields(fields: Fields, prefix = ''): Fields {
  const result: Fields = {}
  for (const [name, field] of Object.entries(fields)) {
    const path = `${prefix}${name}`
    const array = field.array ? { array: true } : {}
    if (field.type === 'object') {
      const children = searchableFields(field.fields ?? {}, `${path}.`)
      if (Object.keys(children).length)
        result[name] = { ...hiddenObject(children), ...array }
    } else if (field.searchable && path !== 'variants.sku')
      result[name] = {
        type: field.type,
        ...array,
        searchable: field.searchable,
        ...(field.sortable ? { sortable: true } : {}),
        retrievable: false,
        ...(field.provider_options
          ? { provider_options: withoutCopyTo(field.provider_options) }
          : {}),
      }
  }
  return result
}

// `copy_to` would add translations to a field for searches without a locale.
function withoutCopyTo(
  options: NonNullable<SearchTypes.SearchFieldDefinition['provider_options']>
) {
  return Object.fromEntries(
    Object.entries(options).map(([engine, mapping]) => {
      const copied = { ...(mapping as Record<string, unknown>) }
      delete copied.copy_to
      return [engine, copied]
    })
  )
}

function withAnalyzer(fields: Fields, locale: Locale): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      if (field.type === 'object')
        return [
          name,
          { ...field, fields: withAnalyzer(field.fields ?? {}, locale) },
        ]
      if (field.type !== 'text') return [name, field]
      const provider_options = forEveryEngine((engine) =>
        analyzedBy(locale, engine, field.provider_options?.[engine])
      )
      return [name, { ...field, provider_options }]
    })
  )
}

/** A field's own mapping options, with the analyzer of a locale. */
function analyzedBy(
  { analyzer, engines: supported = [...engines] }: Locale,
  engine: Engine,
  options: Record<string, unknown> = {}
): Record<string, unknown> {
  const type = String(options.type ?? 'text')
  if (
    !analyzer ||
    !supported.includes(engine) ||
    !['text', 'search_as_you_type'].includes(type)
  )
    return options
  const result: Record<string, unknown> = { ...options, analyzer }
  // These belong to the analyzer that was just replaced.
  delete result.search_analyzer
  delete result.search_quote_analyzer
  return result
}

/**
 * The values of `fields`, translated where a translation exists. Everything
 * else keeps the original, so searches need no fallback.
 */
function translatedCopy(
  fields: Fields,
  source: Record<string, unknown>,
  translations: Translations
): Record<string, unknown> {
  const translated =
    typeof source.id === 'string' ? translations.get(source.id) : undefined
  const copy: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(fields)) {
    const value = source[name]
    if (value === undefined || value === null) continue
    const nested = (item: unknown) =>
      isRecord(item) ? translatedCopy(field.fields!, item, translations) : {}
    if (field.type === 'object')
      copy[name] = Array.isArray(value) ? value.map(nested) : nested(value)
    else
      copy[name] = isTranslationOf(value, translated?.[name])
        ? translated![name]
        : value
  }
  return copy
}

// The rules Medusa applies to translations in its own APIs.
function isTranslationOf(value: unknown, translation: unknown): boolean {
  return (
    typeof translation === typeof value &&
    !(typeof translation === 'string' && !translation.trim())
  )
}

const BATCH_SIZE = 250

/**
 * Reads translations directly. Medusa's `applyTranslations` goes through a
 * cache that can still be stale while a translation event is being handled.
 */
async function loadTranslations(
  documents: Record<string, unknown>[],
  codes: string[],
  context: SearchTypes.SearchIngestionContext
): Promise<Map<string, Translations>> {
  const byLocale = new Map<string, Translations>(
    codes.map((code) => [code, new Map()])
  )
  const ids = [...collectIds(documents)]
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE)
    const rows = (await queryTranslations(context, {
      fields: ['reference_id', 'locale_code', 'translations'],
      filters: { reference_id: batch, locale_code: codes },
      pagination: { take: batch.length * codes.length },
    })) as TranslationRow[]
    for (const row of rows)
      byLocale
        .get(row.locale_code)
        ?.set(row.reference_id, row.translations ?? {})
  }
  return byLocale
}

function collectIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => collectIds(item, ids))
  else if (isRecord(value)) {
    if (typeof value.id === 'string') ids.add(value.id)
    Object.values(value).forEach((item) => collectIds(item, ids))
  }
  return ids
}

/** The entities that the translations of a translation event belong to. */
export async function translatedEntities(
  translationIds: string[],
  context: SearchTypes.SearchIngestionContext
): Promise<{ reference: string; reference_id: string }[]> {
  if (!translationIds.length) return []
  return (await queryTranslations(context, {
    fields: ['reference', 'reference_id'],
    filters: { id: translationIds },
    pagination: { take: translationIds.length },
    withDeleted: true,
  })) as { reference: string; reference_id: string }[]
}

async function queryTranslations(
  { container }: SearchTypes.SearchIngestionContext,
  query: {
    fields: string[]
    filters: Record<string, unknown>
    pagination: { take: number }
    withDeleted?: boolean
  }
): Promise<unknown[]> {
  try {
    const { data } = await container.query.graph({
      entity: 'translation',
      ...query,
    })
    return data
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Could not read translations. Index locales need Medusa's Translation Module. ${reason}`
    )
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
