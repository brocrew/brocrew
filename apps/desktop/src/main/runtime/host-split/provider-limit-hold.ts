import type { RuntimeEvent } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import { clockTimeFrom } from '../../../shared/clock'
import {
  PROVIDER_WALL_LOOKBACK_MS,
  type ProviderLimitAccountLife,
  type ProviderLimitSeen,
} from '../../../shared/provider-limit'
import type { LedgerWalk } from '../../../shared/question-contracts'
import { PROVIDER_NAME } from '../../../shared/runtime-ipc'
import type { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { RuntimeHostDeps } from '../host-dependencies'
import { newQueuedMessageId, rowOfHeldMessage, type QueuedMessage } from '../queued-message'
import type { KeptCuts } from '../../turns-the-app-cut-file'
import type { HostedSession } from './hosted-session'
import type { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { SessionSlot } from './session-slot'
import { aPersonsOwn } from './whose-words'
import {
  AFTER_THE_RESET_MS,
  LOOK_AT_THE_LIMIT_AGAIN_MS,
  WALLS_READ_FOR_MS,
} from './wakes-and-restarts'

type ProviderLimitHoldDeps = Pick<
  RuntimeHostDeps,
  'store' | 'afterALimitResetsMs' | 'lookAtTheLimitAgainMs'
>

/** What ProviderLimitHold reaches in RuntimeHost, each read only when called. */
interface ProviderLimitHoldHost {
  now(): number
  slots(): ReadonlyMap<string, SessionSlot>
  heldAtAStop(): ReadonlyMap<string, readonly QueuedMessage[]>
  cutsKept(): KeptCuts
  /** The account a running life is known to be on, read from its sign-in. */
  accountOfItsLife(session: HostedSession): string | null
  providerLimitLives(): ReadonlyMap<string, { readonly provider: Provider; readonly life: object }>
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitReads(): Pick<
    ProviderLimitReads,
    | 'invalidateProviderLimitFacts'
    | 'prepareProviderLimitFacts'
    | 'publishProviderLimitFactsSoon'
    | 'armProviderLimitExpiry'
  >
  providerLimitEpoch(): number
  /** The most account lives one limits read takes. */
  accountLivesReadAtMost(): number
  signInChangedAt(): ReadonlyMap<Provider, number>
  readsAnOlderLogin(session: HostedSession): boolean
  letWhatWaitsGo(provider: Provider): void
  wakeTheLimitsCuts(provider: Provider): void
  noticeAMovedSignIn(provider: Provider): void
  publishOurs(session: HostedSession, event: ReturnType<typeof rowOfHeldMessage>): void
  publishStateIfChanged(session: HostedSession): void
  flushQueued(session: HostedSession): void
  startToSendWhatItHeld(sessionId: string): void
}

type RefusedMail = Pick<HostedSession, 'provider' | 'profileId' | 'lifeSince'>

/**
 * Whether mail waits for a provider's usage limit, until when, and what lets it go: the account
 * each life ran on, the walls read for the hold, the timers set for each reset, and the mail a
 * usage refusal sent back to wait.
 */
export class ProviderLimitHold {
  private wallsForTheHold: {
    readonly at: number
    readonly rows: readonly ProviderLimitSeen[]
  } | null = null
  private readonly theResets = new Map<
    Provider,
    { readonly at: number; readonly timer: ReturnType<typeof setTimeout> }
  >()
  private readonly limitAccountLives = new Map<string, Map<number, string | null>>()
  private readonly usageRefusedMail = new Map<string, RefusedMail>()

  constructor(
    private readonly deps: () => ProviderLimitHoldDeps,
    private readonly host: ProviderLimitHoldHost,
  ) {}

  get afterALimitResetsMs(): number {
    return this.deps().afterALimitResetsMs ?? AFTER_THE_RESET_MS
  }

  get lookAtTheLimitAgainMs(): number {
    return this.deps().lookAtTheLimitAgainMs ?? LOOK_AT_THE_LIMIT_AGAIN_MS
  }

  /** Whether a timer is set for this provider's reset. */
  waitsForAReset(provider: Provider): boolean {
    return this.theResets.has(provider)
  }

  /** Something may have changed what the limits say: the next hold reads them again. */
  forgetTheWalls(): void {
    this.wallsForTheHold = null
    this.host.providerLimitReads().invalidateProviderLimitFacts()
  }

  /** Reads every provider limit recorded lately and keeps it for the hold; undefined if it failed. */
  readTheWalls(now = this.host.now()): LedgerWalk<ProviderLimitSeen> | undefined {
    try {
      const epoch = this.host.providerLimitEpoch()
      const walk = this.deps().store.providerLimitsSeen(
        now,
        this.host.signInChangedAt(),
        this.limitAccountSnapshot(),
      )
      this.wallsForTheHold = { at: now, rows: walk.rows }
      this.host.providerLimitReads().prepareProviderLimitFacts(walk, now, epoch)
      return walk
    } catch (error) {
      this.forgetTheWalls()
      console.warn(`runtime host could not read the providers' limits: ${errorMessage(error)}`)
      return undefined
    }
  }

  /** Records identity at launch or provider events, never during a limits read. */
  recordLimitAccount(session: HostedSession): void {
    const identity = this.host.accountOfItsLife(session)
    const lives = this.limitAccountLives.get(session.id) ?? new Map<number, string | null>()
    if (
      lives.has(session.lifeSince) &&
      (lives.get(session.lifeSince) === identity ||
        (lives.get(session.lifeSince) !== null && identity === null))
    )
      return
    lives.set(session.lifeSince, identity)
    const floor = session.lifeSince - PROVIDER_WALL_LOOKBACK_MS
    const previous = Math.max(-Infinity, ...[...lives.keys()].filter((since) => since < floor))
    for (const since of lives.keys()) if (since < previous) lives.delete(since)
    this.limitAccountLives.set(session.id, lives)
    const life = this.host.providerLimitLives().get(session.id)?.life
    if (life !== undefined) this.host.providerLimitFacts().bindAccount(session.id, life, identity)
    this.forgetTheWalls()
  }

  /** Conversations that are gone take their recorded accounts with them. */
  forgetTheAccountsOf(gone: ReadonlySet<string>): void {
    for (const id of gone) this.limitAccountLives.delete(id)
  }

  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined {
    const lives = new Map<string, ProviderLimitAccountLife>()
    const keep = (sessionId: string, since: number, account: string | null) =>
      lives.set(JSON.stringify([sessionId, since]), { sessionId, since, account })
    for (const [sessionId, life] of Object.entries(this.host.cutsKept().lives))
      keep(sessionId, life.since, life.identity)
    for (const [sessionId, history] of this.limitAccountLives)
      for (const [since, account] of history) keep(sessionId, since, account)
    // Incomplete identities retain the provider-wide gate rather than lifting every hold.
    if (lives.size > this.host.accountLivesReadAtMost()) return undefined
    return [...lives.values()]
  }

  /** The account of a recorded life; unknown identities keep provider-wide behavior. */
  limitAccountOf(conversation: string, at: number): string | null {
    let latest = -Infinity
    let identity: string | null = null
    for (const [since, account] of this.limitAccountLives.get(conversation) ?? []) {
      if (since <= at && since > latest) {
        latest = since
        identity = account
      }
    }
    if (latest !== -Infinity) return identity
    const kept = this.host.cutsKept().lives[conversation]
    return kept !== undefined && at >= kept.since ? kept.identity : null
  }

  /** The latest future reset for this account, or for the provider when its account is unknown. */
  theResetItWaitsFor(provider: Provider, account: string | null = null): number | null {
    const now = this.host.now()
    if (this.wallsForTheHold === null || now - this.wallsForTheHold.at > WALLS_READ_FOR_MS) {
      if (this.readTheWalls(now) === undefined) return null
    }
    let until: number | null = null
    let providerUntil: number | null = null
    for (const wall of this.wallsForTheHold?.rows ?? []) {
      if (wall.provider !== provider || wall.standing !== 'stopped') continue
      if (wall.resetsAt === null || wall.resetsAt <= now) continue
      if (providerUntil === null || wall.resetsAt > providerUntil) providerUntil = wall.resetsAt
      if (account !== null && wall.account !== undefined && wall.account !== account) continue
      if (until === null || wall.resetsAt > until) until = wall.resetsAt
    }
    const reads = this.host.providerLimitReads()
    if (this.host.providerLimitFacts().gate(provider, providerUntil, now))
      reads.publishProviderLimitFactsSoon()
    reads.armProviderLimitExpiry()
    return until
  }

  itWaitsForItsLimit(session: HostedSession, aPersonsOwn: boolean): boolean {
    if (aPersonsOwn) return false
    const until = this.theResetItWaitsFor(
      session.provider,
      this.limitAccountOf(session.id, this.host.now()),
    )
    if ((session.itsLimitHoldsUntil ?? null) !== until) {
      if (until === null) delete session.itsLimitHoldsUntil
      else session.itsLimitHoldsUntil = until
      this.host.providerLimitReads().publishProviderLimitFactsSoon(session.id)
    }
    if (until === null) return false
    this.goAtTheReset(session.provider, until)
    return true
  }

  goAtTheReset(provider: Provider, until: number): void {
    const now = this.host.now()
    const at = now + Math.min(until - now + this.afterALimitResetsMs, this.lookAtTheLimitAgainMs)
    const set = this.theResets.get(provider)
    if (set !== undefined && set.at <= at) return
    if (set !== undefined) clearTimeout(set.timer)
    const timer = setTimeout(
      () => {
        this.theResets.delete(provider)
        this.forgetTheWalls()
        this.host.letWhatWaitsGo(provider)
        this.host.wakeTheLimitsCuts(provider)
        this.host.noticeAMovedSignIn(provider)
      },
      Math.max(0, at - now),
    )
    timer.unref?.()
    this.theResets.set(provider, { at, timer })
  }

  lookAtTheLimitAgain(provider: Provider): void {
    this.forgetTheWalls()
    if (this.theResetItWaitsFor(provider) === null) {
      const set = this.theResets.get(provider)
      if (set !== undefined) clearTimeout(set.timer)
      this.theResets.delete(provider)
    }
    this.host.letWhatWaitsGo(provider)
    this.host.wakeTheLimitsCuts(provider)
  }

  whatWaitedForTheSignInBeforeGoes(provider: Provider): void {
    if (this.theResets.has(provider)) this.lookAtTheLimitAgain(provider)
  }

  /**
   * A sign-in change sends the mail a usage refusal held: a stopped conversation's when its life
   * began before the change, a running one's when its life is among those the change moved.
   */
  releaseForSignInChange(provider: Provider, lifeSince: number, changed: readonly string[]): void {
    for (const [id, waiting] of this.usageRefusedMail) {
      if (waiting.provider !== provider) continue
      const old = this.host.slots().get(id)?.session
      // A stopped conversation has no account tag to match, yet nothing else starts it for mail that
      // only a release sends: a sign-in change after its life began sends it, whichever sign-in is shared.
      if (old == null ? waiting.lifeSince > lifeSince : !changed.includes(id)) continue
      if (this.releaseUsageRefusedMail(id, () => true))
        queueMicrotask(() => this.deliverReleasedUsageMail(id))
    }
  }

  /** Mail sent back by a usage refusal is held again for this conversation. */
  holdsUsageRefusedMail(session: HostedSession): void {
    this.usageRefusedMail.set(session.id, {
      provider: session.provider,
      profileId: session.profileId,
      lifeSince: session.lifeSince,
    })
  }

  /** The last of a conversation's usage-refused mail has left its mailbox. */
  noUsageRefusedMailLeftIn(sessionId: string): void {
    this.usageRefusedMail.delete(sessionId)
  }

  settleUsageRefusableInput(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
    at: number,
  ): void {
    const input = session.usageRefusableInput ?? []
    delete session.usageRefusableInput
    if (event.state === 'failed' && event.limit !== undefined && event.limit.resetsAt == null) {
      if (input.length === 0) return
      const account = this.limitAccountOf(session.id, at)
      for (const message of input) {
        if (
          aPersonsOwn(message) ||
          message.moveHandoverStarted ||
          message.authorship.appNotice === 'a-turn-the-app-cut'
        )
          continue
        const retry: QueuedMessage = {
          ...message,
          id: newQueuedMessageId(),
          since: at,
          ...(message.sendInProgress === undefined ? {} : { sendInProgress: false }),
          retryAfterUsageRefusal: { account, at },
        }
        this.host.publishOurs(session, rowOfHeldMessage(retry))
        session.mailbox.push(retry)
        this.holdsUsageRefusedMail(session)
      }
      if (this.usageRefusedMail.has(session.id)) this.host.publishStateIfChanged(session)
      return
    }
    if (
      event.state !== 'completed' ||
      event.wordOf === 'this-app' ||
      this.usageRefusedMail.size === 0 ||
      this.host.readsAnOlderLogin(session)
    )
      return
    const account = this.limitAccountOf(session.id, at)
    for (const [id, waiting] of this.usageRefusedMail) {
      if (waiting.provider !== session.provider) continue
      const released = this.releaseUsageRefusedMail(
        id,
        (retry) =>
          at >= retry.at && (id === session.id || (account !== null && retry.account === account)),
      )
      if (released && id !== session.id) this.deliverReleasedUsageMail(id)
    }
  }

  private releaseUsageRefusedMail(
    sessionId: string,
    canGo: (retry: NonNullable<QueuedMessage['retryAfterUsageRefusal']>) => boolean,
  ): boolean {
    let released = false
    let stillHeld = false
    const messages =
      this.host.slots().get(sessionId)?.session?.mailbox ??
      this.host.heldAtAStop().get(sessionId) ??
      []
    for (const message of messages) {
      const retry = message.retryAfterUsageRefusal
      if (retry === undefined) continue
      if (canGo(retry)) {
        delete message.retryAfterUsageRefusal
        released = true
      } else stillHeld = true
    }
    if (!stillHeld) this.usageRefusedMail.delete(sessionId)
    return released
  }

  /** The pause is lifted: what it held goes, and what still waits says for what. */
  releasedFromThePause(sessionId: string): void {
    this.deliverReleasedUsageMail(sessionId)
    this.host.providerLimitReads().publishProviderLimitFactsSoon(sessionId)
  }

  deliverReleasedUsageMail(sessionId: string): void {
    const session = this.host.slots().get(sessionId)?.session
    if (session == null) this.host.startToSendWhatItHeld(sessionId)
    else this.host.flushQueued(session)
  }

  whatItsLimitHolds(
    provider: Provider,
    afterAReopen = false,
    account: string | null = null,
  ): string | null {
    const until = this.theResetItWaitsFor(provider, account)
    if (until === null) return null
    const name = PROVIDER_NAME[provider]
    const minutes = Math.max(1, Math.ceil(this.lookAtTheLimitAgainMs / 60_000))
    const look = `within ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`
    const at = clockTimeFrom(until, this.host.now())
    const turn = `${look} when a ${name} conversation here completes a turn`
    if (afterAReopen) {
      return `After the reopen, what is held for it waits for ${name}’s usage limit too: until the limit resets, at ${at}, or sooner — at once when ${name} says that limit has cleared, and ${turn}.`
    }
    const sooner = providerDescriptor(provider).limitClearsOnSignInChange
      ? `It goes sooner if ${name} takes work again first: at once when ${name} says that limit has cleared, or when this app finds the ${name} sign-in changed under a ${name} conversation running here that started on the sign-in before; and ${turn}. If the sign-in was only renewed or is also at a limit, the app may try sending; if it does, that turn is refused.`
      : `It goes sooner if ${name} takes work again first: ${turn}.`
    return `${name}’s usage limit is reached, so it waits until the limit resets, at ${at}. ${sooner}`
  }

  /** Stops every reset timer; nothing goes at a reset after this. */
  close(): void {
    for (const { timer } of this.theResets.values()) clearTimeout(timer)
    this.theResets.clear()
  }
}
