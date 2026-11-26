/** The scripts a UI live smoke run evaluates in the page to read and drive the window. */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import { WIDE_READ_MARK } from '../lib/tab-flow.mjs'

// --- page-side helpers, injected as expressions ---

/**
 * The selector is quoted, and that is not cosmetic: an unquoted attribute value must be a CSS
 * identifier, and a library row's `data-cy` is `library-read-<provider>:<id>`, so the colon would
 * make `querySelector` throw and the step claim the control is missing. Quoting is safe: no `data-cy`
 * in this app contains a double quote.
 */
const SET_VALUE = (selector, value) => `
  const el = document.querySelector('[data-cy="${selector}"]')
  if (!el) throw new Error('no [data-cy=${selector}]')
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  return true
`

const CLICK = (selector) => `
  const el = document.querySelector('[data-cy="${selector}"]')
  if (!el) throw new Error('no [data-cy=${selector}]')
  el.click()
  return true
`

/** UI assertions read the normal DOM; event counts use its bounded persisted history page. */
const SNAPSHOT = `
  // ${WIDE_READ_MARK}
  const history = ${ACTIVE_TRANSCRIPT_HISTORY}
  const types = history?.entries.map((entry) => entry.event.type) ?? []
  const count = (type) => types.filter((t) => t === type).length
  const openCards = [...document.querySelectorAll('[data-cy=permission-card]')]
    .filter((card) => card.querySelector('[data-cy^=permission-allow], [data-cy=permission-deny]'))
    .map((card) => card.dataset.requestId)
  return {
    // Whether the counters below mean ANYTHING right now. See the warning above the template: off
    // nothing. This is the flag that lets a caller tell those two apart instead of waiting out a
    // three-minute budget against a number that can never move.
    historyRead: history !== null,
    events: types.length,
    turns: count('turn'),
    deltas: count('assistant_delta'),
    messages: count('assistant_message'),
    permissions: count('permission_request'),
    tools: count('tool_call'),
    sessions: count('session'),
    // The pill reads "Idle" / "Waiting on you" now; the machine word it is derived from lives on
    // the attribute, which is the thing worth asserting on anyway.
    status: document.querySelector('[data-cy=session-status]')?.dataset.status ?? null,
    // 099: the app's ONE answer about this session, as opposed to the host word above it. They are
    // deliberately different things and the pill's LABEL is derived from this one — a top bar that
    // said "Idle" while the plate beside it drew a working agent is the defect this carries.
    standing: document.querySelector('[data-cy=session-status]')?.dataset.standing ?? null,
    // …and the same answer where the other three surfaces draw it, so a live run can compare them.
    // The data-active=true filter is there for the reason 093 measured: a bare open-session- match
    // returns whichever row the rail lists first, which is usually not the conversation on screen.
    // (No backticks anywhere in here — the whole block is a template literal, as the note above says.)
    // ⚠️ **The row's word is read by its data-standing hook, not by position** — tightened in 211
    // §3, which put the conversation's opening line above the status line as a second SMALL. A
    // positional selector that quietly starts pointing at a different line is how a row's word gets
    // read out of the wrong sentence; the first run after that change reported rail=null here.
    surfaces: (() => {
      const plate = document.querySelector('[data-cy=conversation-pane] [data-cy=agent-state]')
      const row = document.querySelector('[data-cy^=open-session-][data-active=true]')
      return {
        plate: plate ? { doing: plate.dataset.doing, being: plate.dataset.being, needing: plate.dataset.needing ?? null } : null,
        // The STATUS line, selected by its data-standing hook rather than by being the first
        // small in the row — see the note above this template (211 §3).
        rail: row?.querySelector('small[data-standing]')?.dataset.standing ?? null,
        railPlate: row?.querySelector('[data-cy=agent-state]')?.dataset.doing ?? null,
      }
    })(),
    // The conversation is ON SCREEN. Always present once a session is rendering, wherever the
    // drawer happens to be — which the two fields below are not (080).
    title: document.querySelector('[data-cy=conversation-title]')?.textContent?.trim() ?? null,
    // ⚠️ **Both live on the drawer's INFO tab since 080, so both are null unless it is up.** That
    // is a tabbed drawer working, not a value going missing: a step that wants either calls
    // ensureInfoOpen(cdp) first, and every one that does is looking for it deliberately.
    cwd: document.querySelector('[data-cy=session-cwd]')?.textContent?.trim() ?? null,
    ref: document.querySelector('[data-cy=session-ref]')?.textContent?.trim() ?? null,
    assistantText: [...document.querySelectorAll('[data-cy=assistant-message]')]
      .map((el) => el.textContent.trim()).join(' | '),
    userTexts: [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.textContent.trim()),
    // Keep app-sent continuations separate from userTexts so a go-ahead cannot
    // appear as words the person typed.
    continuations: [...document.querySelectorAll('[data-cy=continuation]')].map((el) => ({
      sender: el.querySelector('[data-cy=continuation-sender]')?.textContent.trim() ?? '',
      text: el.querySelector('[data-cy=continuation-message]')?.textContent.trim() ?? '',
      why: el.querySelector('[data-cy=continuation-why]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
    })),
    error: document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null,
    openCards,
    underDisclosed: document.querySelectorAll('[data-cy=permission-under-disclosed]').length,
    // 060: the go-ahead bar, and whether it can be pressed. Both halves, because the bar being
    // PRESENT is what says the conversation is still proposing, and its being ENABLED is what says
    // the session would accept the message it sends.
    goAhead: (() => {
      const bar = document.querySelector('[data-cy=plan-go-ahead]')
      const button = document.querySelector('[data-cy=plan-go-ahead-button]')
      if (!bar) return null
      return {
        note: bar.querySelector('.plan-bar-note')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
        enabled: Boolean(button) && !button.disabled,
      }
    })(),
    liveness: document.querySelector('[data-cy=session-liveness]')?.dataset.state ?? null,
    livenessText: document.querySelector('[data-cy=session-liveness]')?.textContent?.trim() ?? null,
    // The composer is the one control whose state IS the session's (005): it can be typed into,
    // it offers a stop instead of a send while a turn runs, and it refuses to pretend a message
    // could answer a permission.
    composer: (() => {
      const input = document.querySelector('[data-cy=prompt-input]')
      if (!input) return null
      return {
        typable: !input.disabled,
        send: Boolean(document.querySelector('[data-cy=send-prompt]')),
        stop: Boolean(document.querySelector('[data-cy=interrupt-session]')),
        hint: document.querySelector('[data-cy=composer-hint]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
      }
    })(),
    streamingBlocks: document.querySelectorAll('[data-cy=assistant-message][data-streaming=true]').length,
    liveTags: document.querySelectorAll('[data-cy=streaming-tag]').length,
    // 027: what the agent is doing right now, and what it thought on the way. It is data-doing
    // since 089 — the pill carries the shared DOING vocabulary rather than the activity phase it
    // used to read for itself, so "replying" appears here where "tool" used to linger into the
    // answer. (No backticks in this comment: the whole block is a template literal.)
    activity: (() => {
      const pill = document.querySelector('[data-cy=activity-pill]')
      return pill ? { doing: pill.dataset.doing, text: pill.textContent.trim() } : null
    })(),
    thinking: [...document.querySelectorAll('[data-cy=thinking-entry]')].map((el) => ({
      streaming: el.dataset.streaming,
      pill: el.querySelector('[data-cy=thinking-pill]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      toggle: el.querySelector('[data-cy=thinking-toggle]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
    })),
    // Finished thoughts beside settled tool calls are folded into the run's one line, which counts
    // them; they are drawn, just not as rows of their own.
    foldedThoughts: [...document.querySelectorAll('[data-cy=tool-run]')].reduce(
      (sum, el) => sum + Number(el.dataset.thoughts ?? 0),
      0,
    ),
    // 028: the agent's checklist. Every entry on the page is captured, not just the last, because
    // the claim under test is that revisions UPDATE ONE BLOCK — a second entry appearing mid-turn
    // is the failure, and a snapshot of only the newest could not see it.
    plan: [...document.querySelectorAll('[data-cy=plan-entry]')].map((el) => ({
      heading: el.querySelector('[data-cy=plan-heading]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      note: el.querySelector('[data-cy=plan-note]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      steps: [...el.querySelectorAll('[data-cy=plan-step]')].map((s) => ({
        status: s.dataset.status,
        text: s.querySelector('.text')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
      })),
      // 030: the plan DOCUMENT. The paper flag is the assertion that matters — a plan rendered as
      // chat prose would still have text here, and would still be wrong.
      body: el.querySelector('[data-cy=plan-body]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      paper: Boolean(el.querySelector('[data-cy=plan-body] [data-cy=document-body]')),
      docView: el.querySelector('[data-cy=plan-body] [data-cy=document-body]')?.dataset.view ?? null,
    })),
    // 030: the approval the plan is attached to — an ExitPlanMode surfaces as a user-input card.
    userInputCards: [...document.querySelectorAll('[data-cy=user-input-card]')].map((el) => ({
      text: el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 120),
      answered: Boolean(el.querySelector('[data-cy=user-input-answered]')),
      approve: Boolean(el.querySelector('[data-cy=user-input-answer]')),
      // 063: a card carrying something only a human can supply, as distinct from a consent card
      // that carries nothing. \`ExitPlanMode\` has no questions and its Answer button is live at
      // once (\`EnterPlanMode\` raised such a card until \`736\`, R98); an \`AskUserQuestion\` has one input per question and cannot be settled until they are
      // filled. Counting them is what lets a step say which kind of card it is looking at.
      asks: el.querySelectorAll('[data-cy^=user-input-choice-], [data-cy^=user-input-answer-]').length,
      // 143: the three things both providers send and this card could not show. \`others\` counts the
      // free-form escapes offered BESIDE a list of options — the answer Codex's normalizer and
      // Claude's tool description both guarantee a user can give, and which used to appear only when
      // there were no options at all. Counted rather than asserted here: \`asks\` is what the steps
      // gate on and it is deliberately unchanged, so no step's meaning moves.
      others: el.querySelectorAll('[data-cy^=user-input-other-]').length,
      headers: el.querySelectorAll('[data-cy^=user-input-header-]').length,
      describes: el.querySelectorAll('.choice .describe').length,
      // 146 §1: the sentence a REFUSED answer leaves on a card that is still answerable. Its whole
      // point is that \`answered\` stays false beside it — the adapters keep such a request pending
      // and the renderer used to settle the card anyway, removing Answer and Reject while the
      // provider went on waiting. Counted, never gated on: like \`others\` above, this is here so a
      // future step can see the state, and no existing step's meaning moves.
      refused: el.querySelectorAll('[data-cy=user-input-refused]').length,
    })),
    // The tool rows the checklist SUPERSEDED are gone from the conversation and kept in debug, so
    // the count of what is actually on screen is the only honest way to check it.
    // ⚑ **587 · a settled call is a member of a quiet RUN, not a card**, so the honest count is
    // of CALLS: the cards that remain (live, sub-agent-bearing, workflow-bearing) plus each run's
    // own 'data-calls'. ⛔ Counting rows would report 1 where the model made seven.
    toolRows:
      document.querySelectorAll('[data-cy=tool-entry]').length +
      [...document.querySelectorAll('[data-cy=tool-run]')].reduce(
        (sum, run) => sum + Number(run.dataset.calls ?? 0),
        0,
      ),
    // 067: the pictures the agent made. The src SCHEME is the assertion that matters — a data:
    // URL would mean the megabytes travelled after all, and a file: one would mean the renderer is
    // loading off disk directly. 'missing' is the honest other outcome: an image whose file the
    // model moved into the workspace, which its own skill tells it to do.
    images: [...document.querySelectorAll('[data-cy=image-entry]')].map((el) => ({
      imageId: el.dataset.image ?? null,
      scheme: (el.querySelector('img')?.getAttribute('src') ?? '').split(':')[0] || null,
      alt: el.querySelector('img')?.getAttribute('alt') ?? null,
      caption: el.querySelector('[data-cy=image-caption]')?.textContent.trim() ?? null,
      missing: Boolean(el.querySelector('[data-cy=image-missing]')),
      // Whether the browser actually DECODED it. naturalWidth is 0 for an image that failed to
      // load, so this is the one field that proves the main process served real bytes.
      width: el.querySelector('img')?.naturalWidth ?? 0,
    })),
    // 067: the Assets index in the session panel (037's column).
    assetRows: [...document.querySelectorAll('[data-cy=panel-asset]')].map((el) =>
      el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 80),
    ),
    imageViewer: (() => {
      const el = document.querySelector('[data-cy=image-viewer]')
      if (!el) return null
      const img = el.querySelector('img')
      return { name: el.querySelector('strong')?.textContent.trim() ?? null, width: img?.naturalWidth ?? 0 }
    })(),
    // 029: agents the agent dispatched. Nested cards live inside their tool row, so counting the
    // nested ones separately is what proves the nesting rather than mere presence.
    subAgents: document.querySelectorAll('[data-cy=subagent-entry]').length,
    nestedSubAgents: document.querySelectorAll('[data-cy=tool-subagents] [data-cy=subagent-entry]').length,
    // 033: the count alone cannot tell a card that is spinning forever from one that ended, nor a
    // card per agent from the same agent rendered twice. The agent id is what makes it one card.
    //
    // ⛔ **mine() is what keeps a field about THIS card** (035, and 226 for the usage pair). A
    // SubAgentEntry renders itself recursively inside its own tool rows, so el.querySelector walks
    // into a grandchild and returns its node — which reads a descendant's usage, or its parent
    // blank, as this card's. Step 58 wrote this helper for the same reason; here it is where every
    // step's snapshot can use it.
    subAgentCards: (() => {
      const mine = (el, hook) =>
        [...el.querySelectorAll(hook)].find((n) => n.closest('[data-cy=subagent-entry]') === el) ?? null
      return [...document.querySelectorAll('[data-cy=subagent-entry]')].map((el) => ({
      agentId: el.dataset.agentId ?? null,
      status: el.dataset.status ?? null,
      kind: el.querySelector('[data-cy=subagent-kind]')?.textContent.trim() ?? null,
      // 035: how deep this card is nested. A card inside another card's TOOL LIST is an agent's own
      // agent; one inside a dispatch row is a plain sub-agent; one inside neither is top-level. The
      // depth is what tells the grandchild fix from the bug it replaced, which looked identical if
      // you only counted cards.
      depth: (() => {
        let depth = 0
        for (let node = el.parentElement; node; node = node.parentElement) {
          if (node.dataset?.cy === 'subagent-entry') depth += 1
        }
        return depth
      })(),
      // Whose call dispatched it, when it is nested inside another card's tool list.
      inCardTool:
        el.closest('[data-cy=subagent-rows] > li')?.querySelector('strong')?.textContent.trim() ??
        null,
      // 135: this card exists because a thread went ACTIVE, not because anything announced it. It
      // is the one card allowed to carry no name, and the needle below has to be able to tell it
      // from a card that simply lost its name.
      //
      // ⚠️ **226 measured that a Codex GRANDCHILD is not one of these.** Its birth does reach the
      // app — on its parent's thread, which this session was discarding — so a depth-2 agent now
      // arrives named and parented like any other. What is left here is a thread nothing announced.
      parentUnknown: mine(el, '[data-cy=subagent-parent-unknown]') !== null,
      // ⛔ **What the card says it was told, and what it says it was NOT** (226). The two are
      // separate DOM nodes on purpose — subagent-usage is a rendered measurement, and
      // subagent-usage-unreported is the app admitting it has none — so a step can tell a child
      // that spent nothing from a provider that said nothing, which is the whole distinction 111
      // built the blank for. (No backticks in here: this comment lives inside a template literal,
      // and one would end the string the evaluator is built from.)
      //
      // ⚠️ **Scoped to THIS card with mine(), never a bare querySelector** (035). A SubAgentEntry
      // renders itself recursively inside its own tool rows, so a plain descendant query reads a
      // grandchild's usage as the parent's — and can return a card with BOTH a usage string and the
      // unreported blank, which is the one combination the whole distinction says is impossible.
      // This file already learned that at step 58 and wrote the helper for it.
      usage: mine(el, '[data-cy=subagent-usage]')?.textContent.trim() ?? null,
      usageUnreported: mine(el, '[data-cy=subagent-usage-unreported]') !== null,
      }))
    })(),
    // The collab rows Codex's agent-handling actually produces, for the row-legibility assertion.
    // ⚑ **587 · both drawings.** A card's text is its own; a collapsed run's 'title' is the whole
    // line untruncated, which is where the tallied tool names survive the ellipsis.
    collabRows: [
      ...[...document.querySelectorAll('[data-cy=tool-entry]')].map((el) =>
        el.innerText.replace(/\\s+/g, ' ').trim(),
      ),
      ...[...document.querySelectorAll('[data-cy=tool-run-toggle]')].map((el) =>
        (el.getAttribute('title') ?? el.innerText).replace(/\\s+/g, ' ').trim(),
      ),
    ].filter((text) => /^collab/i.test(text)),
    // 034: what an ANSWERED permission card actually costs the reader. Height is the complaint —
    // "the validation thing takes a long space" — so height is what is measured, next to whether
    // the disclosure is still reachable at all.
    permissionCards: [...document.querySelectorAll('[data-cy=permission-card]')].map((el) => ({
      requestId: el.dataset.requestId ?? null,
      answered: Boolean(el.querySelector('[data-cy=permission-answered]')),
      outcome: el.dataset.outcome ?? null,
      open: el.dataset.open ?? null,
      // Does the disclosure button name a body that is actually THERE? Collapsed, the body is out
      // of the document on purpose, so the honest answer is to name nothing. Read as a tri-state:
      // 'ok' (names a live element), 'dangling' (names one that is gone), null (names nothing).
      controls: (() => {
        const button = el.querySelector('[data-cy=permission-answered]')
        const id = button?.getAttribute('aria-controls')
        if (!id) return null
        return el.ownerDocument.getElementById(id) ? 'ok' : 'dangling'
      })(),
      height: Math.round(el.getBoundingClientRect().height),
      verdict: el.querySelector('[data-cy=permission-verdict]')?.textContent.trim() ?? null,
      // ⚑ 728 · what the card is ABOUT (the request's action — a tool, or a server's name), so a
      // step can tell the CLI's ask for a command from the plan's approval.
      action: el.querySelector('[data-cy=permission-action]')?.textContent.trim() ?? null,
      // The command block and the scope table — the two things a collapsed card must not be
      // laying out, and must be able to bring back.
      detail: Boolean(el.querySelector('[data-cy=permission-detail]')),
      scope: el.innerText.includes('persistence'),
    })),
    // 034: the sub-agent card is a transcript entry and has to be shaped like one. Width is the
    // assertion — the complaint was that it was WIDER than the rest — and each card is measured
    // against the box it is actually supposed to fit inside, which is not the same box for the two
    // placements. A nested card must fit its dispatch row; a top-level one must obey the reading
    // measure like every other entry.
    subAgentBoxes: [...document.querySelectorAll('[data-cy=subagent-entry]')].map((el) => {
      const row = el.closest('[data-cy=tool-entry]')
      return {
        placement: el.dataset.placement ?? null,
        width: Math.round(el.getBoundingClientRect().width),
        container: row ? Math.round(row.getBoundingClientRect().width) : null,
        // "no bottom padding" — the other half of the complaint. Measured as the card's OWN
        // trailing space rather than the gap to some sibling: the first version of this walked up
        // to the card's PARENT's next sibling, which for a top-level card is outside the stream
        // entirely, and dutifully reported 700px of "gap" that meant nothing.
        marginBottom: Math.round(parseFloat(getComputedStyle(el).marginBottom) || 0),
      }
    }),
    // The reading measure as the stream actually lays it out. Tool rows are block-level and carry
    // the same max-width and auto margins as every other entry, so their width IS the measure at
    // this window size. An assistant message would not do: it shrinks to its content, which is
    // what made the first version of this assertion fail against a card that was perfectly fine.
    measure: (() => {
      const rows = [...document.querySelectorAll('[data-cy=tool-entry], [data-cy=tool-run]')]
      return rows.length ? Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().width))) : null
    })(),
    // 034: the mode is now a control. Its own state is the disclosure — what is RUNNING, and what
    // is queued for the next turn, which are different things for as long as a turn lasts.
    approval: (() => {
      const el = document.querySelector('[data-cy=card-approval]')
      if (!el) return null
      return {
        mode: el.dataset.mode ?? null,
        pending: el.dataset.pending || null,
        // The mode now, and, while a change is queued, the line under the plate that says when.
        text: [el, document.querySelector('[data-cy=card-approval-pending]')]
          .filter(Boolean)
          .map((one) => one.textContent.replace(/\\s+/g, ' ').trim())
          .join(' · '),
        clickable: el.dataset.changeable === 'true',
      }
    })(),
  }
`

