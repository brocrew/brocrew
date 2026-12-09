import type Database from 'better-sqlite3'

/**
 * Identity ids come from the profile name, so each entry stores the identity's creation time: an
 * entry whose time differs belongs to an earlier identity with that name.
 * reconcileProfileExecution settles what a restart finds between a conversation's reservation and
 * its being made.
 */

export type ProfileKind = 'normal' | 'service'

/** A piece handed to the worker that is not yet shown as accepted. */
export interface NormalWorkerAssignment {
  readonly piece: string
  readonly giver: string
}

/** One stable worker number in a giver's pool; number 1 is its primary. */
export interface NormalWorkerBinding {
  readonly number: number
  readonly conversation: string
  readonly phase: 'reserved' | 'bound'
  readonly assignment?: NormalWorkerAssignment
}

export interface NormalWorkerPool {
  readonly giver: string
  readonly nextNumber: number
  readonly workers: readonly NormalWorkerBinding[]
  /**
   * Set when reconcile dropped worker 1's reservation: no conversation recorded, no registration.
   */
  readonly primaryNeverBorn?: true
  /** Written before deleting the giver's conversation tree. */
  readonly removing?: true
}

export interface ProfileExecution {
  readonly kind: ProfileKind
  /** When the identity this entry belongs to was made, epoch ms: its `agent_identity.created_at`. */
  readonly identityCreatedAt: number
  readonly workerPools?: readonly NormalWorkerPool[]
  /** A service's one conversation, once it is made. */
  readonly serviceConversation?: string
  /** The conversation id reserved for a service before it is made, while that is in progress. */
  readonly reserved?: string
  readonly removing?: string
  /** Set before the identity's row is deleted; kindOf answers unknown until it is settled. */
  readonly retired?: true
}

export interface KeptProfileExecution {
  readonly profiles: Readonly<Record<string, ProfileExecution>>
  /** Written back unchanged so the stored services_off value is kept. */
  readonly servicesOff?: true
}

export type ProfileExecutionRead =
  | {
      readonly readable: true
      readonly kept: KeptProfileExecution
      /** No profile_execution_state row: nothing was written yet. */
      readonly absent?: true
    }
  | { readonly readable: false; readonly why: string }

export const NO_PROFILE_EXECUTION: KeptProfileExecution = { profiles: {} }

export function entryWithout(
  entry: ProfileExecution,
  field: 'reserved' | 'removing',
): ProfileExecution {
  const copy: { -readonly [K in keyof ProfileExecution]: ProfileExecution[K] } = { ...entry }
  delete copy[field]
  return copy
}

export function readProfileExecution(database: Database.Database): ProfileExecutionRead {
  const state = database
    .prepare('SELECT services_off AS off FROM profile_execution_state WHERE id = 1')
    .get() as { off: number } | undefined
  if (state === undefined) return { readable: true, kept: NO_PROFILE_EXECUTION, absent: true }
  const rows = database.prepare('SELECT identity_id AS id, entry FROM profile_execution').all() as {
    id: string
    entry: string
  }[]
  const profiles = Object.fromEntries(
    rows.map(({ id, entry }) => [id, JSON.parse(entry) as ProfileExecution]),
  )
  return { readable: true, kept: state.off === 1 ? { servicesOff: true, profiles } : { profiles } }
}

export function writeProfileExecution(
  database: Database.Database,
  kept: KeptProfileExecution,
): void {
  database.transaction(() => replaceProfileExecution(database, kept))()
}

function replaceProfileExecution(database: Database.Database, kept: KeptProfileExecution): void {
  database.prepare('DELETE FROM profile_execution').run()
  const insert = database.prepare(
    'INSERT INTO profile_execution (identity_id, entry) VALUES (?, ?)',
  )
  for (const [id, entry] of Object.entries(kept.profiles)) insert.run(id, JSON.stringify(entry))
  database
    .prepare(
      `INSERT INTO profile_execution_state (id, services_off) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET services_off = excluded.services_off`,
    )
    .run(kept.servicesOff === true ? 1 : 0)
}

/**
 * A conversation counted as a service's: first row service_registered, or no parent and no root
 * piece.
 */
export interface ServiceBorn {
  readonly conversation: string
  readonly identity: string | null
  readonly identityCreatedAt?: number
  readonly conflicted?: true
}

export interface WorkerBorn {
  readonly identity: string
  readonly identityCreatedAt: number
  readonly giver: string
  readonly number: number
  readonly conversation: string
}

/** The facts {@link reconcileProfileExecution} asks the database. */
export interface WhatTheDatabaseHolds {
  /** The identity's creation time, or `null` when no identity has that id. */
  identityCreatedAt(identity: string): number | null
  hasConversation(conversation: string): boolean
  readonly servicesBorn: readonly ServiceBorn[]
  /** Optional; without it, a removing pool whose giver is gone stays in conflict. */
  readonly workersBorn?: readonly WorkerBorn[]
  /**
   * Whether the worker's conversation row agrees with the fact; counts as matching when not
   * supplied.
   */
  workerMatches?(fact: WorkerBorn): boolean
  /** Asked only for a recorded worker 1 with no registration. */
  legacyPrimaryMatches?(fact: WorkerBorn): boolean
  /** Reconcile keeps the assignment unless this answers true. */
  assignmentWasAccepted?(worker: WorkerBorn, assignment: NormalWorkerAssignment): boolean
}

