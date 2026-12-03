import { type SessionSlot, onItsWayOut } from './session-slot'
import { type RuntimeEventSink, mayHandBack, mayClaim, mayControl } from '../conversation-caller'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import {
  type ResumedSession,
  type HistoryWindow,
  HISTORY_WINDOW_TURNS,
  HISTORY_WINDOW_MAX_EVENTS,
  type QueuedMessageDisclosure,
  type SessionHandover,
} from '../../../shared/runtime-ipc'
import { SessionUnavailable } from '../session-unavailable'
import {
  aRowADeliveryCanStart,
  type ThreadLeadRow,
  type SessionStore,
  type LiveSessionRow,
} from '../../db/session-store'
import { DEFAULT_PROFILE_ID } from '../../connections/homes'
import { connectionForLaunch } from '../../connections/runtime'
import { resolveReasoningEffort } from '@brobot2/runtime'
import { promptStartFor } from '../kept-prompt-start'
import { BUILT_IN_SKILLS_FAILURE } from '../../../shared/built-in-skills'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { externalMcpContext } from './server-requests'
import { workFoldersIn } from './whose-words'
import { noPageBefore } from './conversation-inspection'
import {
  instructionsFor,
  approvalDisclosure,
  settingsDisclosure,
  describeApprovalMode,
} from '../session-disclosures'
import { type HostedSession, livenessFor } from './hosted-session'
import type { ConversationAtWork } from '../../../shared/what-is-being-done'
import type { ReopenAndAttachHost } from './reopen-and-attach-host'
import { builtInSkillOptions } from './built-in-skill-options'

export class ReopenAndAttach {
  constructor(private readonly host: ReopenAndAttachHost) {}

