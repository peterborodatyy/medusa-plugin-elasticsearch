import { fuseRanks } from '../utils/fusion'

const hits = (...ids: string[]) => ids.map((_id) => ({ _index: 'i', _id }))

describe('weighted reciprocal rank fusion', () => {
  it('adds up both rankings and breaks ties by id', () => {
    const result = fuseRanks(hits('b', 'a'), hits('c', 'b'), 0.5)
    expect(result.map(({ hit }) => hit._id)).toEqual(['b', 'c', 'a'])
    expect(result[0].score).toBeCloseTo(0.5 / 61 + 0.5 / 62)
  })

  it('weighs the vector ranking by semantic_ratio', () => {
    const first = (ratio: number) =>
      fuseRanks(hits('keyword'), hits('vector'), ratio)[0].hit._id
    expect(first(0.6)).toBe('vector')
    expect(first(0.4)).toBe('keyword')
  })

  it('keeps highlights of the keyword hit', () => {
    const keyword = [{ ...hits('a')[0], highlight: { title: ['<em>a</em>'] } }]
    expect(fuseRanks(keyword, hits('a'), 0.9)[0].hit.highlight).toEqual({
      title: ['<em>a</em>'],
    })
  })
})
