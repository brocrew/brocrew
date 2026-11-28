import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const SLOT = 'session:sess_openable'

it('a conversation deleted from another window takes its unsent words with it', async () => {
  const row: ResumableSessionInfo = openableRow('/work/notes', 1)
  let listed: ResumableSessionInfo[] = [row]
  window.api.runtime.listResumable = async () => listed
  const { saves, lastSave } = recordDraftSaves()
  const view = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => view.all(`open-session-${row.sessionId}`).length).toBe(1)
  view.q(`open-session-${row.sessionId}`).click()
  await expect.poll(() => view.all('prompt-input').length).toBe(1)
  const box = view.q('prompt-input') as HTMLTextAreaElement
  box.value = 'Words for a conversation about to be deleted'
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()

  // The window has read the list once since the conversation opened.
  changed({ what: 'conversations' })
  await nextTick()
  await nextTick()

  // Control: the words are kept under the conversation's slot while it exists.
  lastSave()
  await nextTick()
  expect(saves.at(-1)?.drafts.map((draft) => draft.slot)).toContain(SLOT)

  // Another window deletes it: its record is gone and the lists no longer name it.
  runtime.look.mockRejectedValue(new Error('There is no conversation with that id.'))
  runtime.resolveLink.mockResolvedValue({
    state: 'deleted',
    kind: 'conversation',
    title: null,
    status: null,
    opens: null,
  })
  listed = []
  changed({ what: 'conversations' })
  await expect.poll(() => view.all('conversation-pane').length).toBe(0)

  lastSave()
  await nextTick()
  expect(saves.at(-1)?.drafts.map((draft) => draft.slot)).not.toContain(SLOT)
})
