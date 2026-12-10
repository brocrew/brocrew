import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { createConnections } from '../src/main/connections'
import { registeredKinds } from '../src/main/connections/kinds'
import { resolveProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'

const provider = 'opencode'
const localUrl = 'http://127.0.0.1:11434/v1'
const paidUrl = 'https://models.example.invalid/v1'
const localKind = 'opencode-local'
const keyKind = 'opencode-api-key'
const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanUp of cleanups.splice(0)) cleanUp()
})

async function connections() {
  const folder = mkdtempSync(join(tmpdir(), 'endpoint-connections-'))
  const db = openDatabase(join(folder, 'workspace.db'))
  cleanups.push(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  applyMigrations(db, migrations)
  const apiKeys = await ApiKeys.open(folder)
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const face = createConnections({ db, apiKeys, kinds })
  return {
    face,
    apiKeys,
    resolve: (connectionId?: string) =>
      resolveProviderConnection(db, {
        provider,
        keySaved: false,
        ...(connectionId === undefined ? {} : { connectionId }),
        addedKeySaved: (id) => apiKeys.status(provider, id).set,
      }),
  }
}

async function added(
  face: Awaited<ReturnType<typeof connections>>['face'],
  kindId: string,
  name: string,
  fields: Record<string, string>,
) {
  const reply = await face.add({ provider, kindId, name, fields })
  if ('refused' in reply) throw new Error(reply.refused)
  return reply.connection
}

it('offers a local endpoint with no key and picks it without a subscription', async () => {
  const { face, resolve } = await connections()
  const kinds = face.kinds(provider)
  expect(kinds.map(({ id, signIn, connectionId }) => [id, signIn, connectionId])).toEqual([
    [localKind, false, undefined],
    [keyKind, false, undefined],
  ])
  expect(kinds[0]?.fields.map(({ name, secret }) => [name, secret])).toEqual([['baseUrl', false]])
  expect(kinds[1]?.fields.map(({ name, secret }) => [name, secret])).toEqual([
    ['baseUrl', false],
    ['key', true],
  ])
  expect(() => resolve()).toThrow('unavailable')
  const local = await added(face, localKind, 'Fictional local models', { baseUrl: localUrl })
  expect(resolve()).toMatchObject({ id: local.id, baseUrl: localUrl, authMethod: 'none' })
  expect(face.list(provider)).toEqual([
    expect.objectContaining({ id: local.id, kind: localKind, fields: { baseUrl: localUrl } }),
  ])
})

it('keeps endpoint keys and route changes scoped to the selected record', async () => {
  const { face, apiKeys, resolve } = await connections()
  const first = await added(face, keyKind, 'Fictional first endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-first-key',
  })
  const second = await added(face, keyKind, 'Fictional second endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-second-key',
  })
  expect(resolve().id).toBe(first.id)
  await face.update(first.id, {
    provider,
    fields: { baseUrl: 'https://new.example.invalid/v1', key: 'fictional-replacement' },
  })
  expect(resolve(first.id).baseUrl).toBe('https://new.example.invalid/v1')
  expect(resolve(second.id).baseUrl).toBe(paidUrl)
  expect((await apiKeys.current(provider, first.id))?.key).toBe('fictional-replacement')
  expect((await apiKeys.current(provider, second.id))?.key).toBe('fictional-second-key')
  await face.keys.forget(provider, first.id)
  expect(resolve().id).toBe(second.id)
  expect((await apiKeys.current(provider, second.id))?.key).toBe('fictional-second-key')
})

it('keeps an SSH execution host on its existing route and validates model URLs separately', async () => {
  const { face } = await connections()
  const server = face.addServer({ provider: 'codex', name: 'Fictional server', host: 'build-box' })
  expect(server.host).toBe('build-box')
  expect(server.fields).toBeUndefined()
  await expect(
    added(face, localKind, 'Fictional invalid endpoint', { baseUrl: 'build-box' }),
  ).rejects.toThrow('URL')
  expect(face.list(provider)).toEqual([])
  expect(face.list('codex')).toContainEqual(server)
})
