import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import { phoneConversationRows, phoneWorkerRows } from './phone-conversation-rows'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll, paneProps, record } from './harness'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { throughTheClient } from './through-the-client'
import { provideMainTab, type MainTab } from '../../src/renderer/src/composables/useMainTab'

afterEach(unmountAll)

const row = { ...phoneConversationRows(1)[0]!, named: { label: 'W5', title: 'Illustration notes' } }

const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })

it.each([320, 430])('uses the shared row and injected memory read at %i px', async (width) => {
  localStorage.clear()
  const connected = ref(true)
  const coverageComplete = ref(false)
  const rows = [row, ...phoneWorkerRows()]
  const processMemory = vi.fn(async () => ({
    conversations: rows.map((one) => ({ conversation: one.sessionId, bytes: 314 * 1024 ** 2 })),
  }))
  const opened = vi.fn()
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
                running: rows,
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
  expect(host.querySelector(`${status} .conversation-row strong`)?.textContent).toBe(row.label)
  expect(host.querySelector(`${status} .conversation-row`)?.textContent).toContain(
    'Illustration notes',
  )
  expect([...host.querySelectorAll(`${status} dd`)].map((dd) => dd.textContent)).toEqual([
    '3',
    '942 MB',
  ])
  expect(
    [...host.querySelectorAll(`${status} .conversation-row strong`)].map(
      (title) => title.textContent,
    ),
  ).toEqual([row.label, 'Worker', 'Worker'])
  expect(host.querySelectorAll(`${status} .phone-status-row`)[1]?.textContent).toContain(
    'Worker notes',
  )
  const shell = host.querySelector<HTMLElement>('.phone-companion')!
  expect(shell.scrollWidth).toBeLessThanOrEqual(width)
  await back(() => click(`${status} button`))
  expect((host.querySelector(list) as HTMLElement).style.display).not.toBe('none')
  await click(`${list} [role="button"]`)

  connected.value = false
  await nextTick()
  expect(host.textContent).toContain('Data is out of date')
  draft.focus()
  expect(document.activeElement).not.toBe(draft)
  await back(() =>
    page
      .getByRole('region', { name: 'Conversation', exact: true })
      .getByRole('button', { name: 'Back' })
      .click(),
  )
  await page.getByRole('button', { name: '3 running', exact: true }).click()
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
                  mac: 'Mac',
                  connected: true,
                  coverageComplete: true,
                  minute: 0,
                  waitingCount: 0,
                  conversations,
                  running: [],
                  conversation: selected.value,
                  conversationReady: true,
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
