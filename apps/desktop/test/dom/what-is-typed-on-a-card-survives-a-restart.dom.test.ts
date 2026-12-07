import { afterEach, beforeEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, provide } from 'vue'
import { SAVED_DRAFTS } from '../../src/renderer/src/lib/kept-drafts'
import type { SavedDraft, SavedDrafts } from '../../src/shared/saved-drafts'
import type { PersonsQuestion } from '../../src/shared/question-contracts'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { changedAfterTheReadSpacing } from './a-card-on-the-screen.fixture'
import { mount } from './harness'
import {
  changed,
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

/**
 * The app as it starts over the drafts saved before, with these requests listed. With `ready`, the
 * saved drafts have not loaded when it draws.
 */
async function launch(onDisk: SavedDraft[], rows: PersonsQuestion[], ready?: Promise<SavedDrafts>) {
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows })
  const saved = recordDraftSaves({ drafts: onDisk })
  const handed = { drafts: onDisk }
  const App = defineComponent({
    setup() {
      provide(SAVED_DRAFTS, ready ? { take: () => null, ready } : { take: () => handed })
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
  await expect
    .poll(() => again.box('waiting-todo-note-req_todo')?.value)
    .toBe('Half of a long note')
  expect(cards(await again.quit())).toEqual(BOTH)
})

it('keeps the words of a request a read leaves out, for when it is listed again', async () => {
  const onDisk = await typedThenQuit()
  // An archived asker's open question is left out of the person's list until it is restored.
  const again = await launch(onDisk, [todo])
  await again.showTodos()
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [question(), todo] })
  await changedAfterTheReadSpacing(() => changed({ what: 'persons' }))
  again.view.q('waiting-pill-questions').click()
  await expect.poll(() => again.box('question-box')?.value).toBe('Half of a long answer')
  expect(cards(await again.quit())).toEqual(BOTH)
})

it.each([
  { when: 'onto cards nobody touched', typed: null },
  { when: 'except where the person typed meanwhile', typed: 'Typed before the words loaded' },
])('puts words that load after the cards are drawn $when', async ({ typed }) => {
  const onDisk = await typedThenQuit()
  let load!: (saved: SavedDrafts) => void
  const ready = new Promise<SavedDrafts>((resolve) => {
    load = resolve
  })
  const again = await launch(onDisk, [question(), todo], ready)
  await expect.poll(() => again.box('question-box')?.value).toBe('')
  if (typed !== null) again.type('question-box', typed)
  await again.showTodos()
  load({ drafts: onDisk })
  await expect
    .poll(() => again.box('waiting-todo-note-req_todo')?.value)
    .toBe('Half of a long note')
  again.view.q('waiting-pill-questions').click()
  await expect.poll(() => again.box('question-box')?.value).toBe(typed ?? 'Half of a long answer')
})

it('an answer to a secret question is never saved', async () => {
  const onDisk = await typedThenQuit(true)
  expect(cards(onDisk)).toEqual(['card:note:req_todo'])
  expect(JSON.stringify(onDisk)).not.toContain('Half of a long answer')
})
