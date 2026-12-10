import {
  type Provider,
  providerRecord,
  providerDescriptor,
  additionalConnectionId,
} from '@brobot2/shared'
import type {
  ProviderUsageReading,
  ProviderResources,
  UsageWindowSeen,
  ProvidersChangedMessage,
} from '../../../shared/runtime-ipc'
import { usageForDisplay } from '../../usage-readings/usage-display'
import type { KeptReading, KeptUsage } from '../../provider-usage-file'
import {
  accountInUse,
  limitIdentity,
  readingsOfTheAccountInUse,
  type ReadingInUse,
} from '../../usage-readings/limits-in-use'
import { RESOURCE_SAMPLE_MS } from './host-waits'
import { resourcesFromTheListing } from '../process-listing'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { HostedSession } from './hosted-session'
import { type ProviderUsageEvent, MAX_USAGE_WINDOWS, SUPPORTED_PROVIDERS } from '@brobot2/runtime'
import type { KnownAccount } from '../../provider-accounts-file'
import { providerAuthPolicies, legacyAccountRecordFormat } from '../../providers/index'
import { randomBytes } from 'node:crypto'
import type { SessionSlot } from './session-slot'
import type { RuntimeHostDeps } from '../host-dependencies'

type ProviderUsageDeps = Pick<
  RuntimeHostDeps,
  'accountsKept' | 'door' | 'listProcesses' | 'usageKept'
>

/** What ProviderUsage reaches in RuntimeHost, each read only when called. */
interface ProviderUsageHost {
  slots(): ReadonlyMap<string, SessionSlot>
  identityKnown(): WeakMap<HostedSession, string | null>
  now(): number
  providersMoved(message: ProvidersChangedMessage): void
}

export class ProviderUsage {
  private readonly usage = new Map<Provider, Map<string | null, Map<string, KeptReading>>>()
  private knownAccount: KnownAccount | null = null
  private knownAccounts: readonly KnownAccount[] = []
  private readonly usageReadOn = new Map<
    Provider,
    Map<string | null, { readonly tag: string; readonly lifeSince: number }>
  >()
  private readonly usageOrderedBy = new Map<
    Provider,
    Map<string | null, { readonly tag: string; readonly lifeSince: number }>
  >()
  private readonly usageUnconfirmed = new Map<Provider, Set<string | null>>()
  private readonly windowsSeen = new Map<Provider, Map<string, UsageWindowSeen>>()
  private aWindowFirstSeenUnkept = false
  private usageNotKept = false
  private resourcesMeasured: {
    readonly settledAt: number
    readonly answer: Readonly<Record<Provider, ProviderResources>>
  } | null = null
  private resourcesMeasuring: Promise<Readonly<Record<Provider, ProviderResources>>> | null = null

  constructor(
    private readonly readDeps: () => ProviderUsageDeps,
    private readonly host: ProviderUsageHost,
  ) {}

  private get deps(): ProviderUsageDeps {
    return this.readDeps()
  }

  providerUsage(): Readonly<Record<Provider, readonly ProviderUsageReading[]>> {
    const now = this.host.now()
    return providerRecord((provider) =>
      [...(this.usage.get(provider) ?? [])].flatMap(([connectionId, held]) =>
        usageForDisplay(
          provider,
          readingsOfTheAccountInUse(provider, [...held.values()]),
          this.usageUnconfirmed.get(provider)?.has(connectionId) === true,
          now,
        ),
      ),
    )
  }

  private usageAsHeld(): Record<Provider, readonly KeptReading[]> {
    return providerRecord((provider) =>
      [...(this.usage.get(provider)?.values() ?? [])].flatMap((held) => [...held.values()]),
    )
  }

