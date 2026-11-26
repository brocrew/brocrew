/**
 * UI live smoke steps 7e to 11b: light paper, closing, the drawer across a reload, adopting, and
 * export and bundle round trips.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paperFields, chromeInkVerdict, paperVerdict } from '../lib/paper-ground.mjs'
import { claims, asserted } from '../lib/smoke-verdicts.mjs'
import { WIDE_READ_MARK } from '../lib/tab-flow.mjs'
import { SCRATCH, EVIDENCE } from './settings.mjs'
import { step } from './step-runner.mjs'
import { waitFor, sleep } from './waits.mjs'
import { CLICK, SET_VALUE } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  endTheConversation,
  ensureInfoOpen,
  openReopenList,
} from './window-gestures.mjs'
import { claudeHome } from './steps-1-to-6.mjs'

export async function stepsFrom7eTo11b({ cdp, snapshot, startSession, watchTurn }) {
  await step(
    '7e the conversation reads on light paper — and ONLY the conversation does',
    async () => {
      // Asserted here because the thread is at its fullest (messages, a code block, tool rows, notices,
      // an answered permission card), so "light" is checked against the actual conversation.
      // Contrast is measured on the rendered elements: each one's computed colour against the first
      // painted background above it. The unit test proves the tokens; this proves what they became.
      const READ = `
      const rgb = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s); return m ? m[1].split(',').map(Number) : null }
      const over = (fg, bg) => (fg[3] ?? 1) >= 1 ? fg
        : [0,1,2].map((i) => fg[i]*(fg[3]) + bg[i]*(1 - fg[3])).concat(1)
      // The background an element is ACTUALLY read against: composite every translucent layer
      // from the page down onto the element itself. Taking the first ancestor above some alpha
      // threshold is wrong here — the composer, the drawer, the blurred header and every state
      // wash are translucent by design, so a threshold skips exactly the surfaces this step
      // exists to check and measures their text against a surface it is not painted on.
      const seen = (el) => {
        const layers = []
        for (let node = el; node; node = node.parentElement) {
          const c = rgb(getComputedStyle(node).backgroundColor)
          if (c && (c[3] ?? 1) > 0) layers.push(c)
        }
        // Outermost first, then paint inward. White is the floor if nothing is opaque.
        return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1])
      }
      const lum = (c) => { const [r,g,b] = [0,1,2].map((i) => { const s = c[i]/255
        return s <= 0.03928 ? s/12.92 : Math.pow((s+0.055)/1.055, 2.4) })
        return 0.2126*r + 0.7152*g + 0.0722*b }
      const ratio = (fg, bg) => { const a = lum(fg), b = lum(bg)
        const [hi, lo] = a > b ? [a, b] : [b, a]; return Math.round(((hi+0.05)/(lo+0.05)) * 100) / 100 }
      // What a translucent band is composited ONTO — null rather than a throw when it is not on
      // screen, so a missing element is reported by the checks below instead of by a stack trace.
      const onto = (sel) => {
        const el = document.querySelector(sel)
        return el ? seen(el) : null
      }
      const of = (sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const style = getComputedStyle(el)
        const bg = seen(el)
        return {
          bg: style.backgroundColor,
          // What the element is composited onto, so a failure names a real colour.
          on: 'rgb(' + bg.slice(0,3).map(Math.round).join(', ') + ')',
          contrast: ratio(over(rgb(style.color) ?? [0,0,0,1], bg), bg),
        }
      }
      const surface = document.querySelector('[data-cy=conversation-pane]')
      const rail = document.querySelector('[data-cy=side-rail]')
      const drawerEl = document.querySelector('[data-cy=session-drawer]')
      return {
        theme: surface?.dataset.chatTheme ?? null,
        paneBg: getComputedStyle(surface).backgroundColor,
        ${paperFields('surface')}
        paneText: getComputedStyle(surface).getPropertyValue('--text').trim(),
        rootInk: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(),
        // The chrome, which must not move: the rail's own fill and the text token it resolves.
        railBg: getComputedStyle(rail).backgroundImage + '|' + getComputedStyle(rail).backgroundColor,
        railText: getComputedStyle(rail).getPropertyValue('--text').trim(),
        // The drawer is inside the paper conversation pane and must resolve its light
        // tokens too; leaving it on dark app tokens would split the reading surface.
        drawerText: drawerEl ? getComputedStyle(drawerEl).getPropertyValue('--text').trim() : null,
        drawerBg: drawerEl ? getComputedStyle(drawerEl).getPropertyValue('--drawer-bg').trim() : null,
        // …and the fill it actually paints, composited — a token that moved while the paint did not
        // still fails here. The tab strip is the band the eye lands on.
        drawerOn: onto('[data-cy=drawer-tabs]'),
        // ⭐ The two ends of the reading surface, as the COMPOSITED colour each is actually read
        // against. Both bands are translucent and blurred, so each shows whatever is behind it —
        // which is how 080 briefly left the header compositing paper over the app's near-black
        // while the composer sat on real paper: *"too gray, it looks like it's disabled"*. One
        // surface, so one background; a difference here is a theme scope that lost an end.
        headerOn: onto('[data-cy=session-header]'),
        composerOn: onto('[data-cy=composer-band]'),
        // Every element the brief names, read where it actually sits.
        title: of('[data-cy=conversation-title]'),
        assistant: of('[data-cy=assistant-message]'),
        user: of('[data-cy=user-message]'),
        code: of('[data-cy=assistant-markdown] pre'),
        tool: of('[data-cy=tool-entry], [data-cy=tool-run]'),
        card: of('[data-cy=permission-card]'),
        notice: of('[data-cy^=notice-]'),
        hint: of('[data-cy=composer-hint]'),
        input: of('[data-cy=prompt-input]'),
      }`

      // The drawer is open for both readings, because check 2b below is about the drawer — and on
      // the SAME tab for both, or `dark` and `light` would be two different drawers and the
      // difference would read as drift.
      await ensureHistoryAvailable(cdp)

      // Paper is what the app opens on, and the dark ramp is reached by setting the carrier. Every
      // comparison asks whether each token got a value for the surface it is painted on, by holding the
      // two ramps against each other.
      const PANE_THEME = (value) =>
        `document.querySelector('[data-cy=conversation-pane]').dataset.chatTheme = ${JSON.stringify(value)}`

      const light = await cdp.evaluate(READ)
      if (light.theme !== 'light')
        throw new Error(`a fresh install does not open on paper: ${light.theme}`)
      await cdp.screenshot('chat-light')

      await cdp.evaluate(`${PANE_THEME('dark')}; return null`)
      const dark = await cdp.evaluate(READ)
      // Dark must be PIXEL-unchanged from the app it has always been, which for the pane means it
      // paints nothing at all and lets the app glow through.
      if (!/rgba\(0, 0, 0, 0\)/.test(dark.paneBg)) {
        throw new Error(`the dark pane paints its own background: ${dark.paneBg}`)
      }
      // Derived: the dark pane must resolve the app's own ink rather than a scoped one, and
      // `light.paneText` is the control that keeps it from passing on a build that scopes nothing.
      chromeInkVerdict(
        { ink: dark.paneText, rootInk: dark.rootInk, sceneInk: light.paneText },
        'the conversation pane wearing the app ramp',
      )
      await cdp.evaluate(`${PANE_THEME('light')}; return null`)

      // 1. The pane is on paper. Derived by `paperVerdict` rather than a hex literal; see
      // `lib/paper-ground.mjs`.
      paperVerdict(light, 'the light conversation pane')
      if (light.paneText === dark.paneText) throw new Error('the pane kept its dark text token')

      // 2. The chrome did NOT move — the whole point of scoping it to the reading surface.
      if (light.railBg !== dark.railBg || light.railText !== dark.railText) {
        throw new Error(
          `the rail changed with the conversation: ${dark.railBg} → ${light.railBg}, ` +
            `--text ${dark.railText} → ${light.railText}`,
        )
      }

      // 2b. And the DRAWER is chrome. It sits inside the pane, one element from the reading column, so it
      //     is the surface that goes light by accident; paper is for documents, not for controls and an
      //     event stream. Its resolved tokens must be the app's, byte for byte, in both readings.
      if (light.drawerText === null) throw new Error('the drawer was not open to be checked')
      if (light.drawerText === dark.drawerText || light.drawerBg === dark.drawerBg) {
        throw new Error(
          `the drawer stayed on the app's dark values while the conversation went to paper: ` +
            `--text ${dark.drawerText} → ${light.drawerText}, ` +
            `--drawer-bg ${dark.drawerBg} → ${light.drawerBg}`,
        )
      }
      // …and what it PAINTS moved, not merely what it resolves. A near-black composited fill here
      // is a dark column standing beside white paper, which is exactly the report.
      const drawerLum = (light.drawerOn?.slice(0, 3).reduce((a, b) => a + b, 0) ?? 0) / 3
      if (drawerLum < 150) {
        throw new Error(
          `the drawer is still dark on paper: composited ${light.drawerOn?.slice(0, 3).map(Math.round)}`,
        )
      }

      // 2c. The top and the bottom of the conversation are the same surface. Both bands are translucent,
      //     so this compares what each is composited onto rather than what it declares. Tolerant by a
      //     couple of levels: the two carry slightly different alphas by design.
      for (const [name, reading] of [
        ['light', light],
        ['dark', dark],
      ]) {
        if (!reading.headerOn || !reading.composerOn) {
          throw new Error(`the ${name} header or composer band was not on screen to be compared`)
        }
        const drift = Math.max(
          ...[0, 1, 2].map((i) => Math.abs(reading.headerOn[i] - reading.composerOn[i])),
        )
        if (drift > 12) {
          throw new Error(
            `in ${name} the header and the composer are on different surfaces ` +
              `(${reading.headerOn.slice(0, 3).map(Math.round)} vs ` +
              `${reading.composerOn.slice(0, 3).map(Math.round)}) — one end lost the theme scope`,
          )
        }
      }

      // 3. Nothing is a dark island, and everything is legible. A card painting a near-black fill is the
      //    failure, so the check is on the rendered background's lightness, not on a token.
      // The measured elements are keyed on `.bg`, because `headerOn`/`composerOn` are arrays and an array
      // is an object: otherwise they would join the contrast scan with no colour and inflate the count.
      const parts = Object.entries(light).filter(([, v]) => v && typeof v === 'object' && v.bg)
      const strandedDark = parts
        .filter(([, v]) => {
          const m = /rgba?\(([^)]+)\)/.exec(v.bg)
          if (!m) return false
          const p = m[1].split(',').map(Number)
          return (p[3] ?? 1) > 0.5 && (p[0] + p[1] + p[2]) / 3 < 90
        })
        .map(([k]) => k)
      if (strandedDark.length > 0) {
        throw new Error(`dark island(s) on the light page: ${strandedDark.join(', ')}`)
      }
      // Require 4.5:1 contrast except for timestamps and composer hints already intentionally
      // fainter in dark mode. For those exceptions, paper must be no worse than the same element on
      // dark; do not silently redesign unrelated typography.
      const illegible = parts
        .filter(([key, v]) => v.contrast < Math.min(4.5, dark[key]?.contrast ?? 4.5))
        .map(([k, v]) => `${k}=${v.contrast} (dark had ${dark[k]?.contrast})`)
      if (illegible.length > 0) {
        throw new Error(`worse on light than the same element in dark: ${illegible.join(', ')}`)
      }
      // Every measured element must have been on screen: a missing one contributes nothing to either scan
      // and silently shrinks what the step proved. The most fragile selector is the most likely to vanish
      // (`notice-` is emitted per level, so it exists only while a notice is in the transcript).
      // `drawer` is not in this list: check 2b above requires it to stay chrome.
      const MEASURED = [
        'title',
        'assistant',
        'user',
        'code',
        'tool',
        'card',
        'notice',
        'hint',
        'input',
      ]
      const missing = MEASURED.filter((k) => !light[k])
      if (missing.length > 0) {
        throw new Error(`this step proved nothing about: ${missing.join(', ')} (not on screen)`)
      }

      // 4. Nothing writes the `brobot2.chatLightTheme` key back. This is the weak half: this profile
      //    never pressed the toggle, so `null` is also what it would read if the forget did nothing. The
      //    strong half (plant the key, quit, relaunch, find it gone) needs a new app process and lives in
      //    `resume-live-smoke.mjs`.
      const stored = await cdp.evaluate(
        `return window.localStorage.getItem('brobot2.chatLightTheme')`,
      )
      if (stored !== null)
        throw new Error(`something wrote the retired reading-light key: ${stored}`)

      // Back to the shipped reading, so every later step sees the surface it expects — and
      // "exactly" means every measurement, not the three scalars it is tempting to check. Moving
      // the carrier is the one operation that could leave a token latched, and comparing the whole
      // reading is what would catch it.
      const back = await cdp.evaluate(READ)
      const drifted = Object.keys(light).filter(
        (key) => JSON.stringify(back[key]) !== JSON.stringify(light[key]),
      )
      if (drifted.length > 0) {
        throw new Error(
          `paper did not come back exactly — ${drifted
            .map((k) => `${k}: ${JSON.stringify(light[k])} → ${JSON.stringify(back[k])}`)
            .join(' · ')}`,
        )
      }

      const worst = parts.reduce(
        (low, [k, v]) => (v.contrast < low.c ? { k, c: v.contrast } : low),
        {
          k: '',
          c: Infinity,
        },
      )
      return `${parts.length} element(s) checked on paper, none dark-islanded, worst contrast ${worst.c}:1 (${worst.k}) · rail + titlebar + DRAWER unmoved · paper restored exactly`
    },
  )

  await step('8 close the session → it ends cleanly and no provider child survives', async () => {
    await endTheConversation(cdp)
    const after = await waitFor(
      'the terminal status',
      async () => {
        const now = await snapshot()
        return now.status === 'ended' ? now : null
      },
      30_000,
    )
    await cdp.screenshot('after-close')
    const survivors = execFileSync('bash', [
      '-c',
      `pgrep -fl 'claude' | grep -c ${JSON.stringify(SCRATCH)} || true`,
    ])
      .toString()
      .trim()
    if (survivors !== '0') throw new Error(`${survivors} provider process(es) still running`)
    // No liveness word is read here: the header says nothing about whether a process runs, and the OS
    // count above is the claim.
    return `status=${after.status}, events=${after.events}`
  })

  await step('9 the drawer remembers which tab you left it on, across a reload (080)', async () => {
    // What this step guards is that the drawer's open state and tab are remembered per machine.
    const drawer = `
      // ${WIDE_READ_MARK} — this reads WHICH tab is mounted and whether its body came with it, so
      // it is asked on every tab by design (097's walk). \`paths\` reading false off Info is the
      // observation, not a mistake: the step's subject is the tab the drawer remembers.
      const strip = document.querySelector('[data-cy=drawer-tabs]')
      return {
        open: Boolean(strip),
        tab: [...document.querySelectorAll('[data-cy^=drawer-tab-]')]
          .find((b) => b.dataset.active === 'true')?.dataset.cy?.replace('drawer-tab-', '') ?? null,
        paths: Boolean(document.querySelector('[data-cy=session-cwd]')),
        // The top bar keeps answering "which session, and what is it doing?" whatever the drawer
        // is doing — that was this step's real assertion and it still is. D-017b: "is the provider
        // alive" left the bar (05 rule 5), so the header itself is what is read. (No backticks in
        // this comment: the whole block is a template literal.)
        header: Boolean(document.querySelector('[data-cy=session-header]')),
        status: Boolean(document.querySelector('[data-cy=session-status]')),
      }
    `
    const onEntry = await cdp.evaluate(drawer)
    await ensureInfoOpen(cdp)
    const info = await cdp.evaluate(drawer)
    await cdp.screenshot('drawer-info')
    if (info.tab !== 'info') throw new Error(`the Info tab would not select (on ${info.tab})`)
    if (!info.paths) throw new Error('the Info tab does not show the paths')
    if (!info.header || !info.status) throw new Error('the top bar stopped stating the session')

    // Reload the renderer and prove the preference outlived it. The session is gone
    // with the old page, so a fresh one is created purely to render the drawer again.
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
    // The one door means a first message: one trivial turn, since this step is about the panel, not the
    // provider. It runs on Claude: the front door runs BroBot's identity, seeded to claude.
    const before = await startSession(cdp, {
      prompt: 'Reply with exactly the single word: OK. Do not use any tools.',
    })
    await waitFor(
      'the new session',
      async () => {
        // Surface a refused creation now, rather than as a 60s timeout with no reason.
        const failed = await cdp.evaluate(
          `return document.querySelector('[data-cy=command-error]')?.textContent?.trim() ?? null`,
        )
        if (failed) throw new Error(failed)
        return (await cdp.evaluate(drawer)).header
      },
      60_000,
    )

    const afterReload = await cdp.evaluate(drawer)
    // Both halves, because they are separately forgettable: the drawer was open, and it was on Info. A
    // build that remembered only the openness would come back on Open, the default, and look like
    // working.
    if (!afterReload.open) throw new Error('the drawer forgot it was open')
    if (afterReload.tab !== 'info') throw new Error(`it came back on ${afterReload.tab}, not info`)
    if (!afterReload.paths) throw new Error('it came back on Info without the paths')

    // Let the turn finish before closing: a Claude ref arrives only with `system/init`, so closing right
    // after the drawer answered races the provider and the later scan could adopt the transcript as a
    // stranger or never see one.
    await ensureHistoryAvailable(cdp)
    await watchTurn(before, 'allow')

    // Close the session this step opened — and WAIT for it to end. Fire-and-forget would leave a
    // provider child behind for anyone attaching to their own app, where the smoke does not reap
    // the process at the end.
    await endTheConversation(cdp)
    await waitFor(
      'the second session to end',
      async () =>
        (await cdp.evaluate(
          `return document.querySelector('[data-cy=session-status]')?.dataset.status ?? null`,
        )) === 'ended',
      30_000,
    )
    // Left where the rest of the run expects it. This step reloaded the page, so the tab it
    // remembered is now the one every later step inherits.
    await ensureHistoryAvailable(cdp)
    return `Info selected and still selected after a reload (drawer was on ${onEntry.tab ?? 'shut'} on entry), top bar kept stating the session`
  })

  await step(
    '10 adopt a conversation the app never ran, and refuse to adopt one twice',
    async () => {
      // A transcript this app did not create, filed exactly where Claude files one — the app has
      // no row for it, so the scan should record a pointer and offer it back. The session started
      // in this run is in the same home WITH a row, so the same scan must leave it alone: finding
      // it twice would offer the same conversation as two separate sessions.
      if (claudeHome === null) throw new Error('the app never reported its provider home')
      const home = claudeHome
      // Not named `adopted-…`: a later check tests a closed rail row's note for the word `adopted`, and that
      // note draws the folder's name.
      const cwd = join(SCRATCH, 'planted-by-hand')
      // A real UUID: 11b's Resume reaches the CLI, which takes `--resume` only as a UUID, a `.jsonl` path
      // or an exact title; a non-UUID name is refused ("is not a UUID") and the reopened row goes
      // `errored`. A transcript a person brings in is named by Claude's own UUID.
      const foreignId = '00000000-dead-4bee-8999-00000ad0b7ed'
      const projectDir = join(home, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
      mkdirSync(projectDir, { recursive: true })
      // The folder the planted conversation says it ran in is made for real: a Resume into a folder that
      // is not there is refused (the spawn fails `ENOENT`), so 11b would wait 60 s for a replay a refused
      // resume never paints.
      mkdirSync(cwd, { recursive: true })
      // A real little conversation in the shapes and timestamps a transcript uses (25 of 27 records in the
      // real fixture carry an ISO-8601 `timestamp`). Dated well before this run, so "kept the provider's
      // times" cannot be confused with "stamped just now".
      const PLANTED_DAY = '2026-03-14'
      writeFileSync(
        join(projectDir, `${foreignId}.jsonl`),
        [
          {
            type: 'queue-operation',
            operation: 'enqueue',
            sessionId: foreignId,
            timestamp: `${PLANTED_DAY}T09:15:00.000Z`,
          },
          {
            type: 'user',
            sessionId: foreignId,
            cwd,
            timestamp: `${PLANTED_DAY}T09:15:01.100Z`,
            message: { role: 'user', content: 'what is here?' },
          },
          {
            type: 'assistant',
            sessionId: foreignId,
            cwd,
            timestamp: `${PLANTED_DAY}T09:15:04.200Z`,
            message: {
              role: 'assistant',
              content: [
                { type: 'text', text: 'Let me look.' },
                {
                  type: 'tool_use',
                  id: 'toolu_planted',
                  name: 'Bash',
                  input: { command: 'ls -la' },
                },
              ],
            },
          },
          {
            type: 'user',
            sessionId: foreignId,
            cwd,
            timestamp: `${PLANTED_DAY}T09:15:05.300Z`,
            message: {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: 'toolu_planted',
                  content: 'total 0',
                  is_error: false,
                },
              ],
            },
          },
          {
            type: 'assistant',
            sessionId: foreignId,
            cwd,
            timestamp: `${PLANTED_DAY}T09:15:07.400Z`,
            message: {
              role: 'assistant',
              content: [
                {
                  type: 'text',
                  // Markdown on purpose: the conversation is reopened later, and this is the deterministic replay-path
                  // proof that a rehydrated reply renders; no live model decides whether the fence and list exist.
                  text: 'It is **empty**.\n\n```sh\nls -la\n```\n\n- ADOPTED-LIST-ITEM',
                },
              ],
            },
          },
        ]
          .map((record) => JSON.stringify(record))
          .join('\n') + '\n',
      )

      // Back to the launcher, where the reopen list lives.
      await cdp.evaluate(`window.__brobotSmokeStale = true; return true`)
      await cdp.send('Page.reload')
      // Wait for the RAIL, not just for the old document to go: a blank page satisfies "the marker is
      // gone" the moment the reload starts.
      await waitFor('the reloaded page', async () => {
        try {
          return await cdp.evaluate(`
            return window.__brobotSmokeStale === undefined &&
              Boolean(document.querySelector('[data-cy=new-conversation]'))`)
        } catch {
          return false
        }
      })
      // Scanning lives on the Sessions page: Scan and the per-row facts this step reads are on the
      // reopen list.
      await openReopenList(cdp)
      await waitFor('the reopen list', async () =>
        cdp.evaluate(`return Boolean(document.querySelector('[data-cy=library-check-homes]'))`),
      )

      // Let the providers finish writing before scanning: the counts below are pinned exactly, but separate
      // processes write on their own schedule (the earlier Codex session ends moments before, and the scan
      // could report `1 already known` instead of 2). Wait for the home to stop changing. Do not re-click
      // Scan: the first scan is the one that adopts, so a retry reports `0 adopted`.
      const homes = join(EVIDENCE, 'user-data', 'provider-homes')
      const transcripts = () =>
        existsSync(homes)
          ? readdirSync(homes, { recursive: true, encoding: 'utf8' }).filter((entry) =>
              entry.endsWith('.jsonl'),
            ).length
          : 0
      let settled = 0
      for (let last = -1, i = 0; i < 60 && settled < 4; i++) {
        await sleep(250)
        const now = transcripts()
        settled = now === last ? settled + 1 : 0
        last = now
      }

      await cdp.evaluate(CLICK('library-check-homes'))
      const summary = await waitFor(
        'the scan to report',
        async () =>
          await cdp.evaluate(
            `return document.querySelector('[data-cy=library-scan-note]')?.textContent?.trim().split(' — ').slice(1).join(' — ') || null`,
          ),
        30_000,
      )
      await cdp.screenshot('adopted-sessions')

      const rows = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-recorded-status]')].map((row) => ({
        id: row.dataset.sessionId,
        adopted: row.hasAttribute('data-adopted'),
        needsImport: Boolean(row.querySelector('button[data-cy^=import-messages-]')),
        text: row.innerText.replace(/\\s+/g, ' ').trim(),
      }))`)

      const adopted = rows.filter((row) => row.adopted)
      if (adopted.length !== 1) {
        throw new Error(`expected exactly one adopted row, got ${adopted.length}: ${summary}`)
      }
      if (!adopted[0].text.includes('planted-by-hand')) {
        throw new Error(`the adopted row is not the planted one: ${adopted[0].text}`)
      }
      // Our own session from this run is listed, and NOT as adopted.
      const ours = rows.filter((row) => !row.adopted)
      if (ours.length === 0) throw new Error('this run’s own session is missing from the list')
      // Both counts pinned: 1 adopted (the planted transcript) and 2 already known (the two earlier claude
      // sessions); unpinned, a scan that missed a provider home would still pass. `2 already known` holds
      // only when the second session's transcript is on disk under a ref its row knows, which is why that
      // session lets its one-word turn finish first.
      if (!/1 adopted/.test(summary) || !/2 already known/.test(summary)) {
        throw new Error(`the scan does not report both halves exactly: ${summary}`)
      }
      // The same scan reads each session's provider file into a conversation. The count appears in the
      // summary only when non-zero, so without this a scan that imported nothing would still pass.
      if (!/\d+ transcript\(s\) imported/.test(summary)) {
        throw new Error(`nothing was imported: ${summary}`)
      }
      if (adopted[0].needsImport) {
        throw new Error(`the adopted row still shows no transcript: ${adopted[0].text}`)
      }

      // Asked again, it changes nothing — the pointer already exists.
      await cdp.evaluate(CLICK('library-check-homes'))
      const again = await waitFor(
        'the second scan',
        async () => {
          const now = await cdp.evaluate(
            `return document.querySelector('[data-cy=library-scan-note]')?.textContent?.trim().split(' — ').slice(1).join(' — ') || null`,
          )
          return now && now !== summary ? now : null
        },
        30_000,
      )
      // Idempotent, and fully accounted for: nothing new, and all 3 (two ours + the adopted one)
      // recognised as already known.
      if (!/^0 adopted, 3 already known/.test(again)) {
        throw new Error(`scanning twice did not settle at 0/3: ${again}`)
      }
      const after = await cdp.evaluate(
        `return document.querySelectorAll('[data-recorded-status]').length`,
      )
      if (after !== rows.length)
        throw new Error(`the list grew on a second scan: ${rows.length} → ${after}`)

      return `"${summary}" then "${again}", ${rows.length} row(s) either way`
    },
  )

  await step('11 export a session back out, and get the same bytes', async () => {
    // The check is the round trip: export, then compare with what the provider wrote.
    // Pick the first session's Claude row by provider and by the folder it was placed in, not "the first
    // row": another non-adopted claude row exists, the list is ordered by last update, and its transcript
    // lives under the BroCrew workspace rather than SCRATCH, where `original` below looks.
    // The exports are on the Sessions page, the only two export controls.
    await openReopenList(cdp)
    const row = await cdp.evaluate(`
      const row = [...document.querySelectorAll('[data-recorded-status]')]
        .find((r) => !r.hasAttribute('data-adopted') &&
          r.innerText.toLowerCase().includes('claude') &&
          r.innerText.includes(${JSON.stringify(SCRATCH)}))
      return row ? row.dataset.sessionId : null`)
    if (!row) throw new Error('this run’s own claude session is not in the list')

    const readResult = async () =>
      await cdp.evaluate(`
        const row = [...document.querySelectorAll('[data-recorded-status]')]
          .find((r) => r.dataset.sessionId === ${JSON.stringify(row)})
        const el = row?.querySelector('[data-cy=export-result]')
        return el ? el.innerText.replace(/\\s+/g, ' ').trim() : null`)

    await cdp.evaluate(CLICK(`export-native-${row}`))
    const native = await waitFor('the native export', readResult, 30_000)
    const nativePath = native.split(' ')[0]
    if (!existsSync(nativePath)) throw new Error(`no file at ${nativePath}`)
    if (!/can resume/.test(native)) throw new Error(`the export does not say what it is: ${native}`)

    // The provider's own file for this session, found the way resume finds it.
    const original = join(
      claudeHome,
      'projects',
      SCRATCH.replace(/[^a-zA-Z0-9]/g, '-'),
      nativePath.split('/').pop(),
    )
    if (!existsSync(original)) throw new Error(`cannot find the original at ${original}`)
    const before = readFileSync(original, 'utf8')
    if (readFileSync(nativePath, 'utf8') !== before) {
      throw new Error('the exported file is not the one the provider wrote')
    }

    await cdp.evaluate(CLICK(`export-bundle-${row}`))
    const bundleLine = await waitFor(
      'the bundle export',
      async () => {
        const now = await readResult()
        return now && now !== native ? now : null
      },
      30_000,
    )
    const bundle = JSON.parse(readFileSync(bundleLine.split(' ')[0], 'utf8'))
    if (!Number.isInteger(bundle.bundleVersion)) throw new Error('the bundle has no version')
    if (bundle.raw.frames.join('\n') + '\n' !== before) {
      throw new Error('the bundle does not carry the same frames as the file')
    }
    if (!Array.isArray(bundle.ledger) || bundle.ledger.length === 0) {
      throw new Error('the bundle carries no ledger')
    }

    return `${before.length} bytes out, byte-identical · bundle ${bundle.raw.frames.length} frames + ${bundle.ledger.length} entries`
  })

  await step('11c a bundle goes out and comes BACK, through the app (214 §1)', async () => {
    /**
     * Restore round trip. A bundle exported from this database and fed straight back is a duplicate by
     * construction (`importBundle` de-duplicates on the provider's own id), so this step rewrites the
     * bundle's id to make it a conversation this database has never seen. The id is rewritten
     * everywhere it appears: `appendTx` writes `external_ref` from the ledger's own `session` /
     * `conversation_reset` events (`session-store.ts:1718`), so rewriting `meta.ref` alone restores a
     * row with the original id, which collides with its source. `readBundleFile` refuses such a file,
     * so a header-only rewrite fails at the refusal.
     */
    await openReopenList(cdp)
    const row = await cdp.evaluate(`
      const row = [...document.querySelectorAll('[data-recorded-status]')]
        .find((r) => !r.hasAttribute('data-adopted') &&
          r.innerText.toLowerCase().includes('claude'))
      return row ? row.dataset.sessionId : null`)
    if (!row) throw new Error('this run’s own claude session is not in the list')

    await cdp.evaluate(CLICK(`export-bundle-${row}`))
    const line = await waitFor(
      'the bundle export',
      async () =>
        await cdp.evaluate(`
          const row = [...document.querySelectorAll('[data-recorded-status]')]
            .find((r) => r.dataset.sessionId === ${JSON.stringify(row)})
          const el = row?.querySelector('[data-cy=export-result]')
          const text = el ? el.innerText.trim() : null
          return text && text.includes('.brobot-session.json') ? text : null`),
      30_000,
    )
    const exportedPath = line.split(/\s+/)[0]
    const bundle = JSON.parse(readFileSync(exportedPath, 'utf8'))
    const entries = bundle.ledger.length
    const frames = bundle.raw.frames.length
    if (entries === 0 || frames === 0) throw new Error('the bundle carries nothing to restore')

    // The same conversation under an id this database has never seen. Rewritten in the header and in
    // every ledger event that names the conversation: both are read, and the ledger wins.
    const originalId = bundle.meta.ref.sessionId
    const foreignId = `${originalId}-from-elsewhere`
    const transferred = join(EVIDENCE, 'transferred.brobot-session.json')
    writeFileSync(transferred, JSON.stringify(bundle, null, 2).split(originalId).join(foreignId))

    const before = await cdp.evaluate(
      `return document.querySelectorAll('[data-recorded-status]').length`,
    )

    // The paired negative first, so a control that accepted anything cannot pass the positive.
    const notABundle = join(EVIDENCE, 'not-a-bundle.json')
    writeFileSync(notABundle, 'this is a note somebody sent me, not a conversation')
    await cdp.evaluate(SET_VALUE('library-bundle-path', notABundle))
    await cdp.evaluate(CLICK('library-bundle-restore'))
    const refusal = await waitFor(
      'the refusal',
      async () =>
        await cdp.evaluate(`
          const el = document.querySelector('[data-cy=library-bundle-result]')
          return el ? el.innerText.trim() : null`),
      15_000,
    )
    if (!/not a BroCrew session bundle/.test(refusal)) {
      throw new Error(`a text file was not refused with a reason — it said: ${refusal}`)
    }

    await cdp.evaluate(SET_VALUE('library-bundle-path', transferred))
    await cdp.evaluate(CLICK('library-bundle-restore'))
    const restored = await waitFor(
      'the restore',
      async () =>
        await cdp.evaluate(`
          const el = document.querySelector('[data-cy=library-bundle-result]')
          const text = el ? el.innerText.trim() : null
          return text && text !== ${JSON.stringify(refusal)} ? text : null`),
      60_000,
    )
    if (!restored.startsWith(`Restored ${entries} entries`)) {
      throw new Error(`the restore did not report the conversation it wrote: ${restored}`)
    }

    // It is on screen, and it says what it is, read off the rendered row.
    const placed = await waitFor(
      'the restored row',
      async () =>
        await cdp.evaluate(`
          const row = document.querySelector('[data-cy=library-rows] li.row[data-origin=restored]')
          if (!row) return null
          const box = row.getBoundingClientRect()
          return { text: row.innerText.replace(/\\s+/g, ' ').trim(), painted: box.width > 0 && box.height > 0 }`),
      30_000,
    )
    if (!placed.painted)
      throw new Error('the restored conversation is in the DOM and not on screen')
    if (!/restored from a bundle/.test(placed.text)) {
      throw new Error(`the restored row does not say what it is: ${placed.text}`)
    }

    // Import must not persist a provider ref without restoring the provider-side referent and then
    // advertise Resume. The reopen list must not have grown.
    const after = await cdp.evaluate(
      `return document.querySelectorAll('[data-recorded-status]').length`,
    )
    if (after !== before) {
      throw new Error(
        `the reopen list went from ${before} to ${after} rows — a restored bundle is being offered ` +
          `a Resume whose provider transcript is in no home we provision (194 M2)`,
      )
    }

    return claims(
      asserted(
        `1 · a bundle of ${frames} frames and ${entries} entries went out and came back through ` +
          `the Sessions page — the app said: ${restored}`,
      ),
      asserted(
        `2 · a file that is not a bundle was REFUSED with a reason and nothing was imported — ` +
          `the app said: ${refusal}`,
      ),
      asserted(
        `3 · the restored conversation is painted on the Sessions page saying "restored from a ` +
          `bundle", and the reopen list still holds ${after} rows — no Resume it cannot honour`,
      ),
    )
  })

  await step('11b a reopened conversation keeps the times it was written with', async () => {
    // This checks the times are carried outward. The adopted session was rebuilt from a provider file, so
    // its times are the provider's and would read as "just now" if the import used our clock.
    const times = async () =>
      await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=user-message], [data-cy=assistant-message]')]
          .filter((el) => el.dataset.at)
          .map((el) => ({ shown: el.dataset.at, full: el.title, text: el.textContent.trim() }))`)

    // Reopen the adopted conversation: the reload left nothing on screen to read.
    // Pick the row by the button: a sub-agent conversation is adopted like any other but is not offered
    // Resume, so "the first adopted row" and "a row with Resume" differ. `button[data-cy^=resume-]` is
    // the fact itself; a separate `data-` flag could drift from the button's `v-if`. (`resume-refused-…`
    // is a `<p>` and cancel is `cancel-resume-…`, so the prefix names one element.) The pick happens on
    // the Sessions page, where the adopted mark is shown.
    // The `Open` button (`sessions-open-<id>`) is on every row and starts nothing; the replay this step
    // reads is that view's transcript.
    await openReopenList(cdp)
    const adopted = await cdp.evaluate(`
      const row = [...document.querySelectorAll('[data-recorded-status]')]
        .find((r) => r.hasAttribute('data-adopted') &&
          r.querySelector('button[data-cy^=sessions-open-], button[data-cy^=library-read-]'))
      return row ? row.dataset.sessionId : null`)
    if (!adopted) throw new Error('the adopted session is not in the list, or cannot be opened')
    await cdp.evaluate(`
      const row = [...document.querySelectorAll('[data-cy=library-rows] [data-session-id]')]
        .find((entry) => entry.dataset.sessionId === ${JSON.stringify(adopted)})
      row?.querySelector('button[data-cy^=sessions-open-], button[data-cy^=library-read-]')?.click()
    `)
    const replayed = await waitFor(
      'the reopened conversation',
      async () => {
        // A refused open is reported as itself, and photographed. The window says why in the host's words,
        // in its one-line notice (`toast`).
        const refused = await cdp.evaluate(
          `return document.querySelector('[data-cy=toast]')?.textContent?.trim() || null`,
        )
        if (refused) {
          await cdp.screenshot('message-times-refused')
          throw new Error(`the app refused to open the adopted conversation: ${refused}`)
        }
        const now = await times()
        return now.length > 0 && now.some((entry) => entry.full.includes('2026')) ? now : null
      },
      60_000,
    )
    await cdp.screenshot('message-times')

    // The planted file says March; a replay that stamped its own clock would say today. An absolute
    // claim rather than "not today", which would pass while every imported event was stamped at the
    // moment of the import.
    const planted = await cdp.evaluate(
      `return new Date('2026-03-14T09:15:01.100Z').toLocaleDateString()`,
    )
    const kept = replayed.filter((entry) => entry.full.includes(planted))
    if (kept.length !== replayed.length) {
      throw new Error(
        `replayed messages lost the provider's date (${planted}): ${JSON.stringify(replayed)}`,
      )
    }

    // The planted reply is markdown and the rehydrated message must render it (code block, list, bold)
    // with no literal syntax. The fence is planted by this script, so a failure is the renderer's.
    const md = await cdp.evaluate(`
      const body = [...document.querySelectorAll('[data-cy=assistant-message]')]
        .find((el) => /ls -la/.test(el.textContent))
      if (!body) return null
      return {
        fenced: body.querySelector('pre code')?.textContent.trim() ?? null,
        items: [...body.querySelectorAll('li')].map((li) => li.textContent.trim()),
        bold: body.querySelector('strong')?.textContent.trim() ?? null,
        literalSyntax: /\\x60|\\*\\*/.test(body.textContent),
      }`)
    if (!md) throw new Error('the planted markdown reply is not on screen')
    if (md.fenced !== 'ls -la') {
      throw new Error(`the replayed fence did not render as a code block: ${JSON.stringify(md)}`)
    }
    if (!md.items.includes('ADOPTED-LIST-ITEM')) {
      throw new Error(`the replayed list did not render as a list: ${JSON.stringify(md.items)}`)
    }
    if (md.bold !== 'empty') {
      throw new Error(`the replayed bold did not render: ${JSON.stringify(md)}`)
    }
    if (md.literalSyntax) throw new Error('literal markdown syntax leaked into the replayed view')

    return `${kept.length}/${replayed.length} replayed messages still read ${planted} · the planted markdown rendered (code block, list, bold)`
  })
}
