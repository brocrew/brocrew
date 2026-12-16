import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import { DEFAULT_PROFILE_ID, type CreateSessionInput } from '../../src/shared/runtime-ipc'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, unmountAll } from './harness'
import { listsWithLastPick } from './provider-launch.fixture'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'

const originalApi = window.api
afterEach(() => {
  unmountAll()
  window.api = originalApi
})
const row = (
  id: string,
  title: string,
  at: number,
  identity = DEFAULT_PROFILE_ID,
): ListedConversation => ({
  sessionId: id,
  label: 'BroBot',
  identity,
  provider: 'claude',
  place: null,
  state: { is: 'idle' },
  named: { label: 'Notes', title },
  inAnotherWindow: false,
  updatedAt: at,
})
function open(
  recent: ListedConversation[] | null,
  draft = '',
  extra: Record<string, unknown> = {},
) {
  const text = ref(draft),
    opened: string[] = []
  const wrapper = defineComponent({
    setup: () => () =>
      h(NewConversation, {
        recent,
        draft: text.value,
        busy: false,
        error: null,

        handing: createAttachmentBook().handing(NEW_CONVERSATION),
        defaultProvider: 'claude',
        defaultApprovalMode: 'ask',
        capabilities: CAPABILITY_FIXTURE,
        choices: NO_LAUNCH_CHOICES,
        'onUpdate:draft': (value: string) => {
          text.value = value
        },
        onOpen: (id: string) => opened.push(id),
        ...extra,
      }),
  })
  return { m: mount(wrapper, {}, { width: 1180, height: 900 }), text, opened }
}
const order = (host: HTMLElement) =>
  [...host.querySelectorAll('.recent-card')].map((e) => e.getAttribute('data-cy'))
it('shows only BroBot, newest first, limited to six without changing the source list', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(String(i), `Title ${i}`, i + 1))
  const { m } = open([...rows, row('other', 'Other agent', 50, 'designer')])
  await nextTick()
  expect(order(m.host)).toEqual(
    ['7', '6', '5', '4', '3', '2'].map((id) => `recent-conversation-${id}`),
  )
  expect(rows.map((r) => r.sessionId)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7'])
})
it('ranks accent- and case-insensitive typed words before recency and opens that exact conversation', async () => {
  const { m, text, opened } = open([
    row('new', 'Release review', 30),
    row('old', 'Café MENU planning', 10),
    row('half', 'Menu labels', 20),
  ])
  await nextTick()
  const field = m.q('prompt-input') as HTMLTextAreaElement
  field.value = 'CAFE menu'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(order(m.host)).toEqual(['old', 'half', 'new'].map((id) => `recent-conversation-${id}`))
  m.q('recent-conversation-old').focus()
  expect(document.activeElement).toBe(m.q('recent-conversation-old'))
  m.q('recent-conversation-old').click()
  expect(opened).toEqual(['old'])
  expect(text.value).toBe('CAFE menu')
})
it('searches every held title before limiting the results and counts each word once', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(String(i), 'Other', i + 1))
  const { m } = open(
    [...rows, row('match', 'Café planning', 0), row('partial', 'Planning', 20)],
    'cafe cafe planning',
  )
  await nextTick()
  expect(order(m.host)[0]).toBe('recent-conversation-match')
  expect(order(m.host)[1]).toBe('recent-conversation-partial')
  expect(order(m.host)).toHaveLength(6)
})
it('retains recent cards for an unmatched query and restores recency when cleared', async () => {
  const { m, text } = open([row('old', 'Café', 1), row('new', 'Review', 2)], 'cafe')
  await nextTick()
  expect(order(m.host)[0]).toBe('recent-conversation-old')
  text.value = 'unmatched'
  await nextTick()
  expect(order(m.host)[0]).toBe('recent-conversation-new')
  expect(m.host.querySelectorAll('.recent-card .bb-chip')).toHaveLength(0)
  text.value = ''
  await nextTick()
  expect(order(m.host)[0]).toBe('recent-conversation-new')
})
it('keeps loading distinct from an empty list and a list containing only other agents', async () => {
  const loading = open(null)
  await nextTick()
  expect(loading.m.q('recent-loading').textContent).toContain('Loading')
  loading.m.unmount()
  for (const rows of [[], [row('other', 'Other', 1, 'designer')]]) {
    const empty = open(rows)
    await nextTick()
    expect(empty.m.q('recent-empty').textContent).toContain('No conversations yet.')
    empty.m.unmount()
  }
})
it('uses the existing state wording and discloses another window', async () => {
  const r = { ...row('away', 'Review', 1), inAnotherWindow: true }
  const { m } = open([r])
  await nextTick()
  expect(m.q('recent-conversation-away').textContent).toContain('idle')
  expect(m.q('recent-conversation-away').textContent).toMatch(/open in another window/i)
})

