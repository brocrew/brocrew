import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { SupervisorStorage } from './storage'
import { launchRootKey } from './launch-identity'
import { isWithinOrSame } from '../private-files'
import { workspacePluginRoot } from '../root-selection'
import {
  Hex,
  OWNER_LAUNCH_MS,
  OWNER_LIMITS,
  OWNER_WIRE,
  OwnerDiagnostic,
  pack,
  PluginSupervisorError,
  refuse,
  RENEW_RETRY,
  AGENT_ROUTES_FORMAT_2,
  APP_HELD_CONNECTION,
  secret,
  unpack,
  type Command,
  type OwnerRecord,
  type WireVersion,
} from './protocol'

const Reply = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), nonce: Hex, epoch: z.uuid(), value: z.unknown() }),
  z.strictObject({
    ok: z.literal(false),
    nonce: Hex,
    epoch: z.uuid(),
    code: z.enum(['unavailable', 'busy', 'incompatible', 'cleanup-pending', 'unsupported']),
    diagnostic: OwnerDiagnostic.optional(),
  }),
])
const Hello = z.strictObject({
  lease: Hex,
  minor: z.number().int().nonnegative(),
  features: z.array(z.string()),
  heartbeat: z.literal(15_000),
  expires: z.literal(60_000),
})
/** A request that got no answer: the owner may or may not have acted on it. */
class NoReply extends PluginSupervisorError {
  constructor(cause?: unknown) {
    super('unavailable', { cause })
  }
}
/** How soon a renewal that got no answer is tried again, so several tries fit in the expiry. */
const RETRY_EVERY = 5_000
const launches = new Map<string, Promise<void>>()
function serializedLaunch(identity: string, launch: () => Promise<void>): Promise<void> {
  const existing = launches.get(identity)
  if (existing) return existing
  const work = Promise.resolve()
    .then(launch)
    .finally(() => {
      if (launches.get(identity) === work) launches.delete(identity)
    })
  launches.set(identity, work)
  return work
}
/**
 * Open the app's held connection: one hold request whose reply arrives, after which the
 * connection simply stays open until this app ends or the owner goes away.
 */
