import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expect } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import AttentionQueue from '../../src/renderer/src/components/AttentionQueue.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { attentionQueue, type AttentionRequest } from '../../src/renderer/src/lib/attention'
import {
  acceptEvent,
  createSessionRecord,
  type SessionRecord,
} from '../../src/renderer/src/lib/session-record'
import { drawnReady } from './drawn'
import { mount, paneProps, type Mounted } from './harness'

type PermissionRequest = Extract<TranscriptEvent, { type: 'permission_request' }>

/** ⚑ Asked forty seconds ago — so the frozen header reads as a live card does. */
const ASKED_AT = Date.now() - 40_000
const RAIL_W = 208
const PANE_W = 972
const PANE_H = 900

export const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/**
 * A conversation that asked something, ran, and is now frozen on a permission card, and the two
 * places that card is drawn: the conversation's pane and Home's queue. `meta` and `ref` say whose
 * conversation it is and `said` what the person asked it first.
 */
export function aFrozenCardWorld(
  meta: SessionRecord['meta'] & { ref: unknown },
  said: string,
): {
  frozenOn: (card: PermissionRequest, sessionId?: string) => SessionRecord
  pane: (card: PermissionRequest) => Promise<Mounted>
  homeRow: (card: PermissionRequest) => AttentionRequest
  home: (row: AttentionRequest) => Promise<Mounted>
} {
  /** ⚑ One row through the one door, at the next ordinal — as the store feeds a live record. */
  function feed(record: SessionRecord, event: TranscriptEvent): void {
    const ordinal = record.nextOrdinal
    acceptEvent(record, { sessionId: record.sessionId, ordinal, at: ASKED_AT, event })
  }

  /** ⚑ A conversation that asked something, ran, and is now frozen on the card. */
  function frozenOn(card: PermissionRequest, sessionId = 'sess_1'): SessionRecord {
    const record = createSessionRecord(sessionId)
    record.meta = { ...meta, sessionId }
    record.phase = 'open'
    for (const event of [
      { type: 'session', state: 'started', ref: meta.ref },
      { type: 'user_turn', text: said },
      { type: 'status', state: 'working' },
      card,
      { type: 'status', state: 'waiting_permission' },
    ] as TranscriptEvent[])
      feed(record, event)
    return record
  }

  /** ⚑ The pane, at the width a conversation is drawn at beside the rail — left mounted to the end. */
  async function pane(card: PermissionRequest): Promise<Mounted> {
    await page.viewport(PANE_W + RAIL_W, PANE_H)
    const m = mount(ConversationPane, paneProps({ record: frozenOn(card), cwd: '/work' }), {
      width: PANE_W,
      height: PANE_H,
    })
    await nextTick()
    await drawnReady()
    return m
  }

  /** ⚑ Home's row for the request, through the real projection over a record folded by `acceptEvent`. */
  function homeRow(card: PermissionRequest): AttentionRequest {
    const rows = attentionQueue([frozenOn(card, 'sess_home')], () => 'waiting: permission')
    expect(rows, 'the projection produced no row').toHaveLength(1)
    return rows[0]!
  }

  /** ⚑ Home's queue, as wide as the page beside the rail — left mounted to the end. */
  async function home(row: AttentionRequest): Promise<Mounted> {
    await page.viewport(PANE_W + RAIL_W, PANE_H)
    const m = mount(AttentionQueue, { requests: [row], now: ASKED_AT + 40_000 }, { width: PANE_W })
    await nextTick()
    await drawnReady()
    // In a list the wider answers wait behind one press.
    m.host.querySelector<HTMLElement>('[data-cy="permission-more-answers"]')?.click()
    await nextTick()
    return m
  }

  return { frozenOn, pane, homeRow, home }
}
