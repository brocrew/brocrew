import type { HostedSession } from './hosted-session'
import { thePickThatComesFirst } from '../session-disclosures'
import type { PressStamp } from '../../../shared/mailbox'
import { ItStoppedUnderTheDelivery } from './deliveries'
import type { WhatTheGateIsAsked, WhatTheGateDecided } from './whose-words'
import { PROVIDER_NAME, type ProvidersChangedMessage } from '../../../shared/runtime-ipc'
import {
  aPersonsCompaction,
  ACommandTakesNoAttachments,
  mightBeAPersonsCommand,
  aPersonsCommand,
} from '../a-command-goes-as-typed'
import {
  PROVIDER_COMMAND_PREFIX,
  type ProviderCommandAnswer,
  TurnInProgress,
  withDeadline,
} from '@brobot2/runtime'
import { providerAuthPolicies } from '../../providers/index'
import { ItsSignInMovedOn } from './sign-ins'
import { REOPEN_LOOP_GUARD_MS } from './reopens'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import { ServerNotReached } from '@brobot2/runtime/remote'
import { theAccountOfACut } from '../../restart-disposition'
import type { SessionSlot } from './session-slot'

/** What TurnGate reaches in RuntimeHost, each read only when called. */
interface TurnGateHost {
  identityOf(session: HostedSession): Promise<string | null>
  aReopenWouldEndSomething(session: HostedSession): boolean
  itStoppedUnder(session: HostedSession): boolean
  noPickIsOnItsWay(sessionId: string): Promise<void>
  anEarlierSendIsUnsettled(conversation: string, pressed: PressStamp): boolean
  theProgramLoginReaches(session: HostedSession): boolean
  commandListWaitMs(): number
  now(): number
  slots(): ReadonlyMap<string, SessionSlot>
  keyChangedSince(connectionId: string, mark: number): boolean
  forgetTheUsage(provider: Provider, connections?: ReadonlySet<string | null>): void
  providersMoved(message: ProvidersChangedMessage): void
  noteASignInChange(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): boolean
  whatWaitedForTheSignInBeforeGoes(provider: Provider): void
  publishStateIfChanged(session: HostedSession): void
}

/** What a turn must pass before it begins: closing and over, the sign-in, and which command it is. */
export class TurnGate {
  constructor(private readonly host: TurnGateHost) {}

  /**
   * Refuse a message the session cannot honestly take (077 acceptance 7).
   *
   * Teardown is the case the dispatch names: a send arriving while the session is going away must be
   * refused *"the way a reopen is"* rather than accepted into something that will never run it. The
   * terminal statuses are here for the same reason — queueing behind a turn that has already ended
   * forever would be a message waiting for a moment that cannot arrive.
   *
   * One guard for every send path rather than a check per path, so a new way to send cannot be added
   * without it. ⚠️ **It said "all three" until 234 §3, and there were already four**: the plan
   * go-ahead reaches `handle.send` and writes a `user_turn` like the others, and it passes through
   * here via {@link assertCanTakeTurn} exactly as 148 H2 required. The sentence naming a number is
   * the sentence that goes stale, so it no longer names one. ⚠️ **278 §1 changed whose words that
   * fourth turn is, and nothing about it being a turn**: it carries `attribution: 'app_authored'`
   * and still takes this guard, because a turn BroBot authored is exactly as unable to start on a
   * closing session as one somebody typed.
   */
  assertAcceptsMessages(session: HostedSession, verb: 'send' | 'queue'): void {
    if (session.liveness.current.state === 'disconnected')
      throw new ServerNotReached('Check status before sending.')
    if (
      session.closing !== null ||
      session.finalizing !== null ||
      session.handle.isRetiring?.() === true
    ) {
      throw new Error(`cannot ${verb}: session ${session.id} is still closing`)
    }
    const status = session.handle.status()
    if (status === 'ended' || status === 'errored') {
      throw new Error(`cannot ${verb}: this conversation is over`)
    }
  }

  /** One post-read decision; callers retain their own hold or flush outcome when a turn changed. */
  preparedTurnCanGo(
    session: HostedSession,
    startedAt: number,
    endedAt: number,
    pressed?: PressStamp,
  ): boolean {
    if (this.host.itStoppedUnder(session)) throw new ItStoppedUnderTheDelivery()
    if (session.personalHandover !== startedAt || session.turnsEnded !== endedAt) return false
    this.assertAcceptsMessages(session, 'send')
    if (this.keyChangedSinceStart(session)) this.signInMoved(session, 'send', true)
    if (thePickThatComesFirst(session) !== null) throw new TurnInProgress()
    // A plain Send may pass Queue, but cannot pass an earlier Send still preparing its input.
    return pressed === undefined || !this.host.anEarlierSendIsUnsettled(session.id, pressed)
  }

