/**
 * What a person does in the window during a UI live smoke run: cards, tabs, sheets and the reopen
 * list.
 */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import { isDeepStrictEqual } from 'node:util'
import { whatTheFrontDoorCannotCarry } from '../lib/front-door.mjs'
import { placedDoorSends } from '../lib/app-source.mjs'
import { waitFor } from './waits.mjs'
import { CLICK } from './page-scripts.mjs'

/**
 * Click a control once it is on the page. The rail's controls are the first thing a step touches
 * after a reload, and `CLICK` throws the instant the element is missing — so a step that arrives a
 * few hundred ms before Vue mounts fails claiming the control does not exist, and every step after
 * it fails against a page that is still blank. Waiting first makes "not there" mean not there.
 */
async function clickWhenReady(cdp, cy) {
  await waitFor(
    `[data-cy=${cy}]`,
    async () => await cdp.evaluate(`return Boolean(document.querySelector('[data-cy="${cy}"]'))`),
    15_000,
  )
  await cdp.evaluate(CLICK(cy))
}

/** Change the confirmed mode with the switch in the Open tab. */
async function pressApproval(cdp) {
  await ensureTab(cdp, 'open')
  await clickWhenReady(cdp, 'card-approval')
}

/**
 * Stop the conversation that is on screen, through the host's own close door: the `End conversation`
 * button is gone (a conversation is one view whatever its process is doing, and a message sent to a
 * stopped one continues it), so a step that needs a stopped conversation uses
 * `window.api.runtime.close`, as the quit's teardown does, on the conversation the rail says is on
 * screen. One helper rather than a door at every call site. It does not wait for the close to land; a
 * step that reloads or reopens next takes {@link endTheConversationAndWait}.
 *
 * @returns {Promise<string>} the id of the conversation it is stopping.
 */
async function endTheConversation(cdp) {
  const closing = await cdp.evaluate(
    `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
  )
  if (!closing) throw new Error('no conversation is on screen, so there is nothing to stop')
  await cdp.evaluate(
    `void window.api.runtime.close({ sessionId: ${JSON.stringify(closing)} }).catch(() => {})
    return true`,
  )
  return closing
}

/**
 * Stop the conversation that is on screen and return once the stop has landed, for a step that
 * reloads or reopens next. {@link endTheConversation} leaves the close in flight, and a reload then
 * tore the page down inside it and burst closes of every other conversation over the reopen list
 * while the step read it once.
 *
 * "Landed" is the host's list saying nothing runs it (`running: 'not-running'`, both halves, because
 * a Claude conversation its provider never named is on the second): a stopped conversation keeps its
 * rail row, and the window draws nothing about the process, so only the host can say. Read by value
 * off the list, so the tab-flow walk never meets a hook built in the page. A sibling rather than the
 * wait moved into {@link endTheConversation}: steps that wait for the ending themselves keep the
 * helper they have.
 *
 * @returns {Promise<string>} the id of the conversation it closed — a reopen needs it.
 */
async function endTheConversationAndWait(cdp) {
  const closing = await cdp.evaluate(
    `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
  )
  if (!closing) throw new Error('no conversation is active, so there is nothing to close')
  await endTheConversation(cdp)
  await waitFor(
    `${closing} to finish closing`,
    async () =>
      await cdp.evaluate(`
        const rows = [
          ...(await window.api.runtime.listResumable()),
          ...(await window.api.runtime.listUnresumable()),
        ]
        return rows.some(
          (row) => row.sessionId === ${JSON.stringify(closing)} && row.running === 'not-running',
        )`),
    30_000,
  )
  return closing
}

/**
 * Write the security block as each live identity's own instructions, through the person's door, and
 * read it back byte-equal, so every later launch of those identities renders it into its bundle and
 * no model transcribes it.
 *
 * `instructAgent` answers `null` for a slug with no identity row, and a launch composes the newest
 * rules into its bundle (`WHEN_SAVED_RULES_APPLY`): call this after the identities' no-turn
 * handshakes and before any provider turn. Each identity must have had no instructions before
 * (`versions: 1`), so the run renders exactly these bytes.
 */
