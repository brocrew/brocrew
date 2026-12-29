import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, provide } from 'vue'
import { fullTime } from '../../src/renderer/src/lib/clock'
import { SAVED_DRAFTS } from '../../src/renderer/src/lib/kept-drafts'
import type { SavedDraft } from '../../src/shared/saved-drafts'
import type {
  ConversationIdentity,
  ConversationTitleHistory,
} from '../../src/shared/conversation-title'
import type {
  ConversationTaskPageResult,
  ConversationTaskPageRow,
} from '../../src/shared/conversation-task-page'
import type {
  ResumableSessionInfo,
  RuntimeBridge,
  RuntimeEventMessage,
} from '../../src/shared/runtime-ipc'
import { listingOf } from '../lib/listing-of'
import { META, allTasks, mount, mousePress, type Mounted } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
  sessions,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const original = { width: innerWidth, height: innerHeight }
beforeEach(installRuntimeScreenFixture)
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await page.viewport(original.width, original.height)
})

const sessionId = 'fictional-conversation'
const serviceId = 'fictional-service'
const address = 'W1.1'
const task = { label: 'W1.4', title: 'Review the launch list', more: 2 }

function row(id: string, named: ResumableSessionInfo['named']): ResumableSessionInfo {
  return {
    sessionId: id,
    provider: 'claude',
    ref: {
      provider: 'claude',
      sessionId: `provider-record-${id}`,
      cwd: META.cwd,
      rotation: 0,
    },
    cwd: META.cwd,
    status: 'idle',
    running: 'unwatched',
    state: { is: 'idle' },
    named,
    approvalMode: 'ask',
    profileId: 'recipe-worker',
    reasoningEffort: null,
    model: null,
    planMode: null,
    adoptedAt: null,
    hasTranscript: true,
    lastEnding: null,
    child: null,
    resumeRefusal: null,
    updatedAt: 1,
  }
}

async function mountWith(sessionsToOpen: ResumableSessionInfo[], drafts: SavedDraft[] = []) {
  window.api.runtime.listResumable = async () => sessionsToOpen
  runtime.attachOpen.mockResolvedValueOnce(
    sessionsToOpen.map(({ sessionId }) => ({
      ...META,
      sessionId,
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    })),
  )
  await sessions.attachOpen()
  const App = defineComponent({
    setup() {
      provide(SAVED_DRAFTS, { take: () => ({ drafts }) })
      return () => h(RuntimeScreen)
    },
  })
  return mount(App, {})
}

it('renames the open conversation through the conversation command without retitling work', async () => {
  const initial: ConversationIdentity = {
    conversation: sessionId,
    address,
    title: 'Resolved conversation name',
    author: null,
  }
  let settleRead!: (identity: ConversationIdentity) => void
  const afterSave = new Promise<ConversationIdentity>((resolve) => {
    settleRead = resolve
  })
  const read = vi.fn<RuntimeBridge['readConversationIdentity']>(async () => afterSave)
  read.mockResolvedValueOnce(initial)
  window.api.runtime.readConversationIdentity = read
  const rename = vi.fn<RuntimeBridge['renameConversation']>(async (input) => ({
    ok: true,
    conversation: input.conversation,
    address,
    title: input.title.trim(),
    author: { kind: 'person' },
    previousTitle: initial.title,
    previousAuthor: null,
  }))
  window.api.runtime.renameConversation = rename
  // A window wide enough for the title row, whatever the app's narrowest width.
  await page.viewport(1200, 800)
  const m = await mountWith([row(sessionId, task)])
  await expect
    .poll(() => m.all('conversation-title-rename')[0]?.textContent?.trim())
    .toBe('Resolved conversation name')
  expect(m.q('conversation-title').parentElement?.textContent).not.toContain('Named by you')
  expect(read).toHaveBeenCalledExactlyOnceWith({ sessionId })
  expect(m.q('conversation-number').getBoundingClientRect().top).toBeLessThan(
    m.q('conversation-title').getBoundingClientRect().bottom,
  )
  read.mockClear()
  m.q('conversation-title-rename').click()
  await expect.poll(() => m.all('conversation-title-input').length).toBe(1)
  const input = m.q('conversation-title-input') as HTMLInputElement
  input.value = ' Edit launch notes '
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

  await expect.poll(() => m.q('conversation-title').textContent?.trim()).toBe('Edit launch notes')
  expect(rename).toHaveBeenCalledExactlyOnceWith({
    conversation: sessionId,
    title: ' Edit launch notes ',
  })
  expect(read).toHaveBeenCalledExactlyOnceWith({ sessionId })
  settleRead({
    ...initial,
    title: 'Edit launch notes for Friday',
    author: { kind: 'person' },
  })
  await expect
    .poll(() => m.q('conversation-title').textContent?.trim())
    .toBe('Edit launch notes for Friday')
  expect(m.q('conversation-address').textContent?.trim()).toBe('Conversation W1.1')
  expect(m.q('conversation-linked-task').textContent?.trim()).toBe(
    'Task W1.4 · Review the launch list (and 2 more)',
  )
})

