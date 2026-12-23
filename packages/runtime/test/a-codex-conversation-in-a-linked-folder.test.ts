// Codex records a conversation's folder resolved when it starts, and answers a resume with that.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ResumeError } from '../src/index'
import { CodexRuntime } from '../src/codex'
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
function resume(written: string, answered: string) {
  const transport = new FakeTransport()
  transport.onRequest('thread/resume', () => threadStartResponse('th_x', answered))
  return new CodexRuntime(adopt(transport)).resume(
    { provider: 'codex', sessionId: 'th_x', cwd: written, rotation: 0 },
    { providerHome: join(root, 'home') },
  )
}

describe('a Codex conversation whose folder is reached through a link', () => {
  it('carries on, and keeps the folder as it was written', async () => {
    const handle = await resume(link, folder)
    expect(handle.ref?.cwd).toBe(link)
    await handle.close()
  })

  it('carries on when the answer is the linked way of writing the same folder', async () => {
    const handle = await resume(folder, link)
    expect(handle.ref?.cwd).toBe(folder)
    await handle.close()
  })

  it('is not continued in a really different folder', async () => {
    await expect(resume(link, other)).rejects.toBeInstanceOf(ResumeError)
    await expect(resume(folder, other)).rejects.toBeInstanceOf(ResumeError)
  })

  it('is not continued when the link now leads somewhere else and Codex stayed behind', async () => {
    rmSync(link, { recursive: true, force: true })
    symlinkSync(other, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(resume(link, folder)).rejects.toBeInstanceOf(ResumeError)
  })
})