export function holdSupervisorConnection(
  storage: SupervisorStorage,
  record: OwnerRecord,
  command: Extract<Command, { kind: 'hold' }>,
): Promise<Socket> {
  const nonce = secret()
  return new Promise((resolve, reject) => {
    const socket = createConnection(storage.endpoint(record))
    let bytes = Buffer.alloc(0),
      done = false
    const fail = (error: Error) => {
      if (done) return
      done = true
      clearTimeout(deadline)
      socket.destroy()
      reject(new PluginSupervisorError('unavailable', { cause: error }))
    }
    const deadline = setTimeout(
      () => fail(new Error(`no reply to hold within ${OWNER_LIMITS.request} ms`)),
      OWNER_LIMITS.request,
    )
    socket.once('connect', () => {
      socket.write(pack(record.key, 'request', { epoch: record.epoch, nonce, command }))
    })
    socket.on('error', fail)
    socket.once('close', () => fail(new Error('the plugin service closed hold unanswered')))
    socket.on('data', (chunk: Buffer) => {
      if (done) return
      bytes = Buffer.concat([bytes, chunk])
      const end = bytes.indexOf(10)
      if (end < 0) return
      try {
        const response = Reply.parse(unpack(record.key, 'response', bytes.toString('utf8', 0, end)))
        if (response.nonce !== nonce || response.epoch !== record.epoch || !response.ok)
          throw new Error('the plugin service refused the held connection')
        done = true
        clearTimeout(deadline)
        resolve(socket)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
  })
}
/** One JSON request on the current instance's local endpoint, correlated by epoch and nonce. */
export function supervisorRequest(
  storage: SupervisorStorage,
  record: OwnerRecord,
  command: Command,
): Promise<unknown> {
  storage.check()
  const nonce = secret()
  return new Promise((resolve, reject) => {
    const socket = createConnection(storage.endpoint(record))
    let bytes = Buffer.alloc(0),
      done = false
    const finish = (error?: PluginSupervisorError, value?: unknown) => {
      if (done) return
      done = true
      clearTimeout(deadline)
      socket.destroy()
      if (error) reject(error)
      else resolve(value)
    }
    const deadline = setTimeout(
      () =>
        finish(
          new NoReply(new Error(`no reply to ${command.kind} within ${OWNER_LIMITS.request} ms`)),
        ),
      OWNER_LIMITS.request,
    )
    socket.once('connect', () => {
      socket.write(pack(record.key, 'request', { epoch: record.epoch, nonce, command }))
    })
    socket.on('error', (error) => finish(new NoReply(error)))
    socket.on('close', () => {
      if (!done)
        finish(new NoReply(new Error(`the plugin service closed ${command.kind} unanswered`)))
    })
    socket.on('data', (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk])
      const end = bytes.indexOf(10)
      if (end < 0) return
      try {
        if (end !== bytes.length - 1) refuse()
        const line = bytes.toString('utf8', 0, end)
        bytes = Buffer.alloc(0)
        const response = Reply.parse(unpack(record.key, 'response', line))
        if (response.nonce !== nonce || response.epoch !== record.epoch) refuse()
        if (!response.ok)
          throw new PluginSupervisorError(response.code, {
            diagnostic: response.diagnostic,
          })
        storage.check()
        finish(undefined, response.value)
      } catch (error) {
        finish(
          error instanceof PluginSupervisorError
            ? error
            : new PluginSupervisorError('unavailable', { cause: error }),
        )
      }
    })
  })
}
/** Stable routing identity for the canonical workspace path. */
export function pluginWorkspaceIdentity(workspaceRoot: string): string {
  const hash = createHash('sha256').update(realpathSync(workspaceRoot)).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
export interface SupervisorClientOptions {
  /** No fallback, even in tests. All workspace copies must use this same global root. */
  root: string
  workspaceRoot: string
  generation: string
  build: string
  wire?: WireVersion
  /** App-selected launcher for the supervisor and Node runtime. */
  launch?: () => Promise<void>
  onLost?: () => void
}
export class PluginWorkspaceLease {
  private counter = 0
  private renewal = secret()
  private renewedAt = performance.now()
  private timer: ReturnType<typeof setInterval> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private renewing: Promise<void> | undefined
  private ended = false
  /** Open while this app's registration lasts; when held, no heartbeat is sent. */
  private held: Socket | undefined
  readonly lease: string
  readonly minor: number
  readonly features: readonly string[]
  readonly epoch: string
  private constructor(
    private readonly storage: SupervisorStorage,
    private readonly record: OwnerRecord,
    private readonly options: SupervisorClientOptions,
    private readonly workspace: string,
    hello: z.infer<typeof Hello>,
  ) {
    this.lease = hello.lease
    this.minor = hello.minor
    this.features = hello.features
    this.epoch = record.epoch
    this.timer = setInterval(() => {
      if (!this.held) void this.renew().catch(() => undefined)
    }, OWNER_LIMITS.heartbeat)
    this.timer.unref()
  }
  /** An owner that offers it gets one held connection; renewals then stop. */
  private async hold(): Promise<void> {
    if (!this.features.includes(APP_HELD_CONNECTION)) return
    const socket = await holdSupervisorConnection(this.storage, this.record, {
      kind: 'hold',
      ...this.identity(),
    })
    this.held = socket
    clearInterval(this.timer)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      if (this.held !== socket || this.ended) return
      this.held = undefined
      this.ended = true
      clearTimeout(this.retry)
      this.storage.close()
      console.warn('[plugins] supervisor-lease-ended owner-connection-closed')
      try {
        this.options.onLost?.()
      } catch {
        /* Always return the approved typed refusal. */
      }
    })
  }
  static async attach(options: SupervisorClientOptions): Promise<PluginWorkspaceLease> {
    let storage: SupervisorStorage | undefined
    let phase: OwnerDiagnostic['phase'] = 'unreadable'
    let stage: OwnerDiagnostic['stage'] = 'attach-record'
    try {
      const workspace = realpathSync(options.workspaceRoot)
      if (!lstatSync(workspace).isDirectory()) refuse()
      const workspaceId = createHash('sha256').update(workspace).digest('hex')
      storage = new SupervisorStorage(options.root, [workspace], !!options.launch)
      const readOwner = (): OwnerRecord | null => {
        try {
          return storage!.read()
        } catch {
          return null
        }
      }
      let record = readOwner()
      let launched = false
      let launchError: unknown
      const launchOnce = async () => {
        if (launched || !options.launch) refuse()
        launched = true
        let timer: ReturnType<typeof setTimeout> | undefined
        const until = performance.now() + OWNER_LAUNCH_MS
        try {
          await Promise.race([
            serializedLaunch(launchRootKey(storage!.root), options.launch),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new PluginSupervisorError('unavailable')),
                OWNER_LAUNCH_MS,
              )
            }),
          ])
        } catch (error) {
          // A simultaneous launch may have acquired the writer. Its current endpoint can
          // still answer hello; the discovery file alone never establishes a live owner.
          launchError = error
        } finally {
          clearTimeout(timer)
        }
        do {
          record = readOwner()
          if (record && record.phase !== 'stopped') break
          if (launchError) break
          await new Promise((resolve) => setTimeout(resolve, 10))
        } while (performance.now() < until)
      }
      if (!record) await launchOnce()
      const currentInstance = () => {
        phase = record?.phase ?? 'missing'
        if (!record)
          throw new PluginSupervisorError('unavailable', {
            cause: launchError,
            diagnostic: {
              phase,
              stage: 'attach-record',
              probe: 'no-answer',
              reason: 'unknown',
            },
          })
        return record
      }
      record = currentInstance()
      stage = 'hello'
      const helloCommand: Command = {
        kind: 'hello',
        workspace: workspaceId,
        generation: options.generation,
        build: options.build,
        wire: options.wire ?? OWNER_WIRE,
      }
      let answer: unknown
      try {
        answer = await supervisorRequest(storage, record, helloCommand)
      } catch (error) {
        if (error instanceof PluginSupervisorError && error.code === 'busy') {
          const current = readOwner()
          if (current?.epoch === record.epoch && current.phase === 'accepting')
            throw new PluginSupervisorError('busy', {
              cause: error,
              diagnostic: error.diagnostic ?? {
                phase: current.phase,
                stage: 'hello',
                probe: 'live',
                reason: 'unknown',
              },
              ownerIdentity: createHash('sha256')
                .update(`${storage.rootIdentity}\0${record.epoch}`)
                .digest('hex'),
            })
        }
        if (!(error instanceof NoReply) || !options.launch || launched) throw error
        await launchOnce()
        record = currentInstance()
        answer = await supervisorRequest(storage, record, helloCommand)
      }
      const hello = Hello.parse(answer)
      const lease = new PluginWorkspaceLease(storage, record, options, workspaceId, hello)
      // Without the held connection the lease keeps its ordinary heartbeat, as with older owners.
      await lease.hold().catch((error: unknown) => {
        console.warn('[plugins] supervisor held connection unavailable; renewing instead', error)
      })
      return lease
    } catch (error) {
      storage?.close()
      if (error instanceof PluginSupervisorError) {
        if (error.diagnostic) throw error
        throw new PluginSupervisorError(error instanceof NoReply ? 'cleanup-pending' : error.code, {
          cause: error,
          diagnostic: {
            phase,
            stage,
            probe: error instanceof NoReply ? 'no-answer' : 'unknown',
            reason: 'unknown',
          },
        })
      }
      throw new PluginSupervisorError('unavailable', { cause: error })
    }
  }
  private identity() {
    return { workspace: this.workspace, generation: this.options.generation, lease: this.lease }
  }
  /**
   * A renewal that got no answer is tried again with the same counter and renewal, which the
   * owner accepts whether or not it applied the first. An owner without RENEW_RETRY is sent no
   * renewal and accepts the retry only if it never applied the first. The lease ends on the
   * owner's refusal or a wrong answer, once its public record stops accepting this epoch, or once
   * its expiry has surely passed: the owner applied the last confirmed renewal before its reply
   * came back.
   */
  renew(): Promise<void> {
    if (this.ended) return Promise.reject(new PluginSupervisorError('unavailable'))
    this.renewing ??= (async () => {
      const counter = this.counter + 1
      try {
        const result = z.strictObject({ counter: z.number().int() }).parse(
          await supervisorRequest(this.storage, this.record, {
            kind: 'renew',
            ...this.identity(),
            counter,
            ...(this.features.includes(RENEW_RETRY) ? { renewal: this.renewal } : {}),
          }),
        )
        if (result.counter !== counter) refuse()
        this.counter = counter
        this.renewal = secret()
        this.renewedAt = performance.now()
        clearTimeout(this.retry)
        this.retry = undefined
      } catch (error) {
        if (this.ended) refuse()
        const cause = error instanceof NoReply ? this.noLongerHeld() : 'refused-or-invalid'
        if (!cause) {
          this.retry ??= setTimeout(() => {
            this.retry = undefined
            void this.renew().catch(() => undefined)
          }, RETRY_EVERY)
          this.retry.unref()
          refuse()
        }
        this.ended = true
        clearInterval(this.timer)
        clearTimeout(this.retry)
        this.storage.close()
        console.warn(`[plugins] supervisor-lease-ended ${cause}`)
        try {
          this.options.onLost?.()
        } catch {
          /* Always return the approved typed refusal. */
        }
        refuse()
      } finally {
        this.renewing = undefined
      }
    })()
    return this.renewing
  }
  /** Why a lease with no answer is over, or nothing while it may still stand. */
  private noLongerHeld(): 'expired' | 'owner-not-accepting' | 'record-unreadable' | undefined {
    if (performance.now() - this.renewedAt >= OWNER_LIMITS.expires) return 'expired'
    try {
      const record = this.storage.read()
      if (record?.epoch !== this.epoch || record.phase !== 'accepting') return 'owner-not-accepting'
    } catch {
      return 'record-unreadable'
    }
    return undefined
  }
  /**
   * Agent-only route metadata. The owner validates this lease again on every operation. The reply
   * format is the one this lease negotiated, so it is read with the lease that carried it.
   */
  async agentRoutes(input: {
    workspaceId: string
    incarnation: string
    occupied: string[]
    release?: boolean
  }): Promise<{ readonly format: 1 | 2; readonly value: unknown }> {
    if (this.ended) refuse()
    const format = this.features.includes(AGENT_ROUTES_FORMAT_2) ? 2 : 1
    const value = await supervisorRequest(this.storage, this.record, {
      kind: 'agent-routes',
      ...this.identity(),
      ...input,
      release: input.release ?? false,
      ...(format === 2 ? { format: 2 as const } : {}),
    })
    return { format, value }
  }
  /** False once the lease has ended here, for whatever reason. */
  standing(): boolean {
    return !this.ended
  }
  /** For an owner that has stopped: there is nobody left to send a release to. */
  abandon(): void {
    this.ended = true
    this.held?.destroy()
    clearInterval(this.timer)
    clearTimeout(this.retry)
    this.storage.close()
  }
  async close(): Promise<boolean> {
    if (this.ended) return false
    this.ended = true
    clearInterval(this.timer)
    clearTimeout(this.retry)
    try {
      // A renewal that got no answer leaves the lease standing, so it is still released.
      await this.renewing?.catch(() => undefined)
      const result = z.strictObject({ remaining: z.boolean() }).parse(
        await supervisorRequest(this.storage, this.record, {
          kind: 'release',
          ...this.identity(),
        }),
      )
      this.held?.destroy()
      if (result.remaining) return true
      // Observe ordinary shutdown completion after releasing the last registration.
      const until = performance.now() + OWNER_LIMITS.drain + OWNER_LIMITS.request
      while (performance.now() < until) {
        const record = this.storage.read()
        if (!record || record.epoch !== this.record.epoch || record.phase === 'blocked')
          return false
        if (record.phase === 'stopped') return true
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      return false
    } catch {
      return false
    } finally {
      this.held?.destroy()
      this.storage.close()
    }
  }
}

