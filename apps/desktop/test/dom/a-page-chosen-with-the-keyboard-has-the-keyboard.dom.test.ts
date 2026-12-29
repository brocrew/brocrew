import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import GoToTheMessage from '../../src/renderer/src/components/GoToTheMessage.vue'
import type { LibraryEntry, ResumedSession, RuntimeBridge } from '../../src/shared/runtime-ipc'
import { cmdK, currentRow, need } from './drive-the-palette'
import { META, mount, mousePress, windowCleanup } from './harness'
import { aDocument } from './person-documents.fixture'
import { settleFrames as settle } from './settle-dom'

vi.mock('../../src/renderer/src/lib/this-computer', async (original) => ({
  ...(await original<typeof import('../../src/renderer/src/lib/this-computer')>()),
  platformHere: () => 'MacIntel',
}))

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/**
 * Between a page's button in the left menu and the page stands the rest of the menu, every
 * conversation in it. So a choice made with the keyboard takes the keyboard into the page.
 */

beforeEach(installRuntimeScreenFixture)
const cleanUp = windowCleanup()
afterEach(async () => {
  vi.unstubAllGlobals()
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const SEEDS = 'fictional-seeds'

async function screen(width = 1200) {
  const attached = (sessionId: string, title: string): ResumedSession => ({
    ...META,
    sessionId,
    handover: 'attached',
    history: {
      entries: [
        {
          ordinal: 0,
          at: 1,
          event: { type: 'titled', title, author: { kind: 'person' } } as never,
        },
      ],
      from: 0,
      hasOlder: false,
      turnAligned: true,
    },
  })
  window.api.runtime.documents = vi.fn<RuntimeBridge['documents']>(async () => [
    aDocument({ id: 'doc_progress' }),
  ])
  runtime.attachOpen.mockResolvedValueOnce([
    attached('fictional-market', 'Spring market'),
    attached(SEEDS, 'Seed list'),
  ])
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width, height: 800 })
  await expect.poll(() => m.all('rail-files').length).toBe(1)
  await settle()
  const main = m.host.querySelector<HTMLElement>('main.main')!
  const enter = async (el: HTMLElement) => {
    el.focus()
    await userEvent.keyboard('{Enter}')
    await settle()
  }
  const row = (id: string) =>
    m.host.querySelector<HTMLElement>(`[data-cy="side-rail"] [data-session-id="${id}"]`)!
  return { m, main, enter, row }
}

const on = () => document.activeElement as HTMLElement

it.each([
  ['rail-files', 'Files'],
  ['rail-sessions', 'All conversations'],
  ['rail-team', 'Team'],
  ['rail-scheduled', 'Scheduled'],
  ['rail-waiting', 'Waiting on you'],
  ['rail-away', 'Recent activity'],
])('%s leads to the title of its page, where one sees it', async (cy, title) => {
  const { m, main, enter } = await screen()
  await enter(m.q(cy))
  await expect.poll(() => on().tagName).toBe('H1')
  expect(on().textContent?.trim()).toBe(title)
  expect(main.contains(on())).toBe(true)
  expect(on().matches(':focus-visible')).toBe(true)
  expect(getComputedStyle(on()).outlineStyle).toBe('solid')
})

it('reaches the first file in a few presses', async () => {
  const { m, enter } = await screen()
  await enter(m.q('rail-files'))
  await expect.poll(() => m.all('document-row').length).toBe(1)
  let presses = 0
  while (on().closest('[data-cy="document-row"]') === null && presses < 10) {
    await userEvent.keyboard('{Tab}')
    presses += 1
  }
  expect(presses).toBeLessThanOrEqual(4)
})

it('leads to the open tab of Settings, whose title would not say which one', async () => {
  const { m, enter } = await screen()
  await enter(m.q('rail-settings'))
  await expect.poll(() => on().getAttribute('role')).toBe('tab')
  expect(on().textContent?.trim()).toBe('Providers')
  expect(on().getAttribute('aria-selected')).toBe('true')
})

it('leads to the message box of a conversation, from the menu', async () => {
  const { m, enter, row } = await screen()
  await enter(m.q('rail-files'))
  await enter(row(SEEDS))
  await expect.poll(on).toBe(m.q('prompt-input'))
})

it('leads there also before the window has been told what is on screen', async () => {
  const { m, enter, row } = await screen()
  await enter(m.q('rail-files'))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  await enter(row(SEEDS))
  expect(on()).toBe(m.q('prompt-input'))
})

async function chooseSeeds() {
  cmdK()
  await settle()
  for (let row = 0; row < 30 && !currentRow().includes(SEEDS); row++)
    await userEvent.keyboard('{ArrowDown}')
  expect(currentRow()).toContain(SEEDS)
  await userEvent.keyboard('{Enter}')
}

it('leads there from its search too, so that one can write at once', async () => {
  const { m, enter } = await screen()
  await enter(m.q('rail-files'))
  await chooseSeeds()
  await expect.poll(on).toBe(m.q('prompt-input'))
  await userEvent.keyboard('Hello')
  expect((m.q('prompt-input') as HTMLTextAreaElement).value).toBe('Hello')
})