/**
 * The four surfaces' busy-bit, from one snapshot. The oracle is the DOM test's, transcribed: it reads
 * BEING, NEEDING and DOING in that order, exactly as `status-agreement.dom.test.ts`'s `plateSaysBusy`
 * does, so a plate that is `idle` under an `ended` underline or beside a permission badge does not
 * score as a quiet live one. Returns `{error}` rather than throwing so a caller can say which step
 * was looking.
 */
/**
 * `background` is in this list on purpose. The bit means "is a turn being driven"; `background` is
 * the standing for no turn driven while something this conversation started still runs, and the plate
 * deliberately keeps the idle face for that (the avatar is about the agent, not a process it
 * detached). Without it the step would go red on a true state: two plates read `idle` while the two
 * words read `background`. The running axis is covered by `status-agreement.dom.test.ts` ("the two
 * WORD surfaces carry the second fact") and end to end by `probe:idle-truth`; this list is the turn
 * axis.
 */
const QUIET_STANDINGS = ['idle', 'ended', 'errored', 'unstarted', 'unknown', 'background']

function crossSurfaceBits(snap) {
  const s = snap.surfaces
  if (!s?.plate || s.rail === null || s.railPlate === null) {
    return { error: `the surfaces to compare are not on screen: ${JSON.stringify(s)}`, bits: [] }
  }
  const plateBusy = (plate) => {
    if (plate.being === 'ended' || plate.being === 'errored' || plate.being === 'unstarted') {
      return false
    }
    if (plate.needing === 'permission' || plate.needing === 'question') return true
    return !QUIET_STANDINGS.includes(plate.doing ?? 'unknown')
  }
  return {
    error: null,
    bits: [
      plateBusy(s.plate),
      !QUIET_STANDINGS.includes(snap.standing ?? ''),
      !QUIET_STANDINGS.includes(s.rail),
      // The rail's mark publishes only its DOING, so it is compared on that — which is why the
      // rail's WORD is read beside it: between them the row states both halves.
      !QUIET_STANDINGS.includes(s.railPlate),
    ],
    detail: JSON.stringify({ standing: snap.standing, ...s }),
  }
}

