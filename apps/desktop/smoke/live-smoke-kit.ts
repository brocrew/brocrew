import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionProviderHome, type AgentRuntime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { runScratch } from '../../../packages/runtime/smoke/run-paths'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { RuntimeHost } from '../test/helpers/test-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { RecordingSink } from '../test/lib/host-fixture'

/**
 * Card 571 · what the desktop live smokes share: a window that records what it is sent, a logger,
 * a bounded wait, and a host over a fresh ledger with provider homes under a managed root. Each
 * smoke keeps what it measures; nothing here spends a token.
 */

/**
 * A window that records every message. The shared recording sink, except that a smoke's window is
 * not a person by default: `aPersonIsBehindIt` decides whether it may answer a card.
 */
export class SmokeRecorder extends RecordingSink {
  constructor(ownerId: string, aPersonIsBehindIt = false) {
    super(ownerId, aPersonIsBehindIt)
  }
}

/** A line on stdout, prefixed with the smoke's card number when it has one. */
export const smokeSay =
  (tag?: string) =>
  (line: string): void => {
    console.log(tag === undefined ? line : `[${tag}] ${line}`)
  }

/**
 * ⛔ **Bounded, and it reports rather than throwing** — the caller decides what a miss means. A
 * result after the deadline is not taken. With `sampleFirst`, the check is sampled first and the
 * wait stops at the first false sample taken after the deadline (the async checks that read the
 * ledger). `missed` words the miss as the smoke always has.
 */
export const boundedUntil =
  (
    say: (line: string) => void,
    options: {
      readonly stepMs?: number
      readonly sampleFirst?: boolean
      readonly missed?: (what: string, ms: number) => string
    } = {},
  ) =>
  async (what: string, ms: number, ready: () => boolean | Promise<boolean>): Promise<boolean> => {
    const deadline = Date.now() + ms
    const step = (): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, options.stepMs ?? 250))
    if (options.sampleFirst === true) {
      // Sample first, and stop at the first false sample taken after the deadline.
      for (;;) {
        if (await ready()) return true
        if (Date.now() > deadline) break
        await step()
      }
    } else {
      while (Date.now() < deadline) {
        if (await ready()) return true
        await step()
      }
    }
    say(
      options.missed?.(what, ms) ?? `⛔ NOT PERFORMED · ${what} · deadline ${String(ms)}ms passed`,
    )
    return false
  }

/** This run's own `userData` and work folder, a migrated ledger, and the homes it provisions. */
export interface SmokeWorld {
  readonly userData: string
  readonly work: string
  readonly db: AppDatabase
  readonly store: ReturnType<typeof createSessionStore>
  readonly homes: string[]
}

export function smokeWorld(scratchName: string): SmokeWorld {
  const scratch = runScratch(scratchName)
  const userData = join(scratch, 'userData')
  const work = join(scratch, 'work')
  mkdirSync(userData, { recursive: true })
  mkdirSync(work, { recursive: true })
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, join(__dirname, '../src/main/db/migrations'))
  return { userData, work, db, store: createSessionStore(db), homes: [] }
}

/**
 * A host over {@link smokeWorld}, with the real adapter it is given. ⛔ No person's `provider-homes/`
 * is touched: every home is provisioned fresh under a managed root and named by `tag`; a smoke that
 * needs more in a home (Codex's auth) passes it as `prepareHome`.
 */
