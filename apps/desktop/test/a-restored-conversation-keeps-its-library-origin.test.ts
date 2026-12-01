import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { exportSessionWorld, type ExportTranscriptFixture } from './lib/export-session-world'

describe('a restored conversation already in Library', () => {
  let fixture: ExportTranscriptFixture
  const world = exportSessionWorld(() => fixture)
  const { archivedSession, buildHost, otherMachine } = world

  it('counts a bundle restore as Restored when the same provider file is already listed', async () => {
    const { dir } = world.scratch
    const cwd = join(dir, 'cedar-project')
    const sessionId = 'fictional-cedar'
    const message = { role: 'user', content: 'Sketch a cedar bench.' }
    const line = JSON.stringify({ type: 'user', cwd, sessionId, message })
    fixture = { cwd, sessionId, text: `${line}\n` }
    const archived = await archivedSession()
    const exported = await buildHost().exportSession({
      sessionId: archived,
      exportKind: 'bundle',
    })
    const away = otherMachine('same-provider-file.sqlite')
    // The person's home lists the same provider file, with no record of ours behind it yet.
    const found = [
      {
        provider: 'claude' as const,
        sessionId,
        cwd,
        profileId: null,
        path: join(dir, 'fictional-user-home.jsonl'),
        bytes: Buffer.byteLength(fixture.text),
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ]
    const host = buildHost({ userHomeSessions: () => ({ found, skipped: [] }) }, away.store)
    const before = await host.listLibrary()
    expect(before.entries).toMatchObject([{ recordId: null, origin: 'user-home' }])

    const restored = await host.importBundleFile(exported.path)
    if (!restored.ok) throw new Error(restored.reason)
    expect(restored.already).toBe(false)
    expect(away.store.recordedOne(restored.sessionId)?.restoredFromBundle).toBe(true)

    const all = await host.listLibrary()
    const copies = await host.listLibrary({ filters: { origin: 'restored' } })
    expect(all.entries).toHaveLength(1)
    expect(all.entries[0]?.recordId).toBe(restored.sessionId)
    expect([all.counts.restored, copies.matched]).toEqual([1, 1])
  })
})
