import { A_REOPEN_WAITS_FOR, theSignInChanged, type WhatAReopenWaitsFor } from './reopens'
import { theAnswerItCarries } from '../../../shared/human-answer-contracts'
import { aPersonsOwn } from './whose-words'
import { clockTimeFrom } from '../../../shared/clock'
import type { ItsLedger } from '../work-records'
import type { StoppedOnAPerson } from '../agent-directory'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { rowsUnreadOnce, type RowsUnread } from '../../../shared/rows-unread'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { ASKS_SAID_CHARS } from './server-requests'
import { type HostedSession, TOOL_CALLS_REMEMBERED } from './hosted-session'
import type { RuntimeEvent } from '@brobot2/runtime'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { LaunchRegistry } from '../launch-registry'
import type { Provider } from '@brobot2/shared'

/** The live RuntimeHost state and operations these doors use. */
export interface WaitsStaleAndLevelsHost {
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  aReopenIsOwedFor(session: HostedSession): boolean
  deps(): Pick<RuntimeHostDeps, 'store'>
  headOf(text: string, limit: number): number
  itStoppedUnder(session: HostedSession): boolean
  itsReopenDidNotHelp(session: HostedSession): boolean
  launches(): Pick<LaunchRegistry, 'closed'>
  limitAccountOf(conversation: string, at: number): string | null
  now(): number
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  slots(): ReadonlyMap<string, SessionSlot>
  theOneInItsPlace(sessionId: string): string
  whatAReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null
  whatItsLimitHolds(
    provider: Provider,
    afterAReopen?: boolean,
    account?: string | null,
  ): string | null
  whyItWaitsForItsLimit(sessionId: string, behindAPerson?: boolean): string | null
}

export class WaitsStaleAndLevels {
  constructor(private readonly host: WaitsStaleAndLevelsHost) {}

  /**
   * ⚑ **Why words held for this conversation wait for its reopen on the current sign-in**, in an
   * agent's words ({@link A_REOPEN_WAITS_FOR}) — or `null`: they wait for nothing of the kind. ⚑ For
   * a receipt that says a delivery is held: the conversation the words went to, as it stands now.
   */
  whyItWaitsForItsSignIn(sessionId: string): string | null {
    const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    if (session === null || session.itsSignInMovedOn !== true) return null
    // 🔴 **W4.172 · F095 — and a limit the current sign-in reached holds it after the reopen too**:
    // the reopen alone does not send it (W1 read *"goes in as it starts"* on words that waited).
    // ⚑ The reopen is not held for the limit ({@link flushQueued}), so only what follows it changes.
    const limit = this.host.whatItsLimitHolds(
      session.provider,
      true,
      this.host.limitAccountOf(session.id, this.host.now()),
    )
    const reopens = (waitsFor: keyof typeof A_REOPEN_WAITS_FOR): string => {
      const { reopens: when, then, sooner } = A_REOPEN_WAITS_FOR[waitsFor]
      const first = limit === null ? `${when}${then ?? ''}.` : `${when}.`
      const said = [theSignInChanged(session.provider), first]
      if (sooner !== undefined) said.push(sooner)
      if (limit !== null) said.push(limit)
      return said.join(' ')
    }
    if (session.reopeningOnTheCurrentSignIn === true) return reopens('nothing')
    // ⚑ Stopping for another reason, or nothing held: the held words go at its next start, and the
    // ordinary receipt says so.
    if (
      this.host.launches().closed ||
      this.host.itStoppedUnder(session) ||
      !this.host.aReopenIsOwedFor(session)
    ) {
      return null
    }
    const waitsFor = this.host.itsReopenDidNotHelp(session)
      ? 'a-person-to-reopen-it'
      : (this.host.whatAReopenWaitsFor(session) ?? 'nothing')
    return reopens(waitsFor)
  }

  /**
   * Why held words wait for sign-in, a person's answer or a provider usage reset.
   * Null means the conversation only needs to become free. `itsStopIsSaid` avoids repeating
   * a stop already shown beside the holder's card in `list_tasks`.
   */
  whyWhatIsHeldWaits(sessionId: string, itsStopIsSaid = false): string | null {
    if (this.host.paused()) return 'The person paused all work, so it waits until they resume.'
    return (
      this.whyItWaitsForItsSignIn(sessionId) ??
      this.whyItWaitsForAPerson(sessionId, itsStopIsSaid) ??
      this.host.whyItWaitsForItsLimit(sessionId)
    )
  }

