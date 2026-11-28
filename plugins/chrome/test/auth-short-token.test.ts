import { expect, it } from 'vitest'
import { createAuthMiddleware } from '../src/http/auth.js'

function call(middleware: ReturnType<typeof createAuthMiddleware>, headers: object) {
  const result = { status: 0, passed: false }
  const response = {
    set: () => response,
    status: (code: number) => {
      result.status = code
      return response
    },
    json: () => undefined,
  }
  middleware({ headers, path: '/mcp' }, response, () => {
    result.passed = true
  })
  return result
}

it('starts with a short token and still enforces the bearer and rejects an Origin', () => {
  const middleware = createAuthMiddleware('short', 'short-admin')
  expect(call(middleware, { authorization: 'Bearer short' })).toEqual({ status: 0, passed: true })
  expect(call(middleware, {})).toEqual({ status: 401, passed: false })
  expect(call(middleware, { authorization: 'Bearer wrong' })).toEqual({
    status: 401,
    passed: false,
  })
  expect(
    call(middleware, { authorization: 'Bearer short', origin: 'https://example.invalid' }),
  ).toEqual({
    status: 403,
    passed: false,
  })
})
