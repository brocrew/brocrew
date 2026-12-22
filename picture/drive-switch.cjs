/* eslint-disable */
// In the built app: switch models and send at once, stop-and-send, and a switch that never answers.
const { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { execSync } = require('node:child_process')
const { createServer } = require('node:http')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { createRequire } = require('node:module')

const app = join(process.cwd(), 'apps/desktop')
const need = createRequire(join(app, 'package.json'))
const { _electron } = need('playwright')
const out = process.env.PICTURE_OUT
const provider = process.env.PROVIDER
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const said = []
const note = (words) => {
  said.push(`${new Date().toISOString()} ${words}`)
  console.log(words)
}
let failed = 0
const check = (what, ok) => {
  if (!ok) failed += 1
  note(`${ok ? 'PASS' : 'FAIL'} ${what}`)
}

const heard = []
function openaiStandIn() {
  const models = ['working-model', 'other-model']
  return createServer((request, response) => {
    let raw = ''
    request.on('data', (chunk) => (raw += chunk))
    request.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      const json = (status, value) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (request.url === '/v1/models') return json(200, { data: models.map((id) => ({ id })) })
      if (request.url === '/api/show') return json(200, { capabilities: ['completion', 'tools'] })
      if (request.url !== '/v1/chat/completions') return json(404, {})
      const last = JSON.stringify(body.messages?.at(-1)?.content ?? '')
      heard.push({ model: body.model, last })
      const messages = (body.messages ?? []).filter((one) => one.role !== 'system')
      require('node:fs').appendFileSync(`${out}/requests.log`, `${JSON.stringify({ at: new Date().toISOString(), model: body.model, messages })}\n`)
      response.on('close', () => note(`the program closed a request for ${body.model}${response.writableFinished ? ' after its answer' : ' before any answer'}`))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta, finish) =>
        response.write(
          `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        )
      const answer = () => {
        chunk({ role: 'assistant', content: `Answered by ${body.model}.` }, null)
        chunk({}, 'stop')
        response.end('data: [DONE]\n\n')
      }
      if (/slow/i.test(last)) setTimeout(() => response.destroyed || answer(), 120_000)
      else answer()
    })
  })
}

/** The models each request carrying this message named, in order. */
function modelsFor(text) {
  if (provider === 'opencode')
    return heard.filter((one) => one.last.includes(text)).map((one) => one.model)
  if (!existsSync(`${out}/turns.log`)) return []
  return readFileSync(`${out}/turns.log`, 'utf8')
    .split('\n')
    .flatMap((line) => {
      const found = /claude turn \d+ \(([^,]+), \w+\): \d+ person messages: (.*)$/.exec(line)
      if (!found) return []
      const last = JSON.parse(found[2]).at(-1) ?? ''
      return String(last).includes(text) ? [found[1]] : []
    })
}

async function main() {
  mkdirSync(out, { recursive: true })
  let server, mock
  if (provider === 'opencode') {
    server = openaiStandIn()
    await new Promise((resolve) => server.listen(11434, '127.0.0.1', resolve))
  } else {
    mock = spawn('node', [join(process.cwd(), 'picture/mock.mjs'), '8765', `${out}/turns.log`])
    await pause(1500)
  }
  const running = await _electron.launch({
    executablePath: need('electron'),
    args: [app, `--user-data-dir=${out}/userdata`, '--use-mock-keychain'],
  })
  const log = []
  running.process().stdout.on('data', (chunk) => log.push(String(chunk)))
  running.process().stderr.on('data', (chunk) => log.push(String(chunk)))
  const page = await running.firstWindow()
  let step = 0
  const shot = async (name, wait = 1500) => {
    await pause(wait)
    await page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` })
  }
  const seen = (mark) => page.locator(`[data-cy="${mark}"]:visible`).first()
  const press = (mark) => seen(mark).click({ timeout: 30000 })
  const choose = (model) =>
    page.locator(`[data-cy="model-picker-row"][data-model="${model}"]:visible input`).check()
  const box = () => seen('prompt-input')
  const chord = () => box().press('Meta+Enter')
  const switchTo = async (model) => {
    await press('card-run-model')
    await choose(model)
    note(`press Switch to ${model}`)
    await press('model-picker-take')
  }
  /** Send as fast as the window lets a person: the keys at once, then the button when it opens. */
  const sendAtOnce = async (text) => {
    await box().fill(text)
    const off = await seen('send-prompt').isDisabled()
    await chord()
    // A send that was taken empties the box a moment later, so it is read after that moment.
    await pause(700)
    const kept = (await box().inputValue()) === text
    note(`"${text}": Send ${off ? 'was off' : 'was on'} at the keys, words ${kept ? 'kept' : 'sent'}`)
    if (kept) await press('send-prompt')
  }
  const shownOnce = async (text) => {
    const rows = await page.getByText(text, { exact: true }).count()
    check(`"${text}" is in the conversation once (${rows})`, rows === 1)
  }
  const expectModel = async (text, model) => {
    for (let i = 0; i < 60 && modelsFor(text).length === 0; i += 1) await pause(500)
    await pause(2500)
    const got = modelsFor(text)
    check(`"${text}" ran on ${model} (got ${[...new Set(got)].join(' ') || 'nothing'}, ${got.length} request(s))`, got.length > 0 && got.every((one) => one === model))
    await shownOnce(text)
  }
  try {
    await pause(12000)
    let pick
    if (provider === 'opencode') {
      await page.getByRole('button', { name: /^settings/i }).first().click({ timeout: 30000 })
      await page.locator('[data-cy="provider-tile-opencode"]').click({ timeout: 30000 })
      const card = page.locator('[data-cy="provider-card"][data-provider="opencode"]')
      await card.scrollIntoViewIfNeeded()
      const add = card.locator('[data-cy="connection-add-opencode-local"]')
      if (!(await add.isVisible())) await card.locator('[data-cy="connection-add"]').click()
      await add.first().click({ timeout: 20000 })
      await page.locator('[data-cy="connection-field-baseUrl"]').first().fill('http://127.0.0.1:11434/v1')
      await press('connection-key-save')
      await pause(3000)
    }
    await page.getByRole('button', { name: /new conversation/i }).first().click({ timeout: 30000 })
    await pause(2000)
    await press('model-picker-face')
    const tab = page.locator(`[data-cy="model-picker-choose-${provider}"]:visible`)
    if (await tab.count()) await tab.first().check()
    const connection = page.locator('[data-cy="model-picker-connection"]:visible input')
    if (await connection.count()) await connection.first().check()
    await seen('model-picker-row').waitFor({ timeout: 60000 })
    const listed = await page
      .locator('[data-cy="model-picker-row"]:visible')
      .evaluateAll((all) => all.map((one) => one.getAttribute('data-model')))
    note(`models listed: ${listed.join(' ')}`)
    pick =
      provider === 'opencode'
        ? ['working-model', 'other-model']
        : [
            listed.find((id) => /sonnet/i.test(id)) ?? listed[0],
            listed.find((id) => /haiku/i.test(id)) ?? listed[1],
          ]
    await choose(pick[0])
    await press('model-picker-take')
    await press('choose-auto')
    await box().fill('opening one')
    await press('send-prompt')
    await pause(12000)
    await box().fill('a slow one')
    await press('send-prompt')
    await pause(6000)

    if (provider === 'claude') {
      const brief = 'stop and send brief 7f3a'
      await switchTo(pick[1])
      await box().fill(brief)
      note('press Stop and send')
      await press('interrupt-send-prompt')
      await pause(20000)
      const carrying = readFileSync(`${out}/turns.log.all.log`, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .filter((one) => JSON.stringify(one.messages.filter((m) => m.role === 'user').at(-1)).includes(brief))
      for (const one of carrying)
        note(`request at ${one.at} to ${one.model} carries the brief ${JSON.stringify(one.messages).split(brief).length - 1} time(s)`)
      check(`one request carries the brief, to ${pick[1]}`, carrying.length === 1 && /haiku/i.test(carrying[0].model))
      check('the brief is in the conversation once', (await page.getByText(brief, { exact: true }).count()) === 1)
      await shot('after-stop-and-send')
    } else {
      const words = 'kept through a stop'
      writeFileSync(`${out}/hang`, '')
      await switchTo(pick[1])
      await box().fill(words)
      await pause(1500)
      const held = async () =>
        (await page.getByText('Switching model…').first().isVisible()) &&
        (await page.locator('[data-cy="send-prompt"]:visible:enabled, [data-cy="queue-prompt"]:visible:enabled').count()) === 0
      check('sending is held before Stop', await held())
      note('press plain Stop')
      await press('interrupt-session')
      await page.getByText('turn interrupted').first().waitFor({ timeout: 8000 })
      note('the conversation says the turn was interrupted')
      await pause(500)
      check('the Stop button is gone', (await page.locator('[data-cy="interrupt-session"]:visible').count()) === 0)
      check('the switch is still unanswered, sending still held', await held())
      check('the draft is kept', (await box().inputValue()) === words)
      await shot('stopped-while-switching', 0)
      rmSync(`${out}/hang`, { force: true })
      const from = Date.now()
      await seen('send-prompt').click({ timeout: 60000 })
      note(`Send opened ${Math.round((Date.now() - from) / 1000)} s after the check above`)
      await pause(8000)
      const sent = heard.filter((one) => one.last.includes(words))
      check(`the words reached ${pick[1]} once (${sent.map((one) => one.model).join(' ') || 'nothing'})`, sent.length === 1 && sent[0].model === pick[1])
      check('the words are in the conversation once', (await page.getByText(words, { exact: true }).count()) === 1)
      await shot('sent-after-stop')
    }
  } catch (error) {
    failed += 1
    note(`ERROR ${error.message.split('\n')[0]}`)
  } finally {
    await shot('last').catch(() => {})
    writeFileSync(`${out}/report.txt`, said.join('\n'))
    writeFileSync(`${out}/endpoint.json`, JSON.stringify(heard.map(({ model, last }) => [model, last.slice(-120)]), null, 1))
    writeFileSync(`${out}/app.log`, log.join(''))
    await running.close().catch(() => {})
    server?.close()
    mock?.kill()
    process.exit(failed ? 1 : 0)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
