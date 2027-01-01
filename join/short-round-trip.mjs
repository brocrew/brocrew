// Cross-platform built-app walk, based on the Linux draft-box walk.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { askTheAppToClose } from '../scripts/lib/windows-close.mjs'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') process.exit(9)
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
if (!mac && !windows) throw new Error('This walk uses a hosted Mac or Windows runner.')
const shots = resolve(process.argv[2])
const joinedExecutable = process.argv[3] ?? process.env.APP_EXE
const baselineExecutable = process.argv[4] ?? process.env.BASE_EXE
const stopOnly = process.env.WALK_DAY_PHASE === 'stop-from-answer'
const root = realpathSync(mkdtempSync(join(mac ? homedir() : tmpdir(), 'walk-')))
const data = join(root, 'data')
const home = mac ? root : join(root, 'home')
const modelLog = join(shots, 'model.log')
const here = dirname(fileURLToPath(import.meta.url))
for (const dir of [shots, home]) mkdirSync(dir, { recursive: true })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...what) => console.log(new Date().toISOString(), ...what)
const lines = () => existsSync(modelLog) ? readFileSync(modelLog, 'utf8').trimEnd().split('\n') : []
const model = spawn(process.execPath, [join(here, 'stand-in.mjs'), '8765', shots], { stdio: 'ignore', windowsHide: true })
const children = new Set()
const speech = process.env.WALK_WITHOUT_SPEECH !== '1' && process.env.PLUGIN_FOLDER && spawn(process.execPath, [join(here, 'service.mjs'), shots, '8777'], { stdio: 'ignore', windowsHide: true })
const players = speech ? spawn(process.execPath, [join(here, 'player-watch.mjs'), join(shots, 'player.log')], { stdio: 'ignore', windowsHide: true }) : undefined
const appData = mac ? join(home, 'Library', 'Application Support') : process.env.APPDATA
const shared = join(appData, '@brobot2')
if (windows && existsSync(shared)) throw new Error('The hosted Windows runner already has app data.')
mkdirSync(shared, { recursive: true })
writeFileSync(join(shared, 'assistant.md'), 'Answer the fictional workspace examples briefly.\n')
if (speech) {
  const plugins = join(shared, 'plugins')
  mkdirSync(plugins, { recursive: true, mode: 0o700 })
  cpSync(process.env.PLUGIN_FOLDER, join(plugins, 'private-plugins'), { recursive: true })
}
process.on('exit', () => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  model.kill()
  speech?.kill()
  players?.kill()
})

async function until(test, label, timeout = 30000) {
  const end = Date.now() + timeout
  let detail = ''
  while (Date.now() < end) {
    try {
      const found = await test()
      if (found) return found
    } catch (error) { detail = error.message }
    await wait(150)
  }
  throw new Error(`${label} timed out${detail ? ` (${detail})` : ''}`)
}
const assert = (value, label, observed) => {
  if (!value) throw new Error(`${label}${observed === undefined ? '' : ` ${JSON.stringify(observed)}`}`)
  log('PASS', label, observed ?? '')
}

let browser, page, child, port, nextPort = 9333, picture = 0, target, assistant
let appStartedAt
const prompt = '[data-cy=conversation-pane] [data-cy=prompt-input]'
const popup = '[data-cy=assistant]'
const button = '[data-cy=assistant-button]'
const input = `${popup} [data-cy=prompt-input]`
const visible = (selector) => page.locator(selector).filter({ visible: true }).first()
const click = (selector) => visible(selector).click({ timeout: 12000 })
const api = (name, input) => page.evaluate(([key, value]) => window.api.runtime[key](...(value === undefined ? [] : [value])), [name, input])
const events = async (id) => (await api('latestHistory', { sessionId: id })).entries.map(({ event }) => event)
const shot = async (label) => {
  const filename = `${String(++picture).padStart(2, '0')}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`
  await page.screenshot({ path: join(shots, filename), timeout: 6000 })
  log('PICTURE', filename)
}

