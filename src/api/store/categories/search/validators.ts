import { z } from 'zod'

export const PostStoreCategoriesSearchSchema = z.object({
  q: z.string().max(256).optional().default(''),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  filter: z.record(z.string(), z.unknown()).optional(),
})
