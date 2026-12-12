import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readSavedMethods } from '../src/main/saved-methods'
import { F093World } from './lib/f093-host'

// "What this agent was given" reads a launch's record, so the saved methods the launch had must be
// on it, from the same reading the turn's words are built from.
it.each(['claude', 'codex'] as const)(
  '%s keeps the saved methods a launch was given on its record, and the agent hears them as before',
  async (provider) => {
    const world = new F093World()
    try {
      const methods = join(world.userData, 'methods')
      mkdirSync(methods, { recursive: true })
      writeFileSync(join(methods, 'rotate.md'), '# Rotate\n')
      const index = '- Rotate the fictional log | weekly | verified 2026-10-12 | rotate.md\n'
      writeFileSync(join(methods, 'index.md'), index)
      const host = world.buildHost(true, {
        savedMethodsFolderFor: () => methods,
        readSavedMethodsFor: (_profile, at) => readSavedMethods(methods, at),
      })
      const { sessionId: id } = await host.createSession(
        {
          provider,
          profileId: 'fictional-reader',
          connectionId: `${provider}:sign-in`,
          model: `fake-${provider}-a`,
          approvalMode: 'auto',
          cwd: world.project,
        },
        world.window,
      )
      const endpoint = world.end.newest()
      await vi.waitFor(() => expect(endpoint.handle.status()).toBe('idle'))
      await host.send(id, 'Read the fictional methods.', world.window)
      await vi.waitFor(() => expect(endpoint.handle.status()).toBe('idle'))
      expect(endpoint.sends.at(-1)).toContain('Rotate the fictional log')

      const given = await host.whatThisAgentWasGiven(id)
      expect(given.savedMethods).toMatchObject({
        given: 'index',
        folder: methods,
        methods: 1,
        leftOut: 0,
      })
      expect(given.savedMethods?.given === 'index' && given.savedMethods.index).toContain(
        'Rotate the fictional log',
      )
    } finally {
      await world.dispose()
    }
  },
)
