import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { exportSessionWorld, type ExportTranscriptFixture } from './lib/export-session-world'
import { aDoor } from './helpers/a-door'

/** The connection an unchosen conversation runs on here, as the first start would link it. */
const connectionFor = (provider: Provider): ProviderConnection => ({
  id: `${provider}:api-key`,
  provider,
  name: 'API key',
  authMethod: 'api-key',
  credentialSource: 'provider-api-key',
  baseUrl: null,
  enabled: true,
  contractVersion: 1,
})
const door = aDoor(() => '/fictional', [], { chosen: connectionFor })

describe('a conversation taken into the Library records its connection', () => {
  let fixture: ExportTranscriptFixture
  const world = exportSessionWorld(() => fixture)
  const { buildHost, otherMachine } = world

  const aFileInTheUsersHome = () => {
    const { dir } = world.scratch
    const cwd = join(dir, 'cedar-project')
    const sessionId = 'fictional-cedar'
    const message = { role: 'user', content: 'Sketch a cedar bench.' }
    const text = `${JSON.stringify({ type: 'user', cwd, sessionId, message })}\n`
    fixture = { cwd, sessionId, text }
    const path = join(dir, 'fictional-user-home.jsonl')
    writeFileSync(path, text)
    const found = [
      {
        provider: 'claude' as const,
        sessionId,
        cwd,
        profileId: null,
        path,
        bytes: Buffer.byteLength(text),
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ]
    return { sessionId, found: () => ({ found, skipped: [] }) }
  }

  it('found by a scan of the provider homes', async () => {
    aFileInTheUsersHome()
    const { store } = world.scratch
    const host = buildHost({ door })
    const sessionId = 'fictional-cedar'
    world.plantFixture()
    await host.adoptSessions()

    const adopted = store.findByProviderRef('claude', sessionId)
    expect(adopted).not.toBeNull()
    expect(store.connectionOf(adopted!)).toBe('claude:api-key')
  })

  it('imported out of the person’s own home', async () => {
    const { sessionId, found } = aFileInTheUsersHome()
    const { store } = world.scratch
    const host = buildHost({ door, userHomeSessions: found })

    await host.importUserHomeSession('claude', sessionId)

    const imported = store.findByProviderRef('claude', sessionId)
    expect(imported).not.toBeNull()
    expect(store.connectionOf(imported!)).toBe('claude:api-key')
  })

  it('restored from a bundle', async () => {
    aFileInTheUsersHome()
    const archived = await world.archivedSession()
    const exported = await buildHost().exportSession({ sessionId: archived, exportKind: 'bundle' })
    const away = otherMachine('another-machine.sqlite')
    const host = buildHost({ door, store: away.store }, away.store)

    const restored = await host.importBundleFile(exported.path)

    if (!restored.ok) throw new Error(restored.reason)
    expect(away.store.connectionOf(restored.sessionId)).toBe('claude:api-key')
  })
})