it('a late rename receipt does not put an archived conversation back on the rail', async () => {
  const initial: ConversationIdentity = {
    conversation: sessionId,
    address,
    title: 'Notes before archive',
    author: null,
  }
  const other: ConversationIdentity = {
    conversation: serviceId,
    address: serviceId,
    title: 'Other conversation',
    author: null,
  }
  window.api.runtime.readConversationIdentity = async ({ sessionId: id }) =>
    id === sessionId ? initial : other
  window.api.runtime.readConversationIdentities = async ({ sessionIds }) =>
    sessionIds.map((id) => (id === sessionId ? initial : other))

  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const rename = vi.fn<RuntimeBridge['renameConversation']>(async ({ title }) => {
    await held
    return {
      ...initial,
      ok: true,
      title,
      author: { kind: 'person' },
      previousTitle: initial.title,
      previousAuthor: null,
    }
  })
  window.api.runtime.renameConversation = rename
  const archive = vi.fn<RuntimeBridge['archiveConversation']>(async () => {
    window.api.runtime.listResumable = async () => [row(serviceId, null)]
    changed({ what: 'conversations' })
    return { done: true, conversations: [sessionId] }
  })
  window.api.runtime.archiveConversation = archive
  window.api.runtime.listResumable = async () => [row(serviceId, null), row(sessionId, task)]
  await page.viewport(1200, 800)
  const m = mount(RuntimeScreen, {})
  await expect
    .poll(() => m.q(`open-session-${sessionId}`).getAttribute('aria-label'))
    .toBe(initial.title)

  mousePress(m.q(`open-session-${sessionId}`))
  await expect.poll(() => m.q('conversation-title-rename').textContent?.trim()).toBe(initial.title)
  expect(sessions.get(sessionId)?.phase).toBe('recorded')
  m.q('conversation-title-rename').click()
  await expect.poll(() => m.all('conversation-title-input').length).toBe(1)
  const input = m.q('conversation-title-input') as HTMLInputElement
  input.value = 'Notes after rename'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

  try {
    await expect.poll(() => rename.mock.calls.length).toBe(1)
    m.q('archive-conversation').click()
    expect(archive).toHaveBeenCalledExactlyOnceWith({ sessionId })
    await expect.poll(() => m.all(`open-session-${sessionId}`).length).toBe(0)
    mousePress(m.q(`open-session-${serviceId}`))
    await expect.poll(() => m.q('conversation-title-rename').textContent?.trim()).toBe(other.title)
  } finally {
    release()
  }

  await rename.mock.results[0]!.value
  await nextTick()
  expect(m.all(`open-session-${sessionId}`)).toHaveLength(0)
  expect(m.q('conversation-title-rename').textContent?.trim()).toBe(other.title)
})

it('reads canonical identity on selection, refreshes on work, and rereads on reopen', async () => {
  const initial: ConversationIdentity = {
    conversation: sessionId,
    address: sessionId,
    title: 'Initial profile name',
    author: null,
  }
  const service: ConversationIdentity = {
    conversation: serviceId,
    address: serviceId,
    title: 'Editorial service',
    author: { kind: 'agent', conversation: 'fictional-author' },
  }
  let primary = initial
  let serviceReading = service
  const read = vi.fn<RuntimeBridge['readConversationIdentity']>(async ({ sessionId: id }) =>
    id === sessionId ? primary : serviceReading,
  )
  window.api.runtime.readConversationIdentity = read
  const readRail = vi.fn<RuntimeBridge['readConversationIdentities']>(async ({ sessionIds }) =>
    sessionIds.map((id) => (id === sessionId ? primary : serviceReading)),
  )
  window.api.runtime.readConversationIdentities = readRail
  const m = await mountWith([row(serviceId, null), row(sessionId, task)])
  const title = () => m.all('conversation-title-rename')[0]?.textContent?.trim()
  const shownAddress = () => m.all('conversation-address')[0]?.textContent?.trim()

  await expect.poll(title).toBe('Initial profile name')
  expect(read).toHaveBeenCalledWith({ sessionId })
  expect(shownAddress()).toBe('Conversation fictional-conversation')
  expect(m.q('conversation-title').parentElement?.textContent).not.toContain('Named by you')
  await expect.poll(() => m.q(`rail-address-${sessionId}`).textContent).toBe(sessionId)
  expect(readRail).toHaveBeenLastCalledWith({ sessionIds: [sessionId, serviceId] })
  const railRow = m.q(`open-session-${sessionId}`)
  expect(railRow.querySelector('strong')?.textContent?.trim()).toBe(initial.title)
  expect(railRow.textContent).not.toContain(task.title)

  primary = { ...primary, title: 'Renamed profile fallback' }
  changed({ what: 'agents' })
  await expect.poll(title).toBe('Renamed profile fallback')
  await expect
    .poll(() => m.q(`open-session-${sessionId}`).getAttribute('aria-label'))
    .toBe('Renamed profile fallback')

  primary = { ...primary, address, title: 'First task title' }
  changed({ what: 'work' })
  await expect.poll(title).toBe('First task title')
  expect(shownAddress()).toBe('Conversation W1.1')
  expect(m.q('conversation-title').parentElement?.textContent).not.toContain('Named by you')

  primary = { ...primary, title: 'Title from another window', author: { kind: 'person' } }
  changed({ what: 'work' })
  await expect.poll(title).toBe('Title from another window')
  expect(m.q('conversation-title').parentElement?.textContent).toContain('Named by you')
  await expect.poll(() => m.q(`rail-address-${sessionId}`).textContent).toBe(address)
  await expect
    .poll(() => m.q(`open-session-${sessionId}`).getAttribute('aria-label'))
    .toBe('Title from another window')

  let settle!: (identity: ConversationIdentity | null) => void
  const stale = new Promise<ConversationIdentity | null>((resolve) => {
    settle = resolve
  })
  read.mockReturnValueOnce(stale)
  changed({ what: 'work' })
  expect(read).toHaveBeenLastCalledWith({ sessionId })
  mousePress(m.q(`open-session-${serviceId}`))
  await expect.poll(title).toBe('Editorial service')
  expect(read).toHaveBeenLastCalledWith({ sessionId: serviceId })
  expect(shownAddress()).toBe('Conversation fictional-service')
  settle({ ...primary, title: 'Obsolete first conversation reply' })
  await stale
  await nextTick()
  expect(title()).toBe('Editorial service')
  expect(m.q('conversation-title').parentElement?.textContent).not.toContain('Named by you')

  m.q('rail-away').click()
  await expect.poll(() => m.all('conversation-title-rename').length).toBe(0)
  serviceReading = { ...service, title: 'Service after reopening' }
  mousePress(m.q(`open-session-${serviceId}`))
  await expect.poll(title).toBe('Service after reopening')
  expect(read).toHaveBeenLastCalledWith({ sessionId: serviceId })
  expect(shownAddress()).toBe('Conversation fictional-service')
})