async function carrySecurityBlock(cdp, identities, block) {
  const carrier = await cdp.evaluate(`
    const block = ${JSON.stringify(block)}
    const answers = []
    for (const profileId of ${JSON.stringify(identities)}) {
      const saved = await window.api.runtime.instructAgent({ profileId, text: block })
        .catch((error) => ({ error: String(error) }))
      const read = await window.api.runtime.agentInstructions({ profileId })
      const newest = read.own.versions[0] ?? null
      answers.push({
        profileId,
        saved: saved === null || saved.error ? saved : saved.own.versions.length,
        versions: read.own.versions.length,
        byteEqual: newest?.text === block,
        whoWroteIt: newest?.whoWroteIt ?? null,
      })
    }
    return answers`)
  const expected = identities.map((profileId) => ({
    profileId,
    saved: 1,
    versions: 1,
    byteEqual: true,
    whoWroteIt: 'a-person',
  }))
  if (!isDeepStrictEqual(carrier, expected)) {
    throw new Error(
      `the security block could not be written as ${JSON.stringify(identities)}'s own ` +
        `instructions: ${JSON.stringify(carrier)}`,
    )
  }
  return carrier
}

/**
 * A person's model choice for an agent, made through the person's own doors: the list the provider
 * itself offers (`modelList`: its provider's rows, never a model a person added), then the save
 * (`setAgentModelAndEffort`), read back from its answer.
 *
 * A give takes no provider, model or mode: the conversation it starts runs on what a person chose for
 * that agent, else the agent's own provider, else the giver's, and on the provider's default model
 * when nobody chose one. So a step whose give pays for a first turn chooses the cheap model first.
 *
 * The provider's list decides: a model it does not offer, or a list it would not give, returns
 * `{ offered: false, why }` for the caller to report as not performed, never a dearer model spent in
 * silence. A save the app refuses for a model its list offered is the app contradicting itself, and
 * throws.
 */
async function aPersonChoosesTheModel(cdp, profileId, provider, model) {
  const listed = await cdp.evaluate(`
    return await window.api.runtime.modelList({ provider: ${JSON.stringify(provider)}, profileId: ${JSON.stringify(profileId)} })
      .then((list) => list.notAsked === null
        ? list.models.filter((one) => one.addedBy === 'the-provider').map((one) => one.id)
        : 'UNLISTED: ' + list.notAsked.reason)
      .catch((error) => 'ERROR: ' + String(error))`)
  if (!Array.isArray(listed) || !listed.includes(model)) {
    return {
      offered: false,
      why: `${provider}'s list for ${profileId} does not offer ${model}: ${JSON.stringify(listed)}`,
    }
  }
  const saved = await cdp.evaluate(`
    return await window.api.runtime.setAgentModelAndEffort({
      profileId: ${JSON.stringify(profileId)},
      provider: ${JSON.stringify(provider)},
      model: ${JSON.stringify(model)},
      effort: null,
    }).then((saved) => saved.ok ? saved.choice : 'REFUSED: ' + JSON.stringify(saved))
      .catch((error) => 'ERROR: ' + String(error))`)
  if (saved?.provider !== provider || saved?.model !== model) {
    throw new Error(
      `a person's choice of ${provider} ${model} for ${profileId}, which its list offers, was ` +
        `not saved: ${JSON.stringify(saved)}`,
    )
  }
  return { offered: true }
}

/**
 * Open the new-conversation surface. The composer is the ONE way a session starts — there is no
 * create button and no disclosure.
 *
 * 🔴 **`417` removed every control this file used to fill** (HO-022 §2): *"Opening a new
 * conversation opens a conversation with BroBot. That is all."* The readiness gate used to wait on
 * `provider-select`, which no longer exists, so every step that came through here burned its whole
 * 30 s budget and then failed with a message about the app rather than about itself. ⚠️ **It waits
 * on the composer now** — the one thing the surface still has — so a step that needs a control
 * fails immediately, by name, at {@link refuseWhatTheFrontDoorCannotAsk}.
 */
async function openLauncher(cdp) {
  const shown = `return Boolean(document.querySelector('[data-cy=new-conversation-surface] [data-cy=prompt-input]'))`
  if (await cdp.evaluate(shown)) return
  await clickWhenReady(cdp, 'new-conversation')
  // ⚠️ 30 s, not 10 (093). Coming here straight out of a conversation TEARDOWN — step 51 closes and
  // reopens one — it does not make 10 s on a loaded machine. Measured: `timed out waiting for the
  // new-conversation surface` in sequence, and the same step green in isolation. This is a wait
  // budget rather than an assertion, so lengthening it removes a false red without softening a
  // claim; a launcher that genuinely never appears still fails, thirty seconds later.
  await waitFor('the new-conversation composer', async () => await cdp.evaluate(shown), 30_000)
}

