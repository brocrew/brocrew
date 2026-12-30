import type { AgentToolset, RuntimeEvent } from '@brobot2/runtime'
import type { ResumedSession } from '../../../shared/runtime-ipc'
import type { Caller, RuntimeEventSink } from '../conversation-caller'
import type { LaunchRegistry } from '../launch-registry'
import type { SessionEnding } from '../session-disclosures'
import type { HeldQueue } from './held-queue'
import type { HostedSession } from './hosted-session'
import type { Launching } from './launching'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { RestartCuts } from './restart-cuts'
import type { SessionSlot } from './session-slot'
import type { StallNotices } from './stall-notices'
import type { StartupAfterRestart } from './startup-after-restart'

/** What meeting a server's conversations again asks of the app's own host. */
export interface ServerConversationHost {
  launches(): LaunchRegistry
  closeDrainTimeoutMs(): number
  slot(id: string): SessionSlot | undefined
  slots(): Iterable<SessionSlot>
  quitting(): boolean
  assertMayControl(slot: SessionSlot, by: Caller): void
  reserve(id: string, held: Parameters<Launching['reserve']>[1]): SessionSlot
  finishReservation(slot: SessionSlot): Promise<void>
  register: RegistrationAndLedger['register']
  tools(id: string): AgentToolset
  pump(session: HostedSession): Promise<void>
  deliver(session: HostedSession, event: RuntimeEvent): void
  interruptRequest(session: HostedSession, requestId: string): void
  keepWhatItsServerCut: RestartCuts['keepWhatItsServerCut']
  reconcileWork(holders: ReadonlySet<string>): void
  tellWhoeverGaveTheWork: StallNotices['tellWhoeverGaveTheWork']
  sendTheStopStillOwed(session: HostedSession, stillWorking: boolean): void
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
  flushQueued(session: HostedSession): void
  terminate(id: string): Promise<boolean>
  /** The app's own close: what goes in meanwhile is kept for its next start. */
  close(id: string): Promise<void>
  whatAClosingReopenWaitsFor(session: HostedSession): string | null
  look(
    id: string,
    sink: RuntimeEventSink,
    claim: boolean,
    arrived?: Promise<void>,
  ): Promise<ResumedSession>
  recordedHandover(id: string, sink: RuntimeEventSink): ResumedSession
  /** Tells the windows showing its record, so they look again at what it is now. */
  recordChanged(id: string): void
  putBackWhatWaitedForThisStart: HeldQueue['putBackWhatWaitedForThisStart']
  /** Archived, or being archived or deleted: nothing may start it. */
  keptStopped(sessionId: string): boolean
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  /** Whether words that would start it wait in this conversation. */
  hasRunnableMessagesWaitingIn(id: string): boolean
  /**
   * Starts it for the words it holds or is owed, one conversation at a time as after a restart, if
   * `stillGoes` says so when its turn comes. Not one a person stopped, archived or deleted.
   */
  wakeForItsWords(id: string, stillGoes: () => boolean): Promise<unknown>
  tellAboutWorkItGaveOut: StallNotices['tellAboutWorkItGaveOut']
  endWhatItsServerEnded: StartupAfterRestart['endWhatItsServerEnded']
  wakeForWhatItsServerLeft: StartupAfterRestart['wakeForWhatItsServerLeft']
}