async function launch(exe = joinedExecutable, expected = process.env.PRODUCT) {
  port = ++nextPort
  const sanitized = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/token|secret|api.?key|password|anthropic|^OPENAI_|^CLAUDE_|^CODEX_|^INPUT_|^(?:HTTPS?|ALL)_PROXY$/i.test(name)))
  const env = {
    ...sanitized,
    ...(mac ? { HOME: home, CFFIXED_USER_HOME: home, XDG_CONFIG_HOME: join(home, '.config') } : {}),
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:8765',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    BROCREW_SKIP_UPDATE_CHECK: '1',
  }
  const output = createWriteStream(join(shots, `app-${port}.log`))
  appStartedAt = Date.now()
  child = spawn(exe, [
    ...(mac ? ['--use-mock-keychain'] : []),
    `--brobot-claude-code=${process.env.CLAUDE_EXE}`,
    `--user-data-dir=${data}`,
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  children.add(child)
  const launched = child
  launched.stdout.pipe(output, { end: false })
  launched.stderr.pipe(output, { end: false })
  let launchError
  launched.once('error', (error) => { launchError = error.message; log('APP START FAILED', launchError) })
  launched.once('close', (code, signal) => {
    log('APP EXIT', JSON.stringify({ port, code, signal }))
    children.delete(launched)
    output.end()
  })
  browser = undefined
  page = await Promise.race([until(async () => {
    if (!browser) {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) })
      const { webSocketDebuggerUrl } = await res.json()
      browser = await chromium.connectOverCDP(webSocketDebuggerUrl, { timeout: 5000 })
    }
    const view = browser.contexts()[0]?.pages().find((p) => /^(file|app):/.test(p.url()))
    return view && (await view.evaluate(() => Boolean(window.api?.runtime))) && view
  }, 'the compiled app window', 75000), new Promise((_, reject) => {
    launched.once('close', (code, signal) => reject(new Error(`App exited before its window was reached: ${launchError ?? `${code ?? signal}`}`)))
  })])
  await visible(button).waitFor({ timeout: 15000 })
  const info = await page.evaluate(() => window.api.getAppInfo())
  assert(info.build?.commit === expected, 'the packaged app reports the pinned commit', info.build?.commit)
}

async function quit() {
  const started = Date.now()
  const ended = () => child.exitCode !== null || child.signalCode !== null
  const closing = browser.newBrowserCDPSession().then((cdp) => cdp.send('Browser.close')).catch(() => {})
  await Promise.race([closing, wait(5000)])
  if (windows) {
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), wait(1800)])
    if (!ended()) askTheAppToClose(child.pid)
  }
  await until(ended, 'ordinary Quit to end the app', 35000)
  assert(child.exitCode === 0, 'ordinary Quit ended normally', { code: child.exitCode, signal: child.signalCode, ms: Date.now() - started })
  await Promise.race([browser.close().catch(() => {}), wait(3000)])
}

async function reopen() {
  await wait(850)
  await quit()
  await launch()
  assert((await api('assistant')).conversation === assistant, 'the same assistant reopened')
}

async function opensAssistant() {
  if (await visible(button).getAttribute('aria-expanded') !== 'true') await click(button)
  await visible(input).waitFor({ timeout: 15000 })
}

async function allow() {
  const card = visible(`${popup} [data-request-id]`)
  if (!await card.isVisible()) return false
  const action = visible(`${popup} [data-cy=permission-allow_for_session]`).or(visible(`${popup} [data-cy=permission-allow]`)).first()
  await action.click({ timeout: 3500 })
  return true
}

async function settled() {
  await until(async () => {
    if (await allow()) return false
    return await page.locator(button).getAttribute('data-look') === 'rest'
  }, 'the assistant settled', 65000)
}

async function typeAssistant(text) {
  await opensAssistant()
  await click(input)
  await page.keyboard.insertText(text)
  await page.keyboard.press(mac ? 'Meta+Enter' : 'Control+Enter')
}

async function box() {
  const rail = visible(`[data-cy="open-session-${target}"]`).or(visible(`[data-cy="recent-conversation-${target}"]`)).first()
  if (await rail.isVisible()) await rail.click({ timeout: 9000 })
  else {
    await click('[data-cy=rail-sessions]')
    await page.locator(`[data-session-id="${target}"][data-cy^="library-row-"]`).getByRole('button', { name: /^Open / }).first().click({ timeout: 12000 })
  }
  const field = visible(prompt)
  await field.waitFor({ timeout: 16000 })
  return field
}

async function expectBox(text, label, picture = true) {
  const field = await box()
  await wait(550)
  const actual = await field.inputValue()
  assert(actual === text, label, actual)
  if (picture) await shot(label)
}

async function writeByPerson(text) {
  await (await box()).fill(text)
  await wait(900)
}

async function ask(label, tool, args, { expectPopup = true } = {}) {
  const start = lines().length
  await typeAssistant(`CALL ${tool} ${JSON.stringify(args)}`)
  const answer = await until(async () => {
    if (await allow()) return false
    return lines().slice(start).find((line) => line.includes(` of mcp__brobot__${tool}:`))
  }, `the assistant received the answer to ${label}`, 70000)
  await settled()
  const reported = JSON.parse(answer.slice(answer.indexOf(': ', 26) + 2)).slice(0, 100)
  if (args.press === 'send-draft') {
    // A fast reply from the receiving conversation can replace the send acknowledgement.
    assert(reported.startsWith('Sent to '), 'the send tool reports delivery', reported)
  } else if (expectPopup) {
    await until(async () => (await visible(`${popup} [data-cy=assistant-answer]`).innerText({ timeout: 1000 })).includes(reported), 'the answer in the popup contains the tool’s result', 8000)
  }
  log('TOOL', label, answer.slice(25, 660))
  await shot(label)
  return answer
}

