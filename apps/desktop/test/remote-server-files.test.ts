import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { serverFiles } from '../src/main/remote-server/files'
import { AFakeServer } from './lib/a-fake-server'
import { keepResource, readOfferedResource } from '../src/main/resources/resources'
import { pathSaid } from '../src/main/runtime/tool-families/documents'

/**
 * Files go to and from a server with the system `sftp`, over the same ssh settings. Here the
 * "server" is a folder: a stand-in `sftp` runs the batch it is given in it, and can be told to die
 * half-way through a copy. The real `sftp` runs in the container check
 * (apps/desktop/smoke/remote-server-container.smoke.ts).
 */

let fake: AFakeServer
let work: string
let server: string
let mac: string

beforeEach(() => {
  fake = new AFakeServer()
  work = fake.work
  server = fake.server
  mac = fake.mac
})
afterEach(() => fake.close())

const target = () => ({ host: 'build-box', connection: 'c1', cwd: '/srv/work' })
const files = () => serverFiles(target(), { ssh: { sftpProgram: fake.sftp } })
const said = (name: string) => fake.say(name)
const aMacFile = (name: string, text: string) => fake.aMacFile(name, text)
const sftpCalls = () =>
  existsSync(join(work, 'sftp.log'))
    ? readFileSync(join(work, 'sftp.log'), 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as string[])
    : []

describe.skipIf(process.platform === 'win32')('a file goes to the server', () => {
  it('lands under the connection folder, and the path given back is the real one', async () => {
    const path = await files().put(aMacFile('notes.md', '# hello'))
    expect(path.startsWith(`${server}/.brocrew/c/c1/files/`)).toBe(true)
    expect(path.endsWith('/notes.md')).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('# hello')
  })

  it('gives no path for a copy that died half-way', async () => {
    said('dies')
    await expect(files().put(aMacFile('big.md', 'abcdefgh'))).rejects.toThrow(
      /Could not copy big\.md to the server: Connection closed/,
    )
  })

  it('gives each copy a folder of its own, so one never overwrites another', async () => {
    const first = await files().put(aMacFile('a.md', 'one'))
    const second = await files().put(aMacFile('a.md', 'two'))
    expect(second).not.toBe(first)
    expect(readFileSync(first, 'utf8')).toBe('one')
    expect(readFileSync(second, 'utf8')).toBe('two')
  })

  it('keeps quoted names and lets sftp say why a bad name failed', async () => {
    const odd = await files().put(aMacFile('my "odd"\\name.md', 'x'))
    expect(odd.endsWith('/my "odd"\\name.md')).toBe(true)
    const newline = aMacFile('a\nb.md', 'x')
    const failure = await files()
      .put(newline)
      .catch((error: Error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(
      `Could not copy a\nb.md to the server: ${((failure as Error).cause as Error).message}`,
    )
    expect(sftpCalls()).toHaveLength(2)
    expect(readFileSync(odd, 'utf8')).toBe('x')
  })

  it("says ssh's own words when the server cannot be reached", async () => {
    said('unreachable')
    await expect(files().put(aMacFile('a.md', 'x'))).rejects.toThrow(
      'Could not copy a.md to the server: ssh: Could not resolve hostname nowhere: Name or service not known',
    )
  })

  it('asks for the same ssh settings as the rest of the connection', async () => {
    await files().put(aMacFile('a.md', 'x'))
    const [args] = sftpCalls()
    expect(args).toEqual(
      expect.arrayContaining(['BatchMode=yes', 'ConnectTimeout=10', '-b', '-', '--', 'build-box']),
    )
    expect(args).not.toContain('-T')
  })
})

// The stand-in server folder is the whole of it, so a path "on the server" is under it.
const aServerFile = (name: string, text: string) => {
  mkdirSync(join(server, 'srv/work'), { recursive: true })
  const path = join(server, 'srv/work', name)
  writeFileSync(path, text)
  return path
}
const fromHere = () =>
  serverFiles(
    { host: 'build-box', connection: 'c1', cwd: join(server, 'srv/work') },
    { ssh: { sftpProgram: fake.sftp } },
  )

describe.skipIf(process.platform === 'win32')('a file comes from the server', () => {
  it('arrives whole as an ordinary file with its own name, until it is let go', async () => {
    const path = aServerFile('report.md', 'the result')
    const copy = await fromHere().bring(path)
    expect(copy.path.endsWith('/report.md')).toBe(true)
    expect(readFileSync(copy.path, 'utf8')).toBe('the result')
    copy.release()
    expect(existsSync(copy.path)).toBe(false)
  })

  it('reads a relative path from the conversation folder on the server', async () => {
    aServerFile('report.md', 'the result')
    const copy = await fromHere().bring('report.md')
    expect(readFileSync(copy.path, 'utf8')).toBe('the result')
    copy.release()
  })

  it('says what the server said when there is no such file, and leaves nothing behind', async () => {
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith('brocrew-server-file-'))
    await expect(fromHere().bring(join(server, 'srv/work/missing.md'))).rejects.toThrow(
      /Could not copy .*missing\.md from the server: File ".*missing\.md" not found\./,
    )
    const after = readdirSync(tmpdir()).filter((name) => name.startsWith('brocrew-server-file-'))
    expect(after).toEqual(before)
  })

  it('never hands over a copy that died half-way', async () => {
    const path = aServerFile('report.md', 'the result')
    said('dies')
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith('brocrew-server-file-'))
    await expect(fromHere().bring(path)).rejects.toThrow(/from the server: Connection closed/)
    const after = readdirSync(tmpdir()).filter((name) => name.startsWith('brocrew-server-file-'))
    expect(after).toEqual(before)
  })
})

