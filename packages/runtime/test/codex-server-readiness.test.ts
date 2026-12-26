import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AGENT_HOST_INSTALL_LIMIT_MS, shellQuoted } from '@brobot2/shared/remote-server'
import type { AuthState } from '../src/auth-state'
import { CODEX_PROTOCOL_VERSION } from '../src/codex/protocol-version'
import {
  codexAgentHostProvider,
  codexServerReadiness,
  type CodexServerSeams,
} from '../src/codex/server-readiness'

const ARM_BINARY = `codex/${CODEX_PROTOCOL_VERSION}/node_modules/@openai/codex-linux-arm64/vendor/aarch64-unknown-linux-musl/bin/codex`
const X64_BINARY = `codex/${CODEX_PROTOCOL_VERSION}/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`

let root: string
let ran: {
  file: string
  args: readonly string[]
  env: Record<string, string | undefined>
  timeout: number | undefined
}[]
let steps: { npm: number; sandbox: number }
let outcomes: {
  npm: number
  sandbox: number
  installLeavesTheProgram: boolean
  version?: number
}
let signIn: AuthState
let sysctl: string | null
let signedInWith: [string, string] | undefined
/** While set, the install has written the program's file and has not finished. */
let installStillRunning: Promise<void> | undefined

const SIGNED_IN: AuthState = { state: 'usable', login: 'account', expiresAt: null }

function seams(arch = 'arm64'): CodexServerSeams {
  return {
    root,
    nodeFolder: '/node/bin',
    arch,
    sysctl: () => sysctl,
    run: async (file, args, env, timeout) => {
      ran.push({ file, args, env, timeout })
      if (file.endsWith('npm')) {
        steps.npm += 1
        if (outcomes.installLeavesTheProgram) {
          const binary = join(root, arch === 'arm64' ? ARM_BINARY : X64_BINARY)
          mkdirSync(dirname(binary), { recursive: true })
          writeFileSync(binary, '#!/bin/sh\n')
        }
        await installStillRunning
        return outcomes.npm === 0
          ? { code: 0, output: '' }
          : { code: outcomes.npm, output: 'npm warn\nnpm error getaddrinfo EAI_AGAIN\n' }
      }
      if (args[0] === '--version') {
        return { code: existsSync(file) ? (outcomes.version ?? 0) : 127, output: '' }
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

/** A finished install of the pinned Codex, as an earlier check left it. */
async function withTheProgram(arch = 'arm64'): Promise<void> {
  await codexServerReadiness(seams(arch))
  ran = []
  steps = { npm: 0, sandbox: 0 }
  signedInWith = undefined
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cx-'))
  ran = []
  steps = { npm: 0, sandbox: 0 }
  outcomes = { npm: 0, sandbox: 0, installLeavesTheProgram: true }
  signIn = SIGNED_IN
  sysctl = '0'
  installStillRunning = undefined
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('is ready when Codex is installed, its sandbox runs and it is signed in', async () => {
  await withTheProgram()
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
      // The program's own package, so that npm fails when its download does.
      `@openai/codex-linux-arm64@npm:@openai/codex@${CODEX_PROTOCOL_VERSION}-linux-arm64`,
    ]),
  )
  expect(install.env['PATH']!.split(':')[0]).toBe('/node/bin')
  expect(install.timeout).toBe(AGENT_HOST_INSTALL_LIMIT_MS)
})

it('finds the x86 program where the x86 package puts it', async () => {
  await withTheProgram('x64')
  expect((await codexServerReadiness(seams('x64'))).state).toBe('ready')
  expect(ran.at(-1)!.file).toBe(join(root, X64_BINARY))
})

it('says why the install failed, with what it printed beside it', async () => {
  outcomes = { npm: 1, sandbox: 0, installLeavesTheProgram: false }
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: "The server couldn't download what it needs. Check its internet connection.",
    printed: 'npm warn\nnpm error getaddrinfo EAI_AGAIN',
  })
  expect(steps.sandbox).toBe(0)
})

it('asks for the Ubuntu sandbox rule when the sandbox is blocked by it', async () => {
  await withTheProgram()
  outcomes.sandbox = 1
  sysctl = '1'
  const answer = await codexServerReadiness(seams())
  expect(answer.state).toBe('needs-admin')
  expect(answer.command).toContain('apparmor_parser')
  expect(answer.command).toContain('/usr/bin/bwrap')
  expect(answer.command).not.toContain('\n')
})

it('keeps what Codex said of a blocked sandbox beside the line when Ubuntu is not the cause', async () => {
  await withTheProgram()
  outcomes.sandbox = 1
  sysctl = null
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: "Codex's sandbox doesn't work on this server.",
    printed: 'bwrap: No permissions to create new namespace',
  })
})

