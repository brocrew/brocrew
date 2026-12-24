import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { snapshotFor } from '../src/main/provider-snapshots'
import { providerDefinitions, providerKnowledge } from '../src/main/providers/provider-table'
import {
  OpencodeUnavailableError,
  findOpencodeProgram,
} from '../src/main/providers/opencode/program'
import { opencodeVersionReader } from '../src/main/providers/opencode/program-versions'
import { isProviderHistory } from '../src/main/providers/workspace-layout.mjs'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opencode-module-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const facts = () => providerDefinitions.opencode
const knowledge = () => providerKnowledge.opencode

describe('the OpenCode module', () => {
  it('is the third provider and nobody’s default', () => {
    expect(PROVIDER_DESCRIPTORS.map((one) => one.id)).toEqual(['claude', 'codex', 'opencode'])
    expect(PROVIDER_DESCRIPTORS[2].defaults).toEqual({ conversation: false, identity: false })
  })

  it('says no capture of its own instructions is bundled, instead of showing another', () => {
    expect(snapshotFor('opencode', 'qwen3.5:9b')).toEqual({
      found: false,
      why: 'BroCrew has no capture of OpenCode’s own instructions.',
      models: [],
    })
  })

  it('reads no record, rule or outside conversation of OpenCode’s', () => {
    const { transcripts, discovery } = facts()
    expect(transcripts.noOwnRecord).toBe('BroCrew does not read OpenCode’s own record.')
    expect(
      transcripts.nativePath(root, {
        provider: 'opencode',
        sessionId: 'ses_1',
        cwd: root,
        rotation: 0,
      }),
    ).toBeNull()
    expect(transcripts.exportSupport().resumable).toBe(false)
    expect(knowledge().keptRules.files([root], [])).toEqual([])
    expect(providerDefinitions.claude.transcripts.noOwnRecord).toBeUndefined()

    expect(discovery.discover(root, 'fern')).toEqual({ found: [], skipped: [] })
    writeFileSync(join(root, 'opencode.db'), '')
    expect(discovery.discover(root, 'fern')).toEqual({
      found: [],
      skipped: [
        {
          provider: 'opencode',
          path: root,
          reason: 'BroCrew doesn’t import OpenCode conversations.',
        },
      ],
    })
    expect(discovery.userHome({}, () => '/home/fern')).toBe(
      join('/home/fern', '.local', 'share', 'opencode'),
    )
  })

  it('puts the profile’s instructions and memory index in the system prompt', () => {
    const home = join(root, 'home')
    mkdirSync(join(home, 'memory'), { recursive: true })
    writeFileSync(join(home, 'memory', 'MEMORY.md'), '- the baker opens at seven\n')
    writeFileSync(join(home, 'memory', 'baker.md'), 'Seven.\n')
    const bundle = join(home, 'brobot-instructions.md')
    writeFileSync(bundle, 'Keep the ledger tidy.\n')

    const read = knowledge().instructions.read({
      provider: 'opencode',
      cwd: root,
      providerHome: home,
      home: root,
      bundle: { ok: true, path: bundle, bytes: 22 },
      thisConversation: { text: 'The folder is the bakery.', spans: [] },
    })

    expect(read.systemHint).toContain('Keep the ledger tidy.')
    expect(read.systemHint).toContain('- the baker opens at seven')
    expect(read.systemHint).toContain('The folder is the bakery.')
    expect(read.systemHint).toContain(`Your memory folder is ${join(home, 'memory')}.`)
    expect(read.firstTurnLead).toBeNull()
    expect(read.memoryLoaded).toMatchObject({ index: join(home, 'memory', 'MEMORY.md'), beside: 1 })
    expect(knowledge().memory.counts(home).total).toBe(2)
  })

  it('keeps its data folder with provider history, not with the profile’s work', () => {
    expect(isProviderHistory(['default', 'fern', 'opencode', 'data', 'opencode.db'])).toBe(true)
    expect(isProviderHistory(['default', 'fern', 'opencode', 'memory', 'MEMORY.md'])).toBe(false)
  })
})

