import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { ProviderCredentials } from '../src/main/runtime/host-split/provider-credentials'
import type { KeptRuleRemoved } from '../src/shared/runtime-ipc'
import { RuntimeHost } from './helpers/giver-notice-host'
import { ProviderDouble } from './helpers/quiet-conversation-provider'
import { settle } from './helpers/test-timing'
import {
  RecordingSink,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  waitFor,
} from './lib/host-fixture'

/** After Remove: which conversations started with the rule, and which of them can be stopped now. */

const HERE = { id: 'here', provider: 'claude' }
const BOX = { id: 'box', provider: 'claude', sshHost: 'build-box' }
const OTHER = { id: 'other', provider: 'claude', sshHost: 'spare-box' }

const live = (connection: object, state = 'live') => ({
  provider: 'claude',
  phase: 'live',
  session: {
    connection,
    closing: null,
    finalizing: null,
    handle: {},
    liveness: { current: { state } },
  },
})

async function removing(
  slots: Record<string, object>,
  idle: readonly string[],
  connectionId?: string,
  done: KeptRuleRemoved = { removed: true },
) {
  const stopNowIfIdle = vi.fn((id: string) => idle.includes(id))
  const credentials = new ProviderCredentials(
    () => ({ removeKeptRule: () => Promise.resolve(done) }) as never,
    {
      slots: () => new Map(Object.entries(slots).map(([id, slot]) => [id, { id, ...slot }])),
      stopNowIfIdle,
    } as never,
  )
  const said = await credentials.removeKeptRule({
    provider: 'claude',
    file: '/fictional/settings.local.json',
    kept: 'Read',
    ...(connectionId === undefined ? {} : { connectionId }),
  })
  return { said, asked: stopNowIfIdle.mock.calls.map(([id]) => id) }
}

it('looks only at conversations of that provider where the rule is kept', async () => {
  const slots = {
    mine: live(HERE),
    onTheBox: live(BOX),
    elsewhere: live(OTHER),
    codex: { ...live(HERE), provider: 'codex' },
    leaving: { ...live(HERE), phase: 'closing' },
  }
  expect(await removing(slots, ['mine'])).toEqual({ said: { removed: true }, asked: ['mine'] })
  expect(await removing(slots, ['onTheBox'], 'box')).toEqual({
    said: { removed: true },
    asked: ['onTheBox'],
  })
  expect(await removing(slots, [], 'box')).toEqual({
    said: { removed: true, stillAtWork: true },
    asked: ['onTheBox'],
  })
})

it('counts one whose server is out of reach, and one that is just starting, as at work', async () => {
  expect(await removing({ lost: live(BOX, 'disconnected') }, ['lost'], 'box')).toEqual({
    said: { removed: true, stillAtWork: true },
    asked: [],
  })
  const starting = { provider: 'claude', phase: 'starting', session: null }
  expect((await removing({ starting }, [])).said).toEqual({ removed: true, stillAtWork: true })
})

it('says it too when the server gave no answer, and not when the rule is still there', async () => {
  const slots = { onTheBox: live(BOX) }
  const unanswered = { removed: false, why: 'ssh: lost', unanswered: true } as const
  expect((await removing(slots, [], 'box', unanswered)).said).toEqual({
    ...unanswered,
    stillAtWork: true,
  })
  const refused = { removed: false, why: 'read-only' } as const
  expect(await removing(slots, ['onTheBox'], 'box', refused)).toEqual({ said: refused, asked: [] })
})

it('stops an idle conversation at once, and its next message starts it again', async () => {
  const userData = fixtureFolder('removed-rule-')
  let clock = 9_000_000
  const now = () => clock++
  const db = fixtureDatabase(userData)
  const handles: FakeSessionHandle[] = []
  const sessions = new FakeProviderSessions()
  const host = new RuntimeHost({
    store: createSessionStore(db, now),
    ...numberedFixtureHostPaths(() => userData, now),
    createRuntime: (provider) => new ProviderDouble(provider, handles, [], sessions),
    removeKeptRule: () => Promise.resolve({ removed: true }),
  })
  onTestFinished(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })
  const window = new RecordingSink('webContents:1')
  const opens = async (profileId: string) => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: userData },
      window,
    )
    return sessionId
  }
  /** Its turn waits for an answer to a permission question. */
  const isAtWork = async (id: string, nth: number) => {
    await host.send(id, 'go', window)
    await waitFor(() => handles[nth]!.status() === 'waiting_permission', 'the question')
    await settle()
  }
  const isAnswered = async (id: string, nth: number) => {
    const card = window.messages.find(
      (one) => one.sessionId === id && one.event.type === 'permission_request',
    )!.event as { id: string }
    await handles[nth]!.respondPermission(card.id, { outcome: 'allow' })
    await waitFor(() => handles[nth]!.status() === 'idle', 'the end of the turn')
    await settle()
  }
  const rule = { provider: 'claude', file: join(userData, 'settings.json'), kept: 'Read' } as const
  const ended = () => handles.map((one) => one.status() === 'ended')

  const quiet = await opens('quiet')
  const busy = await opens('busy')
  await isAtWork(quiet, 0)
  await isAnswered(quiet, 0)
  await isAtWork(busy, 1)
  expect(await host.removeKeptRule(rule)).toEqual({ removed: true, stillAtWork: true })
  await settle()
  expect(ended()).toEqual([true, false])

  // Its turn done, the other is idle too: nobody is left who could still use the rule.
  await isAnswered(busy, 1)
  expect(await host.removeKeptRule(rule)).toEqual({ removed: true })
  await settle()
  expect(ended()).toEqual([true, true])

  await host.send(quiet, 'go on', window)
  await waitFor(() => handles.length === 3, 'the next start')
})
