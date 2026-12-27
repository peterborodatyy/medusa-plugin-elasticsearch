import { MedusaError } from '@medusajs/framework/utils'
import type { SearchTypes } from '@medusajs/framework/types'
import { buildFieldPlan } from '../utils/mapping'
import {
  embedDocuments,
  embeddedFields,
  validateVector,
} from '../utils/embeddings'

const vector = { type: 'vector', dimensions: 2, embed: true } as const
const fields = embeddedFields(
  buildFieldPlan({
    title: { type: 'text' },
    embedding: vector,
    own: { type: 'vector', dimensions: 2 },
    seo: { type: 'object', fields: { embedding: vector } },
  })
)
const docs = (...values: Record<string, unknown>[]) =>
  values.map((value, i) => ({ id: String(i), ...value }))

describe('document embeddings', () => {
  it('replaces text with vectors without changing the input', async () => {
    const embedder = jest.fn(async (text: string) => [text.length, 1])
    const input = docs(
      {
        embedding: 'same',
        seo: { embedding: 'other', slug: 's' },
        own: [3, 4],
      },
      { embedding: 'same' }
    )
    const before = structuredClone(input)
    expect(await embedDocuments(input, fields, embedder)).toEqual([
      {
        id: '0',
        embedding: [4, 1],
        seo: { embedding: [5, 1], slug: 's' },
        own: [3, 4],
      },
      { id: '1', embedding: [4, 1] },
    ])
    expect(input).toEqual(before)
    expect(embedder).toHaveBeenCalledTimes(2)
  })

  it('leaves out fields without text', async () => {
    const embedder = jest.fn()
    expect(
      await embedDocuments(
        docs({ embedding: ' ' }, { embedding: null, seo: null }, {}),
        fields,
        embedder
      )
    ).toEqual([{ id: '0' }, { id: '1', seo: null }, { id: '2' }])
    expect(embedder).not.toHaveBeenCalled()
  })

  it('limits parallel calls and stops after an error', async () => {
    let active = 0
    let peak = 0
    const embedder = jest.fn(async (text: string) => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 1))
      active--
      if (text === 'text 20') throw Object.assign(new Error(), { status: 429 })
      return [1, 1]
    })
    const many = docs(
      ...Array.from({ length: 100 }, (_, i) => ({ embedding: `text ${i}` }))
    )
    await expect(embedDocuments(many, fields, embedder)).rejects.toMatchObject({
      status: 429,
    })
    expect(peak).toBe(8)
    expect(embedder.mock.calls.length).toBeLessThan(40)
  })

  it('rejects values that are not text', async () => {
    await expect(
      embedDocuments(docs({ embedding: [1, 2] }), fields, jest.fn())
    ).rejects.toThrow(/"embedding" declares "embed"/)
  })
})

describe('vector validation', () => {
  const field = (options = {}) =>
    buildFieldPlan({
      v: { type: 'vector', dimensions: 2, ...options },
    } as Record<string, SearchTypes.SearchFieldDefinition>).fields.get('v')!

  it.each([[[1]], [[1, NaN]], [['1', '2']], ['text'], [undefined], [[0, 0]]])(
    'rejects %j',
    (value) => {
      expect(() => validateVector(value, field())).toThrow(MedusaError)
    }
  )

  it('allows zero vectors when the similarity can compare them', () => {
    const l2 = field({
      provider_options: { elasticsearch: { similarity: 'l2_norm' } },
    })
    expect(validateVector([0, 0], l2)).toEqual([0, 0])
  })
})
