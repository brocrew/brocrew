import {
  agentBookAnswers,
  anAssistant,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
  walk,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DRAWER_TABS } from '../../src/renderer/src/lib/drawer'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import type { RuntimeEvent } from '@brobot2/runtime'
import {
  DRAFT_PRESSES,
  SIDE_PANELS,
  type AskedOfWindow,
  type AsksWindow,
  type OPENS_IN_WINDOW,
} from '../../src/shared/asked-of-window'
import type { PersonsQuestion } from '../../src/shared/question-contracts'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { DISCONNECTED_BLOCK } from '../../src/shared/runtime-ipc-parts/session-state'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { launchFacts } from '../lib/provider-launch-fixture'
import { waitingCardReaders } from './a-waiting-page-with-every-card'
import { aDocument } from './person-documents.fixture'
import { META, mount, permission, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'
import { emptyStorageOperations } from './storage-bridge-parts'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const HERE = 'fictional-market'
const THERE = 'fictional-harbour'

/** What main holds of the window: it asks, and hears how that ended. */
let open: AsksWindow | undefined
const respondUserInput = vi.fn()
const answerAction = vi.fn()
const respondPermission = vi.fn()
const setApprovalMode = vi.fn()
const queueMessage = vi.fn()
beforeEach(() => {
  installRuntimeScreenFixture()
  for (const door of [respondUserInput, answerAction])
    door.mockReset().mockResolvedValue({ outcome: 'taken' })
  for (const door of [respondPermission, setApprovalMode, queueMessage]) door.mockReset()
  Object.assign(window.api.runtime, {
    respondUserInput,
    answerAction,
    respondPermission,
    setApprovalMode,
    queueMessage,
  })
  window.api = {
    ...window.api,
    onAskedOfWindow: (listener) => {
      open = listener
      return () => (open = undefined)
    },
  }
})
const cleanUp = windowCleanup()
afterEach(async () => {
  runtime.listResumable.mockReset().mockResolvedValue([])
  disposeRuntimeScreenFixture()
  await cleanUp()
})

async function screen(
  more: readonly RuntimeEvent[] = [],
  offered: readonly PersonsQuestion[] = [],
): Promise<Mounted> {
  await page.viewport(1200, 800)
  const readers = waitingCardReaders()
  Object.assign(window.api.runtime, { ...readers })
  runtime.questionsForAPerson.mockImplementation((async () => {
    const read = await readers.questionsForAPerson()
    return { ...read, rows: [...read.rows, ...offered] }
  }) as never)
  runtime.decisionsForAPerson.mockImplementation(async () => walk())
  runtime.workIncidentsForAPerson.mockImplementation(readers.workIncidentsForAPerson as never)
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: HERE,
      handover: 'attached',
      history: {
        entries: [
          { ordinal: 0, at: 1, event: { type: 'assistant_message', text: 'A line' } },
          { ordinal: 1, at: 2, event: permission('req_here') },
          { ordinal: 2, at: 3, event: { type: 'status', state: 'waiting_permission' } },
          ...more.map((event, at) => ({ ordinal: 3 + at, at: 4 + at, event })),
        ],
        from: 0,
        hasOlder: false,
        turnAligned: true,
      },
    } as unknown as ResumedSession,
  ])
  runtime.listResumable.mockResolvedValue([
    {
      sessionId: THERE,
      provider: META.provider,
      connectionId: `${META.provider}:sign-in`,
      state: { is: 'idle' },
      running: 'unwatched',
      cwd: '/fictional/work',
      status: 'idle',
      named: null,
      profileId: 'editor',
      approvalMode: 'ask',
      model: 'fern-large',
      reasoningEffort: 'high',
      planMode: null,
      adoptedAt: null,
      hasTranscript: true,
      child: null,
      lastEnding: 'completed',
      updatedAt: 1_800_000_000_000,
      ref: { provider: META.provider, sessionId: 'thread', cwd: '/fictional/work', rotation: 0 },
      resumeRefusal: null,
    },
  ] as never)
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => open).toBeDefined()
  await expect.poll(() => m.all('permission-card').length).toBe(1)
  await settle()
  return m
}

const asks = (kind: (typeof OPENS_IN_WINDOW)[number], target: string) => open!({ kind, target })
const answers = (asked: AskedOfWindow) => open!(asked)
const linkTo = (sessionId: string, title: string) =>
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title,
    status: 'Idle',
    opens: { sessionId },
  })
const pageBox = (m: Mounted) =>
  m.q('composer-band').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!

it('opens a page, a conversation and a question, and says so', async () => {
  const m = await screen()
  await expect(asks('page', 'files')).resolves.toEqual({ done: true, says: 'Files is open.' })
  await expect.poll(() => m.all('permission-card').length).toBe(0)

  await expect(asks('question', 'req_here')).resolves.toMatchObject({ done: true })
  await expect.poll(() => m.all('permission-card').length).toBe(1)

  linkTo(THERE, 'Harbour log')
  await expect(asks('conversation', 'W3')).resolves.toEqual({
    done: true,
    says: 'Harbour log is open.',
  })
  expect(runtime.resolveLink).toHaveBeenLastCalledWith('W3')
  expect(runtime.look.mock.lastCall![0]).toMatchObject({ sessionId: THERE })
})

