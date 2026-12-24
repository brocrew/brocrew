// The parts of the update rehearsal that drive a running BroBot and stand in for the world around
// it, in `scripts/windows-update-test.mjs`: the window, reached over the DevTools protocol and
// pressed as a person presses it; a scripted model; and a local feed. Node built-ins only.
import { copyFileSync, createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { feedToken, LOCAL_FEED_PORT, LOCAL_FEED_URL } from './update-rehearsal.mjs'

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Wait until `test` answers something truthy, or `ms` pass; answers it, or null. */
export async function until(test, ms, every = 1_000) {
  const end = Date.now() + ms
  for (;;) {
    const answer = await test()
    if (answer) return answer
    if (Date.now() >= end) return null
    await sleep(every)
  }
}

/**
 * The run's own record: each line stamped, each check kept, and the evidence written to `results`
 * whatever happens. A check that fails is a failure; `must` also stops the run, for a check the rest
 * stands on.
 */
export function aRecord(results, name) {
  const started = Date.now()
  const lines = []
  const failures = []
  const stamp = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`
  const say = (line) => {
    const said = `[${name} ${stamp()}] ${line}`
    lines.push(said)
    console.log(said)
  }
  const fail = (line) => {
    failures.push(line)
    say(`✗ ${line}`)
  }
  const check = (ok, line) => (ok ? say(`✓ ${line}`) : fail(line))
  const must = (ok, line) => {
    check(ok, line)
    if (!ok) throw new Error(`nothing after this can be measured: ${line}`)
  }
  const keep = (file, text) => writeFileSync(join(results, file), text)
  return {
    say,
    fail,
    check,
    must,
    keep,
    stamp,
    failures,
    minutes: () => Math.round((Date.now() - started) / 6_000) / 10,
    lines,
  }
}

/** Keep the failed launch's drain evidence without replacing its failure or copying its key. */
export function keepPluginDrainEvidence(root, stage, { evidence, keep, say }) {
  for (const [file, name] of [
    ['service.log', 'drain.log'],
    ['supervisor/owner.json', 'owner.json'],
  ]) {
    try {
      const source = join(root, file)
      const target = `${stage}-plugin-${name}`
      if (name === 'owner.json') {
        const { version, epoch, phase, wire } = JSON.parse(readFileSync(source, 'utf8'))
        keep(target, { version, epoch, phase, wire })
      } else copyFileSync(source, join(evidence, target))
    } catch {
      say(`(could not retain ${stage} plugin ${name})`)
    }
  }
}

/**
 * Protocol calls over an open DevTools `socket`. ⛔ A call fails, naming its method, when the
 * window does not answer it within `answerWithin` ms or the connection closes: `until` keeps its
 * time only between calls, so one unanswered call would otherwise wait for ever.
 */
export function devToolsCalls(socket, { answerWithin = 120_000 } = {}) {
  let next = 0
  let closed = null
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    pending.get(message.id)?.(message)
  })
  socket.addEventListener('close', () => {
    closed = 'the window’s DevTools connection closed'
    for (const settle of pending.values()) settle({ error: { message: closed } })
  })
  return (method, params = {}) =>
    new Promise((done, failed) => {
      if (closed !== null) {
        failed(new Error(`${method}: ${closed}`))
        return
      }
      const id = ++next
      const settle = (message) => {
        clearTimeout(timer)
        pending.delete(id)
        if (message.error) failed(new Error(`${method}: ${message.error.message}`))
        else done(message.result)
      }
      const timer = setTimeout(
        () =>
          settle({
            error: { message: `the window did not answer in ${String(answerWithin / 1000)} s` },
          }),
        answerWithin,
      )
      pending.set(id, settle)
      socket.send(JSON.stringify({ id, method, params }))
    })
}

export async function connectDevTools(
  url,
  { answerWithin = 120_000, connectWithin = answerWithin } = {},
) {
  if (new URL(url).hostname !== '127.0.0.1') throw new Error('DevTools must remain on loopback')
  const socket = new WebSocket(url)
  await new Promise((done, failed) => {
    const timer = setTimeout(
      () => failed(new Error('DevTools accepted no connection')),
      connectWithin,
    )
    socket.addEventListener('open', () => done(clearTimeout(timer)), { once: true })
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timer)
        failed(new Error('DevTools refused the connection'))
      },
      { once: true },
    )
  })
  const send = devToolsCalls(socket, { answerWithin })
  const evaluate = async (body) => {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => { ${body} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'the page threw')
    }
    return result.result?.value
  }
  return { send, evaluate, close: () => socket.close() }
}

/**
 * One window over the DevTools protocol: `evaluate` runs an async function body in the page, and
 * `send` any protocol method, each answered within `answerWithin` ms or failed. Waits for the
 * window to offer `window.api`.
 */
export async function attach(port, { wait = 180_000, answerWithin = 120_000 } = {}) {
  const target = await until(async () => {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${String(port)}/json/list`)).json()
      return pages.find((one) => one.type === 'page' && one.webSocketDebuggerUrl)
    } catch {
      return null
    }
  }, wait)
  if (target === null) throw new Error(`no window on DevTools port ${String(port)}`)
  const connection = await connectDevTools(target.webSocketDebuggerUrl, { answerWithin })
  const { evaluate } = connection
  const ready = await until(async () => {
    try {
      return await evaluate('return Boolean(window.api?.updates && window.api?.runtime)')
    } catch {
      return false
    }
  }, wait)
  if (!ready) throw new Error('the window never offered window.api')
  /** Every window and page this app has open, as the DevTools endpoint lists them. */
  const targets = async () => (await fetch(`http://127.0.0.1:${String(port)}/json/list`)).json()
  return { ...connection, targets }
}

