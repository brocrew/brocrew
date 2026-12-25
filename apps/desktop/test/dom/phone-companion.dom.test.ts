import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import { phoneConversationRows, phoneWorkerRows } from './phone-conversation-rows'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll, paneProps, record } from './harness'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { throughTheClient } from './through-the-client'
import { noPhoneList, phoneAgentsOpen } from './phone-agents-open'
import { provideMainTab, type MainTab } from '../../src/renderer/src/composables/useMainTab'
import type { ReadConversationIdentities } from '../../src/renderer/src/composables/useConversationIdentities'

afterEach(() => {
  unmountAll()
  noPhoneList()
})

const row = { ...phoneConversationRows(1)[0]!, named: { label: 'W5', title: 'Illustration notes' } }

const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })

const readyPhoneProps = () => ({
  mac: 'Mac',
  coverageComplete: true,
  minute: 0,
  waitingCount: 0,
  conversationReady: true,
})

it('keeps how long ago on the line, as a phone has no hover', async () => {
  localStorage.clear()
  const m = mount(
    throughTheClient(PhoneCompanion, { processMemory: async () => null }),
    {
      ...readyPhoneProps(),
      connected: true,
      minute: 10 * 60_000,
      conversations: phoneWorkerRows(),
      conversation: null,
      readIdentities: async ({ sessionIds }: Parameters<ReadConversationIdentities>[0]) =>
        sessionIds.map((conversation) => ({
          conversation,
          address: 'W6',
          title: 'Worker notes',
          author: null,
        })),
    },
    { width: 390, height: 844 },
  )
  await expect.poll(() => m.all('rail-profile-worker-1').length).toBe(1)
  expect(m.q('rail-profile-worker-1').closest('small')!.textContent).toContain('10m ago')
})

it('reads the canonical titles for the list, and rereads a changed title', async () => {
  localStorage.clear()
  const identityRevision = ref(0)
  const recent = phoneConversationRows(20)
  let title = 'Garden notes'
  const readIdentities = vi.fn<ReadConversationIdentities>(async ({ sessionIds }) =>
    sessionIds.map((conversation) => ({
      conversation,
      address: 'W5',
      title,
      author: { kind: 'person' as const },
    })),
  )
  const m = mount(
    throughTheClient(
      defineComponent({
        setup: () => () =>
          h(PhoneCompanion, {
            ...readyPhoneProps(),
            connected: true,
            conversations: [row, ...recent],
            conversation: null,
            readIdentities,
            identityRevision: identityRevision.value,
          }),
      }),
      { processMemory: async () => null },
    ),
    {},
    { width: 390, height: 844 },
  )
  const listTitle = () =>
    m.host.querySelector('[data-screen="conversations"] .conversation-row strong')?.textContent
  await expect.poll(listTitle).toBe(title)
  // The row says its address and who named it, as the Mac's rail row does.
  expect(m.q(`rail-address-${row.sessionId}`).textContent).toBe('W5')
  expect(m.host.textContent).toContain('Named by you')
  title = 'Garden notes for spring'
  identityRevision.value += 1
  await expect.poll(listTitle).toBe(title)
})