/** An archived conversation, read over what was on the screen. */
async function archivedInFront(m: Mounted): Promise<void> {
  runtime.resolveLink.mockResolvedValue({
    state: 'archived',
    kind: 'conversation',
    title: 'Harbour log',
    status: 'Archived',
    opens: { sessionId: THERE },
  })
  runtime.latestHistory.mockResolvedValue({
    entries: [],
    from: 0,
    hasOlder: false,
    turnAligned: true,
  })
  await expect(asks('conversation', 'W3')).resolves.toMatchObject({ done: true })
  await expect.poll(() => m.all('linked-history').length).toBe(1)
}

it.each([
  { behind: 'a conversation', row: `open-session-${HERE}`, shows: 'permission-card' },
  { behind: 'All conversations', row: 'rail-sessions', shows: 'session-library' },
])(
  'an archived conversation over $behind is what the assistant is told of, until a press on $row',
  async ({ row, shows }) => {
    anAssistant('fictional-desk')
    runtime.send.mockReset().mockResolvedValue(undefined)
    const m = await screen()
    if (row === 'rail-sessions') await userEvent.click(m.q(row))
    await expect.poll(() => m.all(shows).length).toBe(1)
    await archivedInFront(m)
    expect(m.all(shows)).toHaveLength(0)

    await userEvent.click(m.q('assistant-button'))
    const itsBox = m.q('assistant').querySelector<HTMLTextAreaElement>('textarea')!
    await expect.poll(() => document.activeElement).toBe(itsBox)
    await expect.poll(() => m.q('assistant').className).not.toContain('out-of-it')
    await expect.poll(() => m.q('assistant').getAnimations()).toHaveLength(0)
    await userEvent.fill(itsBox, 'archive this one')
    await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
    await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
    const [page] = runtime.send.mock.lastCall![0].onScreen!.split('\n')
    expect(page).toBe(`Page: the archived conversation “Harbour log” (conversation ${THERE})`)

    await userEvent.click(m.q(row))
    await expect.poll(() => m.all('linked-history').length).toBe(0)
    await expect.poll(() => m.all(shows).length).toBe(1)
  },
)

it('opens the page behind an archived conversation, and does not only say so', async () => {
  const m = await screen()
  for (const [called, shows] of [
    ['All conversations', 'session-library'],
    ['Files', 'files-page'],
  ] as const) {
    await asks('page', called)
    await archivedInFront(m)
    await expect(asks('page', called)).resolves.toEqual({ done: true, says: `${called} is open.` })
    await expect.poll(() => m.all('linked-history').length).toBe(0)
    expect(m.all(shows)).toHaveLength(1)
  }
})

it('says that an archived conversation is open, though without the part asked for', async () => {
  const m = await screen()
  await archivedInFront(m)
  await expect(
    open!({ kind: 'conversation', target: 'W3', panel: 'files' }),
  ).resolves.toMatchObject({ done: true, says: expect.stringContaining('without a side panel') })
})

it('leaves an archived conversation by New conversation, also from that page', async () => {
  const m = await screen()
  await userEvent.click(m.q('new-conversation'))
  await expect.poll(() => m.all('new-conversation-surface').length).toBe(1)
  await archivedInFront(m)
  expect(m.all('new-conversation-surface')).toHaveLength(0)
  await userEvent.click(m.q('new-conversation'))
  await expect.poll(() => m.all('linked-history').length).toBe(0)
  expect(m.all('new-conversation-surface')).toHaveLength(1)
})

it('opens every part of Settings, an agent’s page and a part of the side panel', async () => {
  window.api.storage = {
    freeSpace: async () => 0,
    nearlyFull: async () => false,
    measure: async () => ({
      totalBytes: 0,
      freeBytes: 0,
      measuredAt: 1,
      partial: false,
      parts: [],
    }),
    watchCacheClear: () => () => {},
    ...emptyStorageOperations,
    clearCache: async () => ({ ok: true, operation: { id: 1, status: 'complete' } }),
  }
  const m = await screen()
  for (const part of ['Providers', 'Tools', 'Skills', 'Themes', 'General', 'Storage']) {
    await expect(asks('page', part)).resolves.toEqual({ done: true, says: `${part} is open.` })
    await expect
      .poll(() => m.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim())
      .toBe(part)
  }
  for (const called of ['editor', 'Editor']) {
    await asks('page', 'Files')
    await expect(asks('agent', called)).resolves.toEqual({
      done: true,
      says: 'Editor’s page is open.',
    })
    await expect.poll(() => m.all('team-open-editor').length).toBe(1)
  }

  linkTo(THERE, 'Harbour log')
  const tabOf = { agent: 'open', files: 'changes', info: 'info' } as const
  // The Work tab goes, so it is not offered while it is still there.
  const tabs: string[] = DRAWER_TABS.map(({ id }) => id).filter((id: string) => id !== 'work')
  expect(SIDE_PANELS.map((panel) => tabOf[panel])).toEqual(tabs)
  for (const panel of SIDE_PANELS) {
    await expect(open!({ kind: 'conversation', target: THERE, panel })).resolves.toEqual({
      done: true,
      says: 'Harbour log is open.',
    })
    await expect
      .poll(() => m.q(`drawer-tab-${tabOf[panel]}`).getAttribute('aria-selected'))
      .toBe('true')
  }
})

