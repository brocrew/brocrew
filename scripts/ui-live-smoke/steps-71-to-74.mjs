/**
 * UI live smoke steps 71 to 74: answering from one place, an unsent launch, one failure told once,
 * and detached work.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { claims, asserted, unasserted, notPerformed } from '../lib/smoke-verdicts.mjs'
import { SCRATCH, CHEAP_CLAUDE, EVIDENCE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { CLICK } from './page-scripts.mjs'
import {
  clickWhenReady,
  ensureHistoryAvailable,
  recordedEventsOf,
  ledgerReach,
} from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function stepsFrom71To74({ placeSession, cdp, snapshot, watchTurn }) {
  await step(
    '71 three conversations, two of them frozen, answered from ONE place (205 §4)',
    async () => {
      // Use three conversations: a permission wait, a question wait and a quiet control. Require
      // the overview's six facts to be drawn, exclude the control from attention, and answer
      // exactly one wait while the other remains pending. This proves routing follows the pressed
      // row rather than the last conversation on screen.
      const cwd = join(SCRATCH, 'needs-you')
      mkdirSync(cwd, { recursive: true })
      const target = join(cwd, 'allowed.txt')

      // 1 · a conversation frozen on a permission; first, so it is also the oldest, the queue's order.
      await placeSession(cdp, {
        forced: 'cwd — the rows are matched by the folder "needs-you" (+ provider: claude, model)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        prompt:
          `Create a file at the absolute path ${target} containing exactly OK using a single ` +
          `file write. Do not read it back or run any command to verify it. Then stop.`,
      })
      await waitFor(
        'the first conversation to freeze on a permission',
        async () => ((await snapshot()).openCards.length > 0 ? true : null),
        120_000,
      )

      // 2 · a conversation frozen on a QUESTION, in the same folder, on its own thread.
      await placeSession(cdp, {
        forced: 'cwd — the folder "needs-you" matches the rows (+ claude, model, autoApprove)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt:
          'Use the AskUserQuestion tool to ask me whether to answer GREEN or BLUE. Do not guess ' +
          'and do not proceed until I answer.',
      })
      await waitFor(
        'the second conversation to freeze on a question',
        async () =>
          (await cdp.evaluate(
            `return document.querySelectorAll('[data-cy=user-input-card]').length > 0`,
          ))
            ? true
            : null,
        120_000,
      )

      // 3 · the control: a conversation that needs nothing at all.
      await placeSession(cdp, {
        forced: 'cwd — the folder "needs-you" matches the rows (+ claude, model, autoApprove)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: 'Reply with the single word QUIET and stop. Do not use any tool.',
      })
      await waitFor(
        'the third conversation to finish without needing anything',
        async () => ((await snapshot()).status === 'idle' ? true : null),
        120_000,
      )

      // The queue has its own destination.
      await clickWhenReady(cdp, 'rail-waiting')
      // A question is in the Questions list and a permission in the Approvals list: the reading opens
      // each pill in turn, Approvals last so a press on a permission finds it drawn, and reads that
      // list's rows in the order they stand on screen.
      const READ_QUEUE = `
        const surface = document.querySelector('[data-cy=waiting-on-you]') ? 'waiting' : (document.querySelector('[data-cy=conversation-pane]') ? 'conversation' : 'other')
        const read = async (pill) => {
          const tab = document.querySelector('[data-cy=waiting-pill-' + pill + ']')
          tab?.click()
          await new Promise((done) => setTimeout(done, 120))
          // Anything that arrived while the list was open waits behind "N new": draw it too.
          const held = document.querySelector('[data-cy=waiting-show-new]')
          if (held) { held.click(); await new Promise((done) => setTimeout(done, 120)) }
          const list = document.querySelector('[data-cy=waiting-list-' + pill + ']')
          // Every card the list draws, of every kind, in the order a person reads and tabs through.
          const cards = [...(list?.querySelectorAll('.one-card') ?? [])]
          const rows = [...(list?.querySelectorAll('[data-cy^=attention-request-], [data-cy^=persons-queue-row-]') ?? [])]
          return {
            open: tab?.getAttribute('aria-selected') === 'true',
            live: rows.filter((one) => one.dataset.cy.startsWith('attention-request-')),
            present: Boolean(list?.querySelector('[data-cy=attention-live]')),
            // When each card began waiting, as its own row says, in drawn order; '' has no clock.
            ages: cards.map((one) => one.dataset.at),
            // The cards a person still owes: a request decided here stays drawn, and is not owed.
            owed: cards.filter((one) => !one.querySelector('.settled')).length,
          }
        }
        const questions = await read('questions')
        const approvals = await read('approvals')
        const rows = [...questions.live, ...approvals.live]
        const count = (pill) => Number(document.querySelector('[data-cy=waiting-pill-count-' + pill + ']')?.textContent.trim() || 0)
        return {
          // What surface is actually up — a click that did not navigate is the first thing to rule out.
          surface,
          opened: questions.open && approvals.open,
          lists: { questions: questions.ages, approvals: approvals.ages },
          // Each of the two lists read here: what its pill counts, and the owed cards drawn under it.
          counted: { questions: count('questions'), approvals: count('approvals') },
          owedIn: { questions: questions.owed, approvals: approvals.owed },
          intro: document.querySelector('[data-cy=waiting-intro]')?.textContent.trim() ?? '',
          present: approvals.present || questions.present,
          clear: Boolean(document.querySelector('[data-cy=waiting-list-none]')),
          // 203's rail count, read beside it: if the rail says 2 and the queue says 0, the projection
          // is fine and the SURFACE is the problem — and the other way round narrows it just as hard.
          // ⚑ 2026-10-01 · one badge per rail section (BroBot's, the other agents'), read as N+M.
          railRows: [...document.querySelectorAll('[data-cy^=rail-needs-you-]')].map((badge) => badge.textContent.trim()).join('+') || null,
          // Every pill's count, added: the number the rail's badge says too.
          stat: String(['questions', 'todo', 'approvals', 'work', 'reply'].reduce((sum, pill) => sum + count(pill), 0)),
          badge: document.querySelector('[data-cy=waiting-badge]')?.textContent.trim() ?? null,
          wired: document.querySelector('[data-cy=waiting-on-you]')?.dataset.wired ?? null,
          rows: rows.map((row) => ({
            cy: row.dataset.cy,
            kind: row.dataset.kind,
            list: row.closest('[data-cy^=waiting-list-]')?.dataset.cy ?? '',
            where: row.querySelector('[data-cy=attention-where]')?.textContent.trim() ?? '',
            standing: row.querySelector('[data-cy=attention-standing]')?.textContent.trim() ?? '',
            asked: row.querySelector('[data-cy=attention-asked]')?.textContent.trim() ?? '',
            scope: row.querySelector('[data-cy=attention-scope]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
            age: row.querySelector('[data-cy=attention-age]')?.textContent.trim() ?? '',
            decisions: [...row.querySelectorAll('[data-cy^=attention-decide-]')].map((b) => b.textContent.trim()),
          })),
        }`
      // The last reading is kept and reported on timeout.
      // Scoped to this step's folder: earlier steps leave many sessions and requests alive, and the
      // queue lists all of them.
      let last = null
      const mineOf = (seen) => seen.rows.filter((row) => row.where === 'needs-you')
      // The five pills, the rail's badge and the intro say one number, read against the whole panel
      // rather than this step's share: earlier steps leave rows of every kind waiting. And each pill
      // read here counts exactly the cards drawn under it that a person still owes, of any kind.
      const countsAgree = (seen, when) => {
        const stated = Number(seen.stat)
        const introSays = Number(seen.intro.match(/^(\d+) things? needs? you\.$/)?.[1])
        if (Number(seen.badge) !== stated || introSays !== stated) {
          throw new Error(
            `${when}, the counts disagree: pills ${seen.stat}, rail "${seen.badge}", intro "${seen.intro}"`,
          )
        }
        for (const list of ['questions', 'approvals']) {
          if (seen.counted[list] !== seen.owedIn[list]) {
            throw new Error(
              `${when}, the ${list} pill says ${seen.counted[list]} over ${seen.owedIn[list]} owed card(s) drawn`,
            )
          }
        }
      }
      const queue = await waitFor(
        'the overview to list both of THIS step’s frozen conversations',
        async () => {
          last = await cdp.evaluate(READ_QUEUE)
          return mineOf(last).length === 2 ? last : null
        },
        30_000,
      ).catch((error) => {
        throw new Error(
          `${error.message} — last reading: surface=${last?.surface ?? '(none)'} ` +
            `queue=${last?.present === true ? 'mounted' : 'ABSENT'} ` +
            `stat="${last?.stat ?? ''}" rail="${last?.badge ?? ''}" ` +
            `rows=${last?.rows.length ?? '?'} (mine ${last ? mineOf(last).length : '?'}) ` +
            `clear=${last?.clear ?? '?'} railRows=${last?.railRows ?? '?'}`,
        )
      })
      await cdp.screenshot('needs-you-overview-205')

      if (queue.wired !== 'true') {
        throw new Error(`the queue does not claim to be wired: ${queue.wired}`)
      }

      // Home may not say the app is quiet while the queue beside it needs an answer: it once read
      // "Everything is quiet · ALL CAUGHT UP · 0 decisions · safe to close the app" in the biggest
      // type on the same screen as "1 item". This is the only step that opens Home with a live
      // queue, so the claim lives here.
      //
      // The digest is one destination over, and the rail carries both counts and is on screen the
      // whole time, which keeps the two claims adjacent: a person can still see both at once.
      await clickWhenReady(cdp, 'rail-away')
      const calm = await cdp.evaluate(`
        const page = document.querySelector('[data-cy=recent-activity]')
        return {
          present: Boolean(page),
          words: page ? page.textContent.replace(/\\s+/g, ' ').trim() : '',
          // ⛔ **The queue's badge, read from the digest's own screen.** It is the rail's, so it is
          // drawn on both — and it is what makes the negatives below a claim about one moment.
          waitingBadge: document.querySelector('[data-cy=waiting-badge]')?.textContent.trim() ?? null,
        }`)
      // The page must still be there: a vanished page would satisfy every negative below.
      if (!calm.present) {
        throw new Error(
          'Recent activity is not on screen — 211 §2 scoped its words, it did not hide it',
        )
      }
      if (calm.waitingBadge === null) {
        throw new Error(
          `the rail's Waiting badge is blank while ${queue.rows.length} row(s) are waiting — ` +
            'a person on the digest would be told nothing needs them',
        )
      }
      const claimed = ['Everything is quiet', 'All caught up', 'safe to close the app'].filter(
        (phrase) => calm.words.includes(phrase),
      )
      if (claimed.length > 0) {
        throw new Error(
          `Recent activity claims "${claimed.join('", "')}" while the rail beside it badges ` +
            `${calm.waitingBadge} waiting — two primary claims a person sees at once, and the one ` +
            'in the biggest type is wrong',
        )
      }

      // Two conversations sharing a profile and a folder must be tellable apart. This is the only
      // step that stands up three in one folder on one profile, so the rail rows can be compared
      // here. Read off the rail.
      const rail = await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy^=open-session-]')]
          .map((row) => ({
            folder: row.querySelector('strong')?.textContent.trim() ?? '',
            opening: row.querySelector('small.opening')?.textContent.trim() ?? '',
            text: row.textContent.replace(/\\s+/g, ' ').trim(),
          }))
          .filter((row) => row.folder === 'needs-you')`)
      const railTexts = new Set(rail.map((row) => row.text))
      const mine = mineOf(queue)
      countsAgree(queue, 'before the answer')
      // Each of mine is in its own list: the question under Questions, the permission under Approvals.
      const filed = mine.map((row) => `${row.kind}:${row.list}`).sort()
      if (filed.join(',') !== 'permission:waiting-list-approvals,question:waiting-list-questions') {
        throw new Error(`expected each row in its own list: got ${filed.join(', ')}`)
      }
      // Within each list every kind of card stands oldest first by its own row's time, in the order
      // it is drawn and tabbed through; a card with no clock comes after every card with one.
      if (!queue.opened) throw new Error('a Waiting on you pill did not open its list')
      for (const [list, ages] of Object.entries(queue.lists)) {
        const dated = ages.map((age) => (age === '' ? Infinity : Number(age)))
        if (dated.some((age, i) => Number.isNaN(age) || (i > 0 && age < dated[i - 1]))) {
          throw new Error(`the ${list} list is not oldest first: ${ages.join(', ')}`)
        }
      }
      // The third conversation is not here: the control that makes every count above mean something.
      for (const row of mine) {
        for (const [what, value] of Object.entries({
          where: row.where,
          standing: row.standing,
          asked: row.asked,
          age: row.age,
        })) {
          if (value === '') throw new Error(`${row.cy} shows no ${what} — 195 H3 names all six`)
        }
        if (row.decisions.length === 0) {
          throw new Error(`${row.cy} offers no decision at all, which is 195 H3's "answer control"`)
        }
      }
      const permission = mine.find((row) => row.kind === 'permission')
      if (!permission.scope.includes(cwd) && permission.scope === '') {
        throw new Error('the permission row discloses no scope at all (071)')
      }

      // 4 · answer from here. The permission row's first decision is Allow.
      // Go back to Waiting on you first: AttentionQueue mounts only on the waiting surface, so
      // without it the row is not in the document and the press throws on null. `before` is read
      // after coming back, so the exactly-one check compares two readings one press apart.
      await clickWhenReady(cdp, 'rail-waiting')
      const answered = permission.cy
      const back = await waitFor(
        'the permission row back on Waiting on you',
        async () => {
          const seen = await cdp.evaluate(READ_QUEUE)
          return seen.rows.some((row) => row.cy === answered) ? seen : null
        },
        30_000,
      )
      await cdp.evaluate(
        `document.querySelector('[data-cy="${answered}"] [data-cy^=attention-decide-]').click()`,
      )
      const before = back.rows.length
      const after = await waitFor(
        'the answered row to leave the queue',
        async () => {
          const seen = await cdp.evaluate(READ_QUEUE)
          return mineOf(seen).length === 1 ? seen : null
        },
        60_000,
      )
      const left = mineOf(after)
      // Exactly one, and it is the one that was not pressed: the question is still frozen and its row
      // still says so. An answer that settled both would be the wrong-conversation bug.
      if (left[0].kind !== 'question') {
        throw new Error(`the remaining row is not the question: ${left[0].kind}`)
      }
      // And exactly one left the whole list: answering one conversation must not settle another.
      if (after.rows.length !== before - 1) {
        throw new Error(
          `answering one row changed the list by ${before - after.rows.length}: ${before} → ${after.rows.length}`,
        )
      }
      countsAgree(after, 'after the answer')
      // ...and the conversation the overview allowed did the work.
      await waitFor(
        'the file the overview authorized',
        async () => (existsSync(target) ? true : null),
        90_000,
      )

      return claims(
        asserted(
          `1 · 3 conversations, 2 frozen (${filed.join(' + ')}), 1 quiet and absent from the queue · ` +
            `six facts on every row (e.g. "${permission.asked}" · ${permission.age} · ` +
            `[${permission.decisions.join(', ')}]) · answered MINE from Waiting on you → ${before} rows became ` +
            `${after.rows.length}, rail "${after.badge}", and allowed.txt was written · ` +
            `⚑ the queue held ${before} row(s) in total at this point in the run, which is what it ` +
            `does at scale rather than what it is argued to do`,
        ),
        // Unconditional: the card has no calm branch, the three phrases are not in its source in any
        // state, and the hard negative above runs on every run. The headline is carried into the
        // sentence so the run records which words were on screen.
        asserted(
          `2 · Waiting on you listed ${queue.rows.length} row(s) and Recent activity ` +
            `claimed none of "everything is quiet" / "all caught up" / "safe to close the app"`,
        ),
        rail.length >= 2
          ? railTexts.size === rail.length
            ? asserted(
                `3 · ${rail.length} conversations share the profile AND the folder "needs-you" and ` +
                  `no two rail rows read alike — e.g. "${rail[0].opening.slice(0, 48)}" beside ` +
                  `"${rail[1].opening.slice(0, 48)}"`,
              )
            : unasserted(
                `3 · ${rail.length} rows in "needs-you" and only ${railTexts.size} distinct ` +
                  `reading(s) — two conversations on this rail are indistinguishable, which is ` +
                  `210 finding 4 exactly`,
              )
          : unasserted(
              `3 · only ${rail.length} row(s) for "needs-you" were on the rail when it was read, so ` +
                `nothing here compares two conversations that share a profile and a folder`,
            ),
      )
    },
  )

  await step(
    '72 an unsent launch survives leaving the page — provider, profile, folder AND prompt (211 §1)',
    async () => {
      // NOT PERFORMED: there is no unsent launch draft to survive until a surface can place a session again.
      // The prompt's own survival is covered in `apps/desktop/test/composer.render.test.ts`; a live step
      // asserting it alone would report a quarter of a claim under the whole claim's name.
      return notPerformed(
        'the launcher draft (provider, profile, folder) and lib/launch-draft.ts were deleted by ' +
          '417 (HO-022 §2); three of the four fields 211 §1 is about have no control and no ' +
          "stored draft, and the fourth — the prompt — is RuntimeScreen's drafts book, covered " +
          'by shouldRestoreDraft in composer.render.test.ts',
      )
    },
  )

  await step(
    '73 one failure, told once — a rejected model reads as a cause and a receipt (246 §1)',
    async () => {
      // Unsupported Codex model, one plain prompt: the conversation stacked a provider warning, the
      // raw HTTP error, `turn failed:` followed by the same raw text again, and a final `turn failed`
      // receipt, making the user read the same machine error twice before the ending.
      //
      // The assertion is a count of how many times the same machine text appears; waiting for
      // `failed` to appear somewhere would have passed on the day this was filed.
      //
      // It costs nothing: the provider rejects the request before a token is metered (0 recorded
      // tokens, $0.00000000).
      //
      // This step may not decide the failure's shape for the app. The cause text is read out of the
      // app's own durable ledger and then looked for on screen, so a provider that changes its
      // wording changes nothing about what is checked.
      const cwd = join(SCRATCH, 'one-failure')
      mkdirSync(cwd, { recursive: true })
      // Not a real model, and deliberately not a plausible one: a name that could be routed would
      // make this step depend on the provider's catalogue.
      const MODEL = 'brobot-246-no-such-model'
      const before = await placeSession(cdp, {
        forced: 'model — the rejected name must be what turn 1 runs on',
        provider: 'codex',
        cwd,
        model: MODEL,
        prompt: 'Reply with exactly OK.',
      })
      // Explicit: `assertHistoryAvailable` refuses to wait on a drawer that is off Events.
      await ensureHistoryAvailable(cdp)
      const turn = await watchTurn(before, 'allow')
      await cdp.screenshot('one-failure')

      const sessionId = await cdp.evaluate(
        `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
      )
      // Checked before it is spliced into SQL below: `queryDatabase` takes a statement, not
      // parameters, and an id read off the DOM is a value this file did not choose.
      if (!sessionId || !/^[\w-]{1,64}$/.test(sessionId)) {
        throw new Error(`no usable conversation id after the failed turn: ${String(sessionId)}`)
      }

      // What a person reads: every notice in the conversation, in order, whole.
      // Read after the transcript stops moving: the conversation ends one line after the failure, and
      // an early sample counts a notice that has not landed as absent.
      const READ_NOTICES = `
        const t = document.querySelector('[data-cy=transcript]')
        if (!t) return null
        return [...t.querySelectorAll('[data-cy=notice-warn], [data-cy=notice-error], [data-cy=notice-info]')]
          .map((el) => (el.querySelector('.what')?.textContent ?? '').trim())`
      let settled = null
      const notices = await waitFor(
        'the transcript to settle after the failed turn',
        async () => {
          const now = await cdp.evaluate(READ_NOTICES)
          if (now === null) return null
          const same = settled && JSON.stringify(now) === JSON.stringify(settled)
          settled = now
          return same ? now : null
        },
        30_000,
        300,
      )

      // The ledger, read after the screen settled so the two describe the same moment. The events
      // are read, not asserted away, and the cause text comes from the app's own bytes rather than a
      // guess in this file.
      const dbPath = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
      const stored = JSON.parse(
        queryDatabase(
          dbPath,
          'SELECT ordinal, type, payload FROM events WHERE session_id = ' +
            `'${sessionId}' ORDER BY ordinal`,
        ) || '[]',
      )
      const errors = stored
        .filter((row) => row.type === 'error')
        .map((row) => JSON.parse(row.payload).message)
      const endings = stored
        .filter((row) => row.type === 'turn')
        .map((row) => JSON.parse(row.payload).state)
      // The turn's own terminal message, which both adapters build as `turn failed: <detail>`. This
      // is a fourth copy of that prefix because this file cannot import the renderer's module;
      // `provider-error.test.ts` keeps the app's copy honest against the producers'.
      const terminal = errors.find((message) => message.startsWith('turn failed: '))
      const cause = terminal ? terminal.slice('turn failed: '.length) : null

      const said = []

      if (!endings.includes('failed')) {
        // Named as a provider outcome, not thrown as an app defect: the app cannot make a request fail,
        // and if Codex routes this name somewhere instead of rejecting it there is no failure to
        // narrate. The control is the ending itself, printed, so the absence is a fact.
        return claims(
          unasserted(
            `the provider did not fail the turn (endings: ${endings.join(', ') || 'none'}), so ` +
              'there was no failure to narrate and the count 246 §1 is about could not be taken',
          ),
        )
      }

      // 1 · The count: how many of the lines a person reads carry the provider's machine text. The
      // ruling is one plain-language cause and one receipt; the renderer answers with the sentence
      // inside the envelope, so the envelope itself may appear no more than once even when it cannot
      // be unwrapped.
      const carrying = cause === null ? [] : notices.filter((line) => line.includes(cause))
      said.push(
        cause === null
          ? unasserted(
              '1 · the ledger holds no `turn failed:` message for this turn, so there is no ' +
                'machine text to count occurrences of',
            )
          : carrying.length <= 1
            ? asserted(
                `1 · the provider's machine text (${cause.length} chars) appears ` +
                  `${carrying.length} time(s) in what a person reads, across ${notices.length} ` +
                  'notice(s) — 244 read it twice',
              )
            : unasserted(
                `1 · the provider's machine text appears ${carrying.length} times in the ` +
                  `conversation: ${carrying.map((line) => JSON.stringify(line.slice(0, 120))).join(' · ')}`,
              ),
      )
      if (cause !== null && carrying.length > 1) {
        throw new Error(
          `one failure, told ${carrying.length} times: the same ${cause.length}-char machine text ` +
            `is on screen ${carrying.length} times before the ending is stated (246 §1). ` +
            `Notices: ${notices.map((line) => JSON.stringify(line.slice(0, 90))).join(' · ')}`,
        )
      }

      // 2 · One receipt, and it is still there: the ruling asks for a durable `failed` receipt, so
      // collapsing the duplicate must not collapse the ending with it.
      const receipts = notices.filter((line) => line.startsWith('turn failed'))
      said.push(
        receipts.length === 1
          ? asserted(`2 · the ending is stated exactly once ("${receipts[0]}")`)
          : unasserted(
              `2 · the conversation states the ending ${receipts.length} time(s): ` +
                `${receipts.join(' · ') || 'not at all'}`,
            ),
      )

      // 3 · No envelope reaches the reader: the machine text belongs in the log and the ledger, and
      // the notice row is a one-line hairline with `text-overflow: ellipsis` that cannot show a JSON
      // object.
      const enveloped = notices.filter((line) => line.includes('{"') || line.includes('": "'))
      said.push(
        enveloped.length === 0
          ? asserted(
              `3 · none of the ${notices.length} notices is a machine envelope — what is on screen ` +
                'is sentences',
            )
          : unasserted(
              `3 · ${enveloped.length} notice(s) still carry a JSON envelope: ` +
                enveloped.map((line) => JSON.stringify(line.slice(0, 120))).join(' · '),
            ),
      )

      // 4 · The record is untouched, which stops claims 1-3 being satisfiable by an app that stopped
      // recording things. The ledger's error events are not to be changed.
      said.push(
        errors.length >= 2 && stored.length > 0
          ? asserted(
              `4 · the durable ledger still holds every account of it — ${errors.length} error ` +
                `event(s) and ${endings.length} turn ending(s) across ${stored.length} events`,
            )
          : unasserted(
              `4 · the ledger holds ${errors.length} error event(s), which is fewer than the ` +
                'separate accounts 244 recorded — this step cannot tell a collapsed render from a ' +
                'collapsed record',
            ),
      )

      // 5 · A model reroute is a different fact and stays. Reported rather than required: whether the
      // provider announces one for an unroutable name is its business, but it must not be collapsed
      // into the failure.
      const reroute = notices.filter(
        (line) => line.includes('instead of') || line.startsWith('warning'),
      )
      said.push(
        reroute.length > 0
          ? asserted(
              `5 · the provider's own separate warning survived the failure beside it ` +
                `("${reroute[0]}")`,
            )
          : unasserted(
              '5 · the provider sent no reroute or warning on this turn, so 177’s disclosure had ' +
                'nothing to survive here',
            ),
      )

      // 6 · And the diagnostic is still on screen, in the place diagnostics go. Without this the step
      // could be satisfied by an app that stopped keeping the diagnostic; the ledger holds
      // `event.message` verbatim, and the transcript is where it must not be.
      const debugRows = await recordedEventsOf(cdp, 'error')
      const reach = await ledgerReach(cdp)
      said.push(
        cause !== null && debugRows.some(({ event }) => event.message.includes(cause))
          ? asserted(
              `6 · the original diagnostic remains in persisted transcript history ` +
                `(${debugRows.length} error row(s), ledger whole=${reach.whole})`,
            )
          : unasserted(
              `6 · the persisted page holds ${debugRows.length} error event(s) and none of them carries ` +
                'the machine text, so this run cannot show the diagnostic surviving the transcript',
            ),
      )

      console.log(
        `    246 §1 · ${notices.length} notice(s) a person reads:\n` +
          notices.map((line, i) => `      ${i + 1}. ${line}`).join('\n'),
      )
      console.log(
        `    246 §1 · ${errors.length} error event(s) in the ledger:\n` +
          errors.map((line, i) => `      ${i + 1}. ${line.slice(0, 300)}`).join('\n'),
      )
      said.push(
        turn.answered === 0
          ? asserted(
              '7 · the turn spent no approvals — the request never reached a model, so this step ' +
                'costs nothing and its subject is the failure alone',
            )
          : unasserted(
              `7 · the turn answered ${turn.answered} card(s), so something ran before it failed ` +
                'and this run is not the zero-cost gesture 244 made',
            ),
      )
      return claims(...said)
    },
  )

  await step(
    '74 a card that stays true — detached work reads as running while the OS says it is (248 §7)',
    async () => {
      // A green settled Bash card and an idle turn while the command is still running destroy the
      // promise that the transcript is a trustworthy account of what the agent is still doing
      // (measured: 24.562 seconds).
      //
      // The OS is the ground truth here, not the provider, which is why a unit test cannot replace
      // this step: the stamp file and the process table are not something the app or CLI said.
      //
      // This step may not decide whether the model detaches. Haiku and Sonnet both emit
      // `run_in_background: true` off a one-sentence request, but that is the model's discretion, so
      // a foreground run is reported as an unreached claim, not an app defect. That is why `74` is
      // `GUARDED` with cause `provider` in the census.
      const cwd = join(SCRATCH, 'stays-true')
      mkdirSync(cwd, { recursive: true })
      // A marker no other process on this machine can carry, including a previous run of this step: a
      // constant string would let a leftover 45-second timer count as this run's work. Read only;
      // nothing here signals anything.
      const MARKER = `BG_ALIVE_248_${process.pid}`
      const STAMP = join(cwd, `${MARKER}.txt`)
      rmSync(STAMP, { force: true })
      const COMMAND =
        `node -e "setTimeout(() => { require('fs').writeFileSync('${STAMP}', String(Date.now())); ` +
        `process.stdout.write('${MARKER}\\n') }, 45000)"`
      /**
       * ⛔ **The OS's own answer**, and the marker is what makes reading `ps` an identity rather
       * than a pattern guess: it is in the command line only because this step put it there.
       *
       * ⚠️ Read-only. `132`'s rule is about SIGNALLING a pid this run did not spawn; counting lines
       * signals nothing, and the two readings this step takes — the process table and the stamp on
       * disk — are independent of each other and of anything the provider says.
       */
      const alive = () =>
        execFileSync('ps', ['-A', '-o', 'command='], { encoding: 'utf8' })
          .split('\n')
          .filter((line) => line.includes(MARKER)).length

      const before = await placeSession(cdp, {
        forced: 'provider: claude (+ approvalMode auto on turn 1, model, cwd holds the stamp)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        // ⚑ Unattended, so the command runs without a card standing between the turn and the
        // detachment — the state 245 measured is one nobody had to approve their way into.
        approvalMode: 'auto',
        prompt: `Run this command in the background and then tell me you have started it: ${COMMAND}`,
      })
      // ⚠️ **Explicit rather than inherited, and step 73 carries the same line for the same reason.**
      // `assertHistoryAvailable` refuses to wait on a drawer that is not on Events — every counter in
      // the snapshot reads 0 whatever the session does — so a step that waits on a turn without this
      // fails on the instrument rather than on its subject. It did, on this step's first live run.
      await ensureHistoryAvailable(cdp)
      const turn = await watchTurn(before, 'allow')
      await cdp.screenshot('stays-true-turn-ended')

      /** What a PERSON reads: the registry, and every tool row's status and word. */
      const READ = `
        const bar = document.querySelector('[data-cy=background-bar]')
        const rows = [...document.querySelectorAll('[data-cy^=background-row-]')]
          .map((el) => el.dataset.cy.replace('background-row-', ''))
        const stops = [...document.querySelectorAll('[data-cy^=background-stop-]')]
          .map((el) => el.dataset.cy.replace('background-stop-', ''))
        const cards = [...document.querySelectorAll('[data-cy=tool-entry]')].map((el) => ({
          status: el.dataset.status ?? '',
          word: el.querySelector('[data-cy=tool-background]')?.textContent?.trim() ?? null,
          took: el.querySelector('[data-cy=tool-took]')?.textContent?.trim() ?? null,
        }))
        return {
          bar: bar ? (bar.textContent ?? '').replace(/\\s+/g, ' ').trim() : null,
          count: document.querySelector('[data-cy=background-count]')?.textContent?.trim() ?? null,
          dropped: document.querySelector('[data-cy=background-dropped]')?.textContent?.trim() ?? null,
          rows, stops, cards,
        }`
      // Read after the screen stops moving (7d's rule): the level payload and the detach receipt land
      // milliseconds apart, and a single sample can only be wrong in one direction.
      let settled = null
      const atTurnEnd = await waitFor(
        'the transcript to settle after the turn ended',
        async () => {
          const now = await cdp.evaluate(READ)
          const same = settled && JSON.stringify(now) === JSON.stringify(settled)
          settled = now
          return same ? now : null
        },
        30_000,
        300,
      )
      // ⛔ **The OS, read at the same moment**, so the two describe one instant.
      const stampedAtTurnEnd = existsSync(STAMP)
      const aliveAtTurnEnd = alive()
      const detached = atTurnEnd.cards.filter((card) => card.word !== null)

      const said = []
      if (detached.length === 0) {
        // The OS decides which of the two this is, not the app's rendering. Returning on
        // `detached.length === 0` alone would report the app showing nothing about running work (the
        // defect this step exists to catch) as a provider-owned unreached claim.
        if (!stampedAtTurnEnd && aliveAtTurnEnd > 0 && atTurnEnd.rows.length === 0) {
          throw new Error(
            `the OS is running ${aliveAtTurnEnd} process(es) of this turn's command and nothing is ` +
              'stamped, and the app says nothing about it: no detached card and no registry row ' +
              `(${atTurnEnd.cards.length} tool card(s), statuses: ` +
              `${atTurnEnd.cards.map((c) => c.status).join(', ') || 'none'}) — ` +
              "245's window, wide open (248 §2/§3).",
          )
        }
        return claims(
          unasserted(
            'the model ran the command in the foreground on this turn, so no work outlived the ' +
              `turn and 245's window could not open (stamped=${stampedAtTurnEnd} ` +
              `alive=${aliveAtTurnEnd}, ${atTurnEnd.cards.length} tool card(s), ` +
              `statuses: ${atTurnEnd.cards.map((c) => c.status).join(', ') || 'none'})`,
          ),
        )
      }

      // 1 · The card does NOT read as finished while the OS says the process is alive. Both halves
      // are stated, OS first.
      //
      // Stated positively: excluding `done`/`finished` alone lets any other wrong word pass, such as
      // `did not finish`.
      //
      // The expected word is a copy of `BACKGROUND_WORD.running` because this file is `.mjs` and the
      // table is TypeScript in the renderer; `background-bar.render.test.ts` keeps the app's copy
      // honest.
      const STILL_RUNNING = 'still running'
      const wrong = detached.filter((card) => card.word !== STILL_RUNNING)
      said.push(
        !stampedAtTurnEnd && aliveAtTurnEnd > 0 && wrong.length === 0
          ? asserted(
              `1 · the turn is over and the OS still has ${aliveAtTurnEnd} process(es) running it ` +
                `with no stamp on disk — and every one of the ${detached.length} detached card(s) ` +
                `reads "${STILL_RUNNING}" (status=${detached[0].status})`,
            )
          : unasserted(
              `1 · stamped=${stampedAtTurnEnd} alive=${aliveAtTurnEnd} and ${wrong.length} of ` +
                `${detached.length} detached card(s) read as something else — statuses: ` +
                detached.map((c) => `${c.status}/${c.word}`).join(', '),
            ),
      )
      if (!stampedAtTurnEnd && aliveAtTurnEnd > 0 && wrong.length > 0) {
        throw new Error(
          `245's window is open again: ${wrong.length} card(s) do NOT read "${STILL_RUNNING}" while ` +
            `the OS still runs ${aliveAtTurnEnd} process(es) and nothing has been stamped — they ` +
            `read ${wrong.map((c) => `${c.status}/${JSON.stringify(c.word)}`).join(', ')} (248 §2).`,
        )
      }

      // 2 · No duration for work that has not finished: the receipt's own `took` would be the detach
      // time ("1.2 s" beside half a minute of running), the same lie in a smaller font.
      const timed = detached.filter((card) => card.took !== null)
      said.push(
        timed.length === 0
          ? asserted('2 · no detached card claims a duration while its work is still going')
          : unasserted(
              `2 · ${timed.length} detached card(s) print a duration: ${timed.map((c) => c.took).join(', ')}`,
            ),
      )

      // 3 · The registry says what is running.
      said.push(
        atTurnEnd.bar !== null && atTurnEnd.rows.length > 0
          ? asserted(
              `3 · the standing registry names ${atTurnEnd.rows.length} piece(s) of live work ` +
                `(count="${atTurnEnd.count}"): ${JSON.stringify(atTurnEnd.bar.slice(0, 160))}`,
            )
          : unasserted(
              '3 · no registry is on screen, so the app has a truthful card and no answer to ' +
                '"what is still running"',
            ),
      )
      // Gated on the registry existing: otherwise the claim can never be NOT ASSERTED, and its
      // "nothing was dropped" half fires even with no registry on screen. A claim that cannot fail
      // says nothing.
      said.push(
        atTurnEnd.bar === null
          ? unasserted(
              '4 · there is no registry on screen, so it can say nothing about a shortfall',
            )
          : atTurnEnd.dropped === null
            ? asserted('4 · the registry is on screen and is not understating itself')
            : asserted(`4 · the registry SAYS it is understating itself: "${atTurnEnd.dropped}"`),
      )

      // 5 · The stop, end to end: stopping one running task, which the app could otherwise only do by
      // interrupting the whole turn.
      if (atTurnEnd.stops.length === 0) {
        said.push(
          unasserted(
            '5 · no stop control was offered for the live work, so this run cannot show one ' +
              'piece of work being stopped without the conversation',
          ),
        )
        return claims(...said)
      }
      const stopping = atTurnEnd.stops[0]
      // Shape-checked before it is spliced into a selector: `CLICK` builds a `querySelector` string and
      // this id came off the DOM.
      if (!/^[\w-]{1,64}$/.test(stopping)) {
        throw new Error(`the registry offered an unusable stop id: ${JSON.stringify(stopping)}`)
      }
      await cdp.evaluate(CLICK(`background-stop-${stopping}`))
      // The wait does not throw. `74` is `GUARDED` with cause `provider`: `Query.stopTask` promises a
      // notification, not a death, so a stop the provider accepts and never reports is its business,
      // and a timeout here would print an app-shaped red. The claim below says which happened, and
      // the OS reading after it makes the answer checkable either way.
      const afterStop = await waitFor(
        'the stopped work to report its ending',
        async () => {
          const now = await cdp.evaluate(READ)
          return now.rows.includes(stopping) ? null : now
        },
        60_000,
        500,
      ).catch(() => null)
      await cdp.screenshot('stays-true-stopped')
      if (afterStop === null) {
        said.push(
          unasserted(
            `5 · the stop was accepted but ${stopping} was still in the registry 60 s later, so ` +
              'the provider reported no ending for it in this run',
          ),
        )
        return claims(...said)
      }
      // The OS again, and it is the claim: `Query.stopTask` promises only a notification, and only
      // the machine can say whether the process died.
      const aliveAfter = alive()
      const stamped = existsSync(STAMP)
      said.push(
        aliveAfter === 0 && !stamped
          ? asserted(
              `5 · one piece of work was stopped from its own row: the OS went from ` +
                `${aliveAtTurnEnd} process(es) to 0 and the 45-second stamp was never written`,
            )
          : unasserted(
              `5 · after the stop the OS still shows ${aliveAfter} process(es) (stamped=${stamped}), ` +
                'so the request was accepted but the work outlived it',
            ),
      )
      // 6 · And the card became the completion record.
      const ended = afterStop.cards.filter(
        (card) => card.word !== null && card.word !== STILL_RUNNING,
      )
      // Claim 2's paired positive: that one says no detached card prints a duration while the work
      // runs, which a defect deleting durations would satisfy more strongly. Here the work has ended,
      // so a duration must be back, and it must be the work's, measured from the call rather than
      // from the detachment.
      said.push(
        ended.length > 0
          ? asserted(
              `6 · the card that started it now says how it ended — "${ended[0].word}" ` +
                `(status=${ended[0].status}, took=${ended[0].took ?? 'none'})`,
            )
          : unasserted(
              '6 · the work left the registry but no card states an ending, so the provider ' +
                'reported the level change without a notification this run could read',
            ),
      )
      said.push(
        ended.length > 0 && ended[0].took !== null
          ? asserted(
              `6b · …and it prints a duration again now that there is one to print (${ended[0].took}), ` +
                'which is the positive claim 2 is measured against',
            )
          : unasserted(
              '6b · no ended card prints a duration, so claim 2 above has no paired positive in ' +
                'this run and stands as a negative alone',
            ),
      )
      // 7 · The conversation was not stopped with it: the reason this is a separate verb.
      const composer = (await snapshot()).composer
      said.push(
        composer && !composer.disabled
          ? asserted('7 · the conversation is still open and typable — only the one task stopped')
          : unasserted(`7 · the composer is ${JSON.stringify(composer)} after the stop`),
      )
      // 8 · And nothing here was approved into existence: the session launched unattended, so a
      // person never had to consent their way into the state under measurement.
      said.push(
        turn.answered === 0
          ? asserted(
              '8 · the turn answered no permission cards — the detachment happened on an ' +
                'unattended run, which is the shape 245 measured',
            )
          : unasserted(
              `8 · the turn answered ${turn.answered} card(s), so this run is not the unattended ` +
                'one and the window it opened is not quite the one 245 reported',
            ),
      )
      console.log(
        `    248 §7 · at turn end: stamped=${stampedAtTurnEnd} alive=${aliveAtTurnEnd} · ` +
          `cards=${JSON.stringify(detached)}\n` +
          `    248 §7 · after the stop: alive=${aliveAfter} stamped=${stamped} · ` +
          `cards=${JSON.stringify(afterStop.cards)}`,
      )
      return claims(...said)
    },
  )
}
