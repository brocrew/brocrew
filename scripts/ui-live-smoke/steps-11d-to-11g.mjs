/**
 * UI live smoke steps 11d to 11g: files handed to an agent: attached, sent first, dragged and sent
 * without words.
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { claims, asserted, unasserted } from '../lib/smoke-verdicts.mjs'
import { SCRATCH, CHEAP_CLAUDE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor, sleep } from './waits.mjs'
import { CLICK, SET_VALUE } from './page-scripts.mjs'
import { openLauncher } from './window-gestures.mjs'

export async function stepsFrom11dTo11g({ placeSession, cdp, watchTurn, snapshot }) {
  await step('11d a file handed to the agent, which READS it (216 §2/§3)', async () => {
    /**
     * Exercise a handed path through the real IPC, host and provider, and require the agent to return a
     * random token found only inside the file. Put the file outside the session's cwd so neither the
     * disclosed path nor a directory listing supplies the answer. The native file picker cannot be
     * clicked by this harness: check its on-screen control here, drive send through its bridge, and
     * leave picker refusal, cancellation and undo to the DOM tests. This run creates the file; no
     * personal file is attached.
     */
    const token = `HANDED-${randomBytes(6).toString('hex').toUpperCase()}`
    const dir = join(SCRATCH, 'handed')
    const cwd = join(SCRATCH, 'handed-cwd')
    mkdirSync(dir, { recursive: true })
    mkdirSync(cwd, { recursive: true })
    const file = join(dir, 'the-note.txt')
    writeFileSync(file, `${token}\n`)

    const opening = await placeSession(cdp, {
      forced:
        'cwd — the file must be a SIBLING of the session folder, or §3’s "outside" is vacuous (+ provider: claude, model, approvalMode: auto)',
      provider: 'claude',
      cwd,
      prompt: 'Say READY and nothing else.',
      model: CHEAP_CLAUDE,
      approvalMode: 'auto',
    })
    await watchTurn(opening, 'allow')
    // The conversation the rail is on, read from `data-active`.
    const sessionId = await waitFor(
      'the new conversation to be the active one',
      async () =>
        await cdp.evaluate(
          `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
        ),
      30_000,
    )

    // The control is on screen.
    const control = await cdp.evaluate(`
      const button = document.querySelector('[data-cy=attach-path]')
      if (!button) return null
      const box = button.getBoundingClientRect()
      return { painted: box.width > 0 && box.height > 0, title: button.getAttribute('title') }`)
    if (!control?.painted) throw new Error('the attach control is not on screen in the composer')

    // The send the composer makes, through the same bridge — see the note above on the picker.
    const before = await snapshot()
    const outcome = await cdp.evaluate(`
      return await window.api.runtime.send({
        sessionId: ${JSON.stringify(sessionId)},
        text: 'Read the file I attached and reply with the single word it contains, nothing else.',
        attachments: [{ path: ${JSON.stringify(file)}, kind: 'file', outsideCwd: true }],
      }).then(() => 'sent').catch((error) => String(error))`)
    if (outcome !== 'sent') throw new Error(`the send was refused: ${outcome}`)
    await watchTurn(before, 'allow')

    // The agent's own words carry the token, which it could only get by reading the file: a path alone
    // does not put contents in front of a model (an ordinary path is literal prompt text that may
    // later be read with tools).
    const said = await waitFor(
      'the agent to read what was handed to it',
      async () =>
        await cdp.evaluate(`
          const rows = [...document.querySelectorAll('[data-cy=assistant-message]')]
          const text = rows.map((row) => row.innerText).join('\\n')
          return text.includes(${JSON.stringify(token)}) ? text.trim().slice(-120) : null`),
      180_000,
    )

    // The transcript did not put the path inside the person's own message: `user-message` is what a
    // copy and a search get; the attachment sits beside it.
    const shown = await cdp.evaluate(`
      const mine = [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText)
      const attached = [...document.querySelectorAll('[data-cy=user-attachments]')].map((el) => el.innerText)
      return { mine, attached }`)
    if (shown.mine.some((text) => text.includes(file))) {
      throw new Error('the handed path is inside the user’s own message — 214 from the other end')
    }
    // Paired positive: negative-only, this claim would be satisfied by a regression that stored an
    // empty `text` for any turn with an attachment. `user-message` must still hold what the person
    // typed.
    if (!shown.mine.some((text) => text.includes('Read the file I attached'))) {
      throw new Error(
        'the person’s own message is not in the transcript — the negative above is vacuous',
      )
    }
    if (!shown.attached.some((text) => text.includes('BroBot attached'))) {
      throw new Error('the attachment is not shown as BroBot’s in the transcript')
    }
    // …and it says the path is outside this conversation's folder, which is true here by
    // construction: the file is a sibling of the cwd, not inside it.
    if (!shown.attached.some((text) => text.includes('outside'))) {
      throw new Error('a path outside the session’s cwd was not disclosed as outside (216 §3)')
    }

    return claims(
      asserted(
        `1 · the attach control is painted in the composer ("${control.title}") — the gesture 213 ` +
          `went looking for and did not find`,
      ),
      asserted(
        `2 · a file this run created OUTSIDE the session's cwd was handed over by PATH and the ` +
          `agent replied with the random token inside it (${token}: "${said}") — the loop works ` +
          `because the AGENT read it, not BroBot, and the token is derivable from nothing else`,
      ),
      asserted(
        `3 · the transcript shows it as "BroBot attached" and the person's own message does not ` +
          `contain the path — 214's defect prevented from the other end`,
      ),
      asserted(
        `4 · the path was disclosed as outside this conversation's folder, in the transcript — §3's ` +
          `rule that outside is allowed but never silent, against a real provider (what went on ` +
          `the WIRE is asserted by handed-path-send.test.ts, which can read the sent string)`,
      ),
    )
  })

  await step('11e a conversation that BEGINS with a file, read on turn one (217)', async () => {
    /**
     * Check that the launcher shows its attachment control and that the first message can carry a file
     * the provider reads. The OS picker is deliberately not opened because CDP cannot dismiss it;
     * supply its answer through createSession and send. Renderer chip-to-start wiring is covered by the
     * launcher DOM tests, while the drop path supplies a synthesizable end-to-end gesture. Keep the
     * file outside the session's cwd and its random token inside the file alone.
     */
    const token = `BEGAN-${randomBytes(6).toString('hex').toUpperCase()}`
    const dir = join(SCRATCH, 'began')
    const cwd = join(SCRATCH, 'began-cwd')
    mkdirSync(dir, { recursive: true })
    mkdirSync(cwd, { recursive: true })
    const file = join(dir, 'the-brief.txt')
    writeFileSync(file, `${token}\n`)

    // The control is on the launcher, read off the real surface, not a fixture.
    await openLauncher(cdp)
    const control = await cdp.evaluate(`
      const button = document.querySelector('[data-cy=attach-path]')
      if (!button) return null
      const box = button.getBoundingClientRect()
      const field = document.querySelector('[data-cy=prompt-input]')
      const f = field ? field.getBoundingClientRect() : null
      return {
        painted: box.width > 0 && box.height > 0,
        title: button.getAttribute('title'),
        // 216's review found the chips breaking the composer grid; the launcher shares that CSS.
        fieldWidth: f ? Math.round(f.width) : null,
        buttonWidth: Math.round(box.width),
      }`)
    if (!control?.painted) {
      throw new Error('the launcher has no attach control — 217 is the gap this step exists for')
    }
    if (control.fieldWidth !== null && control.fieldWidth <= control.buttonWidth * 4) {
      throw new Error(`the launcher's field is not the wide column: ${JSON.stringify(control)}`)
    }

    // The launcher's own two commands, in its own order, with the picker's answer supplied by hand.
    const opened = await cdp.evaluate(`
      return await window.api.runtime.createSession({
        provider: 'claude',
        connectionId: 'claude:sign-in',
        cwd: ${JSON.stringify(cwd)},
        approvalMode: 'auto',
        model: ${JSON.stringify(CHEAP_CLAUDE)},
      }).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
    if (typeof opened !== 'string' || opened.startsWith('ERROR')) {
      throw new Error(`the conversation did not open: ${String(opened)}`)
    }
    const sent = await cdp.evaluate(`
      return await window.api.runtime.send({
        sessionId: ${JSON.stringify(opened)},
        text: 'Read the file I attached and reply with the single word it contains, nothing else.',
        attachments: [{ path: ${JSON.stringify(file)}, kind: 'file', outsideCwd: true }],
      }).then(() => 'sent').catch((error) => String(error))`)
    if (sent !== 'sent') throw new Error(`the first message was refused: ${sent}`)

    // The rail row appears only once the store knows about this session, and the store did not create
    // it: `window.api.runtime.createSession` is the bridge, and `store.create` normally adopts the
    // answer. An event for a session the store has no record of asks the host once, so this waits for
    // the first event rather than for the create.
    await waitFor(
      'the rail to list the conversation the host just opened',
      async () =>
        await cdp.evaluate(
          `return Boolean(document.querySelector('[data-cy=open-session-${opened}]')) || null`,
        ),
      30_000,
    )
    await cdp.evaluate(CLICK(`open-session-${opened}`))

    // The agent's own words carry the token. Polled rather than watched through `snapshot()`: this step
    // opened its conversation by its own route, so there is no pre-turn baseline to diff against, and
    // answering any card that appears is the only other thing `watchTurn` would have done.
    const said = await waitFor(
      'the agent to read what the conversation began with',
      async () =>
        await cdp.evaluate(`
          const open = [...document.querySelectorAll('[data-cy^=permission-allow]')]
          if (open.length > 0) { open[0].click(); return null }
          const rows = [...document.querySelectorAll('[data-cy=assistant-message]')]
          const text = rows.map((row) => row.innerText).join('\\n')
          return text.includes(${JSON.stringify(token)}) ? text.trim().slice(-120) : null`),
      180_000,
    )

    // And the first message does not read as the person's words.
    const shown = await cdp.evaluate(`
      const mine = [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText)
      const attached = [...document.querySelectorAll('[data-cy=user-attachments]')].map((el) => el.innerText)
      return { mine, attached, turns: mine.length }`)
    // Counted by content, not by how many bubbles are on screen: `mine.length === 1` read the
    // transcript while it was still settling and was flaky. This asks what matters: the message went
    // out once.
    const ours = shown.mine.filter((text) => text.includes('Read the file I attached'))
    if (ours.length !== 1) {
      throw new Error(
        `the first message should appear exactly once, saw ${ours.length}: ` +
          JSON.stringify(shown.mine.map((text) => text.slice(0, 70))),
      )
    }
    if (shown.mine.some((text) => text.includes(file))) {
      throw new Error('the handed path is inside the FIRST message — 214 from the other end')
    }
    if (!shown.attached.some((text) => text.includes('BroBot attached'))) {
      throw new Error('the attachment is not shown as BroBot’s on the first turn')
    }

    return claims(
      asserted(
        `1 · the attach control is painted ON THE LAUNCHER ("${control.title}"), beside a field ` +
          `${control.fieldWidth}px wide — the launcher field must share the measured reading width ` +
          `controls were profile/cwd/model/prompt/send and nothing else`,
      ),
      asserted(
        `2 · a conversation's FIRST turn carried a path to a file outside its own folder and the ` +
          `agent replied with the random token inside it (${token}: "${said}") — a conversation ` +
          `that BEGAN with a file, read on turn one`,
      ),
      asserted(
        `3 · that first turn shows the path as "BroBot attached" and the person's own message ` +
          `holds only what they typed — 214's third door, the one a first message goes through`,
      ),
      unasserted(
        `4 · the pick itself, and the last two hops into store.send. dialog.showOpenDialog is ` +
          `modal and OS-owned — dialog.showOpenDialog, behind main/index.ts's app:choose-cwd ` +
          `handler, which no CDP click can answer (step 46 used to state this and is NOT ` +
          `PERFORMED since 417 deleted the field it was about) — so this step supplies the answer ` +
          `by hand. ⚠️ Of the four hops, only the first two — the composer's send emit and the ` +
          `launcher's start emit — are driven in a real browser by dom/attach-on-launcher; the two ` +
          `inside RuntimeScreen.start are covered by a SOURCE census (launch-carriage.test.ts), ` +
          `because nothing in this repository mounts RuntimeScreen. 218's drop is what makes the ` +
          `gesture itself drivable`,
      ),
    )
  })

  await step('11f a file DRAGGED onto the composer, on both surfaces (218 §2/§3)', async () => {
    /**
     * Drop a file on the composer. `dialog.showOpenDialog` is modal and OS-owned, so the steps that
     * supply the picker's answer by hand (`11d`/`11e`) cannot drive it; a drop has no dialog. CDP
     * `Input.dispatchDragEvent` drives Chromium's real drag pipeline, so the whole chain runs live: the
     * gesture, `webUtils.getPathForFile` in the real preload, `classifyHandedPath` in the real main
     * process, the chip, the launch, and an agent that reads what it was handed.
     *
     * A synthesised drop delivers a trusted event with a real file payload but performs no default
     * action, so this step measures the feature and cannot measure the absence of a default action.
     * The file is created by this run, with a token derivable from nothing else.
     */
    const token = `DROPPED-${randomBytes(6).toString('hex').toUpperCase()}`
    const dir = join(SCRATCH, 'dropped')
    const cwd = join(SCRATCH, 'dropped-cwd')
    mkdirSync(dir, { recursive: true })
    mkdirSync(cwd, { recursive: true })
    const file = join(dir, 'the-dropped-note.txt')
    writeFileSync(file, `${token}\n`)
    const folder = join(dir, 'a-folder')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'inside-one.txt'), 'one\n')
    writeFileSync(join(folder, 'inside-two.txt'), 'two\n')

    /** Where the composer's field is, in viewport coordinates — what CDP's drag events take. */
    const overComposer = async () =>
      await cdp.evaluate(`
        const box = document.querySelector('[data-cy=prompt-input]')?.getBoundingClientRect()
        return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null`)

    /**
     * Drag over the composer, look at the screen while it is held, then let go.
     *
     * `dragEnter`/`dragOver` are dispatched and the DOM is read BEFORE `drop`: the drop target is a
     * thing you are meant to see while still holding the file, and a check made afterwards would pass
     * on a composer that only lit up once it was too late to matter.
     */
    async function dragOver(at, data) {
      // The instrument reports what arrived, not only what the app did with it: "no drop target
      // appeared" is the same observation whether the composer refused the payload or the payload never
      // reached the page.
      await cdp.evaluate(`
        window.__sawDrag = []
        if (!window.__dragProbe) {
          window.__dragProbe = true
          for (const type of ['dragenter', 'dragover', 'drop']) {
            window.addEventListener(type, (event) => {
              window.__sawDrag.push(type + '[' + [...(event.dataTransfer?.types ?? [])].join('|') + ']@' +
                (event.target?.dataset?.cy ?? event.target?.tagName ?? '?'))
            }, true)
          }
        }
        return true`)
      await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
      await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
      await sleep(200)
      return await cdp.evaluate(`
        const hint = document.querySelector('[data-cy=composer-drop-target]')
        return {
          hint: hint ? hint.innerText.replace(/\\s+/g, ' ').trim() : null,
          saw: window.__sawDrag.slice(0, 6),
        }`)
    }
    const chips = async () =>
      await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=composer-attachments] li')].map((li) => ({
          kind: li.dataset.kind,
          text: li.innerText.replace(/\\s+/g, ' ').trim(),
        }))`)
    const withFiles = (...paths) => ({
      items: paths.map((each) => ({ mimeType: 'text/uri-list', data: `file://${each}` })),
      files: paths,
      dragOperationsMask: 1,
    })

    // The launcher. `cwd` below is the folder the dropped files live in.
    await openLauncher(cdp)

    const at = await overComposer()
    if (!at) throw new Error('the launcher has no composer to drop on')

    // The paired negative first: a URL dragged from a browser carries no files, so the composer must
    // not offer a target it can only refuse. Same coordinates, same pipeline.
    const onText = await dragOver(at, {
      items: [{ mimeType: 'text/uri-list', data: 'https://example.com/docs' }],
      dragOperationsMask: 1,
    })
    if (onText.saw.length === 0) {
      throw new Error('the drag pipeline delivered nothing at all — this step measures nothing')
    }
    await cdp.send('Input.dispatchDragEvent', {
      type: 'dragCancel',
      ...at,
      data: { items: [], dragOperationsMask: 1 },
    })
    if (onText.hint !== null) {
      throw new Error(`the composer offered a drop target for dragged TEXT: ${onText.hint}`)
    }

    // …and the positive: files over the composer, seen while the drag is held.
    const held = await dragOver(at, withFiles(file, folder))
    if (held.hint === null) {
      throw new Error(
        `no drop target appeared while a file was held over the launcher composer — the page ` +
          `received ${JSON.stringify(held.saw)}`,
      )
    }
    const offered = held.hint
    await cdp.send('Input.dispatchDragEvent', {
      type: 'drop',
      ...at,
      data: withFiles(file, folder),
    })

    const launcherChips = await waitFor(
      'the dropped file and folder to appear as chips on the launcher',
      async () => {
        const now = await chips()
        return now.length === 2 ? now : null
      },
      15_000,
    )
    // The folder is ONE chip. It has two files in it, so a version that walked it would produce three.
    const kinds = launcherChips.map((each) => each.kind).sort()
    if (kinds.join(',') !== 'directory,file') {
      throw new Error(
        `a dropped folder was not one directory chip: ${JSON.stringify(launcherChips)}`,
      )
    }
    if (!launcherChips.some((each) => each.text.includes('the-dropped-note.txt'))) {
      throw new Error(
        `the chip does not name the file that was dropped: ${JSON.stringify(launcherChips)}`,
      )
    }
    // The target is gone the moment you let go.
    const stillOffering = await cdp.evaluate(
      `return Boolean(document.querySelector('[data-cy=composer-drop-target]'))`,
    )
    if (stillOffering) throw new Error('the drop target is still on screen after the drop')

    // Remove the folder before launching: the undo on something that arrived by drop, and it keeps
    // the turn below about one file.
    await cdp.evaluate(CLICK('detach-directory'))
    await waitFor(
      'the folder to come off the launcher',
      async () => ((await chips()).length === 1 ? true : null),
      10_000,
    )

    // The launch, carrying what was dropped. Polled rather than watched through `snapshot()`, as in
    // the earlier launcher step: there is no pre-turn baseline to diff against, and answering any card
    // that appears is the only other thing `watchTurn` would do.
    await cdp.evaluate(
      SET_VALUE(
        'prompt-input',
        'Read the file I attached and reply with the single word it contains, nothing else.',
      ),
    )
    await cdp.evaluate(CLICK('send-prompt'))
    // Name a refusal here rather than 180 seconds later, as `startSession` does (this step presses the
    // launcher's button itself). A launch that fails leaves a session row that goes straight to
    // `ended` with no `user_turn`, and the only symptom is a `waitFor` spending its whole budget and
    // reporting "the agent did not read the file", which reads as the feature being broken.
    await sleep(1500)
    const refused = await cdp.evaluate(`
      const panel = document.querySelector('[data-cy=sign-in-panel]')
      return {
        signIn: panel ? panel.innerText.replace(/\\s+/g, ' ').trim().slice(0, 200) : null,
        command: document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null,
        session: document.querySelector('[data-cy=session-error]')?.textContent?.trim() ?? null,
        onLauncher: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
      }`)
    if (refused.signIn || refused.command || refused.session) {
      throw new Error(
        `the launch carrying the dropped file was refused: ${JSON.stringify(refused)}`,
      )
    }
    const said = await waitFor(
      'the agent to read the file that was DROPPED on the launcher',
      async () =>
        await cdp.evaluate(`
          const open = [...document.querySelectorAll('[data-cy^=permission-allow]')]
          if (open.length > 0) { open[0].click(); return null }
          const rows = [...document.querySelectorAll('[data-cy=assistant-message]')]
          const text = rows.map((row) => row.innerText).join('\\n')
          return text.includes(${JSON.stringify(token)}) ? text.trim().slice(-120) : null`),
      180_000,
    )

    // And it did not read as the person's own words.
    const shown = await cdp.evaluate(`
      const mine = [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText)
      const attached = [...document.querySelectorAll('[data-cy=user-attachments]')].map((el) => el.innerText)
      return { mine, attached }`)
    if (shown.mine.some((text) => text.includes(file))) {
      throw new Error('the DROPPED path is inside the user’s own message — 214 from the other end')
    }
    if (!shown.attached.some((text) => text.includes('BroBot attached'))) {
      throw new Error('the dropped attachment is not shown as BroBot’s in the transcript')
    }

    // The other composer. Both surfaces use one component, so this claims it is mounted on both with
    // the drop wired.
    const inPane = await overComposer()
    if (!inPane) throw new Error('the conversation has no composer to drop on')
    const heldInPane = await dragOver(inPane, withFiles(file))
    if (heldInPane.hint === null) {
      throw new Error(
        `no drop target appeared over the in-conversation composer — the page received ` +
          JSON.stringify(heldInPane.saw),
      )
    }
    const offeredInPane = heldInPane.hint
    await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...inPane, data: withFiles(file) })
    const paneChips = await waitFor(
      'the dropped file to appear as a chip in the conversation',
      async () => {
        const now = await chips()
        return now.length === 1 ? now : null
      },
      15_000,
    )
    /**
     * A second file onto a composer that already holds one. The race is two drops inside one scheduler
     * tick: `props.attachments` does not change when the parent writes it, so the second drop computed
     * its list from before the first one's emit and that file was silently gone.
     *
     * This cannot reproduce the window and does not claim to: each CDP dispatch is its own task, so
     * two drops driven from here are two ticks. `dom/drop-to-attach.dom.test.ts` drives them with
     * nothing awaited between and goes red without the fix. What only a live drag can say is that the
     * fix did not cost the ordinary case: a second real file, through the real preload and the real
     * classifier, adds.
     */
    const second = join(dir, 'the-second-note.txt')
    writeFileSync(second, `${token}-TWO\n`)
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, ...inPane, data: withFiles(second) })
    }
    const bothChips = await waitFor(
      'both dropped files to be staged at once',
      async () => {
        const now = await chips()
        return now.length === 2 ? now : null
      },
      15_000,
    )

    // Taken back off — BOTH, so nothing rides along on a later step's message.
    await cdp.evaluate(CLICK('detach-file'))
    await waitFor(
      'the first chip to come off',
      async () => ((await chips()).length === 1 ? true : null),
      10_000,
    )
    await cdp.evaluate(CLICK('detach-file'))
    await waitFor(
      'the composer to be empty again',
      async () => ((await chips()).length === 0 ? true : null),
      10_000,
    )

    return claims(
      asserted(
        `1 · a file dragged onto the LAUNCHER's composer attached itself — the gesture ran through ` +
          `webUtils.getPathForFile in the real preload and classifyHandedPath in the real main ` +
          `process, which no DOM test can reach (chips: ${JSON.stringify(launcherChips.map((c) => c.text))})`,
      ),
      asserted(
        `2 · the drop target was visible WHILE the drag was held ("${offered}") and gone after it, ` +
          `and dragged TEXT produced no target at all — the paired negative, same coordinates`,
      ),
      asserted(
        `3 · a folder with two files in it dropped as ONE directory chip, not three — §3's "do not ` +
          `enumerate, do not expand, do not count", measured against a folder that has contents`,
      ),
      asserted(
        `4 · the conversation LAUNCHED with what was dropped and the agent replied with the token ` +
          `inside it (${token}: "${said}") — drop → chip → launch → first message → the agent's ` +
          `own read, end to end`,
      ),
      asserted(
        `5 · the same gesture works on the IN-CONVERSATION composer ("${offeredInPane}", chip ` +
          `${JSON.stringify(paneChips.map((c) => c.text))}) — one component, both surfaces`,
      ),
      asserted(
        `6 · a SECOND file dropped onto a composer that already held one was ADDED, not swapped ` +
          `for it (chips: ${JSON.stringify(bothChips.map((c) => c.text))}) — 236 §4's ordinary ` +
          `case, through the real preload and the real classifier; the same-tick race the fix is ` +
          `about is not reachable from CDP and is driven in dom/drop-to-attach.dom.test.ts`,
      ),
      unasserted(
        `7 · the refusal for a drop with NO usable path. getPathForFile returns '' for dragged ` +
          `text, a browser image or a remote volume — and CDP's file payload is always a real path ` +
          `on this machine, so a live step cannot produce one. Covered in a real browser by ` +
          `dom/drop-to-attach.dom.test.ts with the bridge stubbed. ⚠️ Also not driven here: the ` +
          `'+' copy cursor, because a synthesised DataTransfer is read-only and refuses dropEffect`,
      ),
    )
  })

  await step(
    '11g a lit Send with a file and NO words — 220’s adoption blocker (221 §1/§5)',
    async () => {
      /**
       * Attachment-only send: drop a file on the empty launcher, type nothing, press the enabled Send
       * button. The schema once refused this (`invalid runtime command: text: Too small: expected string
       * to have >=1 characters`) although `RuntimeHost.send` composes a message and
       * `messageWithHandedPaths` has a branch for the no-words case. This is a live step, not a
       * `store.send` call with an object literal, which would hide exactly that.
       *
       * It also covers two spellings of one directory being one chip, and the library's search box
       * holding the bound its command holds.
       */
      const token = `WORDLESS-${randomBytes(6).toString('hex').toUpperCase()}`
      const dir = join(SCRATCH, 'wordless')
      const cwd = join(SCRATCH, 'wordless-cwd')
      mkdirSync(dir, { recursive: true })
      mkdirSync(cwd, { recursive: true })
      const file = join(dir, 'the-only-content.txt')
      writeFileSync(file, `${token}\n`)
      // The alias: one folder staged as `/tmp/…` and `/private/tmp/…` must be one chip. The smoke's
      // scratch lives under `$HOME` and has no alias of its own, so this makes the same shape, one
      // directory with two names, the way macOS makes `/tmp`.
      const real = join(dir, 'twice-named')
      mkdirSync(real, { recursive: true })
      writeFileSync(join(real, 'inside.txt'), 'x\n')
      const alias = join(dir, 'by-another-name')
      if (!existsSync(alias)) symlinkSync(real, alias)

      const overComposer = async () =>
        await cdp.evaluate(`
        const box = document.querySelector('[data-cy=prompt-input]')?.getBoundingClientRect()
        return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null`)
      const chips = async () =>
        await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=composer-attachments] li')].map((li) => ({
          kind: li.dataset.kind,
          text: li.innerText.replace(/\\s+/g, ' ').trim(),
        }))`)
      const sendButton = async () =>
        await cdp.evaluate(`
        const b = document.querySelector('[data-cy=send-prompt]')
        return b ? { disabled: b.disabled, title: (b.title || '').replace(/\\s+/g, ' ').slice(0, 160) } : null`)
      const withFiles = (...paths) => ({
        items: paths.map((each) => ({ mimeType: 'text/uri-list', data: `file://${each}` })),
        files: paths,
        dragOperationsMask: 1,
      })
      async function drop(at, ...paths) {
        const data = withFiles(...paths)
        await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
        await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
        await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data })
      }

      // Only the box is filled: provider, folder and model are not this surface's subject; the empty box
      // is, because the rule is about what lights Send with nothing typed.
      await openLauncher(cdp)
      await cdp.evaluate(SET_VALUE('prompt-input', ''))

      const at = await overComposer()
      if (!at) throw new Error('the launcher has no composer to drop on')

      // The paired negative first: an empty box must leave Send dark, so the gate has to ask about
      // content, not only `canType` and `blocked`.
      const before = await sendButton()
      if (!before) throw new Error('the launcher has no send button')
      if (before.disabled !== true) {
        throw new Error(
          `Send is LIT with an empty box and nothing attached — 223's whole subject, unfixed: ` +
            JSON.stringify(before),
        )
      }
      // A dark button says why, and may only be dark when there is a later. Both are one string, and
      // this is the only instrument that reads it off the app.
      if (!/type a message/i.test(before.title)) {
        throw new Error(
          `the dark button does not name what would let it act (106/169): ${JSON.stringify(before)}`,
        )
      }
      // …and ONE character lights it, in the same mount. Without this the line above is satisfiable by a
      // button that is dark always, which is the opposite defect and just as bad.
      await cdp.evaluate(SET_VALUE('prompt-input', 'h'))
      const typed = await sendButton()
      if (typed.disabled !== false) {
        throw new Error(`a typed character did not light Send: ${JSON.stringify(typed)}`)
      }
      // …and taking it away puts the button back, so the gate is not a one-way latch.
      await cdp.evaluate(SET_VALUE('prompt-input', ''))
      const cleared = await sendButton()
      if (cleared.disabled !== true) {
        throw new Error(
          `the gate never closed again after the words went: ${JSON.stringify(cleared)}`,
        )
      }
      const railBefore = await cdp.evaluate(
        `return document.querySelectorAll('[data-cy^=open-session-]').length`,
      )
      await cdp.evaluate(CLICK('send-prompt'))
      await sleep(1200)
      const afterEmptyPress = await cdp.evaluate(`
        return {
          rail: document.querySelectorAll('[data-cy^=open-session-]').length,
          onLauncher: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
          command: document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null,
        }`)
      if (afterEmptyPress.rail !== railBefore || !afterEmptyPress.onLauncher) {
        throw new Error(
          `pressing Send with nothing typed and nothing attached started something: ` +
            `${JSON.stringify(afterEmptyPress)} (rail was ${railBefore})`,
        )
      }
      if (afterEmptyPress.command !== null) {
        throw new Error(
          `an empty press reached the WIRE: ${afterEmptyPress.command} — canSend should have stopped it`,
        )
      }
      // This press cannot happen, because the control is disabled; what it measures is that a dark button
      // is also inert. The layers underneath are tested where they live: `canSend`
      // (`nothing-to-send.dom.test.ts`), the store's early-out and the wire's schema
      // (`host-renderer-agreement.test.ts`).

      await drop(at, file)
      const staged = await waitFor(
        'the dropped file to become a chip on the launcher',
        async () => {
          const now = await chips()
          return now.length === 1 ? now : null
        },
        15_000,
      )

      // The button pressed in this gesture: lit, with an empty box beside it.
      const lit = await sendButton()
      if (lit.disabled !== false) {
        throw new Error(
          `Send is DARK with a file staged and no words — 216 ruled it should be lit, and 221 §1 ` +
            `forbids closing this by taking the control away: ${JSON.stringify(lit)}`,
        )
      }
      const inBox = await cdp.evaluate(
        `return document.querySelector('[data-cy=prompt-input]')?.value ?? null`,
      )
      if (inBox !== '') {
        throw new Error(
          `the box is not empty, so this is not the gesture: ${JSON.stringify(inBox)}`,
        )
      }

      await cdp.evaluate(CLICK('send-prompt'))
      // Name a refusal on this press as itself rather than 180 seconds later: it is the defect, not a
      // slow provider.
      await sleep(1500)
      const refused = await cdp.evaluate(`
      const panel = document.querySelector('[data-cy=sign-in-panel]')
      return {
        signIn: panel ? panel.innerText.replace(/\\s+/g, ' ').trim().slice(0, 200) : null,
        command: document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null,
        session: document.querySelector('[data-cy=session-error]')?.textContent?.trim() ?? null,
        onLauncher: Boolean(document.querySelector('[data-cy=new-conversation-surface]')),
      }`)
      if (refused.signIn || refused.command || refused.session) {
        throw new Error(
          `the wordless send was refused — this is 220's report reproduced: ${JSON.stringify(refused)}`,
        )
      }

      const said = await waitFor(
        'the agent to read a file it was handed with no words at all',
        async () =>
          await cdp.evaluate(`
          const open = [...document.querySelectorAll('[data-cy^=permission-allow]')]
          if (open.length > 0) { open[0].click(); return null }
          const rows = [...document.querySelectorAll('[data-cy=assistant-message]')]
          const text = rows.map((row) => row.innerText).join('\\n')
          return text.includes(${JSON.stringify(token)}) ? text.trim().slice(-160) : null`),
        180_000,
      )
      await cdp.screenshot('wordless-send-221')

      // And the turn is the person's, with no words in it: the ledger keeps `text: ''` and the block
      // beside it; the transcript must not render BroBot's sentence as something they typed.
      const shown = await cdp.evaluate(`
      const mine = [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText.trim())
      const attached = [...document.querySelectorAll('[data-cy=user-attachments]')].map((el) => el.innerText)
      return { mine, attached }`)
      if (shown.mine.some((text) => text.includes(file))) {
        throw new Error(
          'the attached path is inside the user’s own message — 214 from the other end',
        )
      }
      if (!shown.attached.some((text) => text.includes('BroBot attached'))) {
        throw new Error('the attachment is not shown as BroBot’s in the transcript')
      }

      // ── one directory, two spellings ──
      const inPane = await overComposer()
      if (!inPane) throw new Error('the conversation has no composer to drop on')
      await drop(inPane, real)
      await waitFor(
        'the folder to become a chip in the conversation',
        async () => ((await chips()).length === 1 ? true : null),
        15_000,
      )
      await drop(inPane, alias)
      // Given time to arrive rather than assumed absent: a second chip that took 400 ms to render
      // and a second chip that never comes are the same observation at 0 ms.
      await sleep(1200)
      const aliased = await chips()
      if (aliased.length !== 1) {
        throw new Error(
          `two spellings of ONE directory staged as ${aliased.length} attachments — 220's finding, ` +
            `unfixed: ${JSON.stringify(aliased)}`,
        )
      }
      await cdp.evaluate(CLICK('detach-directory'))

      // ── the search box holds the bound its command holds ──
      await cdp.evaluate(CLICK('rail-sessions'))
      const bound = await waitFor(
        'the library search box',
        async () =>
          await cdp.evaluate(`
          const box = document.querySelector('[data-cy=library-search]')
          return box ? { max: box.maxLength } : null`),
        20_000,
      )
      if (bound.max !== 200) {
        throw new Error(
          `the library search box does not carry the wire's own bound (maxlength=${bound.max}); a ` +
            `paste past it reaches listLibrary and answers with raw zod`,
        )
      }
      // Left where later steps expect to find a surface they can open from. Only the box needs
      // clearing now: the front door holds no other state to put back.
      await openLauncher(cdp)
      await cdp.evaluate(SET_VALUE('prompt-input', ''))

      return claims(
        asserted(
          `1 · Send was LIT with an empty box and one file staged (title "${lit.title}"), and pressing ` +
            `it started a turn — 220's exact gesture, through the real button, the real preload and ` +
            `the real wire. And BEFORE the drop, pressing that same button with nothing typed and ` +
            `nothing staged started nothing at all — the rail did not grow, the launcher stayed put ` +
            `and no command reached the wire`,
        ),
        asserted(
          `2 · no refusal came back on the press — no command-error, no session-error, no sign-in ` +
            `panel — where 220 got "text: Too small: expected string to have >=1 characters"`,
        ),
        asserted(
          `3 · the agent read the file it was handed WITH NO WORDS AT ALL and replied with the token ` +
            `inside it (${token}: "${said}"); the chip named it (${JSON.stringify(staged.map((c) => c.text))}) ` +
            `and the transcript shows the path as BroBot's, not as something the person typed`,
        ),
        asserted(
          `4 · §5 — one directory dropped under two names (a symlink and its target) stayed ONE chip; ` +
            `220 staged /tmp/… and /private/tmp/… and got two identical-looking attachments`,
        ),
        asserted(
          `5 · §3 — the library's search box carries maxlength=${bound.max}, the same bound ` +
            `listLibrary holds, so a paste can no longer put "query: Too big…" on that page`,
        ),
        asserted(
          `6 · ⛔ **223 — the record 221 left open, closed.** With an empty box and nothing attached ` +
            `Send is DARK and says why (title "${before.title}"); one typed character lights it and ` +
            `clearing the box puts it back. 221 measured this LIT and inert — 106's "no control ` +
            `that cannot act" on the state the app spends most of its life in — and could only ` +
            `report it, because nine dom assertions in profile-picker.dom.test.ts and ` +
            `folder-gate.dom.test.ts depended on content not being required. 223 isolated those ` +
            `nine and this is now measured on the running app`,
        ),
        unasserted(
          `7 · that a 250-character PASTE is truncated by the browser. \`maxlength\` is not enforced ` +
            `for scripted \`.value\` assignment, so the only honest live measurement is the attribute ` +
            `itself; the schema's half is driven by wire-bounds.test.ts, and the two share a constant`,
        ),
        unasserted(
          `8 · the wire refusing an attachment-only send — it cannot be reached any more, which is ` +
            `the point. host-renderer-agreement.test.ts drives all THREE send verbs across the real ` +
            `boundary, including the paired negative (nothing typed, nothing attached, still refused)`,
        ),
      )
    },
  )
}