it('opens a file under Files by its path, and one kept with a task by its id', async () => {
  const prices = aDocument({ id: 'doc_prices', title: 'Prices', path: '/fictional/prices.md' })
  const folder = aDocument({
    id: 'doc_photos',
    title: 'Photos',
    path: '/fictional/photos/',
    form: 'folder',
    opens: 'folder',
  })
  const revealResource = vi.fn().mockResolvedValue({ ok: true })
  const readResource = vi.fn(async ({ resourceId }: { resourceId: string }) =>
    ['doc_prices', 'res_menu'].includes(resourceId)
      ? {
          ok: true,
          resourceId,
          name: resourceId === 'res_menu' ? 'menu.md' : 'prices.md',
          path: '/fictional/kept',
          form: 'markdown',
          text: 'Bread 4, tea 2',
          bytes: 14,
        }
      : { ok: false, reason: 'no-such-resource' },
  )
  runtime.documents.mockResolvedValue([prices, folder])
  const m = await screen()
  Object.assign(window.api.runtime, { readResource, revealResource })

  await expect(asks('file', '/fictional/nowhere.md')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('There is no file /fictional/nowhere.md'),
  })
  expect(m.all('files-page')).toHaveLength(0)
  expect(m.all('permission-card')).toHaveLength(1)

  await expect(asks('file', 'res_menu')).resolves.toEqual({ done: true, says: 'menu.md is open.' })
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  expect(m.all('files-page')).toHaveLength(0)

  await expect(asks('file', prices.path)).resolves.toEqual({ done: true, says: 'Prices is open.' })
  await expect.poll(() => m.q('canonical-document-title').textContent).toBe('Prices')
  expect(m.all('files-page')).toHaveLength(1)

  await expect(asks('file', folder.path)).resolves.toEqual({ done: true, says: 'Photos is open.' })
  expect(revealResource.mock.calls).toEqual([[{ resourceId: folder.id }]])
  await expect(asks('file', '/fictional/photos')).resolves.toMatchObject({ done: true })
  revealResource.mockResolvedValue({ ok: false, reason: 'gone' })
  await expect(asks('file', folder.path)).resolves.toEqual({
    done: false,
    says: 'File not found. Ask the agent.',
  })
  runtime.documents.mockReset().mockResolvedValue([])
})

it('answers nothing and sends nothing while it opens', async () => {
  const m = await screen()
  linkTo(THERE, 'Harbour log')
  for (const [kind, target] of [
    ['question', 'req_here'],
    ['conversation', THERE],
    ['page', 'Waiting on you'],
  ] as const)
    await asks(kind, target)
  for (const act of [runtime.send, runtime.startAndSend, runtime.interrupt])
    expect(act).not.toHaveBeenCalled()
  await asks('question', 'req_here')
  await expect.poll(() => m.all('permission-card').length).toBe(1)
})

it('says what is not there, and stays where the person is', async () => {
  const m = await screen()
  await expect(asks('page', 'Kitchen')).resolves.toEqual({
    done: false,
    says: 'There is no page called Kitchen.',
  })
  await expect(asks('question', 'req_gone')).resolves.toMatchObject({ done: false })
  await expect(asks('agent', 'Nobody')).resolves.toEqual({
    done: false,
    says: 'There is no agent called Nobody.',
  })
  const gone = { kind: 'piece', title: null, status: null, opens: null } as const
  runtime.resolveLink.mockResolvedValue({ ...gone, state: 'none' })
  await expect(asks('conversation', 'W99')).resolves.toEqual({
    done: false,
    says: 'Nothing is called W99.',
  })
  runtime.resolveLink.mockResolvedValue({ ...gone, kind: 'conversation', state: 'deleted' })
  await expect(asks('conversation', 'sess_gone')).resolves.toEqual({
    done: false,
    says: 'This conversation was deleted.',
  })
  linkTo(THERE, 'Harbour log')
  runtime.look.mockRejectedValueOnce(new Error('a fictional fault'))
  await expect(asks('conversation', THERE)).resolves.toMatchObject({ done: false })
  expect(m.all('permission-card')).toHaveLength(1)
})

