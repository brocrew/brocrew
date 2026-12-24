import type { McpServerAsked, McpServerRequestOutcome } from './host-command-contracts'
import { type ToolRefusal, AGENT_TOOL_SERVER } from '../agent-tools'
import { foldProfileName } from '../../../shared/identity'
import {
  A_PERSON_DID_IT,
  ServerNotReached,
  ITS_ASKER_IS_STARTING,
  ANSWERED_FIRST,
  takenDownSays,
  THE_ASKER_WAS_NOT_TOLD,
  type RequestSettled,
  TOLD_ABOUT_A_SERVER_REQUEST,
} from './server-requests'
import { newMcpServerRequestId } from '../../ids'
import type {
  AnswerAck,
  RuntimeEventMessage,
  RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import {
  type ExternalMcpServerReach,
  type ExternalMcpServerRow,
  externalMcpNameRefusal,
  externalMcpUrlRefusal,
  theAddressOf,
} from '../../../shared/external-mcp'
import {
  type McpServerRequestWaiting,
  MCP_SERVER_REQUEST_TOLD,
  theToolsItOffered,
  type McpServerRequestEnding,
} from '../../../shared/mcp-server-requests'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { discoverExternalMcpTools } from '@brobot2/runtime'
import { type Caller, whoDidIt } from '../conversation-caller'
import type { ActedBy } from '../../../shared/who-did-it'
import type {
  McpServerRequestSettledEvent,
  MailboxKind,
  McpServerRequestedEvent,
} from '../../../shared/conversation-events'
import type { HostedSession, ItsToolsMoved } from './hosted-session'
import type { SessionSlot } from './session-slot'
import type { WhereHeldWordsWait } from './deliveries'
import type { GivingConversation, HeldPiece } from '../spawn-rails'
import type { FactsAQueueCarries } from '../message-records'
import type { SessionStore } from '../../db/session-store'
import {
  type McpServerBook,
  type RequestApproval,
  type SettledRowAppended,
  type TheAsker,
  createSqliteMcpServerBook,
  type McpServerStore,
} from '../../database/index'

/** What the server-request commands reach in RuntimeHost, each read only when called. */
interface ServerRequestHost {
  runningAs(sessionId: string): GivingConversation | null
  slotOf(sessionId: string): SessionSlot | undefined
  heldBy(conversation: string): readonly HeldPiece[]
  publishOurs(session: HostedSession, event: McpServerRequestedEvent): void
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  stateMayHaveMoved(conversation: string): void
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  theOneInItsPlace(sessionId: string): string
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    kept: (where: WhereHeldWordsWait) => void,
  ): void
  keptStopped(sessionId: string): boolean
  runsNow(sessionId: string): boolean
  ensureRunning(sessionId: string, window: null): Promise<string>
  reopenForItsTools(conversation: string, told: ItsToolsMoved): boolean
  now(): number
}

/** An agent's request to register an external MCP server, and how a person's decision settles it. */
export class McpServerRequests {
  /** MCP server requests a press is deciding right now. */
  private readonly mcpServerRequestsBeingDecided = new Set<string>()

  /** What this door reads synchronously; every write goes through {@link book}, awaited. */
  private readonly store: Pick<
    SessionStore,
    | 'agentIdentityOf'
    | 'externalMcpServers'
    | 'mcpServerRequestMade'
    | 'mcpServerRequestsWaiting'
    | 'recordedOne'
  >
  private readonly book: McpServerBook

  constructor(
    deps: {
      readonly store: McpServerStore &
        Pick<SessionStore, 'agentIdentityOf' | 'mcpServerRequestMade' | 'recordedOne'>
    },
    private readonly host: ServerRequestHost,
  ) {
    this.store = deps.store
    this.book = createSqliteMcpServerBook(deps.store)
  }

