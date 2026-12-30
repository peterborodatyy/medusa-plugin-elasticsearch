import { errors } from '@elastic/elasticsearch'
import { MedusaError } from '@medusajs/framework/utils'
import { wrapElasticsearchError } from '../utils/errors'

function responseError(statusCode: number, reason: string) {
  return new errors.ResponseError({
    body: { error: { reason } },
    statusCode,
    headers: {},
    warnings: null,
    meta: {} as errors.ResponseError['meta']['meta'],
  })
}

it('preserves 429 as a retryable status', () => {
  expect(() =>
    wrapElasticsearchError({ statusCode: 429, message: 'slow down' })
  ).toThrow(expect.objectContaining({ status: 429 }))
})

it('turns an Elasticsearch 429 response into a retryable error', () => {
  expect(() =>
    wrapElasticsearchError(responseError(429, 'too many requests'))
  ).toThrow(expect.objectContaining({ status: 429 }))
})

it('maps an Elasticsearch 404 response to NOT_FOUND with its reason', () => {
  expect(() =>
    wrapElasticsearchError(responseError(404, 'no such index'))
  ).toThrow(
    expect.objectContaining({
      type: MedusaError.Types.NOT_FOUND,
      message: 'no such index',
    })
  )
})

it('maps an OpenSearch-shaped 404 response to NOT_FOUND', () => {
  expect(() =>
    wrapElasticsearchError({
      statusCode: 404,
      message: 'Response Error',
      meta: { body: { error: { reason: 'missing index' } } },
    })
  ).toThrow(
    expect.objectContaining({
      type: MedusaError.Types.NOT_FOUND,
      message: 'missing index',
    })
  )
})

it('keeps an OpenSearch-shaped 429 response retryable', () => {
  expect(() =>
    wrapElasticsearchError({ statusCode: 429, message: 'too many requests' })
  ).toThrow(expect.objectContaining({ status: 429 }))
})

it('keeps the message of a plain error', () => {
  expect(() => wrapElasticsearchError(new Error('connection refused'))).toThrow(
    expect.objectContaining({
      type: MedusaError.Types.UNEXPECTED_STATE,
      message: 'connection refused',
    })
  )
})

it.each([
  [{ statusCode: 401, message: '' }, 'status 401: check the configured'],
  [{ statusCode: 403, message: 'Response Error' }, 'status 403: check the'],
  [{ statusCode: 502, message: 'Response Error' }, 'answered with status 502'],
  [new Error('Connection Error'), 'Could not connect to the search engine'],
  [{ statusCode: 400, message: 'bad request' }, 'bad request'],
])('explains failures that have no reason: %j', (error, message) => {
  expect(() => wrapElasticsearchError(error)).toThrow(message)
})
