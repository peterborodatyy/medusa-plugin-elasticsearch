import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { ElasticsearchSearchEmbedder } from '../types'
import type { FieldPlan, PlannedField } from './mapping'
import { elasticsearchDialect, type SearchDialect } from './dialect'

const CONCURRENCY = 8

type Doc = Record<string, unknown>

const invalid = (message: string): never => {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, message)
}

export function embeddedFields(plan: FieldPlan): PlannedField[] {
  return [...plan.fields.values()].filter(
    (field) => field.type === 'vector' && field.field.embed
  )
}

export function requireEmbedder(
  embedder: ElasticsearchSearchEmbedder | undefined,
  field: PlannedField,
  dialect: SearchDialect = elasticsearchDialect
): ElasticsearchSearchEmbedder {
  if (!embedder)
    throw new MedusaError(
      MedusaError.Types.INVALID_ARGUMENT,
      `Vector field "${field.path}" declares "embed", which requires the "embedder" option on the ${dialect.label} search provider`
    )
  return embedder
}

export function validateVector(
  value: unknown,
  field: PlannedField,
  dialect: SearchDialect = elasticsearchDialect
): number[] {
  const { dimensions, provider_options } = field.field
  if (!Array.isArray(value) || !value.every((n) => Number.isFinite(n)))
    return invalid(`Vector for "${field.path}" must be an array of numbers`)
  if (value.length !== dimensions)
    invalid(
      `Vector for "${field.path}" expected ${dimensions} dimensions, got ${value.length}`
    )
  if (
    dialect.usesCosine(provider_options?.[dialect.key]) &&
    value.every((n) => n === 0)
  )
    invalid(
      `Vector for "${field.path}" is all zeros, which cosine similarity cannot compare`
    )
  return value
}

/**
 * Returns copies of the documents in which the text of every `embed` field is
 * replaced by its vector. Fields without text are left out.
 */
export async function embedDocuments(
  documents: SearchTypes.SearchDocument[],
  fields: PlannedField[],
  embedder: ElasticsearchSearchEmbedder,
  dialect: SearchDialect = elasticsearchDialect
): Promise<SearchTypes.SearchDocument[]> {
  const texts = new Set<string>()
  for (const document of documents)
    for (const field of fields) {
      const text = textAt(document, field)
      if (text) texts.add(text)
    }

  const vectors = new Map<string, number[]>()
  const queue = [...texts]
  let failed = false
  const worker = async () => {
    while (queue.length && !failed) {
      const text = queue.shift()!
      try {
        vectors.set(text, await embedder(text))
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  return documents.map((document) =>
    fields.reduce<Doc>((copy, field) => {
      const text = textAt(document, field)
      return replaceAt(
        copy,
        field.path.split('.'),
        text ? validateVector(vectors.get(text), field, dialect) : undefined
      )
    }, document)
  ) as SearchTypes.SearchDocument[]
}

function textAt(document: Doc, field: PlannedField): string | undefined {
  const value = field.path
    .split('.')
    .reduce<unknown>(
      (current, key) => (current as Doc | null | undefined)?.[key],
      document
    )
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string')
    return invalid(
      `Vector field "${field.path}" declares "embed", so documents must pass text`
    )
  return value.trim() || undefined
}

function replaceAt(
  document: Doc,
  [key, ...rest]: string[],
  value: number[] | undefined
): Doc {
  if (document[key] === undefined) return document
  const copy = { ...document }
  if (rest.length) {
    if (copy[key]) copy[key] = replaceAt(copy[key] as Doc, rest, value)
  } else if (value) copy[key] = value
  else delete copy[key]
  return copy
}