const draft = (message) => ask('Assistant drafts without sending', 'write_for_person', { to: target, message, unsent: true })
const action = (label, press) => ask(label, 'press_for_person', { press, target })
const person = 'The ferry leaves at six.'
const itsWords = 'Please read the fictional harbour menu.'
const mixed = `${person}\n\n${itsWords}`
const unsent = async (text) => assert(!(await events(target)).some((event) => event.type === 'user_turn' && event.text.includes(text)), 'the draft did not become a user turn', text)
const results = []
async function step(name, run) {
  log('CASE', name)
  try {
    await run()
    results.push({ name, outcome: 'pass' })
    return true
  } catch (error) {
    log('FAILED', name, error.message)
    results.push({ name, outcome: 'fail', detail: error.message })
    if (page && !page.isClosed()) await shot(`failed ${name}`).catch(() => {})
    return false
  }
}

const mark = (name) => `[data-cy="${name}"]`
const answerWith = (content, id = target) => until(async () =>
  (await events(id)).find((event) => event.type === 'assistant_message' && JSON.stringify(event).includes(content)),
  `an answer contains ${content}`, 65000)
const wordsIn = async (id, text) => (await events(id)).filter((event) =>
  event.type === 'user_turn' && event.text.includes(text)).length
async function pauseSettles(id, text) {
  await wait(1800)
  assert(await wordsIn(id, text) === 1, 'only one delivery followed the explicit Resume')
  assert(!await page.locator(mark('queued-message')).filter({ hasText: text }).isVisible(),
    'the waiting row cleared after its one delivery')
}
const closeAssistant = async () => {
  if (await visible(popup).isVisible()) {
    await click(mark('assistant-close'))
    await page.locator(popup).first().waitFor({ state: 'hidden', timeout: 5000 })
  }
}
const reading = (operation, id = target, options) => ask(`Assistant ${operation}`, 'control_for_person',
  operation === 'read-aloud' ? { do: operation, conversation: id } : { do: operation }, options)
const readButton = () => page.locator(mark('read-aloud')).filter({ visible: true }).last()
const playersSeen = () => {
  const path = join(shots, 'player.log')
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []
}
const playing = () => (playersSeen().at(-1)?.players ?? 0) > 0
const voiceTrace = (name = 'player') => {
  const path = join(dirname(shots), `voice-${name}.jsonl`)
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []
}
const playerTrace = () => voiceTrace()

async function pluginPage(expression) {
  for (const one of await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) {
    const value = await new Promise((done) => {
      const socket = new WebSocket(one.webSocketDebuggerUrl)
      const finish = (value) => { clearTimeout(timeout); socket.close(); done(value) }
      const timeout = setTimeout(() => finish(undefined), 3000)
      socket.onerror = () => finish(undefined)
      socket.onopen = () => socket.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate',
        params: { expression: `document.querySelector('#key-form') ? (${expression}) : undefined`, returnByValue: true, awaitPromise: true },
      }))
      socket.onmessage = (event) => {
        const result = JSON.parse(event.data)
        if (result.id === 1) finish(result.result?.result?.value)
      }
    })
    if (value !== undefined) return value
  }
}

async function openPlugin() {
  await click(mark('rail-settings'))
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click({ timeout: 15000 })
  const card = page.locator('[data-plugin="elevenlabs"]').first()
  await card.getByRole('button', { name: 'Install', exact: true }).click({ timeout: 45000 })
  await click(mark('plugin-review-confirm'))
  await until(() => pluginPage(`Boolean(document.querySelector('#key').getClientRects().length &&
    !document.querySelector('#key').matches(':disabled'))`), 'the visible fictional key form is ready', 60000)
  await shot('plugin installed without an account')
}

async function configureSpeech() {
  assert(await pluginPage("(document.querySelector('#key').value = 'made-up-key', document.querySelector('#key-form').requestSubmit(), true)"),
    'the fixture submitted the fictional key')
  await until(async () => {
    const result = await pluginPage("document.querySelector('#key-result').textContent")
    if (result && result !== 'Works') throw new Error(result)
    return result === 'Works'
  }, 'the fictional voice account is ready')
  await click(mark('plugin-close'))
  await box()
}

const speechState = () => page.evaluate(() => window.api.speaking.read(true))
const elevenLabsReady = (state) => state.plugins?.some((plugin) => plugin.id === 'elevenlabs' && !plugin.unavailable)
async function speechReady(label) {
  let state
  try {
    return await until(async () => {
      state = await speechState()
      return elevenLabsReady(state) && state
    }, label, 45000)
  } finally {
    log('SPEECH STATUS', JSON.stringify({ label, sinceLaunchMs: Date.now() - appStartedAt, state }))
  }
}
const voiceRequests = () => {
  const path = join(shots, 'service.log')
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => / SPEECH \{/.test(line)) : []
}
const ownVoicePlaying = () => page.evaluate(() => speechSynthesis.speaking)
const heardOrMoved = () => page.locator(`${popup} ${mark('assistant-heard')}, ${popup} ${mark('assistant-doing')}`)
  .filter({ visible: true }).count()

