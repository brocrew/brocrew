import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { forgetUpdates } from '../../src/renderer/src/composables/useUpdates'
import type { AsksWindow, CHANGES } from '../../src/shared/asked-of-window'
import type { UpdatesSnapshot, UpdateState } from '../../src/shared/updates'
import type { WorkspaceRow } from '../../src/shared/workspaces'
import { inertDesktop } from '../lib/inert-window-api'
import { mount, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const aWorkspace = (name: string, over: Partial<WorkspaceRow> = {}): WorkspaceRow => ({
  path: `/fictional/${name}`,
  name,
  isDefault: false,
  isThisOne: false,
  state: 'closed',
  lastOpenedAt: 1,
  ...over,
})
const NEWER = '9.9.9'
const READY: UpdateState = { kind: 'ready', version: NEWER, how: 'restart', path: null }

let ask: AsksWindow | undefined
let rows: WorkspaceRow[]
let snapshot: UpdatesSnapshot
let tell: (next: UpdatesSnapshot) => void
const nowOpen = (path: string) => {
  const there = rows.some((row) => row.path === path)
  if (!there) rows = [...rows, aWorkspace(path.split('/').at(-1)!)]
  rows = rows.map((row) => (row.path === path ? { ...row, state: 'open' } : row))
  return { opened: true as const, path, warning: null }
}
const workspaces = {
  list: vi.fn(async () => rows),
  open: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  folderFor: vi.fn(async (name: string) => `/fictional/${name}`),
}
/** Puts the update there, as main does before it answers a press. */
const becomes = (state: UpdateState) => async () => (snapshot = { ...snapshot, state })
const updates = {
  read: vi.fn(async () => snapshot),
  checkNow: vi.fn(),
  download: vi.fn(),
  restartWhenQuiet: vi.fn(),
  restartPlan: vi.fn(),
  restartNow: vi.fn(),
  cancelRestart: vi.fn(),
}

beforeEach(() => {
  installRuntimeScreenFixture()
  rows = [
    aWorkspace('Default', { isDefault: true, isThisOne: true, state: 'open' }),
    aWorkspace('Personal'),
  ]
  snapshot = {
    version: '1.0.0',
    checkAutomatically: false,
    state: { kind: 'idle', checkedAt: null, upToDate: false },
  }
  for (const press of [...Object.values(workspaces), ...Object.values(updates)]) press.mockClear()
  workspaces.open.mockImplementation(async (path: string) => nowOpen(path))
  workspaces.create.mockImplementation(async ({ path }: { path: string }) => nowOpen(path))
  workspaces.rename.mockImplementation(async ({ name }: { name: string }) => {
    rows = rows.map((row) => (row.isThisOne ? { ...row, name } : row))
    return { done: true }
  })
  window.api = {
    ...window.api,
    workspaces: { ...window.api.workspaces, ...workspaces },
    updates: {
      ...inertDesktop.updates,
      ...updates,
      onChanged: (listener) => {
        tell = listener
        return () => {}
      },
    },
    onAskedOfWindow: (listener) => {
      ask = listener
      return () => (ask = undefined)
    },
  }
})
const cleanUp = windowCleanup()
afterEach(async () => {
  forgetUpdates()
  disposeRuntimeScreenFixture()
  await cleanUp()
})

async function screen(): Promise<Mounted> {
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => ask).toBeDefined()
  await settle()
  return m
}
const change = (kind: (typeof CHANGES)[number], target = '', name = '') =>
  ask!({ kind, target, name })
const refused = (words: string) => ({ done: false, says: expect.stringContaining(words) })

it('opens a workspace by its name, and says so once it is open', async () => {
  await screen()
  await expect(change('open-workspace', 'personal')).resolves.toEqual({
    done: true,
    says: 'Personal is open in a window of its own.',
  })
  expect(workspaces.open.mock.calls).toEqual([['/fictional/Personal']])
})

it('opens nothing for a name that is not there, is there twice or is this one', async () => {
  await screen()
  await expect(change('open-workspace', 'Garden')).resolves.toEqual({
    done: false,
    says: 'There is no workspace called Garden. There are: Default, Personal.',
  })
  await expect(change('open-workspace', 'Default')).resolves.toEqual(refused('this window is in'))
  rows = [...rows, aWorkspace('Personal', { path: '/elsewhere/Personal' })]
  await expect(change('open-workspace', 'Personal')).resolves.toEqual(
    refused('/fictional/Personal, /elsewhere/Personal'),
  )
  expect(workspaces.open).not.toHaveBeenCalled()
  await expect(change('open-workspace', '/elsewhere/Personal')).resolves.toMatchObject({
    done: true,
  })
  expect(workspaces.open.mock.calls).toEqual([['/elsewhere/Personal']])
})

it('passes on why a workspace was not opened, made or renamed', async () => {
  await screen()
  const refusal = 'a fictional reason'
  workspaces.open.mockResolvedValue({ opened: false, refusal })
  workspaces.create.mockResolvedValue({ opened: false, refusal })
  workspaces.rename.mockRejectedValue(new Error(refusal))
  for (const asked of [
    change('open-workspace', 'Personal'),
    change('create-workspace', '', 'Garden'),
    change('rename-workspace', '', 'Garden'),
  ])
    await expect(asked).resolves.toEqual({ done: false, says: refusal })
})