it.each([320, 430])('uses the shared row and injected memory read at %i px', async (width) => {
  localStorage.clear()
  const connected = ref(true)
  const coverageComplete = ref(false)
  const rows = [row, ...phoneWorkerRows()]
  const processMemory = vi.fn(async () => ({
    conversations: rows.map((one) => ({ conversation: one.sessionId, bytes: 314 * 1024 ** 2 })),
  }))
  const opened = vi.fn()
  phoneAgentsOpen(rows)
  const host = mount(
    throughTheClient(
      defineComponent({
        setup() {
          const selected = ref<string | null>(null)
          return () =>
            h(
              PhoneCompanion,
              {
                mac: 'Studio Mac',
                connected: connected.value,
                coverageComplete: coverageComplete.value,
                minute: 0,
                waitingCount: 1,
                conversations: rows,
                conversation: selected.value,
                onOpen(id: string) {
                  selected.value = id
                  opened(id)
                },
              },
              {
                waiting: () => h('h1', 'Waiting on you'),
                conversation: () => h('textarea', { 'aria-label': 'Draft' }),
              },
            )
        },
      }),
      { processMemory },
    ),
    {},
    { width },
  ).host

  const click = async (selector: string): Promise<void> => {
    host.querySelector<HTMLElement>(selector)!.click()
    await settle()
  }
  // Back is the browser's own history step, which lands a task later.
  const back = async (press: () => Promise<void> | void): Promise<void> => {
    const popped = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
    await press()
    await popped
    await settle()
  }
  const list = '[aria-label="Conversations"]'
  const pane = '[aria-label="Conversation"]'
  const status = '[aria-label="Status"]'

  await click('nav button:last-child')
  expect(host.querySelector(`${list} .conversation-row strong`)?.textContent).toBe(
    'W5 · Illustration notes',
  )
  // A worker is drawn by its name and its work, as the Mac's rail draws it.
  const workers = [...host.querySelectorAll(`${list} .conversation-row`)].filter((one) =>
    one.textContent?.includes('Worker'),
  )
  expect(workers.map((one) => one.querySelector('strong')?.textContent)).toEqual([
    'Worker · W6',
    'Worker (2)',
  ])
  expect(host.querySelector(`${list} [data-cy="rail-count-recent"]`)?.textContent).toBe('3 shown')
  coverageComplete.value = true
  await nextTick()
  expect(host.querySelector(`${list} [data-cy="rail-count-recent"]`)?.textContent).toBe('3 of 3')
  expect(host.querySelector(`${list} .rail-group`)).not.toBeNull()
  expect(host.querySelector(`${list} .phone-title`)).toBeNull()
  expect(host.querySelector('[data-screen="waiting"] .phone-title')).toBeNull()
  expect(host.querySelector('.phone-connection')).toBeNull()
  for (const selector of ['.phone-head', '.phone-tabs', '.phone-new']) {
    const height = host.querySelector(selector)!.getBoundingClientRect().height
    expect(height).toBeGreaterThanOrEqual(44)
    expect(height).toBeLessThanOrEqual(45)
  }
  await click(`${list} [data-cy="rail-toggle-recent"]`)
  expect(host.querySelector(`${list} [role="button"]`)).toBeNull()
  await click(`${list} [data-cy="rail-toggle-recent"]`)
  host.querySelector<HTMLElement>(`${list} [role="button"]`)!.focus()
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(opened).toHaveBeenCalledExactlyOnceWith(row.sessionId)
  const draft = host.querySelector<HTMLTextAreaElement>('textarea')!
  draft.value = 'Keep this draft'
  await back(() => click(`${pane} button`))
  await click(`${list} [role="button"]`)
  expect(host.querySelector('textarea')).toBe(draft)
  expect(draft.value).toBe('Keep this draft')

  await back(() => click(`${pane} button`))
  await click('.phone-status-link')
  expect(processMemory).toHaveBeenCalledTimes(1)
  expect([...host.querySelectorAll(`${status} dd`)].map((dd) => dd.textContent)).toEqual([
    '3',
    '942 MB',
  ])
  // Each agent row names its agent as the Mac's panel does, from the same listed rows.
  expect([...host.querySelectorAll(`${status} .who strong`)].map((who) => who.textContent)).toEqual(
    rows.map((one) => one.label),
  )
  const shell = host.querySelector<HTMLElement>('.phone-companion')!
  expect(shell.scrollWidth).toBeLessThanOrEqual(width)
  await back(() => click(`${status} button`))
  expect((host.querySelector(list) as HTMLElement).style.display).not.toBe('none')
  await click(`${list} [role="button"]`)

  connected.value = false
  await nextTick()
  const stale = host.querySelector<HTMLElement>('.phone-stale')!
  expect(stale.textContent).toContain('Not connected.')
  // The whole line fits a narrow phone and pushes the page down rather than covering it.
  expect(stale.scrollWidth).toBeLessThanOrEqual(stale.clientWidth)
  expect(shell.scrollWidth).toBeLessThanOrEqual(width)
  expect(host.querySelector('.phone-pages')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    stale.getBoundingClientRect().bottom,
  )
  draft.focus()
  expect(document.activeElement).not.toBe(draft)
  await back(() =>
    page
      .getByRole('region', { name: 'Conversation', exact: true })
      .getByRole('button', { name: 'Back' })
      .click(),
  )
  await page.getByRole('button', { name: '3 working', exact: true }).click()
  await back(() =>
    page.getByRole('region', { name: 'Status' }).getByRole('button', { name: 'Back' }).click(),
  )
  expect((host.querySelector(list) as HTMLElement).style.display).not.toBe('none')
  const staleRow = host.querySelector<HTMLElement>(`${list} [role="button"]`)!
  expect(staleRow.closest('.phone-page[inert]')).toBeNull()
  staleRow.focus()
  expect(document.activeElement).not.toBe(staleRow)
  await userEvent.keyboard('{Enter}')
  expect(opened).toHaveBeenCalledTimes(3)
})

