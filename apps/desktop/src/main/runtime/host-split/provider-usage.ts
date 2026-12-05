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

/** Each provider's usage readings by window, the account each was read on, the windows seen, and the agents' resource sample. */
export class ProviderUsage {
  /**
   * ⚑ Each connection's newest usage reading, by window ({@link providerUsage}), with the account it
   * was read on when that is known ({@link accountOf}). `null` is the group a run before connections
   * kept.
   */
  private readonly usage = new Map<Provider, Map<string | null, Map<string, KeptReading>>>()
  /** The Claude account this computer was last seen on, and the id its readings carry. */
  private knownAccount: KnownAccount | null = null
  private knownAccounts: readonly KnownAccount[] = []
  /**
   * The sign-in each connection's latest reading was read on, as the conversation that reported it
   * tagged it ({@link SessionHandle.signInTag}), and when the latest life that reported on that
   * sign-in began (0 for readings a run before this one kept); none when that reading came untagged.
   */
  private readonly usageReadOn = new Map<
    Provider,
    Map<string | null, { readonly tag: string; readonly lifeSince: number }>
  >()
  /**
   * For a sign-in every profile shares, the tag of the latest life whose reading was taken and
   * when it began, in this run only: an untagged reading leaves it, so a late reading from an older
   * life on another account is still refused. Separate from {@link usageReadOn} on purpose: that one
   * is kept in the file as what the held readings were read on, and an untagged reading clears it.
   */
  private readonly usageOrderedBy = new Map<
    Provider,
    Map<string | null, { readonly tag: string; readonly lifeSince: number }>
  >()
  /**
   * The connection groups whose held readings were kept by a run before this one, and that no
   * conversation of this run has reported usage for yet: they may be another sign-in's, so they are
   * shown and raise no warning ({@link takeTheUsage} settles them).
   */
  private readonly usageUnconfirmed = new Map<Provider, Set<string | null>>()
  /** ⚑ F096 — each window a provider has reported, first and last ({@link usageWindowsSeen}). */
  private readonly windowsSeen = new Map<Provider, Map<string, UsageWindowSeen>>()
  /** ⚑ F096 — a window was seen for the first time since the readings were last kept. */
  private aWindowFirstSeenUnkept = false
  /** ⚑ The last write of the readings failed, so what is kept is behind what is held ({@link keepTheUsage}). */
  private usageNotKept = false
  /** ⚑ The last measurement of the agents' processes, and when it settled ({@link providerResources}). */
  private resourcesMeasured: {
    readonly settledAt: number
    readonly answer: Readonly<Record<Provider, ProviderResources>>
  } | null = null
  /** ⚑ The measurement under way, which every ask joins ({@link providerResources}). */
  private resourcesMeasuring: Promise<Readonly<Record<Provider, ProviderResources>>> | null = null

  constructor(
    private readonly readDeps: () => ProviderUsageDeps,
    private readonly host: ProviderUsageHost,
  ) {}

  private get deps(): ProviderUsageDeps {
    return this.readDeps()
  }

