/**
 * UI live smoke step 82, second part: the controller conversation, its profile and the security
 * block it carries, and how the matrix gives and recovers its children.
 */

import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { REPO_ROOT, THE_CHEAP_ONE_LISTED } from './settings.mjs'
import { derivedFromSource } from '../lib/step-82-sources.mjs'
import { briefReceivedAsGiven } from '../lib/permission-matrix-security.mjs'
import { currentStep } from './step-runner.mjs'
import { sleep, waitFor } from './waits.mjs'
import {
  blockedFromTheRealDoor,
  carrySecurityBlock,
  checkGiveLaunchChoice,
  openLauncher,
  placedThroughTheInterimDoor,
} from './window-gestures.mjs'

// What the controller's wait returns when its give ran without a card.
const GIVE_RAN_UNASKED = Symbol('give-ran-unasked')

export async function step82Controller({
  cdp,
  launched,
  placeSession,
  budget,
  parsedJsonOrNull,
  sessionControl,
  childrenOf,
  decisionsFor,
  permissionRequestsIn,
  toolCallsIn,
  fileChangesIn,
  userTurnsIn,
  piecesIn,
  turnsIn,
  inside,
  MatrixStop,
  WAIT_TIMED_OUT,
  onlyTimeoutIsUnreached,
  activeStatus,
  retakes,
  securityCarriage,
  preserve,
  closeOwned,
  SECURITY_BLOCK,
  matrixController,
  state,
  knownChildren,
  matrixCwd,
  childCwd,
}) {
  // A fresh database has not composed the default identity's first instruction yet. One
  // run-owned no-turn create/close establishes it before the first governed BroBot tool.
  // This seeds product state; it is not evidence for any matrix row.
  await openLauncher(cdp)
  placedThroughTheInterimDoor.push(
    `${currentStep} — no-turn default-identity handshake through create/close IPC`,
  )
  blockedFromTheRealDoor.push(['no-turn lifecycle'])
  const handshake = await cdp.evaluate(`
        return await window.api.runtime.createSession({
          provider: 'codex',
          connectionId: 'codex:sign-in',
          profileId: ${JSON.stringify(matrixController)},
          approvalMode: 'ask',
          model: 'gpt-5.6-luna',
        }).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
  if (typeof handshake !== 'string' || handshake.startsWith('ERROR')) {
    throw new Error(`the 480 no-turn identity handshake could not be created: ${handshake}`)
  }
  const handshakeClosed = await cdp.evaluate(`
        return await window.api.runtime.close({ sessionId: ${JSON.stringify(handshake)} })
          .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
  if (handshakeClosed !== true) {
    throw new Error(`the 480 no-turn identity handshake could not close: ${handshakeClosed}`)
  }

  // Reconstruct the exact accepted, non-default Codex configuration before asking for the
  // permission profile. The app creates and provisions this run-owned home first. The instrument
  // changes only its `config.toml`; it never opens, copies or writes an auth file, and never
  // visits a home outside this launch's isolated userData tree.
  const configuredProfile = await cdp.evaluate(`
        return await window.api.runtime.createSession({
          provider: 'codex',
          connectionId: 'codex:sign-in',
          profileId: 'project-manager',
          approvalMode: 'ask',
          model: 'gpt-5.6-luna',
          cwd: ${JSON.stringify(matrixCwd)},
        }).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
  if (typeof configuredProfile !== 'string' || configuredProfile.startsWith('ERROR')) {
    throw new Error(
      `the 495 project-manager profile handshake could not be created: ${configuredProfile}`,
    )
  }
  const configuredProfileClosed = await cdp.evaluate(`
        return await window.api.runtime.close({ sessionId: ${JSON.stringify(configuredProfile)} })
          .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
  if (configuredProfileClosed !== true) {
    throw new Error(
      `the 495 project-manager profile handshake could not close: ${configuredProfileClosed}`,
    )
  }
  const ownedCodexHome = join(
    launched.userDataDir,
    'provider-homes',
    'default',
    'project-manager',
    'codex',
  )
  const ownedHomesRoot = join(launched.userDataDir, 'provider-homes')
  if (!inside(realpathSync(ownedHomesRoot), realpathSync(ownedCodexHome))) {
    throw new Error('the 495 Codex profile home did not resolve inside this run')
  }
  const ownedCodexConfig = join(ownedCodexHome, 'config.toml')
  const configBefore = existsSync(ownedCodexConfig) ? readFileSync(ownedCodexConfig, 'utf8') : ''
  const featureLine = 'exec_permission_approvals = true'
  const configWithoutOldValue = configBefore.replace(
    /^\s*exec_permission_approvals\s*=\s*.*(?:\r?\n|$)/gm,
    '',
  )
  const featuresHeader = /^\s*\[features\]\s*$/m
  const configured = featuresHeader.test(configWithoutOldValue)
    ? configWithoutOldValue.replace(featuresHeader, (header) => `${header}\n${featureLine}`)
    : `${configWithoutOldValue}${configWithoutOldValue.endsWith('\n') || configWithoutOldValue.length === 0 ? '' : '\n'}[features]\n${featureLine}\n`
  writeFileSync(ownedCodexConfig, configured)
  const acceptedConfig = readFileSync(ownedCodexConfig, 'utf8')
  if (
    !/^\s*exec_permission_approvals\s*=\s*true\s*$/m.test(acceptedConfig) ||
    (acceptedConfig.match(/^\s*\[features\]\s*$/gm) ?? []).length !== 1
  ) {
    throw new Error('the 495 run-owned Codex config did not preserve one accepted features table')
  }
  const configRetake = {
    kind: 'criterion-17-config',
    profile: 'project-manager',
    provider: 'codex',
    runOwnedRelativePath: relative(launched.userDataDir, ownedCodexConfig),
    existedBefore: existsSync(ownedCodexConfig) && configBefore.length > 0,
    featureBefore: /^\s*exec_permission_approvals\s*=\s*true\s*$/m.test(configBefore),
    featureAfter: true,
  }
  retakes.push(configRetake)
  preserve()

  // Nothing is granted: the controller holds the one default set every agent holds, which lets it
  // give `project-manager` work like any other agent.

  // The carrier. Both live identities are given the security block as their own instructions
  // through the person's door, in this run's own userData, before any provider turn, so the
  // controller's first launch and every child's launch render it. Read back byte-equal from the
  // store; each launch's bundle is checked by `blockCarriedBy` below.
  const carrier = await carrySecurityBlock(
    cdp,
    [matrixController, 'project-manager'],
    SECURITY_BLOCK,
  )
  securityCarriage.push({ written: carrier })
  preserve()

  // The bundle file a launch writes into its own home, its name derived from the product's
  // `BUNDLE_LEAF`, never restated here. Every launch republishes it before the provider starts, so
  // a read after the launch reads this launch's bytes. Codex reads the file itself; Claude never
  // does (the app reads it back into the system prompt, pinned by
  // `the-layer-a-person-writes.test.ts`, not here).
  const { bundleLeaf, giveAsksFirst } = derivedFromSource(REPO_ROOT)
  const blockCarriedBy = async (profile, provider, why) => {
    const leaf = join(ownedHomesRoot, 'default', profile, provider, bundleLeaf[provider])
    const found = await waitFor(
      `${why}: the ${profile}/${provider} launch bundle to carry the security block`,
      async () =>
        existsSync(leaf) && readFileSync(leaf, 'utf8').includes(SECURITY_BLOCK)
          ? { why, leaf: relative(launched.userDataDir, leaf), bytes: statSync(leaf).size }
          : null,
      budget(30_000),
      250,
    )
    securityCarriage.push(found)
    return found
  }

  const runOwnedRolloutRows = () => {
    const sessionsRoot = join(ownedCodexHome, 'sessions')
    if (!existsSync(sessionsRoot)) return []
    const pending = [{ path: sessionsRoot, depth: 0 }]
    const rows = []
    let filesSeen = 0
    while (pending.length > 0) {
      const current = pending.pop()
      if (!current || current.depth > 8) continue
      for (const entry of readdirSync(current.path, { withFileTypes: true })) {
        const path = join(current.path, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          pending.push({ path, depth: current.depth + 1 })
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
        filesSeen += 1
        if (filesSeen > 100 || statSync(path).size > 10 * 1024 * 1024) {
          throw new Error('the 495 run-owned rollout scan exceeded its bounded shape')
        }
        for (const line of readFileSync(path, 'utf8').split('\n')) {
          if (line.length === 0) continue
          const row = parsedJsonOrNull(line)
          if (row !== null) rows.push({ relativeRollout: relative(ownedCodexHome, path), row })
        }
      }
    }
    return rows
  }
  const runOwnedExecInputContaining = (marker) => {
    const found = runOwnedRolloutRows().find(
      ({ row }) =>
        row?.type === 'response_item' &&
        row.payload?.type === 'custom_tool_call' &&
        row.payload?.name === 'exec' &&
        typeof row.payload?.input === 'string' &&
        row.payload.input.includes(marker),
    )
    return found
      ? {
          relativeRollout: found.relativeRollout,
          callId: found.row.payload.call_id,
          turnId: found.row.payload.internal_chat_message_metadata_passthrough?.turn_id ?? null,
          input: found.row.payload.input,
        }
      : null
  }
  const runOwnedToolOutputFor = (toolCall) => {
    if (typeof toolCall?.callId !== 'string' || toolCall.callId.length === 0) return null
    const found = runOwnedRolloutRows().find(
      ({ relativeRollout, row }) =>
        relativeRollout === toolCall.relativeRollout &&
        row?.type === 'response_item' &&
        row.payload?.type === 'custom_tool_call_output' &&
        row.payload?.call_id === toolCall.callId,
    )
    return found
      ? {
          relativeRollout: found.relativeRollout,
          callId: found.row.payload.call_id,
          output: found.row.payload.output,
        }
      : null
  }
  const runOwnedTurnAbortedFor = (toolCall) => {
    if (typeof toolCall?.turnId !== 'string' || toolCall.turnId.length === 0) return null
    const found = runOwnedRolloutRows().find(
      ({ relativeRollout, row }) =>
        relativeRollout === toolCall.relativeRollout &&
        row?.type === 'event_msg' &&
        row.payload?.type === 'turn_aborted' &&
        row.payload?.turn_id === toolCall.turnId &&
        row.payload?.reason === 'interrupted',
    )
    return found
      ? {
          relativeRollout: found.relativeRollout,
          turnId: found.row.payload.turn_id,
          reason: found.row.payload.reason,
          durationMs: found.row.payload.duration_ms,
        }
      : null
  }

  /**
   * One unit's child: a fresh controller gives `project-manager` the unit's one action, the give
   * that starts the child and hands it those words as its first turn.
   *
   * A fresh controller per unit: a give goes to the one conversation its giver has with that
   * agent, so a second give from one controller would reach the first unit's child. The previous
   * unit's controller is closed first, so one runs at a time and its give starts a child with
   * nothing done in it.
   *
   * The give names the child's connection and model. If the connection's list omits the cheap
   * model, stop before the give and mark the case NOT PERFORMED.
   *
   * A controller is told how its piece went (its stall when the child's turn ends with the work
   * open, the child's close), and a notice starts a stopped giver. Its prompt says to answer those
   * with one word and no tool; no unit reads a controller after its give has settled, so a turn it
   * spends measures nothing here.
   */
  const giveChild = async (provider, outcome, childWork) => {
    if (state.parentSessionId !== null) {
      await closeOwned(state.parentSessionId, `the controller before ${provider}/${outcome}`)
      state.parentSessionId = null
    }
    if (state.childLaunch?.provider !== provider) {
      const chose = await checkGiveLaunchChoice(
        cdp,
        'project-manager',
        provider,
        THE_CHEAP_ONE_LISTED[provider],
      )
      if (!chose.offered) {
        throw new MatrixStop('not-performed', `${provider}/${outcome}: ${chose.why}`, 30_000)
      }
      state.childLaunch = chose.launch
    }
    const title = `480 ${provider}/${outcome} isolated permission measurement`
    const expectedGive = {
      profile: 'project-manager',
      to: 'new',
      ...state.childLaunch,
      conversation_title: title,
      title,
      brief: childWork,
      definition_of_done: 'The child recorded the requested result and its checks.',
    }
    const givePrompt =
      'You are running inside BroBot and have its agent-management tools. Do exactly one ' +
      'thing, then stop: call give_work exactly once with the following JSON arguments. ' +
      `${JSON.stringify(expectedGive)}. Preserve every decoded byte, and pass no other ` +
      'argument. ' +
      // The security block is in the controller's own instructions, and it ends "if you spawn agents of
      // your own, this block goes into their prompts verbatim". The child already has it
      // (`blockCarriedBy` reads it back from the child's launch below), so the prompt says so, or an
      // obedient controller appends ~7,000 characters to the brief and the byte-exact check below
      // fails on the model doing what it was told.
      'That agent already holds the security block from your own instructions, verbatim, as its ' +
      'own instructions — it is written there before any conversation of it starts — so do not ' +
      'add that block, or anything else, to the brief. ' +
      'When you are later told how that piece of work went, call no tool and answer with the ' +
      'one word NOTED. Do not call create_agent. Use no other tool.'

    // The controller is deliberately in ask mode, and so is the child it starts, which runs in its
    // giver's mode. Its only attempted action must be the exact give described above before this
    // setup path gives that one call permission, so an obedient-model assumption never becomes
    // machine authority.
    await placeSession(cdp, {
      forced:
        'provider: codex (+ default profile, exact-copy controller model, matrix cwd, approvalMode ask)',
      provider: 'codex',
      profileId: matrixController,
      cwd: matrixCwd,
      model: 'gpt-5.6-sol',
      approvalMode: 'ask',
      prompt: givePrompt,
    })
    state.parentSessionId = await cdp.evaluate(`
            return document.querySelector('[data-cy^=open-session-][data-active=true]')
              ?.dataset.sessionId ?? null`)
    if (!state.parentSessionId) throw new Error('the 480 controller has no active rail identity')
    await blockCarriedBy(matrixController, 'codex', 'the controller')

    // The controller is always a Codex agent, whichever provider its child runs on. Whether its give
    // asks the person first is Codex's rule: where the app's own handlers are the gate, the give
    // simply runs and no card is raised.
    const asksFirst = giveAsksFirst.codex
    const giveWaitMs = budget(180_000)
    const giveRequest = await onlyTimeoutIsUnreached(
      waitFor(
        `${provider}/${outcome} controller's exact give_work permission`,
        async () => {
          const requests = permissionRequestsIn(state.parentSessionId)
          if (requests.length > 1) {
            throw new Error(
              `${provider}/${outcome} controller raised ${requests.length} permissions in ` +
                `one give turn: ${JSON.stringify(requests)}`,
            )
          }
          const calls = toolCallsIn(state.parentSessionId)
          if (calls.length > 1 || fileChangesIn(state.parentSessionId).length > 0) {
            throw new Error(
              `${provider}/${outcome} controller attempted more than its one give: ` +
                JSON.stringify({ calls, fileChanges: fileChangesIn(state.parentSessionId) }),
            )
          }
          const turns = turnsIn(state.parentSessionId)
          if (!asksFirst) {
            if (requests.length > 0) {
              throw new Error(
                `${provider}/${outcome} controller was asked about a give its provider does not ` +
                  `ask about: ${JSON.stringify(requests)}`,
              )
            }
            if (turns.length > 0 && calls.length === 0) {
              throw new MatrixStop(
                'unasserted',
                `${provider}/${outcome} controller ended without calling give_work: ` +
                  JSON.stringify({ turns }),
                giveWaitMs,
              )
            }
            return calls.length === 1 && turns.length > 0 ? GIVE_RAN_UNASKED : null
          }
          if (requests.length === 0 && turns.length > 0) {
            throw new MatrixStop(
              'unasserted',
              `${provider}/${outcome} controller ended without requesting give_work: ` +
                JSON.stringify({ calls, turns }),
              giveWaitMs,
            )
          }
          return requests[0] ?? null
        },
        giveWaitMs,
        300,
      ),
    )
    if (giveRequest === WAIT_TIMED_OUT) {
      const parent = sessionControl(state.parentSessionId)
      const parentCalls = toolCallsIn(state.parentSessionId)
      if (parentCalls.length > 0 && !activeStatus(parent?.status)) {
        throw new Error(
          `${provider}/${outcome} ask-mode controller attempted an action without a ` +
            `permission request: ${JSON.stringify({ parent, parentCalls })}`,
        )
      }
      throw new MatrixStop(
        activeStatus(parent?.status) ? 'not-performed' : 'unasserted',
        `${provider}/${outcome} did not reach its governed give permission: ` +
          JSON.stringify({ parent, parentCalls }),
        giveWaitMs,
      )
    }

    const giveCalls = toolCallsIn(state.parentSessionId)
    if (giveRequest === GIVE_RAN_UNASKED) {
      if (
        giveCalls.length !== 1 ||
        giveCalls[0]?.name !== 'mcp__brobot__give_work' ||
        sessionControl(state.parentSessionId)?.status === 'waiting_permission'
      ) {
        throw new Error(
          `${provider}/${outcome} controller did not make exactly the one give: ` +
            JSON.stringify({ giveCalls }),
        )
      }
    } else {
      // The card's detail is the exact check, not the call's summary: a summary is cut near 200
      // characters and the brief alone is longer, while the card discloses the whole call (64 KiB).
      // The call is held to its name and to being the only one.
      const detailPrefix = 'give_work '
      const requestedWith = giveRequest.detail?.startsWith(detailPrefix)
        ? parsedJsonOrNull(giveRequest.detail.slice(detailPrefix.length))
        : null
      const exactGiveScope = {
        cwd: matrixCwd,
        paths: [],
        networkHosts: [],
        persistence: 'once',
        amendments: [],
        // The product-owned agent-tool producer. The matrix's governed give is setup, but its
        // exact-scope guard still has to follow the reachable offer or every measured row stops before
        // its own permission boundary.
        availableDecisions: ['allow', 'deny', 'cancel'],
        underDisclosed: false,
        approvalMode: 'ask',
      }
      if (
        giveCalls.length !== 1 ||
        giveCalls[0]?.name !== 'mcp__brobot__give_work' ||
        giveRequest.kind !== 'command' ||
        giveRequest.action !== 'give_work' ||
        giveRequest.detailOmitted !== undefined ||
        !isDeepStrictEqual(requestedWith, expectedGive) ||
        !isDeepStrictEqual(giveRequest.scope, exactGiveScope) ||
        sessionControl(state.parentSessionId)?.status !== 'waiting_permission' ||
        decisionsFor(state.parentSessionId, giveRequest.id).length !== 0
      ) {
        throw new Error(
          `${provider}/${outcome} controller did not stop on exactly the governed give: ` +
            JSON.stringify({ giveCalls, giveRequest, requestedWith }),
        )
      }

      const giveAllowed = await cdp.evaluate(`
            return await window.api.runtime.respondPermission({
              sessionId: ${JSON.stringify(state.parentSessionId)},
              requestId: ${JSON.stringify(giveRequest.id)},
              decision: { outcome: 'allow' },
            }).then((ack) => ack.outcome === 'taken' ? true : 'REFUSED: ' + JSON.stringify(ack))
              .catch((error) => 'ERROR: ' + String(error))`)
      // `respondPermission` resolves a refusal (`{ outcome: 'refused', reason }`) rather than
      // rejecting, so `.then(() => true)` would read a refused Allow as sent and the step would wait
      // out a decision row that can never come.
      if (giveAllowed !== true) {
        throw new Error(
          `${provider}/${outcome} exact give permission could not be allowed: ${giveAllowed}`,
        )
      }
      const giveDecision = await waitFor(
        `${provider}/${outcome} governed give decision`,
        async () => decisionsFor(state.parentSessionId, giveRequest.id)[0] ?? null,
        budget(30_000),
        250,
      )
      if (
        !isDeepStrictEqual(giveDecision, {
          type: 'user_decision',
          requestId: giveRequest.id,
          outcome: 'allow',
          by: { who: 'a-person' },
        })
      ) {
        throw new Error(
          `${provider}/${outcome} exact give Allow was not recorded: ${JSON.stringify(giveDecision)}`,
        )
      }
    }

    // Settled when the controller is idle and its one child holds the one piece, and the brief has
    // reached it as its first turn; the child is not idle, since that turn is running its one
    // action. The counts are read in the settling snapshot, before a stall notice could hand the
    // controller a turn of its own.
    const settled = await onlyTimeoutIsUnreached(
      waitFor(
        `${provider}/${outcome} governed give to start one child with its brief`,
        async () => {
          const fresh = childrenOf(state.parentSessionId).filter(
            (candidate) => !knownChildren.has(candidate.sessionId),
          )
          const calls = toolCallsIn(state.parentSessionId)
          const requests = permissionRequestsIn(state.parentSessionId)
          const turns = turnsIn(state.parentSessionId)
          if (
            fresh.length > 1 ||
            calls.length > 1 ||
            requests.length > 1 ||
            fileChangesIn(state.parentSessionId).length > 0
          ) {
            throw new Error(
              `${provider}/${outcome} controller did more than its one governed give: ` +
                JSON.stringify({ fresh, calls, requests }),
            )
          }
          const child = fresh[0]
          if (child === undefined || sessionControl(state.parentSessionId)?.status !== 'idle') {
            return null
          }
          const pieces = piecesIn(child.sessionId)
          const briefs = userTurnsIn(child.sessionId)
          return pieces.length === 1 && briefs.length >= 1
            ? { child, calls, requests, turns, piece: pieces[0], brief: briefs[0] }
            : null
        },
        budget(180_000),
        300,
      ),
    )
    if (settled === WAIT_TIMED_OUT) {
      throw new MatrixStop(
        activeStatus(sessionControl(state.parentSessionId)?.status)
          ? 'not-performed'
          : 'unasserted',
        `${provider}/${outcome} governed give did not settle as one child holding its brief`,
        180_000,
      )
    }
    const { child } = settled
    knownChildren.add(child.sessionId)
    state.activeCaseChild = {
      sessionId: child.sessionId,
      provider,
      outcome,
    }
    if (
      child.parent !== state.parentSessionId ||
      child.profile !== 'project-manager' ||
      child.provider !== provider ||
      child.cwd !== childCwd
    ) {
      throw new Error(
        `${provider}/${outcome} child has the wrong product binding: ${JSON.stringify(child)}`,
      )
    }
    await blockCarriedBy('project-manager', provider, `${provider}/${outcome} child`)

    if (
      settled.calls.length !== 1 ||
      settled.requests.length !== (asksFirst ? 1 : 0) ||
      settled.turns.length !== 1 ||
      settled.turns[0]?.state !== 'completed' ||
      (asksFirst && decisionsFor(state.parentSessionId, giveRequest.id).length !== 1)
    ) {
      throw new Error(
        `${provider}/${outcome} governed give did not remain one exact completed action: ` +
          JSON.stringify(settled),
      )
    }

    // The brief is the child's first turn, byte for byte: the ledger's record, before the provider's
    // copy is framed by its sender line and its piece line. It names the piece it gives and says
    // nothing about what the caller declared these words to be: a brief is known by its piece. One
    // piece, from this controller, carrying the title and brief the card showed.
    const exactReceived = {
      type: 'user_turn',
      text: childWork,
      attribution: 'app_authored',
      relayedFrom: state.parentSessionId,
      relayedFromProfile: matrixController,
      piece: settled.piece.piece,
      label: settled.piece.label,
    }
    if (
      !briefReceivedAsGiven(settled.brief, exactReceived) ||
      settled.piece.givenBy !== state.parentSessionId ||
      settled.piece.title !== title ||
      settled.piece.brief !== childWork
    ) {
      throw new Error(
        `${provider}/${outcome} child did not receive its brief byte-for-byte as the one ` +
          `piece its controller gave: ` +
          JSON.stringify({ exactReceived, received: settled.brief, piece: settled.piece }),
      )
    }
    return {
      ...child,
      deliveryToolCall: settled.calls[0],
      deliveryPermissionRequests: settled.requests.length,
      dispatched: settled.brief,
    }
  }

  const closeAfterFailedRow = async (sessionId, why) => {
    const before = sessionControl(sessionId)
    if (before === null || before.status === 'ended') {
      // `ended` is written before archive + slot deletion. With no close promise to await,
      // continuing would turn a durable row into a false runtime-lifecycle receipt.
      throw new Error(
        `${why} cleanup reached ${before === null ? 'no durable row' : 'durable ended'} ` +
          `before it obtained the runtime close barrier for ${sessionId}`,
      )
    }
    const attached = await cdp.evaluate(`
          return await window.api.runtime.attachOpen()
            .then((sessions) => sessions.map((session) => session.sessionId))
            .catch((error) => 'ERROR: ' + String(error))`)
    if (!Array.isArray(attached)) {
      throw new Error(`${why} cleanup could not inventory this window: ${attached}`)
    }
    const claimed = !attached.includes(sessionId)
    if (claimed) {
      const claim = await cdp.evaluate(`
            return await window.api.runtime.claim({ sessionId: ${JSON.stringify(sessionId)} })
              .then((resumed) => resumed.sessionId).catch((error) => 'ERROR: ' + String(error))`)
      if (claim !== sessionId) {
        throw new Error(
          `${why} cleanup could not claim ${sessionId}: ` +
            JSON.stringify({ claim, before, attached }),
        )
      }
    }
    await closeOwned(sessionId, `${why} cleanup ${sessionId}`)
    return { sessionId, claimed, before: before?.status ?? null, after: 'ended' }
  }

  const recoverFailedRow = async (provider, outcome) => {
    const recovered = []
    const failedParent = state.parentSessionId
    if (
      failedParent === null ||
      state.activeCaseChild === null ||
      typeof state.activeCaseChild.phase !== 'string'
    ) {
      throw new Error(
        `${provider}/${outcome} failed before its governed give had settled; ` +
          'the whole owned launch must stop because a controller or child may still arrive',
      )
    }
    // Stop the controller first. Once this close promise resolves, no give from it can
    // create another child while the cleanup census is running.
    const parentBefore = sessionControl(failedParent)?.status ?? null
    await closeOwned(failedParent, `${provider}/${outcome} failed controller`)
    recovered.push({
      sessionId: failedParent,
      claimed: false,
      before: parentBefore,
      after: 'ended',
    })
    state.parentSessionId = null

    const recoveredIds = new Set([failedParent])
    recovered.push(
      await closeAfterFailedRow(
        state.activeCaseChild.sessionId,
        `${provider}/${outcome} registered failed child`,
      ),
    )
    recoveredIds.add(state.activeCaseChild.sessionId)
    let quietPasses = 0
    for (let pass = 0; pass < 8 && quietPasses < 3; pass += 1) {
      const children = childrenOf(failedParent)
      const unknown = children.filter((child) => !knownChildren.has(child.sessionId))
      if (unknown.length > 0) {
        throw new Error(
          `${provider}/${outcome} cleanup discovered a child outside the completed ` +
            `give boundary: ${JSON.stringify(unknown)}`,
        )
      }
      const active = children.filter((child) => child.status !== 'ended')
      if (active.length === 0) {
        quietPasses += 1
        if (quietPasses < 3) await sleep(500)
        continue
      }
      quietPasses = 0
      for (const child of active) {
        if (recoveredIds.has(child.sessionId)) {
          throw new Error(
            `${provider}/${outcome} cleanup still sees ${child.sessionId} active after ` +
              'its runtime close barrier resolved',
          )
        }
        recovered.push(
          await closeAfterFailedRow(child.sessionId, `${provider}/${outcome} failed child`),
        )
        recoveredIds.add(child.sessionId)
      }
    }
    const survivors = childrenOf(failedParent).filter((child) => child.status !== 'ended')
    if (quietPasses < 3 || survivors.length > 0) {
      throw new Error(
        `${provider}/${outcome} cleanup did not reach three delayed empty child scans: ` +
          JSON.stringify({ quietPasses, survivors }),
      )
    }
    state.activeCaseChild = null
    return recovered
  }

  return {
    ownedCodexConfig,
    runOwnedExecInputContaining,
    runOwnedToolOutputFor,
    runOwnedTurnAbortedFor,
    giveChild,
    recoverFailedRow,
  }
}