/**
 * Press what `selector` names as a person does: the pointer moves to its middle, and the left button
 * goes down and up there. ⚑ Real input events, so a disabled or covered button is not pressed. A
 * window draws its controls a moment after it opens: the button has 30 s to be drawn and enabled.
 */
export async function press(cdp, selector, { beforePress = async () => {}, wait = 30_000 } = {}) {
  const where = async () => {
    await beforePress()
    return cdp.evaluate(`
    const one = document.querySelector(${JSON.stringify(selector)})
    if (one === null || one.getBoundingClientRect().width <= 0) return null
    one.scrollIntoView({ block: 'center' })
    const box = one.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, disabled: one.disabled === true }`)
  }
  let box = await until(
    async () => {
      const found = await where()
      return found !== null && !found.disabled ? found : null
    },
    wait,
    250,
  )
  if (box === null) {
    const last = await where()
    throw new Error(last === null ? `the window shows no ${selector}` : `${selector} is disabled`)
  }
  box = await where()
  if (box === null || box.disabled) throw new Error(`the window cannot press ${selector}`)
  const at = { x: box.x, y: box.y }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...at,
    button: 'left',
    clickCount: 1,
  })
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...at,
    button: 'left',
    clickCount: 1,
  })
}

export async function openUpdates(cdp) {
  const opened = await cdp.evaluate(
    'return document.querySelector("[data-cy=rail-version]")?.getAttribute("aria-expanded") === "true"',
  )
  if (!opened) await press(cdp, '[data-cy=rail-version]', { wait: 180_000 })
  if (
    !(await until(
      () =>
        cdp.evaluate(
          'return Boolean(document.querySelector("[data-cy=updates-menu]")?.getBoundingClientRect().width)',
        ),
      180_000,
      250,
    ))
  )
    throw new Error('Timed out: ordinary updates menu is visible')
}

/** Let the launch provider decision finish before navigating away from its initial surface. */
export async function waitForLaunchProviders(
  cdp,
  { quietMs = 15_000, waitMs = 60_000, now = Date.now, pause = sleep } = {},
) {
  const started = now()
  let lastTab
  let changedAt = started
  const timeout = () =>
    new Error(
      `Launch provider decision did not settle: ${JSON.stringify({ selectedSettingsTab: lastTab ?? null })}`,
    )
  while (now() - started < waitMs) {
    let timer
    const tab = await Promise.race([
      cdp.evaluate(`
        return document.querySelector('[data-cy^="settings-tab-"][aria-selected="true"]')?.getAttribute('data-cy') ?? null`),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeout()), waitMs - (now() - started))
      }),
    ]).finally(() => clearTimeout(timer))
    if (now() - started >= waitMs) {
      lastTab = tab
      throw timeout()
    }
    if (tab === 'settings-tab-providers') return
    if (tab !== lastTab) {
      lastTab = tab
      changedAt = now()
    }
    if (now() - changedAt >= quietMs) return
    await pause(250)
  }
  throw timeout()
}

