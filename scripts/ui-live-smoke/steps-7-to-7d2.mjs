/**
 * UI live smoke steps 7 to 7d2: what the renderer saw, how unmapped events read, and the transcript
 * layout.
 */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import { claims, asserted, unasserted } from '../lib/smoke-verdicts.mjs'
import { ATTACH_MODE, TURN_BUDGET_MS, SILENCE_WINDOW_MS } from './settings.mjs'
import { skip, step } from './step-runner.mjs'
import { waitFor, sleep } from './waits.mjs'
import { SET_VALUE, CLICK, ANSWER_FIRST_OPEN_CARD } from './page-scripts.mjs'
import {
  recordedEventsOf,
  refuseIfLedgerWindowed,
  refuseIfFramesErased,
  ensureInfoOpen,
  ensureTab,
} from './window-gestures.mjs'

export async function stepsFrom7To7d2({ snapshot, cdp, assertHistoryAvailable }) {
  if (ATTACH_MODE) {
    skip(
      '6b provider liveness goes silent while a quiet command runs',
      'the attached app owns its own silence window; run without BROBOT_CDP_PORT to check this',
    )
  } else {
    await step('6b provider liveness goes silent while a quiet command runs', async () => {
      // The stuck-turn question in miniature: while a shell command runs the stream emits nothing, as
      // with a wedged provider, so the header must say so instead of sitting on "working".
      // The command is real work, not a sleep (a model may refuse a `sleep` loop). An arithmetic loop
      // emits nothing until it returns and was measured at ~1.7s per 40M iterations, so the run
      // outlasts the window.
      // The pill is drawn only while the provider is silent; a live provider is not something it says.
      const before = await snapshot()
      if (before.liveness !== null) throw new Error(`liveness started at ${before.liveness}`)

      await cdp.evaluate(
        SET_VALUE(
          'prompt-input',
          "This is an automated timing test that needs a few seconds of real computation. Use your shell tool to run exactly this one command and wait for it to finish, then tell me the number it prints: awk 'BEGIN{s=0;for(i=0;i<150000000;i++)s+=i;print s}' — it is a plain arithmetic loop, not a stall, and it takes several seconds. Do not shorten it, do not background it, and do not run anything else.",
        ),
      )
      await cdp.evaluate(CLICK('send-prompt'))

      let answered = 0
      const deadline = Date.now() + TURN_BUDGET_MS
      let silent
      for (;;) {
        const now = await snapshot()
        // The counter here is a negative: off Events `now.turns` is a flat 0, `turns > before.turns` never
        // fires, and the loop would wait out its budget without checking that the silence belongs to a
        // turn that was still running.
        assertHistoryAvailable(now, 'the provider to fall silent')
        if (now.openCards.length > 0) {
          const id = await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
          if (id) answered += 1
        }
        // A card waiting on the user is not silence, and must never be reported as such.
        if (now.status === 'waiting_permission' && now.liveness === 'silent') {
          throw new Error('a waiting permission card was reported as provider silence')
        }
        if (now.liveness === 'silent') {
          silent = now
          break
        }
        if (now.turns > before.turns) {
          throw new Error(`the turn ended before any silence (approvals=${answered})`)
        }
        if (Date.now() > deadline) throw new Error('no silence was ever reported')
        await sleep(400)
      }
      await cdp.screenshot('liveness-silent')
      if (!/silent \d+s/.test(silent.livenessText ?? '')) {
        throw new Error(`the header does not show how long: ${silent.livenessText}`)
      }

      // …and it clears the moment the provider speaks again: silence is a state, not a verdict.
      // Cleared means the pill is gone, not a `live` word.
      await waitFor(
        'liveness to recover',
        async () => {
          const now = await snapshot()
          return now.liveness === null ? now : null
        },
        TURN_BUDGET_MS,
      )
      return `silent seen ("${silent.livenessText}") after ~${SILENCE_WINDOW_MS}ms, then the pill went`
    })
  }

  await step('7 the renderer only ever saw transcript entries it knows', async () => {
    const types = await cdp.evaluate(`
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history) throw new Error('No normal transcript is selected.')
      return [...new Set(history.entries.map((entry) => entry.event.type))].sort()
    `)
    const known = new Set([
      'session',
      'turn',
      'assistant_delta',
      'assistant_message',
      'tool_call',
      'tool_result',
      'permission_request',
      'user_input_request',
      'status',
      'error',
      // Reasoning and the live phase are first-class events, not `unknown{reasoning}` chatter.
      'thinking',
      'activity',
      // The checklist and the dispatched agents, likewise first-class. `sub_agent` reaching this list
      // live proves the mapping fires.
      'plan_update',
      'sub_agent',
      // What the provider said about its own context window, normalized from Claude's usage report and
      // Codex's token count. A first-class `RuntimeEvent` declared in `packages/runtime/src/events.ts`.
      'context_reading',
      'unknown',
      // Types that already ship and are plausible in any run. A whitelist that lags the vocabulary turns
      // the first run that provokes one into a red step about the app being strange.
      'request_resolved',
      'image',
      'compaction',
      'file_change',
      // Put in the log by `/clear`, which a later step provokes deliberately.
      'conversation_reset',
      // Not RuntimeEvents: what WE did, the turn we sent and the button we pressed, echoed by the host
      // so the transcript holds both halves and can be rebuilt from the ledger.
      'user_turn',
      'user_decision',
      // A message that waits, and how its waiting ended.
      'message_queued',
      'message_unqueued',
      // Which control the user pressed: a verb and at most a short object, never the message text. Any
      // step that closes a conversation, interrupts, leaves plan mode or changes a setting puts one in
      // the log.
      'user_command',
      // `scripts/test/event-vocabulary.test.mjs` derives the whole vocabulary (`RUNTIME_EVENT_TYPES` from
      // `packages/runtime/src/events.ts` plus the app-authored arms of `TranscriptEvent` from
      // `apps/desktop/src/shared/runtime-ipc.ts`) and fails `pnpm run ci` when this list disagrees, in
      // either direction. This copy stays hand-typed because the smoke imports no product code.
      // `provider_commands` is published whenever a conversation opens, so it is in nearly every
      // session's log; `scheduled_work`'s only on-screen representation is this log.
      'workflow_run',
      'background_work',
      'scheduled_work',
      'provider_commands',
      // Published whenever a conversation opens (Claude on `system/init`, Codex straight after
      // `thread/start`), so it is in nearly every session's log.
      'tool_inventory',
      // In nearly every Claude session's log: `rate_limit_event` fires once or twice per turn and the
      // routine `allowed` one is promoted out of `unknown{lifecycle}`. It draws no transcript item;
      // this raw event log is the one place it shows.
      'provider_limit_clear',
      // A usage reading. The host takes it before the ledger, so no log in the run holds one; it is
      // named so the list matches the vocabulary.
      'provider_usage',
      // A turn the provider started by itself (a wake after background work). In the log of any session
      // whose background work woke it.
      'provider_turn',
      'memory_recall',
      'memory_note',
      'memory_loaded',
      // The seven piece events, each in the owner's log: `work_given` in any conversation an agent gave
      // work to, and in a person's own where its agent took a request on with `take_on_work` (so a step
      // that gives work, 86 or 82, meets one); `work_replied` only where the one given work called
      // `reply_to_parent`; `work_taken_back` only where its giver called `withdraw_task`;
      // `work_retitled` and `work_status_set` only where `update_work` named it; `work_rebriefed` and
      // `work_closed` only where `update_work` gave a new brief or closed a piece. No step asks for
      // `update_work`; they are listed because this gate catches types nobody classified, and a known
      // but rare type is not one.
      'work_given',
      'work_replied',
      'work_taken_back',
      'work_retitled',
      'work_status_set',
      'work_rebriefed',
      'work_closed',
      // In the log of a session that has a parent and raised a request while it had one: a spawned child
      // asking its provider's own question or hitting an approval card, never a conversation a person
      // started.
      'request_routed',
      // Any conversation whose turn somebody stops carries one (a person's Stop or an agent's
      // `interrupt_agent`), but the smoke only presses Stop where a step is written to.
      'work_interrupted',
      // A person's Stop the provider has not answered.
      'stop_unanswered',
      // Cannot be provoked on purpose: written only by a launch, over a request the previous run left
      // open, so it appears only if an earlier run died holding a routed question. Listed anyway: this
      // gate catches types nobody classified, and a known but rare type is not one.
      'request_stranded',
      // An asker taking its question back, and a question whose recipient ended. Both are rare in a live
      // run (the smoke asks no agent by name), listed for `request_stranded`'s reason.
      'question_withdrawn',
      'question_recipient_ended',
      'question_ended_with_its_piece',
      // Rides on the Stop above and is narrower: only a conversation with a card open when its turn is
      // stopped carries one, e.g. a step that stops a child parked on a question.
      'request_interrupted',
      // The launch found work a previous run had not finished. A smoke starts on a fresh userData with
      // no ledger to repair, so it is whitelisted rather than expected, as the two above are.
      'work_restarted',
      // A question its parent did not answer within the escalation window. A smoke would have to leave a
      // routed question unanswered for 30s to see one.
      'request_escalated',
      // The receipt for a notice about work this conversation gave out (`work_stall_told`, keyed by
      // piece). A fresh userData has nothing stalled, so it is whitelisted rather than expected, as the
      // three above are.
      'work_stall_told',
      'work_reconciliation',
      'work_recovery',
      // The sender's own receipt for a message it sent to another conversation.
      'message_sent',
      // The giver's own record of a piece or new brief it gave, so a step that gives work (86, 82) meets
      // one in the log.
      'work_sent',
      // An agent asked for rules against another identity's own instructions, and how a person ended it.
      // Whitelisted rather than expected, for `tool_refused`'s reason: only an agent can ask, so this
      // script, which drives a person's conversation, cannot produce a pair without a step that spawns a
      // child, grants it `can_write_rules` and has it call the verb.
      'instruction_proposed',
      'instruction_changed',
      'instruction_settled',
      // An agent asked the person to register an MCP server, and how that ended. Whitelisted for the
      // reason above: only an agent can ask.
      'mcp_server_requested',
      'mcp_server_request_settled',
      'worker_registered',
      // An agent's tool call that a rail refused. Whitelisted rather than expected: a smoke drives a
      // person's conversation and only an agent can call these tools, so no run can produce one without
      // a step that spawns a child and has it try something it may not do.
      'tool_refused',
      // A reply that reached no conversation. Whitelisted rather than expected: only an agent produces
      // one, and only when the conversation that gave it work is gone or holding a message.
      'reply_undelivered',
      // A worker asking the conversation that gave it work for a decision. Whitelisted rather than
      // expected: only a model's `ask_question` writes one (in a person's own conversation too, about
      // its root) and no step asks for it.
      'question_asked',
      // The host's first row of every life it reopens: the piece fold resets the drive the last life
      // left open on it, and it moves no piece. Whitelisted rather than expected: only a Reopen or a
      // wake writes one.
      'reopened',
      // An agent brought a conversation back from the archive. Whitelisted rather than expected:
      // no step here archives a conversation.
      'restored_from_archive',
      // The first app row of every life this app starts or reopens. Whitelisted rather than expected,
      // for `reopened`'s reason: whether the step's own start wrote one before this list is read is not
      // what this step asserts.
      'launched',
      // A conversation that could never be reopened, and the one that took its place. Whitelisted rather
      // than expected: any delivery replaces one, but only a conversation its provider no longer has (or
      // never named), and no step that reaches this list makes one.
      'replaced_by',
      'replaces',
    ])
    const strange = types.filter((type) => !known.has(type))
    if (strange.length > 0) throw new Error(`unexpected event types: ${strange.join(', ')}`)
    // Non-vacuity: on a tab without the event log `types` would be `[]`, filter nothing and pass
    // having checked nothing. The pairing makes the pass mean "we saw a conversation and recognised
    // all of it".
    if (types.length < 4) {
      throw new Error(`only ${types.length} event type(s) in the log — there is nothing to vet`)
    }
    for (const required of ['user_turn', 'assistant_message', 'turn']) {
      if (!types.includes(required)) throw new Error(`no ${required} in the log at all`)
    }

    // Claude's thinking treatment, asserted across the whole session. Whether a turn reasons is the
    // model's choice (`reasoningOutputTokens: 0` when it has nothing to work out), so that is reported,
    // not asserted. If this fails while the shape checks pass, suspect the prompt or the account before
    // the renderer.
    // Claude's adapter emits `thinking` as a count with `redacted: true` and never text, so
    // `thinking-toggle` cannot render for it and the entry is a pill with nothing to expand; the
    // disclosure branch is exercised on Codex. Each entry must show exactly one of the two
    // (`v-if`/`v-else`); both or neither means the renderer lost the branch.
    //  · a disclosure: something must be behind it, so the step opens one and reads it;
    //  · a pill: nothing is offered to open.
    const thinking = (await snapshot()).thinking ?? []
    const bothOrNeither = thinking.filter(
      (block) => (block.toggle === null) === (block.pill === null),
    )
    if (bothOrNeither.length > 0) {
      throw new Error(
        `a thinking entry shows ${bothOrNeither[0].toggle === null ? 'NEITHER a pill nor a disclosure' : 'BOTH a pill and a disclosure'} — ` +
          `they are v-if/v-else over one component: ${JSON.stringify(bothOrNeither)}`,
      )
    }
    if (!thinking.every((block) => /thought|thinking/.test(block.toggle ?? block.pill ?? ''))) {
      throw new Error(`a thinking entry does not say what it is: ${JSON.stringify(thinking)}`)
    }
    // An offer to expand must have something to expand, established by expanding it: the body renders
    // `[data-cy=thinking-text]`, and a disclosure that opens onto nothing is dishonest.
    const withText = thinking.filter((block) => block.toggle !== null)
    let opened = null
    if (withText.length > 0) {
      const FIRST_DISCLOSURE = `
        const entry = [...document.querySelectorAll('[data-cy=thinking-entry]')]
          .find((el) => el.querySelector('[data-cy=thinking-toggle]'))`
      await cdp.evaluate(`${FIRST_DISCLOSURE}
        entry?.querySelector('[data-cy=thinking-toggle]')?.click()
        return true`)
      opened = await waitFor(
        'the thinking summary to open — a disclosure that reveals nothing is the claim under test',
        async () =>
          await cdp.evaluate(`${FIRST_DISCLOSURE}
            const body = entry?.querySelector('[data-cy=thinking-text]')
            if (!body) return null
            return {
              text: body.textContent.replace(/\\s+/g, ' ').trim(),
              expanded: entry.querySelector('[data-cy=thinking-toggle]').getAttribute('aria-expanded'),
              caption: entry.querySelector('[data-cy=thinking-caption]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
            }`),
      )
      if (opened.text === '') {
        throw new Error('a thinking disclosure opened onto an empty body — nothing was behind it')
      }
      if (opened.expanded !== 'true') {
        throw new Error(`the opened disclosure reports aria-expanded="${opened.expanded}"`)
      }
      // A reader who opens something labelled "thought" may think they are reading what the model
      // thought; the caption is what says it is a summary.
      if (!/summary/i.test(opened.caption)) {
        throw new Error(
          `the expanded reasoning does not say it is a SUMMARY: "${opened.caption}" — a reader who ` +
            'opens this has every reason to believe it is the model’s own chain of thought',
        )
      }
      // Put back the way it was found. A disclosure left open would follow this conversation into
      // every later step's screenshots and counters.
      await cdp.evaluate(`${FIRST_DISCLOSURE}
        entry?.querySelector('[data-cy=thinking-toggle]')?.click()
        return true`)
    }
    // No reasoning at all: the absence must be corroborated, or "the model was quiet" and "the renderer
    // dropped every entry" read identically. The ledger is the second surface: reasoning that arrived and
    // was drawn nowhere is the app losing rows, and stays red. Same pairing as for Codex.
    const reasoningEvents = (await recordedEventsOf(cdp, 'thinking')).length
    // The ledger must be the whole session for its agreement to mean anything: this log and the
    // conversation are one bounded array, so "neither surface has a thinking entry" would be one
    // surface twice. Checked after the rows, never before, so a release landing between the two
    // evaluates cannot slip behind a passed guard. Red rather than blank is right: nothing here
    // scrolls and a session this early is far below the 2,500-event page.
    await refuseIfLedgerWindowed(cdp, 'concluding that Claude returned no reasoning')
    // The same fact as a person reads it: the refusal above is machine-readable, this is the sentence
    // in the panel, and asserting both stops one drifting from the other.
    const olderOffered = await cdp.evaluate(`
      return Boolean(document.querySelector('[data-cy=transcript-older]'))`)
    if (olderOffered) {
      throw new Error(
        'The normal transcript offers older messages; absence cannot be concluded from its visible page.',
      )
    }
    // Nothing of ours was erased: the pairing below reads both sides off the same bounded array, so a
    // `thinking` frame the wire could not clone leaves the screen empty and the ledger at zero, and
    // the two agree about nothing.
    await refuseIfFramesErased(cdp, 'concluding that Claude returned no reasoning', 'thinking')
    const folded = (await snapshot()).foldedThoughts ?? 0
    if (thinking.length === 0 && folded === 0 && reasoningEvents > 0) {
      // Re-read before accusing the renderer: the screen was sampled several round-trips ago and the
      // turn may still be running, so a `thinking` frame arriving in between is an ordinary race. Only a
      // screen that is still empty is the defect.
      const again = await snapshot()
      if ((again.thinking ?? []).length === 0 && (again.foldedThoughts ?? 0) === 0) {
        throw new Error(
          `the event log recorded ${reasoningEvents} thinking event(s) and the conversation drew ` +
            'no thinking entry at all — the reasoning is arriving and the renderer is dropping it',
        )
      }
    }
    const thinkingNote =
      thinking.length === 0 && folded > 0
        ? `${folded} finished thought(s) folded into the tool-call lines, none drawn on its own`
        : thinking.length === 0
          ? `no reasoning on screen, and the ledger agrees — ${reasoningEvents} thinking event(s)`
          : withText.length > 0
            ? `${withText.length} of ${thinking.length} reasoning entr${thinking.length === 1 ? 'y' : 'ies'} ` +
              `offer a disclosure, and the FIRST opened onto real words ` +
              `("${opened.text.slice(0, 48)}…") under "${opened.caption}"`
            : `${thinking.length} reasoning entr${thinking.length === 1 ? 'y' : 'ies'}, ` +
              `each a pill with nothing offered to open — "${thinking.at(-1).pill}"`
    // Every sub-agent card must be nested in the row that dispatched it. A top-level card is the
    // fallback for a dispatch we never saw, so not an error, but a healthy session has none; capturing
    // the two counts without comparing them would check nothing.
    const cards = await snapshot()
    if ((cards.subAgents ?? 0) !== (cards.nestedSubAgents ?? 0)) {
      throw new Error(
        `${cards.subAgents - cards.nestedSubAgents} sub-agent card(s) rendered at top level, not nested under a dispatch row`,
      )
    }
    // A nested card must fit within its enclosing row. Claude exercises nested cards; Codex
    // supplies the standalone geometry check, so one provider's shape cannot substitute for the
    // other's.
    const boxes = cards.subAgentBoxes ?? []
    for (const box of boxes) {
      if (box.placement !== 'nested') {
        throw new Error(`a Claude sub-agent card is placed '${box.placement}', not nested`)
      }
      // Against its own dispatch row, which is the box it must fit in; the reading measure would pass a
      // card that overflowed its row by 20px. A missing row is a failure, not a skip: a card marked
      // nested with no `tool-entry` ancestor has nothing to be nested in, and the count check above
      // counts through a different ancestor (`[data-cy=tool-subagents]`). Letting `null` through would
      // report PASS having measured nothing.
      if (box.container === null) {
        throw new Error('a nested sub-agent card has no dispatch row to be measured against')
      }
      if (box.width > box.container) {
        throw new Error(`a nested sub-agent card is ${box.width}px inside a ${box.container}px row`)
      }
    }
    // A card nested inside another card belongs to one of that card's own calls and has to name it.
    // Without this, a grandchild stranded at top level would be reported by the count check as
    // "rendered at top level" without saying why.
    for (const card of cards.subAgentCards ?? []) {
      if (card.depth > 0 && !card.inCardTool) {
        throw new Error(`a sub-agent nested ${card.depth} deep names no dispatching call`)
      }
    }
    // Reported rather than asserted: whether a session happens to nest an agent inside an agent is
    // the model's choice, not ours, so a run without one is not a failure — but a run WITH one must
    // say so, or the fix would be invisible in the evidence.
    const grandchildren = (cards.subAgentCards ?? []).filter((card) => card.depth > 0)
    const nesting = cards.subAgents
      ? `${cards.nestedSubAgents} sub-agent card(s), all nested, ${boxes.map((b) => `${b.width}px in a ${b.container}px row`).join('; ')}` +
        (grandchildren.length
          ? ` · ${grandchildren.length} agent-of-an-agent under [${grandchildren.map((c) => c.inCardTool).join(', ')}]`
          : ' · no agent dispatched its own')
      : 'no sub-agents this session'
    // Per claim, because the three reasoning shapes are not reachable in one run: written as one
    // sentence, the step reported a clean PASS whichever branch it took, and the branch it could not
    // take was invisible.
    return claims(
      asserted(`the log holds only event types this app knows — ${types.join(', ')}`),
      thinking.length > 0
        ? asserted(
            `every reasoning entry shows exactly one of a disclosure or a pill, and says which — ${thinkingNote}`,
          )
        : unasserted(
            `Claude returned no reasoning this session, so neither reasoning shape was on screen — ` +
              `and the ledger corroborates the absence (${reasoningEvents} thinking event(s), ` +
              `${thinking.length} entr${thinking.length === 1 ? 'y' : 'ies'} drawn)`,
          ),
      // Three states, not two: `withText` is empty both when Claude reasoned in a pill and when it did
      // not reason at all, so two states printed contradicting sentences. The third state has nothing of
      // its own to say; the claim above already covers it.
      thinking.length === 0
        ? unasserted(
            'and with no reasoning on screen at all there was no disclosure to open either — see ' +
              'the claim above, which is the same absence',
          )
        : withText.length > 0
          ? asserted(`a reasoning disclosure opened onto real text — ${thinkingNote}`)
          : unasserted(
              'Claude reported reasoning WITHOUT words this run, so the disclosure branch was not ' +
                'on screen to open — the pill branch was checked instead. ⚠️ Measured, not guessed: ' +
                'claude/normalize.ts emits thinking as a redacted COUNT and never a text, so on ' +
                'this adapter this branch is unreachable by construction; step 12 opens the ' +
                'disclosure on Codex, whose adapter does carry summary text',
            ),
      asserted(`sub-agent cards — ${nesting}`),
    )
  })

  await step(
    '7b unmapped events are classified: chatter renders quietly, only novel ones shout',
    async () => {
      // The renderer switches on the neutral category alone: chatter is a dim one-liner
      // (`chatter-entry`), `unrecognized` is the loud card (`unknown-entry`). In a healthy session every
      // unmapped event is recognized, so the loud bucket must be empty while chatter is present and quiet.
      // Measured upstream of the filter: the lifecycle view shows only `lifecycle` housekeeping and the
      // loud card, so categories like `reasoning`, `plan` and `activity` are not drawn there, and a
      // transcript-only check would stop measuring the classification.
      const seen = await cdp.evaluate(`
      const quiet = [...document.querySelectorAll('[data-cy=chatter-entry]')]
      const loud = [...document.querySelectorAll('[data-cy=unknown-entry]')]
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history) throw new Error('No normal transcript is selected.')
      const raw = history.entries.filter((entry) => entry.event.type === 'unknown')
      return {
        quiet: quiet.length,
        loud: loud.length,
        categories: [...new Set(quiet.map((e) => e.dataset.category))].sort(),
        loudCategories: [...new Set(loud.map((e) => e.dataset.category))].sort(),
        raw: raw.length,
        rawCategories: [...new Set(raw.map((entry) => entry.event.category))].sort(),
      }
    `)
      // The loud bucket is a hard assertion in both directions: a recognized payload rendering
      // prominently is the defect, and so is an `unrecognized` one rendering quietly.
      if (seen.loud > 0) {
        throw new Error(
          `${seen.loud} event(s) still render prominently (categories: ${seen.loudCategories.join(', ')}) — recognized chatter must be quiet`,
        )
      }
      if (seen.categories.includes('unrecognized'))
        throw new Error('an `unrecognized` event rendered as quiet chatter')
      // The raw count is read because nothing the lifecycle view draws quietly may be anything other
      // than housekeeping.
      if (seen.quiet !== 0)
        throw new Error('Recognized chatter was rendered in the normal transcript.')
      const hidden = seen.rawCategories.filter((category) => category !== 'unrecognized')
      return claims(
        seen.quiet > 0 || seen.loud > 0
          ? asserted(
              `1 · ${seen.quiet} quiet (${seen.categories.join(', ') || 'none'}) and ` +
                `${seen.loud} prominent in the conversation`,
            )
          : unasserted(
              `1 · no unmapped event reached the conversation at all, so nothing here shows how one ` +
                `is drawn`,
            ),
        // The upstream half: the run really did produce the categories the view drops, and the view
        // dropped them. Without this, "no plan chatter on screen" and "no plan chatter at all" are
        // the same reading.
        hidden.length > 0
          ? asserted(
              `2 · the raw stream holds ${seen.raw} unmapped event(s) across ` +
                `${seen.rawCategories.join(', ')}, of which ${hidden.join(', ')} reached the ` +
                `Events tab and NOT the conversation`,
            )
          : unasserted(
              `2 · the raw stream holds ${seen.raw} unmapped event(s) (${seen.rawCategories.join(', ') || 'none'}) ` +
                `and none of them is a category the conversation drops, so this run cannot show the ` +
                `drop happening`,
            ),
      )
    },
  )

  await step(
    '7c layout holds: normal transcript and Info stay bounded, composer stays put',
    async () => {
      // Keep long unbreakable tokens within the transcript's right edge and vertical bounds,
      // without horizontal overflow or clipping the composer.
      await ensureInfoOpen(cdp)
      const layout = await cdp.evaluate(`
      const t = document.querySelector('[data-cy=transcript]')
      const l = document.querySelector('[data-cy=session-info]')?.closest('.drawer-body')
      const c = document.querySelector('[data-cy=prompt-input]')
      if (!t || !l || !c) throw new Error('the live panes are not on screen')
      const longestToken = Math.max(0, ...t.innerText.split(/\\s+/).map((w) => w.length))
      return {
        longestToken,
        transcript: { clientWidth: t.clientWidth, scrollWidth: t.scrollWidth,
                      scrollsY: t.scrollHeight > t.clientHeight + 1 },
        widestItem: Math.max(0, ...[...t.children].map((el) => el.scrollWidth)),
        infoAllowsScroll: ['auto', 'scroll'].includes(getComputedStyle(l).overflowY),
        infoHasContent: Boolean(l.querySelector('[data-cy=session-cwd]')),
        infoFits: l.scrollWidth <= l.clientWidth + 1,
        composerBottom: Math.round(c.getBoundingClientRect().bottom),
        viewport: window.innerHeight,
      }
    `)
      // Non-vacuous: the token sent earlier has to still be in the transcript.
      if (layout.longestToken < 80) {
        throw new Error(`no long token in the transcript (longest ${layout.longestToken} chars)`)
      }
      if (layout.transcript.scrollWidth > layout.transcript.clientWidth + 1) {
        throw new Error(
          `chat scrolls sideways: ${layout.transcript.scrollWidth} > ${layout.transcript.clientWidth}`,
        )
      }
      if (layout.widestItem > layout.transcript.clientWidth + 1) {
        throw new Error(`an item is wider than the pane: ${layout.widestItem}`)
      }
      if (!layout.transcript.scrollsY) throw new Error('the transcript does not scroll in its pane')
      if (!layout.infoAllowsScroll || !layout.infoHasContent || !layout.infoFits) {
        throw new Error(
          'The normal Info panel does not keep its real paths in a bounded scrolling pane.',
        )
      }
      if (layout.composerBottom > layout.viewport + 1) {
        throw new Error(`composer clipped: bottom ${layout.composerBottom} > ${layout.viewport}`)
      }
      await cdp.screenshot('layout')
      return `longest token ${layout.longestToken} chars, pane ${layout.transcript.clientWidth}px, Info bounded and scrollable`
    },
  )

  await step('7d the normal transcript hides noise and is independent of file detail', async () => {
    const count = `
      const t = document.querySelector('[data-cy=transcript]')
      if (!t) throw new Error('The normal transcript is not mounted.')
      const history = ${ACTIVE_TRANSCRIPT_HISTORY}
      if (!history || history.hasOlder) throw new Error('A complete persisted page is required to check filtering.')
      return {
        conversation: t.querySelectorAll('[data-cy=user-message], [data-cy=assistant-message], [data-cy=tool-entry], [data-cy=tool-run], [data-cy=permission-card]').length,
        problems: t.querySelectorAll('[data-cy=notice-warn], [data-cy=notice-error]').length,
        lifecycle: t.querySelectorAll('[data-cy=notice-info]').length,
        chatter: t.querySelectorAll('[data-cy=chatter-entry]').length,
        recordedBoundaries: history.entries.filter(({ event }) => event.type === 'session' || event.type === 'turn').length,
      }`
    let settled
    await waitFor(
      'the normal transcript to settle',
      async () => {
        const now = await cdp.evaluate(count)
        const same = settled && JSON.stringify(now) === JSON.stringify(settled)
        settled = now
        return same ? now : null
      },
      30_000,
      300,
    )
    const normal = await cdp.evaluate(count)
    if (normal.conversation === 0 || normal.recordedBoundaries === 0) {
      throw new Error(
        'Conversation content and recorded lifecycle events are both required to check the filter.',
      )
    }
    if (normal.lifecycle !== 0 || normal.chatter !== 0)
      throw new Error('The normal transcript rendered lifecycle noise.')
    const original = await cdp.evaluate(`return await window.api.logging.getLogging()`)
    try {
      await cdp.evaluate(
        `return await window.api.logging.setLoggingDebug(${JSON.stringify(!original.debug)})`,
      )
      const changed = await cdp.evaluate(count)
      if (changed.conversation !== normal.conversation || changed.problems !== normal.problems) {
        throw new Error('Changing Debug mode changed conversation content or hid a problem notice.')
      }
      if (changed.lifecycle !== 0 || changed.chatter !== 0)
        throw new Error('Debug mode revealed lifecycle noise in the conversation.')
      await cdp.screenshot('body-normal')
      return `${normal.conversation} content and ${normal.problems} problem rows preserved; ${normal.recordedBoundaries} persisted boundaries remain filtered`
    } finally {
      await cdp.evaluate(
        `return await window.api.logging.setLoggingDebug(${JSON.stringify(original.debug)})`,
      )
    }
  })

  await step(
    '7d2 a drawer tab change, timed by the APP rather than by this socket (212 §1)',
    async () => {
      /**
       * Throttling discriminator. A window the OS marked hidden makes a polling driver look like a slow
       * app: `setTimeout(100)` costs a second, `requestAnimationFrame` never fires, and after five minutes
       * hidden timers wake about once a minute. Everything below uses `performance.now()` and the
       * microtask queue, which a hidden window does not touch.
       */
      await ensureTab(cdp, 'open')
      const measured = await cdp.evaluate(`
        const drawer = document.querySelector('[data-cy=session-drawer]')
        if (!drawer) return { error: 'no drawer' }
        const order = ['changes', 'events', 'info', 'open']
        const rows = []
        for (const tab of order) {
          const button = document.querySelector('[data-cy=drawer-tab-' + tab + ']')
          if (!button) continue
          if (drawer.getAttribute('data-tab') === tab) continue
          const t0 = performance.now()
          button.click()
          const sync = performance.now() - t0
          // Spun on the MICROTASK queue, which is what Vue flushes on. No timer appears here on
          // purpose: see the note above.
          let settled = null
          for (let i = 0; i < 200000; i++) {
            if (drawer.getAttribute('data-tab') === tab) { settled = performance.now() - t0; break }
            await Promise.resolve()
          }
          rows.push({
            tab,
            sync: +sync.toFixed(2),
            settled: settled === null ? null : +settled.toFixed(2),
            marked: button.getAttribute('data-active'),
          })
        }
        return { rows, visibility: document.visibilityState, focus: document.hasFocus() }
      `)
      if (measured.error) throw new Error(measured.error)
      const rows = measured.rows
      if (rows.length < 4) throw new Error(`only ${rows.length} tab change(s) were measurable`)
      const stuck = rows.filter((row) => row.settled === null)
      if (stuck.length > 0) {
        throw new Error(
          `the drawer never reached ${stuck.map((r) => r.tab).join(', ')} at all — the selected ` +
            `state is not arriving on the microtask queue, which is a real app defect (212 §3)`,
        )
      }
      const unmarked = rows.filter((row) => row.marked !== 'true')
      if (unmarked.length > 0) {
        throw new Error(
          `the drawer moved to ${unmarked.map((r) => r.tab).join(', ')} without marking the tab ` +
            `selected — 210's "I wondered whether the app had noticed" (212 §3)`,
        )
      }
      const worstSync = Math.max(...rows.map((row) => row.sync))
      const worstSettled = Math.max(...rows.map((row) => row.settled))
      /**
       * A generous ceiling, deliberately: the measured worst case is single-digit milliseconds, and the
       * widest body (the Events tab at `WINDOW_MAX_EVENTS`, 5,000 rows) mounts in 44-71 ms in the DOM
       * harness. A second is two orders above anything the app does, so a
       * red here means the gesture really became slow rather than the machine being busy.
       */
      const CEILING_MS = 1_000
      if (worstSettled >= CEILING_MS) {
        throw new Error(
          `a drawer tab change took ${worstSettled.toFixed(0)} ms on the app's OWN clock ` +
            `(visibility ${measured.visibility}) — this one is the app (212 §2)`,
        )
      }
      return claims(
        asserted(
          `1 · ${rows.length} tab changes · click handler ${worstSync.toFixed(2)} ms worst · ` +
            `selected state on screen ${worstSettled.toFixed(2)} ms worst, measured in the page`,
        ),
        // `visibilityState` is printed whichever way it falls, reported rather than asserted: a run under a
        // locked screen or behind another window is hidden, which is a statement about the machine.
        measured.visibility === 'visible'
          ? asserted(
              `2 · the page was visible — unthrottled — for this measurement (focus ` +
                `${measured.focus}); a window this run launched is never shown (695), so this is ` +
                `the page's own pace rather than a picture of a person's screen`,
            )
          : unasserted(
              `2 · the window was ${measured.visibility} for this measurement, so nothing here ` +
                `describes what a PAINT costs — the app-side numbers in claim 1 still hold, and ` +
                `any wall-clock a driver reports around this gesture is that driver's own waiting ` +
                `(212 §1: setTimeout is throttled to ~1 s here and rAF never fires)`,
            ),
      )
    },
  )
}
