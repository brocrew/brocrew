import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  aQuestionInWords,
  askedOfAPerson,
  changed,
  changedAfterTheReadSpacing,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  mount,
  recordDraftSaves,
  routedProviderQuestion,
  runtime,
  standInForMainsCount,
  walk,
} from './a-card-on-the-screen.fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

// A question or to-do that ends while the person's words are on its card. Fictional asks.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const TYPED = 'The darker fictional green, and keep'
const TO_DO = 'Check the fictional report.'

type Ending = 'withdrawn' | 'work-withdrawn' | 'work-closed' | 'work-replied'

// Each is asked four minutes before the test that reads it.
const question = () =>
  aQuestionInWords('sess_source', 'Which fictional colour?', Date.now() - 240_000)
const todo = () =>
  routedProviderQuestion(
    askedOfAPerson({ requestId: 'req_todo', askedBy: 'sess_source', at: Date.now() - 240_000 }),
    () => 'Ada',
    undefined,
    { raisedBy: 'this-app', action: { text: TO_DO, files: [] } },
  )

async function waitingOn(row: ReturnType<typeof question>) {
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [row] })
  const saved = recordDraftSaves({ drafts: [] })
  // Main counts the one waiting card, and counts none once it has ended.
  const mains = standInForMainsCount(1)
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  /** The ask ends elsewhere, and the window reads the list again. */
  const end = (ending: Ending) => {
    mains.push(0)
    runtime.questionsForAPerson.mockResolvedValue({
      ...walk(),
      rows: [],
      ended: [{ requestId: row.request.requestId, ending }],
    })
    return changedAfterTheReadSpacing(() => changed({ what: 'persons' }))
  }
  const savedSlots = () => {
    saved.lastSave()
    return saved.onFile().map((draft) => draft.slot)
  }
  const closedSlots = () => saved.saves.flatMap((one) => one.retired ?? [])
  return { view, end, savedSlots, closedSlots }
}

