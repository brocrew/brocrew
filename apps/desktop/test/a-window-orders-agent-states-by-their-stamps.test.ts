import { describe, expect, it, vi } from 'vitest'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { ClientSessionApi } from '../src/shared/client-session-api'
import { epochDecision, type PublicationEpoch } from '../src/shared/data-version'
import type { RuntimeEventMessage, RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import { createLiveSessionRecords } from '../src/renderer/src/lib/live-session-records'

/**
 * The ordering a window keeps for the states main publishes, measured on the code that runs: the
 * window's live session records. Each case here replaces a case of the stand-in model this file's
 * predecessor held, for the guarantees production has:
 *
 *  - a state heard before the handshake names the publisher is held, not drawn;
 *  - another run is never adopted by arrival, and a lower `n` is late;
 *  - within one epoch a newer stamp wins, whichever of a push or a listing answer carries it, and
 *    an older one changes nothing;
 *  - a newer epoch makes the window read again before it draws anything of the new epoch;
 *  - a listing that could not be answered changes nothing;
 *  - the listing owns membership: a push for a conversation it does not hold creates no row;
 *  - a disposed window draws nothing more.
 *
 * What the model also held and production does not have (a per-row watermark, a stale flag, a
 * stash of unlisted pushes, an error stamp, and a workspace epoch nothing produces) is gone with it.
 */

const needsYou: AgentState = { is: 'needs-you' }
const active: AgentState = { is: 'active' }

const epoch = (n: number, run = 'A'): PublicationEpoch => ({ run, n })
const stamp = (seq: number, n = 0, run = 'A') => ({ epoch: epoch(n, run), seq })
type Stamped = NonNullable<RuntimeStatesMessage['published']>

function listingAnswer(published: Stamped, rows: Record<string, AgentState>) {
  return {
    resumable: Object.entries(rows).map(([sessionId, state]) => ({ sessionId, state })),
    unresumable: [],
    published,
  }
}

function aWindow(
  over: { epochs?: PublicationEpoch[]; answers?: ReturnType<typeof listingAnswer>[] } = {},
) {
  const epochs = [...(over.epochs ?? [epoch(0)])]
  const answers = [...(over.answers ?? [listingAnswer(stamp(1), {})])]
  const bridge = {
    currentEpoch: vi.fn(async () => (epochs.length > 1 ? epochs.shift()! : epochs[0]!)),
    listConversations: vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]!)),
  }
  const records = createLiveSessionRecords(bridge as unknown as ClientSessionApi)
  const heard = (sessionId: string, state: AgentState, published: Stamped) =>
    records.hearEvent({
      sessionId,
      ordinal: 0,
      agentState: state,
      published,
    } as RuntimeEventMessage)
  return { records, bridge, heard }
}

const settled = async () => {
  for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setImmediate(resolve))
}

