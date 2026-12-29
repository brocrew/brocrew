import { ofEveryAgent, type Caller } from '../conversation-caller'
import type { PauseAct } from '../../../shared/runtime-ipc'
import type { PauseKept, PauseNow } from '../host-dependencies'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'

/** A pause kept nowhere: off at every start. */
export const NOT_KEPT: PauseKept = { read: () => ({ paused: false }), write: () => {} }

const inATurn = (session: HostedSession | null): boolean =>
  ['working', 'waiting_permission'].includes(session?.handle.status() ?? 'idle')

/** What the pause reaches in RuntimeHost, each read only when called. */
interface EverythingPausedHost {
  slots(): ReadonlyMap<string, SessionSlot>
  /** Ends the wait of every conversation that would go on by itself after its program or a limit. */
  aPersonStoppedEveryTurn(): void
  now(): number
  /** The conversations a server may still run since before a restart, which have no slot yet. */
  leftOnTheirServers(): readonly string[]
  /** Records a stop there that goes on to the server once it is met again. */
  stopOnceItsServerIsBack(sessionId: string, by: Caller): void
  /** Whether its server gives no answer now, and closes it once it is back; `false` for one here. */
  closesOnceItsServerIsBack(sessionId: string): Promise<boolean> | false
  /** Every stopped conversation that holds words from its stop. */
  heldAtAStop(): Iterable<string>
  /** The window's Stop, as its button presses it. */
  interrupt(sessionId: string, by: Caller): Promise<void>
  /** The window's Close, once {@link noteClosed} has written down that a person pressed it. */
  close(sessionId: string, by: Caller): Promise<void>
  noteClosed(sessionId: string, by: Caller): void
  /** Sends what a conversation holds: flushed if it runs, started for it if it has stopped. */
  release(sessionId: string): void
  /** Runs a compaction that waits for the conversation to be free, if one does. */
  compactBeforeTheNextInput(session: HostedSession): void
  /** Ends what the app runs on a provider for no conversation: a model list, a sign-in check. */
  endProviderReads(): void
}

interface KeptForResume {
  readonly ends: () => void
  readonly start: () => unknown
}

/**
 * The person's pause over every conversation. While it is on, a running turn finishes and no new
 * turn starts: what would start one is held in its queue, in order, and goes when it is lifted.
 * Stop now also interrupts every running turn, and Emergency stop also closes every conversation,
 * each through the window's own Stop and Close, on a server that is away once it is back. Both also
 * end what would go on by itself after a sign-in change, whenever Resume is pressed.
 */
export class EverythingPaused {
  private current: PauseNow | undefined
  /** The carry-ons after a sign-in change that would start by themselves, kept for Resume. */
  private readonly forResume = new Map<string, KeptForResume>()
  /** When a person last pressed Stop now or Emergency stop. */
  private lastStop = Number.NEGATIVE_INFINITY
  /** When a person last stopped or closed each conversation alone. */
  private readonly lastStopOf = new Map<string, number>()

  constructor(
    private readonly kept: () => PauseKept,
    private readonly host: EverythingPausedHost,
  ) {}

  private get pause(): PauseNow {
    return (this.current ??= this.kept().read())
  }

  get paused(): boolean {
    return this.pause.paused
  }

  /** When the pause that is on began, whichever run of the app that was. */
  get since(): number | undefined {
    return this.paused ? this.pause.since : undefined
  }

  /**
   * While paused, keeps a turn that would start by itself for Resume, and says so. A stop ends it
   * with `ends`.
   */
  keepsForResume(conversation: string, ends: () => void, start: () => unknown): boolean {
    if (this.paused) this.forResume.set(conversation, { ends, start })
    return this.paused
  }

  /** A person stopped this conversation alone: whether that ended what it kept for Resume. */
  aPersonStopped(conversation: string): boolean {
    this.lastStopOf.set(conversation, this.host.now())
    const kept = this.forResume.get(conversation)
    this.forResume.delete(conversation)
    kept?.ends()
    return kept !== undefined
  }

  /** Whether a person stopped it, alone or with every other, since `at`, also before a Resume. */
  stoppedAfter(conversation: string, at: number): boolean {
    return this.lastStop >= at || (this.lastStopOf.get(conversation) ?? -Infinity) >= at
  }

  private takeWhatIsKept(): KeptForResume[] {
    const kept = [...this.forResume.values()]
    this.forResume.clear()
    return kept
  }

  /** Does what the person pressed, and answers whether the pause is on. */
  async act(act: PauseAct, person: Caller): Promise<boolean> {
    const by = ofEveryAgent(person)
    if (act !== 'read') this.set(act !== 'resume')
    if (act === 'stopTurns' || act === 'endProcesses') {
      if (act === 'endProcesses') this.host.endProviderReads()
      this.host.aPersonStoppedEveryTurn()
      this.lastStop = this.host.now()
      for (const { ends } of this.takeWhatIsKept()) ends()
      const all = [...this.host.slots().values()]
      const left = this.host.leftOnTheirServers()
      if (act === 'endProcesses') {
        const ended = new Set([...left, ...this.host.slots().keys()])
        for (const id of this.host.heldAtAStop()) if (!ended.has(id)) this.host.noteClosed(id, by)
      }
      const settled = await Promise.allSettled(
        act === 'stopTurns'
          ? [
              ...left.map(async (id) => this.host.stopOnceItsServerIsBack(id, by)),
              ...all
                .filter(({ session }) => inATurn(session))
                .map(({ id }) => this.host.interrupt(id, by)),
            ]
          : [...new Set([...left, ...all.map(({ id }) => id)])].map((id) => this.end(id, by)),
      )
      if (settled.some((one) => one.status === 'rejected')) {
        throw new Error(
          act === 'stopTurns' ? 'Some turns did not stop.' : 'Some conversations did not stop.',
        )
      }
    }
    return this.paused
  }

  /** What a server that is away runs is not over yet: until it is, the stop is only asked. */
  private async end(id: string, by: Caller): Promise<void> {
    const later = this.host.closesOnceItsServerIsBack(id)
    // Before any wait: after a quit, its record alone says it is to be closed there.
    this.host.noteClosed(id, by)
    if (later === false || !(await later)) return this.host.close(id, by)
    const session = this.host.slots().get(id)?.session
    if (!session) this.host.stopOnceItsServerIsBack(id, by)
    else if (inATurn(session)) await this.host.interrupt(id, by)
  }

  private set(paused: boolean): void {
    if (paused === this.paused) return
    const now: PauseNow = paused ? { paused, since: this.host.now() } : { paused }
    this.kept().write(now)
    this.current = now
    if (paused) return
    for (const { start } of this.takeWhatIsKept()) start()
    for (const { session } of this.host.slots().values()) {
      if (session !== null) this.host.compactBeforeTheNextInput(session)
    }
    const holding = new Set([...this.host.slots().keys(), ...this.host.heldAtAStop()])
    for (const id of holding) this.host.release(id)
  }
}
