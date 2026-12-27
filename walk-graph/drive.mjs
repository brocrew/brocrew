import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [desktop, data, home, side, out, cli] = process.argv.slice(2)
const preflight = out.endsWith('/after-preflight')
const endpoint = 'http://127.0.0.1:19691'
const port = 9431
await Promise.all(['.claude', 'config', 'data', 'cache', 'tmp'].map((dir) =>
  mkdir(join(home, dir), { recursive: true }),
))
await mkdir(out, { recursive: true })
await writeFile(join(home, '.claude', '.credentials.json'), JSON.stringify({
  claudeAiOauth: {
    accessToken: 'sk-ant-oat01-made-up-walk-1-not-real',
    refreshToken: 'sk-ant-ort01-made-up-walk-1-not-real',
    expiresAt: Date.now() + 28_800_000,
    scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code', 'user:mcp_servers'],
    subscriptionType: 'max',
    rateLimitTier: 'default_claude_max_5x',
  },
}), { mode: 0o600 })
const log = await open(join(out, 'app.log'), 'a')
const app = spawn(join(desktop, 'node_modules/electron/dist/electron'), [
  desktop, '--no-sandbox', '--password-store=basic', `--user-data-dir=${data}`,
  `--remote-debugging-port=${port}`, `--brobot-claude-code=${cli}`,
], {
  env: {
    HOME: home, USER: 'runner', PATH: '/usr/local/bin:/usr/bin:/bin',
    DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY,
    XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_CACHE_HOME: join(home, 'cache'), TMPDIR: join(home, 'tmp'),
    HTTPS_PROXY: endpoint, https_proxy: endpoint, HTTP_PROXY: endpoint,
    NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: join(side, 'ca.pem'),
    SSL_CERT_FILE: join(side, 'ca.pem'), LANG: 'en_US.UTF-8',
    BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
  },
  stdio: ['ignore', log.fd, log.fd],
})
await log.close()
let browser
const samples = []
const phases = []
try {
  const until = Date.now() + 240_000
  let page
  while (Date.now() < until && app.exitCode === null) {
    browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined)
    page = browser?.contexts()[0]?.pages().find((p) => /\/index\.html/.test(p.url()))
    if (page) break
    await wait(500)
  }
  if (!page) throw new Error('Built app did not reach the renderer')
  await page.setViewportSize({ width: 1420, height: 940 })
  const cy = (name) => page.locator(`[data-cy="${name}"]:visible`).first()
  await cy('rail-team').waitFor({ timeout: 180_000 })
  const call = (method, input) => page.evaluate(([method, input]) =>
    window.api.runtime[method](input), [method, input])
  const warmDeadline = Date.now() + 120_000
  let warmed = false
  while (Date.now() < warmDeadline && !warmed) {
    try {
      await call('listConversations')
      await call('whatEachConversationIsWaitingOn')
      warmed = true
    } catch (error) {
      console.log('Waiting for the initial listing and routing folds:', String(error))
      await wait(1_000)
    }
  }
  if (!warmed) throw new Error('The initial workspace reads did not settle')
  console.log('The initial listing and routing folds have settled')
  const make = () => call('createSession', {
    provider: 'claude', connectionId: 'claude:sign-in', model: 'haiku', approvalMode: 'auto',
  }).then((row) => {
    if (typeof row.sessionId !== 'string') throw new Error('Fictional launch was refused')
    return row.sessionId
  })
  const send = (id, text) => call('send', { sessionId: id, text })
  const outstanding = []
  function start(id, prompt) {
    void send(id, prompt).catch((error) => {
      outstanding.push({ id, prompt, error: String(error) })
    })
  }

  // Prepare each question's own conversation outside the timed phases. Answering a question
  // starts a follow-up turn, so reusing that conversation can queue the next sample.
  const askers = new Map()
  const rounds = preflight ? [0, 3, 4] : Array.from({ length: 12 }, (_, i) => i)
  for (const round of rounds) askers.set(round, await make())
  const talker = await make()
  const worker = await make()
  const reporters = []
  for (let index = 0; index < 6; index++) reporters.push(await make())
  async function timed(label, method, input, phase, round) {
    const result = await page.evaluate(async ([method, input]) => {
      const start = performance.now()
      const atMs = Date.now()
      try {
        const result = await window.api.runtime[method](input)
        return { atMs, ms: performance.now() - start, result }
      } catch (error) {
        return { atMs, ms: performance.now() - start, error: String(error) }
      }
    }, [method, input])
    const value = result.result
    const refused = value?.outcome === 'refused' || value?.outcome === 'unacknowledged' || value?.refused
    const answer = { action: label, phase, round, atMs: result.atMs, ms: result.ms,
      outcome: value?.outcome ?? null, error: result.error ?? (refused ? value?.reason ?? value?.refused ?? 'refused' : null) }
    samples.push(answer)
    console.log(JSON.stringify(answer))
    if (answer.error || (label === 'answer' && value?.outcome !== 'taken') ||
        (label === 'open' && !value)) throw new Error(`Unqualified ${label} sample`)
  }
  async function question(round) {
    const asker = askers.get(round)
    const prompt = `Fictional reader question ${round}`
    await send(asker, `BENCH-ASK-${round}`)
    const expires = Date.now() + 60_000
    while (Date.now() < expires) {
      const queue = await call('personsQueue')
      const row = queue.questions?.rows?.find((one) =>
        one.request.askedBy === asker && one.asked?.prompt === prompt)
      const part = row?.asked?.parts?.[0]
      if (row && part) return {
        sessionId: asker, requestId: row.request.requestId,
        response: { kind: 'answer', answers: { [part.id]: 'Keep' } },
      }
      await wait(1_000)
    }
    throw new Error(`The stand-in question did not become answerable: ${round}`)
  }

  async function phase(name, rounds, from) {
    const started = Date.now()
    console.log('PHASE', name, started)
    let questionUnavailable = false
    for (let round = from; round < from + rounds; round++) {
      const answer = questionUnavailable ? null : await question(round).catch((error) => {
        questionUnavailable = true
        const result = { action: 'prepare-answer', phase: name, round, error: String(error) }
        samples.push(result)
        console.log(JSON.stringify(result))
        return null
      })
      // These use the same renderer-to-main calls as the buttons while the Graph stays visible.
      const actions = [
        () => timed('send', 'send', { sessionId: talker, text: `A fictional send ${round}` }, name, round),
        ...(answer ? [() => timed('answer', 'respondUserInput', answer, name, round)] : []),
        () => timed('open', 'look', { sessionId: `fictional-scale-${round}`, claim: true }, name, round),
      ]
      for (let offset = 0; offset < actions.length; offset++) await actions[(round + offset) % actions.length]()
      await call('stopLooking', { sessionId: `fictional-scale-${round}` })
      await wait(2_500)
    }
    phases.push({ name, started, ended: Date.now() })
  }

  const reportAt = Date.now()
  reporters.forEach((id, index) => start(id, `BENCH-STREAM-${index}`))
  let starting = true
  const periodic = (async () => {
    for (let i = 0; i < 3; i++) {
      await wait(Math.max(0, reportAt + 54_545 * (i + 1) - Date.now()), undefined, { ref: false })
      if (!starting) return
      start(await make(), `BENCH-STREAM-new-${i}`)
    }
  })().catch((error) => outstanding.push({ error: String(error) }))

  const progress = (async () => {
    for (let i = 1; i <= 65 && starting; i++) {
      await wait(Math.max(0, reportAt + i * 3_000 - Date.now()), undefined, { ref: false })
      if (!starting) return
      await send(worker, `BENCH-WORK-${i}`)
    }
  })().catch((error) => outstanding.push({ error: String(error) }))

  try {
    // Same traffic and action sequence for each source; the closed phase also isolates queue pressure.
    await phase('closed', preflight ? 1 : 3, 0)
    await cy('rail-team').click()
    await cy('team-tab-forest').click()
    await cy('forest-toolbar').waitFor()
    await phase('team', preflight ? 2 : 9, 3)
    await page.screenshot({ path: join(out, 'team.png') })

    // The Graph's cards navigate to the conversation. Do an actual Stop there and reopen its Graph.
    const reporter = await make()
    start(reporter, 'BENCH-STREAM-stop')
    const rail = cy(`open-session-${reporter}`)
    await rail.click({ timeout: 30_000 })
    const stop = cy('interrupt-session')
    await stop.click({ timeout: 15_000 })
    await stop.waitFor({ state: 'hidden', timeout: 15_000 })
    const begin = Date.now()
    await cy('main-tab-graph').click()
    await cy('conversation-graph').waitFor()
    await cy('forest-drawn').waitFor({ timeout: 30_000 })
    samples.push({ action: 'stop-and-reopen-graph', ms: Date.now() - begin })
    await page.screenshot({ path: join(out, 'conversation-after-stop.png') })
    if (preflight && samples.filter((sample) => sample.action === 'answer' && !sample.error).length !== 3)
      throw new Error('The small preflight must accept all three answers')
    if (samples.some((sample) => sample.error)) throw new Error('Some interactive samples were unavailable')
  } finally {
    starting = false
    void periodic
    void progress
    // Check errors recorded by calls which are not part of an interactive latency sample.
    if (outstanding.length > 0) throw new Error(JSON.stringify(outstanding))
  }
} finally {
  await writeFile(join(out, 'samples.json'), JSON.stringify({ phases, samples }, null, 2))
  await browser?.newBrowserCDPSession().then((session) => session.send('Browser.close')).catch(() => {})
  if (app.exitCode === null && app.signalCode === null) {
    const ended = once(app, 'exit')
    app.kill('SIGTERM')
    await Promise.race([ended, wait(15_000, undefined, { ref: false })])
    if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL')
  }
}
