import { errorMessage } from '@brobot2/runtime/wire-values'
import { foldProfileName } from '../../../shared/identity'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import {
  kindOf,
  NO_PROFILE_EXECUTION,
  readAgainstTheDatabase,
  reconcileProfileExecution,
  type NormalWorkerAssignment,
  type ProfileExecution,
  type ProfileExecutionRead,
  type ProfileKind,
  type Reconciled,
  type WorkerBorn,
} from '../../profile-execution-file'
import { isRecordedServiceConversation } from '../../../shared/conversation-address'
import { indexWorkerReadings } from '../../worker-readings'
import type { RuntimeHostDeps } from '../host-dependencies'
import { NOT_THE_ONLY_APP } from './services-and-records'

/** The live RuntimeHost state and operations the roster uses. */
interface ProfileExecutionRosterHost {
  deps(): Pick<RuntimeHostDeps, 'profileExecution' | 'store'>
  moveTheListing(): void
  workerTerminalAgreesWithRouting(birth: string, terminal: string): boolean
}

/**
 * How each profile runs its work, as read and settled at the start: which agents are services,
 * which conversations are their workers, and the conflicts that make a profile's kind unknown. It
 * owns that read, the worker index built from it and the cache of each worker's terminal. Nothing
 * outside writes its state: a changed read goes through {@link replace}.
 */
export class ProfileExecutionRoster {
  private keptRead: ProfileExecutionRead = { readable: true, kept: NO_PROFILE_EXECUTION }
  /** The profiles whose entries could not be settled at the start: their kinds are unknown. */
  private conflictList: readonly string[] = []
  private workerReadings: ReadonlyMap<string, WorkerBindingReading> = new Map()
  private readonly workerTerminals = new Map<string, string | null>()

  constructor(private readonly host: ProfileExecutionRosterHost) {}

  private get deps(): Pick<RuntimeHostDeps, 'profileExecution' | 'store'> {
    return this.host.deps()
  }

  /** How each profile runs its work, as last read and settled ({@link take}). */
  get read(): ProfileExecutionRead {
    return this.keptRead
  }

  get conflicts(): readonly string[] {
    return this.conflictList
  }

  /** Takes a new read as the roster's own and indexes its workers again. */
  replace(read: ProfileExecutionRead): void {
    this.keptRead = read
    this.refreshWorkerReadings()
  }

  refreshWorkerReadings(recheck = false): void {
    this.host.moveTheListing()
    if (recheck) this.workerTerminals.clear()
    const read = this.keptRead
    if (!read.readable) {
      this.workerTerminals.clear()
      this.workerReadings = new Map()
      return
    }
    // Complete terminal proofs are made at lifecycle updates; listings only read this index.
    const keptBirths = new Set<string>()
    this.workerReadings = indexWorkerReadings(read.kept, new Map(), (birth) => {
      keptBirths.add(birth)
      if (!this.workerTerminals.has(birth)) {
        let terminal: string | null
        try {
          terminal = this.deps.store.workerInItsPlace(birth)
        } catch {
          terminal = null
        }
        this.workerTerminals.set(birth, terminal)
      }
      const terminal = this.workerTerminals.get(birth) ?? null
      return terminal !== null && this.host.workerTerminalAgreesWithRouting(birth, terminal)
        ? terminal
        : null
    })
    for (const birth of this.workerTerminals.keys()) {
      if (!keptBirths.has(birth)) this.workerTerminals.delete(birth)
    }
  }
  workerFields(conversation: string): { readonly worker?: WorkerBindingReading } {
    const worker = this.workerReadings.get(conversation)
    return worker === undefined || this.conflictList.includes(worker.identity) ? {} : { worker }
  }

