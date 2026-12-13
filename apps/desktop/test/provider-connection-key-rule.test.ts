import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { addProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import {
  authOperations,
  db,
  dir,
  fixture,
  host,
  saved,
  signedOut,
  sink,
  useConnectionWorld,
} from './helpers/connection-host-world'

useConnectionWorld()

for (const provider of ['claude', 'codex'] as const) {
  /** A conversation from before connections were recorded. */
  async function unrecorded(): Promise<string> {
    const created = await host.createSession(
      {
        provider,
        profileId: 'fern',
        connectionId: `${provider}:sign-in`,
        model: `fake-${provider}-a`,
        reasoningEffort: 'medium',
      },
      sink,
    )
    await host.close(created.sessionId, sink)
    db.prepare('UPDATE provider_session SET connection_id=NULL WHERE id=?').run(created.sessionId)
    return created.sessionId
  }

  /** History rows of an older conversation, written where the app writes them. */
  function wrote(id: string, at: number, ...rows: { type: string; state?: string }[]): void {
    const last = db
      .prepare('SELECT COALESCE(MAX(ordinal), -1) AS ordinal FROM events WHERE session_id=?')
      .get(id) as { ordinal: number }
    rows.forEach((row, offset) =>
      db
        .prepare(
          'INSERT INTO events (id, session_id, ordinal, type, payload, created_at) VALUES (?,?,?,?,?,?)',
        )
        .run(randomUUID(), id, last.ordinal + 1 + offset, row.type, JSON.stringify(row), at),
    )
  }

  for (const [history, keySaved, signedIn, method] of [
    ['no key', false, true, 'sign-in'],
    ['no key and no sign-in', false, false, 'sign-in'],
    ['a key it has not run since', true, true, 'sign-in'],
    ['a turn completed in a run started since the key', true, true, 'api-key'],
    ['a turn completed since the key in a run started before it', true, true, 'sign-in'],
    ['only a failed turn since the key', true, true, 'sign-in'],
    ['a key and no sign-in', true, false, 'api-key'],
  ] as const) {
    it(`${provider}: the next start links an older conversation to what it ran on: ${history}`, async () => {
      fixture()
      const id = await unrecorded()
      await host.closeAll()
      const keys = await ApiKeys.open(dir)
      if (keySaved) {
        await keys.set(provider, 'fictional-first-key')
        saved.add(provider)
      }
      if (!signedIn) signedOut.add(provider)
      const since = keys.status(provider).setAt ?? Date.now()
      const launched = { type: 'launched' }
      const completed = { type: 'turn', state: 'completed' }
      if (history === 'a turn completed in a run started since the key')
        wrote(id, since + 1000, launched, completed)
      if (history === 'a turn completed since the key in a run started before it') {
        wrote(id, since - 1000, launched)
        wrote(id, since + 1000, completed)
      }
      if (history === 'only a failed turn since the key')
        wrote(id, since + 1000, launched, { type: 'turn', state: 'failed' })

      const f = fixture(keys)
      await host.linkOlderConversations()

      expect(f.store.connectionOf(id)).toBe(`${provider}:${method}`)
    })
  }

  /** Keys of added connections, saved in the order given; the built-in key stays unset. */
  async function addedKeys(keys: ApiKeys, ...names: string[]): Promise<string[]> {
    const ids: string[] = []
    for (const name of names) {
      const { id } = addProviderConnection(db, { provider, name })
      expect(await keys.set(provider, `fictional-added-key-${ids.length}`, id)).toBeNull()
      ids.push(id)
    }
    return ids
  }

  it(`${provider}: with only added keys set up, unnamed work takes the first and nothing older moves`, async () => {
    fixture()
    const older = await unrecorded()
    await host.closeAll()
    const keys = await ApiKeys.open(dir)
    const [first] = await addedKeys(keys, 'Fictional first', 'Fictional second')
    signedOut.add(provider)
    const f = fixture(keys)
    f.store.createAgentIdentity({ slug: 'fern', displayName: null, provider }, { by: 'a-person' })

    await host.linkOlderConversations()
    const started = await host.createSession(
      {
        provider,
        profileId: 'moss',
        connectionId: first,
        model: `fake-${provider}-a`,
        reasoningEffort: 'medium',
      },
      sink,
    )
    const given = await host.giveWork(
      {
        profile: 'fern',
        connectionId: first,
        model: `fake-${provider}-a`,
        to: 'new',
        conversation_title: 'Fictional job',
        title: 'Fictional check',
        brief: 'Return the fictional result.',
        definition_of_done: 'The fictional result is recorded.',
      } as never,
      { ownerId: agentCallerId(started.sessionId) },
    )

    expect(f.store.connectionOf(older)).toBe(`${provider}:sign-in`)
    expect(f.store.connectionOf(started.sessionId)).toBe(first)
    if (!given.ok) throw new Error(given.refusal.reason)
    expect(f.store.connectionOf(given.owner)).toBe(first)
  })

  for (const [setUp, keySaved, signedIn, method] of [
    ['the sign-in', false, true, 'sign-in'],
    ['the built-in key', true, false, 'api-key'],
  ] as const) {
    it(`${provider}: an added key leaves the named compatibility connection usable beside ${setUp}`, async () => {
      const keys = await ApiKeys.open(dir)
      if (keySaved) {
        await keys.set(provider, 'fictional-first-key')
        saved.add(provider)
      }
      if (!signedIn) signedOut.add(provider)
      await addedKeys(keys, 'Fictional added')
      const f = fixture(keys)

      const started = await host.createSession(
        {
          provider,
          profileId: 'moss',
          connectionId: `${provider}:${method}`,
          model: `fake-${provider}-a`,
          reasoningEffort: 'medium',
        },
        sink,
      )

      expect(f.store.connectionOf(started.sessionId)).toBe(`${provider}:${method}`)
    })
  }

  it.each([true, false])(
    `${provider}: an unnamed sign-in gesture acts on the sign-in, key saved: %s`,
    async (keySaved) => {
      const keys = await ApiKeys.open(dir)
      if (keySaved) {
        await keys.set(provider, 'fictional-first-key')
        saved.add(provider)
      }
      signedOut.add(provider)
      const signIn = vi.fn<ProviderAuthOps['signIn']>(async () => {
        throw new Error('Fictional sign-in stops here')
      })
      const reprovision = vi.fn<ProviderAuthOps['reprovision']>(() => 'unchanged')
      fixture(keys, { providerAuth: { ...authOperations(vi.fn()), signIn, reprovision } })

      await host.signInProvider(provider, 'fern').catch(() => undefined)
      await host.reprovisionProviderAuth(provider, 'fern')

      expect(signIn.mock.lastCall?.[3]).toMatchObject({ id: `${provider}:sign-in` })
      expect(reprovision.mock.lastCall?.[4]).toMatchObject({ id: `${provider}:sign-in` })
    },
  )

  it(`${provider}: an older conversation is linked to what the door says it ran on`, async () => {
    fixture()
    const older = await unrecorded()
    await host.closeAll()
    const f = fixture()
    const said = addProviderConnection(db, { provider, name: 'Fictional said' }).id
    f.door.unrecorded = (asked) => ({
      connectionId: asked === provider ? said : `${asked}:sign-in`,
    })

    await host.linkOlderConversations()

    expect(f.store.connectionOf(older)).toBe(said)
  })

  it(`${provider}: a new conversation can still name sign-in after a first key`, async () => {
    const keys = await ApiKeys.open(dir)
    const f = fixture(keys)
    f.store.createAgentIdentity({ slug: 'fern', displayName: null, provider }, { by: 'a-person' })
    await host.createSession(
      {
        provider,
        profileId: 'fern',
        connectionId: `${provider}:sign-in`,
        model: `fake-${provider}-a`,
      },
      sink,
    )

    await host.setApiKey(provider, 'fictional-first-key')
    saved.add(provider)
    const next = await host.createSession(
      {
        provider,
        profileId: 'fern',
        connectionId: `${provider}:sign-in`,
        model: `fake-${provider}-a`,
      },
      sink,
    )

    expect(f.store.connectionOf(next.sessionId)).toBe(`${provider}:sign-in`)
  })

  it(`${provider}: an unnamed sign-in check beside a saved key judges what a new conversation runs on`, async () => {
    const keys = await ApiKeys.open(dir)
    await keys.set(provider, 'fictional-first-key')
    saved.add(provider)
    const check = vi.fn<ProviderAuthOps['check']>(async () => ({
      state: 'unknown',
      reason: 'Fictional check',
    }))
    fixture(keys, { providerAuth: authOperations(check) })

    await host.checkProviderAuth(provider, 'fern')
    expect(check.mock.lastCall?.[3]).toMatchObject({ id: `${provider}:sign-in` })
    signedOut.add(provider)
    const asked = check.mock.calls.length
    // With the key what runs, its saved status answers and the provider is not asked.
    expect(await host.checkProviderAuth(provider, 'fern')).toMatchObject({
      state: 'usable',
      login: 'api-key',
    })
    expect(check).toHaveBeenCalledTimes(asked)
  })
}
