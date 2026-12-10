import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  putOnTheSignIn,
  type CodexSubscriptionSeams,
} from '../src/main/connections/codex/subscription'

/** Codex keeps its plugin catalog once, not once per agent. */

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
    provisionCodexAuth: () => undefined,
  } as unknown as CodexSubscriptionSeams
  return putOnTheSignIn(seams, homeOf(profile), false)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'one-catalog-'))
})
afterEach(async () => {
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

  it('starts the agent all the same when the link cannot be made', async () => {
    mkdirSync(join(homeOf('settings'), 'cache'), { recursive: true })
    writeFileSync(catalogOf('settings'), 'not a folder')
    downloaded('writer', 'abc.json', 'the catalog')

    await launch('writer')

    expect(readFileSync(join(catalogOf('writer'), 'abc.json'), 'utf8')).toBe('the catalog')
  })
})
