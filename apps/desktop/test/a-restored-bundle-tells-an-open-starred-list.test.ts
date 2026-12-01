import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { exportSessionWorld, type ExportTranscriptFixture } from './lib/export-session-world'

describe('a restored bundle and the Starred list', () => {
  let fixture: ExportTranscriptFixture
  const world = exportSessionWorld(() => fixture)
  const { archivedSession, buildHost, otherMachine } = world

  it('notifies Starred when a bundle makes a previously starred home transcript readable', async () => {
    const { dir } = world.scratch
    const cwd = join(dir, 'willow-project')
    const message = { role: 'user', content: 'Sketch a willow fence.' }
    const line = JSON.stringify({ type: 'user', cwd, sessionId: 'fictional-willow', message })
    fixture = { cwd, sessionId: 'fictional-willow', text: `${line}\n` }
    const sessionId = await archivedSession()
    const exported = await buildHost().exportSession({ sessionId, exportKind: 'bundle' })
    const target = { provider: 'claude' as const, providerSessionId: fixture.sessionId }
    const changes: string[] = []
    const away = otherMachine('starred-destination.sqlite')
    const destination = buildHost(
      {
        discoverSessions: NO_DISCOVERY,
        announce: ({ what }) => void changes.push(what),
        userHomeSessions: () => ({
          found: [
            {
              provider: target.provider,
              sessionId: target.providerSessionId,
              cwd: fixture.cwd,
              path: join(dir, 'fictional-home-source.jsonl'),
              bytes: fixture.text.length,
              createdAt: 1_000,
              updatedAt: 2_000,
              profileId: null,
            },
          ],
          skipped: [],
        }),
      },
      away.store,
    )
    await destination.setStarredConversation({ target, starred: true })
    expect(await destination.listStarredConversations()).toMatchObject([
      { ...target, recordId: null, readable: false },
    ])
    changes.length = 0

    const result = await destination.importBundleFile(exported.path)
    if (!result.ok) throw new Error(result.reason)
    expect(result.already).toBe(false)
    expect(await destination.listStarredConversations()).toMatchObject([
      { ...target, recordId: result.sessionId, readable: true },
    ])
    expect(changes).toContain('conversations')
    expect(changes).toContain('starred-conversations')
  })
})