it('refreshes two listed profile names while preserving a separately saved title', async () => {
  const saved: ConversationIdentity = {
    conversation: serviceId,
    address: 'W2.2',
    title: 'Saved research title',
    author: { kind: 'person' },
  }
  const third = 'another-profile-conversation'
  let name = 'Original profile name'
  window.api.runtime.readConversationIdentity = async () => null
  window.api.runtime.readConversationIdentities = async ({ sessionIds }) =>
    sessionIds.map((id) =>
      id === serviceId
        ? saved
        : { conversation: id, address: id, title: name, author: null, profileFallback: true },
    )
  const m = await mountWith([row(third, null), row(serviceId, null), row(sessionId, null)])
  const label = (id: string) => m.q(`open-session-${id}`).getAttribute('aria-label')
  await expect
    .poll(() => [label(sessionId), label(third), label(serviceId)])
    .toEqual([name, name, saved.title])

  name = 'Renamed profile display name'
  changed({ what: 'agents' })
  await expect
    .poll(() => [label(sessionId), label(third), label(serviceId)])
    .toEqual([name, name, saved.title])
})

it('opens the selected conversation’s task section and focuses it', async () => {
  localStorage.setItem('brobot2.drawerOpen', 'false')
  localStorage.setItem('brobot2.drawerTab', 'info')
  localStorage.setItem('brobot2.cardTaskFolded', 'true')
  window.api.runtime.readConversationIdentity = vi.fn(async ({ sessionId: conversation }) => ({
    conversation,
    address,
    title: 'Review the launch',
    author: null,
  }))
  const m = await mountWith([row(sessionId, task)])
  await expect.poll(() => m.all('conversation-linked-task').length).toBe(1)
  expect(m.all('session-drawer')).toHaveLength(0)

  m.q('conversation-linked-task').click()
  await expect.poll(() => m.all('card-task').length).toBe(1)
  await expect.poll(() => m.q('card-task').dataset.folded).toBe('false')
  expect(m.q('drawer-tab-open').getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(m.q('card-task'))
  expect(m.q('conversation-pane').getAttribute('data-session-id')).toBe(sessionId)
})

const savedAt = Date.UTC(2026, 10, 10, 14, 30)

function savedTitles(
  title: string,
  ordinal: number,
  next: { generation: number; ordinal: number } | null = null,
  rowsUnread = 0,
): ConversationTitleHistory {
  return {
    kind: 'titles',
    titles: [{ title, ordinal, author: { kind: 'person' }, at: savedAt }],
    next,
    rowsUnread,
  }
}

it('reads saved titles only on demand, follows the cursor and restarts after a rebuild', async () => {
  const before = { generation: 4, ordinal: 19 }
  const beforeRebuild = { generation: 4, ordinal: 3 }
  const read = vi
    .fn<RuntimeBridge['readConversationTitleHistory']>()
    .mockResolvedValueOnce(savedTitles('Current saved title', 21, before))
    .mockResolvedValueOnce(savedTitles('Earlier saved title', 5, beforeRebuild, 1))
    .mockResolvedValueOnce({ kind: 'generation-changed' })
    .mockResolvedValueOnce(savedTitles('Title carried across rebuild', 2))
    .mockResolvedValueOnce(savedTitles('Title from the other window', 3))
  window.api.runtime.readConversationTitleHistory = read
  window.api.runtime.readConversationIdentity = vi.fn(async () => null)
  localStorage.setItem('brobot2.drawerOpen', 'true')
  localStorage.setItem('brobot2.drawerTab', 'open')
  const m = await mountWith([row(sessionId, task)])
  await expect.poll(() => m.all('conversation-title-history').length).toBe(1)
  const fallbackTitle = m.q('conversation-title').textContent?.trim()
  expect(fallbackTitle).toContain(task.title)
  expect(read).not.toHaveBeenCalled()

  const history = m.q('conversation-title-history')
  history.querySelector('summary')!.click()
  await expect.poll(() => m.all('conversation-saved-title').length).toBe(1)
  expect(read).toHaveBeenCalledExactlyOnceWith({ sessionId })
  expect(history.textContent).toContain('Current saved title')
  expect(history.textContent).toContain('Named by you')
  expect(history.querySelector('time')?.textContent).toBe(fullTime(savedAt))

  m.q('conversation-title-history-more').click()
  await expect.poll(() => m.all('conversation-saved-title').length).toBe(2)
  expect(read).toHaveBeenNthCalledWith(2, { sessionId, before })
  expect(
    m.all('conversation-saved-title').map((title) => title.querySelector('strong')?.textContent),
  ).toEqual(['Current saved title', 'Earlier saved title'])
  expect(history.textContent).toContain('1 title couldn’t be read.')

  m.q('conversation-title-history-more').click()
  await expect.poll(() => history.textContent).toContain('Title carried across rebuild')
  expect(read).toHaveBeenNthCalledWith(3, { sessionId, before: beforeRebuild })
  expect(read).toHaveBeenNthCalledWith(4, { sessionId })
  expect(history.textContent).not.toContain('Earlier saved title')
  expect(m.q('conversation-title').textContent?.trim()).toBe(fallbackTitle)

  changed({ what: 'work' })
  await expect.poll(() => history.textContent).toContain('Title from the other window')
  expect(read).toHaveBeenNthCalledWith(5, { sessionId })
  expect(history.textContent).not.toContain('Title carried across rebuild')
  expect(m.q('conversation-title').textContent?.trim()).toBe(fallbackTitle)
})

it('keeps a delayed saved-title reply out of the next conversation', async () => {
  let finish!: (history: ConversationTitleHistory) => void
  const first = new Promise<ConversationTitleHistory>((resolve) => {
    finish = resolve
  })
  const read = vi.fn<RuntimeBridge['readConversationTitleHistory']>(({ sessionId: id }) =>
    id === sessionId ? first : Promise.resolve(savedTitles('Service saved title', 1)),
  )
  window.api.runtime.readConversationTitleHistory = read
  window.api.runtime.readConversationIdentity = vi.fn(async ({ sessionId: conversation }) => ({
    conversation,
    address: conversation,
    title: conversation,
    author: null,
  }))
  const m = await mountWith([row(serviceId, task), row(sessionId, task)])
  mousePress(m.q(`open-session-${sessionId}`))
  await expect.poll(() => m.all('conversation-linked-task').length).toBe(1)
  m.q('conversation-linked-task').click()
  await expect.poll(() => m.all('conversation-title-history').length).toBe(1)
  m.q('conversation-title-history').querySelector('summary')!.click()
  await expect.poll(() => read.mock.calls.length).toBe(1)

  mousePress(m.q(`open-session-${serviceId}`))
  await expect.poll(() => m.q('conversation-pane').dataset.sessionId).toBe(serviceId)
  m.q('conversation-linked-task').click()
  await expect.poll(() => m.all('conversation-title-history').length).toBe(1)
  const history = m.q('conversation-title-history') as HTMLDetailsElement
  if (!history.open) history.querySelector('summary')!.click()
  await expect.poll(() => history.textContent).toContain('Service saved title')
  expect(read.mock.calls).toEqual([[{ sessionId }], [{ sessionId: serviceId }]])
  finish(savedTitles('Late title for the old conversation', 4))
  await first
  await nextTick()
  expect(history.textContent).not.toContain('Late title for the old conversation')
})

const taskStatusAt = Date.UTC(2026, 10, 19, 15, 35)

function heldTask(number: number, title: string): ConversationTaskPageRow {
  return {
    kind: 'held',
    piece: `fictional-task-${number}`,
    label: `W1.${number}`,
    title,
    brief: 'Keep the old invoice number visible.',
    giver: null,
    definitionOfDone: 'Reconcile the final amounts.',
    state: number === 1 ? 'waiting-on-purpose' : 'answered',
    givenAt: Date.UTC(2026, 10, 18),
    statusLine: number === 1 ? { text: 'Waiting for the archived copy.', at: taskStatusAt } : null,
  }
}

type TaskPage = Extract<ConversationTaskPageResult, { ok: true }>

function taskPage(conversation: string, partial: Partial<TaskPage> = {}): TaskPage {
  return {
    ok: true,
    conversation,
    current: heldTask(1, 'Newest open invoice task'),
    other: [],
    counts: { active: 0, open: 1, closed: 0 },
    next: null,
    rowsUnread: 0,
    ledgersSkipped: 0,
    ...partial,
  }
}

function openTaskDrawer(): void {
  localStorage.setItem('brobot2.drawerOpen', 'true')
  localStorage.setItem('brobot2.drawerTab', 'open')
}

it('pages Other tasks, then rereads Current task when its saved cursor no longer applies', async () => {
  const others = Array.from({ length: 8 }, (_, i) => heldTask(i + 2, `Earlier task ${i + 1}`))
  const counts = { active: 0, open: 1, closed: 8 }
  const root: ConversationTaskPageRow = {
    ...heldTask(1, 'Person’s original request'),
    kind: 'root',
    label: 'W1',
    piece: 'fictional-root-task',
    state: null,
    statusLine: { text: 'The original request is open.', at: taskStatusAt + 60_000 },
  }
  const read = vi
    .fn<RuntimeBridge['readConversationTasks']>()
    .mockResolvedValueOnce(
      taskPage(sessionId, { other: others.slice(0, 5), counts, next: 'more-five' }),
    )
    .mockResolvedValueOnce(
      taskPage(sessionId, { other: others.slice(5, 7), counts, next: 'more-seven' }),
    )
    .mockResolvedValueOnce({ ok: false, reason: 'invalid-cursor' })
    .mockResolvedValueOnce(
      taskPage(sessionId, { current: root, counts: null, rowsUnread: 1, other: [others[0]!] }),
    )
  window.api.runtime.readConversationTasks = read
  openTaskDrawer()
  const m = await mountWith([row(sessionId, task)])
  const currentText = () => m.all('cast-taken')[0]?.textContent
  function otherTitles() {
    const titles = m.q('cast-other').querySelectorAll('[data-cy="cast-work-said"]')
    return Array.from(titles, (element) => element.textContent?.trim())
  }
  await expect.poll(currentText).toContain('Newest open invoice task')
  expect(read).toHaveBeenCalledExactlyOnceWith({ sessionId })
  expect(currentText()).toContain('Reconcile the final amounts.')
  expect(currentText()).toContain('Keep the old invoice number visible.')
  expect(currentText()).not.toContain('Person’s original request')
  expect(m.q('card-task-status').textContent).toContain('Waiting for the archived copy.')
  expect(m.q('card-task-status').querySelector('time')?.getAttribute('title')).toBe(
    fullTime(taskStatusAt),
  )
  const disclosure = m.q('card-other-tasks') as HTMLDetailsElement
  expect(disclosure.open).toBe(false)
  const collapsedHeight = disclosure.getBoundingClientRect().height
  expect(disclosure.querySelector('summary > span')?.textContent?.trim()).toBe('8')
  disclosure.querySelector('summary')!.click()
  expect(disclosure.open).toBe(true)
  expect(disclosure.getBoundingClientRect().height).toBeGreaterThan(collapsedHeight)
  expect(otherTitles()).toEqual(others.slice(0, 5).map((item) => item.title))
  expect(m.q('card-task-counts').textContent?.trim()).toBe('0 active · 1 open · 8 closed')
  expect(m.q('card-other-tasks-more').textContent?.trim()).toBe('Show 3 more · 5 of 8')
  expect(m.q('card-tasks-all').textContent).toContain('All tasks')
  const readAll = vi.fn<RuntimeBridge['readAllConversationTasks']>().mockResolvedValue({
    ok: true,
    conversation: sessionId,
    root: null,
    tasks: [],
    counts: { all: 0, active: 0, open: 0, closed: 0 },
    matched: 0,
    newestOpenMatch: null,
    next: null,
    rowsUnread: 0,
    ledgersSkipped: 0,
  })
  window.api.runtime.readAllConversationTasks = readAll
  const popup = await allTasks(m)
  expect(popup.host.getAttribute('aria-labelledby')).toBe('all-tasks-title')
  await expect.poll(() => popup.all('all-tasks-empty').length).toBe(1)
  expect(readAll).toHaveBeenCalledExactlyOnceWith({ sessionId, filter: 'all' })
  popup.q('close-overlay').click()
  await nextTick()

  m.q('card-other-tasks-more').click()
  await expect.poll(otherTitles).toEqual(others.slice(0, 7).map((item) => item.title))
  expect(read).toHaveBeenNthCalledWith(2, { sessionId, cursor: 'more-five' })
  expect(m.q('card-other-tasks-more').textContent?.trim()).toBe('Show 1 more · 7 of 8')
  m.q('card-other-tasks-more').click()
  await expect.poll(currentText).toContain('Person’s original request')
  expect(read.mock.calls).toEqual([
    [{ sessionId }],
    [{ sessionId, cursor: 'more-five' }],
    [{ sessionId, cursor: 'more-seven' }],
    [{ sessionId }],
  ])
  expect(currentText()).not.toContain('Newest open invoice task')
  expect(otherTitles()).toEqual([others[0]!.title])
  expect(m.all('card-task-counts')).toHaveLength(0)
  expect(m.q('card-tasks-all').textContent).not.toContain('(')
  expect(m.q('cast-taken-short').textContent).toContain('1 entry unread')
  expect(m.q('card-task-status').querySelector('time')?.getAttribute('title')).toBe(
    fullTime(taskStatusAt + 60_000),
  )
})

it('ignores a former selection’s task page and refreshes the selected task on work notices', async () => {
  let finish!: (result: ConversationTaskPageResult) => void
  const old = new Promise<ConversationTaskPageResult>((resolve) => {
    finish = resolve
  })
  const selected = heldTask(1, 'Selected service task')
  const read = vi
    .fn<RuntimeBridge['readConversationTasks']>()
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce(taskPage(serviceId, { current: selected }))
    .mockResolvedValueOnce(
      taskPage(serviceId, { current: { ...selected, title: 'Refreshed service task' } }),
    )
  window.api.runtime.readConversationTasks = read
  openTaskDrawer()
  const m = await mountWith([row(serviceId, null), row(sessionId, task)])
  await expect.poll(() => read.mock.calls.length).toBe(1)
  expect(read).toHaveBeenCalledExactlyOnceWith({ sessionId })
  mousePress(m.q(`open-session-${serviceId}`))
  const currentText = () => m.all('cast-taken')[0]?.textContent
  await expect.poll(currentText).toContain('Selected service task')
  expect(read).toHaveBeenNthCalledWith(2, { sessionId: serviceId })
  finish(taskPage(sessionId))
  await old
  await nextTick()
  expect(currentText()).toContain('Selected service task')
  expect(currentText()).not.toContain('Newest open invoice task')
  changed({ what: 'work' })
  await expect.poll(currentText).toContain('Refreshed service task')
  expect(read).toHaveBeenNthCalledWith(3, { sessionId: serviceId })
})

it('draws a newly titled idle conversation from the listing on a conversations notice', async () => {
  const fallback: ConversationIdentity = {
    conversation: sessionId,
    address: 'W17',
    title: 'BroBot',
    author: null,
    profileFallback: true,
  }
  const held = { ...row(sessionId, null), profileId: 'brobot' }
  const other = { ...row('other-conversation', null), profileId: 'brobot', updatedAt: 3 }
  let listed = [other]
  window.api.runtime.listConversations = listingOf(async () => listed)
  const read = vi.fn<RuntimeBridge['readConversationIdentities']>(async ({ sessionIds }) =>
    sessionIds.includes(sessionId) ? [fallback] : [],
  )
  window.api.runtime.readConversationIdentities = read
  await page.viewport(1200, 800)
  const m = await mountWith([held])
  const title = () => m.q(`open-session-${sessionId}`).querySelector('strong')?.textContent
  const order = () =>
    [...m.q('side-rail').querySelectorAll('[data-session-id]')].map((element) =>
      element.getAttribute('data-session-id'),
    )

  // The conversation's own profile says it is a BroBot row before the listing names it, so the
  // fallback name is not drawn as its title.
  await expect.poll(title).toBe('W17')
  expect(read).toHaveBeenCalledWith({ sessionIds: [sessionId] })

  listed = [
    other,
    {
      ...held,
      updatedAt: 2,
      called: { conversation: sessionId, address: 'W17', title: 'Fictional opening', author: null },
    },
  ]
  changed({ what: 'conversations' })

  await expect.poll(order).toEqual([other.sessionId, sessionId])
  expect(title()).toBe('W17 · Fictional opening')
})

it('Back and Forward say the name a conversation has now, when it is renamed after it was left', async () => {
  const called = (title: string): ConversationIdentity => ({
    conversation: sessionId,
    address,
    title,
    author: { kind: 'agent', conversation: sessionId },
  })
  window.api.runtime.readConversationIdentity = async () => called('Garden plan')
  let listed = [{ ...row(sessionId, task), called: called('Garden plan') }]
  await page.viewport(1200, 800)
  const m = await mountWith(listed)
  window.api.runtime.listConversations = listingOf(async () => listed)
  const open = () => m.q(`open-session-${sessionId}`)
  await expect.poll(() => open().getAttribute('aria-label')).toBe('Garden plan')

  // Waiting on you stands between two visits to it, so both arrows lead there.
  m.q('rail-waiting').click()
  await expect.poll(() => m.q('nav-back').title).toContain('Back to Garden plan (')
  open().click()
  await expect.poll(() => m.q('nav-back').title).toContain('Back to Waiting on you (')
  m.q('nav-back').click()
  await expect.poll(() => m.q('nav-forward').title).toContain('Forward to Garden plan (')

  listed = [{ ...listed[0]!, called: called('Flowers for the balcony') }]
  changed({ what: 'conversations' })
  await expect.poll(() => open().getAttribute('aria-label')).toBe('Flowers for the balcony')
  expect(m.q('nav-back').title).toContain('Back to Flowers for the balcony (')
  expect(m.q('nav-forward').title).toContain('Forward to Flowers for the balcony (')
})

it.each([
  { interrupting: false, brobot: false },
  { interrupting: true, brobot: false },
  { interrupting: false, brobot: true },
  { interrupting: true, brobot: true },
])(
  'refreshes a profile fallback on delivered person input, $interrupting/$brobot',
  async ({ interrupting, brobot }) => {
    let identity: ConversationIdentity = {
      conversation: sessionId,
      address: 'W17',
      title: 'BroBot',
      author: null,
      profileFallback: true,
    }
    const read = vi.fn<RuntimeBridge['readConversationIdentity']>(async () => identity)
    const batch = vi.fn<RuntimeBridge['readConversationIdentities']>(async () => [identity])
    window.api.runtime.readConversationIdentity = read
    window.api.runtime.readConversationIdentities = batch
    const listed = { ...row(sessionId, null), profileId: brobot ? 'brobot' : 'recipe-worker' }
    const m = await mountWith([listed])
    await expect.poll(() => m.q('conversation-title').textContent?.trim()).toBe('BroBot')
    await expect
      .poll(() => m.q(`open-session-${sessionId}`).querySelector('strong')?.textContent)
      .toBe(brobot ? 'W17' : 'BroBot')
    const listeners = vi.mocked(window.api.runtime.onEvent).mock.calls.map(([listener]) => listener)
    expect(listeners.length).toBeGreaterThan(1)
    const deliver = (event: RuntimeEventMessage['event'], ordinal: number) => {
      for (const listener of listeners) listener({ sessionId, ordinal, at: Date.now(), event })
    }
    const before = read.mock.calls.length
    const beforeBatch = batch.mock.calls.length
    const beforeFiles = runtime.filesKept.mock.calls.length
    deliver(
      {
        type: 'message_queued',
        kind: 'notice',
        messageId: 'held-person-opening',
        text: 'Queued but not delivered',
      },
      0,
    )
    deliver({ type: 'user_turn', text: 'App-authored notice', attribution: 'app_authored' }, 1)
    await nextTick()
    expect(read.mock.calls).toHaveLength(before)
    expect(batch.mock.calls).toHaveLength(beforeBatch)
    identity = { ...identity, title: 'Plan the garden for spring', profileFallback: false }
    deliver(
      {
        type: 'user_turn',
        text: 'Plan the garden for spring\nConsider the shade.',
        humanInitiated: true,
        askedForTheStop: interrupting ? true : undefined,
      },
      2,
    )
    await expect.poll(() => m.q('conversation-title').textContent?.trim()).toBe(identity.title)
    await expect
      .poll(() => m.q(`open-session-${sessionId}`).querySelector('strong')?.textContent)
      .toBe(brobot ? `W17 · ${identity.title}` : identity.title)
    if (brobot) expect(m.all(`rail-address-${sessionId}`)).toHaveLength(0)
    else expect(m.q(`rail-address-${sessionId}`).textContent).toBe('W17')
    expect(m.all(`session-opening-${sessionId}`)).toHaveLength(0)
    expect(runtime.filesKept.mock.calls).toHaveLength(beforeFiles)
    expect(
      [...m.q(`open-session-${sessionId}`).querySelector('.rail-copy')!.children].map(
        ({ tagName }) => tagName,
      ),
    ).toEqual(brobot ? ['STRONG', 'SMALL'] : ['STRONG', 'SMALL', 'SMALL'])
  },
)

it('the palette row, its Export detail and the Back name say the saved title', async () => {
  const saved: ConversationIdentity = {
    conversation: sessionId,
    address,
    title: 'Garden plan for spring',
    author: { kind: 'person' },
  }
  window.api.runtime.readConversationIdentity = async () => saved
  // The listing carries the saved title: the palette, Export and Back read none of their own.
  const readTitles = vi.fn<RuntimeBridge['readConversationIdentities']>(async () => [])
  window.api.runtime.readConversationIdentities = readTitles
  await page.viewport(1200, 800)
  const m = await mountWith([{ ...row(sessionId, task), called: saved }])
  await expect
    .poll(() => m.q(`open-session-${sessionId}`).getAttribute('aria-label'))
    .toBe(saved.title)
  // An open conversation drawn before the listing answers may be read once; nothing after.
  const readsBefore = readTitles.mock.calls.length

  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
  )
  // The palette is drawn over the whole window, outside the screen's own element.
  const said = (cy: string) => () => document.querySelector(`[data-cy="${cy}"]`)?.textContent ?? ''
  await expect.poll(said(`palette-row-open-${sessionId}`)).toContain(saved.title)
  expect(said(`palette-row-open-${sessionId}`)()).not.toContain(task.title)
  // The export rows wait for the footer's Export.
  document.querySelector<HTMLElement>('[data-cy="palette-export"]')?.click()
  await expect.poll(said('palette-row-this-export-native')).toContain(saved.title)
  expect(said('palette-row-this-export-native')()).not.toContain(task.title)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await expect.poll(() => document.querySelector('[data-cy="palette-panel"]')).toBeNull()

  // With its rail section folded the rail no longer reads it; Back still names its saved title.
  const section = m.q(`open-session-${sessionId}`).closest('[data-cy^="rail-section-"]')
  const key = section?.getAttribute('data-cy')?.replace('rail-section-', '')
  m.q(`rail-toggle-${String(key)}`).click()
  await nextTick()
  // As by a mouse: a press by the keyboard moves the focus later, which can reach the next test.
  mousePress(m.q('rail-waiting'))
  await expect.poll(() => m.q('nav-back').title).toContain(`Back to ${saved.title} (`)
  expect(readTitles).toHaveBeenCalledTimes(readsBefore)
})

