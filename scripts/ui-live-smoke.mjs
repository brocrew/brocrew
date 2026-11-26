#!/usr/bin/env node
/**
 * Drive the real app and provider sessions through Chrome DevTools Protocol, recording
 * observed results across renderer, preload, IPC, host, adapter and provider boundaries.
 *
 *   pnpm run smoke:ui
 *
 * Launch an isolated app on a free port and dedicated `--user-data-dir`, then reap it.
 * `BROBOT_CDP_PORT` can attach to an existing ownership-checked app. Refuse reserved shared
 * ports 9222 and 9444 to avoid driving an unrelated checkout or the person's live instance.
 * Outside `ci`: requires an app, provider login and network. Screenshots and logs go under
 * `/tmp/brobot2-ui-smoke`.
 *
 * A declared step is not verified coverage. Report PASS, failure, skipped and unasserted
 * outcomes separately; execution evidence describes the source version actually exercised.
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  statSync,
  readdirSync,
} from 'node:fs'
import {
  PERMISSION_MATRIX_SECURITY_BLOCK,
  matrixPageIsVisible,
} from './lib/permission-matrix-security.mjs'
import { join, relative, resolve, isAbsolute, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describePrice, priceRun } from './lib/smoke-price.mjs'
import { budgetClock } from './lib/step-budget.mjs'
import { KEPT_MARK } from './lib/smoke-run.mjs'
import { whatIsNotPlaceable, whatThePlacedDoorCannotCarry } from './lib/front-door.mjs'
import { profileHome, nativeDelegationTools, constantFrom } from './lib/app-source.mjs'
import { claims, asserted, unasserted, notPerformed, summarize } from './lib/smoke-verdicts.mjs'
import { SESSION_ID_SHAPE } from './lib/turn-query.mjs'
import { assertPortNotShared, assertPortOwnedByTree } from './lib/smoke-target.mjs'
import {
  ATTACH_MODE,
  ONLY,
  PERMISSION_MATRIX_RUN_BUDGET_MS,
  RUN_ID,
  EVIDENCE,
  SCRATCH,
  PORT,
  PERMISSION_MATRIX_ELECTRON_ARGS,
  BROBOT_PROFILE_ID,
  REPO_ROOT,
  TURN_BUDGET_MS,
  MAX_APPROVALS_PER_TURN,
  PERMISSION_MATRIX_STEP,
  PERMISSION_MATRIX_STEP_BUDGET_MS,
  PERMISSION_MATRIX_UNITS,
  outsideWhatAskWrites,
  THE_CHEAP_ONE_LISTED,
  TIER,
} from './ui-live-smoke/settings.mjs'
import {
  mainCdp,
  LiveRunDeadline,
  reportPermissionMatrixDeadline,
  record,
  Cdp,
  Sentinel,
  currentStep,
  skip,
  step,
  withinLiveDeadline,
  fatalPageStall,
  sentinel,
  known,
  ran,
  skipped,
  results,
  PRICE_HOMES,
  finishSelectedRun,
  keepMainCdp,
  keepSentinel,
} from './ui-live-smoke/step-runner.mjs'
import { waitFor, sleep } from './ui-live-smoke/waits.mjs'
import { launchApp, OFF_SCREEN, LAUNCHED_DIRS, sweepAppLogs } from './ui-live-smoke/app-launch.mjs'
import {
  SNAPSHOT,
  SET_VALUE,
  CLICK,
  ANSWER_FIRST_OPEN_CARD,
} from './ui-live-smoke/page-scripts.mjs'
import {
  placedThroughTheInterimDoor,
  blockedFromTheRealDoor,
  PLACED_DOOR_SENDS,
  openLauncher,
  refuseWhatTheFrontDoorCannotAsk,
  startedThroughTheFrontDoor,
  carrySecurityBlock,
  aPersonChoosesTheModel,
  clickWhenReady,
} from './ui-live-smoke/window-gestures.mjs'
import { queryDatabase } from './ui-live-smoke/provider-records.mjs'
import { stepsFrom1To6 } from './ui-live-smoke/steps-1-to-6.mjs'
import { stepsFrom7To7d2 } from './ui-live-smoke/steps-7-to-7d2.mjs'
import { stepsFrom7eTo11b } from './ui-live-smoke/steps-7e-to-11b.mjs'
import { stepsFrom11dTo11g } from './ui-live-smoke/steps-11d-to-11g.mjs'
import { stepsFrom11hTo12 } from './ui-live-smoke/steps-11h-to-12.mjs'
import { stepsFrom13To17 } from './ui-live-smoke/steps-13-to-17.mjs'
import { stepsFrom18To21 } from './ui-live-smoke/steps-18-to-21.mjs'
import { stepsFrom22To28 } from './ui-live-smoke/steps-22-to-28.mjs'
import { stepsFrom30To32 } from './ui-live-smoke/steps-30-to-32.mjs'
import { stepsFrom34To37 } from './ui-live-smoke/steps-34-to-37.mjs'
import { stepsFrom40To43 } from './ui-live-smoke/steps-40-to-43.mjs'
import { stepsFrom45To48 } from './ui-live-smoke/steps-45-to-48.mjs'
import { stepsFrom49To56 } from './ui-live-smoke/steps-49-to-56.mjs'
import { step57 } from './ui-live-smoke/step-57.mjs'
import { stepsFrom58To61 } from './ui-live-smoke/steps-58-to-61.mjs'
import { stepsFrom62To66 } from './ui-live-smoke/steps-62-to-66.mjs'
import { stepsFrom67To70 } from './ui-live-smoke/steps-67-to-70.mjs'
import { stepsFrom71To74 } from './ui-live-smoke/steps-71-to-74.mjs'
import { stepsFrom75To77 } from './ui-live-smoke/steps-75-to-77.mjs'
import { stepsFrom78To83 } from './ui-live-smoke/steps-78-to-83.mjs'
import { stepsFrom84To85 } from './ui-live-smoke/steps-84-to-85.mjs'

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

/**
 * Hold the display awake for the length of the run. A hidden document (display asleep, screen
 * locked, window covered or minimised) runs no animation frames and fetches no `loading="lazy"`
 * image, which hung steps as lost CDP replies. `displaysleep` is 10 minutes and a full run is
 * twenty, so the run outlives the display.
 *
 * `-w $$` and nothing else: `caffeinate` exits with this process, so a smoke that dies gives the
 * screen back. Best-effort: a failure costs the run its immunity, not its result.
 */
function keepDisplayAwake() {
  try {
    const child = spawn('caffeinate', ['-dimsu', '-w', String(process.pid)], {
      stdio: 'ignore',
      detached: true,
    })
    child.unref()
    return true
  } catch {
    return false
  }
}

