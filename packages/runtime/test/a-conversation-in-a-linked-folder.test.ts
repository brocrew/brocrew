// A provider answers a resume with the folder resolved, while the conversation may have written it
// through a link: Codex records it that way at the start, Claude reports where the link leads now.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResumeError, type RuntimeEvent } from '../src/index'
import { ClaudeRuntime } from '../src/claude'
import { CodexRuntime } from '../src/codex'
import { FakeQuery, collect, firstOfType, has, init } from './fake-claude-query'
import { threadStartResponse } from './fixtures/codex-protocol'
import { FakeTransport, adopt } from './helpers/fake-codex-transport'

let root: string
let folder: string
let link: string
let other: string

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'brocrew-linked-')))
  folder = join(root, 'project')
  link = join(root, 'link')
  other = join(root, 'other')
  mkdirSync(folder)
  mkdirSync(other)
  // A junction is the link a Windows account can make without extra rights.
  symlinkSync(folder, link, process.platform === 'win32' ? 'junction' : 'dir')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Resume a conversation recorded in `written`, with Codex answering `answered`. */
function resumeCodex(written: string, answered: string) {
  const transport = new FakeTransport()
  transport.onRequest('thread/resume', () => threadStartResponse('th_x', answered))
  return new CodexRuntime(adopt(transport)).resume(
    { provider: 'codex', sessionId: 'th_x', cwd: written, rotation: 0 },
    { providerHome: join(root, 'home') },
  )
}

/** Resume a conversation recorded in `written`, with Claude reporting `reported`. */
async function resumeClaude(written: string, reported: string) {
  const query = new FakeQuery()
  const handle = await new ClaudeRuntime(
    () => query,
    async () => true,
  ).resume(
    { provider: 'claude', sessionId: 'sess_x', cwd: written, rotation: 0 },
    { providerHome: join(root, 'home') },
  )
  const events: RuntimeEvent[] = []
  const consumer = collect(handle, events)
  query.emit(init('sess_x', reported))
  return { query, handle, events, consumer }
}

describe('a Codex conversation whose folder is reached through a link', () => {
  it('carries on, and keeps the folder as it was written', async () => {
    const handle = await resumeCodex(link, folder)
    expect(handle.ref?.cwd).toBe(link)
    await handle.close()
  })

  it('carries on when the answer is the linked way of writing the same folder', async () => {
    const handle = await resumeCodex(folder, link)
    expect(handle.ref?.cwd).toBe(folder)
    await handle.close()
  })

  it('is not continued in a really different folder', async () => {
    await expect(resumeCodex(link, other)).rejects.toBeInstanceOf(ResumeError)
    await expect(resumeCodex(folder, other)).rejects.toBeInstanceOf(ResumeError)
  })

  it('is not continued when the link now leads somewhere else and Codex stayed behind', async () => {
    rmSync(link, { recursive: true, force: true })
    symlinkSync(other, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(resumeCodex(link, folder)).rejects.toBeInstanceOf(ResumeError)
  })
})

describe('a Claude conversation whose folder is now reached through a link', () => {
  it('carries on, and keeps the folder as it was written', async () => {
    const { query, handle, events, consumer } = await resumeClaude(link, folder)
    await vi.waitFor(has(events, (e) => e.type === 'session'))
    expect(firstOfType(events, 'session').state).toBe('resumed')
    expect(handle.ref?.cwd).toBe(link)
    await handle.close()
    query.end()
    await consumer
  })

  it('is not continued in a really different folder', async () => {
    const { handle, events, consumer } = await resumeClaude(link, other)
    await vi.waitFor(has(events, (e) => e.type === 'error' && e.fatal === true))
    expect(firstOfType(events, 'error').message).toBe(
      `resume mismatch: expected sess_x@${link}, got sess_x@${other}`,
    )
    expect(handle.ref).toBeNull()
    await consumer
  })
})