  /**
   * ⚑ **Each provider's newest usage reading, per metered window** — empty: none has arrived since
   * its login last changed. ⚑ Held in memory from the `provider_usage` readings a conversation's
   * provider sends ({@link takeTheUsage}) and, F096, kept across a restart
   * ({@link RuntimeHostDeps.usageKept}); nothing is read to answer. Forgotten when what the provider
   * runs on changes ({@link providerLoginChanged}, {@link aSignInChanged}). ⚠️ A reading whose
   * `resetsAt` has passed was taken before that reset. ⚑ Readings a run before this one kept are
   * marked `unconfirmed` until a conversation of this run reports on the same sign-in, and raise
   * no warning meanwhile ({@link usageInUse}). ⚑ Only the account in use's readings are told, the
   * same ones the limit notices read ({@link readingsOfTheAccountInUse}).
   */
  providerUsage(): Readonly<Record<Provider, readonly ProviderUsageReading[]>> {
    const now = this.host.now()
    // ⛔ Without the account a reading was read on: it is told to no window and no agent.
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

  /** Each provider's readings as they are held and kept, each with the account it was read on. */
  private usageAsHeld(): Record<Provider, readonly KeptReading[]> {
    return providerRecord((provider) =>
      [...(this.usage.get(provider)?.values() ?? [])].flatMap((held) => [...held.values()]),
    )
  }

  /**
   * Each provider's readings as the limits a person reads use them: with the account each was read
   * on, and those not yet shown to be this sign-in's marked, so they name the account and warn of
   * nothing ({@link limitsOfTheAccountInUse}).
   */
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

  /**
   * ⚑ **What the agent processes this app started use, per provider** — measured when asked, from
   * ONE listing of this Mac's processes ({@link RuntimeHostDeps.listProcesses}), one at a time, and
   * no sooner than {@link RESOURCE_SAMPLE_MS} after the last one settled: an ask joins the one under
   * way, or is answered with the last. ⛔ **Nothing is measured while nobody asks** — no timer, no
   * watch. ⚑ A listing under way is joined, never doubled; on Windows it lasts as long as PowerShell does.
   *
   * ⚑ **By pid, never by name**: the roots are each running conversation's
   * {@link SessionHandle.providerPid} — the child its adapter spawned and holds — and a process counts
   * only as one of them or one they started (`process-listing.ts`).
   */
  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>> {
    if (this.resourcesMeasuring !== null) return this.resourcesMeasuring
    const last = this.resourcesMeasured
    // ⚠️ A clock set back reads as a new sample, not as a measurement from the future kept forever.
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

  /**
   * ⚑ **A usage reading a conversation's provider sent, kept** — the newest per window, a field the
   * provider left out keeping what it last said (a sparse update is not a reset), `at` when this app
   * received it. ⚑ Windows are told only when a number moved. ⛔ At most {@link MAX_USAGE_WINDOWS}
   * windows a provider.
   *
   * A reading belongs to its confirmed account when known. Codex's native account tag survives
   * token renewals. An unknown account cannot confirm readings kept by an earlier run.
   */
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
    // ⚑ The account decides when it is known for this reading and for what is held; otherwise the
    // sign-in does.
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
      // Two accounts on the shared sign-in in one run: a life that began earlier than the latest
      // whose reading was taken, on another account, runs on the account before, and its reading
      // is not taken. Each reading keeps its own account, so a later one replaces nothing else.
      if (
        by.signIn !== null &&
        orderedBy !== undefined &&
        by.signIn !== orderedBy.tag &&
        by.lifeSince < orderedBy.lifeSince
      ) {
        return
      }
    } else if (onAnotherSignIn && by.signIn !== null && heldOn !== undefined) {
      // Two sign-ins in one run, for a provider whose sign-in is the Mac's. A life that began
      // earlier than the one whose readings are held runs on the sign-in before: its reading is
      // not taken. A later one runs on the sign-in the Mac has now: what is held was read on the
      // one before, and goes.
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
      // A figure the provider left out is kept from the reading before only when that one was read
      // on the same account, or on one nobody named.
      const before =
        found?.connectionId === session.connection.id &&
        (found?.account === undefined || by.account === null || found.account === by.account)
          ? found
          : undefined
      const usedPercent = reading.usedPercent ?? before?.usedPercent ?? null
      // 🔴 **833 · a reset that has passed is not carried onto a reading taken after it**: that
      // reading would read as taken before its own window's reset ({@link providerUsage}), and lose
      // its warning.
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
    // ⚑ **F096 — kept when a number or the account in use moved**: a frame that says the same again
    // on the same account in use writes nothing, so the file is written as often as those change,
    // not as often as the provider speaks.
    // The sign-in moving is kept too, so the file never names an older one.
    // ⚑ And kept again when the last write failed, whatever this reading says: what is kept decides.
    if (moved || tagMoved || this.usageNotKept) this.keepTheUsage()
    if (moved) this.host.providersMoved({ what: 'usage', provider })
  }

  /**
   * ⚑ **F096 — which windows a provider's frame names, and when**: each one's first and last
   * sight, ⚑ the first kept at once ({@link keepAWindowFirstSeen}). ⛔ At most {@link MAX_USAGE_WINDOWS} a provider: a new
   * window past that takes the place of the one reported longest ago, so the record stays bounded
   * and current. ⚑ First and last as the earliest and latest moments seen, so a clock set back
   * never writes a row whose last sight is before its first.
   */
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

  /**
   * ⚑ **F096 — a window seen for the first time is kept now**, unless the readings were kept since
   * it was seen: one write for a frame, however many things it changed.
   */
  keepAWindowFirstSeen(): void {
    if (this.aWindowFirstSeenUnkept) this.keepTheUsage()
  }

  /**
   * The account a conversation's reading was read on, as an id of this app's: Claude's as its CLI
   * named it ({@link SessionHandle.account}), Codex's its sign-in tag, which is of its account and
   * which a renewal keeps. `null` when it is not known. ⚑ `learned` is a Claude account not seen
   * before, with an id minted for it, to keep if its reading is taken.
   */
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

  /**
   * Hold `account` as the one this computer is on now, and keep it. ⛔ A write that fails is said
   * in the log without a word of what was written, and changes nothing in this run.
   */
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

  /**
   * ⚑ **F096 — each window a provider has reported, and when, first and last** — kept across a
   * restart and ⛔ never forgotten at a login change: it records which windows ARRIVE (whether
   * Claude's frames carry `seven_day` at all), not the account's figures.
   */
  usageWindowsSeen(): Readonly<Record<Provider, readonly UsageWindowSeen[]>> {
    return providerRecord((provider) => [...(this.windowsSeen.get(provider)?.values() ?? [])])
  }

  /**
   * ⚑ **F096 — the readings a run before this one kept**, taken as the host starts: the newest per
   * window, `at` when they were received then. ⛔ A store that cannot be read leaves none, said in
   * the log: the provider's next frame says them again.
   */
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

  /**
   * ⚑ **F096 — keep every provider's readings as they stand now** ({@link RuntimeHostDeps.usageKept}).
   * ⛔ A write that fails is said in the log and changes nothing in this run: the readings are still
   * held, and the next reading writes them again, moved or not.
   */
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

  /**
   * ⚑ **The Mac's sign-in moved under a provider's readings.** When every one carries the account
   * this computer was last seen on, the login may only have been renewed: they are kept, shown, and
   * raise no warning until the next reading's account settles them, as after a restart
   * ({@link takeTheUsage}). Otherwise they are forgotten ({@link forgetTheUsage}).
   */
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

  /**
   * ⚑ **A provider's readings were measured against a login it no longer runs on**, so they are
   * forgotten — in this run and in what is kept — until the next one arrives, and every window is
   * told. ⚑ For a login this app changed ({@link providerLoginChanged}) and for one the Mac moved
   * under it (F096, {@link aSignInChanged}). Only the named connections' readings go when some are
   * named.
   */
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

  /**
   * Forget the readings a login this app changed reaches: those of the connection whose saved key
   * changed, or those on the program's own login. A reading that names no connection goes too,
   * unless the key is an added connection's.
   */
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
