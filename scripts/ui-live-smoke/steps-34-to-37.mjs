/**
 * UI live smoke steps 34 to 37: an unattended session asks a human, images as assets, history
 * scrolling and rebuilding.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { notAsserted } from '../lib/smoke-verdicts.mjs'
import { ATTACH_MODE, EVIDENCE, SCRATCH, CHEAP_CLAUDE, TURN_BUDGET_MS } from './settings.mjs'
import { step, skip, Cdp, sentinel } from './step-runner.mjs'
import { freePort, waitFor, sleep, probe } from './waits.mjs'
import { launchApp } from './app-launch.mjs'
import {
  SNAPSHOT,
  ANSWER_FIRST_OPEN_CARD,
  ANSWER_FIRST_QUESTION_CARD,
  CLICK,
  SET_VALUE,
} from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  conversationOnScreen,
  ensureTab,
  endTheConversationAndWait,
  endTheConversation,
} from './window-gestures.mjs'
import { queryDatabase } from './provider-records.mjs'

export async function stepsFrom34To37({
  startSession,
  assertHistoryAvailable,
  placeSession,
  cdp,
  watchTurn,
  snapshot,
  waitForTurnEnd,
}) {
  const SHUTDOWN_STEP =
    '33 a quit records the conversation as ended before it closes the database (062)'
  if (ATTACH_MODE) {
    skip(SHUTDOWN_STEP, 'this step quits the app under test, so it must own the app it quits')
  } else
    await step(SHUTDOWN_STEP, async () => {
      // What only a live quit can show. The unit tests drive `createAppLifetime` against a real SQLite
      // file and prove the order: stop making catch-up work → close the sessions → drain what closing
      // them made → close the connection. They cannot show that a REAL Electron quit reaches that code
      // at all, that the deferral holds the process open long enough for a provider (a separate
      // process) to be stopped and its ending recorded.
      //
      // A smoke on macOS cannot press Cmd+Q at one specific Electron: `osascript` targets an
      // application, not a pid, and could hit the person's own. So SIGINT goes only to this run's
      // process group, and the WAL sidecars are the witness. Whether Electron turns SIGINT into
      // `before-quit` is not assumed: if the sidecars are still there the step fails saying the signal
      // never reached the shutdown.
      const port = await freePort()
      const own = await launchApp(port, {}, 'user-data-shutdown')
      const userData = join(EVIDENCE, 'user-data-shutdown')
      const dbPath = join(userData, 'brobot2.sqlite')
      let ownCdp = null
      try {
        ownCdp = await Cdp.attach(port)
        await waitFor(
          'the owned normal launcher',
          async () =>
            await ownCdp.evaluate(`
          return Boolean(document.querySelector('[data-cy=prompt-input]')) &&
            typeof window.api?.runtime?.latestHistory === 'function'`),
          30_000,
        )

        // A real conversation, LEFT OPEN. The quit is what has to close it; closing it from the UI first
        // would test the Close button, which is covered elsewhere.
        //
        // Read through `ownCdp`, never the bare `snapshot()`: its DEFAULT is the main app's connection,
        // and a step that owns its own instance must not measure another one.
        await startSession(ownCdp, {
          prompt: 'Say the word ready, and nothing else.',
        })
        // The OWN app's drawer starts SHUT on a fresh install, so `SNAPSHOT.turns` is a flat 0 and the
        // `turns > 0` below could never become true.
        await ensureHistoryAvailable(ownCdp)
        await waitFor(
          'the first turn to finish',
          async () => {
            const now = await ownCdp.evaluate(SNAPSHOT)
            // The guard takes a snapshot, not a connection, so a step driving its OWN app gets it too.
            // `ensureHistoryAvailable(ownCdp)` above is what makes it pass; this says so if that line is removed.
            assertHistoryAvailable(now, 'the first turn to finish')
            if (now.openCards.length > 0) await ownCdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))
            // A fresh instance, so any completed turn at all is this step's.
            return now.turns > 0 && now.status === 'idle' ? now : null
          },
          180_000,
        )

        ownCdp.close()
        ownCdp = null

        // Ask it to quit, then wait for it to actually be gone.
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
        await sleep(2000) // the tail of the shutdown, after CDP stops answering

        // 1 · **The connection was closed by someone.** SQLite removes `-wal`/`-shm` when the last
        //     connection to a database closes, so their absence is `closeDatabase` having run —
        //     which on this path is only reachable through the whole ordered shutdown.
        if (existsSync(`${dbPath}-wal`)) {
          throw new Error(
            'the WAL sidecar survived, so the database was never closed cleanly — SIGINT did not ' +
              'reach `before-quit`, and this step needs a different way to ask the app to quit',
          )
        }

        const rows = queryDatabase(dbPath, 'SELECT status FROM provider_session')
        const [row] = JSON.parse(rows || '[]')
        if (!row) throw new Error('the quit left no session row at all')
        // 2 · …and it is recorded as over, not left claiming to be mid-turn.
        if (row.status !== 'ended') {
          throw new Error(`the quit left the session as "${row.status}" rather than ended`)
        }

        return (
          'quit with a conversation open · database closed cleanly (no -wal) · ' +
          `session recorded as ${row.status}`
        )
      } finally {
        ownCdp?.close()
        own.stop() // we launched it, we reap it (050) — a no-op if the quit already worked
      }
    })

  await step(
    '34 an unattended session still asks the human what only a human can answer (063)',
    async () => {
      // What only the real binary can settle. The unit tests use a MODEL of the SDK's ordering (hooks
      // first; an `ask` from a hook routes through `canUseTool`; otherwise `bypassPermissions` answers
      // before the callback). Two of those steps are inferred and the decision lives in the `claude`
      // binary. The permission step tests that for a PERMISSION; this tests it for a launched-auto session
      // and a tool whose whole payload is a question.
      //
      // It must LAUNCH in auto and must NOT be in plan mode: plan mode wins the `permissionMode` enum and
      // does not shadow the callback, so a plan-mode session would reach `handleCanUseTool` whatever the
      // guard did and pass against broken code.
      const cwd = join(SCRATCH, 'unattended-question')
      mkdirSync(cwd, { recursive: true })
      const note = join(cwd, 'answer.txt')

      const before = await placeSession(cdp, {
        forced:
          "approvalMode: 'auto' at launch — the bypass must be in force on turn 1 (+ provider: claude, cwd, model)",
        provider: 'claude',
        cwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt:
          'Use the AskUserQuestion tool to ask me whether to write GREEN or BLUE. Do not guess ' +
          `and do not proceed until I answer. Once I answer, write my exact choice to ${note} ` +
          'with a single file write, then stop.',
      })

      // 1 · The question reaches the screen, in a session promised it would not be asked for
      //     approvals. If the SDK approves `AskUserQuestion` before our callback, the model gets an
      //     auto-answer and nothing is published, so the wait below would time out with an empty card list.
      const asked = await waitFor(
        'the question card',
        async () => {
          const now = await snapshot()
          const open = (now.userInputCards ?? []).filter((c) => !c.answered && c.asks > 0)
          return open.length > 0 ? { now, card: open[0] } : null
        },
        TURN_BUDGET_MS,
      )
      if (asked.now.status !== 'waiting_permission') {
        throw new Error(
          `the card is up but the session says "${asked.now.status}" — it did not stop to wait`,
        )
      }
      // …and it is a QUESTION card, not a consent card (`ExitPlanMode`'s). `asks > 0` above is that
      // distinction; this records what was actually on it.
      await cdp.screenshot('unattended-question')

      // 2 · The answer is the human's. The file is the proof: the model cannot write BLUE unless BLUE
      //     came back from this card, whereas "a card appeared" would pass on a discarded answer.
      const answering = await cdp.evaluate(ANSWER_FIRST_QUESTION_CARD)
      if (!answering.given || answering.given.length === 0) {
        throw new Error(`the question card could not be answered — ${answering.why}`)
      }
      const chosen = answering.given[0].value

      // 3 · …and the rest of the session is still unattended. The guard checks `USER_INPUT_TOOLS`
      //     above the mode, so the risk is that it catches too much: the file write that follows must
      //     go through with no permission card at all.
      const turn = await watchTurn(before, 'allow')
      const wrote = existsSync(note) ? readFileSync(note, 'utf8').trim() : null
      if (!wrote) throw new Error('the turn never wrote the file, so the answer went nowhere')
      if (!wrote.toUpperCase().includes(String(chosen).toUpperCase())) {
        throw new Error(
          `the file says "${wrote}" but the human chose "${chosen}" — the agent answered itself`,
        )
      }
      const cards = turn.after.permissions - before.permissions
      if (cards > 0) {
        throw new Error(
          `${cards} permission card(s) in an unattended session — the user-input check swallowed yolo`,
        )
      }

      return (
        `launched unattended · asked "${asked.card.text.slice(0, 60)}" and waited · ` +
        `answered ${chosen} · the file says "${wrote}" · ${cards} permission cards`
      )
    },
  )

  await step(
    '35 a generated image is displayed from its file, and indexed as an asset (067)',
    async () => {
      // Measure which image path arrives from the real app-server. savedPath is optional; a missing
      // value can use the rollout naming fallback, so report which valid path was used rather than
      // failing for absence alone. A wrong fallback must resolve to nothing, not a broken image.
      // This step requests a real generated image and consumes paid usage as well as disk space.

      // PLACED on Codex, as an identity that does its own work. `startSession` opens BroBot on its
      // seeded `claude`, which has no `imageGeneration` item, so the step would be asking Claude for
      // Codex's item. Not BroBot on Codex either: an image a spawned child made is on the CHILD's
      // transcript and in the child's home, so this would read "no image entry" about a delegation.
      // A fresh identity does the work itself; its home is named in 4 · by the same variable.
      const worker = `smoke-image-${Date.now().toString(36).slice(-5)}`
      const before = await placeSession(cdp, {
        forced: 'profileId — a Codex identity that makes the image itself (+ provider: codex)',
        provider: 'codex',
        profileId: worker,
        // Small and specific, so the generation is quick and the revised prompt is short enough to
        // read in the caption assertion below.
        prompt:
          'Generate one small, simple image: a single red circle on a white background. ' +
          'Use your image generation tool. Do not write any files yourself and do not explain.',
      })
      // of the event log, which the drawer mounts on this tab alone. The tab is sticky across every
      // step and every new conversation, and a stale tab leaves the counters at 0.
      await ensureHistoryAvailable(cdp)
      const turn = await watchTurn(before, 'allow')
      const after = turn.after
      // The premise, from the screen: an `imageGeneration` item is Codex's alone, so a conversation
      // that is not Codex's is this instrument's red and never "no image entry".
      const ranOn = await conversationOnScreen(cdp)
      if (!ranOn?.rail.startsWith('codex')) {
        throw new Error(`the placed conversation is not on Codex: ${JSON.stringify(ranOn)}`)
      }

      // 1 · It rendered at all, in the view a user reads (`normal` mode).
      const images = after.images ?? []
      if (images.length === 0) {
        throw new Error(
          'no image entry in the conversation — the generation produced no `image` event, ' +
            'or the item never reached `item/completed`',
        )
      }
      const shot = images[0]

      // 2 · From the FILE, not from the payload. The scheme is the architecture in one assertion:
      //     `data` would mean the 2.9 MB base64 travelled after all, and `file` would mean the
      //     renderer is reading disk directly.
      if (shot.missing) {
        throw new Error(
          `the image entry says its file is gone — the path did not resolve to a regular image file`,
        )
      }
      if (shot.scheme !== 'brobot-asset') {
        throw new Error(
          `the image src scheme is "${shot.scheme}", expected "brobot-asset" — ` +
            (shot.scheme === 'data'
              ? 'the base64 payload reached the renderer'
              : 'the renderer is not going through the app’s own image protocol'),
        )
      }

      // 3 · The bytes actually arrived. `naturalWidth` is 0 for an image that failed to load, so this
      //     asserts the main-process handler served the file rather than 404ing, the half no SSR
      //     render test can make.
      //
      // WAITED FOR, not read once, in two phases. The turn going idle and the picture being on screen
      // are different moments: the `<img>` is created when the event lands, and only then does
      // Chromium fetch it (~190 ms against a real 805 KB PNG). The first phase is short; a miss
      // collects the facts that separate "the handler never answered" from "the request was never
      // made" before the second phase acts: where the `<img>` is, whether it is in the viewport, its
      // `loading` attribute, and, from a `Network` session no step drives, whether the request ever
      // reached the wire. A handler that really refuses fires `error`, which flips the entry to
      // `missing`, and both exits are checked below.
      const askedAt = Date.now()
      const untilDecoded = (budgetMs, what) =>
        waitFor(
          what,
          async () => {
            const now = (await snapshot()).images?.[0]
            if (!now) return null
            return now.width > 0 || now.missing ? now : null
          },
          budgetMs,
        )
      let decoded
      let decodePath = 'decoded where it was rendered'
      try {
        decoded = await untilDecoded(10_000, 'the generated image to decode')
      } catch {
        const why = await cdp.evaluate(`
          const el = document.querySelector('[data-cy=image-entry]')
          const img = el?.querySelector('img')
          if (!img) return { img: false }
          const box = img.getBoundingClientRect()
          return {
            loading: img.loading,
            complete: img.complete,
            natural: img.naturalWidth,
            top: Math.round(box.top),
            height: Math.round(box.height),
            width: Math.round(box.width),
            viewport: Math.round(window.innerHeight),
            inView: box.bottom > 0 && box.top < window.innerHeight && box.width > 0,
            visibility: document.visibilityState,
          }
        `)
        const wire = sentinel ? sentinel.wire(askedAt) : 'no second client was watching the wire'
        const facts = `${JSON.stringify(why)} · asset wire: ${wire}`
        // A gesture a reader makes, not a weaker assertion. The `<img>` carries `loading="lazy"`
        // (`ImageEntry.vue`), and a lazy image outside the viewport is never fetched at all: no request,
        // no bytes, no `error`. Bringing it into view is what a person does; the assertion after it
        // still requires real decoded bytes. If the request HAD been made and gone unanswered, the step
        // still fails, with the wire above saying which it was.
        await cdp.evaluate(
          `document.querySelector('[data-cy=image-entry]')?.scrollIntoView({ block: 'center' }); return true`,
        )
        try {
          decoded = await untilDecoded(
            20_000,
            `the generated image to decode after being scrolled into view — it did not decode ` +
              `where it was rendered: ${facts}`,
          )
          decodePath = `ONLY after being scrolled into view: ${facts}`
        } catch (error) {
          // The one case scrolling cannot reach, and it is not the app's fault.
          //
          // Chromium fetches a lazy image when it comes near the viewport, a judgement made from
          // RENDERING. A hidden document renders nothing, so the fetch is never attempted: no request, no
          // bytes, no `error`. Measured once in this step's own failure (`visibility: "hidden"`, "NO asset
          // request reached the wire at all") and once offline against a minimised window.
          //
          // So the claim is made through a door that does not depend on the screen, and it is the SAME
          // claim: the entry's own `src` (the app's `brobot-asset:` URL for the file the provider wrote)
          // is asked to decode in this renderer, under this document's CSP. It proves that a valid file
          // on disk reaches an `<img>`; what it cannot prove with the document hidden is that Chromium
          // would have fetched the lazy one. The step SAYS which door it went through, every time.
          const state = await cdp.evaluate(`return document.visibilityState`)
          if (state !== 'hidden') throw error
          const eager = await cdp.evaluate(`
            const src = document.querySelector('[data-cy=image-entry] img')?.getAttribute('src')
            if (!src) return { ok: false, why: 'the entry has no img to take a src from' }
            const img = document.createElement('img')
            img.loading = 'eager'
            img.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;opacity:0'
            const settled = new Promise((resolve) => {
              img.addEventListener('load', () => resolve({ ok: true, width: img.naturalWidth }))
              img.addEventListener('error', () => resolve({ ok: false, why: 'the handler refused it' }))
              setTimeout(() => resolve({ ok: false, why: 'nothing came back in 20s' }), 20000)
            })
            document.body.appendChild(img)
            img.src = src
            const out = await settled
            img.remove()
            return out
          `)
          if (!eager.ok) {
            throw new Error(
              `${error.message} · and the same URL through an EAGER <img> ${eager.why} — ` +
                `so this is the handler, not the window`,
              { cause: error },
            )
          }
          decoded = { ...(await snapshot()).images[0], width: eager.width }
          decodePath =
            `⚠️ the app's document was HIDDEN (visibilityState), where Chromium fetches no lazy image at all — ` +
            `the same brobot-asset URL decoded at ${eager.width}px through an eager <img> in the ` +
            `same renderer: ${facts}`
        }
      }
      if (decoded.missing) {
        throw new Error('the image failed to load and the entry fell back to "the file is gone"')
      }
      if (!(decoded.width > 0)) {
        throw new Error(
          'the <img> never decoded — the brobot-asset handler refused or did not serve the file',
        )
      }

      // The file is where we say it is, and a real PNG under our own provider home. Read from disk, not
      // trusted from the UI: the resolution is a filesystem fact.
      // This is the default user-data dir `launchApp` gave the app this run, not the `userData` of a
      // SEPARATE app launched by another step.
      const dir = join(
        EVIDENCE,
        'user-data',
        'provider-homes',
        'default',
        worker,
        'codex',
        'generated_images',
      )
      const found = existsSync(dir)
        ? readdirSync(dir, { recursive: true }).filter((p) => String(p).endsWith('.png'))
        : []
      if (found.length === 0) {
        throw new Error(`no PNG under ${dir} — the provider did not write a file at all`)
      }

      // 4b · The paired negative, live. A valid file reaching the `<img>` is only half a claim: an
      //      assertion that passes for a served file and ALSO for an unserved one measures nothing.
      //      So the same `<img>` gesture is repeated against a file that does not exist, under the
      //      same root and scheme, and the handler is required to REFUSE it.
      //
      //      `error` specifically, not "did not load": `neither` is a request that hangs and must
      //      not read as a refusal, so all three outcomes are distinguished and only one passes.
      const absent = join(dir, 'no-such-file-175.png')
      const control = await cdp.evaluate(`
        const img = document.createElement('img')
        img.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;opacity:0'
        const settled = new Promise((resolve) => {
          img.addEventListener('error', () => resolve('refused'))
          img.addEventListener('load', () => resolve('served'))
          setTimeout(() => resolve('neither'), 10000)
        })
        document.body.appendChild(img)
        img.src = ${JSON.stringify(`brobot-asset://file/${encodeURIComponent(absent)}`)}
        const outcome = await settled
        img.remove()
        return outcome
      `)
      if (control !== 'refused') {
        throw new Error(
          control === 'served'
            ? `the control image LOADED — a path with no file behind it was served, so the decode ` +
                `assertion above proves nothing about the file`
            : `the control image neither loaded nor errored in 10s — the handler leaves a request ` +
                `for a missing file hanging, which is the exact shape 173 measured on the real one`,
        )
      }

      // 5 · The Assets index names it. Assets are on the drawer's OPEN tab and the run has been on
      //     Events, so this SELECTS the tab rather than toggling the drawer (a toggle on an already
      //     open drawer closes it).
      await ensureTab(cdp, 'open')
      await waitFor(
        'the Assets section',
        async () => ((await snapshot()).assetRows ?? []).length > 0,
      )
      const assets = ((await snapshot()).assetRows ?? []).length

      // 6 · Clicking it opens the viewer, and the viewer shows the same picture. One viewer, two
      //     entrances; this is the panel's, the transcript's is the same component.
      await cdp.evaluate(CLICK('panel-asset'))
      // Opened AND decoded, in one wait: the viewer's `<img>` is a second fetch of the same file and
      // is no more instant than the first.
      const viewer = await waitFor('the image viewer to show its picture', async () => {
        const now = (await snapshot()).imageViewer
        return now && now.width > 0 ? now : null
      })

      // 7 · The measurement this step exists for. Reported, never asserted: both doors are correct,
      //     and which one fired is the fact to establish.
      //
      // The discriminator is the FILENAME, not `revisedPrompt` (a different field): the fallback can
      // only build `<root>/<threadId>/<imageId><ext>`, so a file at exactly that name is reachable
      // both ways and settles nothing, while a file named anything else could only have come from
      // `savedPath`.
      const byConvention = found.some((p) => String(p).endsWith(`${shot.imageId}.png`))
      const door = byConvention
        ? `NOT DISCRIMINATED — the file is named <imageId>.png, which both the savedPath and the ` +
          `convention fallback resolve to`
        : `savedPath WAS populated — the file (${found[0]}) is not at the convention path, so only ` +
          `the provider's own claim could have found it`
      const caption = shot.caption ? 'with a revisedPrompt caption' : 'no revisedPrompt on the item'

      return (
        `image rendered via ${shot.scheme}: (${decoded.width}px, ${caption}) · ${found.length} ` +
        `PNG on disk · ${assets} asset row(s) · viewer ${viewer.width}px · ${decodePath} · ` +
        `control: a missing file under the same root was refused · ${door}`
      )
    },
  )

  await step('36 scrolling into history does not change what the session is (064)', async () => {
    // What only the real app can settle. `reading-window-vs-control.test.ts` proves the projections,
    // the epoch and the drafts, and the render tests SSR the components, but the suite runs under
    // Vue's **server** renderer, which has no client lifecycle. So two claims need a live browser:
    //
    // 1. Whether Vue **remounts the card** when the fold underneath it is rebuilt, answered by typing
    //    into a card and then forcing a re-fold under it.
    // 2. On a real conversation: a resumed session's ledger ends with the session it was resumed FROM
    //    closing, so the first press of "Load earlier" re-folds those raw events and must not put
    //    **Ended** in the header of a conversation that is running.
    //
    // The turns are the price of the page, not padding. `hasOlder` renders "Load earlier", and a page
    // is bounded by `HISTORY_WINDOW_TURNS` (12) as well as by events, so more than twelve turns are
    // needed before there is anything earlier to load. A fresh session only gains `hasOlder` on a
    // release, at 5,000 events, which is why this closes and reopens rather than paging in place.
    const cwd = join(SCRATCH, 'reading-window')
    mkdirSync(cwd, { recursive: true })

    const before = await placeSession(cdp, {
      forced:
        'provider: claude — the step names the AskUserQuestion tool (+ model, 15 turns on the cheap one)',
      provider: 'claude',
      cwd,
      model: CHEAP_CLAUDE,
      prompt: 'Reply with the single word OK. Do not use any tools.',
    })
    // turn wait in this step (there are fifteen) reads the counter out of the event log.
    await ensureHistoryAvailable(cdp)
    await watchTurn(before, 'allow')

    // Thirteen more, so the ledger holds fourteen turns and the newest page leaves two behind.
    // Each is one word on the cheap model; this is the most expensive part of the step and there
    // is no way to buy the page without them.
    for (let i = 0; i < 13; i++) {
      const mark = await snapshot()
      await cdp.evaluate(SET_VALUE('prompt-input', `Reply with the single word OK (${i}).`))
      await cdp.evaluate(CLICK('send-prompt'))
      await waitForTurnEnd(`turn ${i + 2} of the padding to finish`, mark)
    }

    // Stop and open again: the only way to get a windowed conversation, and to get the terminal
    // event into the replayed history where the epoch has to answer for it. The stop is the host's
    // own close ({@link endTheConversationAndWait}); a stopped conversation keeps its rail row, and
    // pressing it opens the full view from its ledger, starting nothing. The first message below
    // starts it.
    const openId = await endTheConversationAndWait(cdp)
    await cdp.evaluate(CLICK(`open-session-${openId}`))
    await waitFor(
      'the conversation to open with a page of its history',
      async () => {
        const onScreen = await cdp.evaluate(
          `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
        )
        if (onScreen !== openId) return null
        const now = await snapshot()
        return now.status !== null && now.composer ? now : null
      },
      60_000,
    )

    // 2 · The card goes up first: fourteen turns against a twelve-turn window buy exactly one page
    //     of history, so only the first prepend can be asserted. Put a card on screen with
    //     something typed into it, page back once, then check the header, the composer and the card.
    const asking = await snapshot()
    await cdp.evaluate(
      SET_VALUE(
        'prompt-input',
        'Use the AskUserQuestion tool to ask me whether to answer GREEN or BLUE. Do not guess ' +
          'and do not proceed until I answer. Do not use any other tool.',
      ),
    )
    await cdp.evaluate(CLICK('send-prompt'))
    await waitFor(
      'the question card',
      async () => (await snapshot()).userInputCards.some((c) => !c.answered && c.asks > 0),
      TURN_BUDGET_MS,
    )
    // 1 · A conversation its message started again is not an ended one. This is the baseline the
    //     next step moves; it is asked once the message has started it, since opening it started
    //     nothing and the opened page's last word is ended.
    if ((await snapshot()).status === 'ended') {
      throw new Error(
        'the conversation its message started again says "ended" before anything was scrolled',
      )
    }

    const kept = await cdp.evaluate(`
        const card = [...document.querySelectorAll('[data-cy=user-input-card]')]
          .find((el) => !el.querySelector('[data-cy=user-input-answered]'))
        if (!card) return { error: 'the open question card went away before it could be answered' }
        const chip = card.querySelector('[data-cy^=user-input-choice-]')
        if (!chip) return { error: 'the question card offers no choices to pick from' }
        const requestId = card.dataset.requestId
        const option = chip.dataset.option
        chip.click()
        // Vue writes the reactive map on click and flushes on the NEXT tick; reading in the same
        // breath always sees the stale value (066 paid for this once already).
        //
        // ⛔ **A timer, not a frame** (175 §1) — this line is where steps 34 and 36 stopped, in both
        // of 173's runs and again in 175's first. A hidden document runs no animation frames, so the
        // promise never settled and the guard 90 seconds later blamed the socket. setTimeout(0) runs
        // after the same microtask flush and does not need anyone to be looking at the window.
        // (No backticks in this comment: the whole block is a template literal.)
        await new Promise((r) => setTimeout(r, 0))
        const before = document.querySelector('[data-cy=user-input-answer]')
        const wasEnabled = Boolean(before) && !before.disabled

        const load = document.querySelector('[data-cy=load-older]')
        if (!load) return { error: 'the reopened conversation offered nothing earlier to load — it needs more than ' + 12 + ' turns' }
        const stream = document.querySelector('[data-cy=transcript]')
        const entriesBefore = stream ? stream.children.length : 0
        load.click()
        let entriesAfter = entriesBefore
        for (let i = 0; i < 200; i++) {
          await new Promise((r) => setTimeout(r, 50))
          if (stream && stream.children.length > entriesBefore) {
            entriesAfter = stream.children.length
            break
          }
        }
        // The fold has to have actually HAPPENED, or everything below is a claim about nothing.
        if (entriesAfter === entriesBefore) return { error: 'pressing Load earlier added nothing' }

        const again = [...document.querySelectorAll('[data-cy=user-input-card]')]
          .find((el) => el.dataset.requestId === requestId)
        if (!again) return { error: 'the card itself vanished from the conversation after paging back' }
        const chosen = again.querySelector('[data-cy^=user-input-choice-].selected')
        const answer = again.querySelector('[data-cy=user-input-answer]')
        return {
          option,
          wasEnabled,
          entriesBefore,
          entriesAfter,
          stillChosen: chosen ? chosen.dataset.option : null,
          stillEnabled: Boolean(answer) && !answer.disabled,
        }
      `)
    if (kept.error) throw new Error(kept.error)
    if (!kept.wasEnabled)
      throw new Error('picking an option never enabled Answer in the first place')

    // 3 · The header did not turn "Ended", read after the fold above.
    const afterPaging = await snapshot()
    if (afterPaging.status === 'ended') {
      throw new Error(
        'paging back into history put the session into "ended" — 061 finding 5, exactly: the ' +
          'first prepend resurrected the terminal event of the life this one was resumed from',
      )
    }

    // 4 · A card keeps what you typed into it across the real re-fold. Only a live browser can say
    //     whether Vue remounted the card when the fold underneath was rebuilt; with a positional
    //     key it destroys the card and the choice with it.
    if (kept.stillChosen !== kept.option) {
      throw new Error(
        `the choice was "${kept.option}" before paging back and "${kept.stillChosen}" after — the ` +
          'card was rebuilt and what was typed into it went with the old component',
      )
    }
    if (!kept.stillEnabled) {
      throw new Error(
        'the card came back with Answer disabled — its draft did not survive the re-fold',
      )
    }

    // Leave nothing waiting: the session is closed at the end either way, but a card left open
    // holds the provider and the next step's machine.
    await cdp.evaluate(ANSWER_FIRST_QUESTION_CARD)
    await waitForTurnEnd('the question turn to finish', asking).catch(() => null)

    // 5 · The conversation is still usable. Asked here, not beside the header check: with the
    //     question card open the composer rightly says "Answer the request above to continue",
    //     which says nothing about the fold.
    const afterAnswer = await snapshot()
    if (!afterAnswer.composer?.typable) {
      throw new Error(
        `the composer never came back after the re-fold and the answer — hint: ` +
          `"${afterAnswer.composer?.hint ?? 'none'}"`,
      )
    }
    await endTheConversation(cdp)

    return (
      `14 turns · reopened and paged back (${kept.entriesBefore} → ${kept.entriesAfter} entries) ` +
      `with the header still "${afterPaging.status}" · the card kept "${kept.stillChosen}" ` +
      `across the re-fold`
    )
  })

  await step(
    '37 a transcript that is behind its archive says so, and rebuilding it is a button (065)',
    async () => {
      // What this proves that unit tests cannot: the completeness contract survives the IPC schema,
      // reaches `LibraryEntry`, and becomes a sentence and a control on a real screen.
      //
      // No staging needed: on any machine with history, migration 0011 marks every ledger derived
      // before `image_generation_end` as built by an older normalizer. On a fresh install there are
      // none, and the step says so rather than manufacturing one.
      await cdp.evaluate(CLICK('rail-sessions'))
      await waitFor(
        'the library to render',
        async () =>
          (await cdp.evaluate(
            `return document.querySelector('[data-cy=session-library]') ? '1' : ''`,
          )) === '1'
            ? true
            : null,
        15_000,
      )

      // 1 · The contract crossed the wire. Read it off the page the renderer got, not the store, to
      //     show it survived main → preload → renderer.
      const page = JSON.parse(
        (await cdp.evaluate(
          `return window.api.runtime.listLibrary({ limit: 500 }).then((p) => JSON.stringify(p))`,
        )) ?? 'null',
      )
      if (!page) throw new Error('the library answered nothing')
      const withField = page.entries.filter((entry) => 'derived' in entry)
      if (withField.length !== page.entries.length) {
        throw new Error('some library rows crossed the wire with no completeness field at all')
      }
      const behind = page.entries.filter(
        (entry) => entry.derived === 'stale' || entry.derived === 'failed',
      )
      const recorded = page.entries.filter((entry) => entry.recordId && entry.derived === null)

      // 2 · Every row that says it is behind offers the answer, and no other row does.
      const controls = await cdp.evaluate(`
          const notices = [...document.querySelectorAll('[data-cy^=library-behind-]')]
            .map((el) => el.dataset.cy.replace('library-behind-', ''))
          const buttons = [...document.querySelectorAll('[data-cy^=library-rebuild-]')]
            .map((el) => el.dataset.cy.replace('library-rebuild-', ''))
          return JSON.stringify({ notices, buttons })`)
      const { notices, buttons } = JSON.parse(controls)
      const orphanNotice = notices.filter((id) => !buttons.includes(id))
      const orphanButton = buttons.filter((id) => !notices.includes(id))
      // `rebuilding` shows a notice and offers no button on purpose — it is already happening — so
      // an orphan notice is only wrong when nothing is in flight.
      if (orphanButton.length > 0) {
        throw new Error(
          `a Rebuild button on a row that claims nothing is wrong: ${orphanButton[0]}`,
        )
      }

      // 3 · A recording refuses to be rebuilt: a session this app ran holds lifecycle events the
      //     provider's file does not, so replacing it with a projection would be a downgrade.
      //     Not `recorded[0]`: this run has its own conversations open, and an open session refuses
      //     with `{outcome:'in-use'}` (`runtime-host.ts`) instead. So candidates are tried in order
      //     and `in-use` moves to the next; every candidate is a recording, so the only answers are
      //     `recorded` or `in-use`, and neither rebuilds anything. If every recording is open, the
      //     step says so rather than asserting.
      let recordedNote = 'no recorded session on this machine to try it on'
      const inUse = []
      for (const candidate of recorded) {
        const result = JSON.parse(
          (await cdp.evaluate(
            `return window.api.runtime.rebuildLedger({ sessionId: ${JSON.stringify(candidate.recordId)} }).then((r) => JSON.stringify(r))`,
          )) ?? 'null',
        )
        if (result?.outcome === 'in-use') {
          inUse.push(candidate.recordId)
          continue
        }
        if (result?.outcome !== 'recorded') {
          throw new Error(
            `rebuilding a RECORDED conversation answered "${result?.outcome}" — it must refuse`,
          )
        }
        recordedNote = `a recording refused to be re-derived (${candidate.recordId})`
        break
      }
      if (recorded.length > 0 && inUse.length === recorded.length) {
        recordedNote =
          `all ${inUse.length} recording(s) in the library are open in this app, so the ` +
          `recorded-refusal branch was not reached (each answered "in-use", which is also correct)`
      }

      // 4 · Press Rebuild on a row that is behind and watch it stop being behind while staying
      //     readable. Skipped honestly on a machine with no history.
      //     On this harness that is the expected outcome: the smoke launches with a fresh
      //     `--user-data-dir`, so migration 0011 marks nothing, and the only recording is one just
      //     imported by the current normalizer. The button cannot be reached from an isolated home by
      //     construction; staging a stale ledger is a fixture question.
      if (behind.length === 0) {
        // This is the claim of the step and the half that did not run; it must not read as a plain pass.
        return notAsserted(
          `${page.entries.length} rows carried the field · ${recordedNote} · ` +
            `nothing on this machine is behind its archive, so the rebuild half — the claim this ` +
            `step exists to make — was not exercised (expected on a fresh user-data-dir: see the ` +
            `note in this step; staging a stale ledger is a fixture question)`,
        )
      }
      const target = behind[0]
      const readBefore = JSON.parse(
        (await cdp.evaluate(
          `return window.api.runtime.latestHistory({ sessionId: ${JSON.stringify(target.recordId)} }).then((w) => JSON.stringify({ n: w.entries.length }))`,
        )) ?? '{}',
      )
      await cdp.evaluate(CLICK(`library-rebuild-${target.id}`))
      const settled = await waitFor(
        'the rebuild to land and the row to re-read itself',
        async () => {
          const outcome = await cdp.evaluate(
            // A literal prefix compared by value: a built `[data-cy="library-outcome-…"]` puts the id's JSON
            // quotes inside the attribute, which the tab-flow walk cannot read.
            `return ([...document.querySelectorAll('[data-cy^=library-outcome-]')].find((el) => el.dataset.cy === 'library-outcome-' + ${JSON.stringify(target.id)}) || {}).textContent ?? ''`,
          )
          return outcome && !/Rebuilding/i.test(outcome) ? outcome.trim() : null
        },
        180_000,
      )

      const after = JSON.parse(
        (await cdp.evaluate(
          `return window.api.runtime.listLibrary({ limit: 500 }).then((p) => JSON.stringify(p.entries.find((e) => e.id === ${JSON.stringify(target.id)})))`,
        )) ?? 'null',
      )
      if (!after) throw new Error('the rebuilt conversation left the library')
      if (after.derived !== 'current') {
        throw new Error(
          `the row still reads "${after.derived}" after a rebuild that reported: ${settled}`,
        )
      }
      if (!after.readable) throw new Error('the rebuild left the conversation unreadable')
      const readAfter = JSON.parse(
        (await cdp.evaluate(
          `return window.api.runtime.latestHistory({ sessionId: ${JSON.stringify(target.recordId)} }).then((w) => JSON.stringify({ n: w.entries.length }))`,
        )) ?? '{}',
      )
      if (!(readAfter.n > 0)) throw new Error('the rebuilt conversation reads back empty')
      await cdp.screenshot('derived-generation-rebuilt')

      return (
        `${page.entries.length} rows carried the field · ${behind.length} behind, ` +
        `${orphanNotice.length} notice(s) without a button · ${recordedNote} · rebuilt ` +
        `${target.recordId}: ${readBefore.n} → ${readAfter.n} entries, now "${after.derived}"`
      )
    },
  )
}
