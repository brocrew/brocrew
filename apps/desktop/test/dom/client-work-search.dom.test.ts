import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { h, nextTick, ref } from 'vue'
import type { ClientSessionApi } from '../../src/shared/client-session-api'
import type { WorkSearchHit, WorkSearchPage, WorkSearchResult } from '../../src/shared/work-search'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { sessionClientView } from '../lib/session-client-view'
import WorkSearch from '../../src/renderer/src/components/WorkSearch.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { mount, unmountAll } from './harness'

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    get() {
      throw new Error('Work search must use the injected session capability')
    },
  })
})
afterEach(() => {
  unmountAll()
  screenFacts().update({ goTo: null })
  Reflect.deleteProperty(window, 'api')
})

const empty: WorkSearchResult = {
  ok: true,
  page: {
    hits: [],
    searched: 1,
    rows_unread: 0,
    ledgers_skipped: 0,
    complete: true,
    next_cursor: null,
  },
}

function screen(initial?: Partial<ClientSessionApi>) {
  let selected = initial
  const capability = vi.fn(() => selected as ClientSessionApi | undefined)
  const conversation = ref('fern-one')
  const view = mount(
    sessionClientView(
      CLIENT_PROVIDERS,
      capability,
      () => () => h(WorkSearch, { conversation: conversation.value }),
    ),
    {},
    { width: 700, height: 700 },
  )
  return {
    view,
    capability,
    conversation,
    select: (next: Partial<ClientSessionApi>) => (selected = next),
  }
}

async function open(view: ReturnType<typeof screen>['view']) {
  view.q('work-search-open').click()
  await nextTick()
}

it('captures the ancestor capability once and keeps the receiver while reading the current conversation on each search', async () => {
  const transport = {
    marker: 'fern',
    searchWork: vi.fn<ClientSessionApi['searchWork']>(function (this: { marker: string }) {
      expect(this.marker).toBe('fern')
      return Promise.resolve(empty)
    }),
  }
  const original = transport.searchWork
  const mounted = screen(transport)
  expect(mounted.capability).toHaveBeenCalledTimes(1)
  expect(original).not.toHaveBeenCalled()
  await open(mounted.view)
  mounted.view.q('work-search-submit').click()
  await vi.waitFor(() => expect(mounted.view.all('work-search-empty')).toHaveLength(1))
  expect(original).toHaveBeenCalledExactlyOnceWith({
    conversation: 'fern-one',
    query: { scope: 'this-conversation', words: '', limit: 20 },
  })
  expect(mounted.view.q('work-search-empty').textContent).toBe('No matches in the work searched.')
  mounted.conversation.value = 'fern-two'
  await nextTick()
  expect(mounted.view.all('work-search')).toHaveLength(0)
  await open(mounted.view)
  mounted.view.q('work-search-submit').click()
  await vi.waitFor(() => expect(original).toHaveBeenCalledTimes(2))
  expect(original.mock.calls[1]?.[0].conversation).toBe('fern-two')
  expect(mounted.capability).toHaveBeenCalledTimes(1)
})

it('rejects an invalid query before calling the captured operation', async () => {
  const searchWork = vi.fn<ClientSessionApi['searchWork']>()
  const { view } = screen({ searchWork })
  await open(view)
  const input = view.q('work-search-words') as HTMLInputElement
  input.value = Array.from({ length: 21 }, () => 'word').join(' ')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  view.q('work-search-submit').click()
  await vi.waitFor(() => expect(view.all('work-search-failure')).toHaveLength(1))
  expect(view.q('work-search-failure').textContent).toBe(
    'Use listed filters, up to 20 words, and a limit of 1–50.',
  )
  expect(searchWork).not.toHaveBeenCalled()
})

it.each(['throw', 'reject'] as const)(
  'keeps the existing dialog failure behavior for a captured %s',
  async (kind) => {
    const failure = new Error('Fictional work reader failed')
    const searchWork = vi.fn<ClientSessionApi['searchWork']>(() => {
      if (kind === 'throw') throw failure
      return Promise.reject(failure)
    })
    const { view } = screen({ searchWork })
    await open(view)
    view.q('work-search-submit').click()
    await vi.waitFor(() => expect(view.all('work-search-failure')).toHaveLength(1))
    expect(view.q('work-search-failure').textContent).toBe(
      'Work search failed to read the work. Try again.',
    )
    expect(view.q('work-search-submit').hasAttribute('disabled')).toBe(false)
    expect(searchWork).toHaveBeenCalledTimes(1)
  },
)

