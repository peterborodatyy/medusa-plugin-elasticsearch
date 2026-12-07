import { buildFieldPlan, buildMappings } from '../utils/mapping'

const definition: any = {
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
}

describe('Elasticsearch mapping', () => {
  it('maps supported fields and metadata', () => {
    const mapping = buildMappings(definition)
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
})
