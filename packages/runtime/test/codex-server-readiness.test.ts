import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { shellQuoted } from '@brobot2/shared/remote-server'
import type { AuthState } from '../src/auth-state'
import { CODEX_PROTOCOL_VERSION } from '../src/codex/protocol-version'
import { codexServerReadiness, type CodexServerSeams } from '../src/codex/server-readiness'

const ARM_BINARY = `codex/${CODEX_PROTOCOL_VERSION}/node_modules/@openai/codex-linux-arm64/vendor/aarch64-unknown-linux-musl/bin/codex`
const X64_BINARY = `codex/${CODEX_PROTOCOL_VERSION}/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`

let root: string
let ran: { file: string; args: readonly string[]; env: Record<string, string | undefined> }[]
let steps: { npm: number; sandbox: number }
let outcomes: { npm: number; sandbox: number; installLeavesTheProgram: boolean }
let signIn: AuthState
let sysctl: string | null
let signedInWith: [string, string] | undefined

const SIGNED_IN: AuthState = { state: 'usable', login: 'account', expiresAt: null }

function seams(arch = 'arm64'): CodexServerSeams {
  return {
    root,
    nodeFolder: '/node/bin',
    arch,
    sysctl: () => sysctl,
    run: async (file, args, env) => {
      ran.push({ file, args, env })
      if (file.endsWith('npm')) {
        steps.npm += 1
        if (outcomes.npm === 0 && outcomes.installLeavesTheProgram) {
          const binary = join(root, arch === 'arm64' ? ARM_BINARY : X64_BINARY)
          mkdirSync(dirname(binary), { recursive: true })
          writeFileSync(binary, '#!/bin/sh\n')
        }
        return outcomes.npm === 0
          ? { code: 0, output: '' }
          : { code: outcomes.npm, output: 'npm warn\nnpm error getaddrinfo EAI_AGAIN\n' }
      }
      steps.sandbox += 1
      return outcomes.sandbox === 0
        ? { code: 0, output: '' }
        : { code: outcomes.sandbox, output: 'bwrap: No permissions to create new namespace\n' }
    },
    signIn: async (binary, home) => {
      signedInWith = [binary, home]
      return signIn
    },
  }
}

function withTheProgram(arch = 'arm64'): void {
  const binary = join(root, arch === 'arm64' ? ARM_BINARY : X64_BINARY)
  mkdirSync(dirname(binary), { recursive: true })
  writeFileSync(binary, '#!/bin/sh\n')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cx-'))
  ran = []
  steps = { npm: 0, sandbox: 0 }
  outcomes = { npm: 0, sandbox: 0, installLeavesTheProgram: true }
  signIn = SIGNED_IN
  sysctl = '0'
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('is ready when Codex is installed, its sandbox runs and it is signed in', async () => {
  withTheProgram()
  const answer = await codexServerReadiness(seams())
  expect(answer.state).toBe('ready')
  expect(steps).toEqual({ npm: 0, sandbox: 1 })
  expect(signedInWith).toEqual([join(root, ARM_BINARY), join(root, 'codex-home')])
})

it('installs the pinned Codex into its own folder when it is not there', async () => {
  const answer = await codexServerReadiness(seams())
  expect(answer.state).toBe('ready')
  const install = ran.find((call) => call.file.endsWith('npm'))!
  expect(install.file).toBe(join('/node/bin', 'npm'))
  expect(install.args).toEqual(
    expect.arrayContaining([
      '--prefix',
      join(root, `codex/${CODEX_PROTOCOL_VERSION}`),
      '--cache',
      join(root, 'npm-cache'),
      `@openai/codex@${CODEX_PROTOCOL_VERSION}`,
    ]),
  )
  expect(install.env['PATH']!.split(':')[0]).toBe('/node/bin')
})

it('finds the x86 program where the x86 package puts it', async () => {
  withTheProgram('x64')
  expect((await codexServerReadiness(seams('x64'))).state).toBe('ready')
  expect(ran.at(-1)!.file).toBe(join(root, X64_BINARY))
})

it('says the install failed, in the install own last line', async () => {
  outcomes = { npm: 1, sandbox: 0, installLeavesTheProgram: false }
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: 'Codex did not install: npm error getaddrinfo EAI_AGAIN',
  })
  expect(steps.sandbox).toBe(0)
})

it('asks for the Ubuntu sandbox rule when the sandbox is blocked by it', async () => {
  withTheProgram()
  outcomes.sandbox = 1
  sysctl = '1'
  const answer = await codexServerReadiness(seams())
  expect(answer.state).toBe('needs-admin')
  expect(answer.command).toContain('apparmor_parser')
  expect(answer.command).toContain('/usr/bin/bwrap')
  expect(answer.command).not.toContain('\n')
})

it('reports a blocked sandbox as Codex said it when Ubuntu is not the cause', async () => {
  withTheProgram()
  outcomes.sandbox = 1
  sysctl = null
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: 'Codex sandbox: bwrap: No permissions to create new namespace',
  })
})

it('is not signed in when Codex has no sign-in or its sign-in is stale', async () => {
  withTheProgram()
  for (const state of ['absent', 'stale'] as const) {
    signIn = { state, reason: 'This profile has no Codex sign-in yet.' }
    const answer = await codexServerReadiness(seams())
    expect(answer).toEqual({
      state: 'not-signed-in',
      reason: 'Not signed in on the server.',
      // The pinned program (the ARM one here) in BroCrew's own sign-in folder, not plain `codex login`.
      command: `CODEX_HOME=${shellQuoted(join(root, 'codex-home'))} ${shellQuoted(join(root, ARM_BINARY))} login --device-auth`,
    })
  }
})

it.skipIf(process.platform === 'win32')(
  'names the folders as they are in the sign-in command, whatever their characters',
  async () => {
    const base = root
    root = join(base, "O'Brien $team `x` \\")
    withTheProgram()
    signIn = { state: 'absent', reason: 'This profile has no Codex sign-in yet.' }
    const answer = await codexServerReadiness(seams())
    writeFileSync(join(root, ARM_BINARY), '#!/bin/sh\nprintf "%s|%s" "$CODEX_HOME" "$*"\n')
    chmodSync(join(root, ARM_BINARY), 0o755)
    const run = spawnSync('sh', ['-c', answer.command!], { encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toBe(`${join(root, 'codex-home')}|login --device-auth`)
    root = base
  },
)

it('says so when Codex does not say whether it is signed in', async () => {
  withTheProgram()
  signIn = { state: 'unknown', reason: 'Codex did not answer.' }
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: 'Codex did not answer.',
  })
})

it('runs every Codex call in its own folder, never the account Codex folder', async () => {
  const own = join(root, 'codex-home')
  await codexServerReadiness(seams())
  expect(existsSync(own)).toBe(true)
  const calls = ran.filter((call) => !call.file.endsWith('npm'))
  expect(calls.length).toBeGreaterThan(0)
  for (const call of calls) {
    expect(call.env['CODEX_HOME']).toBe(own)
  }
})
