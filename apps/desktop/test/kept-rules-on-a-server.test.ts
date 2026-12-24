import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { agentHostFolder } from '@brobot2/shared/remote-server'
import type { Provider } from '@brobot2/shared'
import { buildAgentHost } from '../../../scripts/build-agent-host.mjs'
import { ruleFoldersOf } from '../src/main/kept-rules'
import { NODE_VERSION } from '../src/main/remote-server/install'
import { serverRules } from '../src/main/remote-server/kept-rules'
import { RULES_AFTER_THE_UPDATE } from '../src/shared/kept-rule-words'

/**
 * The rules an *Always allow* kept on a server. The "server" is a folder: a stand-in `ssh` runs the
 * command in it, with the account's home inside, on the agent host as it is built.
 */

let work: string
let server: string
let home: string
let program: string

const put = (file: string, text: string): string => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
const allows = (...allow: string[]) => JSON.stringify({ theme: 'dark', permissions: { allow } })
const rules = (provider: Provider, folders: string[] = [], host = 'build-box') =>
  serverRules({ host, connection: 'c1', provider }, folders, { program: join(server, 'ssh') })

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'kept-'))
  await buildAgentHost({ out: join(work, 'server.mjs') })
})
afterAll(() => rmSync(work, { recursive: true, force: true }))

describe.skipIf(process.platform === 'win32')('the rules kept on a server', () => {
  beforeEach(() => {
    server = mkdtempSync(join(work, 's-'))
    home = join(server, 'h')
    writeFileSync(
      join(server, 'ssh'),
      `#!/bin/sh
while [ "$1" != "--" ]; do shift; done; shift
[ "$1" = unreachable ] && { echo "ssh: no route to unreachable" >&2; exit 255; }
shift
echo "Welcome to the server" >&2
echo "Welcome to the server"
# The account's own settings, not the folders this test run is given.
unset CLAUDE_CONFIG_DIR CODEX_HOME
HOME="${home}" exec sh -c "$*"
`,
      { mode: 0o755 },
    )
    const node = join(home, `.brocrew/node/${NODE_VERSION}/bin`)
    mkdirSync(node, { recursive: true })
    symlinkSync(process.execPath, join(node, 'node'))
    program = put(
      join(agentHostFolder(home, 'c1'), 'server.mjs'),
      readFileSync(join(work, 'server.mjs'), 'utf8'),
    )
  })
  const profile = (path: string) => join(dirname(program), 'profiles', 'lark', path)

  it('lists what each agent and each project folder there keeps', async () => {
    const agents = put(profile('claude/settings.json'), allows('WebFetch(domain:example.com)'))
    const projects = put(join(home, 'work/.claude/settings.local.json'), allows('Bash(make *)'))
    put(join(home, 'other/.claude/settings.local.json'), allows('Bash(not asked about)'))
    const listed = await rules('claude', [join(home, 'work')]).read()
    expect(listed.map((one) => [one.file, one.rules.map((rule) => rule.kept)])).toEqual([
      [agents, ['WebFetch(domain:example.com)']],
      [projects, ['Bash(make *)']],
    ])
  })

  it('removes one Codex rule and leaves the others', async () => {
    const line = (word: string) => `prefix_rule(pattern=["${word}"], decision="allow")`
    const file = put(profile('codex/rules/default.rules'), `${line('ls')}\n${line('make')}\n`)
    expect(await rules('codex').remove({ file, kept: line('ls') })).toEqual({ removed: true })
    expect(readFileSync(file, 'utf8')).toBe(`${line('make')}\n`)
    expect(await rules('codex').remove({ file, kept: line('ls') })).toEqual({
      removed: false,
      why: 'That rule is no longer kept there.',
    })
  })

  it('lists a rule in the account’s own provider folder, and never writes there', async () => {
    const file = put(join(home, '.claude/settings.local.json'), allows('Bash(make *)'))
    const there = rules('claude', [home])
    expect((await there.read())[0]?.notEditedHere).toContain('your own provider folder')
    expect(await there.remove({ file, kept: 'Bash(make *)' })).toMatchObject({ removed: false })
    expect(readFileSync(file, 'utf8')).toBe(allows('Bash(make *)'))
  })

  it('says the rules show after the update when an older program is there', async () => {
    writeFileSync(
      program,
      "process.stderr.write('usage: server.mjs serve | bridge\\n'); process.exit(1)\n",
    )
    await expect(rules('claude').read()).rejects.toThrow(RULES_AFTER_THE_UPDATE)
  })

  it('gives any other failure its own reason', async () => {
    writeFileSync(program, "process.stderr.write('out of memory\\n'); process.exit(1)\n")
    await expect(rules('claude').read()).rejects.toThrow('out of memory')
    await expect(rules('claude', [], 'unreachable').read()).rejects.toThrow('no route')
  })

  it('tells a Remove without an answer apart from one that was refused', async () => {
    expect(
      await rules('claude', [], 'unreachable').remove({ file: '/x', kept: 'Read' }),
    ).toMatchObject({ removed: false, unanswered: true })
  })
})

it('looks in the folders of the conversations that ran in the place asked about', () => {
  const at = (cwd: string, on?: string) => ({ provider: 'claude' as const, cwd, on })
  const records = [
    at('/here/app'),
    at('/srv/app', 'c1'),
    at('/srv/app', 'c1'),
    // Not started there yet, so still as it was typed.
    at('', 'c1'),
    at('~/app', 'c1'),
    at('/srv/second', 'c2'),
  ]
  expect(ruleFoldersOf(records, (one) => one.on)).toEqual(['/here/app'])
  expect(ruleFoldersOf(records, (one) => one.on, 'c1')).toEqual(['/srv/app'])
})
