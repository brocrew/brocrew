import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildCommands } from '../../src/renderer/src/lib/command-palette'
import { META, mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('the menu lists its places in order, and Back names each one a person left', async () => {
  // Find a conversation is offered once there is one to find.
  window.api.runtime.listResumable = async () => [openableRow('/work/bakery', 1)]
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  await expect.poll(() => m.all('main-tab-conversation').length).toBe(1)
  await expect.poll(() => m.all('rail-find-destination').length).toBe(1)
  const press = async (cy: string) => {
    m.q(cy).click()
    await settle()
  }
  const rows = [...m.host.querySelectorAll<HTMLElement>('.rail-destinations .rail-item')]
  expect(
    rows.map((row) => [
      row.dataset.cy,
      row.querySelector('strong')?.textContent,
      row.querySelector('use')?.getAttribute('href'),
    ]),
  ).toEqual([
    ['rail-scheduled', 'Scheduled', '#i-clock'],
    ['rail-away', 'Recent activity', '#i-activity'],
    ['rail-find-destination', 'Find a conversation', '#i-search'],
    ['rail-sessions', 'All conversations', '#i-archive'],
    ['rail-files', 'Files', '#i-file'],
    ['rail-team', 'Team', '#i-bot'],
    ['rail-plugins', 'Plugins', '#i-tool'],
    ['rail-settings', 'Settings', '#i-gear'],
  ])

  const left: Record<string, string> = {}
  for (const cy of ['new-conversation', ...rows.map((row) => row.dataset.cy!)]) {
    if (cy === 'rail-find-destination') continue
    await press(cy)
    await press('rail-waiting')
    left[cy] = (m.q('nav-back') as HTMLButtonElement).title.replace(/ \(.*/, '')
  }
  expect(left).toEqual({
    'new-conversation': 'Back to New conversation',
    'rail-scheduled': 'Back to Scheduled',
    'rail-away': 'Back to Recent activity',
    'rail-sessions': 'Back to All conversations',
    'rail-files': 'Back to Files',
    'rail-team': 'Back to Team',
    'rail-plugins': 'Back to Settings',
    'rail-settings': 'Back to Settings',
  })
  await press('rail-team')
  expect((m.q('nav-back') as HTMLButtonElement).title).toMatch(/^Back to Waiting on you /)
})

it('search offers the places by the same names', () => {
  const places = buildCommands({ conversations: [], activeId: null, agent: null })
  expect(places.map((one) => [one.id, one.title])).toEqual([
    ['go-new', 'New conversation'],
    ['go-sessions', 'All conversations'],
    ['go-waiting', 'Waiting on you'],
    ['go-away', 'Recent activity'],
    ['go-tools', 'Tools'],
    ['go-team', 'Team'],
    ['go-providers', 'Providers'],
  ])
})