  /**
   * ⚑ **The pieces whose answer is held for this conversation and has not yet gone into one of its
   * turns** — a reply queued while it is busy: `list_tasks` lists those whole, since their giver has
   * not read them. ⛔ Nothing once the words have gone in, and nothing for a conversation that is not
   * running: what is kept for its next start goes in as it starts.
   */
  answersHeldFor(sessionId: string): ReadonlySet<string> {
    const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    return new Set(
      (session?.mailbox ?? []).flatMap((held) => {
        const answer = theAnswerItCarries(held.authorship)
        return answer === null ? [] : [answer.piece]
      }),
    )
  }

  /**
   * ⚑ **Words held for a conversation whose turn is stopped on a person's answer**, in an agent's
   * words: what it asks, since when, and that nothing sent to it goes in until the person answers
   * under Waiting on you. ⛔ Nothing an agent can do ends the wait: an interrupt is refused while a
   * person is being asked (`a-person-is-being-asked`). ⚑ At its provider's usage limit too, it waits
   * for both, and both are said. ⚑ Only where something the app or an agent sent is held there, as
   * for the limit ({@link whyItWaitsForItsLimit}).
   */
  private whyItWaitsForAPerson(sessionId: string, itsStopIsSaid: boolean): string | null {
    const id = this.host.theOneInItsPlace(sessionId)
    const session = this.host.slots().get(id)?.session ?? null
    if (session === null || session.mailbox.every(aPersonsOwn)) return null
    const stopped = this.whatItIsStoppedOn(id)
    if (stopped === null) return null
    const limit = this.host.whyItWaitsForItsLimit(sessionId, true)
    if (itsStopIsSaid) return limit
    const stop =
      `Its turn is stopped until a person answers ${stopped.asks}, asked at ` +
      `${clockTimeFrom(stopped.since, stopped.readAt)}, under Waiting on you: nothing sent to it ` +
      'goes in until then.'
    return limit === null ? stop : `${stop} ${limit}`
  }

