import { ModuleProvider, Modules } from '@medusajs/framework/utils'
import { OpenSearchSearchProviderService } from './service'

export { OpenSearchSearchProviderService } from './service'
export type { OpenSearchSearchProviderOptions } from './types'
export default ModuleProvider(Modules.SEARCH, {
  services: [OpenSearchSearchProviderService],
})
