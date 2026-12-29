import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import type { estypes } from '@elastic/elasticsearch'
import { elasticsearchDialect, type SearchDialect } from './dialect'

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
    prefix = '',
    inArrayObject = false
  ) => {
    for (const [name, field] of Object.entries(defs)) {
      const path = prefix ? `${prefix}.${name}` : name
      if (field.type === 'object' && field.fields)
        visit(field.fields, path, inArrayObject || Boolean(field.array))
      else
        planned.set(path, {
          path,
          type: field.type,
          array:
            Boolean(field.array) || (field.type === 'vector' && inArrayObject),
          field,
          target: field.type === 'text' ? `${path}.keyword` : path,
        })
    }
  }
  visit(fields)
  return { fields: planned, primary_key }
}

function mappingFor(
  field: SearchTypes.SearchFieldDefinition,
  path = '',
  inArrayObject = false,
  dialect: SearchDialect = elasticsearchDialect
): estypes.MappingProperty {
  const children =
    field.type === 'object'
      ? Object.fromEntries(
          Object.entries(field.fields ?? {}).map(([key, value]) => [
            key,
            mappingFor(
              value,
              path ? `${path}.${key}` : key,
              inArrayObject || Boolean(field.array),
              dialect
            ),
          ])
        )
      : undefined
  const options = field.provider_options?.[dialect.key] ?? {}
  let base: estypes.MappingProperty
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
      if (field.array || inArrayObject)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Vector field "${path}" cannot be an array or belong to an array object`
        )
      if (!field.dimensions)
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          'Vector fields require dimensions'
        )
      return dialect.vectorMapping(
        field.dimensions,
        options
      ) as estypes.MappingProperty
    default:
      base = {}
  }
  return { ...base, ...(options as object) }
}

export function buildMappings(
  index: SearchTypes.ResolvedSearchIndexDefinition,
  dialect: SearchDialect = elasticsearchDialect
): estypes.MappingTypeMapping {
  return {
    dynamic: false,
    _meta: {
      medusa_search: true,
      definition_hash: index.definition_hash,
      primary_key: index.primary_key,
      field_plan: Object.fromEntries(buildFieldPlan(index.fields).fields),
    },
    properties: Object.fromEntries(
      Object.entries(index.fields).map(([key, field]) => [
        key,
        mappingFor(field, key, false, dialect),
      ])
    ),
    ...((index.settings?.provider_options?.[dialect.key]?.mappings as
      | Partial<estypes.MappingTypeMapping>
      | undefined) ?? {}),
  }
}

export function deepMerge<T extends Record<string, unknown>>(
  left: T,
  right: Record<string, unknown>
): T {
  const result: Record<string, unknown> = { ...left }
  for (const [key, value] of Object.entries(right ?? {})) {
    result[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === 'object'
        ? deepMerge(
            result[key] as Record<string, unknown>,
            value as Record<string, unknown>
          )
        : value
  }
  return result as T
}
