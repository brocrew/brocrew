import { recordRouteAdmissionTrace, type RouteAdmissionEvent } from '../route-admission-trace'
import { pluginStartupTrace } from '../startup-failure'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { SupervisorStorage } from './storage'
import { releasedDrainStalled } from './released-drain'
import { isWithinOrSame } from '../private-files'
import { workspacePluginRoot } from '../root-selection'
import {
  compatible,
  Hex,
  IDLE_STOP_HANDOFF,
  OWNER_LIMITS,
  OWNER_WIRE,
  REQUIRED_OWNER_FEATURES,
  AGENT_ROUTES_FORMAT_2,
  APP_HELD_CONNECTION,
  OWNER_RECOVERY,
  OwnerDiagnostic,
  pack,
  PluginSupervisorError,
  LOST_CHANNEL_ENDS,
  refuse,
  RENEW_RETRY,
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
  constructor() {
    super('unavailable')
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
async function waitForLaunch(launch: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return launch
  let cancel: (() => void) | undefined
  try {
    await Promise.race([
      launch,
      new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason)
        if (signal.aborted) cancel()
        else signal.addEventListener('abort', cancel, { once: true })
      }),
    ])
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
  }
}
/**
 * A liveness probe or synchronous registration cannot depend on a stalled owner's timer.
 * A legacy renewal must retry a lost reply before expiry. Release cannot hold app quit.
 * Read a buffered answer before giving up.
 */