it('leads to the title of a starred conversation that is only read', async () => {
  const entry: LibraryEntry = {
    id: 'codex:thread-fictional',
    provider: 'codex',
    providerSessionId: 'thread-fictional',
    recordId: null,
    cwd: '/fictional/garden',
    title: 'Watering by hand',
    preview: '',
    createdAt: 1,
    updatedAt: 1,
    bytes: null,
    origin: 'user-home',
    onDisk: true,
    readable: true,
    derived: null,
    lastEnding: null,
    unresumableReason: null,
    child: null,
  }
  window.api.runtime.listStarredConversations = vi.fn<RuntimeBridge['listStarredConversations']>(
    async () => [entry],
  )
  const { m, enter } = await screen()
  await expect.poll(() => m.all(`open-starred-${entry.id}`).length).toBe(1)
  await enter(m.q(`open-starred-${entry.id}`))
  await expect.poll(on).toBe(m.q('reading-title'))
  expect(on().matches('h1')).toBe(true)
  expect(on().textContent).toBe('Watering by hand')
})

it('leaves the keyboard on the button one pressed with the mouse', async () => {
  const { m } = await screen()
  for (const cy of ['rail-files', 'rail-team', 'rail-settings']) {
    await userEvent.click(m.q(cy))
    await settle()
    expect(on()).toBe(m.q(cy))
  }
})

it('takes the keyboard from nobody who types meanwhile, while a conversation is slow to open', async () => {
  const { enter, row } = await screen()
  let answer!: () => void
  const answered = new Promise<void>((resolve) => (answer = resolve))
  const look = vi.spyOn(sessions, 'look').mockImplementation(async (id) => {
    await answered
    return id
  })
  vi.spyOn(sessions, 'isLive').mockReturnValue(false)
  await enter(row(SEEDS))
  expect(look).toHaveBeenCalled()
  cmdK()
  await settle()
  await userEvent.keyboard('Mark')
  answer()
  await settle()
  await userEvent.keyboard('et')
  expect(on()).toBe(need('palette-search'))
  expect((need('palette-search') as HTMLInputElement).value).toBe('Market')
})

it.each(['the menu', 'Go to the message'])(
  'finds the message box uncovered by a floating panel, from %s, and sends from it',
  async (way) => {
    await page.viewport(800, 900)
    const { m, enter, row } = await screen(800)
    await enter(m.q('rail-files'))
    // With the mouse the panel stays open over the conversation.
    await userEvent.click(row(SEEDS))
    await expect.poll(() => m.all('session-drawer').length).toBe(1)
    expect(m.q('session-drawer').dataset.fit).toBe('overlay')
    if (way === 'the menu') {
      await enter(m.q('rail-files'))
      await enter(row(SEEDS))
    } else {
      const stop = mount(GoToTheMessage, {})
      await expect.poll(() => stop.all('go-to-message').length).toBe(1)
      await enter(stop.q('go-to-message'))
    }
    await expect.poll(on).toBe(m.q('prompt-input'))
    expect(m.all('session-drawer')).toHaveLength(0)
    const send = vi.spyOn(sessions, 'send').mockResolvedValue(true)
    await userEvent.keyboard('Hello')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await expect.poll(() => send.mock.calls.length).toBe(1)
    expect(send.mock.calls[0]!.slice(0, 2)).toEqual([SEEDS, 'Hello'])
  },
)

it.each(['automatic', 'closed first', 'reopened', 'reclosed'] as const)(
  'keeps the chosen panel state when the window widens after search (%s)',
  async (choice) => {
    await page.viewport(1400, 900)
    localStorage.setItem('brobot2.drawerOpen', 'true')
    const { m, row } = await screen(1400)
    mousePress(row('fictional-market'))
    const active = () => m.q('conversation-pane').dataset.sessionId
    await expect.poll(active).toBe('fictional-market')
    const fit = () => m.all('session-drawer')[0]?.dataset.fit
    const toggle = () => userEvent.click(m.q('toggle-session-panel'))
    await expect.poll(fit).toBe('docked')
    await page.viewport(1100, 900)
    await expect.poll(() => m.q('side-rail').dataset.collapsed).toBe('true')
    await userEvent.click(m.q('rail-fold'))
    await expect.poll(fit).toBe('overlay')

    if (choice === 'closed first') await toggle()
    await chooseSeeds()
    await expect.poll(active).toBe(SEEDS)
    await expect.poll(on).toBe(m.q('prompt-input'))
    expect(fit()).toBeUndefined()
    await userEvent.keyboard('Half a sentence')
    if (choice === 'reopened' || choice === 'reclosed') {
      expect(localStorage.getItem('brobot2.drawerOpen')).toBe('true')
      await toggle()
      await expect.poll(fit).toBe('overlay')
      if (choice === 'reclosed') {
        await toggle()
        await expect.poll(fit).toBeUndefined()
      }
    }

    await page.viewport(1400, 900)
    await expect
      .poll(() => m.host.querySelector('.pane-body')?.getAttribute('data-fit'))
      .toBe('docked')
    const open = choice === 'automatic' || choice === 'reopened'
    expect(fit()).toBe(open ? 'docked' : undefined)
    expect(localStorage.getItem('brobot2.drawerOpen')).toBe(String(open))
    expect((m.q('prompt-input') as HTMLTextAreaElement).value).toBe('Half a sentence')
  },
)

it('leaves the panel of a conversation one has gone on to with the mouse meanwhile', async () => {
  await page.viewport(800, 900)
  const { m, row } = await screen(800)
  // Pressed as by the keyboard, and gone on before that page is drawn.
  m.q('rail-files').click()
  await nextTick()
  await nextTick()
  mousePress(row(SEEDS))
  await expect.poll(() => m.all('prompt-input').length).toBe(1)
  await settle()
  await settle()
  expect(m.all('session-drawer')).toHaveLength(1)
  expect(on()).not.toBe(m.q('prompt-input'))
})
