import { errorMessage } from '@brobot2/runtime/wire-values'
import type { AuthState, SessionAccount } from '@brobot2/runtime'
import type { IdentityFact } from '@brobot2/runtime/provider-module'
import type { Provider } from '@brobot2/shared'
import type { KeptOnThePreviousAccount, ProvidersChangedMessage } from '../../../shared/runtime-ipc'
import { providerAuthPolicies } from '../../providers/index'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import type { HostedSession } from './hosted-session'
import type { WhatAReopenWaitsFor } from './reopens'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { ItsSignInMovedOn } from './sign-ins'
import { movedToTheCurrentAccountText } from './wakes-and-restarts'

/** What PreviousAccount reaches in RuntimeHost, each read only when called. */
interface PreviousAccountHost {
  slots(): ReadonlyMap<string, SessionSlot>
  now(): number
  /** Whether a change of the program's own login reaches what this life runs on. */
  theProgramLoginReaches(session: HostedSession): boolean
  whatAReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null
  /** Whether a reopen would start it again now: nothing stopped it, and the last one helped. */
  aReopenWouldStartIt(session: HostedSession): boolean
  assertSignInCurrent(session: HostedSession, verb: 'send'): Promise<void>
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kept: (id: string | undefined) => void,
  ): void
  /** Settles once nothing is on its way into it, which would read as a turn. */
  nothingOnItsWayTo(session: HostedSession): Promise<void>
  takeBackHeldWords(session: HostedSession, id: string): void
  reopenForWhatWaits(session: HostedSession, waived: WhatAReopenWaitsFor): void
  providersMoved(message: ProvidersChangedMessage): void
  /** Checks a connection's login; whose it is comes to `noteWhatACheckSaid`. */
  checkItsLogin(session: HostedSession): Promise<unknown>
  /** Asks the program for fingerprints of its account; undefined where its lives say theirs. */
  whoseLogin(session: HostedSession): Promise<SessionAccount | null> | undefined
}

/** An account a login was seen on, and when. */
interface SeenAccount {
  readonly at: number
  readonly on: IdentityFact
}

/**
 * The conversations that stay on the account their login had before, because a reopen would end
 * what they run in the background, and the press that moves them all the same.
 *
 * A renewed login is a new token of the same account, so the accounts are compared, never the
 * tokens: with either one unknown, nobody is said to be left behind.
 */
export class PreviousAccount {
  /** The last sign-in check that named an account, by login. */
  private readonly checked = new Map<string, { readonly at: number }>()
  private readonly said = new Map<Provider, string>()
  /** What the program last said of each login, and what it said of the one each life started on. */
  private readonly loginIs = new Map<string, SessionAccount>()
  private readonly startedOn = new WeakMap<HostedSession, SessionAccount>()
  /** The last question about each login, so that they are asked one after the other. */
  private readonly asking = new Map<string, Promise<unknown>>()
  /** Being moved now, each with what goes on once its reopen has ended. */
  private readonly moving = new Map<HostedSession, () => void>()
  /** The move under way for each connection, which a second press joins. */
  private readonly moves = new Map<string, Promise<number>>()
  /** The check each life last looked at its own sign-in for. */
  private readonly looked = new WeakMap<HostedSession, { readonly at: number }>()
  /** Lives whose own last look found another account signed in than theirs. */
  private readonly foundAnother = new WeakSet<HostedSession>()

  constructor(
    private readonly readDeps: () => Pick<RuntimeHostDeps, 'door'>,
    private readonly host: PreviousAccountHost,
  ) {}

  /** The connections with such conversations, each with who they are. */
  kept(): KeptOnThePreviousAccount[] {
    const byConnection = new Map<string, string[]>()
    for (const session of this.leftBehind()) {
      const { id } = session.connection
      byConnection.set(id, [...(byConnection.get(id) ?? []), session.id])
    }
    return [...byConnection].map(([connectionId, conversations]) => ({
      connectionId,
      conversations,
    }))
  }