describe('a window orders the agent states main publishes by their stamps', () => {
  it('a state heard before the handshake is held, and drawn once the publisher is known', async () => {
    const { records, heard } = aWindow()
    records.slot('a')
    heard('a', active, stamp(5))
    expect(records.sessions.get('a')?.agentState).toBeNull()
    await records.read()
    heard('a', active, stamp(6))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
  })

  it('another run never resets what a window holds, and a lower n is late', async () => {
    const { records, heard } = aWindow({ epochs: [epoch(1, 'B')] })
    records.slot('a')
    await records.read()
    heard('a', active, stamp(10, 1, 'B'))
    heard('a', needsYou, stamp(99, 5, 'A'))
    heard('a', needsYou, stamp(99, 0, 'B'))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
    // The pure rule the window asks, for the same cases.
    const b = epoch(1, 'B')
    expect(epochDecision(null, b)).toBe('hold')
    expect(epochDecision(b, epoch(5, 'A'))).toBe('drop')
    expect(epochDecision(b, epoch(0, 'B'))).toBe('drop')
    expect(epochDecision(b, epoch(1, 'B'))).toBe('accept')
    expect(epochDecision(b, { run: 'B', n: 2, reason: 'resync' })).toBe('advance')
  })

  it('a newer push survives an older listing answer, and an older push loses to a newer one', async () => {
    const { records, bridge, heard } = aWindow({
      answers: [listingAnswer(stamp(10), { a: needsYou })],
    })
    records.slot('a')
    await records.read()
    expect(records.sessions.get('a')?.agentState).toEqual(needsYou)
    heard('a', active, stamp(12))
    // An answer composed before that push, read again late: it must not undo the push.
    bridge.listConversations.mockResolvedValueOnce(listingAnswer(stamp(11), { a: needsYou }))
    records.seed(records.sessions.get('a')!)
    await settled()
    expect(records.sessions.get('a')?.agentState).toEqual(active)
    // A push older than the held stamp changes nothing either.
    heard('a', needsYou, stamp(11))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
    // A newer answer is drawn.
    bridge.listConversations.mockResolvedValueOnce(listingAnswer(stamp(13), { a: needsYou }))
    records.seed(records.sessions.get('a')!)
    await settled()
    expect(records.sessions.get('a')?.agentState).toEqual(needsYou)
  })

  it('a stamp equal to the held one changes nothing', async () => {
    const { records, heard } = aWindow()
    records.slot('a')
    await records.read()
    heard('a', active, stamp(7))
    heard('a', needsYou, stamp(7))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
  })

  it('a newer epoch makes the window read again before it draws anything of the new epoch', async () => {
    const { records, bridge, heard } = aWindow({
      epochs: [epoch(0), epoch(1)],
      answers: [
        listingAnswer(stamp(10), { a: needsYou }),
        listingAnswer(stamp(20, 1), { a: needsYou }),
      ],
    })
    records.slot('a')
    await records.read()
    heard('a', active, stamp(12))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
    // The resync: a push of the next epoch is not drawn; it sends the window to read again.
    heard('a', active, stamp(15, 1))
    expect(records.sessions.get('a')?.agentState).toBeNull()
    await settled()
    expect(bridge.currentEpoch).toHaveBeenCalledTimes(2)
    expect(bridge.listConversations).toHaveBeenCalledTimes(2)
    expect(records.sessions.get('a')?.agentState).toEqual(needsYou)
    // The new epoch is now the publisher: a push of the old one is late.
    heard('a', active, stamp(30, 0))
    expect(records.sessions.get('a')?.agentState).toEqual(needsYou)
    heard('a', active, stamp(21, 1))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
  })

  it('a listing that could not be answered changes nothing', async () => {
    const { records, bridge, heard } = aWindow({
      answers: [listingAnswer(stamp(10), { a: needsYou })],
    })
    records.slot('a')
    await records.read()
    heard('a', active, stamp(11))
    bridge.listConversations.mockResolvedValueOnce({
      refused: 'could not read',
      published: stamp(50),
    } as never)
    records.seed(records.sessions.get('a')!)
    await settled()
    expect(records.sessions.get('a')?.agentState).toEqual(active)
  })

  it('the listing owns membership: a states push for a conversation it does not hold makes no row', async () => {
    const { records } = aWindow()
    await records.read()
    records.hearMoved({
      moved: [{ conversation: 'ghost', state: active }],
      kept: [],
      published: stamp(5),
    })
    expect(records.sessions.has('ghost')).toBe(false)
    records.slot('listed')
    records.hearMoved({
      moved: [{ conversation: 'listed', state: active }],
      kept: [],
      published: stamp(6),
    })
    expect(records.sessions.get('listed')?.agentState).toEqual(active)
  })

  it('a disposed window draws nothing more', async () => {
    const { records, heard } = aWindow()
    records.slot('a')
    await records.read()
    heard('a', active, stamp(5))
    records.dispose()
    heard('a', needsYou, stamp(6))
    expect(records.sessions.get('a')?.agentState).toEqual(active)
  })
})
