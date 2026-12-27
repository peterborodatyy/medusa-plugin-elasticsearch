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
  return {
    document: overlay(original, copy) as Document,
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
  return copy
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
