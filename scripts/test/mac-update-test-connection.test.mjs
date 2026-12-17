import { test } from 'vitest'
import assert from 'node:assert/strict'
import { startLocalModelTurn } from '../lib/mac-update-test.mjs'
import { SCRIPTED_MODEL } from '../lib/update-rehearsal-app.mjs'

test('a conversation names the sign-in connection unless the caller names another', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const started = []
  const runtime = {
    createSession: async (input) => {
      started.push(input)
      return {
        sessionId: 'fictional-session',
        provider: input.provider,
        settings: { model: input.model },
      }
    },
    send: async () => {},
  }
  const cdp = { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) }
  await startLocalModelTurn(cdp, 'A fictional first turn')
  await startLocalModelTurn(cdp, 'A fictional first turn', { connectionId: 'codex:api-key' })
  const rest = { provider: 'codex', model: SCRIPTED_MODEL, approvalMode: 'auto' }
  assert.deepEqual(started, [
    { ...rest, connectionId: 'codex:sign-in' },
    { ...rest, connectionId: 'codex:api-key' },
  ])
})
