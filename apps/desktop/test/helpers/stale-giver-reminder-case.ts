import { expect, it } from 'vitest'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { SessionStore } from '../../src/main/db/session-store'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { RuntimeHost } from './test-host'
import type { RecordingSink } from '../lib/host-fixture'
import { waitFor } from '../lib/f093-host'
import { settle } from './persisted-wait-revision-cases'

interface StaleReminderContext {
  host(): RuntimeHost
  store(): SessionStore
  create(): Promise<{ owner: string }>
  keepTurnsOpen(): void
  window: RecordingSink
  handles(): FakeSessionHandle[]
  giveToNewWorker(
    owner: string,
    task: { profile: string; title: string; brief: string; definition_of_done: string },
  ): Promise<{ structured?: unknown }>
  waiting(owner: string, piece: string): unknown
  notices(owner: string): readonly unknown[]
  now(): number
  advanceTo(at: number): void
  cycle(): Promise<void>
}

/**
 * A reminder held at a busy giver that its worker has not settled the task, when the worker has
 * since resumed and recorded progress (789): the reminder's cause has gone, so it is not delivered.
 */
export function registerStaleGiverReminderCase(context: StaleReminderContext): void {
  it('takes back a giver reminder when its holder is already working again', async () => {
    context.keepTurnsOpen()
    const store = context.store()
    const { owner: giver } = await context.create()
    await context.host().send(giver, 'Keep the fictional giver busy.', context.window)
    const given = (
      await context.giveToNewWorker(giver, {
        profile: 'fictional-bench-worker',
        title: 'Refinish the bench',
        brief: 'Refinish it.',
        definition_of_done: 'The bench is finished.',
      })
    ).structured as Record<string, unknown>
    expect(given).toMatchObject({ outcome: 'ok' })
    const holder = given.agent as string
    const piece = given.piece as string
    const finish = (index: number) => {
      const { machine } = context.handles()[index] as unknown as {
        machine: { completeTurn(state: 'completed'): void }
      }
      machine.completeTurn('completed')
    }
    await waitFor(() => store.theOpenTurn(holder) !== null, 'the original worker turn')
    context.waiting(holder, piece)
    finish(1)
    await waitFor(() => context.notices(holder).length === 1, 'the holder reminder')
    await waitFor(() => store.theOpenTurn(holder) !== null, 'the reminded holder turn')
    finish(1)
    await waitFor(() => store.theOpenTurn(holder) === null, 'the reminder turn to end')
    context.advanceTo(context.now() + 60 * 60_000)
    await context.cycle()
    await waitFor(() => context.notices(giver).length === 1, 'the reminder held at the giver')

    await context.host().send(holder, 'Carry on with the bench.', context.window)
    await waitFor(() => store.theOpenTurn(holder) !== null, 'the holder working again')
    const update = agentToolsFor(context.host(), holder).tools.find(
      (tool) => tool.name === 'update_work',
    )!
    expect(
      (await update.call({ piece, status: 'Sanding the bench now.' })).structured,
    ).toMatchObject({ outcome: 'ok' })
    expect(store.theOpenTurn(giver)).not.toBeNull()
    expect(store.theOpenTurn(holder)).not.toBeNull()

    finish(0)
    await context.cycle()
    await settle()
    expect(
      store
        .events(giver)
        .filter(
          ({ event }) =>
            event.type === 'user_turn' && event.appNotice === 'a-work-wait-needs-attention',
        ),
    ).toHaveLength(0)
  })
}
