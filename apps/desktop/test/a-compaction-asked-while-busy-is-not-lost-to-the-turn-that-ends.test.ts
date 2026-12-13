import { describe, expect, it } from 'vitest'
import type { AgentToolset, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { FakeProviderSessions, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { waitFor } from './lib/f093-host'

/**
 * A compaction asked of a busy conversation runs once its turn ends, also when words this app holds
 * for it, here the reminder about work its turn left open, are queued as that end is delivered.
 * Fictional agents and fake providers.
 */

/** The reason of every compaction a fake provider was asked to run. */
const asked: string[] = []

class CountingRuntime extends ToolWatchingResumeRuntime {
  private counted(handle: FakeSessionHandle): FakeSessionHandle {
    if (this.provider === 'codex') handle.compactsOnRequest()
    const native = handle.compact
    handle.compact = (instructions?: string) => {
      asked.push(instructions ?? '')
      return native(instructions)
    }
    return handle
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    return this.counted(await super.start(options))
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    return this.counted(await super.resume(ref, options))
  }
  constructor(provider: Provider, handed: AgentToolset[], sessions: FakeProviderSessions) {
    super(provider, handed, sessions)
  }
}

describe.each(['claude', 'codex'] as const)('a compaction asked of a busy %s agent', (provider) => {
  const world = aToolWatchingWorld({
    prefix: 'compaction-while-busy',
    clockStart: 9_000_000,
    runtime: CountingRuntime,
  })
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  type Row = Record<string, unknown> & { type: string }
  const rows = (id: string) => world.ledger(id) as unknown as Row[]
  const openCard = (id: string): string | null => {
    const open = new Set<string>()
    for (const row of rows(id)) {
      if (row.type === 'permission_request') open.add(row.id as string)
      if (row.type === 'user_decision') open.delete(row.requestId as string)
    }
    return [...open].at(-1) ?? null
  }
  const allow = async (id: string, card: string) => {
    const decision = { outcome: 'allow' } as const
    try {
      await world.host.respondPermission(id, card, decision, world.window)
    } catch {
      world.host.claimSession(id, world.window)
      await world.host.respondPermission(id, card, decision, world.window)
    }
  }
  const reminders = (id: string) =>
    rows(id).filter(
      (row) => row.type === 'user_turn' && String(row.text).includes('needs attention'),
    ).length

  it('runs once the turn that leaves its work open ends, and the reminder still arrives', async () => {
    asked.length = 0
    await world.bringIdentityIntoBeing('worker', provider)
    const giver = await world.personOpens('pm', world.host, provider)
    const given = await world.toolsOf(giver).call('give_work', {
      profile: 'worker',
      to: 'new',
      conversation_title: 'fictional pages',
      title: 'the fictional pages',
      brief: 'write the fictional pages',
      definition_of_done: 'The fictional pages are written.',
    })
    const worker = given.agent as string
    await waitFor(() => openCard(worker) !== null, 'the worker to be busy')

    const request = await world
      .toolsOf(giver)
      .call('compact_agent', { agent: worker, reason: 'the fictional context is full' })
    expect(request).toMatchObject({ outcome: 'ok', queued: true, afterTurn: true })
    await allow(worker, openCard(worker)!)
    await waitFor(() => reminders(worker) > 0 || asked.length > 0, 'what follows the turn')
    for (let step = 0; step < 100; step += 1) {
      const card = openCard(worker)
      if (card !== null) await allow(worker, card).catch(() => undefined)
      if (asked.length > 0 && reminders(worker) > 0) break
      await pause(20)
    }

    expect(asked).toEqual(['the fictional context is full'])
    expect(reminders(worker)).toBeGreaterThan(0)
  })
})
