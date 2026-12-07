import { MedusaError } from '@medusajs/framework/utils'

export function medusaError(type: string, message: string): never {
  throw new MedusaError(type as any, message)
}

export function wrapElasticsearchError(error: any): never {
  if (error instanceof MedusaError) throw error
  if (error?.status === 429) throw error
  if (error?.statusCode === 429) {
    const retryable = new Error(error.message) as Error & { status: number }
    retryable.status = 429
    throw retryable
  }
  const reason =
    error?.meta?.body?.error?.reason ?? error?.message ?? String(error)
  const status =
    error?.statusCode === 404
      ? MedusaError.Types.NOT_FOUND
      : MedusaError.Types.UNEXPECTED_STATE
  throw new MedusaError(status, reason)
}

export function isNotFound(error: any): boolean {
  return error?.statusCode === 404 || error?.meta?.statusCode === 404
}
