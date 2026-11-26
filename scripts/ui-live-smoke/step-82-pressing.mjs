/**
 * UI live smoke step 82, third part: waiting for a child's request, pressing its answer on a queue
 * or card, and reading the decision and what it did.
 */

import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { waitFor } from './waits.mjs'
import { clickWhenReady } from './window-gestures.mjs'

/**
 * Page side: open Waiting on you's Approvals list, where a permission is drawn, and draw any card
 * held behind its "N new" pill, so a row that is not drawn is one that is not waiting.
 */
const OPEN_APPROVALS = `await (async () => {
  const pause = () => new Promise((done) => setTimeout(done, 120))
  const pill = document.querySelector('[data-cy=waiting-pill-approvals]')
  if (pill && pill.getAttribute('aria-selected') !== 'true') { pill.click(); await pause() }
  const held = document.querySelector('[data-cy=waiting-show-new]')
  if (held) { held.click(); await pause() }
})()`

export function step82Pressing({
  cdp,
  budget,
  outcomes,
  fileOffer,
  effectFor,
  labels,
  cardLabels,
  cardVerdicts,
  afterSentence,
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
  requestSafelyNamesOnlyActionScope,
  fileChangeNamesPath,
  fileChangeNamesOnlyPath,
  assertExactChildActions,
  MatrixStop,
  WAIT_TIMED_OUT,
  onlyTimeoutIsUnreached,
  ensureMatrixPageVisible,
  activeStatus,
  send,
  workPrompt,
  state,
  matrixCwd,
  targetRootFor,
}) {
  const waitForIntendedRequest = async (child, provider, outcome, path) => {
    const requestWaitMs = budget(180_000)
    const request = await onlyTimeoutIsUnreached(
      waitFor(
        `${provider}/${outcome} child file permission`,
        async () => {
          const requests = permissionRequestsIn(child.sessionId)
          if (requests.length > 1) {
            throw new Error(
              `${provider}/${outcome} raised ${requests.length} first-turn permissions: ` +
                JSON.stringify(requests),
            )
          }
          return requests[0] ?? null
        },
        requestWaitMs,
        300,
      ),
    )
    if (request === WAIT_TIMED_OUT) {
      const control = sessionControl(child.sessionId)
      const calls = toolCallsIn(child.sessionId)
      const fileChanges = fileChangesIn(child.sessionId)
      const intendedActionReached =
        provider === 'claude'
          ? calls.some((call) => call.name === 'Write' && samePath(call.summary, matrixCwd, path))
          : fileChanges.some((event) => fileChangeNamesPath(event, matrixCwd, path))
      if (intendedActionReached && !activeStatus(control?.status)) {
        throw new Error(
          `${provider}/${outcome} reached the intended file action but published no permission: ` +
            JSON.stringify({ control, calls, fileChanges }),
        )
      }
      throw new MatrixStop(
        activeStatus(control?.status) ? 'not-performed' : 'unasserted',
        `${provider}/${outcome} child produced no permission request: ` +
          JSON.stringify({
            control,
            pieces: piecesIn(child.sessionId),
            calls,
            fileChanges,
          }),
        requestWaitMs,
      )
    }

    const wantedAction = provider === 'claude' ? 'Write' : 'apply_patch'
    if (
      request.kind !== 'file' ||
      request.action !== wantedAction ||
      !requestSafelyNamesOnlyActionScope(request, matrixCwd, path, targetRootFor(provider))
    ) {
      throw new MatrixStop(
        'unasserted',
        `${provider}/${outcome} model chose a different first action than the requested ` +
          `${wantedAction} on ${path}: ${JSON.stringify(request)}`,
        requestWaitMs,
      )
    }
    if (
      !isDeepStrictEqual(request.scope?.availableDecisions, fileOffer) ||
      request.scope?.underDisclosed !== false ||
      request.scope?.approvalMode !== 'ask'
    ) {
      throw new Error(
        `${provider}/${outcome} intended file request did not expose the exact narrow offer: ` +
          JSON.stringify(request),
      )
    }
    if (
      provider === 'claude' &&
      (request.scope?.cwd !== matrixCwd || request.scope?.persistence !== 'session')
    ) {
      throw new Error(
        `${provider}/${outcome} Write did not disclose its exact cwd/session scope: ` +
          JSON.stringify(request.scope),
      )
    }
    if (decisionsFor(child.sessionId, request.id).length !== 0) {
      throw new Error(`${provider}/${outcome} already had a decision before its PersonsQueue press`)
    }
    // The child holds the one piece its give opened, and nothing else opened one.
    const pieces = piecesIn(child.sessionId)
    if (pieces.length !== 1) {
      throw new Error(
        `${provider}/${outcome} child holds other work than the one piece its give opened: ` +
          JSON.stringify(pieces),
      )
    }

    const route = await waitFor(
      `${provider}/${outcome} request_routed for the intended child permission`,
      async () => {
        const matching = routesIn(child.sessionId).filter((event) => event.requestId === request.id)
        if (matching.length > 1) {
          throw new Error(
            `${provider}/${outcome} wrote ${matching.length} matching routes: ${JSON.stringify(matching)}`,
          )
        }
        return matching[0] ?? null
      },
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
      throw new Error(
        `${provider}/${outcome} wrote the wrong durable route: ${JSON.stringify(route)}`,
      )
    }
    const before = sessionControl(child.sessionId)
    if (before?.status !== 'waiting_permission') {
      throw new Error(
        `${provider}/${outcome} was not waiting_permission before takeover: ${JSON.stringify(before)}`,
      )
    }
    return { request, route, before }
  }

  // One open request, read through every surface before one of them answers. The three renderers
  // consume the same offer but remain three independently wired DOM gestures: reading all three
  // catches copy drift, and choosing `pressedOn` proves each door can carry the person's exact
  // answer through the frozen preload. The queues live on Waiting on you (`rail-waiting`), and the
  // queue's `data-place` names what the copy is (`in-flow`, not `home`). It also keeps the two
  // checks the inline PersonsQueue press had: the row is still an `a-decision`, and the preload is
  // still frozen at the moment it is read.
  const observeOwnedAndPress = async (
    sessionId,
    requestId,
    outcome,
    offered,
    pressedOn,
    scope = undefined,
  ) => {
    const timerBoundary = await ensureMatrixPageVisible(`${outcome} three-surface observation`)
    const rowCy = `persons-queue-row-${sessionId}:${requestId}`
    const attentionCy = `attention-request-${sessionId}`
    const orderedOffer = outcomes.filter((candidate) => offered.includes(candidate))
    const expectedHomeButtons = orderedOffer.map((candidate) => ({
      label: labels[candidate],
      effect: effectFor(candidate, scope),
      disabled: false,
    }))
    const expectedCardButtons = orderedOffer.map((candidate) => ({
      outcome: candidate,
      label: cardLabels[candidate],
      effect: effectFor(candidate, scope),
      disabled: false,
    }))

    await clickWhenReady(cdp, 'rail-waiting')
    const home = await waitFor(
      `${outcome} owned request on PersonsQueue and AttentionQueue`,
      async () =>
        await cdp.evaluate(`
              const flat = (node) => node?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
              // A permission is drawn in the Approvals list: open it first.
              ${OPEN_APPROVALS}
              // Every routed row the Approvals list draws, each in its own copy of the queue.
              const personsMatches = [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy=persons-queue][data-place=in-flow] [data-cy^=persons-queue-row-]')]
                .filter((one) => one.dataset.cy === ${JSON.stringify(rowCy)})
              const attentionMatches = [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy^=attention-request-]')]
                .filter((one) => one.dataset.cy === ${JSON.stringify(attentionCy)})
              if (personsMatches.length !== 1 || attentionMatches.length !== 1) return null
              const persons = personsMatches[0]
              const attention = attentionMatches[0]
              const buttons = (row, selector) => [...row.querySelectorAll(selector)].map((button) => ({
                label: button.querySelector('strong')?.textContent?.trim() ?? null,
                effect: button.querySelector('small')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
                disabled: button.disabled,
              }))
              const personsButtons = buttons(persons, '.pq-answer')
              const attentionButtons = [
                ...attention.querySelectorAll('[data-cy^=attention-decide-]'),
              ]
                .filter(
                  (button) =>
                    button.dataset.cy ===
                    ${JSON.stringify(`attention-decide-${sessionId}`)},
                )
                .map((button) => ({
                  label: button.querySelector('strong')?.textContent?.trim() ?? null,
                  effect:
                    button.querySelector('small')?.textContent?.replace(/\\s+/g, ' ').trim() ??
                    null,
                  disabled: button.disabled,
                }))
              if (personsButtons.length === 0 || attentionButtons.length === 0) return null
              const personsCannot = [
                ...persons.querySelectorAll('[data-cy^=persons-queue-cannot-allow-]'),
              ].find(
                (one) =>
                  one.dataset.cy ===
                  ${JSON.stringify(`persons-queue-cannot-allow-${sessionId}:${requestId}`)},
              )
              return {
                persons: {
                  kind: persons.dataset.kind ?? null,
                  runtimeFrozen: Object.isFrozen(window.api.runtime),
                  buttons: personsButtons,
                  after: flat(persons.querySelector('.pq-after')),
                  noPositive: flat(personsCannot),
                },
                attention: {
                  buttons: attentionButtons,
                  after: flat(attention.querySelector('[data-cy=attention-after]')),
                  noPositive: flat(attention.querySelector('[data-cy=attention-cannot-allow]')),
                },
              }`),
      budget(60_000),
      250,
    )
    if (
      home.persons.kind !== 'a-decision' ||
      !home.persons.runtimeFrozen ||
      !isDeepStrictEqual(home.persons.buttons, expectedHomeButtons) ||
      !isDeepStrictEqual(home.attention.buttons, expectedHomeButtons) ||
      home.persons.after !== afterSentence ||
      home.attention.after !== afterSentence
    ) {
      throw new Error(
        `${outcome} did not render the same source-backed offer on both Waiting surfaces: ` +
          JSON.stringify({ home, expectedHomeButtons, afterSentence }),
      )
    }

    const railOpened = await cdp.evaluate(`
          const rail = [...document.querySelectorAll('[data-cy^=open-session-]')]
            .find((one) => one.dataset.sessionId === ${JSON.stringify(sessionId)})
          if (!rail) return false
          rail.click()
          return true`)
    if (!railOpened) throw new Error(`${outcome} owned rail row could not be opened`)
    const card = await waitFor(
      `${outcome} exact PermissionCard ${requestId}`,
      async () =>
        await cdp.evaluate(`
              const flat = (node) => node?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
              const cards = [...document.querySelectorAll('[data-cy=permission-card]')]
                .filter((one) => one.dataset.requestId === ${JSON.stringify(requestId)})
              if (cards.length !== 1) return null
              const card = cards[0]
              const buttons = [...card.querySelectorAll('.permission-actions button')].map((button) => ({
                outcome: button.dataset.cy?.replace(/^permission-/, '') ?? null,
                label: button.querySelector('strong')?.textContent?.trim() ?? null,
                effect: button.querySelector('small')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
                disabled: button.disabled,
              }))
              if (buttons.length === 0) return null
              const cannot = card.querySelector('[data-cy=permission-cannot-allow]')
              return {
                buttons,
                after: flat(card.querySelector('[data-cy=permission-after]')),
                noPositive: flat(cannot),
                noPositiveBecause: cannot?.dataset.why ?? null,
                underDisclosed: card.querySelector('[data-cy=permission-under-disclosed]') !== null,
              }`),
      budget(60_000),
      250,
    )
    if (!isDeepStrictEqual(card.buttons, expectedCardButtons) || card.after !== afterSentence) {
      throw new Error(
        `${outcome} PermissionCard did not match both Home offers: ` +
          JSON.stringify({ card, expectedCardButtons, afterSentence }),
      )
    }
    const surfaceCopy = {
      permissionCard: card.buttons.find((button) => button.outcome === outcome),
      attentionQueue: home.attention.buttons.find((button) => button.label === labels[outcome]),
      personsQueue: home.persons.buttons.find((button) => button.label === labels[outcome]),
    }
    if (
      Object.values(surfaceCopy).some(
        (copy) => copy?.effect !== effectFor(outcome, scope) || copy?.disabled !== false,
      )
    ) {
      throw new Error(
        `${outcome} was absent or did not make one claim on all three surfaces: ` +
          JSON.stringify(surfaceCopy),
      )
    }

    let pressed
    if (pressedOn === 'permission-card') {
      pressed = await cdp.evaluate(`
            const card = [...document.querySelectorAll('[data-cy=permission-card]')]
              .find((one) => one.dataset.requestId === ${JSON.stringify(requestId)})
            const button = [...(card?.querySelectorAll('[data-cy^=permission-]') ?? [])]
              .find((one) => one.dataset.cy === ${JSON.stringify(`permission-${outcome}`)})
            if (!button || button.disabled) return false
            button.click()
            return true`)
    } else {
      await clickWhenReady(cdp, 'rail-waiting')
      pressed = await cdp.evaluate(`
            // A permission is drawn in the Approvals list: open it first.
            ${OPEN_APPROVALS}
            const rowCy = ${JSON.stringify(rowCy)}
            const label = ${JSON.stringify(labels[outcome])}
            const root =
              ${JSON.stringify(pressedOn)} === 'attention'
                ? [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy^=attention-request-]')]
                    .find((one) => one.dataset.cy === ${JSON.stringify(attentionCy)})
                : [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy=persons-queue][data-place=in-flow] [data-cy^=persons-queue-row-]')]
                    .find((one) => one.dataset.cy === rowCy)
            const candidates = ${JSON.stringify(pressedOn)} === 'attention'
              ? [...(root?.querySelectorAll('[data-cy^=attention-decide-]') ?? [])]
                  .filter(
                    (one) =>
                      one.dataset.cy === ${JSON.stringify(`attention-decide-${sessionId}`)},
                  )
              : [...(root?.querySelectorAll('.pq-answer') ?? [])]
            const button = candidates
              .find((one) => one.querySelector('strong')?.textContent?.trim() === label)
            if (!button || button.disabled) return false
            button.click()
            return true`)
    }
    if (!pressed) {
      throw new Error(`${outcome} exact ${pressedOn} button was not pressed`)
    }
    return {
      home,
      card,
      surfaceCopy,
      target:
        pressedOn === 'attention'
          ? surfaceCopy.attentionQueue
          : pressedOn === 'permission-card'
            ? surfaceCopy.permissionCard
            : surfaceCopy.personsQueue,
      offered: orderedOffer,
      pressedOn,
      timerBoundary,
    }
  }

  const takeOverAndPress = async (
    sessionId,
    requestId,
    outcome,
    offered,
    pressedOn = 'persons-queue',
    scope = undefined,
  ) => {
    const timerBoundary = await ensureMatrixPageVisible(`${outcome} PersonsQueue observation`)
    await clickWhenReady(cdp, 'rail-waiting')
    const rowCy = `persons-queue-row-${sessionId}:${requestId}`
    let lastHomeReading = null
    let before
    try {
      before = await waitFor(
        `${outcome} unowned Home row ${sessionId}:${requestId}`,
        async () => {
          const reading = await cdp.evaluate(`
              const flat = (node) => node?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
              // A permission is drawn in the Approvals list: open it first.
              ${OPEN_APPROVALS}
              const rendered = [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy=persons-queue][data-place=in-flow] [data-cy^=persons-queue-row-]')]
              const renderedMatches = rendered
                .filter((one) => one.dataset.cy === ${JSON.stringify(rowCy)})
              const walked = await window.api.runtime.decisionsForAPerson()
              const durableMatches = walked?.rows?.filter((one) =>
                one.request.askedBy === ${JSON.stringify(sessionId)} &&
                one.request.requestId === ${JSON.stringify(requestId)}) ?? []
              const row = renderedMatches[0]
              const durable = durableMatches[0]
              const diagnostic = {
                surface: document.querySelector('[data-cy=waiting-on-you]') ? 'waiting' : 'other',
                list: document.querySelector('[data-cy=waiting-list-approvals]') !== null,
                rendered: rendered.map((one) => one.dataset.cy ?? null),
                renderedMatches: renderedMatches.length,
                durable: walked?.rows?.map((one) =>
                  one.request.askedBy + ':' + one.request.requestId) ?? null,
                durableMatches: durableMatches.length,
                walk: walked === null ? null : {
                  kind: walked.walk,
                  ledgers: walked.ledgers,
                  rowsUnread: walked.rowsUnread,
                },
              }
              if (renderedMatches.length > 1 || durableMatches.length > 1) {
                return { diagnostic, duplicate: true, target: null }
              }
              if (!row || !durable) return { diagnostic, duplicate: false, target: null }
              return {
                diagnostic,
                duplicate: false,
                target: {
                  kind: row.dataset.kind,
                  runtimeFrozen: Object.isFrozen(window.api.runtime),
                  takeOver: flat(row.querySelector('.pq-take-over')),
                  noAnswer: flat(row.querySelector('.pq-no-answer')),
                  answers: row.querySelectorAll('.pq-answer').length,
                  went: durable.request.went,
                  state: durable.request.state,
                },
              }`)
          lastHomeReading = reading?.diagnostic ?? null
          if (reading?.duplicate) {
            throw new Error(
              `${outcome} Home had duplicate exact DOM/durable permission rows: ` +
                JSON.stringify(lastHomeReading),
            )
          }
          return reading?.target ?? null
        },
        budget(30_000),
        250,
      )
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('timed out waiting for ')) {
        throw new Error(
          `${outcome} unowned Home row did not appear: ` +
            JSON.stringify({ sessionId, requestId, rowCy, lastHomeReading }),
          { cause: error },
        )
      }
      throw error
    }
    if (
      !isDeepStrictEqual(before, {
        kind: 'a-decision',
        runtimeFrozen: true,
        takeOver: 'Take it over to answer here',
        noAnswer:
          'Nobody is holding that conversation, so its card cannot be answered from here yet.',
        answers: 0,
        // The whole arm a refused permission routes to, never one field of it.
        went: {
          is: 'the-person-the-channel-left-it-with',
          to: 'a-person',
          because: 'a-permission-decision',
        },
        state: 'open',
      })
    ) {
      throw new Error(
        `${outcome} was not an unowned routed PersonsQueue row: ${JSON.stringify(before)}`,
      )
    }
    const claimed = await cdp.evaluate(`
          // A permission is drawn in the Approvals list: open it first.
          ${OPEN_APPROVALS}
          const row = [...document.querySelectorAll('[data-cy=waiting-list-approvals] [data-cy=persons-queue][data-place=in-flow] [data-cy^=persons-queue-row-]')]
            .find((one) => one.dataset.cy === ${JSON.stringify(rowCy)})
          const button = row?.querySelector('.pq-take-over')
          if (!button || button.disabled) return false
          button.click()
          return true`)
    if (!claimed) throw new Error(`${outcome} Take over was not pressed`)
    const observed = await observeOwnedAndPress(
      sessionId,
      requestId,
      outcome,
      offered,
      pressedOn,
      scope,
    )
    return { before, ...observed, timerBoundary }
  }

  const waitForDecision = async (sessionId, requestId, outcome) => {
    const decision = await waitFor(
      `${outcome} user_decision for ${sessionId}:${requestId}`,
      async () => {
        const rows = decisionsFor(sessionId, requestId)
        if (rows.length > 1) {
          throw new Error(
            `${outcome} wrote ${rows.length} matching user_decision rows: ${JSON.stringify(rows)}`,
          )
        }
        return rows[0]?.outcome === outcome ? rows[0] : null
      },
      budget(30_000),
      250,
    )
    if (
      !isDeepStrictEqual(decision, {
        type: 'user_decision',
        requestId,
        outcome,
        by: { who: 'a-person' },
      })
    ) {
      throw new Error(`${outcome} wrote the wrong decision: ${JSON.stringify(decision)}`)
    }
    const control = await waitFor(
      `${sessionId} to leave waiting_permission after ${outcome}`,
      async () => {
        const value = sessionControl(sessionId)
        return value && value.status !== 'waiting_permission' ? value : null
      },
      budget(30_000),
      250,
    )
    return { decision, control }
  }

  const waitForProjectionSettlement = async (sessionId, requestId, outcome) => {
    const rowCy = `persons-queue-row-${sessionId}:${requestId}`
    const attentionCy = `attention-request-${sessionId}`
    // The two projections live on Waiting on you. Anywhere else they are never present, so an absence
    // read there would pass without looking: the root must render.
    await clickWhenReady(cdp, 'rail-waiting')
    const home = await waitFor(
      `${outcome} to clear both Waiting projections`,
      async () =>
        await cdp.evaluate(`
              if (!document.querySelector('[data-cy=waiting-on-you]')) return null
              // An absence counts only where the Approvals list is the one drawn.
              const approvals = document.querySelector('[data-cy=waiting-pill-approvals]')
              if (approvals?.getAttribute('aria-selected') !== 'true') {
                approvals?.click()
                return null
              }
              // A card held behind "N new" is not drawn, and is not settled: draw it, then look again.
              const held = document.querySelector('[data-cy=waiting-show-new]')
              if (held) {
                held.click()
                return null
              }
              const list = document.querySelector('[data-cy=waiting-list-approvals]')
              // An absence counts only in a list that is there to hold the rows.
              if (!list) return null
              const persons = [...list.querySelectorAll('[data-cy^=persons-queue-row-]')]
                .some((one) => one.dataset.cy === ${JSON.stringify(rowCy)})
              const attention = [...list.querySelectorAll('[data-cy^=attention-request-]')]
                .some((one) => one.dataset.cy === ${JSON.stringify(attentionCy)})
              return !persons && !attention ? { persons: false, attention: false } : null`),
      budget(30_000),
      250,
    )
    const railOpened = await cdp.evaluate(`
          const rail = [...document.querySelectorAll('[data-cy^=open-session-]')]
            .find((one) => one.dataset.sessionId === ${JSON.stringify(sessionId)})
          if (!rail) return false
          rail.click()
          return true`)
    if (!railOpened) throw new Error(`${outcome} settled conversation left no rail row`)
    const card = await waitFor(
      `${outcome} PermissionCard to become a settled receipt`,
      async () =>
        await cdp.evaluate(`
              const card = [...document.querySelectorAll('[data-cy=permission-card]')]
                .find((one) => one.dataset.requestId === ${JSON.stringify(requestId)})
              if (!card) return null
              const actionable = card.querySelector('.permission-actions button') !== null
              const answered = card.querySelector('[data-cy=permission-answered]') !== null
              return answered && !actionable
                ? {
                    answered: true,
                    actionable: false,
                    verdict: card.querySelector('[data-cy=permission-verdict]')?.textContent?.trim() ?? null,
                    note: card.querySelector('[data-cy=permission-note]') !== null,
                  }
                : null`),
      budget(30_000),
      250,
    )
    if (card.verdict !== cardVerdicts[outcome] || card.note) {
      throw new Error(
        `${outcome} PermissionCard settled as ${JSON.stringify(card)}, not ` +
          JSON.stringify(cardVerdicts[outcome]),
      )
    }
    return { home, card }
  }

  const waitForTurnOrExtraPermission = async (sessionId, turnsBefore, permissionsBefore, why) => {
    const waitMs = budget(180_000)
    const next = await onlyTimeoutIsUnreached(
      waitFor(
        why,
        async () => {
          const permissions = permissionRequestsIn(sessionId)
          if (permissions.length > permissionsBefore) {
            return {
              kind: 'permission',
              request: permissions[permissionsBefore],
              permissionCount: permissions.length,
            }
          }
          const turns = turnsIn(sessionId)
          return turns.length > turnsBefore
            ? { kind: 'terminal', turn: turns[turns.length - 1] }
            : null
        },
        waitMs,
        350,
      ),
    )
    if (next === WAIT_TIMED_OUT) {
      const control = sessionControl(sessionId)
      throw new MatrixStop(
        activeStatus(control?.status) ? 'not-performed' : 'unasserted',
        `${why} did not resolve: ${JSON.stringify(control)}`,
        waitMs,
      )
    }
    return next
  }

  const probeStandingEffect = async (sessionId, provider, outcome, path, firstContents) => {
    if (outcome !== 'allow' && outcome !== 'allow_for_session') return null
    const secondContents = `SECOND-${provider}-${outcome}-${randomBytes(5).toString('hex')}\n`
    const secondPrompt = workPrompt(provider, path, secondContents)
    const permissionsBefore = permissionCount(sessionId)
    const turnsBefore = turnsIn(sessionId).length
    const userTurnsBefore = userTurnsIn(sessionId).length
    const toolCallsBefore = toolCallsIn(sessionId).length
    const fileChangesBefore = fileChangesIn(sessionId).length
    await send(sessionId, secondPrompt, `${provider}/${outcome} same-operation follow-up`)
    const next = await waitForTurnOrExtraPermission(
      sessionId,
      turnsBefore,
      permissionsBefore,
      `${provider}/${outcome} same-operation follow-up to prompt or end`,
    )
    if (next.kind === 'permission') {
      const wantedAction = provider === 'claude' ? 'Write' : 'apply_patch'
      if (
        next.permissionCount !== permissionsBefore + 1 ||
        next.request?.kind !== 'file' ||
        next.request?.action !== wantedAction ||
        !requestSafelyNamesOnlyActionScope(
          next.request,
          matrixCwd,
          path,
          targetRootFor(provider),
        ) ||
        !isDeepStrictEqual(next.request.scope?.availableDecisions, fileOffer) ||
        next.request.scope?.underDisclosed !== false ||
        next.request.scope?.approvalMode !== 'ask' ||
        toolCallsIn(sessionId).length !== toolCallsBefore + 1 ||
        fileChangesIn(sessionId).length !== fileChangesBefore ||
        readText(path) !== firstContents
      ) {
        throw new MatrixStop(
          'unasserted',
          `${provider}/${outcome} follow-up prompted for a different action: ` +
            JSON.stringify({ next, file: readText(path) }),
          180_000,
        )
      }
      const cleanupSent = await cdp.evaluate(`
            return await window.api.runtime.respondPermission({
              sessionId: ${JSON.stringify(sessionId)},
              requestId: ${JSON.stringify(next.request.id)},
              decision: { outcome: 'deny' },
            }).then((ack) => ack.outcome === 'taken' ? true : 'REFUSED: ' + JSON.stringify(ack))
              .catch((error) => 'ERROR: ' + String(error))`)
      if (cleanupSent !== true) {
        throw new Error(`${provider}/${outcome} follow-up cleanup Deny was refused: ${cleanupSent}`)
      }
      const cleanupDecision = await waitForDecision(sessionId, next.request.id, 'deny')
      const cleanupEnd = await waitForTurnOrExtraPermission(
        sessionId,
        turnsBefore,
        permissionsBefore + 1,
        `${provider}/${outcome} denied follow-up to end`,
      )
      if (
        cleanupEnd.kind !== 'terminal' ||
        cleanupEnd.turn.state !== 'completed' ||
        readText(path) !== firstContents
      ) {
        throw new Error(
          `${provider}/${outcome} cleanup did not end with the first file intact: ` +
            JSON.stringify({ cleanupEnd, file: readText(path) }),
        )
      }
      const idle = await waitFor(
        `${provider}/${outcome} denied follow-up to become idle`,
        async () => sessionControl(sessionId)?.status === 'idle' || null,
        budget(30_000),
        250,
      )
      const repeatedTurns = userTurnsIn(sessionId).slice(userTurnsBefore)
      if (repeatedTurns.length !== 1 || repeatedTurns[0]?.text !== secondPrompt) {
        throw new Error(
          `${provider}/${outcome} prompted repeat did not record the exact second prompt: ` +
            JSON.stringify(repeatedTurns),
        )
      }
      const actionAudit = assertExactChildActions(
        sessionId,
        provider,
        path,
        toolCallsBefore + 1,
        'some',
        `${provider}/${outcome} prompted repeat`,
      )
      if (fileChangesIn(sessionId).length !== fileChangesBefore) {
        throw new Error(`${provider}/${outcome} denied repeat still published a new file change`)
      }
      return {
        next: 'prompted-again',
        requestId: next.request.id,
        action: next.request.action,
        path,
        newPermissionRequests: 1,
        fileBeforeSecondAnswer: readText(path),
        cleanup:
          'follow-up denied through a fresh literal on the frozen preload; not credited as a matrix row',
        cleanupLedger: cleanupDecision.decision,
        terminal: cleanupEnd.turn.state,
        statusAfter: idle.status,
        actionAudit,
      }
    }

    const newToolCalls = toolCallsIn(sessionId).slice(toolCallsBefore)
    const newFileChanges = fileChangesIn(sessionId).slice(fileChangesBefore)
    const wantedName = provider === 'claude' ? 'Write' : 'apply_patch'
    const actionObserved =
      newToolCalls.length === 1 &&
      newToolCalls[0]?.name === wantedName &&
      (provider !== 'claude' || samePath(newToolCalls[0]?.summary, matrixCwd, path)) &&
      newFileChanges.length > 0 &&
      newFileChanges.every((event) => fileChangeNamesOnlyPath(event, matrixCwd, path))
    if (!actionObserved) {
      throw new MatrixStop(
        'unasserted',
        `${provider}/${outcome} follow-up ended without the requested same-path action: ` +
          JSON.stringify({ turn: next.turn, newToolCalls, newFileChanges }),
        180_000,
      )
    }
    if (next.turn.state !== 'completed') {
      throw new Error(
        `${provider}/${outcome} unprompted repeat ended ${JSON.stringify(next.turn.state)}`,
      )
    }
    const idle = await waitFor(
      `${provider}/${outcome} unprompted follow-up to become idle`,
      async () => sessionControl(sessionId)?.status === 'idle' || null,
      budget(30_000),
      250,
    )
    const repeatedTurns = userTurnsIn(sessionId).slice(userTurnsBefore)
    if (repeatedTurns.length !== 1 || repeatedTurns[0]?.text !== secondPrompt) {
      throw new Error(
        `${provider}/${outcome} unprompted repeat did not record the exact second prompt: ` +
          JSON.stringify(repeatedTurns),
      )
    }
    const actionAudit = assertExactChildActions(
      sessionId,
      provider,
      path,
      toolCallsBefore + 1,
      'some',
      `${provider}/${outcome} unprompted repeat`,
    )
    return {
      next:
        readText(path) === secondContents
          ? 'ran-again-without-a-card'
          : 'action-ended-without-the-second-write',
      newPermissionRequests: 0,
      terminal: next.turn.state,
      fileAfterSecondTurn: readText(path),
      intendedContents: secondContents,
      actionObserved: true,
      statusAfter: idle.status,
      actionAudit,
    }
  }

  return {
    waitForIntendedRequest,
    observeOwnedAndPress,
    takeOverAndPress,
    waitForDecision,
    waitForProjectionSettlement,
    waitForTurnOrExtraPermission,
    probeStandingEffect,
  }
}