function beforeSend(m: ReturnType<typeof mount>, notice: HTMLElement): void {
  const send = m.q('send-prompt')
  expect(notice.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(notice.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    send.getBoundingClientRect().top,
  )
  expect(notice.closest('[role="alert"]')).not.toBeNull()
}
it('puts a missing program notice above send and announces it', async () => {
  const { m } = open([], 'Start a plan', {
    programs: {
      claude: {
        standing: 'missing',
        from: null,
        path: null,
        version: null,
        tested: { oldest: '2.1.257', newest: '2.1.290' },
        said: 'Claude Code was not found.',
        help: { label: 'Install Claude Code', url: 'https://code.claude.com/docs/en/setup' },
      },
    },
  })
  await nextTick()
  beforeSend(m, m.q('launch-program'))
})
it('puts a refused launch or key reason above send and announces it', async () => {
  const { m } = open([], 'Start a plan', { error: 'The saved API key was refused.' })
  await nextTick()
  beforeSend(m, m.q('command-error'))
})
it('puts the sign-in remedy above send after a sign-in refusal', async () => {
  window.api = {
    runtime: {
      checkProviderAuth: async () => ({
        state: 'absent',
        reason: 'Sign in before continuing.',
        why: 'no-login',
      }),
    },
  } as never
  const busy = ref(false),
    error = ref<string | null>(null),
    text = ref('Start a plan')
  const handing = createAttachmentBook().handing(NEW_CONVERSATION)
  const lists = listsWithLastPick('claude')
  const start = vi.fn<(input: CreateSessionInput) => void>(() => {
    busy.value = true
  })
  const wrapper = defineComponent({
    setup: () => () =>
      h(NewConversation, {
        busy: busy.value,
        error: error.value,
        refusedAs: 'sign-in',

        draft: text.value,
        handing,
        lists,
        recent: [],
        defaultProvider: 'claude',
        defaultApprovalMode: 'ask',
        approvalDefaultChosen: true,
        capabilities: CAPABILITY_FIXTURE,
        choices: NO_LAUNCH_CHOICES,
        onStart: start,
        'onUpdate:draft': (value: string) => {
          text.value = value
        },
      }),
  })
  const m = mount(wrapper, {}, { width: 1180, height: 900 })
  const send = m.q('send-prompt') as HTMLButtonElement
  await expect.poll(() => send.disabled).toBe(false)
  send.click()
  await nextTick()
  expect(busy.value).toBe(true)
  expect(start).toHaveBeenCalledTimes(1)
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    provider: 'claude',
    connectionId: 'claude:sign-in',
    model: 'fictional-saved-model',
  })
  error.value = 'Sign in before continuing.'
  busy.value = false
  await expect.poll(() => m.host.querySelector('[data-cy="sign-in-panel"]')).not.toBeNull()
  beforeSend(m, m.q('sign-in-panel'))
})
it('a recent row keeps counting its age while the front door stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  try {
    const drawn = Date.UTC(2026, 11, 14, 7, 43, 55)
    vi.setSystemTime(drawn)
    const { m } = open([row('asked', 'Which fruit', drawn - 23_000)])
    await nextTick()
    const age = () => m.q('recent-conversation-asked').querySelector('time')?.textContent
    expect(age()).toBe('23s ago')
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    await nextTick()
    // The shared clock ticks on the minute: the last tick was 07:52:00, 8m28s after the record.
    expect(age()).toBe('8m ago')
  } finally {
    vi.useRealTimers()
  }
})