/**
 * 🔴 **What the front door cannot be asked for, and what to use instead** (`420` §4, from `417`).
 *
 * ⛔ **`417` did not take a control away; it took a CAPABILITY away.** The front door sends exactly
 * `{ provider: <the app frame's default>, profileId: DEFAULT_PROFILE_ID, approvalMode: 'ask' }` and there is
 * no other surface in the product that creates a session — `417 §2` measured it. So a step that
 * needs Claude, a named profile, a planted folder, a launch-time model, a reasoning rung, plan mode
 * or yolo is asking for a shape **no gesture a person can make can express**.
 *
 * ⚑ **`417` left this as a refusal, which was right for a dispatch that owned only the renderer.**
 * `420` owns the instruments, and a refusal is not an instrument: fifty-four steps threw here and
 * the run reported a wall of FAILs about an app that is working exactly as ruled. This function
 * survives as the GUARD on {@link startSession} — the front door still cannot be asked for these —
 * and every field it names now has exactly one of three answers, which is `420` §4:
 *
 *  1. ⚑ **a live control carries it** → drive that, after the launch ({@link ensureTab} + the
 *     drawer's `controls` tab). `model`, `reasoningEffort` and the approval mode are all here.
 *  2. ⚠️ **only a placement carries it** → {@link placeSession}, the INTERIM door, named as an
 *     interim and counted apart in the run's headline.
 *  3. 🔴 **the control WAS the subject** → the step returns `notPerformed(…)` and the capability
 *     goes in the response as a finding. Steps `13`, `45`, `46`, `56` and `72` are those.
 *
 * ⛔ **Do not answer it by re-adding a picker** — `417` and `420` §6 were both told to report the
 * gap rather than work around it. It is answered by the roster (HO-022 §4) and by a surface that
 * can place a session (`417` §11.2), and this list is what those surfaces owe this suite.
 */

function refuseWhatTheFrontDoorCannotAsk(asked) {
  const named = whatTheFrontDoorCannotCarry(asked)
  if (named.length === 0) return
  throw new Error(
    `⛔ startSession is the FRONT DOOR and it cannot be asked for ${named.join(', ')} — ` +
      `417 removed those controls (HO-022 §2). Either drive the live control in the drawer after ` +
      `the launch, or place the conversation with placeSession() and say in the step WHICH field ` +
      `forced it. There is no third option that is honest.`,
  )
}

/**
 * Every step that had to use the interim door, and what forced it — printed with the headline.
 *
 * ⛔ **A count, not a feeling.** `420` §0: *"An instrument that runs green while measuring less is
 * worse than one that is red."* The front-door steps and the placed steps are both green and they
 * are not the same evidence, so the run says how many of each it got and which fields are doing it.
 */
const placedThroughTheInterimDoor = []

/**
 * 🔴 **What the REAL placed door sends, read out of `NewConversation.vue`** (`427` §3).
 *
 * ⚑ Read once, at load, so a component this file can no longer parse is a stop before the first
 * launch rather than a wrong number in the summary forty minutes later.
 */
const PLACED_DOOR_SENDS = placedDoorSends()

/**
 * Which placements are waiting on a surface and which on nothing. Derived from the payloads, not
 * from the `forced` prose, which names only the clause its author led with.
 *
 * A placement with an empty blocker list is one a person could make today. The rest are grouped by
 * what holds them: `model`, `planMode`, `reasoningEffort` and `approvalMode: 'auto'` have no
 * launch-time control on either door (every live control is queued for the next message). `cwd` is
 * not among them: the placed door sends the folder a person chose.
 */
const blockedFromTheRealDoor = []

/** Every step that really went through the front door; this must not quietly fall to nothing. */
const startedThroughTheFrontDoor = []

/**
 * The conversation on screen and the provider its rail row names. Read off the rail's
 * `small[data-standing]` status line, whose text begins with the provider (`SideRail.vue`:
 * `row.record.meta?.provider · row.word`), so a step states its premise from the screen before it
 * measures, and a failed premise reads as the instrument's red rather than a missing feature.
 *
 * @returns {Promise<{ sessionId: string | null, rail: string } | null>} null when the rail has no
 *   conversation selected.
 */
