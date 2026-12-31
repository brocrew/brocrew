import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, statfsSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
const { APP_EXE, APP_DIR, CLAUDE_EXE, PRODUCT, WALK_ROOT, WALK_EVIDENCE, WALK_DISK } = process.env
assert.ok(APP_EXE && CLAUDE_EXE && PRODUCT && WALK_ROOT && WALK_EVIDENCE && WALK_DISK)
const linux = process.platform === 'linux'
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const home = join(WALK_ROOT, 'home')
const data = join(WALK_DISK, 'data')
const modelLog = join(WALK_EVIDENCE, 'model.log')
mkdirSync(home, { recursive: true })
mkdirSync(data, { recursive: true })
const result = { platform: process.platform, source: PRODUCT, cases: {}, samples: [] }
const keep = () => writeFileSync(join(WALK_EVIDENCE, 'walk.json'), JSON.stringify(result, null, 2))
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const report = (...words) => console.log(new Date().toISOString(), ...words)

async function until(fn, label, ms = 45_000) {
  const end = Date.now() + ms
  let error
  while (Date.now() < end) {
    try {
      const value = await fn()
      if (value) return value
    } catch (cause) { error = cause.message }
    await wait(350)
  }
  throw new Error(`${label}: timed out${error ? ` (${error})` : ''}`)
}

const origins = {
  model: 'http://127.0.0.1:9400',
  server: process.env.WALK_REMOTE_RELAY ?? 'http://127.0.0.1:2300',
}
async function relay(kind, path, body) {
  const response = await fetch(origins[kind] + path, {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  })
  assert.ok(response.ok)
  return response.json()
}
const setLink = (kind, up) => relay(kind, '/set', { where: kind === 'model' ? 'model' : 'a', up, ...(up ? {} : { drop: 'noticed' }) })
let child, browser, page, devtools, nextPort = 18770
function killTestApp(signal) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  if (windows && signal === 'SIGKILL') {
    execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 12000 })
  } else process.kill(linux ? -child.pid : child.pid, signal)
}
const model = spawn(process.execPath, [fileURLToPath(new URL('./guest/mock.mjs', import.meta.url)), '9471', modelLog], { stdio: 'ignore' })
const links = spawn(process.execPath, [fileURLToPath(new URL('./guest/relay.mjs', import.meta.url)), '9400', '127.0.0.1'], { stdio: 'ignore' })
process.on('exit', () => {
  try { killTestApp('SIGKILL') } catch {}
  model.kill()
  links.kill()
})
const safeEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/token|secret|api.?key|password|anthropic|^OPENAI_|^CLAUDE_|^CODEX_|^INPUT_|^(?:HTTPS?|ALL)_PROXY$/i.test(key)))
const pane = '[data-cy="conversation-pane"]:visible'
const cy = (name, within = '') => page.locator(`${within ? within + ' ' : ''}[data-cy="${name}"]:visible`).first()
const api = (name, ...args) => page.evaluate(([key, input]) => window.api.runtime[key](...input), [name, args])
const history = async (id) => (await api('latestHistory', { sessionId: id })).entries.map(({ event }) => event)
const sent = (events, words) => events.filter((event) => event.type === 'user_turn' && event.text === words).length
function answered(events, words) {
  // Claude records authoritative text and its final confirmation with the same provider message ID.
  // Count distinct final messages, since both can appear in the ledger for one visible answer.
  const finals = events.filter((event) => event.type === 'assistant_message' &&
    event.phase === 'final' && !event.parentToolCallId && event.text.includes(words))
  return new Set(finals.map((event) => event.messageId ?? event)).size
}
const ask = (key, seconds = 0) =>
  `Walk ${key} DO64(${Buffer.from(`${seconds ? `wait ${seconds} ;; ` : ''}say Filed ${key}.`).toString('base64')})`
const saw = (key, stage) => readFileSync(modelLog, 'utf8').split('\n').filter((line) => line.includes('WALK_RECEIPT ')).some((line) => {
  const entry = JSON.parse(line.split('WALK_RECEIPT ')[1])
  return entry.marker === key && entry.stage === stage
})
async function shot(label) {
  if (page && !page.isClosed() && !await cy('phone-access-qr').isVisible()) await page.screenshot({ path: join(WALK_EVIDENCE, label + '.png'), timeout: 4000 })
}
async function test(name, run) {
  report('CASE', name)
  try {
    result.cases[name] = { outcome: 'observed', ...(await run()) }
  } catch (error) {
    result.cases[name] = { outcome: 'unresolved', error: error.message }
    await shot(name + '-failure').catch(() => {})
  } finally {
    keep()
    report('RESULT', name, JSON.stringify(result.cases[name]))
  }
}

