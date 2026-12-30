import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { mount } from './harness'
import { workerRows } from './parallel-workers-fixture'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const HERE = 'fictional-market'
const ARCHIVED = 'fictional-harbour'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/** The window with one conversation in its list, and an archived one that every search finds. */
async function screen() {
  // A search asks from a conversation the window lists.
  window.api.runtime.listResumable = async () => [{ ...workerRows(1)[0]!, sessionId: HERE }]
  runtime.resolveLink.mockResolvedValue({
    state: 'archived',
    kind: 'conversation',
    title: 'Harbour log',
    status: null,
    opens: { sessionId: ARCHIVED },
  })
  runtime.latestHistory.mockResolvedValue({
    entries: [],
    from: 0,
    hasOlder: false,
    turnAligned: true,
  })
  window.api.runtime.searchWork = vi.fn<RuntimeBridge['searchWork']>(async () => ({
    ok: true,
    page: {
      hits: [
        {
          conversation: ARCHIVED,
          address: 'W1.2',
          title: 'Harbour log',
          line: 'Harbour log',
          profile: 'editor',
          last_active_at: 1_700_000_000_000,
          status: null,
          matched_tasks: [],
          tasks_omitted: 0,
        },
      ],
      next_cursor: null,
      searched: 1,
      rows_unread: 0,
      ledgers_skipped: 0,
      complete: true,
    },
  }))
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => m.all(`open-session-${HERE}`).length).toBe(1)
  await settle()
  return m
}

const inThePalette = (name: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-cy="${name}"]`)

/** Found from the page a person is on, and read over it. */
async function readTheArchivedOne(m: ReturnType<typeof mount>): Promise<void> {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }),
  )
  await expect.poll(() => inThePalette('palette-search')).not.toBeNull()
  const search = inThePalette('palette-search') as HTMLInputElement
  search.value = 'harbour'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await expect.poll(() => inThePalette(`palette-row-open-${ARCHIVED}`)).not.toBeNull()
  inThePalette(`palette-row-open-${ARCHIVED}`)!.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
  )
  await expect.poll(() => m.all('linked-history').length).toBe(1)
  await settle()
}

it.each([
  { behind: 'a conversation', row: `open-session-${HERE}`, shows: 'main-tab-conversation' },
  { behind: 'All conversations', row: 'rail-sessions', shows: 'session-library' },
  { behind: 'Team', row: 'rail-team', shows: 'team-workspace' },
  { behind: 'New conversation', row: 'new-conversation', shows: 'new-conversation-surface' },
  { behind: 'Settings', row: 'rail-settings', shows: 'settings-screen' },
])(
  'an archived conversation read over $behind makes way as that is pressed again',
  async ({ row, shows }) => {
    const m = await screen()
    m.q(row).click()
    await expect.poll(() => m.all(shows).length).toBe(1)
    await readTheArchivedOne(m)
    expect(m.all(shows)).toHaveLength(0)

    m.q(row).click()
    await expect.poll(() => m.all('linked-history').length).toBe(0)
    expect(m.all(shows)).toHaveLength(1)
  },
)

it('Back returns to the archived conversation that made way', async () => {
  const m = await screen()
  m.q('rail-sessions').click()
  await expect.poll(() => m.all('session-library').length).toBe(1)
  await readTheArchivedOne(m)
  m.q('rail-sessions').click()
  await expect.poll(() => m.all('session-library').length).toBe(1)
  await settle()
  m.q('nav-back').click()
  await expect.poll(() => m.all('linked-history').length).toBe(1)
})
