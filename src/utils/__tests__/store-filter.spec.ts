import { validateStoreFilter } from '../store-filter'

describe('validateStoreFilter', () => {
  it('accepts supported leaves and bool clauses', () => {
    expect(
      validateStoreFilter({
        bool: {
          must: [{ term: { status: 'published' } }],
          filter: { range: { price: { gte: 10 } } },
          should: [{ match: { title: 'shirt' } }],
          must_not: { exists: { field: 'deleted_at' } },
          minimum_should_match: 1,
          boost: 1,
        },
      })
    ).toBeNull()
    for (const type of [
      'range',
      'exists',
      'match',
      'match_phrase',
      'ids',
      'prefix',
    ]) {
      expect(validateStoreFilter({ [type]: { field: 'value' } })).toBeNull()
    }
    expect(validateStoreFilter({ terms: { field: ['value'] } })).toBeNull()
  })

  it.each([
    'script',
    'regexp',
    'wildcard',
    'query_string',
    'fuzzy',
    'nested',
    'has_child',
    'more_like_this',
    'function_score',
    'script_score',
    'percolate',
    'unknown',
  ])('rejects %s', (type) => {
    expect(validateStoreFilter({ [type]: {} })).toContain(type)
  })

  it('rejects malformed clauses, nested script keys, and invalid bool options', () => {
    expect(validateStoreFilter({ term: {}, match: {} })).toContain(
      'exactly one'
    )
    expect(validateStoreFilter({ term: { field: { script: {} } } })).toContain(
      'script'
    )
    expect(validateStoreFilter({ bool: { surprise: [] } })).toContain(
      'surprise'
    )
    expect(validateStoreFilter({ bool: { boost: 'one' } })).toContain('boost')
  })

  it('enforces bool depth, leaf count, and terms value limits', () => {
    let deep: Record<string, unknown> = { term: { status: 'published' } }
    for (let i = 0; i < 6; i++) deep = { bool: { must: deep } }
    expect(validateStoreFilter(deep)).toContain('nesting depth')
    expect(
      validateStoreFilter({
        bool: { must: Array.from({ length: 51 }, () => ({ term: { a: 1 } })) },
      })
    ).toContain('50 leaf')
    expect(
      validateStoreFilter({
        terms: { status: Array.from({ length: 101 }, (_, i) => i) },
      })
    ).toContain('100 values')
  })
})