export interface Reconciled {
  readonly kept: KeptProfileExecution
  /** Whether `kept` differs from what was read; the host writes it back only then. */
  readonly changed: boolean
  /** The identities whose entries {@link kept} changes. */
  readonly moved: readonly string[]
  /** Identities the evidence cannot settle; kindOf answers unknown for them. */
  readonly conflicts: readonly string[]
}

/**
 * An absent read becomes unreadable when the database holds a service conversation or a worker
 * registration.
 */
export function readAgainstTheDatabase(
  read: ProfileExecutionRead,
  servicesBorn: readonly ServiceBorn[],
  workersBorn: readonly WorkerBorn[] = [],
): ProfileExecutionRead {
  if (!read.readable || read.absent !== true) return read
  if (servicesBorn.length > 0)
    return {
      readable: false,
      why: 'it is missing, and the database holds a service’s conversation',
    }
  if (workersBorn.length > 0)
    return { readable: false, why: 'it is missing, and the database holds a worker registration' }
  return read
}

/** A conflict anywhere in the entry returns it unchanged. */
function settleNormalWorkers(
  identity: string,
  entry: ProfileExecution,
  registrations: readonly WorkerBorn[],
  factsByConversation: ReadonlyMap<string, readonly WorkerBorn[]>,
  database: WhatTheDatabaseHolds,
): { entry: ProfileExecution; conflict: boolean } {
  if (entry.workerPools === undefined) return { entry, conflict: registrations.length > 0 }
  const named = new Set<string>()
  const pools: NormalWorkerPool[] = []
  let changed = false
  for (const pool of entry.workerPools) {
    if (pool.removing === true && !database.hasConversation(pool.giver)) {
      // Missing rows alone do not prove the whole giver tree was deleted. A registration
      // outside this profile still blocks removal when it names one of this pool's workers.
      if (
        database.workersBorn === undefined ||
        pool.workers.some((worker) => database.hasConversation(worker.conversation)) ||
        registrations.some((fact) => fact.giver === pool.giver) ||
        pool.workers.some(
          (worker) => (factsByConversation.get(worker.conversation)?.length ?? 0) > 0,
        )
      )
        return { entry, conflict: true }
      changed = true
      continue
    }
    const workers: NormalWorkerBinding[] = []
    let primaryNeverBorn = pool.primaryNeverBorn
    for (const worker of pool.workers) {
      named.add(worker.conversation)
      const facts = factsByConversation.get(worker.conversation) ?? []
      const fact = facts[0]
      const exact =
        facts.length === 1 &&
        fact?.identity === identity &&
        fact.identityCreatedAt === entry.identityCreatedAt &&
        fact.giver === pool.giver &&
        fact.number === worker.number &&
        database.workerMatches?.(fact) !== false
      const recorded = database.hasConversation(worker.conversation)
      const proved =
        exact ||
        (recorded &&
          facts.length === 0 &&
          worker.number === 1 &&
          database.legacyPrimaryMatches?.({
            identity,
            identityCreatedAt: entry.identityCreatedAt,
            giver: pool.giver,
            number: worker.number,
            conversation: worker.conversation,
          }) === true)
      if (worker.phase === 'bound') {
        if (!recorded || !proved) return { entry, conflict: true }
        workers.push(worker)
      } else if (recorded && proved) {
        workers.push({ ...worker, phase: 'bound' })
        changed = true
      } else if (!recorded && facts.length === 0) {
        if (worker.number === 1) primaryNeverBorn = true
        changed = true
      } else {
        return { entry, conflict: true }
      }
    }
    const activePool: { -readonly [K in keyof NormalWorkerPool]: NormalWorkerPool[K] } = { ...pool }
    if (pool.removing === true) {
      delete activePool.removing
      changed = true
    }
    pools.push({
      ...activePool,
      workers,
      ...(primaryNeverBorn === undefined ? {} : { primaryNeverBorn }),
    })
  }
  if (registrations.some((fact) => !named.has(fact.conversation))) return { entry, conflict: true }
  // Assignments are cleared only after every worker in the entry is settled and no registration
  // is left unnamed.
  const settledPools = pools.map((pool) => ({
    ...pool,
    workers: pool.workers.map((worker) => {
      if (
        worker.assignment === undefined ||
        database.assignmentWasAccepted?.(
          {
            identity,
            identityCreatedAt: entry.identityCreatedAt,
            giver: pool.giver,
            number: worker.number,
            conversation: worker.conversation,
          },
          worker.assignment,
        ) !== true
      )
        return worker
      const copy: { -readonly [K in keyof NormalWorkerBinding]: NormalWorkerBinding[K] } = {
        ...worker,
      }
      delete copy.assignment
      changed = true
      return copy
    }),
  }))
  return {
    entry: changed ? { ...entry, workerPools: settledPools } : entry,
    conflict: false,
  }
}