  requestMcpServer(me: string, said: McpServerAsked): McpServerRequestOutcome {
    const no = (
      rail: ToolRefusal,
      detail: Readonly<Record<string, unknown>>,
    ): McpServerRequestOutcome => ({ ok: false, rail, detail })
    const caller = this.host.runningAs(me)
    const session = this.host.slotOf(me)?.session ?? null
    if (caller === null || session === null) {
      return no('malformed-request', {
        problems: ['this conversation is not running in this app, so nothing was asked'],
      })
    }
    const name = foldProfileName(said.name.trim())
    const url = new URL(said.url.trim()).href
    const servers = this.store.externalMcpServers()
    const there = servers.find((server) => theAddressOf(server.url) === theAddressOf(url))
    if (there !== undefined) {
      return no('server-already-registered', {
        name: there.name,
        ...(there.name === name ? {} : { address: url }),
      })
    }
    if (servers.some((server) => server.name === name)) {
      return no('server-already-registered', { name, differentServer: true })
    }
    let piece: { readonly piece: string; readonly label: string } | null = null
    if (said.piece !== null) {
      const named = said.piece
      const held = this.host.heldBy(me).find((one) => one.label === named || one.piece === named)
      if (held === undefined) {
        return no('malformed-request', {
          problems: [`piece names no piece of work you hold: ${named}`],
        })
      }
      piece = { piece: held.piece, label: held.label }
    }
    const requestId = newMcpServerRequestId()
    this.host.publishOurs(session, {
      type: 'mcp_server_requested',
      requestId,
      name,
      url,
      reaches: said.reaches,
      whoGetsIt: 'everyone',
      requestedBy: foldProfileName(caller.profileId),
      ...(piece === null ? {} : piece),
    })
    return { ok: true, requestId }
  }

