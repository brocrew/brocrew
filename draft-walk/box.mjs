// Cross-platform built-app walk, based on the Linux draft-box walk.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { askTheAppToClose } from '../scripts/lib/windows-close.mjs'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') process.exit(9)
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
if (!mac && !windows) throw new Error('This walk uses a hosted Mac or Windows runner.')
const shots = resolve(process.argv[2])
const root = realpathSync(mkdtempSync(join(tmpdir(), 'brocrew-draft-')))
const data = join(root, 'data')
const home = join(root, 'home')
const modelLog = join(shots, 'model.log')
const here = dirname(fileURLToPath(import.meta.url))
for (const dir of [shots, home]) mkdirSync(dir, { recursive: true })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...what) => console.log(new Date().toISOString(), ...what)
const lines = () => existsSync(modelLog) ? readFileSync(modelLog, 'utf8').trimEnd().split('\n') : []
const model = spawn(process.execPath, [join(here, 'stand-in.mjs'), '8765', shots], { stdio: 'ignore', windowsHide: true })
const children = new Set()
process.on('exit', () => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  model.kill()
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

let browser, page, child, nextPort = 9333, picture = 0, target, assistant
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

async function launch() {
  const port = ++nextPort
  const sanitized = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/token|secret|api.?key|password|anthropic|^OPENAI_|^CLAUDE_|^CODEX_|^INPUT_|^(?:HTTPS?|ALL)_PROXY$/i.test(name)))
  const env = {
    ...sanitized,
    ...(mac ? { HOME: home, CFFIXED_USER_HOME: home, XDG_CONFIG_HOME: join(home, '.config') } : {}),
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:8765',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    BROCREW_SKIP_UPDATE_CHECK: '1',
  }
  const output = createWriteStream(join(shots, `app-${port}.log`))
  child = spawn(process.env.APP_EXE, [
    ...(mac ? ['--use-mock-keychain'] : []),
    `--brobot-claude-code=${process.env.CLAUDE_EXE}`,
    `--user-data-dir=${data}`,
    `--remote-debugging-port=${port}`,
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

try {
  await until(() => lines().some((line) => line.endsWith(' ready')), 'loopback model ready')
  await launch()
  const info = await page.evaluate(() => window.api.getAppInfo())
  log('BUILD', JSON.stringify({ version: info.version, commit: info.build?.commit, platform: process.platform }))
  assert(info.build?.commit === process.env.PRODUCT, 'the packaged app reports the pinned commit', info.build?.commit)
  const added = await api('addProviderConnection', { provider: 'claude', kindId: 'claude-api-key', name: 'Walk key', fields: { key: 'sk-ant-fictional-walk-not-a-real-key-one' } })
  const connectionId = added.connection.id
  target = (await api('createSession', { provider: 'claude', connectionId, model: 'haiku', approvalMode: 'auto', cwd: root })).sessionId
  await api('send', { sessionId: target, text: 'Fictional harbour conversation.\nSAY Hello.' })
  await until(async () => (await events(target)).some((event) => event.type === 'assistant_message'), 'the target answered the stand-in', 70000)
  await page.reload()
  await typeAssistant('I am trying the message box.\nSAY Hello.')
  await settled()
  assistant = await until(async () => (await api('assistant')).conversation, 'the app created its assistant')

  await step('01 assistant-only draft', async () => {
    await expectBox('', 'The conversation starts with an empty box', false)
    assert(/Not sent yet/.test(await draft(itsWords)), 'the assistant is told its words are unsent')
    await expectBox(itsWords, 'Only the assistant’s words before Quit', false)
    await reopen()
    await expectBox(itsWords, 'Only the assistant’s words after Quit')
    await unsent(itsWords)
    assert(/Taken out.*not sent/i.test(await action('Forget its own words', 'take-out-draft')), 'forget reports the unsent words it removed')
    await expectBox('', 'The assistant-only box is empty after Forget')
    await unsent(itsWords)
  })
  await step('02 draft beside the person’s words', async () => {
    await writeByPerson(person)
    assert(/Not sent yet/.test(await draft(itsWords)), 'the mixed draft is reported unsent')
    await expectBox(mixed, 'Both drafts before Quit', false)
    await reopen()
    await expectBox(mixed, 'Both drafts after Quit')
    await unsent(person)
    await unsent(itsWords)
    assert(/Taken out.*not sent/i.test(await action('Forget when both had written', 'take-out-draft')), 'forget says that it removed the assistant’s words')
    await expectBox(person, 'Forget leaves the person’s words intact')
  })
  await step('03 bring back after another Quit', async () => {
    await reopen()
    await expectBox(person, 'The person’s words before Bring it back')
    const said = await action('Bring back the assistant’s words', 'bring-back-draft')
    assert(/Not sent yet.*person had written there stands above it/i.test(said), 'bring it back describes both parts and says nothing went')
    await expectBox(mixed, 'Bring it back restores the two unsent parts')
    await unsent(itsWords)
  })
  await step('04 the person edited the draft', async () => {
    const revised = `${person}\n\nPlease read the fictional harbour menu twice.`
    await writeByPerson(revised)
    await reopen()
    assert(/person changed it/.test(await action('Forget after the person edited it', 'take-out-draft')), 'forget reports that the person changed it')
    await expectBox(revised, 'Forget preserves the edited words')
    await unsent('fictional harbour menu twice')
  })
  await step('05 the person cleared the box and later typed the same words', async () => {
    await writeByPerson('')
    await reopen()
    await expectBox('', 'Clearing the box persists across Quit', false)
    await writeByPerson(itsWords)
    assert(/Nothing you wrote/.test(await action('Forget the person’s own new words', 'take-out-draft')), 'forget does not claim matching text the person typed')
    await expectBox(itsWords, 'Matching text typed by the person remains')
    await unsent(itsWords)
  })
  await step('06 send after Quit beside the person’s words', async () => {
    await writeByPerson(person)
    await draft(itsWords)
    await reopen()
    await expectBox(mixed, 'Both parts before explicit Send', false)
    await unsent(person)
    const start = lines().length
    const said = await action('Send both parts on request', 'send-draft')
    assert(/Sent to/.test(said) && said.includes('own words go with it') && said.includes(person), 'the assistant is told which of the person’s words went', said.slice(25, 340))
    await expectBox('', 'The box clears after the explicit Send')
    await until(() => lines().slice(start).some((line) => / TURN /.test(line) && line.includes(person) && line.includes(itsWords)), 'the target model receives both parts', 50000)
    const sent = (await events(target)).filter((event) => event.type === 'user_turn' && event.text.startsWith(mixed))
    assert(sent.length === 1 && sent[0].text === `${mixed}\n\nvia assistant`, 'one target turn contains the two complete parts and the assistant mark', sent.map((event) => event.text))
  })
  await quit()
} catch (error) {
  log('HARNESS', error.stack ?? error.message)
  results.push({ name: 'run or initial setup', outcome: 'inconclusive', detail: error.message })
  if (page && !page.isClosed()) await shot('setup or final quit failure').catch(() => {})
}
writeFileSync(join(shots, 'results.json'), JSON.stringify(results, null, 2) + '\n')
const passed = results.filter(({ outcome }) => outcome === 'pass').length
log('RESULT', `${passed} of 6 cases passed`)
process.exit(passed === 6 && results.length === 6 ? 0 : 1)
