import { A_REOPEN_WAITS_FOR, theSignInChanged, type WhatAReopenWaitsFor } from './reopens'
import { theAnswerItCarries } from '../../../shared/human-answer-contracts'
import { aPersonsOwn } from './whose-words'
import { clockTimeFrom } from '../../../shared/clock'
import type { ItsLedger } from '../work-records'
import type { StoppedOnAPerson } from '../agent-directory'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { HELD_UNTIL_THE_SERVER_SAYS } from './unsettled-sends'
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

  whyItWaitsForItsSignIn(sessionId: string): string | null {
    const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    if (session === null || session.itsSignInMovedOn !== true) return null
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

  whyWhatIsHeldWaits(sessionId: string, itsStopIsSaid = false): string | null {
    if (this.host.paused()) return 'The person paused all work, so it waits until they resume.'
    const held = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session?.mailbox
    if (held?.some(({ sentAs }) => sentAs !== undefined)) return HELD_UNTIL_THE_SERVER_SAYS
    return (
      this.whyItWaitsForItsSignIn(sessionId) ??
      this.whyItWaitsForAPerson(sessionId, itsStopIsSaid) ??
      this.host.whyItWaitsForItsLimit(sessionId)
    )
  }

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

  isCurrentLife(session: HostedSession): boolean {
    return session.finalizing === null && this.host.slots().get(session.id)?.session === session
  }

  noteStaleEvent(session: HostedSession): void {
    if (session.staleEventReported) return
    session.staleEventReported = true
    console.warn(
      `runtime session ${session.id}: an event arrived after this life was finalized — ` +
        'dropping it rather than writing it into the conversation that holds the id now',
    )
  }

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
