/**
 * UI live smoke steps 45 to 48: the reasoning menu, the folder chooser, and queued and interrupting
 * messages.
 */

import { mkdtempSync, existsSync, mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asserted, unasserted, claims, notPerformed, notAsserted } from '../lib/smoke-verdicts.mjs'
import { rolloutTurnEnding, providerInterruptVerdict } from '../lib/turn-query.mjs'
import { ATTACH_MODE, EVIDENCE, CHEAP_CLAUDE, TURN_BUDGET_MS, SCRATCH } from './settings.mjs'
import { step, skip, Cdp } from './step-runner.mjs'
import { freePort, waitFor, sleep, probe } from './waits.mjs'
import { launchApp } from './app-launch.mjs'
import { CLICK, SET_VALUE } from './page-scripts.mjs'
import { ensureInfoOpen, openReopenList } from './window-gestures.mjs'
import {
  queryDatabase,
  codexRolloutOf,
  TURN_ROW_UNREAD,
  inspectInterruptedTurn,
} from './provider-records.mjs'

export async function stepsFrom45To48({ placeSession, cdp, aWorkerIdentity }) {
  const ORPHAN_STATUS_STEP = '44 a session killed mid-turn is not still described as working (074)'
  if (ATTACH_MODE) {
    skip(ORPHAN_STATUS_STEP, 'this step kills the app under test, so it must own the app it kills')
  } else
    await step(ORPHAN_STATUS_STEP, async () => {
      // `status` is reconciled on resume and in the finalizer. A clean quit reaches the finalizer; a
      // crash, SIGKILL or power cut reaches neither, so the row keeps saying `working` and the reopen
      // list repeats it indefinitely.
      //
      // `orphan-runs.test.ts` proves the store settles such a row; it cannot show that a real abnormal
      // exit leaves one, and that the next launch clears it before the list is read. SIGKILL is the
      // instrument because nothing in the app can intercept it.
      //
      // One cheap turn, on purpose: only a provider turn brings the row to `working` the way a session
      // really does; planting the status would test the repair against a hand-written fixture.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-orphan')
      const userData = join(EVIDENCE, 'user-data-orphan')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)
        await placeSession(ownCdp, {
          forced:
            'provider: claude — the announce window this step measures is Claude’s (162 §3) (+ model)',
          provider: 'claude',
          model: CHEAP_CLAUDE,
          cwd: mkdtempSync(join(tmpdir(), 'brobot2-smoke-074-')),
          prompt: 'Count slowly from 1 to 40, one number per line, and nothing else.',
        })
        // Killed while it is working, waited for rather than assumed: killing before the status lands
        // leaves an `idle` row and proves nothing. The raw status comes off `data-status`, not the
        // visible label, which is free to change.
        //
        // The wait is also for the provider to have named the thread: `working` lands on the first
        // status frame, but the session's `external_ref` arrives when the provider answers. Killed in
        // between, the row has no ref, so `toResumable()` drops it and the reopen list is legitimately
        // empty. The ref's text cannot be the signal, since the row renders "— (not announced yet)"
        // until the handshake; `data-announced` is the app's own answer (`SessionInfo.vue`,
        // `drawer-tabs.dom.test.ts`) and does not go quiet when prose changes.
        //
        // The ref is an Info-tab row, so the drawer goes there and stays.
        await ensureInfoOpen(ownCdp)
        await waitFor(
          'the session to reach working',
          async () =>
            await ownCdp.evaluate(
              `return document.querySelector('[data-cy=session-status]')?.dataset.status === 'working'`,
            ),
          TURN_BUDGET_MS,
        )
        const namedAt = Date.now()
        await waitFor(
          'the provider to name the thread — the ref row, ANNOUNCED and not its placeholder',
          async () =>
            await ownCdp.evaluate(`
              const ref = document.querySelector('[data-cy=session-ref]')
              return ref?.dataset.announced === 'yes' && ref.textContent.trim().length > 0`),
          TURN_BUDGET_MS,
        )
        // The window the guard must wait past, measured rather than asserted.
        const handshakeMs = Date.now() - namedAt
        // WHICH conversation this step is about, taken while the app that owns it is still up. The
        // reopen list below is drawn from every recorded session, so without this the assertion
        // could be satisfied by rows this step never touched.
        const killed = await ownCdp.evaluate(
          `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
        )
        if (!killed) {
          throw new Error('no active conversation on the rail, so there is nothing to identify')
        }
        // What the first app actually recorded, taken before it is killed: this step's `finally`
        // deletes the user-data directory on purpose, so readings must be taken while they exist.
        const recordedBefore = Number(
          await ownCdp.evaluate(
            `return window.api.getAppInfo().then((i) => i.db.providerSessionCount)`,
          ),
        )
        if (recordedBefore < 1) {
          throw new Error(
            'the first app recorded no session, so there is no stranded row to strand',
          )
        }
        ownCdp.close()
        ownCdp = null
        own.kill9() // no before-quit, no finalizer, no drain — the whole point

        // The database outlived the SIGKILL, asserted on disk: "the reopen list was empty" cannot tell a
        // settled row from a missing file.
        const dbFile = join(userData, 'brobot2.sqlite')
        if (!existsSync(dbFile)) {
          throw new Error(`the crash took the database with it: no ${dbFile}`)
        }

        // Relaunched onto the same userData, which is what makes the second app meet the first one's
        // stranded row. `{ reuse: true }`: without it the relaunch deletes the database it exists to read.
        //
        // Its own port: reusing the first app's makes "which app am I attached to" depend on how promptly
        // a SIGKILLed Electron releases a listener, and this step deliberately leaves a corpse behind.
        const secondPort = await freePort()
        const second = await launchApp(secondPort, {}, 'user-data-orphan', { reuse: true })
        let secondCdp = null
        try {
          secondCdp = await Cdp.attach(secondPort)
          // …and it is reading the first app's database, not a fresh install, so an empty reopen list is
          // never mistaken for a settled stranded row, or the reverse.
          const recordedAfter = Number(
            await secondCdp.evaluate(
              `return window.api.getAppInfo().then((i) => i.db.providerSessionCount)`,
            ),
          )
          if (recordedAfter < recordedBefore) {
            throw new Error(
              `the relaunch met a different database: ${recordedBefore} session(s) before the ` +
                `SIGKILL, ${recordedAfter} after, at ${userData}`,
            )
          }
          // The reopen list is on the Sessions page, and this step needs it rather than the rail: it reads
          // `data-recorded-status`, the row's raw status enum, while every rail row draws `ended`.
          await openReopenList(secondCdp)
          const rows = await waitFor(
            'the reopen list',
            async () =>
              await secondCdp.evaluate(`
              const list = [...document.querySelectorAll('[data-recorded-status]')]
              if (list.length === 0) return null
              return list.map((el) => {
                const id = el.getAttribute('data-session-id')
                return {
                  id,
                  status:
                    el.dataset.recordedStatus ?? '',
                }
              })`),
          ).catch(async (error) => {
            // An empty list must say what the app does hold: "timed out waiting for the reopen list" fits
            // no database, a row that is not offerable, and a page that never drew the list. The store
            // knows which; ask it.
            const held = await secondCdp
              .evaluate(
                `return Promise.all([
                   window.api.runtime.listResumable(),
                   window.api.runtime.listUnresumable(),
                 ]).then(([yes, no]) => JSON.stringify({
                   resumable: yes.length,
                   unresumable: no.map((r) => ({ id: r.sessionId, status: r.status, reason: r.reason })),
                 }))`,
              )
              .catch((probe) => `probe failed: ${probe.message}`)
            throw new Error(
              `${error.message} — the second app holds ${recordedAfter} recorded session(s); ${held}`,
            )
          })
          const lying = rows.filter((row) => /working|waiting/.test(row.status))
          if (lying.length > 0) {
            throw new Error(
              `${lying.length} of ${rows.length} conversation(s) still described as running after ` +
                `a SIGKILL: ${lying.map((r) => `${r.id}=${r.status}`).join(', ')}`,
            )
          }
          // The row this step is about has to be there: the list is drawn from every recorded session, so
          // "none of them says running" is satisfiable by rows unrelated to the one that was killed.
          if (!rows.some((row) => row.id === killed)) {
            throw new Error(
              `the conversation this step killed (${killed}) is not in the reopen list at all: ` +
                `${rows.map((r) => `${r.id}=${r.status}`).join(', ') || 'the list is empty'}`,
            )
          }
          return (
            `${rows.length} conversation(s) in the reopen list, none still called running ` +
            `(${rows.map((r) => r.status).join(', ')}) · the ref was announced ${handshakeMs}ms ` +
            `after the turn reached working, and the old guard killed inside that window`
          )
        } finally {
          secondCdp?.close()
          second.stop()
        }
      } finally {
        ownCdp?.close()
        own.stop() // a no-op if the kill already worked
        // Retained until the final spend scan; beginSmokeRun prunes the whole evidence run later.
      }
    })

  const ENDING_WORD_STEP =
    '44b two conversations, one status word, two endings — 220 finding 2 (222 §1)'
  if (ATTACH_MODE) {
    skip(ENDING_WORD_STEP, 'this step quits the app under test, so it must own the app it quits')
  } else
    await step(ENDING_WORD_STEP, async () => {
      // Quit the whole app while a shell command runs, reopen it, and look at the rail and Sessions
      // before resuming anything: a person must be able to tell an interrupted turn from a clean
      // finish before pressing Resume.
      //
      // `turn-ending.test.ts` and `closed-rail.dom.test.ts` prove the store derives the ending and both
      // surfaces draw it, from hand-written rows. Only the app shows that a real quit during a real
      // running turn leaves that state.
      //
      // A second conversation that finishes is the control: without it a step where every row says
      // "cut off" would satisfy every assertion and reproduce the defect the other way round.
      //
      // SIGINT, not SIGKILL: the SIGKILL step above kills its app, so no `before-quit` or finalizer
      // runs and the next launch's orphan sweep writes the ending as `unknown`. A quit reaches the
      // finalizer and writes the ending from the close itself. The instrument is the ordered-shutdown
      // step's, whose WAL-sidecar witness establishes that SIGINT reaches `before-quit`.
      //
      // A counting prompt rather than a shell command: the state under test is a turn open when the
      // quit lands, and a cheap model may decline to call Bash. Counting keeps the turn open and
      // cannot be declined; this is a substitution, not a match.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-ending')
      const userData = join(EVIDENCE, 'user-data-ending')
      const dbPath = join(userData, 'brobot2.sqlite')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)
        const cwd = join(SCRATCH, 'ending-word')
        mkdirSync(cwd, { recursive: true })

        // 1 · THE CONTROL — a conversation that finishes its turn and is left alone.
        await placeSession(ownCdp, {
          forced:
            'provider: claude — the step waits on a Claude external_ref (see the note below) (+ model)',
          provider: 'claude',
          model: CHEAP_CLAUDE,
          cwd,
          prompt: 'Say the word ready, and nothing else.',
        })
        // Waited for rather than read once: `placeSession` returns one CDP round trip after clicking the
        // rail row, so a single read of `data-active` races Vue's flush and would report "never reached
        // the rail" about a row that arrived a tick later.
        const finished = await waitFor(
          'the control conversation to become the active row',
          async () =>
            await ownCdp.evaluate(
              `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
            ),
          15_000,
        ).catch(() => null)
        if (!finished) throw new Error('the control conversation never reached the rail')
        // Its ref, since a Claude session has no `external_ref` until the provider answers and
        // `toResumable()` drops a row without one, so the list this step reads would not hold it.
        await ensureInfoOpen(ownCdp)
        const announced = async (why) =>
          await waitFor(
            why,
            async () =>
              await ownCdp.evaluate(`
                const ref = document.querySelector('[data-cy=session-ref]')
                return ref?.dataset.announced === 'yes' && ref.textContent.trim().length > 0`),
            TURN_BUDGET_MS,
          )
        await announced('the control conversation to be named by the provider')
        await waitFor(
          'the control turn to finish',
          async () =>
            await ownCdp.evaluate(
              `return document.querySelector('[data-cy=session-status]')?.dataset.status === 'idle'`,
            ),
          TURN_BUDGET_MS,
        )

        // 2 · A conversation whose turn is still running when the quit lands.
        await placeSession(ownCdp, {
          forced:
            'provider: claude — same pair as the control above, and it waits on a Claude external_ref (+ model)',
          provider: 'claude',
          model: CHEAP_CLAUDE,
          cwd,
          prompt: 'Count slowly from 1 to 60, one number per line, and nothing else.',
        })
        // Same wait as the control above, for the same reason — and here it also has to see the
        // row CHANGE, so a stale read would report the wrong conversation as the second one.
        const running = await waitFor(
          'the second conversation to become the active row',
          async () =>
            await ownCdp.evaluate(
              `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
            ),
          15_000,
        ).catch(() => null)
        if (!running || running === finished) {
          throw new Error(`the second conversation never became the active row (got ${running})`)
        }
        await announced('the running conversation to be named by the provider')
        await waitFor(
          'the second turn to be RUNNING — the state the quit has to interrupt',
          async () =>
            await ownCdp.evaluate(
              `return document.querySelector('[data-cy=session-status]')?.dataset.status === 'working'`,
            ),
          TURN_BUDGET_MS,
        )
        ownCdp.close()
        ownCdp = null

        // 3 · Quit the whole app, mid-turn. `39`'s instrument, and its WAL witness below.
        own.signal('SIGINT')
        await waitFor(
          'the app to exit',
          async () => {
            try {
              await probe(`http://127.0.0.1:${port}/json/version`)
              return null
            } catch {
              return true
            }
          },
          60_000,
        )
        await sleep(2000) // the tail of the shutdown, after CDP stops answering
        if (existsSync(`${dbPath}-wal`)) {
          throw new Error(
            'the WAL sidecar survived, so the quit never reached `before-quit` — this step measured ' +
              'a hard stop, not the quit 220 made',
          )
        }

        // 4 · Reopen, onto the SAME userData — which is what makes the second app meet the first
        //     one's rows. `{ reuse: true }` or `launchApp` deletes the database this exists to read.
        const secondPort = await freePort()
        const second = await launchApp(secondPort, {}, 'user-data-ending', { reuse: true })
        let secondCdp = null
        try {
          secondCdp = await Cdp.attach(secondPort)
          // Before resuming anything: nothing below presses Resume, opens a transcript, or asks the store for a
          // turn. Read on the rail's one Conversations list, where every conversation is an
          // `open-session-<id>` row. The rail does not draw whether a process runs or how it stopped (a
          // transcript says how its last turn ended, once opened), so whether the two endings can be told apart
          // from the rail is reported as an unreached claim.
          const listed = `
            return [...document.querySelectorAll('[data-cy^=open-session-]')].map((el) => ({
              id: el.dataset.sessionId,
              inConversations: Boolean(
                document.querySelector('[data-cy=rail-conversations]')?.contains(el),
              ),
            }))`
          let listedRows = []
          const rows = await waitFor(
            'the rail’s rows for both conversations',
            async () => {
              listedRows = await secondCdp.evaluate(listed)
              const wanted = listedRows.filter((row) => row.id === finished || row.id === running)
              return wanted.length === 2 ? wanted : null
            },
            30_000,
          ).catch(async (error) => {
            throw new Error(
              `${error.message} — the WAL witness above says the quit finished, and a conversation ` +
                `stays in the rail's one list. Rows: ${JSON.stringify(listedRows.map((row) => row.id))}`,
            )
          })

          // One list is the product's rule, not the run's: a row outside Conversations is a throw, never
          // a claim.
          const astray = rows.filter((row) => !row.inConversations)
          if (astray.length > 0) {
            throw new Error(
              `a conversation the quit left behind is outside the rail's Conversations list: ` +
                JSON.stringify(astray.map((row) => row.id)),
            )
          }

          const said = [
            asserted(
              `both conversations are rows of the rail's one Conversations list after the quit ` +
                `(${finished}, ${running})`,
            ),
            // The four rail claims (one word, two endings told apart, the hover, each word against the ledger)
            // concern words the rail does not draw.
            unasserted(
              '1–3, 5 · the rail tells the two endings apart before a press — D-017b took the ' +
                'rail’s ending words away (05 rule 5), so it says what each agent is doing and ' +
                'nothing about how its process stopped; opening either (one press, nothing ' +
                'started) draws its transcript, which does',
            ),
          ]

          // The ledger underneath, what a person reads once the conversation is opened. Read from a copy
          // (`queryDatabase`), never in place.
          const turns = JSON.parse(
            queryDatabase(
              dbPath,
              'SELECT session_id AS id, end_reason AS reason FROM turn ' +
                'WHERE closed_at IS NOT NULL ORDER BY session_id, ordinal',
            ) || '[]',
          )
          const reasonOf = (id) => turns.filter((row) => row.id === id).at(-1)?.reason ?? null
          // A quit mid-turn is recorded as `interrupted`: closing the handle makes the SDK return the
          // generator, the provider emits its own `turn` event with state `interrupted`, and `appendTx`
          // closes the turn on that before the finalizer's `terminate` runs.
          //
          // The assertion is the invariant, not one value: the control finished and the other did not,
          // whichever unfinished ending the provider produced. `ended` stays reachable where no `turn`
          // event arrives (a stream that dies), and `unknown` where the provider could not be confirmed
          // stopped.
          const UNFINISHED = ['failed', 'interrupted', 'ended', 'unknown']
          said.push(
            reasonOf(finished) === 'completed' && UNFINISHED.includes(reasonOf(running))
              ? asserted(
                  `4 · and the ledger says so too: the control's last turn is ` +
                    `"${reasonOf(finished)}" and the interrupted one's is "${reasonOf(running)}"`,
                )
              : unasserted(
                  `4 · the ledger recorded "${reasonOf(finished)}" and "${reasonOf(running)}" — ` +
                    'not the finished/unfinished pair this asserts',
                ),
          )
          return claims(...said)
        } finally {
          secondCdp?.close()
          second.stop()
        }
      } finally {
        ownCdp?.close()
        own.stop() // we launched it, we reap it (050) — a no-op if the quit already worked
        // Retained until the final spend scan; beginSmokeRun prunes the whole evidence run later.
      }
    })

  await step(
    '45 the reasoning menu offers the provider’s levels, not the three we wrote down (076)',
    async () => {
      // Not performed on the launcher. The subject is that the effort menu is built from what the provider
      // published rather than a typed list, read from `reasoning-effort-select`. That menu is drawn on the
      // front door from mount and is asserted there, so the step is not performed because it has not been
      // rewritten for this surface, not because its subject is gone.
      //
      // `live-effort-select` in the Controls tab asks the same on a live session, but its options come from
      // model catalogue rows matching the session's model, pooled across rows when the model is unset (a
      // union on the front door's Codex session), and `:disabled="ended || efforts.length === 0"` leaves it
      // dead when the provider named none. Asserting the provider's levels against a union would be a new
      // claim, so a successor step is still to be written.
      return notPerformed(
        'reasoning-effort-select and the Fine-tune fold were deleted by 417 (HO-022 §2); the ' +
          "drawer's live-effort-select asks the same question of a RUNNING session and answers " +
          "from a pooled catalogue union, which is a different claim from 076's",
      )
    },
  )

  await step('46 the cwd field is a folder chooser, and refuses at choose-time (076)', async () => {
    // Not performed: there is no cwd field on the front door. The subject was the choose-time
    // refusal, where a typed folder is checked by the same `checkSessionCwd` a launch runs, so a
    // person learns the path is refused before pressing send.
    //
    // The rule is not gone: the host's folder check and `resolveCwd` still enforce it at launch
    // (`runtime-host.ts`).
    return notPerformed(
      'cwd-input and cwd-choose were deleted by 417 (HO-022 §2), and the project sheet — the ' +
        'other surface that asked at choose-time — went with projects at D-016; the refusal is ' +
        'still enforced at the launch',
    )
  })

  await step('47 a message queued mid-turn waits, then sends as its own turn (077)', async () => {
    // Start an owned conversation, keep its first real Codex turn running while typing a second
    // message, then verify idle flushes the queued message automatically. This costs two turns and
    // tests provider timing that FakeRuntime cannot reproduce. Do not use whichever composer or
    // launcher a previous step left on screen.
    const queueCwd = join(SCRATCH, 'queue')
    mkdirSync(queueCwd, { recursive: true })
    // Run as a worker: as BroBot the conversation may delegate, which raises a `spawn_agent` card no
    // step answers. It would still be held when the count's turn ended, the queued message would
    // never go, and the step that reuses this conversation would find it frozen too. A worker counts
    // by itself.
    await placeSession(cdp, {
      forced:
        'cwd — the step plants for-the-agent.txt in it and drops it on the composer (234 §2) (+ profileId — a worker does its own work: 722)',
      provider: 'codex',
      profileId: await aWorkerIdentity(cdp),
      cwd: queueCwd,
      prompt: 'Count slowly from 1 to 40, one number per line.',
    })

    // The composer must accept typing while the turn runs.
    const midTurn = await waitFor('the composer to be typeable mid-turn', async () => {
      const seen = await cdp.evaluate(`
          const box = document.querySelector('[data-cy=prompt-input]')
          if (!box || box.disabled) return null
          const stop = document.querySelector('[data-cy=interrupt-session]')
          return stop ? { typeable: true } : null`)
      return seen
    })
    if (!midTurn.typeable) throw new Error('the composer was still locked during a live turn')

    /**
     * A file staged mid-turn with an empty box must still offer Queue / Interrupt-and-send. The
     * selector must not test `text.trim() !== ''` on its own: with a file staged and an empty box it
     * would offer neither control and fall to the plain stop button, though ⌘↵ sends the message.
     *
     * Done within this step because holding a real turn open is the hard part and costs no extra
     * model turn. The chip is detached again below, so the claims after it are about the same message.
     */
    const staged = join(queueCwd, 'for-the-agent.txt')
    writeFileSync(staged, 'something for the agent to look at\n')
    const overComposer = await cdp.evaluate(`
      const box = document.querySelector('[data-cy=prompt-input]')?.getBoundingClientRect()
      return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null`)
    if (!overComposer) throw new Error('the conversation has no composer to drop on')
    const dragged = {
      items: [{ mimeType: 'text/uri-list', data: `file://${staged}` }],
      files: [staged],
      dragOperationsMask: 1,
    }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, ...overComposer, data: dragged })
    }
    const attachedOnly = await waitFor(
      'both send outcomes to be offered for an ATTACHMENT with an empty box',
      async () =>
        await cdp.evaluate(`
          const chips = [...document.querySelectorAll('[data-cy=composer-attachments] li')]
          const box = document.querySelector('[data-cy=prompt-input]')
          if (chips.length !== 1 || (box?.value ?? '') !== '') return null
          return {
            chip: chips[0].innerText.replace(/\\s+/g, ' ').trim(),
            queue: Boolean(document.querySelector('[data-cy=queue-prompt]')),
            interruptSend: Boolean(document.querySelector('[data-cy=interrupt-send-prompt]')),
            stop: Boolean(document.querySelector('[data-cy=interrupt-session]')),
          }`),
      20_000,
    )
    await cdp.screenshot('busy-attachment-only-234')
    if (!attachedOnly.queue || !attachedOnly.interruptSend) {
      throw new Error(
        `a staged file with no words offered ${JSON.stringify(attachedOnly)} — 227 M4, live`,
      )
    }
    // …and the stop button stays beside them, as it does for words: while working, Stop is always there.
    if (!attachedOnly.stop) throw new Error('the stop button left when a file was staged mid-turn')
    // Detached again, so the queued message below is the one this step has always sent.
    await cdp.evaluate(CLICK('detach-file'))
    await waitFor(
      'the chip to come off again',
      async () =>
        await cdp.evaluate(
          `return document.querySelectorAll('[data-cy=composer-attachments] li').length === 0`,
        ),
    )

    await cdp.evaluate(`
      const box = document.querySelector('[data-cy=prompt-input]')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(box, 'Now say only the word PINEAPPLE.')
      box.dispatchEvent(new Event('input', { bubbles: true }))
      return true`)

    // Both outcomes must be on screen at once, so the choice is obvious at the moment of pressing; a
    // run where only one appeared would mean the other is reachable solely by knowing a chord.
    await waitFor(
      'both send outcomes to be offered',
      async () =>
        await cdp.evaluate(`
          return Boolean(document.querySelector('[data-cy=queue-prompt]')) &&
                 Boolean(document.querySelector('[data-cy=interrupt-send-prompt]'))`),
    )
    await cdp.screenshot('composer-two-outcomes')

    await cdp.evaluate(`document.querySelector('[data-cy=queue-prompt]').click(); return true`)

    // Queued and SAYING so — not rendered as a sent turn. This is the transcript half of §3.
    const waiting = await waitFor('the queued bubble', async () =>
      cdp.evaluate(`
          const entry = document.querySelector('[data-cy=queued-entry]')
          if (!entry) return null
          return {
            state: entry.querySelector('[data-cy=queued-state]')?.textContent?.trim() ?? '',
            cancellable: Boolean(entry.querySelector('[data-cy=cancel-queued]')),
          }`),
    )
    if (!/not sent/.test(waiting.state)) {
      throw new Error(`the queued bubble said "${waiting.state}" — it must say it is NOT sent`)
    }
    if (!waiting.cancellable) throw new Error('a waiting message offered no way to take it back')
    await cdp.screenshot('message-queued')

    // …and then the turn ends on the provider's own schedule and the message goes, as its OWN turn.
    // The queued bubble must be gone: it became a user bubble, and the same text on screen twice
    // would be the placeholder outliving its purpose.
    const sent = await waitFor(
      'the queued message to be sent when the turn ended',
      async () =>
        await cdp.evaluate(`
            const bubbles = [...document.querySelectorAll('[data-cy=user-message]')]
              .map((el) => el.textContent.trim())
            const stillQueued = Boolean(document.querySelector('[data-cy=queued-entry]'))
            const landed = bubbles.some((text) => text.includes('PINEAPPLE'))
            return landed && !stillQueued ? { bubbles: bubbles.length } : null`),
      180_000,
    )
    await cdp.screenshot('queued-message-sent')
    // Per-claim: `queue-prompt` and `interrupt-send-prompt` are the two controls removed on a
    // superseded sign-in, so this run is the live paired positive that they are still there on an
    // ordinary conversation. A single "queued while working" sentence could not carry that.
    return claims(
      asserted(
        `1 · the composer accepted typing WHILE a real turn ran — 077's premise, and the one thing ` +
          `no fake can settle, because the field used to lock the moment a turn started`,
      ),
      asserted(
        `2 · BOTH send outcomes were offered at once (queue-prompt · interrupt-send-prompt). ` +
          `⛔ 219's LIVE PAIRED POSITIVE: those two are the controls a superseded sign-in now takes ` +
          `away, and this proves they are present and pressable when the sign-in is current`,
      ),
      asserted(
        `3 · ⛔ **234 §2, live**: a file dropped mid-turn with an EMPTY box (chip: ` +
          `"${attachedOnly.chip}") offered BOTH send outcomes and kept the stop button beside them. ` +
          `Before this dispatch the selector required words of its own, so the app offered nothing ` +
          `at all for a message 221 made legal and ⌘↵ sent perfectly well`,
      ),
      asserted(
        `4 · the queued bubble said it was NOT sent ("${waiting.state}") and offered a way to take ` +
          `it back — queued is a state, not a sent turn wearing a label`,
      ),
      asserted(
        `5 · the turn ended on the provider's own schedule and the queued message went as its OWN ` +
          `turn — ${sent.bubbles} user turns, and the queued bubble was gone rather than duplicated`,
      ),
      unasserted(
        `6 · ⛔ 219's NEGATIVE half — the same two controls disappearing, and Send going dark, on a ` +
          `superseded sign-in. It cannot be driven from a live step at all: signInSuperseded is ` +
          `latched inside the Claude adapter by checkSignIn, which compares the credential ` +
          `fingerprint injected at launch against a fresh 'security find-generic-password' read — ` +
          `so reaching it means CHANGING the machine's shared Claude Keychain item mid-run. That ` +
          `item is one 8-hour token every Claude client on this machine holds, including whatever ` +
          `is running this smoke, and this app has no test hook that fakes it. Covered in real ` +
          `Chromium by dom/send-gate.dom.test.ts, and against the host by sign-in-supersede.test.ts`,
      ),
    )
  })

  await step('48 interrupt-and-send stops the turn and takes the new message (077)', async () => {
    // `sendInterrupting` composes `interrupt()` → wait for idle → `send`; the ask is bounded at the
    // host's interrupt wait (2 s) and the wait for idle at 5 s. Whether a real provider terminalizes
    // inside that bound under load is empirical; `FakeRuntime` terminalizes immediately because it
    // is told to.
    //
    // Costs one turn, deliberately abandoned part-way. Asserted: the turn closes as `interrupted` in
    // the app's row and in Codex's own rollout, and the replacement message becomes a turn of its own.
    //
    // The press waits, bounded, until this turn's reply is visibly streaming (an `assistant-message`
    // block past the ones on screen before Send, drawn `data-streaming=true` by `AssistantMessage.vue`
    // on the fold's first `assistant_delta`), and the count is to 200 so a stream is still there to
    // interrupt. Pressing as soon as `interrupt-session` appears (33 to 213 ms after Send) lands
    // before anything has streamed, and Codex may then never act on the interrupt. That early path
    // is reachable by a person; the Codex adapter re-sending the interrupt at `turn/started` is the
    // product half and not this step's subject.
    //
    // Wait for the composer to be idle first: the previous step returns when its queued message
    // becomes a user bubble, which is when that turn starts. A busy composer with text renders
    // `queue-prompt` and `interrupt-send-prompt` and no `send-prompt`, so a `?.click()` would be a
    // silent no-op. `CLICK` throws on a missing selector; if the composer is not idle by now, say so.
    await waitFor(
      'the previous turn to finish, so this one can be sent',
      async () =>
        await cdp.evaluate(`return Boolean(document.querySelector('[data-cy=send-prompt]'))`),
      TURN_BUDGET_MS,
    )
    // To 200: content streamed for only about 1.9 s of a count to 60, and the press below waits for the
    // stream. These words also find this turn in Codex's rollout at the end.
    const counting = 'Count slowly from 1 to 200, one number per line.'
    // The reply blocks already on screen, counted before Send, so the stream waited for below is
    // this turn's own.
    const blocksBefore = await cdp.evaluate(
      `return document.querySelectorAll('[data-cy=assistant-message]').length`,
    )
    await cdp.evaluate(SET_VALUE('prompt-input', counting))
    await cdp.evaluate(CLICK('send-prompt'))

    await waitFor(
      'the turn to be running',
      async () =>
        await cdp.evaluate(`return Boolean(document.querySelector('[data-cy=interrupt-session]'))`),
    )

    // Then its reply streaming, which is what "mid-stream" means. The stop button is the app's
    // state, drawn when the send is accepted, possibly before the provider's turn runs; a streaming
    // block is the provider's words arriving. Bounded by the turn's own budget; a turn that ends
    // before any reply was seen streaming is the named throw below, not a timeout.
    //
    // A turn that ends first is not a red: both "the turn ended before the interrupt" throws mean the
    // provider finished before it could be cut short, so nothing was measured. They leave as NOT
    // ASSERTED.
    const endedFirst = (error) =>
      error instanceof Error && error.message.includes('the turn ended before the interrupt')
    const nothingToInterrupt = (error) =>
      notAsserted(
        `${error.message} — the provider finished its reply before it could be cut short, so ` +
          'nothing was interrupted and nothing here was measured',
      )
    try {
      await waitFor(
        "this turn's reply to be streaming, so the interrupt lands mid-stream",
        async () =>
          await cdp.evaluate(`
          if (document.querySelector('[data-cy=send-prompt]')) {
            throw new Error('the turn ended before the interrupt — it finished before any of its reply was seen streaming')
          }
          return [...document.querySelectorAll('[data-cy=assistant-message]')]
            .slice(${blocksBefore})
            .some((el) => el.dataset.streaming === 'true')`),
        TURN_BUDGET_MS,
      )
    } catch (error) {
      if (endedFirst(error)) return nothingToInterrupt(error)
      throw error
    }

    // Typed and clicked in two evaluates, because the button does not exist in the first:
    // `interrupt-send-prompt` is rendered by `v-if="state === 'busy' && text.trim() !== ''"`, so it
    // appears as a result of the input event on Vue's next tick, and a synchronous click in the same
    // block lands one render too early.
    await cdp.evaluate(SET_VALUE('prompt-input', 'Stop. Say only the word APRICOT.'))
    try {
      await waitFor(
        'the two send outcomes to be offered mid-turn',
        async () =>
          await cdp.evaluate(`
          if (document.querySelector('[data-cy=send-prompt]')) {
            // The composer went idle: the turn finished before we could interrupt it, so there is
            // nothing to cut short and this run proves nothing either way. Named rather than left
            // to time out as "the button is missing", which would read as a UI regression.
            throw new Error('the turn ended before the interrupt — nothing was left to interrupt')
          }
          return Boolean(document.querySelector('[data-cy=queue-prompt]')) &&
                 Boolean(document.querySelector('[data-cy=interrupt-send-prompt]'))`),
        15_000,
      )
    } catch (error) {
      if (endedFirst(error)) return nothingToInterrupt(error)
      throw error
    }
    await cdp.evaluate(CLICK('interrupt-send-prompt'))

    const after = await waitFor(
      'the interrupted turn and the replacement message',
      async () =>
        await cdp.evaluate(`
            const bubbles = [...document.querySelectorAll('[data-cy=user-message]')]
              .map((el) => el.textContent.trim())
            const landed = bubbles.some((text) => text.includes('APRICOT'))
            // Nothing may be left claiming to wait: interrupt-and-send does not queue.
            const stillQueued = Boolean(document.querySelector('[data-cy=queued-entry]'))
            return landed && !stillQueued ? { bubbles: bubbles.length } : null`),
      120_000,
    )
    await cdp.screenshot('interrupt-and-send')

    // The turn table is where the app's "it closed as interrupted" is a fact rather than an
    // impression, read from the ledger rather than the chat, which shows outcomes and not states.
    // The row is Codex's word, so a turn Codex finished is not found here and the step goes red on
    // it; the rollout claim below reads the same fact off Codex's own file.
    //
    // The query must be scoped to this turn: `inspectInterruptedTurn` is unscoped and ordered by an
    // ordinal that counts turns within a session, so it could not answer for this turn.
    const mine = await cdp.evaluate(
      `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
    )
    // The row is written by `appendTx` when the `turn` event lands, before the replacement message
    // this step already waited for; but the ledger is a different process's write, so it is waited
    // for, and a timeout says which half failed.
    const turnNote = mine
      ? await waitFor(
          `the interrupted turn of ${mine} to reach the ledger`,
          async () => {
            try {
              return inspectInterruptedTurn(mine)
            } catch {
              return null // not there yet — the only retryable outcome
            }
          },
          15_000,
        )
      : null
    // What Codex did with the turn: its own rollout, where `turn_aborted` and `task_complete` are the
    // provider's words, not the app's. A `task_complete` for this turn is red whatever the row says.
    // Waited for, bounded, because Codex appends while this reads.
    let providerClaim
    const provider = mine ? codexRolloutOf(mine) : null
    if (provider === null) {
      providerClaim = unasserted(
        'what Codex did with the turn — no active conversation on the rail to key the query on',
      )
    } else if ('unread' in provider) {
      providerClaim = unasserted(`what Codex did with the turn — ${provider.unread}`)
    } else {
      if (statSync(provider.rollout).size > 16 * 1024 * 1024) {
        throw new Error(`the rollout ${provider.rollout} is past the 16 MiB this step reads`)
      }
      let ending = null
      const verdict = await waitFor(
        `Codex's own rollout to record how the interrupted turn of ${mine} ended`,
        async () => {
          ending = rolloutTurnEnding(readFileSync(provider.rollout, 'utf8'), counting)
          return providerInterruptVerdict(ending)
        },
        15_000,
        250,
      ).catch((error) => {
        throw new Error(`${error.message} — the rollout read as ${JSON.stringify(ending)}`)
      })
      if (!verdict.ok) throw new Error(verdict.why)
      providerClaim = asserted(
        `Codex's own rollout (thread ${provider.thread}): turn ${verdict.turnId} ended ` +
          'turn_aborted "interrupted", with no task_complete',
      )
    }
    return claims(
      asserted(`interrupted and replaced · ${after.bubbles} user turns`),
      !mine
        ? // Not a failure of the app: the rail carries no active row to read an id from, so the
          // ledger claim has nothing to be about. Named rather than skipped silently.
          unasserted('the ledger row — no active conversation on the rail to key the query on')
        : TURN_ROW_UNREAD.includes(turnNote)
          ? unasserted(`this session's own turn row — ${turnNote}`)
          : asserted(`this session's own turn row: ${turnNote}`),
      providerClaim,
    )
  })
}