async function conversationOnScreen(cdp) {
  return await cdp.evaluate(`
    const row = document.querySelector('[data-cy^=open-session-][data-active=true]')
    if (!row) return null
    return {
      sessionId: row.dataset.sessionId ?? null,
      rail: row.querySelector('small[data-standing]')?.textContent.trim() ?? '',
    }`)
}

/**
 * Put the drawer on a tab, opening it first if it is shut.
 *
 * Only one tab's body is on screen at a time, so a step must name the tab it wants rather than
 * inherit whatever the last step left. Openness and tab are remembered per machine, so neither can
 * be assumed at the start of a run.
 */
async function ensureTab(cdp, tab) {
  // A sheet covers the strip (the agent's instructions sit on the overlay layer, a fixed `inset: 0`
  // `aria-modal` layer with a focus trap), so it is dismissed first; otherwise a tab click would hit
  // the backdrop and read as "the tab would not select". Done here, not at the call sites.
  await closeAnySheet(cdp)
  const on = `
    const strip = document.querySelector('[data-cy=drawer-tabs]')
    if (!strip) return 'shut'
    return document.querySelector('[data-cy=drawer-tab-${tab}]')?.dataset.active === 'true'
  `
  if ((await cdp.evaluate(on)) === 'shut') {
    /**
     * "Shut" and "no conversation yet" look identical from here. `startSession` returns the moment it
     * presses send, while the app is still on the launcher, which has no drawer or toggle. So wait for
     * the host first and retry the toggle: otherwise the click lands on a pane being replaced and
     * reads as `timed out waiting for the drawer`.
     */
    await waitFor(
      'a conversation that can host a drawer',
      async () =>
        await cdp.evaluate(
          `return Boolean(document.querySelector('[data-cy=toggle-session-panel]'))`,
        ),
      60_000,
    )
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await clickWhenReady(cdp, 'toggle-session-panel')
      try {
        await waitFor('the drawer', async () => (await cdp.evaluate(on)) !== 'shut', 10_000)
        break
      } catch (error) {
        // Three tries, then the real error: a drawer that will not open after three presses is a
        // finding, not a race.
        if (attempt === 2) throw error
      }
    }
  }
  if ((await cdp.evaluate(on)) === true) return
  await clickWhenReady(cdp, `drawer-tab-${tab}`)
  await waitFor(`the ${tab} tab`, async () => (await cdp.evaluate(on)) === true, 10_000)
}

/** The paths, the config and the ref — the Info tab since 080, the header's debug strip before. */
/**
 * ⛔ **Dismiss whatever sheet is up, and say nothing when there is none.**
 *
 * ⚑ **Pressing the ✕ rather than sending Escape**, because the ✕ is the affordance a person has and
 * a step that only ever exercised the keyboard would leave the drawn control unproven.
 */
async function closeAnySheet(cdp) {
  const up = await cdp.evaluate(
    `return Boolean(document.querySelector('[data-cy=overlay-host] [data-cy=close-overlay]'))`,
  )
  if (up !== true) return
  await cdp.evaluate(CLICK('close-overlay'))
  await waitFor(
    'the sheet to close',
    async () =>
      (await cdp.evaluate(`return Boolean(document.querySelector('[data-cy=overlay-host]'))`)) ===
      false,
    10_000,
  )
}

async function ensureToldOpen(cdp) {
  await ensureInfoOpen(cdp)
  await clickWhenReady(cdp, 'told-index')
  await waitFor(
    'the shared instructions reader',
    async () =>
      await cdp.evaluate(`return Boolean(document.querySelector('[data-cy=input-popup]'))`),
    10_000,
  )
}

async function openLaunchRecord(cdp) {
  await waitFor(
    'the instructions request tabs',
    async () =>
      await cdp.evaluate(`
      const tab = document.querySelector('[role=tab][data-position=system-prompt], [role=tab][data-position=files-and-folder]')
      if (!tab) return false
      tab.click()
      return true`),
    30_000,
  )
  await waitFor(
    'the launch record in the instructions reader',
    async () =>
      await cdp.evaluate(`
      const record = document.querySelector('[data-cy=input-launch-evidence]')
      if (!record) return false
      record.open = true
      return true`),
    10_000,
  )
}