const nativeSample = 'There is a place on the six o’clock ferry. Bring the harbour map and wait beside the small blue door.'
const elevenLabsSample = 'The afternoon ferry has a place beside the window.'
const assignedProfile = 'harbour-reader'
const unassignedProfile = 'harbour-plain'

async function expectNativeReading(label, press) {
  const previous = playerTrace().length
  const routed = voiceTrace('routing').length
  const requests = voiceRequests().length
  await press()
  await until(() => playerTrace().slice(previous).some(({ kind, event }) => kind === 'native' && event === 'starting'),
    `${label}: the plugin starts the computer’s voice`, 20000)
  await until(async () => await readButton().innerText() === 'Stop', `${label}: the reading button shows Stop`, 3000)
  const visibleReason = await page.locator(`${mark('read-aloud-why')}:visible, [role='alert']:visible`).allInnerTexts()
  log('NATIVE READING SCREEN', JSON.stringify({ label, reasonBesideReading: visibleReason }))
  await shot(`${label} computer voice while reading`)
  const ended = await until(() => playerTrace().slice(previous).find(({ kind, event }) =>
    kind === 'native' && event !== 'starting'), `${label}: the computer voice ended`, 35000)
  assert(ended.event === 'finished', `${label}: the computer voice completed playback`, ended)
  assert(voiceRequests().length === requests && playerTrace().slice(previous).every(({ kind }) => kind === 'native'),
    `${label}: no answer text was sent for ElevenLabs synthesis`)
  assert(voiceTrace('routing').slice(routed).some(({ action, slug }) => action === 'read' && slug === unassignedProfile),
    `${label}: the reader received the unassigned answer author’s profile`)
  await shot(`${label} computer voice finished`)
}

async function firstVoiceSelection(assignment) {
  const before = await speechReady('ElevenLabs is ready to read')
  assert(before.decided === false && before.chosen === null, 'no shared voice has been chosen', before)
  const start = Date.now()
  const requestCount = voiceRequests().length
  const assistantTurns = (await events(assistant)).filter((event) => event.type === 'user_turn').length
  await closeAssistant()
  await click(button)
  await visible(input).waitFor({ timeout: 10000 })
  await wait(850)
  assert(await visible(button).getAttribute('data-look') === 'rest' &&
    await heardOrMoved() === 0, 'a short blue-button press only opens the assistant')
  assert((await events(assistant)).filter((event) => event.type === 'user_turn').length === assistantTurns &&
    !playing() && !await ownVoicePlaying() && voiceRequests().length === requestCount,
    'the short press sent no message and started no reading')
  await shot('short press opens the assistant silently')
  await closeAssistant()

  await readButton().click()
  await visible(mark('speaking-menu')).waitFor({ timeout: 12000 })
  const choice = visible(mark('speaking-choose-elevenlabs'))
  await choice.waitFor({ timeout: 12000 })
  await wait(850)
  assert(voiceRequests().length === requestCount && !await ownVoicePlaying() &&
    playersSeen().filter(({ at }) => at >= start).every(({ players }) => players === 0),
    'one press opens the picker without starting either voice')
  await shot('first read opens the picker silently')
  await expectAssignedReading('first picker choice', () => choice.click(), assignment)
}

async function assignElevenLabsVoice() {
  const at = lines().length
  const routed = voiceTrace('routing').length
  const tool = 'mcp__plugin-elevenlabs__choose_voice'
  await api('send', { sessionId: target, text: `PLUGIN plugin-elevenlabs choose_voice {"voice_id":"v1"}\nSAY ${elevenLabsSample}` })
  const receipt = await until(async () => {
    if (await allow()) return false
    return lines().slice(at).find((line) => line.includes(` of ${tool}:`) || line.endsWith(`NOT OFFERED ${tool}`))
  }, 'the plugin answered the voice assignment call', 65000)
  assert(receipt.includes(` of ${tool}:`) && /Birch|v1/.test(receipt),
    'the answer author chose the fictional voice', receipt)
  log('VOICE ASSIGNMENT', receipt.slice(25, 650))
  await answerWith(elevenLabsSample)
  await box()
  return until(() => voiceTrace('routing').slice(routed).find(({ action, slug, voiceId }) =>
    action === 'assigned' && slug === assignedProfile && voiceId === 'v1'),
    'the plugin saved Birch against the exact answer author’s folded identity')
}

async function expectAssignedReading(label, press, assignment) {
  const requests = voiceRequests().length
  const routing = voiceTrace('routing').length
  await press()
  await until(() => voiceRequests().slice(requests).some((line) =>
    line.includes(elevenLabsSample) && line.endsWith('VOICE v1')), `${label}: Birch plays the original answer`, 20000)
  await until(playing, 'the ElevenLabs player starts')
  assert(!await visible(mark('speaking-menu')).isVisible() &&
    voiceRequests().slice(requests).filter((line) => line.includes(elevenLabsSample)).length === 1,
    `${label}: the assigned voice reads once and closes the picker`)
  const read = voiceTrace('routing').slice(routing).find(({ action, slug }) => action === 'read' && slug === assignedProfile)
  assert(read && (!assignment || read.pid === assignment.pid),
    `${label}: the reader used the assigned author in the expected plugin instance`)
  await shot(`${label} reads the assigned agent via ElevenLabs`)
  await readButton().click()
  await until(() => !playing(), 'the later reading stopped')
}

