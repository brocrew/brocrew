/** Launching, watching and reaping the apps a UI live smoke run owns. */

import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, openSync, closeSync } from 'node:fs'
import { createOwnedProcessLifecycle } from '../lib/owned-process.mjs'
import { electronArgumentOverridesSmokeOwnership } from '../lib/permission-matrix-security.mjs'
import { basename, join } from 'node:path'
import { witnessGate } from '../lib/host-gate-witness.mjs'
import { smokeUserDataDir } from '../lib/smoke-run.mjs'
import { assertPortOwnedByTree } from '../lib/smoke-target.mjs'
import { watchOffScreen, HIDDEN_LAUNCH_ARG } from '../lib/hidden-launch.mjs'
import {
  OWNED_LAUNCHER_CLAIM,
  EVIDENCE,
  OWNED_LAUNCHER,
  REPO_ROOT,
  SILENCE_WINDOW_MS,
  LAUNCH_CDP_WAIT_MS,
  LAUNCH_MOUNT_WAIT_MS,
} from './settings.mjs'
import { PRICE_HOMES, withinLiveDeadline, currentStep, Cdp } from './step-runner.mjs'
import { freePort, waitFor, probe } from './waits.mjs'

/** Hand the supervisor from its private fail-closed lease to the identity-checked lifecycle. */
function claimOwnedLauncher(child, timeoutMs = 5_000) {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('error', onError)
      child.off('exit', onExit)
      child.off('disconnect', onDisconnect)
      if (error) reject(error)
      else resolve()
    }
    const onMessage = (message) => {
      if (message?.type !== OWNED_LAUNCHER_CLAIM) return
      finish()
      if (child.connected) child.disconnect()
    }
    const onError = (error) => finish(error)
    const onExit = (code, signal) =>
      finish(new Error(`owned launcher exited before handoff (code ${code}, signal ${signal})`))
    const onDisconnect = () => finish(new Error('owned launcher disconnected before handoff'))
    const timer = setTimeout(
      () => finish(new Error(`owned launcher did not acknowledge handoff in ${timeoutMs}ms`)),
      timeoutMs,
    )
    child.on('message', onMessage)
    child.once('error', onError)
    child.once('exit', onExit)
    child.once('disconnect', onDisconnect)
    child.send({ type: OWNED_LAUNCHER_CLAIM }, (error) => {
      if (error) finish(error)
    })
  })
}

/**
 * Launch this tree's app on `port` with an isolated `--user-data-dir`, so it never shares a DB or
 * provider home with another instance. `stop()` reaps only identities captured from this launch.
 */

/**
 * Every `--user-data-dir` this run launched an app on, which `OFF_SCREEN` watches and step `zw`
 * answers for. Added at launch, never removed: an ended launch has no processes, and the watch skips
 * a directory with none.
 */
const LAUNCHED_DIRS = new Set()
/**
 * The run-long watch: "no window on the screen" measured for the whole run, not one moment. Started
 * with the file; it looks at nothing until the first launch names a directory.
 */
const OFF_SCREEN = watchOffScreen(() => [...LAUNCHED_DIRS])
/** Every file this run's apps wrote their stdout and stderr to. See {@link sweepAppLogs}. */
const APP_LOGS = new Set()

/**
 * Host-side sentences no assertion could see, swept at the end of the run. The out-of-order publish
 * tripwire is a `console.error` in the Electron main process, so the app's output is kept in the
 * evidence tree (see {@link launchApp}) and read here. A sweep rather than a step, because the app
 * writes these lines whenever it likes across every launch. The returned count ("read N log(s)") is
 * on the report, so a sweep that found no files cannot read as one that found no sentences.
 */
function sweepAppLogs() {
  const wrong = []
  let read = 0
  let bytes = 0
  for (const path of APP_LOGS) {
    if (!existsSync(path)) continue
    read += 1
    const text = readFileSync(path, 'utf8')
    bytes += text.length
    for (const line of text.split('\n')) {
      // The tripwire's own words (`runtime-host.ts`'s `emit`). Matched on the invariant half of the
      // sentence — the two ordinals and the session id are per-run, the verb is not.
      if (/went out after/.test(line)) wrong.push(`${basename(path)}: ${line.trim().slice(0, 200)}`)
    }
  }
  return { read, bytes, wrong }
}

/**
 * `reuse` exists because this function deletes the user-data directory before it launches (a fresh
 * install for a first launch). Anything a step arranges on disk before calling it is gone, and a
 * second launch onto the same name meets an empty install. Opt-in at the two call sites that need it:
 *
 *  - 42 plants a 30,000-frame transcript in the provider home before launch, so discovery finds it on
 *    the first pass.
 *  - 44 SIGKILLs its app and relaunches onto the same userData, so the second app meets the first
 *    one's stranded row.
 */
