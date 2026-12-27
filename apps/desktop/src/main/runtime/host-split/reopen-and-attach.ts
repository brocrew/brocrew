import { onAServer, ProviderConnectionUnavailable } from '@brobot2/shared'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { type RuntimeEventSink, mayHandBack, mayClaim, mayControl } from '../conversation-caller'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import {
  type ResumedSession,
  type ConversationStartChoice,
  type HistoryWindow,
  type QueuedMessageDisclosure,
  type SessionHandover,
  type ProviderConfigInfo,
} from '../../../shared/runtime-ipc'
import { SessionUnavailable } from '../session-unavailable'
import {
  aRowADeliveryCanStart,
  type ThreadLeadRow,
  type LiveSessionRow,
} from '../../db/session-store'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { resolveReasoningEffort } from '@brobot2/runtime'
import { promptStartFor } from '../kept-prompt-start'
import { BUILT_IN_SKILLS_FAILURE } from '../../../shared/built-in-skills'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { externalMcpContext } from './server-requests'
import { workFoldersIn } from './whose-words'
import { registrationRefusal } from './session-registration'
import { tellTheHandle } from './tell-the-handle'
import { noPageBefore, readHistoryPage } from './conversation-inspection'
import {
  instructionsFor,
  approvalDisclosure,
  settingsDisclosure,
  describeApprovalMode,
} from '../session-disclosures'
import { type HostedSession, livenessFor } from './hosted-session'
import type { ConversationAtWork } from '../../../shared/what-is-being-done'
import type { ReopenAndAttachHost } from './reopen-and-attach-host'
import {
  ITS_SERVER_WAS_REMOVED,
  itsServerWasRemoved,
  recordedServerLaunch,
  whichServerStarted,
} from '../host-connections'

export class ReopenAndAttach {
  constructor(private readonly host: ReopenAndAttachHost) {}

