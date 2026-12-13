import { join } from 'node:path'
import { expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { UnrecordedLaunch } from '../src/main/database/session-models'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { callOn } from './helpers/call-tool'
import { doorOver, type TestHostDeps } from './helpers/test-host'
import { aFakeLinkWorker, LINK_WORKER_FAILURES } from './helpers/a-fake-link-worker'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { RecordingSink, waitFor } from './lib/host-fixture'

const scratch = hostsOverAScratchDatabase('brobot2-give-link-', { synthetic: true })
const window = new RecordingSink('webContents:1')
const TOOLS = ['give_work', 'message_agent'] as const

/** An agent with a stopped conversation that has no model yet, and what asks it to work. */
/** A host that lists one sign-in, so a refusal has a connection to offer. */
function aHost(overrides: Parameters<typeof scratch.host>[0] = {}) {
  const door = doorOver({
    store: scratch.store,
    createRuntime: (provider) => new FakeRuntime(provider),
    prepareProviderHome: (provider) => join(scratch.dir, 'homes', provider),
  } as TestHostDeps)
  return scratch.host({
    door: {
      ...door,
      connections: {
        ...door.connections,
        list: () => [
          {
            id: 'claude:sign-in',
            provider: 'claude',
            kind: 'sign-in',
            name: 'Fictional sign-in',
            status: { state: 'usable', expiresAt: null },
          },
        ],
      },
    },
    ...overrides,
  })
}

async function aLegacyConversation(tool: (typeof TOOLS)[number], host = aHost()) {
  const open = async (profileId: string) =>
    (
      await host.createSession(
        { provider: 'claude', profileId, cwd: scratch.dir, approvalMode: 'auto' },
        window,
      )
    ).sessionId
  const lead = await open('lead')
  const target = await open('pm')
  const address = host.addressOf(target)
  await host.close(target, window)
  scratch.store.setModel(target, null)
  scratch.store.setReportedModel(target, null, null)
  const message =
    tool === 'give_work'
      ? {
          profile: 'pm',
          title: 'Review the fictional note',
          brief: 'Review the fictional note, in a sentence',
          definition_of_done: 'The note is reviewed.',
          to: address,
        }
      : { agent: address, text: 'Review the fictional note.' }
  return { lead, target, message, tools: agentToolsFor(host, lead) }
}

const modelOf = (conversation: string) => scratch.store.whatItRunsOn(conversation)?.model

it.each(TOOLS)(
  '%s waits for the startup link to name a conversation with no model, then delivers the work on that model',
  async (tool) => {
    let reads!: (launches: UnrecordedLaunch[]) => void
    const reader = {
      read: () => new Promise<UnrecordedLaunch[]>((resolve) => (reads = resolve)),
      close: () => {},
    }
    const host = aHost({ modelLinkReader: reader })
    const { lead, target, message, tools } = await aLegacyConversation(tool, host)
    const linking = host.linkOlderConversations()

    let answered = false
    const sent = callOn(tools, tool, message).then((answer) => {
      answered = true
      return answer
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(answered).toBe(false)
    expect(modelOf(target)).toBeNull()

    reads([{ id: target, provider: 'claude', model: 'fake-claude-b', settings: null }])
    await linking

    expect(await sent).toMatchObject({ outcome: 'ok' })
    expect(modelOf(target)).toBe('fake-claude-b')
    // The work itself reached the conversation, on the model the link recorded.
    await waitFor(
      () => scratch.store.events(target).some((row) => row.event.type === 'user_turn'),
      'the work to reach the conversation after the link',
    )
    const turn = scratch.store.events(target).find((row) => row.event.type === 'user_turn')?.event
    if (turn?.type !== 'user_turn') throw new Error('the provider did not receive the work')
    expect(turn.sent ?? turn.text).toContain('Review the fictional note')
    if (tool === 'give_work') {
      expect(scratch.store.piecesOwnedBy(target)).toContainEqual(
        expect.objectContaining({ title: 'Review the fictional note', giver: lead }),
      )
    }
  },
  10_000,
)

it.each(TOOLS.flatMap((tool) => LINK_WORKER_FAILURES.map((how) => [tool, how] as const)))(
  '%s asks for a pair, listing choices, when the link worker %s',
  async (tool, how) => {
    const fake = aFakeLinkWorker(how)
    const host = aHost({
      modelLinkReader: modelLinkReaderIn(() => fake.worker),
      modelLinkDeadlineMs: 150,
    })
    const { target, message, tools } = await aLegacyConversation(tool, host)
    const failed = expect(host.linkOlderConversations()).rejects.toThrow()
    const before = scratch.store.events(target)

    const refused = await callOn(tools, tool, message)

    expect(refused).toMatchObject({ outcome: 'refused', rail: 'name-the-connection-and-model' })
    expect(refused.reason).toContain('Connections:')
    await failed
    if (how === 'never answers') expect(fake.terminate).toHaveBeenCalled()
    expect(scratch.store.events(target)).toEqual(before)
    expect(modelOf(target)).toBeNull()
    expect(scratch.db.pragma('user_version', { simple: true })).toBe(0)

    expect(
      await callOn(tools, tool, {
        ...message,
        connectionId: 'claude:sign-in',
        model: 'fake-claude-b',
      }),
    ).toMatchObject({ outcome: 'ok' })
    expect(modelOf(target)).toBe('fake-claude-b')
  },
  10_000,
)
