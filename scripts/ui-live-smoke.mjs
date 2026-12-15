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
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describePrice, priceRun } from './lib/smoke-price.mjs'
import { KEPT_MARK } from './lib/smoke-run.mjs'
import {
  whatIsNotPlaceable,
  whatThePlacedDoorCannotCarry,
  withItsConnectionAndModel,
} from './lib/front-door.mjs'
import { profileHome, nativeDelegationTools } from './lib/app-source.mjs'
import { claims, asserted, unasserted, notPerformed, summarize } from './lib/smoke-verdicts.mjs'
import { SESSION_ID_SHAPE } from './lib/turn-query.mjs'
import { assertPortNotShared, assertPortOwnedByTree } from './lib/smoke-target.mjs'
import { assertListenerRunsOn, attachedLaneApp } from './lib/attached-lane-app.mjs'
import {
  ATTACH_MODE,
  ATTACH_USER_DATA,
  LANE_TEST_ROOT,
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
  TIER,
  THE_CHEAP_ONE_LISTED,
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
import { step82 } from './ui-live-smoke/step-82.mjs'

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

/**
 * Step 82 alone runs against an app it launched, or against an open lane app it is told the data
 * folder of.
 */
const PERMISSION_MATRIX_SELECTED =
  (!ATTACH_MODE || ATTACH_USER_DATA !== '') && ONLY?.length === 1 && ONLY[0] === '82'

async function main() {
  const awake = keepDisplayAwake()
  const permissionMatrixRun = PERMISSION_MATRIX_SELECTED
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
      ? permissionMatrixRun
        ? attachedLaneApp({
            port: PORT,
            userDataDir: ATTACH_USER_DATA,
            laneRoot: LANE_TEST_ROOT,
          })
        : null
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
  const owner = assertPortOwnedByTree({ port: PORT, repoRoot: launched?.ownerRoot ?? REPO_ROOT })
  if (launched?.attached === true) assertListenerRunsOn(launched, owner.pid)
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
      return await window.api.runtime.createSession(${JSON.stringify(
        withItsConnectionAndModel({ approvalMode: 'ask', ...placement }),
      )}).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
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
          connectionId: 'codex:sign-in',
          model: ${JSON.stringify(THE_CHEAP_ONE_LISTED.codex)},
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

  if (ATTACH_MODE && !permissionMatrixRun) {
    skip(
      PERMISSION_MATRIX_STEP,
      'the matrix creates one controller plus up to eleven measured children and reads their ledgers; ' +
        'it does that only in an app it launched, or in an open lane test app named by ' +
        'BROBOT_ATTACH_USER_DATA with BROBOT_SMOKE_ONLY=82, never in any other attached app',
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
        step82({ cdp, launched, placeSession, matrixDeadline, stopPermissionMatrixRun }),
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
  if (PERMISSION_MATRIX_SELECTED) {
    process.exit(
      finishSelectedRun(`the run crashed: ${error instanceof Error ? error.message : error}`, {
        crashed: true,
      }),
    )
  }
  process.exit(1)
})