/** Two conversations with a goal each, and what the agents write into them. */
async function editingAGoal() {
  const goals = new Map<string, string>([
    [sessionId, 'Keep the pace.'],
    [serviceId, 'Answer every order.'],
  ])
  window.api.runtime.readConversationTasks = async ({ sessionId: id }) => {
    const text = goals.get(id)
    const by = text?.startsWith('The agent') ? 'agent' : 'person'
    return taskPage(id, text === undefined ? {} : { currentRules: { text, by, at: 1 } })
  }
  const save = vi.fn<RuntimeBridge['setCurrentRules']>(async () => ({ ok: true }))
  window.api.runtime.setCurrentRules = save
  const drafts = recordDraftSaves()
  openTaskDrawer()
  const rows = [row(sessionId, task), row(serviceId, task)]
  const m = await mountWith(rows)
  mousePress(m.q(`open-session-${sessionId}`))
  await expect.poll(() => m.all('card-rules-text')[0]?.textContent).toBe('Keep the pace.')
  m.q('card-rules-edit').click()
  await expect.poll(() => m.all('card-rules-input').length).toBe(1)
  const box = m.q('card-rules-input') as HTMLTextAreaElement
  box.value = 'Finish the launch li'
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return { m, goals, save, drafts, rows }
}
const goalBox = (m: Mounted) => (m.all('card-rules-input')[0] as HTMLTextAreaElement)?.value

