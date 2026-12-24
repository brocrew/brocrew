import { beforeEach, describe, expect, it } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import { SUPPORTED_PROVIDERS, type Provider, type ProviderConnection } from '@brobot2/shared'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { callOn } from './helpers/call-tool'
import { fixtureProviderConfig, latestToolset, RecordingSink, waitFor } from './lib/host-fixture'
import {
  homesPerProfileUnder,
  hostsOverAScratchDatabase,
} from './lib/hosts-over-a-scratch-database'
import { ToolWatchingRuntime } from './lib/provider-double'

const signIn = (provider: Provider): ProviderConnection => ({
  id: `${provider}:sign-in`,
  provider,
  name: 'Sign-in',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  enabled: true,
})

const CONNECTIONS: Readonly<Record<Provider, ProviderConnection>> = {
  claude: signIn('claude'),
  codex: signIn('codex'),
  opencode: {
    id: 'opencode:rye',
    provider: 'opencode',
    name: 'Rye',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
    baseUrl: 'http://rye.example/v1',
    enabled: true,
  },
}

/** A model that writes to its own conversation starts its next turn itself, unless it is stopped. */
describe.each(SUPPORTED_PROVIDERS)('what a %s conversation sends itself', (provider: Provider) => {
  const scratch = hostsOverAScratchDatabase('brobot2-own-words-')
  let host: RuntimeHost
  let window: RecordingSink
  let handed: AgentToolset[]
  let handles: FakeSessionHandle[]

  beforeEach(() => {
    handed = []
    handles = []
    const issued = new FakeProviderSessions()
    host = scratch.host({
      records: Object.values(CONNECTIONS),
      createRuntime: (of: Provider) =>
        new ToolWatchingRuntime(of, handed, issued, (handle) => {
          handles.push(handle as FakeSessionHandle)
          return handle
        }),
      ...homesPerProfileUnder(() => scratch.dir),
      listProfiles: () => ['planner', 'worker'],
      readProviderConfig: fixtureProviderConfig,
    })
    scratch.db
      .prepare(
        `INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, base_url)
         VALUES ('opencode:rye', 'opencode', 'Rye', 'api-key', 'provider-api-key', 'http://rye.example/v1')`,
      )
      .run()
    window = new RecordingSink('webContents:1')
  })

  const ask = (command: Parameters<typeof executeRuntimeCommand>[2]) =>
    executeRuntimeCommand(host, window, command)
  const events = (id: string) => scratch.store.events(id).map(({ event }) => event)
  const heard = (id: string) =>
    events(id).flatMap((event) => (event.type === 'user_turn' ? [event.text] : []))
  const endings = (id: string) =>
    events(id).flatMap((event) =>
      event.type === 'message_unqueued' ? [[event.text, event.reason]] : [],
    )
  const settled = () => new Promise((resolve) => setTimeout(resolve, 60))

  const open = async (profileId = 'planner') => {
    const on = { connectionId: CONNECTIONS[provider].id, model: 'small-model' }
    const { sessionId: id } = await host.createSession(
      { provider, profileId, approvalMode: 'auto', cwd: scratch.dir, ...on },
      window,
    )
    return { id, tools: latestToolset(handed), handle: handles.at(-1)! }
  }

  /** A conversation whose turn is still running and has sent the conversation itself a message. */
  const wroteToItself = async () => {
    const it = await open()
    it.handle.holdNextTurn()
    await ask({ kind: 'send', sessionId: it.id, text: 'go' })
    it.handle.holdNextTurn()
    const sent = await callOn(it.tools, 'message_agent', { agent: it.id, text: 'once more' })
    expect(sent).toMatchObject({ outcome: 'ok' })
    expect(heard(it.id)).toEqual(['go'])
    return it
  }

  it('ends with a person’s Stop', async () => {
    const { id } = await wroteToItself()
    await ask({ kind: 'interrupt', sessionId: id })
    await waitFor(() => events(id).some((e) => e.type === 'turn'), 'the stopped turn')
    await settled()
    expect(heard(id)).toEqual(['go'])
    expect(endings(id)).toEqual([['once more', 'cancelled']])
  })

  it('waits after Stop now, goes on Resume, and then ends with a Stop', async () => {
    const { id, handle, tools } = await wroteToItself()
    await ask({ kind: 'pause', act: 'stopTurns' })
    await waitFor(() => events(id).some((e) => e.type === 'turn'), 'the stopped turn')
    await settled()
    expect(heard(id)).toEqual(['go'])
    handle.holdNextTurn()
    await ask({ kind: 'pause', act: 'resume' })
    await waitFor(() => heard(id).length === 2, 'its own words after Resume')
    await callOn(tools, 'message_agent', { agent: id, text: 'and again' })
    await ask({ kind: 'interrupt', sessionId: id })
    await waitFor(() => endings(id).length === 2, 'the words that ended')
    await settled()
    expect(heard(id)).toEqual(['go', 'once more'])
    expect(endings(id)[1]).toEqual(['and again', 'cancelled'])
  })

  it('still goes when the turn ends by itself, and waits while paused', async () => {
    const { id, handle } = await wroteToItself()
    await ask({ kind: 'pause', act: 'pause' })
    await handle.interrupt()
    await settled()
    expect(heard(id)).toEqual(['go'])
    await ask({ kind: 'pause', act: 'resume' })
    await waitFor(() => heard(id).length === 2, 'its own words after Resume')
  })

  it('does not take what another conversation sent', async () => {
    const other = await open('worker')
    const { id } = await wroteToItself()
    await callOn(other.tools, 'message_agent', { agent: id, text: 'from next door' })
    await ask({ kind: 'interrupt', sessionId: id })
    await waitFor(() => heard(id).length === 2, 'the other conversation’s words')
    expect(heard(id)).toEqual(['go', 'from next door'])
  })

  it('does not take a reminder it set for itself', async () => {
    const { id, tools } = await wroteToItself()
    const at = Date.now() + 1_000
    const reminder = { kind: 'reminder', to: 'this-conversation', title: 'Bread', text: 'Turn it' }
    const set = await callOn(tools, 'schedule_work', {
      ...reminder,
      at: new Date(at).toISOString(),
    })
    expect(set).toMatchObject({ outcome: 'ok' })
    const clock = host as unknown as { workReconciler: { checkScheduledWork(): void } }
    await waitFor(() => {
      if (Date.now() > at) clock.workReconciler.checkScheduledWork()
      return scratch.store.messagesWaitingIn(id).length === 2
    }, 'the reminder to wait behind the turn')
    await ask({ kind: 'interrupt', sessionId: id })
    await waitFor(() => heard(id).length === 2, 'the reminder')
    expect(heard(id)[1]).toContain('Turn it')
    expect(endings(id)).toContainEqual(['once more', 'cancelled'])
  })
})
