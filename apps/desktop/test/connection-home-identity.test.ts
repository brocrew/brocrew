import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProviderHomes, HOME_FOLDER, providerHomesRoot } from '../src/main/profiles'
import { deriveProviderHome } from '../src/main/connections/homes'

let userData: string
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'fictional-connection-homes-'))
})
afterEach(() => rmSync(userData, { recursive: true, force: true }))

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a profile has one home, which no connection changes`, () => {
    const home = deriveProviderHome(userData, { profileId: 'fern', provider })
    expect(home).toBe(join(providerHomesRoot(userData), HOME_FOLDER, 'fern', provider))
    mkdirSync(home, { recursive: true })
    expect(listProviderHomes(userData)).toEqual([{ profileId: 'fern', provider, path: home }])
  })
}

it('home enumeration ignores folders that name no provider', () => {
  const profile = join(providerHomesRoot(userData), HOME_FOLDER, 'fern')
  const home = deriveProviderHome(userData, { profileId: 'fern', provider: 'codex' })
  mkdirSync(home, { recursive: true })
  mkdirSync(join(profile, 'runbooks'), { recursive: true })
  mkdirSync(join(profile, 'unknown-provider'), { recursive: true })
  expect(listProviderHomes(userData)).toEqual([
    { profileId: 'fern', provider: 'codex', path: home },
  ])
})