async function readLaunchFile(cdp, kind, index = 0) {
  return await cdp.evaluate(`
    const record = document.querySelector('[data-cy=input-launch-evidence]')
    if (!record || !record.open) throw new Error('the launch record is closed')
    const rows = [...record.querySelectorAll('[data-kind]')]
      .filter((row) => row.dataset.kind === ${JSON.stringify(kind)})
    const row = rows[${index}]
    if (!row) throw new Error('the launch record has no matching file')
    row.open = true
    const norm = (el) => el?.textContent.replace(/\\s+/g, ' ').trim() ?? null
    const content = {
      label: norm(row.querySelector('[data-cy=told-block-label]')),
      path: norm(row.querySelector('[data-cy=told-block-path]')),
      link: norm(row.querySelector('[data-cy=told-block-link]')),
      body: norm(row.querySelector('[data-cy=document-body]'))?.slice(0, 4000) ?? null,
    }
    row.open = false
    return content`)
}

async function ensureInfoOpen(cdp) {
  await ensureTab(cdp, 'info')
  await waitFor(
    'the paths',
    async () =>
      await cdp.evaluate(`return Boolean(document.querySelector('[data-cy=session-cwd]'))`),
    10_000,
  )
}

/** Normal UI and its persisted page are observed separately; neither requires a debug view. */
async function ensureHistoryAvailable(cdp) {
  await waitFor(
    'the normal transcript history',
    async () =>
      await cdp.evaluate(`
    return (${ACTIVE_TRANSCRIPT_HISTORY}) !== null`),
    10_000,
  )
}

async function recordedEventsOf(cdp, type) {
  return await cdp.evaluate(`
    const history = ${ACTIVE_TRANSCRIPT_HISTORY}
    if (!history) throw new Error('No normal conversation is selected for the history read.')
    return history.entries.filter((entry) => entry.event.type === ${JSON.stringify(type)})`)
}

async function ledgerReach(cdp) {
  return await cdp.evaluate(`
    const history = ${ACTIVE_TRANSCRIPT_HISTORY}
    if (!history) throw new Error('No normal conversation is selected for the page-boundary read.')
    return { whole: !history.hasOlder, from: history.from,
      hasOlder: history.hasOlder, shown: history.entries.length }`)
}

/**
 * Refuse to conclude anything from a silence read off a window. RED, not blank: this is a positive
 * control, and a blank would hide the one reason nobody would think to look for.
 */
async function refuseIfLedgerWindowed(cdp, what) {
  const reach = await ledgerReach(cdp)
  if (reach.whole) return reach
  throw new Error(
    `The normal transcript's persisted page is partial: ${reach.shown} events from ` +
      `ordinal ${reach.from}, hasOlder=${reach.hasOlder}. Cannot conclude ${what} from a partial page.`,
  )
}

/** Every tool the ledger says the model called, by name. */
async function toolCallsRecorded(cdp) {
  return (await recordedEventsOf(cdp, 'tool_call'))
    .map((entry) => entry.event.name)
    .filter((name) => name !== '')
}

/**
 * The frames the wire erased this session, by their original type; omit the type to count all.
 *
 * Needed beside `toolCallsRecorded`: an erased frame becomes an `unknown` and leaves `tool_call` on
 * both surfaces, so it looks exactly like a quiet model. Anchored on our `DEGRADED_LABEL_PREFIX`; a
 * label containing the separator can match falsely, which only gives a false red. Erasures that lost
 * their name ({@link DEGRADED_UNNAMED}) count for every type. No shipped adapter produces one, so a
 * red is an adapter regression.
 */
async function framesErased(cdp, type) {
  return (await recordedEventsOf(cdp, 'unknown')).filter(
    ({ event }) =>
      event.label === 'degraded:<unnamed>' ||
      (type === undefined
        ? event.label?.startsWith('degraded:')
        : event.label === `degraded:${type}`),
  )
}

/**
 * Refuse to conclude from a silence the wire may have caused. Called before the conclusion: the
 * steps that read a model's quiet off an empty tool list ask this first and go RED with the rows,
 * since an erased frame makes that silence no evidence about the model.
 */
