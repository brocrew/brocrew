import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'

import { mount, paneProps, record, unmountAll } from './harness'

/**
 * 🎨 **W7.128 · the three memory rows are one row** (card 434, Majid's approved mockup): a kept
 * note, a citation and the loaded index draw with one component, in the column a message uses,
 * and only kept and loaded offer the Memory store.
 */

afterEach(unmountAll)

const path = '/sample/memory/route-preferences.md'
const text = 'Prefer public footpaths when planning a walking route.'
const question: TranscriptEvent = { type: 'user_turn', text: 'Plan a short route for Saturday.' }
const answer: TranscriptEvent = {
  type: 'assistant_message',
  text: 'I’ll use the public footpaths.',
}
const KINDS: { hook: string; heading: string; event: TranscriptEvent; store: boolean }[] = [
  {
    hook: 'memory-note',
    heading: 'Kept memory',
    event: { type: 'memory_note', notes: [{ path, text }] },
    store: true,
  },
  {
    hook: 'memory-recall',
    heading: 'Cited memory',
    event: {
      type: 'memory_recall',
      entries: [{ path: 'route-preferences.md', lineStart: 3, lineEnd: 5, note: text }],
      source: 'memoryCitation',
    },
    store: false,
  },
  {
    hook: 'memory-loaded',
    heading: 'Loaded memory index',
    event: { type: 'memory_loaded', index: '/sample/memory/MEMORY.md', beside: 2 },
    store: true,
  },
]

async function drawn(event: TranscriptEvent, opened: string[] = []) {
  const view = mount(
    ConversationPane,
    paneProps({
      record: record([question, answer, event]),
      onShowInstructions: () => opened.push('showInstructions'),
    }),
    { width: 980, height: 800 },
  )
  for (let tick = 0; tick < 4; tick++) await nextTick()
  return view
}

describe('W7.128 · one look for every memory row', () => {
  for (const kind of KINDS) {
    it(`${kind.heading}: drawn once, with its heading, in the message column`, async () => {
      const view = await drawn(kind.event)
      expect(view.all(kind.hook)).toHaveLength(1)
      const row = view.q(kind.hook)
      expect(row.classList.contains('memory-row')).toBe(true)
      expect(view.q(`${kind.hook}-heading`).textContent?.trim()).toBe(kind.heading)

      const edges = row.getBoundingClientRect()
      const message = view.q('user-message').closest('article')!.getBoundingClientRect()
      expect(edges.width).toBeGreaterThan(0)
      expect(edges.left).toBeCloseTo(message.left, 0)
      expect(edges.right).toBeCloseTo(message.right, 0)
    })

    it(`${kind.heading}: ${kind.store ? 'opens' : 'offers no'} Memory store`, async () => {
      const opened: string[] = []
      const view = await drawn(kind.event, opened)
      const control = view.all(`${kind.hook}-open-store`)
      if (!kind.store) {
        expect(view.q(kind.hook).querySelectorAll('button')).toHaveLength(0)
        return
      }
      expect(control).toHaveLength(1)
      expect(control[0]!.textContent?.trim()).toBe('Memory store')
      control[0]!.click()
      await nextTick()
      expect(opened).toEqual(['showInstructions'])
    })
  }

  it('the three kinds share the same frame', async () => {
    const frames = []
    for (const kind of KINDS) {
      const style = getComputedStyle((await drawn(kind.event)).q(kind.hook))
      frames.push([
        style.borderTopColor,
        style.backgroundColor,
        style.borderRadius,
        style.paddingLeft,
      ])
      unmountAll()
    }
    expect(frames[1]).toEqual(frames[0])
    expect(frames[2]).toEqual(frames[0])
  })

  it('keeps every fact the record supplies: path, text, range and count', async () => {
    const kept = (await drawn(KINDS[0]!.event)).q('memory-note').textContent ?? ''
    expect(kept).toContain('route-preferences.md')
    expect(kept).toContain(path)
    expect(kept).toContain(text)
    unmountAll()
    const cited = (await drawn(KINDS[1]!.event)).q('memory-recall').textContent ?? ''
    expect(cited).toContain('lines 3–5')
    expect(cited).toContain(`“${text}”`)
    unmountAll()
    const loaded = (await drawn(KINDS[2]!.event)).q('memory-loaded').textContent ?? ''
    expect(loaded).toContain('/sample/memory/MEMORY.md')
    expect(loaded).toContain('2 other notes at launch')
  })
})
