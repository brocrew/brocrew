/**
 * UI live smoke steps 58 to 61: sub-agent cards, Sessions filters, a refused question, and work the
 * provider starts itself.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claims, asserted, unasserted } from '../lib/smoke-verdicts.mjs'
import { SCRATCH, CHEAP_CLAUDE, TURN_BUDGET_MS } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor, sleep } from './waits.mjs'
import { CLICK, SET_VALUE, crossSurfaceBits } from './page-scripts.mjs'
import { clickWhenReady, ensureHistoryAvailable } from './window-gestures.mjs'

export async function stepsFrom58To61({
  aWorkerIdentity,
  cdp,
  placeSession,
  toolsItsLaunchPublished,
  snapshot,
  waitForTurnEnd,
  assertHistoryAvailable,
}) {
  await step('58 a plain Agent sub-agent card opens the child’s own transcript (115)', async () => {
    // Exercise the native Agent tool's card, reader request and sub_agent allowlist, separately
    // from the Workflow roster. Use a background child: foreground children forward tools but
    // deliver prose inside the tool result, whereas background children forward attributed prose
    // and a possibly identical terminal summary. Check terminal-adjacent summary echo without
    // discarding an earlier identical row followed by child work. Use both tags and text equality
    // because a child may omit its tag. This costs a small real turn and requires the provider to
    // write a child transcript; keep hook names literal and use the worker's second launch to
    // exercise resume.
    const worker = await aWorkerIdentity(cdp)
    await placeSession(cdp, {
      forced:
        'provider: claude (+ model, approvalMode auto on turn 1, profileId — a worker, whose launch is offered the Agent tool: 722)',
      provider: 'claude',
      profileId: worker,
      cwd: SCRATCH,
      model: CHEAP_CLAUDE,
      // Not a weakening: the permission bracket is other steps' subject, and a child reading a directory
      // can meet a gate this step would sit behind until it timed out.
      approvalMode: 'auto',
      // Distinct parent and child tags expose misattribution without banning a legitimate parent
      // reply that quotes the child. Also ask the parent not to repeat the child and use equality
      // as a second net. A parent-owned Bash sleep holds the turn open while background work runs:
      // a prose promise to wait may end the turn and cause the provider to kill the child. That
      // sleep belongs only in the parent's stream.
      prompt:
        'Dispatch exactly one sub-agent with the Agent tool: subagent_type Explore, ' +
        'run_in_background true.\n' +
        'Give the sub-agent exactly these instructions: "Begin every message you write with the ' +
        'tag [CHILD]. First write one short sentence saying what you are about to do. Then list ' +
        'the files in the working directory. Then write one short sentence about what you found."\n' +
        'Then, immediately and without saying anything first, run exactly one command of your ' +
        'own with the Bash tool: python3 -c "import time; time.sleep(45); print(\'waited\')". ' +
        'That is the only tool of your own you may use, and it is what gives the sub-agent time ' +
        'to finish.\n' +
        'Begin every message YOU write with the tag [MAIN]. Do not end your turn before that ' +
        'command has returned; then reply with exactly "[MAIN] done" and nothing else — do not ' +
        'repeat what the sub-agent said.',
    })

    // The launch, read before anything waits. Every launch is offered the provider's own dispatch
    // tool (`AgentInput` in the SDK, listed as `Task` in worker inits); one that is not is the app
    // withholding it, named in seconds rather than after 180.
    const init = await toolsItsLaunchPublished(worker)
    if (init !== null && !init.offered.some((name) => name === 'Agent' || name === 'Task')) {
      throw new Error(
        `${init.session} runs as the worker "${worker}" and its launch published neither Agent nor ` +
          `Task (${init.tools.length} tools; of the provider's own delegation: ` +
          `${JSON.stringify(init.offered)}) — every agent keeps its provider's own sub-agents, ` +
          'so this is the app withholding it, not the provider choosing',
      )
    }

    // The card, from the `sub_agent` events, watched while the turn runs rather than read once at
    // the end: the child's prose is forwarded first and the ending summary after it, and
    // `dropEchoedProse` removes the row when the two match, so after the card ends "de-duplicated
    // correctly" and "child never spoke" look identical in the DOM.
    // The body is closed by default (`SubAgentEntry.vue`: `const open = ref(false)`) and the head is a
    // `<button>` only once `hasBody`, so expand the card as soon as there is anything to expand.
    // Same shape as `watchTurn`, for the same reason: these states exist only between the send and
    // the ending.
    const seen = { says: [], order: [], saying: '', strayed: [], expandedAt: null }
    const READ_CARD = `
        const el = document.querySelector('[data-cy=subagent-entry]')
        if (!el) return null
        const norm = (s) => (s ?? '').replace(/\\s+/g, ' ').trim()
        // ⚠️ **This card's own rows, never a grandchild's.** A nested SubAgentEntry renders the
        // same hooks inside a tool row (035), so a bare querySelectorAll under the card would count
        // an agent's agent's speech as this child's. Direct children only, one walk — which is also
        // the walk that gives the ORDER assertion 3 is about.
        const list = el.querySelector('[data-cy=subagent-rows]')
        const own = list ? [...list.children] : []
        const mine = (hook) => [...el.querySelectorAll(hook)].find((n) => n.closest('[data-cy=subagent-entry]') === el)
        const head = el.querySelector('[data-cy=subagent-head]')
        return {
          cards: document.querySelectorAll('[data-cy=subagent-entry]').length,
          status: document.querySelector('[data-cy=subagent-status]')?.textContent?.trim() ?? '',
          agentId: document.querySelector('[data-cy=subagent-agent-id]')?.textContent?.trim() ?? '',
          identity: document.querySelector('[data-cy=subagent-ident]')?.textContent?.trim() ?? '',
          nested: Boolean(el.closest('[data-cy=tool-entry]')),
          opens: document.querySelectorAll('[data-cy=subagent-open-transcript]').length,
          headTag: head ? head.tagName : '(none)',
          expanded: head ? head.getAttribute('aria-expanded') : null,
          // The head's one-line glimpse (128). It is derived from the body and gated on \`running\`,
          // so it is the cheapest proof that a child's words reached ITS OWN card.
          saying: norm(mine('[data-cy=subagent-saying]') ? mine('[data-cy=subagent-saying]').textContent : ''),
          order: own.map((li) => (li.dataset.cy === 'subagent-says' ? 'says' : 'tool')),
          says: own.filter((li) => li.dataset.cy === 'subagent-says').map((li) => norm(li.textContent)),
          summary: norm(mine('[data-cy=subagent-summary]') ? mine('[data-cy=subagent-summary]').textContent : ''),
          // The parent's OWN stream, to compare against. A sub-agent's words are not entries here
          // and never were — that is 127's ruling and 128's build.
          turns: [...document.querySelectorAll('[data-cy=assistant-message]')].map((n) => norm(n.textContent)),
        }`
    let card = null
    {
      const deadline = Date.now() + 180_000
      for (;;) {
        const now = await cdp.evaluate(READ_CARD)
        if (now) {
          card = now
          if (now.headTag === 'BUTTON' && now.expanded === 'false') {
            await cdp.evaluate(CLICK('subagent-head'))
            seen.expandedAt = now.status
            continue
          }
          for (const row of now.says) if (!seen.says.includes(row)) seen.says.push(row)
          if (now.order.length > seen.order.length) seen.order = now.order
          if (now.saying) seen.saying = now.saying
          for (const turn of now.turns) {
            // `!startsWith('[MAIN]')` discriminates: the parent is told not to repeat its child, but one that
            // quotes it anyway is entitled to, and its bubble opens with '[MAIN]'. Without this the step
            // would fail a correct app for an obedience it cannot enforce.
            if (
              turn.includes('[CHILD]') &&
              !turn.startsWith('[MAIN]') &&
              !seen.strayed.includes(turn)
            ) {
              seen.strayed.push(turn)
            }
          }
          if (now.status !== 'RUNNING' && now.status !== 'running') break
        }
        if (Date.now() > deadline) {
          // Which of the two it was: no card at all means nothing was dispatched despite the tool being
          // offered; a card that never ended is a child the provider killed.
          throw new Error(
            `the sub-agent card never ended in 180s (last status "${card?.status ?? '(no card)'}") — ` +
              (card === null
                ? `no sub-agent card was ever drawn, so nothing was dispatched (its launch offered ${JSON.stringify(init?.offered ?? null)})`
                : 'a dispatch whose child the provider killed leaves no ending to wait for'),
          )
        }
        // 150 ms rather than `watchTurn`'s 300: the echo lives from the child's last message to its
        // ending summary, a single-digit number of events apart, and a slower tick can miss it and
        // report "no prose was forwarded".
        await sleep(150)
      }
    }
    if (card.cards !== 1) throw new Error(`${card.cards} cards for one dispatched sub-agent`)
    if (card.opens !== 1)
      throw new Error('the card offers no way into the child’s transcript — 115’s whole subject')
    // The id is what the door is addressed by, so an empty one would send the click below through a
    // request the host must refuse. 17 hex characters is the measured shape.
    if (!/^[0-9a-f]{17}$/.test(card.agentId))
      throw new Error(`the card shows no usable agent id: "${card.agentId}"`)

    // The parent speaks last: it holds its turn open while the child works, so when the card ends
    // there is often no top-level message yet. Wait for it, bounded; its absence is not a red, since
    // a parent that never speaks is a fact about the model.
    const spoke = await waitFor(
      'the parent to say something of its own',
      async () => {
        const now = await cdp.evaluate(READ_CARD)
        if (!now) return null
        for (const turn of now.turns) {
          if (
            turn.includes('[CHILD]') &&
            !turn.startsWith('[MAIN]') &&
            !seen.strayed.includes(turn)
          ) {
            seen.strayed.push(turn)
          }
        }
        return now.turns.some((turn) => turn.includes('[MAIN]')) ? now : null
      },
      90_000,
    ).catch(() => null)
    if (spoke) card = spoke

    // What the card says, which nothing else reads: the card's `subagent-status`, `-agent-id`,
    // `-ident` and `-open-transcript` cover identity and status only, so ordering and "once" had no
    // live coverage. Three claims, each asserted against what arrived or reported as unreached in
    // this step's result line; it must never pass quietly over prose that never came.
    // Typed: the verdict is a type, not English inside one string, so a run reporting
    // "1 ASSERTED, 2 ASSERTED (positive half), 3 NOT ASSERTED" cannot sum as one PASS.
    /** One entry per claim, carried into the RUN's claim count whether it was reached or not. */
    const verdicts = []
    // `seen` is what the card held while it ran; `card` is what it holds now. Claims about a copy
    // being removed are read from the first and checked in the second, since one copy is transient.
    const said = { ...card, order: seen.order, says: seen.says }
    {
      // 1 · A child's forwarded prose is on its card, not a turn in the parent's stream. The tags make
      //     it decidable from the DOM: a child's words in the parent's open block would surface as a
      //     top-level bubble carrying `[CHILD]`.
      const tagged = said.says.filter((row) => row.startsWith('[CHILD]'))
      // Two nets, because the tag is the child's obedience, not the app's behaviour: asked to tag every
      // message, the child tagged its first and not its second. The tag net catches a misattributed
      // tagged message; the equality net catches an untagged one, by comparing against the rows on the
      // card.
      const strayed = [
        ...seen.strayed,
        ...said.turns.filter(
          (turn) => !turn.startsWith('[MAIN]') && said.says.some((row) => row === turn),
        ),
      ]
      const parentSpoke = said.turns.filter((turn) => turn.includes('[MAIN]')).length
      if (said.says.length === 0) {
        // "Never seen", not "never arrived": when the child completed, it forwarded prose byte-identical
        // to the ending summary shortly before it, so the fold drops it before it paints. The only prose
        // row that survives to be seen is one that is not the child's final answer, so this line may not
        // report an absence it cannot establish.
        verdicts.push(
          unasserted(
            `1 · no prose row was ever SEEN on the card (rows: ` +
              `${said.order.join(' → ') || 'none'}${seen.expandedAt ? '' : ', and it never had a body to open'})` +
              `, so there is nothing here to have been misattributed. Note this does NOT mean none ` +
              `was forwarded: an answer that equals the ending summary is de-duplicated before paint`,
          ),
        )
      } else if (tagged.length === 0) {
        verdicts.push(
          unasserted(
            `1 · none of the ${said.says.length} prose row(s) carries a [CHILD] tag, so ` +
              `searching the parent's stream for one would be looking for a string nothing wrote`,
          ),
        )
      } else if (parentSpoke === 0) {
        verdicts.push(
          unasserted(
            `1 · the parent never wrote a [MAIN] message of its own within 90s of the ` +
              `card ending (${said.turns.length} top-level message(s)), so "the child's words are not ` +
              `up here" would be a claim about a stream with nothing in it`,
          ),
        )
      } else {
        // The paired positive is the three branches above: "no child's words in the parent's stream" is
        // only a claim once there is a stream with the parent's words in it, and each way that can fail
        // is reported as its own NOT ASSERTED rather than as a red about the app.
        if (strayed.length > 0) {
          throw new Error(
            `the child's words are in the PARENT's stream: ${JSON.stringify(strayed[0]?.slice(0, 90))} — ` +
              `128/131 §1's misattribution, live. (A parent QUOTING its child opens with [MAIN] and ` +
              `is excluded, so this bubble is the child speaking in the parent's voice.)`,
          )
        }
        verdicts.push(
          asserted(
            `1 · ${said.says.length} [CHILD] row(s) on the card${seen.saying ? ` (and its head glimpsed "${seen.saying.slice(0, 28)}…")` : ''}, ` +
              `0 in the parent's ${said.turns.length} message(s), ${parentSpoke} of which are [MAIN]`,
          ),
        )
      }

      // 2 · The final answer appears once, and the reason the watch above exists.
      // The two-copy state is not observable from this surface: the child's last message and the
      // identical ending `summary` are consecutive events, reach the fold in one batch, and
      // `dropEchoedProse` removes the echo before it is painted, so no poll interval can catch it. The
      // `hadEcho` branch below covers runs where the two are far enough apart; the other branch may
      // claim only that nothing was seen removed.
      // The full claim is asserted in `transcript.test.ts`, where the two events can be delivered
      // separately; this step contributes that the provider really sends both.
      if (!card.summary) {
        verdicts.push(
          unasserted(
            '2 · the card carries no ending summary, so there is no answer that could ' +
              'have been drawn twice',
          ),
        )
      } else {
        // The rule is terminal-adjacent: a row equal to the summary with the child's own work after it is
        // a sentence said before that work, not an echo, and removing it would move it forward in time.
        // So the red is a matching row at the end of the body; a match further up is reported, since on
        // this surface it is the app being right. The ordinary shape has the two consecutive on the
        // wire, so it still reaches the assertion below rather than the note.
        const echoed = card.says.filter((row) => row === card.summary)
        const trailing = card.order.at(-1) === 'says' && card.says.at(-1) === card.summary
        if (trailing) {
          throw new Error(
            `the child's final answer is on its card TWICE — once as prose and once as the ` +
              `summary (${card.summary.length} chars, identical): 131 §2, live`,
          )
        }
        // A note on claim 2, not a fourth claim: a separate entry would make one claim into two under a
        // typed count. It records that the app kept a matching row, correctly, under the
        // terminal-adjacent rule.
        const note =
          echoed.length > 0
            ? ` (a prose row equals the ${card.summary.length}-char summary but the child worked ` +
              `after saying it [${card.order.join(' → ')}], so it is kept: 137's terminal-adjacent ` +
              `rule, and deleting it is the chronology defect 136 named)`
            : ''
        const hadEcho = seen.says.some((row) => row === card.summary)
        verdicts.push(
          asserted(
            (hadEcho
              ? `2 · the ${card.summary.length}-char answer arrived as prose AND as the ` +
                `ending summary, and the card draws it once: the echo was on the card while it ran ` +
                `and is gone now (131 §2's dropEchoedProse, live)`
              : `2 · positive half only — the ${card.summary.length}-char answer renders once, as ` +
                `the summary, and no prose row on the card repeats it. Whether an echo was removed ` +
                `before it painted is beyond this surface: it cannot see a row that never drew`) +
              note,
          ),
        )
      }

      // 3 · Prose and tools in source order. The DOM fixture cannot produce prose after a tool; this
      //     is the one place the shape can come from the provider. Read off the longest body seen,
      //     because the de-duplication above legitimately shortens it at the end.
      const lastTool = said.order.lastIndexOf('tool')
      const tools = said.order.filter((kind) => kind === 'tool').length
      if (tools === 0 || said.says.length === 0) {
        verdicts.push(
          unasserted(
            `3 · the card held ${said.says.length} prose row(s) and ${tools} tool ` +
              `row(s) [${said.order.join(' → ') || 'empty'}], so there is no boundary to be on both ` +
              `sides of`,
          ),
        )
      } else if (!said.order.slice(lastTool + 1).includes('says')) {
        // Not a red: every prose row preceding every tool row is what a grouping mutation produces, but
        // it is also the correct end state when the last prose row matched the ending summary and
        // `dropEchoedProse` removed it. The grouping mutation is caught where frame order can be varied
        // (`child-voice.dom.test.ts`); this step contributes the arrival shape a fixture cannot invent.
        verdicts.push(
          unasserted(
            `3 · every prose row precedes every tool row [${said.order.join(' → ')}]. ` +
              `That is either a child that said nothing after its listing or a last row the ` +
              `de-duplication legitimately removed, and this surface cannot tell them apart`,
          ),
        )
      } else {
        verdicts.push(
          asserted(
            `3 · [${said.order.join(' → ')}]: prose ` +
              `${said.order.slice(0, lastTool).includes('says') ? 'on BOTH sides of' : 'after'} a ` +
              `tool row, which a body grouped by kind could not draw`,
          ),
        )
      }
    }

    await clickWhenReady(cdp, 'subagent-open-transcript')
    const child = await waitFor('the child transcript', async () =>
      cdp.evaluate(`
          const el = document.querySelector('[data-cy=child-work-viewer]')
          if (!el) return null
          return {
            refused: document.querySelector('[data-cy=child-work-refusal]')?.textContent?.trim() ?? '',
            file: document.querySelector('[data-cy=child-work-name]')?.textContent?.trim() ?? '',
            // ⛔ A plain Agent child is in NO run, so this must be absent rather than filled in.
            run: document.querySelector('[data-cy=child-work-run]')?.textContent?.trim() ?? '',
            // ⚑ What only the sidecar knows, and only for THIS kind of child (115).
            title: document.querySelector('[data-cy=child-work-title]')?.textContent?.trim() ?? '',
            // ⚠️ Rows, and rows of the CHILD's surface only — TranscriptView is rendered by the
            // overlay too, so the count is taken inside the viewer (114's finding, in reverse).
            rows: el.querySelectorAll('.entry[data-item]').length,
            empty: Boolean(document.querySelector('[data-cy=child-work-empty]')),
            raw: Boolean(document.querySelector('[data-cy=child-view-raw]')),
          }`),
    )
    if (child.refused)
      throw new Error(
        `the child transcript would not open: ${child.refused} — either the allowlist did not ` +
          'recognise a sub-agent this session announced, or the provider wrote no file for it',
      )
    if (!/^agent-.+\.jsonl$/.test(child.file))
      throw new Error(`the child viewer named "${child.file}", not an agent transcript`)
    // The two counts are different numbers: the fold can produce items that conversation mode then
    // hides. Split so each names its own failure.
    if (child.empty)
      throw new Error('the child transcript folded to nothing — the importer read no conversation')
    if (child.rows === 0)
      throw new Error('the child folded items and the conversation mode drew none of them')
    // A plain Task child belongs to no run, and an invented one would name an absence.
    if (child.run) throw new Error(`a runless child claims to be in run "${child.run}"`)
    if (!child.raw) throw new Error('the child transcript opened without its Raw view')
    await cdp.screenshot('subagent-child-transcript')
    await clickWhenReady(cdp, 'close-overlay')
    // Carried in full, never summarised to a tick: asserting one of the three and reporting "the card
    // reads correctly" would be a claim without coverage, and the three reach the RUN's arithmetic
    // as well as its log.
    return claims(
      asserted(
        `0 · one card (${card.status}${card.nested ? ', nested in its dispatch row' : ', top level'}) · ` +
          `"${card.identity}" · child "${child.file}", ${child.rows} row(s)` +
          `${child.title ? ` · asked to "${child.title}"` : ' · no sidecar description'}`,
      ),
      ...verdicts,
    )
  })

  await step('59 the Sessions filters narrow main-side, and say so (121)', async () => {
    // Press library facets through the real IPC boundary: DOM stubs can prove a filter was sent but
    // cannot detect a Vue proxy rejected by structured cloning. Assert relationships among filtered
    // counts rather than fixed totals because the person's corpus can change during the run.
    await cdp.evaluate(CLICK('rail-sessions'))
    const before = await waitFor(
      'the library rows to render',
      async () =>
        await cdp.evaluate(`
          if (!document.querySelector('[data-cy=session-library]')) return null
          const rows = document.querySelectorAll('[data-cy=library-rows] li.row')
          if (rows.length === 0) return null
          return {
            rows: rows.length,
            // Value AND tally, because which option this step presses turns out to decide whether
            // three of its assertions can fail at all — see the choice below.
            providers: [...document.querySelectorAll('[data-cy=library-facet-provider] option')]
              .filter((o) => o.value)
              .map((o) => ({ value: o.value, total: Number((o.textContent.match(/\\((\\d+)\\)/) ?? [])[1]) })),
            counts: document.querySelector('[data-cy=library-counts]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
            note: document.querySelector('[data-cy=library-window-note]')?.textContent?.trim() ?? null,
            pinned: Boolean(document.querySelector('[data-cy=library-filter-count]')),
          }`),
      15_000,
    )
    // Unfiltered and, on a real corpus, bounded: the note may speak, but nothing may claim the list
    // is narrowed.
    if (before.pinned) throw new Error('an unfiltered list is declaring itself filtered')
    // The Provider menu is the backend's tally. No options means the renderer invented nothing,
    // which is correct, and leaves the rest of this step nothing to press.
    if (before.providers.length === 0) {
      throw new Error('the Provider facet offered no provider — `counts.providers` came back empty')
    }
    if (!before.counts) throw new Error('the library drew no counts line to compare against')
    // Every option's tally must parse, or the pick below silently becomes the first one: `NaN < NaN`
    // is false, so a reduce over unparsed totals returns the head of the list, the largest provider.
    const unread = before.providers.filter((p) => !Number.isFinite(p.total))
    if (unread.length > 0) {
      throw new Error(
        `the Provider facet named ${unread.length} option(s) with no tally: ` +
          unread.map((p) => p.value).join(', '),
      )
    }

    // Press the smallest provider facet, wait for the select's change event, debounce and round
    // trip, then compare count relationships. The options are sorted largest first; choosing the
    // majority makes wrong-row checks weaker and page-cap comparisons unreachable. A smaller facet
    // sharpens the instrument without assuming any corpus size.
    const chosen = before.providers.reduce((a, b) => (b.total < a.total ? b : a)).value
    await cdp.evaluate(`
      const el = document.querySelector('[data-cy=library-facet-provider]')
      if (!el) throw new Error('no provider facet')
      el.value = ${JSON.stringify(chosen)}
      el.dispatchEvent(new Event('change'))
      return true
    `)
    const filtered = await waitFor(
      'the filtered read to land',
      async () =>
        await cdp.evaluate(`
          const pinned = document.querySelector('[data-cy=library-filter-count]')
          if (!pinned) return null
          // ⛔ **The BADGE appearing is not the read landing** (121 review). It is rendered from
          // the live facets, on the render after the change event, and deliberately shows a dash
          // until its own answer arrives — so a predicate keyed on its presence captures the
          // PREVIOUS page's rows and count, and then reports a defect in the feature that is
          // really this step reading too early. Wait for the number.
          if (!/\\d/.test(pinned.textContent)) return null
          const rows = [...document.querySelectorAll('[data-cy=library-rows] li.row')]
          return {
            pinned: pinned.textContent.replace(/\\s+/g, ' ').trim(),
            rows: rows.length,
            // Every row's provider, off the line the row itself draws — so this reads what a
            // person sees rather than what the page object said.
            providers: rows.map((r) => (r.querySelector('.r-cwd')?.textContent ?? '').split(' · ')[0].trim()),
            constraints: document.querySelector('[data-cy=library-note-constraints]')?.textContent?.trim() ?? null,
            note: document.querySelector('[data-cy=library-window-note]')?.textContent?.trim() ?? null,
            counts: document.querySelector('[data-cy=library-counts]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
          }`),
      15_000,
    )
    // The filter really filtered, on the real corpus rather than the 200 rows on screen.
    const wrong = filtered.providers.filter((p) => p !== chosen)
    if (wrong.length > 0) {
      throw new Error(`filtered to ${chosen} and got ${wrong.length} row(s) of another provider`)
    }
    // `matched`, never `entries.length`: the pinned count is the whole-library, pre-slice number; if
    // it equalled the rows on screen while the note also claimed truncation, the two would
    // contradict each other.
    const pinnedCount = Number((filtered.pinned.match(/[\d,]+/)?.[0] ?? '').replace(/,/g, ''))
    if (!Number.isFinite(pinnedCount) || pinnedCount === 0) {
      throw new Error(`the pinned count read "${filtered.pinned}"`)
    }
    // Above the page cap `pinnedCount < filtered.rows` can never fire (the window holds 200). The
    // relationship true of any corpus is the exact one: the page shows every matching row that fits,
    // and a full window when they do not. `before.rows` is that window's size, measured a moment ago
    // rather than hard-coded.
    const expectedRows = Math.min(pinnedCount, before.rows)
    if (filtered.rows !== expectedRows) {
      throw new Error(
        `${pinnedCount} match and the page drew ${filtered.rows} row(s), not ${expectedRows} ` +
          `(the unfiltered window held ${before.rows})`,
      )
    }
    // The note speaks exactly when the window hides something and is silent otherwise.
    // `windowNoteShows` is `shown < matched`, so both directions are decidable from the two numbers
    // held here; the silence is a claim, asserted rather than assumed.
    const hidesSomething = filtered.rows < pinnedCount
    if (hidesSomething && !filtered.note) {
      throw new Error(`${pinnedCount} match, ${filtered.rows} drawn, and the page said nothing`)
    }
    if (!hidesSomething && filtered.note) {
      throw new Error(`nothing was hidden and the page declared a window: "${filtered.note}"`)
    }
    if (filtered.note && !filtered.constraints) {
      throw new Error('the window note spoke under a filter without naming the filter it counted')
    }

    // 2 · the same question asked over the wire, and the two answers must agree. This is the
    // main-side claim itself: a renderer-side filter could not produce a number the host also
    // computes, over a corpus the page has never held.
    const direct = JSON.parse(
      (await cdp.evaluate(
        `return window.api.runtime.listLibrary({ filters: { provider: ${JSON.stringify(chosen)} } }).then((p) => JSON.stringify({ matched: p.matched, total: p.counts.total }))`,
      )) ?? 'null',
    )
    if (!direct) throw new Error('the filtered read over the bridge returned nothing')
    if (direct.matched !== pinnedCount) {
      throw new Error(`the surface says ${pinnedCount} match, the host says ${direct.matched}`)
    }
    // The header counts must not move with the filter: they describe the whole library. Read off the
    // line, because the `total >= matched` comparison cannot fail: `session-library.ts` tallies the
    // merged list before filtering, so a regression moving the tally below the filter gives
    // `total === matched` and passes. The counts line is a separate rendering, and comparing the
    // sentence before and after is what goes red if it starts narrowing.
    if (filtered.counts !== before.counts) {
      throw new Error(
        `the counts line moved with the filter: "${before.counts}" → "${filtered.counts}"`,
      )
    }
    if (direct.total < direct.matched) {
      throw new Error(
        `counts.total (${direct.total}) is below the filtered match (${direct.matched})`,
      )
    }
    await cdp.screenshot('sessions-filtered')

    // 3 · the two axes are independent: type a query, then clear only the search; the facet must
    // survive it.
    await cdp.evaluate(`
      const box = document.querySelector('[data-cy=library-search]')
      box.value = 'zzzz-no-such-conversation'
      box.dispatchEvent(new Event('input'))
      return true
    `)
    const empty = await waitFor(
      'the filtered-empty screen',
      async () =>
        await cdp.evaluate(`
          const el = document.querySelector('[data-cy=library-filtered-empty]')
          if (!el) return null
          return {
            chips: [...document.querySelectorAll('[data-cy=library-constraints] button')]
              .map((b) => b.textContent.replace(/\\s+/g, ' ').trim()),
            clearFilters: Boolean(document.querySelector('[data-cy=library-clear-filters]')),
            clearSearch: Boolean(document.querySelector('[data-cy=library-empty-clear-search]')),
          }`),
      15_000,
    )
    // Every active constraint is named, the facet and the query.
    if (empty.chips.length !== 2) {
      throw new Error(`two constraints are set and the empty screen named ${empty.chips.length}`)
    }
    if (!empty.clearFilters || !empty.clearSearch) {
      throw new Error('the filtered-empty screen offered only one hatch out of two constraints')
    }
    await cdp.screenshot('sessions-filtered-empty')

    await cdp.evaluate(CLICK('library-empty-clear-search'))
    const kept = await waitFor(
      'the list to come back with the facet still on',
      async () =>
        await cdp.evaluate(`
          const rows = document.querySelectorAll('[data-cy=library-rows] li.row')
          if (rows.length === 0) return null
          return {
            provider: document.querySelector('[data-cy=library-facet-provider]')?.value ?? '',
            pinned: Boolean(document.querySelector('[data-cy=library-filter-count]')),
          }`),
      15_000,
    )
    if (kept.provider !== chosen || !kept.pinned) {
      throw new Error(
        'clearing the search cleared the filter too — the two axes are not independent',
      )
    }

    // 4 · `Clear all` is the one control that drops both.
    // Landing signal: the row count returning to the window already measured. Waiting on the window
    // note's constraint clause going away is not enough: the note is `v-if="truncated"` and says
    // nothing when the matched set fits in one window, so the predicate is satisfied at once and the
    // assertion reads the still-filtered rows. The re-read landing is the wait; what is asserted
    // after it is that both controls went back to neutral.
    await cdp.evaluate(CLICK('library-clear-all'))
    const cleared = await waitFor(
      'the unfiltered list to come back',
      async () =>
        await cdp.evaluate(`
          const rows = document.querySelectorAll('[data-cy=library-rows] li.row')
          if (rows.length !== ${before.rows}) return null
          return {
            rows: rows.length,
            provider: document.querySelector('[data-cy=library-facet-provider]')?.value ?? null,
            search: document.querySelector('[data-cy=library-search]')?.value ?? null,
            pinned: Boolean(document.querySelector('[data-cy=library-filter-count]')),
          }`),
      15_000,
    )
    // Both axes are back to neutral, which the row count cannot say: a list that came back for any
    // other reason would still leave the facet set.
    if (cleared.provider !== '' || cleared.search !== '') {
      throw new Error(
        `Clear all left the controls set: provider="${cleared.provider}" search="${cleared.search}"`,
      )
    }
    if (cleared.pinned) throw new Error('the list is unfiltered and still declares itself narrowed')

    // Check homes is the same operation the rail runs, and is here because it back-fills the descent the
    // Kind facet reads. It writes only to our database; the homes are read.
    // The scan is `adoptSessions`, whose candidates come from `discoverSessions`, which reads
    // `listProviderHomes(userData)`, the homes this app provisions, not `~/.claude` and `~/.codex`
    // (`index.ts` keeps the two apart on purpose). The smoke launches on a wiped `--user-data-dir` before
    // any session exists, so the only reachable outcome is "nothing found": this checks the operation
    // completes and reports, not that adoption works.
    await cdp.evaluate(CLICK('library-check-homes'))
    const scanned = await waitFor(
      'the scan to report',
      async () =>
        await cdp.evaluate(`
          const note = document.querySelector('[data-cy=library-scan-note]')
          if (!note) return null
          return {
            note: note.textContent.replace(/\\s+/g, ' ').trim(),
            failed: document.querySelector('[data-cy=library-scan-error]')?.textContent?.trim() ?? null,
          }`),
      120_000,
    )
    // The reachable failure is the scan reporting a failure, which has its own element beside the note. The
    // note's template is `v-if="scanNote && lastChecked"` around literal words, so testing its text
    // tests the template. A note saying "nothing found" beside a banner saying the homes could not be
    // read would be the app contradicting itself.
    if (scanned.failed) {
      throw new Error(`the scan reported "${scanned.note}" beside a failure: ${scanned.failed}`)
    }
    await cdp.screenshot('sessions-check-homes')

    return (
      `${before.providers.length} provider facet option(s), smallest is ${chosen}: ` +
      `${pinnedCount} match over ${direct.total} · ${filtered.rows} row(s) drawn against an ` +
      `unfiltered window of ${before.rows} · counts line held "${before.counts}" · empty screen ` +
      `named ${empty.chips.length} constraint(s) · cleared back to ${cleared.rows} · ` +
      `scan: "${scanned.note}"`
    )
  })

  await step('60 a question you refuse leaves a conversation you can still use (122)', async () => {
    // Reject AskUserQuestion through the real renderer, IPC, respondUserInput and canUseTool
    // resolver, then verify idle recovery and another send. This does not reliably reproduce a
    // background Workflow asking after the foreground turn ended; the stranded-turn adapter test
    // covers that shape deterministically. Use Claude because it owns this tool. Open the
    // conversation before ensureHistoryAvailable: another surface may have unmounted the pane and its
    // drawer hook. This costs two short Haiku turns.
    const askCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-122-'))
    const activeNow = `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`
    const wasActive = await cdp.evaluate(activeNow)
    await placeSession(cdp, {
      forced: 'provider: claude (+ model)',
      provider: 'claude',
      cwd: askCwd,
      model: CHEAP_CLAUDE,
      prompt:
        'Use the AskUserQuestion tool right now to ask me whether I prefer red or blue. Ask ' +
        'before saying anything else. After you have my answer, reply with one short sentence.',
    })
    // Must be a NEW conversation: one from an earlier step may already be on screen, and checking
    // only that a drawer exists would return at once on the wrong session.
    await waitFor(
      'a NEW conversation on screen',
      async () => {
        const active = await cdp.evaluate(activeNow)
        return active && active !== wasActive ? active : null
      },
      60_000,
    )
    await ensureHistoryAvailable(cdp)

    const asked = await waitFor(
      'the question card, and a session that says it is waiting',
      async () => {
        const card = await cdp.evaluate(`
          const card = document.querySelector('[data-cy=user-input-card]')
          return card ? { reject: Boolean(card.querySelector('[data-cy=user-input-reject]')) } : null`)
        if (!card) return null
        const now = await snapshot()
        return now.status === 'waiting_permission' ? { ...card, ...now } : null
      },
      TURN_BUDGET_MS,
    )
    if (!asked.reject) throw new Error('the question card offered no way to refuse it')
    await cdp.screenshot('question-before-refusal')

    await cdp.evaluate(`document.querySelector('[data-cy=user-input-reject]').click(); return true`)

    // The assertion: a refused question must leave a session the user can act from. A hang here
    // leaves the status frozen at `working` and the composer locked, so the failure message prints
    // what the app actually said.
    // The wait is on the status alone: also requiring an enabled composer would force
    // `composerState` to `idle`, making `canInterrupt` false and `send-prompt` the `v-else` branch,
    // so `recovered.send` and `recovered.stop` would follow from the predicate rather than the app.
    // Wait on the one fact the fix is about, then read the composer.
    await waitFor(
      'the conversation to become usable again after the refusal',
      async () => ((await snapshot()).status === 'idle' ? true : null),
      TURN_BUDGET_MS,
    ).catch(async (error) => {
      const stuck = await snapshot()
      throw new Error(
        `${error.message} — the session reads status=${stuck.status} standing=${stuck.standing} ` +
          `after ${stuck.turns} turn(s); a refused question has stranded it exactly as 122 found it`,
      )
    })
    const recovered = await cdp.evaluate(`
      const box = document.querySelector('[data-cy=prompt-input]')
      return { typed: Boolean(box) && !box.disabled,
               send: Boolean(document.querySelector('[data-cy=send-prompt]')),
               stop: Boolean(document.querySelector('[data-cy=interrupt-session]')) }`)
    // The composer takes typing again; read rather than waited for, so an idle session with a dead
    // box fails here instead of timing out above.
    if (!recovered.typed) {
      throw new Error('the session went idle after the refusal and the composer stayed locked')
    }
    if (!recovered.send) throw new Error('the composer came back with no way to send')
    // The stop control is gone: the paired positive for the status above. The provider has already
    // sent its terminal, so there is nothing to stop.
    if (recovered.stop) {
      throw new Error(
        'the session offers Stop with nothing running at all — that button cannot do anything',
      )
    }
    await cdp.screenshot('conversation-after-refusal')

    // The next message can be typed and goes.
    const before = await snapshot()
    await cdp.evaluate(SET_VALUE('prompt-input', 'Say only the word RECOVERED.'))
    await cdp.evaluate(CLICK('send-prompt'))
    const after = await waitForTurnEnd('the message sent after the refusal', before)
    const landed = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-cy=assistant-message]')]
        .some((el) => el.textContent.includes('RECOVERED'))`)
    if (!landed) throw new Error('the message sent after a refusal never reached the provider')
    return `refused → idle → sent · ${after.turns} turn(s), status ${after.status}`
  })

  await step('61 work the provider starts by itself is visible and stoppable (123)', async () => {
    // Provoke out-of-turn provider work with a background Bash command, then require working and
    // Stop without inventing a turn or user message. Only content, not an activity estimate, should
    // claim work. This measures the Bash wake-up form, not live background Workflow recovery. Auto
    // approval avoids a card blocking the launch; the check costs two short Haiku turns and a
    // 20-second sleep.
    const bgCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-123-'))
    const activeNow = `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`
    const wasActive = await cdp.evaluate(activeNow)
    await placeSession(cdp, {
      forced: 'provider: claude (+ model, autoApprove on turn 1)',
      provider: 'claude',
      cwd: bgCwd,
      model: CHEAP_CLAUDE,
      approvalMode: 'auto',
      prompt:
        'Use the Bash tool with run_in_background set to true to run exactly: sleep 20. Do NOT ' +
        'wait for it and do NOT check on it. The moment the tool returns, reply with the single ' +
        'word STARTED and stop talking.',
    })
    // A NEW conversation, with its drawer on screen.
    await waitFor(
      'a NEW conversation on screen',
      async () => {
        const active = await cdp.evaluate(activeNow)
        return active && active !== wasActive ? active : null
      },
      60_000,
    )
    await ensureHistoryAvailable(cdp)

    const settled = await waitFor(
      'the foreground turn to end',
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, 'the foreground turn to end')
        return now.turns >= 1 && now.status === 'idle' ? now : null
      },
      TURN_BUDGET_MS,
    )
    await cdp.screenshot('background-task-launched')

    // The assertion: the sleep finishes, the provider wakes its own agent, and the app must say so;
    // no surface may read `Idle` for that window.
    const burst = await waitFor(
      'the app to notice the provider working with no turn of ours open',
      async () => {
        const now = await snapshot()
        if (now.status !== 'working') return null
        return {
          ...now,
          stop: await cdp.evaluate(
            `return Boolean(document.querySelector('[data-cy=interrupt-session]'))`,
          ),
          typed: await cdp.evaluate(`
            const box = document.querySelector('[data-cy=prompt-input]')
            return Boolean(box) && !box.disabled`),
        }
      },
      // The sleep is 20s and the provider takes a few more to wake and think. A turn budget is the
      // right order of magnitude and leaves room for a slow model.
      TURN_BUDGET_MS,
    ).catch(async (error) => {
      const quiet = await snapshot()
      throw new Error(
        `${error.message} — the session still reads status=${quiet.status} standing=${quiet.standing} ` +
          `with ${quiet.messages} message(s); either the provider never woke itself (the prompt ` +
          `failed, not the product) or 123's signal is not reaching the surface`,
      )
    })

    // No new turn was invented for it: the provider drew no turn boundary, so neither may we.
    if (burst.turns !== settled.turns) {
      throw new Error(`a turn appeared for work nobody started (${settled.turns} → ${burst.turns})`)
    }
    // The state in the existing vocabulary: Working, blue, not waiting.
    if (burst.standing !== 'working') {
      throw new Error(`the burst reads standing=${burst.standing}, not working`)
    }
    // Never amber: nothing here is waiting on the person, and every surface that draws this session
    // says the same through {@link crossSurfaceBits}, the oracle two other steps already use.
    // Do not count `[data-cy^=attention-att]`: those rows were Home's fixture queue, now gone, and
    // `RuntimeScreen` renders one surface at a time, so the selector matches nothing on this
    // conversation and a negative over an empty set proves nothing.
    // The pill, the pane's plate, the rail's word and the rail's mark are all `standingOf()` over the
    // same `record.control`, so a derivation disagreement is unrepresentable and
    // `status-agreement.dom.test.ts` holds that half in CI. This is the rendering check only: the
    // pane drew a plate, the rail row exists and re-rendered, and all four elements carry the answer.
    const agreement = crossSurfaceBits(burst)
    if (agreement.error)
      throw new Error(`the burst could not be read across surfaces: ${agreement.error}`)
    if (!agreement.bits.every(Boolean)) {
      throw new Error(`work is running and some surface says otherwise — ${agreement.detail}`)
    }
    // No separate amber assertion: the line above is it. `permission` is the only amber `needing`
    // (`NEEDING_TOKEN` gives `question` the accent blue and `plan` the success green); `standingOf`
    // returns `waiting` for it and `STANDING_TONE.waiting` is the pill's only amber tone, so a burst
    // that raised the amber badge could not reach this line, and a check here would be a control
    // that cannot fire.
    if (!burst.typed) throw new Error('the composer locked during work the user did not start')
    // The Stop button is drawn, which makes `working` honest here.
    if (!burst.stop) {
      throw new Error('a visibly working agent offers no way to stop it')
    }
    await cdp.screenshot('working-outside-a-turn')

    // …and pressing it does something.
    await cdp.evaluate(CLICK('interrupt-session'))
    const stopped = await waitFor(
      'the burst to end when Stop is pressed',
      async () => {
        const now = await snapshot()
        return now.status === 'idle' ? now : null
      },
      60_000,
    ).catch(async (error) => {
      const stuck = await snapshot()
      throw new Error(
        `${error.message} — Stop was pressed on a session reading status=${stuck.status}; the ` +
          `button is drawn and does nothing, which is exactly what 122 §11.2 left open`,
      )
    })
    if (stopped.turns !== settled.turns) {
      throw new Error(`stopping a burst invented a turn terminal (${stopped.turns})`)
    }

    // …and the conversation still takes a message afterwards.
    const before = await snapshot()
    await cdp.evaluate(SET_VALUE('prompt-input', 'Say only the word RESUMED.'))
    await cdp.evaluate(CLICK('send-prompt'))
    const after = await waitForTurnEnd('the message sent after stopping the burst', before)
    const landed = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-cy=assistant-message]')]
        .some((el) => el.textContent.includes('RESUMED'))`)
    if (!landed)
      throw new Error('the message sent after stopping a burst never reached the provider')
    return (
      `burst seen → stopped → sent · ${after.turns} turn(s), status ${after.status} · ` +
      `during the burst, four surfaces: ${agreement.detail}`
    )
  })
}
