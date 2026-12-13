import { describe, expect, it } from 'vitest'
import type { FakeRuntime } from '@brobot2/runtime/testing'
import type { SessionLives } from '../src/main/database/session-lives'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import {
  hostsOverAScratchDatabase,
  oneRuntimePerProvider,
} from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W8b: what a reopen writes on its row is there by the time the reopen answers. Every
 * expectation reads the row the moment the caller answers. The second run makes each command
 * start a turn later, as it will once the writer runs on its own worker, so a caller that does not
 * await one answers before its write. Only the turn a quit left open is a command: the rows a
 * reopen writes after its provider starts stay synchronous until the writer moves (card 327 S3).
 */
const scratch = hostsOverAScratchDatabase('fictional-reopen-rows-')

interface ReopenRow {
  readonly status: string
  readonly closed_by_the_quit_at: number | null
  readonly plan_ended_at: number | null
}

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function aTurnLater(lives: SessionLives): SessionLives {
  return {
    terminate: async (...said) => (await later(), lives.terminate(...said)),
    closedByTheQuit: async (...said) => (await later(), lives.closedByTheQuit(...said)),
    closeOpenTurn: async (...said) => (await later(), lives.closeOpenTurn(...said)),
  }
}

const rowOf = (sessionId: string): ReopenRow =>
  scratch.db
    .prepare(
      `SELECT status, closed_by_the_quit_at, plan_ended_at
         FROM provider_session WHERE id = ?`,
    )
    .get(sessionId) as ReopenRow

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  let runtimes = new Map<string, FakeRuntime>()
  /** A host after a relaunch: the same fake runtimes, so the provider still holds its thread. */
  const aHost = () => made(scratch.host({ createRuntime: oneRuntimePerProvider(() => runtimes) }))

  async function aClosedConversation(
    window: RecordingSink,
    more: { provider?: 'claude' | 'codex'; planMode?: boolean; byTheQuit?: boolean } = {},
  ): Promise<string> {
    runtimes = new Map()
    const first = scratch.host({ createRuntime: oneRuntimePerProvider(() => runtimes) })
    const provider = more.provider ?? 'claude'
    const planMode = more.planMode === undefined ? {} : { planMode: more.planMode }
    const { sessionId } = await first.createSession(
      provider === 'claude'
        ? { provider, model: 'fake-claude-a', reasoningEffort: 'high', ...planMode }
        : { provider, ...planMode },
      window,
    )
    if (more.byTheQuit) await first.closeAll()
    else await first.close(sessionId, window)
    return sessionId
  }

  it('a reopen clears its row’s ending before it answers', async () => {
    const window = new RecordingSink('webContents:1')
    const sessionId = await aClosedConversation(window)
    expect(rowOf(sessionId).status).toBe('ended')
    await aHost().reopenForAPerson(sessionId, window, null)
    expect(rowOf(sessionId).status).toBe('idle')
  })

  it('a reopen after a quit clears the quit’s mark before it answers', async () => {
    const window = new RecordingSink('webContents:1')
    const sessionId = await aClosedConversation(window, { byTheQuit: true })
    expect(rowOf(sessionId).closed_by_the_quit_at).not.toBeNull()
    await aHost().reopenForAPerson(sessionId, window, null)
    expect(rowOf(sessionId).closed_by_the_quit_at).toBeNull()
  })

  it('a turn the app left open is closed as unknown before the reopen answers', async () => {
    const window = new RecordingSink('webContents:1')
    const sessionId = await aClosedConversation(window)
    const at = 1_700_000_000_000
    scratch.store.append(
      sessionId,
      scratch.store.nextOrdinal(sessionId),
      { type: 'user_turn', text: 'fictional words the app never saw answered' },
      at,
    )
    expect(scratch.store.turns(sessionId).at(-1)?.closedAt).toBeNull()
    await aHost().reopenForAPerson(sessionId, window, null)
    expect(scratch.store.turns(sessionId).at(-1)?.endReason).toBe('unknown')
  })

  it('a plan left open at the close is ended before the reopen answers', async () => {
    const window = new RecordingSink('webContents:1')
    const sessionId = await aClosedConversation(window, { provider: 'codex', planMode: true })
    expect(rowOf(sessionId).plan_ended_at).toBeNull()
    await aHost().reopenForAPerson(sessionId, window, null)
    expect(rowOf(sessionId).plan_ended_at).not.toBeNull()
  })

  it('a reopen records the named pair before it answers for a row without evidence', async () => {
    const window = new RecordingSink('webContents:1')
    const sessionId = await aClosedConversation(window)
    scratch.store.setModel(sessionId, null)
    scratch.store.setReasoningEffort(sessionId, null)
    scratch.store.setReportedModel(sessionId, null, null)
    await aHost().reopenForAPerson(sessionId, window, null, 'reopen', {
      connectionId: 'claude:sign-in',
      model: 'fake-claude-b',
    })
    expect(scratch.store.whatItRunsOn(sessionId)).toMatchObject({
      model: 'fake-claude-b',
      reasoningEffort: null,
    })
  })
}

describe('what a reopen writes on its row is there when it answers', () => {
  theCases((host) => host)
})

describe('…when each of its writes starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as { sessionLives: SessionLives }
    at.sessionLives = aTurnLater(at.sessionLives)
    return host
  })
})