it('keeps a half-typed goal while the agent writes or clears its own, until it is saved', async () => {
  const { m, goals, save } = await editingAGoal()
  goals.set(sessionId, 'The agent wrote this meanwhile, at some length.')
  changed({ what: 'work' })
  await expect.poll(() => m.q('card-rules-changed').textContent).toContain('Set by the agent')
  expect(goalBox(m)).toBe('Finish the launch li')
  goals.delete(sessionId)
  changed({ what: 'work' })
  await expect.poll(() => m.all('card-rules-changed').length).toBe(0)
  expect(goalBox(m)).toBe('Finish the launch li')
  m.q('card-rules-save').click()
  await expect.poll(() => m.all('card-rules-input').length).toBe(0)
  expect(save).toHaveBeenCalledExactlyOnceWith({
    conversation: sessionId,
    text: 'Finish the launch li',
  })
})

it('keeps a half-typed goal on another tab and in another conversation, until it is cancelled', async () => {
  const { m, save } = await editingAGoal()
  m.q('drawer-tab-work').click()
  await expect.poll(() => m.all('card-rules').length).toBe(0)
  m.q('drawer-tab-open').click()
  await expect.poll(() => goalBox(m)).toBe('Finish the launch li')

  mousePress(m.q(`open-session-${serviceId}`))
  await expect.poll(() => m.all('card-rules-text')[0]?.textContent).toBe('Answer every order.')
  expect(m.all('card-rules-input')).toHaveLength(0)
  mousePress(m.q(`open-session-${sessionId}`))
  await expect.poll(() => goalBox(m)).toBe('Finish the launch li')

  const cancel = [...m.q('card-rules').querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Cancel',
  )!
  cancel.click()
  await expect.poll(() => m.all('card-rules-text')[0]?.textContent).toBe('Keep the pace.')
  m.q('drawer-tab-work').click()
  await expect.poll(() => m.all('card-rules').length).toBe(0)
  m.q('drawer-tab-open').click()
  await expect.poll(() => m.all('card-rules-text')[0]?.textContent).toBe('Keep the pace.')
  expect(m.all('card-rules-input')).toHaveLength(0)
  expect(save).not.toHaveBeenCalled()
})

it('has a half-typed goal again after a restart', async () => {
  const { m, drafts, rows } = await editingAGoal()
  drafts.lastSave()
  await nextTick()
  const onFile = drafts.onFile()
  expect(onFile.map(({ text }) => text)).toEqual(['Finish the launch li'])
  m.unmount()
  const again = await mountWith(rows, onFile)
  mousePress(again.q(`open-session-${sessionId}`))
  await expect.poll(() => goalBox(again)).toBe('Finish the launch li')
})