async function pressWhileWindowsPluginStarts() {
  const state = await speechState()
  log('SPEECH BEFORE FIRST PRESS', JSON.stringify({ sinceLaunchMs: Date.now() - appStartedAt, state }))
  const requests = voiceRequests().length
  await readButton().click()

  const banner = page.locator(`${mark('read-aloud-why')}:visible`).filter({ hasText: /ElevenLabs isn.t running/i }).first()
  const first = await until(async () => {
    if (await banner.isVisible()) return 'warning'
    if (voiceRequests().length > requests) return 'playback'
    return false
  }, 'the first Windows press starts the assigned voice or shows its startup warning', 10000)
  if (first === 'playback') return { warning: 'none before playback' }

  const warningAtMs = Date.now() - appStartedAt
  log('SPEECH STARTUP WARNING APPEARED', JSON.stringify({ warningAtMs }))
  await shot('Windows voice unavailable just after launch')
  await speechReady('the selected ElevenLabs plugin becomes ready after Quit')
  const readyAtMs = Date.now() - appStartedAt
  const clearsAtMs = await until(async () =>
    !await banner.isVisible() && Date.now() - appStartedAt, 'the Windows startup warning clears on its own', 5000).catch(() => null)
  const observed = { warningAtMs, readyAtMs, clearsAtMs }
  log('SPEECH STARTUP WARNING', JSON.stringify(observed))
  await shot(clearsAtMs === null ? 'Windows voice ready but warning remains' : 'Windows voice startup warning cleared')
  if (voiceRequests().length === requests) await readButton().click()
  return observed
}

async function hearing(connectionId) {
  const another = (await api('createSession', { provider: 'claude', connectionId, model: 'haiku',
    approvalMode: 'auto', cwd: root })).sessionId
  await api('send', { sessionId: another, text: 'SAY The second boat leaves at seven.' })
  await answerWith('The second boat leaves at seven.', another)
  await box()
  const start = Date.now()
  const previous = playerTrace().length
  await readButton().click()
  await until(playing, 'the button starts a player', 20000)
  const read = await reading('read-aloud')
  assert(/is being read|next in line/.test(read), 'the assistant describes the same already active reader', read)
  assert(await readButton().innerText() === 'Stop', 'the transcript shows Stop while reading')
  await shot('button and assistant share one reader')
  const next = await reading('read-aloud', another)
  assert(/being read aloud now|next in line/.test(next), 'the assistant can ask for a different answer while the button reads', next)
  const stop = await reading('stop-reading')
  assert(/reading has stopped/.test(stop), 'the assistant confirms stopping', stop)
  await until(() => !playing(), 'the player ended', 12000)
  await closeAssistant()

  const answer = await reading('read-aloud', target, { expectPopup: false })
  assert(/being read aloud now/.test(answer), 'the assistant starts Read aloud', answer)
  await until(playing, 'the assistant starts a player', 20000)
  await closeAssistant()
  assert(await readButton().innerText() === 'Stop', 'the button can stop the assistant’s reading')
  await readButton().click()
  await until(() => !playing(), 'pressing Stop ends the player', 12000)
  const seen = playersSeen().filter(({ at }) => at >= start)
  assert(seen.some(({ players }) => players === 1) && seen.every(({ players }) => players <= 1),
    'the hosted system never had two active sound players', seen)
  let active = 0
  for (const { event } of playerTrace().slice(previous)) {
    active += event === 'starting' ? 1 : -1
    assert(active >= 0 && active <= 1, 'the player trace shows no overlapping voices', { event, active })
  }
  assert(active === 0, 'the player trace confirms every started player stopped')
  await shot('the reading ends from the transcript')
}

