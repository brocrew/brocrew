import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { ApiKeys } from '../src/main/connections/secrets'
import { keyPolicies } from '../src/main/connections/index'
import { LISTING_CANNOT_TELL_CREDIT } from '../src/main/connections/codex/api-key'
import type { RuntimeHost } from './helpers/test-host'
import { waitFor } from './lib/f093-host'
import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'
import { ProviderDouble, anOpenGate } from './lib/provider-double'

const KEY = 'sk-fictional-codex-key' // gitleaks:allow — a made-up key

const listed = async () =>
  new Response(JSON.stringify({ data: [{ id: 'fictional-model' }] }), { status: 200 })

describe('a good check of a Codex key says what a listing of the models cannot tell', () => {
  it('says so beside its yes, in one short line', async () => {
    const said = await keyPolicies.codex.check(KEY, listed as unknown as typeof fetch)
    expect(said).toEqual({ ok: true, note: LISTING_CANNOT_TELL_CREDIT })
    expect(LISTING_CANNOT_TELL_CREDIT).toBe('Key accepted. Credit isn’t checked.')
  })

  it('does not say it of a key the provider refused', async () => {
    const refused = async () => new Response('{}', { status: 401 })
    const said = await keyPolicies.codex.check(KEY, refused as unknown as typeof fetch)
    expect(said).toMatchObject({ ok: false })
    expect(said).not.toHaveProperty('note')
  })
})

describe('a Codex key marked as one whose account cannot pay still starts a turn', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-codex-unpaid-')
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let window: RecordingSink

  beforeEach(async () => {
    const keys = await ApiKeys.open(scratch.dir, () => 1)
    expect(await keys.set('codex', KEY)).toBeNull()
    handles = []
    const issued = new FakeProviderSessions()
    let counter = 0
    host = scratch.host({
      apiKeys: keys,
      keyWhenUnasked: (provider) => keys.status(provider).set,
      askTheProvider: async () => ({ ok: false, cannotPay: true, reason: 'cannot pay' }),
      ...neutralHostDeps(() => scratch.dir),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, issued, anOpenGate()),
      ...syntheticHomesUnder(() => scratch.dir),
      newSessionId: () => `sess_${String(++counter)}`,
    })
    window = new RecordingSink('webContents:1')
  })

  it('refuses nothing: the conversation starts and its turn runs', async () => {
    await host.checkApiKey('codex')
    expect(await host.apiKeyStatus('codex')).toMatchObject({ refusedForBilling: expect.anything() })
    const { sessionId } = await host.createSession(
      { provider: 'codex', approvalMode: 'auto' },
      window,
    )
    await host.send(sessionId, 'a first fictional message', window)
    await waitFor(
      () => scratch.store.events(sessionId).some((row) => row.event.type === 'turn'),
      'the turn on the marked key',
    )
    const turns = scratch.store.events(sessionId).map((row) => row.event.type)
    expect(turns).toContain('user_turn')
  })
})
