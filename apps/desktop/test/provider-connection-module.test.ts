import { idleOpencode } from './helpers/idle-opencode'
import { expect, it, vi } from 'vitest'
import { providerRecord } from '@brobot2/shared'
import { createProviderModules } from '../src/main/providers'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

it('registers connection operations inside modules without probing a program, login or home', async () => {
  const db = openDatabase(':memory:')
  try {
    applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
    const sideEffect = vi.fn(() => {
      throw new Error('No provider work during metadata admission')
    })
    const paths = providerRecord((provider) => ({
      managedRoot: '/fictional/homes',
      defaultProfile: 'fern',
      homeOf: (profile: string) => `/fictional/${profile}/${provider}`,
      profiles: () => ['fern'],
      assertMayOpen: sideEffect,
    }))
    const sources = providerRecord((provider) => ({
      provider,
      list() {
        return listProviderConnections(db, this.provider)
      },
      resolve(connectionId?: string | null) {
        return resolveProviderConnection(db, {
          provider: this.provider,
          connectionId,
          keySaved: false,
        })
      },
    }))
    const modules = Reflect.apply(createProviderModules, undefined, [
      (provider: keyof typeof paths) => paths[provider],
      {
        claude: { runtime: { program: sideEffect }, home: { provisionHome: sideEffect }, auth: {} },
        codex: {
          runtime: { command: sideEffect },
          home: { provisionHome: sideEffect },
          auth: { command: sideEffect },
        },
        opencode: idleOpencode,
      },
      (provider: keyof typeof sources) => sources[provider],
    ]) as ReturnType<typeof createProviderModules>
    for (const provider of ['claude', 'codex'] as const) {
      const operations = Reflect.get(modules.access[provider], 'connections') as
        typeof sources.claude | undefined
      expect(operations).toBeDefined()
      expect(operations).toBe(sources[provider])
      expect(operations?.list().map((item) => item.id)).toEqual([
        `${provider}:sign-in`,
        `${provider}:api-key`,
      ])
      expect(operations?.resolve().id).toBe(`${provider}:sign-in`)
      expect(operations?.resolve(null)).toEqual(operations?.resolve(undefined))
      expect(operations?.resolve(`${provider}:api-key`)).toMatchObject({
        id: `${provider}:api-key`,
        authMethod: 'api-key',
      })
    }
    expect(sideEffect).not.toHaveBeenCalled()
  } finally {
    db.close()
  }
})