const write = (box: HTMLTextAreaElement, words: string) => {
  box.value = words
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

it.each([
  ['work-withdrawn', 'taken back'],
  ['work-closed', 'closed'],
  ['work-replied', 'handed back'],
] as const)(
  'a question that ends as %s stays with the typed words and says why until Close',
  async (ending, how) => {
    const { view, end, savedSlots, closedSlots } = await waitingOn(question())
    const box = () => view.all('question-box')[0] as HTMLTextAreaElement | undefined
    await expect.poll(() => box()?.value).toBe('')
    write(box()!, TYPED)
    await end(ending)

    await expect.poll(() => view.all('question-close').length, { timeout: 20_000 }).toBe(1)
    expect(box()!.value).toBe(TYPED)
    expect(box()!.readOnly).toBe(true)
    expect(view.q('question-refused').textContent?.trim()).toBe(
      `The work that question was about was ${how}, so your answer was not sent.`,
    )
    // No new mark in the header, and nothing is counted.
    expect(view.all('question-state')).toHaveLength(0)
    expect(view.q('question-card').getAttribute('aria-label')).toContain('Not answered')
    expect(view.all('question-send')).toHaveLength(0)
    expect(view.all('waiting-badge')).toHaveLength(0)
    expect(view.host.textContent).toContain('Nothing needs you.')

    view.q('question-close').click()
    await expect.poll(() => view.all('question-card').length).toBe(0)
    expect(savedSlots()).not.toContain('card:answer:req_fictional')
    expect(closedSlots()).toContain('card:answer:req_fictional')
  },
)

/** Waiting on you with the to-do open and its note box shown. */
async function aToDo() {
  const page = await waitingOn(todo())
  const { view } = page
  await expect.poll(() => view.all('waiting-pill-todo').length).toBe(1)
  view.q('waiting-pill-todo').click()
  await expect.poll(() => view.all('waiting-todo-req_todo').length).toBe(1)
  const note = () => view.all('waiting-todo-note-req_todo')[0] as HTMLTextAreaElement | undefined
  const type = async () => {
    view.q('waiting-todo-add-note-req_todo').click()
    await expect.poll(() => note()?.value).toBe('')
    write(note()!, TYPED)
  }
  return { ...page, note, type }
}

async function staysUntilClosed(
  { view, note, savedSlots, closedSlots }: Awaited<ReturnType<typeof aToDo>>,
  words: string,
) {
  await expect
    .poll(() => view.all('waiting-todo-close-req_todo').length, { timeout: 20_000 })
    .toBe(1)
  expect(note()!.value).toBe(TYPED)
  expect(note()!.readOnly).toBe(true)
  expect(note()!.disabled).toBe(false)
  expect(view.q('waiting-todo-said-req_todo').textContent?.trim()).toBe(words)
  expect(view.q('waiting-todo-close-req_todo').textContent?.trim()).toBe('Close')
  for (const gone of ['done', 'cant', 'add-note', 'dismiss'])
    expect(view.all(`waiting-todo-${gone}-req_todo`)).toHaveLength(0)
  expect(view.q('waiting-todo-req_todo').querySelector('.time')?.textContent?.trim()).toBe('4m ago')
  expect(view.q('waiting-todo-open-req_todo').textContent).toContain('Open the conversation')
  expect(view.all('waiting-badge')).toHaveLength(0)
  expect(view.host.textContent).toContain('Nothing needs you.')
  // Going elsewhere and back leaves it there.
  view.q('rail-team').click()
  await expect.poll(() => view.all('team-workspace').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('waiting-todo-close-req_todo').length).toBe(1)
  expect(note()!.value).toBe(TYPED)

  view.q('waiting-todo-close-req_todo').click()
  await expect.poll(() => view.all('waiting-todo-req_todo').length).toBe(0)
  expect(savedSlots()).not.toContain('card:note:req_todo')
  expect(closedSlots()).toContain('card:note:req_todo')
}

it.each([
  ['withdrawn', 'This to-do was withdrawn.'],
  ['work-withdrawn', 'This to-do has ended.'],
  ['work-closed', 'This to-do has ended.'],
  ['work-replied', 'This to-do has ended.'],
] as const)(
  'a to-do that ends as %s stays with its half-typed note until Close',
  async (ending, words) => {
    const page = await aToDo()
    await page.type()
    await page.end(ending)
    await staysUntilClosed(page, words)
  },
)

/** A to-do that ends while the person’s Done is on its way, its reply held until `reply`. */
async function endedWhileDoneIsOnItsWay() {
  let reply!: () => void
  const answer = vi.fn(
    () =>
      new Promise((done) => {
        reply = () => done({ outcome: 'refused', reason: 'That to-do ended.', stillOpen: false })
      }),
  )
  Object.assign(window.api.runtime, { answerAction: answer })
  const page = await aToDo()
  await page.type()
  page.view.q('waiting-todo-done-req_todo').click()
  await expect.poll(() => answer.mock.calls.length).toBe(1)
  await page.end('work-closed')
  return { page, reply: () => reply() }
}

it('…and so does one that ends just as the person presses Done', async () => {
  const { page, reply } = await endedWhileDoneIsOnItsWay()
  reply()
  await staysUntilClosed(page, 'This to-do has ended.')
})

it('…and one closed before that Done is answered stays closed', async () => {
  const { page, reply } = await endedWhileDoneIsOnItsWay()
  await staysUntilClosed(page, 'This to-do has ended.')
  reply()
  // The reply lands, and the list is read once more.
  page.view.q('rail-team').click()
  await expect.poll(() => page.view.all('team-workspace').length).toBe(1)
  page.view.q('rail-waiting').click()
  await expect.poll(() => page.view.all('waiting-on-you').length).toBe(1)
  expect(page.view.all('waiting-todo-req_todo')).toHaveLength(0)
})

it('a to-do with no note typed leaves the list when it ends', async () => {
  const { view, end } = await aToDo()
  await end('withdrawn')
  await expect.poll(() => view.all('waiting-todo-req_todo').length, { timeout: 20_000 }).toBe(0)
})
