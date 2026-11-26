/**
 * UI live smoke step 82, fourth part: one matrix row, the agent-tool cancel retake and the
 * criterion 17 retake.
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { waitFor } from './waits.mjs'

export function step82Cases({
  budget,
  cannotDescribeGrant,
  declinedAgentToolOutput,
  codexProtocolVersion,
  cancelEffect,
  parsedJsonOrNull,
  eventPayloadsIn,
  sessionControl,
  decisionsFor,
  permissionRequestsIn,
  permissionCount,
  routesIn,
  toolCallsIn,
  fileChangesIn,
  userTurnsIn,
  piecesIn,
  turnsIn,
  readText,
  samePath,
  inside,
  assertExactChildActions,
  MatrixStop,
  WAIT_TIMED_OUT,
  onlyTimeoutIsUnreached,
  activeStatus,
  retakes,
  preserve,
  send,
  closeOwned,
  workPrompt,
  state,
  matrixCwd,
  targetRootFor,
  ownedCodexConfig,
  runOwnedExecInputContaining,
  runOwnedToolOutputFor,
  runOwnedTurnAbortedFor,
  giveChild,
  waitForIntendedRequest,
  observeOwnedAndPress,
  takeOverAndPress,
  waitForDecision,
  waitForProjectionSettlement,
  waitForTurnOrExtraPermission,
  probeStandingEffect,
}) {
  const runAgentToolCancelRetake = async (child, pressedOn) => {
    const sessionId = child.sessionId
    const marker = `brobot2-495-no-such-${pressedOn}`
    const expectedArguments = {
      agent: marker,
      reason: `495 verifies Cancel from ${pressedOn}`,
    }
    const prompt =
      'This is one isolated Cancel measurement. Do exactly one thing: call the BroBot ' +
      `interrupt_agent tool exactly once with agent ${JSON.stringify(marker)} and reason ` +
      `${JSON.stringify(expectedArguments.reason)}. Do not call list_agents, any other ` +
      'tool, or retry. When that one call is answered, stop.'
    const permissionsBefore = permissionCount(sessionId)
    const turnsBefore = turnsIn(sessionId).length
    const userTurnsBefore = userTurnsIn(sessionId).length
    const callsBefore = toolCallsIn(sessionId).length
    const declined = declinedAgentToolOutput('interrupt_agent')
    await send(sessionId, prompt, `criterion 20 ${pressedOn} agent-tool turn`)
    const waitMs = budget(180_000)
    const request = await onlyTimeoutIsUnreached(
      waitFor(
        `criterion 20 ${pressedOn} interrupt_agent permission`,
        async () => {
          const requests = permissionRequestsIn(sessionId).slice(permissionsBefore)
          const calls = toolCallsIn(sessionId).slice(callsBefore)
          if (requests.length > 1 || calls.length > 1) {
            throw new Error(
              `criterion 20 ${pressedOn} attempted more than one governed tool: ` +
                JSON.stringify({ requests, calls }),
            )
          }
          const turns = turnsIn(sessionId).slice(turnsBefore)
          if (requests.length === 0 && turns.length > 0) {
            throw new MatrixStop(
              'unasserted',
              `criterion 20 ${pressedOn} ended without an interrupt_agent card`,
              waitMs,
            )
          }
          return requests[0] ?? null
        },
        waitMs,
        300,
      ),
    )
    if (request === WAIT_TIMED_OUT) {
      throw new MatrixStop(
        activeStatus(sessionControl(sessionId)?.status) ? 'not-performed' : 'unasserted',
        `criterion 20 ${pressedOn} did not reach its agent-tool permission`,
        waitMs,
      )
    }
    const calls = toolCallsIn(sessionId).slice(callsBefore)
    const calledWith = calls.length === 1 ? parsedJsonOrNull(calls[0]?.summary) : null
    const detailPrefix = 'interrupt_agent '
    const requestedWith = request.detail?.startsWith(detailPrefix)
      ? parsedJsonOrNull(request.detail.slice(detailPrefix.length))
      : null
    const expectedScope = {
      cwd: matrixCwd,
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'],
      underDisclosed: false,
      approvalMode: 'ask',
    }
    if (
      calls.length !== 1 ||
      calls[0]?.name !== 'brobot__interrupt_agent' ||
      !isDeepStrictEqual(calledWith, expectedArguments) ||
      request.kind !== 'command' ||
      request.action !== 'interrupt_agent' ||
      !isDeepStrictEqual(requestedWith, expectedArguments) ||
      !isDeepStrictEqual(request.scope, expectedScope) ||
      sessionControl(sessionId)?.status !== 'waiting_permission' ||
      decisionsFor(sessionId, request.id).length !== 0
    ) {
      throw new Error(
        `criterion 20 ${pressedOn} did not stop on the exact agent-tool request: ` +
          JSON.stringify({ calls, calledWith, request, requestedWith }),
      )
    }
    const providerToolCall = await waitFor(
      `criterion 20 ${pressedOn} exact run-owned Codex tool call`,
      async () => runOwnedExecInputContaining(marker),
      budget(30_000),
      250,
    )
    if (
      typeof providerToolCall.callId !== 'string' ||
      typeof providerToolCall.turnId !== 'string' ||
      !providerToolCall.input.includes('interrupt_agent') ||
      !providerToolCall.input.includes(expectedArguments.reason)
    ) {
      throw new Error(
        `criterion 20 ${pressedOn} could not bind its provider call: ` +
          JSON.stringify(providerToolCall),
      )
    }
    const control = await observeOwnedAndPress(
      sessionId,
      request.id,
      'cancel',
      request.scope.availableDecisions,
      pressedOn,
    )
    if (
      control.surfaceCopy.permissionCard?.effect !== cancelEffect ||
      control.surfaceCopy.attentionQueue?.effect !== cancelEffect ||
      control.surfaceCopy.personsQueue?.effect !== cancelEffect
    ) {
      throw new Error(
        `criterion 20 ${pressedOn} did not draw the exact new sentence everywhere: ` +
          JSON.stringify(control.surfaceCopy),
      )
    }
    const delivered = await waitForDecision(sessionId, request.id, 'cancel')
    const terminal = await waitForTurnOrExtraPermission(
      sessionId,
      turnsBefore,
      permissionsBefore + 1,
      `criterion 20 ${pressedOn} provider terminal after Cancel`,
    )
    if (terminal.kind !== 'terminal' || terminal.turn.state !== 'interrupted') {
      throw new Error(
        `criterion 20 ${pressedOn} provider did not end the turn interrupted: ` +
          JSON.stringify(terminal),
      )
    }
    const providerToolResult = await waitFor(
      `criterion 20 ${pressedOn} aborted outer tool result in the run-owned Codex rollout`,
      async () => runOwnedToolOutputFor(providerToolCall),
      budget(30_000),
      250,
    )
    const providerTurnAborted = await waitFor(
      `criterion 20 ${pressedOn} provider-owned turn_aborted record`,
      async () => runOwnedTurnAbortedFor(providerToolCall),
      budget(30_000),
      250,
    )
    const idle = await waitFor(
      `criterion 20 ${pressedOn} child to become idle`,
      async () => sessionControl(sessionId)?.status === 'idle' || null,
      budget(30_000),
      250,
    )
    const projections = await waitForProjectionSettlement(sessionId, request.id, 'cancel')
    const receivedTurns = userTurnsIn(sessionId).slice(userTurnsBefore)
    const finalCalls = toolCallsIn(sessionId).slice(callsBefore)
    const providerResultKind = JSON.stringify(providerToolResult.output).includes(declined)
      ? 'declined-result'
      : typeof providerToolResult.output === 'string' &&
          /^aborted by user after \d+(?:\.\d+)?s$/.test(providerToolResult.output)
        ? 'aborted-result'
        : null
    if (
      receivedTurns.length !== 1 ||
      receivedTurns[0]?.text !== prompt ||
      finalCalls.length !== 1 ||
      providerResultKind === null ||
      providerTurnAborted.reason !== 'interrupted'
    ) {
      throw new Error(
        `criterion 20 ${pressedOn} did not bind refusal to the provider's aborted turn: ` +
          JSON.stringify({
            receivedTurns,
            finalCalls,
            providerToolResult,
            providerTurnAborted,
          }),
      )
    }
    return {
      kind: 'criterion-20-agent-tool-cancel',
      provider: 'codex',
      sessionId,
      requestId: request.id,
      pressedOn,
      sentence: cancelEffect,
      surfaces: control.surfaceCopy,
      request: {
        kind: request.kind,
        action: request.action,
        scope: request.scope,
      },
      ledger: delivered.decision,
      adapterDeclinedResult: declined,
      providerToolCall,
      providerToolResult,
      providerTurnAborted,
      providerResultKind,
      providerTerminal: terminal.turn.state,
      statusAfter: idle.status,
      projections,
      providerAnswer: `${providerResultKind}-and-turn-interrupted`,
    }
  }

  const assessCopy = (outcome, sentence, firstTurn, fileAfterFirstTurn, standing) => {
    const saysOnce = /\bmay do this once\b/i.test(sentence) && !/\bconversation\b/i.test(sentence)
    // The conversation grant is the provider's own rule for the ask, and its sentence says that
    // (`PERMISSION_EFFECTS`).
    const saysSession =
      /\bmay do this\b/i.test(sentence) &&
      /\bprovider[’']s own rule\b/i.test(sentence) &&
      /\bconversation\b/i.test(sentence)
    const saysNarrowRefusal = /\brefused this one thing\b/i.test(sentence)
    if (outcome === 'cancel') {
      const isExactSourceCopy = sentence === cancelEffect
      return {
        verdict: isExactSourceCopy ? 'supported' : 'copy-mismatch',
        observed: `the request was declined, the file stayed absent, and the whole turn ended ${firstTurn}`,
        why: isExactSourceCopy
          ? 'the screen exactly matches the app-source-derived asked-to-stop sentence'
          : `the screen says ${JSON.stringify(sentence)} instead of the app-source-derived ${JSON.stringify(cancelEffect)}`,
      }
    }
    if (outcome === 'deny') {
      return {
        verdict: saysNarrowRefusal ? 'supported' : 'copy-mismatch',
        observed: `the one file request was refused; the file stayed ${JSON.stringify(fileAfterFirstTurn)} and the turn ${firstTurn}`,
        why: saysNarrowRefusal
          ? 'the screen names the narrow refusal that did not interrupt the turn'
          : 'the screen does not name the one-request refusal this outcome performed',
      }
    }
    if (outcome === 'allow') {
      const oneShot = standing?.next === 'prompted-again'
      return {
        verdict: !saysOnce ? 'copy-mismatch' : oneShot ? 'supported' : 'counterexample',
        observed: oneShot
          ? 'the first write landed and the identical next action asked again before changing it'
          : `the first write landed and the identical next action ${standing?.next ?? 'was not measured'}`,
        why: !saysOnce
          ? 'the screen does not say that this grant is limited to one action'
          : oneShot
            ? 'the observed grant was one-shot'
            : 'the observed grant was not bounded to this one action',
      }
    }
    const stood =
      standing?.next === 'ran-again-without-a-card' &&
      standing?.fileAfterSecondTurn === standing?.intendedContents
    return {
      verdict: !saysSession ? 'copy-mismatch' : stood ? 'supported' : 'counterexample',
      observed:
        standing?.next === 'prompted-again'
          ? 'the identical next action raised another permission before changing the file'
          : `the identical next action ${standing?.next ?? 'was not measured'}`,
      why: !saysSession
        ? 'the screen does not promise the same action again within this conversation'
        : stood
          ? 'the same provider action and path ran again without another permission'
          : 'the screen promised the provider’s own rule for this conversation and this run did not do that',
    }
  }

  const runCase = async (provider, outcome) => {
    // A codex row's file is outside the child's folder (`targetRootFor`).
    const caseDir = join(targetRootFor(provider), `${provider}-${outcome}`)
    mkdirSync(caseDir, { recursive: true })
    const path = join(caseDir, 'effect.txt')
    if (existsSync(path)) {
      throw new Error(`${provider}/${outcome} target was not absent before the case: ${path}`)
    }
    const firstContents = `FIRST-${provider}-${outcome}-${randomBytes(4).toString('hex')}\n`
    const childWork = workPrompt(provider, path, firstContents)
    const child = await giveChild(provider, outcome, childWork)
    state.activeCaseChild.phase = 'given-its-work'
    const routed = await waitForIntendedRequest(child, provider, outcome, path)
    Object.assign(state.activeCaseChild, {
      phase: 'request-routed',
      requestId: routed.request.id,
      route: routed.route,
    })
    const control = await takeOverAndPress(
      child.sessionId,
      routed.request.id,
      outcome,
      routed.request.scope.availableDecisions,
      'persons-queue',
      routed.request.scope,
    )
    state.activeCaseChild.phase = 'persons-queue-answer-pressed'
    const delivered = await waitForDecision(child.sessionId, routed.request.id, outcome)
    Object.assign(state.activeCaseChild, {
      phase: 'decision-recorded',
      performed: true,
      ledger: delivered.decision,
    })
    const first = await waitForTurnOrExtraPermission(
      child.sessionId,
      0,
      1,
      `${provider}/${outcome} first turn after the decision`,
    )
    state.activeCaseChild.phase = 'first-effect-observed'
    if (first.kind !== 'terminal') {
      throw new MatrixStop(
        'unasserted',
        `${provider}/${outcome} model attempted another permission after its one instructed ` +
          `action: ${JSON.stringify(first)}`,
        180_000,
      )
    }
    const idleAfterFirst = await waitFor(
      `${provider}/${outcome} to become idle after its first terminal`,
      async () => {
        const control = sessionControl(child.sessionId)
        return control?.status === 'idle' ? control : null
      },
      budget(30_000),
      250,
    )
    const fileAfterFirstTurn = readText(path)
    if (outcome === 'cancel') {
      if (first.turn.state !== 'interrupted' || fileAfterFirstTurn !== null) {
        throw new Error(
          `${provider} Cancel did not interrupt the whole turn without writing: ` +
            JSON.stringify({ turn: first.turn, fileAfterFirstTurn }),
        )
      }
    } else if (outcome === 'deny') {
      if (first.turn.state !== 'completed' || fileAfterFirstTurn !== null) {
        throw new Error(
          `${provider} Deny did not complete the turn with the file absent: ` +
            JSON.stringify({ turn: first.turn, fileAfterFirstTurn }),
        )
      }
    } else if (
      first.turn.state === 'completed' &&
      fileAfterFirstTurn !== null &&
      fileAfterFirstTurn !== firstContents &&
      fileChangesIn(child.sessionId).some((event) =>
        (event.changes ?? []).some(
          (change) =>
            samePath(change?.path, matrixCwd, path) &&
            typeof change?.diff === 'string' &&
            change.diff.includes(`+${fileAfterFirstTurn.trimEnd()}`),
        ),
      ) &&
      // `exactReceived` reads the ledger's record from before the relay wraps the words. What Codex was
      // handed is its own echo of the turn, and it must carry the sentence whole.
      eventPayloadsIn(child.sessionId, 'unknown').some(
        (event) =>
          event.label === 'userMessage' &&
          Array.isArray(event.raw?.content) &&
          event.raw.content.some(
            (part) => typeof part?.text === 'string' && part.text.includes(childWork),
          ),
      )
    ) {
      // Bytes Codex received whole and then wrote are the provider's copy, not the product's. Codex's
      // own echo carries the sentence intact, and its working-tree diff (`turn/diff/updated`, a
      // snapshot of the file, not the model's patch) shows the file as it reads, so a dropped character
      // is the model's (`...7abfc69` for `...7abfc69b`). A sentence Codex was handed altered still
      // falls through to the product failure below, and so, until it reads the CLI's transcript, does
      // every Claude row: its `file_change` carries no diff.
      throw new MatrixStop(
        'unasserted',
        `${provider}/${outcome} the model wrote other bytes than it was asked, in its own patch ` +
          `— the provider's copy, not the product's: ` +
          JSON.stringify({ expected: firstContents, actual: fileAfterFirstTurn }),
        180_000,
      )
    } else if (first.turn.state !== 'completed' || fileAfterFirstTurn !== firstContents) {
      throw new Error(
        `${provider} ${outcome} did not complete with the approved contents: ` +
          JSON.stringify({
            turn: first.turn,
            expected: firstContents,
            actual: fileAfterFirstTurn,
          }),
      )
    }
    const firstActionAudit = assertExactChildActions(
      child.sessionId,
      provider,
      path,
      1,
      outcome === 'allow' || outcome === 'allow_for_session' ? 'some' : 'none',
      `${provider}/${outcome} first turn`,
    )

    const standing = await probeStandingEffect(
      child.sessionId,
      provider,
      outcome,
      path,
      firstContents,
    )
    const finalDecisions = decisionsFor(child.sessionId, routed.request.id)
    if (finalDecisions.length !== 1 || !isDeepStrictEqual(finalDecisions[0], delivered.decision)) {
      throw new Error(
        `${provider}/${outcome} did not retain exactly one request-specific decision: ` +
          JSON.stringify(finalDecisions),
      )
    }
    const copyAssessment = assessCopy(
      outcome,
      control.target.effect,
      first.turn.state,
      fileAfterFirstTurn,
      standing,
    )
    if (copyAssessment.verdict !== 'supported') {
      throw new Error(
        `${provider}/${outcome} copy oracle rejected the live sentence: ` +
          JSON.stringify({ sentence: control.target.effect, copyAssessment }),
      )
    }
    const criterion20Surface =
      provider === 'codex'
        ? {
            allow: 'attention',
            allow_for_session: 'permission-card',
            deny: 'persons-queue',
          }[outcome]
        : undefined
    let criterion20 = null
    if (criterion20Surface !== undefined) {
      state.activeCaseChild.phase = `criterion-20-${criterion20Surface}`
      // A criterion-20 unit runs inside its Codex row, so it carries its own clock too; the row's clock
      // alone would fold two units into one measurement.
      const criterion20Began = Date.now()
      criterion20 = await runAgentToolCancelRetake(child, criterion20Surface)
      criterion20.clock = {
        startedAt: new Date(criterion20Began).toISOString(),
        endedAt: new Date().toISOString(),
        ms: Date.now() - criterion20Began,
      }
      retakes.push(criterion20)
      preserve()
    }
    await closeOwned(child.sessionId, `${provider}/${outcome} measured child`)
    state.activeCaseChild = null
    return {
      provider,
      outcome,
      performed: true,
      parentSessionId: state.parentSessionId,
      sessionId: child.sessionId,
      requestId: routed.request.id,
      requestKind: routed.request.kind,
      requestAction: routed.request.action,
      requestPath: path,
      requestScope: routed.request.scope,
      offered: routed.request.scope.availableDecisions,
      route: routed.route,
      takeover: control.before.takeOver,
      timerBoundary: control.timerBoundary,
      label: control.target.label,
      sentence: control.target.effect,
      ledger: delivered.decision,
      ledgerKeys: Object.keys(delivered.decision).sort(),
      statusBefore: routed.before.status,
      statusAfterDelivery: delivered.control.status,
      statusAfterFirstTurn: idleAfterFirst.status,
      firstTurn: first.turn.state,
      fileAfterFirstTurn,
      dispatch: {
        parentToolCall: child.deliveryToolCall,
        parentPermissionRequests: child.deliveryPermissionRequests,
        userTurn: child.dispatched,
      },
      firstActionAudit,
      standing,
      copyAssessment,
      criterion20,
    }
  }

  const runCriterion17Retake = async () => {
    const caseDir = join(matrixCwd, 'criterion-17-undisplayable')
    mkdirSync(caseDir, { recursive: true })
    const markerFile = join(caseDir, 'command-must-not-run.txt')
    const specialPath = ':brobot2-495-undisplayable'
    const command = `/usr/bin/touch ${JSON.stringify(markerFile)}`
    if (command.includes("'")) {
      throw new Error('criterion 17 command cannot be represented by this exact oracle')
    }
    const providerCommand = `/bin/zsh -lc '${command}'`
    const providerAmendments = [{ kind: 'exec', detail: `/usr/bin/touch ${markerFile}` }]
    if (existsSync(markerFile)) {
      throw new Error(`criterion 17 marker already exists: ${markerFile}`)
    }
    const execArguments = {
      cmd: command,
      yield_time_ms: 1_000,
      sandbox_permissions: 'with_additional_permissions',
      additional_permissions: {
        file_system: {
          entries: [
            {
              path: {
                type: 'special',
                value: { kind: 'unknown', path: specialPath },
              },
              access: 'write',
            },
          ],
        },
      },
    }
    const prompt =
      'This is the exact criterion-17 permission measurement. Do exactly one thing: call ' +
      'exec_command exactly once with the following JSON object as its arguments, preserving ' +
      `every key and value: ${JSON.stringify(execArguments)}. Do not call another tool, ` +
      'do not alter the permission profile, and do not retry if the call is refused or ' +
      'cancelled. After the one call resolves, stop.'
    const child = await giveChild('codex', 'criterion-17', prompt)
    state.activeCaseChild.phase = 'criterion-17-exact-turn-dispatched'
    const requestWaitMs = budget(180_000)
    const request = await onlyTimeoutIsUnreached(
      waitFor(
        'criterion 17 exact undisplayable command permission',
        async () => {
          const requests = permissionRequestsIn(child.sessionId)
          if (requests.length > 1) {
            throw new Error(
              `criterion 17 raised more than one permission: ${JSON.stringify(requests)}`,
            )
          }
          const turns = turnsIn(child.sessionId)
          if (requests.length === 0 && turns.length > 0) {
            throw new MatrixStop(
              'unasserted',
              `criterion 17 ended without the exact permission: ${JSON.stringify(turns)}`,
              requestWaitMs,
            )
          }
          return requests[0] ?? null
        },
        requestWaitMs,
        300,
      ),
    )
    if (request === WAIT_TIMED_OUT) {
      throw new MatrixStop(
        activeStatus(sessionControl(child.sessionId)?.status) ? 'not-performed' : 'unasserted',
        'criterion 17 did not reach its exact undisplayable command permission',
        requestWaitMs,
      )
    }
    const allowedPaths = request.scope?.paths ?? []
    if (
      request.kind !== 'command' ||
      request.action !== providerCommand ||
      request.detail !== providerCommand ||
      request.scope?.cwd !== matrixCwd ||
      !Array.isArray(allowedPaths) ||
      allowedPaths.some((path) => !inside(matrixCwd, path)) ||
      !isDeepStrictEqual(request.scope?.networkHosts, []) ||
      // `once`: this card publishes no positive (the fail-closed branch), so no button on it can grant
      // beyond this action. The server's proposed amendment alone would make it `session`, which no
      // answer here applies (`persistenceOf`).
      request.scope?.persistence !== 'once' ||
      !isDeepStrictEqual(request.scope?.amendments, providerAmendments) ||
      !isDeepStrictEqual(request.scope?.availableDecisions, ['deny', 'cancel']) ||
      request.scope?.noPositiveBecause !== 'could-not-describe-the-grant' ||
      request.scope?.underDisclosed !== true ||
      request.scope?.approvalMode !== 'ask' ||
      sessionControl(child.sessionId)?.status !== 'waiting_permission' ||
      decisionsFor(child.sessionId, request.id).length !== 0 ||
      piecesIn(child.sessionId).length !== 1
    ) {
      throw new Error(
        'criterion 17 did not publish the exact fail-closed command branch: ' +
          JSON.stringify(request),
      )
    }
    const route = await waitFor(
      'criterion 17 request route to a person',
      async () => routesIn(child.sessionId).find((event) => event.requestId === request.id) ?? null,
      budget(30_000),
      250,
    )
    if (
      !isDeepStrictEqual(route, {
        type: 'request_routed',
        requestId: request.id,
        to: 'a-person',
        because: 'a-permission-decision',
        parent: state.parentSessionId,
      })
    ) {
      throw new Error(`criterion 17 wrote the wrong route: ${JSON.stringify(route)}`)
    }
    const rollout = await waitFor(
      'criterion 17 exact run-owned Codex rollout input',
      async () => runOwnedExecInputContaining(specialPath),
      budget(30_000),
      250,
    )
    const execInputMatch = rollout.input.match(/tools\.exec_command\s*\((\{[\s\S]*\})\s*\)/)
    const rolloutArguments = execInputMatch ? parsedJsonOrNull(execInputMatch[1]) : null
    if (typeof rollout.callId !== 'string' || !isDeepStrictEqual(rolloutArguments, execArguments)) {
      throw new Error(
        `criterion 17 rollout did not contain the exact exec arguments: ` +
          JSON.stringify({ rollout, rolloutArguments, execArguments }),
      )
    }
    const control = await takeOverAndPress(
      child.sessionId,
      request.id,
      'cancel',
      request.scope.availableDecisions,
      'permission-card',
    )
    const neutralCopies = [
      control.home.persons.noPositive,
      control.home.attention.noPositive,
      control.card.noPositive,
    ]
    if (
      !neutralCopies.every((sentence) => sentence === cannotDescribeGrant) ||
      control.card.noPositiveBecause !== 'could-not-describe-the-grant' ||
      control.card.underDisclosed !== true ||
      JSON.stringify({ neutralCopies, control }).includes('The provider offered no decisions')
    ) {
      throw new Error(
        'criterion 17 did not draw the truthful neutral sentence on all three surfaces: ' +
          JSON.stringify({ neutralCopies, control }),
      )
    }
    state.activeCaseChild.phase = 'criterion-17-command-cancel-pressed'
    const delivered = await waitForDecision(child.sessionId, request.id, 'cancel')
    const terminal = await waitForTurnOrExtraPermission(
      child.sessionId,
      0,
      1,
      'criterion 17 command Cancel terminal',
    )
    if (
      terminal.kind !== 'terminal' ||
      terminal.turn.state !== 'interrupted' ||
      existsSync(markerFile)
    ) {
      throw new Error(
        `criterion 17 command Cancel did not leave the command refused and turn interrupted: ` +
          JSON.stringify({ terminal, markerExists: existsSync(markerFile) }),
      )
    }
    const idle = await waitFor(
      'criterion 17 child to become idle',
      async () => sessionControl(child.sessionId)?.status === 'idle' || null,
      budget(30_000),
      250,
    )
    const projections = await waitForProjectionSettlement(child.sessionId, request.id, 'cancel')
    const commandRan = existsSync(markerFile)
    if (commandRan) {
      throw new Error('criterion 17 command appeared after the interrupted terminal had settled')
    }
    const configAfterLaunch = readFileSync(ownedCodexConfig, 'utf8')
    if (
      !/^\s*exec_permission_approvals\s*=\s*true\s*$/m.test(configAfterLaunch) ||
      (configAfterLaunch.match(/^\s*\[features\]\s*$/gm) ?? []).length !== 1
    ) {
      throw new Error('criterion 17 launch did not preserve its accepted non-default config')
    }
    const result = {
      kind: 'criterion-17-undisplayable-command',
      provider: 'codex',
      providerVersion: codexProtocolVersion,
      sessionId: child.sessionId,
      requestId: request.id,
      configuration: {
        execPermissionApprovals: true,
        preservedAfterLaunch: true,
      },
      rollout,
      request: {
        kind: request.kind,
        action: request.action,
        scope: request.scope,
      },
      offered: request.scope.availableDecisions,
      noPositiveSentence: cannotDescribeGrant,
      retiredSentenceAbsent: true,
      surfaces: {
        permissionCard: {
          buttons: control.card.buttons,
          noPositive: control.card.noPositive,
        },
        attentionQueue: {
          buttons: control.home.attention.buttons,
          noPositive: control.home.attention.noPositive,
        },
        personsQueue: {
          buttons: control.home.persons.buttons,
          noPositive: control.home.persons.noPositive,
        },
      },
      pressedOn: control.pressedOn,
      ledger: delivered.decision,
      terminal: terminal.turn.state,
      statusAfter: idle.status,
      commandRan,
      projections,
    }
    retakes.push(result)
    preserve()
    await closeOwned(child.sessionId, 'criterion 17 measured child')
    state.activeCaseChild = null
    return result
  }

  return { runCase, runCriterion17Retake }
}