it('keeps what is typed in a message box, and the keyboard where it was', async () => {
  anAssistant('fictional-desk')
  const m = await screen()
  await userEvent.fill(pageBox(m), 'half a thought')
  await userEvent.click(m.q('assistant-button'))
  const itsBox = document.activeElement as HTMLTextAreaElement
  expect(m.q('assistant').contains(itsBox)).toBe(true)
  linkTo(THERE, 'Harbour log')
  await expect(asks('conversation', THERE)).resolves.toMatchObject({ done: true })
  await settle()
  expect(document.activeElement).toBe(itsBox)
  expect(pageBox(m).value).toBe('')
  await userEvent.fill(pageBox(m), 'another one')
  await asks('page', 'Files')
  await asks('question', 'req_here')
  await expect.poll(() => pageBox(m)?.value).toBe('half a thought')
  await asks('conversation', THERE)
  await expect.poll(() => pageBox(m)?.value).toBe('another one')
})

it('closes a sheet in front, but not one someone has written in', async () => {
  const m = await screen()
  useOverlays().open({ kind: 'newAgent' })
  await settle()
  await expect(asks('page', 'Files')).resolves.toMatchObject({ done: true })
  expect(useOverlays().overlay.value).toBeNull()

  Object.assign(window.api.runtime, agentBookAnswers().book)
  useOverlays().open({ kind: 'agentProfile', profileSlug: 'editor', section: 'rules' })
  await expect.poll(() => m.all('own-instructions-edit').length).toBe(1)
  await userEvent.click(m.q('own-instructions-edit'))
  await userEvent.type(m.q('own-instructions-text'), 'Always say')
  await expect(asks('page', 'Team')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('written in'),
  })
  expect((m.q('own-instructions-text') as HTMLTextAreaElement).value).toBe('Always say')
})

it('gives the person’s answer through their own press, marked, in words or as a choice', async () => {
  const m = await screen()
  await expect(
    answers({ kind: 'answer', target: 'req_q1', words: 'drinks first' }),
  ).resolves.toEqual({ done: true, says: 'Sent as the person’s answer: Drinks first' })
  expect(respondUserInput.mock.calls.map(([input]) => input)).toEqual([
    expect.objectContaining({
      sessionId: 'sess_ada',
      requestId: 'req_q1',
      response: { kind: 'answer', answers: { first: ['Drinks first', 'via assistant'] } },
    }),
  ])
  await expect(answers({ kind: 'answer', target: 'req_q1', words: 'once more' })).resolves.toEqual({
    done: false,
    says: 'An answer to that is already on its way.',
  })
  expect(respondUserInput).toHaveBeenCalledOnce()

  await expect(
    answers({ kind: 'to-do', target: 'req_todo', done: true, words: 'easy to read' }),
  ).resolves.toEqual({ done: true, says: 'Marked as Done.' })
  expect(answerAction.mock.calls.map(([input]) => input)).toEqual([
    {
      sessionId: 'sess_ada',
      request: 'req_todo',
      done: true,
      note: 'easy to read\n\nvia assistant',
    },
  ])
  expect(m.all('permission-card'), 'the page stays').toHaveLength(1)
})

it('passes on words of the person’s own, and says what BroCrew refused', async () => {
  await screen()
  respondUserInput.mockResolvedValue({
    outcome: 'refused',
    reason: 'a fictional reason',
    stillOpen: true,
  })
  await expect(answers({ kind: 'answer', target: 'req_q1', words: 'neither' })).resolves.toEqual({
    done: false,
    says: 'a fictional reason',
  })
  expect(respondUserInput.mock.lastCall![0]).toMatchObject({
    response: { answers: { first: ['neither\n\nvia assistant'] } },
  })
})

it('leaves approvals to the person, and says which questions it cannot pass on yet', async () => {
  const m = await screen()
  for (const [target, says] of [
    ['req_here', 'Only the person can settle that, with a press on its card.'],
    ['req_q2', 'This can’t be passed on yet. Open it for the person.'],
  ] as const)
    for (const asked of [
      { kind: 'answer', target, words: 'yes' },
      { kind: 'to-do', target, done: true, words: '' },
    ] as const)
      await expect(answers(asked), `${asked.kind} ${target}`).resolves.toEqual({
        done: false,
        says,
      })
  await expect(answers({ kind: 'answer', target: 'req_gone', words: 'yes' })).resolves.toEqual({
    done: false,
    says: 'That is not waiting for the person.',
  })
  for (const door of [respondUserInput, answerAction, respondPermission, setApprovalMode])
    expect(door).not.toHaveBeenCalled()
  expect(m.all('permission-card')).toHaveLength(1)
})

const OFFER = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_move', askedBy: 'sess_ada' }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      move: {
        destination: THERE,
        destinationName: 'Harbour log',
        sourceTurnId: 'fictional-turn',
      },
      prompt: 'The harbour conversation has the answer.',
      context: null,
      passedUp: false,
      parts: [
        { id: 'answer', prompt: '', options: [{ label: 'Move it' }, { label: 'Do it here' }] },
      ],
    },
  },
)

