/**
 * UI live smoke steps 30 to 32: Codex plan mode, the model menu and a wholesale grant, and an
 * approved Codex plan.
 */

import { mkdirSync, existsSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claims, unasserted, asserted } from '../lib/smoke-verdicts.mjs'
import { WIDE_READ_MARK } from '../lib/tab-flow.mjs'
import {
  SCRATCH,
  CHEAP_CLAUDE,
  TURN_BUDGET_MS,
  MAX_APPROVALS_PER_TURN,
  EVIDENCE,
} from './settings.mjs'
import { step, skip } from './step-runner.mjs'
import { sleep, waitFor } from './waits.mjs'
import { ANSWER_FIRST_OPEN_CARD, CLICK, SET_VALUE } from './page-scripts.mjs'
import { ensureHistoryAvailable, clickWhenReady, ensureTab } from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function stepsFrom30To32({
  cdp,
  placeSession,
  snapshot,
  assertHistoryAvailable,
  waitForTurnEnd,
  aWorkerIdentity,
  driveTurn,
}) {
  /**
   * The one step whose SUBJECT is rendering.
   *
   * Step `29` presses a panel row and then measures a smooth scroll and the geometry it ends at.
   * Chromium animates a smooth scroll from animation frames, and a HIDDEN document (`visibilityState`
   * `hidden`) has none: the scroller never moves, and the settle loop spends its whole budget in
   * timers a background page throttles to about 1 Hz.
   *
   * Off screen is not hidden: a window this run LAUNCHES is never shown, but `keepOutOfSight` turns
   * its background throttling off, its page reads `visible` and it runs animation frames. So the
   * guard below asks the DOCUMENT, never the screen. It fires for an ATTACHED app that is
   * minimised, covered, or on a display that slept.
   *
   * Raised, and if that fails, SKIPPED, never passed: a step that did not execute is not coverage,
   * and a skip says so out loud. A red would be wrong too, since nothing about the app is wrong
   * when its document is hidden.
   */
  const PANEL_STEP =
    '29 the session panel lists what is open, jumps to it, and empties when it is answered (037)'
  const panelVisible = await (async () => {
    const state = () => cdp.evaluate(`return document.visibilityState`)
    if ((await state()) === 'visible') return true
    // `Page.bringToFront` raises and focuses the page; it does not restore a MINIMISED window
    // (measured), so the answer is asked again rather than assumed.
    await cdp.send('Page.bringToFront').catch(() => {})
    await sleep(1_500)
    return (await state()) === 'visible'
  })()
  if (!panelVisible) {
    skip(
      PANEL_STEP,
      'the app document is hidden (visibilityState) and this step measures a smooth scroll and ' +
        'the geometry it lands at — a hidden document runs no animation frames, so it animates ' +
        'neither (175 §1). ⚠️ Not the same as off screen: a window this run launched is never ' +
        'shown and still reads visible (695, 704)',
    )
  } else
    await step(PANEL_STEP, async () => {
      // What only a live app can show. `session-panel.test.ts` proves the PROJECTION and SSR-renders
      // the component, but the suite runs under Node with Vue's server renderer, where there is no
      // layout: every scroll number is zero and `scrollIntoView` does not exist. So the two claims
      // here cannot be made anywhere else:
      //
      //   1. clicking a panel row moves the reader to that entry, and
      //   2. answering the card ON THE CARD empties the panel row beside it, against a real provider
      //      rather than a hand-fed event.
      //
      // Claude on the cheap model: Haiku exercises every Claude path, and a permission card is the
      // one thing this step needs a provider for.
      const cwd = join(SCRATCH, 'panel')
      mkdirSync(cwd, { recursive: true })
      const target = join(cwd, 'panel.txt')

      // The 60 lines are load-bearing, not padding. The scroll assertion below only means anything
      // if the transcript OVERFLOWS its pane — otherwise the card is in view already, `scrollTop`
      // never moves, and a `focusItem` that found nothing would pass. One cheap turn buys a stream
      // taller than the window with the permission card at the bottom of it.
      const start = await placeSession(cdp, {
        forced: 'provider: claude (+ model; the cwd is where the denied write target lives)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        prompt:
          'First print the numbers 1 to 60, one per line, as plain text. Then create a file at ' +
          `the absolute path ${target} containing exactly OK using a single file write. ` +
          'Do not read anything back and do not run any shell command.',
      })
      // the event log, which mounts on this tab alone; and the premise, "the card lands while the
      // drawer is on the WRONG tab", is only true if the drawer is on a tab that is not Open.
      // A tab left over from an earlier step would otherwise surface as a timeout waiting for a card
      // that arrived on time.
      await ensureHistoryAvailable(cdp)

      // The card, off the cumulative event log rather than the DOM: an open card is a moment a poll
      // can miss, the log cannot be missed.
      await waitFor(
        'the permission card',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the permission card')
          return now.permissions > start.permissions ? true : null
        },
        TURN_BUDGET_MS,
      )

      // The card lands while the drawer is on EVENTS, the wrong tab, which is the acceptance
      // criterion: a question can be one click off-screen, so traces live OUTSIDE the drawer: the
      // count on the toggle and the top bar's amber pill. The list can be hidden; the fact may not be.
      //
      // POLLED, not read once. The wait above returns the moment the EVENT lands in the log, and the
      // chrome is rendered by Vue a tick or two later.
      const badged = await waitFor(
        'the attention traces to catch up with the open card',
        async () =>
          await cdp.evaluate(`
            // ${WIDE_READ_MARK} — the line below asserts the Open panel is NOT mounted, which is a
            // read that only means anything from another tab (097's walk).
            if (document.querySelector('[data-cy=session-panel]')) {
              return { error: 'the drawer is on Open before anything asked it to be' }
            }
            const button = document.querySelector('[data-cy=toggle-session-panel]')
            if (!button) return { error: 'the header offers no way to open the drawer' }
            const waiting = Number(button.dataset.waiting ?? '0')
            if (waiting < 1) return null
            return {
              waiting,
              badge:
                document.querySelector('[data-cy=session-panel-badge]')?.textContent.trim() ?? null,
              // Trace 2, outside the drawer entirely: the top bar states it in words.
              status: document.querySelector('[data-cy=session-status]')?.dataset.status ?? null,
              // Traces 3 and 4, inside it: the Open tab is dotted, and the bar names what waits.
              dot: Boolean(document.querySelector('[data-cy=drawer-tab-attention]')),
              bar: document.querySelector('[data-cy=drawer-attention-bar]')?.textContent
                ?.replace(/\\s+/g, ' ').trim() ?? null,
              // Trace 5: the card is inline in the transcript, so the drawer is never the only route.
              card: Boolean(document.querySelector('[data-cy=permission-card]')),
              streamWidth: document
                .querySelector('[data-cy=transcript]')
                .getBoundingClientRect().width,
            }
          `),
        20_000,
      )
      if (badged.error) throw new Error(badged.error)
      if (badged.badge !== String(badged.waiting)) {
        throw new Error(`the badge and the count disagree: ${JSON.stringify(badged)}`)
      }
      if (badged.status !== 'waiting_permission') {
        throw new Error(`the top bar says ${badged.status} while a card is open`)
      }
      if (!badged.dot) throw new Error('the Open tab is not marked while a card waits on it')
      if (!badged.bar?.includes('waiting on you')) {
        throw new Error(`the wrong-tab bar does not name what is waiting: ${badged.bar}`)
      }
      if (!badged.card) throw new Error('the card is not inline in the transcript')

      // Shut the drawer entirely and check the traces that have to survive it. This is the default
      // state of a fresh machine.
      await clickWhenReady(cdp, 'toggle-session-panel')
      const shut = await cdp.evaluate(`
        if (document.querySelector('[data-cy=drawer-tabs]')) return { error: 'the drawer did not shut' }
        const button = document.querySelector('[data-cy=toggle-session-panel]')
        return {
          waiting: Number(button?.dataset.waiting ?? '0'),
          urgent: button?.dataset.urgent ?? null,
          badge: document.querySelector('[data-cy=session-panel-badge]')?.textContent.trim() ?? null,
          status: document.querySelector('[data-cy=session-status]')?.dataset.status ?? null,
          card: Boolean(document.querySelector('[data-cy=permission-card]')),
          streamWidth: document.querySelector('[data-cy=transcript]').getBoundingClientRect().width,
        }
      `)
      if (shut.error) throw new Error(shut.error)
      if (shut.badge !== String(badged.waiting)) {
        throw new Error(`a shut drawer took the count with it: ${JSON.stringify(shut)}`)
      }
      if (shut.urgent !== 'true') throw new Error('the toggle does not shout with the drawer shut')
      if (shut.status !== 'waiting_permission') {
        throw new Error('the top bar stopped saying so once the drawer was shut')
      }
      if (!shut.card) throw new Error('the inline card went with the drawer')
      await cdp.screenshot('attention-drawer-shut')

      // And the one-click route the bar offers, an OFFER, never a jump made for you. Back on Events
      // first, so the click under test is the bar's rather than the tab strip's.
      await ensureHistoryAvailable(cdp)
      await clickWhenReady(cdp, 'drawer-show-open')

      const listed = await cdp.evaluate(`
        const panel = document.querySelector('[data-cy=session-panel]')
        if (!panel) return { error: 'Show in Open did not put the drawer on Open' }
        const rows = [...panel.querySelectorAll('[data-cy=panel-row]')]
        const entry = document.querySelector('[data-cy=permission-card]')?.closest('.entry')
        return {
          permissions: Boolean(panel.querySelector('[data-cy=panel-permissions]')),
          rowItems: rows.map((row) => row.dataset.item),
          disabled: rows.filter((row) => row.disabled).length,
          // The bar was a pointer to somewhere else, so arriving must retire it.
          bar: Boolean(document.querySelector('[data-cy=drawer-attention-bar]')),
          active: [...document.querySelectorAll('[data-cy^=drawer-tab-]')]
            .find((b) => b.dataset.active === 'true')?.dataset.cy ?? null,
          // The id the transcript put on the wrapper around the card — what a row must point at.
          cardItem: entry?.dataset.item ?? null,
          streamWidth: document.querySelector('[data-cy=transcript]').getBoundingClientRect().width,
        }
      `)
      if (listed.error) throw new Error(listed.error)
      if (listed.active !== 'drawer-tab-open') {
        throw new Error(`Show in Open selected ${listed.active}`)
      }
      if (listed.bar) throw new Error('the wrong-tab bar is still up on the tab it pointed at')
      if (!listed.permissions) {
        throw new Error(`an open card is not listed in the panel: ${JSON.stringify(listed)}`)
      }
      if (!listed.cardItem || !listed.rowItems.includes(listed.cardItem)) {
        throw new Error(
          `no panel row points at the card's own entry (${listed.cardItem}): ` +
            JSON.stringify(listed.rowItems),
        )
      }
      if (listed.disabled > 0) throw new Error('a row that is on screen was rendered unreachable')
      // The drawer takes width from the conversation (a grid track, not an overlay, at this size), so
      // closing it below has to give that width back. Measured against the SHUT reading: switching
      // tabs changes nothing about the column's width, so two open states would compare 380 to 380.
      if (!(listed.streamWidth < shut.streamWidth)) {
        throw new Error(
          `the drawer opened without taking a column: ${shut.streamWidth} → ${listed.streamWidth}`,
        )
      }

      const item = JSON.stringify(listed.cardItem)

      // The jump. Scrolled to the TOP first, deliberately: the card is at the bottom of a stream taller
      // than the pane, so a `focusItem` that found nothing, or was never wired to the exposed method,
      // leaves `scrollTop` at zero and fails here.
      //
      // The verdict waits on the CLAIM, and a red names what it saw. Chromium's smooth scroll is
      // TIME-based and `scrollTop` only moves when the page draws a frame, so "stopped" readings 50 ms
      // apart can be one slow frame, not a settled scroll. In the order the page runs it:
      //
      //  (a) the `scrollTop = 0` is DELIVERED before the row is pressed (two animation frames, bounded);
      //  (b) poll every 50 ms, bounded at 6 s, until the entry is IN the pane (the flash latch is unchanged);
      //  (c) then, bounded at 2 s, the scroll's own END (a `scrollend` that landed somewhere other than
      //      where it started), and only then the final geometry;
      //  (d) a frame counter runs throughout, and a red carries a TRACE: the last samples as
      //      `{ t, scrollTop, raf }`, whether a `scrollend` was seen, and a re-read a second later.
      //      Frames flat and a jump on the re-read is a STALL (the machine); frames running and still
      //      stuck is a CANCEL, a product or Chromium defect.
      //
      // The page code below is inside a template literal: no backticks in it, comments included.
      const landed = await cdp.evaluate(`
        const stream = document.querySelector('[data-cy=transcript]')
        const overflows = stream.scrollHeight > stream.clientHeight + 20
        const pause = (ms) => new Promise((r) => setTimeout(r, ms))
        // (d) The frame counter, for the whole measurement; stopped in the finally below.
        let raf = 0
        let counting = true
        const frame = () => {
          raf += 1
          if (counting) requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
        try {
          // (a) Two frames after the write, the reset has been drawn. Bounded, because a document
          // that turns hidden mid-step runs no frames, and this must end as itself rather than at
          // the page deadline.
          stream.scrollTop = 0
          const resetAt = raf
          const resetStarted = Date.now()
          while (raf < resetAt + 2 && Date.now() - resetStarted < 1000) await pause(16)
          const resetFrames = raf - resetAt
          const before = stream.scrollTop
          const row = [...document.querySelectorAll('[data-cy=panel-row]')]
            .find((el) => el.dataset.item === ${item})
          if (!row) return { error: 'the row went away before it could be pressed' }
          // QUOTED. The fold's ids are prefix_N today and would parse bare, but an unquoted
          // attribute value has to be a CSS identifier — one id shape with a colon in it and this
          // selector silently matches nothing, which reads exactly like a broken jump.
          const selector = '.entry[data-item="' + ${item} + '"]'
          const inPane = () => {
            const entry = stream.querySelector(selector)
            if (!entry) return false
            const box = entry.getBoundingClientRect()
            const pane = stream.getBoundingClientRect()
            return box.top < pane.bottom && box.bottom > pane.top
          }
          // (c) Listened for BEFORE the press, so an end that lands before the wait for it starts
          // is latched rather than missed. The reset in (a) queues a scrollend of its own, at the
          // top — which is why an end that left the stream where it started does not count.
          let pressed = Date.now()
          let ended = null
          let ends = 0
          const onEnd = () => {
            ends += 1
            if (ended === null && stream.scrollTop !== before) {
              ended = { t: Date.now() - pressed, scrollTop: stream.scrollTop }
            }
          }
          stream.addEventListener('scrollend', onEnd)
          try {
            pressed = Date.now()
            row.click()
            // The mark is read EARLY, inside the wait (066): focusItem removes the flash on a
            // 1600 ms timer, and a long smooth scroll can outlast that — so reading it at the end
            // reported "the panel row did not mark the entry it jumped to" about a mark that had
            // been applied and had simply expired. It is latched the moment it is seen.
            let flashed = false
            let seen = false
            let last = before
            let lastChange = 0
            const samples = []
            // (b) The claim itself — bounded by the CLOCK as well as the count, because a throttled
            // page stretches every 50 ms timer and the page deadline must never be what ends this.
            for (let i = 0; i < 120 && Date.now() - pressed < 6000; i++) {
              await pause(50)
              flashed ||= Boolean(stream.querySelector(selector)?.classList.contains('flash'))
              const t = Date.now() - pressed
              if (stream.scrollTop !== last) {
                last = stream.scrollTop
                lastChange = t
              }
              samples.push({ t, scrollTop: stream.scrollTop, raf })
              if (samples.length > 10) samples.shift()
              if (inPane()) {
                seen = true
                break
              }
            }
            // (c) An entry can come into view while the scroll is still travelling: its end is
            // waited for, bounded, before the geometry below is read.
            if (seen) {
              const waited = Date.now()
              while (ended === null && Date.now() - waited < 2000) await pause(50)
            }
            const entry = stream.querySelector(selector)
            if (!entry) return { error: 'the entry the row pointed at left the transcript' }
            const box = entry.getBoundingClientRect()
            const pane = stream.getBoundingClientRect()
            const inView = box.top < pane.bottom && box.bottom > pane.top
            const after = stream.scrollTop
            // (d) The trace, taken only for a red: what the frames and the scroller were doing
            // when the wait gave up, and one more reading a second later.
            let trace = null
            if (!inView || (overflows && !(after > before))) {
              const gaveUp = { t: Date.now() - pressed, scrollTop: stream.scrollTop, raf }
              await pause(1000)
              trace = {
                resetFrames,
                samples,
                lastChangeMs: lastChange,
                gaveUp,
                reRead: { t: Date.now() - pressed, scrollTop: stream.scrollTop, raf },
                scrollend: ended ?? (ends > 0 ? 'only at the starting point' : 'none'),
              }
            }
            return {
              overflows,
              before,
              after,
              // The mark that says WHICH one — scrolling alone does not answer that when several
              // cards are on screen. It is removed on a timer, so it is latched above.
              flashed,
              // …and it really is in the pane, not merely somewhere the scroller moved towards.
              inView,
              // The geometry, carried whether or not it is needed. A bare "not in the pane" says
              // which assertion failed and nothing about why — was the scroll short, did the entry
              // move, is the pane zero-height? — and that is a second live run to find out (066).
              geometry: {
                settled: ended
                  ? 'scrollend at ' + ended.t + 'ms'
                  : seen
                    ? 'in view, and no scrollend within 2s of it'
                    : 'not in view within 6s',
                scrollTop: after,
                scrollHeight: stream.scrollHeight,
                clientHeight: stream.clientHeight,
                entry: { top: Math.round(box.top), bottom: Math.round(box.bottom) },
                pane: { top: Math.round(pane.top), bottom: Math.round(pane.bottom) },
                trace,
              },
            }
          } finally {
            stream.removeEventListener('scrollend', onEnd)
          }
        } finally {
          counting = false
        }
      `)
      if (landed.error) throw new Error(landed.error)
      if (!landed.flashed) throw new Error('the panel row did not mark the entry it jumped to')
      if (!landed.inView) {
        throw new Error(
          `the entry the panel jumped to is not in the pane: ${JSON.stringify(landed.geometry)}`,
        )
      }
      if (landed.overflows && !(landed.after > landed.before)) {
        throw new Error(
          `the stream overflows but pressing the row moved nothing (${landed.before} → ${landed.after}): ` +
            JSON.stringify(landed.geometry),
        )
      }

      // The drift check, end to end. Answered on the CARD (the panel offers no way to answer anything),
      // and the row beside it must go, because the two read one fact rather than each keeping a copy.
      // DENIED, so nothing is written.
      const requestId = await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('deny'))
      if (!requestId) throw new Error('the open card offered no Deny')

      const settled = await waitFor(
        'the panel to drop the answered card',
        async () =>
          await cdp.evaluate(`
            const panel = document.querySelector('[data-cy=session-panel]')
            const rows = [...panel.querySelectorAll('[data-cy=panel-row]')]
            if (rows.some((row) => row.dataset.item === ${item})) return null
            return {
              waiting: Number(panel.dataset.waiting ?? '-1'),
              // The SECTION, not just the row: a Permissions heading standing at zero would mean
              // the panel had started listing things that are not open, which is the one thing it
              // must never do.
              section: Boolean(panel.querySelector('[data-cy=panel-permissions]')),
              badge: Boolean(document.querySelector('[data-cy=session-panel-badge]')),
              // The card is SETTLED, not deleted: the panel lists what is open, the conversation
              // is still the record of what happened.
              answered: Boolean(document.querySelector('[data-cy=permission-answered]')),
            }
          `),
        30_000,
      )
      if (settled.waiting !== 0 || settled.badge) {
        throw new Error(`the badge outlived the answer: ${JSON.stringify(settled)}`)
      }
      if (settled.section) {
        throw new Error(`the Permissions section survived its last row: ${JSON.stringify(settled)}`)
      }
      if (!settled.answered) throw new Error('answering removed the card instead of settling it')
      if (existsSync(target)) throw new Error(`${target} was written after a deny`)

      await cdp.screenshot('29-session-panel')

      // And back: closing it must return the column to the conversation. There is one close route,
      // the toggle up top; the panel has no close button of its own.
      await cdp.evaluate(CLICK('toggle-session-panel'))
      const closed = await cdp.evaluate(`
        await new Promise((r) => setTimeout(r, 200))
        return {
          gone: !document.querySelector('[data-cy=drawer-tabs]'),
          streamWidth: document.querySelector('[data-cy=transcript]').getBoundingClientRect().width,
        }
      `)
      if (!closed.gone) throw new Error('the drawer would not close')
      if (Math.abs(closed.streamWidth - shut.streamWidth) > 1) {
        throw new Error(
          `closing did not give the width back: ${shut.streamWidth} → ${closed.streamWidth}`,
        )
      }
      // Left where the rest of the run reads from.
      await ensureHistoryAvailable(cdp)

      return (
        `badge ${badged.badge} before opening · row → entry ${listed.cardItem} ` +
        `(scroll ${landed.before}→${landed.after}, overflows=${landed.overflows}) · answered on the ` +
        `card · column ${badged.streamWidth}→${listed.streamWidth}→${closed.streamWidth}`
      )
    })

  await step(
    '30 Codex plan mode — a plan document, and no approval that was never offered (057)',
    async () => {
      // What only a live run can show is what the unit tests cannot: that the pinned app-server still
      // answers `collaborationMode`, and that the document it produces reaches the same paper
      // Claude's does. Measured once out-of-band against the bundled 0.146.0 binary, same prompt:
      //
      //   plan     → 235 item/plan/delta → {type:'plan', text:'# Add verbose CLI output…'}, 0 writes
      //   default  → no plan item at all, 2 apply_patch attempts, both asking approval
      //
      // The strongest assertion here is a NEGATIVE. Codex raises no approval for a proposed plan: the
      // turn completes with the document on screen, whereas Claude raises an `ExitPlanMode` card. So
      // what is pinned is that the plan's arrival adds NO card. The count is taken before and after
      // rather than absolutely, because plan mode is also where Codex is told to ask questions
      // (`request_user_input`), and a clarifying question earlier in the turn must not read as a plan
      // approval.
      const cwd = join(SCRATCH, 'codex-plan')
      mkdirSync(cwd, { recursive: true })
      writeFileSync(
        join(cwd, 'hello.js'),
        "// a tiny cli\nfunction main(argv) {\n  console.log('hello, ' + (argv[2] ?? 'world'))\n}\nmain(process.argv)\n",
      )

      // 1 · NOT PERFORMED: the launcher-disclosure half (that the launcher discloses what Codex's plan
      // mode is before the box is ticked). The Fine-tune fold, checkbox and `plan-capability-note` no
      // longer exist, so there is no surface to ask. The declaration is still on the wire
      // (`ProviderCapabilities.planMode.note`) but nothing draws it.
      //
      // Claim 2 below is untouched: the plan DOCUMENT and the approval that is never raised are facts
      // about the turn, not about the launcher.

      await placeSession(cdp, {
        forced: 'planMode on turn 1 (+ cwd — the step plants hello.js and the prompt names it)',
        provider: 'codex',
        cwd,
        planMode: true,
        // Spelled out so the model has nothing worth asking about: plan mode's instructions push it hard
        // towards `request_user_input`, and a step that spends its budget answering clarifying questions
        // measures the prompt rather than the product.
        prompt:
          'Add a --verbose flag to hello.js that prints process.argv before the greeting. The ' +
          'file is the only one here and the task is fully specified — do not ask me anything, ' +
          'just propose the plan.',
      })

      // The plan arrives as a DOCUMENT, with a way to see the raw.
      // Cards are answered while it works: plan mode does not stop the agent looking around first, and an
      // unanswered card stalls the turn into a timeout.
      let allowed = 0
      const before = ((await snapshot()).userInputCards ?? []).length
      const proposed = await waitFor(
        'the Codex plan document',
        async () => {
          const now = await snapshot()
          const withBody = (now.plan ?? []).filter((p) => p.body)
          if (withBody.length === 0 && now.openCards.length > 0) {
            if (allowed >= MAX_APPROVALS_PER_TURN) {
              throw new Error(`still asking after ${allowed} approvals, and no plan yet`)
            }
            if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) allowed += 1
          }
          return withBody.length > 0 ? { now, plan: withBody[withBody.length - 1] } : null
        },
        TURN_BUDGET_MS,
      )
      if (!proposed.plan.paper) {
        throw new Error(
          'the Codex plan rendered without the document viewer — prose, not a document',
        )
      }
      if (proposed.plan.docView !== 'markdown') {
        throw new Error(`the plan did not open rendered: view=${proposed.plan.docView}`)
      }
      await cdp.evaluate(CLICK('doc-view-raw'))
      const raw = (await snapshot()).plan.find((p) => p.body)
      if (raw?.docView !== 'raw') throw new Error('the Codex plan has no working Raw view')
      await cdp.evaluate(CLICK('doc-view-markdown'))
      await cdp.screenshot('codex-plan-document')

      // 3 · the turn ENDS on the plan, and nothing was raised to approve it.
      const settled = await waitFor(
        'the planning turn to end',
        async () => ((await snapshot()).status === 'idle' ? true : null),
        TURN_BUDGET_MS,
      )
      void settled
      const after = await snapshot()
      const pendingApproval = (after.userInputCards ?? []).filter((c) => c.approve && !c.answered)
      if (pendingApproval.length > 0) {
        throw new Error(
          `Codex raised ${pendingApproval.length} approval(s) for a plan the protocol never asks about`,
        )
      }
      if ((after.userInputCards ?? []).length !== before) {
        throw new Error(
          `the plan added ${(after.userInputCards ?? []).length - before} card(s) — the plan document is not an approval on this provider`,
        )
      }
      const kept = (after.plan ?? []).filter((p) => p.body)
      if (kept.length === 0) throw new Error('the plan disappeared when the turn ended')

      return claims(
        unasserted(
          '1 · the launcher discloses what Codex plan mode is, before the box is ticked — ' +
            '`plan-mode`, `plan-capability-note` and the Fine-tune fold they lived in were ' +
            'deleted with the settings block in 417 (HO-022 §2), and no surface in the product ' +
            'discloses it any more',
        ),
        asserted(
          `2 · proposed a ${proposed.plan.body.length}-char plan on paper (Markdown↔Raw both ` +
            `live) after ${allowed} approval(s) · turn ended idle with 0 plan approvals raised`,
        ),
      )
    },
  )

  await step(
    '31 the model menu is the provider’s, and a wholesale Bash grant really stops asking (058)',
    async () => {
      // Two halves, one session, because they share a launch and the second needs a live Bash.
      //
      // Halves A and A2 are NOT PERFORMED. A asked whether the launcher's model menu came from the
      // PROVIDER rather than a list we wrote down, and A2 whether "+ New profile…" SAID WHY it had no
      // menu. The settings block and its hooks (`model-input`, `model-choices`, `profile-select`,
      // `new-profile-name`, `model-say`, `model-remedy`) are gone. The drawer's `live-model-select`
      // is not a substitute: it mounts only once a conversation exists and answers what a RUNNING
      // session can change to, not the sentence shown when there is no session to ask about.

      // Half B: the wholesale grant, and the negative that proves it.
      //
      // Approving one Bash command for the session lets a DIFFERENT one run with no card, which this
      // feature deliberately reproduces. The unit tests assert the guard yields; only a live run can
      // show the SDK's own rule engine agreeing, which `sdkToolCall` explicitly refuses to model.
      // Prompting mode, deliberately: `approvalMode` stays at `placeSession`'s `ask` default, because
      // a session that never asks has no card to grant from. Cheap model.
      const cwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-058-'))
      // Two commands the CLI ASKS about, and not alike. `echo ALPHA` / `echo BETA` are read-only to
      // the Claude CLI and run with no card, so the wait for a first card would never end. A `touch`
      // and then `make build` both ask (`probe:tool-calls-as-the-cli`'s `bash-touch` and `bash-make`),
      // `make` carries no blocked path, and they share no prefix, so no narrower rule than the whole
      // tool covers the second.
      const beforeFirst = await placeSession(cdp, {
        forced:
          'provider: claude — the SDK rule engine is the subject (+ model, the 038 cheap-model policy)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        prompt: 'Run exactly `touch alpha-058.txt` with Bash. Nothing else.',
      })
      await waitFor(
        'the first Bash card',
        async () => ((await snapshot()).openCards.length > 0 ? true : null),
        TURN_BUDGET_MS,
      )

      // The card must OFFER the wide grant, outside the button row. It may also carry the narrow
      // grant, the CLI's own rule, offered wherever the CLI suggested one (`claudeDecisionsFor`). The
      // two must not be reachable by the same click, which is `wideInRow` below; which ones were
      // offered is said in the claim.
      const offer = await cdp.evaluate(`
        const card = [...document.querySelectorAll('[data-cy=permission-card]')]
          .find((c) => c.querySelector('[data-cy^=permission-allow]'))
        if (!card) return null
        const row = card.querySelector('.permission-actions')
        return {
          wide: Boolean(card.querySelector('[data-cy=permission-allow_all_for_session]')),
          narrow: Boolean(card.querySelector('[data-cy=permission-allow_for_session]')),
          wideInRow: Boolean(row && row.querySelector('[data-cy=permission-allow_all_for_session]')),
          warning: card.querySelector('[data-cy=permission-wide-warning]')?.textContent
            ?.replace(/\\s+/g, ' ').trim() ?? null,
          label: card.querySelector('[data-cy=permission-allow_all_for_session]')?.textContent
            ?.replace(/\\s+/g, ' ').trim() ?? null,
        }
      `)
      if (!offer?.wide) throw new Error('an opaque Bash card was offered no session grant at all')
      if (offer.wideInRow) {
        throw new Error(
          'the wholesale grant is inside the button row — one click from a narrow one',
        )
      }
      if (!offer.warning) throw new Error('the wholesale grant is offered with no scope stated')
      await cdp.screenshot('wide-grant-offered')

      await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow_all_for_session'))

      // …and it is DISCLOSED, immediately, without waiting for another message: the grant becomes true
      // inside the handle while a turn is running, and Info is where it survives the card scrolling away.
      await ensureTab(cdp, 'info')
      const pill = await waitFor(
        'the grant disclosed in Info',
        async () =>
          cdp.evaluate(`
            const el = document.querySelector('[data-cy=info-grants]')
            return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null
          `),
        30_000,
      )
      if (!pill.includes('Bash')) throw new Error(`Info does not name the grant: "${pill}"`)
      // Info unmounts the event log, and `waitForTurnEnd` counts its rows: put the drawer back where
      // every other step expects it.
      await ensureHistoryAvailable(cdp)

      const afterFirst = await waitForTurnEnd('the first turn to finish', beforeFirst)

      // Turn two: a DIFFERENT command. The assertion is a negative: the permission count must not move,
      // counted off the event log rather than open cards.
      await cdp.evaluate(
        SET_VALUE(
          'prompt-input',
          'Now run exactly `make build` with Bash, once, and stop whatever it prints. Nothing else.',
        ),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      const afterSecond = await waitForTurnEnd('the second turn to finish', afterFirst)
      if (afterSecond.permissions !== afterFirst.permissions) {
        throw new Error(
          `the granted tool asked again: ${afterFirst.permissions} → ${afterSecond.permissions} cards`,
        )
      }
      if (afterSecond.tools <= afterFirst.tools) {
        throw new Error(
          'the second command never ran — silence is not a grant, and this step must not pass on one',
        )
      }
      // The command that ran must be one the CLI ASKS about. A read-only substitute (`ls`,
      // `cat Makefile`) runs with no card whatever was granted, so "0 new cards" over any tool call
      // would measure nothing; the ledger says whether `make build` ran.
      const grantLedger = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
      if (
        existsSync(grantLedger) &&
        JSON.parse(
          queryDatabase(
            grantLedger,
            'SELECT count(*) AS n FROM events e JOIN provider_session p ON p.id = e.session_id ' +
              `WHERE p.cwd = '${cwd}' AND e.type = 'tool_call' ` +
              "AND json_extract(e.payload, '$.name') = 'Bash' " +
              "AND json_extract(e.payload, '$.summary') LIKE '%make build%'",
          ) || '[{"n":0}]',
        )[0].n === 0
      ) {
        throw new Error(
          'the second turn never ran `make build`, so its 0 cards are about a command the CLI ' +
            'does not ask about (R93)',
        )
      }
      await cdp.screenshot('wide-grant-in-force')

      return claims(
        unasserted(
          '1 · the launcher\'s model menu is the provider\'s, and "+ New profile…" says why it ' +
            'has none (310) — ⚑ 435 put `model-input`, `model-choices`, `model-say` and ' +
            '`model-remedy` BACK (HO-025 §5) and left this step un-rewritten; ' +
            '`profile-select` and `new-profile-name` were deleted with the ' +
            'settings block in 417 (HO-022 §2)',
        ),
        asserted(
          `2 · Bash offered "${offer.label}" outside the row` +
            `${offer.narrow ? ', beside the CLI’s own rule' : ', and no CLI rule'} · Info "${pill}" · ` +
            `a different command then ran with ${afterSecond.permissions - afterFirst.permissions} new cards`,
        ),
      )
    },
  )

  await step(
    '32 a Codex plan can be approved, and then it actually does the work (060)',
    async () => {
      // What only a live run can show. The mechanism was measured against the bundled binary out of
      // band: two threads, same prompt, same sandbox, `approvalPolicy: 'never'`. The turn that sent no
      // `collaborationMode` PRODUCED ANOTHER PLAN and wrote nothing; the turn that switched to
      // `{mode:'default'}` ran a command and wrote the file. The unit tests pin that our adapter sends
      // that payload. What neither shows is the whole chain: button → IPC → handle → turn/start → a
      // real model that stops proposing, which is what the launcher note promises a user.
      //
      // So the assertion is behavioural and a FILE ON DISK: after the go-ahead, the thing the plan
      // described has happened. A plan that merely stopped being re-proposed would pass a weaker test
      // and still leave the feature broken.
      const cwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-060-'))
      writeFileSync(join(cwd, 'note.txt'), 'line one\n')
      const marker = '// touched by the plan'

      // As a WORKER. As BroBot the go-ahead leaves plan mode and then, by BroBot's delegate rule,
      // hands the write to a project manager's child whose card no step answers, so the file stays
      // unchanged. A worker does the approved work itself, which is what this step is about.
      const worker = await aWorkerIdentity(cdp)
      await placeSession(cdp, {
        forced:
          'planMode on turn 1 (+ cwd — the step plants note.txt and reads it back as the assertion; + profileId — a worker does the approved work itself: 722)',
        provider: 'codex',
        profileId: worker,
        cwd,
        planMode: true,
        // Fully specified: plan mode's instructions push the model hard towards `request_user_input`, and a
        // step that spends its budget on clarifying questions measures the prompt rather than the product.
        prompt:
          `Append the line \`${marker}\` to note.txt in this directory. It is the only file here ` +
          'and the task is fully specified — do not ask me anything, just propose the plan.',
      })

      // 1 · while planning, the bar is on offer and the file is untouched.
      const proposed = await waitFor(
        'the Codex plan document',
        async () => {
          const now = await snapshot()
          if (now.openCards.length > 0) await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
          const withBody = (now.plan ?? []).filter((p) => p.body)
          return withBody.length > 0 && now.status === 'idle' ? now : null
        },
        180_000,
      )
      if (!proposed.goAhead) {
        throw new Error('a planning conversation offered no way to give the go-ahead')
      }
      // The disclosure comes BEFORE the press, and it names the message that will be sent: the button
      // does not whisper to the provider behind the conversation's back.
      if (!proposed.goAhead.note.includes('Go ahead with this plan.')) {
        throw new Error(`the bar did not say what it would send: "${proposed.goAhead.note}"`)
      }
      if (readFileSync(join(cwd, 'note.txt'), 'utf8').includes(marker)) {
        throw new Error('the planning turn already did the work — the plan was never a proposal')
      }

      // 2 · press it. One click, and the conversation starts doing what it proposed.
      await cdp.evaluate(CLICK('plan-go-ahead-button'))
      const done = await waitFor(
        'the work the plan described',
        async () => {
          const now = await snapshot()
          // A bare `waitFor` here cannot say why it timed out: if an earlier step left the drawer off
          // Events, `now.turns` reads 0 forever even though the file is already on disk.
          assertHistoryAvailable(now, 'the work the plan described')
          if (now.openCards.length > 0) await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
          return now.status === 'idle' && now.turns >= proposed.turns + 1 ? now : null
        },
        180_000,
      )
      const after = readFileSync(join(cwd, 'note.txt'), 'utf8')
      if (!after.includes(marker)) {
        // The bar is the witness: on offer again is a conversation still proposing; gone is one that
        // left planning and did not do the work in this conversation.
        throw new Error(
          done.goAhead
            ? 'the go-ahead was given and the file is unchanged — the conversation is still proposing, ' +
                'which is exactly 057’s gap'
            : 'the go-ahead was given, the conversation left planning, and the file is unchanged — not ' +
                '057’s gap: read the go-ahead turn for where the work went',
        )
      }
      // The bar is gone: the conversation is no longer waiting on anybody.
      if (done.goAhead) throw new Error('the go-ahead bar survived being pressed')
      // Require the control-generated message to remain visible under app authorship and absent from
      // userTexts. Deleting it or painting it as words the person typed would both violate the
      // control's contract.
      const signed = done.continuations.find((c) => c.text.includes('Go ahead with this plan.'))
      if (!signed) {
        throw new Error('the go-ahead never appeared in the conversation it was sent to')
      }
      if (signed.sender !== 'BroBot') {
        throw new Error(`the go-ahead is attributed to "${signed.sender}" rather than to BroBot`)
      }
      if (done.userTexts.some((t) => t.includes('Go ahead with this plan.'))) {
        throw new Error('the go-ahead is still drawn as the person’s own message — 278’s defect')
      }
      // …and the person's OWN prompt is still in that list, so the check above is about the
      // go-ahead rather than about a selector that stopped matching anything.
      if (done.userTexts.length === 0) {
        throw new Error('no user message at all — the negative above would pass over an empty list')
      }

      // 5 · the NEXT turn must not silently re-enter plan mode. The thread's mode is sticky
      //     server-side, so this catches a released session quietly going back to proposing.
      const second = await driveTurn('Now append a second line saying `done`.', 'allow')
      void second
      const final = await snapshot()
      if (final.goAhead) throw new Error('the conversation went back to planning on its own')
      if (!readFileSync(join(cwd, 'note.txt'), 'utf8').includes('done')) {
        throw new Error('the turn after the go-ahead proposed instead of acting')
      }

      return (
        `planned ${proposed.plan.filter((p) => p.body).length} document(s) with the file untouched · ` +
        'one click wrote it · bar gone · the turn after acted without re-planning'
      )
    },
  )
}
