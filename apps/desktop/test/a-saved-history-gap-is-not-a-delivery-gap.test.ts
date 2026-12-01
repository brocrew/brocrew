import { expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { eventTrimWriter, trimOldEvents } from '../src/main/db/event-retention'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { NOT_REACHED_THIS_WINDOW } from '../src/renderer/src/lib/session-record'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { fakeBridge, hello, reply } from './lib/session-store-double'

const fixture = hostsOverAScratchDatabase('fictional-sparse-history-')

it.each(['recorded', 'attached', 'resumed'] as const)(
  'replays retained history without reporting missing deliveries (%s)',
  async (handover) => {
    const sessionId = 'sess_fictional_history'
    const now = Date.UTC(2026, 10, 30)
    fixture.store.create({
      id: sessionId,
      provider: 'codex',
      cwd: fixture.dir,
      approvalMode: 'ask',
      profileId: 'fictional-worker',
    })
    const chatter = (label: string): TranscriptEvent => ({
      type: 'unknown',
      provider: 'codex',
      category: 'lifecycle',
      label,
      raw: { params: {} },
    })
    const events: TranscriptEvent[] = [
      hello('Inspect the fictional orchard.'),
      chatter('skills/changed'),
      reply('The fictional pear is ripe.'),
      chatter('remoteControl/status/changed'),
      { type: 'turn', state: 'completed' },
      hello('Inspect the second fictional pear.'),
      reply('The second fictional pear is ripe.'),
      { type: 'turn', state: 'completed' },
    ]
    events.forEach((event, ordinal) => fixture.store.append(sessionId, ordinal, event, now - 1000))
    const trimmed = await trimOldEvents(
      fixture.db.name,
      () => false,
      async (batch) => eventTrimWriter(fixture.db)(batch),
      now,
    )
    expect(trimmed.removed).toBe(2)
    const page = fixture.store.turnWindow(sessionId, { turns: 2, maxEvents: 20 })
    expect(page.entries.map((row) => row.ordinal)).toEqual([0, 2, 4, 5, 6, 7])

    const bridge = fakeBridge()
    bridge.__history.set(sessionId, page.entries)
    if (handover === 'attached') bridge.__held.add(sessionId)
    const store = createSessionStore(bridge)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      if (handover === 'resumed') await store.resume(sessionId)
      else await store.look(sessionId)
      const record = store.get(sessionId)!
      const hasMissingNotice = () =>
        record.control.items.some(
          (row) => row.kind === 'notice' && row.text.includes(NOT_REACHED_THIS_WINDOW),
        )
      const hasDeliveryWarning = () =>
        warning.mock.calls.some(([message]) => String(message).startsWith(`session ${sessionId}:`))
      expect(record.window.entries.map((row) => row.ordinal)).toEqual([0, 2, 4, 5, 6, 7])
      expect(record.missing.size).toBe(0)
      expect(record.missingBeyondTheList).toBe(0)
      expect(hasMissingNotice()).toBe(false)
      expect(hasDeliveryWarning()).toBe(false)
      expect(record.nextOrdinal).toBe(8)

      if (handover !== 'recorded') {
        bridge.__emit(sessionId, 8, reply('A live fictional update.'))
        expect(record.nextOrdinal).toBe(9)
        bridge.__emit(sessionId, 11, reply('A later fictional update.'))
        expect([...record.missing]).toEqual([9, 10])
        expect(hasMissingNotice()).toBe(true)
        expect(hasDeliveryWarning()).toBe(true)
        bridge.__emit(sessionId, 9, reply('The first late fictional update.'))
        bridge.__emit(sessionId, 10, reply('The second late fictional update.'))
        expect(record.missing.size).toBe(0)
        expect(record.nextOrdinal).toBe(12)
      }
    } finally {
      warning.mockRestore()
      store.dispose()
    }
  },
)