  /** Register after validating the namespace and checking that the endpoint speaks MCP. */
  async registerExternalMcpServer(said: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow> {
    const name = said.name.trim()
    const url = said.url.trim()
    await this.whatAServerOffers(name, url)
    const row = await this.book.registerExternalMcpServer({ name, url, reach: said.reach })
    if (row === null) {
      throw new Error(
        `There is already a server called ${foldProfileName(name)}. ` +
          `Remove it first, or register this one under another name.`,
      )
    }
    await this.takeDownTheRequestsFor(row.name)
    return row
  }

  private async takeDownTheRequestsFor(name: string): Promise<void> {
    let waiting: readonly McpServerRequestWaiting[]
    try {
      waiting = this.store.mcpServerRequestsWaiting()
    } catch (error) {
      console.warn(
        `runtime host registered ${name} but could not read the requests it takes down: ${errorMessage(error)}`,
      )
      return
    }
    for (const one of waiting) {
      if (foldProfileName(one.requested.name) !== foldProfileName(name)) continue
      const { requestId } = one.requested
      const told = MCP_SERVER_REQUEST_TOLD.superseded(requestId, name)
      const couldNot = (error: unknown): void => {
        console.warn(
          `runtime host registered ${name} but could not take down request ${requestId}: ${errorMessage(error)}`,
        )
      }
      try {
        if ((await this.settleNow(one, 'superseded', A_PERSON_DID_IT, {}, told)).is !== 'starting')
          continue
      } catch (error) {
        couldNot(error)
        continue
      }
      // Once its start has arrived, and only while the name is still registered: the person may
      // have removed it meanwhile.
      void this.untilItsAskerHasArrived(one.conversation)
        .then(async (arrived) => {
          if (!arrived) {
            couldNot('the conversation that asked is still starting')
            return
          }
          if (this.itsNameIsRegistered(name))
            await this.settleNow(one, 'superseded', A_PERSON_DID_IT, {}, told)
        })
        .catch(couldNot)
    }
  }

  /**
   * What a server offers, once its name and address pass the rules — the network call a
   * registration makes before it writes anything, the Add form's and an approval's alike.
   */
  private async whatAServerOffers(name: string, url: string): Promise<readonly string[]> {
    const badName = externalMcpNameRefusal(name, AGENT_TOOL_SERVER)
    if (badName !== null) throw new Error(badName)
    const badUrl = externalMcpUrlRefusal(url)
    if (badUrl !== null) throw new Error(badUrl)
    try {
      return await discoverExternalMcpTools(url)
    } catch (error) {
      throw new ServerNotReached(url, error)
    }
  }

  async decideMcpServerRequest(
    requestId: string,
    approve: boolean,
    by: Caller,
  ): Promise<AnswerAck> {
    const waiting = this.mcpServerRequestWaiting(requestId)
    if (waiting === null) return this.noLongerWaiting(requestId)
    if (this.mcpServerRequestsBeingDecided.has(requestId)) {
      return {
        outcome: 'refused',
        reason: 'that request is being decided right now, so this press did nothing',
        stillOpen: true,
      }
    }
    const asked = waiting.requested
    const actor = whoDidIt(by)
    this.mcpServerRequestsBeingDecided.add(requestId)
    try {
      if (!approve) {
        return await this.endARequest(
          waiting,
          'refused',
          actor,
          {},
          MCP_SERVER_REQUEST_TOLD.refused(requestId, asked.name, asked.url),
          { outcome: 'taken', reason: 'Refused. Nothing was registered.' },
        )
      }
      const couldNotRegister = (why: string): Promise<AnswerAck> =>
        this.endARequest(
          waiting,
          'could-not-register',
          actor,
          { why },
          MCP_SERVER_REQUEST_TOLD.couldNotRegister(requestId, asked.name, why),
          { outcome: 'refused', reason: `Could not register: ${why}`, stillOpen: false },
        )
      // A name the person registered meanwhile ends it before anything is asked of the address.
      const takenFirst = await this.ifItsNameIsTaken(waiting)
      if (takenFirst !== null) return takenFirst
      let offered: readonly string[]
      try {
        offered = await this.whatAServerOffers(asked.name, asked.url)
      } catch (error) {
        if (error instanceof ServerNotReached) {
          const endedMeanwhile = this.endedOrTakenDownNow(waiting)
          if (endedMeanwhile !== null) return await endedMeanwhile
          return {
            outcome: 'refused',
            reason: error.message,
            stillOpen: true,
          }
        }
        return await couldNotRegister(errorMessage(error))
      }
      if (!(await this.untilItsAskerHasArrived(waiting.conversation))) return ITS_ASKER_IS_STARTING
      const done = await this.commitAnApproval(waiting, offered, actor)
      if (done.is === 'gone') return this.noLongerWaiting(requestId)
      if (done.is === 'starting') return ITS_ASKER_IS_STARTING
      // What the transaction found is still so: these end it with only the store's command awaited.
      if (done.is === 'taken') {
        return this.answerAnEnding(
          await this.settleNow(
            waiting,
            'could-not-register',
            actor,
            { why: done.why },
            MCP_SERVER_REQUEST_TOLD.couldNotRegister(requestId, asked.name, done.why),
          ),
          { outcome: 'refused', reason: `Could not register: ${done.why}`, stillOpen: false },
          asked,
        )
      }
      if (done.is === 'superseded') {
        return this.answerAnEnding(
          await this.settleNow(
            waiting,
            'superseded',
            A_PERSON_DID_IT,
            {},
            MCP_SERVER_REQUEST_TOLD.superseded(requestId, asked.name),
          ),
          takenDownSays(asked.name),
          asked,
        )
      }
      return this.answerAnApproval(waiting, done, offered)
    } catch (error) {
      return {
        outcome: 'refused',
        reason: `BroCrew could not record that decision, so nothing changed: ${errorMessage(error)}. ${approve ? 'Press it again, or refuse it.' : 'Press it again.'}`,
        stillOpen: true,
      }
    } finally {
      this.mcpServerRequestsBeingDecided.delete(requestId)
    }
  }

  private noLongerWaiting(requestId: string): AnswerAck {
    const made = this.store.mcpServerRequestMade(requestId)
    if (made === null) {
      return {
        outcome: 'refused',
        reason: 'there is no request waiting by that name, so nothing was registered',
        stillOpen: false,
      }
    }
    return made.ending === 'superseded' ? takenDownSays(made.name) : ANSWERED_FIRST
  }

  private endedOrTakenDownNow(
    waiting: McpServerRequestWaiting,
  ): AnswerAck | Promise<AnswerAck> | null {
    const { requestId, name } = waiting.requested
    if (!this.stillWaiting(requestId)) return this.noLongerWaiting(requestId)
    if (!this.itsNameIsRegistered(name)) return null
    return this.settleNow(
      waiting,
      'superseded',
      A_PERSON_DID_IT,
      {},
      MCP_SERVER_REQUEST_TOLD.superseded(requestId, name),
    ).then((settled) => this.answerAnEnding(settled, takenDownSays(name), waiting.requested))
  }

  private async ifItsNameIsTaken(waiting: McpServerRequestWaiting): Promise<AnswerAck | null> {
    if (!this.itsNameIsRegistered(waiting.requested.name)) return null
    if (!(await this.untilItsAskerHasArrived(waiting.conversation))) return ITS_ASKER_IS_STARTING
    return this.endedOrTakenDownNow(waiting)
  }

  /**
   * The press's answer once an approval is committed. The decision stands whatever telling it
   * does, so nothing here throws.
   */
  private answerAnApproval(
    waiting: McpServerRequestWaiting,
    done: Extract<RequestApproval, { is: 'approved' }>,
    offered: readonly string[],
  ): AnswerAck {
    try {
      this.host.theWorldMoved('agents')
    } catch (error) {
      console.warn(`runtime host could not announce ${done.row.name}: ${errorMessage(error)}`)
    }
    let told = false
    try {
      told = this.tellTheAskerItWasApproved(waiting, done.row, offered)
    } catch (error) {
      console.warn(
        `runtime host registered ${done.row.name} but could not tell the conversation that asked: ${errorMessage(error)}`,
      )
    }
    const registered = `Registered. It offers: ${theToolsItOffered(offered)}.`
    return {
      outcome: 'taken',
      reason: `${registered}${told ? '' : ` ${THE_ASKER_WAS_NOT_TOLD}`}`,
    }
  }

  /**
   * End a request without registering it ({@link settleARequest}), and answer the press with
   * `says` once it has ended.
   */
  private async endARequest(
    waiting: McpServerRequestWaiting,
    ending: Exclude<McpServerRequestEnding, 'approved'>,
    by: ActedBy,
    said: Pick<McpServerRequestSettledEvent, 'why'>,
    told: string,
    says: AnswerAck,
  ): Promise<AnswerAck> {
    return this.answerAnEnding(
      await this.settleARequest(waiting, ending, by, said, told),
      says,
      waiting.requested,
    )
  }

  private answerAnEnding(
    ended: RequestSettled,
    says: AnswerAck,
    requested: Pick<McpServerRequestedEvent, 'requestId' | 'name'>,
  ): AnswerAck {
    if (ended.is === 'starting') return ITS_ASKER_IS_STARTING
    if (ended.is === 'gone') return this.noLongerWaiting(requested.requestId)
    const answer = ended.as === 'superseded' ? takenDownSays(requested.name) : says
    if (ended.told) return answer
    return { ...answer, reason: `${answer.reason ?? ''} ${THE_ASKER_WAS_NOT_TOLD}`.trim() }
  }

  private async commitAnApproval(
    waiting: McpServerRequestWaiting,
    offered: readonly string[],
    by: ActedBy,
  ): Promise<RequestApproval> {
    const asked = waiting.requested
    const { asker, session } = this.theAsker(waiting.conversation)
    const done = await this.book.approveARequest({
      requestId: asked.requestId,
      name: asked.name,
      url: asked.url,
      offered,
      by,
      at: this.host.now(),
      asker,
      onAppended: (appended) =>
        this.onceItIsSettled(asked.requestId, this.toShow(waiting.conversation, session, appended)),
    })
    return done
  }

  /** Whether the store still reads this request as waiting. */
  private stillWaiting(requestId: string): boolean {
    return this.store
      .mcpServerRequestsWaiting()
      .some((one) => one.requested.requestId === requestId)
  }

  /** One MCP server request still waiting, by its id, or `null`. */
  private mcpServerRequestWaiting(requestId: string): McpServerRequestWaiting | null {
    return (
      this.store.mcpServerRequestsWaiting().find((one) => one.requested.requestId === requestId) ??
      null
    )
  }

  private async untilItsAskerHasArrived(conversation: string): Promise<boolean> {
    for (let waited = 0; waited < 3; waited += 1) {
      const slot = this.host.slotOf(conversation)
      if (slot === undefined || slot.session !== null) return true
      await slot.arrived
    }
    const slot = this.host.slotOf(conversation)
    return slot === undefined || slot.session !== null
  }

  /** {@link settleNow}, once a start of the asking conversation under way has arrived. */
  private async settleARequest(
    waiting: McpServerRequestWaiting,
    ending: Exclude<McpServerRequestEnding, 'approved'>,
    by: ActedBy,
    said: Pick<McpServerRequestSettledEvent, 'why'>,
    told: string,
  ): Promise<RequestSettled> {
    if (!(await this.untilItsAskerHasArrived(waiting.conversation))) return { is: 'starting' }
    return this.settleNow(waiting, ending, by, said, told)
  }

  private async settleNow(
    waiting: McpServerRequestWaiting,
    ending: Exclude<McpServerRequestEnding, 'approved'>,
    by: ActedBy,
    said: Pick<McpServerRequestSettledEvent, 'why'>,
    told: string,
  ): Promise<RequestSettled> {
    const { requestId, name } = waiting.requested
    const { asker, session } = this.theAsker(waiting.conversation)
    const settled = await this.book.settleARequest({
      requestId,
      name,
      ending,
      by,
      said,
      supersededBy: A_PERSON_DID_IT,
      at: this.host.now(),
      asker,
      onAppended: (appended) =>
        this.onceItIsSettled(requestId, this.toShow(waiting.conversation, session, appended)),
    })
    if (settled.is !== 'settled') return settled
    const words = settled.as === ending ? told : MCP_SERVER_REQUEST_TOLD.superseded(requestId, name)
    return { is: 'settled', as: settled.as, told: this.tellTheAsker(waiting.conversation, words) }
  }

  /** Whether a server by this name is registered. */
  private itsNameIsRegistered(name: string): boolean {
    const folded = foldProfileName(name)
    return this.store.externalMcpServers().some((one) => foldProfileName(one.name) === folded)
  }

  /**
   * What follows a request's settled row once its transaction has committed. The decision stands
   * whatever happens here, so a failure is only warned.
   */
  private onceItIsSettled(requestId: string, after: (() => void) | null): void {
    try {
      after?.()
    } catch (error) {
      console.warn(
        `runtime host settled MCP server request ${requestId} but could not show it: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * What a command appending to the asking conversation's ledger needs to know about it: whether a
   * start under way holds its first ordinal, and the running session's next ordinal.
   */
  private theAsker(conversation: string): { asker: TheAsker; session: HostedSession | null } {
    const slot = this.host.slotOf(conversation)
    const session = slot?.session ?? null
    return {
      asker: {
        conversation,
        starting: slot !== undefined && session === null,
        runsFrom: session === null ? null : session.ordinal,
      },
      session,
    }
  }

  private toShow(
    conversation: string,
    session: HostedSession | null,
    appended: SettledRowAppended,
  ): () => void {
    const message: RuntimeEventMessage = {
      sessionId: conversation,
      ordinal: appended.ordinal,
      at: appended.at,
      event: appended.event,
    }
    return () => {
      if (session === null) {
        this.host.showTheWindowsLookingAt(conversation, message)
        this.host.stateMayHaveMoved(conversation)
        return
      }
      session.ordinal = Math.max(session.ordinal, appended.ordinal + 1)
      this.host.emitOurs(session, message)
    }
  }

  tellTheAsker(conversation: string, text: string): boolean {
    let asker = conversation
    try {
      asker = this.host.theOneInItsPlace(conversation)
      const kept = { nowhere: false }
      this.host.holdUntilItStarts(asker, text, TOLD_ABOUT_A_SERVER_REQUEST, 'notice', (where) => {
        if (where === 'nowhere') kept.nowhere = true
      })
      if (kept.nowhere) return false
    } catch (error) {
      console.warn(
        `runtime host could not tell ${asker} how its MCP server request ended: ${errorMessage(error)}`,
      )
      return false
    }
    const notStarted = (error: unknown): void => {
      console.warn(
        `runtime host could not start ${asker} to tell it how its MCP server request ended: ${errorMessage(error)}`,
      )
    }
    // The words are held from here, whatever becomes of the start.
    try {
      if (!this.host.keptStopped(asker) && !this.host.runsNow(asker)) {
        void this.host.ensureRunning(asker, null).catch(notStarted)
      }
    } catch (error) {
      notStarted(error)
    }
    return true
  }

  private tellTheAskerItWasApproved(
    waiting: McpServerRequestWaiting,
    row: ExternalMcpServerRow,
    offered: readonly string[],
  ): boolean {
    const { requestId } = waiting.requested
    const forWhom = 'every agent'
    const asker = this.host.theOneInItsPlace(waiting.conversation)
    const profile = this.store.recordedOne(asker)?.profileId ?? null
    const itsProfileGetsIt =
      profile !== null && this.store.externalMcpServers().some((server) => server.name === row.name)
    if (!itsProfileGetsIt) {
      return this.tellTheAsker(
        asker,
        MCP_SERVER_REQUEST_TOLD.approvedNotHere(requestId, row.name, forWhom),
      )
    }
    return this.host.reopenForItsTools(asker, {
      reopened: MCP_SERVER_REQUEST_TOLD.approvedAndReopened(
        requestId,
        row.name,
        row.url,
        forWhom,
        offered,
      ),
      notReopened: (because) =>
        MCP_SERVER_REQUEST_TOLD.approvedNotReopened(
          requestId,
          row.name,
          row.url,
          forWhom,
          offered,
          because,
        ),
    })
  }

  removeExternalMcpServer(serverId: string): Promise<boolean> {
    return this.book.removeExternalMcpServer(serverId)
  }
}
