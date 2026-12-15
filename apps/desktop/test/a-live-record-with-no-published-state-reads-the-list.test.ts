import { describe, expect, it } from 'vitest'
import { createLiveSessionRecords } from '../src/renderer/src/lib/live-session-records'
import type { ClientSessionApi } from '../src/shared/client-session-api'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { createdSession } from './lib/created-session'
import { facetsForRecord, recordFacets, standingOf } from '../src/renderer/src/lib/agent-state'
import { stateForRecord } from '../src/renderer/src/lib/record-state'
import { createSessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { CreatedSession } from '../src/shared/runtime-ipc'

/**
 * A conversation open in this window, running a turn, whose state the host has not yet published
 * to this window (`agentState: null`, as after a restart or a new handshake), reads the state the
 * host's list holds for it, which is the state the phone draws. It reads "unknown" only when the
 * list has none either.
 */

const openRecord = (agentState: AgentState | null | undefined) => {
  const record = createSessionRecord('sess_a')
  record.meta = createdSession({
    sessionId: 'sess_a',
    cwd: '/work',
    ref: { provider: 'claude', sessionId: 'th_a', cwd: '/work', rotation: 0 },
    liveness: { state: 'live', since: 1 },
  }) as CreatedSession
  record.phase = 'open'
  applyEvent(record.control, { type: 'status', state: 'working' }, 1)
  if (agentState !== undefined) record.agentState = agentState
  return record
}

describe('a live record with no state published to this window', () => {
  it('reads unknown when the list has none either', () => {
    expect(standingOf(recordFacets(openRecord(null)))).toBe('unknown')
    expect(standingOf(recordFacets(openRecord(null), undefined, undefined, undefined, null))).toBe(
      'unknown',
    )
  })

  it('reads the list’s working state while a turn runs, as the phone does', () => {
    const listed: AgentState = { is: 'active' }
    const record = openRecord(null)
    expect(standingOf(recordFacets(record, undefined, undefined, undefined, listed))).toBe(
      'working',
    )
    expect(stateForRecord(record, listed)).toEqual(listed)
  })

  it('reads the list’s needs-you state, the one the phone says', () => {
    const listed: AgentState = { is: 'needs-you' }
    expect(
      standingOf(recordFacets(openRecord(null), undefined, undefined, undefined, listed)),
    ).toBe('waiting')
  })

  it('keeps the host’s published state over the list’s', () => {
    const record = openRecord({ is: 'idle' })
    expect(stateForRecord(record, { is: 'active' })).toEqual({ is: 'idle' })
    expect(standingOf(facetsForRecord(record, {}, { is: 'active' }))).toBe('idle')
  })

  it('keeps its own reading when an older envelope gave no state at all', () => {
    const record = openRecord(undefined)
    expect(stateForRecord(record, { is: 'active' })).toBeUndefined()
  })
})

/**
 * An ordinary status change: main marks the state as asked-for and the conversation's next event
 * carries "pending" (`agentState: null`) until the state it pushes a moment later. Through the real
 * live records, the window's record goes null between the two, and must read the list's state
 * there, not "unknown".
 */
describe('an ordinary status change, through the live records', () => {
  const epoch = { run: 'run-1', n: 0 }
  const published = (seq: number) => ({ epoch, seq })
  const row = (state: AgentState) => ({ sessionId: 'sess_a', state })

  async function liveRecords() {
    const bridge = {
      currentEpoch: async () => epoch,
      listConversations: async () => ({
        resumable: [row({ is: 'active' })],
        unresumable: [],
        published: { ...published(5), covers: { population: 'listing', complete: true } },
      }),
    } as unknown as ClientSessionApi
    const records = createLiveSessionRecords(bridge)
    const record = records.slot('sess_a')
    record.meta = openRecord(undefined).meta
    record.phase = 'open'
    applyEvent(record.control, { type: 'status', state: 'working' }, 1)
    await records.read()
    return { records, record }
  }
  const pending = (seq: number) =>
    ({
      sessionId: 'sess_a',
      ordinal: 1,
      at: 1,
      event: { type: 'status', state: 'working' },
      agentState: null,
      published: published(seq),
    }) as unknown as RuntimeEventMessage

  it('goes pending on the next event, and reads the list’s state until the push', async () => {
    const { records, record } = await liveRecords()
    expect(record.agentState).toEqual({ is: 'active' })
    records.hearEvent(pending(6))
    expect(record.agentState).toBeNull()
    const listed: AgentState = { is: 'active' }
    expect(standingOf(recordFacets(record, undefined, undefined, undefined, listed))).toBe(
      'working',
    )
    records.hearMoved({
      moved: [{ conversation: 'sess_a', state: { is: 'needs-you' } }],
      kept: [],
      published: published(7),
    } as never)
    expect(record.agentState).toEqual({ is: 'needs-you' })
    expect(standingOf(recordFacets(record, undefined, undefined, undefined, listed))).toBe(
      'waiting',
    )
  })
})