async function launch() {
  const port = ++nextPort
  const log = openSync(join(WALK_EVIDENCE, `app-${port}.log`), 'a')
  child = spawn(APP_EXE, [
    ...(linux ? [APP_DIR, '--no-sandbox', '--password-store=basic'] : []),
    ...(mac ? ['--use-mock-keychain'] : []),
    `--user-data-dir=${data}`, `--brobot-claude-code=${CLAUDE_EXE}`,
    '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
  ], {
    cwd: WALK_DISK,
    detached: linux,
    env: {
      ...safeEnv, HOME: linux || mac ? home : process.env.HOME,
      ...(mac ? { CFFIXED_USER_HOME: home } : {}),
      ...(linux ? { XDG_CONFIG_HOME: join(home, '.config') } : {}),
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:9470',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      BROCREW_SKIP_UPDATE_CHECK: '1',
    },
    stdio: ['ignore', log, log],
  })
  closeSync(log)
  let failed
  child.on('error', (error) => { failed = error.message })
  const was = child
  const endpoint = `http://127.0.0.1:${port}`
  await until(async () => {
    if (failed || was.exitCode !== null) return true
    return (await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(800) })).ok
  }, 'built app debug port', 75_000)
  assert.ok(!failed && was.exitCode === null, failed ?? `app exit ${was.exitCode}`)
  browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 })
  devtools = await browser.newBrowserCDPSession()
  page = await until(async () => {
    for (const visible of browser.contexts()[0].pages()) {
      if (!/^(file|app):/.test(visible.url())) continue
      if (await visible.evaluate(() => Boolean(window.api?.runtime))) return visible
    }
  }, 'built app window')
  const info = await page.evaluate(() => window.api.getAppInfo())
  assert.equal(info.build?.commit, PRODUCT)
  result.version = info.version
  keep()
}
async function quit(hard) {
  const at = Date.now()
  if (hard) killTestApp('SIGKILL')
  else {
    void devtools.send('Browser.close').catch(() => {})
    await wait(1700)
    if (windows && child.exitCode === null) {
      const { askTheAppToClose } = await import('../scripts/lib/windows-close.mjs')
      askTheAppToClose(child.pid)
    }
  }
  await until(() => child.exitCode !== null || child.signalCode !== null, 'app process exit', 35_000)
  const ending = { code: child.exitCode, signal: child.signalCode, ms: Date.now() - at }
  await Promise.race([browser.close().catch(() => {}), wait(3000)])
  if (!hard) assert.equal(ending.code, 0, JSON.stringify(ending))
  return ending
}

