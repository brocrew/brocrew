import { workspaceServiceRead, type WorkspaceServiceRead } from './service-read'
import type { SessionStore } from '../../../db/session-store'
import { foldProfileName } from '../../../db/identity'
import {
  NO_PROFILE_EXECUTION,
  kindOf,
  entryWithout,
  readAgainstTheDatabase,
  reconcileProfileExecution,
  type ProfileExecution,
  type KeptProfileExecution,
  type ProfileExecutionRead,
  type WorkerBorn,
  type NormalWorkerAssignment,
} from '../../../profile-execution-file'
import {
  assignNormalWorker,
  bindNormalWorker,
  releaseNormalAssignment,
  reserveNormalWorker,
} from '../../../normal-worker-pools'
import { errorMessage } from '../../../runtime/session-disclosures'
import type { ProfileBookSnapshot, ProfileExecutionKept } from '../../workspace'

export type ProfileOwnerStore = Pick<SessionStore,
  'servicesBorn' | 'workersBorn' | 'agentIdentities' | 'recordedOne' |
  'parentOf' | 'workerGiverContains' | 'workById' | 'workerLineage' | 'rootOf' | 'piecesOwnedBy'>

const NOT_THE_ONLY_APP = 'Not changed: the app may be open twice.'
const NO_WORK_RECORDED = 'No work was given because the worker could not be recorded.'