async function windowsStopFromAnswer() {
  assert(windows && speech, 'the Stop check needs the hosted Windows voice fixture')
  await launch()
  const connection = (await api('addProviderConnection', {
    provider: 'claude', kindId: 'claude-api-key', name: 'Harbour stand-in',
    fields: { key: 'sk-ant-fictional-harbour-walk-not-a-real-key' },
  })).connection.id
  await openPlugin()
  await configureSpeech()
  await api('createAgent', { slug: assignedProfile, provider: 'claude', connectionId: connection, model: 'haiku' })
  target = (await api('createSession', {
    provider: 'claude', connectionId: connection, model: 'haiku',
    profileId: assignedProfile, approvalMode: 'auto', cwd: root,
  })).sessionId
  const assignment = await assignElevenLabsVoice()
  await typeAssistant('Set up this fictional walk.\nSAY The harbour assistant is ready.')
  await settled()
  assistant = (await api('assistant')).conversation
  await firstVoiceSelection(assignment)
  await until(() => playerTrace().at(-1)?.event === 'stopped', 'the voice-choice preview has stopped')

  await box()
  const transcript = visible(mark('transcript'))
  await transcript.getByText(elevenLabsSample, { exact: true }).waitFor({ timeout: 15000 })
  const before = playerTrace().length
  const requests = voiceRequests().length
  const said = await reading('read-aloud', target, { expectPopup: false })
  assert(/being read aloud now|next in line/.test(said), 'the assistant accepted the reading request', said)
  await until(() => voiceRequests().slice(requests).some((line) =>
    line.includes(elevenLabsSample) && line.endsWith('VOICE v1')),
    'the assistant requested the exact answer in the selected voice', 20000)
  await until(() => playerTrace().slice(before).some(({ kind, event }) =>
    kind === 'elevenlabs' && event === 'starting') && playing(),
    'the assistant started the hosted Windows player', 20000)
  await closeAssistant()
  const stop = transcript.locator(mark('read-aloud')).filter({ visible: true }).last()
  await until(async () => await stop.innerText({ timeout: 1000 }) === 'Stop',
    'the button at the answer shows Stop during assistant playback', 6000)
  await shot('the answer offers Stop during assistant playback')
  assert(playing() && playerTrace().length === before + 1, 'the reading is still active before Stop')
  const pressedAt = Date.now()
  await stop.click({ timeout: 5000 })
  const ended = await until(() => playerTrace().slice(before)
    .find(({ event }) => event !== 'starting'), 'the player recorded its ending', 10000)
  await until(() => !playing(), 'the Windows player stopped', 12000)
  await until(async () => (await stop.innerText({ timeout: 1000 })).trim() === 'Read aloud',
    'the answer offers Read aloud again', 6000)
  await shot('the answer after stopping the assistant')
  const trace = playerTrace().slice(before)
  writeFileSync(join(shots, 'stop-from-answer.json'), JSON.stringify({
    product: process.env.PRODUCT, spoken: elevenLabsSample, pressedAt, trace,
    requests: voiceRequests().length - requests,
  }, null, 2) + '\n')
  assert(ended.event === 'stopped' && ended.at >= pressedAt && trace.length === 2,
    'the answer’s Stop button ended the one reading before it finished', trace)
}

