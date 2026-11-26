/**
 * UI live smoke steps 1 to 6: the app comes up, a first Claude conversation is placed and answers,
 * and its permission cards allow, deny and interrupt.
 */

import { ACTIVE_TRANSCRIPT_HISTORY } from '../lib/transcript-evidence.mjs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { paperFields, paperVerdict } from '../lib/paper-ground.mjs'
import { themeTokenFrom } from '../lib/app-source.mjs'
import { notAsserted, notPerformed } from '../lib/smoke-verdicts.mjs'
import {
  pidsLaunchedOn,
  HIDDEN_TITLE,
  onScreenWindowsOf,
  HIDDEN_LAUNCH_ARG,
} from '../lib/hidden-launch.mjs'
import { ATTACH_MODE, SCRATCH, CHEAP_CLAUDE, LONG_TOKEN, TURN_BUDGET_MS } from './settings.mjs'
import { step, skip } from './step-runner.mjs'
import { sleep, waitFor } from './waits.mjs'
import { CLICK, crossSurfaceBits, SET_VALUE, ANSWER_FIRST_OPEN_CARD } from './page-scripts.mjs'
import {
  clickWhenReady,
  openLauncher,
  ensureInfoOpen,
  ensureHistoryAvailable,
  ensureTab,
  pressApproval,
} from './window-gestures.mjs'
import { inspectInterruptedTurn } from './provider-records.mjs'

/** The Claude home the app reported for its own session. */
let claudeHome = null

