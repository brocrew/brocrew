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
const speech = process.env.PLUGIN_FOLDER && spawn(process.execPath, [join(here, 'service.mjs'), shots, '8777'], { stdio: 'ignore', windowsHide: true })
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
  if (!await visible(popup).isVisible()) await click(button)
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

async function ask(label, tool, args) {
  const start = lines().length
  await typeAssistant(`CALL ${tool} ${JSON.stringify(args)}`)
  const answer = await until(async () => {
    if (await allow()) return false
    return lines().slice(start).find((line) => line.includes(` of mcp__brobot__${tool}:`))
  }, `the assistant received the answer to ${label}`, 70000)
  await settled()
  const reported = JSON.parse(answer.slice(answer.indexOf(': ', 26) + 2)).slice(0, 100)
  await until(async () => (await visible(`${popup} [data-cy=assistant-answer]`).innerText({ timeout: 1000 })).includes(reported), 'the answer in the popup contains the tool’s result', 8000)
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
  } catch (error) {
    log('FAILED', name, error.message)
    results.push({ name, outcome: 'fail', detail: error.message })
    if (page && !page.isClosed()) await shot(`failed ${name}`).catch(() => {})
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
  if (await visible(popup).isVisible()) await click(mark('assistant-close'))
}
const reading = (operation, id = target) => ask(`Assistant ${operation}`, 'control_for_person',
  operation === 'read-aloud' ? { do: operation, conversation: id } : { do: operation })
const readButton = () => page.locator(mark('read-aloud')).filter({ visible: true }).last()
const playersSeen = () => {
  const path = join(shots, 'player.log')
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []
}
const playing = () => (playersSeen().at(-1)?.players ?? 0) > 0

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
  await until(() => pluginPage('true'), 'speech plugin settings opened', 60000)
  await shot('plugin installed without an account')
}

async function configureSpeech() {
  await closeAssistant()
  await click(mark('rail-settings'))
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click({ timeout: 15000 })
  const card = page.locator('[data-plugin="elevenlabs"]').first()
  await card.locator(mark('plugin-configure')).click({ timeout: 15000 })
  await until(() => pluginPage('true'), 'speech settings are visible')
  await pluginPage("(document.querySelector('#key').value = 'made-up-key', document.querySelector('#key-form').requestSubmit(), true)")
  await until(async () => /Works/.test(await pluginPage('document.body.innerText')), 'the fictional voice account is ready')
  await click(mark('plugin-close'))
  await box()
}

const speechState = () => page.evaluate(() => window.api.speaking.read(true))
const voiceRequests = () => {
  const path = join(shots, 'service.log')
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => / SPEECH \{/.test(line)) : []
}
const ownVoicePlaying = () => page.evaluate(() => speechSynthesis.speaking)
const heardOrMoved = () => page.locator(`${popup} ${mark('assistant-heard')}, ${popup} ${mark('assistant-doing')}`)
  .filter({ visible: true }).count()

async function firstVoiceSelection() {
  const spoken = 'There is a place on the six o’clock ferry.'
  await api('send', { sessionId: target, text: `SAY ${spoken}` })
  await answerWith(spoken)
  await box()
  const before = await until(async () => {
    const state = await speechState()
    return state.plugins?.some((plugin) => plugin.id === 'elevenlabs' && !plugin.unavailable) && state
  }, 'ElevenLabs is ready to read')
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

  await choice.click()
  await until(() => voiceRequests().slice(requestCount).some((line) => line.includes(spoken)),
    'choosing the plugin starts the same answer', 20000)
  await until(playing, 'choosing starts the sound player')
  assert(voiceRequests().slice(requestCount).filter((line) => line.includes(spoken)).length === 1 &&
    await readButton().innerText() === 'Stop', 'the answer starts exactly once on the choice')
  await shot('choice starts the same answer')
  await readButton().click()
  await until(() => !playing(), 'the computer stopped reading')

  await quit()
  await launch()
  await box()
  await until(async () => (await speechState()).chosen?.id === 'elevenlabs',
    'the reader choice survives Quit')
  const reopened = voiceRequests().length
  await readButton().click()
  await until(() => voiceRequests().slice(reopened).some((line) => line.includes(spoken)),
    'one press after reopen starts the same answer', 20000)
  await until(playing, 'the player starts after reopen')
  assert(!await visible(mark('speaking-menu')).isVisible() &&
    voiceRequests().slice(reopened).filter((line) => line.includes(spoken)).length === 1,
    'the saved choice reads once without showing the picker')
  await shot('one press reads after reopen')
  await readButton().click()
  await until(() => !playing(), 'the later reading stopped')
}

