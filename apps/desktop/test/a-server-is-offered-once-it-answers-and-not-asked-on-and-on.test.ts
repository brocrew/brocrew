import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import type { ServerState } from '@brobot2/shared/remote-server'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import type { ServerLink } from '../src/main/connections/server-link'
import type { ProvidersChangedMessage } from '../src/shared/runtime-ipc'
import { aDoor, aDoorOverServers, aSignInRecord } from './helpers/a-door'
import { RuntimeHost } from './helpers/test-host'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { modelPickerSection } from '../src/renderer/src/lib/model-picker-section'
import { createModelLists } from './lib/model-lists-fixture'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const MINUTES = 5 * 60_000

let userData: string
let db: AppDatabase
let host: RuntimeHost | undefined

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-first-server-'))
  db = openDatabase(join(userData, 'app.db'))
  applyMigrations(db, migrationsFolder)
})
afterEach(async () => {
  vi.useRealTimers()
  await host?.closeAll()
  host = undefined
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

describe.each(['claude', 'codex'] as const)(
  'no %s on this computer, and one server',
  (provider) => {
    const mine = aSignInRecord(provider)
    const server: ProviderConnection = {
      ...mine,
      id: 'server-1',
      name: 'Build box',
      sshHost: 'box',
    }

    /** The window's lists over a host, which tells them of each move, with every ask counted. */
    function aWindow(check: () => Promise<ServerState>, models: ServerLink['models']) {
      const asks = { here: 0, checks: 0, there: 0 }
      const link: ServerLink = {
        runtime: (of) => new FakeRuntime(of.provider),
        check: () => {
          asks.checks++
          return check()
        },
        models: (...of) => {
          asks.there++
          return models(...of)
        },
      }
      const base = aDoor(() => userData, [mine, server])
      const real = aDoorOverServers(link, [mine, server], () => userData)
      const lists = createModelLists(
        () =>
          ({
            providerLaunchChoices: (input: { connectionId?: string }) =>
              host!.providerLaunchChoices(provider, 'brobot', input.connectionId),
          }) as never,
      )
      host = new RuntimeHost({
        ...neutralHostDeps(() => userData),
        door: {
          ...base,
          ownStanding: real.ownStanding,
          lastServerStanding: real.lastServerStanding,
          launch: async (id, profileId) => {
            if (id === server.id) return real.launch(id, profileId)
            asks.here++
            throw new Error('Not installed on this computer.')
          },
        },
        store: createSessionStore(db),
        providerHomePath: () => userData,
        newSessionId: () => 'sess_one',
        resolveCwd: () => userData,
        readInstructions: () => ({
          instructions: { injected: [] } as never,
          systemHint: undefined,
        }),
        readProviderConfig: fixtureProviderConfig,
        providersMoved: (message: ProvidersChangedMessage) => {
          if (message.what === 'models') void lists.reread(message.provider)
        },
      })
      const offered = () => lists.choices(provider)?.connections?.map(({ id }) => id) ?? []
      /** What the window does once a connection was added, as after a sign-in that changed. */
      const connectionAdded = () => {
        lists.forget('brobot', { retainAnswered: true, provider })
        return Promise.all([lists.reread(provider), lists.read(provider, 'brobot')])
      }
      return { lists, asks, offered, connectionAdded }
    }
    /** Until no ask has come for a while. */
    async function quiet(asks: object): Promise<void> {
      for (let before = '', same = 0; same < 5;) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        const now = JSON.stringify(asks)
        same = now === before ? same + 1 : 0
        before = now
      }
    }

    it('offers the server by itself once its set-up ends, with its models', async () => {
      let setUpEnds!: () => void
      const setUp = new Promise<ServerState>((resolve) => {
        setUpEnds = () => resolve({ state: 'ready', reason: '' })
      })
      let isSetUp = false
      const { lists, offered } = aWindow(
        () => (isSetUp ? Promise.resolve({ state: 'ready', reason: '' }) : setUp),
        async () => {
          if (!isSetUp) throw new Error('The server program is not there yet.')
          return [{ id: 'fictional-model', label: 'Fictional' }] as never
        },
      )
      void lists.read(provider, undefined, { connectionId: server.id })
      await lists.read(provider)
      expect(offered()).not.toContain(server.id)
      const kinds = { signsIn: () => true }
      const field = () =>
        modelPickerSection(
          lists,
          provider,
          undefined,
          false,
          null,
          provider,
          mine.id,
          undefined,
          undefined,
          undefined,
          [],
          kinds,
        ).field
      expect(field()).toMatchObject({ message: 'Setting up on the server…', tone: 'note' })
      expect(field().retry).not.toBe(true)
      isSetUp = true
      setUpEnds()
      await expect.poll(offered).toContain(server.id)
      expect(field().message).not.toBe('Setting up on the server…')
      expect(lists.choices(provider)?.beforeFirstPick).toBe(true)
      await expect
        .poll(() => lists.choices(provider, undefined, server.id)?.list.models.map(({ id }) => id))
        .toEqual(['fictional-model'])
    })

    it('asks a few times about a server that was added and cannot be reached, and then no more', async () => {
      const { lists, asks, connectionAdded } = aWindow(
        async () => ({ state: 'cannot-connect', reason: 'Connection refused', linkFailed: true }),
        async () => {
          throw new Error('Connection refused')
        },
      )
      await lists.read(provider)
      await lists.read(provider, undefined, { connectionId: server.id })
      await quiet(asks)
      await connectionAdded()
      await quiet(asks)
      const settled = { ...asks }
      expect(Math.max(asks.here, asks.checks, asks.there)).toBeLessThanOrEqual(8)
      vi.useFakeTimers()
      await vi.advanceTimersByTimeAsync(MINUTES)
      vi.useRealTimers()
      await quiet(asks)
      expect(asks).toEqual(settled)
    })
  },
)