it('says stalled work where the picker would say idle, in the row and its label', async () => {
  const stalled: ListedConversation = { ...row('held', 'Held work', 5), work: { state: 'stalled' } }
  const { m } = open([stalled, row('plain', 'Plain', 4)])
  await nextTick()
  const card = m.q('recent-conversation-held')
  expect(card.getAttribute('aria-label')).toContain('not being worked on')
  expect(card.textContent).toContain('not being worked on')
  const plain = m.q('recent-conversation-plain')
  expect(plain.getAttribute('aria-label')).toContain('idle')
  expect(plain.textContent).not.toContain('not being worked on')
})

it('a renamed conversation shows its saved title, and a later rename reaches the card', async () => {
  let saved = 'Bakery launch plan'
  const facts = screenFacts()
  facts.update({
    readIdentities: async ({ sessionIds }) =>
      sessionIds.map((conversation) => ({
        conversation,
        address: 'W7',
        title: saved,
        author: { kind: 'person' as const },
      })),
    identityRevision: 0,
  })
  try {
    const { m } = open([row('renamed', 'Old work title', 1)])
    const card = () => m.q('recent-conversation-renamed')
    await expect.poll(() => card().textContent).toContain('Bakery launch plan')
    expect(card().textContent).not.toContain('Old work title')
    expect(card().getAttribute('aria-label')).toContain('Bakery launch plan')
    saved = 'Bakery opening week'
    facts.update({ identityRevision: 1 })
    await expect.poll(() => card().textContent).toContain('Bakery opening week')
  } finally {
    facts.release()
  }
})

it('a typed word that only the work title matches does not keep the cards trading places', async () => {
  const rows = [
    ...Array.from({ length: 6 }, (_, i) => row(String(i), `Other ${i}`, i + 10)),
    row('renamed', 'Garden ideas', 1),
  ]
  const saved = new Map([['renamed', 'Kitchen plan']])
  let reads = 0
  const facts = screenFacts()
  facts.update({
    readIdentities: async ({ sessionIds }) => {
      reads += 1
      return sessionIds.map((conversation) => ({
        conversation,
        address: 'W7',
        title: saved.get(conversation) ?? `Saved ${conversation}`,
        author: null,
      }))
    },
    identityRevision: 0,
  })
  try {
    const { m } = open(rows, 'garden')
    await expect.poll(() => order(m.host)).not.toContain('recent-conversation-renamed')
    const settled = reads
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(reads).toBe(settled)
    expect(order(m.host)).not.toContain('recent-conversation-renamed')
  } finally {
    facts.release()
  }
})

it('an older conversation that only its saved title matches ranks first', async () => {
  const rows = [
    ...Array.from({ length: 6 }, (_, i) => row(String(i), `Other ${i}`, i + 10)),
    row('quiet', 'Old notes', 1),
  ]
  const facts = screenFacts()
  facts.update({
    readIdentities: async ({ sessionIds }) =>
      sessionIds.map((conversation) => ({
        conversation,
        address: 'W7',
        title: conversation === 'quiet' ? 'Kitchen plan' : `Saved ${conversation}`,
        author: null,
      })),
    identityRevision: 0,
  })
  try {
    const { m } = open(rows, 'kitchen')
    await expect.poll(() => order(m.host)[0]).toBe('recent-conversation-quiet')
    expect(m.q('recent-conversation-quiet').textContent).toContain('Kitchen plan')
  } finally {
    facts.release()
  }
})