const ANSWER_FIRST_OPEN_CARD = (outcome) => `
  const card = [...document.querySelectorAll('[data-cy=permission-card]')]
    .find((c) => c.querySelector('[data-cy=permission-${outcome}]'))
  if (!card) return null
  card.querySelector('[data-cy=permission-${outcome}]').click()
  return card.dataset.requestId
`

/**
 * Approve the first user-input card that can be approved without answering anything. Returns false
 * when it did nothing: the approve button exists on every unanswered card but is `:disabled` until
 * the questions are filled in, and a `.click()` on a disabled button is swallowed, so a caller
 * assuming "clicked" would count an approval that never happened. A consent card (`ExitPlanMode`'s)
 * has no questions, so its button is live; an `AskUserQuestion` is skipped here for the loop to
 * notice.
 */
const APPROVE_FIRST_CONSENT_CARD = `
  const button = [...document.querySelectorAll('[data-cy=user-input-card] [data-cy=user-input-answer]')]
    .find((b) => !b.disabled)
  if (!button) return false
  button.click()
  return true
`

/**
 * Answer the first card that is actually asking something, the complement of the helper above, which
 * refuses these. Fills every question (first choice chip, or a word in the free-text field), then
 * presses Answer, which is disabled until the card is complete. Returns the answers it gave, so a
 * caller can check they are what a human chose rather than what the agent would have picked.
 */
