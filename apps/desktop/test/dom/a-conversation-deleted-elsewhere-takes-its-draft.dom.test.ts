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

/** The window reads the list once more, and still holds the words under the conversation's slot. */
async function theListIsReadAndTheWordsAreKept(
  saves: ReturnType<typeof recordDraftSaves>['saves'],
  lastSave: () => void,
): Promise<void> {
  changed({ what: 'conversations' })
  await nextTick()
  await nextTick()
  lastSave()
  await nextTick()
  expect(saves.at(-1)?.drafts.map((draft) => draft.slot)).toContain(SLOT)
}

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

  // Control: the words are kept under the conversation's slot while it exists.
  await theListIsReadAndTheWordsAreKept(saves, lastSave)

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

it('a conversation archived from another window while not on screen keeps its unsent words', async () => {
  // The case above makes every look fail, and the fixture only clears calls: back to its own look.
  runtime.look.mockReset()
  const kept: ResumableSessionInfo = openableRow('/work/notes', 2)
  const other: ResumableSessionInfo = {
    ...openableRow('/work/other', 1),
    sessionId: 'sess_other',
    ref: { provider: 'claude', sessionId: 'thread-2', cwd: '/work/other', rotation: 0 },
  }
  let listed: ResumableSessionInfo[] = [kept, other]
  window.api.runtime.listResumable = async () => listed
  const { saves, lastSave } = recordDraftSaves()
  const view = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => view.all(`open-session-${kept.sessionId}`).length).toBe(1)
  view.q(`open-session-${kept.sessionId}`).click()
  await expect.poll(() => view.all('prompt-input').length).toBe(1)
  const box = view.q('prompt-input') as HTMLTextAreaElement
  box.value = 'Words for a conversation about to be archived'
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()

  // The person moves to another conversation; the first keeps its words while it is listed.
  view.q(`open-session-${other.sessionId}`).click()
  await expect
    .poll(() => runtime.look.mock.calls.some(([asked]) => asked.sessionId === other.sessionId), {
      timeout: 5_000,
    })
    .toBe(true)
  await expect
    .poll(() => (view.all('prompt-input')[0] as HTMLTextAreaElement | undefined)?.value ?? null, {
      timeout: 5_000,
    })
    .toBe('')
  await theListIsReadAndTheWordsAreKept(saves, lastSave)

  // Another window archives the first one: its record stays, and the lists no longer name it.
  listed = [other]
  changed({ what: 'conversations' })
  await expect.poll(() => view.all(`open-session-${kept.sessionId}`).length).toBe(0)

  lastSave()
  await nextTick()
  expect(saves.at(-1)?.drafts.map((draft) => draft.slot)).toContain(SLOT)
})
