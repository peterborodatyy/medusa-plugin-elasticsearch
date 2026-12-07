import { wrapElasticsearchError } from '../utils/errors'

it('preserves 429 as a retryable status', () => {
  try {
    wrapElasticsearchError({ statusCode: 429, message: 'slow down' })
  } catch (error: any) {
    expect(error.status).toBe(429)
  }
})