  /** A check said which account a login is on now. */
  noteWhatACheckSaid(provider: Provider, connectionId: string | undefined, auth: AuthState): void {
    if (auth.state !== 'usable' || auth.account === undefined || auth.notTheProgramLogin) return
    const { door } = this.readDeps()
    const { id } = door.chosen(provider, connectionId)
    const reached = door.reachedByTheProgramLogin(provider).has(id)
    this.checked.set(loginKey(provider, reached ? null : id), {
      at: this.host.now(),
    })
    this.sayIfMoved()
  }

  /** A life started. Where it can't say its account, what the program says of its login is. */
  aLifeStarted(session: HostedSession): void {
    if (session.handle.checkSignIn !== undefined) void this.ask(session)
  }

  /**
   * A login changed. With nobody started on the new one yet, only asking says whose it is; asked
   * only while somebody could be left behind.
   */
  aLoginChanged(provider: Provider): void {
    const asked = new Set<string>()
    for (const session of this.heldByBackgroundWork()) {
      const login = this.loginOf(session)
      if (session.provider !== provider || asked.has(login)) continue
      asked.add(login)
      void this.ask(session, true)
    }
  }

  /** The account the program named for the login this life started on. */
  accountNamedFor(session: HostedSession): SessionAccount | undefined {
    return this.startedOn.get(session)
  }

  /** Whether the program names another account than this one for the login a new life runs on. */
  async anotherIsNamedFor(session: HostedSession, account: SessionAccount): Promise<boolean> {
    // Asked as it started.
    await this.asking.get(this.loginOf(session))
    const now = this.startedOn.get(session)
    return now !== undefined && areTwoAccounts(now, account)
  }

  private ask(session: HostedSession, changed = false): Promise<unknown> {
    const login = this.loginOf(session)
    const asked = (this.asking.get(login) ?? Promise.resolve())
      .then(() => this.askNow(session, login, changed))
      .then(
        () => this.sayIfMoved(),
        () => {},
      )
    this.asking.set(login, asked)
    return asked
  }

  private async askNow(session: HostedSession, login: string, changed: boolean): Promise<void> {
    if (!changed && (await this.isOnTheLoginOfAnother(session, login))) return
    // One that starts while the answer is on its way may be on a newer login than the answer.
    const lives = this.livesOn(login)
    const answer = this.host.whoseLogin(session)
    if (answer === undefined) return void (changed && (await this.host.checkItsLogin(session)))
    const account = await answer
    if (account === null) return
    this.loginIs.set(login, account)
    for (const life of lives) {
      if (saysNothingNew(account, this.startedOn.get(life))) continue
      if (await isOnTheLoginOfNow(life)) this.startedOn.set(life, account)
    }
  }

  /** Whether one whose account is known runs on the login of now too: the program isn't asked. */
  private async isOnTheLoginOfAnother(session: HostedSession, login: string): Promise<boolean> {
    for (const other of this.livesOn(login)) {
      const on = this.startedOn.get(other)
      if (other === session || on === undefined || other.handle.signInSuperseded === true) continue
      if (!(await isOnTheLoginOfNow(other)) || !(await isOnTheLoginOfNow(session))) continue
      if (!this.isStillOpen(other)) continue
      this.startedOn.set(session, on)
      // Named without its organization, it may be one of two: the program may say which by now.
      if (on.organization !== undefined) return true
    }
    return false
  }

  private livesOn(login: string): HostedSession[] {
    return [...this.host.slots().values()].flatMap(({ session }) =>
      session !== null && this.loginOf(session) === login ? [session] : [],
    )
  }

  /** Tells the windows where who is left behind has changed since they were last told. */
  sayIfMoved(): void {
    this.lookWhereOnlyTheLifeCanTell()
    const now = new Map<Provider, string[]>()
    for (const session of this.leftBehind()) {
      now.set(session.provider, [...(now.get(session.provider) ?? []), session.id])
    }
    for (const provider of new Set([...now.keys(), ...this.said.keys()])) {
      const said = (now.get(provider) ?? []).join()
      if (said === (this.said.get(provider) ?? '')) continue
      this.said.set(provider, said)
      this.host.providersMoved({ what: 'previous-account', provider })
    }
  }

