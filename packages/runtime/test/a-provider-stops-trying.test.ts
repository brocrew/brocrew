import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '../src/events'
import { claudeGaveUp } from '../src/claude/assistant-error'
import { normalizeNotification } from '../src/codex/normalize'
import { howItFailed } from '../src/opencode/model-failure'

const NONE = {}
const FAILED = { failed: true }
const BUSY = { overloaded: true, anotherModelHelps: true }
const NOT_THIS = undefined

describe('how the last try of a request failed', () => {
  /** Codex's own last words, with the code it gives beside them. */
  it.each<[string, unknown, object | undefined]>([
    ['stream disconnected before completion: error sending request', 'other', NONE],
    [
      'stream disconnected before completion: Transport error: network error: error decoding response body',
      'other',
      NONE,
    ],
    ['stream disconnected before completion: idle timeout waiting for SSE', 'other', NONE],
    ['stream disconnected before completion', 'other', NONE],
    [
      'Connection failed: error sending request',
      { httpConnectionFailed: { httpStatusCode: null } },
      NONE,
    ],
    ['stream disconnected before completion: A fictional fault in the service.', 'other', FAILED],
    [
      'We’re currently experiencing high demand, which may cause temporary errors.',
      'internalServerError',
      FAILED,
    ],
    [
      'unexpected status 503 Service Unavailable',
      { httpConnectionFailed: { httpStatusCode: 503 } },
      FAILED,
    ],
    [
      'exceeded retry limit, last status: 502',
      { responseTooManyFailedAttempts: { httpStatusCode: 502 } },
      FAILED,
    ],
    ['Selected model is at capacity. Please try a different model.', 'serverOverloaded', BUSY],
    [
      'exceeded retry limit, last status: 429',
      { responseTooManyFailedAttempts: { httpStatusCode: 429 } },
      NOT_THIS,
    ],
    ['stream disconnected before completion: Rate limit reached.', 'other', NOT_THIS],
    [
      'stream disconnected before completion: Incomplete response returned, reason: content_filter',
      'other',
      NOT_THIS,
    ],
    ['Incomplete response returned, reason: max_output_tokens', 'other', NOT_THIS],
    ['A fictional refusal.', 'badRequest', NOT_THIS],
    ['internal error; agent loop died unexpectedly', 'internalServerError', NOT_THIS],
  ])('Codex: %s', (message, codexErrorInfo, how) => {
    const [event] = normalizeNotification('error', {
      error: { message, codexErrorInfo, additionalDetails: null },
      willRetry: false,
      threadId: 't',
      turnId: 'u',
    }) as [Extract<RuntimeEvent, { type: 'error' }>]
    expect(event.message).toBe(message)
    expect(event.unanswered).toEqual(how && { ...how, gaveUp: true })
  })

  it.each<[string, object | undefined]>([
    ['API Error: Connection to the API was lost (ECONNRESET). This is usually temporary.', NONE],
    ['API Error: Unable to connect to API (ECONNREFUSED)', NONE],
    ['API Error: 503 Internal server error. This is a server-side issue.', FAILED],
    ['API Error: 529 Overloaded. This is a server-side issue.', { overloaded: true }],
    ['API Error: 400 A fictional refusal.', NOT_THIS],
    ['A fictional sentence about a 503.', NOT_THIS],
  ])('Claude: %s', (notice, how) => {
    expect(claudeGaveUp(notice)).toEqual(how && { ...how, gaveUp: true })
  })

  it.each<[string, object, object | undefined]>([
    ['nothing came back', { type: 'provider.transport' }, NONE],
    ['the answer broke off', { type: 'provider.transport', status: 200 }, NONE],
    ['the server failed', { type: 'provider.internal', status: 500 }, FAILED],
    [
      'the server is overloaded',
      { status: 503, message: 'The server is overloaded.' },
      { overloaded: true },
    ],
    ['the server refused the request', { type: 'provider.invalid-request', status: 400 }, NOT_THIS],
    ['a limit was reached', { type: 'provider.rate-limit', status: 429 }, NOT_THIS],
    ['the model gave something else than an answer', { type: 'provider.invalid-output' }, NOT_THIS],
  ])('OpenCode: %s', (_, error, how) => {
    expect(howItFailed(error)).toEqual(how)
  })
})

it('counts Codex’s tries on a service that fails, as on one that does not answer', () => {
  const again = (httpStatusCode: number | null, additionalDetails: string) =>
    normalizeNotification('error', {
      error: {
        message: 'Reconnecting... 3/5',
        codexErrorInfo: { responseStreamDisconnected: { httpStatusCode } },
        additionalDetails,
      },
      willRetry: true,
      threadId: 't',
      turnId: 'u',
    })
  const count = { attempt: 3, of: 5 }
  expect(again(503, 'unexpected status 503')).toMatchObject([
    { unanswered: { ...count, failed: true } },
  ])
  expect(again(null, 'We’re currently experiencing high demand.')).toMatchObject([
    { unanswered: { ...count, failed: true } },
  ])
  expect(again(null, 'stream disconnected before completion: error sending request')).toEqual([
    { type: 'error', message: 'Reconnecting... 3/5', fatal: false, unanswered: count },
  ])
  expect(again(429, 'Too many requests')[0]).not.toHaveProperty('unanswered')
})