export function smokeHost(
  world: SmokeWorld,
  options: {
    readonly tag: string
    readonly createRuntime: () => AgentRuntime
    readonly homeEnv: string
    readonly prepareHome?: (home: string) => Promise<void>
  },
): RuntimeHost {
  const managedRoot = join(tmpdir(), 'brobot2-smoke-homes')
  let counter = 0
  return new RuntimeHost({
    store: world.store,
    discoverSessions: NO_DISCOVERY,
    nativeTranscriptPath: () => null,
    exportDirectory: () => join(world.userData, 'exports'),
    createRuntime: options.createRuntime,
    prepareProviderHome: async (_provider: Provider, profileId: string) => {
      const home = join(
        managedRoot,
        `${options.tag}-${profileId}-${String(process.pid)}-${String(Date.now())}`,
      )
      await provisionProviderHome(managedRoot, home)
      await options.prepareHome?.(home)
      world.homes.push(home)
      return home
    },
    providerHomePath: (_provider, profileId) => join(managedRoot, `${options.tag}-${profileId}`),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(world.userData, sessionId, requested),
    newSessionId: () => `sess_${String(++counter)}`,
    readProviderConfig: (_provider, home) => ({
      home,
      homeEnv: options.homeEnv,
      model: 'live',
      authNote: null,
      files: [],
    }),
  })
}

/**
 * The opening every parent-and-worker smoke shares: the `worker` identity brought into being on its
 * provider's sign-in with no turn sent (a handshake, no model tokens spent) and closed, then a `pm`
 * parent in `auto`. `auto` is said out loud: MCP tools reach `canUseTool` like every other
 * consequential call, so under `ask` the exchange would stop on a permission prompt with nobody to
 * answer it. `afterTheWorker` runs once the worker is closed and before the parent starts.
 */
export async function aWorkerAndItsParent(
  host: RuntimeHost,
  arm: { readonly provider: Provider; readonly model: string | undefined },
  work: string,
  afterTheWorker?: (workerSessionId: string) => void,
): Promise<{
  readonly parent: { readonly sessionId: string }
  readonly parentSink: SmokeRecorder
}> {
  const window = new SmokeRecorder('webContents:1')
  const worker0 = await host.createSession(
    {
      provider: arm.provider,
      connectionId: `${arm.provider}:sign-in`,
      profileId: 'worker',
      cwd: work,
      model: arm.model,
    },
    window,
  )
  await host.close(worker0.sessionId, window)
  afterTheWorker?.(worker0.sessionId)
  const parentSink = new SmokeRecorder('webContents:2')
  const parent = await host.createSession(
    {
      provider: arm.provider,
      connectionId: `${arm.provider}:sign-in`,
      profileId: 'pm',
      cwd: work,
      model: arm.model,
      approvalMode: 'auto',
    },
    parentSink,
  )
  return { parent, parentSink }
}

/**
 * The opening two smokes share: the worker and its parent ({@link aWorkerAndItsParent}, the worker's
 * model chosen through a person's door, D-016: a give names none), then the parent gives it one
 * piece through the host's own door.
 */
export async function aParentGivesTheWorkerAPiece(
  host: RuntimeHost,
  arm: {
    readonly provider: Provider
    readonly model: string | undefined
    readonly listedModel: string
  },
  work: string,
  piece: { readonly title: string; readonly brief: string; readonly definition_of_done: string },
  say: (line: string) => void,
): Promise<{
  readonly parent: { readonly sessionId: string }
  readonly given: Awaited<ReturnType<RuntimeHost['giveWork']>>
}> {
  const { parent } = await aWorkerAndItsParent(host, arm, work, (worker) =>
    say(`1 · ${arm.provider}: identity 'worker' exists (${worker}, closed)`),
  )
  // ⚑ A give names its conversation: `new` starts this giver's first one with the worker, and names
  // the job in conversation_title.
  const given = await host.giveWork(
    {
      profile: 'worker',
      to: 'new',
      connectionId: `${arm.provider}:sign-in`,
      model: arm.listedModel,
      conversation_title: piece.title,
      ...piece,
    },
    { ownerId: `agent:${parent.sessionId}` },
  )
  return { parent, given }
}

/** Close every conversation, the ledger, and every home this run provisioned. */
export async function endSmokeWorld(host: RuntimeHost, world: SmokeWorld): Promise<void> {
  await host.closeAll()
  world.db.close()
  for (const home of world.homes) rmSync(home, { recursive: true, force: true })
}
