import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { StdioRequestRefused } from '../src/internal/stdio-transport'
import { OpencodeRuntime } from '../src/opencode'
import { OpencodeNormalizer } from '../src/opencode/normalize'
import { heardFrom } from './helpers/opencode-session'
import { ScriptedAcp } from './helpers/scripted-opencode-acp'

/** What OpenCode reports before each new try of a request. */
const triesAgain = (error: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  sessionUpdate: 'session_info_update',
  _meta: {
    'opencode/retry': { attempt: 2, nextRetryAt: '2026-12-24T18:30:00.000Z', error },
    ...more,
  },
})
const REFUSED = { type: 'provider.rate-limit', message: 'A fictional limit.', status: 429 }
const UNREACHED = { type: 'provider.transport', message: 'Unable to connect to the server' }

it('says that a request got no answer and is tried again', () => {
  expect(new OpencodeNormalizer([], 'Ollama').apply(triesAgain(UNREACHED))).toEqual([
    {
      type: 'error',
      message: UNREACHED.message,
      fatal: false,
      unanswered: { attempt: 2, from: 'Ollama' },
    },
  ])
})

it('says that the server failed and is tried again', () => {
  const failed = triesAgain({ type: 'provider.internal', message: 'A fault.', status: 500 })
  expect(new OpencodeNormalizer([], 'Ollama').apply(failed)).toMatchObject([
    { unanswered: { attempt: 2, from: 'Ollama', failed: true } },
  ])
})

it.each([
  ['a server that refused the request', triesAgain(REFUSED)],
  ['a sub-agent', triesAgain(UNREACHED, { 'opencode/child-session': { id: 'ses_2' } })],
  ['a try that began', { sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': null } }],
  ['a new title', { sessionUpdate: 'session_info_update', title: 'Bread' }],
])('says nothing of the kind for %s', (_, update) => {
  expect(new OpencodeNormalizer([], 'Ollama').apply(update)).toEqual([])
})

it.each<[string, object, object | undefined]>([
  ['the answer broke off', { errorName: 'provider.transport', status: 200 }, {}],
  ['the service failed', { errorName: 'provider.internal', status: 500 }, { failed: true }],
  ['the service refused the request', { errorName: 'provider.unknown', status: 402 }, undefined],
])('ends the turn with one error that says how the last try failed: %s', async (_, data, how) => {
  const providerHome = await mkdtemp(join(tmpdir(), 'opencode-last-try-'))
  const models = JSON.stringify({ data: [{ id: 'small-model' }] })
  const endpoint = createServer((_request, response) => response.end(models))
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${String((endpoint.address() as { port: number }).port)}`
  const acp = new ScriptedAcp()
  const start = { baseUrl: `http://${host}/v1`, apiKey: 'own-key' }
  const runtime = new OpencodeRuntime('/opt/opencode', start, () => acp)
  const handle = await runtime.start({ providerHome, cwd: '/work', model: 'small-model' })
  const { seen, arrived } = heardFrom(handle)
  try {
    await handle.send('go')
    const message = 'Internal error: a fictional reason'
    acp.prompt!.reject(new StdioRequestRefused('session/prompt', { code: -32603, message, data }))
    await arrived('turn')
    await vi.waitFor(() => expect(seen('error')).toHaveLength(1))
    expect(seen('error')[0]!.message).toBe(message)
    expect(seen('error')[0]!.unanswered).toEqual(how && { ...how, from: host, gaveUp: true })
    expect(seen('turn')).toMatchObject([{ state: 'failed', providerFailure: { message } }])
  } finally {
    await handle.close()
    endpoint.close()
    await rm(providerHome, { recursive: true, force: true })
  }
})
