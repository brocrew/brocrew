import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { answerNotice } from './agent-card-facts.fixture'
import { expandAgentCards, mount, paneProps, record, unmountAll } from './harness'

/**
 * A notice this app writes into a conversation, a plugin's message among them, folds to one line in
 * the card an answered question already uses, on the desktop and on a touch screen alike.
 */

afterEach(unmountAll)

const notice = (appNotice: string, text: string): TranscriptEvent =>
  ({ type: 'user_turn', text, attribution: 'app_authored', appNotice }) as TranscriptEvent

const EVENTS: TranscriptEvent[] = [
  { type: 'user_turn', text: 'Keep an eye on the family group.' } as TranscriptEvent,
  notice('a-plugin-message', 'From the WhatsApp plugin:\n\nNadia: running ten minutes late.'),
  notice('a-piece-it-gave-closed', 'W1.4 was closed by the conversation that gave it.'),
  answerNotice(),
]

describe('app notices fold to one line', () => {
  it.each([false, true])('in the answer’s card, closed, touch %s', async (touch) => {
    const m = mount(ConversationPane, paneProps({ record: record(EVENTS), touch }), {
      width: touch ? 390 : 1000,
    })
    const cards = m.all('outside-card')
    expect(cards).toHaveLength(3)
    expect(m.all('exchange-toggle').map((t) => t.getAttribute('aria-expanded'))).toEqual([
      'false',
      'false',
      'false',
    ])
    expect(m.all('app-notice-message')).toHaveLength(0)
    // 1617 · the fold arrow is drawn as the app's other line arrows: a stroke in the line's ink.
    const chevron = getComputedStyle(cards[0]!.querySelector('[data-cy="exchange-toggle"] svg')!)
    expect(chevron.fill).toBe('none')
    expect(chevron.stroke).not.toBe('none')
    expect(cards[0]!.querySelector('.exchange-heading')!.textContent).toBe(
      'This app · Message from a plugin',
    )
    expect(cards[0]!.querySelector('[data-cy="exchange-preview"]')!.textContent).toContain(
      'Nadia: running ten minutes late.',
    )
    expect(cards[1]!.querySelector('.exchange-heading')!.textContent).toBe(
      'This app · reporting what happened',
    )

    await expandAgentCards(m)
    // One press opens each to the same notice row, inside its card.
    const bodies = m.all('app-notice-message')
    expect(bodies).toHaveLength(3)
    bodies.forEach((body, i) => expect(cards[i]!.contains(body)).toBe(true))
    // Opened, a notice is its words alone, flat like an opened work report: the card's line
    // already names the app, so no avatar or second header inside it.
    for (const card of cards) {
      expect(card.querySelector('[data-cy="exchange-body"] .msg-avatar')).toBeNull()
      expect(card.querySelector('[data-cy="exchange-body"] .msg-meta')).toBeNull()
    }
  })
})