async function open(id) {
  const row = cy(`open-session-${id}`).or(cy(`recent-conversation-${id}`)).first()
  if (await row.isVisible()) await row.click({ timeout: 12_000 })
  else {
    await cy('rail-sessions').click({ timeout: 12_000 })
    await page.locator(`[data-session-id="${id}"][data-cy^="library-row-"]`).getByRole('button', { name: /^Open / }).first().click({ timeout: 12_000 })
  }
  await cy('prompt-input', pane).waitFor({ timeout: 12_000 })
}
async function typeAndSend(id, words, queue = false) {
  await open(id)
  await cy('prompt-input', pane).fill(words)
  await cy(queue ? 'queue-prompt' : 'send-prompt', pane).click({ timeout: 15_000 })
}
async function awaitAnswer(id, key) {
  await until(async () => answered(await history(id), `Filed ${key}.`) > 0, `answer ${key}`, 75_000)
  const events = await history(id)
  assert.equal(answered(events, `Filed ${key}.`), 1, `exactly one answer for ${key}`)
}
const ids = []
let server
const serverAlias = process.env.WALK_FOLDER_SERVER
async function configureServer() {
  const added = await api('addServerConnection', { provider: 'claude', name: 'Fictional shelf', host: serverAlias })
  const list = await api('providerConnections')
  const connection = list.find((item) => item.provider === 'claude' && item.name === 'Fictional shelf')
  assert.ok(connection, JSON.stringify(added))
  await cy('rail-settings').click()
  await cy('settings-tab-providers').click()
  await cy('provider-tile-claude').click()
  await page.locator('[data-cy="connection-row"]:visible').filter({ hasText: 'Fictional shelf' }).first().click()
  const status = cy('connection-status')
  let retried = false
  await until(async () => {
    const words = (await status.innerText({ timeout: 3000 })).trim()
    if (words === 'Ready') return true
    if (!retried && await cy('server-check').isVisible() && await cy('server-check').isEnabled()) {
      retried = true
      await cy('server-check').click()
    }
    return false
  }, 'the saved server is Ready', 150_000)
  await shot('server-ready')
  server = (await api('createSession', {
    provider: 'claude', connectionId: connection.id, model: 'haiku', approvalMode: 'auto',
    cwd: process.env.WALK_FOLDER_CWD ?? '/home/walk/shelf',
  })).sessionId
  assert.ok(server)
  await typeAndSend(server, ask('remote-hello'))
  await awaitAnswer(server, 'remote-hello')
}
async function sameWorkload(label, minutes) {
  const start = performance.now()
  for (const id of ids.slice(0, 4)) await open(id)
  const openFourMs = Math.round(performance.now() - start)
  const cdpProcesses = (await devtools.send('SystemInfo.getProcessInfo')).processInfo
  const idsForApp = [...new Set([child.pid, ...cdpProcesses.map(({ id }) => id)])]
  const rss = linux || mac
    ? execFileSync('ps', ['-o', 'pid=,rss=', '-p', idsForApp.join(',')], { encoding: 'utf8' })
      .trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number))
    : JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `ConvertTo-Json -Compress -InputObject @(Get-Process -Id ${idsForApp.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { ,@($_.Id,[Math]::Round($_.WorkingSet64/1024)) })`],
      { encoding: 'utf8', timeout: 10000 }))
  const measure = { label, minutes, pid: child.pid, processCount: rss.length, rssMiB: Math.round(rss.reduce((sum, [, kb]) => sum + kb, 0) / 1024), openFourMs }
  const ping = performance.now()
  await typeAndSend(ids[0], ask(`sample-${label}`))
  await awaitAnswer(ids[0], `sample-${label}`)
  measure.visibleTurnMs = Math.round(performance.now() - ping)
  result.samples.push(measure)
  keep()
  report('SAMPLE', JSON.stringify(measure))
}

async function interruption(hard) {
  const kind = hard ? 'forced' : 'normal'
  const working = ids[0]
  const waiting = ask(`${kind}-waiting`)
  const draft = `Draft for the ${kind} quit stays in the box.`
  await typeAndSend(working, ask(`${kind}-working`, 100))
  await until(() => saw(`${kind}-working`, 'started'), 'working turn reached the model')
  await typeAndSend(working, waiting, true)
  await until(() => cy('queued-message', pane).isVisible(), 'queued text displayed')
  await open(ids[1])
  await cy('prompt-input', pane).fill(draft)
  await wait(950)
  await shot(`before-${kind}-quit`)
  const ending = await quit(hard)
  await launch()
  await open(ids[1])
  const saved = await cy('prompt-input', pane).inputValue()
  await open(working)
  await shot(`after-${kind}-quit`)
  await awaitAnswer(working, `${kind}-waiting`)
  const events = await history(working)
  const queuedSends = sent(events, waiting)
  assert.equal(queuedSends, 1, 'queued text appears once in the saved conversation')
  assert.equal(saved, draft, 'the unsent draft is restored')
  await open(ids[1])
  await cy('prompt-input', pane).clear()
  return { ending, queuedSends, queuedAnswers: 1, draftRestored: true }
}