  /**
   * ⚑ **What a running conversation's turn is stopped on until a person answers it** — the newest
   * open request its PROVIDER raised that went to a person (a permission is always a person's; a
   * question is, when it could not travel), read off the routings its state reads
   * ({@link whoOwesIt}), and said by its own row ({@link whatTheRequestAsks}) — or `null`.
   * ⚑ A request this app raised (`ask_question`) holds no turn: its asker goes on.
   * ⚑ Nothing, while a request its provider raised that went to another conversation stands: the
   * turn waits on that one too, and its answer goes straight in.
   */
  whatItIsStoppedOn(
    sessionId: string,
    ledger?: ItsLedger,
    permissionOnly = false,
  ): StoppedOnAPerson | null {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined || onItsWayOut(slot)) return null
    if (slot.session?.handle.status() !== 'waiting_permission') return null
    const { routings, raised } =
      ledger ?? this.host.oneLedgerReadPerAnswer(rowsUnreadOnce())(sessionId)
    const parking = routings.filter(
      (one) => REQUEST_IS_OPEN[one.state] && raised.get(one.requestId)?.raisedBy !== 'this-app',
    )
    if (parking.some((one) => one.went.to !== 'a-person')) return null
    const newest = parking.at(-1)
    if (newest === undefined) return null
    const asks = this.whatTheRequestAsks(sessionId, newest.requestId, permissionOnly)
    return asks === null ? null : { asks, since: newest.at, readAt: this.host.now() }
  }

  /**
   * ⚑ **What one request a provider raised asks, as a noun phrase** — *its request to use Bash
   * (npm test)*, *its question “Which region?”* — from its own row, the newest of its type: the one
   * the turn is stopped on, which nothing after it in the ledger can be. ⚑ Its row's words, cut to
   * one line: the card a person answers holds the whole of it.
   */
  private whatTheRequestAsks(
    sessionId: string,
    requestId: string,
    permissionOnly: boolean,
  ): string | null {
    const oneLine = (text: string): string => {
      const line = text.split('\n')[0]?.trim() ?? ''
      return line.length > ASKS_SAID_CHARS
        ? `${line.slice(0, this.host.headOf(line, ASKS_SAID_CHARS - 1))}…`
        : line
    }
    const asked = this.host.deps().store.newestOfType?.(sessionId, 'permission_request')?.event
    if (asked?.type === 'permission_request' && asked.id === requestId) {
      const what = oneLine(asked.summary ?? asked.detail)
      return what === '' || what === asked.action
        ? `its request to use ${asked.action}`
        : `its request to use ${asked.action} (${what})`
    }
    if (permissionOnly) return null
    const question = this.host.deps().store.newestOfType?.(sessionId, 'user_input_request')?.event
    if (question?.type === 'user_input_request' && question.id === requestId) {
      const what = oneLine(question.prompt)
      return what === '' ? 'its question' : `its question “${what}”`
    }
    return 'what it asked'
  }

  /**
   * 🔴 **Is this session still the LIFE the app is running under its id?** (293 §3, from 289 rank 2)
   *
   * ## ⛔ The finding: a timed-out pump could write into the next life of the same session
   *
   * {@link tearDown} stops waiting for `session.pump` after {@link closeDrainTimeoutMs} and
   * finalizes anyway — deliberately, since 051, because a provider that will not drain must not hang
   * the quit. {@link runFinalize} then deletes the slot. ⛔ **But the pump is still inside its
   * `for await`**, and {@link deliver} checked neither of those things. So:
   *
   * > An old handle's close and process-exit receipt settle, but its iterator is held past the drain
   * > timeout with one buffered event. Finalization removes the old slot and the user reopens the
   * > recorded id; the new handle begins at ordinal N — {@link resumeSession} snapshots
   * > `store.nextOrdinal`. The old iterator then yields at ordinal N too.
   *
   * ⛔ **Both outcomes are wrong and they are wrong in different directions.** If the stale append
   * wins, the new life's first event violates `unique(session_id, generation, ordinal)`,
   * {@link record} marks the session as no longer being recorded, and every later durable event of a
   * conversation the user is actively having is dropped. If the new append wins, **closed-provider
   * content is delivered into a reopened conversation** — a real message from a session the app
   * already said was over.
   *
   * ⚑ **Two facts, and the second is not redundant.** `finalizing` is the fence for the timeout
   * path, which is the reachable one. The slot identity is the fence for anything that replaces a
   * life without going through it: {@link register} already refuses to complete a reservation whose
   * slot has moved on, and this is the same rule applied to the events rather than to the handle.
   */
  isCurrentLife(session: HostedSession): boolean {
    return session.finalizing === null && this.host.slots().get(session.id)?.session === session
  }

  /**
   * Say once that a life this app has put away is still producing (293 §3).
   *
   * ⚠️ **Once per session, not once per event.** The shape this exists for is an iterator nobody can
   * stop; a warning per yield would be a log flood describing one condition.
   */
  noteStaleEvent(session: HostedSession): void {
    if (session.staleEventReported) return
    session.staleEventReported = true
    console.warn(
      `runtime session ${session.id}: an event arrived after this life was finalized — ` +
        'dropping it rather than writing it into the conversation that holds the id now',
    )
  }

  /**
   * ⚑ **D-017 · R11 — what runs in the background, as the provider states it** — see
   * {@link HostedSession.background}. ⚑ What is scheduled is read after the row is written
   * ({@link sayWhatIsScheduled}).
   */
  takeTheLevels(session: HostedSession, event: RuntimeEvent): void {
    if (event.type === 'tool_call' && event.summary !== '') {
      session.toolCallsNamed.set(event.id, { name: event.name, text: event.summary })
      if (session.toolCallsNamed.size > TOOL_CALLS_REMEMBERED) {
        const oldest = session.toolCallsNamed.keys().next().value
        if (oldest !== undefined) session.toolCallsNamed.delete(oldest)
      }
    }
    if (event.type === 'background_work' && event.running !== undefined) {
      const previous = session.background.running
      session.background = {
        running: event.running.map((row) => {
          // ⚑ The call's own words, else what this row was already known to be running (`251`).
          const command =
            (row.toolCallId === undefined
              ? undefined
              : session.toolCallsNamed.get(row.toolCallId)) ??
            previous.find((one) => one.id === row.id)?.command
          return command === undefined ? { ...row } : { ...row, command }
        }),
        dropped: event.dropped ?? 0,
      }
    }
  }
}