function requestDeadline(expire: () => void) {
  const at = performance.now() + OWNER_LIMITS.request
  return {
    timer: setTimeout(() => setImmediate(expire), OWNER_LIMITS.request),
    passed: () => performance.now() >= at,
  }
}
function holdSupervisorConnection(
  storage: SupervisorStorage,
  record: OwnerRecord,
  command: Extract<Command, { kind: 'hold' }>,
  signal?: AbortSignal,
): Promise<Socket> {
  signal?.throwIfAborted()
  const nonce = secret()
  return new Promise((resolve, reject) => {
    const socket = createConnection(storage.endpoint(record))
    let bytes = Buffer.alloc(0),
      challenge: string | undefined,
      done = false
    const fail = (error: unknown) => {
      if (done) return
      done = true
      signal?.removeEventListener('abort', cancelled)
      socket.destroy()
      reject(new PluginSupervisorError('unavailable', { cause: error }))
    }
    const cancelled = () => fail(signal?.reason)
    signal?.addEventListener('abort', cancelled, { once: true })
    socket.on('error', fail)
    socket.once('close', () => fail(new Error('the plugin service closed hold unanswered')))
    socket.on('data', (chunk: Buffer) => {
      if (done) return
      bytes = Buffer.concat([bytes, chunk])
      const end = bytes.indexOf(10)
      if (end < 0) return
      try {
        const line = bytes.toString('utf8', 0, end)
        bytes = bytes.subarray(end + 1)
        if (!challenge) {
          challenge = z.strictObject({ challenge: Hex }).parse(JSON.parse(line)).challenge
          socket.write(pack({ epoch: record.epoch, nonce, challenge, command }))
          return
        }
        const response = Reply.parse(unpack(line))
        if (response.nonce !== nonce || response.epoch !== record.epoch || !response.ok)
          throw new Error('the plugin service refused the held connection')
        done = true
        signal?.removeEventListener('abort', cancelled)
        resolve(socket)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
  })
}
/** One command on the owner socket. */
export function supervisorRequest(
  storage: SupervisorStorage,
  record: OwnerRecord,
  command: Command,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted()
  storage.check()
  const nonce = secret()
  return new Promise((resolve, reject) => {
    const socket = createConnection(storage.endpoint(record))
    let bytes = Buffer.alloc(0),
      challenge: string | undefined,
      done = false
    const finish = (error?: PluginSupervisorError, value?: unknown) => {
      if (done) return
      done = true
      clearTimeout(deadline?.timer)
      signal?.removeEventListener('abort', cancelled)
      socket.destroy()
      if (error) reject(error)
      else resolve(value)
    }
    const bounded =
      command.kind === 'renew' ||
      command.kind === 'release' ||
      command.kind === 'probe' ||
      command.kind === 'stop-if-idle' ||
      command.kind === 'hello'
    const deadline = bounded ? requestDeadline(() => finish(new NoReply())) : undefined
    const cancelled = () => {
      // After hello is sent, settle its bounded reply so Quit can release any registration.
      if (command.kind === 'hello' && challenge !== undefined) return
      finish(new PluginSupervisorError('unavailable', { cause: signal?.reason }))
    }
    signal?.addEventListener('abort', cancelled, { once: true })
    socket.on('error', () => finish(new NoReply()))
    socket.on('close', () => {
      if (!done) finish(new NoReply())
    })
    socket.on('data', (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk])
      if (bytes.length > OWNER_LIMITS.packet) {
        finish(new PluginSupervisorError('unavailable'))
        return
      }
      const end = bytes.indexOf(10)
      if (end < 0) return
      try {
        if (end !== bytes.length - 1) refuse()
        const line = bytes.toString('utf8', 0, end)
        bytes = Buffer.alloc(0)
        if (!challenge) {
          challenge = z.strictObject({ challenge: Hex }).parse(JSON.parse(line)).challenge
          if (deadline?.passed()) throw new NoReply()
          socket.write(pack({ epoch: record.epoch, nonce, challenge, command }))
          return
        }
        const response = Reply.parse(unpack(line))
        if (response.nonce !== nonce || response.epoch !== record.epoch) refuse()
        if (!response.ok)
          throw new PluginSupervisorError(response.code, {
            diagnostic:
              response.diagnostic?.reason === 'restart-required'
                ? { ...response.diagnostic, reason: 'proof-pending' }
                : response.diagnostic,
          })
        storage.check()
        finish(undefined, response.value)
      } catch (error) {
        finish(
          error instanceof PluginSupervisorError ? error : new PluginSupervisorError('unavailable'),
        )
      }
    })
  })
}
/** Stable projection identity for the canonical workspace path. */
export function pluginWorkspaceIdentity(workspaceRoot: string): string {
  const hash = createHash('sha256').update(realpathSync(workspaceRoot)).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
async function observeStoppedOwner(
  read: () => OwnerRecord | null,
  epoch: string,
  withinMs: number,
  signal?: AbortSignal,
): Promise<OwnerRecord | null> {
  const until = performance.now() + withinMs
  for (;;) {
    signal?.throwIfAborted()
    const record = read()
    if (
      !record ||
      record.epoch !== epoch ||
      record.phase === 'stopped' ||
      record.phase === 'blocked' ||
      performance.now() >= until
    )
      return record
    await delay(20, undefined, { signal })
  }
}
export interface SupervisorClientOptions {
  /** No fallback, even in tests. All workspace copies must use this same global root. */
  root: string
  workspaceRoot: string
  generation: string
  build: string
  wire?: WireVersion
  requiredOwnerFeatures?: readonly string[]
  /** Resolves once the launched owner has published readiness. */
  launch?: () => Promise<void>
  signal?: AbortSignal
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
  private readonly requests = new AbortController()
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
    const socket = await holdSupervisorConnection(
      this.storage,
      this.record,
      { kind: 'hold', ...this.identity() },
      this.options.signal,
    )
    this.held = socket
    clearInterval(this.timer)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      if (this.held !== socket || this.ended) return
      this.held = undefined
      this.ended = true
      this.requests.abort()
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
    const admission = pluginStartupTrace.begin('owner-admission')
    let storage: SupervisorStorage | undefined
    let phase: OwnerDiagnostic['phase'] = 'unreadable'
    let stage: OwnerDiagnostic['stage'] = 'attach-record'
    try {
      options.signal?.throwIfAborted()
      const workspace = realpathSync(options.workspaceRoot)
      if (!lstatSync(workspace).isDirectory()) refuse()
      const workspaceId = createHash('sha256').update(workspace).digest('hex')
      storage = new SupervisorStorage(options.root, [workspace], !!options.launch)
      const readOwner = () => {
        try {
          return storage!.read()
        } catch (error) {
          throw new PluginSupervisorError('cleanup-pending', {
            cause: error,
            diagnostic: {
              phase: 'unreadable',
              stage: 'attach-record',
              probe: 'unknown',
              reason: 'io',
            },
          })
        }
      }
      let launchError: unknown
      let record = readOwner()
      phase = record?.phase ?? 'missing'
      const attemptedLaunches = new Set<string>()
      let launchOpportunity = record?.epoch ?? 'missing'
      let probe: 'live' | 'no-answer' | 'unknown' = 'unknown'
      if (record && (record.phase === 'blocked' || record.phase === 'draining')) {
        const observed = record
        try {
          await supervisorRequest(
            storage,
            record,
            record.wire.features.includes(OWNER_RECOVERY)
              ? { kind: 'probe' }
              : {
                  kind: 'hello',
                  workspace: workspaceId,
                  generation: options.generation,
                  build: options.build,
                  wire: options.wire ?? OWNER_WIRE,
                },
            options.signal,
          )
          probe = 'live'
        } catch (error) {
          if (error instanceof NoReply) probe = 'no-answer'
          else if (error instanceof PluginSupervisorError && error.code === 'busy') probe = 'live'
        }
        record = readOwner()
        if (record?.epoch !== observed.epoch || record.phase !== observed.phase) probe = 'unknown'
      }
      const stalled = releasedDrainStalled(storage, record, probe)
      const launchOnce = async () => {
        options.signal?.throwIfAborted()
        const opportunity = record?.epoch ?? launchOpportunity
        if (attemptedLaunches.has(opportunity)) return
        attemptedLaunches.add(opportunity)
        launchOpportunity = opportunity
        if (!options.launch) refuse()
        const root = realpathSync.native(storage!.root)
        const identity = `${process.platform === 'win32' ? root.toLowerCase() : root}\0${storage!.identity}`
        try {
          await waitForLaunch(serializedLaunch(identity, options.launch), options.signal)
        } catch (error) {
          if (options.signal?.aborted) throw error
          launchError = error
        }
        record = readOwner()
      }
      if (record?.wire.major === 1 && options.launch && (options.wire ?? OWNER_WIRE).major > 1)
        await launchOnce()
      const requiredOwnerFeatures = options.requiredOwnerFeatures ?? REQUIRED_OWNER_FEATURES
      const wireCompatible = (candidate: OwnerRecord) =>
        compatible(candidate.wire, options.wire ?? OWNER_WIRE) !== null
      let compatibleIncumbentEpoch: string | undefined
      const acceptable = (candidate: OwnerRecord) =>
        wireCompatible(candidate) &&
        (candidate.wire.major === 1 ||
          candidate.epoch === compatibleIncumbentEpoch ||
          requiredOwnerFeatures.every((feature) => candidate.wire.features.includes(feature)))
      const settleRequiredOwner = async () => {
        const inspected = new Set<string>()
        while (
          record?.phase === 'accepting' &&
          record.wire.major !== 1 &&
          !acceptable(record) &&
          options.launch
        ) {
          const previous = record
          if (!previous.wire.features.includes(IDLE_STOP_HANDOFF)) {
            if (!wireCompatible(previous)) throw new PluginSupervisorError('incompatible')
            compatibleIncumbentEpoch = previous.epoch
            break
          }
          if (inspected.has(previous.epoch)) throw new PluginSupervisorError('cleanup-pending')
          inspected.add(previous.epoch)
          let stopping: boolean | undefined
          let unanswered = false
          try {
            stopping = z
              .strictObject({ stopping: z.boolean() })
              .parse(
                await supervisorRequest(
                  storage!,
                  previous,
                  { kind: 'stop-if-idle' },
                  options.signal,
                ),
              ).stopping
          } catch (error) {
            if (
              !(error instanceof NoReply) &&
              !(error instanceof PluginSupervisorError && error.code === 'busy')
            )
              throw error
            unanswered = error instanceof NoReply
          }
          record = readOwner()
          if (record?.epoch === previous.epoch && record.phase === 'accepting') {
            if (stopping === false && wireCompatible(previous)) {
              compatibleIncumbentEpoch = previous.epoch
              break
            }
            if (stopping === false)
              throw new PluginSupervisorError('incompatible', {
                diagnostic: {
                  phase: 'accepting',
                  stage: 'hello',
                  probe: 'live',
                  reason: 'other-app',
                },
              })
            if (!unanswered || !previous.wire.features.includes(OWNER_RECOVERY))
              throw new PluginSupervisorError('cleanup-pending')
            let probeUnanswered = false
            try {
              await supervisorRequest(storage!, previous, { kind: 'probe' }, options.signal)
            } catch (error) {
              if (!(error instanceof NoReply)) throw error
              probeUnanswered = true
            }
            record = readOwner()
            if (record?.epoch === previous.epoch && record.phase === 'accepting') {
              if (probeUnanswered) {
                await launchOnce()
                continue
              }
              throw new PluginSupervisorError('cleanup-pending')
            }
          }
          if (record?.epoch === previous.epoch && record.phase === 'draining') {
            // Wait for the fenced stop record before launching a replacement.
            record = await observeStoppedOwner(
              readOwner,
              previous.epoch,
              OWNER_LIMITS.cleanup + OWNER_LIMITS.request,
              options.signal,
            )
            if (record?.epoch === previous.epoch && record.phase !== 'stopped')
              throw new PluginSupervisorError('cleanup-pending')
          }
          if (!record || record.phase === 'stopped') {
            launchOpportunity = previous.epoch
            await launchOnce()
          }
        }
      }
      await settleRequiredOwner()
      if (!record || record.phase === 'stopped' || (probe === 'no-answer' && options.launch))
        await launchOnce()
      await settleRequiredOwner()
      if (record && (record.phase === 'blocked' || record.phase === 'draining')) {
        let cause = launchError
        for (let depth = 0; depth < 6 && cause && typeof cause === 'object'; depth++) {
          if (
            cause instanceof PluginSupervisorError &&
            cause.ownerEpoch === record.epoch &&
            cause.diagnostic?.phase === record.phase &&
            cause.diagnostic.stage === 'recovery' &&
            cause.diagnostic.reason === 'restart-required'
          )
            throw new PluginSupervisorError('cleanup-pending', {
              cause: launchError,
              diagnostic: cause.diagnostic,
              ownerEpoch: record.epoch,
            })
          cause = (cause as { cause?: unknown }).cause
        }
      }
      if (!record || record.phase !== 'accepting')
        throw new PluginSupervisorError(
          record?.phase === 'blocked' || record?.phase === 'draining' ? 'busy' : 'unavailable',
          {
            cause: launchError,
            diagnostic: {
              phase: record?.phase ?? 'missing',
              stage: 'attach-record',
              probe,
              reason: stalled ? 'released-owner-stalled' : 'unknown',
            },
            ...(stalled && record ? { ownerEpoch: record.epoch } : {}),
          },
        )
      if (!acceptable(record)) throw new PluginSupervisorError('incompatible')
      phase = record.phase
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
        answer = await supervisorRequest(storage, record, helloCommand, options.signal)
      } catch (error) {
        if (error instanceof PluginSupervisorError && error.code === 'busy') {
          const current = readOwner()
          if (
            current?.epoch === record.epoch &&
            current.phase === 'accepting' &&
            (!error.diagnostic ||
              (error.diagnostic.phase === 'accepting' &&
                error.diagnostic.stage === 'hello' &&
                error.diagnostic.probe === 'live'))
          )
            throw new PluginSupervisorError('busy', {
              cause: error,
              diagnostic: {
                phase: 'accepting',
                stage: 'hello',
                probe: 'live',
                reason: error.diagnostic?.reason ?? 'unknown',
              },
              ownerIdentity: createHash('sha256')
                .update(`${storage.rootIdentity}\0${storage.identity}\0${record.epoch}`)
                .digest('hex'),
            })
        }
        options.signal?.throwIfAborted()
        if (!(error instanceof NoReply) || !options.launch) throw error
        const lostHelloEpoch = record.epoch
        record = readOwner()
        if (!record || record.phase === 'stopped') {
          launchOpportunity = lostHelloEpoch
          await launchOnce()
        }
        await settleRequiredOwner()
        if (!record || record.phase !== 'accepting') throw error
        if (!acceptable(record)) throw new PluginSupervisorError('incompatible')
        phase = record.phase
        try {
          answer = await supervisorRequest(storage, record, helloCommand, options.signal)
        } catch (retryError) {
          if (!(retryError instanceof NoReply) || !options.launch) throw retryError
          const unansweredEpoch = record.epoch
          record = readOwner()
          if (!record || record.phase !== 'accepting' || record.epoch === unansweredEpoch) {
            launchOpportunity = unansweredEpoch
            await launchOnce()
          }
          await settleRequiredOwner()
          if (!record || record.phase !== 'accepting' || record.epoch === unansweredEpoch)
            throw retryError
          if (!acceptable(record)) throw new PluginSupervisorError('incompatible')
          phase = record.phase
          answer = await supervisorRequest(storage, record, helloCommand, options.signal)
        }
      }
      const hello = Hello.parse(answer)
      const lease = new PluginWorkspaceLease(storage, record, options, workspaceId, hello)
      if (options.signal?.aborted) {
        await lease.close()
        options.signal.throwIfAborted()
      }
      if (lease.features.includes(APP_HELD_CONNECTION)) {
        try {
          await lease.hold()
        } catch (error) {
          await lease.close()
          throw new PluginSupervisorError('unavailable', {
            cause: error,
            diagnostic: { phase: 'accepting', stage: 'hold', probe: 'live', reason: 'unknown' },
          })
        }
      }
      admission()
      return lease
    } catch (error) {
      admission(error)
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
        this.requests.abort()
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
  /** Agent-only route metadata. The owner validates this lease again on every operation. */
  async agentRoutes(input: {
    workspaceId: string
    incarnation: string
    occupied: string[]
    release?: boolean
  }): Promise<{ readonly format: 1 | 2; readonly value: unknown }> {
    if (this.ended) refuse()
    const format = this.features.includes(AGENT_ROUTES_FORMAT_2) ? 2 : 1
    const value = await supervisorRequest(
      this.storage,
      this.record,
      {
        kind: 'agent-routes',
        ...this.identity(),
        ...input,
        release: input.release ?? false,
        ...(format === 2 ? { format: 2 as const } : {}),
      },
      this.requests.signal,
    )
    return { format, value }
  }
  /** False once the lease has ended here, for whatever reason. */
  standing(): boolean {
    return !this.ended
  }
  /** Registration precedes bootstrap. The same accepting owner must publish lifecycle readiness. */
  async lifecycleReady(signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted()
      if (this.ended) refuse()
      let record: OwnerRecord | null
      try {
        record = this.storage.read()
      } catch {
        // The owner's atomic rename can land inside one read; it has completed by now.
        record = this.storage.read()
      }
      if (record?.epoch !== this.epoch || record.phase !== 'accepting') refuse()
      if (record.lifecycleReady !== false) return
      await delay(10, undefined, { signal })
    }
  }
  /** For an owner that has stopped: there is nobody left to send a release to. */
  abandon(): void {
    this.ended = true
    this.requests.abort()
    this.held?.destroy()
    clearInterval(this.timer)
    clearTimeout(this.retry)
    this.storage.close()
  }
  async close(): Promise<boolean> {
    if (this.ended) return false
    this.ended = true
    this.requests.abort()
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
      // Give the owner its drain wait plus one request window to publish the stop record.
      // Quit may return while fenced cleanup continues; only the record confirms a clean stop.
      const record = await observeStoppedOwner(
        () => this.storage.read(),
        this.record.epoch,
        OWNER_LIMITS.drain + OWNER_LIMITS.request,
      )
      return record?.epoch === this.record.epoch && record.phase === 'stopped'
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
  /** Kept by every attempt until one is admitted, so the service can hand back a lost answer. */
  private generation = randomUUID()
  private admitting?: Promise<PluginWorkspaceLease>
  private readonly admission = new AbortController()
  /** Start and recovery share one admission at a time, so a registration has one lease here. */
  private attach(options: Omit<SupervisorClientOptions, 'generation'>) {
    this.admitting ??= PluginWorkspaceLease.attach({
      ...options,
      generation: this.generation,
      signal: options.signal
        ? AbortSignal.any([options.signal, this.admission.signal])
        : this.admission.signal,
    })
      .then((lease) => {
        this.generation = randomUUID()
        return lease
      })
      .finally(() => {
        this.admitting = undefined
      })
    return this.admitting
  }
  /** Internal diagnostics only; raw causes are never sent through plugin IPC or logs. */
  get lastStartError(): unknown {
    return this.startError
  }
  start(options: Omit<SupervisorClientOptions, 'generation'>): void {
    if (this.pending || this.ended) return
    this.startError = undefined
    this.options = options
    this.where = { root: options.root, workspaceRoot: options.workspaceRoot }
    this.pending = this.attach(options)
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
        if (!this.ended && !options.signal?.aborted)
          console.warn('[plugins] supervisor-start-failed')
        this.pending = undefined // No local lease authority. A later person retry still faces the owner fence.
        return null
      })
  }
  supports(feature: string): boolean {
    return this.holdsLease() && Boolean(this.lease?.features.includes(feature))
  }
  /** A successor still passes the ordinary fenced admission and complete run-proof checks. */
  recover(): Promise<boolean> {
    this.recovering ??= (async () => {
      if (this.ended || !this.options) return false
      try {
        const next = await this.attach(this.options)
        if (this.ended) {
          await next.close()
          return false
        }
        if (this.lease !== next) this.lease?.abandon()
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
  recordTrace(event: RouteAdmissionEvent): void {
    recordRouteAdmissionTrace(event)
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
  async lifecycleReady(signal?: AbortSignal): Promise<void> {
    const lease = await this.pending
    if (!lease || this.ended) refuse()
    await lease.lifecycleReady(signal)
  }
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
  holdsLease(): boolean {
    const lease = this.lease
    if (
      this.ended ||
      !lease?.standing() ||
      !lease.features.includes(LOST_CHANNEL_ENDS) ||
      !this.where
    )
      return false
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
    this.admission.abort()
    this.quitting ??= (async () => {
      await this.recovering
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