function freeBytes() {
  const stat = statfsSync(WALK_DISK)
  return stat.bsize * stat.bavail
}
async function diskFull() {
  const marker = readFileSync(join(WALK_DISK, 'disposable-volume.txt'), 'utf8').trim()
  assert.equal(marker, process.env.GITHUB_RUN_ID, 'the test volume belongs to this run')
  const disk = statfsSync(WALK_DISK)
  assert.ok(disk.bsize * disk.blocks < 1024 ** 3, 'only the small fixture volume may be filled')
  assert.notEqual(statfsSync(WALK_EVIDENCE).blocks, disk.blocks, 'evidence is on a separate volume')
  const backingFile = join(WALK_DISK, 'temporary-fill')
  const before = freeBytes()
  const draft = 'This unsent draft was saved before the disk filled.'
  await open(ids[2])
  await cy('prompt-input', pane).fill(draft)
  await wait(950)
  const fd = openSync(backingFile, 'wx')
  let code
  try {
    try {
      const chunk = Buffer.alloc(1024 ** 2, 117)
      while (freeBytes() >= chunk.length) writeSync(fd, chunk)
      const block = Buffer.alloc(disk.bsize, 118)
      while (true) writeSync(fd, block)
    } catch (error) {
      if (error.code !== 'ENOSPC') throw error
      code = error.code
    } finally { closeSync(fd) }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await cy('disk-strip').waitFor({ timeout: 65_000 })
    const remaining = freeBytes()
    const warning = await cy('disk-strip').innerText()
    let attempt
    try {
      await typeAndSend(ids[3], ask('disk-full'))
      await wait(5000)
      const events = await history(ids[3])
      attempt = { sent: sent(events, ask('disk-full')), answered: answered(events, 'Filed disk-full.'), modelReached: saw('disk-full', 'started') }
    } catch (error) { attempt = { refusal: error.message } }
    await shot('disk-full')
    result.diskEvidence = { before, remaining, code, warning, attempt }
    keep()
  } finally { unlinkSync(backingFile) }
  await open(ids[2])
  assert.equal(await cy('prompt-input', pane).inputValue(), draft)
  await typeAndSend(ids[3], ask('room-restored'))
  await awaitAnswer(ids[3], 'room-restored')
  await shot('room-restored')
  return { ...result.diskEvidence, priorDraftRestored: true, freshAnswer: true }
}