  /**
   * Moves this connection's to the account in use now. Each is told what that ended, in a turn of
   * its own or together with what waited for it, so that it can start it again. How many moved,
   * once the last has: they are reopened one after the other, and count until their turn.
   */
  move(connectionId: string): Promise<number> {
    const under = this.moves.get(connectionId)
    if (under !== undefined) return under
    const theirs = this.leftBehind().filter((one) => one.connection.id === connectionId)
    const move = Promise.all(theirs.map((session) => this.moveOne(session)))
      .then((moved) => moved.filter(Boolean).length)
      .finally(() => {
        this.moves.delete(connectionId)
        this.sayIfMoved()
      })
    this.moves.set(connectionId, move)
    return move
  }

  /** A reopen this app decided has ended, whether or not it stopped this life. */
  aReopenEnded(session: HostedSession): void {
    this.moving.get(session)?.()
  }

  private async moveOne(session: HostedSession): Promise<boolean> {
    const reopened = new Promise<void>((resolve) => this.moving.set(session, resolve))
    try {
      return await this.reopenIt(session, reopened)
    } finally {
      this.moving.delete(session)
      this.sayIfMoved()
    }
  }

  private async reopenIt(session: HostedSession, reopened: Promise<void>): Promise<boolean> {
    try {
      await this.host.assertSignInCurrent(session, 'send')
      return false
    } catch (error) {
      if (!(error instanceof ItsSignInMovedOn)) {
        console.warn(`runtime host could not move ${session.id}: ${errorMessage(error)}`)
        return false
      }
    }
    // Its work may have ended, or a turn begun, while the sign-in was looked at.
    if (!this.isHeldByItsBackgroundWork(session) || !this.host.aReopenWouldStartIt(session))
      return false
    const stopped = session.background.running.map(
      (one) => one.command?.text ?? one.description ?? one.id,
    )
    let told: string | undefined
    this.host.holdUntilItStarts(
      session.id,
      movedToTheCurrentAccountText(session.provider, stopped),
      { appNotice: 'background-work-an-account-move-stopped' },
      (id) => (told = id),
    )
    // Holding words has the app look whether they can go in, and until it has, a turn is due.
    await this.host.nothingOnItsWayTo(session)
    if (this.isHeldByItsBackgroundWork(session))
      this.host.reopenForWhatWaits(session, 'its-background-work')
    if (session.reopeningOnTheCurrentSignIn === true) await reopened
    if (!this.isStillOpen(session)) return true
    // Not stopped after all, so what the words say would not be true.
    if (told !== undefined) this.host.takeBackHeldWords(session, told)
    return false
  }

  /**
   * A check names an email, and some logins are known by a tag. Such a life compares the accounts
   * itself when it looks, and remembers: once for each check since it started.
   */
  private lookWhereOnlyTheLifeCanTell(): void {
    for (const session of this.heldByBackgroundWork()) {
      const check = this.checked.get(this.loginOf(session))
      if (check === undefined || accountOf(session)?.kind !== 'tag') continue
      if (check.at < session.lifeSince || this.looked.get(session) === check) continue
      this.looked.set(session, check)
      void this.lookForAnotherAccount(session).then(
        () => this.sayIfMoved(),
        () => {},
      )
    }
  }

  /** The same account signed in again replaces a life's sign-in too, and leaves nobody behind. */
  private async lookForAnotherAccount(session: HostedSession): Promise<void> {
    const { handle } = session
    const replaced = (await handle.checkSignIn!()) === true
    if (replaced && (await handle.signInIsTheSameAccount?.()) !== true)
      this.foundAnother.add(session)
    else this.foundAnother.delete(session)
  }