describe('the installed OpenCode', () => {
  const find = (
    installed: readonly string[],
    platform: NodeJS.Platform = 'darwin',
    real: Readonly<Record<string, string>> = {},
  ) =>
    findOpencodeProgram({
      platform,
      homedir: '/Users/fern',
      env: { PATH: '/fictional/bin' },
      runs: (path) => installed.includes(path),
      realpath: (path) => real[path] ?? path,
      readText: (path) => (path === '/Users/fern/.npmrc' ? 'prefix=~/.npm-global\n' : null),
      list: (folder) => (folder === '/Users/fern/.nvm/versions/node' ? ['v22.1.0'] : []),
    })

  it.each([
    ['its usual folder', 'C:\\Users\\fern\\AppData\\Roaming\\npm'],
    ['a folder on PATH, as a set prefix or nvm for Windows is', 'D:\\fictional\\node'],
  ])('is found on Windows where npm put it in %s', (_, folder) => {
    const installed = `${folder}\\node_modules\\@opencode\\cli\\bin\\opencode.exe`
    const program = findOpencodeProgram({
      platform: 'win32',
      homedir: 'C:\\Users\\fern',
      env: { PATH: 'D:\\fictional\\node', APPDATA: 'C:\\Users\\fern\\AppData\\Roaming' },
      runs: (path) => path === installed,
    })
    expect(program).toEqual({
      path: installed,
      from: 'npm',
      update: { command: 'npm install -g @opencode/cli@latest' },
    })
  })

  it('takes npm’s current package over the one before it, which it finds when alone', () => {
    const before =
      'C:\\Users\\fern\\AppData\\Roaming\\npm\\node_modules\\opencode-ai\\bin\\opencode.exe'
    const current = 'D:\\fictional\\node\\node_modules\\@opencode\\cli\\bin\\opencode.exe'
    const found = (installed: readonly string[]) =>
      findOpencodeProgram({
        platform: 'win32',
        homedir: 'C:\\Users\\fern',
        env: { PATH: 'D:\\fictional\\node', APPDATA: 'C:\\Users\\fern\\AppData\\Roaming' },
        runs: (path) => installed.includes(path),
      }).path
    expect(found([before, current])).toBe(current)
    expect(found([before])).toBe(before)
  })

  it('is looked for in its installer’s folder, Homebrew’s and /usr/local/bin before PATH', () => {
    const installer = '/Users/fern/.opencode/bin/opencode'
    const brew = '/opt/homebrew/bin/opencode'
    expect(find([brew, installer])).toEqual({
      path: installer,
      from: 'native-installer',
      update: { command: `${installer} upgrade` },
    })
    expect(find([brew]).from).toBe('homebrew')
    expect(find(['/usr/local/bin/opencode']).path).toBe('/usr/local/bin/opencode')
    expect(find(['/fictional/bin/opencode'])).toMatchObject({ from: 'path', update: null })
    expect(() => find([])).toThrow(OpencodeUnavailableError)
    expect(() => find([])).toThrow(
      "BroCrew found no OpenCode. If it's updating, try again in a moment. If not, install it from https://opencode.ai/docs/.",
    )
  })

  it('is found where npm put it, in a folder of one’s own or under nvm, with npm’s command', () => {
    for (const path of [
      '/Users/fern/.npm-global/bin/opencode',
      '/Users/fern/.nvm/versions/node/v22.1.0/bin/opencode',
    ]) {
      expect(find([path])).toEqual({
        path,
        from: 'npm',
        update: { command: 'npm install -g @opencode/cli@latest' },
      })
    }
  })

  it('in Homebrew’s folder is Homebrew’s only where Homebrew put it', () => {
    const brew = '/opt/homebrew/bin/opencode'
    const fromNpm = '/opt/homebrew/lib/node_modules/opencode-ai/bin/opencode'
    expect(find([brew], 'darwin', { [brew]: fromNpm })).toMatchObject({
      from: 'npm',
      update: { command: 'npm install -g @opencode/cli@latest' },
    })
    const formula = '/opt/homebrew/Cellar/opencode/2.6.7/libexec/lib/node_modules/opencode-ai/bin/x'
    expect(find([brew], 'darwin', { [brew]: formula })).toMatchObject({
      from: 'homebrew',
      update: { command: 'brew upgrade opencode' },
    })
  })

  it('is read against the versions this build was tried with', async () => {
    const program = () => ({ path: '/fictional/opencode', from: 'path', update: null }) as const
    const at = async (printed: string) =>
      (await opencodeVersionReader(program, async () => printed)()).program?.standing
    expect(await at('opencode v2.4.5\n')).toBe('tested')
    expect(await at('2.6.7\n')).toBe('tested')
    expect(await at('2.6.8\n')).toBe('newer-than-tested')
    expect(await at('2.1.2\n')).toBe('older-than-tested')
    expect(await at('nothing')).toBe('unreadable')

    // The screen names where it came from in words, never the code for it.
    const installed = () => ({ ...program(), from: 'native-installer' as const })
    expect(await opencodeVersionReader(installed, async () => '2.4.5')()).toMatchObject({
      program: { installerLabel: 'OpenCode’s installer' },
    })

    const missing = await opencodeVersionReader(() => {
      throw new OpencodeUnavailableError('Not here.')
    })()
    expect(missing).toMatchObject({ version: null, program: { standing: 'missing' } })
  })
})
