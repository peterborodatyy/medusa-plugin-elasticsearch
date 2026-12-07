import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { FieldPlan, PlannedField } from './mapping'

const fail = (message: string): never => {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message)
}
const query = (...parts: any[]) => ({
  bool: { filter: parts.flat().filter(Boolean) },
})
const term = (field: string, value: any) => ({ term: { [field]: value } })
function cast(value: any, field: PlannedField): any {
  if (value instanceof Date) return value.toISOString()
  if (field.type === 'boolean' && (value === 'true' || value === 'false'))
    return value === 'true'
  if (['integer', 'float'].includes(field.type)) {
    const n = Number(value)
    if (Number.isNaN(n))
      fail(`Cannot cast filter value for "${field.path}" to a number`)
    return n
  }
  return value
}
function exists(field: PlannedField, value: boolean) {
  return value
    ? { exists: { field: field.path } }
    : { bool: { must_not: [{ exists: { field: field.path } }] } }
}
function anyOf(field: PlannedField, vals: any[]) {
  const nonNull = vals
    .filter((x) => x !== null && x !== undefined)
    .map((x) => cast(x, field))
  const clauses: any[] = []
  if (nonNull.length) clauses.push({ terms: { [field.target]: nonNull } })
  if (vals.some((x) => x == null)) clauses.push(exists(field, false))
  return clauses.length === 0
    ? { match_none: {} }
    : clauses.length === 1
      ? clauses[0]
      : { bool: { should: clauses, minimum_should_match: 1 } }
}
function predicate(path: string, raw: any, plan: FieldPlan): any {
  const field = plan.fields.get(path)
  if (!field) return fail(`Unknown filter field "${path}"`)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    return anyOf(field, Array.isArray(raw) ? raw : [raw])
  const parts: any[] = []
  for (const [op, value] of Object.entries(raw)) {
    if (!op.startsWith('$')) continue
    switch (op) {
      case '$eq':
        parts.push(
          value == null
            ? exists(field, false)
            : term(field.target, cast(value, field))
        )
        break
      case '$ne':
        parts.push(
          value == null
            ? exists(field, true)
            : { bool: { must_not: [term(field.target, cast(value, field))] } }
        )
        break
      case '$in':
        parts.push(anyOf(field, Array.isArray(value) ? value : [value]))
        break
      case '$nin':
        parts.push({
          bool: {
            must_not: [anyOf(field, Array.isArray(value) ? value : [value])],
          },
        })
        break
      case '$gt':
      case '$gte':
      case '$lt':
      case '$lte': {
        if (field.array)
          fail(`Operator "${op}" is not supported on array field "${path}"`)
        const key: any = { $gt: 'gt', $gte: 'gte', $lt: 'lt', $lte: 'lte' }[op]
        parts.push({ range: { [field.target]: { [key]: cast(value, field) } } })
        break
      }
      case '$exists':
        parts.push(exists(field, Boolean(value)))
        break
      case '$contains':
      case '$overlaps': {
        if (!field.array)
          fail(`Operator ${op} on "${path}" needs an array field`)
        const vals = (Array.isArray(value) ? value : [value]).map((v) =>
          cast(v, field)
        )
        const clauses = vals.map((v) => term(field.target, v))
        parts.push(
          op === '$contains'
            ? query(clauses)
            : { bool: { should: clauses, minimum_should_match: 1 } }
        )
        break
      }
      case '$prefix':
        parts.push(
          field.array
            ? fail(`Operator "${op}" is not supported on array field "${path}"`)
            : { prefix: { [field.target]: String(value) } }
        )
        break
      case '$like': {
        if (field.array)
          fail(`Operator "${op}" is not supported on array field "${path}"`)
        const wildcard = String(value)
          .replace(/[\\*?]/g, '\\$&')
          .replace(/%/g, '*')
          .replace(/_/g, '?')
        parts.push({
          wildcard: {
            [field.target]: { value: wildcard, case_insensitive: false },
          },
        })
        break
      }
      default:
        fail(`Unsupported filter operator "${op}" on "${path}"`)
    }
  }
  if (!parts.length) fail(`Empty operator map on filter field "${path}"`)
  return query(parts)
}
export function compileFilters(
  filters: SearchTypes.SearchFilters | undefined,
  plan: FieldPlan
): any {
  const compile = (branch: any): any[] => {
    if (!branch) return []
    const parts: any[] = []
    for (const [key, value] of Object.entries(branch)) {
      if (key === 'q') continue
      if (key === '$and')
        parts.push(
          ...(value as any[]).map((v) => ({ bool: { filter: compile(v) } }))
        )
      else if (key === '$or')
        parts.push({
          bool: {
            should: (value as any[]).map((v) => ({
              bool: { filter: compile(v) },
            })),
            minimum_should_match: 1,
          },
        })
      else if (key === '$not')
        parts.push({
          bool: { must_not: [{ bool: { filter: compile(value) } }] },
        })
      else parts.push(predicate(key, value, plan))
    }
    return parts
  }
  return { bool: { filter: compile(filters) } }
}
