import { describe, expect, it, vi } from 'vitest'
import { type RuntimeEvent } from '@brobot2/runtime'
import {
  acceptEvent,
  createSessionRecord,
  openWindow,
  reopenAtLatest,
} from '../src/renderer/src/lib/session-record'
import { hostReceivingProviderEvents } from './lib/host-receiving-provider-events'

/**
 * # ⚑ A stream fragment the provider marks `passing` is neither kept nor sent
 *
 * Landing coverage for the CPU fixes: Claude's partial-message frames were 77% of every row and about
 * ten a second under load. The adapter marks a well-formed one `passing`; **the host takes its
 * arrival as a sign the provider is working, writes no ledger row and sends nothing to the window.**
 * ⛔ And what is NOT a fragment — a thinking delta that carries words, a frame this build does not
 * know — is still kept and sent.
 */

const aFragment = (label: string): RuntimeEvent => ({
  type: 'unknown',
  provider: 'claude',
  category: 'activity',
  label,
  raw: { type: 'stream_event' },
  passing: true,
})

describe('a passing fragment reaches the host', () => {
  const world = hostReceivingProviderEvents('brobot2-passing-')
  const { emit } = world

  const unknownRows = (id: string) =>
    world.store
      .events(id)
      .map((entry) => entry.event)
      .filter((event) => event.type === 'unknown')

  const sentUnknowns = () =>
    world.window.messages.filter(
      (message) => 'event' in message && message.event.type === 'unknown',
    )

  it('🔴 a passing fragment is not written and not sent; one that is not passing is both', async () => {
    const { sessionId } = await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    const rowsBefore = unknownRows(sessionId).length
    const sentBefore = sentUnknowns().length

    for (let i = 0; i < 5; i++) await emit(aFragment('input_json_delta'))
    expect(unknownRows(sessionId), 'a passing fragment was written').toHaveLength(rowsBefore)
    expect(sentUnknowns(), 'a passing fragment was sent').toHaveLength(sentBefore)

    // The paired positive: the same event without the mark, so the check above is not passing over
    // a path that drops every unknown.
    const kept: RuntimeEvent = { ...aFragment('thinking_delta') }
    delete (kept as { passing?: true }).passing
    await emit(kept)
    expect(unknownRows(sessionId)).toHaveLength(rowsBefore + 1)
    expect(sentUnknowns()).toHaveLength(sentBefore + 1)
  })

  it('⚑ the next event is numbered right behind what was kept: a fragment takes no ordinal', async () => {
    const { sessionId } = await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    const last = (): number => world.store.events(sessionId).at(-1)?.ordinal ?? -1
    const before = last()
    await emit(aFragment('signature_delta'))
    await emit(aFragment('content_block_stop'))
    expect(last()).toBe(before)
    await emit({ type: 'error', message: 'a row that stays', fatal: false })
    expect(last()).toBe(before + 1)
  })

  it('keeps the live idle state when jumping to latest after a history write fails', async () => {
    const { sessionId } = await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    await emit({ type: 'status', state: 'working' })
    const record = createSessionRecord(sessionId)
    const initial = world.host.latestHistory(sessionId)
    openWindow(record, initial)
    for (const entry of initial.entries) acceptEvent(record, { sessionId, ...entry })
    expect(record.control.status).toBe('working')
    record.window.atTail = false

    const sentBefore = world.window.messages.length
    const append = world.store.append.bind(world.store)
    const write = vi.spyOn(world.store, 'append').mockImplementation((id, ordinal, event, at) => {
      if (event.type === 'status' && event.state === 'idle') {
        throw Object.assign(new Error('fixture history write failed'), { code: 'SQLITE_FULL' })
      }
      return append(id, ordinal, event, at)
    })
    try {
      await emit({ type: 'turn', state: 'interrupted' })
      await emit({ type: 'status', state: 'idle' })
    } finally {
      write.mockRestore()
    }
    for (const message of world.window.messages.slice(sentBefore)) {
      if (message.sessionId === sessionId && 'event' in message) acceptEvent(record, message)
    }
    expect(record.control.status).toBe('idle')

    const latest = world.host.latestHistory(sessionId)
    const lastStatus = latest.entries.filter(({ event }) => event.type === 'status').at(-1)
    expect(lastStatus?.event).toMatchObject({ type: 'status', state: 'working' })
    reopenAtLatest(record, latest)
    expect(record.control.status).toBe('idle')

    const sentAfterJump = world.window.messages.length
    await emit({ type: 'status', state: 'working' })
    for (const message of world.window.messages.slice(sentAfterJump)) {
      if (message.sessionId === sessionId && 'event' in message) acceptEvent(record, message)
    }
    expect(record.control.status).toBe('working')
    expect(record.missing.size).toBe(0)
  })
})
