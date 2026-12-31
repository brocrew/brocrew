import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { compatibilityConnectionId, type ProviderConnection } from '@brobot2/shared'
import { errorForDisplay } from '../src/main/error-presentation'
import type { KeyAnswer } from '../src/main/connections/key-refusals'
import { ApiKeyUnreadableError } from '../src/shared/api-key-error'
import type { ApiKeyStatus } from '../src/shared/runtime-ipc'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { neutralHostDeps } from './lib/host-fixture'
import { doorOver, RuntimeHost, type TestHostDeps } from './helpers/test-host'

// A saved key that cannot be used is still the person's to see and mend, so the picker keeps its
// connection listed; only a connection with no key saved goes.
const record = (method: 'sign-in' | 'api-key'): ProviderConnection => ({
  id: compatibilityConnectionId('claude', method),
  provider: 'claude',
  name: `fictional ${method}`,
  authMethod: method,
  credentialSource: method === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
  enabled: true,
})
const KEY = record('api-key').id

let folder: string
let status: ApiKeyStatus
let host: RuntimeHost
let deps: TestHostDeps

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'fictional-picker-'))
  status = { provider: 'claude', set: true, setAt: 1, inUse: true }
  deps = {
    store: NULL_SESSION_STORE,
    ...neutralHostDeps(() => folder),
    records: [record('sign-in'), record('api-key')],
    apiKeys: {
      status: () => status,
      read: () => null,
      set: () => null,
      remove: () => false,
    },
    providerHomePath: () => folder,
    resolveCwd: () => folder,
    newSessionId: () => 'fictional-session',
    readProviderConfig: (_provider, home) => ({
      home,
      homeEnv: 'FICTIONAL_HOME',
      model: 'fictional-model',
      authNote: null,
      files: [],
    }),
  }
})

afterEach(async () => {
  await host.closeAll()
  rmSync(folder, { recursive: true, force: true })
})

async function offered(answer?: KeyAnswer) {
  const door = doorOver(deps)
  if (answer !== undefined) door.keys.refusals.note(KEY, 1, answer, 2)
  host = new RuntimeHost({ ...deps, door })
  vi.spyOn(host, 'modelList').mockResolvedValue({
    provider: 'claude',
    models: [],
    lastPicked: null,
    startsOn: null,
    standIn: null,
    notAsked: { ok: false, reason: 'no-profile' },
  })
  vi.spyOn(host, 'checkProviderAuth').mockResolvedValue({
    state: 'usable',
    login: 'account',
    expiresAt: null,
  })
  const choices = await host.providerLaunchChoices('claude', 'fern')
  return choices.connections?.find((row) => row.id === KEY)?.auth
}

it('keeps an unrecorded key connection whose saved key cannot be read', async () => {
  status = {
    ...status,
    setAt: null,
    inUse: false,
    readState: 'unreadable',
    unreadableReason: 'Fictional key to replace.',
  }
  expect(await offered()).toEqual({ state: 'absent', reason: 'Fictional key to replace.' })
})

it('keeps an unrecorded key connection whose account cannot pay', async () => {
  expect(await offered('unpaid')).toEqual({
    state: 'absent',
    reason: 'Key out of credit or at its spending limit.',
  })
})

it.each(['auth', 'auth_stale'] as const)('shares the rejected-key line for %s', async (cause) => {
  const standing = await offered('rejected')
  const shown = errorForDisplay({
    type: 'error',
    message: 'Fictional key diagnostic.',
    fatal: true,
    onAKey: true,
    cause,
  })
  if (shown.type !== 'error') throw new Error('Expected a key notice')
  expect(standing).toEqual({ state: 'stale', reason: shown.presentation?.message })
})

it('says the same thing when the saved key cannot be read before sending or starting', async () => {
  const error = new ApiKeyUnreadableError('claude')
  status = { ...status, setAt: null, inUse: false, readState: 'unreadable' }
  expect(await offered()).toEqual({ state: 'absent', reason: error.message })
})

it('leaves out an unrecorded key connection with no key saved', async () => {
  status = { ...status, set: false, setAt: null, inUse: false }
  expect(await offered()).toBeUndefined()
})

it('offers a usable key without any refusal to say', async () => {
  expect(await offered()).toEqual({ state: 'usable', login: 'api-key', expiresAt: null })
})
