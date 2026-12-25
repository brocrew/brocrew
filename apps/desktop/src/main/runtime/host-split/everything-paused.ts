import { type Caller } from '../conversation-caller'
import type { PauseAct } from '../../../shared/runtime-ipc'
import type { PauseKept } from '../host-dependencies'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'

/** A pause kept nowhere: off at every start. */
export const NOT_KEPT: PauseKept = { read: () => false, write: () => {} }

const inATurn = (session: HostedSession | null): boolean =>
  ['working', 'waiting_permission'].includes(session?.handle.status() ?? 'idle')

/** What the pause reaches in RuntimeHost, each read only when called. */
interface EverythingPausedHost {
  slots(): ReadonlyMap<string, SessionSlot>
  /** Ends the wait of every conversation that would go on by itself after its program or a limit. */
  aPersonStoppedEveryTurn(): void
  /** The conversations a server may still run since before a restart, which have no slot yet. */
  leftOnTheirServers(): readonly string[]
  /** Records a stop there that goes on to the server once it is met again. */
  stopOnceItsServerIsBack(sessionId: string, by: Caller): void
  /** Every stopped conversation that holds words from its stop. */
  heldAtAStop(): Iterable<string>
  /** The window's Stop, as its button presses it. */
  interrupt(sessionId: string, by: Caller): Promise<void>
  /** The window's Close, as its button presses it. */
  close(sessionId: string, by: Caller): Promise<void>
  /** Sends what a conversation holds: flushed if it runs, started for it if it has stopped. */
  release(sessionId: string): void
  /** Runs a compaction that waits for the conversation to be free, if one does. */
  compactBeforeTheNextInput(session: HostedSession): void
  /** Ends what the app runs on a provider for no conversation: a model list, a sign-in check. */
  endProviderReads(): void
}

/**
 * The person's pause over every conversation. While it is on, a running turn finishes and no new
 * turn starts: what would start one is held in its queue, in order, and goes when it is lifted.
 * Stop now also interrupts every running turn, and Emergency stop also closes every conversation,
 * each through the window's own Stop and Close.
 */
export class EverythingPaused {
  private on: boolean | undefined
  /** Turns that would start by themselves, kept for Resume. */
  private readonly forResume: (() => unknown)[] = []

  constructor(
    private readonly kept: () => PauseKept,
    private readonly host: EverythingPausedHost,
  ) {}

  get paused(): boolean {
    return (this.on ??= this.kept().read())
  }

  /** While paused, keeps a turn that would start by itself for Resume, and says so. */
  keepsForResume(start: () => unknown): boolean {
    if (this.paused) this.forResume.push(start)
    return this.paused
  }

  /** Does what the person pressed, and answers whether the pause is on. */
  async act(act: PauseAct, by: Caller): Promise<boolean> {
    if (act !== 'read') this.set(act !== 'resume')
    if (act === 'stopTurns' || act === 'endProcesses') {
      if (act === 'endProcesses') this.host.endProviderReads()
      this.host.aPersonStoppedEveryTurn()
      const all = [...this.host.slots().values()]
      const asked = act === 'stopTurns' ? all.filter(({ session }) => inATurn(session)) : all
      const settled = await Promise.allSettled([
        ...this.host
          .leftOnTheirServers()
          .map(async (id) => this.host.stopOnceItsServerIsBack(id, by)),
        ...asked.map(({ id }) =>
          act === 'stopTurns' ? this.host.interrupt(id, by) : this.host.close(id, by),
        ),
      ])
      if (settled.some((one) => one.status === 'rejected')) {
        throw new Error(
          act === 'stopTurns' ? 'Some turns did not stop.' : 'Some conversations did not stop.',
        )
      }
    }
    return this.paused
  }

  private set(paused: boolean): void {
    if (paused === this.paused) return
    this.kept().write(paused)
    this.on = paused
    if (paused) return
    for (const start of this.forResume.splice(0)) start()
    for (const { session } of this.host.slots().values()) {
      if (session !== null) this.host.compactBeforeTheNextInput(session)
    }
    const holding = new Set([...this.host.slots().keys(), ...this.host.heldAtAStop()])
    for (const id of holding) this.host.release(id)
  }
}