  async assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    this.assertAcceptsMessages(session, verb)
    if (session.nextConnectionPick() === undefined) await this.assertSignInCurrent(session, verb)
    if (thePickThatComesFirst(session) !== null) throw new TurnInProgress()
    return this.whatTheseWordsAre(session, content)
  }

  /** For a turn with no words to hold, such as a compaction: it goes once a pick has ended. */
  async readyWithNoWords(session: HostedSession, account?: string | null): Promise<void> {
    await this.host.noPickIsOnItsWay(session.id)
    if (
      account !== undefined &&
      (account === null ||
        theAccountOfACut(account, await this.host.identityOf(session)) !== 'same')
    )
      throw new Error('This turn waits for its original account.')
    await this.assertSignInCurrent(session, 'send', false)
  }

  async whatTheseWordsAre(
    session: HostedSession,
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    const compaction = aPersonsCompaction(content.text, content.from)
    if (compaction !== null) {
      if (content.attached > 0) throw new ACommandTakesNoAttachments(compaction.word, true)
      return { command: null }
    }
    const prefix = PROVIDER_COMMAND_PREFIX[session.provider]
    if (!mightBeAPersonsCommand(content.text, content.from, prefix)) return { command: null }
    const heard = await this.theCommandsItAnswersTo(session)
    const command = aPersonsCommand(content.text, content.from, heard, prefix)
    if (command !== null && content.attached > 0) {
      throw new ACommandTakesNoAttachments(command.word, command.listed)
    }
    return { command }
  }

  private theCommandsItAnswersTo(session: HostedSession): Promise<ProviderCommandAnswer | null> {
    if (session.commands !== null) return Promise.resolve(session.commands)
    session.askingForCommands ??= this.askForTheCommands(session)
    return withDeadline(
      session.askingForCommands,
      this.host.commandListWaitMs(),
      'the provider’s command list',
    ).then(
      (heard) => session.commands ?? heard,
      () => null,
    )
  }

  private askForTheCommands(session: HostedSession): Promise<ProviderCommandAnswer> {
    return Promise.resolve()
      .then(
        () =>
          session.handle.providerCommands?.() ??
          Promise.reject(new Error('this adapter cannot say which commands it answers to')),
      )
      .then(
        (heard) => {
          session.commands ??= heard
          return heard
        },
        (error: unknown) => {
          session.askingForCommands = null
          return Promise.reject(error instanceof Error ? error : new Error(String(error)))
        },
      )
  }

  /** `held`: whether what is asked for is words, which wait for a reopen; nothing else can. */
  async assertSignInCurrent(
    session: HostedSession,
    verb: 'send' | 'queue',
    held = true,
  ): Promise<void> {
    const keyChanged = this.keyChangedSinceStart(session)
    if (!keyChanged && !(await session.handle.checkSignIn?.())) {
      delete session.reopenedForWhatWaited
      return
    }
    if (!keyChanged && (await this.goesOnTheOldSignIn(session, held))) return
    this.signInMoved(session, verb, keyChanged)
  }

  /**
   * The same account signed in again, and the sign-in this life started with may still work: a
   * reopen is worth it only where it ends nothing. A turn refused on the old one is recovered.
   */
  private async goesOnTheOldSignIn(session: HostedSession, held: boolean): Promise<boolean> {
    if (providerAuthPolicies[session.provider].copy.outlivesASignInOfItsAccount !== true)
      return false
    if ((await session.handle.signInIsTheSameAccount?.()) !== true) return false
    return !held || this.host.aReopenWouldEndSomething(session)
  }

  private keyChangedSinceStart(session: HostedSession): boolean {
    return this.host.keyChangedSince(
      session.connection.id,
      this.host.slots().get(session.id)?.keyChange ?? 0,
    )
  }

  private signInMoved(session: HostedSession, verb: 'send' | 'queue', keyChanged: boolean): never {
    if (session.itsSignInMovedOn !== true) {
      this.host.providersMoved({ what: 'login', provider: session.provider })
      const { provider } = session
      const reopened = session.reopenedForWhatWaited
      if (
        !keyChanged &&
        reopened !== undefined &&
        this.host.now() - reopened.at < REOPEN_LOOP_GUARD_MS
      ) {
        reopened.didNotHelp = true
      } else if (!this.host.theProgramLoginReaches(session)) {
        // Not the program's login that moved, then, but this connection's own: only what is on the
        // same connection id is affected.
        const connectionId = session.connection.id
        for (const { session: peer } of this.host.slots().values()) {
          if (peer?.provider === provider && peer.connection.id === connectionId)
            peer.runsOnAnOlderLogin = true
        }
        this.host.forgetTheUsage(provider, new Set<string | null>([connectionId]))
      } else if (
        this.host.noteASignInChange(
          provider,
          session.lifeSince,
          session.handle.signInTag?.() ?? null,
          session.id,
        )
      ) {
        queueMicrotask(() => this.host.whatWaitedForTheSignInBeforeGoes(provider))
      }
    }
    session.itsSignInMovedOn = true
    // Publish before throwing, so the bar carrying the Reopen button is already on screen when the
    // refusal lands. A refusal that named a remedy with no control behind it would be 106's exact
    // complaint.
    this.host.publishStateIfChanged(session)
    throw new ItsSignInMovedOn(
      `cannot ${verb}: this conversation is holding the ${PROVIDER_NAME[session.provider]} ` +
        `sign-in it started with, and ${providerDescriptor(session.provider).signIn.changeWords}. Nothing has been sent.`,
    )
  }
}
