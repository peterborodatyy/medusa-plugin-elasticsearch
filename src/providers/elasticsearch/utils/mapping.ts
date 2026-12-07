import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'

export type PlannedField = {
  path: string
  type: string
  array: boolean
  field: SearchTypes.SearchFieldDefinition
  target: string
}
export type FieldPlan = {
  fields: Map<string, PlannedField>
  primary_key: string
}

export function buildFieldPlan(
  fields: Record<string, SearchTypes.SearchFieldDefinition>,
  primary_key = 'id'
): FieldPlan {
  const planned = new Map<string, PlannedField>()
  const visit = (
    defs: Record<string, SearchTypes.SearchFieldDefinition>,
    prefix = ''
  ) => {
    for (const [name, field] of Object.entries(defs)) {
      const path = prefix ? `${prefix}.${name}` : name
      if (field.type === 'object' && field.fields) visit(field.fields, path)
      else
        planned.set(path, {
          path,
          type: field.type,
          array: Boolean(field.array),
          field,
          target: field.type === 'text' ? `${path}.keyword` : path,
        })
    }
  }
  visit(fields)
  return { fields: planned, primary_key }
}

function mappingFor(
  field: SearchTypes.SearchFieldDefinition
): Record<string, any> {
  const children =
    field.type === 'object'
      ? Object.fromEntries(
          Object.entries(field.fields ?? {}).map(([key, value]) => [
            key,
            mappingFor(value),
          ])
        )
      : undefined
  let base: Record<string, any>
  switch (field.type) {
    case 'keyword':
      base = { type: 'keyword' }
      break
    case 'text':
      base = {
        type: 'text',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      }
      break
    case 'integer':
      base = { type: 'long' }
      break
    case 'float':
      base = { type: 'double' }
      break
    case 'boolean':
      base = { type: 'boolean' }
      break
    case 'date':
      base = { type: 'date' }
      break
    case 'geo':
      base = { type: 'geo_point' }
      break
    case 'object':
      base = { type: 'object', properties: children }
      break
    case 'vector':
      if (field.embed)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          'Elasticsearch provider does not support vector fields with embed: true'
        )
      if (!field.dimensions)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          'Vector fields require dimensions'
        )
      base = {
        type: 'dense_vector',
        dims: field.dimensions,
        index: true,
        similarity: 'cosine',
      }
      break
    default:
      base = {}
  }
  return {
    ...base,
    ...((field.provider_options?.elasticsearch ?? {}) as object),
  }
}

export function buildMappings(
  index: SearchTypes.ResolvedSearchIndexDefinition
): Record<string, any> {
  return {
    dynamic: false,
    _meta: {
      medusa_search: true,
      definition_hash: (index as any).definition_hash,
      primary_key: index.primary_key,
      field_plan: Object.fromEntries(buildFieldPlan(index.fields).fields),
    },
    properties: Object.fromEntries(
      Object.entries(index.fields).map(([key, field]) => [
        key,
        mappingFor(field),
      ])
    ),
    ...((index.settings?.provider_options?.elasticsearch as any)?.mappings ??
      {}),
  }
}

export function deepMerge<T extends Record<string, any>>(
  left: T,
  right: Record<string, any>
): T {
  const result: any = { ...left }
  for (const [key, value] of Object.entries(right ?? {})) {
    result[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === 'object'
        ? deepMerge(result[key], value)
        : value
  }
  return result
}
