import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { RailRow } from '../../src/renderer/src/composables/useRailRows'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'
import { throughTheClient } from './through-the-client'

afterEach(unmountAll)

const row: RailRow = {
  sessionId: 'sess_phone',
  section: 'agents',
  brobot: false,
  facets: { doing: 'working' },
  standing: 'working',
  label: 'Ada',
  named: null,
  word: 'working',
  provider: null,
  place: null,
  opening: null,
  elsewhere: false,
}

const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })

it.each([320, 430])('uses the shared row and injected memory read at %i px', async (width) => {
  localStorage.clear()
  const connected = ref(true)
  const processMemory = vi.fn(async () => ({
    conversations: [{ conversation: row.sessionId, bytes: 314 * 1024 ** 2 }],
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
                waitingCount: 1,
                conversations: [row],
                running: [row],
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
  expect(host.querySelector(`${list} .conversation-row strong`)?.textContent).toBe(row.label)
  expect(host.querySelector(`${list} .rail-group`)).not.toBeNull()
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

  await click('header button')
  expect(processMemory).toHaveBeenCalledTimes(1)
  expect(host.querySelector(`${status} .conversation-row strong`)?.textContent).toBe(row.label)
  expect([...host.querySelectorAll(`${status} dd`)].map((dd) => dd.textContent)).toEqual([
    '1',
    '314 MB',
  ])
  const shell = host.querySelector<HTMLElement>('.phone-companion')!
  expect(shell.scrollWidth).toBeLessThanOrEqual(width)
  await back(() => click(`${status} button`))
  expect((host.querySelector(pane) as HTMLElement).style.display).not.toBe('none')

  connected.value = false
  await nextTick()
  expect(host.textContent).toContain('Data is out of date')
  draft.focus()
  expect(document.activeElement).not.toBe(draft)
  await page.getByRole('button', { name: 'Status 1 running' }).click()
  await back(() =>
    page.getByRole('region', { name: 'Status' }).getByRole('button', { name: 'Back' }).click(),
  )
  expect((host.querySelector(pane) as HTMLElement).style.display).not.toBe('none')
  await back(() =>
    page
      .getByRole('region', { name: 'Conversation', exact: true })
      .getByRole('button', { name: 'Back' })
      .click(),
  )
  const staleRow = host.querySelector<HTMLElement>(`${list} [role="button"]`)!
  expect(staleRow.closest('.phone-page[inert]')).toBeNull()
  staleRow.focus()
  expect(document.activeElement).not.toBe(staleRow)
  await userEvent.keyboard('{Enter}')
  expect(opened).toHaveBeenCalledTimes(2)
})
