import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { DEFAULT_PROFILE_ID, listProfileIds, readProfileIds } from '../src/main/profiles'

const folders: string[] = []
afterEach(() =>
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })),
)

/** The agent list's read off the main thread (1323) answers what the listing on it answers. */
async function bothRead(root: string, provider?: Provider): Promise<string[]> {
  const listed = listProfileIds(root, provider)
  expect(await readProfileIds(root, provider)).toEqual(listed)
  return listed
}

it('lists a provider’s existing homes without mistaking another provider’s home for its own', async () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
  folders.push(root)
  mkdirSync(join(root, 'provider-homes/default/lark/claude'), { recursive: true })
  mkdirSync(join(root, 'provider-homes/default/wren/codex'), { recursive: true })
  expect(await bothRead(root)).toEqual([DEFAULT_PROFILE_ID, 'lark', 'wren'])
  expect(await bothRead(root, 'claude')).toEqual([DEFAULT_PROFILE_ID, 'lark'])
  expect(await bothRead(root, 'codex')).toEqual([DEFAULT_PROFILE_ID, 'wren'])
})

it('lists only a profile whose provider folder is really there', async () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
  folders.push(root)
  const homes = join(root, 'provider-homes/default')
  mkdirSync(join(homes, 'lark/claude'), { recursive: true })
  // A profile folder with no home in it, and one holding only a link to a home, are not listed.
  mkdirSync(join(homes, 'bare'), { recursive: true })
  mkdirSync(join(homes, 'linked'), { recursive: true })
  symlinkSync(join(homes, 'lark/claude'), join(homes, 'linked/claude'))
  expect(await bothRead(root)).toEqual([DEFAULT_PROFILE_ID, 'lark'])
  expect(await bothRead(root, 'codex')).toEqual([DEFAULT_PROFILE_ID])
})

it.skipIf(process.platform === 'win32')(
  'fails the list for a profile folder it cannot read',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
    folders.push(root)
    const profile = join(root, 'provider-homes/default/locked')
    mkdirSync(join(profile, 'claude'), { recursive: true })
    chmodSync(profile, 0o000)
    try {
      expect(() => listProfileIds(root)).toThrow()
      await expect(readProfileIds(root)).rejects.toThrow()
    } finally {
      chmodSync(profile, 0o700)
    }
  },
)

it('lists the default first and the rest in code-unit order, with no folder at all or with one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-provider-list-'))
  folders.push(root)
  expect(await bothRead(root)).toEqual([DEFAULT_PROFILE_ID])
  const homes = join(root, 'provider-homes/default')
  for (const name of ['wren', 'Zed', 'ana', DEFAULT_PROFILE_ID, 'bad name', 'two'])
    mkdirSync(join(homes, name, 'codex'), { recursive: true })
  mkdirSync(join(homes, 'two/claude'), { recursive: true })
  expect(await bothRead(root)).toEqual([DEFAULT_PROFILE_ID, 'Zed', 'ana', 'two', 'wren'])
  expect(await bothRead(root, 'claude')).toEqual([DEFAULT_PROFILE_ID, 'two'])
})