it.each(['files', 'graph'] as const)(
  'pages the shared group and shows the transcript despite a saved %s tab',
  async (saved) => {
    const savedTab = ref<MainTab>(saved)
    localStorage.clear()
    const conversations = phoneConversationRows(20)
    const host = mount(
      throughTheClient(
        defineComponent({
          setup() {
            provideMainTab(savedTab)
            const selected = ref<string | null>(null)
            return () =>
              h(
                PhoneCompanion,
                {
                  ...readyPhoneProps(),
                  connected: true,
                  conversations,
                  conversation: selected.value,
                  onOpen: (id: string) => {
                    selected.value = id
                  },
                },
                {
                  conversation: ({ back }: { back: () => void }) =>
                    h(
                      ConversationPane,
                      paneProps({
                        record: record([]),
                        desktopActions: false,
                        goBack: back,
                        touch: true,
                        drawerOpen: false,
                      }),
                    ),
                },
              )
          },
        }),
        { processMemory: async () => null },
      ),
      {},
      { width: 390, height: 844 },
    ).host
    host.querySelector<HTMLElement>('nav button:last-child')!.click()
    await settle()
    const list = host.querySelector<HTMLElement>('[data-screen="conversations"]')!
    expect(list.querySelectorAll('[role="button"]')).toHaveLength(15)
    const more = list.querySelector<HTMLElement>('[data-cy="rail-show-more"]')!
    expect(more.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    more.click()
    await settle()
    expect(list.querySelectorAll('[role="button"]')).toHaveLength(20)
    list.querySelector<HTMLElement>('[role="button"]')!.click()
    await settle()
    expect(host.querySelector('[data-cy="main-tabs"]')).toBeNull()
    expect(getComputedStyle(host.querySelector('[data-cy="main-conversation"]')!).display).not.toBe(
      'none',
    )
    expect(savedTab.value).toBe(saved)
    const headers = host.querySelectorAll<HTMLElement>('.session-header')
    expect(headers).toHaveLength(1)
    expect(headers[0]!.classList.contains('compact')).toBe(true)
    expect(getComputedStyle(headers[0]!).display).not.toBe('none')
    expect(headers[0]!.scrollWidth).toBeLessThanOrEqual(headers[0]!.clientWidth)
    expect(host.querySelector('.phone-conversation-name')).toBeNull()
    expect(host.querySelector('.phone-conversation-title')).toBeNull()
    expect(headers[0]!.querySelector('.header-back')).not.toBeNull()
    for (const selector of ['.phone-head', '.phone-tabs']) {
      expect(getComputedStyle(host.querySelector(selector)!).display).toBe('none')
    }
  },
)

it('keeps the loaded conversation Back usable when the link drops', async () => {
  const connected = ref(true)
  const selected = ref<string | null>(null)
  const draft = ref('Keep this draft')
  const sent = vi.fn()
  const held = record([])
  const shown = mount(
    throughTheClient(
      defineComponent({
        setup: () => () =>
          h(
            PhoneCompanion,
            {
              ...readyPhoneProps(),
              connected: connected.value,
              conversations: [row],
              conversation: selected.value,
              onOpen: (id: string) => {
                selected.value = id
              },
            },
            {
              conversation: ({ back }: { back: () => void }) =>
                h(
                  ConversationPane,
                  paneProps({
                    record: held,
                    touch: true,
                    desktopActions: false,
                    drawerOpen: false,
                    goBack: back,
                    inactive: !connected.value,
                    draft: draft.value,
                    onSend: sent,
                    'onUpdate:draft': (text: string) => {
                      draft.value = text
                    },
                  }),
                ),
            },
          ),
      }),
      { processMemory: async () => null },
    ),
    {},
    { width: 390, height: 680 },
  )
  shown.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await settle()
  shown.host.querySelector<HTMLElement>('[data-screen="conversations"] [role="button"]')!.click()
  await settle()
  connected.value = false
  await nextTick()
  const back = shown.host.querySelector<HTMLButtonElement>('.header-back')!
  const input = shown.host.querySelector<HTMLTextAreaElement>('textarea')!
  expect(back.closest('[inert]')).toBeNull()
  // What was typed can be selected to copy it, and nothing beside it can be pressed.
  await userEvent.click(input)
  input.select()
  expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('Keep this draft')
  expect(getComputedStyle(shown.q('send-prompt')).opacity).toBe('0.5')
  expect(getComputedStyle(input).opacity).toBe('1')
  await userEvent.click(shown.q('send-prompt'))
  await userEvent.click(input)
  await userEvent.keyboard('{Control>}{Enter}{/Control}')
  expect(sent).not.toHaveBeenCalled()
  const returned = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
  await page
    .getByRole('region', { name: 'Conversation', exact: true })
    .getByRole('button', { name: 'Back', exact: true })
    .click()
  await returned
  await settle()
  expect(
    (shown.host.querySelector('[data-screen="conversations"]') as HTMLElement).style.display,
  ).not.toBe('none')
  expect(draft.value).toBe('Keep this draft')
})

it.each([
  [true, 'No conversations yet', 'Start one with New.'],
  [false, 'No conversations to show', "Some aren't listed on the phone."],
])('an empty list says %s', async (coverageComplete, heading, next) => {
  const m = mount(
    throughTheClient(
      defineComponent({
        setup: () => () =>
          h(PhoneCompanion, {
            ...readyPhoneProps(),
            coverageComplete,
            connected: true,
            conversations: [],
            conversation: null,
          }),
      }),
      { processMemory: async () => null },
    ),
    {},
    { width: 390, height: 844 },
  )
  const empty = () =>
    m.host.querySelector('[data-screen="conversations"] [data-cy="library-empty"]')
  await expect.poll(() => empty()?.querySelector('h2')?.textContent).toBe(heading)
  expect(empty()?.querySelector('p')?.textContent).toBe(next)
})
