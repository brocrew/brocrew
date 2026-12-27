import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bytesOf, namedFiles } from '../src/main/remote-server/named-files'

/** The "server" is a folder, and `ssh` a stand-in that runs the command it is given in it. */
let work: string
let home: string
const ssh = () => ({ program: join(work, 'ssh') })
const looks = () => readFileSync(join(work, 'log'), 'utf8').split('\n').length - 1

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'named files '))
  home = join(work, 'home')
  mkdirSync(join(home, 'shop/reports'), { recursive: true })
  writeFileSync(join(home, 'shop/reports/check out.md'), 'slow')
  writeFileSync(join(home, 'notes.txt'), 'notes')
  writeFileSync(
    join(work, 'ssh'),
    `#!/bin/sh
echo look >> "${work}/log"
[ -e "${work}/away" ] && { echo 'ssh: connect to host shop port 22: timed out' >&2; exit 255; }
echo 'Welcome to the shop.'
for command; do :; done
HOME="${home}" exec sh -c "$command"
`,
    { mode: 0o755 },
  )
})
afterEach(() => rmSync(work, { recursive: true, force: true }))

describe.skipIf(process.platform === 'win32')('files a conversation on a server names', () => {
  const named = (host: string, ...texts: string[]) =>
    namedFiles(host, join(home, 'shop'), texts, ssh())

  it('finds a file from the working folder, by its full path and from the home folder', async () => {
    const report = join(home, 'shop/reports/check out.md')
    expect(
      await named('a', 'reports/check out.md', './reports/../reports/check out.md', report),
    ).toEqual([report, report, report])
    expect(await named('a', '~/notes.txt')).toEqual([join(home, 'notes.txt')])
  })

  it('answers nothing for a folder, a missing file, or a text the shell could read as more', async () => {
    const texts = ['reports', 'reports/gone.md', '$HOME/notes.txt', 'x"; touch made; "', 'a\nb', '']
    expect(await named('b', ...texts)).toEqual(texts.map(() => null))
    expect(existsSync(join(home, 'shop/made'))).toBe(false)
  })

  it('asks a server once at a time, and what is asked meanwhile together', async () => {
    const asked = Array.from({ length: 40 }, (_, at) =>
      Promise.resolve().then(() => named('c', at % 2 ? 'reports/check out.md' : 'none')),
    )
    const answers = await Promise.all(asked)
    expect(answers.filter(([one]) => one !== null)).toHaveLength(20)
    expect(looks()).toBeLessThanOrEqual(2)
  })

  it('says how large a file is, whatever its name and the greeting before it', async () => {
    expect(await bytesOf('e', join(home, 'shop/reports/check out.md'), ssh())).toBe(4)
    await expect(bytesOf('e', join(home, 'none'), ssh())).rejects.toThrow()
    writeFileSync(join(work, 'away'), '')
    await expect(bytesOf('e', join(home, 'notes.txt'), ssh())).rejects.toThrow('timed out')
  })

  it('throws while the server is away, and answers once it is back', async () => {
    writeFileSync(join(work, 'away'), '')
    await expect(named('d', 'reports/check out.md')).rejects.toThrow('timed out')
    rmSync(join(work, 'away'))
    expect(await named('d', 'none')).toEqual([null])
  })
})
