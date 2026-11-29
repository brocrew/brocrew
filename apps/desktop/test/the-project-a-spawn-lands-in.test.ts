import { beforeEach, describe, expect, it } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type CallerIdentity } from '../src/main/runtime/runtime-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'

/**
 * 🔴 **459 · the project a spawn lands in** — ⚑ **D-016 · there is no project to land in now.**
 *
 * ⛔ `459` gave `spawn_agent` a `project` argument after a PM BroBot had just staffed landed in
 * `default` and could not see the project it was told it manages. It keyed the live-session rail
 * on parent + identity + PROJECT, let a parent place a child in a project it created or stood in,
 * and refused every other placement `not-your-project`. ⛔ **D-016 deleted projects**, and with
 * them the argument, the placement, `not-your-project`, the project's folder as a spawn's default
 * and the same-tick narrowing across two projects — so every case about those went.
 *
 * ⚑ **What stays is the half of the rail's key that was never about a project**: the live-session
 * rail is keyed on the PARENT (`428`), so two parents asking for one identity is demand and both are
 * admitted. ⚑ D-016: the rail became the give's LOOKUP — one conversation per helper per giver — so
 * the same parent giving twice reaches the conversation it has, and that half is pinned in
 * `a-starting-child-is-already-in-its-project.test.ts` §4.
 *
 * ⛔ **Real host, real SQLite ledger, real migrations.** The only double is the provider.
 */
describe('459 · the project a spawn lands in', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-place-', { now: () => tick() })
  let work: string
  let host: RuntimeHost
  let store: SessionStore
  let window: RecordingSink
  let clock: number
  const tick = (): number => clock++

  beforeEach(() => {
    ;({ store } = scratch)
    work = scratch.folder('brobot2-place-work-')
    clock = 3_000_000
    host = scratch.host({
      ...syntheticHomesUnder(() => scratch.dir),
      now: tick,
    })
    window = new RecordingSink('webContents:1')
  })

  const personOpens = async (profileId: string): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, cwd: work, approvalMode: 'ask' },
      window,
    )
    return sessionId
  }

  /** An identity exists only once a conversation has run as it — criterion 12. */
  const bringIdentityIntoBeing = async (profileId: string): Promise<void> => {
    const id = await personOpens(profileId)
    await host.close(id, window)
  }

  const speakingAs = (sessionId: string): CallerIdentity => ({ ownerId: agentCallerId(sessionId) })

  describe('⚑ §1 · the rail is keyed on the parent', () => {
    /**
     * ⛔ **The blocker is the PARENT's own**, which is `428`'s half of the key. ⚠️ Without this a
     * rail that had lost the parent clause — one live conversation of an identity in the whole app —
     * would refuse the second parent below. (D-016: both parents stood in project `alpha`; the
     * project half of the key went with projects, and this half is the whole key now.)
     */
    it('⚑ a second parent still gets its own conversation of that identity', async () => {
      await bringIdentityIntoBeing('pm')
      const one = await personOpens('lead-a')
      const two = await personOpens('lead-b')

      const mine = await host.giveWork(
        {
          to: 'new',
          conversation_title: 'mine',
          definition_of_done: 'The requested result and its checks are recorded.',
          profile: 'pm',
          title: 'mine',
          brief: 'mine',
        },
        speakingAs(one),
      )
      const yours = await host.giveWork(
        {
          to: 'new',
          conversation_title: 'yours',
          definition_of_done: 'The requested result and its checks are recorded.',
          profile: 'pm',
          title: 'yours',
          brief: 'yours',
        },
        speakingAs(two),
      )
      // ⚑ Same identity, two parents — demand, and each give starts its own conversation.
      expect(mine.ok).toBe(true)
      expect(yours.ok).toBe(true)
      if (!mine.ok || !yours.ok) return
      // ⚑ **D-042 moved where a start is said** — `started` (null for a conversation that existed)
      // became `runsOn.how`.
      expect(mine.runsOn.how).toBe('started')
      expect(yours.runsOn.how).toBe('started')
      expect(mine.owner).not.toBe(yours.owner)
      expect(store.identityOf(mine.owner)?.profileSlug).toBe('pm')
      expect(store.identityOf(yours.owner)?.profileSlug).toBe('pm')
    })
  })
})
