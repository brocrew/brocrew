/**
 * UI live smoke steps 40 to 43: a refused remote fetch, the whole command on a card, and a link
 * back to the app.
 */

import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notAsserted } from '../lib/smoke-verdicts.mjs'
import {
  ATTACH_MODE,
  EVIDENCE,
  CHEAP_CLAUDE,
  SCRATCH,
  PROVIDER_HOMES_DIRNAME,
  HOME_FOLDER,
  BROBOT_PROFILE_ID,
} from './settings.mjs'
import { step, skip, Cdp } from './step-runner.mjs'
import { freePort, waitFor, sleep, probe } from './waits.mjs'
import { launchApp, ourDescendants, providerChildren, stillAlive } from './app-launch.mjs'
import { SNAPSHOT, ANSWER_FIRST_OPEN_CARD, CLICK } from './page-scripts.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function stepsFrom40To43({ startSession, cdp, placeSession }) {
  const DOUBLE_QUIT_STEP =
    '38 quitting twice does not exit through the middle of the first quit (070)'
  if (ATTACH_MODE) {
    skip(DOUBLE_QUIT_STEP, 'this step quits the app under test, so it must own the app it quits')
  } else
    await step(DOUBLE_QUIT_STEP, async () => {
      // A real second quit must not bypass provider shutdown or transcript copying. Capture this
      // run's descendants while its app is alive and verify those exact pids after exit; a
      // process-name scan could include unrelated Electron or provider sessions.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-double-quit')
      const userData = join(EVIDENCE, 'user-data-double-quit')
      const dbPath = join(userData, 'brobot2.sqlite')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)

        // A real conversation, LEFT OPEN — the quit is what has to close it.
        await startSession(ownCdp, {
          prompt: 'Say the word ready, and nothing else.',
        })
        // Read the app's own error first: `status === 'idle'` is also what a session that never started
        // reads as, so a bare wait burns its three-minute budget and reports a turn that was never sent.
        // A refusal is reported as itself, and a timeout says what the screen held.
        await waitFor(
          'the first turn to finish',
          async () => {
            const refused = await ownCdp.evaluate(
              `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
            )
            if (refused) throw new Error(`the app refused to start the session: ${refused}`)
            const now = await ownCdp.evaluate(SNAPSHOT)
            if (now.openCards.length > 0) await ownCdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
            return now.status === 'idle' ? now : null
          },
          180_000,
        ).catch(async (error) => {
          const seen = await ownCdp.evaluate(`
            return {
              status: document.querySelector('[data-cy=session-status]')?.dataset.status ?? null,
              conversations: document.querySelectorAll('[data-cy^=open-session-]').length,
              userTurns: document.querySelectorAll('[data-cy=user-message]').length,
              replies: document.querySelectorAll('[data-cy=assistant-message]').length,
            }`)
          throw new Error(`${error.message} — the screen says ${JSON.stringify(seen)}`)
        })

        // Every process under this app, by pid, while it is still there to ask. The provider ones
        // are what the finding is about; Electron's own helpers go with the app either way.
        const descendants = ourDescendants(own.pid)
        const providers = providerChildren(descendants)
        if (providers.length === 0) {
          throw new Error(
            'no provider child was found under the app while a conversation was open, so this ' +
              'step proves nothing — the process match needs revisiting before it is trusted',
          )
        }

        ownCdp.close()
        ownCdp = null

        // Two signals, back to back: the second must not slip through while `closeAllSessions()` is
        // still stopping the child.
        // The second goes to the app by its saved identity, not the launcher's group: the launcher exits
        // with `pnpm` milliseconds into the first quit and would be refused as "gone, not alive". A
        // second ⌘Q lands on the app's main process, and so does this. A refusal is this step's red, in
        // the words of the state it refused on; `gone` would mean the first quit finished inside 50 ms,
        // which is its own finding.
        own.signal('SIGINT')
        await sleep(50)
        own.signalApp('SIGINT')
        await waitFor(
          'the app to exit',
          // ⚠️ **CDP going quiet, with a deadline — and the deadline is the only thing 162 changed
          // here.** `probe` cannot hang; the bare `fetch` it replaces could, and did, in this file's
          // sibling.
          //
          // ⛔ **The port was tried as the predicate and is deliberately NOT used** (162). "The
          // process released its listener" sounds stricter and is a different subject: measured,
          // an Electron in dev holds its debug port for **minutes** after it has quit — 4½ minutes
          // for a plain app with one Codex session in `resume-live-smoke.mjs`, 99.5 s here — and
          // that cost is Electron's teardown under `electron-vite dev`, not this app being held.
          // Waiting on it turned steps 39 and 42 red for a quantity neither of them is about: what
          // 070 and 073 assert is the ORDERED SHUTDOWN — sidecars removed, provider children gone,
          // the quit not queued behind the projection — and each of those has its own assertion
          // below. The lingering process is a real measurement and it is in the response, not
          // smuggled in here as a bound nobody chose.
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

        // ⛔ **All three readings are TAKEN before any of them throws** (163). Each one is a
        // different step of `app-lifetime.ts`'s ordered shutdown, in order — so together they say
        // HOW FAR the teardown got, which is the question `162` could not answer about this step's
        // four failures and the question `163` was dispatched to settle. Throwing on the first
        // reading, as this did, threw away the other two: every historical failure of this step
        // reports "the WAL sidecar survived" and nothing whatever about the children or the session.
        const survivors = providers.filter(({ pid }) => stillAlive(pid))
        const [row] = JSON.parse(
          queryDatabase(dbPath, 'SELECT status FROM provider_session') || '[]',
        )
        const walLeft = existsSync(`${dbPath}-wal`)
        const failures = []
        // 1 · `closeAllSessions`: no provider child outlived it.
        if (survivors.length > 0) {
          failures.push(
            `${survivors.length} provider process(es) this app started are still running after ` +
              `the quit: ${survivors.map((p) => p.pid).join(', ')}`,
          )
        }
        // 2 · The conversation is recorded as over.
        if (!row) failures.push('the quit left no session row at all')
        if (row && row.status !== 'ended') {
          failures.push(`the quit left the session as "${row.status}" rather than ended`)
        }
        // 3 · `closeDatabase`: SQLite removes the sidecars when the last connection closes, so a
        //     surviving `-wal` means this step never ran.
        if (walLeft) {
          failures.push(
            'the WAL sidecar survived a double quit — the second signal exited the app through ' +
              'the middle of its own shutdown, which is exactly 068 finding 1',
          )
        }
        if (failures.length > 0) {
          throw new Error(
            `${failures.join(' · ')} — the ordered shutdown reached: sessions closed=` +
              `${survivors.length === 0} session ended=${row ? row.status === 'ended' : 'no row'} ` +
              `database closed=${!walLeft}`,
          )
        }

        return (
          `two SIGINTs 50ms apart, the second to the app's own main process (722) · database ` +
          `closed cleanly (no -wal) · session recorded as ${row.status} · ` +
          `${providers.length} provider child process(es) all gone ` +
          `(of ${descendants.length} descendants)`
        )
      } finally {
        ownCdp?.close()
        own.stop() // we launched it, we reap it (050) — a no-op if the quit already worked
      }
    })

  const SECOND_LAUNCH_STEP =
    "38b a second launch stands down without taking the running app's debug port (198, 202 §7)"
  if (ATTACH_MODE) {
    skip(SECOND_LAUNCH_STEP, "this step launches a second app onto the first one's userData")
  } else
    await step(SECOND_LAUNCH_STEP, async () => {
      // Asserts `runAsSoleInstance` against a real second process, which `single-instance.test.ts`
      // (injected deps) cannot do: what Chromium does with two browser processes on one
      // `--user-data-dir`, and what the loser touches on its way out.
      //
      // `standDown` must exit rather than `app.quit()`: a graceful quit lets the browser process start
      // the DevTools http handler (measured 3/3, versus 0/3 with `app.exit(0)`), so a second launch
      // would take the running app's debug port, hold it and release it, and every live instrument
      // drives the app through that port.
      //
      // The second launch is given the same port on purpose: that is what a person does, and the only
      // shape in which the port can be taken.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-sole-instance')
      let ownCdp = null
      let second = null
      try {
        ownCdp = await Cdp.attach(port)
        // An identity, not a state: a value planted in the window cannot survive the target being a
        // different process, whereas `document.readyState` also changes when one page finishes loading.
        const mark = `brobot2-sole-instance-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
        await ownCdp.evaluate(
          `window.__brobot2SoleInstanceMark = ${JSON.stringify(mark)}; return true`,
        )

        // The second launch, onto the first one's userData and asking for the same debug port.
        // `reuse: true`: deleting the directory would make it a different userData and the step vacuous.
        second = await launchApp(port, {}, 'user-data-sole-instance', {
          reuse: true,
          contender: true,
        })

        // The witness is polled: `ourDescendants` right after `launchApp` finds 0 processes because
        // `pnpm → electron-vite → Electron` is not built yet, and "0 of 0 survived" is a verdict about
        // nothing. Polling accumulates every pid the second launch ever had.
        const seen = new Map()
        for (let tick = 0; tick < 60; tick++) {
          for (const child of ourDescendants(second.pid)) {
            seen.set(child.pid, child)
            second.remember(child.pid)
          }
          await sleep(200)
        }
        const secondDescendants = [...seen.values()]

        // The running app still answers on its own port; otherwise a smoke could silently drive a
        // process that is about to exit.
        const stillOurs = await ownCdp.evaluate(`return window.__brobot2SoleInstanceMark ?? null`)
        if (stillOurs !== mark) {
          throw new Error(
            `the window behind this debug port is no longer the one we marked (got ` +
              `${JSON.stringify(stillOurs)}) — the port moved to the second launch`,
          )
        }
        // `probe` returns a `Response` and throws on a dead socket, so the status is what has to be read.
        const version = await probe(`http://127.0.0.1:${port}/json/version`)
        if (!version.ok) {
          throw new Error(
            `the running app's debug port answered ${version.status}, not 200 — it is no longer ours`,
          )
        }

        // And the second process is gone, not merely quitting: anything still alive is a second BroBot
        // on this database.
        const survivors = secondDescendants.filter(({ pid }) => stillAlive(pid))
        const secondAlive = stillAlive(second.pid)
        if (secondAlive || survivors.length > 0) {
          throw new Error(
            `the second launch did not stand down: root ${secondAlive ? 'alive' : 'gone'}, ` +
              `${survivors.length} descendant(s) still running`,
          )
        }
        const kept = `the running app kept its debug port and the window it marked`
        // The port half above is asserted either way. What can be missed is that a second app really
        // started and went; a run that never caught it alive must say so rather than report a clean
        // stand-down.
        if (secondDescendants.length === 0) {
          return notAsserted(
            `${kept} · but no process of the second launch was ever caught alive in 12s of ` +
              'polling, so whether it started and stood down is not something this run saw',
          )
        }
        return (
          `the second launch really started (${secondDescendants.length} process(es) seen) and ` +
          `stood down · ${kept}`
        )
      } finally {
        ownCdp?.close()
        second?.stop()
        own.stop()
      }
    })

  const PROBE_QUIT_STEP = '39 quitting during the model probe leaves no provider child behind (070)'
  if (ATTACH_MODE) {
    skip(PROBE_QUIT_STEP, 'this step quits the app under test, so it must own the app it quits')
  } else
    await step(PROBE_QUIT_STEP, async () => {
      // Quitting shortly after launch can terminate Electron before cleanup runs, leaving a detached,
      // authenticated provider child. `RuntimeScreen` asks for the model catalogue on mount, which
      // spawns both providers (a real child each, up to fifteen seconds, cleaned only in the adapter's
      // `finally`). Unit tests replace processes, so this quits into the window and counts what is
      // left.
      //
      // No conversation is started: the point is the interval before anything else exists, when there
      // are no sessions for `closeAll()` to walk.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-probe-quit')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)
        // This step can prove nothing unless it can say so. Attaching is not instant and a probe is
        // 0.6–1.4 s, so both may already have closed their children by the time CDP answers. The
        // providers are counted, and zero is a failure with an explanation rather than a pass that
        // looks like proof.
        const descendants = ourDescendants(own.pid)
        const providers = providerChildren(descendants)
        if (providers.length === 0) {
          throw new Error(
            'no provider child was alive by the time this step attached, so the probe window was ' +
              'already over and nothing was measured — this step needs to signal the quit without ' +
              'waiting for CDP before it can be trusted',
          )
        }
        ownCdp.close()
        ownCdp = null

        own.signal('SIGINT')
        await waitFor(
          'the app to exit',
          // ⚠️ **CDP going quiet, with a deadline — and the deadline is the only thing 162 changed
          // here.** `probe` cannot hang; the bare `fetch` it replaces could, and did, in this file's
          // sibling.
          //
          // ⛔ **The port was tried as the predicate and is deliberately NOT used** (162). "The
          // process released its listener" sounds stricter and is a different subject: measured,
          // an Electron in dev holds its debug port for **minutes** after it has quit — 4½ minutes
          // for a plain app with one Codex session in `resume-live-smoke.mjs`, 99.5 s here — and
          // that cost is Electron's teardown under `electron-vite dev`, not this app being held.
          // Waiting on it turned steps 39 and 42 red for a quantity neither of them is about: what
          // 070 and 073 assert is the ORDERED SHUTDOWN — sidecars removed, provider children gone,
          // the quit not queued behind the projection — and each of those has its own assertion
          // below. The lingering process is a real measurement and it is in the response, not
          // smuggled in here as a bound nobody chose.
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
        await sleep(2000)

        const survivors = providers.filter(({ pid }) => stillAlive(pid))
        if (survivors.length > 0) {
          throw new Error(
            `${survivors.length} process(es) this app started survived a quit during the model ` +
              `probe: ${survivors.map((p) => p.pid).join(', ')}`,
          )
        }
        return (
          `quit with ${providers.length} provider child process(es) live from the model probe · ` +
          `none survived`
        )
      } finally {
        ownCdp?.close()
        own.stop()
      }
    })

  await step('40 the document refuses a remote fetch it never approved (071)', async () => {
    // `tier-a-rendering.test.ts` proves our renderer emits no `<img>` for a remote destination and
    // that the policy string names what it should. Only the real app shows whether the policy is in
    // force in the document Electron loaded, which decides whether the backstop exists.
    //
    // No agent, no turn, no tokens: the probe is an `<img>` created in the page, the element a
    // model-authored `![](https://…)` would produce.
    //
    // "It did not load" proves nothing alone: with no route to the internet the remote image fails
    // either way, policy or not. The `securitypolicyviolation` event separates them, so that is
    // asserted; the inline image is attempted for the same reason, so a renderer unable to load any
    // image does not read as a pass.
    const verdict = await cdp.evaluate(`
        const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')
        const violations = []
        const onViolation = (e) => violations.push({ uri: e.blockedURI, directive: e.effectiveDirective })
        document.addEventListener('securitypolicyviolation', onViolation)
        const attempt = (src) => new Promise((resolve) => {
          const img = new Image()
          img.onload = () => resolve('loaded')
          img.onerror = () => resolve('refused')
          img.src = src
          setTimeout(() => resolve('timeout'), 5000)
        })
        const remote = await attempt('https://example.com/brobot2-smoke-probe.png')
        // A same-document data: URL, which the policy permits — the non-vacuity half. A REAL 1×1
        // PNG: the first draft used a truncated GIF, which the decoder rejected, and the step then
        // reported a policy refusal that was nothing of the kind.
        const inline = await attempt(
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        )
        await new Promise((r) => setTimeout(r, 250))
        document.removeEventListener('securitypolicyviolation', onViolation)
        return { meta: meta ? meta.getAttribute('content') : null, remote, inline, violations }
      `)
    if (verdict.inline !== 'loaded') {
      throw new Error(
        `the permitted inline image did not load (${verdict.inline}) — this step cannot tell a CSP ` +
          'refusal from a broken renderer, so it proves nothing until that is fixed',
      )
    }
    if (verdict.remote === 'loaded') {
      throw new Error(
        'a remote image loaded in the app document: there is no CSP in force here, and a reply ' +
          'containing one is a click-free outbound beacon (069 finding 2)',
      )
    }
    const blocked = verdict.violations.filter((v) => v.uri.startsWith('https://'))
    if (blocked.length === 0) {
      throw new Error(
        `the remote image did not load (${verdict.remote}) but no securitypolicyviolation fired — ` +
          'it may have been refused by the network rather than by the policy, which is not the ' +
          'property under test',
      )
    }
    // Which deliveries are present. Dev has only the header; a packaged document has both, and
    // both carry the same string — so this is a report, not an assertion about which one fired.
    const delivered = verdict.meta ? 'meta tag + header' : 'header only (dev)'
    return `remote image refused by img-src · inline image still loads · policy delivered by ${delivered}`
  })

  await step('41 the approval card shows the whole command, tail and all (071)', async () => {
    // The unit suite proves the event carries the whole command and the SSR test proves the
    // component renders what it is given. Between them is the real CLI building a real
    // 'canUseTool' call with whatever 'title'/'displayName' it sends; if the SDK ever sends one,
    // the card would show the sentence and the command, and this step notices.
    //
    // The command is long, harmless and carries its witness at the end, past any 200-character
    // slice. It must be one the CLI asks about: `echo … && echo …` is read-only to the Claude CLI
    // and runs with no card, so the step would wait out 120 s. A `touch` asks; the card is denied
    // below, so nothing is written.
    const MARKER = 'BROBOT2-TAIL-071'
    const command = `echo "${'padding '.repeat(30)}" && touch ${MARKER}.txt`
    if (command.length < 220) throw new Error('the smoke command is no longer past the old bound')
    // Claude, because `summarizeForDetail` is Claude's — and on the cheap model, per policy.
    await placeSession(cdp, {
      forced:
        "provider: claude — summarizeForDetail is Claude's (+ model, the 038 cheap-model policy)",
      provider: 'claude',
      model: CHEAP_CLAUDE,
      cwd: mkdtempSync(join(tmpdir(), 'brobot2-smoke-071-')),
      prompt: `Run exactly this shell command and nothing else: ${command}`,
    })
    const card = await waitFor(
      'the approval card for the long command',
      async () =>
        await cdp.evaluate(`
          const detail = document.querySelector('[data-cy=permission-detail]')
          if (!detail) return null
          const omitted = document.querySelector('[data-cy=permission-detail-omitted]')
          const summary = document.querySelector('[data-cy=permission-summary]')
          return {
            text: detail.textContent,
            scrolls: detail.scrollHeight > detail.clientHeight,
            omitted: omitted ? omitted.textContent.trim() : null,
            summary: summary ? summary.textContent.trim() : null,
          }
        `),
      120_000,
    )
    if (!card.text.includes(MARKER)) {
      throw new Error(
        `the card showed ${card.text.length} characters and the tail was not among them — the ` +
          'disclosure is lossy again (069 finding 1)',
      )
    }
    // And the head, on the same card: an `echo` needs no card, so a model running the command in two
    // parts would put `touch …` alone on the card, and this step would call 26 characters "the
    // whole command". Head and tail, one card.
    if (!card.text.includes(`echo "${'padding '.repeat(30)}"`)) {
      throw new Error(
        `the card showed ${card.text.length} characters and not the command's head — the model ` +
          'ran it in parts, and the echo half needs no card since 728 (R93)',
      )
    }
    if (card.omitted !== null) {
      throw new Error(
        `a command of ${command.length} characters was marked truncated: ${card.omitted}`,
      )
    }
    await cdp.evaluate(CLICK('permission-deny')) // nothing needs to RUN for this to be proved
    return (
      `the whole ${command.length}-character command reached the card` +
      (card.summary
        ? ` · the SDK sent a title: "${card.summary}"`
        : ' · no SDK title, as measured') +
      (card.scrolls ? ' · the block scrolls' : '')
    )
  })

  const IMPORT_QUIT_STEP = '42 a quit during catch-up import is not held for the projection (073)'
  if (ATTACH_MODE) {
    skip(IMPORT_QUIT_STEP, 'this step quits the app under test, so it must own the app it quits')
  } else
    await step(IMPORT_QUIT_STEP, async () => {
      // A quit during a catch-up pass must not wait for the full derived build: the import passes the
      // coordinator's cancellation predicate. On a large history the window would otherwise go and
      // then nothing happen for as long as the projection takes.
      //
      // Unit tests prove the predicate reaches the derive inside a fake store. Only the real app shows
      // a real ⌘Q, through Electron's quit machinery and `app-lifetime`'s ordered shutdown, finishing
      // promptly with the interrupted build publishing nothing.
      //
      // Zero tokens, no provider contacted: the transcript is planted, and the adopt pass reads
      // whatever is in the provider home. It is large enough for more than one batch of the default
      // two thousand lines, so there are boundaries to stop at, and every record carries a `content`
      // array, the fan-out shape no suite fixture had.
      const port = await freePort()
      const userData = join(EVIDENCE, 'user-data-import-quit')
      const cwd = join(SCRATCH, 'import-quit')
      mkdirSync(cwd, { recursive: true })
      // The provider's own layout, planted so discovery finds it on the first pass. The directory rule
      // mirrors `claudeProjectDirName` (every non-alphanumeric becomes a dash) and is written out
      // because this script may not import from the workspace. BroBot's own home is read from the app.
      const planted = join(
        userData,
        PROVIDER_HOMES_DIRNAME,
        HOME_FOLDER,
        BROBOT_PROFILE_ID,
        'claude',
        'projects',
        cwd.replace(/[^a-zA-Z0-9]/g, '-'),
      )
      const sessionId = 'smoke-import-quit-0001'
      const FRAMES = 30_000
      const lines = []
      for (let i = 0; i < FRAMES; i++) {
        lines.push(
          JSON.stringify(
            i % 2 === 0
              ? {
                  type: 'user',
                  sessionId,
                  cwd,
                  timestamp: '2026-01-01T00:00:00.000Z',
                  message: { content: `ask ${i}` },
                }
              : {
                  type: 'assistant',
                  sessionId,
                  cwd,
                  timestamp: '2026-01-01T00:00:00.000Z',
                  message: {
                    content: [
                      { type: 'text', text: `reply ${i}` },
                      {
                        type: 'tool_use',
                        id: `call_${i}_a`,
                        name: 'Bash',
                        input: { command: 'ls' },
                      },
                      {
                        type: 'tool_use',
                        id: `call_${i}_b`,
                        name: 'Read',
                        input: { file_path: '/x' },
                      },
                    ],
                  },
                },
          ),
        )
      }
      // The app is launched first and the transcript planted into the running install: `launchApp`
      // deletes the whole user-data directory as its first statement, so planting before launch is
      // lost. Planting after is safe because discovery is not automatic; the pass is started
      // explicitly by `adoptSessions()` below.
      const own = await launchApp(port, {}, 'user-data-import-quit')
      mkdirSync(planted, { recursive: true })
      writeFileSync(join(planted, `${sessionId}.jsonl`), `${lines.join('\n')}\n`)
      const dbPath = join(userData, 'brobot2.sqlite')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)
        // Fired, never awaited: the pass is background work by design, and this step is about what
        // happens to a quit that lands in the middle of it. Awaiting it would measure the opposite.
        await ownCdp.evaluate('void window.api.runtime.adoptSessions(); return true')
        // Let the derive get its teeth into the file: the point of the finding is a quit DURING the
        // build, so this waits for its rows to be landing rather than quitting into an empty one.
        await waitFor(
          'the import to start writing its rows',
          () => {
            if (!existsSync(dbPath)) return null
            try {
              const [row] = JSON.parse(
                // A build writes into a generation above 0; a conversation this app runs writes 0.
                queryDatabase(dbPath, 'SELECT count(*) AS n FROM events WHERE generation > 0') ||
                  '[]',
              )
              return row && row.n > 0 ? row.n : null
            } catch {
              return null
            }
          },
          120_000,
        )

        ownCdp.close()
        ownCdp = null

        const askedAt = Date.now()
        own.signal('SIGINT')
        await waitFor(
          'the app to exit',
          // CDP going quiet, with a deadline: `probe` cannot hang. The port is deliberately not the
          // predicate: an Electron in dev holds its debug port for minutes after quitting (teardown under
          // `electron-vite dev`), which says nothing about the ordered shutdown asserted below.
          async () => {
            try {
              await probe(`http://127.0.0.1:${port}/json/version`)
              return null
            } catch {
              return true
            }
          },
          120_000,
        )
        const quitMs = Date.now() - askedAt
        await sleep(2000) // the tail of the shutdown, after CDP stops answering

        // 1 · The quit was not held for the build. A bound rather than a stopwatch: the ordered shutdown
        //     still closes sessions, drains admitted work and closes SQLite; what must not happen is the
        //     derive of a 30,000-frame transcript being something it waits on.
        if (quitMs > 20_000) {
          throw new Error(
            `the app took ${(quitMs / 1000).toFixed(1)}s to exit after one quit while a catch-up ` +
              'import was running — the derive is still being waited on',
          )
        }

        // 2 · Nothing was left half-projected. The state may be "not derived at all" or "derived through
        //     the whole file"; a cancelled build must never produce a projection that covers lines it
        //     never read.
        //     `readable` is scoped to the active generation: a stopped build leaves partial rows under a
        //     generation nothing reads, collected later in bounded steps, so `count(*) FROM events`
        //     would count exactly the rows that are correctly invisible.
        const [row] = JSON.parse(
          queryDatabase(
            dbPath,
            `SELECT (SELECT count(*) FROM events WHERE generation > 0) AS written,
                    (SELECT count(*) FROM events e JOIN derived_generation g
                       ON g.session_id = e.session_id AND g.active = e.generation) AS readable,
                    (SELECT coalesce(max(derived_through), 0) FROM derived_generation) AS through,
                    (SELECT coalesce(max(active), -1) FROM derived_generation) AS active`,
          ) || '[]',
        )
        if (!row) throw new Error('the quit left no database to read')
        if (row.through > FRAMES) {
          throw new Error(
            `the projection claims to cover ${row.through} lines of a file holding ${FRAMES} — ` +
              'a build that was stopped published its count anyway',
          )
        }
        // 3 · **A stopped build published nothing.** Either the generation was promoted with a whole
        //     projection behind it, or it was abandoned and nothing of it is READABLE.
        if (row.through === 0 && row.readable > 0) {
          throw new Error(
            `${row.readable} event(s) are readable from a generation that was never promoted — a ` +
              'cancelled build must leave the previous projection, not half of a new one',
          )
        }
        // 4 · **The build had started**, so the quit landed in it and something was measured.
        if (row.written === 0) {
          throw new Error('the quit left no rows of the build at all, so nothing was measured')
        }

        return (
          `${FRAMES} planted lines · quit answered in ${(quitMs / 1000).toFixed(1)}s · ` +
          `${row.readable} readable of ${row.written} written ` +
          `(active generation ${row.active}) · read through line ${row.through}`
        )
      } finally {
        ownCdp?.close()
        own.stop() // we launched it, we reap it (050) — a no-op if the quit already worked
        rmSync(join(planted, `${sessionId}.jsonl`), { force: true })
      }
    })

  await step(
    '43 a link back to this app’s own page cannot drop every live session (074)',
    async () => {
      // The link-click step clicks a link to a different document, which `permitsNavigation` refuses. This
      // is the case a guard could wrongly allow: a schemeless link resolving to the app's own entry.
      // Packaged, `fileURLToPath` drops the query so `…/index.html?v=2` normalizes to the entry path; in
      // dev, `?v=2` leaves `pathname` as `/`, which `isEntryPath` folds to the entry.
      //
      // The cost would not be a reload: `main/index.ts` wires the release to `closeSessionsForOwner`, so one
      // model-authored link plus one click would end every conversation in the window. The release hangs
      // off `SESSION_RELEASE_EVENTS`, not `did-start-loading`, which fires for a load about to be refused.
      //
      // Zero tokens: this proves main refuses this destination and the window and its sessions remain. The
      // anchor is built in the page with the exact `href` a model would have written.
      const opened = await cdp.evaluate(
        `return document.querySelectorAll('[data-cy^=open-session-]').length`,
      )
      const marker = `self-nav-${opened}-${Date.now()}`
      await cdp.evaluate(`window.__brobot2SelfNav = ${JSON.stringify(marker)}; return true`)

      // Both spellings, one after the other, each clicked in the same evaluate that creates it: the
      // transcript re-renders as events settle, so finding and clicking in two calls races a detached
      // element and reports a TypeError that says nothing about the guard.
      const clicks = []
      for (const href of ['?v=2', 'index.html']) {
        const seen = await cdp.evaluate(`
        const a = document.createElement('a')
        a.href = ${JSON.stringify(href)}
        a.textContent = 'refresh'
        document.body.appendChild(a)
        const resolved = a.href
        a.click()
        a.remove()
        return { raw: ${JSON.stringify(href)}, resolved, doc: location.href }`)
        // Non-vacuity: if this did NOT resolve to the document the app has loaded, the click exercised the
        // ordinary refusal and proved nothing new.
        const [target, here] = [new URL(seen.resolved), new URL(seen.doc)]
        if (
          target.origin !== here.origin ||
          target.pathname.replace(/index\.html$/, '') !== here.pathname.replace(/index\.html$/, '')
        ) {
          throw new Error(
            `INCONCLUSIVE: "${href}" resolved to ${seen.resolved}, which is not this document ` +
              `(${seen.doc}) — this step only means something for a SELF-navigation`,
          )
        }
        clicks.push(seen)
      }

      // Polled for the whole window rather than sampled once after a sleep: a single late check can
      // only be wrong in one direction, and a slow navigation would pass it.
      const deadline = Date.now() + 5000
      let after
      for (;;) {
        after = await cdp.evaluate(
          `return { marker: window.__brobot2SelfNav ?? null, href: location.href,
                  app: Boolean(document.querySelector('[data-cy=new-conversation]')),
                  tabs: document.querySelectorAll('[data-cy^=open-session-]').length }`,
        )
        if (after.marker !== marker || !after.app) {
          throw new Error(
            `the window renavigated to its own document — the renderer was replaced (now at ` +
              `${after.href}), which is what closes every live session`,
          )
        }
        if (Date.now() > deadline) break
        await sleep(250)
      }
      // The sessions are the point. A document that survived while its conversations were closed
      // underneath it would be a green step over the exact damage the finding is about.
      if (after.tabs !== opened) {
        throw new Error(`${opened} open conversation(s) before the clicks, ${after.tabs} after`)
      }
      await cdp.screenshot('self-nav-refused')

      return (
        `clicked ${clicks.map((c) => `"${c.raw}" → ${c.resolved}`).join(' and ')} · document ` +
        `survived 5s at ${after.href} · ${after.tabs} conversation(s) still open`
      )
    },
  )
}