/** The text an element shows, trimmed and on one line, or null when the window shows none. */
const shown = (cdp, selector) =>
  cdp.evaluate(
    `return document.querySelector(${JSON.stringify(selector)})?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`,
  )

/** Confirm and close the provider setup that a fresh runner's first launch must show. */
export async function closeExpectedLaunchSetup(cdp, { wait = 60_000 } = {}) {
  const dialogs = () =>
    cdp.evaluate(`return [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')]
      .filter((one) => one.getClientRects().length > 0)
      .map((one) => ({
        label: one.getAttribute('aria-label'),
        provider: one.querySelector('[data-provider][data-step]')?.getAttribute('data-provider') ?? null,
      }))`)
  const open = await until(
    async () => {
      const now = await dialogs()
      return now.length > 0 ? now : null
    },
    wait,
    250,
  )
  if (open?.length !== 1 || open[0].label !== 'Set up Claude' || open[0].provider !== 'claude') {
    throw new Error(`the expected Set up Claude dialog was not shown: ${JSON.stringify(open)}`)
  }
  const pressed =
    await cdp.evaluate(`const close = document.querySelector('[role=dialog] button[aria-label="Close setup"]')
    if (close === null) return false
    close.click()
    return true`)
  if (!pressed) throw new Error('the expected setup dialog has no Close setup button')
  const closed = await until(
    async () => ((await dialogs()).length === 0 ? true : null),
    15_000,
    250,
  )
  const remembered = await cdp.evaluate(
    `return localStorage.getItem('brobot2.providerSetupDismissed') === 'true'`,
  )
  if (!closed || !remembered) {
    throw new Error('closing the setup did not leave the window clear and remember the choice')
  }
  return { expected: 'Set up Claude', provider: 'claude', closed: true, remembered: true }
}

/** The updates menu, opened from the rail's version button if it is not open already. */
export async function openTheUpdatesMenu(cdp) {
  if ((await shown(cdp, '[data-cy="updates-menu"]')) !== null) return
  await press(cdp, '[data-cy="rail-version"]')
  if (
    !(await until(async () => (await shown(cdp, '[data-cy="updates-menu"]')) !== null, 10_000, 250))
  ) {
    throw new Error('the rail’s version button did not open the updates menu')
  }
}

/** What the window's updates menu says now: its state's kind and its sentence. */
export async function menuSays(cdp) {
  await openTheUpdatesMenu(cdp)
  return cdp.evaluate(`
    const where = document.querySelector('[data-cy="updates-state"]')
    return {
      kind: where?.getAttribute('data-state') ?? null,
      said: document.querySelector('[data-cy="updates-said"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
      dot: document.querySelector('[data-cy="rail-update-dot"]') !== null,
      visible: document.visibilityState,
    }`)
}

/** Whether the log holds a launch, begun after `since`, that gave its window the conversations. */
export function listedByALaunchSince(log, since) {
  return log.split('\n').some((line) => {
    const launch = /\(startup\)\s+first-list end \{ launch: '([^']+)'/.exec(line)?.[1]
    return launch !== undefined && Date.parse(launch) >= since
  })
}

/** A picture of the window, kept as evidence. */
export async function screenshot(cdp, file) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(file, Buffer.from(data, 'base64'))
}

/**
 * A scripted model on the Responses API, for Codex: it answers every request at once, except the
 * first that carries `holdMarker`, whose answer waits until `release()`. Nothing reaches a provider.
 */