it('ignores a pending response after the conversation closes the dialog, then uses the new conversation', async () => {
  let answer!: (result: WorkSearchResult) => void
  const searchWork = vi.fn<ClientSessionApi['searchWork']>(
    () => new Promise((resolve) => (answer = resolve)),
  )
  const mounted = screen({ searchWork })
  await open(mounted.view)
  mounted.view.q('work-search-submit').click()
  expect(searchWork).toHaveBeenCalledTimes(1)
  mounted.conversation.value = 'fern-two'
  await nextTick()
  await open(mounted.view)
  answer(empty)
  await nextTick()
  expect(mounted.view.all('work-search-empty')).toHaveLength(0)
  expect(mounted.view.all('work-search-failure')).toHaveLength(0)
  mounted.view.q('work-search-submit').click()
  expect(searchWork.mock.calls[1]?.[0].conversation).toBe('fern-two')
  answer({ ok: false, reason: 'busy' })
  await vi.waitFor(() => expect(mounted.view.all('work-search-failure')).toHaveLength(1))
  expect(mounted.view.q('work-search-failure').textContent).toBe(
    'Work search is busy with other searches. Try again in a moment.',
  )
})

it('opens in the shared list frame with the field ready: Enter searches, and × closes it', async () => {
  const searchWork = vi.fn<ClientSessionApi['searchWork']>(async () => empty)
  const { view } = screen({ searchWork })
  await open(view)
  const dialog = view.q('work-search')
  expect(dialog.classList).toContain('list-dialog')
  await vi.waitFor(() => expect(document.activeElement).toBe(view.q('work-search-words')))
  await userEvent.keyboard('bread{Enter}')
  await vi.waitFor(() => expect(view.all('work-search-empty')).toHaveLength(1))
  expect(searchWork.mock.calls[0]?.[0].query.words).toBe('bread')
  dialog.querySelector<HTMLButtonElement>('.list-head button')!.click()
  await nextTick()
  expect(view.all('work-search')).toHaveLength(0)
})

it('keeps a long code line inside its own block, and opens the conversation of a hit', async () => {
  const hit: WorkSearchHit = {
    kind: 'piece',
    piece: 'work_bread',
    label: 'W1.1',
    title: 'Bread prices',
    given_at: 1,
    definition_of_done: null,
    state: 'working',
    owner: { conversation: 'fern-one', name: 'Fern', profile: null },
    giver: null,
    result: { outcome: 'done', summary: `\`\`\`\n${'x'.repeat(150)}\n\`\`\`` },
    status: null,
    resource_ids: { brief: [], result: [], attachments: [], working: [] },
    clipped: { title: false, result: false, status: false },
    resources_omitted: 0,
  }
  const page: WorkSearchPage = {
    hits: [
      {
        conversation: 'fern-one',
        title: 'Bread prices',
        line: 'conversation W1.1 · Bread prices',
        address: 'W1.1',
        profile: null,
        last_active_at: 1,
        status: null,
        matched_tasks: [hit],
        tasks_omitted: 0,
      },
    ],
    searched: 1,
    rows_unread: 0,
    ledgers_skipped: 0,
    complete: true,
    next_cursor: null,
  }
  const { view } = screen({ searchWork: async () => ({ ok: true, page }) })
  await open(view)
  view.q('work-search-submit').click()
  await vi.waitFor(() => expect(view.all('work-search-hit')).toHaveLength(1))
  const body = view.q('work-search').querySelector<HTMLElement>('.list-body')!
  const code = view.q('work-search-hit').querySelector<HTMLElement>('pre')!
  expect(body.scrollWidth).toBe(body.clientWidth)
  expect(code.scrollWidth).toBeGreaterThan(code.clientWidth)

  // A press on what was found shows its conversation, and the search is done.
  const goTo = vi.fn()
  screenFacts().update({ goTo })
  await nextTick()
  view.q('work-search-hit').click()
  await nextTick()
  expect(goTo.mock.calls).toEqual([['fern-one', 'conversation']])
  expect(view.all('work-search')).toHaveLength(0)
})