  usageInUse(): Record<Provider, ReadingInUse[]> {
    return providerRecord((provider) =>
      [...(this.usage.get(provider) ?? [])].flatMap(([connectionId, held]) =>
        [...held.values()].map(({ window, usedPercent, resetsAt, at, account }) => ({
          window,
          usedPercent,
          resetsAt,
          at,
          ...(account === undefined ? {} : { account }),
          ...(this.usageUnconfirmed.get(provider)?.has(connectionId) === true
            ? { unconfirmed: true as const }
            : {}),
        })),
      ),
    )
  }

  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>> {
    if (this.resourcesMeasuring !== null) return this.resourcesMeasuring
    const last = this.resourcesMeasured
    const age = last === null ? Number.POSITIVE_INFINITY : this.host.now() - last.settledAt
    if (last !== null && age >= 0 && age < RESOURCE_SAMPLE_MS) return Promise.resolve(last.answer)
    const measuring = this.measureTheResources()
      .then((answer) => {
        this.resourcesMeasured = { settledAt: this.host.now(), answer }
        return answer
      })
      .finally(() => {
        this.resourcesMeasuring = null
      })
    this.resourcesMeasuring = measuring
    return measuring
  }

  /**
   * One measurement for {@link providerResources}; a failed listing keeps the last answer.
   */
  private async measureTheResources(): Promise<Readonly<Record<Provider, ProviderResources>>> {
    const roots: Record<Provider, number[]> = providerRecord(() => [])
    for (const { session } of this.host.slots().values()) {
      const pid = session?.handle.providerPid
      if (session !== null && session !== undefined && pid !== undefined) {
        roots[session.provider].push(pid)
      }
    }
    const unmeasured = (reason: string): Readonly<Record<Provider, ProviderResources>> => {
      const at = this.host.now()
      return providerRecord((provider) => ({
        running: roots[provider].length,
        at,
        rssBytes: null,
        cpuPercent: null,
        reason,
      }))
    }
    const list = this.deps.listProcesses
    if (list === undefined) return unmeasured('This build of BroCrew cannot measure its processes.')
    try {
      const rows = await list()
      return resourcesFromTheListing(rows, roots, this.host.now())
    } catch (error) {
      console.warn(`runtime host could not list this computer's processes: ${errorMessage(error)}`)
      return this.resourcesMeasured?.answer ?? unmeasured('Reading…')
    }
  }