export async function aScriptedModel(holdMarker, stamp) {
  const log = []
  const requests = []
  let held = null
  let heldOnce = false
  const server = createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const id = `resp_update_rehearsal_${String(log.length + 1)}`
      const hold =
        typeof holdMarker === 'string' &&
        !heldOnce &&
        Buffer.concat(chunks).toString('utf8').includes(holdMarker)
      const requestPath = request.url.split('?')[0]
      const receipt = {
        received: true,
        post: request.method === 'POST',
        responsesRoute: ['/v1/responses', '/responses'].includes(requestPath),
        modelsRoute: ['/v1/models', '/models'].includes(requestPath),
        responseId: request.method === 'POST' ? id : null,
        held: hold,
        completed: false,
      }
      requests.push(receipt)
      log.push(`${stamp()} ${request.method} ${request.url}${hold ? ' (held)' : ''}`)
      if (request.method !== 'POST') return response.writeHead(404).end()
      const send = (kind, payload) =>
        response.write(`event: ${kind}\ndata: ${JSON.stringify({ type: kind, ...payload })}\n\n`)
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      send('response.created', { response: { id } })
      const finish = () => {
        send('response.output_item.done', {
          output_index: 0,
          item: {
            type: 'message',
            id: `msg_${id}`,
            status: 'completed',
            role: 'assistant',
            content: [{ type: 'output_text', text: `update rehearsal ${id}`, annotations: [] }],
          },
        })
        send('response.completed', {
          response: {
            id,
            usage: {
              input_tokens: 1,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens: 1,
              output_tokens_details: { reasoning_tokens: 0 },
              total_tokens: 2,
            },
          },
        })
        response.end()
        receipt.completed = true
      }
      if (hold) {
        heldOnce = true
        held = finish
      } else finish()
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    port: server.address().port,
    log,
    requests,
    nextResponseId: () => `resp_update_rehearsal_${String(log.length + 1)}`,
    closeAllConnections: () => server.closeAllConnections(),
    isHolding: () => held !== null,
    release: () => {
      held?.()
      held = null
    },
    close: (done) => {
      held?.()
      server.close(done)
    },
  }
}

/** Save the fictional key through the same window API on either platform; keep status only. */
export async function saveRehearsalCodexKey(cdp, { record = () => {} } = {}) {
  const facts = await cdp.evaluate(`
    let saved
    try {
      saved = await window.api.runtime.setApiKey({provider:'codex',key:'sk-update-rehearsal-not-a-real-key'})
    } catch {
      return {provider:'codex',providerMatches:false,set:false,inUse:false,refused:false,threw:true,notice:false,unreadable:false}
    }
    return {
      provider:'codex', providerMatches:saved?.provider === 'codex',
      set:saved?.set === true, inUse:saved?.inUse === true,
      refused:typeof saved?.refused === 'string', notice:typeof saved?.notice === 'string',
      unreadable:saved?.readState === 'unreadable',
      threw:false,
    }
  `)
  record(facts)
  if (
    !facts?.providerMatches ||
    !facts.set ||
    !facts.inUse ||
    facts.refused ||
    facts.threw ||
    facts.unreadable
  ) {
    throw new Error(
      'The fictional Codex key was not saved and usable; see the recorded key status.',
    )
  }
  return facts
}

export const SCRIPTED_MODEL = 'gpt-5.4'

/** The Codex profile home's `config.toml` that sends every turn to the scripted model. */
export function codexConfigFor(modelPort) {
  return [
    `model = ${JSON.stringify(SCRIPTED_MODEL)}`,
    'model_provider = "update_rehearsal"',
    '',
    '[model_providers.update_rehearsal]',
    'name = "BroBot update rehearsal, a local scripted model"',
    `base_url = "http://127.0.0.1:${String(modelPort)}/v1"`,
    // ⚠️ BroBot keeps a Codex key only when Codex says the profile runs on it, which Codex says only
    // for a provider that uses OpenAI's login. The fake key then goes to this local model only.
    'requires_openai_auth = true',
    'request_max_retries = 0',
    'stream_max_retries = 0',
    '',
  ].join('\n')
}

/**
 * The local feed: it serves one release's files at a time — A's update file first, so A finds itself
 * up to date, then B's once `offer(…)` is called. ⚑ A's own blockmap is never served, so
 * electron-updater downloads the whole installer rather than a difference.
 */
