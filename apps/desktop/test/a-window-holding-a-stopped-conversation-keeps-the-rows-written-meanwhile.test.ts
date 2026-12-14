import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import { THE_APP_ITSELF } from '../src/main/runtime/conversation-caller'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { callOn } from './helpers/call-tool'
import { finishPermissionTurn } from './helpers/permission-card-on'
import { fixtureProviderConfig } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { FixtureRuntimeWindow } from './lib/runtime-command-bridge'
import { waitFor } from './helpers/test-timing'

/**
 * A person's window holds a conversation that asked a question. The app stops the conversation's
 * process while it waits; the packaged app's stop left no `ended` row in the ledger (the 0.2.61
 * walk: ordinal 29, then the answer at 30). When the person answers, the answer's own rows are
 * written while nothing runs the conversation. The window must still end up with a record that has
 * every row, and must not say that events are missing.
 */

/** A provider whose stop leaves no `ended` row, as the packaged build's stop did in the walk. */
class StopsWithoutAnEndedRow extends FakeRuntime {
  private quiet(handle: FakeSessionHandle): FakeSessionHandle {
    const inside = handle as unknown as {
      machine: { beginClose(): boolean }
      settleRequests(): void
      terminated: boolean
      queue: { close(): void }
    }
    Object.defineProperty(handle, 'close', {
      value: async () => {
        if (!inside.machine.beginClose()) return
        inside.settleRequests()
        inside.terminated = true
        inside.queue.close()
      },
    })
    return handle
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    return this.quiet(await super.start(options))
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    return this.quiet(await super.resume(ref, options))
  }
}

describe('a window holding a conversation the app stopped while it waited', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-stopped-rows-')
  let warn: MockInstance

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  /** A window that ran a conversation, which asked a person a question and now waits on the answer. */
  const aWindowWaitingOnAnAnswer = async () => {
    const runtime = new StopsWithoutAnEndedRow('claude')
    const host = scratch.host({
      createRuntime: () => runtime,
      readProviderConfig: fixtureProviderConfig,
    })
    const window = new FixtureRuntimeWindow('webContents:1', () => host)
    const mine = createSessionStore(window.bridge())
    const id =
      (await mine.create({
        provider: 'claude',
        approvalMode: 'ask',
        cwd: scratch.folder('brobot2-stopped-rows-cwd-'),
      })) ?? ''
    expect(id).not.toBe('')
    expect(await mine.send(id, 'go')).toBe(true)
    await finishPermissionTurn(
      (one) => scratch.store.events(one).map((row) => row.event),
      host,
      window,
      new Set<string>(),
      id,
    )
    const asked = await callOn(agentToolsFor(host, id), 'ask_question', {
      who_answers: 'a-person',
      question: 'which colour?',
    })
    expect(asked.outcome, JSON.stringify(asked)).toBe('ok')
    await waitFor(
      () =>
        scratch.store
          .routedRequestsOf(id)
          .some((one) => one.went.is === 'the-person-the-asker-named'),
      'the question to reach the person',
    )
    return { host, window, mine, id }
  }

  it("is given the answer's rows, so its record has every row and says nothing is missing", async () => {
    const { host, window, mine, id } = await aWindowWaitingOnAnAnswer()

    // The app stops it while it waits, as its idle stop does.
    await host.close(id, THE_APP_ITSELF)
    const requestId =
      scratch.store.routedRequestsOf(id).find((one) => one.went.is === 'the-person-the-asker-named')
        ?.requestId ?? ''
    const answered = await host.respondUserInput(
      id,
      requestId,
      { kind: 'answer', answers: { answer: ['blue'] } },
      window,
    )
    expect(answered.outcome).toBe('taken')
    await waitFor(
      () =>
        scratch.store
          .events(id)
          .some((row) => row.event.type === 'user_turn' && row.event.text.includes('blue')),
      'the answer to reach the conversation',
    )

    const ledger = scratch.store.events(id)
    const record = mine.get(id)
    expect(
      warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('ordinal')),
    ).toEqual([])
    expect(record?.missing.size).toBe(0)
    expect(record?.nextOrdinal).toBe(ledger.length)
  })

  it('is not left looking at a conversation it stopped by leaving', async () => {
    const { host, window, id } = await aWindowWaitingOnAnAnswer()
    await host.closeSessionsForOwner(window.ownerId)
    const looking = (host as unknown as { lookingAtItsRecord: Map<string, unknown> })
      .lookingAtItsRecord
    expect(looking.has(id)).toBe(false)
  })

  it('keeps what the next page of the same window looks at while the leaving one is still closing', async () => {
    const { host, window, mine, id } = await aWindowWaitingOnAnAnswer()
    const other =
      (await mine.create({
        provider: 'claude',
        approvalMode: 'ask',
        cwd: scratch.folder('brobot2-stopped-rows-other-'),
      })) ?? ''
    expect(other).not.toBe('')
    await host.close(other, window)
    const leaving = host.closeSessionsForOwner(window.ownerId)
    // The window's next page looks at another stopped conversation before the closing is done.
    await executeRuntimeCommand(host, window, {
      kind: 'look',
      sessionId: other,
    } as Parameters<typeof executeRuntimeCommand>[2])
    await leaving
    const looking = (host as unknown as { lookingAtItsRecord: Map<string, Map<string, unknown>> })
      .lookingAtItsRecord
    expect(looking.get(other)?.has(window.ownerId)).toBe(true)
    expect(looking.has(id)).toBe(false)
  })

  it('follows the conversation when a delivery starts it again with no window, and keeps every row', async () => {
    const { host, window, mine, id } = await aWindowWaitingOnAnAnswer()
    await host.close(id, THE_APP_ITSELF)
    // Something else starts it with no window, as a held batch for a busy agent does.
    await host.resumeSession(id, null)
    const ledger = () => scratch.store.events(id)
    await waitFor(
      () => ledger().some((row) => row.event.type === 'launched' && row.ordinal > 0),
      'the restart',
    )
    // It stops again, and the person answers while nothing runs it.
    await host.close(id, THE_APP_ITSELF)
    const requestId =
      scratch.store.routedRequestsOf(id).find((one) => one.went.is === 'the-person-the-asker-named')
        ?.requestId ?? ''
    const answered = await host.respondUserInput(
      id,
      requestId,
      { kind: 'answer', answers: { answer: ['blue'] } },
      window,
    )
    expect(answered.outcome).toBe('taken')
    await waitFor(
      () =>
        ledger().some((row) => row.event.type === 'user_turn' && row.event.text.includes('blue')),
      'the answer to reach the conversation',
    )
    await waitFor(() => mine.get(id)?.nextOrdinal === ledger().length, 'the window to catch up')
    expect(
      warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('ordinal')),
    ).toEqual([])
    expect(mine.get(id)?.missing.size).toBe(0)
  })
})
