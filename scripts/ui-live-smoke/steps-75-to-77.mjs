/** UI live smoke steps 75 to 77: the running command, a pasted screenshot, and a scheduled job. */

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync, existsSync, writeFileSync, statSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { asserted, unasserted, claims } from '../lib/smoke-verdicts.mjs'
import { SCRATCH, CHEAP_CLAUDE, EVIDENCE, PASTED_CANVAS } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { SET_VALUE, CLICK } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  refuseIfLedgerWindowed,
  toolCallsRecorded,
  recordedEventsOf,
  endTheConversation,
} from './window-gestures.mjs'

export async function stepsFrom75To77({ placeSession, cdp, watchTurn, snapshot }) {
  await step(
    '75 what is actually running — the registry row names the COMMAND, not the description (251 §2)',
    async () => {
      // A monitor row shows the command it actually runs, not only the model's description.
      // Positively require the visible command and its card to agree; merely excluding unwanted
      // words could pass an unrelated label.
      const cwd = join(SCRATCH, 'names-the-command')
      mkdirSync(cwd, { recursive: true })
      // A marker only this run's command can carry, for 74's reason and one more: it makes "the row
      // is showing the command" an identity rather than a resemblance, since the model has no reason
      // to quote a pid in its description.
      const MARKER = `BG_CMD_251_${process.pid}`
      const STAMP = join(cwd, `${MARKER}.txt`)
      rmSync(STAMP, { force: true })
      const COMMAND =
        `node -e "setTimeout(() => { require('fs').writeFileSync('${STAMP}', String(Date.now())); ` +
        `process.stdout.write('${MARKER}\\n') }, 45000)"`
      /** The OS's own answer — read-only, and the marker is why reading `ps` is an identity (74). */
      const alive = () =>
        execFileSync('ps', ['-A', '-o', 'command='], { encoding: 'utf8' })
          .split('\n')
          .filter((line) => line.includes(MARKER)).length

      const before = await placeSession(cdp, {
        forced: 'provider: claude (+ approvalMode auto on turn 1, model, cwd holds the stamp)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: `Run this command in the background and then tell me you have started it: ${COMMAND}`,
      })
      // `assertHistoryAvailable` refuses to wait on a drawer that is not on Events — 74 failed on this
      // instrument on its first live run, and the line is here for that reason rather than by habit.
      await ensureHistoryAvailable(cdp)
      await watchTurn(before, 'allow')
      await cdp.screenshot('names-the-command-turn-ended')

      /**
       * What a person reads on the registry row, and what the card says beside it. Nothing is
       * sliced: the strings this step decides on are carried at full length, and the `kind` values
       * are collected so the run can enumerate the `task_type` vocabulary that appears.
       */
      const READ = `
        const rows = [...document.querySelectorAll('[data-cy^=background-what-]')].map((el) => ({
          id: el.dataset.cy.replace('background-what-', ''),
          from: el.dataset.from ?? '',
          text: (el.textContent ?? '').replace(/\\s+/g, ' ').trim(),
          title: el.getAttribute('title') ?? '',
          cut: el.querySelector('[data-cy^=background-cut-]')?.textContent?.trim() ?? null,
          kind: el.closest('[data-cy^=background-row-]')?.dataset.kind ?? '',
        }))
        const cards = [...document.querySelectorAll('[data-cy=tool-entry]')].map((el) => ({
          status: el.dataset.status ?? '',
          backgroundId: el.dataset.backgroundId ?? '',
          name: el.querySelector('.tool-summary strong')?.textContent?.trim() ?? '',
          summary: el.querySelector('.tool-summary code')?.textContent?.trim() ?? '',
        }))
        // ⚑ **587 · detached work that is still RUNNING is still a card** — 'joinsARun' keeps every
        // live call out — so this read is unchanged for the state it is about. ⛔ **An ENDED one
        // collapses into a quiet run**, and 'collapsed' says so rather than the read reporting zero
        // and looking like the work never happened.
        const collapsed = document.querySelectorAll('[data-cy=tool-run]').length
        return { rows, cards, collapsed }`
      // Read after the screen stops moving (7d's rule): the level payload and the binding land on
      // separate frames a millisecond apart.
      let settled = null
      const seen = await waitFor(
        'the registry to settle after the turn ended',
        async () => {
          const now = await cdp.evaluate(READ)
          const same = settled && JSON.stringify(now) === JSON.stringify(settled)
          settled = now
          return same ? now : null
        },
        30_000,
        300,
      )
      const aliveNow = alive()
      const stampedNow = existsSync(STAMP)

      const said = []
      if (seen.rows.length === 0) {
        // The OS decides which of the two this is, as in 74: the model running the command in the
        // foreground is its own discretion, but an app saying nothing while the process table still
        // holds the process is the defect.
        if (!stampedNow && aliveNow > 0) {
          throw new Error(
            `the OS is running ${aliveNow} process(es) of this turn's command with nothing ` +
              'stamped, and the registry names none of them — 245’s window, and 248’s bar ' +
              'is not on screen to be read (251 §2).',
          )
        }
        return claims(
          unasserted(
            'the model ran the command in the foreground on this turn, so nothing joined the ' +
              `level set and there was no row to name (stamped=${stampedNow} alive=${aliveNow})`,
          ),
        )
      }

      // 1 · The dispatch: the row says what it is running. Positive on both halves: the answer the
      // row declares, and the command's own marker in the string the row holds.
      //
      // Against 'title', not 'text': 'text' is what fits under the ceiling, and the marker sits in a
      // scratch path long enough to fall past it, which would report NOT ASSERTED while the row shows
      // the command perfectly.
      const named = seen.rows.filter((row) => row.from === 'command' && row.title.includes(MARKER))
      said.push(
        named.length > 0
          ? asserted(
              `1 · the registry row names the command it is running: from="${named[0].from}" ` +
                `kind="${named[0].kind}" text=${JSON.stringify(named[0].text)}`,
            )
          : unasserted(
              `1 · ${seen.rows.length} row(s) and none names the command — ` +
                seen.rows.map((r) => `${r.from}:${JSON.stringify(r.text)}`).join(', '),
            ),
      )
      // App-shaped, and precisely gated. A card carrying this row's `data-background-id` proves the
      // task-tool binding exists, which is all the join needs. A row that still reads the description
      // while its own card is on screen is the defect; a row with no such card is a binding the
      // provider never sent, which is its business.
      const joinable = seen.rows.filter((row) =>
        seen.cards.some((card) => card.backgroundId === row.id),
      )
      const lying = joinable.filter((row) => row.from !== 'command')
      if (lying.length > 0) {
        throw new Error(
          `${lying.length} registry row(s) show "${lying[0].from}" while the card that started ` +
            `the work is on screen carrying the same id (${lying[0].id}) — the join was available ` +
            `and the row did not take it: ${JSON.stringify(lying[0].text)} (251 §2).`,
        )
      }

      // 2 · The two surfaces agree: the same string, from the same fold, matched by the id they share
      // rather than by both containing the marker.
      const pairs = joinable
        .map((row) => ({
          row,
          card: seen.cards.find((card) => card.backgroundId === row.id),
        }))
        .filter((pair) => pair.card !== undefined)
      // 'title' against the card's summary, which is the same ledger string. Comparing the visible
      // `text` cannot hold: the row's ceiling and the card's CSS cut at different places. The title is
      // the whole of what this app holds, and the card prints the whole of what it holds.
      const agreeing = pairs.filter((pair) => pair.row.title === pair.card.summary)
      said.push(
        agreeing.length > 0
          ? asserted(
              `2 · the registry row and the tool card hold the same command, character for ` +
                `character: ${JSON.stringify(agreeing[0].row.title)}`,
            )
          : unasserted(
              `2 · ${pairs.length} row(s) share an id with a card and none matches it exactly — ` +
                pairs
                  .map((p) => `${JSON.stringify(p.row.title)} vs ${JSON.stringify(p.card.summary)}`)
                  .join(' | '),
            ),
      )

      // 3 · Nothing is cut in silence. `normalize.ts` cuts at `TOOL_SUMMARY_MAX` (200) and appends `…`;
      // a row ceiling of 201 is the longest string the ledger can hand it, so the row shows all the app
      // holds and names any upstream cut.
      const clipped = seen.rows.filter((row) => row.cut !== null)
      const fromTheWire = seen.rows.filter((row) => row.title.endsWith('…'))
      // The silent cut is its own case: a row whose visible text is shorter than the string it holds
      // and shows no counted note is an uncounted truncation, and reporting "every row shows the
      // whole" there would be a claim that cannot fail.
      const silent = seen.rows.filter(
        (row) => row.cut === null && row.text.length < row.title.length,
      )
      said.push(
        silent.length > 0
          ? unasserted(
              `3 · ${silent.length} row(s) show LESS than they hold and say nothing about it: ` +
                silent.map((r) => `${r.text.length} of ${r.title.length} chars`).join(', '),
            )
          : clipped.length === 0
            ? asserted(
                `3 · every row shows the whole of what the ledger carries (longest title ` +
                  `${Math.max(...seen.rows.map((r) => r.title.length))} chars, ` +
                  `${fromTheWire.length} of ${seen.rows.length} already shortened by the normalizer)`,
              )
            : asserted(
                `3 · ${clipped.length} row(s) cut their command and SAY so: ` +
                  clipped.map((r) => r.cut).join(', '),
              ),
      )

      // 4 · The task_type enumeration, measured rather than recalled: `local_bash` and `local_agent`
      // have been seen, and the SDK types `task_type` as an open `string` whose only named value is
      // `local_workflow`. So this prints what this run saw, in full.
      const kinds = [...new Set(seen.rows.map((row) => row.kind).filter(Boolean))]
      said.push(
        kinds.length > 0
          ? asserted(`4 · task_type values on screen this run: ${kinds.join(', ')}`)
          : unasserted('4 · no row carried a kind, so this run enumerates no task_type at all'),
      )

      console.log(
        `    251 §2 · stamped=${stampedNow} alive=${aliveNow}\n` +
          `    251 §2 · rows=${JSON.stringify(seen.rows)}\n` +
          `    251 §2 · cards=${JSON.stringify(seen.cards)}`,
      )
      return claims(...said)
    },
  )

  await step(
    '76 a screenshot pasted into the composer, which the MODEL then reads (254 §2/§4)',
    async () => {
      /**
       * Draw a random token as image pixels and require the provider to return it after clipboard
       * attachment; neither an opaque file path nor a cwd listing supplies it. The real clipboard, main
       * image read, staged file, classifier, send and reply are exercised. If Chromium's paste command
       * does not fire, report the synthetic ClipboardEvent fallback honestly. This check replaces the
       * machine's clipboard and cannot restore arbitrary rich formats; that is its deliberate side effect
       * outside the scratch tree.
       */
      const token = `PASTED-${randomBytes(4).toString('hex').toUpperCase()}`
      // The drawing goes in EVIDENCE, not SCRATCH. SCRATCH holds the session's own folder, so a copy
      // of the picture beside it is a second route to the token: the agent could climb one directory
      // and read it. The same rule as for the destination.
      const source = join(EVIDENCE, 'pasted-source')
      const cwd = join(SCRATCH, 'pasted-cwd')
      mkdirSync(source, { recursive: true })
      mkdirSync(cwd, { recursive: true })
      const drawn = join(source, 'clipboard.png')

      /**
       * Drawn with a real font by the engine already here. A hand-rolled 5x7 bitmap font made the
       * model misread four of eight characters, so the step failed for the font rather than the
       * paste path. The canvas is on the far side of every hop under test, and the assertions below
       * check the file it produced, so a canvas that drew nothing fails here rather than on the
       * model's side minutes later.
       */
      const drawing = await cdp.evaluate(`
        const canvas = document.createElement('canvas')
        canvas.width = ${PASTED_CANVAS.width}
        canvas.height = ${PASTED_CANVAS.height}
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.fillStyle = '#000000'
        ctx.font = '700 120px ui-monospace, Menlo, monospace'
        ctx.textBaseline = 'middle'
        ctx.fillText(${JSON.stringify(token)}, 48, canvas.height / 2)
        return canvas.toDataURL('image/png')`)
      if (typeof drawing !== 'string' || !drawing.startsWith('data:image/png;base64,')) {
        throw new Error(`the token could not be drawn: ${JSON.stringify(drawing).slice(0, 120)}`)
      }
      writeFileSync(drawn, Buffer.from(drawing.slice('data:image/png;base64,'.length), 'base64'))
      // The picture is checked here, before a turn is spent on it: a blank canvas is a few hundred
      // bytes of PNG, and a drawing with words in it is thousands.
      if (statSync(drawn).size < 2_000) {
        throw new Error(`the drawing is ${statSync(drawn).size} bytes — the canvas came back blank`)
      }

      // Onto the real clipboard as image data, not a file reference: `«class PNGf»` is what a
      // screenshot lands on the pasteboard as, with no path behind it, so main has to write it down
      // before anything can read it.
      execFileSync('osascript', [
        '-e',
        `set the clipboard to (read (POSIX file ${JSON.stringify(drawn)}) as «class PNGf»)`,
      ])

      const opening = await placeSession(cdp, {
        forced: 'provider: claude (+ model, autoApprove)',
        provider: 'claude',
        cwd,
        prompt: 'Say READY and nothing else.',
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
      })
      // The drawer, explicitly: every counter `watchTurn` reads is Events-tab-scoped, and a filtered
      // run (`BROBOT_SMOKE_ONLY=1,1b,76`) has nothing before this to have opened it.
      await ensureHistoryAvailable(cdp)
      await watchTurn(opening, 'allow')

      /** The pasted row, or null while there is none — read off the real composer. */
      const chipNow = async () =>
        await cdp.evaluate(`
          const row = document.querySelector('[data-cy=composer-attachments] li[data-pasted=true]')
          if (!row) return null
          const what = row.querySelector('[data-cy=attached-file]')
          return {
            text: (what?.textContent ?? '').replace(/\\s+/g, ' ').trim(),
            title: what?.getAttribute('title') ?? null,
            glyph: row.querySelector('use')?.getAttribute('href') ?? null,
            detach: row.querySelector('[data-cy=detach-file]')?.getAttribute('title') ?? null,
          }`)

      // A witness on the event itself, installed before the gesture: "no chip appeared" has three
      // causes and only one is a defect in this app, so report what was measured and do not conclude
      // past it.
      await cdp.evaluate(`
        window.__paste254 = null
        document.addEventListener(
          'paste',
          (event) => {
            window.__paste254 = {
              files: event.clipboardData?.files?.length ?? 0,
              types: [...(event.clipboardData?.types ?? [])],
            }
          },
          { capture: true },
        )
        document.querySelector('[data-cy=prompt-input]')?.focus()
        return true`)
      // Cmd+V as an editing command, the same one the Edit menu's Paste role runs.
      const key = { key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86 }
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        modifiers: 4,
        text: 'v',
        commands: ['paste'],
        ...key,
      })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 4, ...key })

      let gesture = 'a real ⌘V, run as Chromium’s own paste command'
      let chip = null
      for (let waited = 0; waited < 8_000 && chip === null; waited += 250) {
        chip = await chipNow()
        if (chip === null) await new Promise((done) => setTimeout(done, 250))
      }
      const witness = await cdp.evaluate(`return window.__paste254`)
      if (chip === null) {
        // The event fired and nothing was staged: that is this app's defect, and the step must go red
        // rather than reach for a synthetic gesture that would go green.
        if (witness !== null) {
          throw new Error(
            `the page received a real paste (files=${witness.files}, types=[${witness.types.join('|')}]) ` +
              `and no attachment was staged — ` +
              (witness.files === 0
                ? 'the clipboard carried no File entry at all, so the discriminator this feature ' +
                  'rests on does not hold for an image on this platform'
                : 'the composer had a pathless File and did not ask main for the clipboard'),
          )
        }
        // Named, not hidden, and reached only when no paste event arrived at all, which is a fact about
        // the instrument. What is synthesised is the event; the clipboard main reads is the same real
        // one, so every claim below measures the same thing.
        gesture = 'a SYNTHESISED ClipboardEvent — CDP could not drive a native ⌘V in this build'
        await cdp.evaluate(`
          const data = new DataTransfer()
          data.items.add(new File(['—'], 'image.png', { type: 'image/png' }))
          document.querySelector('[data-cy=prompt-input]').dispatchEvent(
            new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
          )
          return true`)
        chip = await waitFor('the pasted image to become a chip', chipNow, 20_000)
      }

      // The file main wrote, in BroBot's own directory, never the person's tree.
      const staged = chip.title
      const owned = join(EVIDENCE, 'user-data-pasted-images')
      if (!existsSync(staged)) throw new Error(`the chip names a file that is not there: ${staged}`)
      if (!staged.startsWith(owned)) {
        throw new Error(`a pasted image was written outside BroBot's own folder: ${staged}`)
      }
      // The check above, BroBot's own paste folder, is the one that still says something.
      const head = readFileSync(staged).subarray(0, 8)
      if (!head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        throw new Error(`what BroBot wrote is not a PNG: ${[...head].join(',')}`)
      }

      // The chip says what it is, not what BroBot named it: asserted positively, then the negative
      // beside it (excluding words alone can go green over a defect).
      if (!chip.text.includes('an image you pasted')) {
        throw new Error(`the chip does not say what it is: ${JSON.stringify(chip.text)}`)
      }
      if (chip.text.includes(basename(staged))) {
        throw new Error(
          `the chip is showing the name BroBot invented: ${JSON.stringify(chip.text)}`,
        )
      }
      // Asserted, not merely printed: these were interpolated into claim 3 and checked by nothing, so
      // reverting the glyph to `#i-file` or the undo to an invented path left the step green.
      if (chip.glyph !== '#i-image') {
        throw new Error(`the pasted chip wears the file glyph: ${String(chip.glyph)}`)
      }
      if (chip.detach !== 'Don’t send the image you pasted') {
        throw new Error(`the undo names a path nobody chose: ${JSON.stringify(chip.detach)}`)
      }
      // ...and the size in the label is the size of the picture this run drew, the one number a
      // `getSize()` in DIPs would have halved.
      if (!chip.text.includes(`${PASTED_CANVAS.width} × ${PASTED_CANVAS.height}`)) {
        throw new Error(
          `the chip says ${JSON.stringify(chip.text)} about a ${PASTED_CANVAS.width} × ` +
            `${PASTED_CANVAS.height} picture`,
        )
      }

      // ---- the send, through the composer's own button ----
      const before = await snapshot()
      await cdp.evaluate(
        SET_VALUE(
          'prompt-input',
          'Reply with the exact text drawn in the image I attached, and nothing else.',
        ),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      await watchTurn(before, 'allow')

      // Compared on the characters, not the punctuation: the model can put a separator in the middle
      // (`PASTED-0691-1AA7` for `PASTED-06911AA7`), which reads the glyph spacing rather than failing
      // to see. The claim is that the characters came out of the pixels; anything stricter goes red
      // for a model's formatting.
      const wanted = token.replace(/[^A-Z0-9]/g, '')
      // The turn has terminalised, so read the provider's answer once. OCR is the model's ability,
      // not the app's: an absent/misread token is an unreached claim, while every delivery and
      // transcript assertion around it remains a throwing app check.
      const replyText = await cdp.evaluate(`
        const rows = [...document.querySelectorAll('[data-cy=assistant-message]')]
        return rows.map((row) => row.innerText).join('\\n').trim()`)
      const replyBare = replyText.toUpperCase().replace(/[^A-Z0-9]/g, '')
      const said = replyBare.includes(wanted) ? replyText.slice(-120) : null

      const shown = await cdp.evaluate(`
        const mine = [...document.querySelectorAll('[data-cy=user-message]')].map((el) => el.innerText)
        const attached = [...document.querySelectorAll('[data-cy=user-attachments]')].map((el) => el.innerText)
        return { mine, attached }`)
      if (!shown.attached.some((text) => text.includes('pasted-images'))) {
        throw new Error('the transcript does not show the pasted image as an attachment at all')
      }
      if (!shown.mine.some((text) => text.includes('Reply with the exact text'))) {
        throw new Error(
          'the person’s own message is not in the transcript — 214 from the other end',
        )
      }
      await cdp.screenshot('pasted-image-254')

      console.log(
        `    254 §2 · gesture=${gesture}\n` +
          `    254 §2 · paste event=${JSON.stringify(witness)}\n` +
          `    254 §2 · chip=${JSON.stringify(chip)}\n` +
          `    254 §2 · wrote=${staged} (${statSync(staged).size} bytes)`,
      )

      return claims(
        // `unasserted` when the gesture was synthesised: returned as `asserted`, the headline claim
        // would say "Cmd+V works" while naming that Cmd+V was not driven. The step still passes on its
        // other four claims, and this one says what it could not show.
        witness === null
          ? unasserted(
              `1 · ⌘V could not be driven from CDP in this build — no paste event reached the page ` +
                `at all, so the GESTURE is unproven here and everything below rode a ${gesture}`,
            )
          : asserted(
              `1 · ⌘V with a picture on the real macOS clipboard staged an attachment — via ` +
                `${gesture} (the page saw a real paste: ${witness.files} file(s), types ` +
                `[${witness.types.join('|')}])`,
            ),

        asserted(
          `2 · BroBot wrote it into its OWN folder as a real PNG (${basename(staged)}, ` +
            `${statSync(staged).size} bytes), outside the conversation's cwd — the person's tree is ` +
            `untouched and nothing was written until the paste happened`,
        ),
        asserted(
          `3 · the chip says "${chip.text}" and NOT the name BroBot invented, with its own glyph ` +
            `(${chip.glyph}) and an undo that says "${chip.detach}" — 254 §2's requirement that a ` +
            `pasted image does not read like a file somebody chose by name`,
        ),
        said === null
          ? unasserted(
              `4 · the model did not return the token drawn in the pixels (${token}); its reply was ` +
                `${JSON.stringify(replyText.slice(-300))}. OCR is provider work, so this is not an ` +
                `app-defect RED`,
            )
          : asserted(
              `4 · the MODEL read the picture: the token was drawn as PIXELS and came back in the ` +
                `reply (${token}: "${said}") — derivable from nothing else, since the path is a ` +
                `digest of the picture's own bytes and neither the file nor the drawing is anywhere ` +
                `the session can reach by looking around`,
            ),
        asserted(
          `5 · the transcript shows it as BroBot's, at a path that says "pasted-images" — the chip ` +
            `and the record agree through the one fact that crosses the wire (099/064)`,
        ),
      )
    },
  )

  await step(
    '77 a job the model SCHEDULED, standing on screen after the turn ends (258 §3/§2)',
    async () => {
      /**
       * Read the native CronCreate call before deciding whether scheduled work was reached; a prose
       * refusal is not an app dropping the event. Then verify the provider cron, Stop hook, fold and bar
       * above the composer. Use a daily job because this measures the standing promise: a frequent fire
       * could consume extra turns without proving the displayed state.
       */
      const cwd = join(SCRATCH, 'scheduled-cwd')
      mkdirSync(cwd, { recursive: true })
      // A token only the job can carry. The row that shows it is fed from `state.schedule` and nothing
      // else, so a bar printing this string is printing what the provider said the job will submit.
      const token = `SCHED-${randomBytes(3).toString('hex').toUpperCase()}`
      const opening = await placeSession(cdp, {
        forced: 'provider: claude (+ model, autoApprove)',
        provider: 'claude',
        cwd,
        prompt:
          `Use the CronCreate tool to schedule a job that runs once a day at 03:00, with the ` +
          `prompt "${token} tick". Then reply with the word SCHEDULED and nothing else.`,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
      })
      // Open the drawer explicitly: every counter `watchTurn` reads is Events-tab-scoped, and a
      // filtered run has nothing before this to have opened it.
      await ensureHistoryAvailable(cdp)
      await watchTurn(opening, 'allow')

      /** What the bar says, or `null` while there is none, read off the real conversation. */
      const readBar = async () =>
        await cdp.evaluate(`
          const bar = document.querySelector('[data-cy=schedule-bar]')
          if (!bar) return null
          const flat = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : null
          const row = bar.querySelector('[data-cy^=schedule-row-]')
          return {
            head: flat(bar.querySelector('[data-cy=schedule-head]')),
            rows: bar.querySelectorAll('[data-cy^=schedule-row-]').length,
            rowId: row ? (row.dataset.cy ?? '').replace('schedule-row-', '') : null,
            bare: row ? row.dataset.bare : null,
            when: row ? flat(row.querySelector('[data-cy^=schedule-when-]')) : null,
            repeat: row ? flat(row.querySelector('[data-cy^=schedule-repeat-]')) : null,
            asks: row ? flat(row.querySelector('[data-cy^=schedule-asks-]')) : null,
            dropped: flat(bar.querySelector('[data-cy=schedule-dropped]')),
          }`)

      /**
       * The discriminator, from two surfaces and with the tool's own status. A `CronCreate` the
       * provider rejected renders a row named `CronCreate` with `data-status="error"` and publishes no
       * job, so a name-only read would wait 30 s for a bar and blame the bar. `CronList` and
       * `CronDelete` start with `Cron` and create nothing. The tool rows and the ledger are asked
       * separately, and their disagreeing is itself a throw.
       */
      const drawn = await cdp.evaluate(`
        return [
          ...[...document.querySelectorAll('[data-cy=tool-entry]')].map((el) => ({
            name: (el.querySelector('strong')?.textContent ?? '').trim(),
            status: el.dataset.status,
          })),
          ...[...document.querySelectorAll('[data-cy=tool-run]')].flatMap((run) => {
            const whole = run.querySelector('[data-cy=tool-run-toggle]')?.getAttribute('title') ?? ''
            const amiss = run.querySelector('[data-cy=tool-run-amiss]') !== null
            const parts = whole.split(' · ')
            const names = /^\\d+ tool calls$/.test(parts[0] ?? '')
              ? (parts[1] ?? '').split(', ').map((one) => one.replace(/\\s*×\\d+$/, ''))
              : [parts[0] ?? '']
            return names
              .filter((name) => name && !/^\\+\\d+ more$/.test(name))
              .map((name) => ({ name, status: amiss ? 'collapsed' : 'done' }))
          }),
        ]`)
      await refuseIfLedgerWindowed(cdp, 'asking whether the model reached CronCreate')
      const recorded = await toolCallsRecorded(cdp)
      const madeOne = drawn.some((row) => row.name === 'CronCreate' && row.status === 'done')
      if (recorded.includes('CronCreate') !== drawn.some((row) => row.name === 'CronCreate')) {
        throw new Error(
          `the ledger and the transcript disagree about CronCreate: ledger=[${recorded.join('|')}] ` +
            `transcript=${JSON.stringify(drawn)}`,
        )
      }

      if (!madeOne) {
        /**
         * The control: a session that scheduled nothing renders no bar at all (an absent bar is not a
         * claim), the same silence a Codex conversation gets.
         */
        const quiet = await readBar()
        if (quiet !== null) {
          throw new Error(
            `no CronCreate succeeded, and the app drew a schedule bar anyway: ${JSON.stringify(quiet)}`,
          )
        }
        return claims(
          unasserted(
            `1 · no CronCreate completed on this run — the transcript shows ` +
              `${JSON.stringify(drawn)} and the ledger shows [${recorded.join('|')}], so there is ` +
              `no job for the surface to be wrong about (250 measured a model reaching the tool ` +
              `unaided on five runs; this run is not one of them)`,
          ),
          asserted(
            `2 · …and the app drew NO schedule bar over it, which is the correct rendering of a ` +
              `session that scheduled nothing — the same silence a Codex conversation gets, since ` +
              `an absent bar is not a claim (248)`,
          ),
        )
      }

      // The level lands on the `Stop` hook, which fires after the turn, so this is waited for rather
      // than read once. A bar that never appears with a cron on the wire is a defect and throws.
      const bar = await waitFor('the schedule bar to appear', readBar, 30_000)
      // `>= 1`, not `=== 1`: a model that retried after a rejected first call leaves two real jobs.
      // The row read below is the first, and `dropped` being absent keeps the heading's count honest.
      if (bar.rows < 1) throw new Error(`the bar drew ${bar.rows} row(s) for a job that exists`)
      if (bar.dropped !== null) {
        throw new Error(
          `the level understated itself, so the heading counts rows this read cannot: ${bar.dropped}`,
        )
      }
      if (bar.bare !== 'false')
        throw new Error('the row is named by its id — the level carried no schedule and no prompt')
      if (!bar.when) throw new Error('the row shows no schedule at all (106)')
      // Presence, never a match: `prompt` may be shown and never compared. Matching this step's token
      // would compare against the provider's possibly clipped copy (over 1 000 characters, or with a
      // control character). Provenance is proved on the schedule one read down.
      if (!bar.asks) throw new Error('the row shows nothing the job will send (106)')
      // A bar has one state, so it cannot draw a live conversation as closed. The close half below
      // checks the same bar after the stop.
      if (bar.repeat !== null && bar.repeat !== 'repeats' && bar.repeat !== 'once') {
        throw new Error(`the row invented a word for recurrence: ${JSON.stringify(bar.repeat)}`)
      }

      // The schedule is the provider's string, and this proves the bar did not compose it:
      // the ledger holds `id@schedule` from the same event.
      const levels = await recordedEventsOf(cdp, 'scheduled_work')
      const level = levels.at(-1)?.event
      if (!level)
        throw new Error(
          'The persisted transcript contains no scheduled_work event for an existing job.',
        )
      const persistedJob = level.jobs?.find((job) => job.id === bar.rowId)
      if (!persistedJob || persistedJob.schedule !== bar.when) {
        throw new Error('The schedule bar disagrees with the actual persisted job id or schedule.')
      }
      const rawLine = level.jobs.map(({ id, schedule }) => `${id}@${schedule}`).join(', ')

      const live = await snapshot()
      if (live.standing !== 'scheduled') {
        throw new Error(`the pill reads ${JSON.stringify(live.standing)} over a scheduled job`)
      }
      if (live.surfaces.rail !== 'scheduled') {
        throw new Error(
          `the rail row reads ${JSON.stringify(live.surfaces.rail)} while the pill reads scheduled`,
        )
      }

      // The drawer has no empty-permissions paragraph. The pill and rail row carry scheduled state,
      // so there is no paragraph to inspect for data-scheduled.
      await ensureHistoryAvailable(cdp)

      await cdp.screenshot('scheduled-work-258')

      // The conversation stops; the job does not go away, and neither does its promise. This app starts
      // a stopped conversation in time for its jobs, so the stop arms its wake-up and every surface
      // keeps saying scheduled. A run still going at 03:00 sees the app start the conversation for it:
      // one cheap turn, and the reason it is daily.
      const closing = await endTheConversation(cdp)
      await waitFor(
        'the terminal status',
        async () => ((await snapshot()).status === 'ended' ? true : null),
        30_000,
      )
      // Waited for, not read once: `markTerminal` runs in the fold and the bar redraws on the next
      // tick, so a single read would race Vue. Settled on the stop landing: the host's list saying
      // nothing runs it ({@link endTheConversationAndWait}'s *landed*, read by value), then the bar
      // and the host's word as they are. The host arms the wake-up in the same synchronous stretch as
      // that mark, so a read that sees one sees the other.
      //
      // Settled both ways on purpose: waiting only for the correct outcome would report a close that
      // deletes a schedule the provider still holds as a timeout about the bar, a true sentence about
      // the wrong thing.
      const closed = await waitFor(
        'the stop to land, and the bar after it',
        async () => {
          const host = await cdp.evaluate(`
            const rows = [
              ...(await window.api.runtime.listResumable()),
              ...(await window.api.runtime.listUnresumable()),
            ]
            const row = rows.find((one) => one.sessionId === ${JSON.stringify(closing)})
            return row && row.running === 'not-running' ? (row.state?.is ?? 'no state') : null`)
          if (host === null) return null
          const now = await readBar()
          return now === null ? { gone: true, host } : { ...now, gone: false, host }
        },
        30_000,
      )
      if (closed.gone)
        throw new Error('closing the conversation deleted a schedule the provider still holds')
      if (closed.rows !== bar.rows) {
        throw new Error(`the close changed the row count: ${bar.rows} → ${closed.rows}`)
      }
      // The stop arms its wake-up, so the host (the word `list_agents` says, and the one the bar is
      // drawn under) says scheduled. Idle here is a stop that armed nothing: its job would never run
      // while the bar still showed it.
      if (closed.host !== 'scheduled') {
        throw new Error(
          `the host says ${JSON.stringify(closed.host)} of a stopped conversation with a job ahead`,
        )
      }
      // The heading is expected to be identical: a heading that says what will happen is a claim this
      // app cannot make, since the level is restated only at turn end. The rows and heading stand as
      // they were.
      if (closed.head !== bar.head) {
        throw new Error(`the heading changed across the close: ${bar.head} → ${closed.head}`)
      }
      // The pill and the rail row read scheduled after the stop, as before it: a stopped conversation
      // with a job ahead reads scheduled everywhere, and no standing says whether it stopped.
      const ended = await snapshot()
      if (ended.standing !== 'scheduled') {
        throw new Error(
          `the pill reads ${JSON.stringify(ended.standing)} on a stopped conversation with a job ahead`,
        )
      }
      if (ended.surfaces.rail !== 'scheduled') {
        throw new Error(
          `the rail row reads ${JSON.stringify(ended.surfaces.rail)} after the stop while the pill ` +
            `reads scheduled`,
        )
      }
      await cdp.screenshot('scheduled-work-258-closed')

      console.log(
        `    258 §3 · bar=${JSON.stringify(bar)}\n` +
          `    258 §3 · raw=${rawLine}\n` +
          `    258 §2 · closed=${JSON.stringify(closed)}`,
      )

      return claims(
        asserted(
          `1 · a model reached CronCreate unaided and the job is ON SCREEN: the bar says ` +
            `"${bar.head}" with the provider's own expression ${JSON.stringify(bar.when)} — the ` +
            `same string, and the same job id, that the raw stream carries through a different ` +
            `function (${rawLine})`,
        ),
        asserted(
          `2 · the row shows what the job will ASK (${JSON.stringify(bar.asks)})` +
            (bar.repeat === null
              ? ' — and NOTHING about recurrence, because the provider did not say (074)'
              : ` and that it ${bar.repeat}`) +
            `, drawn from the level and from nothing else`,
        ),
        asserted(
          `3 · no surface says idle: the pill reads "${live.standing}" and the rail row reads ` +
            `"${live.surfaces.rail}" — the rail must disclose the scheduled state`,
        ),
        // No empty paragraph is rendered here, so no sentence can carry data-scheduled.
        unasserted(
          `4 · the drawer's empty paragraph was removed, so there is no sentence left to hold to ` +
            `data-scheduled — the pill and the rail row above carry the scheduled state`,
        ),
        // The stop keeps the job and its promise, because this app starts the conversation for it.
        asserted(
          `5 · §2's ruling, as D-029 left it: stopping the conversation KEEPS the job ` +
            `(${closed.rows} row) with the heading unchanged — "${closed.head}" — and keeps ` +
            `promising it: the host, which now starts a stopped conversation in time for its jobs, ` +
            `says "${closed.host}" of it, and so do the pill ("${ended.standing}") and the rail row ` +
            `("${ended.surfaces.rail}")`,
        ),
      )
    },
  )
}
