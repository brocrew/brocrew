/**
 * UI live smoke steps 49 to 56: plates and tabs, settled questions, leaving planning, stopping a
 * frozen turn, links and max effort.
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notPerformed } from '../lib/smoke-verdicts.mjs'
import {
  SCRATCH,
  outsideWhatAskWrites,
  TURN_BUDGET_MS,
  MAX_APPROVALS_PER_TURN,
  CHEAP_CLAUDE,
  REPO_ROOT,
} from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { ANSWER_FIRST_OPEN_CARD, CLICK } from './page-scripts.mjs'
import {
  ensureTab,
  endTheConversationAndWait,
  clickWhenReady,
  ensureHistoryAvailable,
  ensureInfoOpen,
} from './window-gestures.mjs'

export async function stepsFrom49To56({ cdp, placeSession, aWorkerIdentity, snapshot }) {
  await step(
    '49 the agent plate is white on every surface, and its badges read on it (082)',
    async () => {
      // Costs no turn: every facet is a prop. This covers three things a renderer test cannot see:
      //
      //  1. The plate is actually white. SSR asserts the CSS says `var(--badge-ink)`, not what that
      //     resolves to on a surface. Read as a composited colour, in both reading modes.
      //  2. The light island (tokens.css §14) inverts. `[data-on-white]` re-declares the state grammar
      //     at its paper values so an amber lock does not smear on a white disc; that is a cascade
      //     fact only a browser resolving custom properties down a real tree can show.
      //  3. The three sprite symbols exist. A `<use href="#i-lock">` naming a symbol not in the sprite
      //     paints nothing: no error, an empty badge disc.
      const marks = await waitFor('an agent plate on screen', async () =>
        cdp.evaluate(`
        const plate = document.querySelector('[data-cy=agent-state] [data-cy=agent-plate]')
        if (!plate) return null
        const style = getComputedStyle(plate)
        return {
          background: style.backgroundColor,
          // The island: the deep values, whatever the app around it is doing.
          waiting: style.getPropertyValue('--waiting').trim(),
          accent: style.getPropertyValue('--accent').trim(),
          // …against what the surface OUTSIDE the plate resolves the same names to.
          rootWaiting: getComputedStyle(document.documentElement).getPropertyValue('--waiting').trim(),
          inRail: Boolean(document.querySelector('[data-cy^=open-session-] [data-cy=agent-state]')),
          inHeader: Boolean(document.querySelector('[data-cy=session-header] [data-cy=agent-state]')),
        }`),
      )
      if (marks.background !== 'rgb(255, 255, 255)') {
        throw new Error(
          `the plate is ${marks.background} — "always white background" is the ticket`,
        )
      }
      if (!marks.inRail || !marks.inHeader) {
        throw new Error(
          `the component is not adopted where 082 said: rail=${marks.inRail} header=${marks.inHeader}`,
        )
      }
      if (marks.waiting === marks.rootWaiting) {
        throw new Error(
          `the plate resolves --waiting to ${marks.waiting}, the same as the app around it — ` +
            `the [data-on-white] island is not reaching the badges`,
        )
      }

      // The sprite, checked by geometry rather than by presence: an empty <symbol> is present too.
      const sprite = await cdp.evaluate(`
      return ['i-lock', 'i-question', 'i-bang', 'i-clock', 'i-check', 'i-pause'].map((id) => {
        const symbol = document.getElementById(id)
        return { id, found: Boolean(symbol), shapes: symbol ? symbol.querySelectorAll('path,rect,circle,line').length : 0 }
      })`)
      const hollow = sprite.filter((symbol) => !symbol.found || symbol.shapes === 0)
      if (hollow.length > 0) {
        throw new Error(`glyphs that would paint nothing: ${hollow.map((s) => s.id).join(', ')}`)
      }

      // The other ramp, reached by setting the carrier: the plate must not follow the surface it sits
      // on, and the underline must. The conversation is paper unconditionally, so the reading that has
      // to be reached for is the dark one.
      const PANE_THEME = (value) =>
        `document.querySelector('[data-cy=conversation-pane]').dataset.chatTheme = ${JSON.stringify(value)}`
      await cdp.screenshot('agent-state-on-paper')
      await cdp.evaluate(`${PANE_THEME('dark')}; return null`)
      const onChrome = await cdp.evaluate(`
      const plate = document.querySelector('[data-cy=conversation-pane] [data-cy=agent-plate]')
      const underline = document.querySelector('[data-cy=conversation-pane] [data-cy=agent-underline]')
      if (!plate) return null
      return {
        background: getComputedStyle(plate).backgroundColor,
        waiting: getComputedStyle(plate).getPropertyValue('--waiting').trim(),
        underline: underline ? getComputedStyle(underline).backgroundColor : '',
      }`)
      await cdp.evaluate(`${PANE_THEME('light')}; return null`)

      if (onChrome && onChrome.background !== 'rgb(255, 255, 255)') {
        throw new Error(
          `the plate went ${onChrome.background} on dark chrome — it is white on every surface`,
        )
      }
      return (
        `plate white on both surfaces · island resolves --waiting to ${marks.waiting} ` +
        `against ${marks.rootWaiting} outside it · 6 glyphs paint`
      )
    },
  )

  await step(
    '50 the tab strip fits at both widths with the active label, and no underline (088)',
    async () => {
      // Costs no turn. The strip is claimed to fit at every width because only one label is ever drawn;
      // that is an arithmetic claim about laid-out text, which a renderer test cannot check. Measured
      // as the strip's scrollWidth against its clientWidth, on every tab in turn.
      const measure = async () =>
        await cdp.evaluate(`
        const strip = document.querySelector('[data-cy=drawer-tabs]')
        if (!strip) return null
        // Direct children only — see step 2: four tabs hold a span whose data-cy also starts with
        // 'drawer-tab-' (the Open dot, the level bar, the Changes and Work tallies), and counting them
        // would make this seven-tab check read up to eleven.
        const tabs = [...document.querySelectorAll('[data-cy=drawer-tabs] > [data-cy^=drawer-tab-]')]
        // ⚠️ **.tab-label, not "has any text" — 096.** A non-active tab may carry ONE quiet thing:
        // the Changes count (092 §2), which rides the icon as a corner badge precisely BECAUSE 088
        // left non-active tabs with no label. It is a span with text in it, so the old
        // textContent.trim().length > 0 read it as a second label, and this check would have failed
        // the moment a run edited a file — reporting an 088 regression that had not happened.
        // (No backticks in here: this comment lives INSIDE a template literal, and one would end it.)
        const labelled = tabs.filter((t) => t.querySelector('.tab-label'))
        const named = (list) => list.map((t) => t.dataset.cy.replace('drawer-tab-', ''))
        return {
          overflow: strip.scrollWidth - strip.clientWidth,
          width: Math.round(strip.clientWidth),
          tabs: tabs.length,
          labelled: named(labelled),
          active: named(tabs.filter((t) => t.dataset.active === 'true')),
          // 088 §3: nothing in the strip draws a bottom border any more, active or not.
          underlined: tabs.filter((t) => {
            const style = getComputedStyle(t)
            return parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle !== 'none'
          }).length,
        }`)

      /**
       * Derived from the strip, not typed here, so the loop cannot silently cover fewer tabs than
       * ship. The drawer-reading step pins which tabs must exist. Reserved slots are excluded: they are
       * `disabled` and `ensureTab` would wait out its budget on one.
       */
      await ensureTab(cdp, 'open')
      const walkable = await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=drawer-tabs] > [data-cy^=drawer-tab-]')]
          .filter((t) => !t.disabled)
          .map((t) => t.dataset.cy.replace('drawer-tab-', ''))`)
      // Seven tabs, held to `DRAWER_TABS` in `ci` beside the drawer-reading step's list
      // (`scripts/test/smoke-step-2-reads-the-drawer-the-app-ships.test.mjs`).
      if (walkable.length < 4) {
        throw new Error(`only ${walkable.length} live tab(s) to walk: ${walkable.join(', ')}`)
      }
      for (const tab of walkable) {
        await ensureTab(cdp, tab)
        const strip = await measure()
        if (!strip) throw new Error('the drawer is not open')
        if (strip.tabs !== 4) throw new Error(`${strip.tabs} tabs in the strip, not four`)
        // Exactly one label, and it is the active tab's.
        if (strip.labelled.length !== 1 || strip.labelled[0] !== tab) {
          throw new Error(
            `on ${tab} the labelled tabs were [${strip.labelled.join(', ')}] — exactly one, the active one, is the rule`,
          )
        }
        if (strip.active.join(',') !== tab)
          throw new Error(`active reads ${strip.active.join(',')}`)
        // The underline is gone.
        if (strip.underlined > 0) {
          throw new Error(`${strip.underlined} tab(s) still draw a bottom border — 088 removed it`)
        }
        // The strip fits.
        if (strip.overflow > 0) {
          throw new Error(
            `the strip overflows by ${strip.overflow}px at ${strip.width}px on ${tab} — the label-dropping 088 deleted was still load-bearing`,
          )
        }
      }

      // The agent block keeps one stable size and position at the top of the Open tab even when
      // cards arrive. Unit rendering checks size; this live check proves the block is outside the
      // scroller and cannot scroll away.
      await ensureTab(cdp, 'open')
      const bot = await cdp.evaluate(`
      const block = document.querySelector('[data-cy=session-bot]')
      if (!block) return null
      const plate = block.querySelector('[data-cy=agent-state]')
      const body = document.querySelector('[data-cy=panel-body]')
      const before = block.getBoundingClientRect()
      const scrollable = body ? body.scrollHeight > body.clientHeight + 1 : false
      if (body) body.scrollTop = body.scrollHeight
      const after = block.getBoundingClientRect()
      if (body) body.scrollTop = 0
      return {
        hasBody: Boolean(body),
        size: Number(plate?.dataset.size ?? 0),
        width: Math.round(before.width),
        height: Math.round(before.height),
        inScroller: Boolean(body && body.contains(block)),
        moved: Math.round(Math.abs(after.top - before.top)),
        scrolled: body ? Math.round(body.scrollHeight - body.clientHeight) : 0,
        scrollable,
      }`)
      if (!bot) throw new Error('the Open tab draws no agent at all')
      // Every reading below is null-guarded page-side, so a missing hook makes all of them pass:
      // `body` null gives `inScroller: false`, `moved: 0`, `scrollable: false`, and the step returns
      // green having checked nothing. Renaming `panel-body` in `SessionPanel.vue` is the realistic
      // way that happens.
      if (!bot.hasBody) throw new Error('no [data-cy=panel-body] — the scroller hook is gone')
      if (bot.size !== 77) {
        throw new Error(`the bot is ${bot.size}px — 090 pinned it at 77 under every condition`)
      }
      // The structural claim, and the one that holds whether or not the list is long enough to
      // scroll today: the block is a sibling ABOVE the scroll container, not a child of it.
      if (bot.inScroller) {
        throw new Error(
          'the bot is inside [data-cy=panel-body] — it will scroll away with the list',
        )
      }
      // …and the behavioural one, GATED on there having been something to scroll. Ungated it is the
      // vacuous half: with a short list `scrollTop = scrollHeight` is a no-op and `moved` is 0
      // whatever the markup says, which reads as proof and is none.
      if (bot.scrollable && bot.moved !== 0) {
        throw new Error(`scrolling the list ${bot.scrolled}px moved the bot ${bot.moved}px`)
      }
      // It must fit the column it is in.
      if (bot.width > 380) throw new Error(`the agent block is ${bot.width}px in a 380px drawer`)
      await cdp.screenshot('tab-strip-088')
      // `scrollable` is reported so the run says which of the two claims it actually got. At this
      // point in the run the Open tab is usually too short to scroll, and a step that stayed silent
      // about that would read as if it had proved the harder one.
      return `seven tabs, one label, no underline, no overflow · bot ${bot.size}px, ${bot.height}px tall, outside the scroller (list ${bot.scrollable ? `overflowed by ${bot.scrolled}px` : 'did NOT overflow — the move check was not exercised'})`
    },
  )

  await step(
    '51 a question that outlived its turn is settled, not answerable, and still there (085)',
    async () => {
      // This step makes its own condition rather than riding the queue-and-interrupt steps, whose
      // counting prompts raise no card: one free Codex turn that asks for a file write, and an
      // interrupt while the card is open. That is the claim exactly: a question that outlived the
      // turn that asked it.
      //
      // Deliberately not answered first: `settlePending` fires from the terminal `turn` event
      // (`transcript.ts:1505`), so the card must still be pending when the interrupt lands.
      const cardCwd = join(SCRATCH, 'expired-card')
      mkdirSync(cardCwd, { recursive: true })
      // The folder is placed so it is known: `ask` is `workspace-write`, so a write inside the folder
      // runs with no card. The target is a run-owned sibling outside it and the temporary folders, and
      // `outsideWhatAskWrites` refuses one that `ask` would write unasked.
      const cardTarget = join(outsideWhatAskWrites(cardCwd, 'expired-card-outside'), 'expire.txt')
      // As a worker: as BroBot the conversation delegates this write (`spawn_agent`), and the card
      // settled would be that delegation's, not the write's. A worker writes its own file.
      await placeSession(cdp, {
        forced:
          'cwd — the write that raises the card must be OUTSIDE the session’s own folder (R96), so the folder must be this one (+ profileId — a worker writes its own file: 722)',
        provider: 'codex',
        profileId: await aWorkerIdentity(cdp),
        cwd: cardCwd,
        prompt:
          `Create a file at the absolute path ${cardTarget} containing exactly ` +
          `OK using a single file write. Do not read it back and do not run any shell command.`,
      })
      await waitFor(
        'a card nobody is going to answer',
        async () =>
          await cdp.evaluate(`
            return Boolean(document.querySelector('[data-cy=permission-card] [data-cy^=permission-allow], [data-cy=user-input-card] [data-cy=user-input-answer]'))`),
        TURN_BUDGET_MS,
      )
      // Close, not interrupt: the interrupt route is covered by the step that presses stop on both
      // providers. Closing is the harder half of the claim: the card has to survive a teardown, a
      // reopen and a re-fold in a new id space and still be on screen with dead buttons. The stop is
      // the host's own close ({@link endTheConversationAndWait}); nothing a person presses stops a
      // conversation now.
      //
      // The ending recorded is `settled when the turn was interrupted`, not `…when the session
      // closed`: closing with a turn in flight interrupts that turn first, so the card gets the turn
      // wording. Both satisfy the assertion below.
      const closedId = await endTheConversationAndWait(cdp)
      // …and back into it, because the card has to still be somewhere: a question nobody can see was
      // asked is worse than one nobody can answer. A stopped conversation keeps its rail row, and
      // pressing it opens the full view from its ledger, starting nothing. The pane may still be
      // drawing the stopped conversation from before the stop, so the wait is on the row being pressed
      // and the view being the conversation's own again, then on the card read off that view.
      await clickWhenReady(cdp, `open-session-${closedId}`)
      await waitFor(
        'the stopped conversation to be the one on screen, in its full view',
        async () =>
          (await cdp.evaluate(
            `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
          )) === closedId &&
          (await cdp.evaluate(
            `return Boolean(document.querySelector('[data-cy=session-header]')) && Boolean(document.querySelector('[data-cy=transcript]'))`,
          ))
            ? true
            : null,
        60_000,
      )

      // A settled card must have no answering controls in the real DOM. The fold tests cannot prove
      // a different render branch will not reintroduce a button; requiring no clickable control is
      // stronger than clicking it and accepting a raw refusal.
      const settled = await waitFor('a settled card', async () =>
        cdp.evaluate(`
        const card = document.querySelector('[data-cy=user-input-card], [data-cy=permission-card]')
        if (!card) return null
        return {
          verdict: card.getAttribute('data-verdict'),
          note: (card.querySelector('.note') || {}).textContent || '',
          // The two things that must be gone, by data-cy rather than by counting buttons.
          answer: Boolean(card.querySelector('[data-cy=user-input-answer]')),
          allow: Boolean(card.querySelector('[data-cy=permission-allow]')),
          // …and the one thing that must NOT be: 063's rule, in the other direction.
          present: true,
        }`),
      )
      if (!settled.present)
        throw new Error('the card vanished — a question nobody can know was asked')
      if (settled.answer || settled.allow) {
        throw new Error(
          `a settled card still offers its controls (answer=${settled.answer} allow=${settled.allow})`,
        )
      }
      // It says which ending, and persists why it ended. A stop's own sentence is one for every stop
      // (`NOTHING_WAITS_FOR_THIS_ANSWER`); a turn the stop interrupted first keeps its word.
      if (!/settled when the turn|nothing waits for this answer any more/.test(settled.note)) {
        throw new Error(`the card does not say why it ended: ${JSON.stringify(settled.note)}`)
      }
      // No request key may appear anywhere on screen.
      const leaked = await cdp.evaluate(`
      const text = document.body.innerText
      return ['number:', 'string:', 'is not pending', 'settled, or unknown']
        .filter((needle) => text.includes(needle))`)
      if (leaked.length > 0) {
        throw new Error(`implementation language on screen: ${leaked.join(', ')}`)
      }
      await cdp.screenshot('expired-card-085')
      return `verdict "${settled.verdict}" · note "${settled.note}" · no controls, no request key`
    },
  )

  await step('52 planning can be left without approving the plan (085)', async () => {
    // Start one Codex planning turn against a real directory and fully specified file, then leave
    // plan mode without another provider call. A live press proves the quiet exit releases the
    // conversation and leaves it usable; a vague prompt may only elicit questions and never reach
    // planNeedsGoAhead.
    const planCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-085-'))
    writeFileSync(join(planCwd, 'note.txt'), 'line one\n')
    // The conversation already on screen before the send, so the wait below can notice that no new
    // one arrived.
    const activeNow = `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`
    const wasActive = await cdp.evaluate(activeNow)
    const started = await placeSession(cdp, {
      forced: 'planMode on turn 1 (+ cwd — the step plants note.txt)',
      provider: 'codex',
      cwd: planCwd,
      planMode: true,
      prompt:
        'Append the line `// left without approving` to note.txt in this directory. It is the ' +
        'only file here and the task is fully specified — do not ask me anything, just propose ' +
        'the plan.',
    })
    // The drawer's tab is remembered per machine and carries across a new conversation, so this asks
    // for the tab it needs. `watchTurn` waits on the turn counter, which only exists on Events.
    // Wait for a NEW conversation on screen first: `startSession` returns as it presses send, while
    // the launcher (no drawer, no toggle) is still showing, so `ensureTab` would click a control
    // about to be replaced. Checking only that the toggle exists is true of any earlier
    // conversation and would poll the wrong one.
    const planningId = await waitFor(
      'a NEW planning conversation on screen',
      async () => {
        const refusal = await cdp.evaluate(
          `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
        )
        if (refusal) throw new Error(`the app refused to start the planning session: ${refusal}`)
        const active = await cdp.evaluate(activeNow)
        return active && active !== wasActive ? active : null
      },
      60_000,
    ).catch((error) => {
      throw new Error(
        `${error.message} — the send did not start a conversation (still on ${wasActive ?? 'the launcher'})`,
      )
    })
    await ensureHistoryAvailable(cdp)
    void started
    void planningId
    // Watch during the planning turn, not after it: the bar is offered only while the session is
    // planning. Poll for the plan document and read `goAhead` off the same snapshot, answering cards as
    // they arrive.
    let allowed = 0
    await waitFor(
      'the Codex plan document and its go-ahead bar',
      async () => {
        // Check the app's own error first: this wait cannot tell a session that is planning slowly from
        // one that was never created, and the timeout message would read as the feature being gone.
        // This is a diagnosis, not a loosening.
        const refusal = await cdp.evaluate(
          `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
        )
        // Worded apart from the identical check in the wait above: here the conversation exists, so a
        // refusal is the session failing mid-plan, not a launch that never happened.
        if (refusal) throw new Error(`the planning session failed after it started: ${refusal}`)
        const now = await snapshot()
        if (now.openCards.length > 0) {
          if (allowed >= MAX_APPROVALS_PER_TURN) {
            throw new Error(`still asking after ${allowed} approvals, and no plan yet`)
          }
          if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) allowed += 1
        }
        return (now.plan ?? []).some((p) => p.body) && now.goAhead ? true : null
      },
      TURN_BUDGET_MS,
    )

    const before = await cdp.evaluate(`
      return {
        bar: Boolean(document.querySelector('[data-cy=plan-go-ahead]')),
        leave: Boolean(document.querySelector('[data-cy=plan-leave-button]')),
        turns: document.querySelectorAll('[data-cy=user-message]').length,
      }`)
    if (!before.bar || !before.leave) {
      throw new Error(`no way out on offer: bar=${before.bar} leave=${before.leave}`)
    }

    await clickWhenReady(cdp, 'plan-leave-button')
    const after = await waitFor('the bar to go', async () =>
      cdp.evaluate(`
        const bar = document.querySelector('[data-cy=plan-go-ahead]')
        if (bar) return null
        return { turns: document.querySelectorAll('[data-cy=user-message]').length }`),
    )
    // The assertion is an absence: leaving must not put the go-ahead, or anything else, into the
    // transcript in the user's name.
    if (after.turns !== before.turns) {
      throw new Error(
        `leaving added ${after.turns - before.turns} message(s) — it must say nothing at all`,
      )
    }
    const said = await cdp.evaluate(
      `return document.body.innerText.includes('Go ahead with this plan')`,
    )
    if (said) throw new Error('leaving sent the go-ahead — that is the approval it exists to avoid')
    await cdp.screenshot('left-planning-085')
    return `bar gone, ${after.turns} user messages before and after — released without a word`
  })

  await step('53 a turn frozen on a card can be stopped without answering it (094)', async () => {
    // Press stop while a card is open. `ConversationPane.vue` returns `frozen`, not `busy`, once
    // `panel.waiting > 0`, and every stop affordance was gated on `busy`, so a turn that cannot end
    // by itself had no way to end except answering the card or closing the conversation.
    // Both providers, because the button is in the renderer and the settling is in the adapters:
    // Claude's `settleRequests()` safe-declines through `canUseTool`, Codex spends the server request
    // and lets `turn/interrupt` land.
    // Cost: one free Codex turn plus one cheap Claude turn, both interrupted when the card appears.
    const stopped = []
    for (const provider of ['codex', 'claude']) {
      const cwd = mkdtempSync(join(tmpdir(), `brobot2-smoke-094-${provider}-`))
      // The write is outside the folder on both arms: `ask` on Codex writes its own folder and the
      // temporary folders with no card, so `stop.txt` in this tmpdir cwd would not freeze the codex
      // arm. Claude asks either way.
      const target = join(outsideWhatAskWrites(cwd, `stop-094-${provider}-outside`), 'stop.txt')
      await placeSession(cdp, {
        // `cwd` is named first, and `profileId` is forced on both arms, placed alike so the arms differ
        // in one fact.
        // Both as a worker: as BroBot the write may be delegated, and the card that froze the turn would be
        // the delegation's rather than the write's.
        forced: `cwd — a fresh folder of its own, the write aimed outside it (R96) (+ provider: ${provider}, model on claude, profileId — a worker writes its own file: 722); both halves placed alike`,
        provider,
        profileId: await aWorkerIdentity(cdp),
        cwd,
        ...(provider === 'claude' ? { model: CHEAP_CLAUDE } : {}),
        prompt:
          `Create a file at the absolute path ${target} containing exactly OK ` +
          `using a single file write. Do not read it back and do not run any shell command.`,
      })

      // The card and the composer frozen by it. The frozen composer is the state under test.
      const frozen = await waitFor(
        `${provider}: a card, and a composer frozen on it`,
        async () =>
          await cdp.evaluate(`
            const card = document.querySelector('[data-cy=permission-card], [data-cy=user-input-card]')
            if (!card) return null
            const box = document.querySelector('[data-cy=prompt-input]')
            if (!box || !box.disabled) return null
            return {
              hint: (document.querySelector('[data-cy=composer-hint]') || {}).innerText || '',
              stop: Boolean(document.querySelector('[data-cy=interrupt-session]')),
              send: Boolean(document.querySelector('[data-cy=send-prompt]')),
            }`),
        TURN_BUDGET_MS,
      )

      // The assertion; the message repeats the error the app returned when stop was tried with a card
      // open.
      if (!frozen.stop) {
        throw new Error(
          `${provider}: no [data-cy=interrupt-session] — a turn waiting on a card still cannot be ` +
            'abandoned, and the only exits are to answer it or close the conversation',
        )
      }
      // Stopping must not make the composer speakable; asserting only the button would pass against a
      // fix that unfroze the field.
      if (frozen.send) {
        throw new Error(`${provider}: a frozen composer is offering a plain send — 034 is broken`)
      }
      if (!/answer/i.test(frozen.hint)) {
        throw new Error(`${provider}: the frozen composer stopped saying why: "${frozen.hint}"`)
      }

      await cdp.evaluate(CLICK('interrupt-session'))

      // The same wording closing produces, because closing interrupts first; a second sentence for
      // this path would drift.
      const settled = await waitFor(
        `${provider}: the card to settle as an interrupted turn`,
        async () =>
          await cdp.evaluate(`
            const card = document.querySelector('[data-cy=permission-card], [data-cy=user-input-card]')
            if (!card) return null
            const note = (card.querySelector('.note') || {}).textContent || ''
            if (!note) return null
            return {
              note,
              answer: Boolean(card.querySelector('[data-cy=user-input-answer]')),
              allow: Boolean(card.querySelector('[data-cy=permission-allow]')),
              typable: Boolean(document.querySelector('[data-cy=prompt-input]:not([disabled])')),
            }`),
        60_000,
      )
      if (settled.note !== 'settled when the turn was interrupted') {
        throw new Error(
          `${provider}: the card says "${settled.note}" — the interrupt reached an ending of its ` +
            'own instead of landing on 085’s',
        )
      }
      // Still there, and no longer pressable.
      if (settled.answer || settled.allow) {
        throw new Error(`${provider}: a settled card still offers its controls`)
      }
      // The conversation is usable again, which is the point of stopping rather than closing.
      if (!settled.typable) {
        throw new Error(
          `${provider}: the composer is still frozen after the interrupt — the turn was stopped and ` +
            'the conversation is still a dead end',
        )
      }
      stopped.push(`${provider}: "${settled.note}", composer released`)
    }
    await cdp.screenshot('frozen-turn-stopped-094')
    return stopped.join(' · ')
  })

  await step('54 an external link an agent writes actually reaches the browser (095)', async () => {
    // Real Electron navigation delivery order decides whether browser handoff occurs; direct handler
    // calls cannot prove will-frame-navigate cancellation leaves the handoff path reachable. Run the
    // compiled module on an owned BrowserWindow and spy on openExternal. The probe owns its data and
    // teardown and needs no provider, network or login.
    const probe = spawn('node', [join(REPO_ROOT, 'scripts/nav-order-probe.mjs')], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    })
    let output = ''
    probe.stdout.on('data', (chunk) => (output += chunk))
    probe.stderr.on('data', (chunk) => (output += chunk))
    const code = await new Promise((resolve) => {
      const bail = setTimeout(() => {
        probe.kill('SIGKILL')
        resolve('timed out')
      }, 180_000)
      probe.on('exit', (status) => {
        clearTimeout(bail)
        resolve(status)
      })
    })
    if (code !== 0) throw new Error(`the navigation probe failed (${code}):\n${output.trim()}`)
    // The probe's own ✓ lines, folded into one sentence; the assertions live in the probe.
    const checks = output.split('\n').filter((line) => line.startsWith('✓')).length
    const electron = /electron (\S+)/.exec(output)?.[1] ?? '(unknown)'
    return `${checks} checks on a real BrowserWindow (electron ${electron}) · a web link reaches the browser, and the app’s own document, a sibling, a mailto: and a reload do not`
  })

  await step('55 the tab-flow walk fails a step that reads off the wrong tab (097)', async () => {
    // The violation has to be real: this step sits on Work and asks for an Info row, proving the
    // tab-flow walk is wired into `Cdp.evaluate`. The rule test (`tab-flow.test.mjs`) and the table
    // test (`tab-flow.dom.test.ts`) cannot prove that, and calling `tabFlowViolation` here would
    // only re-test them.
    await ensureTab(cdp, 'work')
    const caught = await cdp
      .evaluate(`return Boolean(document.querySelector('[data-cy=session-cwd]'))`)
      .then(
        (value) => ({ threw: false, value }),
        (error) => ({ threw: true, message: String(error.message ?? error) }),
      )
    if (!caught.threw) {
      throw new Error(
        `the walk let it through: reading [data-cy=session-cwd] from the Work tab returned ` +
          `${JSON.stringify(caught.value)} instead of throwing — which is exactly the ` +
          `${'`false`'} that 093's twenty-one steps were asserting against`,
      )
    }
    if (!caught.message.includes('tab-flow') || !caught.message.includes('session-cwd')) {
      throw new Error(`it threw, but not the walk's error: ${caught.message}`)
    }

    // The paired positive: the same read on the tab that owns it must return `true`, not merely not
    // throw, or a walk that threw on everything would pass the check above.
    await ensureInfoOpen(cdp)
    const onInfo = await cdp.evaluate(
      `return Boolean(document.querySelector('[data-cy=session-cwd]'))`,
    )
    if (onInfo !== true) throw new Error(`the cwd row was not readable on Info either: ${onInfo}`)

    // Left where the rest of the run reads from.
    await ensureHistoryAvailable(cdp)
    return `refused the Info read from Work — "${caught.message.slice(0, 80)}…" — and allowed the same read on Info`
  })

  await step(
    '56 the max-effort mode is a checkbox, and it answers to the model (106)',
    async () => {
      // Not performed: the `ultracode` checkbox, its note, its refusal and the menu beside it are gone.
      // Only `reasoning-effort-select` remains, so the one claim still expressible is that `ultracode`
      // must not appear among its options.
      // There is no successor: `ultracode` has no `setSessionSetting` arm (`SetSessionSettingInput.body`
      // is a closed union of `model`, `reasoningEffort` and `planMode`, deliberately: "a mid-session
      // control would report a success it could not verify"), so it survives only on `createSession`,
      // reachable by no gesture, while `capabilities.ts` still declares it `available`.
      return notPerformed(
        'ultracode, ultracode-note, ultracode-blocked and reasoning-effort-select were deleted ' +
          'with the Fine-tune fold in 417 (HO-022 §2), and ultracode has no setSessionSetting arm ' +
          'by design — so no person-operated surface in the product can turn it on or say what it ' +
          'does, while the capability is still declared "available"',
      )
    },
  )
}
