import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'
import type { LastReported } from '../../../shared/who-called-whom'
import { handBackTheMainProcess } from './answer-reads'
import { providerDefinitions } from '../../providers/index'
import { CONTEXT_LOOKBACK_ROWS } from './conversation-inspection'
import type { AgentCard } from '../agent-directory'
import type { LedgerWalk } from '../../../shared/question-contracts'
import {
  type WorkspaceReading,
  type WhatNeedsAPerson,
  countedTogether,
} from '../../../shared/workspace-reading'
import type { WhatARestartWouldStopIn } from '../../../shared/updates'
import type { WhatIsBeingDone, ConversationAtWork } from '../../../shared/what-is-being-done'
import type {
  WhatEachConversationIsWaitingOn,
  ConversationWaiting,
} from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import {
  listsWaitingOnAPerson,
  readOrSkip,
  ledgersSkippedOf,
  type ForestedConversation,
} from '../../db/session-store'
import {
  type ForestListingAsked,
  WindowReadUnavailable,
  type ForestFirstRead,
  readTheForestFirst,
  listedInOrder,
} from '../../database/index'
import {
  theWaitAConversationIsIn,
  composeWhatEachPieceIsWaitingOn,
} from '../../../shared/task-wait-vocabulary'
import { whereTheWorkItHoldsStands } from '../../../shared/piece-called'
import type {
  ForestTask,
  ForestNode,
  NamedConversation,
  ForestScope,
  ForestReading,
  ForestNodesPage,
} from '../../../shared/the-whole-forest'
import type { HostedSession } from './hosted-session'
import type { WorkspaceReadsHost } from './workspace-reads-host'

export class WorkspaceReads {
  constructor(private readonly host: WorkspaceReadsHost) {}

  lastReportedOf(conversations: Iterable<string>): Record<string, LastReported> {
    const reported: Record<string, LastReported> = {}
    for (const conversation of conversations) {
      const runsOn = this.host.deps().store.whatItRunsOn(conversation)
      if (runsOn === null) continue
      reported[conversation] = {
        ...(runsOn.reportedModel !== null
          ? { model: runsOn.reportedModel, modelFrom: 'its-provider' as const }
          : runsOn.model !== null
            ? { model: runsOn.model, modelFrom: 'its-setting' as const }
            : { model: null, modelFrom: null }),
        ...(runsOn.reportedEffort !== null
          ? { effort: runsOn.reportedEffort, effortFrom: 'its-provider' as const }
          : runsOn.reasoningEffort !== null
            ? { effort: runsOn.reasoningEffort, effortFrom: 'its-setting' as const }
            : { effort: null, effortFrom: null }),
        context: this.lastContextOf(conversation),
      }
    }
    return reported
  }

  async recordWhatTheOlderOnesRan(): Promise<{ recorded: number; noRecordLeft: number }> {
    let recorded = 0
    let noRecordLeft = 0
    await handBackTheMainProcess()
    for (const one of this.host.deps().store.recorded()) {
      if (this.host.launches().closed) break
      const readEarlierModel = providerDefinitions[one.provider].transcripts.readEarlierModel
      if (readEarlierModel === undefined || one.adoptedAt !== null) continue
      const runsOn = this.host.deps().store.whatItRunsOn(one.sessionId)
      if (runsOn === null || runsOn.reportedModel !== null || runsOn.model !== null) continue
      const row = this.host.deps().store.find(one.sessionId)
      if (row === null || this.host.slots().has(one.sessionId)) continue
      // A conversation on a server keeps its transcript there, so none of it is read on this Mac.
      const home = this.host.providerHomeFor(row)
      if (home === null) continue
      const model = ((): string | null => {
        try {
          const found = this.host.deps().nativeTranscriptPath(one.provider, home, row.ref)
          return found !== null ? readEarlierModel(home, found) : null
        } catch {
          return null
        }
      })()
      if (model === null) noRecordLeft += 1
      else if (await this.host.settingRows().keepAnEarlierReport(one.sessionId, model))
        recorded += 1
      await handBackTheMainProcess()
    }
    if (recorded > 0 && !this.host.launches().closed) this.host.theWorldMoved('conversations')
    return { recorded, noRecordLeft }
  }

