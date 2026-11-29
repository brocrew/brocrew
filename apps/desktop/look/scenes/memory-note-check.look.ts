import type { MemoryNoteEvent } from '../../src/shared/conversation-events'
import { expect } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { paneProps, record } from '../../test/dom/harness'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { boxOf, crop, scene } from '../capture'

/** The note check's outcomes, and a row stored before the flag, one turn each, Classic theme. */
scene('memory-note-check', async (stage) => {
  applyTheme(null)
  const path = '/sample/notes/route-preferences.md'
  const text = 'Prefer public footpaths when planning a walking route.'
  const note = { path, text, bytes: new TextEncoder().encode(text).length }
  const states: [string, MemoryNoteEvent][] = [
    ['finished-notes', { type: 'memory_note', check: 'finished', notes: [note] }],
    ['unfinished-notes', { type: 'memory_note', check: 'unfinished', notes: [note] }],
    ['unfinished-nothing-captured', { type: 'memory_note', check: 'unfinished', notes: [] }],
    ['finished-empty', { type: 'memory_note', check: 'finished', notes: [] }],
    // Rows stored before the flag existed: the look must equal main's.
    ['legacy-notes', { type: 'memory_note', notes: [note] }],
    ['legacy-empty', { type: 'memory_note', notes: [] }],
  ]
  // Set to `legacy` to draw only the rows stored before the flag (for a run on older source).
  const only = import.meta.env.LOOK_ONLY as string | undefined
  for (const [index, [name, check]] of states.entries()) {
    if (only !== undefined && only !== '' && !name.startsWith(only)) continue
    const session = record(
      [
        { type: 'user_turn', text: 'Keep my walking route preferences in the notes.' },
        check,
        { type: 'assistant_message', text: 'I will use these preferences for the next route.' },
      ],
      'sample-memory-check',
    )
    let opened = 0
    const view = stage.mount(
      ConversationPane,
      paneProps({
        record: session,
        drawerOpen: false,
        onShowInstructions: () => {
          opened++
        },
      }),
      { width: 980, height: 800 },
    )
    for (let i = 0; i < 4; i++) await nextTick()
    await document.fonts.ready
    if (name === 'finished-empty' || name === 'legacy-empty') {
      expect(view.all('memory-note')).toHaveLength(0)
    } else {
      expect(view.all('memory-note')).toHaveLength(1)
      view.q('memory-note-open-store').click()
      await nextTick()
      expect(opened).toBe(1)
    }
    await crop(`0${index + 1}-${name}`, boxOf(view.q('reading-surface')))
    view.unmount()
  }
})