it.each([
  [
    'Move it',
    'move',
    { outcome: 'moved', sessionId: THERE, messageId: 'm' },
    'Moved to Harbour log.',
  ],
  ['do it here', 'here', { outcome: 'here' }, 'The request stays where it is.'],
  ['Move it', 'move', { outcome: 'refused', reason: 'a fictional reason' }, 'a fictional reason'],
] as const)(
  'settles an offer to move a request: %s, %s, %o',
  async (words, decision, ack, says) => {
    anAssistant('fictional-desk')
    const m = await screen([], [OFFER])
    const decideMoveRequest = vi.fn().mockResolvedValue(ack)
    Object.assign(window.api.runtime, { decideMoveRequest })
    expect((await answers({ kind: 'waiting' })).says).toMatch(
      /\(id req_move, .*\)\n.*\n {3}Moves to: Harbour log\n {3}Choices: Move it, Do it here\n {3}You can pass on/,
    )
    await expect(answers({ kind: 'answer', target: 'req_move', words: 'yes' })).resolves.toEqual({
      done: false,
      says: 'It takes one of: Move it, Do it here.',
    })
    expect(decideMoveRequest).not.toHaveBeenCalled()

    await userEvent.click(m.q('assistant-button'))
    const itsBox = document.activeElement
    await expect(answers({ kind: 'answer', target: 'req_move', words })).resolves.toEqual({
      done: ack.outcome !== 'refused',
      says,
    })
    expect(decideMoveRequest.mock.calls).toEqual([
      [{ sessionId: 'sess_ada', requestId: 'req_move', decision }],
    ])
    expect(respondUserInput).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(itsBox)
  },
)

it('tells a plan to approve from a question the agent’s own program asks', async () => {
  const asked = { type: 'user_input_request', prompt: 'A fictional prompt' } as const
  await screen([
    { ...asked, id: 'req_plan', questions: [], consent: 'stop-planning' },
    { ...asked, id: 'req_form', questions: [{ id: 'size', prompt: 'How many?', options: [] }] },
  ])
  await expect(answers({ kind: 'answer', target: 'req_plan', words: 'yes' })).resolves.toEqual({
    done: false,
    says: 'Only the person can settle that, with a press on its card.',
  })
  await expect(answers({ kind: 'answer', target: 'req_form', words: 'nine' })).resolves.toEqual({
    done: false,
    says: 'This can’t be passed on yet. Open it for the person.',
  })
  expect(respondUserInput).not.toHaveBeenCalled()
})

it('reads out everything that waits, with ids that can be answered or opened', async () => {
  await screen()
  const { done, says } = await answers({ kind: 'waiting' })
  expect(done).toBe(true)
  const numbered = says.split('\n').filter((line) => /^\d+\. /.test(line))
  expect(numbered).toHaveLength(6)
  expect(numbered.filter((line) => /W5\.1|W6\.1/.test(line))).toHaveLength(2)
  expect(says).toContain(
    '(id req_here, conversation fictional-market)\n   It takes the person’s press.',
  )
  expect(says).toMatch(
    /Ada: .*\(id req_q1, conversation sess_ada\)\n {3}In full: The menu page .* before scrolling\?\n {3}Choices: Food first, Drinks first, Hours and prices\n {3}You can pass on their answer\./,
  )
  expect(says).toMatch(
    /\(id req_q2, .*\)\n.*\n {3}This can’t be passed on yet\. Open it for the person\./,
  )
  expect(says).toMatch(/\(id req_todo, .*\)\n {3}You can pass on their answer\./)
})

it('never says that nothing waits before everything was read', async () => {
  let answer!: (read: ReturnType<typeof walk>) => void
  runtime.decisionsForAPerson.mockResolvedValue(walk())
  runtime.questionsForAPerson.mockReturnValue(new Promise((done) => (answer = done)))
  mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => open).toBeDefined()
  await expect(answers({ kind: 'waiting' })).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('Not everything'),
  })
  answer(walk())
  await expect
    .poll(async () => (await answers({ kind: 'waiting' })).says)
    .toBe('Nothing waits for the person.')
})

it('does not say that it sent an answer to a question that had just ended', async () => {
  await screen()
  respondUserInput.mockImplementation(async () => {
    runtime.questionsForAPerson.mockImplementation(async () => walk() as never)
    return { outcome: 'refused', reason: 'a fictional reason', stillOpen: false }
  })
  await expect(answers({ kind: 'answer', target: 'req_q1', words: 'neither' })).resolves.toEqual({
    done: false,
    says: 'It had just ended, so nothing was sent.',
  })
})

