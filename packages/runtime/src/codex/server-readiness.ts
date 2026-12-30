import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  AGENT_HOST_INSTALL_LIMIT_MS,
  AGENT_HOST_STEP_LIMIT_MS,
  shellQuoted,
  type ServerState,
} from '@brobot2/shared/remote-server'
import type { AuthState } from '../auth-state'
import type { AgentRuntime, ModelChoice } from '../runtime'
import { withProviderHomeLock } from '../internal/provider-home'
import {
  programNotOnTheServer,
  runServerStep,
  savedFile,
  serverStepFailed,
  SIGN_IN_REFUSED_HERE,
} from '../internal/server-step'
import { probeCodexAuthInHome } from './codex-login'
import { createSpawnTransportFactory } from './codex-runtime'
import { CODEX_PROTOCOL_VERSION } from './protocol-version'

/** What Codex needs from the server it runs on, as seams so the steps can be tried without one. */
export interface CodexServerSeams {
  /** BroCrew's folder on the server. Codex, its npm cache and its sign-in live in it. */
  readonly root: string
  /** The folder with the agent host's own `node` and `npm`. */
  readonly nodeFolder: string
  readonly arch: string
  /** What Ubuntu's switch on unprivileged namespaces says, where the server has one. */
  readonly sysctl: () => string | null
  readonly run: (
    file: string,
    args: readonly string[],
    env: Readonly<Record<string, string | undefined>>,
    timeout?: number,
  ) => Promise<{ code: number; output: string }>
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
  // The agent host runs only on x64 and arm64: its Node download refuses the rest.
  const platform = PACKAGES[seams.arch]!
  const prefix = join(seams.root, 'codex', CODEX_PROTOCOL_VERSION)
  return {
    name: platform.name,
    prefix,
    // Written once npm has finished: an install cut off part-way can leave the program's file.
    installed: join(prefix, 'installed'),
    // Every Codex call runs in BroCrew's own folder, so the account's `~/.codex` is never touched.
    home: join(seams.root, 'codex-home'),
    binary: join(
      prefix,
      'node_modules/@openai',
      platform.name,
      'vendor',
      platform.triple,
      'bin/codex',
    ),
  }
}

/** Installs the pinned Codex afresh; null once it has, or what stopped it. */
async function installCodex(
  seams: CodexServerSeams,
  { prefix, installed, binary, home, name }: ReturnType<typeof placesOf>,
): Promise<ServerState | null> {
  rmSync(prefix, { recursive: true, force: true })
  const install = await seams.run(
    join(seams.nodeFolder, 'npm'),
    [
      'install',
      '--prefix',
      prefix,
      '--cache',
      join(seams.root, 'npm-cache'),
      '--no-audit',
      '--no-fund',
      '--loglevel=error',
      // Codex's own name for the program's package. Asked for by itself: as part of
      // `@openai/codex` it is optional, and npm says nothing when its download fails.
      `@openai/${name}@npm:@openai/codex@${CODEX_PROTOCOL_VERSION}-${name.slice('codex-'.length)}`,
    ],
    { PATH: `${seams.nodeFolder}:${process.env['PATH'] ?? ''}` },
    AGENT_HOST_INSTALL_LIMIT_MS,
  )
  if (install.code !== 0)
    return serverStepFailed(install.output, "Couldn't install Codex on the server.")
  // The install counts only once the program itself runs.
  const version = await seams.run(binary, ['--version'], { CODEX_HOME: home })
  if (version.code !== 0)
    return serverStepFailed(
      `${install.output}\n${version.output}`,
      "Couldn't install Codex on the server.",
    )
  writeFileSync(installed, '')
  return null
}

/** Gets the pinned Codex onto the server and says whether it can run a turn there. */
export async function codexServerReadiness(
  seams: CodexServerSeams,
  refused: () => boolean = () => false,
): Promise<ServerState> {
  const places = placesOf(seams)
  const { installed, home, binary } = places
  mkdirSync(home, { recursive: true })
  if (!existsSync(installed)) {
    // One install at a time, whichever check or connection's service asks: the others wait for it.
    const failed = await withProviderHomeLock(
      places.prefix,
      () => (existsSync(installed) ? null : installCodex(seams, places)),
      { timeoutMs: AGENT_HOST_INSTALL_LIMIT_MS },
    )
    if (failed !== null) return failed
  }
  const sandbox = await seams.run(binary, ['sandbox', '--', 'true'], { CODEX_HOME: home })
  if (sandbox.code !== 0) {
    return seams.sysctl() === '1'
      ? { state: 'needs-admin', reason: 'Ubuntu blocks the Codex sandbox.', command: SANDBOX_RULE }
      : serverStepFailed(sandbox.output, "Codex's sandbox doesn't work on this server.")
  }
  let ended = refused()
  if (!ended) {
    const signedIn = await seams.signIn(binary, home)
    if (signedIn.state === 'usable') return { state: 'ready', reason: 'Codex is signed in.' }
    ended = signedIn.state === 'unknown' && signedIn.asksToSignIn === true
    if (signedIn.state === 'unknown' && !ended)
      return serverStepFailed(signedIn.reason, "Couldn't check Codex's sign-in on the server.")
  }
  // Run in a terminal on the Mac, over `ssh -t`: the pinned program, in BroCrew's own sign-in folder.
  return {
    state: 'not-signed-in',
    reason: ended ? SIGN_IN_REFUSED_HERE : 'Not signed in for BroCrew on this server.',
    command: `CODEX_HOME=${shellQuoted(home)} ${shellQuoted(binary)} login --device-auth`,
  }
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

/** Codex on this server, as the agent host offers it; the agent host builds its runtime. */
export function codexAgentHostProvider(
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
    run: runServerStep,
    // A slow Codex on the server is not reported as failed: it may take as long as any server step.
    signIn: (binary, home) =>
      probeCodexAuthInHome(
        createSpawnTransportFactory(binary),
        home,
        home,
        undefined,
        AGENT_HOST_STEP_LIMIT_MS,
      ),
  }
  return {
    readiness: (refused: () => boolean) => codexServerReadiness(seams, refused),
    savedSignIn: () => savedFile(join(placesOf(seams).home, 'auth.json')),
    runtime: (): AgentRuntime => {
      const { binary, home, installed } = placesOf(seams)
      if (!existsSync(installed)) throw programNotOnTheServer('codex', 'Codex')
      return bindCodexServerRuntime(runtimeFor(binary), home)
    },
    models: async (): Promise<ModelChoice[]> => {
      const { binary, home, installed } = placesOf(seams)
      if (!existsSync(installed)) throw new Error('Codex is not installed.')
      return runtimeFor(binary).listModels({
        providerHome: home,
      })
    },
  }
}
