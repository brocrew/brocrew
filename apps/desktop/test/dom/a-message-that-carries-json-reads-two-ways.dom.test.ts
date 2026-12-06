import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expandAgentCards } from './harness'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { AgentIdentity } from '../../src/shared/runtime-ipc'
import { NOTE, PAYLOAD, PROSE, arrived, sent } from './a-message-between-agents.fixture'
import { mount, paneProps, record, unmountAll, visible, type Mounted } from './harness'

/**
 * # ⚑ A message whose words carry JSON reads two ways — Readable and Raw
 *
 * A message containing prose followed by JSON offers raw and formatted views instead of one
 * undifferentiated wall of text.
 *
 * ⚑ Measured where a person sees it, on BOTH ends of the message: the sender's card and the card
 * the words become in the recipient's conversation. Readable draws the payload indented in its own
 * block; Raw is the words exactly as sent (`001`'s rule for a message's `textContent`), and the
 * toggle sits in the meta row, outside them. ⛔ The control: words with no JSON offer no toggle.
 */

afterEach(() => unmountAll())

const IDS = [
  { id: 'aid:ada', slug: 'ada', displayName: 'Ada' },
  { id: 'aid:brobot', slug: 'brobot', displayName: 'BroBot' },
] as unknown as AgentIdentity[]

const pane = (events: TranscriptEvent[]) =>
  expandAgentCards(
    mount(ConversationPane, paneProps({ record: record(events), identities: IDS, held: [] }), {
      width: 1200,
      height: 808,
    }),
  )

async function press(m: Mounted, cy: string): Promise<void> {
  ;(m.q(cy) as HTMLButtonElement).click()
  await nextTick()
}

/** ⚑ One end of the message, asked the same questions — `outgoing` or `relayed`. */
async function readsTwoWays(m: Mounted, end: 'outgoing' | 'relayed'): Promise<void> {
  const views = m.q('words-views')
  expect(visible(views)).toBe(true)
  // ⚑ Readable first: the prose as written, the payload indented in its own block.
  const readable = m.q(`${end}-readable`)
  expect(visible(readable)).toBe(true)
  const block = m.q('words-json')
  expect(visible(block)).toBe(true)
  expect(block.textContent).toBe(JSON.stringify(PAYLOAD, null, 2))
  expect(readable.textContent).toContain(PROSE)
  expect(m.all(`${end}-message`)).toHaveLength(0)
  // ⛔ The toggle is in the meta row, above the words — never inside them.
  expect(readable.contains(views)).toBe(false)
  expect(views.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    readable.getBoundingClientRect().top + 1,
  )
  // ⚑ Raw: the words exactly as sent, and no block.
  await press(m, 'words-view-raw')
  expect(m.q(`${end}-message`).textContent?.trim()).toBe(NOTE)
  expect(m.all('words-json')).toHaveLength(0)
  // ⚑ …and back.
  await press(m, 'words-view-readable')
  expect(visible(m.q('words-json'))).toBe(true)
}

describe('a message whose words carry JSON reads two ways', () => {
  it('🔴 on the sender’s card — Readable draws the payload as a block, Raw is the words as sent', async () => {
    await readsTwoWays(await pane(sent(NOTE)), 'outgoing')
  })

  it('🔴 on the recipient’s card — the same two views, one end over', async () => {
    await readsTwoWays(await pane(arrived(NOTE)), 'relayed')
  })

  it('⛔ THE CONTROL — words with no JSON offer no toggle and draw as they always did', async () => {
    const words = 'Done — sent it as a note, word for word.'
    const out = await pane(sent(words))
    expect(out.all('words-views')).toHaveLength(0)
    expect(out.q('outgoing-message').textContent?.trim()).toBe(words)
    unmountAll()
    const inn = await pane(arrived(words))
    expect(inn.all('words-views')).toHaveLength(0)
    expect(inn.q('relayed-message').textContent?.trim()).toBe(words)
  })
})