it('opens whatever it lists, and says what each takes', async () => {
  anAssistant('fictional-desk')
  const m = await screen()
  const { says } = await answers({ kind: 'waiting' })
  const stopped = /W5\.1.*\(id ([^,)]+)/.exec(says)![1]!
  await expect(answers({ kind: 'answer', target: stopped, words: 'yes' })).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('a press'),
  })
  await expect(asks('question', stopped)).resolves.toEqual({
    done: true,
    says: 'The conversation it waits in is open.',
  })
  expect(runtime.look.mock.lastCall![0]).toMatchObject({ sessionId: 'sess_ada' })
  await expect(
    answers({ kind: 'to-do', target: 'req_q1', done: true, words: '' }),
  ).resolves.toMatchObject({ done: false, says: expect.stringContaining('in words') })
  await expect(
    answers({ kind: 'answer', target: 'req_todo', words: 'yes' }),
  ).resolves.toMatchObject({ done: false, says: expect.stringContaining('to-do') })
  expect(m.all('assistant')).toHaveLength(1)
})

const by = 'sess_assistant'
const writes = (target: string, words: string) => answers({ kind: 'write', target, words, by })
const starts = (target: string, words: string) => answers({ kind: 'start', target, words, by })

it('writes into a conversation as the person, marked, and leaves the page where it is', async () => {
  const m = await screen()
  await userEvent.fill(pageBox(m), 'half a thought')
  linkTo(THERE, 'Harbour log')
  queueMessage.mockResolvedValue({ outcome: 'sent' })
  await expect(writes('W3', 'yes, publish it')).resolves.toEqual({
    done: true,
    says: 'Sent to Harbour log.',
  })
  expect(queueMessage.mock.calls).toEqual([
    [{ sessionId: THERE, text: 'yes, publish it\n\nvia assistant', passedOnBy: by }],
  ])
  expect(pageBox(m).value).toBe('half a thought')
  expect(document.activeElement).toBe(pageBox(m))
  expect(m.all('permission-card')).toHaveLength(1)
})

it('says when the words wait in line, and that an approval there stays for the person', async () => {
  await screen()
  queueMessage.mockResolvedValue({ outcome: 'queued', messageId: 'held' })
  linkTo(THERE, 'Harbour log')
  const free = await writes(THERE, 'after that, the boat')
  expect(free).toEqual({ done: true, says: 'It waits in line in Harbour log.' })
  linkTo(HERE, 'Market')
  expect((await writes(HERE, 'after that, the boat')).says).toContain('An approval is open there')
  expect(respondPermission).not.toHaveBeenCalled()
})

it('passes on a command as it is, a path in words like any words', async () => {
  await screen()
  linkTo(THERE, 'Harbour log')
  queueMessage.mockResolvedValue({ outcome: 'sent' })
  await writes(THERE, '/compact keep the prices')
  await writes(THERE, '/fictional/work is full')
  expect(queueMessage.mock.calls.map(([input]) => input.text)).toEqual([
    '/compact keep the prices',
    '/fictional/work is full\n\nvia assistant',
  ])
})

it('says why it could not write, and writes nothing to what is not a conversation', async () => {
  await screen()
  linkTo(THERE, 'Harbour log')
  queueMessage.mockRejectedValue(new Error('This is open in another window. Write there.'))
  await expect(writes(THERE, 'hello')).resolves.toEqual({
    done: false,
    says: 'This is open in another window. Write there.',
  })
  queueMessage.mockClear()
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'agent',
    title: 'Editor',
    status: null,
    opens: { identityId: 'agent:editor' },
  })
  const anAgent = {
    done: false,
    says: expect.stringContaining('Find their conversations with list_agents'),
  }
  await expect(writes('brocrew://agent/editor', 'hello')).resolves.toEqual(anAgent)
  runtime.resolveLink.mockResolvedValue({
    state: 'deleted',
    kind: 'conversation',
    title: null,
    status: null,
    opens: null,
  })
  await expect(writes('Editor', 'hello')).resolves.toEqual(anAgent)
  await expect(writes('sess_gone', 'hello')).resolves.toEqual({
    done: false,
    says: 'This conversation was deleted.',
  })
  expect(queueMessage).not.toHaveBeenCalled()
})

it('says the words may have arrived when the link to the server breaks', async () => {
  await screen()
  linkTo(THERE, 'Harbour log')
  queueMessage.mockRejectedValue(new Error(DISCONNECTED_BLOCK))
  await expect(writes(THERE, 'hello')).resolves.toEqual({
    done: false,
    known: false,
    says: expect.stringMatching(/may have arrived\. Look at the conversation before/),
  })

  runtime.createSession.mockResolvedValueOnce({ ...META, sessionId: 'fresh', profileId: 'editor' })
  runtime.send.mockRejectedValueOnce(new Error(DISCONNECTED_BLOCK))
  await expect(starts('editor', 'hello')).resolves.toEqual({
    done: false,
    known: false,
    says: expect.stringMatching(/^The conversation is open\. .* may have arrived\. Look/),
  })
})

