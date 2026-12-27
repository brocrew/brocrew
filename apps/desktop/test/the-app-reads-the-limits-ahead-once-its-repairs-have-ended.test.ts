import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { RestartCuts } from '../src/main/runtime/host-split/restart-cuts'
import { composeRuntimeHost } from '../src/main/runtime-host-composition'
import { openScratchApp, wiringOver } from './helpers/composed-app'
import { RecordingSink, waitFor } from './lib/host-fixture'

const { order, readAhead } = vi.hoisted(() => ({
  order: [] as string[],
  readAhead: vi.fn<() => boolean>(),
}))

vi.mock('electron', async () => (await import('./helpers/composed-app')).electronStandIn)
vi.mock('../src/main/db/start-window-reader', () => ({ startWindowReader: () => undefined }))
vi.mock('../src/main/db/start-limits-reader', () => ({ startLimitsReader: () => undefined }))
/** The app's own store, which says when the limits are read ahead. */
vi.mock('../src/main/db/session-store', async (original) => {
  const real = await original<typeof import('../src/main/db/session-store')>()
  return {
    ...real,
    createSessionStore: (...given: Parameters<typeof real.createSessionStore>) => {
      const store = real.createSessionStore(...given)
      return {
        ...store,
        readAheadProviderWalls: () => {
          order.push('limits')
          return readAhead()
        },
      }
    },
  }
})

/** The conversations of the scratch app; the last one is repaired last. */
const CONVERSATIONS = 60
const LAST = `conversation-${CONVERSATIONS - 1}`
let app: ReturnType<typeof openScratchApp>
let host: Awaited<ReturnType<typeof composeRuntimeHost>>

beforeEach(async () => {
  readAhead.mockReset()
  readAhead.mockReturnValue(true)
  vi.spyOn(RestartCuts.prototype, 'continueTheCutTurns').mockImplementation(() => {
    order.push('goes on by itself')
  })
  app = openScratchApp()
  const store = createSessionStore(app.database)
  for (let n = 0; n < CONVERSATIONS; n += 1)
    store.create({
      id: `conversation-${n}`,
      provider: 'claude',
      cwd: app.folder,
      approvalMode: 'ask',
      profileId: 'fern',
    })
  order.length = 0
  host = await composeRuntimeHost(app.database, wiringOver(app.database))
})

afterEach(async () => {
  await host.closeAll()
  app.close()
  vi.restoreAllMocks()
})

const goesOn = () => waitFor(() => order.includes('goes on by itself'), 'what goes on by itself')

it('reads the limits after the conversation being opened, before what goes on by itself', async () => {
  readAhead.mockReturnValueOnce(false).mockReturnValueOnce(false)
  const opened = host
    .look(LAST, new RecordingSink('webContents:1'), false)
    .then(() => order.push('conversation'))
  await host.listConversations()
  await opened
  await goesOn()
  expect(order.slice(0, 5)).toEqual([
    'conversation',
    'limits',
    'limits',
    'limits',
    'goes on by itself',
  ])
})

it('reads them when the conversation cannot be opened', async () => {
  const refused = expect(
    host.look('no-such-conversation', new RecordingSink('webContents:1'), false),
  ).rejects.toThrow()
  await host.listConversations()
  await refused
  await goesOn()
  expect(order.slice(0, 2)).toEqual(['limits', 'goes on by itself'])
})

it('goes on when no conversation is opened and the limits cannot be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  readAhead.mockImplementation(() => {
    throw new Error('fictional unreadable limits')
  })
  await host.listConversations()
  await goesOn()
  expect(order.slice(0, 2)).toEqual(['limits', 'goes on by itself'])
})
