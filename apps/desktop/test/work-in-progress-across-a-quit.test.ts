import { describe, expect, it } from 'vitest'
import type { AgentToolset, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { FakeProviderSessions, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'

/**
 * What a quit leaves of work in progress: a holder's status line, set through update_work, is what
 * its giver reads after the app starts again; and a compaction asked of a busy holder whose turn a
 * quit cut waits for that holder's next start, then runs once. Fictional agents, fake providers.
 */

/** Every native compaction a fake was asked for. */
const compactionsAsked: string[] = []
class CountingRuntime extends ToolWatchingResumeRuntime {
  constructor(provider: Provider, handed: AgentToolset[], sessions: FakeProviderSessions) {
    super(provider, handed, sessions)
  }
  private count(handle: FakeSessionHandle): FakeSessionHandle {
    if (this.provider === 'codex') handle.compactsOnRequest()
    const native = handle.compact
    handle.compact = async (instructions?: string) => {
      compactionsAsked.push(instructions ?? '')
      return native(instructions)
    }
    return handle
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    return this.count(await super.start(options))
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    return this.count(await super.resume(ref, options))
  }
}

describe.each(['claude', 'codex'] as const)('what a quit leaves of work on %s', (provider) => {
  const world = aToolWatchingWorld({
    prefix: 'work-across-a-quit',
    clockStart: 9_000_000,
    runtime: CountingRuntime,
  })
  const settle = (ms = 150) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  type Row = Record<string, unknown> & { type: string }
  const rows = (id: string) => world.ledger(id) as unknown as Row[]
  const call = (
    id: string,
    name: Parameters<ReturnType<typeof world.toolsOf>['call']>[0],
    args = {},
  ) => world.toolsOf(id).call(name, args)
  const quit = async () => {
    await world.host.closeAll()
    world.host = world.buildHost(world.store)
    await settle(300)
  }
  /** The newest permission card with no decision after it. */
  const openCard = (id: string): string | null => {
    const open = new Set<string>()
    for (const row of rows(id)) {
      if (row.type === 'permission_request') open.add(row.id as string)
      if (row.type === 'user_decision') open.delete(row.requestId as string)
    }
    return [...open].at(-1) ?? null
  }
  /** Allows every card the conversations raise until none moves for a while. */
  async function allowAll(...ids: string[]) {
    let quiet = 0
    for (let step = 0; step < 300 && quiet < 12; step += 1) {
      let moved = false
      for (const id of ids) {
        const card = openCard(id)
        if (card === null) continue
        // A card left open by a life a quit ended has nothing to answer it; it is passed over.
        try {
          world.host.claimSession(id, world.window)
          await world.host.respondPermission(id, card, { outcome: 'allow' }, world.window)
          moved = true
        } catch {
          // Not answerable now.
        }
      }
      quiet = moved ? 0 : quiet + 1
      await settle(25)
    }
  }
  async function aGivenPiece() {
    await world.bringIdentityIntoBeing('worker', provider)
    const giver = await world.personOpens('pm', world.host, provider)
    const given = await call(giver, 'give_work', {
      profile: 'worker',
      to: 'new',
      provider,
      connectionId: `${provider}:sign-in`,
      model: provider === 'claude' ? 'fake-claude-a' : 'fake-codex-a',
      conversation_title: 'fictional work',
      title: 'draft the outline',
      brief: 'Draft the outline, please.',
      definition_of_done: 'An outline.',
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    return { giver, holder: given.agent as string, piece: given.piece as string }
  }

  it('the giver reads the holder’s status line before and after a quit', async () => {
    const { giver, holder, piece } = await aGivenPiece()
    const set = await call(holder, 'update_work', { piece, status: 'Outline half drafted' })
    expect(set.outcome, JSON.stringify(set)).toBe('ok')
    const lineOf = async () => {
      const listed = await call(giver, 'list_tasks')
      const gave = (listed.you_gave ?? []) as {
        piece: string
        status_line: { text: string } | null
      }[]
      return gave.find((one) => one.piece === piece)?.status_line?.text ?? null
    }
    expect(await lineOf()).toBe('Outline half drafted')
    await quit()
    expect(await lineOf()).toBe('Outline half drafted')
  })

  it('a compaction asked of a busy holder whose turn a quit cut waits for its next start, then runs once', async () => {
    const { giver, holder } = await aGivenPiece()
    for (let step = 0; step < 200 && openCard(holder) === null; step += 1) await settle(10)
    expect(openCard(holder), 'the holder is busy on its first turn').not.toBeNull()
    compactionsAsked.length = 0
    const asked = await call(giver, 'compact_agent', { agent: holder, reason: 'across a quit' })
    expect(asked.outcome, JSON.stringify(asked)).toBe('ok')

    await quit()
    await allowAll(holder, giver)
    await settle(1500)
    await allowAll(holder, giver)
    // Nothing starts the holder just to compact it: the request waits for its next start.
    expect(compactionsAsked).toEqual([])

    const sent = await call(giver, 'message_agent', { agent: holder, text: 'The next note.' })
    expect(sent.outcome, JSON.stringify(sent)).toBe('ok')
    await settle(800)
    await allowAll(holder, giver)
    await settle(800)
    await allowAll(holder, giver)
    expect(compactionsAsked).toEqual(['across a quit'])
    expect(
      rows(holder)
        .filter((row) => row.type === 'pending_compaction')
        .map((row) => (row.request === null ? 'consumed' : 'requested')),
    ).toEqual(['requested', 'consumed'])
  })
})