try {
  await until(async () => (await fetch('http://127.0.0.1:9471/')).status === 404, 'local stand-in')
  await until(() => relay('model', '/state'), 'local link control')
  await relay('model', '/add', { where: 'model', listen: 9470, port: 9471 })
  await launch()
  const { connection } = await api('addProviderConnection', {
    provider: 'claude', kindId: 'claude-api-key', name: 'Fictional local connection',
    fields: { key: 'sk-ant-fictional-local-walk-no-real-key' },
  })
  assert.ok(connection)
  for (let i = 0; i < 8; i++) {
    const directory = join(WALK_DISK, `desk-${i}`)
    mkdirSync(directory)
    ids.push((await api('createSession', {
      provider: 'claude', connectionId: connection.id, model: 'haiku', approvalMode: 'auto', cwd: directory,
    })).sessionId)
  }
  if (process.env.WALK_FEATURES !== 'local-retry') await test('server-setup', async () => {
    assert.ok(serverAlias, 'hosted server fixture missing')
    await configureServer()
    return { answered: true }
  })
  if (!['only', 'local-retry'].includes(process.env.WALK_FEATURES)) {
    await test('concurrent-work', async () => {
      const replies = await Promise.all(ids.map((id, i) => api('send', { sessionId: id, text: ask(`busy-${i}`, 6) })))
      assert.ok(replies.length === 8)
      await Promise.all(ids.map((id, i) => awaitAnswer(id, `busy-${i}`)))
      await open(ids[0])
      await shot('many-conversations')
      return { conversations: ids.length, eachAnswered: true, alsoOnServer: Boolean(server) }
    })
    await test('sleep-wake', async () => {
      const key = 'while-away'
      await typeAndSend(ids[4], ask(key, 8))
      await until(() => saw(key, 'started'), 'turn before the simulated sleep')
      if (server) await typeAndSend(server, ask('server-while-away', 8))
      let method
      if (linux || mac) {
        method = linux ? 'desktop process group suspended for 25 s' : 'desktop main process suspended for 25 s'
        killTestApp('SIGSTOP')
        try { await wait(25_000) } finally { killTestApp('SIGCONT') }
      } else {
        method = 'renderer frozen for 25 s using Chromium lifecycle control'
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
        try { await wait(25_000) } finally { await cdp.send('Page.setWebLifecycleState', { state: 'active' }) }
      }
      await awaitAnswer(ids[4], key)
      if (server) await awaitAnswer(server, 'server-while-away')
      await shot('after-simulated-wake')
      return { method, hardwareSleep: false, answerOnce: true, serverAnswerOnce: Boolean(server) }
    })
    await test('model-link-loss', async () => {
      await typeAndSend(ids[5], ask('model-link-cut', 40))
      await until(() => saw('model-link-cut', 'started'), 'model started before cut')
      let down
      try {
        down = await setLink('model', false)
        await wait(15_000)
        await shot('model-link-down')
      } finally { await setLink('model', true) }
      await until(() => cy('send-prompt', pane).isVisible() || cy('prompt-input', pane).isEnabled(), 'the editor is available')
      await typeAndSend(ids[5], ask('model-link-back'))
      await awaitAnswer(ids[5], 'model-link-back')
      return { scope: 'synthetic internet provider link', cuts: down.model.cuts.length, freshAnswerOnce: true,
        before: { sends: sent(await history(ids[5]), ask('model-link-cut', 40)), answers: answered(await history(ids[5]), 'Filed model-link-cut.') } }
    })
    await test('server-link-loss', async () => {
      assert.ok(server, 'server setup did not reach a conversation')
      await typeAndSend(server, ask('server-link-cut', 18))
      const state = await relay('server', '/state')
      assert.ok(state.a.conns.some((connection) => !connection.over), 'a live SSH route exists')
      let away
      try {
        away = await setLink('server', false)
        await wait(24_000)
        await open(server)
        await shot('server-away')
      } finally { await setLink('server', true) }
      await until(async () => !(await cy('session-header').innerText()).includes('Disconnected'), 'server header recovers', 90_000)
      await typeAndSend(server, ask('server-link-back'))
      await awaitAnswer(server, 'server-link-back')
      await shot('server-back')
      const events = await history(server)
      return { cuts: away.a.cuts.length, before: { sends: sent(events, ask('server-link-cut', 18)), answers: answered(events, 'Filed server-link-cut.') }, freshAnswerOnce: true }
    })
    await test('normal-quit', () => interruption(false))
    await test('forced-quit', () => interruption(true))
    await test('disk-full', diskFull)

    const minutes = Number(process.env.WALK_SOAK_MINUTES || 0)
    if (minutes) await test('continuous-use', async () => {
      const start = Date.now()
      await sameWorkload('start', 0)
      for (let n = 1; n <= Math.floor(minutes / 5); n++) {
        await wait(Math.max(0, start + n * 5 * 60_000 - Date.now()))
        const active = [...ids, ...(server ? [server] : [])]
        const batch = active.map((id, i) => ({ id, key: `round-${n}-desk-${i}` }))
        await Promise.all(batch.map(({ id, key }) => api('send', { sessionId: id, text: ask(key) })))
        const answers = await Promise.allSettled(batch.map(({ id, key }) => awaitAnswer(id, key)))
        const missing = answers.flatMap((answer, i) => answer.status === 'rejected' ? [batch[i].key] : [])
        await sameWorkload(`hour-${n}`, Math.round((Date.now() - start) / 60_000))
        result.samples.at(-1).unanswered = missing
        keep()
      }
      await sameWorkload('end', Math.round((Date.now() - start) / 60_000))
      await shot('end-of-long-walk')
      return { elapsedMinutes: Math.round((Date.now() - start) / 60_000),
        sameAppPid: result.samples.every(({ pid }) => pid === result.samples[0].pid) }
    })
  }
  if (process.env.WALK_FEATURES) {
    const { walkFeatures } = await import('./features.mjs')
    await walkFeatures({
      page, cy, pane, api, open, typeAndSend, wait, until, test, shot, awaitAnswer,
      ids, server, serverAlias, history, sent, answered, WALK_DISK, WALK_EVIDENCE,
    })
  }
  if (child.exitCode === null && child.signalCode === null) await quit(false)
} catch (error) {
  result.setupOrDriverError = error.stack
  await shot('walk-failure').catch(() => {})
  report(error.stack)
} finally {
  keep()
}
if (result.setupOrDriverError || Object.values(result.cases).some(({ outcome }) => outcome === 'unresolved')) process.exit(1)
