/**
 * UI live smoke step 82, the permission matrix: both providers' narrow permission answers and the
 * repaired refusal and cancel branches, crossing real IPC.
 */

import { isDeepStrictEqual } from 'node:util'
import { asserted, claims, notPerformed, unasserted } from '../lib/smoke-verdicts.mjs'
import { PERMISSION_MATRIX_UNITS } from './settings.mjs'
import { LiveRunDeadline, fatalPageStall } from './step-runner.mjs'
import { step82Setup } from './step-82-setup.mjs'
import { step82Controller } from './step-82-controller.mjs'
import { step82Pressing } from './step-82-pressing.mjs'
import { step82Cases } from './step-82-cases.mjs'

/**
 * Step 82 runs as it ran in one closure: each part in its order, given what main() and the parts
 * before it made, and the run itself last.
 */
export async function step82(context) {
  const made = { ...context }
  Object.assign(made, step82Setup(made))
  Object.assign(made, await step82Controller(made))
  Object.assign(made, step82Pressing(made))
  Object.assign(made, step82Cases(made))
  return runTheMatrix(made)
}

async function runTheMatrix({
  cdp,
  stopPermissionMatrixRun,
  providers,
  providerRunOrder,
  outcomes,
  ROWS_NOT_BUILT_YET,
  codexProtocolVersion,
  evidencePath,
  interruptAsksFirst,
  MatrixStop,
  retakes,
  results,
  preserve,
  closeOwned,
  state,
  recoverFailedRow,
  runCase,
  runCriterion17Retake,
}) {
  // One catch for every measured unit, the criterion-17 retake included, so a provider stall inside
  // it (a `MatrixStop('not-performed')`) is not recorded FAIL. C17 and the eight rows go through
  // {@link attemptUnit}: a `MatrixStop` is NOT PERFORMED (a stall) or NOT ASSERTED (the provider did
  // something else), after the give settled it joins `stopped`, before it the run stops there, and
  // anything else is a product FAIL, recovered so the next unit runs.
  // Every C17 and row clock is in the record, finished or failed, so the allocation can be derived.
  // A criterion-20 retake carries its own clock when it finishes; one that throws fails its Codex
  // row, whose failure clock then includes it.
  const stopped = []
  // The rows `ROWS_NOT_BUILT_YET` records, kept out of `stopped` (the provider-controlled rows a
  // run could not reach): folding them in made the green branch (and its C17/C20 claims)
  // unreachable.
  const notBuiltRows = []
  const productFailures = []
  const attemptUnit = async (provider, outcome, run, keep) => {
    const began = Date.now()
    const clockNow = () => ({
      startedAt: new Date(began).toISOString(),
      endedAt: new Date().toISOString(),
      ms: Date.now() - began,
    })
    try {
      const result = await run()
      result.clock = clockNow()
      keep(result, false)
      preserve()
      return { result }
    } catch (error) {
      if (error instanceof LiveRunDeadline) throw error
      if (fatalPageStall || error === fatalPageStall) {
        stopPermissionMatrixRun()
        throw fatalPageStall ?? error
      }
      const progress = state.activeCaseChild === null ? null : { ...state.activeCaseChild }
      const failure = {
        provider,
        outcome,
        performed: progress?.performed === true,
        classification: error instanceof MatrixStop ? error.kind : 'product-failure',
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof MatrixStop ? { deadlineMs: error.deadlineMs } : {}),
        ...(progress === null
          ? {}
          : {
              sessionId: progress.sessionId,
              requestId: progress.requestId ?? null,
              phase: progress.phase ?? null,
              ledger: progress.ledger ?? null,
            }),
        clock: null,
      }
      if (
        state.parentSessionId === null ||
        progress === null ||
        typeof progress.phase !== 'string'
      ) {
        failure.clock = clockNow()
        keep(failure, true)
        preserve()
        stopPermissionMatrixRun()
        const why =
          `${provider}/${outcome} failed before its governed give had settled; ` +
          `the owned launch is stopping instead of risking a late controller/child: ` +
          failure.error
        // A provider that stalled before the give settled is NOT PERFORMED, and one that ended without
        // doing the asked thing is NOT ASSERTED; neither is the product failing. The run still stops,
        // because a late controller or child may yet arrive.
        if (error instanceof MatrixStop && error.kind === 'not-performed') {
          return { stop: notPerformed(why, { deadlineMs: error.deadlineMs }) }
        }
        if (error instanceof MatrixStop) return { stop: claims(unasserted(why)) }
        throw new Error(why, { cause: error })
      }
      try {
        failure.recovery = await recoverFailedRow(provider, outcome)
      } catch (cleanupError) {
        failure.recovery = {
          failed: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
        }
        failure.clock = clockNow()
        keep(failure, true)
        preserve()
        stopPermissionMatrixRun()
        throw new Error(
          `${provider}/${outcome} failed and its isolated sessions could not be ` +
            `closed safely: ${JSON.stringify(failure)}`,
          { cause: cleanupError },
        )
      }
      failure.clock = clockNow()
      keep(failure, true)
      preserve()
      console.log(
        `    480 ${provider}/${outcome} · ${failure.clock.ms}ms · ` +
          `${failure.classification} · ${failure.error}`,
      )
      if (error instanceof MatrixStop) {
        stopped.push(failure)
      } else {
        productFailures.push(failure)
      }
      return { failure }
    }
  }

  // C17's success record is pushed by `runCriterion17Retake` itself; only a failure is kept here,
  // under its own kind so `repairRetakesComplete` can never count it as done.
  const criterion17 = await attemptUnit(
    'codex',
    'criterion-17',
    runCriterion17Retake,
    (record, failed) => {
      if (failed) retakes.push({ kind: 'criterion-17-failed', ...record })
    },
  )
  // A stop never hides a product failure an earlier unit measured: FAIL outranks it, as in the
  // tail below.
  const endedEarly = (stop) => {
    if (productFailures.length > 0) {
      throw new Error(
        `${productFailures.length} product matrix unit(s) failed before the run had to stop; ` +
          `evidence ${evidencePath}: ` +
          productFailures
            .map((failure) => `${failure.provider}/${failure.outcome}: ${failure.error}`)
            .join(' · '),
      )
    }
    return stop
  }
  if (criterion17.stop) return endedEarly(criterion17.stop)
  if (criterion17.result) {
    console.log(
      `    495 criterion 17 · ${criterion17.result.clock.ms}ms · ` +
        `offered=${JSON.stringify(criterion17.result.offered)} · ` +
        `sentence=${JSON.stringify(criterion17.result.noPositiveSentence)} · ` +
        `pressed=${criterion17.result.pressedOn} · terminal=${criterion17.result.terminal}`,
    )
  }

  for (const provider of providerRunOrder) {
    for (const outcome of outcomes) {
      // See `ROWS_NOT_BUILT_YET`: recorded, not run, and said as not performed.
      const notBuilt = ROWS_NOT_BUILT_YET.get(outcome)
      if (notBuilt !== undefined) {
        const record = {
          provider,
          outcome,
          performed: false,
          classification: 'not-performed',
          error: notBuilt,
          clock: null,
        }
        results.push(record)
        notBuiltRows.push(record)
        console.log(`    480 ${provider}/${outcome} · not performed · ${notBuilt}`)
        continue
      }
      const row = await attemptUnit(
        provider,
        outcome,
        () => runCase(provider, outcome),
        (record) => results.push(record),
      )
      if (row.stop) return endedEarly(row.stop)
      if (row.result) {
        const result = row.result
        console.log(
          `    480 ${provider}/${outcome} · ${result.clock.ms}ms · ` +
            `copy=${JSON.stringify(result.sentence)} · ` +
            `actual=${JSON.stringify({ firstTurn: result.firstTurn, file: result.fileAfterFirstTurn, standing: result.standing })} · ` +
            `copy-verdict=${result.copyAssessment.verdict} · ` +
            `ledger=${JSON.stringify(result.ledger)}`,
        )
      }
    }
  }

  const expectedRows = providers.length * outcomes.length
  if (results.length !== expectedRows) {
    throw new Error(`the 480 matrix produced ${results.length}/${expectedRows} result rows`)
  }
  if (state.parentSessionId) await closeOwned(state.parentSessionId, 'the last 480 controller')
  if (productFailures.length > 0) {
    throw new Error(
      `${productFailures.length} product matrix row(s) failed after all ${expectedRows} ` +
        `were attempted; evidence ${evidencePath}: ` +
        productFailures
          .map((failure) => `${failure.provider}/${failure.outcome}: ${failure.error}`)
          .join(' · '),
    )
  }
  const criterion20Retakes = retakes.filter(
    (result) => result.kind === 'criterion-20-agent-tool-cancel',
  )
  // Codex's own handlers gate interrupt_agent where its source says so, so no card is raised and
  // there is no cancel to measure: the record says so, and it is outside the claim count.
  const criterion20Applies = interruptAsksFirst.codex
  if (!criterion20Applies) {
    retakes.push({
      kind: 'criterion-20-not-applicable',
      why: 'Codex raises no card for interrupt_agent on this build; its app handlers gate the call',
    })
    preserve()
  }
  const repairRetakesComplete =
    // The measured units are the child turns: the C17 command retake and the C20 cancels. The config
    // retake is a file write, not a unit, and stays exactly one.
    criterion20Retakes.length === (criterion20Applies ? PERMISSION_MATRIX_UNITS.criterion20 : 0) &&
    retakes.filter((result) => result.kind === 'criterion-17-undisplayable-command').length ===
      PERMISSION_MATRIX_UNITS.criterion17 &&
    retakes.filter((result) => result.kind === 'criterion-17-config').length === 1 &&
    isDeepStrictEqual(
      criterion20Retakes.map((result) => result.pressedOn),
      criterion20Applies ? ['permission-card', 'persons-queue'] : [],
    )
  // Each not-built row, said as what it is, never as a row that ran and passed.
  const notBuiltClaims = notBuiltRows.map((row) =>
    unasserted(`${row.provider}/${row.outcome}: not performed — ${row.error}`),
  )
  if (stopped.length > 0) {
    const message =
      `${results.filter((result) => result.performed).length}/${expectedRows} rows were ` +
      `performed; ${stopped.length} provider-controlled row(s) did not reach the matrix ` +
      `boundary; ${notBuiltRows.length} not built (739); partial evidence ${evidencePath}`
    if (!repairRetakesComplete) {
      return notPerformed(
        `495's mandatory C17 + two-surface C20 retake set was incomplete; ${message}`,
        {
          deadlineMs: Math.max(...stopped.map((failure) => failure.deadlineMs ?? 0)),
        },
      )
    }
    return results.some((result) => result.performed)
      ? claims(
          ...results
            .filter((result) => result.performed)
            .map((result) =>
              asserted(
                `${result.provider}/${result.outcome} crossed route, takeover, IPC and ledger`,
              ),
            ),
          ...stopped.map((failure) =>
            unasserted(`${failure.provider}/${failure.outcome}: ${failure.error}; ${message}`),
          ),
          ...notBuiltClaims,
        )
      : notPerformed(message, {
          deadlineMs: Math.max(...stopped.map((failure) => failure.deadlineMs ?? 0)),
        })
  }
  if (!repairRetakesComplete) {
    throw new Error(
      `the 495 repair retakes were incomplete or out of order: ${JSON.stringify(retakes)}`,
    )
  }
  await cdp.screenshot('480-permission-matrix-complete')
  return claims(
    asserted(
      `criterion 17 exact branch · pinned Codex ${codexProtocolVersion} + preserved exec_permission_approvals · ` +
        `offered Deny/Cancel only · truthful neutral sentence on both surfaces · ` +
        `PermissionCard Cancel crossed IPC and left the command unrun`,
    ),
    ...criterion20Retakes.map((result) =>
      asserted(
        `criterion 20 ${result.pressedOn} · exact new sentence on PermissionCard ` +
          `and PersonsQueue · one a-person Cancel · provider terminal ` +
          `${result.providerTerminal} · provider rollout bound the same outer call to ` +
          `${result.providerResultKind} and turn_aborted/interrupted`,
      ),
    ),
    ...results
      .filter((result) => result.performed !== false)
      .map((result) =>
        asserted(
          `${result.provider}/${result.outcome} · copy ${JSON.stringify(result.sentence)} · ` +
            `actual turn ${result.firstTurn}, file ${JSON.stringify(result.fileAfterFirstTurn)}, ` +
            `${result.standing ? result.standing.next : 'no standing-effect probe'} · ` +
            `copy ${result.copyAssessment.verdict} · ` +
            `one exact ledger decision after route + takeover`,
        ),
      ),
    ...notBuiltClaims,
  )
}
