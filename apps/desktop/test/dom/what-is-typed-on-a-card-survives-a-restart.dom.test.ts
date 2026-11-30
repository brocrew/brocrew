import { afterEach, beforeEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, provide } from 'vue'
import { SAVED_DRAFTS } from '../../src/renderer/src/lib/kept-drafts'
import type { SavedDraft } from '../../src/shared/saved-drafts'
import type { PersonsQuestion } from '../../src/shared/question-contracts'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
  walk,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

// What a person has typed on a question or to-do card is still on it after the app restarts. The
// restart is a new screen given the drafts the last one saved. Fictional requests.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const asked = (requestId: string, over: Parameters<typeof routedProviderQuestion>[3]) =>
  routedProviderQuestion(
    askedOfAPerson({ requestId, askedBy: 'sess_source' }),
    () => 'Ada',
    undefined,
    { raisedBy: 'this-app', ...over },
  )
const question = (secret = false) =>
  asked('req_question', {
    asked: {
      prompt: 'Which fictional colour?',
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt: 'Which fictional colour?', options: [], secret }],
    },
  })
const todo = asked('req_todo', { action: { text: 'Check the fictional report.', files: [] } })

/** The app as it starts over the drafts saved before, with these requests open. */
async function launch(
  onDisk: SavedDraft[],
  rows: PersonsQuestion[],
  read: Partial<ReturnType<typeof walk>> = {},
) {
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), ...read, rows })
  const saved = recordDraftSaves({ drafts: onDisk })
  const handed = { drafts: onDisk }
  const App = defineComponent({
    setup() {
      provide(SAVED_DRAFTS, { take: () => handed })
      return () => h(RuntimeScreen)
    },
  })
  const view = mount(App, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('rail-waiting').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('waiting-pill-todo').length).toBe(1)
  const box = (cy: string) => view.all(cy)[0] as HTMLTextAreaElement | undefined
  const type = (cy: string, text: string) => {
    box(cy)!.value = text
    box(cy)!.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const showTodos = async () => {
    view.q('waiting-pill-todo').click()
    await expect.poll(() => view.all('waiting-todo-done-req_todo').length).toBe(1)
  }
  /** Quits: the window hands over its last drafts and goes. */
  const quit = async () => {
    saved.lastSave()
    await nextTick()
    view.unmount()
    return saved.onFile()
  }
  return { view, box, type, showTodos, quit, saved }
}

/** A run in which the person half types an answer and a to-do note, then quits. */
async function typedThenQuit(secret = false) {
  const app = await launch([], [question(secret), todo])
  await expect.poll(() => app.box('question-box')?.value).toBe('')
  app.type('question-box', 'Half of a long answer')
  await app.showTodos()
  const addNote = [...app.view.host.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Add a note',
  )!
  addNote.click()
  await expect.poll(() => app.box('waiting-todo-note-req_todo')?.value).toBe('')
  app.type('waiting-todo-note-req_todo', 'Half of a long note')
  return app.quit()
}

const cards = (drafts: SavedDraft[]) => drafts.map((draft) => draft.slot).sort()
const BOTH = ['card:answer:req_question', 'card:note:req_todo']

it('a half-typed answer and a to-do note are there after a restart', async () => {
  const onDisk = await typedThenQuit()
  expect(cards(onDisk)).toEqual(BOTH)
  const again = await launch(onDisk, [question(), todo])
  await expect.poll(() => again.box('question-box')?.value).toBe('Half of a long answer')
  await again.showTodos()
  await expect.poll(() => again.box('waiting-todo-note-req_todo')?.value).toBe('Half of a long note')
  expect(cards(await again.quit())).toEqual(BOTH)
})

it('saved words are dropped once a whole read no longer lists their request', async () => {
  const onDisk = await typedThenQuit()
  const again = await launch(onDisk, [todo])
  await expect.poll(() => cards(again.saved.onFile()), { timeout: 5_000 }).toEqual([
    'card:note:req_todo',
  ])
})

it('a read with a hole in it drops nothing', async () => {
  const onDisk = await typedThenQuit()
  const again = await launch(onDisk, [todo], { rowsUnread: 1 })
  await again.showTodos()
  expect(cards(await again.quit())).toEqual(BOTH)
})

it('an answer to a secret question is never saved', async () => {
  const onDisk = await typedThenQuit(true)
  expect(cards(onDisk)).toEqual(['card:note:req_todo'])
  expect(JSON.stringify(onDisk)).not.toContain('Half of a long answer')
})