  takeTheUsage(session: HostedSession, event: ProviderUsageEvent): void {
    const { provider } = session
    const connectionId = session.connection.id
    const named = this.accountOf(session)
    const by = {
      signIn: session.handle.signInTag?.() ?? null,
      account: named?.id ?? null,
      lifeSince: session.lifeSince,
    }
    const at = this.host.now()
    let moved = false
    const groups = this.usage.get(provider) ?? new Map<string | null, Map<string, KeptReading>>()
    const inUseBefore = accountInUse(provider, [...(groups.get(connectionId)?.values() ?? [])])
    const tags =
      this.usageReadOn.get(provider) ??
      new Map<string | null, { readonly tag: string; readonly lifeSince: number }>()
    const heldOn = tags.get(connectionId)
    const onTheSignIn = providerDescriptor(provider).signIn.changeReaches === 'lives-on-the-sign-in'
    const ordered =
      this.usageOrderedBy.get(provider) ??
      new Map<string | null, { readonly tag: string; readonly lifeSince: number }>()
    const orderedBy = onTheSignIn ? ordered.get(connectionId) : undefined
    const heldAccount = this.oneAccountHeld(provider, connectionId)
    const onAnotherSignIn =
      by.account !== null && heldAccount !== undefined
        ? by.account !== heldAccount
        : by.signIn === null || heldOn?.tag !== by.signIn
    if (this.usageUnconfirmed.get(provider)?.delete(connectionId)) {
      // The first reading of this run settles what a run before it kept: read on the same
      // sign-in, those readings count again; on another, or on one nobody can name, they go.
      if (onAnotherSignIn) groups.delete(connectionId)
      moved = true
    } else if (onTheSignIn) {
      if (
        by.signIn !== null &&
        orderedBy !== undefined &&
        by.signIn !== orderedBy.tag &&
        by.lifeSince < orderedBy.lifeSince
      ) {
        return
      }
    } else if (onAnotherSignIn && by.signIn !== null && heldOn !== undefined) {
      if (by.lifeSince < heldOn.lifeSince) return
      if (groups.delete(connectionId)) moved = true
    }
    if (onTheSignIn && by.signIn !== null) {
      ordered.set(connectionId, {
        tag: by.signIn,
        lifeSince:
          orderedBy?.tag === by.signIn ? Math.max(orderedBy.lifeSince, by.lifeSince) : by.lifeSince,
      })
      this.usageOrderedBy.set(provider, ordered)
    }
    // Only a reading that is taken says which account this computer is on now.
    if (named?.learned !== undefined) this.keepTheAccount(named.learned)
    const tagMoved = (by.signIn ?? undefined) !== heldOn?.tag
    if (by.signIn === null) tags.delete(connectionId)
    else {
      tags.set(connectionId, {
        tag: by.signIn,
        lifeSince:
          heldOn?.tag === by.signIn ? Math.max(heldOn.lifeSince, by.lifeSince) : by.lifeSince,
      })
    }
    if (tags.size === 0) this.usageReadOn.delete(provider)
    else this.usageReadOn.set(provider, tags)
    // A reading whose account is not said yet, on the same sign-in as what is held, is that
    // account's; one on a sign-in nobody can name is no account's.
    const sameSignIn = onAnotherSignIn ? undefined : heldAccount
    const held = groups.get(connectionId) ?? new Map<string, KeptReading>()
    for (const reading of event.readings) {
      const found = held.get(reading.window)
      if (found === undefined && held.size >= MAX_USAGE_WINDOWS) continue
      const before =
        found?.connectionId === session.connection.id &&
        (found?.account === undefined || by.account === null || found.account === by.account)
          ? found
          : undefined
      const usedPercent = reading.usedPercent ?? before?.usedPercent ?? null
      const resetsAt =
        reading.resetsAt ??
        (before?.resetsAt !== undefined && before.resetsAt !== null && before.resetsAt <= at
          ? null
          : (before?.resetsAt ?? null))
      const account =
        by.account ?? (by.signIn === null ? undefined : (before?.account ?? sameSignIn))
      if (
        found?.usedPercent !== usedPercent ||
        found.resetsAt !== resetsAt ||
        found.account !== account ||
        found.connectionId !== session.connection.id
      ) {
        moved = true
      }
      held.set(reading.window, {
        window: reading.window,
        usedPercent,
        resetsAt,
        at,
        ...(account === undefined ? {} : { account }),
        connectionId: session.connection.id,
      })
    }
    groups.set(connectionId, held)
    this.usage.set(provider, groups)
    // A reading that changes the account in use changes what is shown, though no number moved.
    if (accountInUse(provider, [...held.values()]) !== inUseBefore) moved = true
    if (moved || tagMoved || this.usageNotKept) this.keepTheUsage()
    if (moved) this.host.providersMoved({ what: 'usage', provider })
  }

  noteTheWindowsSeen(provider: Provider, event: ProviderUsageEvent): void {
    const at = this.host.now()
    const seen = this.windowsSeen.get(provider) ?? new Map<string, UsageWindowSeen>()
    let firstSeen = false
    for (const { window } of event.readings) {
      const was = seen.get(window)
      if (was !== undefined) {
        seen.set(window, { window, first: Math.min(was.first, at), last: Math.max(was.last, at) })
        continue
      }
      if (seen.size >= MAX_USAGE_WINDOWS) {
        const oldest = [...seen.values()].reduce((one, other) =>
          other.last < one.last ? other : one,
        )
        seen.delete(oldest.window)
      }
      seen.set(window, { window, first: at, last: at })
      firstSeen = true
    }
    this.windowsSeen.set(provider, seen)
    if (firstSeen) this.aWindowFirstSeenUnkept = true
  }

  keepAWindowFirstSeen(): void {
    if (this.aWindowFirstSeenUnkept) this.keepTheUsage()
  }

  private accountOf(session: HostedSession): { id: string; learned?: KnownAccount } | null {
    const fact = providerAuthPolicies[session.provider].identity.limit(session.handle)
    if (fact === null) return null
    if (fact.kind === 'tag') return { id: fact.tag }
    const frozen = this.host.identityKnown().get(session)
    const prefix = limitIdentity(session.provider, 'account', '')
    if (frozen?.startsWith(prefix)) return { id: frozen.slice(prefix.length) }
    const said = fact.account
    const known = this.recordedAccountFor(said)
    if (known === null) return null
    if (known !== undefined) return { id: known.id, learned: known }
    const learned: KnownAccount = {
      id: randomBytes(16).toString('hex'),
      email: said.email,
      ...(said.organization === undefined ? {} : { organization: said.organization }),
    }
    return { id: learned.id, learned }
  }

