const concepts = [
  ['hoodie', 'hoodies', 'pullover', 'sweatshirt'],
  ['tee', 'tees', 'tshirt', 't-shirt'],
  ['cap', 'caps', 'hat', 'hats'],
  ['beanie', 'beanies', 'knit'],
  ['tote', 'totes', 'bag', 'carryall'],
  ['sock', 'socks'],
  ['summer', 'warm', 'sunny'],
  ['winter', 'cold', 'cozy'],
]

export const embedder = async (text: string): Promise<number[]> => {
  const words = text.toLowerCase().match(/[a-z0-9-]+/g) ?? []
  return concepts.map(
    (synonyms) => 0.01 + words.filter((word) => synonyms.includes(word)).length
  )
}