/**
 * Answer a server-initiated question card the way a person would: pick an option in every group,
 * type into every free-text field, then press Answer.
 *
 * The settle before reading `disabled` is load-bearing: picking an option writes a reactive map and
 * `Answer` is `:disabled="!complete"`, which Vue flushes to the DOM on the next tick, so reading
 * `button.disabled` right after `chip.click()` sees the stale `true`. It returns a reason rather than
 * a bare null, because "no card on screen" and "a card whose button stayed disabled" are different
 * facts.
 */
const ANSWER_FIRST_QUESTION_CARD = `
  const card = [...document.querySelectorAll('[data-cy=user-input-card]')]
    .find((el) => !el.querySelector('[data-cy=user-input-answered]')
      && el.querySelectorAll('[data-cy^=user-input-choice-], [data-cy^=user-input-answer-]').length > 0)
  if (!card) return { given: null, why: 'no unanswered question card is on screen' }
  const given = []
  for (const chip of card.querySelectorAll('[data-cy^=user-input-choice-]')) {
    const group = chip.dataset.cy
    if (given.some((g) => g.group === group)) continue
    chip.click()
    given.push({ group, value: chip.dataset.option })
  }
  for (const field of card.querySelectorAll('[data-cy^=user-input-answer-]')) {
    field.value = 'smoke'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    given.push({ group: field.dataset.cy, value: 'smoke' })
  }
  // Let Vue apply what those answers changed before asking the button about itself.
  //
  // ⛔ **NOT requestAnimationFrame, and the difference is four red steps** (175 §1). This waited on
  // a FRAME, and a HIDDEN document — minimised, covered, on another Space, display asleep — runs no
  // frames at all. Measured: with the window hidden the page still answered 1+1 in 1 ms while
  // requestAnimationFrame did not fire in five seconds, so this line simply never returned and the
  // whole Runtime.evaluate sat there until 162's 90-second guard called it a lost reply. It was
  // steps 34 and 36 in 173, and 34 and 36 again in 175's first run.
  //
  // ⚠️ **The wait is unchanged in what it waits FOR.** Vue's scheduler flushes on a microtask, and
  // a setTimeout(0) callback runs after every pending microtask — so this observes exactly the same
  // state the frame callback would have, and observes it whether or not anyone is looking at the
  // screen. A test that only passes while its window is visible is not a test of the app.
  // (No backticks in this comment: the whole block is a template literal.)
  await new Promise((r) => setTimeout(r, 0))
  const button = card.querySelector('[data-cy=user-input-answer]')
  if (!button) return { given: null, why: 'the card offers no Answer button at all' }
  if (button.disabled) {
    return {
      given: null,
      why: 'the Answer button stayed disabled after answering ' + given.length + ' question(s): ' +
        JSON.stringify(given),
    }
  }
  button.click()
  return { given }
`

export {
  SNAPSHOT,
  SET_VALUE,
  CLICK,
  ANSWER_FIRST_OPEN_CARD,
  crossSurfaceBits,
  APPROVE_FIRST_CONSENT_CARD,
  ANSWER_FIRST_QUESTION_CARD,
}