it('does not call a workspace open that was started and never showed', async () => {
  await screen()
  workspaces.open.mockImplementation(async (path: string) => ({
    opened: true,
    path,
    warning: null,
  }))
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
  try {
    const asked = change('open-workspace', 'Personal')
    await vi.advanceTimersByTimeAsync(61_000)
    await expect(asked).resolves.toEqual(refused('it is not known whether it is open'))
  } finally {
    vi.useRealTimers()
  }
})

it('makes a workspace in the folder the form suggests', async () => {
  await screen()
  await expect(change('create-workspace', '', 'Garden')).resolves.toEqual({
    done: true,
    says: 'Garden is made, and open in a window of its own.',
  })
  expect(workspaces.create.mock.calls).toEqual([[{ name: 'Garden', path: '/fictional/Garden' }]])
})

it('renames the workspace this window is in, and no other', async () => {
  const m = await screen()
  await expect(change('rename-workspace', 'Personal', 'Garden')).resolves.toEqual(
    refused('that is Default'),
  )
  expect(workspaces.rename).not.toHaveBeenCalled()
  await expect(change('rename-workspace', '', 'Garden')).resolves.toEqual({
    done: true,
    says: 'Default is now called Garden.',
  })
  expect(workspaces.rename.mock.calls).toEqual([[{ path: '/fictional/Default', name: 'Garden' }]])
  await expect.poll(() => m.q('rail-workspace-name').textContent).toBe('Garden')
})

it('looks for a version, downloads all of it, and restarts once nothing is running', async () => {
  await screen()
  await expect(change('download-update')).resolves.toEqual(refused('check-updates first'))
  await expect(change('update-when-quiet')).resolves.toEqual(refused('no downloaded version'))
  expect(updates.download).not.toHaveBeenCalled()
  expect(updates.restartWhenQuiet).not.toHaveBeenCalled()

  updates.checkNow.mockImplementation(becomes({ kind: 'available', version: NEWER }))
  await expect(change('check-updates')).resolves.toEqual({
    done: true,
    says: 'BroCrew 9.9.9 is available. It is not downloaded yet.',
  })

  updates.download.mockImplementation(becomes({ kind: 'downloading', version: NEWER, percent: 10 }))
  let answered = false
  const downloading = change('download-update').finally(() => (answered = true))
  await settle()
  expect(answered, 'while it still downloads').toBe(false)
  await becomes(READY)()
  tell(snapshot)
  await expect(downloading).resolves.toEqual({
    done: true,
    says: 'BroCrew 9.9.9 is downloaded and ready to install.',
  })

  rows = rows.map((row) => ({ ...row, state: 'open' }))
  const ada = {
    conversation: 'fictional-ada',
    name: 'Ada',
    turnRunning: true,
    waitingOnAPerson: false,
    heldMessages: 0,
    inTheBackground: 0,
  }
  updates.restartWhenQuiet.mockImplementation(
    becomes({
      kind: 'waiting-to-restart',
      version: NEWER,
      stops: { conversations: [ada], otherWorkspaces: null },
    }),
  )
  const waits = await change('update-when-quiet')
  expect(waits.done).toBe(true)
  expect(waits.says).toContain('restarts to update to 9.9.9 once nothing is running')
  expect(waits.says).toContain('Ada: a turn is running')
  expect(waits.says).toContain('until these are quit: Personal.')
  expect(updates.restartNow).not.toHaveBeenCalled()

  updates.cancelRestart.mockImplementation(becomes(READY))
  await expect(change('cancel-update')).resolves.toMatchObject({ done: true })
  await expect(change('cancel-update')).resolves.toMatchObject({ done: false })
  expect(updates.cancelRestart).toHaveBeenCalledOnce()
})

it('updates now only where that button is there, and says why it did not', async () => {
  snapshot = { ...snapshot, state: READY }
  await screen()
  await expect(change('update-now')).resolves.toEqual(refused('update-when-quiet'))
  expect(updates.restartNow).not.toHaveBeenCalled()

  snapshot = { ...snapshot, updateNow: true }
  tell(snapshot)
  updates.restartNow.mockRejectedValue(new Error('a fictional reason'))
  await expect(change('update-now')).resolves.toEqual({ done: false, says: 'a fictional reason' })
  expect(updates.restartNow).toHaveBeenCalledOnce()
  expect(updates.restartWhenQuiet).not.toHaveBeenCalled()
})

it.each<[string, UpdateState]>([
  ['a fictional fault', { kind: 'error', message: 'a fictional fault', at: 1 }],
  ['did not take the restart', READY],
])('does not call a refused restart done: %s', async (says, state) => {
  snapshot = { ...snapshot, state: READY }
  await screen()
  updates.restartWhenQuiet.mockImplementation(becomes(state))
  await expect(change('update-when-quiet')).resolves.toEqual(refused(says))
})

it('says why a download did not finish, or that none can be had here', async () => {
  snapshot = { ...snapshot, state: { kind: 'available', version: NEWER } }
  await screen()
  const message = 'The download was damaged.'
  updates.download.mockImplementation(becomes({ kind: 'error', message, at: 1 }))
  await expect(change('download-update')).resolves.toEqual({ done: false, says: message })
  await becomes({ kind: 'not-here', why: 'a-development-build' })()
  tell(snapshot)
  updates.checkNow.mockImplementation(async () => snapshot)
  for (const kind of ['check-updates', 'download-update'] as const)
    await expect(change(kind)).resolves.toEqual(refused('aren’t available in this build'))
})
