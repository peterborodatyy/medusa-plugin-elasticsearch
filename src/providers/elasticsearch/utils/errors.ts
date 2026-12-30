import { MedusaError } from '@medusajs/framework/utils'
import { errors } from '@elastic/elasticsearch'

export function medusaError(type: string, message: string): never {
  throw new MedusaError(type, message)
}

export function wrapElasticsearchError(error: unknown): never {
  if (error instanceof MedusaError) throw error
  if (recordProperty(error, 'status') === 429) throw error
  if (isErrorRecord(error) && error.statusCode === 429) {
    const retryable = new Error(error.message) as Error & { status: number }
    retryable.status = 429
    throw retryable
  }
  const reason =
    responseReason(error) ??
    describeFailure(error) ??
    stringProperty(error, 'message') ??
    String(error)
  const status =
    isErrorRecord(error) && error.statusCode === 404
      ? MedusaError.Types.NOT_FOUND
      : MedusaError.Types.UNEXPECTED_STATE
  throw new MedusaError(status, reason)
}

function isErrorRecord(
  error: unknown
): error is { statusCode?: number; message?: string } {
  return typeof error === 'object' && error !== null && 'statusCode' in error
}

function responseReason(error: unknown): string | undefined {
  const meta = asRecord(recordProperty(error, 'meta'))
  const body = asRecord(meta.body)
  const detail = asRecord(body.error)
  return typeof detail.reason === 'string' ? detail.reason : undefined
}

/** Some responses have no body, and the clients then only name the error. */
function describeFailure(error: unknown): string | undefined {
  const message = stringProperty(error, 'message')
  if (message === 'Connection Error')
    return 'Could not connect to the search engine'
  if (!isErrorRecord(error) || !error.statusCode) return undefined
  if (message && message !== 'Response Error') return undefined
  const hint = [401, 403].includes(error.statusCode)
    ? ': check the configured credentials and their permissions'
    : ''
  return `The search engine answered with status ${error.statusCode}${hint}`
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}

export function isNotFound(error: unknown): boolean {
  return error instanceof errors.ResponseError
    ? error.statusCode === 404 || error.meta.statusCode === 404
    : (isErrorRecord(error) && error.statusCode === 404) ||
        recordProperty(recordProperty(error, 'meta'), 'statusCode') === 404
}

function stringProperty(value: unknown, key: string): string | undefined {
  const property = recordProperty(value, key)
  return typeof property === 'string' ? property : undefined
}

function recordProperty(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined
}