  async reopenSession(
    slot: SessionSlot,
    sink: RuntimeEventSink,
    because?: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read' = 'handed-on',
  ): Promise<ResumedSession> {
    const sessionId = slot.id
    const row = this.host.deps.store.find(sessionId)
    if (!row) {
      // 🔴 **504 · `find` is not *is this recorded*, and this line read it as though it were.**
      //
      // ⛔ **`find`'s own docblock:** *"One session by id, AS RESUME CAN USE IT — which drops a row
      // with no provider ref"*, corrected by `172` under `142`'s rule. ⚠️ `172` fixed the SENTENCE
      // and left this caller, so a conversation this app placed and lost before its provider
      // answered the handshake — `external_ref IS NULL`, a ledger full of turns, a transcript the
      // Sessions page opens — was told *"There is no recording of this conversation to reopen."*
      // ⚑ **Two other callers in this file already knew the difference and say so in as many
      // words** — {@link RuntimeHost.folderOf} (*"`recordedOne` and not `find`: that one
      // drops a conversation with no provider ref yet"*) and the resource-workspace read below it
      // (*"a conversation the provider never named is exactly the kind that ends early"*). ⛔ So
      // this file has held both the defect and its own correction since `376`.
      //
      // 🔴 **The rail only escaped it by never offering the press** (`472` F1), and `504` gave a
      // band that press — so the sentence had to stop being false before the door opened.
      const recorded = this.host.deps.store.recordedOne(sessionId)
      if (recorded === null) {
        throw new SessionUnavailable('not-recorded', `no resumable session: ${sessionId}`)
      }
      // ⚠️ **The STORE's reason and never one composed here** — see `UnavailableContext.refusal`.
      // ⛔ `unresumableReason` is null only when `canReopen` is true, which cannot hold for a row
      // `find` declined; the `??` is the type's shape and not a case this can reach.
      // ⚑ **D-017 · R10 — a row its provider never named, that a delivery can start, says so in its
      // own code**, and the caller decides.
      throw new SessionUnavailable(
        recorded.neverStarted && aRowADeliveryCanStart(recorded)
          ? 'never-started'
          : 'cannot-be-reopened',
        `session ${sessionId} has no ref resume can use: ${recorded.unresumableReason ?? 'no reason recorded'}`,
        { refusal: recorded.unresumableReason ?? undefined },
      )
    }
    // A conversation with no home to reopen INTO cannot be reopened, and has to say so rather than
    // be resolved into a home of ours (046 review, P2). `find()` deliberately still returns these
    // rows so they stay readable and exportable, and IPC does not restrict `resume` to the resumable
    // list — so without this, a renderer holding an id from `listUnresumable` would land here, we
    // would look in `provider-homes/default`, find nothing, and report the session missing. That
    // reads like data loss for a conversation whose bytes we are holding.
    //
    // ⛔ **This was a hand-copied `row.adoptedAt !== null && row.profileId === null`, and 214 §1 is
    // what found it.** That dispatch unified three written-out copies of the same predicate in the
    // store and left this one — the boundary that actually starts a provider — so a bundle restored
    // with a profile passed it, a home that never held the transcript was provisioned, and the
    // reopen came back as the provider's "unknown session". ⚑ `194` M2 verbatim, closed in the two
    // list builders and open in the command.
    //
    // ⚑ **The store's own words**, exactly as the sub-agent refusal below already takes them, so the
    // boundary and the row cannot disagree about the reason. ⚠️ Truthy rather than `!== null`, for
    // the reason spelled out under that one: an ABSENT field must never mean "refused".
    if (row.homeRefusal) {
      // ⛔ **Two codes, because the SENTENCE is keyed by the code alone** — `session-unavailable.ts`
      // says so in as many words, and `118` already paid for reusing one. `read-only` means *"found
      // in Claude's or Codex's own folder"*, which is false of a file somebody was sent.
      throw new SessionUnavailable(
        row.restoredFromBundle ? 'restored-elsewhere' : 'read-only',
        `session ${sessionId} is ${row.homeRefusal} — it can be read and exported, but not reopened`,
      )
    }
    // ⛔ **And a sub-agent conversation, for the same reason at the same boundary** (118, review).
    // The refusal shipped as a `v-if` in one Vue template and nowhere else, while the comment above
    // spells out exactly why that is not enough: IPC does not restrict `resume` to the resumable
    // list. Anything holding the id — a stale renderer, a replayed command, a smoke step pressing
    // by id, a surface built later — would reopen a thread the app has just told the user cannot
    // take input, and the failure would arrive as a provider error instead of this app's sentence.
    //
    // ⚑ **The store's own words**, so the boundary and the row cannot disagree about the reason.
    // ⚠️ **Truthy, not `!== null`** — an ABSENT field must never mean "refused". The strict form
    // read `undefined` as a refusal, so every partial `find()` stub in the suite started failing
    // resume, and any row written before this field existed would have been refused in production
    // for a reason nobody could see. A refusal here needs a sentence to show; no sentence, no
    // refusal.
    if (row.resumeRefusal) {
      throw new SessionUnavailable(
        'no-input-end',
        `session ${sessionId} is ${row.resumeRefusal} — it can be read and exported, not reopened`,
      )
    }
    // The RECORDED profile, not the default: a session's home is where the provider kept the
    // conversation, so resuming into a different one finds nothing and reports the session as
    // missing. Null means the row predates profiles.
    // ⛔ **620 · this used to finish *"and `default` is where it really ran"*, sitting on the line
    // that resolves it** — and `592` moved what that line answers. ⚠️ **Both halves are facts and
    // only one of them is this line's**: those rows really did run in a directory called `default`
    // on an install that predates `592`, and an omitted profile now resolves to
    // {@link DEFAULT_PROFILE_ID}. 🔴 A comment naming the OLD word beside the NEW constant is
    // `a-sentence-about-when-a-fact-is-read` — it makes a reader disbelieve the line under it.
    // ⚑ `592` recorded that move deliberately: see `test/session-profile.test.ts`'s *"the path for
    // an omitted profile moved, and only because the SLUG did"*.
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const connectionId =
      this.host.deps.connectionFor === undefined
        ? undefined
        : this.host.deps.store.connectionOf(sessionId)
    const connection = connectionForLaunch(this.host.deps, row.provider, undefined, connectionId)
    const {
      home: providerHome,
      loginRenewed,
      runtime: preparedRuntime,
    } = await this.host.prepareAHome(row.provider, profileId, sessionId, connection)
    // Null only for rows written before the mode was recorded, and for adopted ones we never
    // ran; those resume PROMPTING, which is the safe direction — never the other way round.
    const approvalMode = row.approvalMode ?? 'ask'
    // A turn that was open when the app quit has no ending in the ledger, and nothing else would
    // ever close it (045). Closed HERE, before the history is read, with the only truthful reason:
    // we did not observe how it went. Leaving it open would resurrect the session as `working` — the
    // durable half of the rule `markReopened` already applies in the renderer (034's ancestor).
    await this.host.sessionLives().closeOpenTurn(sessionId, 'unknown', this.host.now())
    // 🔴 **D-042 · R1 — every start names its model and effort: the ROW's** (024's effort, 038's
    // model) — replayed at an idle stop's next start, a restart, a person's Reopen and an agent's
    // message alike, so each conversation keeps its own pair until it is changed there (R2). ⚑ The
    // effort narrowed through the runtime's own resolver: the column is free text.
    // ⚑ **A row that names none yet** — every conversation from before D-042 that has not started
    // since — **is resolved by R1's order and written back**, after the launch below; ⚑ a recorded
    // model with no effort runs at that model's own default (none for a model that offers none),
    // ⛔ and is refused where nothing names one it offers (`nothing-names-a-model`).
    // ⚠️ **Measured why it is re-sent** (677, `{claude,codex}-resume-model-probe.smoke.ts`): a resume
    // naming no model continues on the model it last ran, and a Claude resume naming no effort falls
    // back to the CLI's default.
    const recordedEffort = resolveReasoningEffort(row)
    const recordedModel = row.model ?? undefined
    // The runtime first, as a start makes it: a missing program is refused in its own words, never
    // as a list that names no model.
    const rawRuntime = preparedRuntime ?? this.host.deps.createRuntime(row.provider)
    const selected = await this.host.theSelectedModel(
      row.provider,
      row.profileId,
      {
        ...(recordedModel === undefined ? {} : { model: recordedModel }),
        ...(recordedEffort === undefined ? {} : { effort: recordedEffort }),
      },
      connectionId ?? undefined,
    )
    const model = selected.model
    const reasoningEffort = selected.effort ?? undefined
    // …and whether it was PLANNING (030). Null is a row older than the column, which resumes
    // without plan mode — the same answer as an explicit `false`, reached honestly rather than by
    // treating the absence as a decision.
    const planMode = row.planMode ?? undefined
    // …and whether that plan was already given the GO-AHEAD (060). The pair is what the adapter
    // needs: a released Codex session must keep asserting `{mode:'default'}`, because the thread's
    // mode is sticky server-side and nothing else would re-say it, while a session that never
    // planned must send no mode at all. Passed only alongside `planMode`, which is the rule the
    // launch context states — asserting a mode on a thread that never had one replaces the
    // developer instructions a workspace hint put there.
    //
    // 🔴 **741 · R99 (corrected) — a reopen LEAVES planning, whoever started the plan.** *"A reopened
    // conversation does NOT resume planning … and the model is told it has left plan mode in the
    // CLI's own words, as the CLI's resume tells it."* ⚑ Measured on the interactive Claude CLI
    // (`740`, K7): `--continue`/`--resume` comes back in its default mode, 5 of 5, and tells the
    // model *"You have exited plan mode"*. ⛔ Until `741` a plan still open at the close came back
    // planning (030, 153; and `740` for a plan the model started). So every row that planned
    // resumes as released — Claude in its default mode, Codex asserting `{mode:'default'}` on the
    // thread its plan mode was sticky on — and a plan still OPEN is released on the row just after
    // the launch ({@link leftAtTheReopen}). ⚑ Live, nothing changed: a plan is still written down
    // while the conversation runs ({@link recordPlanPhase}). ⚑ **The model is told by its provider,
    // not by this app** (measured, `741`): the resumed Claude CLI sends its own *"## Exited Plan
    // Mode … You have exited plan mode"* (`probe:claude-plan-resume`); Codex, handed `{mode:'default'}`
    // on a thread that planned, injects its own *"You are now in Default mode. Any previous
    // instructions for other modes (e.g. Plan mode) are no longer active."*
    // (`probe:codex-plan-resume`) — the same block its own TUI's resume sends.
    const planModeEnded = planMode === true
    const leftAtTheReopen = planMode === true && row.planEndedAt === null
    // ⛔ **…and the INSTRUCTIONS, which this path did not have until 158** — the half 156 named:
    // *"a start-only append would make the developer forget who they are after reopening."* Every
    // conversation reopened between 056 and now came back without the workspace instructions it was
    // started with, because `optionsFor` was handed `undefined` and `ResumeOptions` had no field.
    //
    // The profile's shared native file can take current rules, while the conversation keeps
    // its original leading text until a model switch or a compaction calls for a new start.
    // One reading of a text pack for the whole launch, as at a start.
    const pack = this.host.deps.readTextPack?.()
    const builtInSkills = await this.host.theSkillsForALaunch(
      slot,
      row.provider,
      providerHome,
      pack,
    )
    const kept = promptStartFor(this.host.deps.store, sessionId, model, this.host.now())
    const currentInstructions = this.host.readLaunchInstructions(
      row.provider,
      row.cwd,
      providerHome,
      row.profileId,
      slot.spawnedBy,
      sessionId,
      pack,
    )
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
    // What a reopened Codex thread already holds is read alongside the resume, never before it: on
    // a long conversation the read takes seconds, and only what this life is owed depends on it.
    let leadsRead: Promise<readonly ThreadLeadRow[] | null> = Promise.resolve(null)
    const leadsDone = new AbortController()
    if (this.host.whyNotOurs(slot) !== null)
      throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
    const handle = await this.host
      .awaitLaunch(
        slot,
        { provider: row.provider, kind: 'resume' },
        async (startPhases) => {
          if (slot.launch.signal.aborted || this.host.whyNotOurs(slot) !== null)
            throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
          // Only a launch whose adapter composed a lead to put in front has leads to read.
          if (instructions?.firstTurnLead !== undefined) {
            leadsRead = this.host
              .readThreadLeads(
                sessionId,
                Number.MAX_SAFE_INTEGER,
                AbortSignal.any([slot.launch.signal, leadsDone.signal]),
              )
              .catch(() => null)
          }
          if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
          const runtime = this.host.runtimeWithPlugins(rawRuntime, row.provider, row.profileId)
          return runtime.resume(row.ref, {
            startPhases,
            startedByAgent: slot.spawnedBy !== null,
            providerHome,
            ...builtInSkillOptions(builtInSkills, this.host.deps),
            approvalMode,
            signal: slot.launch.signal, // as in `startSession` (070)
            ...(reasoningEffort ? { reasoningEffort } : {}),
            model,
            ...(planMode ? { planMode } : {}),
            ...(planModeEnded ? { planModeEnded } : {}),
            ...(instructions?.systemHint ? { systemHint: instructions.systemHint } : {}),
            // ⛔ **Re-supplied, and for Claude this line is the ONLY way the tools come back** (307,
            // 347). A Codex home still holds its `[mcp_servers]` stanza across a restart; a Claude query
            // is new, so a resume that omitted this would produce a child whose tools had silently
            // vanished — indistinguishable, from any transcript, from a model that chose not to call
            // them. ⚠️ The field lives on the launch CONTEXT that both paths extend precisely so that
            // omitting it here is an act rather than an oversight.
            agentTools,
            // ⚑ **516 · re-resolved on a reopen, from the ROW's identity and the ROW's provider.** ⛔ Not
            // remembered from the launch: a grant a person removed while the conversation was closed
            // must not come back, which is the same direction standing rule 11 points in one column
            // over. ⚠️ `row.profileId` is nullable — an adopted row carries none — and
            // `externalMcpContext` answers `{}` for it. ⛔ **524 did not widen that**, and the reason is
            // in that function: *everyone's* means every identity, and an adopted conversation is
            // running as nobody.
            ...externalMcpContext(this.host.deps.store, row.provider, row.profileId),
            // 🔴 **W4.189 · and the folders its open pieces grant it** — a resume is a new process on
            // both providers, so one that forgot them would lose every grant.
            ...workFoldersIn(this.host.theWorkFoldersALaunchCarries(sessionId)),
          })
        },
        connection,
      )
      .catch((error: unknown) => {
        leadsDone.abort()
        // 🔴 **724 · `717` F-2 — a folder that went since the row was written** — see
        // {@link aFolderThatIsGoneAsARefusal}. ⛔ Asked only now that the launch failed.
        throw this.host.aFolderThatIsGoneAsARefusal(error, row.ref.cwd, sessionId)
      })
    // The provider has answered: its leads read gets a short grace, then the whole text is owed.
    // An answer after that is dropped, and the read stops being waited on. A close or quit in the
    // grace ends it at once; the slot then reads as on its way out, and the handle goes back.
    const reopenedThreadLeads = await this.host.withinTheLeadsGrace(leadsRead)
    leadsDone.abort()

    // The same synchronous handover `createSession` makes, and for the same reason. See
    // {@link SessionSlot}: nothing may await between this check and `register`.
    const refused = this.host.whyNotOurs(slot)
    if (refused !== null) {
      await this.host.handBack(slot, handle)
      throw new SessionUnavailable('lost-its-place', `session ${sessionId} ${refused}`)
    }

    // 🔴 **F093 · R2 — what this launch gave its agent** — see `startSessionInProfile`'s own.
    if (builtInSkills && !builtInSkills.isCurrent()) {
      await this.host.handBack(slot, handle)
      throw new Error(BUILT_IN_SKILLS_FAILURE)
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
    )
    const retained = kept?.given
    const launchGave =
      retained == null || readGave === null
        ? readGave
        : {
            ...readGave,
            // The reused prompt keeps the placement it was composed for.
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
    // A WINDOW, not the ledger (054). Reopening handed the renderer every event a session had ever
    // recorded: measured on the packaged app against a real 171-turn conversation, 27,251 entries
    // and 22.6 MB across IPC, 7.6 s to first paint, 1.5 GB peak. The rest is not lost and is not
    // fetched twice — `earlierHistory` pages back through the same ledger from `from`.
    //
    // Read the page and its seam at registration, so they include receipts committed while
    // starting the provider and exclude the new life's events.
    // A background resume seeds only core work relationships; its history is not delivered.
    let startingOrdinal: number
    let ancestryWindow: ReturnType<SessionStore['turnWindow']> | undefined
    let ancestryContext: ReturnType<SessionStore['ancestryContext']> | undefined
    let history: HistoryWindow
    try {
      startingOrdinal = this.host.deps.store.nextOrdinal(sessionId)
      ancestryWindow =
        page === 'not-read'
          ? this.host.deps.store.turnWindow(sessionId, {
              turns: HISTORY_WINDOW_TURNS,
              maxEvents: HISTORY_WINDOW_MAX_EVENTS,
            })
          : undefined
      ancestryContext =
        ancestryWindow === undefined
          ? undefined
          : this.host.deps.store.ancestryContext(
              sessionId,
              ancestryWindow.entries,
              ancestryWindow.entries.at(-1)?.ordinal ?? -1,
              HISTORY_WINDOW_MAX_EVENTS,
            )
      history =
        page === 'not-read' ? noPageBefore(startingOrdinal) : this.host.historyWindow(sessionId, {})
    } catch (error) {
      await this.host.handBack(slot, handle)
      throw error
    }

    const session = this.host.register(slot, {
      id: sessionId,
      provider: row.provider,
      cwd: row.cwd,
      providerHome,
      profileId,
      ...(connection === undefined ? {} : { connection }),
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
      // ⚑ **A reopen, so everything before `startingOrdinal` is a previous life** (653) — and this
      // is the only moment the host knows where the seam is.
      continuesARecording: true,
      onRegistered: (registered) => {
        registered.workAncestryAfter =
          ancestryContext?.epochs.at(-1)?.after ??
          [...history.entries].reverse().find((row) => row.workAncestry !== undefined)?.workAncestry
            ?.after ??
          -1
        const rows =
          ancestryWindow === undefined
            ? [...history.entries.flatMap((entry) => [...(entry.ancestryContext ?? []), entry])]
            : [...(ancestryContext?.entries ?? []), ...ancestryWindow.entries]
        registered.workAncestry.seedRows(
          [...new Map(rows.map((row) => [row.ordinal, row])).values()].sort(
            (a, b) => a.ordinal - b.ordinal,
          ),
          ancestryContext?.epochs.at(-1) ??
            [...history.entries].reverse().find((row) => row.workAncestry !== undefined)
              ?.workAncestry ??
            history.workAncestry ?? { missing: [], truncated: false },
        )
        if (ancestryWindow !== undefined && ancestryContext !== undefined)
          registered.ancestrySeed = {
            from: ancestryWindow.from,
            through: ancestryWindow.entries.at(-1)?.ordinal ?? -1,
            context: ancestryContext,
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
    // ⛔ **The row stops saying `ended`, because this conversation is running again** (179).
    //
    // Clear the terminal after the provider successfully starts, rather than beside `closeOpenTurn` before launch: a failed resume must keep its old state. `register` starts the pump after this synchronous line, so no new event is written against the old terminal. See `SessionStore.reopened`.
    this.host.record(
      session,
      () => this.host.deps.store.reopened(sessionId, this.host.now()),
      'provider_session',
    )
    // 🔴 **741 · …and a plan that was still OPEN at the close is released here** — the reopen left
    // it (R99, corrected), so the row says so, and the next reopen reads the same pair. ⚑ After the
    // launch, as `reopened` is: a reopen that failed leaves the row as it was.
    if (leftAtTheReopen)
      this.host.record(
        session,
        () => this.host.deps.store.endPlanMode(sessionId, this.host.now()),
        'provider_session',
      )
    // 🔴 **673 · the host's first row of every life it reopens** (`663` F1) — the seam `653`'s
    // renderer crosses, and the fold's drive reset (D-013): a life a killed app ended wrote no
    // terminal status. ⛔ The column written one line up is not a row, so the fold could never see
    // it. ⚑ It moves no piece (D-016c): a start is nothing to tell anybody.
    // ⚑ **D-004 · with why, when this app reopened it by itself** ({@link reopenOnARenewedSignIn}).
    // ⚑ …or this app stopped it to reopen it on the current sign-in, whichever start answers that
    // ({@link reopeningForWhatWaited}) — and then the life carries the loop guard
    // ({@link HostedSession.reopenedForWhatWaited}).
    const answeredWhatWaited = this.host.reopeningForWhatWaited.delete(sessionId)
    const why = because ?? (answeredWhatWaited ? 'the-sign-in-moved-on' : undefined)
    // A start that brought it back from the archive says so, and what brought it; the rest of its
    // tree carries on now that it has started.
    const broughtBack = this.host.finishItsReturnFromTheArchive(sessionId)
    const onAReplacedCopy = this.host.reopenedOnAReplacedCopy.delete(sessionId)
    this.host.publishOurs(session, {
      type: 'reopened',
      ...(why === undefined ? {} : { because: why }),
      ...(onAReplacedCopy && why === 'the-sign-in-was-renewed' ? { itsCopyWasReplaced: true } : {}),
      ...(broughtBack === undefined ? {} : { broughtBack }),
    })
    if (why === 'the-sign-in-moved-on') {
      session.reopenedForWhatWaited = { at: this.host.now(), stopped: false }
    }
    // ⚑ **D-017 · R4** — this life's questions outlive a stop ({@link LaunchedEvent}).
    this.host.publishOurs(session, {
      type: 'launched',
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
    // ⚑ **D-017 · R3** — what waited for this start goes first.
    this.host.putBackWhatWaitedForThisStart(session)
    // 🔴 **D-042 · R1 — a row that named no pair records the one this start named**, so the next
    // start replays it — ⚑ written only when it moved, through the two writers a change uses. ⛔ The
    // person's stamp is not touched: nobody chose this pair here.
    if (model !== recordedModel) {
      this.host.record(
        session,
        () => this.host.deps.store.setModel(sessionId, model),
        'provider_session',
      )
    }
    if ((reasoningEffort ?? null) !== (recordedEffort ?? null)) {
      this.host.record(session, () =>
        this.host.deps.store.setReasoningEffort(sessionId, reasoningEffort ?? null),
      )
    }

    return this.discloseReopened(session, row, {
      history,
      handover: 'resumed',
      // ⚑ **Not needed on a RESUME, and proven rather than assumed** (653). The window above was
      // read before registration, so every entry in it is the previous life and the life
      // begins exactly where the page ends — which is what the renderer already takes as the epoch
      // (`record.liveFrom = record.nextOrdinal`). ⛔ Sending it here as well would be a second
      // answer to a question the page already answers; `a-woken-conversation-drawn-as-ended.test.ts`
      // pins that the two agree.
      liveFrom: null,
      // ⚑ Not needed for the same reason: what the new life does arrives after the page, as itself.
      asHandedOver: null,
      // ⚠️ **A resumed conversation comes back with an EMPTY queue, deliberately** (077). A message
      // queued before the app closed was recorded `abandoned` at teardown and is in the transcript
      // as such; re-arming it here would send something the user wrote in a session that has since
      // ended, minutes or days later, without their asking again. The transcript offers it back —
      // this does not send it.
      //
      // ⚠️ This is the ONE field a re-attach must not share with a resume, which is why it is a
      // parameter rather than a constant inside {@link discloseReopened} (100): a session that never
      // stopped may have a message genuinely waiting on its running turn, and reporting an empty
      // mailbox for it would tell the composer nothing is queued while something is.
      queued: [],
      // ⛔ **Read from the slot, and 373 is what made that matter** (349). It was `false` for every
      // reopened conversation, and 349 refused to hard-code it anyway — *"that would put 340's
      // ruling in a second place, where it would go on saying `false` if the reservation ever
      // stopped."* ⚑ The reservation stopped: a reopened child of a spawn discloses `true` here,
      // and this line needed no edit to start saying so. ⚡ One field, asked twice.
      hasACommander: slot.commandedBy !== null,
      // ⚑ **523 · a REOPEN reserves a fresh slot for whatever asked**, and the origin here is the
      // reservation's own answer — {@link SessionSlot.bornWithoutASurface}: `true` for a reopen with
      // no surface (652), and since `661` `true` for an agent's child WHOEVER reopened it, because
      // the recorded parent says an agent asked for it (`656` F2). ⚠️ `false` only for a conversation
      // a person created, reopened by a window — whose departure ends it. ⛔ Read off the slot
      // rather than written as a literal, for the reason the line above is.
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    })
  }

  /**
   * What a conversation the renderer is being handed DISCLOSES about itself — one definition, for
   * both ways of being handed one (100).
   *
   * Extracted because there are now two: {@link reopenSession}, which resumed a recording, and
   * {@link attachHeldSession}, which hands back a session that never stopped. Every field but the
   * parameters is the same question asked of the same registered session, and two literals
   * answering it separately is how a field ends up in one and not the other — the shape 076 already
   * paid for once, in `publishStateIfChanged`.
   *
   * Read off the SESSION and the ROW, never off the handle-and-locals the resume happened to have:
   * that is what makes it usable by a caller that did no spawning and holds no locals.
   */
  private discloseReopened(
    session: HostedSession,
    /**
     * ⚠️ **Narrowed to the three fields this reads** (172), so the two callers can hand it what
     * each of them actually has: a resume has the full {@link ResumableSession} it is reopening
     * from, and an attach has {@link LiveSessionRow} — the same row, without the requirement that
     * the provider has already named the conversation.
     */
    row: LiveSessionRow,
    options: {
      history: HistoryWindow
      queued: readonly QueuedMessageDisclosure[]
      /** Which of the two this is — see {@link ResumedSession.handover}. */
      handover: SessionHandover
      /**
       * 🔴 **Where THIS life began, when the window being handed over can reach back past it**
       * (653) — see `ResumedSession.liveFrom`.
       *
       * ⛔ **A parameter, NOT read off `session.liveFrom` here — and not for {@link hasACommander}'s
       * reason.** This function can reach the session; what it cannot know is WHICH hand-over it is
       * building, and the two callers answer differently for the same session: a resume passes
       * `null` on purpose (its page ends at the seam, so the renderer already has it) while an
       * attach or a claim passes `session.liveFrom`. ⚠️ Reading it here would put the key on every
       * resume. `null` writes NO key at all, so a hand-over with no previous life is byte-for-byte
       * what it was before this field existed.
       */
      liveFrom: number | null
      /**
       * 🔴 **What the host knew of it as of the page's last row** — see
       * `ResumedSession.asHandedOver`.
       *
       * ⛔ **A parameter, for {@link liveFrom}'s reason**: an attach or a claim reads it in the same
       * synchronous block as the page, and a resume passes `null`, because its page ends where the
       * new life begins. `null` writes no key.
       */
      asHandedOver: Pick<ConversationAtWork, 'status' | 'told'> | null
      /**
       * 🔴 **Whether an agent may still drive the conversation being handed over** (349) — see
       * `CreatedSession.hasACommander`.
       *
       * ⛔ **A parameter, because this function cannot reach the slot and must not guess.** It is
       * given a {@link HostedSession} and a row; `commandedBy` lives on the SLOT, and both callers
       * have one. ⚠️ Defaulting it here would make the claim path — the one path where a person is
       * handed a conversation an agent commissioned — the one that answers `false` by omission.
       */
      hasACommander: boolean
      /**
       * 🔴 **The two questions `519` item 3 asked to be exposed** (523) — see
       * `CreatedSession.startedWithoutAWindow` and `CreatedSession.mayHandItBack`.
       *
       * ⛔ **Parameters, for {@link hasACommander}'s reason exactly, and the second one needs a
       * caller as well as a slot.** `bornWithoutASurface` lives on the SLOT and releasability is a
       * question about a slot AND the sink being handed the conversation; this function is given
       * neither. ⚠️ **And this is the path where defaulting would be worst**: the claim is the
       * hand-over where both are `true` for a conversation nobody asked this window to hold — the
       * other, since `661`, is a window's reopen of an agent's child — so a `false` by omission
       * would hide the control on exactly the conversations it exists for.
       */
      startedWithoutAWindow: boolean
      mayHandItBack: boolean
    },
  ): ResumedSession {
    const connectionId = this.host.deps.store.connectionOf(session.id)
    return {
      sessionId: session.id,
      provider: session.provider,
      ...(connectionId == null ? {} : { connectionId }),
      cwd: session.cwd,
      providerHome: session.providerHome,
      // The RECORDED profile, resolved the same way the resume resolves it — null means a row that
      // predates profiles, and {@link DEFAULT_PROFILE_ID} is what this app answers for one.
      // ⛔ **620 · this named that answer `default`**, the word `592` renamed — see the longer note
      // on the resume path, which is the derivation this line says it matches.
      profileId: row.profileId ?? DEFAULT_PROFILE_ID,
      ref: session.handle.ref ?? row.ref,
      config: this.host.deps.readProviderConfig(session.provider, session.providerHome),
      // ⚠️ Off the SESSION, so a re-attach and a reopen answer identically (158): a reopen read the
      // files a moment ago, a re-attach reports what the running session was launched with, and
      // neither re-reads to fill this in.
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // A conversation reopened mid-plan comes back with its bar (060) — the durable half of the
      // gesture is what makes that possible, and its absence is what made 057's gap permanent.
      planNeedsGoAhead: session.handle.planNeedsGoAhead,
      // The settings a resumed conversation comes back with (076) — read from the handle, which
      // was seeded from the persisted row, so a change made before the restart survives it.
      settings: settingsDisclosure(session),
      queued: this.host.providerLimitDisclosures(session, options.queued).queued,
      // `ask` here is OUR choice, not a recorded fact, whenever the row does not know. Saying
      // which it is stops the header presenting a safe default as something the session was
      // actually run with (087: an adopted session's history is not ours to describe).
      //
      // `createdApprovalMode` is the mode this session was actually opened with, which is exactly
      // what the resume computed and passed to `register` — so this reads the same value from the
      // session rather than from a local the attaching caller does not have.
      ...(row.approvalMode === null
        ? {
            approvalNote: `${describeApprovalMode(session.provider, session.createdApprovalMode)} — chosen now; how this session originally ran was never recorded`,
          }
        : {}),
      // ⛔ **The FULL projection, and passing the tracker's bare state here was 148 H5** (149). A
      // hand-over is the first thing a reconnecting renderer is told, and it was told a liveness with
      // no `signInSuperseded` in it — so the window that reloaded to get unstuck lost the one control
      // that would have unstuck it, while every message stayed refused by a latch that had not
      // changed. See {@link livenessFor}.
      liveness: livenessFor(session),
      ...this.host.providerBlockDisclosure(session.id, session.provider),
      history: options.history,
      handover: options.handover,
      // ⛔ **Absent rather than `null`** (653): a key written as `null` would change the bytes of
      // every hand-over that has no previous life, which is every spawned and every created one.
      ...(options.liveFrom === null ? {} : { liveFrom: options.liveFrom }),
      // ⚑ On every attach and claim, and on no resume — see the option's docblock above.
      ...(options.asHandedOver === null ? {} : { asHandedOver: options.asHandedOver }),
      hasACommander: options.hasACommander,
      // ⚑ **Both from the caller, both about the slot, neither guessed** — see the option
      // docblocks above and `CreatedSession.startedWithoutAWindow`.
      startedWithoutAWindow: options.startedWithoutAWindow,
      mayHandItBack: options.mayHandItBack,
    }
  }

  /**
   * **Hand back a session the host is already running, to the surface that lost it** (100).
   *
   * ⛔ The report: *"I wanted to resume the previous conversation. I got: session is already open."*
   * Measured, on the reporter's own instance — the host held a live, registered session whose
   * provider child was still running, while the renderer showed *"Nothing running"* and offered the
   * conversation under Reopen. The renderer's open list is memory of what THIS window itself
   * started; nothing ever reconciles it against the host, and there was no way to ask. So the two
   * halves of one pairing could come apart, and the only move left was quitting the app.
   *
   * **This is not "resume a session that is open" — nothing is resumed.** No provider is asked for,
   * no {@link Launch} is opened, no reservation is taken and `pumpEvents` is not started again: the
   * session, its handle, its launch and its single pump are exactly the ones already running. That
   * is what makes it safe next to 070, whose whole subject is never putting two providers on one
   * transcript. A second provider is the thing this path conspicuously does not create.
   *
   * ⚠️ **Synchronous, and it has to be.** The history is read from the ledger and the sink is
   * swapped in the same block with nothing awaited between them, so an event cannot land in the gap
   * — arriving before the read it is in the history and goes to the old sink, arriving after it is
   * live to the new one. An `await` here would make "duplicated" and "dropped" both reachable, and
   * neither would be reliably reproducible. It is the same rule {@link SessionSlot} states for the
   * `closing` check and `register`.
   *
   * Returns null when there is nothing to attach, leaving every refusal to {@link reserve} — one
   * place decides what a caller is told, as before.
   *
   * 🔴 **And since 336 it is also the CLAIM.** A first claim and a re-attach differ in exactly one
   * question — {@link mayClaim} instead of {@link mayControl} — and in one extra assignment. Every
   * other line is the same and has to be: the history is read before the swap, nothing is awaited
   * across it, no second provider is created, and the disclosure is built by
   * {@link discloseReopened}. ⛔ **Two copies of this block would be two places that decide what a
   * handed-over conversation is told**, and 169 §1 is that a rule spelled twice drifts — here the
   * drift would be a claimed session that comes back without its queued message, or with a resume's
   * corrections applied to a conversation that never stopped.
   */
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    /**
     * ⚠️ **Which question to ask of the owner, and it must be a parameter rather than derived.**
     * *"Is this nobody's?"* is answerable here — but answering it whenever it happens to be true
     * would make {@link attachOpenSessions} claim, on arrival, every session nobody asked for, for
     * whichever window reloaded first. A claim is a gesture somebody makes deliberately, by id.
     */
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
    // ⚠️ **062's refusal survives, and this is the line that keeps it.** *"The loser is TOLD rather
    // than silently attached to the winner's session. Joining would hand a second window a session
    // whose events go to somebody else's sink."* Attaching is for the surface that ALREADY owns
    // this session and has lost sight of it — never for a second one.
    //
    // ⛔ **And a claim does not weaken it** (336 §2.3, *"what stops a second window claiming a
    // session that already has an owner?"*). {@link mayClaim} is true only of a `null` owner, so the
    // second window asking to claim a session the first one already claimed is refused by the same
    // field, in the same place, on its way through the same door.
    if (!(how === 'claim' ? mayClaim(slot) : mayControl(slot, sink))) return null
    // ⛔ **`findLive`, and `find` was 172's second half** (measured live, in my own instance).
    //
    // The comment that stood here said *"a live session whose row is gone should be impossible —
    // the row is written before the pump starts and only removed with the session"*. Every word of
    // that is still true, and the code under it was still wrong: `find` does not answer *"is there
    // a row"*, it answers *"is there a row RESUME can use"*, and its first line drops any row whose
    // `external_ref` is null. A Claude session has no ref until its first turn's init — the host's
    // own `createSession` says so — so for the whole of that first turn this returned null and a
    // LIVE conversation could not be handed back to the window that started it. Measured: the
    // renderer asked, `attachOpenSessions` walked its slot, and the answer was `[]`.
    //
    // ⚠️ **The ref is not what a hand-over needs.** The session is running: `session.handle.ref` is
    // the live answer, and this row is only asked for the three RECORDED facts beside it — the
    // profile, the mode it was created with, and the ref if the handle has none yet. `findLive`
    // is that question, and it is a different one from resume's.
    const row = this.host.deps.store.findLive(sessionId)
    // A live session with no row at all is still impossible, and still refused rather than invented.
    if (!row) return null

    // Read BEFORE the swap, in the same synchronous block — see the note above.
    const history = this.host.historyWindow(sessionId, {})
    // ⚑ **…and what it is doing as of that page's last row**: the tracker moves with each row its
    // provider sends, in the call that writes it. ⛔ Not `handle.status()`, which is the runtime's
    // own and can be ahead of what the host has written.
    const { status, told } = session.beingDone.current
    // 🔴 **The ownership claim, and it is one assignment inside the block that is already
    // synchronous** (336 §3, F6). The docblock's sentence about the history and the swap —
    // *"arriving before the read it is in the history and goes to the old sink, arriving after it is
    // live to the new one"* — is exactly what has to stay true of the OWNER too, and it does because
    // this line has no `await` on either side of it. ⚠️ An event recorded before this instant is in
    // `history`; an event recorded after it is delivered to `sink`; there is no third case, so
    // 336 §3's *"recorded before the claim and published after it must still arrive in ordinal
    // order"* holds for the same reason it held for the re-attach.
    if (how === 'claim') {
      slot.ownerId = sink.ownerId
      // 🔴 **The declaration, copied at the instant ownership is taken** (349) — on the next
      // line, inside the same synchronous block, for the same reason the owner is written here at
      // all. ⛔ **This is the whole rail.** An agent that presents a sink may still claim, still
      // receive and still command; what it cannot do is become a person by owning, because the
      // fact the answer door reads is the one the SINK declared, not one the id implies. ⚠️ **Not
      // in the `attach` branch**, because an attach does not change who owns the session and must
      // not change what is true of that owner.
      slot.ownerIsAPerson = sink.aPersonIsBehindIt
      // 🔴 **534 · the row has moved from *nobody is watching it* to *open in a window*, so say so.**
      //
      // ⛔ **Inside the `claim` branch only**, because an ATTACH does not change who owns the
      // session — {@link runningStateOf} reads `slot.ownerId` and an attach leaves it exactly where
      // it was. ⚑ **And it is what lets `RuntimeScreen`'s own pair of refreshes go**: the window
      // that claimed learns from here rather than from remembering to ask, and so does any other
      // surface drawing the same row.
      this.host.theWorldMoved('conversations')
    }
    // ⚠️ **NOT `closeOpenTurn`.** The resume path closes an orphan turn as `unknown` because it is
    // reopening a recording nobody watched end. This session never stopped: a turn that is open here
    // is open because it is RUNNING, and closing it would write a false ending into a live ledger.
    session.sink = sink
    // ⛔ **The dedupe key belongs to the SINK, and 148 H5's second half is that nothing said so.**
    // `publishStateIfChanged` compares against what it last sent — to a renderer that no longer
    // exists — and it advances the key even when the sink is DEAD, so a change made across a reload
    // is recorded as delivered to a surface that was never there. The hand-over below now carries the
    // full state, which is what actually repairs the reconnect; this is what stops the next change
    // after it from being suppressed as "unchanged" against a window that never saw the last one.
    session.lastDisclosures = ''
    return this.discloseReopened(session, row, {
      history,
      // ⚠️ **The field the renderer branches on** (100, found in review). Nothing here stopped, so
      // the corrections a reopen applies — settling the pending cards, clearing the activity,
      // stopping the sub-agents, closing the tool calls — would every one of them be a claim about
      // a running conversation that is false.
      handover: 'attached',
      // 🔴 **653 · the one fact `attached` cannot carry.** *"Nothing is resumed here"* is still
      // true — no provider is asked for — but the conversation being handed back may itself have
      // been REOPENED earlier: by a window whose store has since been rebuilt without a navigation
      // (HMR — a real reload closes it instead), or with no window at all and now claimed. Its window then ends one life with `session: ended` and begins another, and
      // without the seam the renderer folds the ending as the present. ⚑ `null` — no key — for a
      // conversation in its first life, which is every spawn and every create.
      liveFrom: session.liveFrom,
      // ⚑ Its page can begin after the status that opened the running turn — see
      // `ResumedSession.asHandedOver`.
      asHandedOver: { status, told },
      // The real one, unlike a resume's deliberate empty list (077): this session never stopped, so
      // a message waiting on its running turn is still waiting, and the composer has to know.
      queued: this.host.providerLimitDisclosures(session).queued,
      // 🔴 **The disclosure §4.5 asks for, on the path it was asked for** (349). This is the claim
      // — a person taking over a conversation an agent commissioned — and the fact they were not
      // being told is that the agent can still send into it. ⚠️ Read from the slot in the same
      // synchronous block the owner is written in, so what the person is told and what they now own
      // are one instant.
      hasACommander: slot.commandedBy !== null,
      // 🔴 **The hand-over `523` exists for, and where both of these are `true`** — with, since
      // `661`, a window's reopen of a conversation an agent asked for (`reopenSession`). ⚠️ Read
      // from the slot in the same synchronous block the owner is written in — three lines up — so
      // *what this person now owns* and *what they are told they may give back* are one instant.
      // ⛔ `mayHandBack` and not a second spelling of it: the door that refuses the gesture and the
      // field that offers it read one function, so a control cannot be drawn on a press that would
      // be refused (`169` §1).
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    })
  }

  /**
   * **Every session this surface owns and may have lost sight of** (100).
   *
   * The renderer's list of open conversations is its own memory; this is the only way to ask what
   * the host actually holds. Called when a window's store is built — including the one Vite's HMR
   * builds after disposing the last, which is the door the report came through — so the two can
   * disagree for as long as one round trip takes, and no longer.
   *
   * Synchronous for the same reason {@link attachHeldSession} is, and it walks the slots ONCE: a
   * list followed by a separate attach would leave a window in which a session could go away
   * between being named and being handed over, and the caller would be told about a session it
   * could never get.
   */
  attachOpenSessions(sink: RuntimeEventSink): ResumedSession[] {
    const attached: ResumedSession[] = []
    for (const slot of this.host.slots.values()) {
      if (!mayControl(slot, sink)) continue
      const session = this.host.attachHeldSession(slot.id, sink, 'attach')
      if (session !== null) attached.push(session)
    }
    return attached
  }
}
