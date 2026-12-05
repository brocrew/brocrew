import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { composeRuntimeHost } from '../src/main/runtime-host-composition'
import { openScratchApp, wiringOver } from './helpers/composed-app'

vi.mock('electron', async () => (await import('./helpers/composed-app')).electronStandIn)
vi.mock('../src/main/db/start-window-reader', () => ({ startWindowReader: () => undefined }))
vi.mock('../src/main/db/start-limits-reader', () => ({ startLimitsReader: () => undefined }))

let app: ReturnType<typeof openScratchApp>

beforeEach(() => {
  app = openScratchApp()
})

afterEach(() => app.close())

it('a conversation recorded with no connection is linked before the app starts anything', async () => {
  const store = createSessionStore(app.database)
  for (const provider of ['claude', 'codex'] as const)
    store.create({
      id: `fictional-older-${provider}`,
      provider,
      cwd: app.folder,
      approvalMode: 'ask',
      profileId: 'fern',
    })
  expect(store.connectionOf('fictional-older-claude')).toBeNull()

  const host = await composeRuntimeHost(app.database, wiringOver(app.database))

  expect(store.connectionOf('fictional-older-claude')).toBe('claude:sign-in')
  expect(store.connectionOf('fictional-older-codex')).toBe('codex:sign-in')
  await host.closeAll()
})
