import type { IndexConfig } from './types.js'

const defaults: Record<string, IndexConfig> = {
  products: {
    mappings: {
      properties: {
        id: { type: 'keyword' },
        handle: { type: 'keyword' },
        status: { type: 'keyword' },
        sales_channel_ids: { type: 'keyword' },
        collection_handle: { type: 'keyword' },
        type_value: { type: 'keyword' },
        tags_value: { type: 'keyword' },
        variant_sku: { type: 'keyword' },
      },
    },
  },
  categories: {
    mappings: {
      properties: {
        id: { type: 'keyword' },
        handle: { type: 'keyword' },
        parent_category_id: { type: 'keyword' },
      },
    },
  },
}

export const resolveIndexConfigs = (
  userSettings: Record<string, IndexConfig> = {}
): Record<string, IndexConfig> => {
  const resolved: Record<string, IndexConfig> = {}

  for (const indexName of new Set([
    ...Object.keys(defaults),
    ...Object.keys(userSettings),
  ])) {
    const base = defaults[indexName] ?? {}
    const user = userSettings[indexName] ?? {}
    const baseMappings = base.mappings ?? {}
    const userMappings = user.mappings ?? {}
    resolved[indexName] = {
      ...base,
      ...user,
      ...(base.mappings || user.mappings
        ? {
            mappings: {
              ...baseMappings,
              ...userMappings,
              ...(baseMappings.properties || userMappings.properties
                ? {
                    properties: {
                      ...baseMappings.properties,
                      ...userMappings.properties,
                    },
                  }
                : {}),
            },
          }
        : {}),
    }
  }

  return resolved
}