async function launchApp(
  port,
  extraEnv = {},
  userDataName = 'user-data',
  { reuse = false, contender = false, deadlineAt, deadlineMs, electronArgs = [] } = {},
) {
  // Budgeted, not just joined: a name that pushes `<userData>/one-host.sock` past `sun_path` fails
  // here, at the launch that introduced it, instead of silently disabling the gate for the rest of the
  // run.
  const userDataDir = smokeUserDataDir(EVIDENCE, userDataName)
  const ownershipOverride = electronArgs.find(electronArgumentOverridesSmokeOwnership)
  if (ownershipOverride) {
    throw new Error(
      `refusing an Electron argument that overrides launch ownership: ${ownershipOverride}`,
    )
  }
  PRICE_HOMES.add(join(userDataDir, 'provider-homes'))
  LAUNCHED_DIRS.add(userDataDir)
  if (!reuse) rmSync(userDataDir, { recursive: true, force: true })
  const [rendererPort, hmrPort] = [await freePort(), await freePort()]
  // App output goes to a file: `runtime-host.ts`'s out-of-order tripwire writes a bare `console.error`
  // in the main process, which no step could otherwise see. A file rather than a pipe (see
  // `app-closes-check.mjs`): Node writes files synchronously, so the last line before a quit is kept.
  // One file per launch, opened `'a'`: a contender can run against a live incumbent on the same
  // user-data, and two descriptions on one path have independent offsets, so the incumbent would
  // overwrite what the contender appended.
  const logPath = join(EVIDENCE, `app-${APP_LOGS.size + 1}-${userDataName}.log`)
  const appLog = openSync(logPath, 'a')
  APP_LOGS.add(logPath)
  // Spawn a Node supervisor directly as the detached group leader. `pnpm` itself is commonly a
  // shell shim that execs Node under the same pid, so it cannot be the immutable identity against
  // which later signals are revalidated. The supervisor never execs; pnpm and Electron inherit its
  // owned group.
  const child = spawn(
    process.execPath,
    [
      OWNED_LAUNCHER,
      'pnpm',
      '--filter',
      '@brobot2/desktop',
      'exec',
      'electron-vite',
      'dev',
      '--remoteDebuggingPort',
      String(port),
      '--',
      `--user-data-dir=${userDataDir}`,
      // This run's window is nobody's: never shown, titled `BroBot2 — test`.
      HIDDEN_LAUNCH_ARG,
      ...electronArgs,
    ],
    {
      cwd: REPO_ROOT,
      // The private IPC channel is a fail-closed ownership lease. Until the identity lifecycle is
      // installed below, disconnecting it makes the supervisor kill its own group.
      stdio: ['ignore', appLog, appLog, 'ipc'],
      detached: true,
      // Vite's dev-server ports are fixed in the config, so a second instance would collide with a dev app
      // you already have open. Give this one its own: owning the target means owning every port it binds,
      // not just the CDP one.
      env: {
        ...process.env,
        // Inherited from whoever ran us, and fatal if set: Electron boots as plain Node
        // and the app never starts (`electron.app` is undefined). Forced off here so the
        // smoke launches an app regardless of the caller's environment.
        ELECTRON_RUN_AS_NODE: undefined,
        BROBOT_RENDERER_PORT: String(rendererPort),
        BROBOT_RENDERER_HMR_PORT: String(hmrPort),
        BROBOT_SILENCE_WINDOW_MS: String(SILENCE_WINDOW_MS),
        ...extraEnv,
      },
    },
  )
  // The child holds its own descriptor now; ours would otherwise accumulate one per launch.
  closeSync(appLog)
  let lifecycle = null
  const pid = child.pid
  try {
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      throw new Error('the launched app returned no process id')
    }
    lifecycle = createOwnedProcessLifecycle({
      launcherPid: pid,
      discoverDescendants: (root) => ourDescendants(root),
    })
    await claimOwnedLauncher(child)
  } catch (error) {
    if (lifecycle) lifecycle.stop()
    if (child.connected) child.disconnect()
    throw error
  }
  const stop = () => lifecycle.stop()
  const kill9 = () => lifecycle.kill9()
  // The refusal names the state it refused on: a launcher that had finished, a `ps` that could not be
  // asked and a genuinely recycled pid each get their own sentence instead of one identity-mismatch
  // message.
  const signal = (name = 'SIGINT') => {
    const { signalled, why } = lifecycle.signalWhy(name)
    if (!signalled) throw new Error(`refusing to signal launch: ${why}`)
  }
  const remember = (ownedPid) => lifecycle.remember(ownedPid)
  /**
   * The app's own main process: the CDP listener this launch binds below, captured while its ownership
   * can be proved. It is the one signal that reaches the app by saved identity rather than through the
   * launcher's group: `signal` goes through the launcher, which exits with `pnpm` milliseconds into a
   * quit, while a second ⌘Q lands on the app. `null` on a contender, which returns before it binds
   * anything.
   */
  let listenerPid = null
  const signalApp = (name = 'SIGINT') => {
    if (listenerPid === null) {
      throw new Error('refusing to signal the app: this launch bound no CDP listener')
    }
    const { signalled, why } = lifecycle.signalRememberedWhy(listenerPid, name)
    if (!signalled) throw new Error(`refusing to signal the app's main process: ${why}`)
  }
  // `userDataDir` travels with the handle: the workspace a front-door conversation runs in is
  // `<userData>/brobot-workspace`, and a caller re-deriving it from `EVIDENCE` and a name could be
  // wrong about which app it is talking about.
  const handle = Object.freeze({
    stop,
    kill9,
    signal,
    signalApp,
    remember,
    pid,
    userDataDir,
    electronArgs: Object.freeze([...electronArgs]),
  })

  // A contender deliberately asks for an incumbent's port. It owns its launcher/descendants only:
  // attaching to or adopting the existing listener would turn its stop handle into authority over
  // the first app. The caller observes this short-lived process directly.
  if (contender) return handle
  try {
    await withinLiveDeadline(
      (async () => {
        // Wait for the app to start listening; the ownership guard then proves it is ours.
        await waitFor(
          `the app to expose CDP on ${port}`,
          async () => {
            try {
              await probe(`http://127.0.0.1:${port}/json/version`)
              return true
            } catch {
              return false
            }
          },
          LAUNCH_CDP_WAIT_MS,
        )
        // The listener is captured ONCE, while both repo ownership and ancestry to this exact launcher
        // can be proved. Teardown never asks the historical port who owns it later.
        const owner = assertPortOwnedByTree({ port, repoRoot: REPO_ROOT })
        if (!remember(Number(owner.pid)) || !lifecycle.refreshDescendants()) {
          throw new Error(`could not bind CDP listener ${owner.pid} to launch ${pid}`)
        }
        // Remembered here so `signalApp` holds the authority teardown does.
        listenerPid = Number(owner.pid)
        // Then wait for it to be usable, which is not the same thing. CDP is served by the main process,
        // which answers long before the renderer has loaded anything; in dev the first paint waits on a cold
        // vite transform of the whole app (measured cold: 22.2 s between CDP answering and the rail
        // existing). Callers reach for controls through `clickWhenReady` with a 15 s budget, so without this
        // a step failed with "timed out waiting for [data-cy=new-conversation]". That budget is right for a
        // control that should already be on screen, so `launchApp` resolves only when the app can be driven,
        // and "not there" means not there.
        const ready = await Cdp.attach(port)
        try {
          await waitFor(
            `the renderer of the app on ${port} to mount`,
            async () =>
              await ready.evaluate(
                `return Boolean(document.querySelector('[data-cy=new-conversation]'))`,
              ),
            LAUNCH_MOUNT_WAIT_MS,
          )
        } finally {
          ready.close()
        }
        /**
         * The gate ran and answered, on every launch, before this function hands the app to a step. Every
         * other step passes whether the one-host gate is alive or inert, because the app runs either way, so
         * "the app started" is no evidence about the gate. `host-gate-witness.mjs` carries why the proof has
         * to be a token off the wire rather than a file on disk. Cheap enough to be unconditional: one
         * `existsSync` and one local connect, on a socket bound before Electron's `ready`.
         */
        // It reaps what it launched if it fails: `launchApp` hands the caller the only handle that can stop
        // this app, so throwing before the return would leave a live Electron on the machine for the rest of
        // the run.
        const { token } = await witnessGate(userDataDir)
        console.log(`one-host gate engaged on ${userDataDir} — token ${token}`)
      })(),
      {
        deadlineAt,
        deadlineMs,
        why: `the isolated app did not finish launching for ${currentStep}`,
        onDeadline: stop,
      },
    )
  } catch (error) {
    stop()
    throw error
  }
  return handle
}

