import type { HostedSession } from './hosted-session'
import type { WhatTheGateIsAsked, WhatTheGateDecided } from './whose-words'
import {
  hasSomethingToSend,
  NOTHING_TO_SEND,
  PROVIDER_NAME,
  type ProvidersChangedMessage,
} from '../../../shared/runtime-ipc'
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
import { ItsSignInMovedOn } from './sign-ins'
import { REOPEN_LOOP_GUARD_MS } from './reopens'
import {
  compatibilityConnectionId,
  providerDescriptor,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import type { SessionSlot } from './session-slot'

/** What TurnGate reaches in RuntimeHost, each read only when called. */
interface TurnGateHost {
  commandListWaitMs(): number
  now(): number
  slots(): ReadonlyMap<string, SessionSlot>
  keyChange(provider: Provider): number
  forgetTheUsage(provider: Provider, connections?: ReadonlySet<string | null>): void
  queueANewerHomeCopy(
    provider: Provider,
    profileId: string,
    stillWanted?: () => boolean,
    connection?: ProviderConnection,
  ): boolean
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

  /**
   * **Everything a turn must pass before it may begin** — the cheap local guards above, then the one
   * that costs a Keychain read (149).
   *
   * ⛔ **Five callers, and 148 H2 is what a fourth one costs.** 147 put the sign-in check inside
   * {@link assertAcceptsMessages} on the reasoning that it was *"the one gate every message
   * passes"*, and it was not: the plan-mode go-ahead calls `handle.send` directly, so *"Start work"*
   * released the plan, persisted it, announced it and then started a turn on the very credential the
   * gate exists to keep turns off. The five are `send`, `sendInterrupting` (twice — see
   * {@link runSendInterrupting}), `queueMessage`, {@link runFlush} and `endPlanMode`, and each one
   * has a test that fails if it stops calling this.
   *
   * ⚠️ **Asynchronous, and that is 148 H4 rather than a style choice.** The sign-in half shells out
   * to `security`; it used to do so synchronously, on the main process, from the command path, with
   * no timeout — a locked Keychain froze the whole app, including the close and reopen the amber
   * remedy asks the user to press. The bounded, non-blocking read is behind this await.
   *
   * ## ⛔ And it owns the CONTENT rule now (234 §3, from `228` L1)
   *
   * ⚠️ **These methods trusted their callers.** `hasSomethingToSend` was enforced at the wire and in
   * the composer, and `220`/`221` are the two dispatches about what one rule in two places costs —
   * but the host is a THIRD place and it held the rule nowhere: `messageWithHandedPaths` returns
   * the raw text when there are no paths and `SessionHandle.send` accepts any string, so
   * `host.queueMessage(id, '', by)` stored and flushed a blank turn and `host.sendInterrupting(id,
   * '  ', by)` would destroy a running turn to send spaces.
   *
   * ⛔ **Latent rather than reachable, and taken here because that is when it is cheap.** Every
   * shipping call arrives through validated IPC, so nothing today can build one; the endgame's MCP
   * spawn tools are a main-process door that would not. ⚑ **Here rather than at each entry point**
   * for the reason 148 H2 gives about the sign-in check: five doors, and the sixth is the one that
   * forgets. This is the gate a turn passes, an empty message is not a turn, and the same shared
   * predicate the other two layers ask is what answers.
   *
   * ⚑ **First, above the session guards**, because it is a fact about the REQUEST rather than about
   * the session — true whichever conversation it was aimed at — and because
   * {@link assertSignInCurrent} publishes before it throws, which is work a malformed command has no
   * business causing.
   *
   * ⚠️ **What that precedence costs, named rather than discovered** (review): a blank message aimed
   * at a CLOSING session is now answered *"that message has no words…"* rather than *"…is still
   * closing"* — the less useful of two true sentences — and a blank one on a superseded sign-in no
   * longer trips {@link assertSignInCurrent}'s deliberate publish, so that probe does not put the
   * amber Reopen bar on screen. ⛔ Unreachable from the renderer, which refuses blank text at the
   * wire for all four verbs; reachable only through the main-process door this rule exists for, and
   * there a caller that sent nothing wants to hear about the nothing first.
   */
  async assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    if (!hasSomethingToSend(content.text, content.attached)) throw new Error(NOTHING_TO_SEND)
    this.assertAcceptsMessages(session, verb)
    if (session.nextConnectionPick() === undefined) await this.assertSignInCurrent(session, verb)
    if (session.nextConnectionPick() !== undefined) throw new TurnInProgress()
    return this.whatTheseWordsAre(session, content)
  }

  /**
   * ⚑ **What these words are, as a command, decided where every turn decides it** — the turn gate's
   * last question ({@link assertCanTakeTurn}), asked on its own by a door that must decide it before
   * it stops a turn although the sign-in it would run on has moved ({@link sendInterrupting}).
   */
  async whatTheseWordsAre(
    session: HostedSession,
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    // 🔴 **713 · `R59` — a person's `/compact`, on a conversation whose adapter compacts on
    // request** (Codex's `thread/compact/start`; see `a-command-goes-as-typed.ts`). ⚑ Asked of the
    // HANDLE, never of the provider's name: Claude's has no `compact`, and its `/compact` is
    // `R42`'s, below. ⛔ **Refused here, before any interrupt and before any hold**, for the two
    // things that request cannot carry: attachments (`R42`'s fourth clause, one command over) and
    // instructions (`R59`'s last). ⚠️ No list is asked — the word is BroBot's own, not the provider's.
    const compaction = aPersonsCompaction(content.text, content.from)
    if (compaction !== null) {
      if (content.attached > 0) throw new ACommandTakesNoAttachments(compaction.word, true)
      return { command: null }
    }
    // 🔴 **713 · `708` H-4 — an earlier gate's answer stands** (see `decided` above).
    if (content.decided !== undefined) return content.decided
    // 🔴 **708 · `R42` — a person's command, asked about here because every turn passes here.**
    // ⚑ **Last**, after the gates about the SESSION: a conversation already closing or superseded
    // is refused for that first. ⚠️ One that starts closing during the sign-in read is still asked —
    // bounded, and whatever it answers after its end is dropped with the rest of its events.
    //
    // ⛔ **The list is asked for HERE, not in {@link handToProvider}**, which stays synchronous for
    // `662`'s ordering reason. This await is before any handover, so what it costs is time and
    // never order; the answer is held on the session, and the handover reads what it holds.
    const prefix = PROVIDER_COMMAND_PREFIX[session.provider]
    if (!mightBeAPersonsCommand(content.text, content.from, prefix)) return { command: null }
    const heard = await this.theCommandsItAnswersTo(session)
    const command = aPersonsCommand(content.text, content.from, heard, prefix)
    // ⛔ **`R42`'s fourth clause: never sent with its attachment block, never sent without telling
    // them.** The words go back in the box with the sentence (`019`).
    if (command !== null && content.attached > 0) {
      throw new ACommandTakesNoAttachments(command.word, command.listed)
    }
    return { command }
  }

  /**
   * 🔴 **708 · the commands this life's provider answers to — held, or asked for, bounded.**
   *
   * ⚑ **The held list first** — {@link HostedSession.commands}, which the provider's own
   * `provider_commands` level writes. ⚠️ **Only when there is none is the provider asked**
   * (`R42`: *"where the provider has not published its list yet, ask for it (bounded)"*), and its
   * answer is held for the next message.
   *
   * ⛔ **`null` when the list cannot be had** — no ask on this adapter, a rejection, or no answer
   * inside {@link DEFAULT_COMMAND_LIST_WAIT_MS}. ⚠️ **A late answer is not lost**: the adapter
   * publishes what it answers, so it reaches {@link HostedSession.commands} through {@link deliver}
   * whenever it lands, and only the messages before it decided without it.
   *
   * ⚑ **ONE ask in flight per life** (708's reviews): two sends at once join it, and each waits for
   * it at most {@link DEFAULT_COMMAND_LIST_WAIT_MS}. ⚠️ **An ask that FAILS is forgotten**, so a later
   * command asks again — a provider slow to start is not judged by shape for the rest of its life;
   * one that never answers keeps its one ask and costs each message the bound. A list the provider
   * publishes meanwhile wins, because a held list is read first.
   */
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

  /**
   * ⚑ **The one ask** — see {@link theCommandsItAnswersTo}. ⛔ **It refuses nothing**: an adapter that
   * throws, even synchronously, becomes a rejection, and a rejection is the caller's `null`.
   *
   * ⚠️ **`??=` on success: a level already published keeps its place.** Both are the provider's word;
   * the stream decides later, because the adapter publishes this answer too and every published
   * level replaces the held one in {@link deliver}.
   */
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
          // ⚑ Forgotten, so the next command asks again.
          session.askingForCommands = null
          return Promise.reject(error instanceof Error ? error : new Error(String(error)))
        },
      )
  }

  /**
   * A changed machine sign-in prevents another turn on the conversation's old credential.
   *
   * ⚑ **Here because this is the turn boundary**, and the requirement is about the next turn rather
   * than about this instant. {@link assertCanTakeTurn} is what every turn passes through — see its
   * note for the five callers and for the one that was missing until 149 — and a turn already in
   * flight is not touched. `110` measured a session dying mid-turn and that is the experience being
   * fixed, not reproduced.
   *
   * ⚠️ **It REFUSES rather than resuming, and that is a ruling, not a shortcut.** The only route to a
   * new credential is a new child (`resume` re-reads the Keychain), and an automatic one would
   * silently cost the user things they never agreed to give up. The user is told and handed the
   * button instead.
   *
   * 🔴 **The refusal is the caller's, and words are HELD for the reopen instead** —
   * {@link aReopenCarriesIt} reads this class. An agent's words, this app's, and a person's own,
   * which are the one press a change of sign-in asks of them: this app reopens the conversation on
   * the current sign-in for them, but only in the state the button waits for, and then only with no
   * background work it would stop and no planning it would end ({@link reopenForWhatWaits}). ⛔ A
   * person's words are refused, with the bar and its Reopen, where this app's reopen has not helped
   * ({@link itsReopenDidNotHelp}), and a go-ahead is refused as before: its words are this app's,
   * sent for the person's press, not the person's own ({@link endPlanMode}).
   *
   * 🔴 **D-004 · R101 — the refusal is about a child that is still ALIVE.** A child the revoked
   * sign-in has already killed (`auth_stale`) has nothing left for a reopen to cost, and when the
   * machine then holds a different valid token it is reopened by itself —
   * {@link reopenOnARenewedSignIn}.
   *
   * 🔴 **656 · WHAT it would cost is `REOPEN_COSTS` in `test/helpers/reopen-costs.ts`, and this
   * paragraph no longer lists it.** ⛔ It used to name three costs — this session's `sessionGrants`,
   * `ultracode`, and every open card — and the list had drifted from the button's own sentence in
   * both directions (`643` F5): `ultracode` is a cost no conversation can pay today, and the work
   * left running in the background, which the child takes with it, was named nowhere. ⚑ **One list,
   * held by a test, beside the sentence a person reads before pressing.** ⚠️ **And an AUTOMATIC
   * resume is worse than that list reads** unless it waits for the state the button waits for: every
   * row the table marks as a no-op *when the button is enabled* — the open cards, the running turn —
   * is a real loss at the moment a turn boundary would have fired it. ⚑ {@link reopenForWhatWaits}
   * waits for that state, and for the background work and the planning the button would take too.
   *
   * ⛔ **And we cannot tell a switch from a refresh.** The Keychain blob carries no account identity
   * (147 §1 measured the fields; 149 re-measured after 110 had seen an `organizationUuid` there, and
   * it is gone), so *"someone else logged in"* and *"the token was renewed"* are the same observation
   * from here. Both leave this child holding a credential the machine has moved on from; only the
   * user knows which happened, and either way the answer is the same one gesture.
   *
   * ⚑ **A renewal is not a false positive, and 149 is where that stopped being a hope.** `110`
   * measured a rotation REVOKING the token the running child held — every request before
   * `17:54:50` succeeded and every one after it failed with *"OAuth access token has been
   * revoked"* — so on a renewal this refusal is not taking away a turn that would have worked. It is
   * replacing an auth failure two minutes into the answer with a refusal before the ask, and the
   * words say so rather than implying somebody logged in.
   *
   * The sentence deliberately does not say WHICH account, because we do not know — claiming one
   * would be the invented fact `039` is about.
   *
   * ⚠️ **It also deliberately does not say what the BAR says.** Both surfaces are live at once — the
   * bar is the standing condition, this is the answer to *"why did my message not go?"* — and the
   * first draft had them word for word the same, which is `085`'s *"one refusal rendered twice"*
   * with a fresh coat. So this one answers only for the gesture, and ends on the fact the bar cannot
   * know: nothing was sent. The composer puts the words back (`019`), so that is true.
   */
  async assertSignInCurrent(session: HostedSession, verb: 'send' | 'queue'): Promise<void> {
    const keyChanged =
      session.connection?.id === compatibilityConnectionId(session.provider, 'api-key') &&
      this.host.slots().get(session.id)?.keyChange !== this.host.keyChange(session.provider)
    if (!keyChanged && (await session.handle.checkSignIn?.()) !== true) {
      this.host.queueANewerHomeCopy(
        session.provider,
        session.profileId,
        undefined,
        session.connection,
      )
      delete session.reopenedForWhatWaited
      return
    }
    if (
      this.host.queueANewerHomeCopy(
        session.provider,
        session.profileId,
        undefined,
        session.connection,
      )
    ) {
      session.itsSignInMovedOn = true
      throw new ItsSignInMovedOn(
        'A newer sign-in is being copied before this turn. Nothing has been sent.',
      )
    }
    // ⚑ The machine's login moved: a window drawing it asks again — once per life — and the limits
    // the login before reached stop applying ({@link aSignInChanged}).
    if (session.itsSignInMovedOn !== true) {
      this.host.providersMoved({ what: 'login', provider: session.provider })
      const { provider } = session
      const reopened = session.reopenedForWhatWaited
      if (
        !keyChanged &&
        reopened !== undefined &&
        this.host.now() - reopened.at < REOPEN_LOOP_GUARD_MS
      ) {
        // ⛔ **The loop guard, decided now** ({@link HostedSession.reopenedForWhatWaited}): no
        // change of sign-in, and no reopen by this app again.
        reopened.didNotHelp = true
      } else if (session.connection?.authMethod === 'api-key') {
        const connectionId = session.connection.id
        for (const { session: peer } of this.host.slots().values()) {
          if (peer?.provider === provider && peer.connection?.id === connectionId)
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
        // ⚑ **W4.172 · noted now**, so what this delivery answers reads the limits without the old
        // ones; ⚑ what waited goes in a microtask, so this life is marked moved on and published
        // first: its own flush is refused, not sent.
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
