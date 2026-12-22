import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import type { SessionStore } from '../src/main/db/session-store'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import {
  addProviderConnection,
  listProviderConnections,
  resolveProviderConnection,
} from '../src/main/connections/records'
import {
  aHostListingPerConnection,
  openAScratchStore,
  removeAScratchStore,
} from './lib/a-host-listing-per-connection'

/** Every module here loads as a released build does. */
vi.hoisted(() => Object.assign(globalThis, { __BROCREW_RELEASE_BUILD__: true }))

const PICK = { model: 'a-fictional-model', effort: null }

let userData: string
let db: AppDatabase
let store: SessionStore
let host: RuntimeHost

beforeEach(async () => {
  const scratch = openAScratchStore('fictional-released-pick-')
  userData = scratch.userData
  db = scratch.db
  store = scratch.store
  host = await aHostListingPerConnection(store, userData, {
    listConnections: () =>
      (['claude', 'codex', 'opencode'] as const).flatMap((name) =>
        listProviderConnections(db, name),
      ),
    connectionFor: (provider, connectionId) =>
      resolveProviderConnection(db, {
        provider,
        connectionId,
        keySaved: true,
        signInHeld: () => true,
      }),
  })
})
afterEach(async () => {
  await host.closeAll()
  removeAScratchStore(userData, db)
})

it('starts on the newest pick it offers, and keeps the other', () => {
  const rye = addProviderConnection(db, {
    provider: 'opencode',
    name: 'Rye',
    baseUrl: 'http://127.0.0.1:9/v1',
    noKey: true,
  })
  store.aPersonPicked('claude:sign-in', PICK, 1)
  store.aPersonPicked(rye.id, PICK, 2)

  const form = host.resolveProviderLaunch({
    askedProvider: null,
    providers: [{ provider: 'claude', ready: true }],
  })
  expect(form).toMatchObject({ provider: 'claude', connectionId: 'claude:sign-in' })
  expect(store.pickedKeys()).toContain(rye.id)
})

it('does not start on a provider saved for the agent that it does not offer', () => {
  vi.spyOn(store, 'providerOf').mockReturnValue('opencode')
  const form = host.resolveProviderLaunch({
    askedProvider: null,
    providers: [{ provider: 'claude', ready: null }],
  })
  expect(form.provider).toBe('codex')
})
