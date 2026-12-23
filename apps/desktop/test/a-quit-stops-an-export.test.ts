import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { exportSessionWorld, type ExportTranscriptFixture } from './lib/export-session-world'

const text = readFileSync(join(import.meta.dirname, 'fixtures/claude-transcript.jsonl'), 'utf8')
const first = text
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as { sessionId?: string; cwd?: string })
  .find((record) => typeof record.cwd === 'string')!

let fixture: ExportTranscriptFixture = { sessionId: first.sessionId!, cwd: first.cwd!, text }
const { scratch, plantFixture, buildHost, archivedSession } = exportSessionWorld(() => fixture)

it.each(['native', 'bundle'] as const)(
  'a quit stops a %s export and waits until its half-written file is gone',
  async (exportKind) => {
    fixture = { ...fixture, text }
    const sessionId = await archivedSession()
    // The provider's file is long enough for many batches.
    fixture = { ...fixture, text: text.repeat(400) }
    plantFixture()
    const exports = join(scratch.dir, 'exports-at-quit')
    const host = buildHost({ exportDirectory: () => exports })
    const files = () =>
      existsSync(exports)
        ? readdirSync(exports, { recursive: true, withFileTypes: true }).filter((one) =>
            one.isFile(),
          )
        : []
    const exporting = host.exportSession({ sessionId, exportKind }).then(
      () => 'finished',
      (error: Error) => error.message,
    )
    await vi.waitFor(() => expect(files()).toHaveLength(1), { interval: 1 })
    host.stopSweeping()
    await host.drainArchiveWork()
    expect(files()).toEqual([])
    expect(await exporting).toContain('closing')
  },
)
