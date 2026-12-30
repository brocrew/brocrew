import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handedOnTheServer, serverFiles } from '../src/main/remote-server/files'
import { AFakeServer } from './lib/a-fake-server'

/**
 * The files a person attaches to a turn on a server are copied there before their paths reach the
 * provider, and the words it reads name the copies.
 */

let fake: AFakeServer
beforeEach(() => {
  fake = new AFakeServer()
})
afterEach(() => fake.close())

const onTheServer = () =>
  handedOnTheServer(
    serverFiles(
      { host: 'build-box', connection: 'c1', cwd: '/srv/work' },
      { ssh: { sftpProgram: fake.sftp } },
    ),
  )
const attached = (name: string, text: string) => ({
  path: fake.aMacFile(name, text),
  kind: 'file' as const,
  outsideCwd: true,
})

describe.skipIf(process.platform === 'win32')('attachments copied to a server', () => {
  it('names each file by its copy on the server, which holds the same bytes', async () => {
    const [notes, data] = [attached('notes.md', '# notes'), attached('data.csv', 'a,b')]
    const handed = onTheServer()
    const copies = await handed.copy([notes, data])
    const [there, thereToo] = [copies[0]!.path, copies[1]!.path]
    expect(there).not.toBe(notes.path)
    expect(there.startsWith(`${fake.server}/.brocrew/c/c1/files/`)).toBe(true)
    expect(readFileSync(there, 'utf8')).toBe('# notes')
    expect(readFileSync(thereToo, 'utf8')).toBe('a,b')
  })

  it('names the newest copy when the same file is attached again after it changed', async () => {
    const file = attached('notes.md', 'one')
    const handed = onTheServer()
    const first = (await handed.copy([file]))[0]!.path
    fake.aMacFile('notes.md', 'two')
    const second = (await handed.copy([file]))[0]!.path
    expect(second).not.toBe(first)
    expect(readFileSync(second, 'utf8')).toBe('two')
  })

  it('names the server folder and reports entries left out of the copy', async () => {
    const put = vi.fn()
    const putFolder = vi.fn().mockResolvedValue({
      path: '/srv/copied/Project',
      omitted: { count: 1, names: ['a socket'] },
    })
    const handed = handedOnTheServer({ put, putFolder })
    const [copy] = await handed.copy([{ path: fake.mac, kind: 'directory' }])
    expect(putFolder).toHaveBeenCalledWith(fake.mac)
    expect(put).not.toHaveBeenCalled()
    expect(copy).toEqual({
      path: '/srv/copied/Project',
      warning: 'Skipped 1 entry while copying: "a socket".',
    })
  })

  it('says why a copy failed, and names no path for the file', async () => {
    const file = attached('notes.md', 'x')
    fake.say('dies')
    const handed = onTheServer()
    await expect(handed.copy([file])).rejects.toThrow(
      'Could not copy notes.md to the server: Connection closed',
    )
  })

  it('returns the path and warning for each concurrent copy of the same folder', async () => {
    const putFolder = vi
      .fn()
      .mockResolvedValueOnce({ path: '/srv/first', omitted: { count: 1, names: ['first'] } })
      .mockResolvedValueOnce({ path: '/srv/second', omitted: { count: 1, names: ['second'] } })
    const handed = handedOnTheServer({ put: vi.fn(), putFolder })
    const folder = { path: fake.mac, kind: 'directory' as const }
    expect(await Promise.all([handed.copy([folder]), handed.copy([folder])])).toEqual([
      [{ path: '/srv/first', warning: 'Skipped 1 entry while copying: "first".' }],
      [{ path: '/srv/second', warning: 'Skipped 1 entry while copying: "second".' }],
    ])
  })
})