it('is not signed in when Codex has no sign-in or its sign-in is stale', async () => {
  await withTheProgram()
  for (const state of ['absent', 'stale'] as const) {
    signIn = { state, reason: 'This profile has no Codex sign-in yet.' }
    const answer = await codexServerReadiness(seams())
    expect(answer).toEqual({
      state: 'not-signed-in',
      // BroCrew keeps its own Codex sign-in there, so an account already signed in to Codex learns why.
      reason: 'Not signed in for BroCrew on the server.',
      // The pinned program (the ARM one here) in BroCrew's own sign-in folder, not plain `codex login`.
      command: `CODEX_HOME=${shellQuoted(join(root, 'codex-home'))} ${shellQuoted(join(root, ARM_BINARY))} login --device-auth`,
    })
  }
})

it('gives the sign-in command for a sign-in Codex refused, whatever Codex says of it', async () => {
  await withTheProgram()
  for (const said of [SIGNED_IN, { state: 'unknown', reason: 'No answer.' }] as const) {
    signIn = said
    expect(await codexServerReadiness(seams(), true)).toEqual({
      state: 'not-signed-in',
      reason: 'The sign-in on this server was refused. Sign in again.',
      command: expect.stringContaining('login --device-auth') as string,
    })
  }
})

it('gives the command too when Codex itself says that only a new sign-in helps', async () => {
  await withTheProgram()
  signIn = { state: 'unknown', reason: 'No answer.', asksToSignIn: true }
  expect(await codexServerReadiness(seams())).toMatchObject({
    state: 'not-signed-in',
    reason: 'The sign-in on this server was refused. Sign in again.',
  })
})

it('tells the saved sign-in from the next one saved, and from none', () => {
  const { savedSignIn } = codexAgentHostProvider(root, '/node/bin', () => {
    throw new Error('No runtime is asked for.')
  })
  expect(savedSignIn()).toBeNull()
  mkdirSync(join(root, 'codex-home'))
  writeFileSync(join(root, 'codex-home', 'auth.json'), 'fictional')
  const first = savedSignIn()
  expect(savedSignIn()).toBe(first)
  writeFileSync(join(root, 'codex-home', 'auth.json'), 'another fictional one')
  expect(savedSignIn()).not.toBe(first)
})

it.skipIf(process.platform === 'win32')(
  'names the folders as they are in the sign-in command, whatever their characters',
  async () => {
    const base = root
    root = join(base, "O'Brien $team `x` \\")
    await withTheProgram()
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
  await withTheProgram()
  signIn = { state: 'unknown', reason: 'Codex did not answer.' }
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: "Couldn't check Codex's sign-in on the server.",
    printed: 'Codex did not answer.',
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

it('installs Codex again after an install that was cut short, rather than run what it left', async () => {
  // Cut off part-way, as when the check that started it gives up, an install can leave the
  // program's file behind, part-written.
  outcomes.npm = 143
  await codexServerReadiness(seams())
  expect(existsSync(join(root, ARM_BINARY))).toBe(true)
  outcomes.npm = 0
  expect((await codexServerReadiness(seams())).state).toBe('ready')
  expect(steps).toEqual({ npm: 2, sandbox: 1 })
})

it('lets a check that comes during an install wait for it, rather than install again or run its file', async () => {
  let finish = () => {}
  installStillRunning = new Promise((resolve) => (finish = resolve))
  const first = codexServerReadiness(seams())
  const second = codexServerReadiness(seams())
  await new Promise((resolve) => setTimeout(resolve, 20))
  // The install has written the program's file, but nothing runs it until the install is done.
  expect(steps).toEqual({ npm: 1, sandbox: 0 })
  finish()
  expect((await first).state).toBe('ready')
  expect((await second).state).toBe('ready')
  expect(steps).toEqual({ npm: 1, sandbox: 2 })
})

it('says Codex did not install when npm finished without its program, and installs it again next time', async () => {
  outcomes = { npm: 0, sandbox: 0, installLeavesTheProgram: false }
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: "Couldn't install Codex on the server.",
  })
  outcomes.installLeavesTheProgram = true
  expect((await codexServerReadiness(seams())).state).toBe('ready')
  expect(steps).toEqual({ npm: 2, sandbox: 1 })
})

it('does not count an install whose program does not run, and installs it again next time', async () => {
  outcomes.version = 139
  expect(await codexServerReadiness(seams())).toEqual({
    state: 'cannot-connect',
    reason: "Couldn't install Codex on the server.",
  })
  outcomes.version = 0
  expect((await codexServerReadiness(seams())).state).toBe('ready')
  expect(steps).toEqual({ npm: 2, sandbox: 1 })
})
