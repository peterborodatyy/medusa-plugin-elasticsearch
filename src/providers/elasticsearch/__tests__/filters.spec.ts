import { buildFieldPlan } from '../utils/mapping'
import { compileFilters } from '../utils/filters'

const plan = buildFieldPlan({
  id: { type: 'keyword' },
  title: { type: 'text' },
  tags: { type: 'keyword', array: true },
  active: { type: 'boolean' },
  age: { type: 'integer' },
} as Record<string, SearchTypes.SearchFieldDefinition>)
type TestQuery = {
  bool?: {
    filter?: TestQuery[]
    should?: TestQuery[]
    must_not?: TestQuery[]
  }
  terms?: Record<string, unknown[]>
  match_none?: Record<string, never>
}

describe('Elasticsearch filter compiler', () => {
  it('maps exact values, text keyword fields, and boolean casts', () => {
    const query = compileFilters(
      { title: 'shoe', active: 'true' },
      plan
    ) as unknown as TestQuery
    expect(query.bool?.filter).toContainEqual({
      terms: { 'title.keyword': ['shoe'] },
    })
    expect(query.bool?.filter).toContainEqual({ terms: { active: [true] } })
  })
  it('supports array containment and empty inclusion', () => {
    const query = compileFilters(
      { tags: { $contains: ['a', 'b'] }, age: { $in: [] } },
      plan
    ) as unknown as TestQuery
    expect(query.bool?.filter?.[0].bool?.filter?.[0].bool?.filter).toHaveLength(
      2
    )
    expect(JSON.stringify(query)).toContain('"match_none":{}')
  })
  it('rejects unknown fields', () => {
    expect(() => compileFilters({ nope: 1 }, plan)).toThrow(
      'Unknown filter field "nope"'
    )
  })
})
import type { SearchTypes } from '@medusajs/framework/types'