const drafts = (target: string, words: string) => answers({ kind: 'draft', target, words, by })
const withDraft = (kind: (typeof DRAFT_PRESSES)[number], target = 'W1') =>
  answers({ kind, target, by })
const inTheBox = { done: true, says: 'Not sent yet: it stands in the message box of Market.' }

it('puts words to read first below what the person is writing there, and leaves their hand alone', async () => {
  const m = await screen()
  linkTo(HERE, 'Market')
  await userEvent.click(pageBox(m))
  await userEvent.keyboard('half a thought ')
  await expect(drafts('W1', 'read the menu')).resolves.toEqual({
    done: true,
    says: `${inTheBox.says} What the person had written there stands above it.`,
  })
  expect(pageBox(m).value).toBe('half a thought \n\nread the menu')
  await userEvent.keyboard('and more')
  expect(pageBox(m).value).toBe('half a thought and more\n\nread the menu')

  await expect(withDraft('take-out-draft')).resolves.toMatchObject({ done: true })
  expect(pageBox(m).value).toBe('half a thought and more')
  await expect(withDraft('bring-back-draft')).resolves.toMatchObject({ done: true })
  await userEvent.keyboard('!')
  expect(pageBox(m).value).toBe('half a thought and more!\n\nread the menu')
  expect(queueMessage).not.toHaveBeenCalled()
})

it('waits for a letter that is still being put together in that box', async () => {
  const m = await screen()
  linkTo(HERE, 'Market')
  // From another page, so that there is a way back, which an opened link gives the keyboard to.
  await userEvent.click(m.q('new-conversation'))
  await userEvent.click(m.q(`open-session-${HERE}`))
  await expect.poll(() => m.all('composer-band').length).toBe(1)
  await userEvent.click(pageBox(m))
  await userEvent.keyboard('caf')
  const box = pageBox(m)
  box.dispatchEvent(new CompositionEvent('compositionstart'))
  box.value = 'caf´'
  box.dispatchEvent(new InputEvent('input'))
  const left = vi.fn()
  box.addEventListener('blur', left)
  const put = drafts('W1', 'read the menu')
  await settle()
  expect(box.value).toBe('caf´')
  box.value = 'café'
  box.dispatchEvent(new CompositionEvent('compositionend'))
  await expect(put).resolves.toMatchObject({ done: true })
  expect(box.value).toBe('café\n\nread the menu')
  expect(box.selectionStart).toBe(4)
  expect(left, 'the keyboard never left it').not.toHaveBeenCalled()
})

it('writes there also while the person types to the assistant in its own window', async () => {
  anAssistant('fictional-desk')
  const m = await screen()
  linkTo(HERE, 'Market')
  await userEvent.click(m.q('assistant-button'))
  const itsBox = m.q('assistant').querySelector<HTMLTextAreaElement>('textarea')!
  await expect.poll(() => document.activeElement).toBe(itsBox)
  await userEvent.keyboard('and one more')
  await expect(drafts('W1', 'read the menu')).resolves.toEqual(inTheBox)
  await expect(withDraft('take-out-draft')).resolves.toMatchObject({ done: true })
  await expect(withDraft('bring-back-draft')).resolves.toEqual(inTheBox)
  const [onThePage] = m.q('conversation-pane').querySelectorAll<HTMLTextAreaElement>('textarea')
  expect(onThePage!.value).toBe('read the menu')
  expect(itsBox.value).toBe('and one more')
  expect(document.activeElement).toBe(itsBox)
})

it('writes there also while the person types in another box of that conversation', async () => {
  const m = await screen()
  linkTo(HERE, 'Market')
  // As the one in which its goal is edited, or a to-do gets a note.
  const other = document.createElement('textarea')
  m.q('conversation-pane').append(other)
  await userEvent.click(other)
  await userEvent.keyboard('nin')
  await expect(drafts('W1', 'read the menu')).resolves.toEqual(inTheBox)
  await userEvent.keyboard('e')
  expect(other.value).toBe('nine')
  expect(pageBox(m).value).toBe('read the menu')
})

it('sends what stands there as the person changed it, once', async () => {
  const m = await screen()
  linkTo(HERE, 'Market')
  queueMessage.mockResolvedValue({ outcome: 'sent' })
  await drafts('W1', 'read the news')
  await expect(drafts('W1', 'read the menu')).resolves.toEqual(inTheBox)
  expect(pageBox(m).value).toBe('read the menu')
  await userEvent.fill(pageBox(m), 'read the menu twice')
  await expect(withDraft('take-out-draft')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('changed it'),
  })
  await expect(withDraft('send-draft')).resolves.toEqual({
    done: true,
    says: 'Sent to Market. The person had changed it to: “read the menu twice”',
  })
  expect(queueMessage.mock.calls).toEqual([
    [{ sessionId: HERE, text: 'read the menu twice\n\nvia assistant', passedOnBy: by }],
  ])
  expect(pageBox(m).value).toBe('')

  for (const press of DRAFT_PRESSES)
    await expect(withDraft(press), press).resolves.toMatchObject({ done: false })
  expect(queueMessage).toHaveBeenCalledTimes(1)
})

