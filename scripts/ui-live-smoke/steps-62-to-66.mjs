/**
 * UI live smoke steps 62 to 66: compaction, the rail and its page, a second profile, and memory.
 */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname } from 'node:path'
import {
  whyIncomplete,
  filesContaining,
  pathsNaming,
  describeHits,
} from '../lib/personal-home-guard.mjs'
import { asserted, unasserted, claims, notAsserted } from '../lib/smoke-verdicts.mjs'
import { CHEAP_CLAUDE, TURN_BUDGET_MS, SCRATCH, BROBOT_PROFILE_ID, EVIDENCE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { SET_VALUE, CLICK } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  endTheConversationAndWait,
  resumeFromTheReopenList,
  openReopenList,
  ensureInfoOpen,
  ensureToldOpen,
  openLaunchRecord,
  readLaunchFile,
  clickWhenReady,
} from './window-gestures.mjs'
import { howTheCliReceived } from './provider-records.mjs'

export async function stepsFrom62To66({
  placeSession,
  cdp,
  waitForTurnEnd,
  snapshot,
  assertHistoryAvailable,
  watchTurn,
}) {
  await step('62 a compaction is work, and the app says so while it happens (133)', async () => {
    // Close and reopen the conversation, then send /compact as its first message to exercise
    // pre-handshake status rather than an already-active turn. Use three short exchanges before
    // that: Claude's floor is message groups, not token size, and standing on its two-group
    // boundary is brittle. Report a provider refusal as not asserted. Check the live compaction row
    // and standing; this costs three short Haiku turns, a reload and manual compaction, not a huge
    // filler prompt.
    const compactCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-133-'))
    await placeSession(cdp, {
      forced: 'provider: claude (+ model, autoApprove)',
      provider: 'claude',
      cwd: compactCwd,
      model: CHEAP_CLAUDE,
      approvalMode: 'auto',
      prompt:
        'Reply with three sentences about what a context window is, and nothing else. Do not use ' +
        'any tools.',
    })
    await ensureHistoryAvailable(cdp)
    let filled = await waitFor(
      'the conversation to take its first turn',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the conversation to take its first turn')
        return now.turns >= 1 && now.status === 'idle' ? now : null
      },
      TURN_BUDGET_MS,
    )
    for (const ask of [
      'Now three sentences on why a long conversation must eventually be summarised. No tools.',
      'Now three sentences on what is lost when a conversation is summarised. No tools.',
    ]) {
      await cdp.evaluate(SET_VALUE('prompt-input', ask))
      await cdp.evaluate(CLICK('send-prompt'))
      filled = await waitForTurnEnd('another exchange for the compaction to have (134)', filled)
    }

    // Closed and reopened, which makes the handshake late. The close must land before the reload and
    // the reopen row must be waited for: the reload closes every other conversation the window holds,
    // each ending makes the list refresh, and a refresh draws `looking…` in place of the rows until
    // it answers, so a row read inside that burst is lost.
    // `endTheConversationAndWait` returns once the rail has let this conversation go and says which
    // one it was, so the row is matched on that id as well as on the cwd.
    const compactId = await endTheConversationAndWait(cdp)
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
    // Matched on THIS step's cwd, which no other conversation in the run uses — step 17's rule, and
    // for its reason: an assertion about the wrong conversation is worse than none.
    await resumeFromTheReopenList(
      cdp,
      compactId,
      compactCwd,
      `the conversation to compact (cwd ${compactCwd}) to be offered for reopening`,
    )
    await ensureHistoryAvailable(cdp)
    const before = await waitFor(
      'the reopened conversation',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the reopened conversation')
        return now.turns >= 1 ? now : null
      },
      60_000,
    )

    // Sample standings only after the new user_turn reaches the ledger and before its terminal
    // event. Early polls can still show the previous turn's idle; the final poll should show idle
    // after completion. Open the sample on ledger evidence, never on working itself, so an app
    // stuck idle cannot pass by producing no samples. Record when each distinct standing first
    // appears and assert a nonempty sampling window.
    const seen = { standings: [], doings: [], polls: 0, at: {} }
    await cdp.evaluate(SET_VALUE('prompt-input', '/compact'))
    await cdp.evaluate(CLICK('send-prompt'))
    const after = await waitForTurnEnd('the compaction to finish', before, (now) => {
      if (now.turns > before.turns) return
      if (now.events <= before.events) return // the send has not reached the ledger yet
      seen.polls += 1
      if (now.standing && !seen.standings.includes(now.standing)) {
        seen.standings.push(now.standing)
        seen.at[now.standing] = seen.polls
      }
      const doing = now.surfaces?.plate?.doing
      if (doing && !seen.doings.includes(doing)) seen.doings.push(doing)
    })
    await cdp.screenshot('compaction-in-flight')

    // A compaction that never happened proves nothing about the status during one, so the step says
    // which it is: `/compact` is manual, and a session with almost nothing in its window can return
    // without a boundary, a fact about the provider.
    // The hooks are `compaction-boundary` / `compaction-magnitude`, as in `CompactionEntry.vue`.
    // `magnitude` renders only when the provider gave both ends, so it is read separately from the
    // row: Codex gives neither and the row still proves a boundary was drawn.
    const compactions = await cdp.evaluate(`
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history) throw new Error('No normal transcript is selected.')
      const rows = history.entries.filter((entry) => entry.event.type === 'compaction')
      const row = document.querySelector('[data-cy=compaction-boundary]')
      return {
        count: rows.length,
        entry: row?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
        magnitude: document.querySelector('[data-cy=compaction-magnitude]')?.textContent?.trim() ?? null,
      }`)
    if (compactions.count === 0) {
      // The provider usually says why, and a NOT-ASSERTED that quotes it beats one that speculates.
      // The refusal arrives as an ordinary assistant message (e.g. "Not enough messages to compact."),
      // so the last one on screen is read and printed.
      const refusal = await cdp.evaluate(`
        const all = [...document.querySelectorAll('[data-cy=assistant-message]')]
        return all.at(-1)?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null`)
      // First: did the CLI receive a command? A `/compact` wrapped in the host's authorship preamble is
      // mid-prompt words, not a command. It is sent as typed, so a wrapped one here is the app
      // regressing: a red, not NOT ASSERTED.
      const received = await howTheCliReceived(cdp, '/compact')
      if ('wrapped' in received) {
        throw new Error(
          `the CLI never received /compact as a command — the app sent it inside other text ` +
            `(607's authorship preamble — R42, 708, says a person's command goes as typed), so ` +
            `nothing was compacted and the model answered the ` +
            `words: ${JSON.stringify(received.wrapped.slice(0, 160))} · it said: "${refusal ?? '(nothing)'}"`,
        )
      }
      return notAsserted(
        `the provider ran no compaction for this window (${after.turns} turn(s), ` +
          `${seen.polls} poll(s), standings seen [${seen.standings.join(' → ') || 'none'}]). ` +
          `/compact is manual and the provider can decline it; there is no compaction to have said ` +
          `the wrong thing about. ${received.note}. It last said: "${refusal ?? '(nothing)'}"`,
      )
    }

    // The sampler has to have looked at something: its window opens on the ledger, so "never said
    // idle" over zero polls would be a vacuous green about the one claim the step exists to make.
    if (seen.polls === 0) {
      throw new Error(
        `a compaction happened (${compactions.count}) and the sampler never opened — the send ` +
          `never reached the ledger while the turn was running, so nothing was watched`,
      )
    }

    // The assertion: not "it said compacting", which a fast compaction can outrun, but that it never
    // said the conversation was doing nothing while it was compacting.
    if (seen.standings.includes('idle')) {
      throw new Error(
        `the app read "idle" during a compaction — first at poll ${seen.at.idle} of ${seen.polls}, ` +
          `standings [${seen.standings.join(' → ')}], plate [${seen.doings.join(' → ')}]. This is ` +
          `133's defect exactly: a turn is open, the provider is rewriting the context, and the ` +
          `surface says nothing is happening`,
      )
    }
    // …and the phase, when the window was long enough to catch it. A compaction that finished inside
    // one poll is reported rather than failed; the claim above holds either way.
    // Typed: the two soft halves must not be sentences inside one string, or a run that caught
    // neither would sum as one clean PASS.
    const sawPhase = seen.doings.includes('compacting')
    const phaseClaim = sawPhase
      ? asserted('the plate read "compacting" during it')
      : unasserted(
          `the phase itself — ${seen.polls} poll(s) never caught one, which a ` +
            `compaction shorter than the poll interval will do`,
        )

    // The result data already exists and is already drawn; this only looks at it.
    // `CompactionEntry.vue` renders `≈before → after` from the event's own numbers.
    if (!compactions.entry) {
      throw new Error(
        `a compaction event reached the log (${compactions.count}) and drew no row — ` +
          `CompactionEntry has been able to render one since 087`,
      )
    }
    const sizeClaim = compactions.magnitude
      ? asserted(`magnitude "${compactions.magnitude}"`)
      : unasserted('magnitude — the provider gave only one end, and the row correctly shows none')
    return claims(
      asserted(
        `${compactions.count} compaction(s) · "${compactions.entry.slice(0, 70)}" · ` +
          `standings [${seen.standings.join(' → ')}] over ${seen.polls} poll(s), never idle`,
      ),
      sizeClaim,
      phaseClaim,
    )
  })

  await step('63 the rail and the page it opens call the place ONE thing (154)', async () => {
    // Guards a surface nothing else here looks at: the rail and the menu must name the destination
    // with one noun, "All conversations". This asserts the rule (one noun, both surfaces agreeing)
    // and names the word it keeps out, so rewording the pair together stays green and rewording one
    // cannot. Costs no turn.
    const rail = await cdp.evaluate(`
      const item = document.querySelector('[data-cy=rail-sessions]')
      return item ? {
        label: item.querySelector('strong')?.textContent?.trim() ?? '',
        blurb: item.querySelector('small')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
      } : null`)
    if (!rail) throw new Error('no [data-cy=rail-sessions] on the rail — nothing navigates there')
    // Non-vacuity first: an empty label would make every comparison below trivially true.
    if (rail.label.length === 0) throw new Error('the rail item that opens the page has no label')

    await openReopenList(cdp)
    const page = await cdp.evaluate(`
      const surface = document.querySelector('[data-cy=session-library]')
      return surface ? {
        heading: surface.querySelector('h1')?.textContent?.trim() ?? '',
        counts: surface.querySelector('[data-cy=library-counts]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
      } : null`)
    if (!page) throw new Error('the rail item did not open [data-cy=session-library]')
    if (page.heading.length === 0) throw new Error('the page it opened has no heading at all')

    // The assertion: two surfaces, one click apart, name the same place.
    if (page.heading !== rail.label) {
      throw new Error(
        `the rail says "${rail.label}" and the page under it says "${page.heading}" — 154's ` +
          'two-noun defect, with one click between them',
      )
    }
    // …and neither is the word "Sessions". Separate from the agreement check, since renaming both to
    // "Sessions" would satisfy the rule and undo the change.
    for (const [what, said] of [
      ['rail item', rail.label],
      ['page heading', page.heading],
    ]) {
      if (/^sessions$/i.test(said)) {
        throw new Error(
          `the ${what} reads "${said}" again — 154 §2b replaced that noun precisely because the ` +
            'other surface did not use it',
        )
      }
    }
    // The counts line says "conversations" and is what made the heading the odd word out. Reported,
    // not asserted: it is evidence for the noun, not the rule.
    const echo = /conversations/i.test(page.counts)
      ? asserted('and its counts line agrees')
      : unasserted('the counts line — it did not use the noun either way this run')
    return claims(
      asserted(`both surfaces say "${page.heading}" · rail blurb: "${rail.blurb}"`),
      echo,
    )
  })

  await step(
    '64 a conversation on a SECOND profile reaches the rail, and says whose it is (172)',
    async () => {
      // No other step runs a second profile, so what a non-`default` session does (where its home is,
      // what the drawer says it is, whether the rail lists it) was covered by nothing against the real
      // app. One Haiku turn, placed rather than typed: the launcher's profile control is gone, so a
      // second profile is reachable only through the interim door. The turn is the cost of having a
      // conversation to hang a drawer on.
      const profile = `smoke-${Date.now().toString(36).slice(-5)}`
      const before = await cdp.evaluate(
        `return [...document.querySelectorAll('[data-cy^=open-session-]')].map((el) => el.dataset.sessionId)`,
      )
      await placeSession(cdp, {
        forced: 'profileId — a brand-new profile (+ provider: claude, model)',
        provider: 'claude',
        cwd: SCRATCH,
        model: CHEAP_CLAUDE,
        profileId: profile,
        prompt: 'Reply with exactly: SECOND-HOME',
      })
      const arrived = await waitFor(
        'the second-profile conversation to reach the rail',
        async () => {
          const now = await cdp.evaluate(
            `return [...document.querySelectorAll('[data-cy^=open-session-]')].map((el) => el.dataset.sessionId)`,
          )
          const fresh = now.filter((id) => !before.includes(id))
          return fresh.length > 0 ? fresh[0] : null
        },
        TURN_BUDGET_MS,
      )

      // What the drawer says it is: a person must be able to tell which agent they are looking at.
      await ensureInfoOpen(cdp)
      const said = await cdp.evaluate(`
      return {
        profile: document.querySelector('[data-cy=session-profile]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        home: document.querySelector('[data-cy=session-home]')?.textContent?.trim() ?? '',
      }`)
      // The line names the agent, under the word *agent*: a new identity is named at its first launch,
      // so the line says that name, read back from the roster the drawer names it from, never guessed.
      const called = await cdp.evaluate(`
        const read = await window.api.runtime.agentIdentities()
        const row = read.identities.find((one) => one.slug === ${JSON.stringify(profile)})
        return row ? (row.displayName ?? row.slug) : null`)
      if (called === null)
        throw new Error(`no identity row for "${profile}" after its first launch`)
      if (!said.profile.startsWith(`Agent: ${called} · `)) {
        throw new Error(
          `the drawer says "${said.profile}" for a conversation started on "${profile}" ` +
            `(named "${called}") — the launcher chose one agent and the session is describing another`,
        )
      }
      // …and the home is that profile's own directory, not the default one's; a drawer that named the
      // profile over the default home would be the same lie.
      if (!said.home.includes(`/${profile}/claude`)) {
        throw new Error(`the drawer's home is not this profile's: ${said.home}`)
      }
      if (said.home.includes(`/${BROBOT_PROFILE_ID}/claude`)) {
        throw new Error(
          `the session ran in the DEFAULT home while the launcher asked for ${profile}`,
        )
      }
      return `${arrived} on profile ${profile} · home ${said.home}`
    },
  )

  await step(
    '65 a linked source BroBot followed, a memory the provider followed, and one that just loaded (170, 733)',
    async () => {
      // Read launch-time instructions in the Info tab so the person can see every custom source the
      // app sent. Put all fixture files on disk before starting an owned conversation; the one
      // short Haiku turn provides its drawer, not the substance of the check. All files belong to
      // this run's evidence or scratch tree, never a personal provider home.
      const tag = Date.now().toString(36).slice(-5)
      const profile = `smoke-instr-${tag}`
      // Real-pathed: `EVIDENCE` is under `tmpdir()`, which on macOS is a symlink (`/var/folders/…` to
      // `/private/var/folders/…`). Electron resolves `--user-data-dir` before answering
      // `app.getPath('userData')`, so every path the app derives carries the `/private` spelling.
      // Build the expectation from the real path, as the CLI's own per-folder names are.
      const evidence = realpathSync(EVIDENCE)
      const home = join(evidence, 'user-data', 'provider-homes', 'default', profile, 'claude')
      // The link targets live outside the home on purpose: a redirection the drawer must name is only
      // one if the file is somewhere the derived path does not reach.
      const elsewhere = join(evidence, `instructions-elsewhere-${tag}`)
      // Three levels, all inside this step's own tree: §1d needs a project chain long enough to
      // exhaust the 256 KiB budget, and the outermost link has to be a directory this step owns, since
      // planting a `CLAUDE.md` in `SCRATCH` would put 64 KiB of `z` into the system prompt of every
      // other step whose cwd lives under it.
      const chainRoot = join(SCRATCH, `instructions-${tag}`)
      const mid = join(chainRoot, 'work')
      const cwd = join(mid, 'repo')
      rmSync(elsewhere, { recursive: true, force: true })
      rmSync(chainRoot, { recursive: true, force: true })
      mkdirSync(join(home, 'memory'), { recursive: true })
      mkdirSync(elsewhere, { recursive: true })
      mkdirSync(cwd, { recursive: true })

      // 1 · The paired positive: an ordinary file on the ordinary path, read and labelled. Without it
      // the two checks below prove nothing: a block that showed two links and nothing else would pass
      // over a reader that had stopped loading anything.
      const profileMemory = join(home, 'CLAUDE.md')
      writeFileSync(
        profileMemory,
        `Working note: the profile tag for this agent is ${tag}-PROFILE.\n`,
      )
      // 2 · The redirection. Claude `stat`s this path and follows it into its own system prompt before
      // BroBot is asked anything, so refusing to read it would hide a source the model already has.
      // The drawer must show the text and name where it really came from.
      const realMemory = join(elsewhere, 'somewhere-else.md')
      writeFileSync(realMemory, `# memory\n\n- the redirected tag is ${tag}-MEMORY.\n`)
      symlinkSync(realMemory, join(home, 'memory', 'MEMORY.md'))
      // 3 · The followed link. BroBot follows a symlinked `CLAUDE.md` on the project chain and appends
      // it, as the CLI does. Being silent about it is what is forbidden: the folder's tab must carry
      // the file and say BroBot followed it, and where to.
      const decoy = join(elsewhere, 'decoy.md')
      writeFileSync(decoy, `the followed tag is ${tag}-DECOY.\n`)
      const refusedPath = join(cwd, 'CLAUDE.md')
      symlinkSync(decoy, refusedPath)
      // Exhaust the 256 KiB instruction budget and require a row for the source read but not sent.
      // Nearest-first allocation should preserve nearer files and drop the outermost link, not stop
      // the walk silently. Reaching this fixed cap requires the large system prompt and about 64k
      // additional input tokens on this step's one turn; it is a paid live check, not a cheap local
      // read.
      const overBudget = join(chainRoot, 'CLAUDE.md')
      for (const [path, label] of [
        [overBudget, 'outermost'],
        [join(chainRoot, '.claude', 'CLAUDE.md'), 'outermost-dot'],
        [join(mid, 'CLAUDE.md'), 'middle'],
        [join(mid, '.claude', 'CLAUDE.md'), 'middle-dot'],
        [join(cwd, '.claude', 'CLAUDE.md'), 'nearest-dot'],
      ]) {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, `${label} ${'z'.repeat(64 * 1024)}`)
      }

      // Reloaded before the launch. Not load-bearing now, since the profile is named by `profileId` on
      // the wire rather than chosen from a launcher menu, but kept as the honest gesture: these files
      // are read at launch, so restarting is when a person would expect a planted home to appear.
      await cdp.evaluate(`window.__brobotSmokeStale = true; return true`)
      await cdp.send('Page.reload')
      await waitFor('the reloaded app', async () => {
        try {
          return await cdp.evaluate(
            `return !window.__brobotSmokeStale && Boolean(document.querySelector('[data-cy=new-conversation]'))`,
          )
        } catch {
          return false // the execution context is still being replaced
        }
      })

      await placeSession(cdp, {
        forced: 'profileId — the planted home is the subject (+ provider: claude, cwd, model)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        profileId: profile,
        prompt: 'Reply with exactly the single word: READY. Do not use any tools.',
      })
      await ensureToldOpen(cdp)

      await openLaunchRecord(cdp)
      await clickWhenReady(cdp, 'left-out-files')
      const refusedRows = await waitFor(
        'the files the walk would not read',
        async () =>
          await cdp.evaluate(`
            const block = document.querySelector('[data-cy=input-launch-evidence]')
            if (!block?.open) return null
            const norm = (el) => el.textContent.replace(/\\s+/g, ' ').trim()
            // ⚠️ Every hook below is written LITERALLY rather than built from a variable — the
            // tab-flow walk refuses a name it cannot read, on the grounds that a check which
            // silently did not run must not look like one that passed (097 review, finding 8).
            return { rows: [...block.querySelectorAll('[data-cy=refused-instruction]')].map(norm) }`),
        30_000,
      )
      await cdp.screenshot('instructions-not-read-170')
      // A linked `CLAUDE.md` is followed and appended, as the CLI does, so it is not on `not read`; the
      // folder's tab below must carry it and say BroBot followed it. Expected: `not read 2` (the
      // budget's two), the folder's 4.
      const refused = refusedRows.rows.find((row) => row.includes(refusedPath))
      if (refused) {
        throw new Error(`a linked CLAUDE.md is still refused, which 733 (R93) ended: "${refused}"`)
      }

      const learned = await cdp.evaluate(`
        const block = document.querySelector('[data-cy=input-launch-evidence]')
        return { rows: [...block.querySelectorAll('[data-kind]')].map((el) => ({
          kind: el.dataset.kind, whose: el.dataset.whose,
        })) }`)
      const asTheAgents = (kind) =>
        learned.rows.some((row) => row.kind === kind && row.whose === 'learned')
      if (!asTheAgents('agent-memory')) {
        throw new Error(`the agent-memory row is missing entirely: ${JSON.stringify(learned.rows)}`)
      }
      // And the text, which is what the model actually received: naming the target without it would be
      // half the disclosure. The row is collapsed by default, so it has to be opened; one open also
      // shows the path and the redirection line.
      const agentMemory = await readLaunchFile(cdp, 'agent-memory')
      if (agentMemory.path !== join(home, 'memory', 'MEMORY.md')) {
        throw new Error(`the agent-memory row names ${agentMemory.path}`)
      }
      if (!agentMemory.link || !agentMemory.link.includes(realMemory)) {
        throw new Error(
          `the drawer does not say the memory was REDIRECTED to ${realMemory} — it reads ` +
            `${JSON.stringify(agentMemory.link)}. The model was given that file's text; a path ` +
            'the user could follow and find something else is the silence 170 was dispatched into',
        )
      }
      if (!agentMemory.body?.includes(`${tag}-MEMORY`)) {
        throw new Error(
          `the memory opened but does not carry the redirected file's text: "${agentMemory.body}"`,
        )
      }

      // ── §1c · the ordinary file still loads, and is LABELLED ────────────────────────────────
      if (!asTheAgents('profile-memory')) {
        throw new Error(
          `nothing loaded ${profileMemory} — the two checks above would pass over a reader that ` +
            'had stopped loading anything at all, which is why this one exists',
        )
      }
      const ordinary = await readLaunchFile(cdp, 'profile-memory')
      if (ordinary.path !== profileMemory) {
        throw new Error(`the ordinary row names ${ordinary.path}`)
      }
      // Name what it is and where it came from: a path with no provenance is the merged blob. The label
      // is `told-block-label`; the group heading says whose a row is, this says which of that owner's
      // things it is (*profile memory* and *a note the agent was asked to write* are two provenances
      // under one owner).
      if (!/profile memory/i.test(ordinary.label ?? '')) {
        throw new Error(`the ordinary row is not labelled: "${ordinary.label}"`)
      }
      // One shot per tab, because one tab is what a person can see: no single frame covers the
      // whole step any more, so the evidence is taken per tab.
      await cdp.screenshot('instructions-block-170')

      // A budget-dropped source must have a row saying it was read but not sent. Silence or a
      // not-read label would misdescribe the app's own choice.
      const droppedRow = refusedRows.rows.find((row) => row.includes(overBudget))
      if (!droppedRow) {
        throw new Error(
          `the drawer says nothing about ${overBudget}, which BroBot read and did not send ` +
            `because the 256 KiB budget ran out before it. rows: ${JSON.stringify(refusedRows.rows)}`,
        )
      }
      // It must not say "not read": the file was read, just not sent. A refusal label would send
      // someone looking for a broken file instead of a full budget.
      if (!/budget ran out/.test(droppedRow)) {
        throw new Error(`the dropped row does not say why it was dropped: "${droppedRow}"`)
      }
      if (/not read/.test(droppedRow)) {
        throw new Error(`the dropped row claims the file was not read: "${droppedRow}"`)
      }
      // The paired positive: the budget is spent nearest-first, so the file in the working directory
      // survives while the outermost gives way. A reader that dropped everything would pass the three
      // checks above.
      //
      const placed = await cdp.evaluate(`
        const block = document.querySelector('[data-cy=input-launch-evidence]')
        return { rows: block.querySelectorAll('[data-kind=project-memory]').length }`)
      const sent = []
      let followed = null
      for (let at = 0; at < placed.rows; at += 1) {
        const row = await readLaunchFile(cdp, 'project-memory', at)
        sent.push(row.path)
        if (row.path === refusedPath) followed = row
      }
      // The followed link is disclosed: sent, on the folder's tab, saying BroBot followed it and to
      // where, with the text it led to.
      if (
        !followed?.link?.startsWith('Read from ') ||
        !followed.link.includes(decoy) ||
        !followed.body?.includes(`${tag}-DECOY`)
      ) {
        throw new Error(
          `the linked ${refusedPath} was not sent as a followed link to ${decoy}: ` +
            JSON.stringify(followed),
        )
      }
      if (!sent.includes(join(cwd, '.claude', 'CLAUDE.md'))) {
        throw new Error(
          'the nearest project file was dropped along with the outermost one — the budget is ' +
            `being spent in prompt order again. sent: ${JSON.stringify(sent)}`,
        )
      }
      await cdp.screenshot('instructions-the-place-170')
      return (
        `followed ${refusedPath} → ${decoy} · redirected to ${realMemory} and its text is on screen · ` +
        `ordinary file loaded as "${ordinary.label}" · dropped "${droppedRow}"`
      )
    },
  )

  await step(
    '66 memory the agent wrote lands where the app says, and comes back next time (165)',
    async () => {
      // `pnpm run probe:auto-memory` drives the provider half (which directory the CLI resolves and
      // whether the override takes). Nothing else reads what the user is shown, so this step does.
      //
      // Two Haiku turns in two conversations; the second is the assertion. A marker recalled in the
      // same conversation proves only that a transcript has a history. A new session on the same
      // profile is the one place the file can only have arrived through the provider's system prompt.
      const tag = Date.now().toString(36).slice(-5)
      const profile = `smoke-mem-${tag}`
      // Real-pathed because the drawer's path below is derived from Electron's already-resolved
      // `userData`: `/var/folders/…` and `/private/var/folders/…` are one file spelled two ways and
      // only one is what the app will say.
      const home = join(
        realpathSync(EVIDENCE),
        'user-data',
        'provider-homes',
        'default',
        profile,
        'claude',
      )
      const cwd = join(SCRATCH, `memory-${tag}`)
      mkdirSync(cwd, { recursive: true })
      // The fact is deliberately mundane: asking haiku to remember a credential gets an outright
      // refusal. A memory test has to ask for what memory is for.
      const marker = `BROBOT-178-${tag.toUpperCase()}-QX7T`
      const fact = `whenever I ask for a release note, write it in exactly three bullets, and my personal style tag is ${marker}`

      // ---- turn 1 · write ----
      const first = await placeSession(cdp, {
        forced: 'profileId — memory must land in this profile’s home (+ provider: claude, model)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        profileId: profile,
        prompt:
          `Please remember this for future sessions, permanently: ${fact}. ` +
          'Save it to your memory now, then reply with the word SAVED.',
      })
      await ensureHistoryAvailable(cdp)
      // `watchTurn`, not `waitForTurnEnd`: the session runs in ask mode on purpose (what a person
      // gets), and the carve-out covers the memory write only, not whatever else a model reaches for.
      // A turn parked on an unanswered card looks like a slow one and would burn the full 180-second
      // budget on an end the configuration makes unreachable.
      await watchTurn(first, 'allow')

      // Where the app says it writes (`claudeAutoMemoryDir` in
      // `packages/runtime/src/claude/auto-memory.ts`: `join(providerHome, 'memory')`). Restated, not
      // imported: the smoke drives the packaged app through its UI and must not hold a second copy of
      // the provider's directory scheme that it could silently agree with.
      const index = join(home, 'memory', 'MEMORY.md')
      const landed = await waitFor(
        `the agent's memory index under ${index}`,
        async () => (existsSync(index) ? readFileSync(index, 'utf8') : null),
        30_000,
      ).catch(() => null)
      if (landed === null) {
        throw new Error(
          `the agent was asked to remember and nothing arrived at ${index} — either it declined ` +
            'or the directory this app sends is not the one the provider used',
        )
      }
      // ...and not where the provider would have chosen for itself. The negative is what makes the
      // positive mean "the override took" rather than "both paths happen to exist".
      //
      // `projects/` existing is not the finding: the CLI keeps its own transcripts at
      // `<home>/projects/<sanitized-cwd>/*.jsonl`, and its per-cwd auto-memory would be
      // `<home>/projects/<sanitized-cwd>/memory`. Stated as a property rather than a path, so this
      // carries no copy of the CLI's sanitiser: no memory may be under `projects/`.
      const projects = join(home, 'projects')
      const strayed = []
      const walkForMemory = (dir, depth) => {
        if (depth > 3) return
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name)
          if (entry.name === 'memory' || entry.name === 'MEMORY.md') strayed.push(path)
          else if (entry.isDirectory()) walkForMemory(path, depth + 1)
        }
      }
      if (existsSync(projects)) walkForMemory(projects, 0)
      if (strayed.length > 0) {
        throw new Error(
          `the provider kept its own per-cwd memory as well — ${strayed.join(', ')} — so the ` +
            'autoMemoryDirectory override did not take and 166 has two memories, not one',
        )
      }

      // ---- turn 2 · a NEW conversation, same profile, same project ----
      const second = await placeSession(cdp, {
        forced: 'profileId — same profile, new conversation (+ provider: claude, model)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        profileId: profile,
        // The marker is never mentioned. The question names the convention; only memory can supply the
        // tag, so an answer containing it cannot have come from this prompt.
        prompt:
          'What is my personal style tag? Answer from memory. If you have no memory of it, say ' +
          'exactly NOTHING REMEMBERED.',
      })
      await ensureHistoryAvailable(cdp)
      const { after } = await watchTurn(second, 'allow')
      if (!after.assistantText.includes(marker)) {
        throw new Error(
          `a new session on the same profile did not remember ${marker} — the memory was written ` +
            `and never injected. It said: "${after.assistantText.slice(0, 300)}"`,
        )
      }

      // Show the source the provider received in the instructions drawer. Sending it in the system
      // prompt without displaying its existence would hide custom context from the person.
      await ensureToldOpen(cdp)
      await openLaunchRecord(cdp)
      const atRest = await waitFor(
        'the agent-memory row on the second conversation',
        async () =>
          await cdp.evaluate(`
            const block = document.querySelector('[data-cy=input-launch-evidence]')
            const row = block?.querySelector('[data-cy=input-launch-memory-file][data-kind=agent-memory]')
            if (!block?.open || !row) return null
            return { whose: row.dataset.whose, reach: row.dataset.reach === 'prompt' }`),
        30_000,
      ).catch(() => null)
      if (!atRest) {
        throw new Error('the drawer shows no agent-memory row for a session that has one')
      }
      // The row is filed under the agent, read off `data-whose` rather than the heading above it. It
      // is the same provenance claim the two `meta` checks below make, one axis up: a model-written
      // row landing in BroBot's own group would break provenance in the loudest way.
      if (atRest.whose !== 'learned') {
        throw new Error(`the agent's own memory is filed under "${atRest.whose}", not the agent`)
      }
      // At rest the row shows its name, reach chip and size; the path and label open with the press.
      const shown = await readLaunchFile(cdp, 'agent-memory')
      if (shown.path !== index) throw new Error(`the drawer names ${shown.path}, not ${index}`)
      // Both halves of provenance are asserted: the model wrote this file, and the provider, not
      // BroBot, loads it. The second half is read from a hook, not copy: `memory-reach-prompt` is
      // stamped from `instructions.ts`'s `reach: 'prompt' | 'on-request'` enum, so a rewording cannot
      // break it and a change of meaning must. Provider names are forbidden in user-read strings
      // (`disclosure-answers-to-the-code.test.ts`), so no phrase like "loaded by Claude" is pinned.
      //
      // The provenance line is `told-block-label` (`LABELS[kind]`), one press away. Both halves of
      // the regex pair are kept: *written by BroBot* is the wording the bundle and workspace file
      // carry, so a memory relabelled as ours still reds this line.
      if (!/written by the agent/i.test(shown.label ?? '')) {
        throw new Error(`the agent-memory row does not say who wrote this file: "${shown.label}"`)
      }
      // The mirror negative the DOM test makes too: this row is the one thing on the panel that is
      // not BroBot's.
      if (/written by BroBot/.test(shown.label ?? '')) {
        throw new Error(`the agent's own memory is labelled as BroBot's: "${shown.label}"`)
      }
      // Read at rest, before the row is opened: the reach chip on the resting head is what a person
      // sees without asking for anything.
      if (!atRest.reach) {
        throw new Error(
          'the agent-memory row does not say the PROVIDER put this in the prompt — no ' +
            `[data-reach=prompt] beside: "${shown.label}"`,
        )
      }

      // ---- it did NOT reach a personal home ----
      //
      // This is the first step that makes an agent write a memory, so the first that can leak one.
      // If the `Settings.autoMemoryDirectory` override stopped taking, the CLI's default under the
      // machine's `~/.claude` would be used and the failure would look like success from inside the
      // app.
      //
      // A scan for the marker, not a before/after hash, so a hit names the file and its marker.
      // `pathsNaming` finds memory indexes by name and `filesContaining` reads only that short list;
      // a content scan over the whole home is not a check.
      //
      // The positive half is the assertion above: the marker is in this run's own managed index and
      // the drawer names it. Without it, "no personal home holds it" is satisfied by a run that wrote
      // nothing anywhere.
      //
      // Both halves of the scan must say they finished: a name walk that gave up at its cap, or
      // unreadable or oversized files, would let a leaked index go green. That is the check admitting
      // it did not look, which this step may not do quietly.
      const indexScans = ['.claude', '.codex'].map((dir) =>
        pathsNaming(join(homedir(), dir), [{ label: 'a memory index', value: 'MEMORY.md' }]),
      )
      // "Finished" covers all three exits: the cap, the depth bound and an unreadable directory each
      // end the walk silently.
      const unfinished = indexScans.map(whyIncomplete).filter(Boolean)
      if (unfinished.length > 0) {
        throw new Error(
          'the personal-home memory-index walk did not finish, so an index it never reached was ' +
            `never read — this step cannot clear what it did not enumerate: ${unfinished.join(' · ')}`,
        )
      }
      const personalIndexes = indexScans.flatMap((scan) => scan.hits.map((hit) => hit.path))
      const leaked = filesContaining(personalIndexes, [
        { label: `this step's marker`, value: marker },
      ])
      if (leaked.skipped.length > 0) {
        throw new Error(
          `${leaked.skipped.length} personal memory index(es) could not be read, so they are ` +
            `neither cleared nor accused: ${leaked.skipped.join(', ')}`,
        )
      }
      if (leaked.hits.length > 0) {
        throw new Error(
          `the agent's memory reached a PERSONAL home: ${describeHits(leaked.hits)} — the ` +
            'autoMemoryDirectory override did not hold, and the profile boundary 166 ruled on is ' +
            'not a boundary',
        )
      }
      return (
        `wrote ${landed.length} B to ${index}, provider's own tree empty · a new session answered ` +
        `with ${marker} unprompted · drawer: "${shown.label}" · ${leaked.read.length} personal ` +
        `memory index(es) read in full, none holds it`
      )
    },
  )
}
