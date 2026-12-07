import { ModuleProvider, Modules } from '@medusajs/framework/utils'
import { ElasticsearchSearchProviderService } from './service'

export { ElasticsearchSearchProviderService } from './service'
export type { ElasticsearchSearchProviderOptions } from './types'
export default ModuleProvider(Modules.SEARCH, {
  services: [ElasticsearchSearchProviderService],
})