  take(): void {
    this.workerTerminals.clear()
    const kept = this.deps.profileExecution
    if (kept === undefined) return
    let read: ProfileExecutionRead
    try {
      read = kept.read()
    } catch (error) {
      read = { readable: false, why: errorMessage(error) }
    }
    let settled: Reconciled
    try {
      const servicesBorn = this.deps.store.servicesBorn()
      const workersBorn = this.deps.store.workersBorn()
      read = readAgainstTheDatabase(read, servicesBorn, workersBorn)
      if (!read.readable) {
        this.replace(read)
        console.warn(`runtime host could not read how its profiles run their work: ${read.why}`)
        return
      }
      const identities = new Map(this.deps.store.agentIdentities().map((one) => [one.id, one]))
      settled = reconcileProfileExecution(read.kept, {
        identityCreatedAt: (identity) => identities.get(identity)?.createdAt ?? null,
        hasConversation: (conversation) => this.deps.store.recordedOne(conversation) !== null,
        servicesBorn,
        workersBorn,
        assignmentWasAccepted: (worker, assignment) =>
          this.normalAssignmentAccepted(worker.conversation, assignment),
        workerMatches: (fact) => this.workerMatchesItsRow(fact, identities.get(fact.identity)),
        legacyPrimaryMatches: (fact) =>
          fact.number === 1 && this.workerMatchesItsRow(fact, identities.get(fact.identity)),
      })
    } catch (error) {
      this.replace({
        readable: false,
        why: `it could not be settled (${errorMessage(error)})`,
      })
      console.warn(
        `runtime host could not settle how its profiles run their work: ${errorMessage(error)}`,
      )
      return
    }
    if (!kept.owned) {
      this.replace(read)
      this.conflictList = [...new Set([...settled.conflicts, ...settled.moved])]
      this.host.moveTheListing()
      return
    }
    this.replace({ readable: true, kept: settled.kept })
    this.conflictList = settled.conflicts
    this.host.moveTheListing()
    if (!settled.changed) return
    try {
      kept.write(settled.kept)
    } catch (error) {
      console.warn(
        `runtime host could not keep how its profiles run their work: ${errorMessage(error)}`,
      )
    }
  }

  private normalAssignmentAccepted(
    conversation: string,
    assignment: NormalWorkerAssignment,
  ): boolean {
    const piece = this.deps.store.workById(assignment.piece)
    return (
      piece !== null &&
      piece.givenBy === assignment.giver &&
      this.deps.store.workerLineage(conversation).includes(piece.owner)
    )
  }

  private workerMatchesItsRow(fact: WorkerBorn, identity: AgentIdentity | undefined): boolean {
    const row = this.deps.store.recordedOne(fact.conversation)
    const parent = this.deps.store.parentOf(fact.conversation)
    return (
      row !== null &&
      row.profileId !== null &&
      parent !== null &&
      identity !== undefined &&
      identity.createdAt === fact.identityCreatedAt &&
      foldProfileName(row.profileId) === identity.slug &&
      this.deps.store.workerGiverContains(fact.giver, parent)
    )
  }

  /**
   * A profile's kind, by its name: `normal` for one with nothing kept, or with no identity, which
   * nothing kept can belong to; `unknown` where what is kept cannot be read or settled.
   */
  profileKindOf(profile: string): ProfileKind | 'unknown' {
    const folded = foldProfileName(profile)
    const identity = this.deps.store.agentIdentities().find((one) => one.slug === folded)
    if (identity === undefined) return this.keptRead.readable ? 'normal' : 'unknown'
    return kindOf(this.keptRead, this.conflictList, identity.id, identity.createdAt)
  }

  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null {
    const read = this.keptRead
    if (read.readable) {
      for (const [identity, entry] of Object.entries(read.kept.profiles)) {
        if (entry.serviceConversation === conversation || entry.reserved === conversation) {
          return this.conflictList.includes(identity) ? 'unknown' : identity
        }
      }
    }
    const { store } = this.deps
    const born = rootlessReading?.() ?? isRecordedServiceConversation(store, conversation)
    return born ? 'unknown' : null
  }

  keepTheProfileEntry(identity: string, entry: ProfileExecution | null, must: boolean): void {
    const read = this.keptRead
    if (!read.readable) throw new Error(`which agents are services can’t be read: ${read.why}`)
    if (this.deps.profileExecution?.owned !== true) throw new Error(NOT_THE_ONLY_APP)
    const profiles = { ...read.kept.profiles }
    if (entry === null) delete profiles[identity]
    else profiles[identity] = entry
    const kept = { ...read.kept, profiles }
    try {
      this.deps.profileExecution?.write(kept)
    } catch (error) {
      if (must) throw error
      console.warn(
        `runtime host could not keep how its profiles run their work: ${errorMessage(error)}`,
      )
    }
    this.replace({ readable: true, kept })
  }
}
