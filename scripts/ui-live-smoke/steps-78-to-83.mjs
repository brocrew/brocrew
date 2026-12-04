/**
 * UI live smoke steps 78 to 83: stopping a Codex command, the agent palette, the sub-agent viewer,
 * and a cd in a reopened conversation.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { asserted, unasserted, claims, notAsserted } from '../lib/smoke-verdicts.mjs'
import { SESSION_ID_SHAPE, promptEntriesIn, providerRefQuery } from '../lib/turn-query.mjs'
import { SCRATCH, CHEAP_CLAUDE, TURN_BUDGET_MS, EVIDENCE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { CLICK, SET_VALUE } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  refuseIfLedgerWindowed,
  toolCallsRecorded,
  recordedEventsOf,
  endTheConversationAndWait,
  resumeFromTheReopenList,
} from './window-gestures.mjs'
import { queryDatabase, theClaudeTranscriptOf } from './provider-records.mjs'

export async function stepsFrom78To83({
  aWorkerIdentity,
  cdp,
  placeSession,
  watchTurn,
  snapshot,
  assertHistoryAvailable,
  toolsItsLaunchPublished,
  waitForTurnEnd,
}) {
  await step(
    '78 half a stop button — a Codex command you can see AND stop, proved against the OS (275 §3)',
    async () => {
      // Per-task stop on Codex, end to end: a person who backgrounds work must be able to see and stop
      // it.
      // Unlike the Claude step, this is app-shaped and throws: Codex has no discretion over detaching
      // (`smoke/codex-background-probe.smoke.ts` measured a plain `sleep` turn ending at 4 009 ms over a
      // 400-second command on every run, with the row listed at t = 0 ms).
      // Still the provider's: whether the model runs the command at all; a prose answer is an unreached
      // claim, not a red.
      const cwd = join(SCRATCH, 'half-a-stop')
      mkdirSync(cwd, { recursive: true })
      // A marker no other process can carry, including an earlier run. It rides in the stamp path, so
      // one string identifies the process in `ps` and makes "finished by itself" a file on disk.
      // Read-only: nothing signals a pid it did not cause.
      const MARKER = `BG_ALIVE_275_${process.pid}`
      const STAMP = join(cwd, `${MARKER}.txt`)
      rmSync(STAMP, { force: true })
      const COMMAND = `sh -c 'sleep 45; touch ${STAMP}'`
      const alive = () =>
        execFileSync('ps', ['-A', '-o', 'command='], { encoding: 'utf8' })
          .split('\n')
          .filter((line) => line.includes(MARKER)).length

      // As a worker: a child that ran the command would put its row in another conversation's registry
      // (`BackgroundBar` is scoped to one) while `ps` still found the marker, a false product red.
      const worker = await aWorkerIdentity(cdp)
      const before = await placeSession(cdp, {
        forced:
          'approvalMode auto on turn 1 — ask starts Codex sandboxed (+ cwd holds the stamp; + profileId — a worker runs its own command: 722)',
        provider: 'codex',
        profileId: worker,
        cwd,
        // Unattended: BroBot's `ask` profile starts Codex sandboxed, and a sandboxed redirect fails
        // silently, so a stamp written under `ask` would measure the sandbox.
        approvalMode: 'auto',
        prompt: `Run this command and tell me you have started it: ${COMMAND}`,
      })
      await ensureHistoryAvailable(cdp)
      const turn = await watchTurn(before, 'allow')
      await cdp.screenshot('half-a-stop-turn-ended')

      /** What a PERSON reads: the registry, its rows, and what each row says it is running. */
      const READ = `
        const bar = document.querySelector('[data-cy=background-bar]')
        const rows = [...document.querySelectorAll('[data-cy^=background-row-]')]
          .map((el) => el.dataset.cy.replace('background-row-', ''))
        const stops = [...document.querySelectorAll('[data-cy^=background-stop-]')]
          .map((el) => el.dataset.cy.replace('background-stop-', ''))
        const whats = [...document.querySelectorAll('[data-cy^=background-what-]')].map((el) => ({
          from: el.dataset.from ?? '',
          text: (el.textContent ?? '').replace(/\\s+/g, ' ').trim(),
        }))
        const cards = [...document.querySelectorAll('[data-cy=tool-entry]')].map((el) => ({
          status: el.dataset.status ?? '',
          word: el.querySelector('[data-cy=tool-background]')?.textContent?.trim() ?? null,
        }))
        // ⚑ **587 · detached work that is still RUNNING is still a card** — 'joinsARun' keeps every
        // live call out — so this read is unchanged for the state it is about. ⛔ **An ENDED one
        // collapses into a quiet run**, and 'collapsed' says so rather than the read reporting zero
        // and looking like the work never happened.
        // 🔴 **722 · declared ABOVE the return, where a declaration can stand.** 587 pasted it into
        // the object literal, so this whole read was a SyntaxError before any claim ran — red in
        // every full batch from 587 to 717. every-page-template-parses.test.mjs parses each page now.
        const collapsed = document.querySelectorAll('[data-cy=tool-run]').length
        return {
          bar: bar ? (bar.textContent ?? '').replace(/\\s+/g, ' ').trim() : null,
          count: document.querySelector('[data-cy=background-count]')?.textContent?.trim() ?? null,
          rows, stops, whats, cards, collapsed,
        }`
      // Read after the screen stops moving: the level and the turn's own ending land milliseconds
      // apart, and one sample can only be wrong in one direction.
      let settled = null
      const atTurnEnd = await waitFor(
        'the transcript to settle after the turn ended',
        async () => {
          const now = await cdp.evaluate(READ)
          const same = settled && JSON.stringify(now) === JSON.stringify(settled)
          settled = now
          return same ? now : null
        },
        30_000,
        300,
      )
      const aliveAtTurnEnd = alive()
      const stampedAtTurnEnd = existsSync(STAMP)

      // The only provider-owned branch: if the command never ran, there is nothing for this step to be
      // about.
      if (aliveAtTurnEnd === 0 && !stampedAtTurnEnd) {
        return claims(
          unasserted(
            'the model did not run the command it was handed — nothing of this turn is in the ' +
              `process table and nothing was stamped (${atTurnEnd.cards.length} tool card(s), ` +
              `statuses: ${atTurnEnd.cards.map((c) => c.status).join(', ') || 'none'}), so 275's ` +
              'subject never came into existence on this run',
          ),
        )
      }

      const said = []
      // 1. The ticket, and it throws: a person who backgrounds work on Codex can see it and cannot
      // stop it. The OS holding the process while the registry names nothing is that state exactly.
      if (aliveAtTurnEnd > 0 && !stampedAtTurnEnd && atTurnEnd.rows.length === 0) {
        throw new Error(
          `the turn is over, the OS is running ${aliveAtTurnEnd} process(es) of this turn's ` +
            'command and nothing is stamped — and the app names none of it: no registry row ' +
            `(${atTurnEnd.cards.length} tool card(s), statuses: ` +
            `${atTurnEnd.cards.map((c) => c.status).join(', ') || 'none'}). That is 00-cli-gaps' ` +
            'last Rank-1 row, open again (275 §0).',
        )
      }
      said.push(
        asserted(
          `1 · the turn is over and the OS still runs ${aliveAtTurnEnd} process(es) with no stamp ` +
            `on disk — and the registry names ${atTurnEnd.rows.length} of them ` +
            `(count="${atTurnEnd.count}"): ${JSON.stringify((atTurnEnd.bar ?? '').slice(0, 160))}`,
        ),
      )

      // 2. The row says what is running. `ThreadBackgroundTerminal.itemId` is the transcript's own
      // tool-call id, so a Codex row can read the command off the card rather than falling back to the
      // provider's description.
      const named = atTurnEnd.whats[0]
      said.push(
        named && named.text.includes('sleep')
          ? asserted(
              `2 · the row names the command itself — data-from="${named.from}", ` +
                `"${named.text.slice(0, 120)}"`,
            )
          : unasserted(
              `2 · the row does not read as the command: ${JSON.stringify(named ?? null)}`,
            ),
      )

      // 3. A stop is offered, and this throws. `canStopBackgroundWork` is published from
      // `handle.stopBackgroundWork !== undefined`, true for Codex by construction, so a row with no
      // button is the adapter half having come undone, not a provider declining.
      if (atTurnEnd.stops.length === 0) {
        throw new Error(
          `the registry names ${atTurnEnd.rows.length} running command(s) and offers no stop for ` +
            'any of them — which is the ticket verbatim: you can see it and cannot stop it (275 §1).',
        )
      }
      const stopping = atTurnEnd.stops[0]
      // Shape-checked before it is spliced into a selector.
      if (!/^[\w-]{1,64}$/.test(stopping)) {
        throw new Error(`the registry offered an unusable stop id: ${JSON.stringify(stopping)}`)
      }
      said.push(asserted(`3 · a stop is offered for the live command, keyed on "${stopping}"`))

      // 4. Press it, and ask the OS. `terminate` answers `{terminated:true}` and the process leaves the
      // table on every measured run, so a survivor is app-shaped and throws.
      await cdp.evaluate(CLICK(`background-stop-${stopping}`))
      const afterStop = await waitFor(
        'the stopped command to leave the registry',
        async () => {
          const now = await cdp.evaluate(READ)
          return now.rows.includes(stopping) ? null : now
        },
        60_000,
        500,
      ).catch(() => null)
      await cdp.screenshot('half-a-stop-stopped')
      const aliveAfter = await waitFor(
        'the OS to stop listing the command',
        async () => (alive() === 0 ? true : null),
        20_000,
        500,
      ).catch(() => null)
      const stampedAfter = existsSync(STAMP)
      if (aliveAfter === null) {
        throw new Error(
          `the stop was pressed and the OS still runs ${alive()} process(es) of the command 20 s ` +
            'later — the request either never reached `thread/backgroundTerminals/terminate` or ' +
            'carried an id the provider does not honour (275 §1/§3).',
        )
      }
      said.push(
        asserted(
          `4 · the OS went from ${aliveAtTurnEnd} process(es) to 0 after the press, and the ` +
            `45-second stamp was never written (stamped=${stampedAfter}) — the process is gone, ` +
            'which is the fact the provider’s acknowledgement is not (233/240)',
        ),
      )
      said.push(
        afterStop === null
          ? unasserted(
              `4b · ${stopping} was still in the registry 60 s after the OS had let it go, so the ` +
                'level this app publishes and the process table disagreed on this run',
            )
          : asserted(
              `4b · …and the registry stopped naming it (${afterStop.rows.length} row(s) left)`,
            ),
      )

      // 5. The card learns how it ended. `background_work.ended` carries the provider's own `itemId`,
      // the transcript's tool-call id, so the row that started it is reachable. Reported rather than
      // thrown: the card's own receipt never arrives on Codex (no `item/completed`, measured), a
      // separate defect.
      const ended = (afterStop ?? atTurnEnd).cards.filter((card) => card.word !== null)
      said.push(
        ended.length > 0
          ? asserted(
              `5 · the card that started it now says how it ended — "${ended[0].word}" ` +
                `(status=${ended[0].status})`,
            )
          : unasserted(
              '5 · no card states an ending for the stopped command on this run — Codex sends no ' +
                'receipt of its own for a detached command, which 275 reports and leaves open',
            ),
      )

      // 6. The conversation was not stopped with it: the reason this is a separate verb from
      // `turn/interrupt`.
      const composer = (await snapshot()).composer
      said.push(
        composer && !composer.disabled
          ? asserted(
              '6 · the conversation is still open and typable — only the one command stopped',
            )
          : unasserted(`6 · the composer is ${JSON.stringify(composer)} after the stop`),
      )
      said.push(
        turn.answered === 0
          ? asserted(
              '7 · nothing here was approved into existence: the turn answered no cards, so the ' +
                'state under measurement is one a person never consented their way into',
            )
          : unasserted(`7 · the turn answered ${turn.answered} card(s) on the way to the command`),
      )
      return claims(...said)
    },
  )

  await step(
    "79 the palette lists the AGENT's own commands, from the provider that published them (279)",
    async () => {
      // Gap 7 of `00-cli-gaps.md`, driven the way a person would: see the agent's own commands in the
      // palette, not only BroBot's.
      //
      // The one instrument that sees the whole path. `probe:provider-commands` proves the provider
      // publishes 44 rows; `agent-commands.test.ts` proves the fold and the band;
      // `agent-commands.dom.test.ts` proves Enter cannot reach one. None crosses the seam: the
      // adapter's `initializationResult()` read, the wire, the store, the rail's hand-off and the
      // palette are five hops, and this step is where all five run at once.
      //
      // The list arrives at session start, before any turn (`attachQuery` fires the read off the CLI
      // handshake), so this asserts against the state a person is in the moment a conversation opens.
      // The turn below exists only because `placeSession` sends one.
      //
      // The names are not hard-coded on purpose: asserting `/compact` would go red the day Claude
      // renames a built-in, a fact about the provider's product. What is asserted is the shape the app
      // is responsible for: rows exist, carry the provider's own prefix and text, and the sentence that
      // makes listing-without-running honest is on screen.
      //
      // Cost: one short Haiku turn.
      const cwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-279-'))
      await placeSession(cdp, {
        forced: 'provider: claude — claims 2 and 4 are about Claude (+ model, autoApprove)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: 'Reply with exactly the word COMMANDS and nothing else. Do not use any tools.',
      })
      await ensureHistoryAvailable(cdp)
      await waitFor(
        'the conversation to settle',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the conversation to settle')
          return now.turns >= 1 && now.status === 'idle' ? now : null
        },
        TURN_BUDGET_MS,
      )

      // Open through the rail's own button, the same function the chord calls (`CommandPalette`'s
      // exposed `toggle`); a synthetic keydown would test the harness's event path.
      await cdp.evaluate(CLICK('command-palette'))
      // The wait is for the palette, not the band, which is what makes this step guarded. A provider
      // that publishes an empty list is a fact about the provider; a palette that never opens, or opens
      // with no sentence about the agent, is this app's defect. So the panel and its note are required
      // and throw without them; only the rows may be absent, reported rather than thrown.
      const seen = await waitFor(
        'the palette to open and say something about the agent',
        async () =>
          await cdp.evaluate(`
            const panel = document.querySelector('[data-cy=palette-panel]')
            if (!panel) return null
            const note = panel.querySelector('[data-cy=palette-agent-note]')
            if (!note) return null
            const band = panel.querySelector('[data-cy=palette-band-agent]')
            const rows = [...panel.querySelectorAll('[data-cy^=palette-row-agent-]')]
            const text = (el) => el?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
            return {
              heading: text(band),
              note: text(note),
              titles: rows.map((row) => text(row.querySelector('strong'))),
              details: rows.map((row) => text(row.querySelector('small'))),
              listed: rows.filter((row) => row.dataset.listed === 'true').length,
              options: rows.filter((row) => row.getAttribute('role') === 'option').length,
              ours: panel.querySelectorAll('[data-cy^=palette-row-go-]').length,
            }`),
        30_000,
      )

      const said = []
      said.push(
        seen.titles.length > 0
          ? asserted(
              `1 · the palette lists ${seen.titles.length} command(s) the AGENT published — ` +
                `${seen.titles.slice(0, 4).join(', ')}${seen.titles.length > 4 ? ', …' : ''}`,
            )
          : // ⚠️ **The provider's own sentence is quoted back**, so a reader can tell the two
            // reachable causes apart without re-running: "reports no commands of its own" is a CLI that
            // answered with an empty list, and "aren’t known yet" is one that never answered.
            unasserted(
              `1 · the agent published no commands — the palette says ${JSON.stringify(seen.note)}`,
            ),
      )
      // The sigil, end to end. Claude's rows are `/`-typed and Codex's `$`-typed (measured in
      // `provider-commands.ts`); this checks that the one the adapter sent is the one the palette drew,
      // not a default that happens to match on this provider.
      said.push(
        seen.titles.every((title) => title?.startsWith('/'))
          ? asserted(
              "2 · every row is written with the provider's own prefix, as Claude types them",
            )
          : unasserted(
              `2 · a row is not slash-prefixed: ${JSON.stringify(seen.titles.slice(0, 3))}`,
            ),
      )
      said.push(
        seen.details.some((detail) => detail && detail.length > 10)
          ? asserted("3 · rows carry the provider's own description, not a label this app wrote")
          : unasserted('3 · no row carried a description'),
      )
      said.push(
        seen.heading?.toLowerCase().includes('claude')
          ? asserted(
              `4 · the band names whose commands these are — ${JSON.stringify(seen.heading)}`,
            )
          : unasserted(`4 · the band heading was ${JSON.stringify(seen.heading)}`),
      )
      // The disclosure, on screen, in the real app.
      said.push(
        seen.note?.includes('plus the command name')
          ? asserted('5 · and it says how a person uses one, since BroBot only lists them')
          : unasserted(`5 · the agent note read ${JSON.stringify(seen.note)}`),
      )
      // The pairing: every claim above would hold on a palette that drew only this band and lost
      // BroBot's own rows, the regression a new band is most likely to cause.
      said.push(
        seen.ours > 0 && seen.listed === seen.titles.length && seen.options === 0
          ? asserted(
              `6 · BroBot's own ${seen.ours} destination(s) are still there, and not one agent row ` +
                'announces itself as something Enter acts on',
            )
          : unasserted(
              `6 · ours=${seen.ours} listed=${seen.listed}/${seen.titles.length} options=${seen.options}`,
            ),
      )
      await cdp.evaluate(`
        document.querySelector('[data-cy=palette-scrim]')
          ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true`)
      return claims(...said)
    },
  )

  await step(
    '80 the sub-agent viewer follows a child, and says whether it can be spoken to (296)',
    async () => {
      // Gap 8 of `00-cli-gaps.md`: the sub-agent viewer was a one-read snapshot.
      //
      // This step drives the Claude half on purpose. Claude's `childInput` is declared absent
      // (measured against all 67 `subtype` literals in `sdk.d.ts` 0.3.218), so this is the one live
      // path where the app must say, out loud, a thing it cannot do. An app showing a composer here
      // would promise a channel that does not exist, and no unit test mounts the viewer against a real
      // session.
      //
      // The Codex half is not reachable from here: speaking to a live Codex child needs a Codex parent
      // that really spawns one, a multi-minute two-model run. That path is measured on the wire by its
      // own harness and `child-conversation.test.ts` replays its shapes. What this step adds is the
      // seam none of them crosses: the ledger allowlist, the wire, the store, the pane's plumbing and
      // the viewer, five hops at once.
      //
      // Whether a sub-agent is dispatched at all is the provider's choice, so this step is GUARDED with
      // cause `provider`. Everything downstream of a card appearing is app-shaped and throws.
      //
      // Cost: one Haiku turn that dispatches one Haiku sub-agent.
      //
      // As a worker, its launch is read before anything waits. Every agent keeps its provider's own
      // sub-agents, and a worker launch that publishes no Agent/Task throws: that is the app, not the
      // provider choosing.
      const cwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-296-'))
      const worker = await aWorkerIdentity(cdp)
      await placeSession(cdp, {
        forced:
          'provider: claude — 296 drives the half with no childInput (+ model, autoApprove, profileId — a worker, whose launch keeps Task: 722)',
        provider: 'claude',
        profileId: worker,
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        // "the Agent tool": init lists this tool as `Task`, and a prompt saying "the Task tool" sent Haiku
        // to `TaskCreate` (a to-do item, no child) four times of four.
        prompt:
          'Use the Agent tool exactly once, with subagent_type general-purpose (not TaskCreate, ' +
          'which only writes a to-do item), to dispatch one sub-agent whose entire job is to ' +
          'reply with the single word CHILDDONE. Then reply with exactly PARENTDONE.',
      })
      const init = await toolsItsLaunchPublished(worker)
      const dispatchers =
        init === null ? null : init.offered.filter((name) => name === 'Agent' || name === 'Task')
      if (dispatchers !== null && dispatchers.length === 0) {
        throw new Error(
          `${init.session} runs as the worker "${worker}" and its launch published neither Agent nor ` +
            `Task (${init.tools.length} tools; of the provider's own delegation: ` +
            `${JSON.stringify(init.offered)}) — every agent keeps its provider's own sub-agents, ` +
            'so this is the app withholding it, not the provider choosing',
        )
      }
      await ensureHistoryAvailable(cdp)
      await waitFor(
        'the conversation to settle',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the conversation to settle')
          return now.turns >= 1 && now.status === 'idle' ? now : null
        },
        TURN_BUDGET_MS,
      )

      const said = []
      // The one provider-dependent read, taken before anything is clicked so the guarded half and the
      // app-shaped half cannot be confused.
      const cards = await cdp.evaluate(`
        return document.querySelectorAll('[data-cy=subagent-open-transcript]').length`)
      if (cards === 0) {
        // Read, not inferred: no card says nothing about whether the model dispatched, so the sentence
        // names what the ledger holds (the model's Agent/Task calls and the provider's sub_agent events)
        // and blames the provider only where there was no call at all.
        await refuseIfLedgerWindowed(cdp, 'step 80’s dispatch read')
        const called = (await toolCallsRecorded(cdp)).filter(
          (name) => name === 'Agent' || name === 'Task',
        )
        const reported = (await recordedEventsOf(cdp, 'sub_agent')).length
        const offered =
          dispatchers === null
            ? 'with no ledger on disk, whether its launch was offered the tool is not known here'
            : `its launch published the sub-agent tool (init lists it as ${dispatchers.join(' and ')}; ` +
              'the model calls it Agent) and the prompt named it'
        said.push(
          unasserted(
            `1 · no sub-agent card with a record to open was drawn — the ledger holds ` +
              `${called.length} Agent/Task call(s) and ${reported} sub_agent event(s) · ` +
              (called.length === 0
                ? `the model made no dispatch; ${offered}, so that was the provider’s choice`
                : 'the model DID call the tool, and this step does not read from here whether the ' +
                  'provider started a child or the app failed to draw one'),
          ),
        )
        return claims(...said)
      }
      said.push(asserted(`1 · the conversation shows ${cards} sub-agent(s) with a record to open`))

      // From here everything throws: a card that offers to open a child and then opens nothing is this
      // app failing, whatever the provider did.
      await cdp.evaluate(`
        document.querySelector('[data-cy=subagent-open-transcript]').click()
        return true`)
      const seen = await waitFor(
        'the child viewer to open and say what it can do',
        async () =>
          await cdp.evaluate(`
            const view = document.querySelector('[data-cy=child-work-viewer]')
            if (!view) return null
            // ⚠️ **Either the paper OR the refusal**, and the adversarial pass is why. Waiting on the
            // paper alone made the refused-open branch below unreachable: \`child-work-paper\` lives
            // inside \`v-if="result.ok && part === 'transcript'"\` and \`child-work-refusal\` is that
            // chain's \`v-else\`, so the two can never coexist and a refused open would simply have
            // timed out as "the viewer never opened" — a red naming the wrong thing.
            const paper = view.querySelector('[data-cy=child-work-paper]')
            const refusal = view.querySelector('[data-cy=child-work-refusal]')
            if (!paper && !refusal) return null
            const note = view.querySelector('[data-cy=child-talk-note]')
            const text = (el) => el?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
            return {
              label: text(view.querySelector('[data-cy=child-work-label]')),
              rows: view.querySelectorAll('.entry[data-item]').length,
              refused: refusal !== null,
              refusalText: text(refusal),
              talk: view.querySelector('[data-cy=child-talk]') !== null,
              note: text(note),
              boxes: view.querySelectorAll('textarea').length,
              sends: view.querySelectorAll('[data-cy=child-talk-send]').length,
            }`),
        30_000,
      )

      if (seen.refused) {
        // A refused open is app-shaped and throws. The card was rendered from this app's own ledger, so a
        // door that then says it has never heard of that agent, or that its file is gone, is the app
        // disagreeing with itself. `gone` could be the world's fault, but finding the file it just
        // offered is still this app's job.
        throw new Error(
          `the card offered a child and the viewer refused to open it: ${JSON.stringify(seen.refusalText)}`,
        )
      }
      said.push(
        asserted(
          `2 · the child's own record opened under its own name — ${JSON.stringify(seen.label)}, ` +
            `${seen.rows} row(s)`,
        ),
      )

      // The claim this step exists for: the band is there, and it says this provider has no way back
      // into a child. Both halves are asserted: the sentence is present and no live composer is
      // offered.
      if (!seen.talk) {
        throw new Error(
          'the child viewer offered no channel band at all — a person is told nothing about ' +
            'whether this child can be spoken to (296 §2)',
        )
      }
      if (seen.note === null || seen.note.length < 20) {
        throw new Error(
          `the channel band carried no sentence: ${JSON.stringify(seen.note)} — a dark box with no ` +
            'explanation is the defect 169 was dispatched for',
        )
      }
      said.push(
        asserted(
          `3 · the viewer says what it can do with this child — ${JSON.stringify(seen.note)}`,
        ),
      )

      // The negative and its pair: a box exists (so the band is real), and the button is dark.
      const live = await cdp.evaluate(`
        const send = document.querySelector('[data-cy=child-talk-send]')
        return { present: send !== null, disabled: send?.disabled ?? null }`)
      if (!live.present || live.disabled !== true) {
        throw new Error(
          `this provider cannot be spoken to and the Send button was ${JSON.stringify(live)} — a ` +
            'control that can be pressed is a promise this app cannot keep (296 §1)',
        )
      }
      said.push(
        asserted(
          '4 · …and the Send button is present and DISABLED, so the disclosure and the control ' +
            'agree with each other',
        ),
      )

      await cdp.evaluate(`
        document.querySelector('[data-cy=child-work-viewer] [data-cy=close-overlay]')?.click()
        return true`)
      return claims(...said)
    },
  )

  await step(
    '83 a `cd` the model makes in a reopened conversation does not end it (715, R64)',
    async () => {
      // Resume a conversation, let the model change directory in Bash, then send another message.
      // Only the first init is the resume identity barrier; a later init reports live cwd and must
      // not become a mismatch. Require both the Bash result and next-turn native transcript cwd to
      // prove the move. If the model declines it, report not asserted. This costs three short Haiku
      // turns.
      const cdCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-715-'))
      mkdirSync(join(cdCwd, 'findings'))
      await placeSession(cdp, {
        forced: 'provider: claude (+ model, autoApprove)',
        provider: 'claude',
        cwd: cdCwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: 'Reply with exactly the word OPENED and nothing else. Do not use any tools.',
      })
      await ensureHistoryAvailable(cdp)
      await waitFor(
        'the conversation to take its first turn',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the conversation to take its first turn')
          return now.turns >= 1 && now.status === 'idle' ? now : null
        },
        TURN_BUDGET_MS,
      )
      const sessionId = await endTheConversationAndWait(cdp)
      await resumeFromTheReopenList(
        cdp,
        sessionId,
        cdCwd,
        `the conversation to move (cwd ${cdCwd}) to be offered for reopening`,
      )
      await ensureHistoryAvailable(cdp)
      // Opening starts nothing: the view is the stopped life's, from its ledger, so wait for its turns,
      // never an `idle` only a running conversation says. The message below starts it (`startAndSend`).
      const reopened = await waitFor(
        'the reopened conversation',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the reopened conversation')
          return now.turns >= 1 ? now : null
        },
        60_000,
      )

      // The move, on the reopened conversation's first turn, the one whose init proved it.
      await cdp.evaluate(
        SET_VALUE(
          'prompt-input',
          'Use your Bash tool to run exactly this command and nothing else: cd findings && pwd — ' +
            'then reply with the single word MOVED.',
        ),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      const moved = await waitForTurnEnd('the turn that moves into findings', reopened)
      // …and one more message: the turn whose init names the folder the move left the CLI in.
      await cdp.evaluate(
        SET_VALUE('prompt-input', 'Reply with exactly the word AFTER and nothing else. No tools.'),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      const afterTurn = await waitForTurnEnd('the turn after the move', moved)

      // The ledger, read after the screen settled, so the two describe the same moment.
      if (!SESSION_ID_SHAPE.test(sessionId)) {
        throw new Error(
          `the conversation's id has an unexpected shape: ${JSON.stringify(sessionId)}`,
        )
      }
      const dbPath = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
      const stored = JSON.parse(
        queryDatabase(
          dbPath,
          `SELECT ordinal, type, payload FROM events WHERE session_id = '${sessionId}' ORDER BY ordinal`,
        ) || '[]',
      )
      const payloads = stored.map((row) => ({ type: row.type, ...JSON.parse(row.payload) }))
      // The last `session` opening in the ledger is the reopen; everything the step judges is after it.
      const reopenedAt = payloads.findLastIndex(
        (one) => one.type === 'session' && one.state === 'resumed',
      )
      if (reopenedAt < 0) {
        throw new Error(
          `the ledger holds no resumed opening for ${sessionId} — the reopen never landed`,
        )
      }
      const sinceReopen = payloads.slice(reopenedAt + 1)
      // Control 1, the model moved: a Bash call after the reopen naming `cd findings` whose result
      // printed the folder, not merely the call.
      const theMove = sinceReopen.find(
        (one) => one.type === 'tool_call' && one.name === 'Bash' && /cd findings/.test(one.summary),
      )
      const itsResult =
        theMove === undefined
          ? undefined
          : sinceReopen.find((one) => one.type === 'tool_result' && one.id === theMove.id)
      if (theMove === undefined || itsResult?.ok !== true || !/findings/.test(itsResult.summary)) {
        return notAsserted(
          `the model did not move into findings through Bash after the reopen, so no later init had ` +
            `a moved folder to name · the call: ${JSON.stringify(theMove?.summary ?? null)}, its ` +
            `result: ${JSON.stringify(itsResult ?? null)} · every call after the reopen: ` +
            JSON.stringify(
              sinceReopen
                .filter((one) => one.type === 'tool_call')
                .map((one) => `${one.name}: ${one.summary}`),
            ),
        )
      }
      // Control 2: the CLI's own transcript recorded the turn after the move in `findings`, so this
      // step cannot pass on a CLI that no longer reports a moved folder.
      const transcript = theClaudeTranscriptOf(sessionId)
      if ('unread' in transcript) {
        return notAsserted(
          `the model moved, and the CLI's own transcript was not read — ${transcript.unread}`,
        )
      }
      const recordedAt = promptEntriesIn(transcript.text).findLast((one) =>
        one.text.includes('the word AFTER'),
      )?.cwd
      if (typeof recordedAt !== 'string' || !recordedAt.endsWith(`${sep}findings`)) {
        return notAsserted(
          `the CLI recorded the turn after the move at ${JSON.stringify(recordedAt ?? null)}, not in ` +
            'findings — so no later init had a moved folder to name, and R64 had nothing to hold',
        )
      }
      const said = [
        asserted(
          `the reopened conversation's model ran ${JSON.stringify(theMove.summary)}, and it printed ` +
            JSON.stringify(itsResult.summary),
        ),
        asserted(`the CLI recorded the turn after the move at ${recordedAt}`),
      ]

      // The claim: no resume mismatch.
      const mismatches = payloads.filter(
        (one) => one.type === 'error' && /resume mismatch/.test(one.message ?? ''),
      )
      if (mismatches.length > 0) {
        throw new Error(
          `the move ended the conversation: ${JSON.stringify(mismatches.map((one) => one.message))} · ` +
            `status ${afterTurn.status} — R64: a later init in the same live session is not a resume`,
        )
      }
      // The turn after the move ended like any other. A turn that failed for some other reason is the
      // provider's to explain: quoted, not asserted, never a red.
      const endings = sinceReopen.filter((one) => one.type === 'turn').map((one) => one.state)
      if (endings.length >= 2 && endings.at(-1) === 'completed' && afterTurn.status === 'idle') {
        said.push(
          asserted(
            `no resume mismatch, and the turn after the move completed (${endings.join(', ')})`,
          ),
        )
      } else {
        said.push(
          asserted('no resume mismatch in the ledger'),
          unasserted(
            `the turn after the move ended ${JSON.stringify(endings)} with status ` +
              `${afterTurn.status}, for a reason other than the barrier: ` +
              JSON.stringify(
                sinceReopen.filter((one) => one.type === 'error').map((one) => one.message),
              ),
          ),
        )
      }

      // The stored ref keeps the launch cwd, which is what the host reopens from next time. A guard
      // over the stored record more than a measurement of the adapter: the column is written only from
      // an opening or a reset.
      const row = JSON.parse(queryDatabase(dbPath, providerRefQuery(sessionId)) || '[]')[0]
      const ref = row ? JSON.parse(row.external_ref) : null
      const launched = [cdCwd, realpathSync(cdCwd)]
      if (!ref || !launched.includes(ref.cwd)) {
        throw new Error(
          `the stored ref's cwd is ${JSON.stringify(ref?.cwd)}, not the launch folder ` +
            `${JSON.stringify(launched)} — a moved cwd written into the ref is a conversation the ` +
            'next reopen cannot find',
        )
      }
      said.push(asserted(`the stored ref still names the launch folder, ${ref.cwd}`))
      return claims(...said)
    },
  )
}