  async reopenSession(
    slot: SessionSlot,
    sink: RuntimeEventSink,
    because?: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read' = 'handed-on',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    const sessionId = slot.id
    const row = this.host.deps.store.find(sessionId)
    if (!row) {
      const recorded = this.host.deps.store.recordedOne(sessionId)
      if (recorded === null) {
        throw new SessionUnavailable('not-recorded', `no resumable session: ${sessionId}`)
      }
      throw new SessionUnavailable(
        recorded.neverStarted && aRowADeliveryCanStart(recorded)
          ? 'never-started'
          : 'cannot-be-reopened',
        `session ${sessionId} has no ref resume can use: ${recorded.unresumableReason ?? 'no reason recorded'}`,
        { refusal: recorded.unresumableReason ?? undefined },
      )
    }
    if (row.homeRefusal) {
      throw new SessionUnavailable(
        row.restoredFromBundle ? 'restored-elsewhere' : 'read-only',
        `session ${sessionId} is ${row.homeRefusal} — it can be read and exported, but not reopened`,
      )
    }
    if (row.resumeRefusal) {
      throw new SessionUnavailable(
        'no-input-end',
        `session ${sessionId} is ${row.resumeRefusal} — it can be read and exported, not reopened`,
      )
    }
    const named = row.model === null ? choice : undefined
    const namedModel = row.model ?? named?.model
    if (namedModel === undefined) {
      throw new SessionUnavailable('nothing-names-a-model', 'Choose a connection and model.')
    }
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const lastOnAServer = recordedServerLaunch(this.host.deps.store, sessionId)
    const connectionId =
      named?.connectionId ??
      lastOnAServer?.connectionId ??
      this.host.deps.store.connectionOf(sessionId)
    if (
      connectionId !== null &&
      itsServerWasRemoved(this.host.deps.door, row.provider, connectionId)
    ) {
      throw new ProviderConnectionUnavailable(ITS_SERVER_WAS_REMOVED)
    }
    const connection = this.host.deps.door.chosen(row.provider, connectionId)
    // Everything in the agent's folders for this reopen, as at a start: the sign-in, the skills and
    // the instruction files, which a reopen reads again (158).
    const agent = await this.host
      .launchAnAgent(slot, {
        provider: row.provider,
        connectionId: connection.id,
        profileId,
        address: this.host.addressOf(sessionId),
        folder: row.cwd,
        context: () =>
          this.host.instructionContext(row.profileId, row.cwd, slot.spawnedBy, sessionId),
        // One reading of a text pack for the whole launch, as at a start.
        pack: this.host.deps.readTextPack?.(),
      })
      .catch((error: unknown) => {
        // A server looks for the folder before it starts anything.
        throw this.host.aFolderThatIsGoneAsARefusal(error, row.cwd, sessionId, () => false)
      })
    const { providerHome, loginRenewed, renewal, builtInSkills } = agent
    const currentInstructions = agent.instructions
    // A missing mode resumes prompting, never automatic approval.
    const approvalMode = row.approvalMode ?? 'ask'
    await this.host.sessionLives().closeOpenTurn(sessionId, 'unknown', this.host.now())
    const recordedEffort = resolveReasoningEffort(row)
    const askedEffort = row.model === null ? named?.effort : recordedEffort
    const { model, effort } = await this.host.theSelectedModel(
      row.provider,
      { model: namedModel, ...(askedEffort === undefined ? {} : { effort: askedEffort }) },
      connection.id,
    )
    const reasoningEffort = effort ?? undefined
    const planMode = row.planMode ?? undefined
    const planModeEnded = planMode === true
    const leftAtTheReopen = planMode === true && row.planEndedAt === null
    // The profile's shared native file can take current rules, while the conversation keeps
    // its original leading text until a model switch or a compaction calls for a new start.
    const kept = promptStartFor(this.host.deps.store, sessionId, model, this.host.now())
    const instructions =
      kept === null || currentInstructions === undefined
        ? currentInstructions
        : {
            ...currentInstructions,
            systemHint: kept.start.systemHint,
            firstTurnLead: kept.start.firstTurnLead,
            instructions: {
              ...currentInstructions.instructions,
              ...(kept.start.injected === undefined ? {} : { injected: [...kept.start.injected] }),
              composed: kept.start.systemHint ?? kept.start.firstTurnLead ?? null,
              thisConversation: kept.given?.thisConversation
                ? {
                    text: kept.given.thisConversation.text,
                    spans: kept.given.thisConversation.sections,
                  }
                : undefined,
            },
          }
    // One toolset for the launch and its record, as at a start.
    const agentTools = this.host.agentToolsForSession(sessionId)
    // …and bounded as in `startSession` (102). Same bound for both: a reopen that never settles is
    // the same wedged slot as a launch that never settles, reached through the other button.
    // What a reopened Codex thread already holds is read alongside the resume, a page at a time on
    // main, and only what this life is owed depends on it.
    let leadsRead: Promise<readonly ThreadLeadRow[] | null> = Promise.resolve(null)
    // A resume that fails stops the read too: nobody waits for it then.
    const resumeFailed = new AbortController()
    if (this.host.whyNotOurs(slot) !== null)
      throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
    const handle = await this.host
      .awaitLaunch(slot, { provider: row.provider, kind: 'resume' }, async (startPhases) => {
        if (slot.launch.signal.aborted || this.host.whyNotOurs(slot) !== null)
          throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
        // Only a launch whose adapter composed a lead to put in front has leads to read.
        if (instructions?.firstTurnLead !== undefined) {
          leadsRead = this.host
            .readThreadLeads(
              sessionId,
              Number.MAX_SAFE_INTEGER,
              AbortSignal.any([slot.launch.signal, resumeFailed.signal]),
            )
            .catch(() => null)
        }
        if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
        const runtime = this.host.runtimeWithPlugins(
          agent.runtime,
          connection,
          row.profileId,
          sessionId,
        )
        return runtime.resume(row.ref, {
          startPhases,
          cwd: agent.cwd,
          startedByAgent: slot.spawnedBy !== null,
          ...agent.folderOptions,
          approvalMode,
          ...(lastOnAServer?.connectionId === connection.id
            ? { lastServerSessionKey: lastOnAServer.serverSessionKey }
            : {}),
          signal: slot.launch.signal, // as in `startSession` (070)
          ...(reasoningEffort ? { reasoningEffort } : {}),
          model,
          ...(planMode ? { planMode } : {}),
          ...(planModeEnded ? { planModeEnded } : {}),
          ...(instructions?.systemHint ? { systemHint: instructions.systemHint } : {}),
          agentTools,
          keepsNotice: (notice) => this.host.keepsNotice(sessionId, notice),
          ...externalMcpContext(this.host.deps.store, row.provider, row.profileId),
          ...workFoldersIn(this.host.theWorkFoldersALaunchCarries(sessionId)),
        })
      })
      .catch((error: unknown) => {
        resumeFailed.abort()
        throw this.host.aFolderThatIsGoneAsARefusal(
          error,
          row.ref.cwd,
          sessionId,
          agent.folderIsGone,
        )
      })
    // A close or quit ends the leads read at once; the slot then reads as on its way out, and the
    // handle goes back.
    const reopenedThreadLeads = await leadsRead

    // The same synchronous handover `createSession` makes, and for the same reason. See
    // {@link SessionSlot}: nothing may await between this check and `register`.
    const refused = registrationRefusal(this.host, slot, builtInSkills)
    if (refused !== null) {
      await this.host.handBack(slot, handle)
      throw refused
    }
    const readGave = this.host.whatALaunchGave(
      row.provider,
      sessionId,
      agentTools,
      handle.instructionSources ?? [],
      instructions,
      () => this.host.instructionContext(row.profileId, row.cwd, slot.spawnedBy, sessionId),
      handle.launchSettings,
      builtInSkills,
      agent.readSavedMethods,
    )
    const retained = kept?.given
    const launchGave =
      retained == null || readGave === null
        ? readGave
        : {
            ...readGave,
            placement: retained.placement,
            thisConversation: retained.thisConversation,
            ownNotesVersion: retained.ownNotesVersion,
            ...(kept?.start.systemHint === undefined
              ? {}
              : {
                  build: retained.build,
                  profileFile: retained.profileFile,
                  files: retained.files,
                  ownInstructionsVersion: retained.ownInstructionsVersion,
                }),
          }
    let startingOrdinal: number
    let ancestry: ReturnType<typeof readHistoryPage> | undefined
    let history: HistoryWindow
    try {
      startingOrdinal = this.host.deps.store.nextOrdinal(sessionId)
      ancestry =
        page === 'not-read' ? readHistoryPage(this.host.deps.store, sessionId, {}) : undefined
      history =
        page === 'not-read' ? noPageBefore(startingOrdinal) : this.host.historyWindow(sessionId, {})
    } catch (error) {
      await this.host.handBack(slot, handle)
      throw error
    }

    const { config, memoryNotes } = agent.afterStart()
    const session = this.host.register(slot, {
      memoryNotes,
      ...(agent.handedOnTheServer === undefined
        ? {}
        : { handedOnTheServer: agent.handedOnTheServer }),
      ...(onAServer(connection) ? { configNow: () => agent.afterStart().config } : {}),
      readSavedMethods: agent.readSavedMethods,
      id: sessionId,
      provider: row.provider,
      cwd: row.cwd,
      providerHome,
      profileId,
      connection,
      renewal,
      launchGave,
      promptStart:
        kept === null ? this.host.keptStart(instructions, model) : { from: kept.ordinal },
      restorePromptUpdates: true,
      retainedPromptBaseline:
        kept === null ? undefined : { ordinal: kept.ordinal, updates: kept.start.updates },
      createdApprovalMode: approvalMode,
      handle,
      sink,
      startingOrdinal,
      continuesARecording: true,
      onRegistered: (registered) => {
        registered.workAncestryAfter =
          ancestry?.context.epochs.at(-1)?.after ??
          [...history.entries].reverse().find((row) => row.workAncestry !== undefined)?.workAncestry
            ?.after ??
          -1
        const rows =
          ancestry === undefined
            ? [...history.entries.flatMap((entry) => [...(entry.ancestryContext ?? []), entry])]
            : [...ancestry.context.entries, ...ancestry.window.entries]
        registered.workAncestry.seedRows(
          [...new Map(rows.map((row) => [row.ordinal, row])).values()].sort(
            (a, b) => a.ordinal - b.ordinal,
          ),
          ancestry?.context.epochs.at(-1) ??
            [...history.entries].reverse().find((row) => row.workAncestry !== undefined)
              ?.workAncestry ??
            history.workAncestry ?? { missing: [], truncated: false },
        )
        if (ancestry !== undefined)
          registered.ancestrySeed = {
            from: ancestry.window.from,
            through: ancestry.through,
            context: ancestry.context,
          }
      },
      instructions: instructions?.instructions,
      ...(builtInSkills ? { builtInSkills } : {}),
      // The frozen lead is owed only if the native thread no longer holds it.
      ...(instructions?.firstTurnLead === undefined
        ? {}
        : {
            firstTurnLead: instructions.firstTurnLead,
            ...this.host.theLeadAReopenOwes(sessionId, launchGave, reopenedThreadLeads),
          }),
    })
    this.host.takeQueuedCompaction(session, because === 'the-sign-in-was-renewed')
    // A give or a pick can record the pair while this reopen is starting. The handle was opened on
    // what was recorded before, so it is told what is recorded now, and that record is kept.
    const recordedNow = this.host.deps.store.find(sessionId)
    const modelNow =
      row.model !== null && recordedNow?.model != null && recordedNow.model !== row.model
        ? recordedNow.model
        : null
    const effortNow =
      recordedNow !== null && resolveReasoningEffort(recordedNow) !== recordedEffort
        ? { value: resolveReasoningEffort(recordedNow) }
        : null
    tellTheHandle(session.handle, sessionId, {
      ...(modelNow === null ? {} : { model: modelNow }),
      ...(effortNow === null ? {} : { effort: effortNow }),
    })
    this.host.record(
      session,
      () => {
        const store = this.host.deps.store
        store.reopened(sessionId, this.host.now())
        if (row.model === null) store.setModel(sessionId, model, connection.id)
        if (effortNow === null && effort !== (recordedEffort ?? null))
          store.setReasoningEffort(sessionId, effort)
      },
      'provider_session',
    )
    if (leftAtTheReopen)
      this.host.record(
        session,
        () => this.host.deps.store.endPlanMode(sessionId, this.host.now()),
        'provider_session',
      )
    const answeredWhatWaited = this.host.reopeningForWhatWaited.delete(sessionId)
    const why = because ?? (answeredWhatWaited ? 'the-sign-in-moved-on' : undefined)
    // A start that brought it back from the archive says so, and what brought it; the rest of its
    // tree carries on now that it has started.
    const broughtBack = this.host.finishItsReturnFromTheArchive(sessionId)
    this.host.publishOurs(session, {
      type: 'reopened',
      ...(why === undefined ? {} : { because: why }),
      ...(broughtBack === undefined ? {} : { broughtBack }),
    })
    if (why === 'the-sign-in-moved-on') {
      session.reopenedForWhatWaited = { at: this.host.now(), stopped: false }
    }
    this.host.publishOurs(session, {
      type: 'launched',
      ...whichServerStarted(connection, handle),
      ...this.host.renewalNotice(session.provider, loginRenewed),
    })
    if (session.compactionWhenIdle !== undefined) {
      // Keep the same request above this launch's read floor while its cut turn carries on.
      try {
        this.host.publishOurs(session, {
          type: 'pending_compaction',
          request: session.compactionWhenIdle,
        })
      } catch (error) {
        console.warn(
          `runtime host could not retain deferred compaction in ${session.id}: ${errorMessage(error)}`,
        )
      }
    }
    this.host.putBackWhatWaitedForThisStart(session)
    return this.discloseReopened(session, row, {
      config,
      history,
      handover: 'resumed',
      liveFrom: null,
      asHandedOver: null,
      queued: [],
      hasACommander: slot.commandedBy !== null,
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    })
  }