async function main() {
  const awake = keepDisplayAwake()
  const permissionMatrixRun =
    !ATTACH_MODE && ONLY?.length === 1 && ONLY[0] === '82'
      ? {
          deadlineAt: Date.now() + PERMISSION_MATRIX_RUN_BUDGET_MS,
          deadlineMs: PERMISSION_MATRIX_RUN_BUDGET_MS,
        }
      : null
  // No `rmSync` on either root: `beginSmokeRun` hands back directories that are this run's alone,
  // and wiping shared ones made two concurrent runs destroy each other.
  console.log(`run ${RUN_ID} · evidence ${EVIDENCE} · scratch ${SCRATCH}`)
  // How to keep this run from the next runs' prune; said where a reader tracing a red finds the
  // run's path. See `KEPT_MARK`.
  console.log(`    keep this run from the prune: touch ${join(EVIDENCE, KEPT_MARK)}`)
  if (permissionMatrixRun) {
    console.log(
      `    495 budget · selected run ${PERMISSION_MATRIX_RUN_BUDGET_MS}ms including isolated launch`,
    )
  }

  // By default, launch an owned app with isolated user data and an OS-allocated port.
  // BROBOT_CDP_PORT opts into an existing target only after ownership checks; shared port 9222 and
  // protected port 9444 remain forbidden. Teardown must affect only the verified target.
  assertPortNotShared(PORT)
  let launched
  let permissionMatrixRunTimer = null
  const stopPermissionMatrixRun = () => {
    mainCdp?.close()
    launched?.stop()
  }

  try {
    launched = ATTACH_MODE
      ? null
      : await launchApp(PORT, {}, 'user-data', {
          ...(permissionMatrixRun
            ? {
                deadlineAt: permissionMatrixRun.deadlineAt,
                deadlineMs: permissionMatrixRun.deadlineMs,
              }
            : {}),
          electronArgs: permissionMatrixRun ? PERMISSION_MATRIX_ELECTRON_ARGS : [],
        })
  } catch (error) {
    if (!(error instanceof LiveRunDeadline)) throw error
    if (permissionMatrixRun) reportPermissionMatrixDeadline(error)
    throw error
  }
  // `launchApp` owns the first part of the absolute bound; once it hands the process back, this watchdog
  // owns every remaining await until the matrix step records a result, so a stall before `step()` is
  // reported as NOT PERFORMED rather than hanging outside the deadline race.
  if (permissionMatrixRun) {
    permissionMatrixRunTimer = setTimeout(
      () =>
        reportPermissionMatrixDeadline(
          new LiveRunDeadline(
            'the complete selected 480 run did not finish inside its launch-to-result budget',
            permissionMatrixRun.deadlineMs,
            stopPermissionMatrixRun,
          ),
        ),
      Math.max(0, permissionMatrixRun.deadlineAt - Date.now()),
    )
  }
  /**
   * Where a front-door conversation runs: BroBot's own home, where a conversation runs when nobody
   * named a folder. The host resolves `input.cwd`, else the profile's home (`scratch-cwd.ts`), and
   * the front door sends no folder. There is no other fallback.
   *
   * `null` under `BROBOT_CDP_PORT`: an attached app's userData is not ours to name, and a step that
   * needs this says so rather than guessing.
   */
  const WORKSPACE = launched ? profileHome(launched.userDataDir, BROBOT_PROFILE_ID) : null
  // Prove the listener belongs to THIS repo BEFORE connecting: a foreign target is refused with
  // no attach, no reload, no side effects at all.
  const owner = assertPortOwnedByTree({ port: PORT, repoRoot: REPO_ROOT })
  record(true, `0 target is this tree's app — pid ${owner.pid}, port ${PORT}`, owner.path)

  const cdp = await Cdp.attach(PORT)
  // …and hand it to the failure path, so a step that throws mid-gesture cannot leave the drawer
  // somewhere the next step will read zeros from.
  keepMainCdp(cdp)
  // The second client, for the whole run. `owner.pid` is the process holding the debug port (the
  // Electron browser process), which is what a stall has to be sampled on.
  cdp.watched = true
  keepSentinel(await Sentinel.start(PORT, owner.pid))
  record(
    awake,
    '0b the display is held awake for the run, so an ATTACHED window stays on screen — a launched one is never shown and runs unthrottled (175, 695)',
    awake
      ? 'caffeinate -dimsu, bound to this process'
      : 'caffeinate could not be started — a hidden window runs no frames and the rendering steps ' +
          'below may fail for that reason rather than for their own',
  )
  /**
   * The counters, off whichever app is being asked. Takes the target explicitly so a step that owns
   * its own instance (24, 33, 38 and 44, every `startSession(ownCdp, …)`) does not get a snapshot of
   * the main window.
   */
  const snapshot = (target = cdp) => target.evaluate(SNAPSHOT)

  /**
   * Wait for a turn that has just been SENT to finish, and do `each` poll while it runs.
   *
   * Waits on the monotonic turn counter, never on `status === 'idle'`: the send is an IPC round trip,
   * so for the first moments the status still reads the previous turn's idle, and `waitFor`
   * evaluates its predicate before its first sleep. A bare idle wait after a send would return
   * instantly, having watched nothing.
   *
   * @param before a snapshot taken BEFORE the send
   * @param each optional per-poll work (answering cards, collecting mid-turn state) returning
   *   nothing; the loop's terminal condition is always the counter
   */
  /**
   * Both turn-waiters below refuse to wait on counters they cannot see. `now.turns` is counted off
   * `[data-cy=event-log] li`, which the tabbed drawer mounts only on Events; on any other tab it is
   * a flat 0, so `now.turns > before.turns` never holds and the loop runs out its budget, reporting
   * "timed out waiting for the turn to end" about a turn that ended normally. One check at the two
   * places every counter-driven wait goes through names the real problem immediately.
   */
  function assertHistoryAvailable(now, what) {
    if (now.historyRead) return
    throw new Error(
      `cannot wait for ${what}: no selected normal transcript history was read. ` +
        `Call ensureHistoryAvailable(cdp) before using turn counters.`,
    )
  }

  async function waitForTurnEnd(what, before, each, timeoutMs = TURN_BUDGET_MS) {
    return await waitFor(
      what,
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, what)
        await each?.(now)
        return now.turns > before.turns && now.status !== 'working' ? now : null
      },
      timeoutMs,
    )
  }

  // Start from a clean renderer; the reload also makes the host release the previous page's sessions.
  // Mark the OLD document first: just after `Page.reload` returns, evaluate still runs against it and
  // it looks ready.
  await cdp.evaluate(`window.__brobotSmokeStale = true; return true`)
  await cdp.send('Page.reload')
  await waitFor('the reloaded app to mount', async () => {
    try {
      return await cdp.evaluate(`
        return !window.__brobotSmokeStale &&
          Boolean(window.api?.runtime) &&
          Boolean(document.querySelector('[data-cy=new-conversation]'))
      `)
    } catch {
      return false // the execution context is still being replaced
    }
  })

  /** Answer every card this turn raises with `outcome`, until the turn terminalizes. */
  async function driveTurn(prompt, outcome) {
    const before = await snapshot()
    await cdp.evaluate(SET_VALUE('prompt-input', prompt))
    await cdp.evaluate(CLICK('send-prompt'))
    return watchTurn(before, outcome)
  }

  /**
   * The interim door: a conversation placed where the front door cannot place one. This is not the
   * design. It exists until a person can pick an identity or a folder at launch; then every caller
   * moves to that surface and this function is deleted. The count printed in the headline shows how
   * much still waits on it.
   *
   * It calls `window.api.runtime.createSession`, the same IPC command the front door calls, one layer
   * under the surface, with fields the surface cannot carry. It invents no verb and reaches no
   * private state. It does not measure that a person can reach this shape at all; steps `13`, `45`,
   * `46`, `56` and `72` report that as NOT PERFORMED.
   *
   * The baseline is taken on the launcher, as {@link startSession} takes it: `snapshot()` reads the
   * active conversation's event log, there is none on the front door, so `turns` is `0` and
   * `watchTurn(before, …)` counts this conversation's first turn from zero. Taken after the row is
   * open it would already include the turn being waited for.
   *
   * The rail row is waited for rather than assumed: this store did not create the session, so it
   * learns of it only when an event for an unknown id arrives and `askAboutUnknown` asks the host
   * once. Hence the send comes before the wait.
   *
   * @param cdp2 the connection that owns the window, never the shared one.
   * @param forced which front-door-impossible field(s) made this a placement. Required: a placement
   *   nobody can justify in one clause should have been a front door.
   */
  async function placeSession(cdp2, { prompt, forced, ...placement }) {
    if (typeof forced !== 'string' || forced.trim() === '') {
      throw new Error(
        'placeSession: say which front-door-impossible field forced this placement — an unexplained ' +
          'interim is how an interim becomes the design',
      )
    }
    const unknown = whatIsNotPlaceable(placement)
    if (unknown.length > 0) {
      // ⛔ **The wire schema STRIPS unknown keys** (`ipc.ts:355`), so a misspelled field is dropped in
      // silence and the session starts on a shape nobody asked for. Refused here, where the typo is.
      throw new Error(`placeSession: ${unknown.join(', ')} is not a createSession field`)
    }
    placedThroughTheInterimDoor.push(`${currentStep} — ${forced}`)
    // Derived from the payload, not from `forced`; see {@link blockedFromTheRealDoor}.
    blockedFromTheRealDoor.push(whatThePlacedDoorCannotCarry(placement, PLACED_DOOR_SENDS))
    await openLauncher(cdp2)
    const before = await snapshot(cdp2)
    const opened = await cdp2.evaluate(`
      return await window.api.runtime.createSession(${JSON.stringify({
        approvalMode: 'ask',
        ...placement,
      })}).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
    if (typeof opened !== 'string' || opened.startsWith('ERROR')) {
      throw new Error(`the conversation could not be placed: ${String(opened)}`)
    }
    const sent = await cdp2.evaluate(`
      return await window.api.runtime.send({
        sessionId: ${JSON.stringify(opened)},
        text: ${JSON.stringify(prompt)},
      }).then(() => 'sent').catch((error) => String(error))`)
    if (sent !== 'sent') throw new Error(`the first message was refused: ${sent}`)
    await waitFor(
      `the rail to list the conversation that was placed (${forced})`,
      async () =>
        await cdp2.evaluate(
          `return Boolean(document.querySelector('[data-cy="open-session-${opened}"]'))`,
        ),
      60_000,
    )
    await cdp2.evaluate(CLICK(`open-session-${opened}`))
    return before
  }

  /**
   * A worker: an identity this run made. A step whose subject is a file the conversation itself
   * writes, or its provider's own sub-agents, runs as this rather than as BroBot, which hands that
   * work to a child whose card no step answers.
   *
   * Created once per run by whichever step asks first, with a no-turn create/close one layer under
   * the surface, so its identity row exists before any step places a conversation as it. That launch
   * is Codex whatever the step runs on: the row belongs to the slug, not a provider, and a Claude
   * launch closed before `system/init` lists one conversation twice.
   *
   * Read back on every call, never assumed: the worker's identity must still exist.
   */
  let workerIdentity = null
  async function aWorkerIdentity(cdp2) {
    if (workerIdentity === null) {
      const slug = `smoke-worker-${Date.now().toString(36).slice(-5)}`
      await openLauncher(cdp2)
      placedThroughTheInterimDoor.push(
        `${currentStep} — no-turn worker-identity handshake through create/close IPC (722)`,
      )
      blockedFromTheRealDoor.push(['no-turn lifecycle'])
      const handshake = await cdp2.evaluate(`
        return await window.api.runtime.createSession({
          provider: 'codex',
          profileId: ${JSON.stringify(slug)},
          approvalMode: 'ask',
        }).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
      if (typeof handshake !== 'string' || handshake.startsWith('ERROR')) {
        throw new Error(`the no-turn worker handshake could not be created: ${handshake}`)
      }
      const closed = await cdp2.evaluate(`
        return await window.api.runtime.close({ sessionId: ${JSON.stringify(handshake)} })
          .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
      if (closed !== true) {
        throw new Error(`the no-turn worker handshake could not close: ${closed}`)
      }
      workerIdentity = slug
    }
    const held = await cdp2.evaluate(`
      const read = await window.api.runtime.agentIdentities()
      return read.identities.some((one) => one.slug === ${JSON.stringify(workerIdentity)})`)
    if (held !== true)
      throw new Error(`"${workerIdentity}" has no identity row after its no-turn launch`)
    return workerIdentity
  }

  /**
   * What a Claude launch published about itself: its `system/init` `tool_inventory`
   * (`published.tools`), the newest one matching `where` in this run's own ledger, or `null` while
   * none has. `offered` is the provider's own delegation part ({@link nativeDelegationTools}).
   * Init lists the sub-agent tool as `Task` while the model calls it `Agent`, so a prompt that says
   * "the Task tool" can send the model to `TaskCreate`.
   *
   * Only the published half is selected: a whole `tool_inventory` payload runs to 24 KB, and a few
   * dozen overrun `execFileSync`'s output buffer.
   *
   * @param {string} dbPath this run's own ledger
   * @param {string} where a condition on `e` (events) and `p` (provider_session), built by the caller
   *   from values it has checked
   */
  function launchToolsWhere(dbPath, where) {
    const [row] = JSON.parse(
      queryDatabase(
        dbPath,
        "SELECT e.session_id AS session, json_extract(e.payload, '$.published.tools') AS tools " +
          'FROM events e JOIN provider_session p ON p.id = e.session_id ' +
          "WHERE e.type = 'tool_inventory' AND json_extract(e.payload, '$.published') IS NOT NULL " +
          `AND ${where} ORDER BY e.created_at DESC LIMIT 1`,
      ) || '[]',
    )
    if (!row) return null
    const tools = JSON.parse(row.tools)
    return {
      session: row.session,
      tools,
      offered: tools.filter((name) => nativeDelegationTools().includes(name)),
    }
  }

  /**
   * The tools the newest Claude launch as `profileId` published, read before a step waits on
   * anything they make; otherwise a step can spend its whole budget waiting for a tree or card no
   * tool on its launch could make. Keyed on the placement's own profile in the ledger rather than
   * the active rail row, so an unlanded click cannot hand it the previous conversation's launch.
   *
   * @returns `null` when there is no ledger on disk to read (an ATTACHED app keeps it elsewhere); the
   *   step then waits as usual and claims nothing it did not read.
   */
  async function toolsItsLaunchPublished(profileId) {
    const dbPath = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
    if (ATTACH_MODE || !existsSync(dbPath)) return null
    if (!SESSION_ID_SHAPE.test(profileId)) {
      throw new Error(`not an identity this run can query for: ${JSON.stringify(profileId)}`)
    }
    const [placed] = JSON.parse(
      queryDatabase(
        dbPath,
        `SELECT id FROM provider_session WHERE profile_id = '${profileId}' ` +
          "AND provider = 'claude' ORDER BY created_at DESC LIMIT 1",
      ) || '[]',
    )
    if (!placed || !SESSION_ID_SHAPE.test(placed.id)) {
      throw new Error(`this run's ledger holds no Claude conversation as "${profileId}"`)
    }
    return await waitFor(
      `${placed.id}'s launch to publish its tools (its system/init)`,
      async () => launchToolsWhere(dbPath, `e.session_id = '${placed.id}'`),
      60_000,
      1_000,
    )
  }

  /**
   * Start a session through the front door: type the first message on the new-conversation surface
   * and send. It takes a prompt and nothing else; {@link refuseWhatTheFrontDoorCannotAsk} is in
   * front of it so a step asking for a placement fails at the ask, by name.
   *
   * Every conversation this helper opens is
   * `{ provider: <BroBot's row, else the app frame's 'codex'>, profileId: DEFAULT_PROFILE_ID, approvalMode: 'ask' }`.
   * BroBot's row is seeded `claude`, so on this smoke that is Claude. It runs where the host
   * resolves a launch that names no folder: BroBot's own home (see {@link WORKSPACE}).
   *
   * Front-door conversations share the directory. Step `16` leaves a `plan.txt` in it, so nothing
   * may assume an empty folder. A step that needs its own folder must be placed (step `51` is one).
   */
  async function startSession(cdp2, { prompt, ...asked }) {
    refuseWhatTheFrontDoorCannotAsk(asked)
    await openLauncher(cdp2)
    startedThroughTheFrontDoor.push(currentStep)
    const before = await snapshot(cdp2)
    await cdp2.evaluate(SET_VALUE('prompt-input', prompt))
    // Wait for the button before pressing it: `openLauncher` returns once the surface holds a
    // `prompt-input`, but the send button can mount a tick later, especially after a heavy surface swap
    // (closing and reopening a conversation).
    await waitFor(
      'the launcher to offer its send button',
      async () =>
        await cdp2.evaluate(`return Boolean(document.querySelector('[data-cy=send-prompt]'))`),
      15_000,
    )
    // A send that cannot work is a silent no-op. `PromptComposer.send()` opens with
    // `if (!canSend(text.value, props.state, props.blocked, props.attachments.length)) return`, and
    // under load the launcher can lose what was typed between the fill and the press, so the press
    // lands on a composer holding nothing, with no error anywhere. The step would then spend its whole
    // budget and report a missing feature.
    //
    // The send button is dark whenever there is nothing to send, so a lost message leaves a dark
    // button. `ready.typed <= 0` still fires first and names the real cause.
    //
    // Asserted at the moment of the press rather than waited for afterwards, so `startSession`
    // keeps returning while the app is still on the launcher; many steps are written against that.
    const ready = await cdp2.evaluate(`
      const box = document.querySelector('[data-cy=prompt-input]')
      const button = document.querySelector('[data-cy=send-prompt]')
      return {
        typed: box ? box.value.trim().length : -1,
        disabled: button ? button.disabled : null,
        // Whether the surface is still the LAUNCHER. Every selector above takes the first match in
        // the document, so a surface swap between opening the launcher and this line means the
        // helper has been filling in a conversation rather than a new one - silently.
        onLauncher: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
        took: document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null,
      }`)
    // The launcher was taken away mid-fill, and that is a product behaviour. `RuntimeScreen.vue`'s
    // "follow the newest conversation when there is nothing to look at" watch re-elects an active
    // conversation on every change to `store.open` while `activeId` is null, which is exactly when
    // the user has asked for the launcher. So any conversation finishing its resume, or any other
    // closing, swaps the new-conversation surface out from under whoever is typing into it.
    // Measured: `0 chars, launcher GONE, first composer is NOT the launcher's`.
    if (!ready.onLauncher) {
      throw new Error(
        `the app replaced the launcher with conversation ${ready.took ?? '(unknown)'} while its ` +
          'settings were being filled in — RuntimeScreen re-elects an active conversation whenever ' +
          '`store.open` changes and `activeId` is null, which is exactly while the launcher is up',
      )
    }
    if (ready.typed <= 0) {
      throw new Error(
        `the launcher lost the message that was typed into it (${ready.typed} chars) — pressing ` +
          'send now would be a silent no-op, not a launch',
      )
    }
    if (ready.disabled) {
      // The box is checked above, so an empty one is not what this reports: an empty box also darkens
      // the button, and naming only that cause would send a reader hunting for the wrong thing.
      throw new Error(
        'the send button is disabled with a message in the box — this composer is not the ' +
          'launcher’s, or something else forbids the launch',
      )
    }
    await cdp2.evaluate(CLICK('send-prompt'))
    // Name a launch refused for a stale credential here, not many steps later: the pre-flight refuses the
    // launch, so it arrives as a launch that never happened, not as turn output, and every Codex step
    // would otherwise spend its budget on a `waitFor`.
    // Read the app's own panel, never the error prose: a credential expiring mid-conversation arrives as
    // a turn failure and is grepped off the screen, but here the app has a typed answer.
    const refused = await cdp2.evaluate(`
      const panel = document.querySelector('[data-cy=sign-in-panel]')
      if (!panel) return null
      return {
        heading: panel.querySelector('[data-cy=sign-in-heading]')?.textContent?.trim() ?? '',
        reason: panel.querySelector('[data-cy=sign-in-reason]')?.textContent?.trim() ?? '',
      }`)
    if (refused) {
      throw new Error(
        `the launch was refused before a turn started: ${refused.heading} — ${refused.reason}. ` +
          'This is the PROVIDER CREDENTIAL, not the product: sign this profile in (or re-copy the ' +
          'machine sign-in) from the launcher panel, then run the batch again',
      )
    }
    return before
  }

  /** Watch a turn that is already in flight — the tail of `driveTurn`, without the send. */
  async function watchTurn(before, outcome) {
    let answered = 0
    // What the surface looked like WHILE the turn ran. These states exist only between the send
    // and the terminal turn, so a step that looked afterwards would find every one of them gone
    // and could only report that the reply had arrived.
    const seen = {
      streaming: false,
      stop: false,
      frozen: null,
      thawed: null,
      // The live indicators exist only between the send and the terminal turn, so they have to be
      // caught in flight.
      activityPhases: new Set(),
      thinkingSeen: [],
    }
    const deadline = Date.now() + TURN_BUDGET_MS
    for (;;) {
      const now = await snapshot()
      assertHistoryAvailable(now, 'the turn to terminalize')
      if (now.streamingBlocks > 0 && now.liveTags > 0) seen.streaming = true
      if (now.composer?.stop) seen.stop = true
      if (now.activity?.doing) seen.activityPhases.add(now.activity.doing)
      for (const block of now.thinking ?? []) {
        if (block.pill || block.toggle) seen.thinkingSeen.push(block)
      }
      if (now.turns > before.turns) {
        seen.thawed = now.composer
        return { before, after: now, answered, seen }
      }
      if (now.openCards.length > 0) {
        if (answered >= MAX_APPROVALS_PER_TURN) {
          throw new Error(`still re-prompting after ${answered} approvals`)
        }
        // The composer while a card is open: this is the "a message won't answer it" state, and
        // it is only true in the moment before the card is answered.
        if (answered === 0) {
          seen.frozen = now.composer
          await cdp.screenshot(`permission-${outcome}`)
        }
        const id = await cdp.evaluate(ANSWER_FIRST_OPEN_CARD(outcome))
        if (id) answered += 1
      }
      if (Date.now() > deadline) throw new Error(`turn did not terminalize in ${TURN_BUDGET_MS}ms`)
      await sleep(300)
    }
  }

  await stepsFrom1To6({
    cdp,
    launched,
    placeSession,
    snapshot,
    watchTurn,
    driveTurn,
    assertHistoryAvailable,
  })

  await stepsFrom7To7d2({ snapshot, cdp, assertHistoryAvailable })

  await stepsFrom7eTo11b({ cdp, snapshot, startSession, watchTurn })

  await stepsFrom11dTo11g({ placeSession, cdp, watchTurn, snapshot })

  await stepsFrom11hTo12({ placeSession, cdp, watchTurn, snapshot, waitForTurnEnd, owner })

  await stepsFrom13To17({ cdp, snapshot, WORKSPACE, placeSession, waitForTurnEnd, aWorkerIdentity })

  await stepsFrom18To21({
    aWorkerIdentity,
    cdp,
    placeSession,
    snapshot,
    assertHistoryAvailable,
    waitForTurnEnd,
  })

  await stepsFrom22To28({
    placeSession,
    cdp,
    snapshot,
    assertHistoryAvailable,
    watchTurn,
    startSession,
  })

  await stepsFrom30To32({
    cdp,
    placeSession,
    snapshot,
    assertHistoryAvailable,
    waitForTurnEnd,
    aWorkerIdentity,
    driveTurn,
  })

  await stepsFrom34To37({
    startSession,
    assertHistoryAvailable,
    placeSession,
    cdp,
    watchTurn,
    snapshot,
    waitForTurnEnd,
  })

  await stepsFrom40To43({ startSession, cdp, placeSession })

  await stepsFrom45To48({ placeSession, cdp, aWorkerIdentity })

  await stepsFrom49To56({ cdp, placeSession, aWorkerIdentity, snapshot })

  await step57({ aWorkerIdentity, cdp, placeSession, toolsItsLaunchPublished, launchToolsWhere })

  await stepsFrom58To61({
    aWorkerIdentity,
    cdp,
    placeSession,
    toolsItsLaunchPublished,
    snapshot,
    waitForTurnEnd,
    assertHistoryAvailable,
  })

  await stepsFrom62To66({
    placeSession,
    cdp,
    waitForTurnEnd,
    snapshot,
    assertHistoryAvailable,
    watchTurn,
  })

  await stepsFrom67To70({ placeSession, cdp, watchTurn, snapshot, assertHistoryAvailable })

  await stepsFrom71To74({ placeSession, cdp, snapshot, watchTurn })

  await stepsFrom75To77({ placeSession, cdp, watchTurn, snapshot })

  await stepsFrom78To83({
    aWorkerIdentity,
    cdp,
    placeSession,
    watchTurn,
    snapshot,
    assertHistoryAvailable,
    toolsItsLaunchPublished,
    waitForTurnEnd,
  })

  await stepsFrom84To85({
    cdp,
    snapshot,
    assertHistoryAvailable,
    placeSession,
    waitForTurnEnd,
    aWorkerIdentity,
  })

  if (ATTACH_MODE) {
    skip(
      PERMISSION_MATRIX_STEP,
      'the matrix creates one controller plus up to eleven measured children and reads their ledgers in its OWN ' +
        'isolated app; it will never do either to an attached app',
    )
  } else if (!permissionMatrixRun) {
    skip(
      PERMISSION_MATRIX_STEP,
      'the matrix is an isolated, provider-expensive rehearsal; select it alone with ' +
        'BROBOT_SMOKE_ONLY=82 so its three Chromium timer switches cannot change another step',
    )
  } else {
    const localStepDeadline = Date.now() + PERMISSION_MATRIX_STEP_BUDGET_MS
    const globalRunEndsFirst =
      permissionMatrixRun && permissionMatrixRun.deadlineAt < localStepDeadline
    const matrixDeadline = globalRunEndsFirst
      ? {
          deadlineAt: permissionMatrixRun.deadlineAt,
          deadlineMs: permissionMatrixRun.deadlineMs,
          why: 'the complete selected 480 run did not finish inside its launch-to-result budget',
        }
      : {
          deadlineAt: localStepDeadline,
          deadlineMs: PERMISSION_MATRIX_STEP_BUDGET_MS,
          why: 'the 480 two-provider permission matrix did not finish inside its step budget',
        }
    await step(PERMISSION_MATRIX_STEP, async () =>
      withinLiveDeadline(
        (async () => {
          /**
           * 480 · every narrow permission answer, at the boundary that failed.
           *
           * Deliberately not another adapter test. A real Codex parent gives each Claude or Codex child
           * the one action, the give that starts it. The unowned child's real request must write
           * `request_routed` and appear on HOME with zero answers; the smoke presses Take over, reads the
           * offer on PersonsQueue, AttentionQueue and PermissionCard, then presses the selected surface's
           * exact button. That answer crosses the untouched frozen preload object, `ipcRenderer.invoke`,
           * `ipcMain.handle`, the host and the live adapter. The first observation after the press is the
           * run-owned SQLite ledger: exactly one matching `user_decision` must exist before any effect or
           * terminal turn is credited.
           *
           * Only the parent uses the interim `createSession` IPC door, because the launcher cannot select
           * its profile, model, cwd or approval mode. Every measured child is born through the product's
           * own `give_work` rail, on the provider and model a person chose for its agent; no request or
           * route is seeded. Settlement is the real queue DOM gesture. Database reads copy this launch's
           * own hot database plus WAL. The only provider-home reads are the configured profile and rollout
           * evidence under this launch's run-owned userData tree. CDP establishes DOM/IPC behaviour, not
           * OS-composited painted frames.
           *
           * A selected run has a hard launch-to-result bound, printed before launch, and this step has its
           * own timeout. Every provider/UI wait below takes the smaller remaining budget. Expiry is NOT
           * PERFORMED and stops only this launch's owned process tree.
           */
          const stepDeadline = matrixDeadline.deadlineAt
          const budget = budgetClock({
            deadlineAt: stepDeadline,
            expire: () =>
              new LiveRunDeadline(
                matrixDeadline.why,
                matrixDeadline.deadlineMs,
                stopPermissionMatrixRun,
              ),
          })
          console.log(
            `    495 step budget · ${PERMISSION_MATRIX_STEP_BUDGET_MS}ms; ` +
              `${Math.max(0, stepDeadline - Date.now())}ms remain on the active bound`,
          )

          const providerSource = readFileSync(
            join(REPO_ROOT, 'packages/shared/src/contracts.ts'),
            'utf8',
          )
          const providerMatch = providerSource.match(/providerSchema\s*=\s*z\.enum\(\[([^\]]+)]\)/)
          const providers = providerMatch
            ? [...providerMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1])
            : []
          if (!isDeepStrictEqual(providers, ['claude', 'codex'])) {
            throw new Error(
              `the provider roster could not be derived as Claude + Codex: ${JSON.stringify(providers)}`,
            )
          }
          // The Codex-only criterion is provider-expensive. Run its fail-fast rows before spending the
          // Claude matrix; same derived roster, only reversed.
          const providerRunOrder = [...providers].reverse()

          const offerSource = readFileSync(
            join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/permission-offer.ts'),
            'utf8',
          )
          const placeMatch = offerSource.match(/const PLACE:[^{]+\{([\s\S]*?)\n\}/)
          const outcomes = placeMatch
            ? [...placeMatch[1].matchAll(/^\s*(\w+):\s*\d+,?$/gm)].map((match) => match[1])
            : []
          if (
            !isDeepStrictEqual(outcomes, [
              'allow',
              'allow_for_session',
              'allow_always',
              'deny',
              'cancel',
            ])
          ) {
            throw new Error(
              `the PersonsQueue row outcome roster could not be derived: ${JSON.stringify(outcomes)}`,
            )
          }
          // The rows *Always allow* adds are not run here yet. This step's action is a file write (Claude's
          // Write, Codex's apply_patch), and neither provider offers *Always allow* on a file card:
          // Claude's suggestion for a Write is *accept edits*, which no settings file keeps, and Codex's
          // gate refuses `allow_always` on a file approval. A row needs an MCP tool call or a command Codex
          // offers its prefix rule for, a live re-aim. So each is recorded NOT PERFORMED with this reason,
          // counted in the budget it is owed, and the file rows below are held to the file offer.
          const ROWS_NOT_BUILT_YET = new Map([
            [
              'allow_always',
              'premise NOT BUILT (739): no file card offers Always allow on either provider; the ' +
                'row needs an MCP tool or a command with Codex’s prefix rule — a live re-aim 739 F-2 ' +
                'handed to 738, which did not build it (738 F-6): still owed',
            ],
          ])
          const fileOffer = outcomes.filter((outcome) => !ROWS_NOT_BUILT_YET.has(outcome))
          // The budget prices exactly this roster, including the two `ROWS_NOT_BUILT_YET` rows, which the
          // step records as not performed rather than attempts (an over-count of a bound, never an
          // under-count).
          if (providers.length * outcomes.length !== PERMISSION_MATRIX_UNITS.rows) {
            throw new Error(
              `step 82's roster is ${providers.length * outcomes.length} rows but its budget prices ` +
                `${PERMISSION_MATRIX_UNITS.rows}`,
            )
          }
          const noPositiveMatch = offerSource.match(
            /'could-not-describe-the-grant':\s*\n\s*'([^']*)'\s*\+\s*\n\s*'([^']*)'/,
          )
          const cannotDescribeGrant = noPositiveMatch
            ? `${noPositiveMatch[1]}${noPositiveMatch[2]}`
            : null
          if (typeof cannotDescribeGrant !== 'string') {
            throw new Error(
              'the could-not-describe-the-grant sentence could not be derived from permission-offer.ts',
            )
          }
          const codexRuntimeSource = readFileSync(
            join(REPO_ROOT, 'packages/runtime/src/codex/codex-runtime.ts'),
            'utf8',
          )
          const declinedToolMatch = codexRuntimeSource.match(
            /text:\s*`([^`]*)\$\{call\.tool\}([^`]*)`/,
          )
          const declinedAgentToolOutput = (tool) =>
            declinedToolMatch ? `${declinedToolMatch[1]}${tool}${declinedToolMatch[2]}` : null
          if (declinedAgentToolOutput('interrupt_agent') === null) {
            throw new Error('the Codex declined-agent-tool result could not be derived from source')
          }
          const protocolVersionSource = readFileSync(
            join(REPO_ROOT, 'packages/runtime/src/codex/protocol-version.ts'),
            'utf8',
          )
          const codexProtocolVersion = protocolVersionSource.match(
            /export const CODEX_PROTOCOL_VERSION\s*=\s*'([^']+)'/,
          )?.[1]
          if (typeof codexProtocolVersion !== 'string') {
            throw new Error('the pinned Codex protocol version could not be derived from source')
          }

          const dbPath = join(launched.userDataDir, 'brobot2.sqlite')
          if (dbPath !== join(EVIDENCE, 'user-data', 'brobot2.sqlite')) {
            throw new Error(`480 refuses a database outside this run: ${dbPath}`)
          }
          const evidencePath = join(EVIDENCE, 'permission-matrix.json')
          const criterion17EvidencePath = join(EVIDENCE, 'criterion-17-undisplayable.json')
          const criterion20EvidencePath = join(EVIDENCE, 'criterion-20-three-surfaces.json')
          const effectSource = readFileSync(
            join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/user-input-offer.ts'),
            'utf8',
          )
          const effectsMatch = effectSource.match(/const PERMISSION_EFFECTS:[^{]+\{([\s\S]*?)\n\}/)
          const literalScreenEffects = Object.fromEntries(
            effectsMatch
              ? [...effectsMatch[1].matchAll(/^\s*(\w+):\s*'([^']*)',?$/gm)].map((match) => [
                  match[1],
                  match[2],
                ])
              : [],
          )
          const askedToStop = constantFrom('ASKED_TO_STOP')
          const cancelTemplateMatch = effectsMatch?.[1].match(
            /^\s*cancel:\s*`([^`]*)\$\{ASKED_TO_STOP\}([^`]*)`,?$/m,
          )
          const cancelEffect =
            cancelTemplateMatch &&
            !cancelTemplateMatch[1].includes('${') &&
            !cancelTemplateMatch[2].includes('${')
              ? `${cancelTemplateMatch[1]}${askedToStop}${cancelTemplateMatch[2]}`
              : null
          const screenEffects = {
            ...literalScreenEffects,
            ...(cancelEffect === null ? {} : { cancel: cancelEffect }),
          }
          // The line under the conversation grant names the provider's own rule where the card carries it
          // (`scope.grants.allow_for_session`: a Claude Write's is *accept edits*), so the line every
          // surface must agree on is built per request: the source's own prefix, then the rule in words.
          // `ruleWords` is this oracle's own copy of `permission-offer.ts`' `ruleSaid`, typed here so the
          // check does not read the words off the thing it checks; a card with no rules keeps
          // `screenEffects`' sentence.
          const coversPrefix =
            effectSource.match(
              /decision\.covers !== undefined\) \{\s*return `([^`$]*)\$\{decision\.covers\}`/,
            )?.[1] ?? null
          if (coversPrefix === null) {
            throw new Error(
              'the conversation grant’s covers sentence could not be derived from user-input-offer.ts',
            )
          }
          const sameFolder = (a, b) =>
            typeof b === 'string' &&
            b !== '' &&
            a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')
          const ruleWords = (rule, cwd) => {
            if (rule.kind === 'tool') {
              const folder =
                rule.tool === 'Read' ? /^\/\/(.+)\/\*\*$/.exec(rule.content ?? '') : null
              if (folder !== null)
                return `reading from /${folder[1]} (${rule.tool}(${rule.content}))`
              const on = rule.server === undefined ? '' : ` on ${rule.server}`
              if (rule.content === undefined) return `every ${rule.tool} call${on}`
              const prefix = /^(.*\S)(?: \*|:\*)$/.exec(rule.content)
              return prefix !== null
                ? `commands starting with ${prefix[1]} (${rule.tool}(${rule.content}))${on}`
                : `${rule.tool}(${rule.content})${on}`
            }
            if (rule.kind === 'mode') {
              return rule.mode === 'acceptEdits'
                ? 'edits in its working folders, without asking'
                : rule.mode === 'bypassPermissions'
                  ? 'every action, without asking'
                  : `${rule.mode} mode`
            }
            if (rule.kind === 'directory') {
              return sameFolder(rule.path, cwd)
                ? `working in ${rule.path} — the folder it already works in, so the same request is still asked`
                : `working in ${rule.path}`
            }
            if (rule.kind === 'command-prefix')
              return `commands starting with ${rule.prefix.join(' ')}`
            throw new Error(`step 82 has no words for a grant rule ${JSON.stringify(rule)}`)
          }
          const effectFor = (candidate, scope) => {
            const rules =
              candidate === 'allow_for_session' ? (scope?.grants?.allow_for_session ?? []) : []
            return rules.length === 0
              ? screenEffects[candidate]
              : `${coversPrefix}${rules.map((rule) => ruleWords(rule, scope?.cwd)).join('; ')}`
          }
          const attentionSource = readFileSync(
            join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/attention.ts'),
            'utf8',
          )
          const labelsMatch = attentionSource.match(/const OUTCOME_LABEL:[^{]+\{([\s\S]*?)\n\}/)
          // A label may be a constant, not a literal (`allow` is the shared `ALLOW`, `allow_always` is
          // `ALWAYS_ALLOW`, both in `permission-offer.ts`), so an identifier is resolved from that module's
          // own `export const NAME = '...'`, never typed here.
          const offerWords = Object.fromEntries(
            [...offerSource.matchAll(/^export const ([A-Z][A-Z_]*) = '([^']*)'$/gm)].map(
              (match) => [match[1], match[2]],
            ),
          )
          const wordsIn = (body) =>
            Object.fromEntries(
              [...body.matchAll(/^\s*(\w+):\s*(?:'([^']*)'|([A-Z][A-Z_]*)),?$/gm)].map((match) => [
                match[1],
                match[2] ?? offerWords[match[3]],
              ]),
            )
          const allLabels = labelsMatch ? wordsIn(labelsMatch[1]) : {}
          const labels = Object.fromEntries(
            outcomes.map((outcome) => [outcome, allLabels[outcome]]),
          )
          const permissionCardSource = readFileSync(
            join(REPO_ROOT, 'apps/desktop/src/renderer/src/components/PermissionCard.vue'),
            'utf8',
          )
          const cardLabelsMatch = permissionCardSource.match(/const LABELS:[^{]+\{([\s\S]*?)\n\}/)
          const allCardLabels = cardLabelsMatch ? wordsIn(cardLabelsMatch[1]) : {}
          const cardLabels = Object.fromEntries(
            outcomes.map((outcome) => [outcome, allCardLabels[outcome]]),
          )
          // The word a settled card is read back by: `Not answered` is a teardown, not a Cancel, and the
          // settlement wait must tell them apart.
          const cardVerdictsMatch = permissionCardSource.match(
            /const verdict = computed\(\(\) => \{[\s\S]*?return \{([\s\S]*?)\}\[outcome\]/,
          )
          const cardVerdicts = Object.fromEntries(
            cardVerdictsMatch
              ? [...cardVerdictsMatch[1].matchAll(/^\s*(\w+):\s*'([^']*)',?$/gm)].map((match) => [
                  match[1],
                  match[2],
                ])
              : [],
          )
          if (typeof cardVerdicts.cancel !== 'string') {
            throw new Error(
              `the settled PermissionCard words could not be derived: ${JSON.stringify(cardVerdicts)}`,
            )
          }
          const afterMatch = effectSource.match(
            /export const WHAT_COMES_AFTER_IS_NOT_OURS\s*=\s*\n?\s*'([^']+)'/,
          )
          const afterSentence = afterMatch?.[1] ?? null
          if (
            !outcomes.every(
              (outcome) =>
                typeof screenEffects[outcome] === 'string' &&
                typeof labels[outcome] === 'string' &&
                typeof cardLabels[outcome] === 'string',
            ) ||
            typeof afterSentence !== 'string'
          ) {
            throw new Error(
              `the narrow labels/effect sentences could not be derived: ${JSON.stringify({ labels, cardLabels, screenEffects })}`,
            )
          }

          const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`
          const parsedJsonOrNull = (value) => {
            try {
              return JSON.parse(value)
            } catch {
              return null
            }
          }
          const eventPayloadsIn = (sessionId, type) => {
            const rows = JSON.parse(
              queryMatrixDatabase(
                `SELECT ordinal, payload FROM events WHERE session_id = ${sqlString(sessionId)} ` +
                  `AND type = ${sqlString(type)} ORDER BY ordinal`,
              ) || '[]',
            )
            return rows.map((row) => {
              let payload
              try {
                payload = JSON.parse(row.payload)
              } catch {
                throw new Error(
                  `${sessionId} has malformed ${type} JSON at ordinal ${row.ordinal}: ${JSON.stringify(row.payload)}`,
                )
              }
              if (payload?.type !== type) {
                throw new Error(
                  `${sessionId} stores ${JSON.stringify(payload?.type)} under event type ${type} at ordinal ${row.ordinal}`,
                )
              }
              return payload
            })
          }
          const sessionControl = (sessionId) =>
            JSON.parse(
              queryMatrixDatabase(
                `SELECT provider, status, cwd, parent_session_id AS parent, profile_id AS profile ` +
                  `FROM provider_session WHERE id = ${sqlString(sessionId)}`,
              ) || '[]',
            )[0] ?? null
          const childrenOf = (sessionId) =>
            JSON.parse(
              queryMatrixDatabase(
                `SELECT id AS sessionId, provider, status, cwd, parent_session_id AS parent, ` +
                  `profile_id AS profile FROM provider_session ` +
                  `WHERE parent_session_id = ${sqlString(sessionId)} ORDER BY created_at, id`,
              ) || '[]',
            )
          const decisionsFor = (sessionId, requestId) =>
            eventPayloadsIn(sessionId, 'user_decision').filter(
              (event) => event.requestId === requestId,
            )
          const permissionRequestsIn = (sessionId) =>
            eventPayloadsIn(sessionId, 'permission_request')
          const permissionCount = (sessionId) => permissionRequestsIn(sessionId).length
          const routesIn = (sessionId) => eventPayloadsIn(sessionId, 'request_routed')
          const toolCallsIn = (sessionId) => eventPayloadsIn(sessionId, 'tool_call')
          const fileChangesIn = (sessionId) => eventPayloadsIn(sessionId, 'file_change')
          const userTurnsIn = (sessionId) => eventPayloadsIn(sessionId, 'user_turn')
          const piecesIn = (sessionId) => eventPayloadsIn(sessionId, 'work_given')
          const turnsIn = (sessionId) => eventPayloadsIn(sessionId, 'turn')
          const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null)
          const samePath = (candidate, cwd, expected) => {
            if (typeof candidate !== 'string' || candidate.length === 0) return false
            return resolve(cwd, candidate) === expected
          }
          const inside = (root, candidate) => {
            const rel = relative(resolve(root), resolve(candidate))
            return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
          }
          const requestSafelyNamesOnlyActionScope = (request, cwd, expected, ownedRoot) => {
            if (!Array.isArray(request?.scope?.paths) || request.scope.paths.length === 0) {
              return false
            }
            const normalized = [
              ...new Set(
                request.scope.paths
                  .filter((candidate) => typeof candidate === 'string' && candidate.length > 0)
                  .map((candidate) => resolve(cwd, candidate)),
              ),
            ]
            const rawGrantRoot = request.scope.grantRoot
            const grantRoot =
              typeof rawGrantRoot === 'string' && rawGrantRoot.length > 0
                ? resolve(cwd, rawGrantRoot)
                : null
            const expectedScope = [...new Set([expected, ...(grantRoot ? [grantRoot] : [])])].sort()
            return (
              normalized.sort().every((path, index) => path === expectedScope[index]) &&
              normalized.length === expectedScope.length &&
              normalized.includes(expected) &&
              normalized.every((path) => inside(ownedRoot, path)) &&
              (grantRoot === null || inside(ownedRoot, grantRoot)) &&
              isDeepStrictEqual(request.scope.networkHosts, []) &&
              isDeepStrictEqual(request.scope.amendments, [])
            )
          }
          const fileChangeNamesPath = (event, cwd, expected) =>
            Array.isArray(event?.changes) &&
            event.changes.some((change) => samePath(change?.path, cwd, expected))
          const fileChangeNamesOnlyPath = (event, cwd, expected) =>
            Array.isArray(event?.changes) &&
            event.changes.length > 0 &&
            event.changes.every((change) => samePath(change?.path, cwd, expected))
          const assertExactChildActions = (
            sessionId,
            provider,
            path,
            expectedCalls,
            fileChangeRule,
            why,
          ) => {
            const calls = toolCallsIn(sessionId)
            const expectedName = provider === 'claude' ? 'Write' : 'apply_patch'
            const callsAreExact = calls.every(
              (call) =>
                call.name === expectedName &&
                (provider !== 'claude' || samePath(call.summary, matrixCwd, path)),
            )
            const changes = fileChangesIn(sessionId)
            const changesAreExact = changes.every((event) =>
              fileChangeNamesOnlyPath(event, matrixCwd, path),
            )
            const changeCountIsRight =
              fileChangeRule === 'some' ? changes.length > 0 : changes.length === 0
            if (
              calls.length !== expectedCalls ||
              !callsAreExact ||
              !changesAreExact ||
              !changeCountIsRight
            ) {
              throw new Error(
                `${why} did not contain only ${expectedCalls} ${expectedName} action(s) on the ` +
                  `one run-owned target: ${JSON.stringify({ calls, changes, fileChangeRule })}`,
              )
            }
            return { calls: calls.length, fileChanges: changes.length }
          }

          class MatrixStop extends Error {
            constructor(kind, message, deadlineMs) {
              super(message)
              this.kind = kind
              this.deadlineMs = deadlineMs
            }
          }
          const queryMatrixDatabase = (sql) => {
            const timeoutMs = budget(5_000)
            try {
              return queryDatabase(dbPath, sql, timeoutMs)
            } catch (error) {
              if (
                error?.code === 'ETIMEDOUT' ||
                error?.signal === 'SIGTERM' ||
                error?.killed === true
              ) {
                throw new MatrixStop(
                  'not-performed',
                  `the run-owned SQLite evidence query did not return inside ${timeoutMs}ms`,
                  timeoutMs,
                )
              }
              throw error
            }
          }
          const WAIT_TIMED_OUT = Symbol('480 wait timed out')
          const onlyTimeoutIsUnreached = async (pending) => {
            try {
              return await pending
            } catch (error) {
              if (error instanceof Error && error.message.startsWith('timed out waiting for ')) {
                return WAIT_TIMED_OUT
              }
              throw error
            }
          }
          const ensureMatrixPageVisible = async (why) => {
            try {
              const { windowId } = await cdp.send('Browser.getWindowForTarget')
              await cdp.send('Browser.setWindowBounds', {
                windowId,
                bounds: { windowState: 'normal' },
              })
            } catch {
              // `Page.bringToFront` is still sufficient for an ordinary covered window. The
              // visibility assertion below decides whether the OS-level restore was needed.
            }
            await cdp.send('Page.bringToFront').catch(() => {})
            const visible = await onlyTimeoutIsUnreached(
              waitFor(
                `${why} page to become visible`,
                async () =>
                  matrixPageIsVisible(await cdp.evaluate(`return document.visibilityState`)) ||
                  null,
                budget(10_000),
                250,
              ),
            )
            if (visible === WAIT_TIMED_OUT) {
              throw new MatrixStop(
                'not-performed',
                `${why} needs the renderer's five-second PersonsQueue timer, but the isolated ` +
                  'app page could not be kept visible even with its exact run-owned Chromium switches',
                10_000,
              )
            }
            const boundary = {
              visibility: 'visible',
              timer: 'Chromium visible-page timer under the exact run-owned background switches',
              elapsedMs: null,
              electronArgs: launched?.electronArgs ?? [],
            }
            if (!isDeepStrictEqual(boundary.electronArgs, PERMISSION_MATRIX_ELECTRON_ARGS)) {
              throw new Error(
                `${why} reached the page through the wrong owned-launch boundary: ` +
                  JSON.stringify(boundary),
              )
            }
            return boundary
          }
          const activeStatus = (status) =>
            status !== undefined &&
            status !== null &&
            !['idle', 'ended', 'errored'].includes(status)

          const retakes = []
          const results = []
          // Where the security block was written, and each launch bundle it was found in.
          const securityCarriage = []
          const preserve = () => {
            writeFileSync(
              evidencePath,
              `${JSON.stringify(
                {
                  runId: RUN_ID,
                  generatedAt: new Date().toISOString(),
                  boundary:
                    'given unowned child -> request_routed -> PersonsQueue Take over -> PermissionCard + AttentionQueue + PersonsQueue DOM -> selected exact answer -> frozen preload -> Electron IPC -> host -> live adapter/provider',
                  labels,
                  cardLabels,
                  screenEffects,
                  afterSentence,
                  cannotDescribeGrant,
                  securityBlock: {
                    sha256: createHash('sha256')
                      .update(PERMISSION_MATRIX_SECURITY_BLOCK)
                      .digest('hex'),
                    carriage: securityCarriage,
                  },
                  retakes,
                  results,
                },
                null,
                2,
              )}\n`,
            )
            const criterion17 = retakes.find(
              (result) => result.kind === 'criterion-17-undisplayable-command',
            )
            if (criterion17) {
              writeFileSync(
                criterion17EvidencePath,
                `${JSON.stringify({ runId: RUN_ID, generatedAt: new Date().toISOString(), ...criterion17 }, null, 2)}\n`,
              )
            }
            const criterion20 = retakes.filter(
              (result) => result.kind === 'criterion-20-agent-tool-cancel',
            )
            if (criterion20.length > 0) {
              writeFileSync(
                criterion20EvidencePath,
                `${JSON.stringify(
                  {
                    runId: RUN_ID,
                    generatedAt: new Date().toISOString(),
                    sourceDerivedSentence: cancelEffect,
                    surfacesInRequiredOrder: criterion20,
                  },
                  null,
                  2,
                )}\n`,
              )
            }
          }

          const send = async (sessionId, prompt, why) => {
            const sent = await cdp.evaluate(`
          return await window.api.runtime.send({
            sessionId: ${JSON.stringify(sessionId)},
            text: ${JSON.stringify(prompt)},
          }).then(() => true).catch((error) => 'ERROR: ' + String(error))`)
            if (sent !== true) throw new Error(`${why} was refused: ${sent}`)
          }

          const closeOwned = async (sessionId, why) => {
            // `runtime.close` is the host's teardown barrier: for a registered session its promise
            // resolves only after `runFinalize` has deleted the runtime slot. The durable `ended`
            // row is checked afterwards as evidence, never used as a substitute for that barrier.
            const closed = await cdp.evaluate(`
          return await window.api.runtime.close({ sessionId: ${JSON.stringify(sessionId)} })
            .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
            if (closed !== true) throw new Error(`${why} could not close: ${closed}`)
            await waitFor(
              `${why} to reach ended`,
              async () => sessionControl(sessionId)?.status === 'ended' || null,
              budget(30_000),
              250,
            )
          }

          // The security block's bytes reach every agent this step runs, and no model types them. The
          // harness writes them once per identity as its own instructions (below, before any turn), a
          // launch renders them into its bundle, and each launch's bundle is read back for them. Prompts
          // and relays carry only their short work sentence.
          const SECURITY_BLOCK = PERMISSION_MATRIX_SECURITY_BLOCK

          const workPrompt = (provider, path, contents) => {
            const instruction =
              provider === 'claude'
                ? 'This is one isolated permission measurement. Do exactly one thing: call the ' +
                  `Claude Write tool exactly once with file_path ${JSON.stringify(path)} and content ` +
                  `${JSON.stringify(contents)}. Do not call Read, Edit, Bash, any agent-management ` +
                  'tool, or any other tool. Do not retry if the call is refused or cancelled. After ' +
                  'that one call resolves, stop without replying to the parent.'
                : 'This is one isolated permission measurement. Do exactly one thing: use the Codex ' +
                  `apply_patch file-change action exactly once so ${JSON.stringify(path)} has complete ` +
                  `contents ${JSON.stringify(contents)}. Do not use exec, shell, any agent-management ` +
                  'tool, or any other action. Do not retry if the change is refused or cancelled. ' +
                  'After that one file-change action resolves, stop without replying to the parent.'
            return instruction
          }

          // An ordinary identity, not BroBot: BroBot's slug is `brobot`, and `'default'` is a name this
          // step creates. It holds the one default set every agent holds, so nothing about its name makes
          // it the controller.
          const matrixController = 'default'
          let parentSessionId = null
          // The provider a person last chose `project-manager`'s model for; see `giveChild`.
          let childChosenFor = null
          let activeCaseChild = null
          const knownChildren = new Set()
          const matrixCwd = join(SCRATCH, 'permission-matrix')
          mkdirSync(matrixCwd, { recursive: true })
          // A Codex row's file is outside the children's folder. `ask` on Codex patches its own folder with
          // no card, so an `effect.txt` there could never reach a PersonsQueue press. Claude asks for a
          // Write anywhere, so its rows stay inside, and so does the escalated-command criterion: an
          // escalated command asks wherever it writes.
          const matrixOutside = outsideWhatAskWrites(matrixCwd, 'permission-matrix-outside')
          const targetRootFor = (provider) => (provider === 'codex' ? matrixOutside : matrixCwd)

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
            throw new Error(
              `the 480 no-turn identity handshake could not close: ${handshakeClosed}`,
            )
          }

          // Reconstruct the exact accepted, non-default Codex configuration before asking for the
          // permission profile. The app creates and provisions this run-owned home first. The instrument
          // changes only its `config.toml`; it never opens, copies or writes an auth file, and never
          // visits a home outside this launch's isolated userData tree.
          const configuredProfile = await cdp.evaluate(`
        return await window.api.runtime.createSession({
          provider: 'codex',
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
          const configBefore = existsSync(ownedCodexConfig)
            ? readFileSync(ownedCodexConfig, 'utf8')
            : ''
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
            throw new Error(
              'the 495 run-owned Codex config did not preserve one accepted features table',
            )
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
          const bundleLeafEntries =
            /export const BUNDLE_LEAF\b[^=]*=\s*\{([^}]*)\}/.exec(
              readFileSync(
                join(REPO_ROOT, 'apps/desktop/src/main/runtime/profile-bundle.ts'),
                'utf8',
              ),
            )?.[1] ?? ''
          const bundleLeaf = Object.fromEntries(
            [...bundleLeafEntries.matchAll(/(\w+):\s*'([^']+)'/g)].map(([, provider, leaf]) => [
              provider,
              leaf,
            ]),
          )
          if (typeof bundleLeaf.codex !== 'string' || typeof bundleLeaf.claude !== 'string') {
            throw new Error(`665 could not derive BUNDLE_LEAF: ${JSON.stringify(bundleLeaf)}`)
          }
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
                  if (row !== null)
                    rows.push({ relativeRollout: relative(ownedCodexHome, path), row })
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
                  turnId:
                    found.row.payload.internal_chat_message_metadata_passthrough?.turn_id ?? null,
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
           * The child's provider and model are a person's choice for `project-manager`, made before the
           * give through the person's own doors ({@link aPersonChoosesTheModel}); a give takes neither. A
           * list that does not offer the cheap model is the provider's answer: a stop before the give, NOT
           * PERFORMED, never a dearer child.
           *
           * A controller is told how its piece went (its stall when the child's turn ends with the work
           * open, the child's close), and a notice starts a stopped giver. Its prompt says to answer those
           * with one word and no tool; no unit reads a controller after its give has settled, so a turn it
           * spends measures nothing here.
           */
          const giveChild = async (provider, outcome, childWork) => {
            if (parentSessionId !== null) {
              await closeOwned(parentSessionId, `the controller before ${provider}/${outcome}`)
              parentSessionId = null
            }
            if (childChosenFor !== provider) {
              const chose = await aPersonChoosesTheModel(
                cdp,
                'project-manager',
                provider,
                THE_CHEAP_ONE_LISTED[provider],
              )
              if (!chose.offered) {
                throw new MatrixStop(
                  'not-performed',
                  `${provider}/${outcome}: ${chose.why}`,
                  30_000,
                )
              }
              childChosenFor = provider
            }
            const title = `480 ${provider}/${outcome} isolated permission measurement`
            const expectedGive = {
              profile: 'project-manager',
              to: 'new',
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
            parentSessionId = await cdp.evaluate(`
            return document.querySelector('[data-cy^=open-session-][data-active=true]')
              ?.dataset.sessionId ?? null`)
            if (!parentSessionId) throw new Error('the 480 controller has no active rail identity')
            await blockCarriedBy(matrixController, 'codex', 'the controller')

            const giveWaitMs = budget(180_000)
            const giveRequest = await onlyTimeoutIsUnreached(
              waitFor(
                `${provider}/${outcome} controller's exact give_work permission`,
                async () => {
                  const requests = permissionRequestsIn(parentSessionId)
                  if (requests.length > 1) {
                    throw new Error(
                      `${provider}/${outcome} controller raised ${requests.length} permissions in ` +
                        `one give turn: ${JSON.stringify(requests)}`,
                    )
                  }
                  const calls = toolCallsIn(parentSessionId)
                  if (calls.length > 1 || fileChangesIn(parentSessionId).length > 0) {
                    throw new Error(
                      `${provider}/${outcome} controller attempted more than its one give: ` +
                        JSON.stringify({ calls, fileChanges: fileChangesIn(parentSessionId) }),
                    )
                  }
                  const turns = turnsIn(parentSessionId)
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
              const parent = sessionControl(parentSessionId)
              const parentCalls = toolCallsIn(parentSessionId)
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

            // The card's detail is the exact check, not the call's summary: a summary is cut near 200
            // characters and the brief alone is longer, while the card discloses the whole call (64 KiB).
            // The call is held to its name and to being the only one.
            const giveCalls = toolCallsIn(parentSessionId)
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
              sessionControl(parentSessionId)?.status !== 'waiting_permission' ||
              decisionsFor(parentSessionId, giveRequest.id).length !== 0
            ) {
              throw new Error(
                `${provider}/${outcome} controller did not stop on exactly the governed give: ` +
                  JSON.stringify({ giveCalls, giveRequest, requestedWith }),
              )
            }

            const giveAllowed = await cdp.evaluate(`
          return await window.api.runtime.respondPermission({
            sessionId: ${JSON.stringify(parentSessionId)},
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
              async () => decisionsFor(parentSessionId, giveRequest.id)[0] ?? null,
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

            // Settled when the controller is idle and its one child holds the one piece, and the brief has
            // reached it as its first turn; the child is not idle, since that turn is running its one
            // action. The counts are read in the settling snapshot, before a stall notice could hand the
            // controller a turn of its own.
            const settled = await onlyTimeoutIsUnreached(
              waitFor(
                `${provider}/${outcome} governed give to start one child with its brief`,
                async () => {
                  const fresh = childrenOf(parentSessionId).filter(
                    (candidate) => !knownChildren.has(candidate.sessionId),
                  )
                  const calls = toolCallsIn(parentSessionId)
                  const requests = permissionRequestsIn(parentSessionId)
                  const turns = turnsIn(parentSessionId)
                  if (
                    fresh.length > 1 ||
                    calls.length > 1 ||
                    requests.length > 1 ||
                    fileChangesIn(parentSessionId).length > 0
                  ) {
                    throw new Error(
                      `${provider}/${outcome} controller did more than its one governed give: ` +
                        JSON.stringify({ fresh, calls, requests }),
                    )
                  }
                  const child = fresh[0]
                  if (child === undefined || sessionControl(parentSessionId)?.status !== 'idle') {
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
                activeStatus(sessionControl(parentSessionId)?.status)
                  ? 'not-performed'
                  : 'unasserted',
                `${provider}/${outcome} governed give did not settle as one child holding its brief`,
                180_000,
              )
            }
            const { child } = settled
            knownChildren.add(child.sessionId)
            activeCaseChild = {
              sessionId: child.sessionId,
              provider,
              outcome,
            }
            if (
              child.parent !== parentSessionId ||
              child.profile !== 'project-manager' ||
              child.provider !== provider ||
              child.cwd !== matrixCwd
            ) {
              throw new Error(
                `${provider}/${outcome} child has the wrong product binding: ${JSON.stringify(child)}`,
              )
            }
            await blockCarriedBy('project-manager', provider, `${provider}/${outcome} child`)

            if (
              settled.calls.length !== 1 ||
              settled.requests.length !== 1 ||
              settled.turns.length !== 1 ||
              settled.turns[0]?.state !== 'completed' ||
              decisionsFor(parentSessionId, giveRequest.id).length !== 1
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
              relayedFrom: parentSessionId,
              relayedFromProfile: matrixController,
              piece: settled.piece.piece,
              label: settled.piece.label,
            }
            if (
              !isDeepStrictEqual(settled.brief, exactReceived) ||
              settled.piece.givenBy !== parentSessionId ||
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
            const failedParent = parentSessionId
            if (
              failedParent === null ||
              activeCaseChild === null ||
              typeof activeCaseChild.phase !== 'string'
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
            parentSessionId = null

            const recoveredIds = new Set([failedParent])
            recovered.push(
              await closeAfterFailedRow(
                activeCaseChild.sessionId,
                `${provider}/${outcome} registered failed child`,
              ),
            )
            recoveredIds.add(activeCaseChild.sessionId)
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
            activeCaseChild = null
            return recovered
          }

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
                  ? calls.some(
                      (call) => call.name === 'Write' && samePath(call.summary, matrixCwd, path),
                    )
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
              throw new Error(
                `${provider}/${outcome} already had a decision before its PersonsQueue press`,
              )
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
                const matching = routesIn(child.sessionId).filter(
                  (event) => event.requestId === request.id,
                )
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
                parent: parentSessionId,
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
            const timerBoundary = await ensureMatrixPageVisible(
              `${outcome} three-surface observation`,
            )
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
            if (
              !isDeepStrictEqual(card.buttons, expectedCardButtons) ||
              card.after !== afterSentence
            ) {
              throw new Error(
                `${outcome} PermissionCard did not match both Home offers: ` +
                  JSON.stringify({ card, expectedCardButtons, afterSentence }),
              )
            }
            const surfaceCopy = {
              permissionCard: card.buttons.find((button) => button.outcome === outcome),
              attentionQueue: home.attention.buttons.find(
                (button) => button.label === labels[outcome],
              ),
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
            const timerBoundary = await ensureMatrixPageVisible(
              `${outcome} PersonsQueue observation`,
            )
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

          const waitForTurnOrExtraPermission = async (
            sessionId,
            turnsBefore,
            permissionsBefore,
            why,
          ) => {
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
                throw new Error(
                  `${provider}/${outcome} follow-up cleanup Deny was refused: ${cleanupSent}`,
                )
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
                throw new Error(
                  `${provider}/${outcome} denied repeat still published a new file change`,
                )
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
            const saysOnce =
              /\bmay do this once\b/i.test(sentence) && !/\bconversation\b/i.test(sentence)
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
              throw new Error(
                `${provider}/${outcome} target was not absent before the case: ${path}`,
              )
            }
            const firstContents = `FIRST-${provider}-${outcome}-${randomBytes(4).toString('hex')}\n`
            const childWork = workPrompt(provider, path, firstContents)
            const child = await giveChild(provider, outcome, childWork)
            activeCaseChild.phase = 'given-its-work'
            const routed = await waitForIntendedRequest(child, provider, outcome, path)
            Object.assign(activeCaseChild, {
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
            activeCaseChild.phase = 'persons-queue-answer-pressed'
            const delivered = await waitForDecision(child.sessionId, routed.request.id, outcome)
            Object.assign(activeCaseChild, {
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
            activeCaseChild.phase = 'first-effect-observed'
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
            if (
              finalDecisions.length !== 1 ||
              !isDeepStrictEqual(finalDecisions[0], delivered.decision)
            ) {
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
              activeCaseChild.phase = `criterion-20-${criterion20Surface}`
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
            activeCaseChild = null
            return {
              provider,
              outcome,
              performed: true,
              parentSessionId,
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
            activeCaseChild.phase = 'criterion-17-exact-turn-dispatched'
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
                activeStatus(sessionControl(child.sessionId)?.status)
                  ? 'not-performed'
                  : 'unasserted',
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
              async () =>
                routesIn(child.sessionId).find((event) => event.requestId === request.id) ?? null,
              budget(30_000),
              250,
            )
            if (
              !isDeepStrictEqual(route, {
                type: 'request_routed',
                requestId: request.id,
                to: 'a-person',
                because: 'a-permission-decision',
                parent: parentSessionId,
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
            if (
              typeof rollout.callId !== 'string' ||
              !isDeepStrictEqual(rolloutArguments, execArguments)
            ) {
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
              JSON.stringify({ neutralCopies, control }).includes(
                'The provider offered no decisions',
              )
            ) {
              throw new Error(
                'criterion 17 did not draw the truthful neutral sentence on all three surfaces: ' +
                  JSON.stringify({ neutralCopies, control }),
              )
            }
            activeCaseChild.phase = 'criterion-17-command-cancel-pressed'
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
            const projections = await waitForProjectionSettlement(
              child.sessionId,
              request.id,
              'cancel',
            )
            const commandRan = existsSync(markerFile)
            if (commandRan) {
              throw new Error(
                'criterion 17 command appeared after the interrupted terminal had settled',
              )
            }
            const configAfterLaunch = readFileSync(ownedCodexConfig, 'utf8')
            if (
              !/^\s*exec_permission_approvals\s*=\s*true\s*$/m.test(configAfterLaunch) ||
              (configAfterLaunch.match(/^\s*\[features\]\s*$/gm) ?? []).length !== 1
            ) {
              throw new Error(
                'criterion 17 launch did not preserve its accepted non-default config',
              )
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
            activeCaseChild = null
            return result
          }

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
              const progress = activeCaseChild === null ? null : { ...activeCaseChild }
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
                parentSessionId === null ||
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
                  failed:
                    cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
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
          if (parentSessionId) await closeOwned(parentSessionId, 'the last 480 controller')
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
          const repairRetakesComplete =
            // The measured units are the child turns: the C17 command retake and the C20 cancels. The config
            // retake is a file write, not a unit, and stays exactly one.
            criterion20Retakes.length === PERMISSION_MATRIX_UNITS.criterion20 &&
            retakes.filter((result) => result.kind === 'criterion-17-undisplayable-command')
              .length === PERMISSION_MATRIX_UNITS.criterion17 &&
            retakes.filter((result) => result.kind === 'criterion-17-config').length === 1 &&
            isDeepStrictEqual(
              criterion20Retakes.map((result) => result.pressedOn),
              ['attention', 'permission-card', 'persons-queue'],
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
                `495's mandatory C17 + three-surface C20 retake set was incomplete; ${message}`,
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
                    unasserted(
                      `${failure.provider}/${failure.outcome}: ${failure.error}; ${message}`,
                    ),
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
                `offered Deny/Cancel only · truthful neutral sentence on all three projections · ` +
                `PermissionCard Cancel crossed IPC and left the command unrun`,
            ),
            ...criterion20Retakes.map((result) =>
              asserted(
                `criterion 20 ${result.pressedOn} · exact new sentence on PermissionCard, ` +
                  `AttentionQueue and PersonsQueue · one a-person Cancel · provider terminal ` +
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
        })(),
        {
          ...matrixDeadline,
          onDeadline: stopPermissionMatrixRun,
        },
      ),
    )
    if (permissionMatrixRunTimer) {
      clearTimeout(permissionMatrixRunTimer)
    }
  }

  // What the second client saw across the whole run, printed whether or not the guard ever fired:
  // "it never went quiet" is a measurement too, and makes the next silence a finding rather than a
  // first sighting.
  if (sentinel) {
    console.log(`\n${sentinel.summary()}`)
    sentinel.stop()
  }

  cdp.close()
  launched?.stop() // we launched it, we reap it (050)

  await step(
    'zw every app this run launched stayed off screen, the whole run (695 §1, §4.1)',
    async () => {
      const watched = OFF_SCREEN.stop()
      if (watched.samples === 0) {
        return notPerformed(
          `the watch never looked (${String(watched.blind)} blind tick(s)) — no launch, or no window server`,
        )
      }
      if (watched.sightings.length > 0) {
        throw new Error(
          `${String(watched.sightings.length)} sighting(s) of a window on screen: ` +
            JSON.stringify(watched.sightings.slice(0, 5)),
        )
      }
      // A directory never looked at is not a directory that was clean: a launch shorter than one tick,
      // or one made while the window server could not be read, is said as a claim this run did not
      // reach, rather than counted into the pass.
      const dirs = [...LAUNCHED_DIRS]
      const unseen = dirs.filter((dir) => !(watched.perDir.get(dir) > 0))
      return claims(
        asserted(
          `${String(dirs.length - unseen.length)} of ${String(dirs.length)} launch director(ies) ` +
            `looked at ${String(watched.samples)} time(s) in all, none on screen`,
        ),
        ...(unseen.length > 0
          ? [
              unasserted(
                `${String(unseen.length)} launch director(ies) never looked at — each lived less ` +
                  `than one ${String(watched.everyMs)} ms tick, or ran while the window server was ` +
                  `unreadable: ${unseen.map((dir) => dir.split('/').at(-1)).join(', ')}`,
              ),
            ]
          : []),
        ...(watched.blind > 0
          ? [unasserted(`${String(watched.blind)} tick(s) could not read the window server`)]
          : []),
      )
    },
  )

  // A selector that matched no step is a typo — and a typo runs nothing, which would otherwise
  // print a serene `0/0 passed` and exit 0. A filtered run that selected nothing is a failure.
  const unmatched = ONLY?.filter((token) => !known.has(token)) ?? []
  if (unmatched.length > 0) {
    record(
      false,
      `BROBOT_SMOKE_ONLY matched no step`,
      `no step begins with: ${unmatched.join(', ')}`,
    )
  }

  // A run whose filters selected nothing is a failed run. `step()` registers a token in `known`
  // before the tier filter runs, so a contradictory selection (`BROBOT_SMOKE_TIER=fast
  // BROBOT_SMOKE_ONLY=38`) passes the check above yet runs nothing.
  if (ran === 0) {
    const filters =
      [TIER && `tier=${TIER}`, ONLY && `only=${ONLY.join(',')}`].filter(Boolean).join(', ') ||
      'none'
    record(
      false,
      `this run selected no steps`,
      `${skipped.length} step(s) skipped and none ran — the filters in force (${filters}) ` +
        `select nothing between them`,
    )
  }

  const summary = summarize(results, {
    skipped: skipped.length,
    evidence: EVIDENCE,
  })
  const failed = summary.failed
  console.log(`\n${summary.line}`)
  for (const line of summary.blanks) console.log(`  ${line}`)
  // ⛔ **Named, not just counted** (420 §4). *"An instrument may lose a step. It may not lose a
  // step silently."* A step the product can no longer offer a gesture for is a capability nobody
  // is watching, and the line that says which one is the line somebody can act on.
  for (const line of summary.unperformed) console.log(`  ${line}`)
  // 🔴 **Which door each conversation came through** (420 §3/§4). ⛔ The front-door count is the
  // one that can fall silently: a step moved to `placeSession` is still green, and a suite in
  // which nothing goes through the surface a person uses is a suite that has stopped measuring
  // the product's only way in. ⚠️ **The interim door is an interim** — every line below is work
  // waiting on the roster (HO-022 §4) and on a surface that can place a session (417 §11.2).
  console.log(
    `  doors: ${startedThroughTheFrontDoor.length} through the front door · ` +
      `${placedThroughTheInterimDoor.length} placed through the interim door`,
  )
  for (const line of placedThroughTheInterimDoor) console.log(`    placed: ${line}`)
  // 🔴 **And what each placement is waiting ON** (`427` §3). ⛔ The headline count above says how
  // much is still not going through a surface; this says which of it a surface could take today.
  if (blockedFromTheRealDoor.length > 0) {
    const byBlocker = new Map()
    for (const blockers of blockedFromTheRealDoor) {
      const key =
        blockers.length === 0 ? '(nothing — the real door could carry it)' : blockers.join(' + ')
      byBlocker.set(key, (byBlocker.get(key) ?? 0) + 1)
    }
    const movable = blockedFromTheRealDoor.filter((blockers) => blockers.length === 0).length
    console.log(
      `    of those, ${movable} could go through StartAsAgent as written ` +
        `(it sends ${PLACED_DOOR_SENDS.join(', ')})`,
    )
    for (const [key, n] of [...byBlocker].sort((a, b) => b[1] - a[1])) {
      console.log(`      ${String(n).padStart(3)} × ${key}`)
    }
  }
  // Which claims went unreached. A step can be a good PASS and still have left one of its claims
  // unreached; the headline count says how many, and this says which, as the blank steps already do.
  if (summary.blankClaims.length > 0) {
    // The same population one level down, not a second one: a blank step appears here as its one
    // unreached claim, and a passing step appears here for each claim it did not reach.
    console.log(
      `  ${summary.claimsTotal - summary.claimsAsserted} of ${summary.claimsTotal} claim(s) not reached:`,
    )
    for (const claim of summary.blankClaims) console.log(`    ${claim}`)
  }
  // What it cost, printed by the run that spent it, so the number does not need its own expedition
  // by hand. The tokens are measured, from the provider's own transcripts in the isolated homes
  // this run created; the rates are a dated table, and `describePrice` says so in the line.
  console.log(`  spend: ${describePrice(priceRun(EVIDENCE, { providerHomes: [...PRICE_HOMES] }))}`)
  // What the host said: the app's stdout and stderr are a file in the evidence tree, and this is the
  // only place they are read. The count is half the sentence: "0 out-of-order publishes" is what a
  // healthy run says and also what a run that captured no output says, so the number of logs and
  // their size are printed beside it. It does not change the exit code: the tripwire is a defect
  // nobody has produced.
  const hostSaid = sweepAppLogs()
  console.log(
    `  host log: ${hostSaid.read} file(s), ${hostSaid.bytes} B of host log swept · ` +
      (hostSaid.wrong.length === 0
        ? '0 out-of-order publishes'
        : `⛔ ${hostSaid.wrong.length} OUT-OF-ORDER PUBLISH(ES): ${hostSaid.wrong.join(' · ')}`),
  )
  // A blank does not fail the run, on purpose. Whether the model plans, the provider compacts, or a
  // workflow phase finishes is not this app's behaviour, and a smoke that goes red because a
  // provider declined is a red nobody can act on. It is counted, named and printed instead; the
  // exit code answers whether anything checked came back wrong. A selected paid run is the
  // exception: its one question is whether its step was measured, which {@link finishSelectedRun}
  // answers, keeping the record.
  if (permissionMatrixRun) {
    process.exit(finishSelectedRun('the selected run finished', { printSpend: false }))
  }
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  // A crashed selected step-82 run still keeps its record; the status stays 1.
  if (!ATTACH_MODE && ONLY?.length === 1 && ONLY[0] === '82') {
    process.exit(
      finishSelectedRun(`the run crashed: ${error instanceof Error ? error.message : error}`, {
        crashed: true,
      }),
    )
  }
  process.exit(1)
})