export async function stepsFrom1To6({
  cdp,
  launched,
  placeSession,
  snapshot,
  watchTurn,
  driveTurn,
  assertHistoryAvailable,
}) {
  await step('1 app is up and the runtime bridge is exposed', async () => {
    const version = await cdp.evaluate(`return navigator.userAgent`)
    return version.match(/Electron\/[\d.]+/)?.[0] ?? 'electron'
  })

  await step(
    "1w the app's window is nobody's — never on screen, and its own bar says BroCrew — test (695 §1)",
    async () => {
      // An ATTACHED app is somebody's own window, and this step has nothing to say about it.
      if (!launched) return notAsserted('attached to an app this run did not launch')
      const pids = await pidsLaunchedOn(launched.userDataDir)
      if (pids.length === 0) throw new Error('no process carries this run’s --user-data-dir')
      const looks = []
      for (let i = 0; i < 6; i += 1) {
        const windows = await onScreenWindowsOf(pids)
        if (windows === null) return notPerformed('the window server could not be read here')
        looks.push(windows.length)
        if (windows.length > 0) {
          throw new Error(
            `a window of this run is ON SCREEN: ${JSON.stringify(windows)} — the launch did not ` +
              `pass ${HIDDEN_LAUNCH_ARG}, or the app showed it anyway`,
          )
        }
        await sleep(250)
      }
      const bar = await cdp.evaluate(
        `return document.querySelector('[data-cy=window-title] strong')?.textContent ?? null`,
      )
      if (bar !== HIDDEN_TITLE) throw new Error(`the bar says ${JSON.stringify(bar)}`)
      return `${String(pids.length)} process(es) · on screen ${looks.join('/')} · bar ${JSON.stringify(bar)}`
    },
  )

  await step(
    '1b Debug mode changes the log detail and leaves the conversation surface alone',
    async () => {
      const before = await cdp.evaluate(`
      if (!window.api?.logging) throw new Error('Logging IPC is not composed.')
      const state = await window.api.logging.getLogging()
      return { state, drawer: Boolean(document.querySelector('[data-cy=session-drawer]')) }
    `)
      if (typeof before.state.debug !== 'boolean' || !before.state.path.endsWith('brocrew.log')) {
        throw new Error('Logging does not report the debug choice and the log file path.')
      }
      try {
        const after = await cdp.evaluate(`
        const state = await window.api.logging.setLoggingDebug(${JSON.stringify(!before.state.debug)})
        return { state, drawer: Boolean(document.querySelector('[data-cy=session-drawer]')) }
      `)
        if (after.state.debug !== !before.state.debug)
          throw new Error('The debug choice did not change.')
        if (after.drawer !== before.drawer)
          throw new Error('Changing Debug mode opened or closed a drawer.')
        return `Debug mode changed independently of the conversation; log ${after.state.path}`
      } finally {
        await cdp.evaluate(
          `return await window.api.logging.setLoggingDebug(${JSON.stringify(before.state.debug)})`,
        )
      }
    },
  )

  if (ATTACH_MODE) {
    skip(
      '1b2 a fresh install fabricates nothing — nothing needs you, no badge, and the digest in one honest state',
      'the attached app reads its own userData, which this smoke does not own — run without BROBOT_CDP_PORT to check the fresh install',
    )
  } else {
    await step(
      '1b2 a fresh install fabricates nothing — nothing needs you, no badge, and the digest in one honest state',
      async () => {
        // The app ships with nothing: no Waiting-on-you badge, a quiet queue, and no hidden zero
        // pretending to be a real count. The smoke's userData is brand new, so this is the fresh install.
        // The quiet variant spans two destinations; each is read on its own screen so a fresh install is
        // honest on every one, not on an aggregate.
        await clickWhenReady(cdp, 'rail-waiting')
        const waiting = await waitFor(
          'the empty Waiting on you',
          async () =>
            await cdp.evaluate(`
          // The hook is written LITERALLY at each call below, not built here (097's walk): a
          // selector assembled from a variable is one the walk cannot read, and a check it cannot
          // run must not look like one that passed.
          const el = (sel) => document.querySelector(sel)
          if (!el('[data-cy=waiting-on-you]')) return null
          // Until its first read answers, the page draws grey cards and says nothing: wait for it.
          if (!el('[data-cy=waiting-intro]')) return null
          return {
            needsYou: el('[data-cy=waiting-intro]')?.textContent.trim(),
            // The open list says it is empty in words, which is what 067 asks for.
            emptyQueue: Boolean(el('[data-cy=waiting-list-none]')),
            badge: Boolean(el('[data-cy=waiting-badge]')),
          }`),
          10_000,
        )

        await clickWhenReady(cdp, 'rail-away')
        const away = await waitFor(
          'the empty Recent activity',
          async () =>
            await cdp.evaluate(`
          const el = (sel) => document.querySelector(sel)
          if (!el('[data-cy=recent-activity]')) return null
          return {
            // Recent activity reads the ledger. What IS checkable on a fresh install is that the
            // page is in exactly one of its two honest states: it has not read yet, or it has and
            // says what it found.
            notRead: Boolean(
              el('[data-cy=activity-not-read]') || el('[data-cy=recent-activity] [data-cy=loading-cards]'),
            ),
            read: Boolean(
              el('[data-cy=activity-empty]') ||
                el('[data-cy=activity-list]') ||
                el('[data-cy=activity-read-in-part]'),
            ),
          }`),
          10_000,
        )

        if (waiting.needsYou !== 'Nothing needs you.') {
          throw new Error(`needs-you reads ${waiting.needsYou}`)
        }
        if (!waiting.emptyQueue) throw new Error('the empty queue does not say it is empty')
        if (waiting.badge) throw new Error('a fresh install shows a Waiting-on-you badge')
        // Exactly one of the two, never both and never neither: neither would be a page drawing nothing;
        // both would be a page saying it has not read while showing what it found.
        if (away.notRead === away.read) {
          throw new Error(
            `Recent activity is in neither state or both: not read=${away.notRead}, ` +
              `read=${away.read}`,
          )
        }
        await cdp.screenshot('fresh-install')

        // Back to the launcher, where every later step expects to start.
        await clickWhenReady(cdp, 'new-conversation')

        return (
          `fresh install: nothing needs you, no badge, the empty list says so, and Recent activity is ` +
          `${away.read ? 'read, saying what it found' : 'not yet read'}`
        )
      },
    )
  }

  await step('1c the shell is the designed frame', async () => {
    // The whole app sits inside a titlebar + rail frame driven by a token layer. None of that has
    // behaviour a later step would trip over, so without this it could break silently: the rail could
    // lose its width or the font fail to load, and every other step would still pass.
    const frame = await cdp.evaluate(`
      const root = getComputedStyle(document.documentElement)
      const token = (name) => root.getPropertyValue(name).trim()
      const rail = document.querySelector('[data-cy=side-rail]')
      const titlebar = document.querySelector('header.titlebar')
      const region = (el) => el ? getComputedStyle(el).getPropertyValue('-webkit-app-region').trim() : null
      const shape = {
        accent: token('--accent'),
        railToken: token('--rail-w'),
        railWidth: rail ? Math.round(rail.getBoundingClientRect().width) + 'px' : null,
        minWidth: getComputedStyle(document.querySelector('.app')).minWidth,
        minWidthToken: token('--app-min-w'),
        titlebarRegion: region(titlebar),
        usageRegion: region(document.querySelector('[data-cy=app-usage]')),
        savedState: Boolean(titlebar?.querySelector('.sync-dot, .sync-word')),
      }
      // Not \`fonts.check\`: fonts load lazily, so this early in a run it answers "not yet" for a
      // font that is bundled and fine. \`load\` resolves with the faces it actually loaded — an
      // empty array means no Inter is registered, and a missing file rejects.
      return document.fonts.load('12px Inter')
        .then((faces) => ({ ...shape, inter: faces.map((face) => face.status) }))
        .catch((cause) => ({ ...shape, inter: ['failed: ' + cause.message] }))`)

    // Derived, not restated: this read a hex literal that went stale when `--accent` changed, and the
    // step then reported "the token layer is not loaded" about a perfectly fine stylesheet.
    const accent = themeTokenFrom('--accent')
    if (frame.accent !== accent)
      throw new Error(`the token layer is not loaded: ${frame.accent}, expected ${accent}`)
    if (frame.railWidth !== frame.railToken)
      throw new Error(`the rail measures ${frame.railWidth}, not --rail-w ${frame.railToken}`)
    if (frame.minWidth !== frame.minWidthToken)
      throw new Error(`min-width is ${frame.minWidth}, not --app-min-w ${frame.minWidthToken}`)
    if (!frame.inter.includes('loaded'))
      throw new Error(`Inter is not loaded, the shell is in a fallback: ${frame.inter.join(', ')}`)
    // Without a drag region the window cannot be moved, and there is no other way to notice.
    if (frame.titlebarRegion !== 'drag')
      throw new Error(`the titlebar is not draggable: ${frame.titlebarRegion}`)
    if (frame.usageRegion !== 'no-drag')
      throw new Error(`usage is inside the drag region: ${frame.usageRegion}`)
    if (frame.savedState) throw new Error('the titlebar still draws a saved-state indicator')

    await cdp.screenshot('shell')
    return `rail ${frame.railWidth} = --rail-w, Inter loaded, usage outside drag region`
  })

  await step('1d the EMPTY conversation surface reads on light paper too', async () => {
    // Read the fresh launcher before opening a conversation, because its hero is not present
    // afterwards. Measure its shipped paper scheme, then set the carrier to dark for the token
    // comparison: a brand wash that works on dark can disappear on paper. There is no theme-toggle
    // gesture in this check.
    await openLauncher(cdp)
    const READ = `
      const pane = document.querySelector('[data-cy=new-conversation-surface]')
      if (!pane) return null
      const mark = pane.querySelector('.empty-mark')
      const heading = pane.querySelector('h2')
      const cs = (el) => el ? getComputedStyle(el) : null
      return {
        theme: pane.dataset.chatTheme,
        paneBg: cs(pane).backgroundColor,
        ${paperFields('pane')}
        markBg: mark ? cs(mark).backgroundImage + '|' + cs(mark).backgroundColor : null,
        headingColor: heading ? cs(heading).color : null,
        railText: cs(document.querySelector('[data-cy=side-rail]')).getPropertyValue('--text').trim(),
      }`

    const SET = (value) =>
      `document.querySelector('[data-cy=new-conversation-surface]').dataset.chatTheme = ${JSON.stringify(value)}`

    const light = await cdp.evaluate(READ)
    if (!light) throw new Error('the new-conversation surface is not on screen')
    if (light.theme !== 'light')
      throw new Error(`a fresh install does not open on paper: ${light.theme}`)
    await cdp.screenshot('chat-light-empty')

    // Derived, not a hex literal; see the pane check further down and `lib/paper-ground.mjs`.
    paperVerdict(light, 'the empty new-conversation surface')

    await cdp.evaluate(`${SET('dark')}; return null`)
    const dark = await cdp.evaluate(READ)
    // The brand tile has to be re-tuned FOR the surface. Comparing it against its dark value is
    // what catches a token that simply was not overridden — the failure mode where the border and
    // glyph go light and the fill silently stays behind.
    if (light.markBg === dark.markBg) {
      throw new Error(`the brand mark paints its dark wash on paper: ${light.markBg}`)
    }
    if (light.headingColor === dark.headingColor) {
      throw new Error('the empty surface heading is not re-tuned for paper')
    }
    if (light.railText !== dark.railText) {
      throw new Error(`the rail moved with the empty surface: ${light.railText}`)
    }

    await cdp.evaluate(`${SET('light')}; return null`)
    const back = await cdp.evaluate(READ)
    if (JSON.stringify(back) !== JSON.stringify(light)) {
      throw new Error(`paper did not come back on the empty surface: ${JSON.stringify(back)}`)
    }
    return `empty surface opens on paper (${light.paneBg}), brand mark + heading tuned for it, rail unmoved, restored exactly`
  })

  /**
   * One turn, started here and watched landing by the next step. The front door cannot be asked for
   * Claude, a folder or a model, and all three are this session's subject.
   */
  let firstTurnBefore = null
  await step(
    '2 create a Claude session in the chosen cwd — placed, since the composer cannot (420)',
    async () => {
      firstTurnBefore = await placeSession(cdp, {
        forced: 'provider: claude (+ cwd, which line 3349 asserts by value, and model)',
        provider: 'claude',
        cwd: SCRATCH,
        // Haiku. This session carries steps 3-9 (streaming, permissions, interrupt, liveness, sub-agents,
        // the fold); none asks the model to be clever, only to use its tools.
        model: CHEAP_CLAUDE,
        // The reply is requested as markdown (a fence and a list) so the next step can assert the rendered form.
        // The marker word rides inside the fence: finding it proves the reply, and finding it inside a real
        // <pre><code> proves the rendering. Described, not dictated: asked to echo backtick lines "verbatim",
        // Claude stripped them; asked for a fenced code block, it produces one.
        prompt:
          `Do not use any tools. Ignore this path: ${LONG_TOKEN}\n` +
          // The turn has to EARN the thinking indicator 027 asserts on: reasoning is prompt-driven,
          // and a pure formatting request produces none at all (verified live). So it is given a
          // small thing to work out first, and still asked for the markdown 017 checks.
          'First work out, step by step, whether 91 is a prime number.\n' +
          'Then reply with exactly two things and no other text:\n' +
          '1. a markdown fenced code block (opened and closed with three-backtick lines) whose only content is the word PINGPONG\n' +
          '2. a markdown bullet list with exactly two items: MD-LIST-ALPHA and MD-LIST-BETA',
      })
      await waitFor(
        'the conversation surface',
        async () => {
          const now = await snapshot()
          if (now.error) throw new Error(now.error)
          // Keyed on the title, not on `cwd`: the cwd is on the drawer's Info tab, which is not the tab the
          // drawer opens on, so waiting on it would wait for a click nobody makes.
          return now.title ? now : null
        },
        60_000,
      )

      // The drawer exists from here on, because a drawer is a drawer of something. It is open on a
      // fresh machine, and this is the only step that runs with no stored preference, so it is the only
      // place that default is observable. Asserting it is open keeps every downstream step reading a
      // drawer someone has checked is there.
      const tabs = await cdp.evaluate(
        `return [...document.querySelectorAll('[data-cy^=drawer-tab-]')].map((b) => b.dataset.cy)`,
      )
      if (tabs.length === 0) {
        throw new Error('the drawer did not open on a fresh profile — 385 §2 made that the default')
      }
      await ensureInfoOpen(cdp)
      const state = await snapshot()
      if (state.cwd !== SCRATCH) throw new Error(`cwd shown as ${state.cwd}`)
      // `> [data-cy^=…]` selects direct children of the strip, and the child combinator is load-bearing.
      // Some tab buttons contain a `<span>` that also starts with `drawer-tab-`:
      // `drawer-tab-attention` (the Open tab's dot), `drawer-tab-count` (Changes tally) and
      // `drawer-tab-work-count` (Work tally). They are grandchildren, so `>` excludes them; a bare
      // prefix query counts them as tabs, and a `<span>` has no `disabled`, so each counts as live.
      const strip = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-cy=drawer-tabs] > [data-cy^=drawer-tab-]')].map((b) => ({
        tab: b.dataset.cy.replace('drawer-tab-', ''),
        reserved: b.disabled,
      }))`)
      // The strip that ships is the one that has to survive going icon-only, so it is the one looked at.
      //
      // The expected list is read off `DRAWER_TABS` / `RESERVED_TABS` in `renderer/src/lib/drawer.ts`,
      // and deliberately an exact list rather than a length: it catches a tab appearing, vanishing or
      // changing order without anyone saying so. It is also held to `DRAWER_TABS` by a cheap gate
      // (`scripts/test/smoke-step-2-reads-the-drawer-the-app-ships.test.mjs`), so a new tab turns `ci`
      // red in the commit that adds it.
      const live = strip.filter((t) => !t.reserved).map((t) => t.tab)
      // `context` and `controls` are not tabs: the Context meter and the model, plan and approval mode all
      // live on the Open tab's card.
      if (live.join(',') !== 'open,info,changes,work') {
        throw new Error(`the live tabs are ${live.join(',') || '(none)'}`)
      }
      if (strip.length !== 4) throw new Error(`expected four tabs, saw ${strip.length}`)
      if (live.length !== strip.length)
        throw new Error(
          `${strip.length - live.length} reserved slot(s) — RESERVED_TABS is empty now`,
        )
      await ensureHistoryAvailable(cdp)

      await cdp.screenshot('session-created')
      return `status=${state.status} cwd=${state.cwd}, drawer already open on a fresh profile (385 §2) onto ${live.join(' · ')} — all ${strip.length} live, none reserved`
    },
  )

  await step('2b the config block matches what is actually on disk', async () => {
    // Check the host's claims one by one against the real home, which this smoke can stat itself.
    // Everything below lives on the Info tab: the drawer is left on Events, and without opening Info every
    // selector answers `null`. Restored to Events at the end for the same reason.
    await ensureInfoOpen(cdp)
    // The config row's paragraph is behind a disclosure, so the two claims this step makes about it
    // (programmatic, Keychain) are one press away. Opened rather than asserted around: a step that
    // stopped reading those sentences would let them vanish quietly. The press is pinned by
    // `scripts/test/info-disclosure-reach.test.mjs`, because a live-only guard is dark to `ci`.
    await clickWhenReady(cdp, 'info-why-config')
    const info = await cdp.evaluate(`
      const files = [...document.querySelectorAll('[data-cy^=config-file-]')].map((el) => ({
        name: el.dataset.cy.replace('config-file-', ''),
        exists: el.dataset.exists === 'true',
        text: el.textContent.trim(),
      }))
      return {
        home: document.querySelector('[data-cy=session-home]')?.textContent?.trim() ?? null,
        config: document.querySelector('[data-cy=session-config]')?.textContent?.trim() ?? null,
        files,
      }
    `)
    if (!info.home?.includes('provider-homes')) throw new Error(`home is not managed: ${info.home}`)
    // Kept for the later scan: the home read from the app itself, right whether this run launched the app
    // or attached to one already running.
    claudeHome = info.home
    if (info.files.length === 0) throw new Error('no config files reported at all')

    /** Every claim the block makes, against the disk as it is right now. */
    const disagreements = (files) =>
      files
        .filter((file) => file.exists !== existsSync(join(info.home, file.name)))
        .map(
          (file) =>
            `${file.name}: block says ${file.exists ? 'present' : 'absent'}, disk says ${file.exists ? 'absent' : 'present'}`,
        )

    // The block is a snapshot and must be compared to the disk at the same moment. The Claude CLI
    // writes `.claude.json` into the home during the first turn, after `readProviderConfig` ran at
    // session creation (`provider-config.ts`: "a snapshot goes stale the moment a file is added"),
    // and the app ships a Refresh button on the block for that.
    //
    // So a disagreement is the setup for the assertion, not the assertion: a block that agrees
    // passes; one that does not is asked to re-read and then has to agree. A Refresh that leaves a
    // false claim on screen is a real defect and still fails, and this also covers the refresh control.
    const stale = disagreements(info.files)
    let refreshed = false
    if (stale.length > 0) {
      await cdp.evaluate(CLICK('refresh-config'))
      const after = await waitFor(
        'the config block to re-read the home',
        async () => {
          const now = await cdp.evaluate(`
            return [...document.querySelectorAll('[data-cy^=config-file-]')].map((el) => ({
              name: el.dataset.cy.replace('config-file-', ''),
              exists: el.dataset.exists === 'true',
              text: el.textContent.trim(),
            }))`)
          return now.length > 0 && disagreements(now).length === 0 ? now : null
        },
        15_000,
      ).catch(() => null)
      if (!after) {
        throw new Error(
          `${stale.join('; ')} — and pressing Refresh did not make the block agree with the home ` +
            `within 15s, so the block is not re-reading the disk`,
        )
      }
      info.files = after
      refreshed = true
    }

    for (const file of info.files) {
      if (!file.exists && !/not present/.test(file.text)) {
        throw new Error(`${file.name} is absent but is not labelled as such`)
      }
    }
    // Claude is configured through SDK options rather than files, and its credential
    // is the Keychain — the block has to say both instead of implying a config file.
    if (!/programmatic/.test(info.config ?? '')) throw new Error('config model not stated')
    if (!/Keychain/i.test(info.config ?? '')) throw new Error('Keychain auth not stated')

    await ensureHistoryAvailable(cdp) // put it back where step 2 left it — see the note at the top
    return (
      info.files.map((f) => `${f.name}=${f.exists ? 'present' : 'absent'}`).join(' ') +
      (refreshed
        ? ' · a stale claim was corrected by pressing Refresh, which is what it is for'
        : '')
    )
  })

  await step('3 the first message streams a reply, session ref announced', async () => {
    if (!firstTurnBefore) throw new Error('step 2 did not start a turn')
    const { after, seen } = await watchTurn(firstTurnBefore, 'allow')
    await cdp.screenshot('streamed-reply')
    if (after.deltas === 0) throw new Error('no assistant_delta events')
    if (!/PINGPONG/i.test(after.assistantText))
      throw new Error(`reply was "${after.assistantText}"`)
    if (after.sessions === 0) throw new Error('no session event')
    // The ref is on the Info tab and the turn above was watched from Events, so fetch it deliberately
    // rather than read a snapshot taken on another tab.
    await ensureInfoOpen(cdp)
    const { ref } = await snapshot()
    await ensureHistoryAvailable(cdp)
    if (!ref || ref.startsWith('—')) throw new Error('ref never announced')
    after.ref = ref

    // The settled reply is rendered markdown, not the plain text of its source: the requested fence is
    // a real code block with the marker inside it, the list is a real list, and no literal backtick
    // survives into the reading view.
    // Containment, not equality, found by the code block rather than the first message mentioning the
    // word: a live model chooses its own wrapping and may narrate first. What is asserted is the
    // rendering (marker inside a real <pre><code>, bullets as real <li>s), which the app owns.
    const md = await cdp.evaluate(`
      const messages = [...document.querySelectorAll('[data-cy=assistant-message]')]
      const body = messages.find((el) =>
        [...el.querySelectorAll('pre code')].some((code) => /PINGPONG/.test(code.textContent)))
      if (!body) return { saw: messages.map((el) => el.textContent.trim().slice(0, 140)) }
      return {
        items: [...body.querySelectorAll('li')].map((li) => li.textContent.trim()),
        literalTicks: /\\x60/.test(body.textContent),
        streaming: body.dataset.streaming,
      }`)
    if (md.saw) {
      throw new Error(`no reply renders PINGPONG as a code block: ${JSON.stringify(md.saw)}`)
    }
    const listed = md.items.join(' | ')
    if (!/MD-LIST-ALPHA/.test(listed) || !/MD-LIST-BETA/.test(listed)) {
      throw new Error(`the list did not render as a list: ${JSON.stringify(md.items)}`)
    }
    if (md.literalTicks) throw new Error('literal backticks leaked into the rendered reply')
    if (md.streaming !== 'false') throw new Error('the reply never settled out of streaming')

    // Every message carries when it happened: a clock on the message, the whole instant on its tooltip.
    const timed = await cdp.evaluate(`
      return [...document.querySelectorAll('[data-cy=user-message], [data-cy=assistant-message]')]
        .filter((el) => el.dataset.at)
        .map((el) => ({ shown: el.dataset.at, full: el.title, text: el.textContent.trim() }))`)
    if (timed.length === 0) throw new Error('no message carries a time')
    // Non-empty rather than /\d/: a locale that renders Eastern Arabic digits is showing the
    // time correctly, and the assertion should not call that a failure.
    if (!timed.every((entry) => entry.shown.trim().length > 0)) {
      throw new Error(`a time rendered empty: ${JSON.stringify(timed.slice(0, 3))}`)
    }
    if (!timed.every((entry) => entry.full.length > entry.shown.length)) {
      throw new Error('the full instant is not on the tooltip')
    }
    // …and the clock is not IN the message: what you copy is what was said.
    if (timed.some((entry) => entry.text.includes(entry.shown))) {
      throw new Error(`the time leaked into the message text: ${JSON.stringify(timed[0])}`)
    }

    // The composer is the provider's while a turn runs and returns when it ends. The streaming look is
    // asserted on a turn that streams for many seconds: a one-word reply can finish between two polls.
    if (!seen.thawed?.typable || !seen.thawed.send) {
      throw new Error(
        `the composer did not come back after the turn: ${JSON.stringify(seen.thawed)}`,
      )
    }
    // The live pill exists only between the send and the terminal turn. Claude's thinking treatment is
    // asserted later, where the whole session is visible: reasoning is prompt-driven and may land on any turn.
    if (seen.activityPhases.size === 0) {
      throw new Error('no activity phase was ever shown while the turn ran')
    }
    // …and NOTHING is left claiming to be happening once the turn is over.
    const afterTurn = await snapshot()
    if (afterTurn.activity) {
      throw new Error(`the activity pill outlived the turn: ${JSON.stringify(afterTurn.activity)}`)
    }
    // Measure these four surfaces on a real quiet conversation, without a pending provider turn.
    const agreement = crossSurfaceBits(afterTurn)
    if (agreement.error) throw new Error(agreement.error)
    if (new Set(agreement.bits).size !== 1) {
      throw new Error(`the app gives two answers about one session (099): ${agreement.detail}`)
    }
    if (agreement.bits[0]) {
      throw new Error(
        `every surface calls a finished turn busy — agreed, and wrong: ${agreement.detail}`,
      )
    }

    const live = seen.stop ? 'stop offered mid-turn' : 'turn too short to see the stop button'

    return `deltas=${after.deltas} messages=${after.messages} ref=${after.ref}, ${timed.length} timed, ${live}, composer came back, reply rendered as markdown (fence + ${md.items.length}-item list, no backticks), activity [${[...seen.activityPhases].join(', ')}] shown mid-turn and cleared at the end; all four surfaces agree the turn is over ${agreement.detail}`
  })

  await step(
    '3b pressing a control leaves a breadcrumb, and it is not the message (097)',
    async () => {
      // `user-command.test.ts` proves the IPC mapping; only a live run proves a real click reaches that
      // boundary. It needs a live session (a finished session renders the approval control as a read-only
      // `<span>`), and it flips the mode back because the next step needs `ask`.
      const read = async () =>
        await cdp.evaluate(`
        const el = document.querySelector('[data-cy=card-approval]')
        return el
          ? { mode: el.dataset.mode ?? null, pending: el.dataset.pending || null,
              clickable: el.dataset.changeable === 'true' }
          : null
      `)
      let control
      try {
        await ensureTab(cdp, 'open')
        control = await read()
        if (!control?.clickable) {
          throw new Error(`the approval control is not pressable here: ${JSON.stringify(control)}`)
        }
        // `data-mode` does not move: a mid-conversation switch applies to the NEXT turn, so the running
        // mode stays put and the change is disclosed as pending. The pending field says the click landed.
        await pressApproval(cdp)
        await waitFor('the pending disclosure', async () => (await read()).pending ?? null, 15_000)
        // …and pressing it again takes the pending change back, which is the second gesture.
        await pressApproval(cdp)
        await waitFor(
          'the pending change to be taken back',
          async () => !(await read()).pending,
          15_000,
        )
      } finally {
        // Back on Events whatever happened above, so a throw in this step cannot leave the drawer on
        // Controls for the steps after it.
        await ensureHistoryAvailable(cdp)
      }
      const seen = await waitFor(
        'both breadcrumbs to reach the event log',
        async () => {
          const rows = await cdp.evaluate(`
          const history = ${ACTIVE_TRANSCRIPT_HISTORY}
          if (!history) throw new Error('No normal transcript is selected.')
          return history.entries.filter((entry) => entry.event.type === 'user_command')
            .map(({ event }) => event.command.replace(/_/g, ' ') + (event.target ? ' → ' + event.target : ''))
        `)
          return rows.length >= 2 ? rows : null
        },
        20_000,
      )

      // The verb and its object, both there.
      const gestures = seen.filter((line) => line.includes('changed approval mode'))
      if (gestures.length < 2) {
        throw new Error(`expected two approval-mode gestures, got: ${JSON.stringify(seen)}`)
      }
      if (!gestures.some((line) => line.includes(control.mode === 'ask' ? 'auto' : 'ask'))) {
        throw new Error(
          `neither breadcrumb names the mode it moved to: ${JSON.stringify(gestures)}`,
        )
      }
      // Not one character of anything typed: the transcript holds the messages, and a breadcrumb that
      // quoted them would be a privacy and size decision nobody made.
      // Checked against what this run really sent, read from the user's own bubbles in the transcript,
      // so the check follows the run instead of hard-coded words.
      const sent = await cdp.evaluate(`
        return [...document.querySelectorAll('[data-cy=user-message]')]
          .map((el) => el.textContent.trim()).filter(Boolean)
      `)
      const words = [
        ...new Set(sent.flatMap((text) => text.toLowerCase().match(/[a-z]{6,}/g) ?? [])),
      ]
      if (words.length < 3) {
        throw new Error(
          `only ${words.length} word(s) of sent text to check against — nothing to prove`,
        )
      }
      const leaked = seen.filter((line) => words.some((word) => line.toLowerCase().includes(word)))
      if (leaked.length > 0) {
        throw new Error(`the breadcrumb carried message text: ${leaked.join(' | ')}`)
      }
      // Commands that take a text argument (`sendInterrupting`, the go-ahead) are asserted in
      // `user-command.test.ts` through the real IPC boundary; this step covers only the gesture it makes.
      return `${gestures.length} gestures recorded — "${gestures[0]}" — mode still ${control.mode}, nothing pending, none of the ${words.length} words this run sent`
    },
  )

  const allowPath = join(SCRATCH, 'allow.txt')
  await step('4 Allow a file write → the permission card appears and the file lands', async () => {
    const { before, after, answered, seen } = await driveTurn(
      `Use the Write tool to create a file at the absolute path ${allowPath} with the exact contents HELLO. Then stop.`,
      'allow',
    )
    await cdp.screenshot('after-allow')

    // While a card is open the agent is frozen on you and the composer says so instead of taking a
    // message that would answer nothing. It has to thaw once the card is answered.
    if (!seen.frozen) throw new Error('the composer was never observed while the card was open')
    if (seen.frozen.typable) throw new Error('a pending permission left the composer typable')
    if (!/answer/i.test(seen.frozen.hint)) {
      throw new Error(`the frozen composer does not say why: "${seen.frozen.hint}"`)
    }
    if (!seen.thawed?.typable) throw new Error('the composer stayed frozen after the answer')

    // The tool row reports how long the tool took, measured between the call and its result. A row
    // with no duration means the two times never both reached the item.
    // A finished call is a member of a quiet run and its duration is in that run's open panel, so the
    // run is opened first. Live, sub-agent-bearing and workflow-bearing cards are read directly.
    await cdp.evaluate(`
      const run = document.querySelector('[data-cy=tool-run-toggle]')
      if (run) run.click()
      return run !== null`)
    const tools = await cdp.evaluate(`
      return [
        ...[...document.querySelectorAll('[data-cy=tool-entry]')].map((el) => ({
          status: el.dataset.status,
          took: el.querySelector('[data-cy=tool-took]')?.textContent.trim() ?? null,
        })),
      ]`)
    const finished = tools.filter((tool) => tool.status !== 'running')
    if (finished.length === 0) throw new Error('no finished tool row to read a duration from')
    const timedTools = finished.filter((tool) => /^\d+(\.\d+)?\s?(ms|s)$/.test(tool.took ?? ''))
    if (timedTools.length !== finished.length) {
      throw new Error(`a finished tool row shows no measured duration: ${JSON.stringify(finished)}`)
    }
    if (after.permissions <= before.permissions) throw new Error('no permission_request event')
    if (answered === 0) throw new Error('no card was answered')
    if (!existsSync(allowPath)) throw new Error(`${allowPath} was not created`)
    return `approvals=${answered} file=${allowPath}, composer froze and thawed, ${timedTools.length} tool row(s) timed (${timedTools[0].took})`
  })

  await step(
    '4b An answered card collapses to one line, and the disclosure comes back (034)',
    async () => {
      // After approval or denial, the resolved card must shrink in height while retaining its
      // outcome and scope disclosure. A stored outcome alone does not prove the collapsed interface
      // remains readable.
      const collapsed = (await snapshot()).permissionCards.filter((c) => c.answered)
      if (collapsed.length === 0)
        throw new Error('no answered permission card on screen to collapse')
      const card = collapsed[0]
      if (card.detail) throw new Error('an answered card is still laying out the command block')
      if (card.scope) throw new Error('an answered card is still laying out the scope table')
      if (!card.verdict) throw new Error('an answered card does not say what was decided')
      if (card.outcome !== 'approved' && card.outcome !== 'refused') {
        throw new Error(`an answered card has no state colour: outcome=${card.outcome}`)
      }
      // One line, not "a bit shorter". A pending card runs to ~250px+ with the command, the scope
      // table and the button row; this bound is well under the button row alone.
      if (card.height > 60) {
        throw new Error(`the collapsed card is ${card.height}px tall — not a line`)
      }
      // Collapsed, the body is genuinely gone — so the button must not claim to control it.
      if (card.controls === 'dangling') {
        throw new Error('a collapsed card points aria-controls at an element that is not there')
      }

      // …and it opens back up to the WHOLE original disclosure. Nothing was deleted, only folded.
      await cdp.evaluate(`
      const el = [...document.querySelectorAll('[data-cy=permission-card]')]
        .find((c) => c.querySelector('[data-cy=permission-answered]'))
      el.querySelector('[data-cy=permission-answered]').click()
      return true`)
      const opened = (await snapshot()).permissionCards.find((c) => c.requestId === card.requestId)
      if (!opened.detail)
        throw new Error('expanding an answered card did not bring the command back')
      if (!opened.scope) throw new Error('expanding an answered card did not bring the scope back')
      if (opened.height <= card.height) {
        throw new Error(`expanding changed nothing: ${card.height}px → ${opened.height}px`)
      }
      if (opened.open !== 'true') throw new Error('the disclosure state is not on the card')
      // …and now that there is a body, the button names it: a reference is either live or absent, never dangling.
      if (opened.controls !== 'ok') {
        throw new Error(`an expanded card does not name its body: aria-controls=${opened.controls}`)
      }

      // And folds again — a disclosure that only opens is a card that got taller once and stayed.
      await cdp.evaluate(`
      const el = document.querySelector('[data-cy=permission-card][data-open=true]')
      el.querySelector('[data-cy=permission-answered]').click()
      return true`)
      const refolded = (await snapshot()).permissionCards.find(
        (c) => c.requestId === card.requestId,
      )
      if (refolded.height !== card.height) {
        throw new Error(`re-folding did not return to one line: ${refolded.height}px`)
      }

      // A PENDING card is untouched — it is a question the agent is frozen on. There is none on
      // screen right now (they have all been answered), so this is reported rather than asserted.
      await cdp.screenshot('collapsed-permission')
      return `answered card ${card.height}px ("${card.verdict}", ${card.outcome}, aria-controls ${card.controls ?? 'absent'}) → expanded ${opened.height}px with command+scope and a live aria-controls → re-folded ${refolded.height}px`
    },
  )

  const denyPath = join(SCRATCH, 'deny.txt')
  await step('5 Deny a file write → nothing is written and the turn still completes', async () => {
    const { before, after, answered } = await driveTurn(
      `Use the Write tool to create a file at the absolute path ${denyPath} with the contents NOPE. Then stop.`,
      'deny',
    )
    await cdp.screenshot('after-deny')
    if (after.permissions <= before.permissions) throw new Error('no permission_request event')
    if (answered === 0) throw new Error('no card was answered')
    if (existsSync(denyPath)) throw new Error(`${denyPath} was written despite Deny`)
    if (after.status !== 'idle') throw new Error(`status is ${after.status} after the turn`)
    return `approvals=${answered} denied, session usable (status=${after.status})`
  })

  await step('5b Approve for session → the SAME tool never asks again (031)', async () => {
    // Run after the denial check: a remembered Write grant would suppress that check's later card.
    // Use the same file for both writes and the real grant button, so the repeated action proves
    // that the granted tool-and-path scope is honored outside YOLO mode.
    const sessionA = join(SCRATCH, 'session-target.txt')
    const sessionB = sessionA

    const grant = await driveTurn(
      `Use the Write tool to create a file at the absolute path ${sessionA} with the exact contents A. Then stop.`,
      'allow_for_session',
    )
    if (grant.answered === 0) throw new Error('the "approve for session" button was never clicked')
    if (!existsSync(sessionA)) throw new Error(`${sessionA} was not created`)

    // The second write of the SAME tool must raise no card at all. `driveTurn` would happily answer
    // one, so the COUNT is what proves it: any card here is the bug, whoever clicks it.
    const before = (await snapshot()).permissions
    const second = await driveTurn(
      `Use the Write tool to create a file at the absolute path ${sessionB} with the exact contents B. Then stop.`,
      'allow',
    )
    const raised = second.after.permissions - before
    if (raised !== 0) {
      throw new Error(`the session grant did not hold: the 2nd write raised ${raised} card(s)`)
    }
    if (!existsSync(sessionB)) throw new Error(`${sessionB} was not created`)
    return `1st write granted for session (${grant.answered} card), 2nd write raised ${raised} cards and still landed`
  })

  await step(
    '6 interrupt a genuinely long-running turn → the session returns to usable',
    async () => {
      // The turn must still be in flight when we interrupt, and the abort must provably be what ended
      // it. Asking the model to idle ("count slowly", a `sleep` loop) is unreliable: it streams as fast
      // as inference allows and may refuse `sleep`. A large amount of ordinary output takes many seconds
      // of real streaming, and "cut short" is checkable from the transcript: the tail never arrives.
      const before = await snapshot()
      await cdp.evaluate(
        SET_VALUE(
          'prompt-input',
          'Print every integer from 1 to 4000, one per line, with no commentary and no tools. End with the line DONE-4000.',
        ),
      )
      await cdp.evaluate(CLICK('send-prompt'))

      // Wait until the turn is under way so the interrupt has something to cut. "No tools" is a request,
      // not a guarantee: a run may reach for the shell and raise a card. Leaving it unanswered would
      // stall this turn and the next step's, so answer it and keep waiting.
      let answered = 0
      const streaming = await waitFor(
        'the reply to be well under way',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the reply to be well under way')
          if (now.openCards.length > 0) {
            if (await cdp.evaluate(ANSWER_FIRST_OPEN_CARD('allow'))) answered += 1
            return null
          }
          if (now.turns > before.turns) return null
          return now.deltas > before.deltas + 5 || now.tools > before.tools ? now : null
        },
        TURN_BUDGET_MS,
      ).catch(() => null)
      // What a turn in flight looks like. Asserted on this turn because it streams for many seconds, so
      // the state is not a race. The turn may reach for a tool instead of streaming text, so what was
      // checked is reported rather than assumed.
      let sawStreaming = false
      if (streaming && streaming.deltas > before.deltas + 5) {
        sawStreaming = true
        if (streaming.streamingBlocks === 0 || streaming.liveTags === 0) {
          throw new Error(
            `text is arriving but nothing renders as live: ${streaming.streamingBlocks} streaming block(s), ${streaming.liveTags} tag(s)`,
          )
        }
        // `typable` is required: the composer stays typable during a turn so a message can be queued or
        // sent interrupting. So the stop is offered, the plain send is gone (replaced by the two-outcome
        // pair), and the field takes typing.
        if (!streaming.composer?.stop) {
          throw new Error(
            `no stop control while the turn runs: ${JSON.stringify(streaming.composer)}`,
          )
        }
        if (streaming.composer.send) {
          throw new Error(
            `a plain send is still offered mid-turn — 077 replaced it with queue / interrupt-and-send: ${JSON.stringify(streaming.composer)}`,
          )
        }
        if (!streaming.composer.typable) {
          throw new Error(
            `the composer is locked during a live turn — 077's whole premise is that it is not: ${JSON.stringify(streaming.composer)}`,
          )
        }
      }
      if (!streaming) {
        const end = await snapshot()
        throw new Error(
          `the turn ended before it streamed — deltas=${end.deltas - before.deltas}, ` +
            `approvals=${answered}, status=${end.status}, ` +
            `reply=${JSON.stringify((end.assistantText ?? '').slice(0, 220))}`,
        )
      }

      const abortStart = Date.now()
      await cdp.evaluate(CLICK('interrupt-session'))
      const after = await waitFor(
        'the turn to terminalize and settle',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the turn to terminalize and settle')
          // The terminal turn and `status: idle` are two events; catching the turn
          // first and asserting the status immediately is a race in the TEST.
          return now.turns > before.turns && now.status === 'idle' ? now : null
        },
        60_000,
      )
      const abortMs = Date.now() - abortStart
      await cdp.screenshot('after-interrupt')
      if (after.status !== 'idle') throw new Error(`status is ${after.status}`)
      // Non-vacuous: the reply was asked to end with a marker it never got to print.
      if (/DONE-4000/.test(after.assistantText ?? '')) {
        throw new Error('the reply completed — the interrupt cut nothing short')
      }
      if (abortMs > 10_000) throw new Error(`abort took ${abortMs}ms — it may have just ended`)
      // An interrupted turn is a row in the turn table. About 1 interrupt in 6 delivers a message after
      // `idle`; that is a race, so it is not asserted to happen, but if it does it must be attributable.
      // Read the ledger, not the screen: the turn table is data-only. Live counterpart of
      // `turn-table.test.ts`.
      const turnNote = inspectInterruptedTurn()

      const asked = answered > 0 ? `, ${answered} approval(s) answered on the way` : ''
      const look = sawStreaming
        ? 'streamed live (caret + stop)'
        : 'went via a tool, so the streaming look was not checked here'
      return `status=${after.status}, abortMs=${abortMs}, ${look}, reply truncated before its end marker${asked} · ${turnNote}`
    },
  )
}

export { claudeHome }
