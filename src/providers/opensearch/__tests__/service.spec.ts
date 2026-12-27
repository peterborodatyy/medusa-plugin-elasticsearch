import type { Logger } from '@medusajs/framework/types'
import { OpenSearchSearchProviderService } from '../service'
import { OpenSearchClientAdapter } from '../client'

describe('OpenSearch provider service', () => {
  it('uses the OpenSearch adapter and provider identifier', () => {
    const service = new OpenSearchSearchProviderService(
      { logger: console as unknown as Logger },
      { config: { node: 'http://localhost:9200' } }
    )
    expect(OpenSearchSearchProviderService.identifier).toBe('search-opensearch')
    expect(service['client']).toBeInstanceOf(OpenSearchClientAdapter)
  })
})