  private discloseReopened(
    session: HostedSession,
    row: LiveSessionRow,
    options: {
      /** What the launch just read; a hand-over of a session already running reads it now. */
      config?: ProviderConfigInfo
      history: HistoryWindow
      queued: readonly QueuedMessageDisclosure[]
      /** Which of the two this is — see {@link ResumedSession.handover}. */
      handover: SessionHandover
      liveFrom: number | null
      asHandedOver: Pick<ConversationAtWork, 'status' | 'told'> | null
      hasACommander: boolean
      startedWithoutAWindow: boolean
      mayHandItBack: boolean
    },
  ): ResumedSession {
    const connectionId =
      whichServerStarted(session.connection, session.handle).onServer?.connectionId ??
      this.host.deps.store.connectionOf(session.id)
    return {
      sessionId: session.id,
      provider: session.provider,
      ...(connectionId == null ? {} : { connectionId }),
      cwd: session.cwd,
      providerHome: session.providerHome,
      profileId: row.profileId ?? DEFAULT_PROFILE_ID,
      ref: session.handle.ref ?? row.ref,
      config:
        options.config ??
        session.configNow?.() ??
        this.host.deps.readProviderConfig(session.provider, session.providerHome),
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // A conversation reopened mid-plan comes back with its bar (060) — the durable half of the
      // gesture is what makes that possible, and its absence is what made 057's gap permanent.
      planNeedsGoAhead: session.handle.planNeedsGoAhead,
      settings: settingsDisclosure(session),
      queued: this.host.providerLimitDisclosures(session, options.queued).queued,
      ...(row.approvalMode === null
        ? {
            approvalNote: `${describeApprovalMode(session.provider, session.createdApprovalMode)} — chosen now; how this session originally ran was never recorded`,
          }
        : {}),
      liveness: livenessFor(session),
      ...this.host.providerBlockDisclosure(session.id, session.provider),
      history: options.history,
      handover: options.handover,
      ...(options.liveFrom === null ? {} : { liveFrom: options.liveFrom }),
      ...(options.asHandedOver === null ? {} : { asHandedOver: options.asHandedOver }),
      hasACommander: options.hasACommander,
      startedWithoutAWindow: options.startedWithoutAWindow,
      mayHandItBack: options.mayHandItBack,
    }
  }

  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null {
    const slot = this.host.slots.get(sessionId)
    if (slot === undefined) return null
    const session = slot.session
    // Reserved but not registered: there is no session to hand back, and `reserve` says so with
    // the elapsed time.
    if (session === null) return null
    // The SAME two doors {@link settleTeardown} and `reserve` watch. A session on its way out must
    // not be handed to anyone: its provider is stopping, its ledger is about to be terminalized,
    // and the caller would be given a handle that is already refusing messages.
    if (onItsWayOut(slot)) {
      return null
    }
    if (!(how === 'claim' ? mayClaim(slot) : mayControl(slot, sink))) return null
    const row = this.host.deps.store.findLive(sessionId)
    // A live session with no row at all is still impossible, and still refused rather than invented.
    if (!row) return null

    // Read BEFORE the swap, in the same synchronous block — see the note above.
    const history = this.host.historyWindow(sessionId, {})
    const { status, told } = session.beingDone.current
    if (how === 'claim') {
      slot.ownerId = sink.ownerId
      slot.ownerIsAPerson = sink.aPersonIsBehindIt
      this.host.theWorldMoved('conversations')
    }
    session.sink = sink
    session.lastDisclosures = ''
    const disclose = (): ResumedSession =>
      this.discloseReopened(session, row, {
        history,
        handover: 'attached',
        liveFrom: session.liveFrom,
        asHandedOver: { status, told },
        // The real one, unlike a resume's deliberate empty list (077): this session never stopped, so
        // a message waiting on its running turn is still waiting, and the composer has to know.
        queued: this.host.providerLimitDisclosures(session).queued,
        hasACommander: slot.commandedBy !== null,
        startedWithoutAWindow: slot.bornWithoutASurface,
        mayHandItBack: mayHandBack(slot, sink),
      })
    // 1572 · named in the stall table apart from the history read before it.
    const timing = this.host.deps.mainThreadWork
    return timing === undefined ? disclose() : timing.timed('look disclosure', disclose)
  }

  attachOpenSessions(sink: RuntimeEventSink): ResumedSession[] {
    const attached: ResumedSession[] = []
    for (const slot of this.host.slots.values()) {
      const session = this.host.attachHeldSession(slot.id, sink, 'attach')
      if (session !== null) attached.push(session)
    }
    return attached
  }
}
