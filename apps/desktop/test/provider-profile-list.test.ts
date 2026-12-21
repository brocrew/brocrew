import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { DEFAULT_PROFILE_ID, listProfileIds } from '../src/main/profiles'

const folders: string[] = []
afterEach(() =>
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })),
)
it('lists a provider’s existing homes without mistaking another provider’s home for its own', () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
  folders.push(root)
  mkdirSync(join(root, 'provider-homes/default/lark/claude'), { recursive: true })
  mkdirSync(join(root, 'provider-homes/default/wren/codex'), { recursive: true })
  expect(listProfileIds(root)).toEqual([DEFAULT_PROFILE_ID, 'lark', 'wren'])
  expect(listProfileIds(root, 'claude')).toEqual([DEFAULT_PROFILE_ID, 'lark'])
  expect(listProfileIds(root, 'codex')).toEqual([DEFAULT_PROFILE_ID, 'wren'])
})

it('lists only a profile whose provider folder is really there', () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
  folders.push(root)
  const homes = join(root, 'provider-homes/default')
  mkdirSync(join(homes, 'lark/claude'), { recursive: true })
  // A profile folder with no home in it, and one holding only a link to a home, are not listed.
  mkdirSync(join(homes, 'bare'), { recursive: true })
  mkdirSync(join(homes, 'linked'), { recursive: true })
  symlinkSync(join(homes, 'lark/claude'), join(homes, 'linked/claude'))
  expect(listProfileIds(root)).toEqual([DEFAULT_PROFILE_ID, 'lark'])
  expect(listProfileIds(root, 'codex')).toEqual([DEFAULT_PROFILE_ID])
})

it.skipIf(process.platform === 'win32')(
  'fails the list for a profile folder it cannot read',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
    folders.push(root)
    const profile = join(root, 'provider-homes/default/locked')
    mkdirSync(join(profile, 'claude'), { recursive: true })
    chmodSync(profile, 0o000)
    try {
      expect(() => listProfileIds(root)).toThrow()
    } finally {
      chmodSync(profile, 0o700)
    }
  },
)
