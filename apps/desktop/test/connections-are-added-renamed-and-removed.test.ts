import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ProviderConnectionUnavailable } from '@brobot2/shared'
import {
  addProviderConnection,
  keyConnectionIds,
  listProviderConnections,
  removeProviderConnection,
  removedProviderConnection,
  resolveProviderConnection,
  updateProviderConnection,
} from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

let db: AppDatabase
let userData: string
let keys: ApiKeys
beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'fictional-connection-records-'))
  db = openDatabase(':memory:')
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
  keys = await ApiKeys.open(userData)
})
afterEach(() => {
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

const ids = () => listProviderConnections(db, 'codex').map((row) => row.id)
const resolve = (connectionId: string) =>
  resolveProviderConnection(db, { provider: 'codex', connectionId, keySaved: false })
const add = (name: string) => addProviderConnection(db, { provider: 'codex', name })
const remove = (connectionId: string) =>
  removeProviderConnection(db, keys, { provider: 'codex', connectionId })

it('an added key connection is listed after the built-in two and resolves by id and name', () => {
  const added = add('  Fictional bakery  ')
  expect(added).toMatchObject({
    provider: 'codex',
    name: 'Fictional bakery',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
    enabled: true,
  })
  expect(ids()).toEqual(['codex:sign-in', 'codex:api-key', added.id])
  expect(listProviderConnections(db, 'claude')).toHaveLength(2)
  expect(resolve(added.id)).toEqual(added)
  expect(resolve('fictional BAKERY')).toEqual(added)
  expect(keyConnectionIds(db)).toEqual(['claude:api-key', 'codex:api-key', added.id])
})

it('a name is needed and is used once per provider', () => {
  add('Fictional bakery')
  expect(() => add(' ')).toThrow('Give this connection a name.')
  expect(() => add('fictional bakery')).toThrow('A connection with this name already exists.')
  expect(() =>
    addProviderConnection(db, { provider: 'claude', name: 'Fictional bakery' }),
  ).not.toThrow()
})

it('an added connection is renamed', () => {
  const added = add('Fictional bakery')
  updateProviderConnection(db, {
    provider: 'codex',
    connectionId: added.id,
    name: 'Harbour',
    description: null,
  })
  expect(resolve(added.id).name).toBe('Harbour')
})

it('removing a connection nothing records deletes its row and its key, and no other key', async () => {
  const added = add('Fictional bakery')
  await keys.set('codex', 'fictional-added-key', added.id)
  await keys.set('codex', 'fictional-built-in-key')

  await remove(added.id)

  expect(ids()).toEqual(['codex:sign-in', 'codex:api-key'])
  expect(removedProviderConnection(db, 'codex', added.id)).toBeUndefined()
  expect(keys.status('codex', added.id).set).toBe(false)
  expect(await keys.read('codex')).toBe('fictional-built-in-key')
})

it('removing a recorded connection keeps it, named as removed, and moves nothing', async () => {
  const store = createSessionStore(db)
  const record = (name: string) => {
    const added = add(name)
    store.create({
      id: `fictional-${added.id}`,
      provider: 'codex',
      cwd: userData,
      approvalMode: 'ask',
      profileId: 'fictional',
      connectionId: added.id,
    })
    return added
  }
  const first = record('Fictional bakery')
  await keys.set('codex', 'fictional-added-key', first.id)
  await remove(first.id)

  expect(store.connectionOf(`fictional-${first.id}`)).toBe(first.id)
  expect(ids()).toEqual(['codex:sign-in', 'codex:api-key'])
  expect(() => resolve(first.id)).toThrow(ProviderConnectionUnavailable)
  expect(removedProviderConnection(db, 'codex', first.id)).toMatchObject({
    name: 'Fictional bakery (removed)',
    enabled: false,
  })
  expect(keys.status('codex', first.id).set).toBe(false)

  // The name is free again, and a second removal of it is numbered.
  const second = record('Fictional bakery')
  await remove(second.id)
  expect(removedProviderConnection(db, 'codex', second.id)?.name).toBe(
    'Fictional bakery (removed 2)',
  )
})

it('the built-in connections stay: removing the key one removes its key only', async () => {
  await keys.set('codex', 'fictional-built-in-key')
  await remove('codex:api-key')
  expect(ids()).toEqual(['codex:sign-in', 'codex:api-key'])
  expect(keys.status('codex').set).toBe(false)
  await expect(remove('codex:sign-in')).rejects.toThrow('The subscription can’t be removed.')
})
