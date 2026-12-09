import { describe, expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'

/** A host that only records which read it was asked for — nothing else is reachable here. */
function aRecordingHost(): { host: RuntimeHost; asked: string[] } {
  const asked: string[] = []
  const host = {
    agentMemory: (profileId: string) => {
      asked.push(`first-page:${profileId}`)
      return { profileId, notes: [] }
    },
    agentMemoryPage: (profileId: string, after: string | null, limit: number) => {
      asked.push(`page:${profileId}:${String(after)}:${String(limit)}`)
      return { profileId, notes: [] }
    },
  } as unknown as RuntimeHost
  return { host, asked }
}

const FIRST_PAGE = { kind: 'agentMemory', profileId: 'pm' }
const A_PAGE = { kind: 'agentMemory', profileId: 'pm', after: 'topic-19.md', limit: 20 }

describe('the memory read chooses the requested page', () => {
  for (const [arm, command, read] of [
    ['the first page', FIRST_PAGE, 'first-page:pm'],
    ['a page named', A_PAGE, 'page:pm:topic-19.md:20'],
  ] as const) {
    it(`${arm}: the window reads it`, async () => {
      const { host, asked } = aRecordingHost()
      await executeRuntimeCommand(host, new RecordingSink('owner:1', true), command)
      expect(asked).toEqual([read])
    })
  }
})
