import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import type { SearchDialect } from './dialect'
import type { FieldPlan } from './mapping'

type Document = Record<string, unknown>
type Index = SearchTypes.ProviderSearchQuery['index']

const language = (locale: string) => locale.split('-')[0].toLowerCase()

/** Where the index holds its translated copies, by locale. */
export function declaredLocales(
  index: Index,
  dialect: SearchDialect
): Record<string, string> {
  return (index.settings?.provider_options?.[dialect.key]?.locales ??
    {}) as Record<string, string>
}

/**
 * The paths of the translated copies to search, best match first: the exact
 * locale, or else every declared locale of the same language.
 */
export function requestedLocalePaths(
  input: SearchTypes.ProviderSearchQuery,
  dialect: SearchDialect
): string[] {
  const requested = input.search_options?.locales ?? []
  if (!requested.length) return []
  const declared = Object.entries(declaredLocales(input.index, dialect))
  const paths = requested.flatMap((locale) => {
    const exact = declared.filter(
      ([code]) => code.toLowerCase() === locale.toLowerCase()
    )
    return (
      exact.length
        ? exact
        : declared.filter(([code]) => language(code) === language(locale))
    ).map(([, path]) => path)
  })
  if (!paths.length)
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `Search index "${input.index.name}" has no locale matching "${requested.join('", "')}"`
    )
  return [...new Set(paths)]
}

/** The translated copies of a field, or the field itself if it has none. */
export function localizedPaths(
  path: string,
  localePaths: string[],
  plan: FieldPlan
): string[] {
  const copies = localePaths
    .map((localePath) => `${localePath}.${path}`)
    .filter((copy) => plan.fields.has(copy))
  return copies.length ? copies : [path]
}

/**
 * The parts of a document to fetch. Translations of nested items are found by
 * position, and the engines leave out items of which nothing was requested. So
 * nested values are fetched whole, and `localizeHit` picks what was requested.
 */
export function sourcePaths(
  attributes: string[],
  localePath: string | undefined
): string[] {
  if (!localePath) return attributes
  const paths = [...new Set(attributes.map((path) => path.split('.')[0]))]
  return [...paths, ...paths.map((path) => `${localePath}.${path}`)]
}

/** Shows a hit in the best matching locale, at the original field paths. */
export function localizeHit(
  hit: Pick<estypes.SearchHit<Document>, '_source' | 'highlight'>,
  input: SearchTypes.ProviderSearchQuery,
  dialect: SearchDialect
): { document: Document; highlight?: Record<string, string[]> } {
  const document = hit._source ?? {}
  const localePaths = requestedLocalePaths(input, dialect)
  if (!localePaths.length) return { document, highlight: hit.highlight }
  const [root, ...rest] = localePaths[0].split('.')
  const { [root]: copies, ...original } = document
  const copy = rest.reduce<unknown>(
    (value, key) => (isRecord(value) ? value[key] : undefined),
    copies
  )
  const translated = overlay(original, copy) as Document
  const overrides = input.search_options?.provider_options?.[dialect.key] ?? {}
  return {
    document:
      '_source' in overrides
        ? translated
        : pick(translated, input.attributes_to_retrieve),
    ...(hit.highlight
      ? { highlight: originalPaths(hit.highlight, localePaths) }
      : {}),
  }
}

function overlay(original: unknown, copy: unknown): unknown {
  if (copy === undefined || copy === null) return original
  if (Array.isArray(original) && Array.isArray(copy))
    return original.map((item, i) => overlay(item, copy[i]))
  if (isRecord(original) && isRecord(copy))
    return {
      ...original,
      ...Object.fromEntries(
        Object.entries(copy).map(([key, value]) => [
          key,
          overlay(original[key], value),
        ])
      ),
    }
  return isRecord(copy) ? original : copy
}

/** What the engines' source filtering does: keep `paths`, drop empty items. */
function pick(document: Document, paths: string[]): Document {
  const children = new Map<string, string[]>()
  for (const path of paths) {
    const [key, ...rest] = path.split('.')
    children.set(key, [...(children.get(key) ?? []), rest.join('.')])
  }
  const result: Document = {}
  for (const [key, nested] of children) {
    const value = document[key]
    if (value === undefined) continue
    if (nested.includes('')) result[key] = value
    else if (Array.isArray(value))
      result[key] = value
        .filter(isRecord)
        .map((item) => pick(item, nested))
        .filter((item) => Object.keys(item).length)
    else if (isRecord(value)) result[key] = pick(value, nested)
  }
  return result
}

function originalPaths(
  highlight: Record<string, string[]>,
  localePaths: string[]
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const [path, fragments] of Object.entries(highlight)) {
    const prefix = localePaths.find((locale) => path.startsWith(`${locale}.`))
    const original = prefix ? path.slice(prefix.length + 1) : path
    if (!result[original] || prefix === localePaths[0])
      result[original] = fragments
  }
  return result
}

function isRecord(value: unknown): value is Document {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
