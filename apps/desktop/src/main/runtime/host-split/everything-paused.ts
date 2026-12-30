import { ofEveryAgent, type Caller } from '../conversation-caller'
import type { PauseAct } from '../../../shared/runtime-ipc'
import type { PauseKept, PauseNow } from '../host-dependencies'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'

/** A pause kept nowhere: off at every start. */
export const NOT_KEPT: PauseKept = { read: () => ({ paused: false }), write: () => {} }

/** Whether a turn runs in it, or its words are on their way to its program. */
export const inATurn = (session: HostedSession | null): boolean =>
  session !== null &&
  (['working', 'waiting_permission'].includes(session.handle.status()) ||
    session.inputsNotYetTaken > 0)

/** What the pause reaches in RuntimeHost, each read only when called. */
interface EverythingPausedHost {
  slots(): ReadonlyMap<string, SessionSlot>
  /** Ends the wait of every conversation that would go on by itself after its program or a limit. */
  aPersonStoppedEveryTurn(by: Caller): void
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
  /** Tells the windows anew what each message a running conversation holds waits for. */
  saysWhatItsWordsWaitFor(sessionId: string): void
  /** Tells it the windows that read a conversation with words waiting from its record. */
  saysItWhereARecordIsRead(): void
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
  keepsForResume(
    conversation: string,
    ends: KeptForResume['ends'],
    start: KeptForResume['start'],
  ): boolean {
    if (this.paused) this.forResume.set(conversation, { ends, start })
    return this.paused
  }

  keepsATurnOf(conversation: string): boolean {
    return this.forResume.has(conversation)
  }

  /** The conversations that keep a turn for Resume. */
  keepATurn(): Iterable<string> {
    return this.forResume.keys()
  }

  /** A person stopped it: what this conversation kept for Resume doesn't go on. */
  letsGoOfItsTurn(conversation: string): void {
    const kept = this.forResume.get(conversation)
    this.forResume.delete(conversation)
    kept?.ends()
  }

  /** Does what the person pressed, and answers whether the pause is on. */
  async act(act: PauseAct, person: Caller): Promise<boolean> {
    const by = ofEveryAgent(person)
    if (act !== 'read') this.set(act !== 'resume')
    if (act === 'stopTurns' || act === 'endProcesses') {
      if (act === 'endProcesses') this.host.endProviderReads()
      this.host.aPersonStoppedEveryTurn(by)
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
    for (const id of this.host.slots().keys()) this.host.saysWhatItsWordsWaitFor(id)
    this.host.saysItWhereARecordIsRead()
    if (paused) return
    const kept = [...this.forResume.values()]
    this.forResume.clear()
    for (const { start } of kept) start()
    for (const { session } of this.host.slots().values()) {
      if (session !== null) this.host.compactBeforeTheNextInput(session)
    }
    const holding = new Set([...this.host.slots().keys(), ...this.host.heldAtAStop()])
    for (const id of holding) this.host.release(id)
  }
}