async function hearing(connectionId) {
  const another = (await api('createSession', { provider: 'claude', connectionId, model: 'haiku',
    approvalMode: 'auto', cwd: root })).sessionId
  await api('send', { sessionId: another, text: 'SAY The second boat leaves at seven.' })
  await answerWith('The second boat leaves at seven.', another)
  await box()
  const start = Date.now()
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

  const answer = await reading('read-aloud')
  assert(/being read aloud now/.test(answer), 'the assistant starts Read aloud', answer)
  await until(playing, 'the assistant starts a player', 20000)
  await closeAssistant()
  assert(await readButton().innerText() === 'Stop', 'the button can stop the assistant’s reading')
  await readButton().click()
  await until(() => !playing(), 'pressing Stop ends the player', 12000)
  const seen = playersSeen().filter(({ at }) => at >= start)
  assert(seen.some(({ players }) => players === 1) && seen.every(({ players }) => players <= 1),
    'the hosted system never had two active sound players', seen)
  await shot('the reading ends from the transcript')
}

try {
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
  const arabic = 'المرسى واجد، والقارب هنا.'
  const french = 'Le prochain départ est à six heures.'
  await step('assistant mixed Arabic answer', async () => {
    await typeAssistant(`Give the harbour update.\nSAY ${arabic}\\n\\n${french}`)
    await settled()
    const after = await until(async () => (await api('assistant')).conversation, 'the assistant exists')
    if (assistant) assert(after === assistant, 'the joined build reused the assistant made by 0.2.107')
    assistant = after
    const panel = visible(`${popup} ${mark('assistant-answer')}`)
    await panel.getByText(french).waitFor({ timeout: 15000 })
    const paragraphs = await panel.locator('.md-chat > p').evaluateAll((rows) =>
      rows.map((row) => ({ words: row.textContent, dir: getComputedStyle(row).direction })))
    assert(paragraphs.some((row) => row.words === arabic && row.dir === 'rtl') &&
      paragraphs.some((row) => row.words === french && row.dir === 'ltr'), 'each paragraph follows its own words', paragraphs)
    await shot('assistant mixed Arabic and French')
  })
  assistant ||= (await api('assistant')).conversation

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
    await step('first Read aloud choice and a short blue-button press', async () => {
      await openPlugin()
      await click(mark('plugin-close'))
      await configureSpeech()
      await firstVoiceSelection()
    })
    await step('Read aloud from button and assistant, stop from either', async () => {
      await hearing(key)
    })
    await step('the chosen voice plugin explains a refusal', async () => {
      const path = join(shots, 'fail-speech')
      writeFileSync(path, 'refuse the fictional voice service')
      try {
        const start = Date.now()
        const assistantSays = await reading('read-aloud')
        assert(/elevenlabs.*(credit|quota)|credit.*elevenlabs/i.test(assistantSays),
          'the assistant gives the voice service’s reason', assistantSays)
        await closeAssistant()
        await readButton().click()
        const why = visible(mark('read-aloud-why'))
        await why.waitFor({ timeout: 15000 })
        const buttonSays = await why.innerText()
        assert(/credit|quota/i.test(buttonSays), 'the transcript gives the same reason', buttonSays)
        assert(playersSeen().filter(({ at }) => at >= start).every(({ players }) => players === 0),
          'the refused synthesis started no player')
        await shot('the voice refusal in the transcript')
      } finally {
        rmSync(path, { force: true })
      }
    })
  }
  await quit()
} catch (error) {
  log('HARNESS', error.stack ?? error.message)
  results.push({ name: 'run or initial setup', outcome: 'inconclusive', detail: error.message })
  if (page && !page.isClosed()) await shot('setup or final quit failure').catch(() => {})
} finally {
  if (child?.exitCode === null && child?.signalCode === null) await quit().catch(() => {})
  writeFileSync(join(shots, 'results.json'), JSON.stringify(results, null, 2) + '\n')
}
process.exit(results.some(({ outcome }) => ['fail', 'inconclusive'].includes(outcome)) ? 1 : 0)
