/**
 * UI live smoke steps 11h to 12: a staged path changed underneath, and two conversations at once.
 */

import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  existsSync,
  readFileSync,
  realpathSync,
} from 'node:fs'
import { bundledCodexBinary } from '../lib/bundled-codex.mjs'
import { join } from 'node:path'
import { claims, asserted, unasserted } from '../lib/smoke-verdicts.mjs'
import { SESSION_ID_SHAPE, rolloutReasoningSummary } from '../lib/turn-query.mjs'
import { SCRATCH, CHEAP_CLAUDE, EVIDENCE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { providerChildren, ourDescendants } from './app-launch.mjs'
import { SET_VALUE, CLICK, crossSurfaceBits } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  ensureInfoOpen,
  recordedEventsOf,
  refuseIfLedgerWindowed,
  framesErased,
  endTheConversation,
} from './window-gestures.mjs'
import { queryDatabase, codexRolloutOf } from './provider-records.mjs'

export async function stepsFrom11hTo12({
  placeSession,
  cdp,
  watchTurn,
  snapshot,
  waitForTurnEnd,
  owner,
}) {
  await step('11h a staged path CHANGED underneath, before the press (232 §1)', async () => {
    /**
     * Stage a real drop, then replace its in-cwd file with a symlink pointing outside before send. The
     * unchanged renderer chip must not let main describe the replacement as the file the person handed
     * over. This run owns both files; the simulated secret is scratch test data and is not read.
     */
    const cwd = join(SCRATCH, 'promise-cwd')
    const away = join(SCRATCH, 'promise-away')
    mkdirSync(cwd, { recursive: true })
    mkdirSync(away, { recursive: true })
    const staged = join(cwd, 'report.txt')
    const secret = join(away, 'not-yours.txt')
    writeFileSync(staged, 'the quarterly numbers\n')
    writeFileSync(secret, 'a file the person never chose\n')

    const opening = await placeSession(cdp, {
      forced:
        'cwd — the staged file must sit INSIDE the conversation’s folder and the swap target outside it (+ provider: claude, model, approvalMode: auto)',
      provider: 'claude',
      cwd,
      prompt: 'Say READY and nothing else.',
      model: CHEAP_CLAUDE,
      approvalMode: 'auto',
    })
    // Opened here rather than assumed: `watchTurn` reads its counters from the drawer, which is
    // CLOSED on a fresh `--user-data-dir`. `BROBOT_SMOKE_ONLY` pulls in no dependencies, so a run
    // selecting this step alone must make itself self-sufficient.
    await ensureHistoryAvailable(cdp)
    await watchTurn(opening, 'allow')

    const overComposer = async () =>
      await cdp.evaluate(`
        const box = document.querySelector('[data-cy=prompt-input]')?.getBoundingClientRect()
        return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null`)
    const chips = async () =>
      await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=composer-attachments] li')].map((li) =>
          li.innerText.replace(/\\s+/g, ' ').trim())`)
    /** What the person can see about the press: the refusal, the box, the chips, the transcript. */
    const surface = async () =>
      await cdp.evaluate(`
        return {
          session: document.querySelector('[data-cy=session-error]')?.textContent?.trim() ?? null,
          command: document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null,
          box: document.querySelector('[data-cy=prompt-input]')?.value ?? null,
          chips: [...document.querySelectorAll('[data-cy=composer-attachments] li')].length,
          mine: [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText.trim()),
        }`)
    async function drop(at, path) {
      const data = {
        items: [{ mimeType: 'text/uri-list', data: `file://${path}` }],
        files: [path],
        dragOperationsMask: 1,
      }
      await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
      await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
      await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data })
    }

    const at = await overComposer()
    if (!at) throw new Error('the conversation has no composer to drop on')
    await drop(at, staged)
    const chip = await waitFor(
      'the dropped file to become a chip in the conversation',
      async () => {
        const now = await chips()
        return now.length === 1 ? now[0] : null
      },
      15_000,
    )
    const words = 'Read the file I attached.'
    await cdp.evaluate(SET_VALUE('prompt-input', words))

    // ── the swap, between the staging and the press ──
    // Needs only another same-uid process. The path spelling is untouched; what it LEADS TO is not.
    rmSync(staged)
    symlinkSync(secret, staged)

    const turnsBefore = (await surface()).mine.length
    await cdp.evaluate(CLICK('send-prompt'))
    const refusal = await waitFor(
      'the send to be refused because the path is not what was attached',
      async () => {
        const now = await surface()
        return now.session ?? now.command ?? null
      },
      20_000,
    )
    await cdp.screenshot('changed-underneath-232')

    // The sentence NAMES what changed, and is not the moved-or-deleted one, which would be false:
    // the file is right there, it just is not the same thing any more.
    if (!/not what you attached any more/i.test(refusal)) {
      throw new Error(`the refusal does not say what changed: ${JSON.stringify(refusal)}`)
    }
    if (/moved or deleted/i.test(refusal)) {
      throw new Error(`the refusal states a false history: ${JSON.stringify(refusal)}`)
    }
    if (!refusal.includes(secret)) {
      throw new Error(
        `the refusal does not name where the path now leads, so nobody can act on it: ` +
          JSON.stringify(refusal),
      )
    }

    // Nothing went out, and the message is still the person's: a refusal that ate the words and
    // the chip would be worse than the defect it prevents.
    const after = await surface()
    if (after.mine.length !== turnsBefore) {
      throw new Error(
        `a turn was recorded for a refused send: ${after.mine.length} vs ${turnsBefore}`,
      )
    }
    if (after.mine.some((text) => text.includes(secret))) {
      throw new Error('the replacement reached the transcript — 227 HIGH 1, live and unfixed')
    }
    if (after.box !== words || after.chips !== 1) {
      throw new Error(
        `the refusal did not hand the message back whole: ${JSON.stringify({ box: after.box, chips: after.chips })}`,
      )
    }

    // ── the paired positive ──
    // Without it, a `send` that refused EVERY attachment would satisfy everything above. Put the
    // real file back and press the same button.
    rmSync(staged)
    writeFileSync(staged, 'the quarterly numbers\n')
    await cdp.evaluate(CLICK('send-prompt'))
    const went = await waitFor(
      'the same press to go through once the path is what it was again',
      async () => {
        const now = await surface()
        if (now.mine.length > turnsBefore) return now.mine.at(-1)
        return null
      },
      60_000,
    )

    return claims(
      asserted(
        `1 · ⛔ **227 HIGH 1, at the seam.** A real file dropped on a real composer (chip: ` +
          `"${chip}"), replaced underneath by a link to ${secret} before the press — the send was ` +
          `REFUSED and the sentence names both ends: "${refusal.slice(0, 180)}"`,
      ),
      asserted(
        `2 · nothing went out for it — no turn was recorded, and the replacement's path is in no ` +
          `user message; before this dispatch the provider was told it had been "attached by the user"`,
      ),
      asserted(
        `3 · the refusal handed the message back WHOLE — the words were still in the box and the ` +
          `chip was still staged, so the person can decide again rather than retype`,
      ),
      asserted(
        `4 · ⚑ the paired positive: with the real file back, the SAME press went through ` +
          `("${String(went).slice(0, 80)}") — the rule refuses a change, not an attachment`,
      ),
    )
  })

  /**
   * How many `thinking` events carrying words the app's own ledger holds for these sessions.
   * `null` with no ledger on disk (an attached app keeps it elsewhere), so the caller claims
   * nothing it did not read.
   */
  function codexWordedThinking(sessionIds) {
    const dbPath = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
    if (!existsSync(dbPath)) return null
    // `null` asks the whole run: any Codex conversation's worded thinking so far.
    const ids = sessionIds === null ? null : sessionIds.filter((id) => SESSION_ID_SHAPE.test(id))
    if (ids !== null && ids.length === 0) return null
    const [row] = JSON.parse(
      queryDatabase(
        dbPath,
        "SELECT count(*) AS n FROM events WHERE type = 'thinking' " +
          (ids === null
            ? "AND session_id IN (SELECT id FROM provider_session WHERE provider = 'codex') "
            : `AND session_id IN (${ids.map((id) => `'${id}'`).join(', ')}) `) +
          "AND coalesce(json_extract(payload, '$.text'), '') != ''",
      ) || '[]',
    )
    return row === undefined ? null : Number(row.n)
  }

  /**
   * What Codex itself wrote about its reasoning for these conversations: every `reasoning`
   * `response_item` in each thread's own rollout, and how many carry a summary with words.
   * Upstream of this app on purpose, since the ledger only says what the app kept. Only the
   * rollout files {@link codexRolloutOf} names are opened.
   */
  function codexRolloutSummaries(sessionIds) {
    let reasoning = 0
    let worded = 0
    for (const id of sessionIds) {
      let found
      try {
        found = codexRolloutOf(id)
      } catch (error) {
        // A lookup that throws decides nothing either; the caller's red names why.
        return { unread: error instanceof Error ? error.message : String(error) }
      }
      if ('unread' in found) return { unread: found.unread }
      const counted = rolloutReasoningSummary(readFileSync(found.rollout, 'utf8'))
      reasoning += counted.reasoning
      worded += counted.worded
    }
    return { reasoning, worded }
  }

  await step('12 two conversations at once, and switching between them', async () => {
    // Two live Codex sessions; each pays one trivial turn because a session starts with a message,
    // and the switch between them is a view change.
    const list = async () =>
      await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy^=open-session-]')].map((el) => ({
          id: el.dataset.sessionId,
          active: el.dataset.active === 'true',
          text: el.innerText.replace(/\\s+/g, ' ').trim(),
        }))`)

    const started = []
    // Codex is the provider that can show reasoning WORDS, because the turn asks for a summary.
    const codexActivity = new Set()
    const codexThinkingText = []
    const codexThinkingPill = []
    // Second surface for the reasoning claim: the app's own event log, read per session while that
    // session is the open one. A renderer that stopped drawing thinking entries and a model that
    // reasoned in silence give the same empty transcript; only the ledger tells them apart.
    let codexThinkingEvents = 0
    // Third surface, which the other two cannot supply: `thinking` frames erased at the wire. The
    // transcript and the event log are one array, so both collectors above end at zero then.
    const codexFramesErased = []
    for (const name of ['two-a', 'two-b']) {
      // The host refuses a cwd that does not exist, and rightly.
      mkdirSync(join(SCRATCH, name), { recursive: true })
      const before = await placeSession(cdp, {
        forced:
          'cwd — the rail rows and the pane are matched by folder name (+ reasoningEffort: high, which the chip must report)',
        provider: 'codex',
        cwd: join(SCRATCH, name),
        // A non-default effort, so "the chip shows what was asked for" cannot pass by accident on a
        // server that happened to default to the same value.
        reasoningEffort: 'high',
        // The first session gets a prompt that genuinely REASONS. A trivial ask produces no reasoning
        // (verified live), so asserting a thinking indicator on it would test the model's mood rather
        // than our code.
        prompt:
          name === 'two-a'
            ? 'A farmer must cross a river with a wolf, a goat and a cabbage. The boat holds the ' +
              'farmer plus one item. The wolf eats the goat if left alone; the goat eats the ' +
              'cabbage if left alone. Work out the crossing sequence, checking each state, then ' +
              'give the answer. Do not use any tools.'
            : 'Reply with exactly the single word: OK. Do not use any tools.',
      })
      const rows = await waitFor(
        `the ${name} session to appear`,
        async () => {
          const error = await cdp.evaluate(
            `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
          )
          if (error) throw new Error(error)
          const now = await list()
          return now.some((row) => row.text.includes(name)) ? now : null
        },
        90_000,
      )
      started.push(rows.find((row) => row.text.includes(name)).id)
      // Let the trivial turn land before starting the next session, so later assertions read a settled
      // pane, and catch the live indicators, which exist only between the send and the terminal turn.
      // Waits on the turn counter ({@link waitForTurnEnd}): an idle wait here is the pre-send idle and
      // would return instantly, collecting none of them.
      await waitForTurnEnd(`the ${name} first turn to finish`, before, async (now) => {
        if (now.activity?.doing) codexActivity.add(now.activity.doing)
        for (const block of now.thinking ?? []) {
          if (block.toggle) codexThinkingText.push(block.toggle)
          else if (block.pill) codexThinkingPill.push(block.pill)
        }
      })
      // …and what the LEDGER saw of the same turn, before the next session takes the drawer over.
      // `waitForTurnEnd` has just asserted the counters are visible, so the log is mounted here.
      codexThinkingEvents += (await recordedEventsOf(cdp, 'thinking')).length
      // The ledger has to BE the session for that count to mean anything: a `thinking` frame released
      // out of the window leaves `codexThinkingEvents` at zero, which the blank at the end reads as
      // "Codex reasoned nowhere". Asked AFTER the rows: asked first, a release landing between the two
      // evaluates slips in behind a guard that has already passed.
      await refuseIfLedgerWindowed(cdp, `counting what the ${name} turn recorded`)
      // What the wire had to ERASE of the same turn, asked about `thinking` rather than `tool_call`:
      // the blank at the end reports that Codex reasoned nowhere, and a `thinking` frame the wire could
      // not clone leaves the entry list and the ledger count at zero, exactly as a quiet model does.
      // The two throws that make the blank honest read `codexThinkingEvents`, so they would not see it.
      // Collected here and judged below, because once both conversations are closed there is no event
      // log on screen to ask.
      codexFramesErased.push(...(await framesErased(cdp, 'thinking')))
    }

    // No "Codex renders no sub-agent card" assertion belongs here: neither conversation asks for a
    // sub-agent, so counting zero would measure the prompt rather than the provider. The real
    // assertion is the sub-agent step, which asks for some.

    const both = await list()
    if (both.length < 2) throw new Error(`only ${both.length} conversation(s) are open`)
    await cdp.screenshot('two-sessions')

    // The app-server behind these conversations is the codex the app SHIPS, spawned by absolute
    // path, not whatever `codex` the developer's PATH holds (a Finder-launched app has none). The OS
    // names the app's own codex children ({@link ourDescendants}, {@link providerChildren}) and the
    // executable each runs; the expectation uses the same resolution as production (require.resolve
    // from apps/desktop), realpath'd on both sides so pnpm's symlinks cannot fake a match.
    // EVERY codex child is checked, not one: two conversations run here, and a stray child from an
    // earlier step is held to the same rule.
    const codexChildren = await waitFor('the codex children of this app', async () => {
      const found = providerChildren(ourDescendants(owner.pid)).filter(({ command }) =>
        /(^|[/\s])codex([\s-]|$)/i.test(command),
      )
      return found.length > 0 ? found : null
    })
    const bundled = bundledCodexBinary()
    for (const child of codexChildren) {
      const commandLine = execFileSync('ps', ['-o', 'command=', '-p', String(child.pid)], {
        encoding: 'utf8',
      }).trim()
      // realpath can itself fail — and the case where it fails on a bare `codex` IS the
      // regression this step hunts, so that path gets the named diagnostic too, not an ENOENT.
      let spawned
      try {
        spawned = realpathSync(commandLine.replace(/ app-server\b.*$/, ''))
      } catch {
        spawned = null
      }
      if (spawned !== bundled) {
        throw new Error(
          `the app-server is NOT the bundled codex: pid ${child.pid} runs "${commandLine}"` +
            `${spawned ? ` (resolved ${spawned})` : ' (not an absolute path that resolves — a bare PATH command?)'}, ` +
            `expected the shipped binary at ${bundled} — a PATH lookup has crept back into the spawn`,
        )
      }
    }
    const pid = codexChildren.map((child) => child.pid).join(', ')

    // Switching is a click on the list and nothing else: no error, and the pane follows.
    await ensureInfoOpen(cdp)
    const paneCwd = async () =>
      await cdp.evaluate(
        `return document.querySelector('[data-cy=session-cwd]')?.textContent?.trim() ?? null`,
      )
    await cdp.evaluate(CLICK(`open-session-${started[0]}`))
    const first = await waitFor('the pane to follow', async () => {
      const cwd = await paneCwd()
      return cwd && cwd.endsWith('two-a') ? cwd : null
    })
    await cdp.evaluate(CLICK(`open-session-${started[1]}`))
    const second = await waitFor('the pane to follow back', async () => {
      const cwd = await paneCwd()
      return cwd && cwd.endsWith('two-b') ? cwd : null
    })

    const error = await cdp.evaluate(
      `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
    )
    if (error) throw new Error(`switching raised an error: ${error}`)

    // CODEX. `TurnStartParams.summary` is what makes this real: without it the reasoning items
    // arrive `{summary:[],content:[]}` and the disclosure is an empty box. With it,
    // `item/reasoning/summaryTextDelta` streams words, so the entry must be EXPANDABLE, a toggle and
    // not just a pill. This assertion fails if that is reverted.
    // Whether it reasons at all is the model's to give: the river-crossing prompt makes reasoning
    // likely, not certain, so a red for no reasoning would assert against the model's mood.
    // Three outcomes, not two, and the middle one is the defect this assertion exists for.
    /** Why a drawn pill carried no words, when neither the app nor its renderer lost any. */
    let codexWordless = null
    if (codexThinkingText.length === 0 && codexThinkingPill.length > 0) {
      // REASONING ARRIVED AND THE ENTRY IS NOT EXPANDABLE. Without `TurnStartParams.summary` the items
      // come back `{summary:[],content:[]}` and the disclosure is an empty box; a pill with no toggle
      // is that shape. It stays RED wherever the words were LOST on our side.
      // It is not red where they were never SENT, read upstream of this app: the app's ledger holds no
      // worded thinking for these turns AND Codex's own rollout for each thread holds reasoning whose
      // summaries carry no words. Words in the rollout the ledger lacks are this app losing them, and
      // worded ledger rows the screen cannot open are the renderer; each stays RED. A rollout that
      // cannot be read decides nothing, and the step stays red.
      // Whose, when both are wordless, is a second question: a flip lost on the wire and Codex choosing
      // no words leave the same rollout, and the flip's code is pinned only at the gate
      // (`codex-runtime.test.ts`). So the provider is named only when an EARLIER Codex turn in this run
      // has shown words; otherwise both are named.
      const worded = codexWordedThinking(started)
      const summarised = worded === 0 ? codexRolloutSummaries(started) : null
      if (
        worded !== 0 ||
        'unread' in summarised ||
        summarised.reasoning === 0 ||
        summarised.worded !== 0
      ) {
        throw new Error(
          (worded === null
            ? `Codex reasoned and the entry cannot be opened — the summary flip is not working (no ledger on disk to say whose). `
            : worded > 0
              ? `the ledger holds ${worded} worded thinking event(s) and the entry cannot be opened — the renderer is not drawing them. `
              : 'unread' in summarised
                ? `Codex reasoned and the entry cannot be opened, and its rollout could not be read to say whose (${summarised.unread}). `
                : summarised.worded > 0
                  ? `Codex sent summary words (${summarised.worded} of ${summarised.reasoning} reasoning item(s) in its rollout) and the app's ledger holds none — the app lost them. `
                  : `the rollout holds no reasoning item for these turns, so a pill with no words is not Codex's to explain. `) +
            `pills seen: ${JSON.stringify(codexThinkingPill.slice(-3))}`,
        )
      }
      codexWordless = codexWordedThinking(null) > 0 ? 'the-provider' : 'unproven'
    }
    if (
      codexThinkingText.length === 0 &&
      codexThinkingPill.length === 0 &&
      codexThinkingEvents > 0
    ) {
      // …and the other direction: the ledger recorded reasoning the transcript never drew.
      throw new Error(
        `the event log recorded ${codexThinkingEvents} thinking event(s) and the conversation drew ` +
          'no thinking entry at all — the reasoning is arriving and the renderer is dropping it',
      )
    }
    // Control, and a throw rather than a claim: the activity phases say this app was reading a live
    // Codex stream while the turns ran. Without them, "no reasoning appeared" would describe an
    // instrument that saw nothing at all.
    if (codexActivity.size === 0) {
      throw new Error('no activity phase was shown while the Codex turns ran')
    }
    // And nothing of ours was ERASED on the way: collected per turn above, where the log was
    // provably mounted, and judged here beside the other controls.
    if (codexFramesErased.length > 0) {
      throw new Error(
        `${codexFramesErased.length} thinking frame(s) were ERASED at the wire boundary, so this ` +
          `step's silence about Codex reasoning is not evidence about the model (235). Rows: ` +
          `${codexFramesErased.join(' | ')}`,
      )
    }
    const settled = await snapshot()
    if (settled.activity) {
      throw new Error(
        `the activity pill outlived the Codex turn: ${JSON.stringify(settled.activity)}`,
      )
    }
    // The same cross-surface check the Claude step makes, on the other provider. An idle session's
    // pill is suppressed whatever `activity` holds, so the line above is satisfied structurally; the
    // fold's own clearing is pinned in `agent-state.test.ts`. What a live Codex run adds is that all
    // four surfaces agree at the end of a real turn.
    const codexAgreement = crossSurfaceBits(settled)
    if (codexAgreement.error) throw new Error(codexAgreement.error)
    if (new Set(codexAgreement.bits).size !== 1) {
      throw new Error(
        `the app gives two answers about one Codex session (099): ${codexAgreement.detail}`,
      )
    }
    if (codexAgreement.bits[0]) {
      throw new Error(
        `every surface calls a finished Codex turn busy — agreed, and wrong: ${codexAgreement.detail}`,
      )
    }

    // Codex REPORTS its reasoning effort (`ThreadStartResponse.reasoningEffort`,
    // `thread/settings/updated`), so the chip must show the level that was asked for, as a plain fact.
    // The wait is for the REPORT, not the word: from session open the value shows the level this
    // launch ASKED for, marked `(requested)`, so `/high/` alone matches our own request and would
    // race the handshake. The unmarked spelling is the provider's answer, which is what this waits for.
    // This reads the chip's tooltip, which carries provider, model and reasoning from the same
    // derivation (`describeAgent`'s `liveness.agent` rows) as the shelf's cells;
    // `resume-live-smoke.mjs` reads it there too.
    const effortCell = `document.querySelector('[data-cy=provider-chip]')?.title.replace(/\\s+/g, ' ').trim() ?? ''`
    const chip = await waitFor(
      'the shelf to report an effort',
      async () => {
        const now = await cdp.evaluate(`return ${effortCell}`)
        return /high/.test(now) && !/requested/.test(now) ? now : null
      },
      30_000,
    ).catch(async () => {
      const now = await cdp.evaluate(`return ${effortCell}`)
      throw new Error(`the shelf never reported the effort that was picked: "${now}"`)
    })
    if (/…/.test(chip)) throw new Error(`the shelf still says "not reported": ${chip}`)
    // Codex CONFIRMS, so it must NOT be hedged the way Claude's is.
    if (/requested/.test(chip)) {
      throw new Error(`a Codex-reported effort is marked as merely requested: ${chip}`)
    }
    // The bar must not say it either: a step that only moved its reader would pass against a build where
    // both surfaces drew the effort.
    const barSays = await cdp.evaluate(
      `return document.querySelector('[data-cy=session-header]')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`,
    )
    if (/high/.test(barSays)) {
      throw new Error(`the bar states the effort as well as the shelf: "${barSays}"`)
    }

    // A draft stays in the conversation it was typed in. The composer owns its text and is handed a
    // different conversation rather than rebuilt, so A's half-typed message would sit in B, and
    // sending there would deliver A's words to B's agent. Two live conversations already exist here,
    // which is exactly what it takes to prove it.
    const composerValue = async () =>
      await cdp.evaluate(`return document.querySelector('[data-cy=prompt-input]')?.value ?? null`)
    const switchTo = async (id, dir) => {
      await cdp.evaluate(CLICK(`open-session-${id}`))
      // `paneCwd` reads `session-cwd`, which lives on the Info tab, and this step visits Events in
      // between, so the tab cannot be inherited from the last `switchTo`. Said here rather than at each
      // of the three call sites.
      await ensureInfoOpen(cdp)
      await waitFor(`the pane to follow to ${dir}`, async () => {
        const cwd = await paneCwd()
        return cwd && cwd.endsWith(dir) ? cwd : null
      })
    }

    const DRAFT_A = 'DRAFT-FOR-A first line\n\n    DRAFT-FOR-A indented third line'
    await switchTo(started[0], 'two-a')
    await cdp.evaluate(SET_VALUE('prompt-input', DRAFT_A))
    // A barrier, NOT evidence: this reads back the same DOM property SET_VALUE just wrote, so it
    // would pass even if the input event never reached the app. What proves the text really went
    // into A's own slot is the round trip at the end — it can only come back from somewhere it was
    // actually stored, and only if that somewhere was keyed to A.
    await waitFor(
      'the typing to land in the field',
      async () => (await composerValue()) === DRAFT_A,
    )

    await switchTo(started[1], 'two-b')
    const inB = await composerValue()
    if (inB !== '') {
      throw new Error(`thread B is holding thread A's draft — the 019 bug: ${JSON.stringify(inB)}`)
    }

    // …and what B sends is B's words. This is the half that costs something: A's paragraphs must
    // not reach B's wire.
    const SAY_IN_B = 'Reply with exactly the single word: BEE. Do not use any tools.'
    // The baseline is taken ON EVENTS: `switchTo` leaves the drawer on Info, where the turn counter
    // is not mounted and reads `turns: 0`, so `waitForTurnEnd(…, beforeB)` below would see
    // `now.turns > 0` the instant it looks and return without waiting for B's turn.
    await ensureHistoryAvailable(cdp)
    const beforeB = await snapshot()
    await cdp.evaluate(SET_VALUE('prompt-input', SAY_IN_B))
    await cdp.evaluate(CLICK('send-prompt'))
    const sent = await waitFor(
      'B’s own message to arrive in B',
      async () => {
        const now = await snapshot()
        return now.userTexts.some((t) => t.includes('BEE')) ? now : null
      },
      60_000,
    )
    const leaked = sent.userTexts.filter((t) => t.includes('DRAFT-FOR-A'))
    if (leaked.length > 0) {
      throw new Error(`A's draft was sent to B: ${JSON.stringify(leaked)}`)
    }
    if (sent.userTexts.length <= beforeB.userTexts.length) {
      throw new Error('nothing was sent in B, so this proved nothing about what B sends')
    }
    // The counter, not idle ({@link waitForTurnEnd}); `beforeB` was taken before B's send. On EVENTS,
    // because the counter lives in the event log, which is mounted on one tab.
    await ensureHistoryAvailable(cdp)
    await waitForTurnEnd('B’s turn to finish', beforeB)

    // Back in A: the draft is still there, and still whole, blank lines and indentation included,
    // because a draft is paragraphs rather than a line.
    await switchTo(started[0], 'two-a')
    const backInA = await composerValue()
    if (backInA !== DRAFT_A) {
      throw new Error(
        `A's draft did not survive the round trip: ${JSON.stringify(backInA)} (wanted ${JSON.stringify(DRAFT_A)})`,
      )
    }
    // Leave A as it was found, so nothing downstream reads a composer with words in it.
    await cdp.evaluate(SET_VALUE('prompt-input', ''))

    // One list: every conversation, whatever its process is doing. There is no open / closed split
    // to be on the wrong side of, and no collapsed summary count; the question is asked the way one
    // list answers it.

    /**
     * Ask the host and rail about their held conversations at the same moment, using two real running
     * sessions. The rail lists more than this window holds, so assert held is a subset of rail rather
     * than equality. attachOpen hands this window back sessions it already has; it does not start
     * another session.
     */
    const agreement = await cdp.evaluate(`
      const rail = [...document.querySelectorAll('[data-cy^=open-session-][data-session-id]')]
        .map((row) => row.dataset.sessionId).sort()
      const held = (await window.api.runtime.attachOpen()).map((s) => s.sessionId).sort()
      return { rail, held }`)
    // Non-vacuity first, and it is the assertion that would otherwise pass over two empty lists.
    const missing = started.filter(
      (id) => !agreement.rail.includes(id) || !agreement.held.includes(id),
    )
    if (missing.length > 0) {
      throw new Error(
        `the rail and the host should both hold both conversations (${missing.join(', ')} missing): ` +
          JSON.stringify(agreement),
      )
    }
    const unlisted = agreement.held.filter((id) => !agreement.rail.includes(id))
    if (unlisted.length > 0) {
      throw new Error(
        `the host is running conversations for this window that the rail does not list: ` +
          JSON.stringify(agreement),
      )
    }

    // Stop them both — the one being read, and the one that is not — and they STAY in the one list.
    for (const id of started) {
      await cdp.evaluate(CLICK(`open-session-${id}`))
      await waitFor(
        `${id} to be the conversation on screen`,
        async () => (await list()).some((row) => row.id === id && row.active) || null,
        15_000,
      )
      await endTheConversation(cdp)
      await waitFor(
        `${id} to stop`,
        async () =>
          await cdp.evaluate(`
            const rows = [
              ...(await window.api.runtime.listResumable()),
              ...(await window.api.runtime.listUnresumable()),
            ]
            return rows.some(
              (row) => row.sessionId === ${JSON.stringify(id)} && row.running === 'not-running',
            )`),
        30_000,
      )
    }
    const afterStop = await list()
    const left = started.filter((id) => !afterStop.some((row) => row.id === id))
    if (left.length > 0) {
      throw new Error(`a stopped conversation left the rail's one list: ${left.join(', ')}`)
    }

    // One claim for everything this step asserts about the APP, and one for the half that is the
    // model's to give. The first claim is unconditional; the reasoning claim beside it is the only
    // thing a quiet model can take away.
    return claims(
      asserted(
        `${both.length} open, switched ${first.split('/').pop()} ↔ ${second.split('/').pop()}; chip reported "${chip}" (asked for high, Codex confirmed it); activity [${[...codexActivity].join(', ')}] shown and cleared; drafts stayed put (B never held A's text, B sent its own, A's survived intact); pid ${pid} runs the BUNDLED codex (not a PATH lookup); both stayed in the rail's one list once stopped`,
      ),
      codexThinkingText.length > 0
        ? asserted(
            `the reasoning entry is EXPANDABLE and had WORDS ("${codexThinkingText.at(-1)?.slice(0, 48)}") — 027's summary flip is live`,
          )
        : codexWordless === 'the-provider'
          ? unasserted(
              `the PROVIDER's: Codex reasoned (${codexThinkingPill.length} pill(s) drawn) and sent no ` +
                `summary words — every reasoning item in its own rollout for these turns has an empty ` +
                `summary, the app's ledger holds no worded thinking for them, and an earlier Codex turn ` +
                'in this run DID get words, so the flip works on this build. A pill with nothing to open ' +
                "is the honest drawing of that; 027's flip cannot be read off a turn Codex summarised with nothing",
            )
          : codexWordless === 'unproven'
            ? unasserted(
                `Codex reasoned (${codexThinkingPill.length} pill(s) drawn) and every reasoning item in ` +
                  `its own rollout for these turns has an empty summary, with none in the app's ledger ` +
                  `either — Codex's choice (722's second batch), or 027's flip lost on the wire; no ` +
                  'earlier Codex turn in this run has shown words, so this step cannot tell the two apart',
              )
            : unasserted(
                `Codex reasoned nowhere this run: no thinking entry on screen and ${codexThinkingEvents} ` +
                  `thinking event(s) in the app's own event log, over turns whose activity phases ` +
                  `[${[...codexActivity].join(', ')}] the app did show. 027's summary flip cannot be ` +
                  'read off a turn that produced no reasoning to summarise',
              ),
    )
  })
}
