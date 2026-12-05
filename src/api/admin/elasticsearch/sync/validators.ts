import { z } from 'zod'

export const PostAdminElasticsearchSyncSchema = z.object({
  recreate: z.boolean().optional(),
})