/**
 * Every process under `root`, by pid, asked while the app is still alive.
 *
 * Never a pattern match: `pgrep -f Electron` also matches unrelated applications and
 * `pkill codex` would kill unrelated work. The only safe identity is a pid this run's own app
 * fathered, collected BEFORE the quit, because afterwards the parent is gone and macOS reparents
 * survivors to launchd, hiding a leaked child from anyone looking by ancestry.
 *
 * Recursive by `ppid`, so a Codex app-server's descendants count too: it is spawned `detached`
 * into its own process group, and teardown has to take the whole group.
 */
function ourDescendants(root) {
  const listing = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  const children = new Map()
  const command = new Map()
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!match) continue
    const [pid, ppid] = [Number(match[1]), Number(match[2])]
    command.set(pid, match[3])
    if (!children.has(ppid)) children.set(ppid, [])
    children.get(ppid).push(pid)
  }
  const found = []
  const queue = [root]
  while (queue.length > 0) {
    for (const child of children.get(queue.shift()) ?? []) {
      found.push({ pid: child, command: command.get(child) ?? '' })
      queue.push(child)
    }
  }
  return found
}

/**
 * The process-name read only sorts verified candidates; it never selects them. Unrelated Codex
 * processes must not become targets.
 */
function providerChildren(descendants) {
  return descendants.filter(
    ({ command }) => /(^|[/\s])(codex|claude)([\s-]|$)/i.test(command) && !/Electron/.test(command),
  )
}

/** Whether a pid is still there. Signal 0 asks without sending anything. */
function stillAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export {
  launchApp,
  OFF_SCREEN,
  LAUNCHED_DIRS,
  sweepAppLogs,
  providerChildren,
  ourDescendants,
  stillAlive,
}