it('puts the words back where they did not go', async () => {
  const m = await screen()
  linkTo(HERE, 'Market')
  queueMessage.mockRejectedValue(new Error('This is open in another window. Write there.'))
  await drafts('W1', 'read the menu')
  await expect(withDraft('send-draft')).resolves.toEqual({
    done: false,
    says: 'This is open in another window. Write there.',
  })
  expect(pageBox(m).value).toBe('read the menu')
})

it('opens the conversation the words are for, and writes nothing where there is no box', async () => {
  const m = await screen()
  await userEvent.fill(pageBox(m), 'half a thought')
  linkTo(THERE, 'Harbour log')
  await expect(drafts('W3', 'read the menu')).resolves.toMatchObject({ done: true })
  expect(pageBox(m).value).toBe('read the menu')
  await userEvent.click(m.q(`open-session-${HERE}`))
  await expect.poll(() => pageBox(m)?.value).toBe('half a thought')
  await archivedInFront(m)
  await expect(drafts('W3', 'read it again')).resolves.toMatchObject({ done: false })
})

it('starts a conversation as the agent’s own form would, with the words in it', async () => {
  const m = await screen()
  useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
  await expect.poll(() => m.all('start-as-agent').length).toBe(1)
  const itsBox = () => m.q('start-as-agent').querySelector<HTMLTextAreaElement>('textarea')!
  await userEvent.fill(itsBox(), 'half a thought')
  useOverlays().close()
  await settle()

  runtime.createSession.mockResolvedValueOnce({ ...META, sessionId: 'fresh', profileId: 'editor' })
  runtime.send.mockResolvedValue(undefined)
  await expect(starts('Editor', 'read the menu')).resolves.toEqual({
    done: true,
    says: 'A new conversation with Editor is open, and it is sent.',
  })
  expect(runtime.createSession.mock.lastCall![0]).toMatchObject({
    profileId: 'editor',
    approvalMode: 'ask',
    model: expect.any(String),
    connectionId: expect.any(String),
    passedOnBy: by,
  })
  expect(runtime.send.mock.lastCall![0]).toEqual({
    sessionId: 'fresh',
    text: 'read the menu\n\nvia assistant',
    passedOnBy: by,
  })
  await expect.poll(() => m.all('permission-card').length).toBe(0)
  useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
  await expect.poll(() => itsBox()?.value).toBe('half a thought')
})

it('finds an agent by name, said with its accent or without', async () => {
  const known = await runtime.agentIdentities()
  const named = known.identities.map((one) => ({ ...one, displayName: 'André' }))
  runtime.agentIdentities.mockResolvedValue({ ...known, identities: named })
  onTestFinished(() => void runtime.agentIdentities.mockResolvedValue(known))
  await screen()
  runtime.send.mockResolvedValue(undefined)
  for (const said of ['André', 'andre']) {
    runtime.createSession.mockResolvedValueOnce({ ...META, sessionId: said, profileId: 'editor' })
    await expect(starts(said, 'hello'), said).resolves.toEqual({
      done: true,
      says: 'A new conversation with André is open, and it is sent.',
    })
  }
})

it('says why a conversation did not start, and when its words did not go', async () => {
  const m = await screen()
  await expect(starts('Nobody', 'hello')).resolves.toEqual({
    done: false,
    says: 'There is no agent called Nobody.',
  })
  runtime.createSession.mockResolvedValueOnce({
    refused: { reason: 'sign-in', said: 'a fictional reason' },
  })
  await expect(starts('editor', 'hello')).resolves.toEqual({
    done: false,
    says: 'The conversation did not start. a fictional reason',
  })
  expect(runtime.send).not.toHaveBeenCalled()

  runtime.createSession.mockResolvedValueOnce({ ...META, sessionId: 'fresh', profileId: 'editor' })
  runtime.send.mockRejectedValueOnce(new Error('another fictional reason'))
  await expect(starts('editor', 'hello')).resolves.toMatchObject({
    done: false,
    says: expect.stringMatching(
      /open, but .* stands in its message box\. another fictional reason/,
    ),
  })
  await expect.poll(() => pageBox(m)?.value).toBe('hello\n\nvia assistant')
})

it('starts nothing for an agent without a model chosen', async () => {
  await screen()
  Object.assign(window.api.runtime, {
    providerLaunchChoices: async () => ({
      ...launchFacts({
        provider: 'codex',
        notAsked: null,
        standIn: null,
        models: [],
        lastPicked: null,
        startsOn: null,
      } as never),
      defaultConnectionId: 'codex:sign-in',
    }),
  })
  await expect(starts('editor', 'hello')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('No model is chosen'),
  })
  expect(runtime.createSession).not.toHaveBeenCalled()
})
