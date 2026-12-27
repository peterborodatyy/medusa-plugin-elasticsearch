import type { estypes } from '@elastic/elasticsearch'

type Hit = estypes.SearchHit<Record<string, unknown>>
export type RankedHit = { hit: Hit; score: number }

const RANK_CONSTANT = 60

/**
 * Merges both rankings with weighted reciprocal rank fusion. Done here because
 * Elasticsearch's own `rrf` and `linear` retrievers need a paid license.
 */
export function fuseRanks(
  keyword: Hit[],
  vector: Hit[],
  semanticRatio: number
): RankedHit[] {
  const ranked = new Map<string, RankedHit>()
  const add = (hits: Hit[], weight: number) =>
    hits.forEach((hit, rank) => {
      const id = hit._id as string
      const score = weight / (RANK_CONSTANT + rank + 1)
      const current = ranked.get(id)
      if (current) current.score += score
      else ranked.set(id, { hit, score })
    })
  // Keyword hits go first: they are the ones that carry highlights.
  add(keyword, 1 - semanticRatio)
  add(vector, semanticRatio)
  return [...ranked.entries()]
    .sort(
      ([leftId, left], [rightId, right]) =>
        right.score - left.score || (leftId < rightId ? -1 : 1)
    )
    .map(([, value]) => value)
}
