import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  putOnTheSignIn,
  type CodexSubscriptionSeams,
} from '../src/main/connections/codex/subscription'

/** Codex keeps its plugin catalog once, not once per agent. */

const links = vi.hoisted(() => ({ refused: false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    symlinkSync: (...args: Parameters<typeof fs.symlinkSync>) => {
      // Only the catalog's link: the sign-in beside it is not this test's.
      if (links.refused && String(args[1]).endsWith('remote_plugin_catalog.link'))
        throw Object.assign(new Error('no links here'), { code: 'EPERM' })
      fs.symlinkSync(...args)
    },
  }
})

let root: string
const homeOf = (profile: string) => join(root, profile, 'codex')
const catalogOf = (profile: string) => join(homeOf(profile), 'cache', 'remote_plugin_catalog')
const downloaded = (profile: string, name: string, text: string) => {
  mkdirSync(catalogOf(profile), { recursive: true })
  writeFileSync(join(catalogOf(profile), name), text)
}
const launch = (profile: string) => {
  mkdirSync(homeOf(profile), { recursive: true })
  const seams = {
    paths: { managedRoot: root, defaultProfile: 'settings', homeOf },
  } as unknown as CodexSubscriptionSeams
  return putOnTheSignIn(seams, homeOf(profile), false)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'one-catalog-'))
  // A launch puts the home on the workspace's sign-in first, so there is one.
  const signIn = join(root, 'codex-sign-ins', 'workspace')
  mkdirSync(signIn, { recursive: true })
  writeFileSync(
    join(signIn, 'auth.json'),
    JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'fictional-account' } }),
  )
})
afterEach(async () => {
  links.refused = false
  await rm(root, { recursive: true, force: true })
})

describe('one Codex plugin catalog', () => {
  it('removes the copy an agent had downloaded and links it to the settings home', async () => {
    downloaded('settings', 'abc.json', 'the catalog')
    downloaded('writer', 'abc.json', 'its own copy')

    await launch('writer')
    await launch('writer')

    expect(lstatSync(catalogOf('writer')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(catalogOf('writer'), 'abc.json'), 'utf8')).toBe('the catalog')
  })

  it('links an agent that has none, so what it downloads is kept once', async () => {
    await launch('writer')
    await launch('reader')
    writeFileSync(join(catalogOf('writer'), 'abc.json'), 'the catalog')

    expect(readFileSync(join(catalogOf('reader'), 'abc.json'), 'utf8')).toBe('the catalog')
  })

  it('leaves the settings home as it is', async () => {
    downloaded('settings', 'abc.json', 'the catalog')

    await launch('settings')

    expect(lstatSync(catalogOf('settings')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(catalogOf('settings'), 'abc.json'), 'utf8')).toBe('the catalog')
  })

  it('keeps the shared catalog when an agent is removed', async () => {
    await launch('writer')
    writeFileSync(join(catalogOf('writer'), 'abc.json'), 'the catalog')

    rmSync(homeOf('writer'), { recursive: true, force: true })

    expect(existsSync(join(catalogOf('settings'), 'abc.json'))).toBe(true)
  })

  it('leaves an agent its own copy, and starts it, where a link is refused', async () => {
    downloaded('writer', 'abc.json', 'its own copy')
    links.refused = true

    await launch('writer')

    expect(lstatSync(catalogOf('writer')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(catalogOf('writer'), 'abc.json'), 'utf8')).toBe('its own copy')
  })

  it('starts the agent all the same when the shared folder cannot be made', async () => {
    mkdirSync(join(homeOf('settings'), 'cache'), { recursive: true })
    writeFileSync(catalogOf('settings'), 'not a folder')
    downloaded('writer', 'abc.json', 'the catalog')

    await launch('writer')

    expect(readFileSync(join(catalogOf('writer'), 'abc.json'), 'utf8')).toBe('the catalog')
  })
})