/** Owns the existing profile book, including its dirty ordinary changes and reconciliation facts. */
export function createProfileExecutionOwner(
  read: () => ProfileExecutionRead,
  write: (kept: KeptProfileExecution) => void,
  store: ProfileOwnerStore,
): { readonly profile: ProfileExecutionKept; readonly serviceRead: WorkspaceServiceRead } {
  let state: ProfileExecutionRead = { readable: true, kept: NO_PROFILE_EXECUTION }
  let conflicts: readonly string[] = []
  let owned = false
  const current = (): ProfileExecutionRead => state
  const readable = (): Extract<ProfileExecutionRead, { readable: true }> => {
    const found = current()
    if (!found.readable) throw new Error(`which agents are services can’t be read: ${found.why}`)
    return found
  }
  const writable = (): KeptProfileExecution => {
    const found = readable()
    if (!owned) throw new Error(NOT_THE_ONLY_APP)
    return found.kept
  }
  const snapshot = (): ProfileBookSnapshot => ({ read: current(), conflicts })
  const keep = (kept: KeptProfileExecution, must: boolean): void => {
    try {
      write(kept)
    } catch (error) {
      if (must) throw error
      console.warn(`runtime host could not keep how its profiles run their work: ${errorMessage(error)}`)
    }
    state = { readable: true, kept }
  }
  const keepEntry = (identity: string, entry: ProfileExecution | null, must: boolean): void => {
    const kept = writable()
    const profiles = { ...kept.profiles }
    if (entry === null) delete profiles[identity]
    else profiles[identity] = entry
    keep({ ...kept, profiles }, must)
  }
  const assignmentAccepted = (conversation: string, assignment: NormalWorkerAssignment): boolean => {
    const piece = store.workById(assignment.piece)
    return piece !== null && piece.givenBy === assignment.giver &&
      store.workerLineage(conversation).includes(piece.owner)
  }
  const matches = (fact: WorkerBorn, identities: ReadonlyMap<string, ReturnType<ProfileOwnerStore['agentIdentities']>[number]>): boolean => {
    const identity = identities.get(fact.identity)
    const row = store.recordedOne(fact.conversation)
    const parent = store.parentOf(fact.conversation)
    return row !== null && row.profileId !== null && parent !== null && identity !== undefined &&
      identity.createdAt === fact.identityCreatedAt &&
      foldProfileName(row.profileId) === identity.slug &&
      store.workerGiverContains(fact.giver, parent)
  }
  const serviceRead = workspaceServiceRead(snapshot, store)
  const profile: ProfileExecutionKept = {
    async read() { return read() },
    async write(kept) {
      write(kept)
      state = { readable: true, kept }
    },
    async snapshot() { return snapshot() },
    async hydrate(isOwned) {
      owned = isOwned
      let found: ProfileExecutionRead
      try { found = read() }
      catch (error) { found = { readable: false, why: errorMessage(error) } }
      let settled: ReturnType<typeof reconcileProfileExecution>
      try {
        const servicesBorn = store.servicesBorn()
        const workersBorn = store.workersBorn()
        found = readAgainstTheDatabase(found, servicesBorn, workersBorn)
        if (!found.readable) {
          state = found
          return { ...snapshot(), changed: false, warning: { kind: 'read', message: found.why } }
        }
        const identities = new Map(store.agentIdentities().map((one) => [one.id, one]))
        settled = reconcileProfileExecution(found.kept, {
          identityCreatedAt: (identity) => identities.get(identity)?.createdAt ?? null,
          hasConversation: (conversation) => store.recordedOne(conversation) !== null,
          servicesBorn,
          workersBorn,
          assignmentWasAccepted: (worker, assignment) => assignmentAccepted(worker.conversation, assignment),
          workerMatches: (fact) => matches(fact, identities),
          legacyPrimaryMatches: (fact) => fact.number === 1 && matches(fact, identities),
        })
      } catch (error) {
        state = { readable: false, why: `it could not be settled (${errorMessage(error)})` }
        return { ...snapshot(), changed: false, warning: { kind: 'settle', message: errorMessage(error) } }
      }
      if (!owned) {
        state = found
        conflicts = [...new Set([...settled.conflicts, ...settled.moved])]
        return { ...snapshot(), changed: false }
      }
      state = { readable: true, kept: settled.kept }
      conflicts = settled.conflicts
      return { ...snapshot(), changed: settled.changed }
    },
    async flushReconciled() { write(writable()) },
    async kindOf(profile) {
      const folded = foldProfileName(profile)
      const identity = store.agentIdentities().find((one) => one.slug === folded)
      const found = current()
      if (identity === undefined) return found.readable ? 'normal' : 'unknown'
      return kindOf(found, conflicts, identity.id, identity.createdAt)
    },
    async serviceAgent(profile) {
      const folded = foldProfileName(profile)
      const identity = store.agentIdentities().find((one) => one.slug === folded)
      if (identity === undefined) return { is: 'normal' }
      const born = (): boolean => store.servicesBorn().some((one) => one.identity === identity.id)
      const found = current()
      if (!found.readable) return { is: born() ? 'unknown' : 'normal', why: found.why }
      const kind = kindOf(found, conflicts, identity.id, identity.createdAt)
      if (kind === 'unknown') return { is: born() ? 'unknown' : 'normal' }
      if (kind === 'normal') return { is: 'normal' }
      const entry = found.kept.profiles[identity.id]
      if (entry?.reserved !== undefined) return { is: 'unknown' }
      return { is: 'service', identity: identity.id, conversation: entry?.serviceConversation ?? null }
    },
    async serviceOf(conversation, rootless) { return serviceRead.serviceOf(conversation, rootless) },
    async servicesAreOn() { return serviceRead.servicesAreOn() },
    async queueOf(conversation) { return serviceRead.queueOf(conversation) },
    async pieceItIsOn(conversation) { return serviceRead.pieceItIsOn(conversation) },
    async servicePieceToContinue(conversation, piecesItNamed) {
      return serviceRead.pieceToContinue(conversation, piecesItNamed)
    },
    async createService(identity, identityCreatedAt) {
      keepEntry(identity, { kind: 'service', identityCreatedAt }, true)
    },
    async reserveService(identity, conversation, profile) {
      const entry = writable().profiles[identity]
      if (entry === undefined || entry.kind !== 'service' || entry.retired === true ||
          entry.reserved !== undefined || entry.serviceConversation !== undefined || conflicts.includes(identity))
        throw new Error(`${profile} is not a service without a conversation`)
      keepEntry(identity, { ...entry, reserved: conversation }, true)
    },
    async finishServiceReservation(identity, conversation, completed) {
      const entry = writable().profiles[identity]
      if (entry?.reserved !== conversation) return
      const next = entryWithout(entry, 'reserved')
      keepEntry(identity, completed ? { ...next, serviceConversation: conversation } : next, false)
    },
    async serviceConversationIs(identity, conversation, phase) {
      const found = current()
      const entry = found.readable ? found.kept.profiles[identity] : undefined
      if (entry?.serviceConversation !== conversation) {
        if (phase === 'going') throw new Error('this is not the conversation kept as the service’s')
        return
      }
      if (phase === 'going' && (conflicts.includes(identity) || entry.reserved !== undefined))
        throw new Error('what is kept about this service is unsettled')
      if (phase === 'going') keepEntry(identity, { ...entry, removing: conversation }, true)
      else if (phase === 'gone')
        keepEntry(identity, { kind: 'service', identityCreatedAt: entry.identityCreatedAt }, false)
      else keepEntry(identity, entryWithout(entry, 'removing'), false)
    },
    async markNormalPoolsRemoving(pools) {
      if (pools.length === 0) return
      const found = current()
      if (!found.readable || !owned) throw new Error('worker ownership cannot be written')
      const profiles = { ...found.kept.profiles }
      for (const { identity, giver } of pools) {
        const entry = profiles[identity]
        if (entry === undefined) throw new Error('worker ownership changed')
        const pool = entry.workerPools?.find((one) => one.giver === giver)
        if (pool === undefined || pool.removing === true) throw new Error('worker ownership changed')
        profiles[identity] = { ...entry, workerPools: entry.workerPools!.map((one) =>
          one.giver === giver ? { ...one, removing: true } : one) }
      }
      keep({ ...found.kept, profiles }, true)
    },
    async retire(identity) {
      const found = current()
      if (!found.readable) {
        console.warn(`runtime host did not remove ${identity}, since the services list can’t be read (${found.why})`)
        throw new Error('Not removed: services list unreadable.')
      }
      const entry = found.kept.profiles[identity]
      if (entry === undefined) return null
      if (!owned) throw new Error('Not removed: the app may be open twice.')
      try { keepEntry(identity, { ...entry, retired: true }, true) }
      catch (error) {
        console.warn(`runtime host did not remove ${identity}: ${errorMessage(error)}`)
        throw new Error('Not removed: services list not saved.', { cause: error })
      }
      return entry
    },
    async settleRetired(identity, was, stays) {
      const entry = writable().profiles[identity]
      if (entry?.identityCreatedAt !== was.identityCreatedAt || entry.retired !== true) return
      keepEntry(identity, stays ? was : null, false)
    },
    async prepareNormalWorker(input) {
      const kept = writable()
      let entry = kept.profiles[input.identity] ?? { kind: 'normal' as const, identityCreatedAt: input.identityCreatedAt }
      if (entry.identityCreatedAt !== input.identityCreatedAt || conflicts.includes(input.identity) ||
          entry.workerPools?.find((one) => one.giver === input.giver)?.removing === true)
        throw new Error(NO_WORK_RECORDED)
      if (input.poolToAdd !== undefined &&
          !(entry.workerPools ?? []).some((one) => one.giver === input.poolToAdd!.giver))
        entry = { ...entry, workerPools: [...(entry.workerPools ?? []), input.poolToAdd] }
      if (input.newborn) {
        const reserved = reserveNormalWorker(entry, input.giver, input.number, input.conversation)
        if (reserved === null) throw new Error(NO_WORK_RECORDED)
        entry = reserved
      }
      const assigned = assignNormalWorker(entry, input.giver, input.conversation, input.assignment)
      if (assigned === null) throw new Error(NO_WORK_RECORDED)
      keepEntry(input.identity, assigned, true)
    },
    async bindNormalWorker(identity, giver, number, conversation) {
      const entry = writable().profiles[identity]
      const bound = entry === undefined ? null : bindNormalWorker(entry, giver, number, conversation)
      if (bound === null) throw new Error(NO_WORK_RECORDED)
      keepEntry(identity, bound, true)
    },
    async releaseNormalAssignment(identity, identityCreatedAt, giver, conversation, piece) {
      const entry = writable().profiles[identity]
      if (entry === undefined || entry.identityCreatedAt !== identityCreatedAt) return
      keepEntry(identity, releaseNormalAssignment(entry, giver, conversation, piece), true)
    },
    async setServicesOn(on) {
      const { profiles } = writable()
      keep(on ? { profiles } : { servicesOff: true, profiles }, true)
    },
  }
  return { profile, serviceRead }
}
