import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { shareCodexSignIn } from '../src/codex/shared-sign-in'
import { codexHomesUnder, signIn } from './fixtures/codex-sign-in-homes'

describe('the workspace sign-in through a linked folder', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'codex-linked-workspace-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it.each(['brobot', 'fern'])('keeps the Settings sign-in when %s starts first', async (first) => {
    const actual = join(root, 'real', 'nested', 'workspace')
    const linked = join(root, 'shortcut')
    mkdirSync(actual, { recursive: true })
    symlinkSync(actual, linked, 'junction')
    const { homeOf } = codexHomesUnder(() => linked)
    for (const profile of ['brobot', 'fern']) mkdirSync(homeOf(profile), { recursive: true })

    // Settings still reads the account link made by an earlier BroCrew.
    const account = join(actual, 'codex-sign-ins', 'legacy-account')
    mkdirSync(account, { recursive: true })
    const held = join(account, 'auth.json')
    const original = JSON.stringify(signIn('acct-fictional', 'key-one', '2026-11-24T09:00:00Z'))
    writeFileSync(held, original)
    symlinkSync(held, join(homeOf('brobot'), 'auth.json'))

    const options = { managedRoot: linked, ownHome: homeOf('brobot') }
    await shareCodexSignIn(homeOf(first), options)
    for (const profile of ['brobot', 'fern']) {
      await shareCodexSignIn(homeOf(profile), options)
      expect(readFileSync(join(homeOf(profile), 'auth.json'), 'utf8')).toBe(original)
      expect(realpathSync(join(homeOf(profile), 'auth.json'))).toBe(realpathSync(held))
    }

    const renewed = JSON.stringify(signIn('acct-fictional', 'key-two', '2026-11-25T09:00:00Z'))
    writeFileSync(held, renewed)
    for (const profile of ['brobot', 'fern'])
      expect(readFileSync(join(homeOf(profile), 'auth.json'), 'utf8')).toBe(renewed)
  })

  it.each(['brobot', 'fern'])(
    'a sign-in file that was gone while %s started is found again once it is back',
    async (starts) => {
      const managed = join(root, 'workspace')
      const { homeOf } = codexHomesUnder(() => managed)
      for (const profile of ['brobot', 'fern']) mkdirSync(homeOf(profile), { recursive: true })
      const computers = join(root, 'computer', 'auth.json')
      mkdirSync(join(root, 'computer'))
      const write = (key: string) =>
        writeFileSync(
          computers,
          JSON.stringify(signIn('acct-fictional', key, '2026-11-24T09:00:00Z')),
        )
      write('key-one')
      symlinkSync(computers, join(homeOf('brobot'), 'auth.json'))
      const options = { managedRoot: managed, ownHome: homeOf('brobot') }
      for (const profile of ['brobot', 'fern']) await shareCodexSignIn(homeOf(profile), options)

      rmSync(computers)
      await expect(shareCodexSignIn(homeOf(starts), options)).rejects.toThrow(
        'this workspace has no Codex sign-in yet',
      )
      write('key-two')
      for (const profile of ['brobot', 'fern'])
        expect(readFileSync(join(homeOf(profile), 'auth.json'), 'utf8')).toContain('key-two')
    },
  )

  it('a link to anywhere else that leads nowhere is still removed', async () => {
    const managed = join(root, 'workspace')
    const { homeOf } = codexHomesUnder(() => managed)
    const own = homeOf('brobot')
    mkdirSync(own, { recursive: true })
    symlinkSync(join(root, 'never-there.json'), join(own, 'auth.json'))
    await expect(shareCodexSignIn(own, { managedRoot: managed, ownHome: own })).rejects.toThrow(
      'this workspace has no Codex sign-in yet',
    )
    expect(lstatSync(join(own, 'auth.json'), { throwIfNoEntry: false })).toBeUndefined()
  })
})