export async function aLocalFeed(stamp) {
  const log = []
  let served = new Map()
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, LOCAL_FEED_URL).pathname.slice(1))
    const file = served.get(name)
    log.push(`${stamp()} ${request.method} ${request.url} → ${file ? 200 : 404}`)
    if (file === undefined) return response.writeHead(404).end()
    response.writeHead(200, { 'content-length': String(statSync(file).size) })
    createReadStream(file).pipe(response)
  })
  await new Promise((done) => server.listen(LOCAL_FEED_PORT, '127.0.0.1', done))
  return {
    log,
    offer: (files) => {
      served = new Map(files.map((file) => [basename(file), file]))
    },
    close: () => server.close(),
  }
}

/**
 * The environment the app under test starts with: the runner's, without any token, and on a private
 * feed with that feed's token as `GH_TOKEN`, which electron-updater and the guided download read
 * for a feed whose `app-update.yml` says `private: true`.
 */
export function theAppsEnvironment(feed) {
  const env = { ...process.env }
  for (const name of [
    'GITHUB_TOKEN',
    'GH_TOKEN',
    'ACTIONS_RUNTIME_TOKEN',
    'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  ]) {
    delete env[name]
  }
  const token = feedToken(feed, process.env)
  if (token !== null) env.GH_TOKEN = token
  return env
}

/**
 * Crash recovery keeps a delivered notice delivered on a readable key. With an older sealed key,
 * the owed start still waits: the next launch waits again, with no timer retry or lost notice.
 */
export async function aCrashAfterTheSavedKey(
  into,
  claudeConversation,
  keyWasSealed,
  { launch, bridge, linesOf, check, jobWordsIn, crash, quit },
) {
  const waits = `${claudeConversation}'s start for its scheduled jobs waits until its saved claude key is saved again or removed`
  const retried = `could not start ${claudeConversation} for its scheduled jobs, and tries again in`
  const started = `starting ${claudeConversation} for its scheduled jobs`
  await launch('candidate-crash', 9343)
  await bridge('the crash, the saved key')
  const waited = keyWasSealed
    ? await until(() => linesOf('candidate-crash', waits).length > 0 || null, 120_000)
    : null
  check(
    keyWasSealed
      ? waited === true
      : linesOf('candidate-crash', waits).length === 0 &&
          linesOf('candidate-crash', started).length === 0,
    keyWasSealed
      ? 'the start owed to the Claude conversation waits for the key'
      : 'the readable key: a later launch neither waits for the key nor starts the delivered job again',
    { waits, started: linesOf('candidate-crash', started) },
  )
  into.atTheCrash = jobWordsIn(claudeConversation)
  await crash(keyWasSealed ? 'the crash, while the key is awaited' : 'the crash, after delivery')

  await launch('candidate-after-the-crash', 9345)
  await bridge('after the crash')
  const waitedAgain = keyWasSealed
    ? await until(() => linesOf('candidate-after-the-crash', waits).length > 0 || null, 120_000)
    : null
  // Past the minute an older build tried again after, to see that nothing does.
  await sleep(70_000)
  await quit('after the crash')
  into.lines = {
    waitsBefore: linesOf('candidate-crash', waits).length,
    waitsAfter: linesOf('candidate-after-the-crash', waits).length,
    startsBefore: linesOf('candidate-crash', started).length,
    startsAfter: linesOf('candidate-after-the-crash', started).length,
    retried: [
      ...linesOf('candidate-crash', retried),
      ...linesOf('candidate-after-the-crash', retried),
    ],
  }
  check(
    into.lines.retried.length === 0 &&
      (keyWasSealed
        ? waitedAgain === true && into.lines.waitsAfter === 1
        : into.lines.waitsBefore === 0 &&
          into.lines.waitsAfter === 0 &&
          into.lines.startsBefore === 0 &&
          into.lines.startsAfter === 0),
    keyWasSealed
      ? 'after the crash, the next launch read the key once and waited for it again, with no retry on a timer'
      : 'after the crash, the readable key causes no wait, timed retry or second start for the delivered job',
    into.lines,
  )
  const words = jobWordsIn(claudeConversation)
  into.afterTheCrash = words
  check(
    words.held === 1 && words.said === (keyWasSealed ? 0 : 1) && words.ended.length === 0,
    keyWasSealed
      ? 'its words are still held once, unsaid, and nothing ended them'
      : 'its words were held once and said once before the crash, with no loss or duplicate delivery',
    words,
  )
}