async function refuseIfFramesErased(cdp, what, type = 'tool_call') {
  const erased = await framesErased(cdp, type)
  if (erased.length > 0) {
    throw new Error(
      `${erased.length} ${type} frame(s) were ERASED at the wire boundary, so ${what} is not ` +
        `evidence about the model (235). Rows: ${erased.join(' | ')}`,
    )
  }
}

/**
 * Open the Library before reading recorded rows or using their import and export actions.
 */
async function openReopenList(cdp) {
  const shown = `return Boolean(document.querySelector('[data-cy=session-library]'))`
  if (await cdp.evaluate(shown)) return
  await clickWhenReady(cdp, 'rail-sessions')
  await waitFor('the Sessions page', async () => await cdp.evaluate(shown), 15_000)
}

/**
 * One conversation's row in the reopen list, waited for (never read once), and its press pressed.
 *
 * Open takes a recorded conversation to its full view. Wait for the matching id, directory and
 * Open control, then find and press the control in one evaluate so a refresh cannot split them.
 *
 * @returns {Promise<string>} the id whose Open was pressed.
 */
async function resumeFromTheReopenList(cdp, sessionId, cwd, what) {
  await openReopenList(cdp)
  const id = JSON.stringify(sessionId)
  const folder = JSON.stringify(cwd)
  const row = await waitFor(
    what,
    async () =>
      await cdp.evaluate(`
        const hit = [...document.querySelectorAll('[data-recorded-status]')].find(
          (r) =>
            r.dataset.sessionId === ${id} &&
            (r.innerText || '').includes(${folder}) &&
            r.querySelector('button[data-cy^=sessions-open-], button[data-cy^=library-read-]'),
        )
        return hit ? hit.dataset.sessionId : null`),
    30_000,
  ).catch(async (error) => {
    const list = await cdp
      .evaluate(
        `
        const section = document.querySelector('[data-cy=session-library]')
        const rows = [...document.querySelectorAll('[data-recorded-status]')]
        const mine = rows.find((r) => r.dataset.sessionId === ${id})
        return {
          section: Boolean(section),
          looking: [...(section?.querySelectorAll('p') ?? [])]
            .some((p) => p.textContent.trim().startsWith('Reading')),
          error: document.querySelector('[data-cy=resumable-error]')?.textContent?.trim() ?? null,
          empty: Boolean(document.querySelector('[data-cy=library-empty]')),
          rows: rows.length,
          mine: mine
            ? {
                cwd: (mine.innerText || '').includes(${folder}),
                open: Boolean(mine.querySelector('button[data-cy^=sessions-open-], button[data-cy^=library-read-]')),
              }
            : null,
        }`,
      )
      .catch((unread) => `unreadable: ${unread instanceof Error ? unread.message : String(unread)}`)
    throw new Error(`${error.message} — the reopen list: ${JSON.stringify(list)}`)
  })
  await waitFor(
    `the Open of ${sessionId} to be pressed`,
    async () =>
      await cdp.evaluate(`
        // ⚑ A prefix scan compared by value, never a selector built from the id — the tab-flow walk
        // refuses a hook name made at runtime (704's run of step 62 went red on exactly that).
        const match = [...document.querySelectorAll('[data-cy=library-rows] [data-session-id]')]
          .find((entry) => entry.dataset.sessionId === ${JSON.stringify(row)})
        const button = match?.querySelector('button[data-cy^=sessions-open-], button[data-cy^=library-read-]')
        if (!button || button.disabled) return false
        button.click()
        return true`),
    15_000,
  )
  return row
}

export {
  placedThroughTheInterimDoor,
  blockedFromTheRealDoor,
  PLACED_DOOR_SENDS,
  openLauncher,
  refuseWhatTheFrontDoorCannotAsk,
  startedThroughTheFrontDoor,
  carrySecurityBlock,
  aPersonChoosesTheModel,
  clickWhenReady,
  ensureHistoryAvailable,
  ensureInfoOpen,
  ensureTab,
  pressApproval,
  recordedEventsOf,
  refuseIfLedgerWindowed,
  refuseIfFramesErased,
  endTheConversation,
  openReopenList,
  framesErased,
  conversationOnScreen,
  endTheConversationAndWait,
  resumeFromTheReopenList,
  toolCallsRecorded,
  ensureToldOpen,
  openLaunchRecord,
  readLaunchFile,
  ledgerReach,
}