async function fullDay() {
  await until(() => lines().some((line) => line.endsWith(' ready')), 'loopback model ready')
  const baseline = baselineExecutable
  const version107 = process.env.BASE
  const original = 'Harbour log from the previous version.'
  const originalDraft = 'This note is still in the previous version’s message box.'
  const waiting = 'Keep the tide-table request waiting until the person resumes.\nSAY The saved tide-table request has answered.'
  const waitingLead = waiting.split('\n')[0]
  let savedDraft
  let key

  async function signedOut(label) {
    await closeAssistant()
    await click(mark('rail-settings'))
    await click(mark('settings-tab-providers'))
    await click(mark('provider-tile-claude'))
    // A never-configured subscription is intentionally omitted from the connection list.
    // Ask the application's sign-in check for that exact connection, not the working API-key row.
    const checked = await api('checkProviderAuth', { provider: 'claude', connectionId: 'claude:sign-in' })
    assert(checked.state === 'absent', `${label}: the app reports the fictional Claude subscription as signed out`, checked)
    const rows = await page.locator(mark('connection-row')).allInnerTexts()
    log('CONNECTIONS', JSON.stringify({ label, rows, subscription: checked }))
    assert(rows.some((row) => row.includes('Harbour stand-in')),
      `${label}: the separate fictional API-key connection is still listed`, rows)
    await shot(`${label} signed out`)
    await box()
  }

  async function waitingHere(label, id) {
    await visible(mark('paused-strip')).waitFor({ timeout: 15000 })
    await page.locator(mark('queued-message')).filter({ hasText: waitingLead }).waitFor({ timeout: 20000 })
    assert(await wordsIn(id, waitingLead) === 0, `${label}: the waiting message has not been sent`)
    await shot(`${label} paused with a waiting message`)
  }
  if (baseline) {
    await launch(baseline, version107)
    const added = await api('addProviderConnection', { provider: 'claude', kindId: 'claude-api-key',
      name: 'Harbour stand-in', fields: { key: 'sk-ant-fictional-harbour-walk-not-a-real-key' } })
    key = added.connection.id
    target = (await api('createSession', { provider: 'claude', connectionId: key, model: 'haiku', approvalMode: 'auto', cwd: root })).sessionId
    await api('send', { sessionId: target, text: `${original}\nSAY The first ferry is ready.` })
    await answerWith('The first ferry is ready.')
    await box()
    await shot('the previous app with its original conversation')
    savedDraft = (await api('createSession', { provider: 'claude', connectionId: key, model: 'haiku',
      approvalMode: 'auto', cwd: root })).sessionId
    await api('send', { sessionId: savedDraft, text: 'SAY This conversation has a separate draft.' })
    await answerWith('This conversation has a separate draft.', savedDraft)
    const first = target
    target = savedDraft
    await writeByPerson(originalDraft)
    await expectBox(originalDraft, 'the earlier app has a separate unsent draft')
    target = first
    await typeAssistant('Open the same assistant in the earlier version.\nSAY The harbour assistant is ready.')
    await settled()
    assistant = await until(async () => (await api('assistant')).conversation, 'the earlier assistant exists')
    await signedOut('0.2.107 before the update')
    await quit()
  }

  await launch()
  if (!target) {
    const added = await api('addProviderConnection', { provider: 'claude', kindId: 'claude-api-key',
      name: 'Harbour stand-in', fields: { key: 'sk-ant-fictional-harbour-walk-not-a-real-key' } })
    key = added.connection.id
    target = (await api('createSession', { provider: 'claude', connectionId: key, model: 'haiku',
      approvalMode: 'auto', cwd: root })).sessionId
    await api('send', { sessionId: target, text: 'SAY The first ferry is ready.' })
    await answerWith('The first ferry is ready.')
  }
  await page.reload()
  const restoredAssistant = await until(async () => (await api('assistant')).conversation, 'the restored assistant is ready')
  assert(assistant && restoredAssistant === assistant, 'both builds use the assistant created in 0.2.107')

  await step('assistant draft survives Quit beside the person’s words', async () => {
    await closeAssistant()
    await writeByPerson(person)
    assert(/Not sent yet/.test(await draft(itsWords)), 'the assistant reports an unsent draft')
    await closeAssistant()
    await expectBox(mixed, 'both drafts before Quit')
    await reopen()
    await expectBox(mixed, 'both drafts after Quit')
    await unsent(itsWords)
    await action('Take out the assistant draft', 'take-out-draft')
    await closeAssistant()
    await expectBox(person, 'taking it out preserves the person’s words')
    await action('Bring back the assistant draft', 'bring-back-draft')
    await closeAssistant()
    await expectBox(mixed, 'bringing it back preserves both sets of words')
    await action('Send once on request', 'send-draft')
    await closeAssistant()
    await expectBox('', 'the accepted message clears its draft')
    const sent = (await events(target)).filter((event) => event.type === 'user_turn' && event.text.startsWith(mixed))
    assert(sent.length === 1 && sent[0].text === `${mixed}\n\nvia assistant`, 'the two parts have one delivery', sent.map(({ text }) => text))
  })

  if (baseline) {
    await step('same fixture from 0.2.107 and back with a draft, Pause and a signed-out account', async () => {
      const originalId = target
      assert(await wordsIn(originalId, original) === 1, 'the joined build read the original message once')
      target = savedDraft
      await expectBox(originalDraft, 'the joined app retains the earlier unsent draft')
      await signedOut('joined build before rollback')
      const pause = visible(mark('pause'))
      await pause.click()
      await pause.click()
      await visible(mark('paused-strip')).waitFor({ timeout: 15000 })
      await api('queueMessage', { sessionId: savedDraft, text: waiting })
      await waitingHere('joined build before rollback', savedDraft)

      await quit()
      await launch(baseline, version107)
      await box()
      await expectBox(originalDraft, '0.2.107 retains the unsent draft')
      await waitingHere('0.2.107 after rollback', savedDraft)
      await signedOut('0.2.107 after rollback')
      assert(await wordsIn(originalId, original) === 1, '0.2.107 still reads the original message')
      assert(await wordsIn(originalId, itsWords) === 1, '0.2.107 reads the assistant-attributed message once')
      await answerWith('The first ferry is ready.', originalId)
      assert((await api('assistant')).conversation === assistant, '0.2.107 opens the same assistant')

      await quit()
      await launch()
      await box()
      await expectBox(originalDraft, 'the forward pass retains the unsent draft')
      await waitingHere('joined build after returning', savedDraft)
      await signedOut('joined build after returning')
      assert(await wordsIn(originalId, original) === 1 && await wordsIn(originalId, itsWords) === 1,
        'the forward pass reads both earlier messages once')
      assert((await api('assistant')).conversation === assistant, 'the same assistant survived both switches')
      await click(mark('resume'))
      await answerWith('The saved tide-table request has answered.', savedDraft)
      await pauseSettles(savedDraft, waitingLead)
      await expectBox(originalDraft, 'Resume preserved the separate unsent text')
      await shot('the saved request answered once after Resume')
      target = originalId
    })
  } else results.push({ name: '0.2.107 data, rollback and forward', outcome: 'not tried', detail: 'No verified unsigned comparison app.' })

  if (speech) {
    const ready = await step('the fictional speech account is ready', async () => {
      await openPlugin()
      await configureSpeech()
    })
    let assignedSession, unassignedSession
    const assignedFirst = ready && await step('first Read aloud starts the exact assigned answer', async () => {
      const setupReader = async (profileId) => {
        await api('createAgent', { slug: profileId, provider: 'claude', connectionId: key, model: 'haiku' })
        return (await api('createSession', { provider: 'claude', connectionId: key, model: 'haiku',
          profileId, approvalMode: 'auto', cwd: root })).sessionId
      }
      assignedSession = await setupReader(assignedProfile)
      unassignedSession = await setupReader(unassignedProfile)
      target = assignedSession
      const assignment = await assignElevenLabsVoice()
      await firstVoiceSelection(assignment)
    })
    const selected = ready && (await speechState()).chosen?.id === 'elevenlabs'
    if (selected && unassignedSession) {
      await step('the preview reads an unassigned agent in the computer’s voice', async () => {
        target = unassignedSession
        await api('send', { sessionId: target, text: `SAY ${nativeSample}` })
        await answerWith(nativeSample)
        await box()
        await expectNativeReading('preview with an unassigned agent', () => readButton().click())
        assert((await speechState()).chosen?.id === 'elevenlabs', 'ElevenLabs remains the shared reader after fallback')
      })
    }
    if (selected && baseline) {
      await step('0.2.107 with ElevenLabs chosen and an unassigned agent', async () => {
        await quit()
        try {
          await launch(baseline, version107)
          await box()
          assert((await speechState()).chosen?.id === 'elevenlabs', '0.2.107 sees the reader selected in the preview')
          await speechReady('the selected ElevenLabs plugin becomes ready in 0.2.107')
          await expectNativeReading('0.2.107 with an unassigned agent', () => readButton().click())
        } finally {
          if (child?.exitCode === null && child?.signalCode === null) await quit()
          await launch()
          await box()
          assert((await speechState()).chosen?.id === 'elevenlabs', 'the shared reader survived the version switches')
        }
      })
    } else {
      results.push({ name: '0.2.107 with an unassigned agent', outcome: 'not tried',
        detail: selected ? 'No baseline was supplied.' : 'The fixture did not confirm use of ElevenLabs as the shared reader.' })
    }
    let startupWarning
    const assigned = assignedFirst && await step('the saved choice reads the assigned ElevenLabs voice after Quit', async () => {
      target = assignedSession
      await box()
      await expectAssignedReading('saved choice after Quit', async () => {
        if (windows) startupWarning = await pressWhileWindowsPluginStarts()
        else {
          await speechReady('the selected ElevenLabs plugin becomes ready after Quit')
          await readButton().click()
        }
      })
    })
    if (startupWarning && 'clearsAtMs' in startupWarning)
      await step('a Windows startup warning clears when the plugin becomes available', async () => {
        assert(startupWarning.clearsAtMs !== null, 'the warning stays after ElevenLabs reports ready', startupWarning)
      })
    if (!assigned) {
      const names = ['Read aloud from button and assistant, stop from either', 'the chosen voice plugin explains a refusal']
      for (const name of names) results.push({ name, outcome: 'not tried', detail: 'The fixture did not confirm a working selected voice.' })
    } else {
      await step('Read aloud from button and assistant, stop from either', async () => {
        await hearing(key)
      })
      await step('the chosen voice plugin explains a refusal', async () => {
        await closeAssistant()
        if (await readButton().innerText() === 'Stop') await readButton().click()
        await until(() => !playing(), 'no earlier reading is active before the refusal case')
        const path = join(shots, 'fail-speech')
        writeFileSync(path, 'refuse the fictional voice service')
        try {
          const start = Date.now()
          const assistantSays = await reading('read-aloud')
          assert(/credits are used up|quota.exceeded/i.test(assistantSays),
            'the assistant gives the voice service’s reason', assistantSays)
          await closeAssistant()
          await readButton().click()
          const why = visible(mark('read-aloud-why'))
          await why.waitFor({ timeout: 15000 })
          const buttonSays = await why.innerText()
          assert(/credits are used up|quota.exceeded/i.test(buttonSays), 'the transcript gives the same reason', buttonSays)
          assert(playersSeen().filter(({ at }) => at >= start).every(({ players }) => players === 0),
            'the refused synthesis started no player')
          await shot('the voice refusal in the transcript')
        } finally {
          rmSync(path, { force: true })
        }
      })
    }
  }
}

try {
  if (stopOnly) {
    await until(() => lines().some((line) => line.endsWith(' ready')), 'loopback model ready')
    await step('the Windows answer stops reading started by the assistant', windowsStopFromAnswer)
  } else await fullDay()
  if (child && child.exitCode === null && child.signalCode === null) await quit()
} catch (error) {
  log('HARNESS', error.stack ?? error.message)
  results.push({ name: 'run or initial setup', outcome: 'inconclusive', detail: error.message })
  if (page && !page.isClosed()) await shot('setup or final quit failure').catch(() => {})
} finally {
  if (child?.exitCode === null && child?.signalCode === null) await quit().catch(() => {})
  writeFileSync(join(shots, 'results.json'), JSON.stringify(results, null, 2) + '\n')
}
process.exit(results.some(({ outcome }) => ['fail', 'inconclusive'].includes(outcome)) ? 1 : 0)
