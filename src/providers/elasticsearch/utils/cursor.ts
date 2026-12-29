import { createHash } from 'node:crypto'
import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { SearchDialect } from './dialect'

type SortValue = string | number | boolean | null

/** What `metadata.next_cursor` holds, as base64url JSON. */
type Cursor = {
  v: 1
  /** Continue after a hit's sort values, or at an offset. */
  k: 'after' | 'offset'
  /** Number of documents before the page. */
  n: number
  /** Hash of the search the cursor belongs to. */
  h: string
  s?: SortValue[]
}

/** The part of the results a search has to fetch. */
export type Page = {
  /** Number of documents before the page. */
  position: number
  take: number
  /** Hits to fetch: one more than `take` where possible, to see if more follow. */
  size: number
  /** Sort values to continue after, instead of skipping `position` documents. */
  after?: SortValue[]
  /** The cursor of the next page, given the fetched hits. */
  next: (hits: { sort?: unknown[] }[]) => string | undefined
}

// The engines' default `max_result_window`, and their limit for `k`.
export const MAX_WINDOW = 10000
const MAX_CURSOR_LENGTH = 4096

const invalid = (message = 'Invalid search cursor'): never => {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, message)
}

/**
 * @param sortLength How many values the search sorts by, when it can continue
 * after a hit. Without it, cursors are offsets and end at `MAX_WINDOW`.
 */
export function planPage(
  input: SearchTypes.ProviderSearchQuery,
  dialect: SearchDialect,
  sortLength?: number
): Page {
  const { cursor: encoded, skip = 0, take = 20 } = input.pagination ?? {}
  const cursor = encoded ? decodeCursor(encoded) : undefined
  if (cursor && skip) invalid('Use either "cursor" or "skip", not both')
  // Medusa sends the cursor along when it only wants counts and facets.
  if (!take)
    return { position: cursor?.n ?? skip, take, size: 0, next: () => undefined }

  const overrides = input.search_options?.provider_options?.[dialect.key] ?? {}
  const fixed = 'from' in overrides || 'size' in overrides
  if (cursor && fixed)
    invalid('A cursor cannot be combined with a "from" or "size" override')
  const kind = sortLength ? 'after' : 'offset'
  const hash = searchHash(input)
  if (cursor && (cursor.k !== kind || cursor.h !== hash))
    invalid(
      'The search cursor belongs to another search: keep "q", "order", "distinct" and "locales" the same on every page'
    )
  if (cursor?.s && cursor.s.length !== sortLength) invalid()

  const position = cursor?.n ?? skip
  const end = cursor?.s ? take : position + take
  if (cursor && end > MAX_WINDOW)
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `This search cannot page past ${MAX_WINDOW} results`
    )
  const size = !fixed && end < MAX_WINDOW ? take + 1 : take
  return {
    position,
    take,
    size,
    after: cursor?.s,
    next: (hits) =>
      fixed || hits.length < size
        ? undefined
        : encodeCursor({
            v: 1,
            k: kind,
            n: position + take,
            h: hash,
            ...(sortLength ? { s: hits[take - 1].sort as SortValue[] } : {}),
          }),
  }
}

/**
 * Filters are left out: the ones Medusa adds for sales channels do not have a
 * stable order.
 */
function searchHash(input: SearchTypes.ProviderSearchQuery): string {
  const distinct =
    input.search_options?.distinct ?? input.index.settings?.distinct_attribute
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.q?.trim() ?? '',
        Object.entries(input.pagination?.order ?? {}),
        distinct ?? null,
        input.search_options?.locales ?? [],
      ])
    )
    .digest('hex')
    .slice(0, 16)
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

// Cursors come from public requests, so nothing in them is trusted.
function decodeCursor(encoded: string): Cursor {
  if (encoded.length > MAX_CURSOR_LENGTH) invalid()
  let cursor: Partial<Cursor> | null = null
  try {
    cursor = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    invalid()
  }
  const { v, k, n, h, s } = cursor ?? {}
  const valid =
    v === 1 &&
    typeof h === 'string' &&
    Number.isSafeInteger(n) &&
    n! >= 0 &&
    (k === 'after'
      ? Array.isArray(s) &&
        s.every((value) => value === null || typeof value !== 'object')
      : k === 'offset' && s === undefined)
  return valid ? (cursor as Cursor) : invalid()
}