  private lastContextOf(conversation: string): LastReported['context'] {
    const through = this.host.deps().store.nextOrdinal(conversation)
    const kept = this.host.contextAsLastRead().get(conversation)
    if (kept !== undefined && kept.through === through) return kept.context
    const floor = Math.max(0, through - CONTEXT_LOOKBACK_ROWS)
    const since =
      kept !== undefined && kept.through < through && kept.through >= floor ? kept : null
    const row =
      this.host
        .deps()
        .store.newestOfType?.(
          conversation,
          'context_reading',
          Number.MAX_SAFE_INTEGER,
          since?.through ?? floor,
        ) ?? null
    const context =
      row?.event.type === 'context_reading'
        ? { reading: row.event.reading, at: row.at }
        : (since?.context ?? null)
    this.host.contextAsLastRead().set(conversation, { through, context })
    return context
  }

  contextSizeOf(conversation: string): AgentCard['context'] {
    try {
      const reading = this.lastContextOf(conversation)?.reading
      if (reading?.kind === 'proportional') {
        return {
          used: reading.used,
          window: reading.window,
          ...(reading.windowSource === undefined ? {} : { windowSource: reading.windowSource }),
          percentUsed: Math.round((100 * reading.used) / reading.window),
        }
      }
      return reading?.kind === 'tokens'
        ? { used: reading.used, window: null, percentUsed: null }
        : null
    } catch {
      return null
    }
  }

  /** `walk` without the rows of archived conversations, which a person's lists leave out. */
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row> {
    return {
      ...walk,
      rows: walk.rows.filter((row) => !this.host.archived().has(conversationOf(row))),
    }
  }

  readWorkspace(): WorkspaceReading {
    return this.readWorkspaceWithAttention().reading
  }

  readWorkspaceWithAttention(): {
    readonly reading: WorkspaceReading
    readonly requests: readonly DesktopAttentionTarget[]
  } {
    // One reading per version of the person's queue; a short one is composed again.
    return this.host.forAPerson(
      'readWorkspace',
      () => this.readWorkspaceComposed(),
      ({ reading }) => reading.needsYou.counted === 'in-full',
    )
  }

  private readWorkspaceComposed() {
    const waiting = listsWaitingOnAPerson(this.host.deps().store)
    const needsAPerson = {
      'a-question': this.shown(waiting.questions, (row) => row.askedBy),
      'a-decision': this.shown(waiting.decisions, (row) => row.askedBy),
      'an-instruction-ask': this.host.instructionAsksNow(),
      // The agents' requests to register an MCP server, the read *Waiting on you* draws.
      'a-server-request': this.host.mcpServerRequestsNow(),
    } satisfies Record<WhatNeedsAPerson, LedgerWalk<unknown> | readonly unknown[]>
    const waitingByConversation = new Map<string, number>()
    for (const id of [
      ...needsAPerson['a-question'].rows.map((row) => row.askedBy),
      ...needsAPerson['a-decision'].rows.map((row) => row.askedBy),
      ...needsAPerson['an-instruction-ask'].map((row) => row.conversation),
      ...needsAPerson['a-server-request'].map((row) => row.conversation),
    ]) {
      waitingByConversation.set(id, (waitingByConversation.get(id) ?? 0) + 1)
    }
    return {
      reading: {
        needsYou: countedTogether(Object.values(needsAPerson)),
        waitingByConversation: Object.fromEntries(waitingByConversation),
        readAt: Date.now(),
      },
      requests: [
        ...needsAPerson['a-question'].rows.map(({ askedBy, requestId }) => ({
          kind: 'question' as const,
          conversation: askedBy,
          id: requestId,
        })),
        ...needsAPerson['a-decision'].rows.map(({ askedBy, requestId }) => ({
          kind: 'approval' as const,
          conversation: askedBy,
          id: requestId,
        })),
        ...needsAPerson['an-instruction-ask'].map(({ conversation, asked }) => ({
          kind: 'instruction' as const,
          conversation,
          id: asked.askId,
        })),
        ...needsAPerson['a-server-request'].map(({ conversation, requested }) => ({
          kind: 'server' as const,
          conversation,
          id: requested.requestId,
        })),
      ],
    }
  }