/** Nonblocking app lifetime adapter; unavailable plugins never block normal conversation startup. */
export class PluginSupervisorAttachment {
  private pending: Promise<PluginWorkspaceLease | null> | undefined
  private lease: PluginWorkspaceLease | undefined
  private where: { root: string; workspaceRoot: string } | undefined
  private quitting: Promise<void> | undefined
  private ended = false
  private startError: unknown
  private options?: Omit<SupervisorClientOptions, 'generation'>
  private recovering?: Promise<boolean>
  /** Internal diagnostics only; raw causes are never sent through plugin IPC or logs. */
  get lastStartError(): unknown {
    return this.startError
  }
  start(options: Omit<SupervisorClientOptions, 'generation'>): void {
    if (this.pending || this.ended) return
    this.startError = undefined
    this.options = options
    this.where = { root: options.root, workspaceRoot: options.workspaceRoot }
    this.pending = PluginWorkspaceLease.attach({ ...options, generation: randomUUID() })
      .then(async (lease) => {
        if (this.ended) {
          await lease.close()
          return null
        }
        this.lease = lease
        return lease
      })
      .catch((error) => {
        this.startError = error
        console.warn('[plugins] supervisor-start-failed')
        this.pending = undefined // No local lease authority. A later person retry still faces the owner fence.
        return null
      })
  }
  supports(feature: string): boolean {
    return this.holdsLease() && Boolean(this.lease?.features.includes(feature))
  }
  /** Reattach or launch through the ordinary writer serialization. */
  recover(): Promise<boolean> {
    this.recovering ??= (async () => {
      if (this.ended || !this.options) return false
      try {
        const next = await PluginWorkspaceLease.attach({
          ...this.options,
          generation: randomUUID(),
        })
        if (this.ended) {
          await next.close()
          return false
        }
        this.lease?.abandon()
        this.lease = next
        this.pending = Promise.resolve(next)
        this.startError = undefined
        return true
      } catch (error) {
        this.startError = error
        return false
      }
    })().finally(() => {
      this.recovering = undefined
    })
    return this.recovering
  }
  async agentRoutes(input: {
    workspaceId: string
    incarnation: string
    occupied: string[]
    release?: boolean
  }): Promise<{ readonly format: 1 | 2; readonly value: unknown }> {
    const lease = await this.pending
    if (!lease || this.ended) refuse()
    return lease.agentRoutes(input)
  }
  async ready(): Promise<boolean> {
    return Boolean((await this.pending) && !this.ended)
  }
  /** Legacy name: observes a stopped or superseded instance; historical runs are not inspected. */
  stoppedCleanly(): boolean {
    const lease = this.lease
    if (this.ended || !lease || !this.where) return false
    let storage: SupervisorStorage | undefined
    try {
      storage = new SupervisorStorage(this.where.root, [this.where.workspaceRoot], false)
      const record = storage.read()
      if (!record || (record.phase !== 'stopped' && record.epoch === lease.epoch)) return false
    } catch {
      return false
    } finally {
      storage?.close()
    }
    lease.abandon()
    this.lease = undefined
    this.pending = undefined
    return true
  }
  /**
   * True while this lease still stands and its owner still accepts: the app may reconnect to that
   * owner, which detaches a lost person channel's consumer by itself.
   */
  holdsLease(): boolean {
    const lease = this.lease
    if (this.ended || !lease?.standing() || !this.where) return false
    let storage: SupervisorStorage | undefined
    try {
      storage = new SupervisorStorage(this.where.root, [this.where.workspaceRoot], false)
      const record = storage.read()
      return record?.epoch === lease.epoch && record.phase === 'accepting'
    } catch {
      return false
    } finally {
      storage?.close()
    }
  }
  quit(): Promise<void> {
    this.ended = true
    this.quitting ??= (async () => {
      const lease = await this.pending
      await lease?.close()
    })()
    return this.quitting
  }
}

export function defaultPluginRoot(appData: string): string {
  return join(appData, '@brobot2', 'plugins')
}

/** Hidden fixtures stay explicit; normal startup may select a paired workspace opt-in. */
export function pluginSupervisorRoot(options: {
  appData: string
  hidden: boolean
  scratchRoot?: string
  /** Effective userData after routing; required at runtime for every non-hidden start. */
  workspaceRoot?: string
}): string | null {
  if (!options.hidden) {
    if (typeof options.workspaceRoot !== 'string') refuse()
    const defaultRoot = defaultPluginRoot(options.appData)
    return workspacePluginRoot({
      appData: options.appData,
      workspaceRoot: options.workspaceRoot,
      defaultRoot,
    })
  }
  const root = options.scratchRoot
  if (!root) return null
  if (!isAbsolute(root) || isWithinOrSame(options.appData, root)) refuse()
  return root
}