  /** The one account a connection's readings share, or `undefined`: none, or several. */
  private oneAccountHeld(provider: Provider, connectionId: string | null): string | undefined {
    const accounts = new Set(
      [...(this.usage.get(provider)?.get(connectionId)?.values() ?? [])].map((r) => r.account),
    )
    const [only] = accounts
    return accounts.size === 1 ? only : undefined
  }

  /** The account a run before this one kept ({@link RuntimeHostDeps.accountsKept}). */
  takeTheKnownAccount(): void {
    const kept = this.deps.accountsKept
    if (kept === undefined) return
    try {
      const record = kept.read()
      this.knownAccount = legacyAccountRecordFormat.accountIn(record)
      this.knownAccounts = legacyAccountRecordFormat.accountsIn(record)
    } catch (error) {
      console.warn(
        `runtime host could not read the account usage was read on: ${errorMessage(error)}`,
      )
    }
  }

  private keepTheAccount(account: KnownAccount): boolean {
    try {
      const record = legacyAccountRecordFormat.forAccount(account, this.knownAccounts)
      // In-memory hosts can attribute usage; they cannot claim a durable cut identity.
      if (this.deps.accountsKept === undefined) return false
      this.deps.accountsKept.write(record)
      this.knownAccount = account
      this.knownAccounts = legacyAccountRecordFormat.accountsIn(record)
      return true
    } catch (error) {
      console.warn(`runtime host could not keep the account record: ${errorMessage(error)}`)
      return false
    }
  }

  usageWindowsSeen(): Readonly<Record<Provider, readonly UsageWindowSeen[]>> {
    return providerRecord((provider) => [...(this.windowsSeen.get(provider)?.values() ?? [])])
  }

  takeTheKeptUsage(): void {
    const kept = this.deps.usageKept
    if (kept === undefined) return
    let read: KeptUsage
    try {
      read = kept.read()
    } catch (error) {
      console.warn(`runtime host could not read the kept usage readings: ${errorMessage(error)}`)
      return
    }
    for (const provider of SUPPORTED_PROVIDERS) {
      const groups = new Map<string | null, Map<string, KeptReading>>()
      for (const reading of read.readings[provider] ?? []) {
        const connectionId = reading.connectionId ?? null
        const held = groups.get(connectionId) ?? new Map<string, KeptReading>()
        if (held.size >= MAX_USAGE_WINDOWS) continue
        held.set(reading.window, reading)
        groups.set(connectionId, held)
      }
      if (groups.size > 0) {
        this.usage.set(provider, groups)
        // Read on a sign-in this run has not seen yet: it may have changed since.
        this.usageUnconfirmed.set(provider, new Set(groups.keys()))
      }
      const tags = new Map<string | null, { readonly tag: string; readonly lifeSince: number }>()
      const legacy = read.readOn?.[provider]
      if (groups.has(null) && legacy !== undefined) tags.set(null, { tag: legacy, lifeSince: 0 })
      for (const on of read.readOnConnections ?? []) {
        if (on.provider === provider && groups.has(on.connectionId))
          tags.set(on.connectionId, { tag: on.tag, lifeSince: 0 })
      }
      if (tags.size > 0) this.usageReadOn.set(provider, tags)
      const seen = new Map<string, UsageWindowSeen>()
      for (const window of read.seen[provider] ?? []) {
        if (seen.size >= MAX_USAGE_WINDOWS) break
        seen.set(window.window, window)
      }
      if (seen.size > 0) this.windowsSeen.set(provider, seen)
    }
  }

  keepTheUsage(): void {
    this.aWindowFirstSeenUnkept = false
    const kept = this.deps.usageKept
    if (kept === undefined) return
    const legacy: Partial<Record<Provider, string>> = {}
    const scoped: { provider: Provider; connectionId: string; tag: string }[] = []
    for (const [provider, tags] of this.usageReadOn) {
      for (const [connectionId, on] of tags) {
        if (connectionId === null) legacy[provider] = on.tag
        else scoped.push({ provider, connectionId, tag: on.tag })
      }
    }
    try {
      kept.write({
        readings: this.usageAsHeld(),
        seen: this.usageWindowsSeen(),
        ...(Object.keys(legacy).length === 0 ? {} : { readOn: legacy }),
        ...(scoped.length === 0 ? {} : { readOnConnections: scoped }),
      })
      this.usageNotKept = false
    } catch (error) {
      this.usageNotKept = true
      console.warn(`runtime host could not keep the usage readings: ${errorMessage(error)}`)
    }
  }

