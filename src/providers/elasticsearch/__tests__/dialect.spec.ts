import { buildMappings } from '../utils/mapping'
import { buildSearchBody } from '../utils/query'
import { elasticsearchDialect } from '../utils/dialect'
import { opensearchDialect } from '../../opensearch/dialect'
import type { SearchTypes } from '@medusajs/framework/types'

const index = {
  physical_name: 'products',
  primary_key: 'id',
  definition_hash: 'hash',
  fields: {
    id: { type: 'keyword' },
    embedding: { type: 'vector', dimensions: 8 },
  },
  settings: { provider_options: { opensearch: { settings: { shards: 1 } } } },
} as unknown as SearchTypes.ResolvedSearchIndexDefinition

describe('search dialects', () => {
  it('keeps Elasticsearch mappings and query bodies unchanged', () => {
    expect(
      buildMappings(index, elasticsearchDialect).properties?.embedding
    ).toEqual({
      type: 'dense_vector',
      dims: 8,
      index: true,
      similarity: 'cosine',
    })
    const body = buildSearchBody({
      index,
      attributes_to_retrieve: [],
      search_options: { provider_options: { elasticsearch: { size: 4 } } },
    } as SearchTypes.ProviderSearchQuery).body
    expect(body.size).toBe(4)
  })

  it('builds OpenSearch vector mappings and a filtered knn query', () => {
    expect(
      buildMappings(index, opensearchDialect).properties?.embedding
    ).toEqual({
      type: 'knn_vector',
      dimension: 8,
      method: { name: 'hnsw', engine: 'lucene', space_type: 'cosinesimil' },
    })
    expect(
      opensearchDialect.knnQuery({
        field: 'embedding',
        vector: [1, 0],
        k: 3,
        numCandidates: 10,
        filter: [{ term: { status: 'active' } }],
      })
    ).toEqual({
      knn: {
        embedding: {
          vector: [1, 0],
          k: 3,
          method_parameters: { ef_search: 10 },
          filter: { bool: { filter: [{ term: { status: 'active' } }] } },
        },
      },
    })
    expect(
      opensearchDialect.knnQuery({
        field: 'embedding',
        vector: [1, 0],
        k: 5,
        numCandidates: 2,
        filter: [],
      })
    ).toEqual({
      knn: {
        embedding: {
          vector: [1, 0],
          k: 5,
          method_parameters: { ef_search: 5 },
        },
      },
    })
  })

  it('keeps the space type when OpenSearch vectors are tuned', () => {
    const method = (options: Record<string, unknown>) => {
      const embedding = {
        type: 'vector',
        dimensions: 8,
        provider_options: { opensearch: options },
      }
      const { properties } = buildMappings(
        { ...index, fields: { embedding } } as unknown as typeof index,
        opensearchDialect
      )
      return (properties!.embedding as { method: unknown }).method
    }
    const defaults = { name: 'hnsw', engine: 'lucene' }
    const parameters = { m: 32 }
    expect(method({ method: { parameters } })).toEqual({
      ...defaults,
      space_type: 'cosinesimil',
      parameters,
    })
    expect(method({ method: { engine: 'faiss', space_type: 'l2' } })).toEqual({
      name: 'hnsw',
      engine: 'faiss',
      space_type: 'l2',
    })
    expect(method({ space_type: 'l2' })).toEqual({
      ...defaults,
      space_type: 'l2',
    })
    expect(opensearchDialect.usesCosine({ space_type: 'l2' })).toBe(false)
  })

  it('turns on k-NN for OpenSearch unless the user decided', () => {
    const { vectorIndexSettings } = opensearchDialect
    expect(vectorIndexSettings({ number_of_shards: 2 })).toEqual({
      index: { knn: true },
    })
    expect(vectorIndexSettings({ 'index.knn': false })).toEqual({})
    expect(elasticsearchDialect.vectorIndexSettings({})).toEqual({})
  })

  it('reads the similarity of each engine', () => {
    expect(elasticsearchDialect.usesCosine(undefined)).toBe(true)
    expect(elasticsearchDialect.usesCosine({ similarity: 'l2_norm' })).toBe(
      false
    )
    expect(opensearchDialect.usesCosine({ method: { name: 'hnsw' } })).toBe(
      true
    )
    expect(opensearchDialect.usesCosine({ method: { space_type: 'l2' } })).toBe(
      false
    )
  })
})
