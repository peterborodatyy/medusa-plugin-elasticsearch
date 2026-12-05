const leafTypes = new Set([
  'term',
  'terms',
  'range',
  'exists',
  'match',
  'match_phrase',
  'ids',
  'prefix',
])
const boolKeys = new Set([
  'must',
  'filter',
  'should',
  'must_not',
  'minimum_should_match',
  'boost',
])

export const validateStoreFilter = (filter: unknown): string | null => {
  let leaves = 0

  const reject = (key: string) => `Filter query key "${key}" is not allowed`
  const hasScriptKey = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasScriptKey)
    if (!value || typeof value !== 'object') return false
    return Object.entries(value).some(
      ([key, child]) => key === 'script' || hasScriptKey(child)
    )
  }

  const visit = (clause: unknown, depth: number): string | null => {
    if (!clause || typeof clause !== 'object' || Array.isArray(clause)) {
      return 'Each filter clause must be an object'
    }
    const entries = Object.entries(clause)
    if (entries.length !== 1)
      return 'Each filter clause must have exactly one key'
    const [key, value] = entries[0]
    if (key === 'bool') {
      if (depth >= 5)
        return 'Filter query exceeds maximum bool nesting depth of 5'
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return 'bool must contain an object'
      }
      for (const [boolKey, boolValue] of Object.entries(value)) {
        if (!boolKeys.has(boolKey)) return reject(boolKey)
        if (boolKey === 'minimum_should_match') {
          if (typeof boolValue !== 'number' && typeof boolValue !== 'string') {
            return 'minimum_should_match must be a number or string'
          }
          continue
        }
        if (boolKey === 'boost') {
          if (typeof boolValue !== 'number') return 'boost must be a number'
          continue
        }
        const clauses = Array.isArray(boolValue) ? boolValue : [boolValue]
        for (const child of clauses) {
          const error = visit(child, depth + 1)
          if (error) return error
        }
      }
      return null
    }
    if (!leafTypes.has(key)) return reject(key)
    leaves += 1
    if (leaves > 50) return 'Filter query exceeds maximum of 50 leaf clauses'
    if (key === 'terms') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return 'terms must contain a field and an array of values'
      }
      for (const [field, values] of Object.entries(value)) {
        if (field === 'boost') continue
        if (!Array.isArray(values)) return 'terms values must be an array'
        if (values.length > 100)
          return 'terms arrays may contain at most 100 values'
      }
    }
    return hasScriptKey(value) ? reject('script') : null
  }

  return visit(filter, 0)
}