  doubtTheUsage(provider: Provider): void {
    const forgotten = new Set<string | null>()
    const unconfirmed = this.usageUnconfirmed.get(provider) ?? new Set<string | null>()
    let moved = false
    for (const connectionId of this.usage.get(provider)?.keys() ?? []) {
      if (!this.theProgramLoginReaches(provider, connectionId)) continue
      const held = this.oneAccountHeld(provider, connectionId)
      if (held === undefined || held !== this.knownAccount?.id) forgotten.add(connectionId)
      else if (!unconfirmed.has(connectionId)) {
        unconfirmed.add(connectionId)
        moved = true
      }
    }
    if (unconfirmed.size > 0) this.usageUnconfirmed.set(provider, unconfirmed)
    if (forgotten.size > 0) this.forgetTheUsage(provider, forgotten)
    else if (moved) this.host.providersMoved({ what: 'usage', provider })
  }

  forgetTheUsage(provider: Provider, connections?: ReadonlySet<string | null>): void {
    let moved = false
    if (connections === undefined) {
      this.usageUnconfirmed.delete(provider)
      this.usageReadOn.delete(provider)
      this.usageOrderedBy.delete(provider)
      moved = this.usage.delete(provider)
    } else {
      for (const connectionId of connections) {
        this.usageUnconfirmed.get(provider)?.delete(connectionId)
        this.usageReadOn.get(provider)?.delete(connectionId)
        this.usageOrderedBy.get(provider)?.delete(connectionId)
        if (this.usage.get(provider)?.delete(connectionId)) moved = true
      }
    }
    if (!moved) return
    this.keepTheUsage()
    this.host.providersMoved({ what: 'usage', provider })
  }

  forgetTheUsageOfALogin(provider: Provider, changedKey?: string): void {
    const reaches = (id: string | null): boolean => {
      if (changedKey === undefined) return this.theProgramLoginReaches(provider, id)
      if (id === null) return additionalConnectionId(provider, changedKey) === undefined
      return id === changedKey
    }
    this.forgetTheUsage(
      provider,
      new Set([...(this.usage.get(provider)?.keys() ?? [])].filter(reaches)),
    )
  }

  /** A reading that names no connection, or one no longer saved, is taken to be reached too. */
  private theProgramLoginReaches(provider: Provider, connectionId: string | null): boolean {
    return (
      connectionId === null ||
      this.deps.door.reachedByTheProgramLogin(provider).has(connectionId) ||
      !this.deps.door.recorded().some((one) => one.id === connectionId)
    )
  }

  /** An exact recorded account, absent, or ambiguous; never infer it from the latest launch. */
  private recordedAccountFor(said: {
    email: string
    organization?: string
  }): KnownAccount | null | undefined {
    const matches = this.knownAccounts.filter(
      (one) => one.email === said.email && one.organization === said.organization,
    )
    if (new Set(matches.map((one) => one.id)).size > 1) return null
    const known = matches[0]
    if (
      known !== undefined &&
      this.knownAccounts.some(
        (one) =>
          one.id === known.id &&
          (one.email !== known.email || one.organization !== known.organization),
      )
    )
      return null
    return known
  }

  /** Reuse the existing account record before any launch identity or usage is frozen. */
  accountRecordFor(said: { email: string; organization?: string }): KnownAccount | null {
    const known = this.recordedAccountFor(said)
    if (known === null) return null
    if (known !== undefined) {
      this.keepTheAccount(known)
      return known
    }
    const learned: KnownAccount = {
      id: randomBytes(16).toString('hex'),
      email: said.email,
      ...(said.organization === undefined ? {} : { organization: said.organization }),
    }
    return this.keepTheAccount(learned) ? learned : null
  }
}
