/** UI live smoke step 57: a dynamic workflow tree. */

import { join } from 'node:path'
import { nativeDelegationTools } from '../lib/app-source.mjs'
import { unasserted, asserted, claims, notAsserted } from '../lib/smoke-verdicts.mjs'
import { oneTreePerRun } from '../lib/turn-query.mjs'
import { SCRATCH, CHEAP_CLAUDE, EVIDENCE, BROBOT_PROFILE_ID } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { ensureTab, clickWhenReady } from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function step57({
  aWorkerIdentity,
  cdp,
  placeSession,
  toolsItsLaunchPublished,
  launchToolsWhere,
}) {
  await step(
    '57 a dynamic workflow draws a tree, its finished phases open, and a child reads (108/112)',
    async () => {
      // Exercise the real SDK, normalization registry, IPC and renderer with a small native workflow:
      // Haiku, two phases, three agents and no tools. Assert one tree on one row with real content.
      // `.entry[data-item]` counts visible transcript items in the current mode, not workflow frames,
      // so a row ceiling cannot prove chatter suppression (the DOM fixture varies frame count instead).
      // Hook names must be literal for the hook census.
      const READ_ROWS = `
        const wrappers = [...document.querySelectorAll('[data-cy=transcript] .entry[data-item]')]
        return {
          // ⚠️ **\`TranscriptView\` is rendered by \`ChildWorkViewer\` too, with the same hook** — so
          // this read has to be taken while there is exactly ONE of them on screen, or it counts a
          // child's rows as the parent's. Asserted rather than assumed, because the overlay this
          // step opens later would make it silently wrong.
          surfaces: document.querySelectorAll('[data-cy=transcript]').length,
          total: wrappers.length,
          chatter: wrappers.filter((el) => el.querySelector('[data-cy=chatter-entry]')).length,
          unrecognized: wrappers.filter((el) => el.querySelector('[data-cy=unknown-entry]')).length,
          notices: wrappers.filter((el) => el.querySelector('[data-cy=notice-info]')).length,
          trees: document.querySelectorAll('[data-cy=transcript] [data-cy=workflow-entry]').length,
          onTree: wrappers.filter((el) => el.querySelector('[data-cy=workflow-entry]')).length,
          // 727 · each tree is a RUN, named by its task id — two trees for one run is the fold.
          runs: [...document.querySelectorAll('[data-cy=transcript] [data-cy=workflow-entry]')].map(
            (el) => el.dataset.taskId ?? '',
          ),
        }`
      // As a worker, on its second launch; see {@link aWorkerIdentity}. Every launch is offered
      // `Workflow`; the paired read below asserts BroBot's is too.
      const worker = await aWorkerIdentity(cdp)
      await placeSession(cdp, {
        forced:
          'provider: claude (+ model, approvalMode auto on turn 1, profileId — a worker, whose launch is offered Workflow: 722)',
        provider: 'claude',
        profileId: worker,
        cwd: SCRATCH,
        model: CHEAP_CLAUDE,
        // Unattended: `Workflow` is approval-gated, so without this the app correctly stops and asks and
        // the step times out waiting for a tree that cannot exist. Not a weakening: the permission
        // bracket is other steps' subject (4, 5, 5b, 18, 22, 31, 34), and steps 22 and 34 use the same
        // flag.
        approvalMode: 'auto',
        // Explicit about the shape (two phases, three agents) so assertions can be exact, silent about
        // what the agents write so the turn stays short.
        prompt:
          'Use the Workflow tool once, with ultracode off and no other tools.\n' +
          'The script must declare exactly two phases, "Draft" and "Judge"; ' +
          'fan out three agents in Draft, each returning one short sentence, ' +
          'then one agent in Judge that picks a favourite.\n' +
          // Load-bearing: `Workflow` returns at once with a task id and runs in the background, and the
          // provider kills the run when the turn ends, so a model that answers straight away leaves the
          // run recorded as `"status":"killed"`.
          'Do not end your turn while the workflow is still running: wait for it to finish, then ' +
          'reply with the judge’s pick and nothing else.',
      })

      // Read the launch before waiting for the tree: every launch is offered `Workflow`, and one that
      // is not is the app withholding it, named in seconds rather than after 180.
      const init = await toolsItsLaunchPublished(worker)
      /**
       * The Workflow calls this conversation's ledger holds so far; `null` with no ledger on disk,
       * where the rule of exactly one stands. Read after the DOM read it bounds, so a call landing
       * between the two reads cannot become a red.
       */
      const workflowCallsSoFar = () =>
        init === null
          ? null
          : Number(
              JSON.parse(
                queryDatabase(
                  join(EVIDENCE, 'user-data', 'brobot2.sqlite'),
                  "SELECT count(*) AS n FROM events WHERE type = 'tool_call' " +
                    `AND session_id = '${init.session}' AND json_extract(payload, '$.name') = 'Workflow'`,
                ) || '[{"n":0}]',
              )[0].n,
            )
      if (init !== null && !init.offered.includes('Workflow')) {
        throw new Error(
          `${init.session} runs as the worker "${worker}" and its launch published no Workflow tool ` +
            `(${init.tools.length} tools; of the provider's own delegation: ` +
            `${JSON.stringify(init.offered)}) — every agent keeps its provider's own sub-agents, ` +
            'so this is the app withholding it, not the provider choosing',
        )
      }
      // The paired arm: BroBot's own Claude launch is offered `Workflow` too. Every agent keeps its
      // provider's own sub-agents, so a BroBot launch without it throws; with no BroBot Claude launch
      // to read, say so rather than pass over nothing.
      const brobotLaunch =
        init === null
          ? null
          : launchToolsWhere(
              join(EVIDENCE, 'user-data', 'brobot2.sqlite'),
              `p.profile_id = '${BROBOT_PROFILE_ID}' AND p.provider = 'claude'`,
            )
      if (brobotLaunch !== null && !brobotLaunch.offered.includes('Workflow')) {
        throw new Error(
          `BroBot's own Claude launch ${brobotLaunch.session} published no Workflow tool ` +
            `(${brobotLaunch.tools.length} tools; of the provider's own delegation: ` +
            `${JSON.stringify(brobotLaunch.offered)}) — every agent keeps its provider's own ` +
            'sub-agents, so this is the app withholding it',
        )
      }
      const delegationClaim =
        brobotLaunch === null
          ? unasserted(
              init === null
                ? 'the paired negative — there is no ledger on disk to read either launch from'
                : 'the paired negative — this run’s ledger holds no BroBot Claude launch to read it from',
            )
          : asserted(
              `the worker's launch (${init.session}) was offered Workflow, and BroBot's own ` +
                `(${brobotLaunch.session}, ${brobotLaunch.tools.length} tools) was too — of ` +
                `${JSON.stringify(nativeDelegationTools())} it published ` +
                `${JSON.stringify(brobotLaunch.offered)}`,
            )

      // The tree, on the row that launched it. `waitFor` rather than a fixed sleep: the first
      // `task_started` lands a few seconds after the tool call.
      const tree = await waitFor(
        'the workflow tree',
        async () =>
          await cdp.evaluate(`
            const el = document.querySelector('[data-cy=workflow-entry]')
            if (!el) return null
            return {
              status: el.dataset.status,
              inToolRow: Boolean(el.closest('[data-cy=tool-entry]')),
              expanded: document.querySelector('[data-cy=workflow-head]')?.getAttribute('aria-expanded'),
              trees: document.querySelectorAll('[data-cy=workflow-entry]').length,
              runs: [...document.querySelectorAll('[data-cy=workflow-entry]')].map((el) => el.dataset.taskId ?? ''),
              name: document.querySelector('[data-cy=workflow-name]')?.textContent?.trim() ?? '',
            }`),
        180_000,
      )
      if (!tree.inToolRow)
        throw new Error('the tree is not inside its tool row — the anchor did not bind')
      if (tree.expanded !== 'false')
        throw new Error(`the tree opened itself: aria-expanded=${tree.expanded}`)
      // One tree per Workflow call, bounded by the calls the ledger holds; see {@link workflowCallsSoFar}.
      const callsAtTheTree = workflowCallsSoFar()
      if (tree.trees < 1 || tree.trees > (callsAtTheTree ?? 1)) {
        throw new Error(`${tree.trees} trees for ${callsAtTheTree ?? 1} Workflow call(s)`)
      }
      const doubledAtTheTree = oneTreePerRun(tree.runs)
      if (doubledAtTheTree !== null) throw new Error(doubledAtTheTree)

      // The drawer must stay quiet while it runs; read on the live page, the only place the five
      // traces exist together.
      await ensureTab(cdp, 'open')
      // The two section hooks are written literally: the tab-flow walk refuses a hook assembled at
      // runtime, since it cannot attribute it to a tab, and "a check that cannot run must not look like
      // one that passed."
      const quiet = await cdp.evaluate(`
        return {
          workflowRows: document.querySelectorAll('[data-cy=panel-workflows] [data-cy=panel-row]').length,
          agentRows: document.querySelectorAll('[data-cy=panel-agents] [data-cy=panel-row]').length,
          // 080's five traces, by their real names: the Open tab's dot and the header count.
          tabDot: Boolean(document.querySelector('[data-cy=drawer-tab-attention]')),
          badge: Boolean(document.querySelector('[data-cy=session-panel-badge]')),
          waiting: document.querySelector('[data-cy=session-panel]')?.dataset.waiting ?? '(none)',
        }`)
      // Paired positive, so the three negatives below cannot pass on a panel that never rendered.
      const callsAtTheDrawer = workflowCallsSoFar()
      if (quiet.workflowRows < 1 || quiet.workflowRows > (callsAtTheDrawer ?? 1)) {
        throw new Error(
          `the Open tab shows ${quiet.workflowRows} workflow rows for ${callsAtTheDrawer ?? 1} ` +
            `Workflow call(s) — 107 §1 asks for exactly one per call, and never its N children`,
        )
      }
      if (quiet.waiting !== '0')
        throw new Error(`the workflow counted into waiting: ${quiet.waiting}`)
      if (quiet.tabDot || quiet.badge) {
        throw new Error(
          `a busy workflow raised attention it may not: ${JSON.stringify(quiet)} — this is 080's ` +
            `line, and the amber channel belongs to things that are waiting on YOU`,
        )
      }

      // Let it finish, then read the whole thing at once.
      const done = await waitFor(
        'the workflow to finish',
        async () =>
          await cdp.evaluate(`
            const el = document.querySelector('[data-cy=workflow-entry]')
            if (!el || el.dataset.status === 'running') return null
            return { status: el.dataset.status }`),
        300_000,
      )
      // Accept any terminal workflow state, including killed, but never running: the provider can
      // stop background work when the parent turn ends. The app must still let a terminal phase
      // open and its agents be read. Report the actual state; a killed run does not prove the app
      // renders a workflow the provider allowed to finish.
      if (done.status === 'running')
        throw new Error('the wait returned while the run was still running')
      if (done.status !== 'completed' && done.status !== 'unfinished' && done.status !== 'failed') {
        throw new Error(`the run ended in an unknown state: ${done.status}`)
      }

      // The count that is the whole design: whatever number of frames the run sent, none may be a row.
      const entries = await cdp.evaluate(READ_ROWS)
      if (entries.total === 0) {
        throw new Error(
          'the entry selector matched nothing after a turn that ended — a count of zero here is ' +
            'this file reading the wrong markup, not the app drawing nothing',
        )
      }
      if (entries.surfaces !== 1) {
        throw new Error(
          `${entries.surfaces} transcripts are on screen — the child viewer renders one too, so ` +
            `every count below would be reading two conversations as one`,
        )
      }
      // The frames fold onto the tool row that launched them; a fold giving each frame its own card
      // would draw one tree per heartbeat (7 to 12 per run measured).
      // One tree per Workflow call, and the number of calls is the provider's: its workflow harness
      // relays this step's prompt to every agent headed "[Workflow harness — user request] … this
      // request wins", so Haiku's children hunt for a Workflow tool they are not given and the parent
      // relaunches. So trees are bounded by the calls the ledger holds, read after the DOM; a tree per
      // frame still overruns it. With no ledger on disk the rule of one stands.
      const workflowCalls = workflowCallsSoFar()
      if (entries.trees < 1 || entries.trees > (workflowCalls ?? 1)) {
        throw new Error(
          `the turn drew ${entries.trees} workflow trees for ${workflowCalls ?? 1} Workflow ` +
            `call(s) — 078's rule is that however many frames arrive they fold onto ONE tree per ` +
            `call. Zero means the tree never reached the transcript; more trees than calls means the fold`,
        )
      }
      // Not implied by the line above: a tree rendered inside the transcript but outside the item loop
      // counts in `trees` and not here, and the panel's "show me this in the conversation" click could
      // never reach it.
      if (entries.onTree !== entries.trees) {
        throw new Error(
          `${entries.trees} tree(s) sit on ${entries.onTree} transcript rows — each is a facet of ` +
            `its own Workflow call and belongs to exactly one of them`,
        )
      }
      // Each tree is a different run: a fold drawing one run on two rows would pass both bounds above
      // whenever the model called Workflow twice.
      const doubled = oneTreePerRun(entries.runs)
      if (doubled !== null) throw new Error(doubled)
      // A second call is the provider's; said here so no one attributes it to the app.
      const callsSentence =
        workflowCalls !== null && workflowCalls > 1
          ? `the PROVIDER's: the model called Workflow ${workflowCalls} times, not once as asked — ` +
            `the provider's workflow harness relays this prompt to every workflow agent ("this ` +
            `request wins"), they look for a Workflow tool they are not given, and the parent ` +
            `relaunches. ${entries.trees} tree(s) for ${workflowCalls} calls, one per run, is 078's ` +
            'rule holding; the reads below take the first tree'
          : null
      const callsClaim = callsSentence === null ? null : unasserted(callsSentence)
      // No ceiling on `.entry[data-item]`: it is the conversation's length in the current mode, which
      // the frame-folding rule is not about. A ceiling on the reconstructed count would not catch a
      // per-frame fold either (it would make `unknown` chatter, which the reconstruction subtracts),
      // and a real turn's count has never been measured.
      // The rule is asserted where frame count can be varied (12 and 24 frames in
      // `transcript-rows.dom.test.ts`). This step asserts what only it can reach: a tree from the real
      // SDK, normalizer and IPC arrives as one tree on one row with real content. The counts below are
      // reported context, not checks.
      const conversation = entries.total - entries.chatter - entries.notices
      // The floor, so nothing here passes over a transcript that is all chatter: a turn that ended
      // said something, called the tool, and was answered — three rows that cannot be chatter.
      if (conversation < 3) {
        throw new Error(
          `the transcript is ${conversation} conversation rows of ${entries.total} — the prompt, ` +
            `the Workflow row and the reply must all be there, so this is the classifier, not the turn`,
        )
      }

      // Expanded: phases, and the restraint that only the running one lists rows.
      await clickWhenReady(cdp, 'workflow-head')
      const open = await waitFor('the expanded tree', async () =>
        cdp.evaluate(`
          const tree = document.querySelector('[data-cy=workflow-tree]')
          if (!tree) return null
          return {
            // ⚠️ **A prefix match counts the chip, the tally and (since 112) the head and the
            // chevron as well** — it was reporting 3× the phases and nobody noticed, because this
            // number is printed rather than asserted. Narrowed to the sections themselves.
            phases: [...document.querySelectorAll('[data-cy^=workflow-phase-]')].filter((el) => /^workflow-phase-\\d+$/.test(el.dataset.cy)).length,
            // 112: a FINISHED phase is a disclosure now, and this is the state before it is asked.
            // ⚠️ Found by PREFIX, not by \`-1\`: the index is the provider's own and this step must
            // fail with "not expandable" rather than with "no tree" if a run ever numbers from 0.
            //
            // ⛔ **And by \`data-state=done\`, not "the first one" (117).** The head below used to be
            // whichever phase came first, and the row count beside it was taken over the WHOLE
            // tree — both on the assumption stated at the assertions: *"the run has FINISHED, so
            // every phase is done"*. **That assumption is false for every run this instrument has
            // ever produced.** The provider kills a workflow when the model stops talking (113),
            // which freezes whatever phase was live: measured in 117's own run, Draft's three
            // agents were \`done\` and Judge's one was \`running\` at the kill, with the manifest
            // recording \`"status":"killed"\` and \`Error: Workflow aborted\`. A live phase lists its
            // rows — that is 107's restraint working — so the tree-wide count read 1 and the step
            // failed the app for being right. Scoped to the finished phase's own section, which is
            // what 107 §3 and 112's ticket are actually about.
            finished: (() => {
              const section = [...document.querySelectorAll('[data-cy^=workflow-phase-]')]
                .filter((el) => /^workflow-phase-\\d+$/.test(el.dataset.cy))
                .find((el) => el.dataset.state === 'done')
              if (!section) return null
              const head = section.querySelector('[data-cy^=workflow-phase-head-]')
              return {
                cy: head ? head.dataset.cy : null,
                tag: head ? head.tagName : '',
                expanded: head ? head.getAttribute('aria-expanded') : '',
                rows: section.querySelectorAll('[data-cy=workflow-agent]').length,
              }
            })(),
            // Kept, and PRINTED rather than asserted: it is the tree-wide count, which is now known
            // to be a fact about how far the provider got rather than about this app's restraint.
            agentRows: document.querySelectorAll('[data-cy=workflow-agent]').length,
            // ⛔ **118, from 117 §2: no row may still claim to be LIVE once the run is over.**
            // \`workflowAgentFacets\` used to map \`state:'running'\` straight to *working · live* with
            // no reference to the run's own status, so a killed run drew a spinning row forever
            // under a head that already said it had ended. This is the one assertion in this step
            // that is true whichever way the run finished — a completed run has no \`running\` agent
            // left, and a killed one now reads \`unknown\` — so it costs no flakiness to make.
            liveRows: [...document.querySelectorAll('[data-cy=workflow-agent]')]
              .map((row) => row.querySelector('[data-cy=agent-state]'))
              .filter((plate) => plate && plate.dataset.being === 'live').length,
            tallies: [...document.querySelectorAll('[data-cy=workflow-phase-tally]')].map((t) => t.textContent.replace(/\\s+/g, ' ').trim()),
            scrolls: getComputedStyle(tree).overflowY,
            usage: document.querySelector('[data-cy=workflow-usage]')?.textContent?.trim() ?? '',
            hasOutput: Boolean(document.querySelector('[data-cy=workflow-open-output]')),
          }`),
      )
      if (open.scrolls !== 'auto')
        throw new Error(`the expanded tree does not own its scroll: overflow-y=${open.scrolls}`)
      if (!open.usage)
        throw new Error('the run reported no usage at all — 086 asks for the numbers')
      // Assert `phases`, not just print it, or a tree that drew no phase sections passes. Compare with
      // the tally count: "as many tallies as phase sections" is an app invariant, where "exactly two"
      // would test whether the model followed the prompt.
      if (open.phases === 0) throw new Error('the expanded tree drew no phase sections at all')
      // No guard that the tree discloses agent rows: `listsByDefault(state)` is `running || failed`, so
      // a phase in state `done` lists nothing until asked. A finished run with two `done` phases
      // (tallies `3 agents · done` and `1 agent · done`) correctly shows no rows.
      // So the non-vacuity guard lives after the finished phase is opened, below; what stays here is
      // that whatever is on screen unasked must not claim to be live. `agentRows` is reported.
      if (open.liveRows > 0) {
        throw new Error(
          `${open.liveRows} of ${open.agentRows} agent row(s) still read "live" after the run ` +
            `ended '${done.status}' — 117 §2's frozen row: the provider stopped saying, and the ` +
            `plate is claiming to know it is working`,
        )
      }
      if (open.tallies.length !== open.phases) {
        throw new Error(
          `${open.phases} phase section(s) but ${open.tallies.length} tally line(s) — one of the ` +
            `two selectors is reading something it is not about`,
        )
      }

      // Read a finished phase from a real workflow when one exists. A killed run may have none, so
      // report that claim as not asserted rather than either a product failure or a fabricated
      // pass. Retain the claims already measured about the tree, its tool-row anchor, collapsed
      // default, terminal state and tallies.
      if (!open.finished) {
        return notAsserted(
          `112's disclosure — the run ended '${done.status}' with no phase at 'done' ` +
            `(${open.phases} section(s), tallies ${JSON.stringify(open.tallies)}), so there is no ` +
            `finished phase to open. Asserted anyway: ${entries.trees} tree(s) on ${entries.onTree} ` +
            `row(s), one per run, anchored and closed by default, ` +
            `${entries.total} transcript row(s) of which ${conversation} are conversation, drawer quiet ` +
            `(${quiet.workflowRows} workflow row(s), waiting ${quiet.waiting}), ${open.agentRows} agent ` +
            `row(s) disclosed unasked and none live, usage "${open.usage}"` +
            // The provider's part, said here too: this is the path the step's own comments call the common
            // one.
            (callsSentence === null ? '' : ` · ${callsSentence}`),
        )
      }
      if (open.finished.tag !== 'BUTTON') {
        throw new Error(
          `a finished phase is not expandable (<${open.finished.tag}>) — 112's ticket, back`,
        )
      }
      if (open.finished.expanded !== 'false')
        throw new Error(
          `a finished phase starts expanded (${open.finished.expanded}) — 107's restraint is gone`,
        )
      if (open.finished.rows !== 0)
        throw new Error(
          `${open.finished.rows} agent rows in a FINISHED phase before anyone asked — 107's restraint is gone`,
        )

      // `cy` is the HEAD's own hook, read off the page — not composed here.
      await clickWhenReady(cdp, open.finished.cy)
      const rows = await waitFor('the agent rows of a finished phase', async () =>
        cdp.evaluate(`
          const section = [...document.querySelectorAll('[data-cy^=workflow-phase-]')]
            .filter((el) => /^workflow-phase-\\d+$/.test(el.dataset.cy))
            .find((el) => el.dataset.state === 'done')
          const list = section ? section.querySelectorAll('[data-cy=workflow-agent]') : []
          if (list.length === 0) return null
          return {
            count: list.length,
            label: section.querySelector('[data-cy=workflow-agent-label]')?.textContent?.trim() ?? '',
            summary: section.querySelector('[data-cy=workflow-agent-summary]')?.textContent?.trim() ?? '',
            // ⛔ **118's assertion, moved to where it cannot be vacuous** (162 §3). The run is
            // terminal and these rows are on screen because we asked for them, so a plate still
            // reading \`live\` here is 117 §2's frozen row with nothing to hide behind.
            liveRows: [...list]
              .map((row) => row.querySelector('[data-cy=agent-state]'))
              .filter((plate) => plate && plate.dataset.being === 'live').length,
            // Reported, not asserted: whether the finished phase's first row is also the document's
            // first depends on what the other phases are doing. See the scoped click below.
            firstInTree: document.querySelector('[data-cy=workflow-agent-label]') ===
              section.querySelector('[data-cy=workflow-agent-label]'),
          }`),
      )
      // The rows exist by construction (`waitFor` above returns null until they do), so this claim has
      // something under it.
      if (rows.liveRows > 0) {
        throw new Error(
          `${rows.liveRows} of ${rows.count} disclosed agent row(s) still read "live" after the ` +
            `run ended '${done.status}'`,
        )
      }

      // The row opens the child's own transcript.
      // Click inside the finished phase: `clickWhenReady` hands `[data-cy="<name>"]` to a bare
      // `querySelector` and takes the first match in the document, and a `running` or `failed` phase
      // (which lists rows unasked) can sit above the finished one in DOM order, e.g. one failing Draft
      // agent or an overlapping pipeline.
      const opened = await cdp.evaluate(`
        const section = [...document.querySelectorAll('[data-cy^=workflow-phase-]')]
          .filter((el) => /^workflow-phase-\\d+$/.test(el.dataset.cy))
          .find((el) => el.dataset.state === 'done')
        const label = section && section.querySelector('[data-cy=workflow-agent-label]')
        if (!label) return null
        label.click()
        return label.textContent.trim()`)
      if (!opened) {
        throw new Error(
          'the finished phase disclosed rows but none of them is a button — a row that cannot be ' +
            "opened is 112's ticket with an extra step",
        )
      }
      const child = await waitFor('the child transcript', async () =>
        cdp.evaluate(`
          const el = document.querySelector('[data-cy=child-work-viewer]')
          if (!el) return null
          return {
            refused: document.querySelector('[data-cy=child-work-refusal]')?.textContent?.trim() ?? '',
            file: document.querySelector('[data-cy=child-work-name]')?.textContent?.trim() ?? '',
            run: document.querySelector('[data-cy=child-work-run]')?.textContent?.trim() ?? '',
            raw: Boolean(document.querySelector('[data-cy=child-view-raw]')),
            body: (el.textContent ?? '').replace(/\\s+/g, ' ').trim().length,
            // 113: what \`body\` could never say. The overlay's own chrome makes a character count
            // non-zero on a transcript that folded to nothing, so the number was unfalsifiable.
            // The viewer states the case itself, and the rows are countable.
            // ⚠️ **These two are DIFFERENT numbers and 113 conflated them** (114). \`empty\` is the
            // viewer's own \`items.length === 0\` — the FOLD produced nothing. \`rows\` is
            // \`.entry[data-item]\`, which this dispatch established is one wrapper per item **in
            // the current mode**, and the child viewer renders on \`mode="normal"\`. A child file
            // made only of the harness's \`attachment\` records — 60 of them across the 30 files 112
            // measured — folds to items and draws no rows, and the single conflated throw would
            // have blamed the importer for a mode filter doing its job.
            rows: el.querySelectorAll('.entry[data-item]').length,
            empty: Boolean(document.querySelector('[data-cy=child-work-empty]')),
          }`),
      )
      if (child.refused) throw new Error(`the child transcript would not open: ${child.refused}`)
      if (child.empty) {
        throw new Error(
          'the child transcript folded to nothing — the file was located and read, so this is the ' +
            'importer or the fold, not the path to it',
        )
      }
      if (child.rows === 0) {
        throw new Error(
          'the child folded items and the conversation mode drew none of them — a reader opening ' +
            'this agent gets a blank page, which is a real finding about what a child file is made of',
        )
      }
      // `\.`, not `\\.`: this assertion runs in node, not in the page, so no template literal eats a
      // backslash and `\\.` would ask for a literal backslash in the filename. (In the injected
      // expressions above, `\\` is right.) Ask which side of the template boundary a regex is on.
      if (!/^agent-.+\.jsonl$/.test(child.file))
        throw new Error(`the child viewer named "${child.file}", not an agent transcript`)
      if (!child.raw) throw new Error('the child transcript opened without its Raw view')
      await cdp.screenshot('child-transcript')
      await clickWhenReady(cdp, 'close-overlay')

      // The output file, as a document with both views.
      // Asserted for a run that returned, reported loudly for one that did not: `output_file` arrives
      // on the terminal `task_notification`, and a killed run never sends one (the manifest says
      // `"status":"killed"`, `Error: Workflow aborted`). An unconditional check would test whether the
      // provider let the run finish, not the footer. The absence is carried into the step's result
      // line so it never passes quietly. No run so far has exercised the output document live.
      // The subject is the button, not the outcome word: `normalize.ts` reads `output_file` off the
      // terminal `task_notification` regardless of outcome and `WorkflowEntry.vue` renders the button
      // on `v-if="run.outputFile"` alone, so a `failed` run can legitimately offer a document.
      // Whenever a button exists, the document behind it must open with both views; only whether a
      // button exists depends on the provider, so a completed run must have one.
      if (done.status === 'completed' && !open.hasOutput) {
        throw new Error(
          'a COMPLETED run offers no output — either the provider sent no `output_file` (a real ' +
            'finding, say so) or the footer is not reading it',
        )
      }
      const outputAsserted = open.hasOutput
      let doc = null
      if (outputAsserted) {
        await clickWhenReady(cdp, 'workflow-open-output')
        doc = await waitFor('the output document', async () =>
          cdp.evaluate(`
          const body = document.querySelector('[data-cy=document-body]')
          if (!body) return null
          return {
            view: body.dataset.view,
            markdown: Boolean(document.querySelector('[data-cy=doc-view-markdown]')),
            raw: Boolean(document.querySelector('[data-cy=doc-view-raw]')),
            name: document.querySelector('[data-cy=workflow-output-name]')?.textContent?.trim() ?? '',
            refused: document.querySelector('[data-cy=workflow-output-refusal]')?.textContent?.trim() ?? '',
          }`),
        )
        if (doc.refused) throw new Error(`the output would not open: ${doc.refused}`)
        if (!doc.markdown || !doc.raw)
          throw new Error(
            'the output opened without the Markdown/Raw toggle — 107 §4 asks for both',
          )
      }
      // A typed sub-claim: a killed run offers no output document, a claim this step could not reach
      // rather than one it made.
      const outputClaim = outputAsserted
        ? asserted(`output "${doc.name}" opened as a document on ${doc.view}`)
        : unasserted(
            `no output document offered: the run ended '${done.status}' without returning, so there is no output_file`,
          )

      // Close only the overlay that was opened: the child overlay closes itself above, and when the
      // run is killed there is no output overlay, so an unconditional click would wait 30 s for a
      // control that is correctly absent.
      await cdp.screenshot('workflow-tree-and-output')
      if (outputAsserted) await clickWhenReady(cdp, 'close-overlay')
      return claims(
        asserted(
          `the run ended '${done.status}' · ` +
            `${entries.trees} tree(s), one per run, each on its tool row, ${conversation} conversation rows of ${entries.total} entries ` +
            `(${entries.chatter} chatter, ${entries.unrecognized} unmapped, ${entries.notices} ` +
            `lifecycle) · ` +
            `${open.phases} phases (${open.tallies.join(' | ')}) · usage "${open.usage}" · ` +
            `${open.agentRows} row(s) listed unasked across the tree, 0 of them in the finished phase · ` +
            `which expanded to ${rows.count} rows (${rows.label}${rows.summary ? ` ${rows.summary}` : ''})` +
            `${rows.firstInTree ? '' : ', and was NOT the first row in the tree'} · ` +
            `opened "${opened.slice(0, 40)}" · ` +
            `child "${child.file}"${child.run ? ` in ${child.run}` : ''}, ${child.rows} row(s) / ` +
            `${child.body} chars on paper · ` +
            `the drawer stayed quiet (${quiet.workflowRows} workflow row, no dot, no badge)`,
        ),
        outputClaim,
        delegationClaim,
        ...(callsClaim === null ? [] : [callsClaim]),
      )
    },
  )
}
