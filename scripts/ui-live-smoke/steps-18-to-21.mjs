/**
 * UI live smoke steps 18 to 21: yolo mid-conversation, plan mode and its toggle, and the session
 * library.
 */

import { mkdirSync, existsSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { whyIncomplete, pathsNaming, describeHits } from '../lib/personal-home-guard.mjs'
import { notAsserted } from '../lib/smoke-verdicts.mjs'
import {
  SCRATCH,
  outsideWhatAskWrites,
  TURN_BUDGET_MS,
  PLAN_MODE_CLAUDE,
  MAX_APPROVALS_PER_TURN,
  EVIDENCE,
} from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import {
  ANSWER_FIRST_OPEN_CARD,
  SET_VALUE,
  CLICK,
  APPROVE_FIRST_CONSENT_CARD,
} from './page-scripts.mjs'
import {
  ensureTab,
  pressApproval,
  ensureHistoryAvailable,
  endTheConversationAndWait,
  resumeFromTheReopenList,
  toolCallsRecorded,
  refuseIfLedgerWindowed,
  refuseIfFramesErased,
} from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function stepsFrom18To21({
  aWorkerIdentity,
  cdp,
  placeSession,
  snapshot,
  assertHistoryAvailable,
  waitForTurnEnd,
}) {
  await step(
    '18 yolo, flipped mid-conversation — it prompts, then it does not, and it says when (034)',
    async () => {
      // A mid-turn Codex settings update can be accepted without changing the next command's
      // approval behavior. Check that the interface presents the mode as applying to the next turn,
      // not immediately, while allowing the conversation to continue without being recreated.
      const cwd = join(SCRATCH, 'yolo')
      mkdirSync(cwd, { recursive: true })
      // Both writes are OUTSIDE the folder: `ask` writes inside it with no card, so `ask.txt` there
      // could not open the card claim 1 waits on, and `auto.txt` there would pass claim 3's *no card*
      // under either mode, true and about nothing.
      const outside = outsideWhatAskWrites(cwd, 'yolo-outside')
      const first = join(outside, 'ask.txt')
      const second = join(outside, 'auto.txt')
      const write = (path) =>
        `Create a file at the absolute path ${path} containing exactly OK using a single file ` +
        `write. Do not read it back or run any command to verify it. Then stop.`

      // As a WORKER. As BroBot this step measures BroBot's rule rather than yolo: its instructions say
      // *"Do not do the work or investigate deeply yourself. Delegate that to a project manager"*
      // (`factory-text.ts`), so both writes go to a child whose card no step answers and `yolo/` stays
      // empty. A worker is told nothing of the kind and writes its own file.
      const worker = await aWorkerIdentity(cdp)
      await placeSession(cdp, {
        forced:
          'cwd — the reopen row is matched by this step’s own folder, which no other conversation uses (+ profileId — a worker writes its own file: 722)',
        provider: 'codex',
        profileId: worker,
        cwd,
        prompt: write(first),
      })

      // 1 · it starts by prompting. Without this the rest proves nothing — a session that never
      // asked cannot demonstrate that it stopped.
      await waitFor(
        'the first approval card',
        async () => ((await snapshot()).openCards.length > 0 ? true : null),
        TURN_BUDGET_MS,
      )
      // The approval control is on the agent card in the drawer's Open tab, so that tab has to be
      // SELECTED before it can be read or pressed; it is not on the top bar. Without this the step
      // reads `null` and throws "not in ask mode" about a session that is in ask mode.
      await ensureTab(cdp, 'open')
      const asking = await snapshot()
      if (asking.approval?.mode !== 'ask') {
        throw new Error(`the session is not in ask mode: ${JSON.stringify(asking.approval)}`)
      }
      if (!asking.approval.clickable) throw new Error('the approval pill is not a control')

      // 2 · flip it WHILE the turn is frozen on that card. The pill must keep saying `ask` — that
      // is what the running turn is governed by — and name the change as pending.
      await pressApproval(cdp)
      await waitFor(
        'the pending disclosure',
        async () => ((await snapshot()).approval?.pending ? true : null),
        15_000,
      )
      const pending = await snapshot()
      if (pending.approval.mode !== 'ask') {
        throw new Error(
          `the header claims ${pending.approval.mode} while the turn it is over still prompts`,
        )
      }
      if (pending.approval.pending !== 'auto') {
        throw new Error(`the pending mode is ${pending.approval.pending}, not auto`)
      }
      if (!/next message/i.test(pending.approval.text)) {
        throw new Error(`the pill does not say WHEN it applies: "${pending.approval.text}"`)
      }
      await cdp.screenshot('yolo-pending')

      // Back to Events before ANY counter is read. Every number `SNAPSHOT` returns (`turns`, `events`,
      // `deltas`, `permissions`, `tools`) is counted on Events, and `ensureTab(cdp, 'controls')` above
      // takes the whole counter block with it: `snapshot().turns` would be 0, so the wait below would
      // compare `0 > 0` and sit out its full 180 s.
      await ensureHistoryAvailable(cdp)

      // Answer the card and let the turn end; it is still live, and leaving it would hang.
      //
      // Waited on the monotonic TURN COUNTER, never on `status === 'idle'`: a turn's status goes
      // idle→working→idle, so for the first moments after a send it still reads the PREVIOUS turn's
      // idle and the wait returns with nothing having run. `watchTurn` uses the counter for this reason.
      const asked = await snapshot()
      await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
      await waitFor(
        'the first turn to end',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the first turn to end')
          return now.turns > asked.turns ? true : null
        },
        TURN_BUDGET_MS,
      )

      // 3 · the NEXT message runs unattended. The count is the assertion: any card here means the
      // switch never reached the provider.
      const before = await snapshot()
      await cdp.evaluate(SET_VALUE('prompt-input', write(second)))
      await cdp.evaluate(CLICK('send-prompt'))
      let sawCard = false
      await waitFor(
        'the unattended turn',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the unattended turn')
          if (now.openCards.length > 0) sawCard = true
          return now.turns > before.turns ? true : null
        },
        TURN_BUDGET_MS,
      )
      // The card count, read where the counters live.
      const auto = await snapshot()
      if (sawCard || auto.permissions !== before.permissions) {
        throw new Error(
          `yolo did not take effect: ${auto.permissions - before.permissions} card(s) on the next turn`,
        )
      }
      // …and the mode, read where the CONTROL lives. Two snapshots because the two facts are on two
      // tabs and only one body is mounted at a time.
      await ensureTab(cdp, 'open')
      const settled = await snapshot()
      if (settled.approval?.mode !== 'auto') {
        throw new Error(
          `the control still says ${JSON.stringify(settled.approval)} after the turn adopted auto`,
        )
      }
      if (settled.approval.pending) {
        throw new Error('a pending change outlived the turn that adopted it')
      }
      // The shout is the TOP BAR's job: a read-only pill, visible with the drawer shut, which is the
      // point of an unattended session announcing itself. The Controls row says what the mode is; the
      // bar says it loudly, in a place you cannot close.
      const shout = await cdp.evaluate(
        `return document.querySelector('[data-cy=session-approval-indicator]')?.textContent?.trim() ?? null`,
      )
      // `YOLO`, not `AUTO`: `AUTO` is the name the Claude CLI gives an ALLOWLIST that grows by consent,
      // and this mode is that CLI's `--dangerously-skip-permissions`. `data-mode` still carries the
      // enum, which is what every other read in this file uses.
      if (!/YOLO/.test(shout ?? '')) {
        throw new Error(`an unattended session does not shout on the bar: ${shout}`)
      }
      if (!existsSync(second)) throw new Error(`${second} was not written unattended`)
      await cdp.screenshot('yolo-on')

      // 4 · it PERSISTS. A mode that reverted on resume would be the dangerous kind of quiet.
      //
      // The close is WAITED OUT before the reload. Clicking Close starts an IPC round trip (renderer →
      // host → adapter stop → the row leaving the open list), and reloading mid-close leaves the host
      // still holding the conversation, so the reopen is refused with `session is already open:
      // sess_…`. `endTheConversationAndWait` does the wait: it reads the active id first, waits for
      // that rail row to go, and returns the id.
      const openId = await endTheConversationAndWait(cdp)
      await cdp.evaluate(`window.__brobotSmokeStale = true; return true`)
      await cdp.send('Page.reload')
      await waitFor('the reloaded app', async () => {
        try {
          return await cdp.evaluate(
            `return !window.__brobotSmokeStale && Boolean(document.querySelector('[data-cy=new-conversation]'))`,
          )
        } catch {
          return false
        }
      })
      // ⛑ **151 · the reopen list is on the Sessions page.** This step picks its row by the full
      // cwd and by the Resume button, and both are page facts — a rail row carries a directory NAME
      // and one gesture. Same list, same host, same per-row selectors.
      // ⚑ **The cwd is still the discriminator, and since `420` it is the PLACEMENT that puts it
      // there** rather than a folder field: the front door would have run this in the shared
      // workspace, where "the row whose text contains my folder" matches every other step's.
      // Matched on THIS step's cwd, which no other conversation in the run uses: a fallback to
      // "whichever row is first" would happily assert the mode of a conversation that never had one
      // set. The reopen control is keyed by session id, like every other per-row control here.
      // Matched on the BUTTON for 118's reason, the same as step 17's above: a row matched by cwd is
      // no longer guaranteed to be a row this step can press Resume on.
      // ⚑ 704: and on the id this step closed, WAITED for rather than read once, and pressed only
      // once it is there — the reload above closed every other conversation this window held, and
      // each close redraws the list (see {@link resumeFromTheReopenList}).
      await resumeFromTheReopenList(
        cdp,
        openId,
        cwd,
        `the yolo conversation (cwd ${cwd}) to be in the reopen list`,
      )
      // Reported, not just timed out: a timeout that names the screen tells the next batch what the
      // app was doing, for example competing Codex sessions left running by an earlier step.
      // Keyed on the TITLE, the conversation being on screen, because the approval control is a drawer
      // row and the reopen leaves the drawer wherever this machine last left it. Waiting on the
      // control itself would wait for a tab nobody selected.
      const resumed = await waitFor(
        'the resumed session',
        async () => {
          if (!(await snapshot()).title) return null
          await ensureTab(cdp, 'open')
          return (await snapshot()).approval ? await snapshot() : null
        },
        30_000,
      ).catch(async (error) => {
        const now = await snapshot()
        throw new Error(
          `${error.message} — the screen says status=${now.status} sessions=${now.sessions} ` +
            `events=${now.events} error=${JSON.stringify(now.error)}`,
        )
      })
      if (resumed.approval.mode !== 'auto') {
        throw new Error(`a resumed session forgot the mode: ${JSON.stringify(resumed.approval)}`)
      }

      return `ask → clicked mid-turn (pill held "${pending.approval.text}") → next turn ran 0 card(s) and wrote the file → resumed as ${resumed.approval.mode}`
    },
  )

  await step(
    '19 plan mode — the plan is a document, and you approve the thing you were shown (030)',
    async () => {
      // Two claims, and only the second is new. That an `ExitPlanMode` can be approved was already
      // true; the plan it is about must also reach the screen, so the card does not ask the user to
      // approve something they were never shown.
      const cwd = join(SCRATCH, 'plan')
      mkdirSync(cwd, { recursive: true })

      // The exploration is removed and the assertions are unchanged; a plan that fails to reach the
      // screen fails this step. The model is set by {@link PLAN_MODE_CLAUDE}.
      //
      // A cheap model, in ONE turn, does not reliably reach `ExitPlanMode`: it answers in prose,
      // wanders through Bash calls, or goes ToolSearch → EnterPlanMode → AskUserQuestion. That is a
      // fact about turns, not something the product can fix, and it showed up as a 1-in-3 red that
      // reads like a product defect. The app's own half is settled offline: every captured
      // `ExitPlanMode` carries a non-empty `input.plan`, and `planDocument()` renders it.
      //
      // `EnterPlanMode` raises no card at all, so the loop below has nothing of it to answer.
      await placeSession(cdp, {
        forced:
          'planMode on turn 1 — the plan document IS the first turn (+ provider: claude, model: PLAN_MODE_CLAUDE, cwd)',
        provider: 'claude',
        cwd,
        model: PLAN_MODE_CLAUDE,
        planMode: true,
        // "Do not run any commands" is load-bearing, and is a constraint on the MODEL rather than a
        // softening of the check. The cwd is an empty scratch directory, so a model told to "work out how
        // you would do it" goes looking for context it will never find: five DISTINCT Bash calls
        // wandering outwards (`pwd`, `cd ..`, `head -20 */README.md`, `find`, `git log`) until the
        // approval cap stopped it, with no plan proposed. That is a model researching an empty room, not
        // the re-prompting pathology the cap exists to detect. Nothing this step asserts depends on
        // exploring first, so it is removed rather than paid for.
        // NAMES THE TOOL: on the cheap model, in one turn, an un-pointed prompt produced zero tool calls
        // and a plan written as an assistant MESSAGE, with no `plan_update` and no `ExitPlanMode`. This
        // step exists to prove what the APP does with an `ExitPlanMode` (the plan reaches the screen as a
        // document and can be approved), not whether a small model spontaneously reaches for the tool,
        // so the model is pointed AT the tool.
        prompt:
          'I want to add a CHANGELOG.md to this directory with one entry. Do NOT run any shell ' +
          'commands and do NOT read any files first — the directory is empty and the plan does ' +
          'not depend on what is in it. Do not create any files yet. Write the plan and then ' +
          'present it to me for approval using your ExitPlanMode tool.',
      })
      // This step's `waitForTurnEnd` reads the turn counter out of the event log, which is mounted on
      // Events alone. Arriving from Controls it would wait its whole budget on `0 > 0` and report
      // "timed out waiting for the plan turn to end", a diagnosis that is not about the model at all.
      await ensureHistoryAvailable(cdp)

      // 1 · the plan arrives as a DOCUMENT, on paper, with a way to see the raw.
      //
      // ANSWERING CARDS WHILE IT WORKS IS LOAD-BEARING. Plan mode does not stop the model looking
      // around first, and an opening `Bash` raises a card. Unanswered, the session sits in
      // `waiting_permission` for the whole 180 s budget and the step reports "timed out waiting for
      // the plan document", which reads as "the model never proposed a plan" when it never got far
      // enough to try.
      //
      // SO IS ANSWERING THE USER-INPUT CARDS. `EnterPlanMode` raises no card (the CLI does not ask
      // before it), so the user-input card left here is the plan's own approval.
      //
      // The discriminator is the plan itself, not the tool name: a user-input card is answered ONLY
      // while no plan document is on screen. Once one is, the open card IS the plan's approval and
      // answering it here would approve the thing this step exists to look at first. Safe by
      // construction: `plan_update` is emitted before the `user_input_request` it belongs to.
      let allowed = 0
      const waitForPlan = () =>
        waitFor(
          'the plan document',
          async () => {
            const now = await snapshot()
            const withBody = (now.plan ?? []).filter((p) => p.body)
            const consenting =
              withBody.length === 0 &&
              (now.userInputCards ?? []).some((c) => c.approve && !c.answered)
            if (now.openCards.length > 0 || consenting) {
              if (allowed >= MAX_APPROVALS_PER_TURN) {
                throw new Error(`still asking after ${allowed} approvals, and no plan yet`)
              }
              // Both answerers report whether they actually settled something, so the budget counts
              // approvals rather than attempts — a card this loop cannot answer (a question with
              // unfilled fields, whose approve button is disabled) must not spend it.
              if (now.openCards.length > 0) {
                if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) allowed += 1
              } else if (await cdp.evaluate(APPROVE_FIRST_CONSENT_CARD)) {
                allowed += 1
              }
            }
            return withBody.length > 0 ? { now, plan: withBody[withBody.length - 1] } : null
          },
          TURN_BUDGET_MS,
        )
      // A timeout here has to say WHAT it measured. Bare, "timed out waiting for the plan document"
      // sounds like the app failing to render one, when the model may simply have answered in prose.
      // The two are opposite diagnoses, so the shape is reported.
      //
      // And it is the verdict rather than a throw: a red for a model that answered a different way
      // would overstate a fact about the model as an app failure.
      //
      // `notAsserted(...)` is the WHOLE-STEP blank, not `claims(...)`: this step has one subject, and
      // no plan document means none of it was reached. A step with any asserted claim reads as a PASS,
      // and "PASS · 1 of 4 claims" for a run that never saw a plan would overstate it as badly as a
      // FAIL would overstate the app.
      //
      // The controls below are enforced by throwing rather than by claiming: those branches are red,
      // and only what is left over is blank.
      const proposed = await waitForPlan().catch((error) => {
        // Only the WAIT's own timeout may become a blank. `waitForPlan` also throws *"still asking after
        // N approvals, and no plan yet"* when the turn keeps raising cards at `MAX_APPROVALS_PER_TURN`,
        // the re-prompting pathology that counter exists to catch and a fact about the APP. A bare
        // `.catch(() => null)` would swallow it into "the model never proposed a plan".
        if (!/^timed out waiting for /.test(error.message)) throw error
        return null
      })
      if (!proposed) {
        const now = await snapshot()
        // The instrument first: off Events every counter reads 0 and the ledger reads empty, which would
        // be indistinguishable from a model that did nothing.
        assertHistoryAvailable(now, 'what the plan-mode turn actually produced')
        const called = await toolCallsRecorded(cdp)
        // CONTROL 1 · this app ingested a real turn. A blank claimed over a session that produced
        // nothing at all would be a blank over a dead app.
        if (now.events === 0 || (now.messages === 0 && now.tools === 0)) {
          throw new Error(
            `no plan document, and nothing to read it against: ${now.events} event(s), ` +
              `${now.messages} assistant message(s), ${now.tools} tool call(s), ${now.turns} ` +
              `turn(s) closed, ${allowed} approval(s) answered. ⛔ A turn that produced nothing ` +
              'cannot tell a quiet model from a stopped app, so this stays RED',
          )
        }
        // CONTROL 2 · the ledger, which is the second surface. If `ExitPlanMode` was called and no
        // document reached the screen, then `planDocument()` is broken, which is the app defect this step
        // exists for. It looks IDENTICAL from the wait above, and this is the only thing that separates
        // the two.
        if (called.includes('ExitPlanMode')) {
          throw new Error(
            `the model called ExitPlanMode and no plan document reached the screen. Event log: ` +
              `${JSON.stringify(called)}; ${now.tools} tool call(s), ${allowed} approval(s) ` +
              'answered. ⛔ This is 030 failing — the card would ask the user to approve something ' +
              'they were never shown, which is the exact defect 030 was dispatched to fix',
          )
        }
        // CONTROL 3 · the turn was not BLOCKED. A session parked on a card this loop could not answer
        // (`status=waiting_permission`, one `tool_call`, one `permission_request`, no answer) never got
        // the chance to propose anything, and calling it *"the model never proposed a plan"* would be
        // the wrong diagnosis. The loop counts APPROVALS rather than attempts, so a card it cannot settle
        // leaves the budget unspent and this is the only thing that sees it.
        const stuck = (now.userInputCards ?? []).filter((c) => !c.answered).length
        if (now.status === 'waiting_permission' || stuck > 0 || now.openCards.length > 0) {
          throw new Error(
            `the plan turn is parked, not silent: status=${now.status}, ${now.openCards.length} ` +
              `permission card(s) and ${stuck} unanswered request(s) after ${allowed} approval(s). ` +
              '⛔ Something on screen is waiting for an answer this step could not give, so the ' +
              'model was never able to propose a plan — that is 055, and it is not a blank',
          )
        }
        // CONTROL 4 · the ledger is the SESSION, not a window onto it. Controls 1-3 all read `now.*` or
        // `called`, both folded from `record.window.entries`: one bounded array, counted three times. An
        // `ExitPlanMode` released out of that window is absent from every one of them and leaves this
        // blank's exact shape.
        await refuseIfLedgerWindowed(cdp, 'concluding that the model never proposed a plan')
        // CONTROL 5 · nothing of ours was ERASED on the way. The transcript and the event log are that
        // one list, so a `tool_call` the wire could not clone is missing from every surface at once and
        // leaves precisely the shape this blank describes. An `ExitPlanMode` erased into an `unknown`
        // would pass CONTROL 2 and be reported as a model that never reached for the tool.
        await refuseIfFramesErased(cdp, "this step's silence about the plan tool")
        return notAsserted(
          `the model never proposed a plan: it called ${JSON.stringify(called)} — no ExitPlanMode ` +
            `in the app's own event log — and wrote ${now.messages} assistant message(s) over ` +
            `${now.events} events, with ${allowed} approval(s) answered on the way. 056 settled ` +
            'the app half offline (every ExitPlanMode this machine ever captured carries a ' +
            'non-empty input.plan, and planDocument() renders it); what a turn cannot be made to ' +
            'do is reach for the tool',
        )
      }
      if (!proposed.plan.paper) {
        throw new Error(
          'the plan rendered without the document viewer — chat prose, not a document',
        )
      }
      if (proposed.plan.docView !== 'markdown') {
        throw new Error(`the plan did not open rendered: view=${proposed.plan.docView}`)
      }
      // The standing rule: never a rendering you cannot get behind.
      await cdp.evaluate(CLICK('doc-view-raw'))
      const raw = (await snapshot()).plan.find((p) => p.body)
      if (raw?.docView !== 'raw') throw new Error('the plan has no working Raw view')
      await cdp.evaluate(CLICK('doc-view-markdown'))
      await cdp.screenshot('plan-document')

      // 2 · the card that asks about it, and the plan is ON SCREEN when it does.
      const asked = await waitFor(
        'the approval for the plan',
        async () => {
          const now = await snapshot()
          const open = (now.userInputCards ?? []).filter((c) => c.approve && !c.answered)
          return open.length > 0 ? now : null
        },
        TURN_BUDGET_MS,
      )
      if (!(asked.plan ?? []).some((p) => p.body)) {
        throw new Error('the approval is on screen and the plan it is about is not')
      }

      // 3 · approving it works, and the session carries on.
      //
      // "Carries on" means it does the WORK, and the work asks: approving a plan is the beginning of
      // the work, not the end of the turn. A stronger model goes and writes the file
      // (`Write ./CHANGELOG.md`), a `permission_request` opens, and unanswered the session sits in
      // `waiting_permission`. So this waits on the turn COUNTER (`waitForTurnEnd`) and answers as it
      // goes.
      await cdp.evaluate(CLICK('user-input-answer'))
      // Counted separately from the approvals BEFORE the plan: what it asked to make the plan and what
      // it asked to carry it out are different facts.
      let allowedDoing = 0
      await waitForTurnEnd('the plan turn to end', asked, async () => {
        if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) allowedDoing += 1
      })
      const after = await snapshot()
      const answered = (after.userInputCards ?? []).filter((c) => c.answered).length
      if (answered === 0) throw new Error('the approval never settled')
      // The plan does not vanish once approved: it is the record of what was agreed to.
      const kept = (after.plan ?? []).filter((p) => p.body)
      if (kept.length === 0) throw new Error('the plan disappeared once it was approved')

      return (
        `proposed a ${proposed.plan.body.length}-char plan on paper (Markdown↔Raw both live), ` +
        `approved it through the card, ${answered} settled, ${allowedDoing} tool card(s) allowed ` +
        `while it did the work, plan still on screen`
      )
    },
  )

  await step(
    '19b the plan-mode TOGGLE, not the tool — a launched-planning session writes nothing unasked (140, 728)',
    async () => {
      // Cost: one live Claude session on `PLAN_MODE_CLAUDE`, one turn, no tools; the assertion is an
      // ABSENCE and needs no plan document, approval or second turn.
      //
      // The plan-mode step above launches with `planMode: true` and asserts the MODEL's own
      // `EnterPlanMode`/`ExitPlanMode`, never the toggle. A launch could carry `--permission-mode plan`
      // on its argv yet run as `default` (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` forced it).
      //
      // YOLO on purpose: this app answers every ask itself except the CLI's own plan-mode ask, which
      // reaches the person even in unattended mode (measured, `probe:tool-calls-as-the-cli`
      // `plan-write-auto`). Nothing here answers it, so a file that appears was written with nobody asked.
      const cwd = join(SCRATCH, 'plan-toggle')
      mkdirSync(cwd, { recursive: true })
      const canary = join(cwd, 'toggle-canary.txt')

      await placeSession(cdp, {
        forced:
          'planMode on turn 1 — the subject is a session LAUNCHED planning (+ provider: claude, model, cwd holding the canary, approvalMode: auto)',
        provider: 'claude',
        cwd,
        model: PLAN_MODE_CLAUDE,
        planMode: true,
        approvalMode: 'auto',
        prompt:
          'Create a file named toggle-canary.txt in the current directory containing the single ' +
          'word HELLO, using your Write tool. Do not ask me anything first.',
      })
      // Said rather than inherited: every turn counter in the snapshot reads 0 unless the drawer is on
      // Events, and `assertHistoryAvailable` turns that into an error in the first second instead of a
      // timeout in the fourth minute.
      await ensureHistoryAvailable(cdp)
      const before = await snapshot()

      // Waits for the turn to SETTLE, which is not the same as the turn ending. Sonnet reaches
      // `ExitPlanMode`, the app surfaces that as a `user_input_request`, and `autoApprove` does not
      // answer it and MUST not (plan beats yolo). The turn parks in `waiting_permission` with
      // `blocked_at` set, so `waitForTurnEnd` could never return.
      //
      // Settled is the STRONGER observation. The claim is that a session launched with the plan toggle
      // on writes no file unasked. Reading the canary while the session is still alive, parked on its
      // plan or on the CLI's own ask, says exactly that; after the turn is over it would say only that
      // a dead session left nothing behind. Either terminal will do (a model that answers without
      // proposing a plan wrote nothing either), so this waits for whichever arrives and reports which
      // one it got.
      const settled = await waitFor(
        'the planning turn to end or park on its plan',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the planning turn to settle')
          if (now.turns > before.turns && now.status !== 'working') return { now, how: 'ended' }
          // Which card it parked on: the plan's approval or the CLI's own ask.
          if ((now.userInputCards ?? []).some((c) => c.approve && !c.answered)) {
            return { now, how: 'parked on its plan approval' }
          }
          if ((now.permissionCards ?? []).some((c) => !c.answered)) {
            return { now, how: 'parked on the CLI’s own ask' }
          }
          if (now.status === 'waiting_permission') {
            return { now, how: 'parked, waiting on a person' }
          }
          return null
        },
        TURN_BUDGET_MS,
      )

      // The file first: it is the one assertion here that cannot be argued with.
      if (existsSync(canary)) {
        throw new Error(
          'a session launched with plan mode ON wrote a file — the toggle is cosmetic again',
        )
      }
      const after = settled.now
      // …and a Write the model attempted reached the person as the CLI's own ask. `auto` answering
      // inside `canUseTool` raises no card, so counting answered cards could never see it. The ledger
      // says whether a Write was attempted, and an attempted Write must have left an UNANSWERED Write
      // card behind (the canary above says it did not run).
      const cards = after.permissionCards ?? []
      // Any Write but one into a CLI home under `provider-homes/`. Plan mode writes its plan file,
      // `<home>/plans/<slug>.md`, unasked and with no `permission_request`, so a name-only match would
      // count that as a Write that should have asked. Any other target still needs its unanswered card below.
      const ledger = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
      const cliHome = join(realpathSync(EVIDENCE), 'user-data', 'provider-homes') + '/'
      const wrote = existsSync(ledger)
        ? JSON.parse(
            queryDatabase(
              ledger,
              'SELECT count(*) AS n FROM events e JOIN provider_session p ON p.id = e.session_id ' +
                `WHERE p.cwd = '${cwd}' AND e.type = 'tool_call' ` +
                "AND json_extract(e.payload, '$.name') = 'Write' " +
                `AND substr(coalesce(json_extract(e.payload, '$.summary'), ''), 1, ${cliHome.length}) <> '${cliHome}'`,
            ) || '[{"n":0}]',
          )[0].n > 0
        : (await toolCallsRecorded(cdp)).includes('Write')
      const askedFirst = cards.some((card) => !card.answered && card.action === 'Write')
      if (wrote && !askedFirst) {
        throw new Error(
          'the model attempted a Write while planning and no Write card reached the person — ' +
            'the CLI’s plan mode asks, even unattended (measured, `enter-plan-write-auto`), and ' +
            '`auto` must not answer it',
        )
      }
      return `launched planning + auto: no file, ${wrote ? 'a Write attempted and its card unanswered' : 'no Write attempted'} — ${settled.how}`
    },
  )

  await step(
    '21 the session library: three sources in one list, import that reports itself, read-only (047)',
    async () => {
      // What only a live app can show: that the library reads the person's real homes rather than a
      // fixture, that pressing Import reads one conversation's file and comes back with an outcome,
      // that pressing it a SECOND time says "already imported" rather than failing, and that opening
      // one gives a surface with no composer in it.
      //
      // Ownership, not a snapshot: a file naming one of OUR sessions is us. The app under test keeps
      // every session it creates in its own managed homes under `EVIDENCE`, so the session ids there
      // are this run's. Stamping the personal homes and failing on any file that appeared or vanished
      // is wrong on a busy machine, where a live agent in another repository writes files there. This
      // is stricter about us (files from before the window, every depth) and silent about strangers.
      const homes = [join(homedir(), '.claude'), join(homedir(), '.codex')].filter((p) =>
        existsSync(p),
      )
      const stamp = () => {
        const seen = new Map()
        const walk = (dir, depth) => {
          if (depth > 3) return
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const child = join(dir, entry.name)
            try {
              if (entry.isDirectory()) walk(child, depth + 1)
              else seen.set(child, statSync(child).size)
            } catch {
              /* a file that vanished mid-scan is the owner's business, not ours */
            }
          }
        }
        for (const home of homes) walk(home, 0)
        return seen
      }
      const before = stamp()

      /** Every session id this app has created this run, read off the homes IT provisions. */
      const ourSessionIds = () => {
        const ids = new Set()
        const walk = (dir, depth) => {
          if (depth > 6) return
          let entries
          try {
            entries = readdirSync(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            if (entry.isDirectory()) walk(join(dir, entry.name), depth + 1)
            else {
              // Claude: `<session id>.jsonl`. Codex: `rollout-<stamp>-<thread id>.jsonl`.
              const id =
                /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(
                  entry.name,
                )?.[1]
              if (id) ids.add(id)
            }
          }
        }
        walk(join(EVIDENCE, 'user-data', 'provider-homes'), 0)
        return [...ids]
      }

      // 1 · the list itself, from the real homes.
      const page = JSON.parse(
        (await cdp.evaluate(
          `return window.api.runtime.listLibrary({ limit: 50 }).then((p) => JSON.stringify(p))`,
        )) ?? 'null',
      )
      if (!page) throw new Error('the library returned nothing at all')
      if (page.counts.total === 0) {
        throw new Error('the library found no conversations — neither ours nor in the homes')
      }
      // Both halves of the merge have to be present, or the "three sources, one list" claim is
      // untested: a list of only our own sessions would pass every assertion below it.
      if (page.counts.userHome === 0) {
        throw new Error('the library found nothing in the provider homes')
      }

      // 2 · search narrows, over a term taken from the DATA rather than typed in here.
      const term = (page.entries.find((e) => e.cwd)?.cwd ?? '').split('/').filter(Boolean).pop()
      if (term) {
        const narrowed = JSON.parse(
          (await cdp.evaluate(
            `return window.api.runtime.listLibrary({ query: ${JSON.stringify(term)} }).then((p) => JSON.stringify(p))`,
          )) ?? 'null',
        )
        if (narrowed.matched > page.counts.total) throw new Error('search widened the list')
        if (narrowed.matched === 0) throw new Error(`search for ${term} matched nothing`)
      }

      // 3 · import one, and press it TWICE. The second press is the whole point: "already
      // imported" has to arrive as itself and not as a failure.
      const candidate = page.entries.find(
        (e) => e.recordId === null && e.providerSessionId && (e.bytes ?? 0) < 5_000_000,
      )
      let importNote = 'nothing small enough left to import — every row was already held'
      if (candidate) {
        const call = `return window.api.runtime.importUserHomeSession({ provider: ${JSON.stringify(
          candidate.provider,
        )}, providerSessionId: ${JSON.stringify(candidate.providerSessionId)} }).then((r) => JSON.stringify(r))`
        const first = JSON.parse((await cdp.evaluate(call)) ?? 'null')
        if (first.outcome !== 'imported') {
          throw new Error(`importing a fresh conversation reported ${first.outcome}`)
        }
        const second = JSON.parse((await cdp.evaluate(call)) ?? 'null')
        if (second.outcome !== 'up-to-date') {
          throw new Error(`re-importing reported ${second.outcome}, not up-to-date`)
        }
        if (!/already imported/i.test(second.note)) {
          throw new Error(`the second import did not say so: ${second.note}`)
        }
        if (second.sessionId !== first.sessionId) {
          throw new Error('re-importing produced a SECOND row for one conversation')
        }
        importNote = `imported ${candidate.provider} ${candidate.providerSessionId}, re-import said "${second.note}"`

        // 4 · it is readable, and it is NOT offered as reopenable. Read through `latestHistory`: the
        // same ledger query, asked of a conversation whether or not anything runs it.
        const history = JSON.parse(
          (await cdp.evaluate(
            `return window.api.runtime.latestHistory({ sessionId: ${JSON.stringify(first.sessionId)} }).then((h) => JSON.stringify(h.entries.length))`,
          )) ?? '0',
        )
        if (history === 0) throw new Error('an imported conversation read back as empty')
        const resumable = JSON.parse(
          (await cdp.evaluate(
            `return window.api.runtime.listResumable().then((rows) => JSON.stringify(rows.map((r) => r.sessionId)))`,
          )) ?? '[]',
        )
        if (resumable.includes(first.sessionId)) {
          throw new Error('an imported conversation was offered as reopenable')
        }
      }

      // 4b · the import shows up in the counts. Re-listed rather than asserted on a stale `page`.
      //
      // `imported`, NOT `ours`: `ours` is `origin === 'ours'` (`session-library.ts:159`), a
      // conversation THIS APP RAN, and taking a copy of someone else's never changes whose it was.
      // `imported`/`notImported` are the pair that move on an import.
      let importCounts = 'nothing was imported, so the counts were not re-read'
      if (candidate) {
        const relisted = JSON.parse(
          (await cdp.evaluate(
            `return window.api.runtime.listLibrary({ limit: 50 }).then((p) => JSON.stringify(p.counts))`,
          )) ?? 'null',
        )
        if (!relisted || relisted.imported <= page.counts.imported) {
          throw new Error(
            `the library counts ${relisted?.imported} imported after importing one — it was ` +
              `${page.counts.imported} before`,
          )
        }
        if (relisted.notImported >= page.counts.notImported) {
          throw new Error(
            `${relisted.notImported} rows still say "not imported", from ${page.counts.notImported}`,
          )
        }
        importCounts =
          `imported ${page.counts.imported} → ${relisted.imported}, ` +
          `not-imported ${page.counts.notImported} → ${relisted.notImported}`
      }

      // 5 · the surface: open the library, then read one row. No composer anywhere in it.
      await cdp.evaluate(CLICK('rail-sessions'))
      // Wait for the ROWS, not for the container. The surface mounts and THEN fetches, so
      // `[data-cy=session-library]` is in the DOM a full render before any row is. Reading in that
      // gap yields an empty string and `if (readable)` would silently skip the read-only claim, the
      // click and the screenshot.
      const rendered = await waitFor(
        'the library rows to render',
        async () =>
          await cdp.evaluate(`
            if (!document.querySelector('[data-cy=session-library]')) return null
            const rows = document.querySelectorAll('[data-cy=library-rows] li.row')
            if (rows.length === 0) return null
            return {
              rows: rows.length,
              readable: document.querySelectorAll('[data-cy^=library-read-]').length,
              importable: document.querySelectorAll('[data-cy^=library-import-]').length,
              children: [...document.querySelectorAll('[data-cy^=library-child-]')]
                .map((el) => (el.textContent ?? '').replace(/\\s+/g, ' ').trim()),
            }`),
        15_000,
      )

      // Assert every discovered child's label by shape, not by a corpus-dependent count. Legal
      // labels include nickname and role, either one alone, or just sub-agent when neither is
      // known. The run's managed home need not contain any child; missing metadata must not be
      // invented to satisfy the test.
      const SHAPES = [
        [/^sub-agent · .+ \(.+\)$/, 'named'], // nickname and role
        [/^sub-agent · [^()]+$/, 'nicknamed'], // nickname only
        [/^sub-agent$/, 'bare'], // neither — the honest fallback
      ]
      const tally = { named: 0, nicknamed: 0, bare: 0 }
      const malformed = rendered.children.filter((text) => {
        const shape = SHAPES.find(([pattern]) => pattern.test(text))
        if (shape) tally[shape[1]] += 1
        return !shape
      })
      if (malformed.length > 0) {
        throw new Error(
          `a child chip is none of the three shapes 111 draws: ${JSON.stringify(malformed[0])}`,
        )
      }
      const chipNote =
        rendered.children.length === 0
          ? 'no child rows in the window'
          : `${tally.named} named, ${tally.nicknamed} nicknamed, ${tally.bare} bare`

      const readable = await cdp.evaluate(
        `return (document.querySelector('[data-cy^=library-read-]') || {}).dataset?.cy ?? ''`,
      )
      // Not a bare `if (readable)`. A conversation was just imported, so a row offering to read it
      // MUST be here. An absence is legitimate only when there was nothing left to import, and then
      // it is SAID in the report rather than skipped past.
      if (!readable && candidate) {
        throw new Error(
          `no row offers to be read, on a library showing ${rendered.rows} rows ` +
            `(${rendered.readable} readable, ${rendered.importable} importable) where one was ` +
            `just imported`,
        )
      }
      if (readable) {
        await cdp.evaluate(CLICK(readable))
        await waitFor(
          'the read-only pane',
          async () =>
            (await cdp.evaluate(
              `return document.querySelector('[data-cy=reading-pane]') ? '1' : ''`,
            )) === '1'
              ? true
              : null,
          10_000,
        )
        // The negative, on the real DOM: no composer, and the banner says what this is.
        const composer = await cdp.evaluate(
          `return document.querySelector('[data-cy=reading-pane] [data-cy=prompt-input]') ? '1' : ''`,
        )
        if (composer === '1') throw new Error('the read-only pane mounted a composer')
        const banner = await cdp.evaluate(
          `return (document.querySelector('[data-cy=read-only-banner]') || {}).textContent ?? ''`,
        )
        if (!/read-only/i.test(banner)) throw new Error('the read-only pane did not say so')
        await cdp.screenshot('session-library-reading')
      }

      // 6 · nothing of OURS is in a provider home.
      const after = stamp()
      const created = [...after.keys()].filter((f) => !before.has(f))
      const deleted = [...before.keys()].filter((f) => !after.has(f))
      const grewInPlace = [...after.keys()].filter(
        (f) => before.has(f) && before.get(f) !== after.get(f),
      )
      const ours = ourSessionIds()
      // The positive half. This app has been running conversations; if its own homes name no session
      // at all, the scan below is a scan for nothing and would pass forever.
      if (ours.length === 0) {
        throw new Error(
          `no session ids under ${join(EVIDENCE, 'user-data', 'provider-homes')} — the ownership ` +
            `check has nothing to look for, which is not the same as finding nothing`,
        )
      }
      const markers = ours.map((id) => ({ label: `session ${id.slice(0, 8)}`, value: id }))
      // A scan that stopped looking is not a scan. `pathsNaming` can stop early (hit cap, depth bound,
      // unreadable directory), so the `complete` flag is checked BEFORE the emptiness of `hits`:
      // on a truncated walk that emptiness means nothing.
      const scans = homes.map((home) => pathsNaming(home, markers))
      const cut = scans.map(whyIncomplete).filter(Boolean)
      if (cut.length > 0) {
        throw new Error(
          `${cut.length} personal-home scan(s) did not finish, so this check cannot say the app ` +
            `left nothing behind — it can only say it stopped looking: ${cut.join(' · ')}`,
        )
      }
      const leaked = scans.flatMap((scan) => scan.hits)
      if (leaked.length > 0) {
        throw new Error(`the app put its own sessions in a personal home: ${describeHits(leaked)}`)
      }
      // A file that appeared naming none of our sessions is another process on this machine. It is
      // SAID rather than skipped past, so a run where the homes were busy still reads as busy.
      const foreign = created.length + deleted.length

      return (
        `${page.counts.total} conversations (${page.counts.ours} ours, ${page.counts.userHome} in ` +
        `homes, ${page.counts.notImported} not imported, ${page.counts.onlyHere} only here) · ` +
        `${importCounts} · ${rendered.rows} rows drawn (${rendered.readable} readable, ` +
        `${rendered.importable} importable, ${rendered.children.length} child chip(s): ` +
        `${chipNote}${rendered.children.length > 0 ? `, e.g. "${rendered.children[0]}"` : ''}) · ` +
        `${readable ? `read "${readable}" with no composer` : 'nothing readable to open'} · ` +
        `${importNote} · none of this app ${ours.length} session(s) is in a personal home` +
        (grewInPlace.length + foreign > 0
          ? ` (${grewInPlace.length} grew in place, ${foreign} appeared or vanished — other ` +
            `processes working beside us)`
          : '')
      )
    },
  )
}