  private leftBehind(): HostedSession[] {
    const lives = this.accountsOfCurrentLives()
    return this.stillOpen((session) => {
      if (!this.moving.has(session) && !this.isHeldByItsBackgroundWork(session)) return false
      const login = this.loginOf(session)
      const said = this.startedOn.get(session)
      const now = this.loginIs.get(login)
      if (said !== undefined && now !== undefined) return areTwoAccounts(said, now)
      const its = accountOf(session)
      return this.foundAnother.has(session) || isAnotherAccount(its, lives.get(login)?.on)
    })
  }

  private heldByBackgroundWork(): HostedSession[] {
    return this.stillOpen(
      (session) => !this.moving.has(session) && this.isHeldByItsBackgroundWork(session),
    )
  }

  private stillOpen(which: (session: HostedSession) => boolean): HostedSession[] {
    return [...this.host.slots().values()].flatMap(({ session }) =>
      session !== null && this.isStillOpen(session) && which(session) ? [session] : [],
    )
  }

  private isStillOpen(session: HostedSession): boolean {
    const slot = this.host.slots().get(session.id)
    return slot?.session === session && !onItsWayOut(slot)
  }

  /** Each login's account, as the newest life started on it since it last changed runs on it. */
  private accountsOfCurrentLives(): Map<string, SeenAccount> {
    const seen = new Map<string, SeenAccount>()
    for (const { session } of this.host.slots().values()) {
      if (session === null) continue
      if (session.runsOnAnOlderLogin === true || session.itsSignInMovedOn === true) continue
      const on = accountOf(session)
      const login = this.loginOf(session)
      if (on !== null && (seen.get(login)?.at ?? -1) <= session.lifeSince)
        seen.set(login, { at: session.lifeSince, on })
    }
    return seen
  }

  /**
   * One on a server can't look at its own sign-in. Nothing sent to it waits for a changed one, and a
   * switch on this computer never reaches it, so it is not left behind.
   */
  private isHeldByItsBackgroundWork(session: HostedSession): boolean {
    return (
      this.isStillOpen(session) &&
      session.handle.checkSignIn !== undefined &&
      session.reopeningOnTheCurrentSignIn !== true &&
      this.host.whatAReopenWaitsFor(session) === 'its-background-work'
    )
  }

  private loginOf(session: HostedSession): string {
    return loginKey(
      session.provider,
      this.host.theProgramLoginReaches(session) ? null : session.connection.id,
    )
  }
}

/** The program's own login, which several connections can share, or one connection's own. */
const loginKey = (provider: Provider, connectionId: string | null): string =>
  JSON.stringify([provider, connectionId])

/** Null too where it can't be read: who stays behind is then not said, and nothing else fails. */
function accountOf(session: HostedSession): IdentityFact {
  try {
    return providerAuthPolicies[session.provider].identity.limit(session.handle)
  } catch {
    return null
  }
}

/** One that can't be asked, as while it closes, isn't known to be: the program is asked instead. */
async function isOnTheLoginOfNow(session: HostedSession): Promise<boolean> {
  try {
    return (await session.handle.checkSignIn?.()) === false
  } catch {
    return false
  }
}

const saysNothingNew = (said: SessionAccount, known: SessionAccount | undefined): boolean =>
  said.email === known?.email &&
  (said.organization === undefined || said.organization === known.organization)

/** Whether what both name differs: the program may name only one of them with its organization. */
const areTwoAccounts = (one: SessionAccount, other: SessionAccount): boolean =>
  one.email !== other.email ||
  (one.organization !== undefined &&
    other.organization !== undefined &&
    one.organization !== other.organization)

/** Whether both are known and differ. */
function isAnotherAccount(its: IdentityFact, now: IdentityFact | undefined): boolean {
  if (its === null || now == null) return false
  if (its.kind === 'tag' || now.kind === 'tag')
    return its.kind === 'tag' && now.kind === 'tag' && its.tag !== now.tag
  return (
    its.account.email !== now.account.email || its.account.organization !== now.account.organization
  )
}
