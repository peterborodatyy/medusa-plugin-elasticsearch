import type { SearchTypes } from '@medusajs/framework/types'
import { buildFieldPlan, buildMappings } from '../utils/mapping'
import { MedusaError } from '@medusajs/framework/utils'

const definition = {
  physical_name: 'p',
  primary_key: 'id',
  definition_hash: 'hash',
  fields: {
    id: { type: 'keyword' },
    title: { type: 'text' },
    count: { type: 'integer' },
    vector: { type: 'vector', dimensions: 3 },
    nested: { type: 'object', fields: { name: { type: 'text', array: true } } },
  },
} as unknown as SearchTypes.ResolvedSearchIndexDefinition

describe('Elasticsearch mapping', () => {
  it('maps supported fields and metadata', () => {
    const mapping = buildMappings(definition) as unknown as {
      dynamic?: boolean
      _meta?: Record<string, unknown>
      properties: {
        title: { fields: { keyword: { ignore_above?: number } } }
        vector: Record<string, unknown>
        nested: { properties: { name: { type?: string } } }
      }
    }
    expect(mapping.dynamic).toBe(false)
    expect(mapping._meta).toMatchObject({
      medusa_search: true,
      definition_hash: 'hash',
      primary_key: 'id',
    })
    expect(mapping.properties.title.fields.keyword.ignore_above).toBe(256)
    expect(mapping.properties.vector).toMatchObject({
      type: 'dense_vector',
      dims: 3,
      index: true,
      similarity: 'cosine',
    })
    expect(mapping.properties.nested.properties.name.type).toBe('text')
    expect(
      buildFieldPlan(definition.fields).fields.get('nested.name')?.array
    ).toBe(true)
  })

  it('maps embedded vectors and rejects vector arrays with their dotted path', () => {
    const embedded = buildMappings({
      ...definition,
      fields: { vector: { type: 'vector', dimensions: 4, embed: true } },
    } as SearchTypes.ResolvedSearchIndexDefinition)
    expect(embedded.properties?.vector).toMatchObject({
      type: 'dense_vector',
      dims: 4,
    })
    expect(() =>
      buildMappings({
        ...definition,
        fields: {
          outer: {
            type: 'object',
            array: true,
            fields: {
              embedding: { type: 'vector', dimensions: 4, embed: true },
            },
          },
        },
      } as SearchTypes.ResolvedSearchIndexDefinition)
    ).toThrow(/outer\.embedding/)
    expect(() =>
      buildMappings({
        ...definition,
        fields: { embedding: { type: 'vector', dimensions: 4, array: true } },
      } as SearchTypes.ResolvedSearchIndexDefinition)
    ).toThrow(MedusaError)
  })
})