describe.skipIf(process.platform === 'win32')('a BroCrew tool call from the server', () => {
  const answerOf = (text = 'ok') => ({ text, structured: { outcome: 'ok' } })
  let kept = ''

  it('gets its named files as ordinary Mac files for the length of the call, then they go', async () => {
    const report = aServerFile('report.md', 'the result')
    const notes = aServerFile('notes.md', 'the notes')
    let seen: Record<string, unknown> = {}
    const during: string[] = []
    await fromHere().aroundToolCall(
      'reply_to_parent',
      {
        piece: 'W1.2',
        summary: 'done',
        resources: [report, notes],
        resource_paths: [report],
        inputs: [notes],
        result_document: report,
      },
      async (args) => {
        seen = args
        for (const path of args['resources'] as string[]) during.push(readFileSync(path, 'utf8'))
        return answerOf()
      },
    )
    expect(during).toEqual(['the result', 'the notes'])
    const [first, second] = seen['resources'] as string[]
    expect(first).not.toBe(report)
    expect(seen['result_document']).toBe(first)
    expect(seen['resource_paths']).toEqual([first])
    expect(seen['inputs']).toEqual([second])
    expect(seen['piece']).toBe('W1.2')
    expect(seen['summary']).toBe('done')
    expect(existsSync(first!)).toBe(false)
    expect(existsSync(second!)).toBe(false)
  })

  it('lets the files go when the tool throws', async () => {
    const report = aServerFile('report.md', 'x')
    let named = ''
    await expect(
      fromHere().aroundToolCall('update_work', { resources: [report] }, async (args) => {
        named = (args['resources'] as string[])[0]!
        throw new Error('the tool failed')
      }),
    ).rejects.toThrow('the tool failed')
    expect(existsSync(named)).toBe(false)
  })

  it('does not run the tool when a file cannot be copied, even after another was', async () => {
    const report = aServerFile('report.md', 'x')
    const keptRoot = join(work, 'kept')
    const brought = () =>
      readdirSync(tmpdir()).filter((name) => name.startsWith('brocrew-server-file-'))
    const before = brought()
    let ran = false
    await expect(
      fromHere().aroundToolCall(
        'reply_to_parent',
        { resources: [report, '/nowhere.md'] },
        async () => {
          ran = true
          return answerOf()
        },
      ),
    ).rejects.toThrow(/Could not copy \/nowhere\.md from the server/)
    expect(ran).toBe(false)
    expect(existsSync(keptRoot)).toBe(false)
    expect(brought()).toEqual(before)
  })

  it('hands back an ordinary kept file that is still there when the temporary copy is gone', async () => {
    const report = aServerFile('report.md', 'the result')
    const keptRoot = join(work, 'kept')
    let temporary = ''
    await fromHere().aroundToolCall('reply_to_parent', { resources: [report] }, async (args) => {
      temporary = (args['resources'] as string[])[0]!
      // What the real tool does with a path it is given: read it, and keep its bytes.
      const offered = readOfferedResource(temporary)
      if (!offered.ok) throw new Error('the tool could not read it')
      expect(keepResource(keptRoot, offered)).toMatchObject({ ok: true })
      kept = join(keptRoot, offered.sha256, offered.name)
      return answerOf()
    })
    expect(existsSync(temporary)).toBe(false)
    expect(kept.endsWith('/report.md')).toBe(true)
    expect(readFileSync(kept, 'utf8')).toBe('the result')
  })

  it('passes a call with no files straight through, touching nothing', async () => {
    const args = { agent: 'W1.2', text: 'hello' }
    let seen: unknown
    await fromHere().aroundToolCall('message_agent', args, async (given) => {
      seen = given
      return answerOf()
    })
    expect(seen).toEqual(args)
    expect(sftpCalls()).toEqual([])
  })

  it.each(['kept.md', 'a\ttab.md'])(
    'gives read_document back a path that exists on the server (%j)',
    async (name) => {
      const local = aMacFile(name, '# kept')
      // The words the real tool says: the path as the tool spells it, which quotes a tab.
      const said = (path: string) =>
        `Kept file: ${pathSaid(path)}\nType: text/markdown. Size: 6 bytes.`
      const asked = await fromHere().aroundToolCall(
        'read_document',
        { resource: 'res_1' },
        async () => ({
          text: said(local),
          structured: {
            outcome: 'ok',
            content: { path: local, mimeType: 'text/markdown', bytes: 6 },
          },
        }),
      )
      const path = (asked.structured as { content: { path: string } }).content.path
      expect(path).not.toBe(local)
      expect(path.startsWith(`${server}/.brocrew/c/c1/files/`)).toBe(true)
      expect(readFileSync(path, 'utf8')).toBe('# kept')
      expect(asked.text).toBe(said(path))
      expect(asked.text).not.toContain(mac)
    },
  )

  it('leaves every other answer as it was', async () => {
    const answer = {
      text: 'refused (resource-unreadable): nothing there',
      structured: { rail: 'x' },
    }
    expect(
      await fromHere().aroundToolCall('read_document', { resource: 'r' }, async () => answer),
    ).toBe(answer)
    expect(
      await fromHere().aroundToolCall('list_tasks', {}, async () => ({
        text: '/Users/someone/x is a folder',
        structured: {},
      })),
    ).toEqual({ text: '/Users/someone/x is a folder', structured: {} })
  })
})