  whatARestartWouldStop(): readonly WhatARestartWouldStopIn[] {
    const stopped: WhatARestartWouldStopIn[] = []
    const conversations = new Set([
      ...this.host.slots().keys(),
      ...this.host.startsInFlight().keys(),
      ...this.host.arrivals().keys(),
    ])
    for (const conversation of conversations) {
      const slot = this.host.slots().get(conversation)
      const session = slot?.session ?? null
      const status = session?.handle.status() ?? null
      const row: WhatARestartWouldStopIn = {
        conversation,
        name: this.host.whatToCallTheConversation(conversation),
        turnRunning: this.aTurnIsRunningIn(conversation),
        waitingOnAPerson: status === 'waiting_permission',
        heldMessages: session?.mailbox.length ?? 0,
        inTheBackground: session?.background.running.length ?? 0,
      }
      if (
        row.turnRunning ||
        row.waitingOnAPerson ||
        row.heldMessages > 0 ||
        row.inTheBackground > 0
      ) {
        stopped.push(row)
      }
    }
    return stopped
  }

  /**
   * Whether a turn is running in the conversation: it is starting, a message is arriving, its
   * provider is working, or a message is on its way into a turn.
   */
  private aTurnIsRunningIn(conversation: string): boolean {
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    return (
      this.host.startsInFlight().has(conversation) ||
      this.host.arrivals().has(conversation) ||
      (slot !== undefined && session === null) ||
      session?.handle.status() === 'working' ||
      (session !== null &&
        (session.turnOpened || session.flushing !== null || session.handingOver.length > 0))
    )
  }

  /** A turn is running in the conversation and it is not waiting on a person to answer. */
  private workingOnATurnNow(conversation: string): boolean {
    const status = this.host.slots().get(conversation)?.session?.handle.status() ?? null
    return this.aTurnIsRunningIn(conversation) && status !== 'waiting_permission'
  }

  private runningWithItsSession<Row>(
    row: (conversation: string, session: HostedSession) => Row[],
  ): Row[] {
    return [...this.host.slots().entries()].flatMap(([conversation, slot]): Row[] => {
      if (this.host.runningStateOf(conversation) === 'not-running') return []
      const session = slot.session
      if (session === null) return []
      return row(conversation, session)
    })
  }

  whatIsBeingDone(): WhatIsBeingDone {
    const conversations = this.runningWithItsSession(
      (conversation, session): ConversationAtWork[] => {
        return [
          {
            conversation,
            identity: session.profileId,
            ...session.beingDone.current,
            context: session.latestContext,
          },
        ]
      },
    )
    return { conversations, readAt: Date.now() }
  }

  whatEachConversationIsWaitingOn(): WhatEachConversationIsWaitingOn {
    return this.host.atTheListing('whatEachConversationIsWaitingOn', () =>
      this.whatEachConversationIsWaitingOnComposed(),
    )
  }