/**
 * Settles the kept entries against the database as the host starts. What the evidence cannot
 * settle is listed in `conflicts`, never repaired by making another conversation.
 */
export function reconcileProfileExecution(
  kept: KeptProfileExecution,
  database: WhatTheDatabaseHolds,
): Reconciled {
  const profiles: Record<string, ProfileExecution> = {}
  const conflicts: string[] = []
  const serviceIdentities = new Set(database.servicesBorn.map(({ identity }) => identity))
  const birthsByConversation = new Map(
    database.servicesBorn.map((birth) => [birth.conversation, birth]),
  )
  const invalidIdentities = new Set(
    database.servicesBorn.filter((birth) => birth.conflicted).map(({ identity }) => identity),
  )
  const contradictsBirth = (conversation: string | undefined, identity: string): boolean => {
    const birth = conversation === undefined ? undefined : birthsByConversation.get(conversation)
    return (
      birth !== undefined &&
      (birth.conflicted === true ||
        (birth.identityCreatedAt !== undefined && birth.identity !== identity))
    )
  }
  const workersByIdentity = new Map<string, WorkerBorn[]>()
  const factsByConversation = new Map<string, WorkerBorn[]>()
  for (const fact of database.workersBorn ?? []) {
    const facts = workersByIdentity.get(fact.identity) ?? []
    facts.push(fact)
    workersByIdentity.set(fact.identity, facts)
    const registrations = factsByConversation.get(fact.conversation) ?? []
    registrations.push(fact)
    factsByConversation.set(fact.conversation, registrations)
  }
  let changed = false
  for (const [identity, read] of Object.entries(kept.profiles)) {
    let entry = read
    if (database.identityCreatedAt(identity) !== entry.identityCreatedAt) {
      changed = true
      continue
    }
    if (
      entry.retired === true ||
      invalidIdentities.has(identity) ||
      (entry.kind === 'service' &&
        [entry.serviceConversation, entry.reserved, entry.removing].some((id) =>
          contradictsBirth(id, identity),
        ))
    ) {
      conflicts.push(identity)
      profiles[identity] = entry
      continue
    }
    if (entry.kind === 'normal') {
      if (serviceIdentities.has(identity)) {
        conflicts.push(identity)
        profiles[identity] = entry
        continue
      }
      const settled = settleNormalWorkers(
        identity,
        entry,
        workersByIdentity.get(identity) ?? [],
        factsByConversation,
        database,
      )
      if (settled.conflict) conflicts.push(identity)
      if (settled.entry !== entry) changed = true
      profiles[identity] = settled.entry
      continue
    }
    const { identityCreatedAt } = entry
    if (entry.removing !== undefined) {
      changed = true
      if (!database.hasConversation(entry.removing)) {
        profiles[identity] = { kind: 'service', identityCreatedAt }
        continue
      }
      entry = entryWithout(entry, 'removing')
    }
    const { serviceConversation: made, reserved } = entry
    if (made !== undefined && !database.hasConversation(made)) {
      conflicts.push(identity)
      profiles[identity] = entry
      continue
    }
    if (reserved === undefined) {
      profiles[identity] = entry
      continue
    }
    const reservedWasMade = database.hasConversation(reserved)
    if (made !== undefined && made !== reserved && reservedWasMade) {
      conflicts.push(identity)
      profiles[identity] = entry
      continue
    }
    changed = true
    const conversation = reservedWasMade ? reserved : made
    profiles[identity] =
      conversation === undefined
        ? { kind: 'service', identityCreatedAt }
        : { kind: 'service', identityCreatedAt, serviceConversation: conversation }
  }
  for (const { conversation, identity } of database.servicesBorn) {
    if (identity === null || conflicts.includes(identity)) continue
    const entry = profiles[identity]
    const named =
      entry?.serviceConversation === conversation ||
      entry?.reserved === conversation ||
      entry?.removing === conversation
    if (!named) conflicts.push(identity)
  }
  for (const identity of workersByIdentity.keys()) {
    if (conflicts.includes(identity)) continue
    if (profiles[identity]?.kind !== 'normal') conflicts.push(identity)
  }
  const moved = [...new Set([...Object.keys(kept.profiles), ...Object.keys(profiles)])].filter(
    (identity) => JSON.stringify(kept.profiles[identity]) !== JSON.stringify(profiles[identity]),
  )
  return {
    kept: kept.servicesOff === true ? { servicesOff: true, profiles } : { profiles },
    changed,
    moved,
    conflicts,
  }
}

/**
 * normal where nothing is kept for the identity, or the kept entry belongs to an earlier
 * identity of the same name. unknown when the read is unreadable, the identity is in conflicts,
 * or its entry is retired.
 */
export function kindOf(
  read: ProfileExecutionRead,
  conflicts: readonly string[],
  identity: string,
  identityCreatedAt: number,
): ProfileKind | 'unknown' {
  if (!read.readable || conflicts.includes(identity)) return 'unknown'
  const entry = read.kept.profiles[identity]
  if (entry === undefined || entry.identityCreatedAt !== identityCreatedAt) return 'normal'
  return entry.retired === true ? 'unknown' : entry.kind
}
