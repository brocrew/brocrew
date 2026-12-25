import { expect, it } from 'vitest'
import type { AuthState } from '../src/shared/runtime-ipc'
import type { OfferedConnection } from '../src/shared/provider-launch'
import { modelPickerSection } from '../src/renderer/src/lib/model-picker-section'

const EMPTY = 'Ollama has no models yet. Download one, then press Check again.'

/** The picker's words for an OpenCode connection whose list did not load. */
function field(auth: AuthState, more: Partial<OfferedConnection> = {}, settingUpServer = false) {
  const connection: OfferedConnection = {
    id: 'oven',
    provider: 'opencode',
    name: 'Oven',
    authMethod: 'none',
    credentialSource: 'none',
    enabled: true,
    kind: 'opencode-local',
    auth,
    ...more,
  }
  const list = {
    provider: 'opencode' as const,
    notAsked: { ok: false as const, reason: 'refused' as const, detail: 'It lists no models.' },
    standIn: null,
    models: [],
    lastPicked: null,
    startsOn: null,
  }
  const lists = {
    held: () => ({ state: 'answered' as const, list, connections: [connection] }),
    choices: () => ({ settingUpServer }),
  }
  const ready = more.authMethod === 'api-key' ? false : null
  const asked = [undefined, ready, null, 'OpenCode', 'oven', 'oven'] as const
  const kinds = { signsIn: () => false }
  const section = modelPickerSection(
    lists as never,
    'opencode',
    ...asked,
    undefined,
    undefined,
    [],
    kinds,
  )
  return section.field
}

it.each<[string, AuthState, Partial<OfferedConnection>, string]>([
  ['a model server', { state: 'unknown', reason: EMPTY, server: 'cannot-connect' }, {}, EMPTY],
  [
    'a server over SSH',
    { state: 'unknown', reason: 'Disconnected.', server: 'disconnected' },
    { sshHost: 'oven' },
    "Can't connect to Oven.",
  ],
  [
    'a server over SSH that is out of reach',
    { state: 'unknown', reason: 'ssh: raw', server: 'cannot-connect', linkFailed: true },
    { sshHost: 'oven' },
    "Can't connect to Oven.",
  ],
  [
    'a server over SSH that could not be set up',
    { state: 'unknown', reason: "The server's disk is full.", server: 'cannot-connect' },
    { sshHost: 'oven' },
    "The server's disk is full.",
  ],
])('says what is wrong with %s, and offers to check it again', (_, auth, more, message) => {
  expect(field(auth, more)).toMatchObject({ message, retry: true, retryWords: 'Check again' })
})

it('keeps its own words for a list that fails on a server that answers', () => {
  const said = field({ state: 'usable', login: 'none', expiresAt: null })
  expect(said).toMatchObject({ message: "Couldn't load OpenCode's models. Try again." })
  expect(said.retryWords).toBeUndefined()
})

it('keeps the problem and retry on the chosen connection while another server sets up', () => {
  const cannotConnect = { state: 'unknown', reason: EMPTY, server: 'cannot-connect' } as const
  expect(field(cannotConnect, {}, true)).toMatchObject({
    message: EMPTY,
    retry: true,
    retryWords: 'Check again',
  })
  const failed = { state: 'unknown', reason: 'Key check failed.' } as const
  const key = { authMethod: 'api-key' } as const
  expect(field(failed, key, true)).toEqual(field(failed, key))
  expect(field(failed, key, true).retry).toBe(true)
})
