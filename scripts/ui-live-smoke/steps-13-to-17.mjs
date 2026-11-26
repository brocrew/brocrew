/**
 * UI live smoke steps 13 to 17: the front door, a quiet waiting list, the Codex checklist and
 * account, and Codex sub-agents.
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { claims, asserted, unasserted, notAsserted } from '../lib/smoke-verdicts.mjs'
import { BROBOT_PROFILE_ID, DEFAULT_PROVIDER, TYPED_FIRST_MESSAGE, SCRATCH } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { SET_VALUE, CLICK, ANSWER_FIRST_OPEN_CARD } from './page-scripts.mjs'
import {
  clickWhenReady,
  ensureHistoryAvailable,
  ensureTab,
  endTheConversation,
  conversationOnScreen,
  endTheConversationAndWait,
  resumeFromTheReopenList,
} from './window-gestures.mjs'

export async function stepsFrom13To17({
  cdp,
  snapshot,
  WORKSPACE,
  placeSession,
  waitForTurnEnd,
  aWorkerIdentity,
}) {
  await step(
    '13 the front door asks nothing, offers everything, and the composer still keeps 015’s keyboard contract (435)',
    async () => {
      // What is left of the start-path regression (the composer ignoring the provider select): the
      // door offers NOTHING to ignore, what it starts is the app frame's own default, and the
      // composer's keyboard contract is intact. One short turn, because that is all any of the three
      // needs.
      await clickWhenReady(cdp, 'new-conversation')
      // A prompt FIRST, so the profile NAME is the only thing the three presses below vary: an empty
      // box darkens Send by itself, and `blocked.enabled !== false` in the middle would otherwise pass
      // with the profile-name gate deleted entirely.
      // Left in the box on purpose; this step goes on to send a message anyway.
      await cdp.evaluate(SET_VALUE('prompt-input', 'hello'))
      const needsChoice = await cdp.evaluate(
        `return Boolean(document.querySelector('[data-cy=choose-ask]'))`,
      )
      if (needsChoice) {
        const disabled = await cdp.evaluate(
          `return document.querySelector('[data-cy=send-prompt]')?.disabled === true`,
        )
        if (!disabled) throw new Error('the first launcher can send without an approval choice')
        await clickWhenReady(cdp, 'choose-ask')
      }
      const surface = await waitFor(
        'the new-conversation surface',
        async () =>
          await cdp.evaluate(`
          const el = document.querySelector('[data-cy=new-conversation-surface]')
          return el ? {
            heading: el.querySelector('h2')?.textContent.trim() ?? null,
            // 🔴 **The settings used to be asserted PRESENT here (013); since 420 this read is
            // what says they are ABSENT** — HO-022 §2, "Opening a new conversation opens a
            // conversation with BroBot. That is all."
            //
            // EVERY hook on the surface, decided in Node — and both halves of that are house
            // rules rather than taste. 097's walk refuses a selector whose name is assembled at
            // runtime; a bare [data-cy] names no hook at all, so this read promises nothing about
            // what the renderer draws and 420's reach test has nothing to check it against. The
            // closed set lives beside the assertion below, where a diff can read it.
            //
            // 🔴 THE FIRST DRAFT OF THIS COMMENT FAILED THE STEP, and the lesson is bigger than
            // the fix. It quoted the refused shape — the concatenation itself — to explain why
            // the read avoids it, and the live walk reads the EXPRESSION, not the source: a
            // comment inside a page-side template is part of the string handed to the page, so
            // assertTabFlow saw the shape and refused the step. The same class as the standing
            // no-backticks rule, one punctuation mark over. Do not name a refused pattern here;
            // name it in a docblock, outside the template.
            // (No backticks in here either: this whole block is one template literal.)
            asked: [...el.querySelectorAll('[data-cy]')].map((node) => node.dataset.cy),
            // 169 §1 · whether the one control on this page can ACT. The PM found it enabled over a
            // profile name the host refuses, so presence is no longer the interesting fact.
            sendEnabled: (() => {
              const b = document.querySelector('[data-cy=send-prompt]')
              return b ? !b.disabled : null
            })(),
            composer: Boolean(el.querySelector('[data-cy=prompt-input]')),
          } : null`),
        10_000,
      )
      if (!surface.heading) throw new Error('the empty state has no heading')
      // The front door asks nothing, on a real window.
      //
      // A NAMED set and not a closed one. The stronger form, "exactly these hooks and no others",
      // also catches a control re-added under a new name and is held where the shape is stable, in
      // `apps/desktop/test/dom/a-front-door-that-asks-nothing.dom.test.ts` §1. A live run adds the
      // same question against a real window, a real capability wire and a real provider probe, so it
      // asks it of the names that were taken away, plus one family.
      //
      // `provider-select`, `model-input`, `model-choices` and `reasoning-effort-select` are not here:
      // they are drawn again, because the choices were never meant to be unavailable, only not the
      // price of starting. "Asks nothing" is a property of the PAYLOAD, not of the DOM: an untouched
      // front door puts `{ provider, profileId, approvalMode }` on the wire and nothing else. No live
      // instrument asserts that; the dom test §2 holds it. What this step measures after the launch is
      // the provider chip, the rail's standing line and the working directory, not the settings the
      // session opened with.
      // The ten names that stay are each a QUESTION rather than a choice: an identity, a project, a
      // folder, an approval mode, a fold to open, a name to type, a form to submit. The `suggestion-`
      // family stays for one start path. `project-select` is drawn nowhere in the renderer, so listing
      // it costs nothing, and a project picker restored on the front door would otherwise pass this
      // census while the dom one caught it.
      // `model-choices` is in NEITHER list on purpose: the `datalist` is `v-if="modelChoices"`, absent
      // until a catalogue arrives, so a presence assertion would race a provider probe. The dom
      // project asserts it, where the catalogue is an input rather than a wait.
      const FRONT_DOOR_ASKS_NOTHING = [
        'profile-select',
        'project-select',
        'cwd-input',
        'cwd-choose',
        'plan-mode',
        'auto-approve',
        'ultracode',
        'fine-tune-toggle',
        'new-profile-name',
        'create-session',
      ]
      const asking = surface.asked.filter(
        (cy) => FRONT_DOOR_ASKS_NOTHING.includes(cy) || cy.startsWith('suggestion-'),
      )
      if (asking.length > 0) {
        throw new Error(`the front door is asking again: ${asking.join(', ')} (HO-022 §2 · 417)`)
      }
      // …and the model-choice names are HERE, as one control: the model picker, whose face opens the
      // provider, the model and the effort. Asserted live because a list of absences cannot say
      // anything about a presence, and this is the one instrument that sees the real window; a run
      // that found it missing would mean the ruling had been implemented as prose.
      const OFFERS_EVERYTHING = ['model-picker-face']
      const missing = OFFERS_EVERYTHING.filter((cy) => !surface.asked.includes(cy))
      if (missing.length > 0) {
        throw new Error(`the front door offers nothing: ${missing.join(', ')} (HO-025 §5 · 435)`)
      }
      // …and the read is not vacuous: the surface really does carry hooks, so an empty `asked`
      // (a renamed wrapper, a read against the wrong element) cannot pass as a clean front door.
      if (surface.asked.length < 3) {
        throw new Error(
          `the new-conversation surface reported ${surface.asked.length} hook(s), so this census ` +
            `measured nothing`,
        )
      }
      // Send is pressable with words in the box and nothing else to fill in, which is the whole of
      // what this screen can be in.
      if (surface.sendEnabled !== true)
        throw new Error(`send is not pressable on a fresh launcher: ${surface.sendEnabled}`)

      if (!surface.composer) throw new Error('the new-conversation surface has no composer')

      // Which provider this launch must start on, read off BroBot's own row BEFORE the send.
      // `DEFAULT_PROVIDER` is `providerForALaunch`'s last term, and BroBot's row, the term before it,
      // is seeded to `claude` when BroBot is minted (`SEEDED_PROVIDERS`). So the expectation is the
      // app's own order minus its first term (a provider picked on this surface, which this step never
      // touches): the row, else the fallback. Before the send because on a fresh ledger the first
      // launch is what MINTS the row, and read afterwards it would name a provider this launch never
      // saw. Read through the host and not the renderer's roster, so a front door deciding from a
      // stale roster shows red.
      const brobotRow = await cdp.evaluate(`
        const read = await window.api.runtime.agentIdentities()
        const row = read.identities.find((one) => one.slug === ${JSON.stringify(BROBOT_PROFILE_ID)})
        return row ? { provider: row.provider ?? null } : null`)
      const expectedProvider = brobotRow?.provider ?? DEFAULT_PROVIDER
      const expectedFrom = brobotRow?.provider
        ? `BroBot's own row, which names ${brobotRow.provider}`
        : `the app frame's fallback ${DEFAULT_PROVIDER} — BroBot's row names none, or is not minted`

      // Not performed here: picking Claude and Claude starting, the header chip following the
      // selection, a non-default effort reaching the chip as `requested`, the profile picker, and send
      // going dead over `../../escape`. Each is a claim about a control this step does not press.
      // What this step covers: the front door asks nothing (above), the credential sentence is on it,
      // and the composer's keyboard contract below.
      // The Enter contract, proven with TRUSTED input. A synthetic KeyboardEvent from JS never
      // performs the browser's default editing action, so it can only show what a handler DID, never
      // what plain Enter's fallthrough does. The Enter below goes through CDP's Input domain: the same
      // trust level as a finger on the keyboard, so the newline in the sent message exists because
      // that key press put it there.
      const enterKey = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      const pressEnter = async (modifiers = 0) => {
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          text: '\r',
          unmodifiedText: '\r',
          modifiers,
          ...enterKey,
        })
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...enterKey })
      }

      // Whitespace-only refuses BOTH send paths: ⌘-Enter and the button leave the surface as is.
      await cdp.evaluate(SET_VALUE('prompt-input', '   \n  '))
      await cdp.evaluate(`document.querySelector('[data-cy=prompt-input]').focus(); return true`)
      await pressEnter(4) // ⌘-Enter (modifier bit 4 = Meta)
      await cdp.evaluate(CLICK('send-prompt'))
      await new Promise((resolve) => setTimeout(resolve, 750))
      const refused = await cdp.evaluate(`
      const input = document.querySelector('[data-cy=prompt-input]')
      return {
        surface: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
        launching: !input || input.disabled,
      }`)
      if (!refused.surface || refused.launching) {
        throw new Error('a whitespace-only message reached a send path')
      }

      // Type the first line, press REAL Enter, type the second line — then check the Enter
      // inserted its newline, kept focus in the field, grew the field, and started nothing.
      const [FIRST_LINE, SECOND_LINE] = TYPED_FIRST_MESSAGE.split('\n')
      await cdp.evaluate(SET_VALUE('prompt-input', FIRST_LINE))
      const oneLine = await cdp.evaluate(`
      const input = document.querySelector('[data-cy=prompt-input]')
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
      return input.clientHeight`)
      await pressEnter()
      await cdp.send('Input.insertText', { text: SECOND_LINE })
      const afterEnter = await cdp.evaluate(`
      const input = document.querySelector('[data-cy=prompt-input]')
      return {
        value: input.value,
        isTextarea: input.tagName === 'TEXTAREA',
        focused: document.activeElement === input,
        grown: input.clientHeight,
        surface: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
        hint: document.querySelector('[data-cy=composer-hint]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
      }`)
      if (!afterEnter.surface) {
        throw new Error('plain Enter started a conversation — the pre-015 contract is back')
      }
      if (!afterEnter.isTextarea || afterEnter.value !== TYPED_FIRST_MESSAGE) {
        throw new Error(
          `Enter did not insert its newline: the field holds ${JSON.stringify(afterEnter.value)}`,
        )
      }
      if (!afterEnter.focused) throw new Error('the composer lost focus on Enter')
      if (afterEnter.grown <= oneLine) {
        throw new Error(`the composer did not grow for its second line (${oneLine}px both times)`)
      }
      if (!/to send/.test(afterEnter.hint) || !/new line/i.test(afterEnter.hint)) {
        throw new Error(`the hint does not teach the new contract: "${afterEnter.hint}"`)
      }

      // Send deliberately: a real ⌘-Enter. (Every other send in this smoke takes the button.)
      await pressEnter(4)

      // While the launch/turn is running the composer is disabled — prove a ⌘-Enter THERE stays
      // dead: plant a probe text and fire the shortcut at the disabled field, atomically, so the
      // check cannot race the turn ending. If the turn already finished, the probe just skips.
      let probed = false
      try {
        await waitFor(
          'the busy composer',
          async () =>
            await cdp.evaluate(
              `return Boolean(document.querySelector('[data-cy=prompt-input]')?.disabled)`,
            ),
          10_000,
        )
        probed = await cdp.evaluate(`
        const input = document.querySelector('[data-cy=prompt-input]')
        if (!input || !input.disabled) return false
        const set = (v) => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, v)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        set('MID-TURN PROBE — must never send')
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
        set('')
        return true`)
      } catch {
        // The turn outran the probe — the guard is still unit-covered (canSend).
      }

      const opened = await waitFor(
        'the conversation the composer started',
        async () => {
          const error = await cdp.evaluate(
            `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
          )
          if (error) throw new Error(error)
          const now = await snapshot()
          // Its own turn has to be IN it: creating a session and dropping the message that created it
          // would look almost identical from the rail.
          // 'title' rather than 'cwd': the cwd is on the drawer's Info tab, and this waits for the
          // conversation to be on screen, not for a tab to be selected.
          return now.title && now.userTexts.some((text) => text.includes(TYPED_FIRST_MESSAGE))
            ? now
            : null
        },
        120_000,
      )
      await cdp.screenshot('typed-into-existence')
      // The stream count is Events-tab-scoped, and `opened` was taken while the drawer was wherever an
      // earlier step left it, so this is re-read deliberately rather than trusted from above.
      await ensureHistoryAvailable(cdp)
      const streamed = await snapshot()
      if (streamed.events === 0) throw new Error('the new session has no stream at all')
      // ONE user message, newline inside it — not a send per line, not a duplicate from the
      // second ⌘-Enter, and nothing from the mid-turn probe.
      const arrivals = opened.userTexts.filter((text) => text.includes(TYPED_FIRST_MESSAGE))
      if (arrivals.length !== 1 || opened.userTexts.length !== 1) {
        throw new Error(
          `expected exactly ONE user message with the newline, got ${JSON.stringify(opened.userTexts)}`,
        )
      }
      if (opened.userTexts.some((text) => text.includes('MID-TURN PROBE'))) {
        throw new Error('the mid-turn ⌘-Enter probe SENT — the busy guard is gone')
      }

      // Two claims the front door can still make. The conversation this composer typed into existence
      // must run on what the app's launch order names (BroBot's row, else the app frame's fallback,
      // read above before the send) and in the app's own workspace. Both hold by construction rather
      // than by gesture, which is why they are worth reading off a real window: a default nobody can
      // see is a default nobody notices changing.
      await ensureTab(cdp, 'info')
      const placed = await cdp.evaluate(`
        return {
          chip: document.querySelector('[data-cy=provider-chip]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
          cwd: document.querySelector('[data-cy=session-cwd]')?.textContent?.trim() ?? null,
        }`)
      if (!placed.chip.startsWith(expectedProvider)) {
        throw new Error(`the front door started "${placed.chip}", not ${expectedFrom}`)
      }
      // …and the RAIL agrees with the chip. It is the only reader of `small[data-standing]`'s text in
      // this file, written against a positional-selector defect (the rail's opening line being read
      // back as the provider), and it needs only a known provider, which BroBot's row (or
      // `DEFAULT_PROVIDER` behind it) supplies.
      const railSays = await cdp.evaluate(`
        const row = document.querySelector('[data-cy^=open-session-][data-active=true]')
        if (!row) return { error: 'no conversation is selected in the rail' }
        // The STATUS line, by its data-standing hook and not by being the first small (211 §3).
        return { rail: row.querySelector('small[data-standing]')?.textContent.trim() ?? '' }`)
      if (railSays.error) throw new Error(railSays.error)
      if (!railSays.rail.startsWith(expectedProvider)) {
        throw new Error(
          `the rail disagrees about the provider: "${railSays.rail}" vs chip "${placed.chip}"`,
        )
      }
      // BroBot's session always runs in BroBot's home: the front door names no folder, and a launch
      // that names none runs in its profile's home (see {@link WORKSPACE}). Asserted rather than
      // assumed.
      if (WORKSPACE !== null && placed.cwd !== WORKSPACE) {
        throw new Error(
          `a front-door conversation ran in ${placed.cwd}, not BroBot's home ${WORKSPACE} — ` +
            `HO-023 §3 has moved`,
        )
      }
      await ensureHistoryAvailable(cdp)

      // No provider assertions here: the select is drawn and this step does not press it, so it cannot
      // say whether the composer would ignore one. What the front door starts UNTOUCHED is BroBot's
      // row, else `DEFAULT_PROVIDER` (asserted above), a property of the roster and a constant rather
      // than of a gesture; `apps/desktop/test/dom/a-front-door-that-asks-nothing.dom.test.ts` pins it
      // where it can be measured.
      await endTheConversation(cdp)
      await waitFor(
        'the claude regression session to end',
        async () => (await snapshot()).status === 'ended',
        30_000,
      )
      return claims(
        asserted(
          `1 · the front door asks for none of the ten controls HO-025 §5 left deleted, and its ` +
            `credential line still says what this profile does with a sign-in ` +
            `("${surface.profileCredential.slice(0, 60)}…")`,
        ),
        asserted(
          `2 · the composer's keyboard contract (015): whitespace refused on BOTH paths, a REAL ` +
            `Enter put the newline in and kept focus, ⌘-Enter sent it, and ONE message arrived` +
            `${probed ? ' · a mid-turn ⌘-Enter stayed dead' : ''}`,
        ),
        asserted(
          `3 · what it started is what the launch order names — ${expectedFrom}: chip ` +
            `"${placed.chip}", rail ` +
            `"${railSays.rail}", which is 211 §3's agreement — running in ` +
            `${WORKSPACE === null ? 'an attached app’s own folder (not ours to name)' : 'BroBot’s own home'} ` +
            `— 420 §3's trap, on this run, in agreement with HO-023 §3`,
        ),
        asserted(
          `4 · …and it OFFERS everything HO-025 §4 names, on the real surface: ` +
            `${OFFERS_EVERYTHING.join(', ')} are all drawn on the front door`,
        ),
        unasserted(
          '5 · "pick Claude and Claude is what starts" (013), the chip following the live ' +
            'selection, and the effort arriving as REQUESTED (024) — 435 put all three controls ' +
            'back (HO-025 §5) and left the GESTURES to whoever owns the instruments (435 §6), so ' +
            'these three are live-able again and this step does not yet make them. ⛔ The profile ' +
            'picker on "default" saying what a profile owns (167 §3) and send dying over ' +
            '"../../escape" (169 §1) stay withdrawn: HO-023 §2 is unchanged and the folder field ' +
            'is not coming back',
        ),
      )
    },
  )

  await step(
    '14 with nothing open, Waiting on you says nothing needs you, and the rail has no badge (606)',
    async () => {
      // The queue has its own destination, and nothing is open at this point in the run, so it must be
      // genuinely empty and say so in words, with no badge on the rail row that opens it.
      await clickWhenReady(cdp, 'rail-waiting')
      const waiting = await waitFor(
        'Waiting on you',
        async () =>
          await cdp.evaluate(`
          const el = (sel) => document.querySelector(sel)
          if (!el('[data-cy=waiting-on-you]')) return null
          // Until its first read answers, the page draws grey cards and says nothing: wait for it.
          if (!el('[data-cy=waiting-intro]')) return null
          return {
            wired: el('[data-cy=waiting-on-you]').dataset.wired,
            needsYou: el('[data-cy=waiting-intro]')?.textContent.trim() ?? '',
            railBadge: document.querySelector('[data-cy=waiting-badge]')?.textContent.trim() ?? null,
            liveRows: document.querySelectorAll('[data-cy^=attention-request-]').length,
          }`),
        10_000,
      )

      if (waiting.wired !== 'true') {
        throw new Error(`Waiting on you marks itself ${waiting.wired}, and every row on it is real`)
      }
      // The LIVE queue is empty at this point in the run — nothing is open — and the page says so
      // in words. Stopped work or a provider's limit may be drawn too; neither is owed by the person.
      if (waiting.liveRows !== 0)
        throw new Error(`${waiting.liveRows} live row(s) with nothing open`)
      if (waiting.needsYou !== 'Nothing needs you.') {
        throw new Error(`the page reads "${waiting.needsYou}" with nothing open`)
      }
      if (waiting.railBadge !== null) {
        throw new Error(`the Waiting badge reads "${waiting.railBadge}" over an empty queue`)
      }
      await cdp.screenshot('waiting-on-you-quiet')

      // Back to a real conversation.
      await clickWhenReady(cdp, 'new-conversation')
      await waitFor(
        'the real surface again',
        async () =>
          await cdp.evaluate(
            `return Boolean(document.querySelector('[data-cy=new-conversation-surface]'))`,
          ),
        10_000,
      )

      return `Waiting on you: "${waiting.needsYou}", no live row, no badge`
    },
  )

  await step('16 the agent’s checklist, live from Codex — and it updates in place', async () => {
    // Whether a checklist ACCUMULATES or updates is invisible in a final snapshot: both end with the
    // same last list. It has to be watched while the turn runs.
    // Codex is asserted here because Codex is free (Claude's quota is budgeted) and its plan is
    // wholesale on the wire, so a real multi-step task reliably produces one. The prompt asks for
    // steps rather than for a plan: telling the model to "make a plan" would test the phrasing, not
    // the pipe.
    // Placed on Codex as an identity that does its own work. Through the front door BroBot opens on
    // its seeded `claude`, so this would be a Claude turn; and BroBot hands file writes to a spawned
    // `workspace-pm`, so the plan on screen would be a delegation's. A fresh identity asked only for
    // this does the work itself, so the checklist is the one Codex keeps for its own work.
    const worker = `smoke-plan-${Date.now().toString(36).slice(-5)}`
    const before = await placeSession(cdp, {
      forced: 'profileId — a Codex identity that does the task itself (+ provider: codex)',
      provider: 'codex',
      profileId: worker,
      prompt:
        'Do these three things in order, using tools: (1) create a file plan.txt containing ' +
        'exactly three lines of text, (2) count the lines in plan.txt, (3) tell me the count. ' +
        'Track your progress as you go.',
    })
    // the event log, which the tabbed drawer mounts on one tab only.
    await ensureHistoryAvailable(cdp)

    // Everything the checklist did between the send and the terminal turn.
    const revisions = []
    let maxBlocks = 0
    let approvals = 0
    // On the turn COUNTER, for the reason {@link waitForTurnEnd} records: `status === 'idle'` right
    // after a send is still the PREVIOUS turn's.
    const after = await waitForTurnEnd('the checklist turn to finish', before, async (now) => {
      maxBlocks = Math.max(maxBlocks, now.plan?.length ?? 0)
      const block = now.plan?.[0]
      if (block) {
        const shape = JSON.stringify(block.steps)
        if (shape !== revisions.at(-1)) revisions.push(shape)
      }
      // Under `ask` Codex writes inside its own folder with no card, so the cards this loop answers may
      // not come; nothing below requires one.
      // A task that actually TOUCHES the disk is the only kind that reliably makes Codex plan, and
      // touching the disk raises approval cards. Unanswered, the provider sits frozen and this step
      // times out having proved nothing. The plan advances BECAUSE the work does.
      if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) approvals += 1
    })
    await cdp.screenshot('plan-checklist')
    // The premise, read off the screen rather than assumed from the door that opened it. A
    // conversation that is not Codex's is the instrument's red here, never "no plan".
    const ran = await conversationOnScreen(cdp)
    if (!ran?.rail.startsWith('codex')) {
      throw new Error(`the placed conversation is not on Codex: ${JSON.stringify(ran)}`)
    }

    // Whether Codex plans is the MODEL's call, not ours: never assert against the model's mood. If it
    // did not plan, say so plainly rather than failing; the unit and adapter tests own the mapping,
    // and this step owns the live wiring.
    if (revisions.length === 0) {
      // A model declining to plan is not a provider turn failing. Reject a failure notice instead of
      // reporting a successful no-plan outcome. Launch preflight catches already-stale authentication;
      // this guard also catches failures that arise during a conversation. Match the app's normalized
      // failure notice as well as provider errors, since a reusable guard must not depend on provider
      // English surviving normalization.
      const failed = await cdp.evaluate(`
        const text = document.body.innerText
        return ['turn failed', 'access token', 'could not be refreshed', 'not authenticated',
                'launched with is no longer valid']
          .filter((needle) => text.includes(needle))`)
      if (failed.length > 0) {
        throw new Error(
          `the turn did not run at all — the screen says: ${failed.join(', ')}. This is the ` +
            'provider, not the product; re-authenticate and run the batch again',
        )
      }
      return notAsserted(
        `Codex ran the task as ${worker} in ${ran.sessionId} (${approvals} approval(s)) without ` +
          'ever sending a plan; nothing was checked',
      )
    }

    // THE assertion: one block, however many revisions arrived. A checklist that accumulated would
    // have left a second entry on the page.
    if (maxBlocks !== 1) {
      throw new Error(`the checklist accumulated: ${maxBlocks} blocks were on screen at once`)
    }
    const steps = after.plan[0].steps
    if (steps.length < 2) throw new Error(`a multi-step task produced ${steps.length} step(s)`)
    // The list is REPLACED, not appended: every revision has to have the same length as the last.
    const lengths = [...new Set(revisions.map((r) => JSON.parse(r).length))]
    if (lengths.length > 1 && Math.max(...lengths) !== steps.length) {
      throw new Error(`the step count wandered: ${lengths.join(' → ')}, ending at ${steps.length}`)
    }
    // …and it really moved through the states, rather than appearing finished in one shot.
    const statuses = new Set(revisions.flatMap((r) => JSON.parse(r).map((s) => s.status)))
    if (!statuses.has('done')) {
      throw new Error(`no step ever reached done: saw ${[...statuses].join(', ')}`)
    }
    for (const status of statuses) {
      if (!['pending', 'active', 'done'].includes(status)) {
        throw new Error(`a step rendered an unknown status: ${status}`)
      }
    }
    return `${revisions.length} revisions of ONE ${steps.length}-step checklist, states [${[...statuses].join(', ')}], ${approvals} approval(s) answered · Codex, as ${worker}`
  })

  await step(
    '16b the app asks the account where it stands, and records the answer (201)',
    async () => {
      // A live rate-limit assertion that injects nothing. The app asks `account/rateLimits/read` once per
      // Codex handle, so a real payload arrives on every session, wall or no wall.
      // Reads an already open session rather than opening one: it is on screen, its transcript is in debug
      // mode, and a session of its own would pay for a turn to assert something that happens before the turn.
      // That it is a Codex conversation is READ off the rail rather than assumed.
      // Beyond `probe:ratelimit-baseline` (the wire evidence), this checks the answer survives IPC, the
      // fold and the renderer.
      const onScreen = await conversationOnScreen(cdp)
      if (!onScreen?.rail.startsWith('codex')) {
        throw new Error(
          `the conversation on screen is not a Codex handle: ${JSON.stringify(onScreen)} — this ` +
            'step reads the one step 16 leaves, so its premise failed there, not in 201',
        )
      }
      const summaries = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-cy=chatter-entry]')]
        .map((el) => ({
          summary: el.querySelector('summary')?.textContent.trim() ?? '',
          body: el.querySelector('pre')?.textContent ?? '',
        }))
    `)
      const baseline = summaries.filter((e) => e.summary.includes('account/rateLimits/read'))
      // Non-vacuous first: chatter has to be rendering at all, or the filter above scans nothing.
      if (summaries.length === 0) {
        throw new Error(
          'no provider chatter in this transcript — the filter below would scan nothing',
        )
      }
      if (baseline.length !== 1) {
        throw new Error(
          `expected exactly one rate-limit baseline, saw ${baseline.length} ` +
            `(chatter kinds: ${[...new Set(summaries.map((e) => e.summary))].join(', ')})`,
        )
      }
      // And it ANSWERED. The failure branch records itself under the same label with an `error`
      // instead of a `result`, so a run where the provider refused the method would reach the check
      // above and pass it.
      const body = baseline[0].body
      if (!body.includes('"result"')) {
        throw new Error(
          `the baseline recorded a failure rather than an answer: ${body.slice(0, 300)}`,
        )
      }
      if (!body.includes('rateLimits')) {
        throw new Error(`the answer carries no rate-limit snapshot: ${body.slice(0, 300)}`)
      }
      const buckets = (body.match(/"limitId": "[^"]+"/g) ?? []).length
      await cdp.screenshot('ratelimit-baseline')
      return `one baseline recorded as chatter, answered, naming ${buckets} limitId field(s)`
    },
  )

  await step(
    '17 the agents Codex dispatched — one card each, named, ended, and replayed',
    async () => {
      // Sub-agent cards at the DEFAULT effort. The "a card is unnamed" needle below rejects both
      // fallback words (the generic one and `nested agent`), so a card carrying either as its name
      // fails.
      // This step asks for sub-agents, so what it measures is the provider rather than the prompt.
      // Codex because it is free, and here it is also the only provider that can prove the claim. No
      // effort is requested: the ordinary default is what spawns them readily.
      // Placed as a WORKER, on its second launch: see {@link aWorkerIdentity}. Every launch keeps
      // Codex's own sub-agents.
      const cwd = join(SCRATCH, 'agents')
      mkdirSync(cwd, { recursive: true })
      const worker = await aWorkerIdentity(cdp)
      const before = await placeSession(cdp, {
        forced:
          'cwd — the replay picks its resumable row by this step’s own folder, which no other conversation uses (+ profileId — a worker, whose Codex launch keeps its own sub-agents: 722)',
        provider: 'codex',
        profileId: worker,
        cwd,
        prompt:
          'Spawn two sub-agents to work in parallel. Name the first `alpha` and ask it to report ' +
          'the operating system name. Name the second `beta` and ask it to report how many files ' +
          'are in the current working directory. Wait for both to finish, then give me their two ' +
          'answers as two bullet points. Do not write any files.',
      })
      await ensureHistoryAvailable(cdp)

      // Everything the cards did between the send and the terminal turn. A final snapshot cannot
      // tell a card that was never running from one that ran and ended, and "it spins forever" is
      // only visible while the turn is still going.
      const seen = new Map() // agentId → the statuses it has held, in order
      let maxOnScreen = 0
      let approvals = 0
      const collab = new Set()
      // On the turn COUNTER: `status === 'idle'` is the pre-send idle for the first poll or two, so a
      // status loop could exit before Codex had started and report "no sub-agent card" with `0 turn(s)`
      // in the same sentence. See {@link waitForTurnEnd}.
      const after = await waitForTurnEnd('the sub-agent turn to finish', before, async (now) => {
        maxOnScreen = Math.max(maxOnScreen, now.subAgents ?? 0)
        for (const card of now.subAgentCards ?? []) {
          const held = seen.get(card.agentId) ?? []
          if (held.at(-1) !== card.status) held.push(card.status)
          seen.set(card.agentId, held)
        }
        for (const row of now.collabRows ?? []) collab.add(row)
        // A sub-agent that wants to run a command sits frozen behind an unanswered card, and the step
        // would time out having proved nothing.
        if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) approvals += 1
      })
      await cdp.screenshot('codex-subagents')

      // How MANY it spawns is the model's call. Zero is still a failure, because the prompt asks for
      // two.
      if (seen.size === 0) {
        throw new Error(
          `Codex rendered no sub-agent card for a prompt that asked for two — 029's claim would stand (${approvals} approval(s), ${after.turns} turn(s))`,
        )
      }
      // ONE card per agent. The birth is emitted on both `item/started` and `item/completed`, so this
      // asserts the duplication is absent, as a DOM count against distinct agent ids, which is the
      // only way to tell two cards from one.
      if ((after.subAgents ?? 0) !== seen.size || maxOnScreen !== seen.size) {
        throw new Error(
          `${seen.size} agent(s) rendered ${maxOnScreen} card(s) at peak and ${after.subAgents} at the end — one per agent is the claim`,
        )
      }
      // Codex exposes top-level agent cards without a dispatch row, so this step checks their
      // standalone geometry. They must share the transcript's reading measure and leave bottom
      // spacing for the next entry.
      const boxes = after.subAgentBoxes ?? []
      const measure = after.measure
      for (const box of boxes) {
        if (box.placement !== 'transcript') {
          throw new Error(`a top-level sub-agent card is placed '${box.placement}'`)
        }
        if (measure && box.width > measure) {
          throw new Error(
            `a sub-agent card is ${box.width}px against a ${measure}px transcript entry — wider than the rest`,
          )
        }
        // The trailing space every other transcript entry carries; without it the card's bottom edge
        // sits against whatever comes next.
        if (box.marginBottom <= 0) {
          throw new Error(
            `a top-level sub-agent card has no trailing space (margin-bottom ${box.marginBottom}px)`,
          )
        }
      }
      // Named from `agentPath`, not left on the generic fallback the card shows when it has no kind.
      // There is no `parentUnknown` exemption: every Codex birth reaches this app, so every card is
      // announced and every one has a name. Exempting such cards would exempt the regression, an
      // adapter that went back to dropping the birth, while `announced.length > 0` stayed satisfied by
      // its peer.
      // Both halves are app facts, not the model's, so both are assertions rather than claims: how many
      // children the model spawns is its call, but whether a card the app drew carries the name the
      // provider sent is not.
      const cards = after.subAgentCards ?? []
      const unnamed = cards.filter(
        (c) => !c.kind || c.kind === 'agent' || c.kind === 'nested agent',
      )
      if (unnamed.length > 0) {
        throw new Error(
          `${unnamed.length} of ${cards.length} card(s) carry no name: ${JSON.stringify(cards.map((c) => c.kind))}`,
        )
      }
      const nested = cards.filter((c) => c.parentUnknown)
      if (nested.length > 0) {
        throw new Error(
          `${nested.length} card(s) say their parent was never reported — since 226 a Codex birth always names one, so this is the adapter dropping it again`,
        )
      }
      const named = cards.map((c) => c.kind)
      // Every card RAN and then STOPPED. Both halves matter and both come from the transitions
      // collected above: a card that was never `running` means the birth arrived already dead, and
      // one still `running` at the end is the spinning card this task exists to prevent. (The
      // progress PHASE itself is invisible in the DOM — it changes no attribute — so it is asserted
      // where it can be, on the events, in codex-live.smoke.ts §3.1b.)
      for (const [agentId, held] of seen) {
        if (held[0] !== 'running') {
          throw new Error(`card ${agentId} never rendered as running: ${JSON.stringify(held)}`)
        }
        if (held.at(-1) === 'running') {
          throw new Error(`card ${agentId} is still spinning after the turn ended`)
        }
      }
      // A child sends its own `turn/completed` carrying the generated `TurnStatus`. `data-status` is
      // `'running'` or the card's own `outcome`, whose type is exactly these three plus the absence, so
      // this loop guards against the RENDERER growing a word, not against the adapter fabricating one.
      // It cannot see the fabrication that matters: an adapter that reported every idle child as
      // `completed` would pass, because `completed` is a legal word. That guard lives in
      // `codex-sub-agents.test.ts` ("ends WITHOUT an outcome: an idle thread says it stopped, never
      // that it succeeded") and in the `codex-runtime.test.ts` block that drives a real
      // `turn/completed` through a handle.
      const outcomes = new Set(cards.map((c) => c.status))
      for (const status of outcomes) {
        if (!['unreported', 'interrupted', 'completed', 'failed'].includes(status)) {
          throw new Error(
            `a Codex card claims a status outside the renderer's own union: ${status}`,
          )
        }
      }
      // A CLAIM, not an assertion. Whether a child gets far enough to report anything is the
      // provider's business on the day, and a red for a child that died young would be a red for a
      // mood. What the run DID see is stated either way.
      // Over every card, with no `ended` filter: the loop above already threw on a card left
      // `running`, so a filter for it would only make the denominator look like it excluded something.
      const told = cards.filter((c) => c.status !== 'unreported')
      const outcomeClaim =
        told.length > 0
          ? asserted(`${told.length}/${cards.length} child card(s) name how they ended`)
          : unasserted(
              `no child reported a terminal outcome this run: ${JSON.stringify([...outcomes])}`,
            )
      const metered = cards.filter((c) => c.usage)
      const usageClaim =
        metered.length > 0
          ? asserted(`usage on the card: ${JSON.stringify(metered.map((c) => c.usage))}`)
          : unasserted(
              `no child reported usage this run (${cards.filter((c) => c.usageUnreported).length} say so in words)`,
            )
      // The collab row says what it DID, not just `collab wait`: a row carrying a prompt must show the
      // operation too. Whether the model reaches for a collab tool at all is its call, so an absent
      // row is REPORTED rather than asserted: a filter over an empty list passes without checking
      // anything.
      const collabRows = [...collab]
      const opaque = collabRows.filter((row) =>
        /^collab\s+(wait|spawnAgent|sendInput|resumeAgent|closeAgent)\s*$/i.test(row),
      )
      if (opaque.length > 0) throw new Error(`a collab row is still opaque: ${opaque[0]}`)
      // A typed sub-claim, so "(NOT ASSERTED)" is not carried in a string: otherwise a run where the
      // model reached for no collab tool returns a PASS carrying those words, and the headline counts
      // a whole step.
      const collabClaim =
        collabRows.length === 0
          ? unasserted('the collab row says what it DID: no collab row this run to read')
          : asserted(`collab rows ${JSON.stringify(collabRows.slice(0, 2))}`)
      const geometry = boxes.length
        ? `cards ${boxes.map((b) => `${b.width}px wide, ${b.marginBottom}px below`).join(', ')} vs a ${measure}px entry`
        : 'no card geometry to measure'

      // Replay: reload, reopen the conversation from the ledger, and the cards must come back in the
      // state they ended in, not running and not doubled by the rebuild.
      // This returns once the close has LANDED, and says which conversation it closed.
      const replayId = await endTheConversationAndWait(cdp)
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
      // ⚑ **The cwd is still the discriminator, and since `420` it is the PLACEMENT that puts it
      // there** rather than a folder field: the front door would have run this in the shared
      // workspace, where "the row whose text contains my folder" matches every other step's.
      // Matched on THIS step's cwd, which no other conversation in the run uses. Falling back to
      // "whichever row is first" would let the replay assertion pass against a conversation that
      // never had a sub-agent in it — an assertion about the wrong thing is worse than none.
      // ⚠️ **And `offersResume`, which matters MORE here than anywhere else in this file** (118).
      // This step's whole subject is a conversation that dispatched sub-agents, and on Codex a
      // sub-agent is a thread of its own in the same home and the same cwd — so a later scan
      // adopts it and it lands in this list matching this same cwd. It is a child, it is no longer
      // offered Resume, and picking it would press a button that is not there.
      // ⚑ 704: and by the id of the conversation this step closed, WAITED for rather than read once
      // — see {@link resumeFromTheReopenList}.
      await resumeFromTheReopenList(
        cdp,
        replayId,
        cwd,
        `the sub-agent conversation (cwd ${cwd}) to be offered for reopening`,
      )
      const replayed = await waitFor(
        'the replayed sub-agent cards',
        async () => {
          const now = await snapshot()
          return (now.subAgents ?? 0) > 0 ? now : null
        },
        60_000,
      )
      if (replayed.subAgents !== seen.size) {
        throw new Error(
          `replay rebuilt ${replayed.subAgents} card(s) from ${seen.size} agent(s) — the ledger doubled them`,
        )
      }
      if ((replayed.subAgentCards ?? []).some((c) => c.status === 'running')) {
        throw new Error('a replayed card is spinning: the ledger never recorded its ending')
      }

      return claims(
        asserted(
          `${seen.size} sub-agent card(s) [${named.join(', ')}] at the DEFAULT effort, ${approvals} approval(s) · ${geometry} · statuses ${JSON.stringify([...seen.values()])} · replay rebuilt ${replayed.subAgents}, none running`,
        ),
        collabClaim,
        outcomeClaim,
        usageClaim,
      )
    },
  )
}
