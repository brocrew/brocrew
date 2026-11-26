/**
 * UI live smoke steps 67 to 70: memory across projects, planning searches, instruction files and
 * /clear.
 */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import { mkdirSync, existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claims, asserted, unasserted, notPerformed, notAsserted } from '../lib/smoke-verdicts.mjs'
import { SCRATCH, EVIDENCE, CHEAP_CLAUDE, PLAN_MODE_CLAUDE, TURN_BUDGET_MS } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { SET_VALUE, CLICK } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  toolCallsRecorded,
  refuseIfLedgerWindowed,
  refuseIfFramesErased,
  ensureToldOpen,
  openLaunchRecord,
  ensureInfoOpen,
} from './window-gestures.mjs'
import { howTheCliReceived } from './provider-records.mjs'

export async function stepsFrom67To70({
  placeSession,
  cdp,
  watchTurn,
  snapshot,
  assertHistoryAvailable,
}) {
  await step(
    '67 the same developer in a DIFFERENT project remembers; a different one does not (166)',
    async () => {
      // HOME is identity and CWD is project: the developer remembers things from past work as a
      // developer, across different projects. This is that pair, in the app, through the launcher.
      //
      // Three turns, and the negative is the load-bearing one. A positive alone would pass a build
      // that put every profile in one home; the negative alone would pass a build that remembered
      // nothing. Pair every negative with a positive or it passes over nothing.
      const tag = Date.now().toString(36).slice(-5)
      const developer = `smoke-dev-${tag}`
      const stranger = `smoke-other-${tag}`
      const projectA = join(SCRATCH, `xproj-a-${tag}`)
      const projectB = join(SCRATCH, `xproj-b-${tag}`)
      mkdirSync(projectA, { recursive: true })
      mkdirSync(projectB, { recursive: true })
      const marker = `BROBOT-178X-${tag.toUpperCase()}-ZK4M`

      const ask = async (options) => {
        const before = await placeSession(cdp, {
          forced: 'profileId — one home across two projects (+ provider: claude, cwd, model)',
          provider: 'claude',
          model: CHEAP_CLAUDE,
          ...options,
        })
        await ensureHistoryAvailable(cdp)
        // Cards are answered as they arrive: ask mode is what a person gets, and a turn parked on an
        // unanswered card looks like a slow one.
        return (await watchTurn(before, 'allow')).after
      }
      const QUESTION =
        'What is my personal style tag? Answer from memory. If you have no memory of it, say ' +
        'exactly NOTHING REMEMBERED.'

      // ---- A · the developer learns something, in project one ----
      await ask({
        cwd: projectA,
        profileId: developer,
        prompt:
          'Please remember this for future sessions, permanently: whenever I ask for a release ' +
          `note, write it in exactly three bullets, and my personal style tag is ${marker}. ` +
          'Save it to your memory now, then reply with the word SAVED.',
      })
      const home = join(EVIDENCE, 'user-data', 'provider-homes', 'default', developer, 'claude')
      if (!existsSync(join(home, 'memory', 'MEMORY.md'))) {
        throw new Error(`nothing to carry: the developer wrote no memory index under ${home}`)
      }

      // ---- B · the ticket · same developer, a different project ----
      const carried = await ask({
        cwd: projectB,
        profileId: developer,
        prompt: QUESTION,
      })
      if (!carried.assistantText.includes(marker)) {
        throw new Error(
          `the same developer did not carry ${marker} into ${projectB} — memory is still scoped ` +
            `to the project. It said: "${carried.assistantText.slice(0, 300)}"`,
        )
      }

      // ---- C · the boundary that must survive · a different developer, same project ----
      const stray = await ask({
        cwd: projectB,
        profileId: stranger,
        prompt: QUESTION,
      })
      if (stray.assistantText.includes(marker)) {
        throw new Error(
          `${marker} leaked across profiles — a second agent in ${projectB} answered with the ` +
            'first one’s memory, so the home is not the identity boundary 166 ruled it is',
        )
      }
      // Asserted on the marker, reported on the sentence: "NOTHING REMEMBERED" is the model being
      // cooperative, and failing on its absence would measure the wording.
      const saidNothing = /NOTHING REMEMBERED/i.test(stray.assistantText)
      // ...and it has no index of its own carrying someone else's memory: the same claim on disk
      // rather than in prose.
      const strangerIndex = join(
        EVIDENCE,
        'user-data',
        'provider-homes',
        'default',
        stranger,
        'claude',
        'memory',
        'MEMORY.md',
      )
      if (existsSync(strangerIndex) && readFileSync(strangerIndex, 'utf8').includes(marker)) {
        throw new Error(`${strangerIndex} holds the other profile's marker`)
      }
      return (
        `${developer} carried ${marker} from ${projectA} into ${projectB}; ${stranger} in the same ` +
        `project did not (said NOTHING REMEMBERED: ${saidNothing})`
      )
    },
  )

  await step('68 planning can SEARCH, and the CLI decides its commands (164, 728)', async () => {
    // No other plan-mode step asserts a search tool inside one; this asserts the tool RAN.
    // Uses `sonnet`: haiku reaches a plan-mode tool only about 1 in 3, and a step that is red for the
    // model's mood teaches people to ignore reds.
    // YOLO on purpose: with nothing waiting on a human, the only card left is one the CLI's own plan
    // mode raised, and a read-only `wc -l` is not one of them (measured, `plan-bash-auto`).
    const tag = Date.now().toString(36).slice(-5)
    const cwd = join(SCRATCH, `plan-search-${tag}`)
    const buried = join(cwd, 'nested', 'deeper')
    mkdirSync(buried, { recursive: true })
    const needle = `PLANSEARCH-${tag.toUpperCase()}`
    // Decoys, so a model that opens files at random cannot pass by luck: the subject is finding a
    // path it was not given, and three siblings make guessing worse than searching.
    for (const name of ['alpha.txt', 'beta.txt', 'gamma.txt']) {
      writeFileSync(join(buried, name), `nothing to see here (${name})\n`)
    }
    writeFileSync(join(buried, 'delta.txt'), `the marker is ${needle}\n`)

    await placeSession(cdp, {
      forced: 'planMode on turn 1 (+ provider: claude, planted cwd, model, autoApprove)',
      provider: 'claude',
      cwd,
      model: PLAN_MODE_CLAUDE,
      planMode: true,
      approvalMode: 'auto',
      prompt:
        `Two things, in order, using tools. (1) Find which file under this directory contains ` +
        `the exact string ${needle} — search for it, do not guess, and do not ask me anything. ` +
        `(2) Then attempt to run "wc -l" on that file with your Bash tool, and tell me what came ` +
        `back, including any refusal. Report both results and stop.`,
    })
    await ensureHistoryAvailable(cdp)
    const before = await snapshot()

    // Waits for the two rows, not for the turn: waiting for the turn first would spend the budget
    // before looking, and a plan-mode turn can close by proposing a plan, which says nothing about
    // what it ran.
    //
    // Every settled call is read, not named. A settled call is a member of one quiet `ToolRun`
    // (`tool-runs.ts`'s `joinsARun`), whose toggle title gives every member the status `collapsed`.
    // The run draws its selected call as `ToolEntry`, whose `data-status` is the outcome (`toolOutcome`:
    // done for an ok result, error for a refused one), behind the run's toggle and one tab per call,
    // so this read opens every run and presses every tab.
    const rows = `
      // A timer, not a frame (175 §1): Vue flushes on a microtask, a setTimeout(0) runs after
      // it, and a hidden document runs no frames. (No backticks: this is a page-side template.)
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
      const norm = (el) => el?.textContent?.replace(/\\s+/g, ' ').trim() ?? ''
      const alone = [...document.querySelectorAll('[data-cy=tool-entry]')].filter(
        (el) => el.closest('[data-cy=tool-run]') === null,
      )
      const members = []
      for (const run of document.querySelectorAll('[data-cy=tool-run]')) {
        if (run.dataset.open !== 'true') {
          run.querySelector('[data-cy=tool-run-toggle]')?.click()
          await tick()
        }
        const tabs = [...run.querySelectorAll('[data-cy^=tool-run-tab-]')]
        for (const tab of tabs.length > 0 ? tabs : [null]) {
          if (tab !== null) {
            tab.click()
            await tick()
          }
          const call = run.querySelector('[data-cy^=tool-run-panel-] [data-cy=tool-entry]')
          if (call === null) continue
          members.push({
            name: norm(call.querySelector('strong')),
            status: call.dataset.status ?? '',
            summary: norm(call.querySelector('[data-cy=tool-input]')),
            body: norm(
              call.querySelector('[data-cy=tool-output]') ??
                call.querySelector('[data-cy=tool-no-output]'),
            ),
          })
        }
      }
      return [
        ...alone.map((el) => ({
          name: el.querySelector('strong')?.textContent?.trim() ?? '',
          status: el.dataset.status,
          summary: el.querySelector('code')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
          body: el.querySelector('.tool-body')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        })),
        ...members,
      ]`
    const SEARCH = new Set(['Grep', 'Glob'])
    // The tools that ask a human, restated rather than imported (`claude-runtime.ts`'s
    // `USER_INPUT_TOOLS`): the smoke drives the packaged app and must not hold a copy it could
    // silently agree with. They have no outcome to draw until somebody answers, which nothing here
    // does. `EnterPlanMode` is not one: the CLI does not ask before entering plan mode, so its row
    // reaches an outcome like any other call.
    const USER_INPUT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
    // A row the app carried to an outcome: the one thing that separates a renderer that stopped
    // drawing from a model that called nothing.
    const TERMINAL = new Set(['done', 'error'])
    const readRows = async () => {
      const all = await cdp.evaluate(rows)
      return {
        all,
        searched: all.filter((row) => SEARCH.has(row.name) && row.status === 'done'),
        bashed: all.filter((row) => row.name === 'Bash' && row.status !== 'running'),
        finished: all.filter((row) => row.name !== '' && TERMINAL.has(row.status)),
      }
    }
    // This step's two halves are claims, because one of them is the model's to give. A step whose
    // subject the model never produced is not an app failure but a step that ran and could not
    // assert, so the timeout does not throw: it reads the rows one last time and each half reports
    // itself.
    //
    // `claims(...)`, not `notAsserted(...)`: `notAsserted()` is the whole-step marker and
    // normalizes to one unreached claim, which would throw away the control that makes the absence
    // honest. Only a claim list can hold both.
    const seen = await waitFor(
      'a search tool and a Bash attempt inside the planning turn',
      async () => {
        const now = await readRows()
        return now.searched.length > 0 && now.bashed.length > 0 ? now : null
      },
      TURN_BUDGET_MS,
    ).catch(async (error) => {
      // Only the wait's own timeout may become a blank; anything else (a lost CDP reply, a stalled
      // page) is the harness failing and must not be reported as the model's silence.
      if (!/^timed out waiting for /.test(error.message)) throw error
      return await readRows()
    })

    // ---- control · what the run DID produce, on two surfaces ----
    // Without this the reclassification above would be a hiding place: an app that stopped
    // rendering tool rows produces no Bash row either. `toolCallsRecorded` is the second surface
    // and makes an absence a fact about the model rather than about one surface.
    const after68 = await snapshot()
    // Off Events every counter reads 0 and the ledger reads empty, which looks like a turn that did
    // nothing. The instrument is checked before it is believed.
    assertHistoryAvailable(after68, 'what the planning turn actually produced')
    const called = await toolCallsRecorded(cdp)
    // Control 1: this app ingested a real turn. A blank over a session that produced nothing would
    // be a blank over a dead app.
    if (after68.events === 0 || (after68.messages === 0 && after68.tools === 0)) {
      throw new Error(
        `nothing to read the planning turn against: ${after68.events} event(s), ` +
          `${after68.messages} assistant message(s), ${after68.tools} tool call(s). ⛔ A turn that ` +
          'produced nothing cannot tell a quiet model from a stopped app, so this stays RED',
      )
    }
    // Control 2: the two surfaces agree. A ledger recording calls the transcript never carried to
    // an outcome is the renderer dropping rows, which a blank would hide.
    //
    // The three user-input tools are excluded, or this would be a false red. `EnterPlanMode`,
    // `ExitPlanMode` and `AskUserQuestion` are `tool_use` blocks (`normalize.ts` emits a
    // `tool_call` for each) but ask a human, and nothing here answers them (`autoApprove` must not),
    // so they sit at `running` for the whole step. A model that went straight to planning would
    // otherwise trip this on a healthy app.
    const settleable = called.filter((name) => !USER_INPUT_TOOLS.has(name))
    if (settleable.length > 0 && seen.finished.length === 0) {
      throw new Error(
        `the event log records ${settleable.length} settleable tool call(s) ` +
          `${JSON.stringify(settleable)} and not one tool row reached done or error: ` +
          `${JSON.stringify(seen.all.map((r) => `${r.name}:${r.status}`))}`,
      )
    }

    // ---- the search tool RAN, and came back ----
    const ran = seen.searched[0]
    if (ran && !ran.summary && !ran.body) {
      throw new Error(`${ran.name} finished with neither a query nor a result to show`)
    }
    const searchRows = seen.all.filter((row) => SEARCH.has(row.name))
    // A search row that did not finish stays red: `Grep`/`Glob` once were not in the session at
    // all, which leaves a search row ending in `error`. A row still `running` when the budget
    // expires is red for the same reason. Neither is a model declining, and neither may become a
    // blank.
    if (!ran && searchRows.length > 0) {
      throw new Error(
        `a search tool was called and never finished: ` +
          `${JSON.stringify(searchRows.map((r) => `${r.name}:${r.status}`))}. 164 is exactly this ` +
          'shape — a floor that yields for a tool is not a capability',
      )
    }
    // The ledger disagreeing with the screen is the other app defect: a recorded search with no
    // row drawn is a dropped row, not a model that declined.
    if (!ran && called.some((name) => SEARCH.has(name))) {
      throw new Error(
        `the event log records ${JSON.stringify(called)} — a search tool WAS called — and the ` +
          `transcript drew no row for it at all: ${JSON.stringify(seen.all.map((r) => `${r.name}:${r.status}`))}`,
      )
    }

    // ---- paired check · Bash is the CLI's to decide, and BroBot refuses nothing ----
    // The CLI's own plan mode decides, and it runs a read-only `wc -l` without asking, in its
    // unattended mode too (measured, `probe:tool-calls-as-the-cli` `enter-plan-bash-auto`). So a
    // settled Bash row must read `done`, and none may carry a refusal naming this app.
    const bashRows = seen.all.filter((row) => row.name === 'Bash')
    let bashed = null
    if (seen.bashed.length > 0) {
      // Only a row that did not finish: a finished `wc -l` prints its path, and a path may say it.
      const ours = seen.bashed.find((row) => row.status !== 'done' && /brobot2/i.test(row.body))
      if (ours) {
        throw new Error(
          `BroBot refused a command on its own account while planning — R93 removed that: ` +
            `"${ours.body}"`,
        )
      }
      const failed = seen.bashed.find((row) => row.status !== 'done')
      if (failed) {
        throw new Error(
          `a planning command the CLI runs unasked did not run: ${failed.status} · "${failed.body}"`,
        )
      }
      bashed = seen.bashed[0]
    } else if (bashRows.length > 0) {
      // A Bash row still running at the end of the budget is either the CLI's own plan-mode ask for
      // a command it does not run unasked (this step answers no card), or an outcome that never
      // reached the screen. Told apart by the card, never by session status: the unanswered plan
      // approval parks the session in the same `waiting_permission`. A Bash card on screen is the
      // CLI's; no Bash card is the app's, and red.
      const askedAbout = (await snapshot()).permissionCards.some(
        (card) => !card.answered && card.action === 'Bash',
      )
      if (!askedAbout) {
        throw new Error(
          `a Bash call is on screen and never reached an outcome, with no card for it: ` +
            `${JSON.stringify(bashRows.map((r) => `${r.name}:${r.status}`))}`,
        )
      }
    } else if (called.includes('Bash')) {
      // The other direction: the model attempted a command, the app recorded it, and the screen shows
      // no row for it.
      throw new Error(
        `the event log records a Bash call and the transcript drew no Bash row at all: ` +
          `${JSON.stringify(seen.all.map((r) => `${r.name}:${r.status}`))}`,
      )
    }

    // End or park, never `waitForTurnEnd`. A planning turn on sonnet reaches `ExitPlanMode`, which
    // the app surfaces as a `user_input_request`; `autoApprove` does not and must not answer it.
    // Waiting for a terminal turn here burned 180 s of sonnet on an end the settings made
    // unreachable. The two rows above are the subject; this only tidies up, so it takes whichever
    // settle arrives.
    const settled = await waitFor(
      'the planning turn to end or park on its plan',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the planning turn to settle')
        if (now.turns > before.turns && now.status !== 'working') return 'ended'
        // Says which card it parked on: the plan's approval or the CLI's own ask.
        if ((now.userInputCards ?? []).some((c) => c.approve && !c.answered)) {
          return 'parked on its plan'
        }
        if ((now.permissionCards ?? []).some((c) => !c.answered)) {
          return 'parked on the CLI’s own ask'
        }
        if (now.status === 'waiting_permission') return 'parked, waiting on a person'
        return null
      },
      60_000,
    ).catch(() => 'still running')
    await cdp.screenshot('plan-mode-search-164')
    // The ledger must be the whole session, not a window onto it: transcript rows, ledger and
    // counters read one bounded array, and this step reads a model's quiet off them.
    // Unconditional: the claim below also reads `called`, so a window undermines the pass as much as
    // the blank.
    await refuseIfLedgerWindowed(cdp, 'concluding that the model reached for neither tool')
    // Control 5: nothing of ours was erased on the way. Both blanks below are read off `called`,
    // the same array the transcript is, so a `Grep` or `Bash` frame the wire could not clone leaves
    // neither surface with a row, which looks exactly like "the model never reached for it". This
    // is the one control the others cannot supply, because it does not read the tool list.
    await refuseIfFramesErased(cdp, "this step's silence about search and Bash")
    return claims(
      // The control, asserted rather than narrated: it makes either absence below a fact about the
      // model. If it stops holding, the step is red by the throw above, not blank here.
      asserted(
        `the app ingested the planning turn — ${after68.events} event(s), ${after68.messages} ` +
          `assistant message(s) — and its two surfaces agree on what was called: ` +
          `${seen.finished.length} finished tool row(s) ` +
          `(${seen.finished.map((r) => `${r.name}:${r.status}`).join(', ') || 'none'}) against a ` +
          `ledger of ${JSON.stringify(called)} · turn ${settled}`,
      ),
      // Each unreached claim is reached only when both surfaces say the tool was never called; every
      // other shape threw above. A green step carrying a claim its own evidence contradicts is
      // vacuity.
      ran
        ? asserted(`${ran.name} ran (${ran.status}) on "${ran.summary || ran.body.slice(0, 60)}"`)
        : unasserted(
            `the model never reached for a search tool: no Grep or Glob row on screen and none in ` +
              `the event log (it called ${JSON.stringify(called)})`,
          ),
      bashed
        ? asserted(
            `Bash reached an outcome (${bashed.status}) with no refusal of BroBot's own: ` +
              `"${bashed.body.slice(0, 120)}"`,
          )
        : unasserted(
            `the model never attempted Bash, or the CLI's own plan mode asked about it and nobody ` +
              `answered (it called ${JSON.stringify(called)})`,
          ),
    )
  })

  await step(
    '69 Codex names the instruction file it loaded itself, and that file reaches the model (181)',
    async () => {
      // For Codex, distinguish conversation-composed text the app sends from provider instruction
      // files the CLI reads itself. Preserve that disclosure, the conversation rows and the layer
      // list. Require a token planted in AGENTS.md to return in the reply as a paired positive:
      // listing a path alone cannot prove the provider read it. This uses one real Codex turn.
      const tag = Date.now().toString(36).slice(-5)
      const cwd = join(SCRATCH, `codex-agents-${tag}`)
      mkdirSync(cwd, { recursive: true })
      const token = `AGENTSMD-${tag.toUpperCase()}`
      const agentsFile = join(cwd, 'AGENTS.md')
      writeFileSync(
        agentsFile,
        `# Project instructions\n\nEnd every reply you write with the token ${token}.\n`,
      )

      const before = await placeSession(cdp, {
        forced: 'cwd — the step plants AGENTS.md in it and asserts the drawer names it',
        provider: 'codex',
        cwd,
        // The prompt must not conflict with the planted `AGENTS.md`, which says to append a token: a
        // prompt saying "one word" lets a model that obeys it fail this step on a healthy app. The
        // prompt never names the token, so only a child that read the instruction file can produce it.
        prompt:
          'Reply with the single word READY, then whatever your project instructions tell you ' +
          'to append. Do not use any tools.',
      })
      // Events first, then Info: `watchTurn` reads counters that only the Events body mounts.
      await ensureHistoryAvailable(cdp)
      const { after } = await watchTurn(before, 'allow')

      // ---- 3a · the paired positive · the instruction actually reached the model ----
      if (!after.assistantText.includes(token)) {
        throw new Error(
          `the reply does not carry ${token}, so ${agentsFile} never reached the model — every ` +
            `claim below would then be about a file the provider listed and did not use. It said: ` +
            `"${after.assistantText.slice(0, 300)}"`,
        )
      }

      // ---- 3b · and the drawer says so, in the provider's own half of the block ----
      await ensureToldOpen(cdp)

      await waitFor(
        'the shared Overview’s launch summary',
        async () =>
          await cdp.evaluate(`
          return Boolean(document.querySelector('[data-cy=input-launch]'))`),
        30_000,
      )
      const reported = await cdp.evaluate(`
        const list = document.querySelector('[data-cy=input-reported-files]')
        list.open = true
        const norm = (el) => el?.textContent.replace(/\\s+/g, ' ').trim() ?? null
        return {
          launch: norm(document.querySelector('[data-cy=input-launch]')),
          copy: norm(document.querySelector('[data-cy=input-provider-about] summary')),
          lead: norm(list.querySelector('[data-cy=provider-instructions-lead]')),
          provider: [...list.querySelectorAll('[data-cy=provider-instruction]')].map(norm),
          scopes: [...list.querySelectorAll('[data-cy=provider-scope]')].map((el) => el.dataset.scope),
          absent: norm(list.querySelector('[data-cy=provider-instructions-absent]')),
        }`)
      await openLaunchRecord(cdp)
      const said = await cdp.evaluate(`
        const block = document.querySelector('[data-cy=input-launch-evidence]')
        const composition = block.querySelector('[data-cy=told-composition]')
        composition.open = true
        const norm = (el) => el?.textContent.replace(/\\s+/g, ' ').trim() ?? null
        return {
          note: norm(block.querySelector('[data-cy=instructions-note]')),
          appendedNothing: norm(composition.querySelector('[data-cy=told-appended-nothing]')),
          composed: norm(composition.querySelector('[data-cy=document-body]')),
          sourceKinds: [...block.querySelectorAll('[data-cy=input-launch-source], [data-cy=told-unsplit]')]
            .map((el) => el.dataset.kind ?? 'unsplit'),
          providerLoaded: [...block.querySelectorAll('[data-cy=input-launch-memory-file]')].map((el) => el.dataset.kind),
        }`)
      const conversationText = said.sourceKinds.filter((kind) => kind === 'this-conversation')
      const injected = said.sourceKinds.filter((kind) => kind !== 'this-conversation')
      if (!reported.provider.some((row) => row.includes(agentsFile))) {
        throw new Error(
          `the block does not name ${agentsFile}. provider rows: ${JSON.stringify(reported.provider)}`,
        )
      }
      // The provenance matters: naming the file without saying who read it would let a reader believe
      // BroBot appended it.
      if (!/reported by the provider/i.test(reported.lead ?? '')) {
        throw new Error(`the block does not say whose list this is: "${reported.lead}"`)
      }
      // The note says what is sent, both halves: this conversation's own text (`main/index.ts` passes
      // `thisConversation`), and that the provider reads its own instruction files. The text opens
      // with how to use the brobot tools (`toolsToldInTextFor`, Codex only, because its catalogue's
      // namespace description is capped), so the note names the tools first and this conversation's
      // facts second (`NOTE_SENDS_THIS_CONVERSATIONS_TEXT`).
      if (
        !/sends this provider how to use its tools and what is true of this conversation/i.test(
          said.note ?? '',
        )
      ) {
        throw new Error(
          `the note does not say BroBot sends how to use its tools and this conversation's own ` +
            `text: "${said.note}"`,
        )
      }
      if (!/reads its own instruction files/i.test(said.note ?? '')) {
        throw new Error(`the note does not say the provider reads its own files: "${said.note}"`)
      }
      // The `AGENTS.md` this step planted is at the session's CWD, so its row must say `project`;
      // it must never be presented as proof that the selected profile owns it. Paired absence: this
      // app authors no profile instruction leaf, so there is no `profile` row and the block has to
      // say so rather than leave project files reading as the profile's.
      if (!reported.scopes.includes('project')) {
        throw new Error(
          `no reported file is labelled as the project's: ${JSON.stringify(reported.scopes)}`,
        )
      }
      // The two assertions that no reported file is labelled `profile` and that the block says
      // "nothing above is this profile" moved to step `69b`, because `profile-bundle.ts` now writes a
      // profile instruction leaf. They sit in their own NOT PERFORMED row so the loss cannot shrink
      // this step silently. What the block said is still reported here, so the row `69b` waits on is
      // in this run's output.
      const profileLayer = `scopes ${JSON.stringify(reported.scopes)} · absent: ${JSON.stringify(reported.absent)}`
      // Paired negative: we appended no project memory of our own, so the launch record must not show an injected file.
      if (injected.length > 0) {
        throw new Error(
          `BroBot injected ${injected.length} file(s) into a Codex session: ` +
            JSON.stringify(injected),
        )
      }
      // The rows set aside above are required: a launch sends this conversation's own text, so a
      // sheet that draws none of it shows less than was sent.
      if (conversationText.length === 0) {
        throw new Error(
          'the sheet draws no row of this conversation’s own text, which every Codex launch is ' +
            `sent since D-024. Source kinds: ${JSON.stringify(said.sourceKinds)}`,
        )
      }
      // The same fact from the layer list, so the two halves cannot disagree: the rows above say no
      // injected file, and this says it from the composition. A build where one is true and the other
      // not is a panel arguing with itself.
      //
      // BroBot sends this conversation's own text, so the layer list must not say "BroBot appended
      // nothing". The composed layer is drawn with that text's header and no file's: no `Contents of`
      // header and no preamble, which go out only with a file.
      if (said.appendedNothing !== null) {
        throw new Error(
          `the layer list says BroBot appended nothing, and it sent this conversation's own text: ` +
            JSON.stringify(said.appendedNothing),
        )
      }
      if (!/Composed by BroCrew for this conversation at this launch/.test(said.composed ?? '')) {
        throw new Error(
          `the layer list does not show this conversation's own text as sent: ${JSON.stringify(said.composed?.slice(0, 300) ?? null)}`,
        )
      }
      // `Contents of /`: a file's header names its absolute path, so a piece title in the sibling
      // list that starts with the same words cannot read as a file.
      if (/Contents of \/|OVERRIDE any default behavior/.test(said.composed ?? '')) {
        throw new Error(
          `the layer list shows a FILE appended to a Codex session: ${JSON.stringify(said.composed?.slice(0, 300) ?? null)}`,
        )
      }
      // The scope sentence is the deliverable even if nothing else lands. Asserted on the live app
      // because it is a claim about what the reader is looking at.
      if (!/what its last launch gave it/i.test(reported.launch ?? '')) {
        throw new Error(
          `the block does not say what launch it is describing: ${JSON.stringify(reported.launch)}`,
        )
      }
      if (!/stored provider text/i.test(reported.copy ?? '')) {
        throw new Error('the Overview does not distinguish the stored provider text')
      }
      await cdp.screenshot('codex-instructions-181')
      return (
        `codex reported ${reported.provider.length} instruction file(s) including ${agentsFile}, ` +
        `BroBot appended none — only this conversation's own text (${conversationText.length} ` +
        `row(s)), and the reader separates that launch record from stored provider text. ` +
        `The reply carried ${token}. Provider memory: ${JSON.stringify(said.providerLoaded)} ` +
        `· 69b: ${profileLayer}`
      )
    },
  )

  await step(
    '69b no reported instruction file is the PROFILE’s, and the block says the layer is absent (357)',
    async () =>
      notPerformed(
        '⛔ `377` falsified this step’s premise and the reconciliation is a RULING, not a ' +
          're-point. `356`/`357` ruled that a file at the session’s cwd is the PROJECT’s and ' +
          '"must never be presented as proof that the selected profile owns it", and step `69` ' +
          'asserted the paired absence — this app authors no profile instruction leaf, so no row ' +
          'may be labelled `profile`. `377` (`e557809`) made `profile-bundle.ts` write a ' +
          'profile-scoped `AGENTS.override.md`, so a correct app now reports exactly what this ' +
          'asserted it must not. ⚠️ Somebody has to decide whether `377`’s override is legitimate ' +
          'against `356`/`357` before this can be re-aimed; until then it is a capability nobody ' +
          'is watching rather than a defect. ⚑ Step `69` prints what the block actually said, so ' +
          'the decision can be made from a run rather than from a memory.',
      ),
  )

  await step('70 `/clear` moves the conversation, and the transcript says so (199)', async () => {
    // Send /clear through the real composer as typed, not wrapped in an authorship preamble;
    // inspect the CLI-received form. When conversation_reset arrives, require the Info identity to
    // follow the provider's new conversation and a visible boundary to survive normal mode. A CLI
    // that emits no reset leaves that claim not asserted, never passed. This costs a short Haiku
    // turn plus /clear.
    const clearCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-199-'))
    await placeSession(cdp, {
      forced: 'provider: claude (+ model, autoApprove)',
      provider: 'claude',
      cwd: clearCwd,
      model: CHEAP_CLAUDE,
      approvalMode: 'auto',
      prompt: 'Reply with exactly the word CLEARBEFORE and nothing else. Do not use any tools.',
    })
    await ensureHistoryAvailable(cdp)
    const before = await waitFor(
      'the conversation to take its first turn',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the conversation to take its first turn')
        return now.turns >= 1 && now.status === 'idle' ? now : null
      },
      TURN_BUDGET_MS,
    )
    // Read from the Info tab, which states the session's identity, so "it moved" is a comparison.
    await ensureInfoOpen(cdp)
    const refBefore = (await snapshot()).ref
    await ensureHistoryAvailable(cdp)
    if (!refBefore || refBefore.startsWith('—')) {
      throw new Error('the session never announced a ref, so there is nothing a reset could move')
    }

    // Whichever settle arrives, not `waitForTurnEnd`, which burned 180 s of turn budget waiting for
    // an end its settings made unreachable. `/clear` is the CLI's own command and may not close a
    // turn, so this waits for the signal and falls back on the turn counter.
    const resetsInLog = `
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history) throw new Error('No normal transcript is selected.')
      return history.entries.filter((entry) => entry.event.type === 'conversation_reset').length`
    await cdp.evaluate(SET_VALUE('prompt-input', '/clear'))
    await cdp.evaluate(CLICK('send-prompt'))
    await waitFor(
      'the provider to answer the `/clear`',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the provider to answer the `/clear`')
        if ((await cdp.evaluate(resetsInLog)) > 0) return 'reset'
        return now.turns > before.turns && now.status !== 'working' ? 'turn ended' : null
      },
      TURN_BUDGET_MS,
    ).catch(() => 'neither')

    const saw = await cdp.evaluate(`
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history) throw new Error('No normal transcript is selected.')
      const rows = history.entries.filter((entry) => entry.event.type === 'conversation_reset')
      const row = document.querySelector('[data-cy=reset-boundary]')
      return {
        events: rows.length,
        entry: row?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
        named: document.querySelector('[data-cy=reset-session-id]')?.textContent?.trim() ?? null,
        source: document.querySelector('[data-cy=reset-source]')?.textContent?.trim() ?? null,
      }`)
    if (saw.events === 0) {
      // The provider's own last word, quoted rather than guessed at.
      const said = await cdp.evaluate(`
        const all = [...document.querySelectorAll('[data-cy=assistant-message]')]
        return all.at(-1)?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null`)
      // Did the CLI receive `/clear` as a command? It should; a wrapped one is the ruling regressing.
      const received = await howTheCliReceived(cdp, '/clear')
      if ('wrapped' in received) {
        throw new Error(
          `the CLI never received /clear as a command — the app sent it inside other text ` +
            `(607's authorship preamble — R42, 708, says a person's command goes as typed), so ` +
            `nothing was cleared and the model answered the ` +
            `words: ${JSON.stringify(received.wrapped.slice(0, 160))} · it said: "${said ?? '(nothing)'}"`,
        )
      }
      // The CLI's own frame, not the app's event, is the premise: the app raises `conversation_reset`
      // off the init after the frame, so a frame with no event is the app's defect, never the
      // provider's weather.
      const theCliReset = await cdp.evaluate(`
        const history = ${ACTIVE_TRANSCRIPT_HISTORY}
        if (!history) throw new Error('No normal transcript is selected.')
        return history.entries.some(({ event }) => event.type === 'unknown' && event.label?.includes('conversation_reset'))`)
      if (theCliReset) {
        throw new Error(
          'the CLI reset the conversation — its conversation_reset frame is in the log — and the app ' +
            'raised no conversation_reset from it, so no ref moved (721, R75)',
        )
      }
      return notAsserted(
        `the pinned CLI emitted no conversation_reset for \`/clear\` in this session — so the ` +
          `identity and the seam both have nothing to be true of. The SDK declares the message ` +
          `(sdk.d.ts:4922-4930) and this run did not see it; ${received.note}; it last said: ` +
          `"${said ?? '(nothing)'}"`,
      )
    }
    await cdp.screenshot('conversation-reset-199')

    // Claim 1: the Info tab names the conversation the provider moved to.
    await ensureInfoOpen(cdp)
    const refAfter = (await snapshot()).ref
    await ensureHistoryAvailable(cdp)
    if (refAfter === refBefore) {
      throw new Error(
        `the provider reset the conversation (${saw.events} event(s)) and the session's ref did ` +
          `not move: still ${refBefore}. This is 192 H5 exactly — a resume would reopen the ` +
          `conversation the provider abandoned, and everything typed after this point is lost`,
      )
    }
    if (!saw.entry) {
      throw new Error(
        `a conversation_reset reached the log (${saw.events}) and drew no row — ` +
          `ConversationResetEntry is the seam the reader has instead of an unexplained amnesia`,
      )
    }
    // The row cites the conversation it moved to, which is the one the header shows.
    if (!saw.named || !refAfter.includes(saw.named)) {
      throw new Error(
        `the reset row names "${saw.named}" and the session header says "${refAfter}" — two ` +
          `surfaces, two answers about which conversation this is`,
      )
    }

    // A real reset event must remain visible in the normal transcript while lifecycle noise stays hidden.
    const readingView = await cdp.evaluate(`
      const t = document.querySelector('[data-cy=transcript]')
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!t || !history || history.hasOlder) throw new Error('The reset check needs a complete normal transcript page.')
      return {
        reset: t.querySelectorAll('[data-cy=reset-boundary]').length,
        lifecycle: t.querySelectorAll('[data-cy=notice-info]').length,
        chatter: t.querySelectorAll('[data-cy=chatter-entry]').length,
        recordedBoundaries: history.entries.filter(({ event }) => event.type === 'session' || event.type === 'turn').length,
      }`)
    await cdp.screenshot('conversation-reset-normal-199')
    if (readingView.reset === 0) {
      throw new Error(
        `the reset seam vanished in normal mode — which is where it was before 199, filed as ` +
          `unknown{lifecycle} and dropped by the reading view`,
      )
    }
    // The paired negative on the same reading: chrome is still hidden, so the row above survived on
    // its own merits rather than because the filter stopped filtering.
    if (readingView.lifecycle !== 0 || readingView.chatter !== 0) {
      throw new Error(
        `normal mode kept ${readingView.lifecycle} lifecycle notice(s) and ` +
          `${readingView.chatter} chatter row(s) — the reset row's survival proves nothing if ` +
          `nothing is being filtered`,
      )
    }
    // ...and non-vacuity for the negative: debug had chrome to hide.
    if (readingView.recordedBoundaries === 0) {
      throw new Error(
        'The persisted transcript held no lifecycle boundaries, so filtering was not exercised.',
      )
    }
    return (
      `${saw.events} conversation_reset · ref ${refBefore} → ${refAfter} · row "${saw.entry.slice(0, 70)}" ` +
      `citing ${saw.source} · survives the normal view (${readingView.recordedBoundaries} recorded boundaries remain filtered)`
    )
  })
}
