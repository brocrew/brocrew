/**
 * UI live smoke step 82, fourth part: one matrix row and the criterion 17 retake.
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parsedObjectLiteral } from '../lib/exec-call-literal.mjs'
import { waitFor } from './waits.mjs'

export function step82Cases({
  budget,
  cannotDescribeGrant,
  codexProtocolVersion,
  cancelEffect,
  eventPayloadsIn,
  sessionControl,
  decisionsFor,
  permissionRequestsIn,
  routesIn,
  fileChangesIn,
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
  closeOwned,
  workPrompt,
  state,
  matrixCwd,
  childCwd,
  targetRootFor,
  ownedCodexConfig,
  runOwnedExecInputContaining,
  giveChild,
  waitForIntendedRequest,
  pressOnTheUnheldRow,
  waitForDecision,
  waitForProjectionSettlement,
  waitForTurnOrExtraPermission,
  probeStandingEffect,
}) {
  const assessCopy = (outcome, sentence, firstTurn, fileAfterFirstTurn, standing) => {
    const saysOnce = /\bmay do this once\b/i.test(sentence) && !/\bconversation\b/i.test(sentence)
    // The conversation grant is the provider's own rule for the ask, and its sentence says that
    // (`PERMISSION_EFFECTS`).
    // The cards say they allow this and what the provider's rule covers for this conversation, and
    // name the rule where they carry one.
    const saysSession =
      /\bwhat the provider[’']s rule covers\b/i.test(sentence) &&
      /\bfor this conversation\b/i.test(sentence)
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
    const control = await pressOnTheUnheldRow(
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
            samePath(change?.path, childCwd, path) &&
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
      request.scope?.cwd !== childCwd ||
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
      async () => runOwnedExecInputContaining(markerFile),
      budget(30_000),
      250,
    )
    const execInputMatch = rollout.input.match(/tools\.exec_command\s*\((\{[\s\S]*\})\s*\)/)
    const rolloutArguments = execInputMatch ? parsedObjectLiteral(execInputMatch[1]) : null
    if (typeof rollout.callId !== 'string' || !isDeepStrictEqual(rolloutArguments, execArguments)) {
      throw new Error(
        `criterion 17 rollout did not contain the exact exec arguments: ` +
          JSON.stringify({ rollout, rolloutArguments, execArguments }),
      )
    }
    const control = await pressOnTheUnheldRow(
      child.sessionId,
      request.id,
      'cancel',
      request.scope.availableDecisions,
      'permission-card',
    )
    const neutralCopies = [control.home.noPositive, control.card.noPositive]
    if (
      !neutralCopies.every((sentence) => sentence === cannotDescribeGrant) ||
      control.card.noPositiveBecause !== 'could-not-describe-the-grant' ||
      control.card.underDisclosed !== true ||
      JSON.stringify({ neutralCopies, control }).includes('The provider offered no decisions')
    ) {
      throw new Error(
        'criterion 17 did not draw the truthful neutral sentence on both surfaces: ' +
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
        personsQueue: {
          buttons: control.home.buttons,
          noPositive: control.home.noPositive,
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
