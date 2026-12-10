import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { PieceRow } from '../src/shared/task-contracts'
import type { RoutedRequest } from '../src/shared/question-contracts'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ClaudeRuntime, claudeKeychainTokenProvider } from '@brobot2/runtime/claude'
import { codexAuthHealth } from '@brobot2/runtime/codex'
import { copyMachineCodexSignIn } from '../../../packages/runtime/test/fixtures/copy-machine-codex-sign-in'
import { provisionProviderHome, type AgentRuntime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import {
  createSessionStore,
  type ResourceRow,
  type SessionStore,
} from '../src/main/db/session-store'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { RuntimeHost } from '../test/helpers/test-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { resourcesRoot } from '../src/main/resources/resources'
import { composeProfileBundle, thisConversationSpans } from '../src/main/runtime/factory-text'
import { questionKey } from '../src/main/runtime/question-rails'
import { publishProfileBundle } from '../src/main/runtime/profile-bundle'
import { readSessionInstructions } from '../src/main/runtime/instructions'
import { toolsToldInTextFor } from '../src/main/runtime/agent-tools'
import { REQUEST_IS_OPEN, permissionShaped, theChannelRefusalIn } from '../src/shared/questions'
import { bundledCodexTransportFactory } from '../../../packages/runtime/smoke/bundled-codex'
import {
  PROJECT_MANAGER_PROFILE_ID,
  ROOT,
  PHASE,
  PROVIDER,
  MODEL,
  RESOURCE_MARK,
  WORKER_PROFILE_ID,
  HELPER_PROFILE_ID,
  CLI_SUB_AGENT_TOOLS,
  say,
  type Verdict,
  note,
  Watcher,
} from './lifecycle-stage-steps'
import { codexOnItsSignIn } from './codex-on-its-sign-in'

export function openLifecycleRig() {
  const userData = join(ROOT, 'userData')
  const work = join(ROOT, 'work')
  const homes = join(ROOT, 'provider-homes')
  for (const dir of [userData, work, homes]) mkdirSync(dir, { recursive: true })

  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(db)
  /**
   * ⛔ **Session ids must not collide across the two phases.** A counter that restarts at 1 would
   * mint `sess_1` twice over one ledger — the second phase's first launch landing on the first
   * phase's BroBot. The phase letter is in the id, which is also readable evidence in the ledger
   * of which process opened a conversation.
   */
  let counter = 0
  const newSessionId = (): string => `sess_${PHASE}${++counter}`

  // ⛔ **Stable across phases, and that is what makes the relaunch a relaunch**: a home keyed by
  // time would hand phase `b` an empty tree and every resumed child a provider that had never
  // seen it.
  const homeOf = (profileId: string): string => join(homes, profileId, PROVIDER)

  const host = new RuntimeHost({
    store,
    discoverSessions: NO_DISCOVERY,
    nativeTranscriptPath: () => null,
    exportDirectory: () => join(userData, 'exports'),
    // ⚑ **The real adapters** — the same two the shipped app builds. The only thing this rig
    // substitutes is where the homes live.
    createRuntime: (): AgentRuntime =>
      PROVIDER === 'claude'
        ? new ClaudeRuntime(undefined, undefined, claudeKeychainTokenProvider())
        : codexOnItsSignIn(bundledCodexTransportFactory(), codexAuthHealth),
    prepareProviderHome: async (_provider: Provider, profileId: string) => {
      const home = homeOf(profileId)
      await provisionProviderHome(homes, home)
      // ⚠️ **Named rather than hidden** — see this file's docblock. The app's own copy-once path.
      if (PROVIDER === 'codex') await copyMachineCodexSignIn(home)
      return home
    },
    providerHomePath: (_provider, profileId) => homeOf(profileId),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
    // ⛔ **Without this the app keeps no resource and a reply that hands one in is refused**
    // `resource-store-unavailable` — measured live when it was the document registry: a worker that
    // had done its work tried three times and answered *"Blocked: reply_to_parent repeatedly refused
    // because the document registry is unavailable."* ⚑ `resourcesRoot` is optional on
    // `RuntimeHostDeps`, and the app supplies it from `main/index.ts`; a rig that omits it is not the
    // shipped app, and the whole point of this file is to be one.
    resourcesRoot: () => resourcesRoot(userData),
    // ⛔ **The app's OWN instruction bundle, compiled, published and read** — the same three calls
    // `main/index.ts` makes, in the same order `362` §1.4 measured as the only one that works.
    // ⚠️ **Omitting it made the runner a rig rather than the app**: every agent in the chain ran with
    // no BroBot instructions at all, so nothing here would have exercised the factory text or
    // `402`'s own branch. ⚑ `readInstructions` is OPTIONAL on `RuntimeHostDeps`
    // and absent means *this host has nothing to say* — which is a real value, and the wrong one for
    // an instrument that claims to perform the product's lifecycle.
    //
    // 🔴 **D-024 · R1 — what is true of THIS conversation left the published file** (who started
    // it, its root, its grants, its profile's other conversations), so the seam composes it apart
    // as `main/index.ts` does, and hands on the reader's `firstTurnLead`: on Codex — this stage's
    // default — the host puts it in front of the first message of each life. ⛔ Without it a Codex
    // agent here would no longer be told who started it, which the file used to tell it.
    //
    // 🔴 **D-039 · and on Codex that text OPENS with how to use the brobot tools** — `main/index.ts`'s
    // one decision (`toolsToldInTextFor`): the catalogue's namespace description is capped and the
    // instructions are longer, so they left it for here. ⛔ Without it every Codex agent in this
    // chain would be offered `give_work` and `reply_to_parent` with no word on how agents are named
    // or what a refusal is — a prompt the product no longer sends.
    readInstructions: (provider, cwd, providerHome, context) => {
      const bundle = publishProfileBundle(provider, providerHome, composeProfileBundle(context))
      const read = readSessionInstructions({
        provider,
        cwd,
        providerHome,
        bundle,
        thisConversation: thisConversationSpans(context, toolsToldInTextFor(provider)),
      })
      return {
        instructions: read.instructions,
        systemHint: undefined,
        memoryLoaded: read.memoryLoaded,
        ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
      }
    },
    newSessionId,
    readProviderConfig: (provider, home) => ({
      home,
      homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
      model: MODEL,
      authNote: null,
      files: [],
    }),
  })

  const person = new Watcher('webContents:1', true)

  /**
   * 🔴 **The person, answering what only a person can — and the runner cannot skip it.**
   *
   * ⛔ **Every conversation in the chain runs `ask`, because BroBot does.** A give takes no mode:
   * the conversation it starts runs in its giver's (499, HO-036), so the mode the person opens
   * BroBot in is the mode of the whole tree — and this stage opens it in `ask`, the mode this app
   * ships as its default. So the first consequential tool call any conversation makes parks on a
   * permission card, and `mayAnswerAsAHuman` means only a person may answer it. ⚑ **The diagram's
   * *"authority goes to the human, never to the parent agent"* is therefore not one step of this
   * performance — it is the gate on every hop of it.**
   *
   * ## ⛔ Why it claims the conversation first
   *
   * `mayAnswerAsAHuman` reads the SLOT: a person may answer only a session they own, and a
   * conversation a give started is owned by nobody (`NO_SURFACE`, `ownerId: null`). ⚑ {@link RuntimeHost.claimSession} is
   * the door a person goes through when they open that conversation in the app, and it is the only
   * one — so this loop performs the real gesture rather than reaching past the rail.
   *
   * ## ⚠️ Why it still folds the ledger, and what step `7b` reads NOW
   *
   * ⛔ **`questionsForAPerson()` is structurally unable to list a permission**, and always will be:
   * *"`escalationsDue` never returns a routing with a `because`, so a permission-shaped request has
   * `escalatedAt === null` for ever and this filter cannot admit one."* ⚑ **`403` did not widen it
   * — it added a second reader**, `RuntimeHost.decisionsForAPerson`, and step `7b` now reads BOTH.
   *
   * ⚠️ **This loop goes on folding the ledger to find the cards it ANSWERS**, which is the point:
   * the thing under test is whether the app's own person-facing readers see what the ledger holds,
   * so the loop must not be driven by the readers it is measuring. ⛔ `queueListed` is the
   * measurement and `waitingOnAPerson` is the instrument, and they stay separate.
   */
  const claimed = new Map<string, Watcher>()
  const personsAnswers: { session: string; requestId: string; because: string | null }[] = []
  /** What the PERSON'S QUEUE listed, ever — read on every pass, so step 7b is a fact and not a guess. */
  const queueListed = new Set<string>()
  /** Conversations whose cards this person could not answer — reported once each, never per pass. */
  const cannotAnswer = new Set<string>()
  let watching = true

  const waitingOnAPerson = (sessionId: string): readonly RoutedRequest[] =>
    permissionShaped(store.routedRequestsOf(sessionId)).filter(
      (one) => one.went.to === 'a-person' && REQUEST_IS_OPEN[one.state],
    )

  /**
   * ⛔ **A person answers on a conversation they ALREADY have open; they do not open a second window.**
   *
   * 🔴 **Found by a whole phase `b` parking on a card.** `resumeSession` makes its sink the OWNER,
   * and `mayClaim` is true only of a `null` owner — so a loop that always minted a fresh sink was
   * refused *"session sess_a6 was not taken over: it is held for webContents:2"* on every pass, and
   * the resumed worker waited for an answer nobody could give. ⚑ Every session this stage takes
   * ownership of registers its sink in `claimed`, so this reuses it instead of claiming twice.
   */
  async function personAnswersOne(sessionId: string, request: RoutedRequest): Promise<void> {
    let sink = claimed.get(sessionId)
    if (sink === undefined) {
      sink = new Watcher(`webContents:person-${String(claimed.size + 2)}`, true)
      // ⚠️ A claim can legitimately refuse — the session may be closing, or already owned — and a
      // person who cannot open a conversation simply does not answer that card.
      host.claimSession(sessionId, sink)
      claimed.set(sessionId, sink)
    }
    const ack = await host.respondPermission(
      sessionId,
      request.requestId,
      { outcome: 'allow' },
      sink,
    )
    if (ack.outcome === 'taken') {
      personsAnswers.push({
        session: sessionId,
        requestId: request.requestId,
        because: theChannelRefusalIn(request),
      })
    }
  }

  async function theAttentionQueue(): Promise<void> {
    // ⛔ **An OUTER catch as well as the per-card one, and they guard different things.** The inner
    // one stops a conversation that cannot be claimed from hiding the ones behind it; this one stops
    // the loop from becoming an unhandled rejection when the store closes underneath it — `watching`
    // is set in the `finally` a line before `closeAll` and `db.close()`, so a pass that is mid-fold
    // when that happens reads a database that is going away.
    try {
      await sweepTheQueue()
    } catch (error) {
      say(
        `   the person stopped watching: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  async function sweepTheQueue(): Promise<void> {
    while (watching) {
      // ⛔ **One `try` per CARD, and that granularity is the whole of it.** A single catch around
      // the sweep would let one conversation that cannot be claimed hide every other conversation
      // behind it — the same card would throw on every pass, and the run would stall on a queue
      // that was never empty. Found reviewing this loop rather than by running it.
      // ⛔ **BOTH readers, since `403`.** ⚠️ Reading only the first is what made `7b` red, and
      // leaving it that way would report FAIL over a closed finding on every future run — the
      // instrument that produced a finding has to be re-pointed at the fix.
      // ⚑ **679 · keyed by the asker AND the id** — the runner defaults to Codex, whose ids are
      // numbered per connection, so two workers' `number:N` would count as one (`679`'s sweep).
      for (const one of host.questionsForAPerson().rows)
        queueListed.add(questionKey(one.request.askedBy, one.request.requestId))
      for (const one of host.decisionsForAPerson().rows)
        queueListed.add(questionKey(one.request.askedBy, one.request.requestId))
      for (const sessionId of [...host.sessionIds]) {
        for (const request of waitingOnAPerson(sessionId)) {
          const already = personsAnswers.some(
            (one) => one.session === sessionId && one.requestId === request.requestId,
          )
          if (already) continue
          try {
            await personAnswersOne(sessionId, request)
          } catch (error) {
            // ⚠️ **Once per conversation, not once per pass.** The refusal that found the
            // owning-sink defect printed dozens of times a minute for ten minutes, which is how a
            // real signal becomes something a reader scrolls past.
            if (!cannotAnswer.has(sessionId)) {
              cannotAnswer.add(sessionId)
              say(
                `   the person could not answer ${request.requestId} on ${sessionId}: ` +
                  `${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500))
    }
  }

  /**
   * Every piece in this run's ledger — the pieces each recorded conversation was given, never a root
   * (D-016 · R1) — re-read every time, never captured once (347's own defect).
   */
  const pieces = (): readonly PieceRow[] =>
    store.recorded().flatMap((one) => [...store.piecesOwnedBy(one.sessionId)])
  /** The pieces `giver` gave `owner`, in the order they were given. */
  const theGiven = (owner: string, giver: string | null): readonly PieceRow[] =>
    pieces().filter((one) => one.owner === owner && one.giver === giver)
  const sessionsNow = (): string[] => [...host.sessionIds]
  const toolCallsOf = (sessionId: string): string[] =>
    store
      .events(sessionId)
      .map((one) => one.event)
      .filter(
        (one): one is Extract<TranscriptEvent, { type: 'tool_call' }> => one.type === 'tool_call',
      )
      .map((one) => one.name)

  /** ⚑ 669 · R17 — the identity row a slug names, from the store's own list, or null. */
  const identityRow = (slug: string) =>
    store.agentIdentities().find((one) => one.slug === slug) ?? null
  /** Who brought `slug` into being, as its row recorded at the `INSERT` that minted it (`598`). */
  const createdByRow = (slug: string) => identityRow(slug)?.createdBy ?? null

  /**
   * The conversation an AGENT started to run as `profileId`, derived from the ledger.
   *
   * ⛔ **The parent is the filter, and it has to be** (found on the first live run). Two
   * conversations ran as one slug in this tree until `669` — the handshake that brought the worker's
   * identity into being, and the one its project manager spawned — and picking by recency read the
   * handshake, reporting *"depth 0, spawned by undefined"* about a spawn that had in fact worked.
   * ⚑ A conversation an agent started is the one with a parent, and that stays the filter whatever
   * else a run opens as the same slug.
   */
  const spawnedAs = (profileId: string): string | null =>
    store
      .recorded()
      .filter((one) => one.profileId === profileId && store.parentOf(one.sessionId) !== null)
      .map((one) => one.sessionId)
      .at(-1) ?? null

  /**
   * ⚑ **D-014 · the CLI sub-agent tools the newest launch as `profileId` published** (row 1c), or
   * `null` when no launch as it published a tool inventory — which on Codex is every launch.
   */
  const subAgentToolsOf = (profileId: string): readonly string[] | null =>
    store
      .recorded()
      .filter((one) => one.profileId === profileId)
      .flatMap((one) => store.events(one.sessionId).map((entry) => entry.event))
      .flatMap((event) =>
        event.type === 'tool_inventory' && event.published !== null
          ? [event.published.tools.filter((name) => CLI_SUB_AGENT_TOOLS.includes(name))]
          : [],
      )
      .at(-1) ?? null

  /** How far below its root a piece sits, read off its label (a root is 0); -1 when unread. */
  const depthOf = (piece: string): number =>
    (store.workById(piece)?.label.split('.').length ?? 0) - 1

  /**
   * ⚑ **One piece, where it sits and whose it is**, in the words every tier row writes.
   */
  const whereItSits = (piece: PieceRow | null): string =>
    piece === null
      ? 'no piece from its giver'
      : `${piece.label} from ${piece.giver} at depth ${String(depthOf(piece.piece))}, ` +
        `state ${piece.state}`

  /**
   * ⚑ **D-016 · row 4, read the same way by both phases**: the worker the project manager brought
   * into existence by giving it its piece, one level below the ticket.
   *
   * ⚠️ **PASS is the app-shaped worker; FAIL is a worker in any other shape.** A project manager
   * that gave nobody anything is NOT PERFORMED, with every call it made named.
   */
  const theWorkersPiece = (
    pm: string,
    ticket: PieceRow | null,
  ): { verdict: Verdict; what: string } => {
    const explorer = spawnedAs(WORKER_PROFILE_ID)
    const parent = explorer === null ? null : store.parentOf(explorer)
    const first = explorer === null ? null : (theGiven(explorer, pm).at(0) ?? null)
    // ⚑ 669 · R17: one tier down, the same — the worker is one the project manager CREATED.
    const workerCreatedBy = createdByRow(WORKER_PROFILE_ID)
    const shaped =
      explorer !== null &&
      parent === pm &&
      first !== null &&
      ticket !== null &&
      first.parent === ticket.piece &&
      depthOf(first.piece) === 2 &&
      isDeepStrictEqual(workerCreatedBy, { by: 'an-agent', agent: PROJECT_MANAGER_PROFILE_ID })
    return {
      verdict: shaped ? 'PASS' : explorer !== null ? 'FAIL' : 'NOT PERFORMED',
      what:
        explorer === null
          ? `no conversation ran as \`${WORKER_PROFILE_ID}\`; the pm called ${JSON.stringify(toolCallsOf(pm))}`
          : `${explorer}, started by ${String(parent)}, holds ${whereItSits(first)}, under ` +
            `${String(first?.parent)} (the ticket is ${String(ticket?.piece)}); its identity ` +
            `created by ${JSON.stringify(workerCreatedBy)}`,
    }
  }

  /**
   * ⚑ **D-014 · row 6, read the same way by both phases**: the helper the worker brought into
   * existence by giving it a piece one level below its own, and the last refusal the worker was
   * handed on the way.
   *
   * ⚠️ **PASS is the app-shaped helper; FAIL is a helper in any other shape.** A worker that brought
   * none in is NOT PERFORMED, with every call it made and the refusal it met named, so a rail that
   * refused it is on the page rather than folded into *the worker did not try*.
   */
  const theWorkersHelper = (explorer: string): { verdict: Verdict; what: string } => {
    const helper = spawnedAs(HELPER_PROFILE_ID)
    const parent = helper === null ? null : store.parentOf(helper)
    const itsPiece = helper === null ? null : (theGiven(helper, explorer).at(0) ?? null)
    const createdBy = createdByRow(HELPER_PROFILE_ID)
    const refusal = refusedSpawnOf(store, explorer)
    const called = toolCallsOf(explorer).filter((name) =>
      VERBS_THAT_BRING_ONE_INTO_BEING.some((verb) => name.includes(verb)),
    )
    const shaped =
      helper !== null &&
      parent === explorer &&
      itsPiece !== null &&
      depthOf(itsPiece.piece) === 3 &&
      isDeepStrictEqual(createdBy, { by: 'an-agent', agent: WORKER_PROFILE_ID })
    return {
      verdict: shaped ? 'PASS' : helper !== null ? 'FAIL' : 'NOT PERFORMED',
      what:
        `the worker called ${JSON.stringify(called)}; ` +
        (helper === null
          ? `no conversation runs as \`${HELPER_PROFILE_ID}\``
          : `${helper} runs as \`${HELPER_PROFILE_ID}\`, started by ${String(parent)}, holds ` +
            `${whereItSits(itsPiece)}; its identity created by ${JSON.stringify(createdBy)}`) +
        `; the last refusal it was handed is ${refusal === null ? 'none' : JSON.stringify(refusal)}`,
    }
  }

  /** ⚑ **D-016 · the first file a reply handed in that this app KEPT**, as its resource row, or `null`. */
  const theFirstKept = (answered: PieceRow): ResourceRow | null =>
    answered.resources.flatMap((id) => {
      const row = store.resource(id)
      return row === null ? [] : [row]
    })[0] ?? null

  /** Row 9's evidence, the same sentence in both phases. */
  const theReplySaid = (answered: PieceRow, kept: ResourceRow | null): string =>
    `${answered.label} ${answered.state}, outcome ${String(answered.outcome)}, ` +
    `needs_user_action ${String(answered.needsUserAction)}, ` +
    (kept === null
      ? `resources ${JSON.stringify(answered.resources)}, none of them kept`
      : `resource ${kept.resource} ${kept.name} (${String(kept.bytes)} B)`)

  /**
   * ⚑ **Row 10's read, the same in both phases** — the door `read_document` goes through, and
   * whether the bytes it hands back carry the marker the worker wrote.
   *
   * A file arm supplies a kept path rather than inline text. This stage requires a Markdown
   * report, so a file arm fails the fixture rather than the read.
   */
  const theResourceSaid = (kept: ResourceRow): { carried: boolean; what: string } => {
    const body = host.readResource(kept.resource)
    const said = body.ok && body.content.as !== 'file' ? body.content.text : null
    const carried = said !== null && said.includes(RESOURCE_MARK)
    return {
      carried,
      what: body.ok
        ? `read_document → ok, ${String(said?.length ?? 0)} chars, ${RESOURCE_MARK} ` +
          (carried ? 'present' : 'ABSENT')
        : `read_document → refused ${JSON.stringify(body.refusal)}`,
    }
  }

  /**
   * 🔴 **Every step phase `a` managed to WRITE DOWN before it was killed** — which is not the same
   * set as the steps it performed, and `402` measured the gap.
   *
   * ⛔ **That run's Codex arm read `NOT REACHED` on rows 8–11 while the ledger held the evidence for
   * all four**: task #2 was `answered` and its document was in the registry — facts rows 14 and 18
   * then depended on — but phase `a` was killed *while it was still observing them*, so the notes
   * were never appended. ⚠️ A row whose observation the kill destroyed is exactly what `NOT REACHED`
   * means, and the table was right to say so; what was wrong was leaving it there when **the ledger
   * survives the kill and phase `b` can read it**. `402`'s response names this as the one follow-on
   * it did not spend another pair of live runs on.
   *
   * ⛔ **Only the steps with NO line at all are re-observed.** A step phase `a` judged is never
   * overwritten from here — the table takes the LAST line for a step, so re-judging a `FAIL` would
   * let a second look quietly upgrade a verdict the run earned.
   */
  const observedInPhaseA = new Set<string>(
    (existsSync(join(ROOT, 'journal.jsonl'))
      ? readFileSync(join(ROOT, 'journal.jsonl'), 'utf8').split('\n')
      : []
    )
      .filter((line) => line.trim() !== '')
      .flatMap((line) => {
        try {
          return [(JSON.parse(line) as { step: string }).step]
        } catch {
          return []
        }
      }),
  )

  /**
   * Re-observe one step from the ledger, and only if the kill destroyed its note.
   *
   * ⚠️ **`re-observed after the restart` is in every sentence it writes**, because a fact folded now
   * and a fact folded at the moment it happened are not the same evidence: this one cannot tell how
   * long anything took, and it is reading a database two processes have written.
   */
  const reObserve = (id: string, look: () => { verdict: Verdict; what: string } | null): void => {
    if (observedInPhaseA.has(id)) return
    const seen = look()
    if (seen === null) return
    note(id, seen.verdict, `re-observed after the restart · ${seen.what}`)
  }

  return {
    store,
    host,
    work,
    person,
    identityRow,
    claimed,
    theAttentionQueue,
    sessionsNow,
    subAgentToolsOf,
    spawnedAs,
    theGiven,
    createdByRow,
    depthOf,
    toolCallsOf,
    whereItSits,
    theWorkersPiece,
    pieces,
    theWorkersHelper,
    personsAnswers,
    queueListed,
    theFirstKept,
    theReplySaid,
    theResourceSaid,
    reObserve,
    db,
    isWatching: (): boolean => watching,
    stopWatching: (): void => {
      watching = false
    },
  }
}

export type Rig = ReturnType<typeof openLifecycleRig>

/**
 * A refusal this conversation was handed, in the conversation's own words — or `null`.
 *
 * ## ⚑ Three places, and `405` added the only one that is written LIVE
 *
 * ⛔ **`tool_refused` is the app's own row** — published by `RuntimeHost.noteRefusal` at the moment
 * a door refuses, from the payload handed to the model, before it reaches a wire. ⚠️ It is read
 * FIRST and it is read structurally: it carries the rail, the permanence and the retryability as
 * FIELDS, so nothing here has to match them out of JSON.
 *
 * ⚠️ **The other is `402`'s and can be empty, which is why it stays as a fallback.** The
 * normalised `tool_result` carries `ok` and a summary and never the tool's structured return. ⛔ **It
 * is still read**, because a ledger recorded before `405` has no `tool_refused` row at all and this
 * instrument is pointed at ledgers it did not write.
 *
 * ⚑ `null` is therefore a real answer — *nothing refused it, or this app cannot say what it told
 * the agent* — and row 6 prints it beside the helper it reads.
 */
/**
 * 🔴 **Every verb in this app by which a conversation can try to bring another one into being**
 * (`445`, found by this run's own first Codex arm).
 *
 * ⛔ **This list used to be the single string `'spawn_agent'`**, and row 6 read
 * *"the worker never tried to create an agent"* about a worker whose ledger holds
 * `brobot__create_agent` at ordinal 26 and `tool_refused · create_agent · may-not-create-agents ·
 * retryable false` at ordinal 32. ⚠️ **That sentence was not a miss; it was false**, which is the
 * sharper defect of the two.
 *
 * ⚑ **Derived from {@link TOOL_NAMES} being two verbs rather than one since `419`**, and the row
 * that reads this NAMES every call it found. ⚑ **D-016 · `give_work` in `spawn_agent`'s place**: it
 * is the verb that starts a conversation now, and brings an agent into being with `new`.
 */
const VERBS_THAT_BRING_ONE_INTO_BEING = ['give_work', 'create_agent'] as const

function refusedSpawnOf(
  store: SessionStore,
  sessionId: string,
): { tool: string; rail: string; permanence: string; retryable: boolean } | null {
  // ⛔ **The app's own record, scoped to the verbs this function is named for.** ⚠️ The scan below
  // cannot be: it matches `"outcome":"refused"` anywhere in a row, so a `message_agent` refusal in
  // the same ledger would be handed back as this worker's give.
  const recorded = store
    .events(sessionId)
    .map((one) => one.event)
    .filter(
      (event): event is Extract<TranscriptEvent, { type: 'tool_refused' }> =>
        event.type === 'tool_refused' &&
        (VERBS_THAT_BRING_ONE_INTO_BEING as readonly string[]).includes(event.tool),
    )
  const own = recorded.at(-1)
  if (own !== undefined) {
    return { tool: own.tool, rail: own.rail, permanence: own.permanence, retryable: own.retryable }
  }
  const haystacks = store.events(sessionId).map((one) => JSON.stringify(one.event))
  const refusals = haystacks.flatMap((raw) => {
    const rail = /"rail":"([a-z-]+)"/.exec(raw)
    if (rail === null || !raw.includes('"outcome":"refused"')) return []
    const permanence = /"permanence":"([a-z-]+)"/.exec(raw)
    return [
      {
        tool: 'unrecorded',
        rail: rail[1] ?? 'unnamed',
        permanence: permanence?.[1] ?? 'unknown',
        retryable: !raw.includes('"retryable":false'),
      },
    ]
  })
  return refusals.at(-1) ?? null
}
