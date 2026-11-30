import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { BUNDLE_MARKER } from '../src/main/runtime/factory-text'
import { BUNDLE_LEAF } from '../src/main/runtime/profile-bundle'
import { F093World } from './lib/f093-host'
import { treeOf } from './lib/folder-tree'

/**
 * Card 49: opening a recorded conversation, and reading what its agent was given, write nothing
 * into its provider home, on both providers. Only a start publishes the profile's bundle there.
 */

describe.each<Provider>(['claude', 'codex'])(
  '%s: a look writes nothing into the home',
  (provider) => {
    let world: F093World

    beforeEach(() => {
      world = new F093World()
    })

    afterEach(async () => {
      await world.dispose()
    })

    it('a start publishes the profile’s bundle into its home', async () => {
      const host = world.buildHost()
      await world.open(host, provider, 'fictional-lead')
      const leaf = join(world.homeOf(provider, 'fictional-lead'), BUNDLE_LEAF[provider])
      expect(readFileSync(leaf, 'utf8').startsWith(BUNDLE_MARKER)).toBe(true)
    })

    it('opening a stopped conversation leaves its home as it was, after its rules changed', async () => {
      const host = world.buildHost()
      const id = await world.open(host, provider, 'fictional-lead')
      await host.close(id, world.window)
      await host.instructAgent(
        'fictional-lead',
        'A rule written after the start.',
        undefined,
        world.window,
      )
      const home = world.homeOf(provider, 'fictional-lead')
      const before = treeOf(home)

      const looked = await host.look(id, world.window, false)
      expect(looked.providerHome).toBe(home)
      expect(treeOf(home)).toEqual(before)
      expect(readFileSync(join(home, BUNDLE_LEAF[provider]), 'utf8')).not.toContain(
        'A rule written after the start.',
      )
    })

    it('opening and reading a conversation that never started here writes no bundle', async () => {
      const host = world.buildHost()
      const home = world.homeOf(provider, 'fictional-lead')
      mkdirSync(home, { recursive: true })
      world.store.adopt({
        id: 'sess_fictional_adopted',
        provider,
        sessionId: 'ext_fictional_adopted',
        cwd: world.project,
        profileId: 'fictional-lead',
        createdAt: 1_000,
        updatedAt: 2_000,
      })
      const before = treeOf(home)

      await host.look('sess_fictional_adopted', world.window, false)
      const read = await host.whatThisAgentWasGiven('sess_fictional_adopted')
      expect(read.launch.recorded).toBe(false)
      expect(read.files[0]?.kind).toBe('profile-instructions')
      expect(read.files[0]?.text?.startsWith(BUNDLE_MARKER)).toBe(true)

      expect(existsSync(join(home, BUNDLE_LEAF[provider]))).toBe(false)
      expect(treeOf(home)).toEqual(before)
    })
  },
)
