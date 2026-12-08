import { execFile } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { claudeAuth } from '../src/main/connections/claude/by-connection'
import { aSignInRecord } from './helpers/a-door'

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: vi.fn(),
  execFileSync: vi.fn(() => {
    throw new Error('A fictional check reads no real Keychain.')
  }),
}))

/** Answer the next Keychain read the way a `security` that ended with `failure` would. */
function keychainEnds(failure: object): void {
  vi.mocked(execFile).mockImplementationOnce(((
    _command: string,
    _args: string[],
    _options: object,
    done: (error: Error, stdout: string) => void,
  ) => done(Object.assign(new Error('Fictional security ended.'), failure), '')) as never)
}

const paths = {
  managedRoot: '/fictional/homes',
  defaultProfile: 'fern',
  homeOf: (profile: string) => `/fictional/homes/${profile}/claude`,
  profiles: () => ['fern'],
  assertMayOpen: () => {},
}
const check = () =>
  claudeAuth(paths, { platform: 'darwin' }).check('fern', undefined, aSignInRecord('claude'))

const platform = process.platform
beforeAll(() => Object.defineProperty(process, 'platform', { value: 'darwin' }))
afterAll(() => Object.defineProperty(process, 'platform', { value: platform }))

describe('a Claude sign-in check whose Keychain read does not answer in time', () => {
  it('says it ran out of time, never that nobody is signed in', async () => {
    keychainEnds({ killed: true, signal: 'SIGKILL' })
    expect(await check()).toMatchObject({ state: 'unknown', timedOut: true })
  })

  it('still reports no login when the Keychain answers that there is none', async () => {
    keychainEnds({ killed: false, code: 44 })
    expect(await check()).toMatchObject({ state: 'absent', why: 'no-login' })
  })
})

describe('a Claude sign-in check whose Keychain read fails', () => {
  it.each([{ code: 128 }, { code: 36 }, { code: 'ENOENT' }])(
    'says it could not check and warns with the exit alone ($code)',
    async ({ code }) => {
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      keychainEnds({ killed: false, code, stderr: 'Fictional Keychain output.' })
      expect(await check()).toEqual({ state: 'unknown', reason: "Couldn't check the sign-in." })
      expect(warned.mock.calls).toEqual([[`The macOS Keychain could not be read (exit ${code}).`]])
      warned.mockRestore()
    },
  )
})
