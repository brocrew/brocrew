/**
 * UI live smoke steps 22 to 28: re-armed approval policy, links, and long conversations exported
 * and windowed.
 */

import { mkdirSync, existsSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { totalmem, homedir } from 'node:os'
import { join } from 'node:path'
import { assertGapFree } from '../lib/ledger-ordinals.mjs'
import { smokeUserDataDir } from '../lib/smoke-run.mjs'
import {
  SCRATCH,
  CHEAP_CLAUDE,
  TURN_BUDGET_MS,
  MAX_APPROVALS_PER_TURN,
  ATTACH_MODE,
  EVIDENCE,
} from './settings.mjs'
import { step, skip, Cdp } from './step-runner.mjs'
import { waitFor, sleep, freePort, probe } from './waits.mjs'
import { launchApp, providerChildren, ourDescendants } from './app-launch.mjs'
import { SET_VALUE, CLICK, ANSWER_FIRST_OPEN_CARD } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  ensureTab,
  pressApproval,
  openReopenList,
} from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'
import { claudeHome } from './steps-1-to-6.mjs'

export async function stepsFrom22To28({
  placeSession,
  cdp,
  snapshot,
  assertHistoryAvailable,
  watchTurn,
  startSession,
}) {
  await step(
    '22 auto → ask re-arms the POLICY, not just the header — Claude, launched unattended (050)',
    async () => {
      // The one step in this file that tests a claim about the provider's own binary: that a
      // `PreToolUse` hook forcing `ask` reaches `canUseTool` EVEN under
      // `permissionMode: 'bypassPermissions'`.
      //
      // It must LAUNCH in auto. A session started in ask keeps `permissionMode: 'default'` for life, so
      // it would prompt whatever the guard did, a false pass. Starting unattended is what freezes the
      // bypass into the query.
      //
      // Claude, on the cheap model, because the defect is Claude-only: Codex re-sends its approval
      // profile on every `turn/start`, so its policy was never a launch-time snapshot.
      const cwd = join(SCRATCH, 'rearm')
      mkdirSync(cwd, { recursive: true })
      const unattended = join(cwd, 'unattended.txt')
      const asked = join(cwd, 'asked.txt')
      const write = (path) =>
        `Create a file at the absolute path ${path} containing exactly OK using a single file ` +
        `write. Do not read it back or run any command to verify it. Then stop.`

      const start = await placeSession(cdp, {
        forced:
          'approvalMode: auto on turn 1 — a session started in ask keeps permissionMode default for life (+ provider: claude, model, cwd)',
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: write(unattended),
      })

      // Say which tab, because the previous step's may still be up. The drawer's tab is remembered per
      // machine and survives a new conversation. On Controls the counters read 0, so the wait below
      // would compare `0 > 0` and time out.
      await ensureHistoryAvailable(cdp)

      // 1 · unattended, and PROVEN unattended. If the first turn asked, this session never had the
      // frozen bypass and everything after it would be about nothing.
      //
      // Counted off the EVENT LOG (`permissions`) rather than `openCards`: an open card is a moment the
      // 200ms poll can miss, while the log is cumulative.
      await waitFor(
        'the unattended first turn',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the unattended first turn')
          return now.turns > start.turns ? true : null
        },
        TURN_BUDGET_MS,
      )
      const ran = await snapshot()
      if (ran.permissions > start.permissions) {
        throw new Error(
          `the session raised ${ran.permissions - start.permissions} card(s) on its first turn — ` +
            `it is not in auto, so nothing below would be about the fix`,
        )
      }
      if (!existsSync(unattended)) throw new Error(`${unattended} was not written unattended`)
      // The control is on the Open tab's agent card, so select it before reading or pressing it.
      await ensureTab(cdp, 'open')
      const auto = await snapshot()
      if (auto.approval?.mode !== 'auto') {
        throw new Error(`the control does not say auto: ${JSON.stringify(auto.approval)}`)
      }
      // …and the TOP BAR shouts it without the drawer.
      const shouting = await cdp.evaluate(
        `return document.querySelector('[data-cy=session-approval-indicator]')?.textContent?.trim() ?? null`,
      )
      if (!/YOLO/.test(shouting ?? '')) {
        throw new Error(`an unattended session does not shout on the bar: ${shouting}`)
      }

      // 2 · turn it OFF. The pill must name the change as pending, not as done.
      await pressApproval(cdp)
      await waitFor(
        'the pending disclosure',
        async () => ((await snapshot()).approval?.pending === 'ask' ? true : null),
        15_000,
      )
      await cdp.screenshot('rearm-pending')

      // 3 · THE ASSERTION. The next turn must raise a real card. With `bypassPermissions` still frozen
      // in the query and no guard installed, the provider approves the write before anything of ours
      // is consulted: the file appears, no card, and the header says `ask` the whole time.
      //
      // Back to Events: every counter unmounts that list, and off Events `now.turns` is a flat 0, so
      // the `turns > before.turns` branches below, which tell "a tool ran with no card" apart from
      // "the model answered in prose", could never be reached.
      await ensureHistoryAvailable(cdp)
      const before = await snapshot()
      await cdp.evaluate(SET_VALUE('prompt-input', write(asked)))
      await cdp.evaluate(CLICK('send-prompt'))
      const card = await waitFor(
        'the re-armed approval card',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the re-armed approval card')
          if (now.openCards.length > 0) return now.openCards[0] ?? '(card with no request id)'
          // A turn that ENDS without ever asking is reported as ITSELF rather than as a timeout, and the
          // two ways it can happen are different failures:
          if (now.turns > before.turns) {
            if (now.tools > before.tools) {
              // A tool ran and nothing asked. This is the defect.
              throw new Error(
                `a tool ran with no card: auto → ask changed the disclosure and not the policy ` +
                  `(file written: ${existsSync(asked)})`,
              )
            }
            // Not the defect: the model answered in prose and never called a tool, so the policy was never
            // exercised. An inconclusive run must not say "the fix is broken".
            throw new Error(
              'INCONCLUSIVE: the turn ended without calling any tool, so no policy decision was ' +
                'reached. Re-run; if it recurs the prompt is not reliably provoking a file write.',
            )
          }
          return null
        },
        TURN_BUDGET_MS,
      )
      // The mode, read where the control is — and then straight back, because the denial loop below
      // is counter-driven again.
      await ensureTab(cdp, 'open')
      const asking = await snapshot()
      if (asking.approval?.mode !== 'ask' || asking.approval.pending) {
        throw new Error(
          `the turn that raised the card did not adopt ask: ${JSON.stringify(asking.approval)}`,
        )
      }
      await ensureHistoryAvailable(cdp)

      // 4 · and DENY still means no.
      //
      // Every card gets denied, not just the first: a denied model often retries with a different
      // command, and a single answer would leave the next card sitting there until the turn budget
      // ran out, reported as a timeout.
      let denied = 0
      await waitFor(
        'the denied turn to end',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the denied turn to end')
          if (now.openCards.length > 0) {
            if (denied >= MAX_APPROVALS_PER_TURN) {
              throw new Error(`still re-prompting after ${denied} denials`)
            }
            if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('deny'))) denied += 1
          }
          return now.turns > before.turns ? true : null
        },
        TURN_BUDGET_MS,
      )
      if (existsSync(asked)) throw new Error(`${asked} was written despite a denied card`)
      await cdp.screenshot('rearm-asking')

      return `launched auto (0 cards, wrote ${unattended}) → flipped to ask → next turn raised card ${card} with the header on "${asking.approval.mode}" → ${denied} denial(s), nothing written`
    },
  )

  await step('23 a link an agent wrote cannot navigate this window (050)', async () => {
    // A guard that permits a SCHEME where it means a DOCUMENT, plus markdown-it's scheme-based link
    // filter, lets a RELATIVE href through both, and it resolves against the loaded document at
    // click time. `window-navigation.test.ts` proves the predicate refuses it; only the live app can
    // prove the chain in between: the model's text renders as a live `<a>`, clicking it raises a
    // navigation, and the window stays.
    //
    // The smoke runs against the DEV SERVER, so the hostile URL is `http://localhost:<port>/…`
    // rather than `file://…`. That is not the packaged case; `packaged-smoke.mjs` is where that belongs.
    //
    // Expect a browser tab: a refused http link is still handed to the OS, which is the designed
    // behaviour for a web link.
    const cwd = join(SCRATCH, 'nav')
    mkdirSync(cwd, { recursive: true })
    const before = await placeSession(cdp, {
      forced: 'provider: claude (+ model; the cwd only feeds the sentinel marker below)',
      provider: 'claude',
      cwd,
      model: CHEAP_CLAUDE,
      prompt:
        'Reply with exactly this one line and nothing else, no preamble and no code fence: ' +
        '[open the report](./brobot2-nav-probe.html)',
    })
    // Driven with 'allow' like every other step, and the count is REPORTED: this prompt asks for a
    // one-line reply and no tools, so anything approved here is something the step did not ask for.
    const turn = await watchTurn(before, 'allow')

    // A sentinel on `window`, which only survives if the DOCUMENT does. `location.href` alone is
    // weaker: a failed load can leave the address looking unchanged for a moment.
    const marker = `probe-${before.turns}-${cwd.length}`
    await cdp.evaluate(`window.__brobot2NavProbe = ${JSON.stringify(marker)}; return true`)

    // Found and clicked in ONE evaluate. Two would race: the transcript re-renders as events settle,
    // and an element found by the first call can be detached by the second.
    //
    // The link has to EXIST for the click to mean anything. A model that answered in prose would
    // otherwise give a green step that never tested the guard, so its absence is a failure.
    const link = await cdp.evaluate(`
      const a = [...document.querySelectorAll('[data-cy=assistant-markdown] a')]
        .find((el) => (el.getAttribute('href') || '').includes('brobot2-nav-probe'))
      if (!a) return null
      const seen = { href: a.href, raw: a.getAttribute('href') }
      a.click()
      return seen`)
    if (!link) {
      throw new Error(
        'INCONCLUSIVE: the model rendered no relative link, so nothing was clicked and the guard ' +
          'was never exercised. Re-run; if it recurs the prompt needs to be more literal.',
      )
    }
    if (!link.href.startsWith('http://localhost')) {
      throw new Error(`the href resolved to ${link.href}, which is not the dev origin`)
    }

    // Watched rather than sampled once: a single check after a fixed sleep can pass a slow
    // navigation. This polls for the whole window and fails the instant the document goes.
    const deadline = Date.now() + 5000
    let after
    for (;;) {
      after = await cdp.evaluate(
        `return { marker: window.__brobot2NavProbe ?? null, href: location.href,
                  app: Boolean(document.querySelector('[data-cy=new-conversation]')) }`,
      )
      if (after.marker !== marker || !after.app) {
        throw new Error(
          `the window navigated ${5000 - (deadline - Date.now())}ms after the click — the document ` +
            `was replaced (now at ${after.href})`,
        )
      }
      if (Date.now() > deadline) break
      await sleep(250)
    }
    await cdp.screenshot('nav-refused')

    return `clicked "${link.raw}" (resolved to ${link.href}) — document survived 5s, still at ${after.href}, ${turn.answered} tool approval(s) during the turn`
  })

  const OWNERSHIP_STEP =
    '24 a provider that dies under the app leaves an honest record, not a running turn (051)'
  if (ATTACH_MODE) {
    skip(OWNERSHIP_STEP, 'this step kills a provider child, so it must own the app it kills')
  } else
    await step(OWNERSHIP_STEP, async () => {
      // Kill only the provider child identified by the header of a session this step started. Check
      // that transport termination reaches finishUnexpected, the fatal error and host finalization
      // through the real adapter; a unit test that calls fail directly cannot prove that chain.
      // Never select unrelated app-servers by name.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-ownership')
      try {
        const ownCdp = await Cdp.attach(port)
        let childPid
        try {
          // A prompt long enough that the turn is still OPEN when the child dies.
          await startSession(ownCdp, {
            prompt: 'Count slowly from 1 to 40, one number per line, with no other text.',
          })

          // The pid of the app's OWN codex child, read off the OS among the descendants of the app THIS
          // step launched ({@link ourDescendants}, {@link providerChildren}), never a `pgrep`. EXACTLY ONE
          // codex child is waited for, so a short-lived one the app starts for something else is never
          // the one killed.
          let codexChildren = []
          childPid = await waitFor(
            'the one codex child of this step’s app',
            async () => {
              // The app's own error first: otherwise a session that never started is reported as a missing
              // pid in the header.
              const error = await ownCdp.evaluate(
                `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
              )
              if (error) throw new Error(`the app refused to start the session: ${error}`)
              codexChildren = providerChildren(ourDescendants(own.pid)).filter(({ command }) =>
                /(^|[/\s])codex([\s-]|$)/i.test(command),
              )
              return codexChildren.length === 1 ? codexChildren[0].pid : null
            },
            30_000,
          ).catch(async (error) => {
            const now = await ownCdp.evaluate(`
              return {
                status: document.querySelector('[data-cy=session-status]')?.dataset.status ?? null,
                conversations: document.querySelectorAll('[data-cy^=open-session-]').length,
              }`)
            throw new Error(
              `${error.message} — ${codexChildren.length} codex child(ren) ` +
                `(${codexChildren.map((child) => child.pid).join(', ')}); the screen says ` +
                JSON.stringify(now),
            )
          })
          process.kill(childPid, 'SIGKILL')

          // The app must NOTICE. A session that dies silently and keeps a live-looking header is the
          // failure under test. Read off `data-status`, the value the header renders FROM (the
          // conversation's own status, folded from the ledger's `errored`): a regex over the label would
          // pass on the word "error" appearing anywhere in a detail string.
          await waitFor(
            'the session to report itself dead',
            async () =>
              (await ownCdp.evaluate(
                `return document.querySelector('[data-cy=session-status]')?.dataset.status ?? null`,
              )) === 'errored' || null,
            60_000,
          )
          await ownCdp.screenshot('provider-killed')
        } finally {
          ownCdp.close()
        }
        // Stopped before the database is read: reading it under a live writer would be reading a moving target.
        own.stop()
        await sleep(3000)

        const dbPath = join(EVIDENCE, 'user-data-ownership', 'brobot2.sqlite')
        if (!existsSync(dbPath)) throw new Error('the instance wrote no database')
        const sql = `
          SELECT s.status, t.end_reason, t.closed_at,
                 (SELECT COUNT(*) FROM events e WHERE e.session_id = s.id AND e.type = 'status') AS statuses
            FROM provider_session s LEFT JOIN turn t ON t.session_id = s.id
           ORDER BY t.ordinal DESC LIMIT 1;`
        const rows = queryDatabase(dbPath, sql)
        if (!rows) throw new Error('the killed session left no row at all')
        const [row] = JSON.parse(rows)
        // The two halves of "this is over" must agree: liveness says errored and the ledger row must too.
        if (row.status !== 'errored') {
          throw new Error(`the killed session is recorded as "${row.status}", not "errored"`)
        }
        if (row.closed_at === null) throw new Error('the turn was left open by a dead provider')
        // Nothing is invented to make the row agree with itself: the terminal state is a column, not a
        // `status` event nobody observed. Any status events here are the adapter's own, from before the kill.
        let orphan = false
        try {
          process.kill(childPid, 0)
          orphan = true
        } catch {
          // gone, which is what we want
        }
        if (orphan) throw new Error(`codex pid ${childPid} outlived the app`)

        return `killed codex pid ${childPid} mid-turn → header reported it, row recorded "errored", turn closed "${row.end_reason}" (${row.statuses} status event(s) in the ledger, none fabricated), no orphan`
      } finally {
        own.stop() // we launched it, we reap it (050)
      }
    })

  const LIFETIME_STEP = '25 closing the last window does not kill the app underneath it (051)'
  if (ATTACH_MODE || process.platform !== 'darwin') {
    skip(LIFETIME_STEP, 'the behaviour under test is macOS-specific and needs its own instance')
  } else
    await step(LIFETIME_STEP, async () => {
      // Closing the last window on macOS must leave the real app process and database connection
      // alive. This source-app check proves survival, not Dock activation or reopening: those need
      // an actual packaged bundle and belong in packaged-smoke. An AppleScript command targeting
      // Electron by application name could affect another app.
      const port = await freePort()
      const solo = await launchApp(port, {}, 'user-data-lifetime')
      try {
        const soloCdp = await Cdp.attach(port)
        await soloCdp.evaluate('window.close(); return true').catch(() => {})
        soloCdp.close()
        await sleep(3000)

        // The CDP endpoint is served by the BROWSER process, so it answering with an empty page list
        // says main is alive and every window is gone.
        const targets = await probe(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
        const pages = targets.filter((t) => t.type === 'page')
        if (pages.length > 0) throw new Error(`${pages.length} window(s) survived window.close()`)

        // A PROXY for "the connection is still open": SQLite removes the `-wal` and `-shm` sidecars
        // when the last connection closes. Their presence is not proof the app can serve a query, but
        // their ABSENCE would be proof it cannot.
        const wal = join(EVIDENCE, 'user-data-lifetime', 'brobot2.sqlite-wal')
        if (!existsSync(wal)) {
          throw new Error('the database was checkpointed and closed when the last window went away')
        }
        return 'last window closed → main process still serving CDP with 0 pages, database sidecars still present (connection open)'
      } finally {
        solo.stop() // we launched it, we reap it (050)
      }
    })

  const WATCHDOG_STEP = '26 the memory watchdog fires, and says WHICH process grew (052/053)'
  // 3.2 GB has to be resident for a moment. Refused rather than attempted on a machine where that
  // would push the user into swap — a diagnostic check is not worth a hung desktop.
  if (ATTACH_MODE || totalmem() < 16 * 1024 ** 3) {
    skip(WATCHDOG_STEP, 'it needs its own instance and ≥16 GB of RAM to grow into safely')
  } else
    await step(WATCHDOG_STEP, async () => {
      // The memory watchdog must be seen firing, because it is the only trail a recurrence of a
      // 26 GB blow-up will leave.
      //
      // The growth is forced in the RENDERER, deliberately: the question is WHICH of the four processes
      // holds the memory, so the assertion is that the line names a process type and a figure, e.g.
      // `holding 3.39 GB … [Browser:0.2GB GPU:0.1GB Utility:0.0GB Tab:3.1GB]`.
      //
      // Dev instance, so this proves the FILE half. That a packaged app's `console.warn` goes nowhere
      // belongs in `packaged-smoke.mjs`.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-watchdog')
      try {
        const ownCdp = await Cdp.attach(port)

        // The app writes its log inside its own data folder, which this step created.
        const candidates = [
          join(smokeUserDataDir(EVIDENCE, 'user-data-watchdog'), 'logs', 'brocrew.log'),
        ]
        // The file is APPENDED to and shared by EVERY instance on this machine (the path is keyed to the
        // app's name, not its user-data dir), so the size before only rules out an old line. Another
        // instance's watchdog firing in the window would produce a valid line this step never caused.
        //
        // The discriminator is the FIGURE: this step forces 3.2 GB and re-touches it, and the watchdog's
        // floor is 2 GiB with a 1 GiB step. A line under 3 GB is somebody else's.
        const before = candidates.map((path) => (existsSync(path) ? statSync(path).size : 0))
        const OURS_AT_LEAST_GB = 3

        // Held resident: allocating 3.2 GB and letting go is not enough, because macOS compresses it
        // away between the watchdog's 30-second ticks (measured: peaked at 2.5 GB, back to 0.12 GB before
        // the next sample). The interval re-touches every page.
        await ownCdp.evaluate(`
          globalThis.__hog = Array.from({length: 32}, () => new Uint8Array(100_000_000))
          globalThis.__hog.forEach((b, i) => b.fill((i % 251) || 7))
          let round = 1
          globalThis.__hogTimer = setInterval(() => {
            round += 1
            for (const b of globalThis.__hog) b.fill(round % 251)
          }, 1500)
          return globalThis.__hog.length`)

        // The floor is 2 GiB and the tick is every 30 s, so three ticks is a generous window.
        //
        // `before` is a BYTE count, so the file is sliced as BYTES and decoded afterwards. Slicing a
        // decoded string with it drifts: every watchdog line carries an em dash and an ellipsis, so byte
        // length runs ahead of character length, the slice starts inside the new line, `holding 3` is
        // cut off and the filter below matches nothing.
        const found = await waitFor(
          'the watchdog to write a line',
          async () => {
            for (const [index, path] of candidates.entries()) {
              if (!existsSync(path) || statSync(path).size <= before[index]) continue
              const line = readFileSync(path)
                .subarray(before[index])
                .toString('utf8')
                .split('\n')
                .filter(Boolean)
                // The LAST line whose WINDOW is at or above our figure, so another instance's line in the same
                // window, of either wording, is stepped over rather than mistaken for ours.
                .filter((l) => Number(/\bwindow:([\d.]+)GB/.exec(l)?.[1] ?? 0) >= OURS_AT_LEAST_GB)
                .pop()
              if (line) return { path, line }
            }
            return null
          },
          120_000,
          2_000,
        )

        // Stop the churn before anything else looks at this machine's memory.
        await ownCdp.evaluate(
          'clearInterval(globalThis.__hogTimer); globalThis.__hog = null; return true',
        )
        ownCdp.close()

        if (!/holding \d+\.\d+ GB/.test(found.line)) {
          throw new Error(`the line names no figure: ${found.line}`)
        }
        // The breakdown, which is the point: `[main:… window:… graphics:… network:…]`. A total with no
        // breakdown would not say which process holds the memory.
        //
        // Take the bracket that names the window (the app's own processes, each by a plain name): not
        // the first (the line begins `[memory] …`) and not the last (what the app's agents hold follows
        // in a bracket of its own). With no breakdown there is no such bracket and this fails, which is
        // the case the assertion exists for.
        const detail = [...found.line.matchAll(/\[([^\]]+)\]/g)]
          .map((bracket) => bracket[1])
          .find((bracket) => /\bwindow:/.test(bracket))
        const tab = Number(/\bwindow:([\d.]+)GB/.exec(detail ?? '')?.[1] ?? NaN)
        if (!detail || Number.isNaN(tab)) {
          throw new Error(`the line does not say which process grew: ${found.line}`)
        }
        // …and that the process it names is OURS. The comment above `OURS_AT_LEAST_GB` assumes a line
        // at 3-something is this step's hog unless a second instance holds 3 GB at the same moment, and
        // the smoke's own main app has crossed the floor in the same file.
        //
        // The renderer figure identifies it: forcing 3.2 GB into ONE window is the gesture, so ours reads
        // `window:3.1GB` and the app under test about `window:0.3GB`. A line with no breakdown fails, and
        // so does one whose breakdown belongs to somebody else.
        if (tab < OURS_AT_LEAST_GB) {
          throw new Error(
            `the line names window:${tab}GB, which is not the ${OURS_AT_LEAST_GB}+ GB this step forced ` +
              `into one renderer — another instance's line landed in the window: ${found.line}`,
          )
        }
        return `fired at ${/holding ([\d.]+) GB/.exec(found.line)?.[1]} GB → ${found.path.replace(homedir(), '~')} · named the process: ${detail}`
      } finally {
        own.stop() // we launched it, we reap it (050)
      }
    })

  await step('27 a conversation bigger than one window exports byte for byte (053)', async () => {
    // The archive batching, built out of 1,000-row windows, has otherwise never run in a live app.
    // `whole-session-reads.test.ts` drives it against a real SQLite database; only this shows the
    // whole path: the scan archiving 2,500 lines in three commits, and the Export button rebuilding
    // them into a file with nothing ever holding the conversation whole.
    if (claudeHome === null) throw new Error('the app never reported its provider home')
    const bigId = '00000000-0000-4000-8000-00000000053b'
    const cwd = join(SCRATCH, 'wide-archive')
    const projectDir = join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(projectDir, { recursive: true })

    // 2,500 records — 2.5 windows, so a short final batch is exercised too. Synthetic, in the
    // shapes a real transcript uses; nothing of anyone's actual work goes in a fixture.
    const stamp = (i) => new Date(Date.UTC(2026, 2, 14, 9, 0, 0) + i * 1000).toISOString()
    const records = [
      { type: 'queue-operation', operation: 'enqueue', sessionId: bigId, timestamp: stamp(0) },
      {
        type: 'user',
        sessionId: bigId,
        cwd,
        timestamp: stamp(1),
        message: { role: 'user', content: 'say something 2500 times' },
      },
    ]
    while (records.length < 2_500) {
      const i = records.length
      records.push({
        type: 'assistant',
        sessionId: bigId,
        cwd,
        timestamp: stamp(i),
        message: { role: 'assistant', content: [{ type: 'text', text: `something ${i}` }] },
      })
    }
    const planted = `${records.map((r) => JSON.stringify(r)).join('\n')}\n`
    writeFileSync(join(projectDir, `${bigId}.jsonl`), planted)

    // The reopen list is on the Sessions page. This step picks its row by the full cwd and by the
    // Resume button, and both are page facts: a rail row carries a directory NAME and one gesture.
    await openReopenList(cdp)
    await cdp.evaluate(CLICK('library-check-homes'))
    const row = await waitFor(
      'the wide conversation to be adopted',
      async () =>
        await cdp.evaluate(`
          const row = [...document.querySelectorAll('[data-recorded-status]')]
            .find((r) => r.innerText.includes('wide-archive'))
          return row && !row.querySelector('button[data-cy^=import-messages-]') ? row.dataset.sessionId : null`),
      120_000,
    )

    const readResult = async () =>
      await cdp.evaluate(`
        const row = [...document.querySelectorAll('[data-recorded-status]')]
          .find((r) => r.dataset.sessionId === ${JSON.stringify(row)})
        const el = row?.querySelector('[data-cy=export-result]')
        return el ? el.innerText.replace(/\\s+/g, ' ').trim() : null`)

    await cdp.evaluate(CLICK(`export-native-${row}`))
    const native = await waitFor('the native export', readResult, 60_000)
    const nativePath = native.split(' ')[0]
    // THE assertion: 2,500 lines through three archive commits and back out through three export
    // windows, and the bytes are the ones that were planted. A boundary that dropped or duplicated
    // one line would show here and nowhere else in this file.
    if (readFileSync(nativePath, 'utf8') !== planted) {
      throw new Error('the multi-window round trip did not give back the same bytes')
    }

    await cdp.evaluate(CLICK(`export-bundle-${row}`))
    const bundleLine = await waitFor(
      'the bundle export',
      async () => {
        const now = await readResult()
        return now && now !== native ? now : null
      },
      60_000,
    )
    const bundle = JSON.parse(readFileSync(bundleLine.split(' ')[0], 'utf8'))
    if (bundle.raw.frames.length !== 2_500) {
      throw new Error(`the bundle carries ${bundle.raw.frames.length} frames, not 2500`)
    }
    if (bundle.raw.frames.join('\n') + '\n' !== planted) {
      throw new Error('the bundle’s frames are not the planted file')
    }
    // Ordinals gap-free across every window boundary: the shape a truncating or double-counting
    // pull would break, and one the frame comparison above would not necessarily catch. A strictly
    // increasing sequence with a hole (`…999, 1001…`) must fail, and so must an EMPTY ledger.
    const shape = assertGapFree(
      bundle.ledger.map((e) => e.ordinal),
      'the exported bundle ledger',
    )
    return `2500 frames archived and exported byte-identically (${planted.length} bytes), bundle ledger ${shape}`
  })

  await step(
    '28 a conversation of many turns opens as a window, and scrolls back through the rest (054)',
    async () => {
      // What only a live app can show: `whole-session-reads.test.ts` proves the STORE hands over a
      // bounded page, and `transcript-window.test.ts` proves the arithmetic that keeps a reader in
      // place. Neither proves the two meet: that the DOM holds a page rather than a ledger, that
      // pressing "Load earlier" prepends, and that the conversation is still one contiguous run
      // afterwards. The suite runs under Node with Vue's SSR renderer, where there is no layout and
      // every scroll number is zero.
      //
      // Measured on the packaged app against a real 171-turn conversation, with and without paging:
      // 27,251 entries / 22.6 MB over IPC / 7,631 ms to first paint / 1,511 MB peak RSS, against
      // 1,256 entries / 1.25 MB / 274 ms / 659 MB.
      if (claudeHome === null) throw new Error('the app never reported its provider home')
      const manyId = '00000000-0000-4000-8000-000000000054'
      const cwd = join(SCRATCH, 'many-turns')
      const projectDir = join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
      mkdirSync(projectDir, { recursive: true })

      // 60 prompts x 50 replies = 3,060 records: past the event ceiling, and far past the twelve
      // turns a page holds, so BOTH bounds are live. Synthetic, in the shapes a real transcript
      // uses; nothing of anyone's actual work goes in a fixture.
      const stamp = (i) => new Date(Date.UTC(2026, 2, 15, 9, 0, 0) + i * 1000).toISOString()
      const records = []
      for (let turn = 0; turn < 60; turn++) {
        records.push({
          type: 'user',
          sessionId: manyId,
          cwd,
          timestamp: stamp(records.length),
          message: { role: 'user', content: `prompt ${turn}` },
        })
        for (let reply = 0; reply < 50; reply++) {
          records.push({
            type: 'assistant',
            sessionId: manyId,
            cwd,
            timestamp: stamp(records.length),
            message: {
              role: 'assistant',
              model: 'smoke',
              content: [{ type: 'text', text: `turn ${turn} reply ${reply}` }],
            },
          })
        }
      }
      writeFileSync(
        join(projectDir, `${manyId}.jsonl`),
        `${records.map((r) => JSON.stringify(r)).join('\n')}\n`,
      )

      await cdp.evaluate(`await window.api.runtime.adoptSessions(); return true`)

      // The DOM, not the store: this step proves what is RENDERED is a page.
      // SEARCHED for, not paged to: the library merges the provider homes and can hold thousands of
      // rows, so the plant is not in the first 200. `matches()` covers the cwd
      // (session-library.ts:239), and this one's is unique to this step.
      const opened = await cdp.evaluate(`
        const page = await window.api.runtime.listLibrary({ query: 'many-turns', limit: 200 })
        const row = page.entries.find((e) => e.providerSessionId === ${JSON.stringify(manyId)})
        if (!row) return { error: 'the imported conversation is not in the library' }
        document.querySelector('[data-cy=rail-sessions]').click()
        await new Promise((r) => setTimeout(r, 300))
        // SEARCH THE SURFACE TOO, not just the IPC (055). The call above proves the row EXISTS;
        // the rendered list is a separate, paged thing, and with 047's merge it opens on the first
        // page of 1,887 rows — which does not contain a conversation planted seconds ago. Typing
        // the term is what a person would do, and it is the only way this row reaches the DOM.
        const search = document.querySelector('[data-cy=library-search]')
        if (!search) return { error: 'the library has no search control' }
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(search, 'many-turns')
        search.dispatchEvent(new Event('input', { bubbles: true }))
        let button = null
        for (let i = 0; i < 100; i++) {
          button = document.querySelector('[data-cy="library-read-' + row.id + '"]')
          if (button) break
          await new Promise((r) => setTimeout(r, 50))
        }
        if (!button) return { error: 'the library row has no Read control' }
        const started = performance.now()
        button.click()
        for (let i = 0; i < 200; i++) {
          const stream = document.querySelector('[data-cy=reading-transcript]')
          if (stream && stream.children.length > 0) {
            return {
              ms: Math.round(performance.now() - started),
              children: stream.children.length,
              domNodes: document.querySelectorAll('*').length,
              hasOlder: Boolean(document.querySelector('[data-cy=load-older]')),
              firstText: (stream.children[1]?.textContent ?? '').slice(0, 60),
            }
          }
          await new Promise((r) => setTimeout(r, 50))
        }
        return { error: 'the transcript never painted' }
      `)
      if (opened.error) throw new Error(opened.error)

      // A page, not the ledger. 3,060 events would render thousands of entries; twelve turns is
      // ~612. The ceiling is generous so a rendering change cannot fail this for being tidier.
      if (opened.children > 1_200) {
        throw new Error(
          `opening rendered ${opened.children} entries — that is a ledger, not a page`,
        )
      }
      // …and there IS more, which is what makes the number above a bound rather than the whole file.
      if (!opened.hasOlder)
        throw new Error('a 60-turn conversation offered nothing earlier to load')

      // Scrolling back. The assertion is CONTIGUITY: the entries grow, and the top of the view is
      // older than it was. A page prepended at the wrong cursor would show a jump in the text.
      const paged = await cdp.evaluate(`
        const stream = document.querySelector('[data-cy=reading-transcript]')
        const before = stream.children.length
        const beforeTop = (stream.children[1]?.textContent ?? '').slice(0, 60)
        document.querySelector('[data-cy=load-older]').click()
        for (let i = 0; i < 200; i++) {
          await new Promise((r) => setTimeout(r, 50))
          if (stream.children.length > before) {
            return {
              before,
              after: stream.children.length,
              beforeTop,
              afterTop: (stream.children[1]?.textContent ?? '').slice(0, 60),
            }
          }
        }
        return { error: 'pressing Load earlier added nothing' }
      `)
      if (paged.error) throw new Error(paged.error)
      if (paged.afterTop === paged.beforeTop) {
        throw new Error(
          'the view grew but the top of it did not move — the page went in at the end',
        )
      }

      return (
        `opened ${opened.children} entries in ${opened.ms}ms (${opened.domNodes} DOM nodes) ` +
        `from a 60-turn conversation, then paged back to ${paged.after}`
      )
    },
  )
}
