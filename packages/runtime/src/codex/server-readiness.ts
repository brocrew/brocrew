import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import {
  lastLineOf,
  SERVER_STEP_LIMIT_MS,
  shellQuoted,
  type ServerState,
} from '@brobot2/shared/remote-server'
import type { AuthState } from '../auth-state'
import type { AgentRuntime, ModelChoice } from '../runtime'
import { withProviderHomeLock } from '../internal/provider-home'
import {
  installPinned,
  isInstalled,
  type InstallSeams,
  type PinnedProgram,
} from '../server-install'
import { probeCodexAuthInHome } from './codex-login'
import { createSpawnTransportFactory } from './codex-runtime'
import { CODEX_PROTOCOL_VERSION } from './protocol-version'

/** What Codex needs from the server it runs on, as seams so the steps can be tried without one. */
export interface CodexServerSeams extends InstallSeams {
  readonly arch: string
  /** What Ubuntu's switch on unprivileged namespaces says, where the server has one. */
  readonly sysctl: () => string | null
  readonly signIn: (binary: string, home: string) => Promise<AuthState>
}

const PACKAGES: Readonly<Record<string, { name: string; triple: string }>> = {
  arm64: { name: 'codex-linux-arm64', triple: 'aarch64-unknown-linux-musl' },
  x64: { name: 'codex-linux-x64', triple: 'x86_64-unknown-linux-musl' },
}

/** Ubuntu 24.04 lets a program make a user namespace only under a profile that allows it. */
const SANDBOX_RULE =
  "sudo apt-get install -y bubblewrap && printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' " +
  "'profile bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '  include if exists <local/bwrap>' '}' " +
  '| sudo tee /etc/apparmor.d/bwrap >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/bwrap'

function placesOf(seams: CodexServerSeams) {
  // The server program runs only on x64 and arm64: its Node download refuses the rest.
  const platform = PACKAGES[seams.arch]!
  const prefix = join(seams.root, 'codex', CODEX_PROTOCOL_VERSION)
  // Every Codex call runs in BroCrew's own folder, so the account's `~/.codex` is never touched.
  const home = join(seams.root, 'codex-home')
  const binary = join(
    prefix,
    'node_modules/@openai',
    platform.name,
    'vendor',
    platform.triple,
    'bin/codex',
  )
  const program: PinnedProgram = {
    name: 'Codex',
    spec: `@openai/codex@${CODEX_PROTOCOL_VERSION}`,
    prefix,
    binary,
    env: { CODEX_HOME: home },
  }
  return { program, home, binary }
}

/** Gets the pinned Codex onto the server and says whether it can run a turn there. */
export async function codexServerReadiness(seams: CodexServerSeams): Promise<ServerState> {
  const { program, home, binary } = placesOf(seams)
  mkdirSync(home, { recursive: true })
  const failed = await installPinned(seams, program)
  if (failed !== null) return failed
  const sandbox = await seams.run(binary, ['sandbox', '--', 'true'], { CODEX_HOME: home })
  if (sandbox.code !== 0) {
    return seams.sysctl() === '1'
      ? { state: 'needs-admin', reason: 'Ubuntu blocks the Codex sandbox.', command: SANDBOX_RULE }
      : { state: 'cannot-connect', reason: `Codex sandbox: ${lastLineOf(sandbox.output)}` }
  }
  const signedIn = await seams.signIn(binary, home)
  if (signedIn.state === 'usable') return { state: 'ready', reason: 'Codex is signed in.' }
  if (signedIn.state === 'unknown') return { state: 'cannot-connect', reason: signedIn.reason }
  // Run in a terminal on the Mac, over `ssh -t`: the pinned program, in BroCrew's own sign-in folder.
  return {
    state: 'not-signed-in',
    reason: 'Not signed in on the server.',
    command: `CODEX_HOME=${shellQuoted(home)} ${shellQuoted(binary)} login --device-auth`,
  }
}

function run(
  file: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) =>
    execFile(
      file,
      [...args],
      { env: { ...process.env, ...env }, timeout: SERVER_STEP_LIMIT_MS },
      (error, stdout, stderr) =>
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          output: `${stdout}${stderr}${error !== null && stdout + stderr === '' ? error.message : ''}`,
        }),
    ),
  )
}

/**
 * Each profile keeps its own state while Codex reads this server's one sign-in. The local
 * shareCodexSignIn skips API keys; this server link shares both modes. Renewal through it: not tried.
 */
export function bindCodexServerRuntime(runtime: AgentRuntime, sharedHome: string): AgentRuntime {
  async function prepare(home: string): Promise<void> {
    await withProviderHomeLock(home, () => {
      mkdirSync(home, { recursive: true, mode: 0o700 })
      const target = join(home, 'auth.json')
      const staged = join(home, 'auth.json.link')
      try {
        unlinkSync(staged)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      symlinkSync(join(sharedHome, 'auth.json'), staged)
      renameSync(staged, target)
    })
  }
  return {
    provider: runtime.provider,
    canRecreateMissingUnusedSession: runtime.canRecreateMissingUnusedSession,
    async start(options) {
      await prepare(options.providerHome)
      return runtime.start(options)
    },
    async resume(ref, options) {
      await prepare(options.providerHome)
      return runtime.resume(ref, options)
    },
    async listModels(context) {
      await prepare(context.providerHome)
      return runtime.listModels(context)
    },
  }
}

/** Codex on this server, as the server program offers it; the agent host builds its runtime. */
export function codexServer(
  root: string,
  nodeFolder: string,
  runtimeFor: (program: string) => AgentRuntime,
) {
  const seams: CodexServerSeams = {
    root,
    nodeFolder,
    arch: process.arch,
    sysctl: () => {
      try {
        return readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim()
      } catch {
        return null
      }
    },
    run,
    // A slow Codex on the server is not reported as failed: it may take as long as any server step.
    signIn: (binary, home) =>
      probeCodexAuthInHome(
        createSpawnTransportFactory(binary),
        home,
        home,
        undefined,
        SERVER_STEP_LIMIT_MS,
      ),
  }
  return {
    readiness: () => codexServerReadiness(seams),
    runtime: (): AgentRuntime => {
      const { program, binary, home } = placesOf(seams)
      if (!isInstalled(program)) throw new Error('Codex is not installed.')
      return bindCodexServerRuntime(runtimeFor(binary), home)
    },
    models: async (): Promise<ModelChoice[]> => {
      const { program, binary, home } = placesOf(seams)
      if (!isInstalled(program)) throw new Error('Codex is not installed.')
      return runtimeFor(binary).listModels({
        providerHome: home,
      })
    },
  }
}