  private whatEachConversationIsWaitingOnComposed(): WhatEachConversationIsWaitingOn {
    const unread = rowsUnreadOnce()
    const ledger = this.host.oneStateLedgerReadPerAnswer(unread)
    const workOut = this.host.oneStateWorkOutReadPerAnswer(unread)
    const waiting = this.host.oneWaitReadPerAnswer(unread, ledger, workOut)
    const reads = this.host.cardReads()
    const conversations = this.runningWithItsSession(
      (conversation, session): ConversationWaiting[] => {
        const unreadable: ConversationWaiting = {
          conversation,
          identity: session.profileId,
          waiting: null,
          work: null,
          needsYou: false,
          waitingOnTheAnswerOf: null,
          waitingOnTheWorkOf: [],
        }
        return readOrSkip(conversation, unread.in(conversation), [unreadable], () => [
          {
            conversation,
            ...this.host.whatItIsOwed(
              conversation,
              reads,
              unread,
              ledger(conversation),
              workOut,
              waiting,
            ),
            identity: session.profileId,
            waiting: theWaitAConversationIsIn(waiting(conversation)),
            work: whereTheWorkItHoldsStands(
              composeWhatEachPieceIsWaitingOn(
                this.host.deps().store.piecesOwnedBy(conversation, unread),
                waiting,
              ),
              this.host.deps().store.rootOf(conversation) !== null,
            ),
          },
        ])
      },
    )
    return {
      conversations,
      readAt: Date.now(),
      rowsUnread: unread.count + reads.asksUnread,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * Adds what only this host's memory holds to each conversation node: whether this app runs it,
   * and where it stands in a replacement, each conversation named with whether `drawn` holds it.
   */
  private placedHere(
    rows: readonly (ForestedConversation | ForestTask)[],
    drawn: ReadonlySet<string>,
  ): ForestNode[] {
    // Who stands where comes from the replacements kept in memory, so it costs no read.
    const named = (conversation: string): NamedConversation =>
      drawn.has(conversation)
        ? { is: 'a-conversation', conversation }
        : { is: 'a-conversation-this-reading-did-not-draw', conversation }
    // Each stand-in with the ones it took the place of, built once per answer.
    const standsInFor = new Map<string, NamedConversation[]>()
    for (const old of this.host.replacedBy().keys()) {
      const now = this.theEndOf(old)
      if (now !== null) standsInFor.set(now, [...(standsInFor.get(now) ?? []), named(old)])
    }
    const inItsPlace = (conversation: string): NamedConversation | null => {
      const now = this.theEndOf(conversation)
      return now === null ? null : named(now)
    }
    return rows.map((row) =>
      row.node === 'a-task'
        ? row
        : {
            ...row,
            running: this.host.runningStateOf(row.conversation),
            standsInFor: standsInFor.get(row.conversation) ?? [],
            inItsPlace: inItsPlace(row.conversation),
          },
    )
  }

  /**
   * The end of a conversation's chain of replacements ({@link theOneInItsPlace}), or `null` for
   * none. A chain that loops, which only a hand-edited ledger makes, has no end.
   */
  private theEndOf(conversation: string): string | null {
    const now = this.host.theOneInItsPlace(conversation)
    return now === conversation || this.host.replacedBy().has(now) ? null : now
  }

  /**
   * One forest reading: the workspace in one window, or the whole top-level tree holding a
   * conversation. See {@link ForestReading}. Read in the window-read worker where there is one.
   */
  async forestReading(scope: ForestScope): Promise<ForestReading> {
    const hidden = [...this.host.archived().ids()]
    const present = new Set([
      ...this.host.slots().keys(),
      ...this.host.startsInFlight().keys(),
      ...this.host.arrivals().keys(),
    ])
    const asked = {
      scope,
      measuredFrom: this.host.now(),
      running: [...present].filter((conversation) => this.workingOnATurnNow(conversation)),
      hidden,
      insteadOf: [...this.host.replacedBy().keys()].flatMap((replaced): [string, string][] => {
        const standIn = this.theEndOf(replaced)
        return standIn === null ? [] : [[replaced, standIn]]
      }),
    } satisfies ForestListingAsked
    const first = await this.host.forestRead(
      { kind: 'forest', asked },
      (result) => {
        if (result.kind !== 'forest') throw new WindowReadUnavailable()
        return result as ForestFirstRead
      },
      () => readTheForestFirst(this.host.deps().store, asked),
    )
    const listed = new Set(listedInOrder(first.listing))
    return {
      scope,
      measuredFrom: asked.measuredFrom,
      counts: first.listing.counts,
      root: first.listing.root,
      members: { total: first.listing.total, admitted: first.listing.admitted },
      context: first.listing.context,
      behind: first.listing.behind,
      nodes: { ...first.nodes, rows: this.placedHere(first.nodes.rows, listed) },
      unfolded: first.unfolded,
      heldByNoAgent: first.heldByNoAgent,
      readAt: Date.now(),
    }
  }

  /**
   * A later page of a {@link forestReading}'s nodes, its parents and givers named as drawn when
   * that reading lists them: `drawn` is every conversation it lists.
   */
  async forestNodes(
    drawn: readonly string[],
    conversations: readonly string[],
  ): Promise<ForestNodesPage> {
    const hidden = [...this.host.archived().ids()]
    const page = await this.host.forestRead(
      { kind: 'forest-nodes', conversations: [...conversations], drawn: [...drawn], hidden },
      (result) => {
        if (result.kind !== 'forest-nodes') throw new WindowReadUnavailable()
        return result
      },
      () => this.host.deps().store.forestNodesOf(conversations, new Set(drawn), hidden),
    )
    return {
      nodes: { ...page.nodes, rows: this.placedHere(page.nodes.rows, new Set(drawn)) },
      gone: page.gone,
      readAt: Date.now(),
    }
  }
}
