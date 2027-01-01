import { createRequire } from 'node:module'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const { GITHUB_WORKSPACE: repo, WALK_ROOT: root, WALK_PROOF: proof, WALK_PREFIX: prefix } = process.env
const require = createRequire(join(repo, 'apps/desktop/package.json'))
const { _electron } = require('playwright')
const servers = ['a', 'b', 'c']
const row = '[data-cy="connection-row"]'
const assistant = '[data-cy="assistant-message"]'
let app
// The build that is started: for an upgrade first the older one, then this one on the same data.
let build = ['upgrade', 'three'].includes(process.env.WALK_MODE) ? process.env.WALK_OLD : repo
let ui
let provider
let results
let challenged
const shotsMade = new Set()
const expected = new Map()

const now = () => Date.now()
const words = (value) => value?.replace(/\s+/g, ' ').trim() ?? ''
const pathTo = (name) => join(proof, provider, name)
const cleanText = (text) => String(text).replace(/(?:sk|ghp)-[\w-]{8,}/g, '[fictional key removed]')
const write = (name, value) => writeFileSync(pathTo(name), JSON.stringify(value, null, 2))
const byId = (name) => `[data-cy="${name}"]`
const windowOf = () => ui.page
const visible = (name) => windowOf().locator(byId(name)).and(windowOf().locator(':visible'))
const button = async (name, timeout = 12000) => visible(name).first().click({ timeout })
const serverName = (where) => `${prefix}-${where[0]}` // a server can be added more than once, as a1, a2 …
const serverLabel = (where) => `Shelf ${where.toUpperCase()}`

function docker(...args) {
  const [command, ...first] = JSON.parse(process.env.WALK_DOCKER ?? '["docker"]')
  return execFileSync(command, [...first, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 })
}

function receipts() {
  const output = []
  for (const where of servers) {
    if (where === challenged) {
      output.push(...(results.lastReceipts?.filter((one) => one.server === where) ?? []))
      continue
    }
    const log = docker('exec', serverName(where), 'cat', '/var/log/walk-model.log')
    output.push(...log.split('\n').flatMap((line) => {
      const match = /WALK_RECEIPT (\{.*\})$/.exec(line)
      if (!match) return []
      const event = JSON.parse(match[1])
      return event.provider === provider ? [{ ...event, response: cleanText(event.response) }] : []
    }))
  }
  results.lastReceipts = output
  return output
}

async function shot(name) {
  try {
    await windowOf().screenshot({ path: pathTo(name + '.png'), timeout: 15000 })
    shotsMade.add(name)
  } catch (error) {
    console.log('NO PICTURE', name, String(error.message).slice(0, 120))
  }
}

async function until(description, check, seconds = 55) {
  const started = now()
  while (now() - started < seconds * 1000) {
    const value = await check()
    if (value) return { value, ms: now() - started }
    await ui.wait(350)
  }
  throw new Error(description + ` was not observed within ${seconds}s`)
}

async function macApp() {
  const { chromium } = require('playwright'), script = join(process.env.WALK_KIT, 'mac', 'app.sh')
  const port = execFileSync(script, ['start', provider], { encoding: 'utf8', timeout: 90000 }).trim().split('\n').at(-1)
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const windows = () => browser.contexts().flatMap((context) => context.pages())
  return {
    windows,
    firstWindow: async () => { for (let n = 0; n < 90; n++) { if (windows().length) return windows()[0]; await new Promise((done) => setTimeout(done, 500)) } throw new Error('no window on the Mac') },
    // A real quit by its own process number; the script waits until it is gone.
    close: async () => { await browser.close().catch(() => {}); execFileSync(script, ['stop', provider], { encoding: 'utf8', timeout: 90000 }) },
  }
}

async function launch() {
  const home = join(root, provider, 'home')
  mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 })
  cpSync(join(root, 'ssh', 'config'), join(home, '.ssh', 'config'))
  app = process.platform === 'darwin' ? await macApp() : await _electron.launch({
    executablePath: createRequire(join(build, 'apps/desktop/package.json'))('electron'),
    args: [
      join(build, 'apps/desktop'),
      `--user-data-dir=${join(root, provider, 'data')}`,
      ...(process.platform === 'win32' ? [] : ['--no-sandbox']),
      '--use-mock-keychain',
    ],
    env: process.platform === 'win32' ? {
      // The whole environment: a short list makes PowerShell's module commands about 20 s slower each.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$|TOKEN|SECRET|^ACTIONS_|^GITHUB_/i.test(name))),
      PATH: 'C:\\Windows\\System32\\OpenSSH;C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
      BROCREW_SKIP_UPDATE_CHECK: '1',
    } : {
      HOME: home,
      USER: 'runner',
      PATH: process.env.PATH,
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      LANG: 'C.UTF-8',
      TMPDIR: join(root, provider),
      XDG_CONFIG_HOME: join(home, '.config'),
      BROCREW_SKIP_UPDATE_CHECK: '1',
    },
  })
  await app.firstWindow({ timeout: 45000 })
  const { value: window } = await until('built main window', async () => {
    for (const candidate of app.windows()) {
      if (candidate.isClosed()) continue
      if (await candidate.evaluate(() => window.api?.runtime !== undefined && document.querySelector('[data-cy=new-conversation]') !== null).catch(() => false))
        return candidate
    }
    return false
  }, 50)
  ui.pointAt(window)
  await ui.wait(1500)
  // On the small screen of a hosted Windows machine the wide list would push the agent panel over the Send button.
  if (process.platform !== 'win32' && !(await window.locator(byId('rail-conversations')).isVisible().catch(() => false))) await ui.press(byId('rail-fold'))
  await ui.wait(800)
  await shot('00-opened')
  const info = await window.evaluate(() => window.api.getAppInfo())
  results.builtApp = { commit: info.build.commit, version: info.version }
}

async function checkpoint() {
  const serverRows = await windowOf().evaluate(async () => (
    (await window.api.runtime.providerConnections()).map(({ id, name, provider }) => ({ id, name, provider }))
  ))
  return serverRows.filter((item) => item.provider === provider && /^Shelf [ABC]\d*$/.test(item.name))
}

async function showServer(where) {
  await ui.providers(provider)
  await windowOf().locator(row).and(windowOf().locator(':visible'))
    .filter({ hasText: serverLabel(where) }).first().click({ timeout: 12000 })
}

async function configure(where, untouched = false) {
  await ui.providers(provider)
  const scope = ui.card(provider)
  // With no connection yet the choices stand there at once; later an Add button opens them.
  const choice = windowOf().locator(scope + byId(`connection-add-${provider}-server`)).first()
  await until('a way to add a server', async () => {
    if (await choice.isVisible().catch(() => false)) return true
    const add = windowOf().locator(scope + byId('connection-add')).first()
    if (await add.isVisible().catch(() => false)) await add.click({ timeout: 4000 }).catch(() => {})
    else await ui.providers(provider)
    return false
  }, 40)
  await choice.click({ timeout: 10000 })
  await visible('connection-new-name').fill(serverLabel(where), { timeout: 10000 })
  await visible('connection-field-host').fill(`shelf-${where}`, { timeout: 10000 })
  await button('connection-key-save')
  await until(`Settings row for ${where}`, async () => (await checkpoint()).some((one) => one.name === serverLabel(where)))
  await showServer(where)
  if (untouched) return
  let signed = false
  let nextCheck = 0
  const ready = await until(`Ready row for ${where}`, async () => {
    const matching = windowOf().locator(row).and(windowOf().locator(':visible'))
      .filter({ hasText: serverLabel(where) }).first()
    const label = words(await matching.textContent({ timeout: 6000 }))
    if (/Ready/.test(label)) return label
    if (now() < nextCheck) return false
    const detail = windowOf().locator(scope + byId('server-line')).first()
    const status = words(await detail.textContent({ timeout: 1500 }).catch(() => ''))
    if (/setting up|checking/i.test(label + status)) return false
    const command = windowOf().locator(scope + byId('server-command')).first()
    const prompt = words(await command.textContent({ timeout: 1500 }).catch(() => ''))
    if (process.env.WALK_SIGN_IN === 'account' && !signed && /sign in|login|not signed|refused/i.test(status + prompt)) {
      results.setup.push({ where, status, prompt, signIn: docker('exec', serverName(where), 'bash', '/opt/walk/sign-in-made-up.sh', provider, '1').trim() }); signed = true
    } else if (provider === 'codex' && !signed && /sign in|login|not signed/i.test(status + prompt)) {
      const said = docker('exec', '--user', 'walk', serverName(where),
        'env', 'HOME=/home/walk', 'bash', '/opt/walk/sign-in-codex.sh')
      signed = true
      results.setup.push({ where, signIn: cleanText(said.trim()) })
    }
    await ui.pressWords('Check again', scope)
    nextCheck = now() + 4500
    return false
  }, 900)
  results.setup.push({ where, ready })
}

const scripted = (tag, steps) => `Walk ${tag} DO64(${Buffer.from(steps).toString('base64')})`
const tagFor = (phase, where) => `${provider}-${phase}-${where}`
const finalFor = (tag) => `Walk completed ${tag}.`
const code = (steps) => `DO64(${Buffer.from(steps).toString('base64')})`
const scriptFor = (tag, seconds = 0) =>
  scripted(tag, `${seconds ? `wait ${seconds} ;; ` : ''}say ${finalFor(tag)}`)

async function open(name) {
  const id = ui.conv[name]
  if (!id) throw new Error(`No conversation ID was recorded for ${name}`)
  await button(`open-session-${id}`, 16000)
  await windowOf().locator(byId('transcript')).waitFor({ timeout: 10000 })
}

async function begin(name, where, tag) {
  await ui.begin(name, provider, serverLabel(where), scriptFor(tag),
    { folder: '/home/walk/shelf', answered: 0, picture: false })
  if (!ui.conv[name]) throw new Error(`Start on ${where} did not return a conversation row`)
  expected.set(tag, { where, name })
}

async function send(name, tag, seconds = 0, text) {
  await open(name)
  await visible('prompt-input').first().fill(text ?? scriptFor(tag, seconds), { timeout: 10000 })
  const at = now()
  await button('send-prompt', 12000)
  expected.set(tag, { name, where: name === 'new-b' ? 'b' : name })
  return at
}

function seenOnServer(tag, where, stage) {
  return receipts().find((event) => (
    event.marker === tag && event.server === where && event.stage === stage
  ))
}

async function verifyAnswer(where, name, tag) {
  const onServer = await until(`Answer receipt for ${tag} on server ${where}`,
    () => seenOnServer(tag, where, 'answer'), 75)
  await open(name)
  const inWindow = await until(`Answer for ${tag} in conversation ${name}`, async () => {
    const texts = await windowOf().locator(assistant).allInnerTexts()
    return texts.filter((text) => words(text).includes(finalFor(tag))).length
  }, 45)
  return { where, name, sessionId: ui.conv[name], tag, request: onServer.value.id, modelAt: onServer.value.at,
    displayed: inWindow.value, displayWaitMs: inWindow.ms }
}

async function holdStarted(phase, places = servers) {
  const confirmed = await until(`Current turns on ${places.join(', ')}`, () => {
    const ledger = receipts()
    const matches = places.map((where) => ledger.find((event) => (
      event.marker === tagFor(phase, where) && event.server === where && event.stage === 'started'
    )))
    return matches.every(Boolean) && matches
  }, 35)
  return confirmed.value
}

async function beginAll() {
  results.warming = []
  for (const where of servers) {
    await begin(where, where, tagFor('warm', where))
    results.warming.push(await verifyAnswer(where, where, tagFor('warm', where)))
  }
  results.solo = []
  for (const where of servers) {
    const tag = tagFor('solo', where)
    const at = await send(where, tag, 2)
    const answer = await verifyAnswer(where, where, tag)
    results.solo.push({ ...answer, elapsedAfterPressMs: answer.modelAt - at })
  }
}

async function concurrent() {
  const pressed = {}
  for (const where of servers) pressed[where] = await send(where, tagFor('parallel', where), 48)
  const active = await holdStarted('parallel')
  const completedBeforeScreenshot = receipts().filter((entry) => (
    entry.stage === 'answer' && entry.marker.includes('-parallel-')
  ))
  await shot('01-concurrent')
  const visibleAnswers = []
  for (const where of servers) visibleAnswers.push(await verifyAnswer(where, where, tagFor('parallel', where)))
  return { pressed, active, overlap: completedBeforeScreenshot.length === 0, visibleAnswers }
}

async function away() {
  for (const where of servers) await send(where, tagFor('cut', where), where === 'a' ? 100 : 28)
  const active = await holdStarted('cut')
  await open('a')
  await shot('02-before-cut')
  const pausedAt = now()
  docker('pause', serverName('a'))
  challenged = 'a'
  const result = { active, pausedAt, survivors: [] }
  try {
    await button('rail-sessions')
    result.listOpened = await until('All conversations', async () => (
      await visible('session-library').first().isVisible()
    ), 20)
    await shot('02-list-with-a-away')
    const settingsAt = now()
    await ui.providers(provider)
    result.settings = { ms: now() - settingsAt, connections: await checkpoint() }
    await shot('02-settings-with-a-away')
    for (const where of ['b', 'c']) {
      result.survivors.push(await verifyAnswer(where, where, tagFor('cut', where)))
    }
    const startAt = now()
    try {
      await begin('new-b', 'b', tagFor('new-while-away', 'b'))
      result.newConversation = await verifyAnswer('b', 'new-b', tagFor('new-while-away', 'b'))
    } catch (error) {
      result.newConversation = { error: cleanText(error.message) }
      await shot('02-new-b-issue')
      const cancel = visible('cancel-launch').first()
      if (await cancel.isVisible()) await cancel.click({ timeout: 5000 })
    }
    result.newConversationMs = now() - startAt
    await open('a')
    try {
      result.disconnected = await until('A marked disconnected', async () => {
        const heading = await ui.header()
        return /disconnect|can.t reach|can’t reach|link.*interrupt/i.test(heading) && heading
      }, 55)
    } catch (error) {
      result.disconnected = { error: error.message, header: await ui.header() }
    }
    await shot('02-a-away')
  } finally {
    docker('unpause', serverName('a'))
    challenged = undefined
    result.rejoinedAt = now()
    write('02-away-partial.json', result)
  }
  await open('a')
  result.rejoined = await until('A ready after reconnect', async () => {
    const header = await ui.header()
    return !/disconnect|can.t reach|can’t reach|link.*interrupt/i.test(header) && header
  }, 85)
  const tag = tagFor('rejoin', 'a')
  await send('a', tag)
  result.followUp = await verifyAnswer('a', 'a', tag)
  await shot('02-a-returned')
  return result
}

async function give() {
  const marker = tagFor('give', 'a')
  const returned = `The fictional shelf receipt ${provider} is back.`
  const childMarker = tagFor('child', 'b')
  const childTitle = `Exchange shelf inventory ${provider}`
  const allowed = await checkpoint()
  const b = allowed.find((one) => one.name === serverLabel('b'))
  if (!b) throw new Error('B has no connection ID')
  const childScript = code(
    `call reply_to_parent ${JSON.stringify({ piece: '@PIECE', outcome: 'done', summary: returned })} ;; say ${finalFor(childMarker)}`,
  )
  const task = {
    to: 'new',
    profile: 'brobot',
    title: childTitle,
    conversation_title: childTitle,
    brief: `[case:${childMarker}] ${childScript}`,
    definition_of_done: 'Hand back the fictional shelf receipt.',
    folder: '/home/walk/shelf',
    connectionId: b.id,
    model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra',
  }
  await send('a', marker, 0,
    scripted(marker, `call give_work ${JSON.stringify(task)} ;; say ${finalFor(marker)}`))
  const child = await until('Child started on B', () => seenOnServer(childMarker, 'b', 'started'), 75)
  await open('a')
  const receiptShown = await until('Child answer appears back on A', async () => {
    const transcript = await windowOf().locator(byId('transcript')).innerText()
    return transcript.includes(returned)
  }, 85)
  const screen = await windowOf().locator(byId('transcript')).innerText()
  await shot('03-handback')
  const childRow = windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: childTitle }).first()
  const childCy = await childRow.getAttribute('data-cy', { timeout: 8000 })
  ui.conv['child-b'] = childCy?.slice('open-session-'.length)
  expected.set(childMarker, { name: 'child-b', where: 'b' })
  const answer = await verifyAnswer('b', 'child-b', childMarker)
  await shot('03-child-on-b')
  return {
    source: 'a', destination: 'b', connection: b,
    marker, childMarker, child: child.value, answer, receiptShown, visibleCopies: screen.split(returned).length - 1,
  }
}

async function restart() {
  for (const where of servers) await send(where, tagFor('restart', where), 30)
  const active = await holdStarted('restart')
  await shot('04-before-close')
  const shutdownAt = now()
  try {
    await app.close()
  } finally {
    app = undefined
  }
  const stoppedAt = now()
  await ui.wait(35000)
  const receiptsWhileClosed = receipts().filter((one) => (
    one.marker.includes('-restart-') && one.stage === 'answer'
  ))
  await launch()
  const visibleAnswers = []
  for (const where of servers) visibleAnswers.push(await verifyAnswer(where, where, tagFor('restart', where)))
  await shot('04-reopened')
  return { active, shutdownAt, stoppedAt, receiptsWhileClosed, visibleAnswers }
}

async function remove() {
  for (const where of ['a', 'b']) await send(where, tagFor('remove', where), 38)
  const active = await holdStarted('remove', ['a', 'b'])
  await showServer('c')
  await button('server-remove')
  await shot('05-remove-confirmation')
  await button('server-remove-confirm')
  const removed = await until('C removed from Settings', async () => (
    !(await checkpoint()).some((one) => one.name === serverLabel('c'))
  ), 70)
  await shot('05-c-removed')
  const visibleAnswers = []
  for (const where of ['a', 'b']) visibleAnswers.push(await verifyAnswer(where, where, tagFor('remove', where)))
  await open('c')
  const saved = await windowOf().locator(byId('transcript')).innerText()
  await shot('05-c-retained-history')
  return { active, removed, remaining: await checkpoint(), removedHistoryRetained: saved.includes(finalFor(tagFor('warm', 'c'))), visibleAnswers }
}

// Somebody writes to a conversation whose server was removed: what does the page say, and does anything reach a server?
async function writeToRemoved() {
  await open('c')
  const before = await windowOf().locator('main').first().innerText()
  await visible('prompt-input').first().fill('Is anybody there?', { timeout: 8000 }).catch(() => {})
  await shot('07-before-send')
  const blocked = await ui.all('[data-cy=send-blocked]')
  const sent = await ui.press(byId('send-prompt'))
  await ui.wait(12000)
  await shot('07-after-send')
  const after = await windowOf().locator('main').first().innerText()
  const said = after.split('\n').filter((line) => line.trim() && !before.includes(line)).slice(0, 14)
  const choices = await ui.press('[data-cy=model-picker-face]').catch(() => 'none')
  await ui.wait(1500)
  await shot('07-model-picker')
  await windowOf().keyboard.press('Escape')
  return { blocked, sent, said, header: await ui.header(), choices, reachedAServer: receipts().filter((one) => /anybody/.test(JSON.stringify(one))).length }
}

async function collect() {
  const server = receipts()
  const identifiers = new Map(Object.entries(ui.conv).map(([name, id]) => [id, name]))
  const observed = []
  for (const [id, name] of identifiers) {
    try {
      await open(name)
      const displayed = await windowOf().locator(assistant).allInnerTexts()
      observed.push({ id, name, displayed: displayed.flatMap((text) =>
        [...text.matchAll(/Walk completed ([a-z0-9-]+)\./gi)].map((match) => match[1])) })
    } catch (error) {
      observed.push({ id, name, error: cleanText(error.message) })
    }
  }
  const published = await windowOf().evaluate(async () => {
    const listing = await window.api.runtime.listConversations()
    if ('refused' in listing) return { error: listing.refused }
    return Object.fromEntries([...listing.resumable, ...listing.unresumable].map((item) => [
      item.sessionId, { connection: item.connectionId, running: item.running },
    ]))
  })
  const counts = [...expected].map(([tag, { where, name }]) => {
    const id = ui.conv[name]
    return {
      tag, name, server: where, id,
      appliedConnection: published[id]?.connection ?? null,
      observedServers: server.filter((event) => event.marker === tag && event.stage === 'started')
        .map((event) => event.server),
      modelFinals: server.filter((event) => event.marker === tag && event.stage === 'answer' &&
        event.response?.includes(finalFor(tag))).map((event) => ({ server: event.server, id: event.id })),
      displayed: observed.find((one) => one.id === id)?.displayed?.filter((one) => one === tag).length ?? null,
    }
  })
  write('model-receipts.json', server)
  write('app-turns.json', { observed, counts, published })
  return {
    measured: counts.length,
    exactlyOnce: counts.filter((one) => one.modelFinals.length === 1 && one.displayed === 1).length,
    wrongServer: counts.filter((one) => one.observedServers.some((where) => where !== one.server)),
  }

}

// What a start waits for as servers are added: who is asked over ssh, and when, from opening the page to the conversation.
const sshCalls = () => {
  try {
    const calls = new Map()
    for (const line of readFileSync(process.env.SSH_LOG, 'utf8').split('\n').filter(Boolean)) {
      const [at, what, pid, host, told] = line.split('\t')
      if (what === 'began') calls.set(pid, { host, at: Number(at), command: told?.slice(-60) })
      else if (calls.has(pid)) calls.get(pid).ended = Number(at)
    }
    for (const [pid, call] of calls) {
      try {
        call.asks = [...readFileSync(join(process.env.SSH_SAID, pid), 'utf8').matchAll(/"(?:op|type|method|kind)":"([\w.-]+)"/g)].map((m) => m[1]).slice(0, 8).join(' ')
      } catch { call.asks = 'nothing sent' }
    }
    return [...calls.values()]
  } catch (error) { return [{ error: String(error) }] }
}

async function many() {
  const steps = []
  const total = Number(process.env.WALK_SERVERS ?? 12)
  for (let n = 1; n <= total; n++) {
    const where = `${'abc'[(n - 1) % 3]}${n}`
    const adding = now()
    await configure(where)
    const settled = now()
    await ui.wait(2500)
    const page = windowOf()
    const before = await ui.ids()
    const opened = now()
    await ui.press(byId('new-conversation'))
    await until('model picker', async () => (await visible('model-picker-face').count()) > 0, 20)
    const picked = await ui.pick(provider, serverLabel(where))
    await ui.press(byId('model-picker-take'))
    await until('folder field', async () => (await visible('server-folder').count()) > 0, 20)
    await visible('server-folder').first().fill('/home/walk/shelf')
    await visible('prompt-input').first().fill('hello')
    await ui.press(byId('choose-auto'))
    if (process.env.WALK_REST) await ui.wait(Number(process.env.WALK_REST))
    const pressed = now()
    const ms = await page.evaluate(async (old) => {
      const from = performance.now()
      const known = new Set(old)
      document.querySelector('[data-cy=send-prompt]').click()
      while (performance.now() - from < 60000) {
        await new Promise((done) => setTimeout(done, 15))
        if ([...document.querySelectorAll('[data-cy^=open-session-]')].some((e) => !known.has(e.dataset.cy.slice(13)))) return Math.round(performance.now() - from)
        if (/launch didn.t start/.test(document.querySelector('main').innerText)) return document.querySelector('main').innerText.slice(0, 300)
      }
      return 'nothing in 60 s'
    }, before)
    const done = pressed + (typeof ms === 'number' ? ms : 0)
    await ui.wait(2500)
    const calls = sshCalls()
    const during = calls.filter((c) => c.at < done && (c.ended ?? Infinity) > opened).map((c) => ({ ...c, at: c.at - pressed, ended: c.ended === undefined ? 'open' : c.ended - pressed }))
    const step = { n, where, addedInMs: settled - adding, pageToPressMs: pressed - opened, startMs: ms, picked, load: loadavg()[0].toFixed(1), sshSoFar: calls.length, during }
    steps.push(step)
    console.log('MANY', provider, JSON.stringify({ ...step, during: undefined }))
    write('many.json', steps)
    if ([1, 6, 12].includes(n)) await shot(`many-${n}`)
    if ([1, 3, 6, 12].includes(n)) {
      // Each thing a person does by itself, with rest before it: how many checks does it set off?
      const phases = {}
      const phase = async (name, act, seconds) => {
        const from = now()
        await act()
        await ui.wait(seconds * 1000)
        const begun = sshCalls().filter((c) => c.at >= from && c.at < now())
        phases[name] = { seconds: Math.round((now() - from) / 1000), ssh: begun.length, servers: new Set(begun.map((c) => c.host)).size, perServer: Object.fromEntries([...new Set(begun.map((c) => c.host))].sort().map((h) => [h, begun.filter((c) => c.host === h).length])), firstAt: begun.map((c) => c.at - from).sort((a, b) => a - b).slice(0, 40), load: loadavg()[0].toFixed(1) }
      }
      const start = async () => {
        await ui.press(byId('new-conversation'))
        await until('model picker', async () => (await visible('model-picker-face').count()) > 0, 20)
        await ui.pick(provider, serverLabel(where)); await ui.press(byId('model-picker-take'))
        await until('folder field', async () => (await visible('server-folder').count()) > 0, 20)
        await visible('server-folder').first().fill('/home/walk/shelf'); await visible('prompt-input').first().fill('hello'); await ui.press(byId('choose-auto')); await ui.wait(1000)
        const old = await ui.ids()
        return windowOf().evaluate(async (old) => {
          const from = performance.now(), known = new Set(old)
          document.querySelector('[data-cy=send-prompt]').click()
          while (performance.now() - from < 60000) { await new Promise((done) => setTimeout(done, 15)); if ([...document.querySelectorAll('[data-cy^=open-session-]')].some((e) => !known.has(e.dataset.cy.slice(13)))) return Math.round(performance.now() - from) }
          return 'nothing in 60 s'
        }, old)
      }
      await phase('settling', async () => {}, 40)
      step.rested = []
      for (let k = 1; k <= 4; k++) await phase(`start ${k} after a rest`, async () => { step.rested.push(await start()) }, 14)
      await phase('Settings opened', () => ui.providers(provider), 1)
      await phase('start right after Settings', async () => { step.afterSettings = await start() }, 20)
      await app.close(); await ui.wait(4000)
      await phase('BroCrew opened again', () => launch(), 30)
      await phase('first start after that', async () => { step.afterLaunch = await start() }, 14)
      console.log('STARTS', provider, n, JSON.stringify({ rested: step.rested, afterSettings: step.afterSettings, afterLaunch: step.afterLaunch }))
      step.phases = phases
      console.log('PHASES', provider, n, JSON.stringify(Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, `${v.ssh} in ${v.seconds}s`]))))
      write('many.json', steps)
    }
  }
  return steps
}

provider = process.argv[2]
if (!['claude', 'codex'].includes(provider)) throw new Error('Expected claude or codex')
process.env.REPO = repo
process.env.SHOTS = join(proof, provider)
mkdirSync(process.env.SHOTS, { recursive: true })
ui = await import('./ui.mjs')
results = { provider, setup: [], cases: {} }

const pauseIt = async () => { await ui.press(byId('pause')); await ui.wait(400); await ui.press(byId('pause')); await until('everything is paused', async () => (await visible('paused-strip').count()) > 0 || /Paused/.test(await windowOf().locator(byId('pause')).first().innerText()), 15); return 'paused' }
const resumeIt = async () => { const did = await ui.press(byId('pause')); await until('it is resumed', async () => !/Paused/.test(await windowOf().locator(byId('pause')).first().innerText()), 15); return did }

// A connection that drops without a word, as when a laptop sleeps: the server goes on holding its end and doesn't know.
const dropped = {}
const wall = (...rule) => execFileSync('sudo', ['iptables', ...rule], { encoding: 'utf8', timeout: 15000 })
function silentCut(where) {
  const ip = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', serverName(where)).trim()
  const ports = execFileSync('ss', ['-Htn', 'state', 'established', 'dst', `${ip}:22`], { encoding: 'utf8' }).split('\n').map((line) => /:(\d+)\s+\S+:22\b/.exec(line)?.[1]).filter(Boolean)
  if (!ports.length) throw new Error(`no connection to ${where} was found to drop`)
  dropped[where] = { ip, ports }
  wall('-I', 'OUTPUT', '-d', ip, '-p', 'tcp', '--dport', '22', '-j', 'DROP'); wall('-I', 'INPUT', '-s', ip, '-p', 'tcp', '--sport', '22', '-j', 'DROP')
  return `cut silently, ${ports.length} connections`
}
function silentJoin(where) {
  const { ip, ports } = dropped[where]
  // The old connections stay dead for good; only new ones get through.
  for (const port of ports) { wall('-I', 'OUTPUT', '-d', ip, '-p', 'tcp', '--sport', port, '-j', 'DROP'); wall('-I', 'INPUT', '-s', ip, '-p', 'tcp', '--dport', port, '-j', 'DROP') }
  wall('-D', 'OUTPUT', '-d', ip, '-p', 'tcp', '--dport', '22', '-j', 'DROP'); wall('-D', 'INPUT', '-s', ip, '-p', 'tcp', '--sport', '22', '-j', 'DROP')
  return `back, ${docker('exec', serverName(where), 'bash', '-c', 'ps -u walk -o comm= | sort | uniq -c | tr "\\n" ";"').trim()}`
}

async function runCase(label, run) {
  try {
    results.cases[label] = await run()
  } catch (error) {
    results.cases[label] = { error: cleanText(error.message) }
    if (ui.page && !ui.page.isClosed()) await shot(label + '-issue')
  } finally {
    write('results.json', results)
  }
}

try {
  await launch()
  if (process.env.WALK_MODE === 'many') {
    await runCase('many-servers', many)
    write('ssh-calls.json', sshCalls())
    throw new Error('only the many servers were asked for')
  }
  if (process.env.WALK_MODE === 'comesback') {
    // A server is removed while its agent works, and the same server is added again.
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const removeIt = async (where) => {
      await showServer(where); await button('server-remove'); await button('server-remove-confirm')
      await until(`${where} removed from Settings`, async () => !(await checkpoint()).some((one) => one.name === serverLabel(where)), 70)
    }
    const page = async () => (await windowOf().locator('main').first().innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)').split('\n').map((line) => line.trim()).filter(Boolean)
    const watch = async (label, seconds) => {
      const seen = []; const from = now(); let last = ''
      while (now() - from < seconds * 1000) {
        const lines = (await page()).filter((line) => !/ago$|^\d\d:\d\d|MB|^Answer to you$/.test(line)); const flat = JSON.stringify(lines)
        if (flat !== last) seen.push([Math.round((now() - from) / 1000), lines.slice(-26)])
        last = flat; await ui.wait(1500)
      }
      await shot(label); return seen
    }
    const count = async (tag, name) => {
      const all = receipts().filter((one) => one.marker === tag)
      await open(name)
      const text = (await windowOf().locator(byId('transcript')).innerText())
      return { tag, startedOnServer: all.filter((one) => one.stage === 'started').length, answeredOnServer: all.filter((one) => one.stage === 'answer').length, callerLeft: all.filter((one) => one.stage === 'caller-left').length, answersShown: text.split(finalFor(tag)).length - 1 }
    }
    const recorded = async (name) => windowOf().evaluate(async (id) => { const l = await window.api.runtime.listConversations(); return [...(l.resumable ?? []), ...(l.unresumable ?? [])].filter((one) => one.sessionId === id).map((one) => ({ status: one.status, running: one.running })) }, ui.conv[name])
    const programs = (where) => on(where, "ps -u walk -o comm= | sort | uniq -c | tr '\\n' ';'; systemctl --machine=walk@ --user list-units --plain --no-legend 'brocrew*' | cut -c1-60")
    const wait = Number(process.env.WALK_GAP ?? 45)

    for (const where of process.env.WALK_ONLY ? ['a', 'b'] : ['a', 'b', 'c']) { await configure(where); await begin(where, where, tagFor('warm', where)); await verifyAnswer(where, where, tagFor('warm', where)) }

    await runCase('A-removed-in-a-turn', async () => {
      const turn = tagFor('long', 'b'), waiting = tagFor('waiting', 'b'), out = {}
      await send('b', turn, 70)
      await until('the turn on b', () => seenOnServer(turn, 'b', 'started'), 30)
      await visible('prompt-input').first().fill(scriptFor(waiting)); out.queued = await ui.press(byId('queue-prompt')); await ui.wait(1500); await shot('A-1-waiting')
      out.before = programs('b')
      await removeIt('b'); await ui.wait(3000); out.afterRemoval = programs('b')
      await open('b'); out.removed = await watch('A-2-removed', wait); out.recorded = await recorded('b')
      if (process.env.WALK_ONLY) {
        // What the row says by itself after the server is added again; then once "Check again"; then after leaving Settings.
        const line = async () => words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel('b') }).first().textContent({ timeout: 3000 }).catch(() => 'no row')).slice(-60)
        const follow = async (label, seconds) => { const seen = []; const from = now(); let last = ''; while (now() - from < seconds * 1000) { const said = await line(); if (said !== last) seen.push([((now() - from) / 1000).toFixed(1), said]); last = said; await ui.wait(250) } await shot(label); return seen }
        await configure('b', true); out.rowByItself = await follow('A-3-row', 75); out.thereNow = programs('b')
        out.pressed = await ui.pressWords('Check again', ui.card(provider)); out.rowAfterPress = await follow('A-3-row-pressed', 40)
        await open('a'); await ui.wait(2000); await showServer('b'); out.rowAfterLeaving = await follow('A-3-row-returned', 30)
      } else await configure('b')
      await open('b'); out.back = await watch('A-3-added-again', 90); out.recordedBack = await recorded('b')
      out.long = await count(turn, 'b'); out.waiting = await count(waiting, 'b')
      const later = tagFor('later', 'b'); await send('b', later).catch((error) => { out.laterError = String(error.message).slice(0, 200) }); await ui.wait(25000); await shot('A-4-later'); out.later = await count(later, 'b'); out.end = (await page()).slice(-24)
      return out
    })
    if (process.env.WALK_ONLY) throw new Error('only the server that comes back was asked for')
    await runCase('B-removed-out-of-reach', async () => {
      const turn = tagFor('far', 'c'), out = {}
      await send('c', turn, 25)
      await until('the turn on c', () => seenOnServer(turn, 'c', 'started'), 30)
      out.cut = on('c', 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: walk"; echo cut')
      await ui.wait(3000); await removeIt('c'); await open('c'); out.removed = await watch('B-1-removed', wait); out.recorded = await recorded('c')
      out.finishedThere = Boolean(seenOnServer(turn, 'c', 'answer')); out.there = programs('c')
      out.joined = on('c', 'systemctl start ssh.service; systemctl is-active ssh.service')
      await configure('c'); await open('c'); out.back = await watch('B-2-added-again', 90); out.recordedBack = await recorded('c'); out.far = await count(turn, 'c')
      const later = tagFor('later', 'c'); await send('c', later).catch((error) => { out.laterError = String(error.message).slice(0, 200) }); await ui.wait(25000); await shot('B-3-later'); out.later = await count(later, 'c'); out.farAfterLater = await count(turn, 'c'); out.end = (await page()).slice(-24)
      return out
    })
    await runCase('C-given-work', async () => {
      const marker = tagFor('give', 'a'), child = tagFor('child', 'b'), title = `Count the shelf ${provider}`, b = (await checkpoint()).find((one) => one.name === serverLabel('b')), out = {}
      await send('a', marker, 0, scripted(marker, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`wait 100 ;; say ${finalFor(child)}`)}`, definition_of_done: 'The count is handed back.', folder: '/home/walk/shelf', connectionId: b.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(marker)}`))
      await until('the child on b', () => seenOnServer(child, 'b', 'started'), 75)
      await removeIt('b'); await open('a'); out.giver = await watch('C-giver', 100); return out
    })
    throw new Error('only the server that comes back was asked for')
  }
  if (process.env.WALK_MODE === 'given') {
    // An agent on a gives work to agents on b and c; what it is told when their server is removed, or only away.
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const cut = (where) => process.env.WALK_CUT === 'silent' ? silentCut(where) : on(where, 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
    const join = (where) => process.env.WALK_CUT === 'silent' ? silentJoin(where) : on(where, 'systemctl start ssh.service; systemctl is-active ssh.service')
    const removeIt = async (where) => { await showServer(where); await button('server-remove'); await button('server-remove-confirm'); await until(`${where} removed from Settings`, async () => !(await checkpoint()).some((one) => one.name === serverLabel(where)), 90) }
    const text = async (name) => { await open(name); await ui.wait(1500); return (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)') }
    const told = async (title) => { const all = (await text('a')).split('\n').filter((line) => line.includes(title) && /cut off|not being worked on|no wait set/.test(line)); return { times: all.length, words: [...new Set(all)].map((line) => line.slice(0, 400)) } }
    const watchTold = async (title, seconds) => { const from = now(), seen = []; let last = ''; while (now() - from < seconds * 1000) { const one = await told(title); if (JSON.stringify(one) !== last) seen.push([Math.round((now() - from) / 1000), one]); last = JSON.stringify(one); await ui.wait(3000) } return seen }
    const give = async (where, seconds, title) => {
      const marker = tagFor(`give-${where}`, 'a'), child = tagFor(`child-${where}`, where), to = (await checkpoint()).find((one) => one.name === serverLabel(where)), back = `Receipt of ${title}`
      const script = code(`wait ${seconds} ;; call reply_to_parent ${JSON.stringify({ piece: '@PIECE', outcome: 'done', summary: back })} ;; say ${finalFor(child)}`)
      await send('a', marker, 0, scripted(marker, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${script}`, definition_of_done: 'The count is handed back.', folder: '/home/walk/shelf', connectionId: to.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(marker)}`))
      await until(`the child on ${where}`, () => seenOnServer(child, where, 'started'), 75)
      const cy = await windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: title }).first().getAttribute('data-cy', { timeout: 8000 }).catch(() => null)
      if (cy) ui.conv[title] = cy.slice('open-session-'.length)
      await ui.wait(4000)
      return { child, title, back }
    }
    const stands = async ({ child, title, back }) => {
      const all = receipts().filter((one) => one.marker === child)
      return { started: all.filter((one) => one.stage === 'started').length, answered: all.filter((one) => one.stage === 'answer').length, left: all.filter((one) => one.stage === 'caller-left').length, finalShownInChild: ui.conv[title] ? (await text(title)).split(finalFor(child)).length - 1 : 'no row', receiptShownToGiver: (await text('a')).split(back).length - 1 }
    }
    for (const where of ['a', 'b', 'c']) { await configure(where); await begin(where, where, tagFor('warm', where)); await verifyAnswer(where, where, tagFor('warm', where)) }
    const work = {}
    if (process.env.WALK_CLOSED_CHILD) {
      // The agent ended its turn with the work open and its conversation is closed; then its server is removed in Settings.
      await runCase('5-removed-with-closed-conversation', async () => {
        const out = {}, title = `Shut ${provider}`, marker = tagFor('give-b', 'a'), child = tagFor('child-b', 'b'), to = (await checkpoint()).find((one) => one.name === serverLabel('b'))
        await send('a', marker, 0, scripted(marker, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`say ${finalFor(child)}`)}`, definition_of_done: 'The count is handed back.', folder: '/home/walk/shelf', connectionId: to.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(marker)}`))
        await until('the child on b has ended its turn', () => seenOnServer(child, 'b', 'answer'), 90); await ui.wait(4000)
        const known = new Set(Object.values(ui.conv)), ids = await windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: title }).evaluateAll((all) => all.map((one) => one.dataset.cy.slice('open-session-'.length)))
        ui.conv[title] = ids.find((id) => !known.has(id)); if (!ui.conv[title]) throw new Error('the agent there has no row')
        out.close = await windowOf().evaluate((sessionId) => window.api.runtime.close({ sessionId }).then(() => 'closed', (e) => String(e).slice(0, 160)), ui.conv[title]); await ui.wait(3000)
        out.before = await told(title); await removeIt('b'); out.told = await watchTold(title, 75); await shot('5-giver'); out.child = (await text(title)).slice(-300)
        await app.close(); app = undefined; await ui.wait(4000); await launch(); await ui.wait(40000); out.afterRestart = await told(title); await shot('5-giver-after-restart'); return out
      })
      throw new Error('only the closed conversation was asked for')
    }
    await runCase('1-only-disconnected', async () => {
      const out = {}; work.away = await give('c', 45, `Away ${provider}`)
      out.cut = cut('c'); out.told = await watchTold(work.away.title, 75); await shot('1-away'); out.join = join('c'); await ui.wait(50000); out.after = await told(work.away.title); out.stands = await stands(work.away); await shot('1-after'); return out
    })
    await runCase('2-removed-reachable', async () => {
      const out = {}; work.near = await give('b', 100, `Near ${provider}`)
      await removeIt('b'); out.told = await watchTold(work.near.title, 75); await shot('2-giver'); out.child = (await text(work.near.title)).slice(-300); out.stands = await stands(work.near); return out
    })
    await runCase('3-removed-out-of-reach-then-restart', async () => {
      const out = {}; work.far = await give('c', 60, `Far ${provider}`)
      out.cut = cut('c'); await ui.wait(2000); await removeIt('c'); out.beforeRestart = await told(work.far.title)
      await app.close(); app = undefined; await ui.wait(8000); await launch(); await ui.wait(5000)
      out.told = await watchTold(work.far.title, 90); await shot('3-giver'); out.nearStill = await told(work.near.title); out.finishedThere = Boolean(seenOnServer(work.far.child, 'c', 'answer'))
      // Still nothing after a long while? The whole of what the giver has read since, not only the words looked for.
      if (process.env.WALK_LONG) { const before = (await text('a')).length; await ui.wait(Number(process.env.WALK_LONG) * 60000); const all = await text('a'); out.afterMinutes = { minutes: Number(process.env.WALK_LONG), near: await told(work.near.title), far: await told(work.far.title), newWords: all.slice(before).slice(0, 1500), children: { near: (await text(work.near.title)).slice(-200), far: (await text(work.far.title)).slice(-200) } }; await shot('3-giver-long') }
      return out
    })
    await runCase('4-added-again', async () => {
      const out = {}; out.join = join('c'); await configure('c'); await ui.wait(60000); out.far = await stands(work.far); out.farTold = await told(work.far.title); await shot('4-far')
      // The giver asks for it, and the agent there replies: it arrives once.
      const by = `${provider}-ask-far`, reply = `${provider}-reply-far`; await send('a', by, 0, scripted(by, `call message_agent ${JSON.stringify({ agent: ui.conv[work.far.title], text: `[case:${reply}] ${code(`call reply_to_parent ${JSON.stringify({ piece: 'W1.3', outcome: 'done', summary: work.far.back })} ;; say ${finalFor(reply)}`)}` })} ;; say ${finalFor(by)}`))
      await until('the reply is given', () => seenOnServer(reply, 'c', 'answer'), 60); await ui.wait(4000); out.farReplied = await stands(work.far); await shot('4-far-replied')
      await configure('b', true); await ui.wait(75000); out.near = await stands(work.near); out.nearTold = await told(work.near.title); await shot('4-near')
      await app.close(); app = undefined; await ui.wait(5000); await launch(); await ui.wait(60000)
      out.afterRestart = { far: await stands(work.far), farTold: await told(work.far.title), nearTold: await told(work.near.title), awayTold: await told(work.away.title) }; out.giver = (await text('a')).slice(-2500); return out
    })
    throw new Error('only the given work was asked for')
  }
  if (process.env.WALK_MODE === 'update') {
    // BroCrew's program on the server is replaced while conversations there are open: how long is Send off?
    const file = join(repo, 'apps/desktop/resources/brocrew-server/server.mjs')
    const look = () => windowOf().evaluate(() => {
      const shown = (cy) => [...document.querySelectorAll(`[data-cy=${cy}]`)].find((e) => e.offsetParent !== null)
      const send = shown('send-prompt') ?? shown('queue-prompt')
      return { off: /Disconnected/.test(document.querySelector('main').innerText), send: Boolean(send && !send.disabled && send.getAttribute('aria-disabled') !== 'true'), blocked: shown('send-blocked')?.innerText ?? '' }
    })
    const names = []
    const round = async (many) => {
      const out = { many }
      while (names.length < many) { const name = `c${names.length + 1}`; await begin(name, 'a', `${provider}-warm-${name}`); names.push(name); await verifyAnswer('a', name, `${provider}-warm-${name}`) }
      // BroCrew is updated while an agent works there: the older program stays for that turn, and the person goes on in the others.
      if (!ui.conv.worker) { await begin('worker', 'a', `${provider}-warm-worker`); await verifyAnswer('a', 'worker', `${provider}-warm-worker`) }
      const long = `${provider}-long-${many}`; await send('worker', long, 45 + many * 8); await until('the long turn', () => seenOnServer(long, 'a', 'started'), 30)
      await app.close(); app = undefined; writeFileSync(file, readFileSync(file, 'utf8') + `\n// the next version ${many}\n`); await ui.wait(1500); await launch()
      for (const name of names) { const tag = `${provider}-again${many}-${name}`; await send(name, tag); await verifyAnswer('a', name, tag) }
      await until('the long turn has ended', () => seenOnServer(long, 'a', 'answer'), 150); await ui.wait(3000); out.longShown = (await verifyAnswer('a', 'worker', long)).displayed
      await showServer('a'); const pressed = now(); out.pressed = await ui.pressWords('Check again', ui.card(provider))
      await open('c1'); await visible('prompt-input').first().fill(`Next ${many}`)
      const seen = []; let last = ''
      while (now() - pressed < 75000) {
        const one = await look(); const flat = JSON.stringify(one)
        if (flat !== last) { seen.push([((now() - pressed) / 1000).toFixed(1), one]); if (one.off) await shot(`${many}-off`) }
        last = flat
        const wentOff = seen.find(([, x]) => x.off)
        if (wentOff && one.send && !one.off) { out.offAt = wentOff[0]; out.backAt = ((now() - pressed) / 1000).toFixed(1); break }
        await ui.wait(100)
      }
      out.seen = seen; await shot(`${many}-back`)
      out.others = []
      for (const name of names.slice(1)) { await open(name); await ui.wait(300); const one = await look(); out.others.push([name, ((now() - pressed) / 1000).toFixed(1), one.off ? 'Disconnected' : 'not disconnected']) }
      const calls = sshCalls().filter((c) => c.at >= pressed).map((c) => ({ at: ((c.at - pressed) / 1000).toFixed(1), ended: c.ended ? ((c.ended - pressed) / 1000).toFixed(1) : 'open', asks: c.asks }))
      out.sshAtOnce = Math.max(0, ...calls.map((c) => calls.filter((d) => Number(d.at) <= Number(c.at) && (d.ended === 'open' || Number(d.ended) > Number(c.at))).length)); out.ssh = calls.length; out.calls = calls.slice(0, 60); out.load = loadavg()[0].toFixed(1)
      out.after = []
      for (const name of names) {
        const tag = `${provider}-after${many}-${name}`; await send(name, tag); await verifyAnswer('a', name, tag); await ui.wait(500)
        const all = receipts().filter((one) => one.marker === tag), text = await windowOf().locator(byId('transcript')).innerText()
        out.after.push([name, all.filter((one) => one.stage === 'started').length, text.split(finalFor(tag)).length - 1])
      }
      return out
    }
    await configure('a')
    await runCase('one-conversation', () => round(1))
    await runCase('ten-conversations', () => round(10))
    throw new Error('only the update was asked for')
  }
  if (process.env.WALK_MODE === 'held') {
    // What idle conversations on b hold while b is away: does it go by itself, once, when b is back? On c the same under Pause.
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const cut = (where) => process.env.WALK_CUT === 'silent' ? silentCut(where) : on(where, 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
    const join = (where) => process.env.WALK_CUT === 'silent' ? silentJoin(where) : on(where, 'systemctl start ssh.service; systemctl is-active ssh.service')
    const text = async (name) => { await open(name); await ui.wait(700); return (await windowOf().locator('main').first().innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)') }
    const isAway = (name) => until(`${name} is noticed as away`, async () => /Disconnected/.test(await text(name)), 60)
    const times = (tag) => receipts().filter((one) => one.marker === tag && one.stage === 'started').length
    const onB = () => receipts().filter((one) => one.server === 'b' && one.stage === 'started').length
    const waits = async (name) => { await open(name); await ui.wait(500); return windowOf().locator(`${byId('queued-message')}, ${byId('queued-entry')}`).count() }
    const letter = (tag) => `[case:${tag}] ${code(`say ${finalFor(tag)}`)}`
    // The agent on a begins its turn, everything is paused, and only then it writes: its messages wait.
    const writtenUnderPause = async (round, whom) => {
      const by = `${provider}-by-${round}`
      await send('a', by, 0, scripted(by, ['wait 12', ...whom.map(([name, tag]) => `call message_agent ${JSON.stringify({ agent: ui.conv[name], text: letter(tag) })}`), `say ${finalFor(by)}`].join(' ;; ')))
      await until(`${by} begun`, () => seenOnServer(by, 'a', 'started'), 30); const did = await pauseIt(); await until(`${by} done`, () => seenOnServer(by, 'a', 'answer'), 60); return did
    }
    for (const where of ['a', 'b', 'c']) await configure(where)
    await begin('a', 'a', tagFor('warm', 'a')); await verifyAnswer('a', 'a', tagFor('warm', 'a'))
    for (const [name, where] of [['person', 'b'], ['agent', 'b'], ['reply', 'b'], ['empty', 'b'], ['stopped', 'b'], ['paused', 'c']]) { await begin(name, where, `${provider}-warm-${name}`); await verifyAnswer(where, name, `${provider}-warm-${name}`) }
    const tags = { person: `${provider}-held-person`, agent: `${provider}-held-agent`, stopped: `${provider}-held-stopped`, paused: `${provider}-held-paused` }, title = `Shelf count ${provider}`, back = `The shelf receipt ${provider} is back`
    const counts = async () => ({ person: times(tags.person), agent: times(tags.agent), stopped: times(tags.stopped), paused: times(tags.paused), replyShown: (await text('reply')).split(back).length - 1, onB: onB() })
    await runCase('held-then-back', async () => {
      const out = {}, give = `${provider}-give-reply`, child = `${provider}-child-reply`, a = (await checkpoint()).find((one) => one.name === serverLabel('a'))
      await send('stopped', `${provider}-long-stopped`, 60); await until('the long turn', () => seenOnServer(`${provider}-long-stopped`, 'b', 'started'), 30); out.stop = await ui.press(byId('interrupt-session')); await ui.wait(3000)
      await send('reply', give, 0, scripted(give, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`wait 75 ;; call reply_to_parent ${JSON.stringify({ piece: '@PIECE', outcome: 'done', summary: back })} ;; say ${finalFor(child)}`)}`, definition_of_done: 'It is counted.', folder: '/home/walk/shelf', connectionId: a.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(give)}`))
      await until('the child on a', () => seenOnServer(child, 'a', 'started'), 75)
      out.pause = await writtenUnderPause('held', [['agent', tags.agent], ['stopped', tags.stopped], ['paused', tags.paused]])
      await open('person'); await visible('prompt-input').first().fill(letter(tags.person)); out.sendPress = await ui.press(byId('send-prompt')); await ui.wait(1000)
      results.lostAt = now(); out.cut = [cut('b'), cut('c')]; await isAway('empty'); await isAway('paused'); out.joinC = join('c')
      await ui.wait(40000); out.pausedAndBack = times(tags.paused); await shot('1-paused'); out.resume = await resumeIt(); await ui.wait(3000)
      await until('the reply is given', () => seenOnServer(child, 'a', 'answer'), 90); await ui.wait(2000)
      out.waiting = {}; for (const name of ['person', 'agent', 'reply', 'empty', 'stopped']) out.waiting[name] = await waits(name)
      await open('person'); await shot('2-held-away'); out.before = await counts()
      // BroCrew is closed while the server is still away, and opened again once it is back.
      if (process.env.WALK_CLOSED) { await app.close(); app = undefined; await ui.wait(3000) }
      if (process.env.WALK_CLOSED === 'away') { await launch(); await ui.wait(45000); out.openedWhileAway = await counts(); await open('person'); await shot('2-opened-while-away') }
      out.joinB = join('b'); if (process.env.WALK_CLOSED === 'back') await launch()
      const from = now(), at = {}; results.backAt = from
      while (now() - from < 75000) { for (const name of ['person', 'agent', 'stopped']) if (!at[name] && times(tags[name])) at[name] = ((now() - from) / 1000).toFixed(1); await ui.wait(800) }
      out.wentAfterSeconds = at; out.after = await counts(); out.stillWaiting = {}; for (const name of ['person', 'agent', 'reply', 'empty', 'stopped']) out.stillWaiting[name] = await waits(name)
      out.replyPage = (await text('reply')).slice(-500); await open('person'); await shot('3-person-after'); await open('reply'); await shot('3-reply-after')
      await ui.wait(35000); out.later = await counts()
      if (process.env.WALK_NEXT) {
        // What gets a held message going when nothing went by itself: a new message, Pause and Resume, closing and reopening?
        const went = async (seconds) => { const began = now(), seen = {}; while (now() - began < seconds * 1000) { for (const name of ['person', 'agent', 'stopped']) if (!seen[name] && times(tags[name])) seen[name] = ((now() - began) / 1000).toFixed(1); await ui.wait(800) } return { went: seen, times: await counts() } }
        const ways = {
          message: async () => { const next = `${provider}-next-person`; await send('person', next); out.newMessageInPerson = await went(40); out.newMessageArrived = times(next); await open('person'); await shot('4-after-new-message') },
          resume: async () => { await pauseIt(); await ui.wait(2000); await resumeIt(); out.pauseAndResume = await went(25); await open('person'); await shot('4-after-resume') },
          reopen: async () => { await app.close(); app = undefined; await ui.wait(3000); await launch(); out.reopened = await went(60); await open('agent'); await shot('5-agent-after-reopening'); await open('stopped'); await shot('5-stopped-after-reopening') },
        }
        for (const way of process.env.WALK_NEXT.split(',')) await ways[way]()
      }
      return out
    })
    // What the app itself wrote down around the server's return, conversation by conversation.
    try {
      const { DatabaseSync } = await import('node:sqlite'), { readdirSync } = await import('node:fs')
      const data = `${root}/${provider}/data`, copy = `${root}/${provider}/copy.sqlite`, file = readdirSync(data, { recursive: true }).map(String).find((one) => one.endsWith('brobot2.sqlite'))
      await app.close(); app = undefined; cpSync(`${data}/${file}`, copy); for (const end of ['-wal', '-shm']) try { cpSync(`${data}/${file}${end}`, copy + end) } catch {}
      const db = new DatabaseSync(copy), wrote = {}
      for (const name of ['person', 'agent', 'reply', 'stopped', 'empty']) wrote[name] = db.prepare("SELECT type, created_at AS at, substr(payload, 1, 130) AS words FROM events WHERE session_id = ? AND created_at > ? ORDER BY ordinal").all(ui.conv[name], results.lostAt).filter((one) => !/delta/.test(one.type)).map((one) => `${((one.at - results.backAt) / 1000).toFixed(1)} ${one.type} ${one.words.replace(/DO64[^)]*/g, '')}`)
      results.wrote = wrote
    } catch (error) { results.wrote = String(error.stack).slice(0, 400) }
    write('results.json', results)
    throw new Error('only the held messages were asked for')
  }
  if (process.env.WALK_MODE === 'ten') {
    // Ten idle conversations on one small server (b) each hold an agent's message while it is away; all go at once when it is back.
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const memory = () => on('b', `echo $(( $(cat /sys/fs/cgroup/memory.current) / 1048576 )) MB, killed $(grep -w oom_kill /sys/fs/cgroup/memory.events | cut -d' ' -f2), load $(cut -d' ' -f1 /proc/loadavg)`)
    for (const where of ['a', 'b']) await configure(where)
    await begin('a', 'a', tagFor('warm', 'a')); await verifyAnswer('a', 'a', tagFor('warm', 'a'))
    const names = Array.from({ length: 10 }, (_, k) => `t${k + 1}`)
    for (const name of names) { await begin(name, 'b', `${provider}-warm-${name}`); await verifyAnswer('b', name, `${provider}-warm-${name}`) }
    const write = async (round, whom, first) => {
      const by = `${provider}-by-${round}`
      await send('a', by, 0, scripted(by, [...(first ? [first] : []), ...whom.map((name) => `call message_agent ${JSON.stringify({ agent: ui.conv[name], text: `[case:${provider}-${round}-${name}] ${code(`say ${finalFor(`${provider}-${round}-${name}`)}`)}` })}`), `say ${finalFor(by)}`].join(' ;; ')))
      return by
    }
    const answered = (round, stage = 'answer') => receipts().filter((one) => one.marker.startsWith(`${provider}-${round}-`) && one.stage === stage)
    await runCase('ten-at-once', async () => {
      const out = { memoryBefore: memory() }
      let from = now(); await write('alone', ['t1']); await until('one alone', () => answered('alone').length === 1, 60); out.oneAloneSeconds = ((now() - from) / 1000).toFixed(1)
      // Written while everything is paused, so all ten wait; Resume comes while b is away.
      const by = await write('ten', names, 'wait 12'); await until('ten begun', () => seenOnServer(by, 'a', 'started'), 30); out.pause = await pauseIt(); await until('ten written', () => seenOnServer(by, 'a', 'answer'), 90)
      out.cut = on('b', 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
      await until('b is noticed as away', async () => { await open('t1'); return /Disconnected/.test(await windowOf().locator('main').first().innerText()) }, 60)
      out.resume = await resumeIt(); await ui.wait(4000); out.arrivedWhileAway = answered('ten', 'started').length; out.memoryAway = memory()
      out.join = on('b', 'systemctl start ssh.service; systemctl is-active ssh.service'); from = now(); const seen = [], heaviest = []
      while (now() - from < 180000 && answered('ten').length < 10) { const n = answered('ten').length; if (seen.at(-1)?.[1] !== n) seen.push([((now() - from) / 1000).toFixed(1), n]); heaviest.push(memory()); await ui.wait(700) }
      out.answersAfterSeconds = [...seen, [((now() - from) / 1000).toFixed(1), answered('ten').length]]; out.startedPerMessage = names.map((name) => answered('ten', 'started').filter((one) => one.marker.endsWith(`-${name}`)).length)
      const first = Math.min(...answered('ten', 'started').map((one) => one.at)), last = Math.max(...answered('ten').map((one) => one.at)); out.firstStartToLastAnswerSeconds = ((last - first) / 1000).toFixed(1)
      out.memorySeen = heaviest.filter((_, k) => k % 4 === 0).slice(0, 30); out.memoryAfter = memory()
      await ui.wait(4000); out.shown = []; for (const name of names) { await open(name); await ui.wait(700); out.shown.push((await windowOf().locator(byId('transcript')).innerText()).split(finalFor(`${provider}-ten-${name}`)).length - 1) }
      await shot('ten-after'); return out
    })
    throw new Error('only the ten at once were asked for')
  }
  if (process.env.WALK_MODE === 'notice') {
    // The work an agent gave stops while the giver's own server is away: is it told when its server is back?
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const cut = (where) => process.env.WALK_CUT === 'silent' ? silentCut(where) : on(where, 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
    const join = (where) => process.env.WALK_CUT === 'silent' ? silentJoin(where) : on(where, 'systemctl start ssh.service; systemctl is-active ssh.service')
    const text = async (name) => { await open(name); await ui.wait(700); return (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)') }
    const told = async (name) => { const lines = (await text(name)).split('\n').filter((line) => line.includes(`Shelf ${name} ${provider}`) && /not being worked on/.test(line)); return { times: lines.filter((line) => !/^Answer/.test(line.trim())).length, words: lines.map((line) => line.slice(0, 220)) } }
    for (const where of ['a', 'b', 'c']) await configure(where)
    const givers = { there: 'a', open: 'b', closed: 'c' }
    for (const [name, where] of Object.entries(givers)) { await begin(name, where, `${provider}-warm-${name}`); await verifyAnswer(where, name, `${provider}-warm-${name}`) }
    await runCase('notice', async () => {
      const out = {}, a = (await checkpoint()).find((one) => one.name === serverLabel('a'))
      for (const [name, where] of Object.entries(givers)) {
        const give = `${provider}-give-${name}`, child = `${provider}-child-${name}`, title = `Shelf ${name} ${provider}`
        await send(name, give, 0, scripted(give, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`wait 400 ;; say ${finalFor(child)}`)}`, definition_of_done: 'It is counted.', folder: '/home/walk/shelf', connectionId: a.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(give)}`))
        await until(`the child of ${name}`, () => seenOnServer(child, 'a', 'started'), 75); await until('the giver is done', () => seenOnServer(give, where, 'answer'), 40)
        // The giver's own row names the title too ("waiting on …"): the agent's row is the one not known yet.
        const known = new Set(Object.values(ui.conv)), rows = windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: title })
        ui.conv[`child-${name}`] = (await rows.evaluateAll((all) => all.map((one) => one.dataset.cy.slice('open-session-'.length)))).find((id) => !known.has(id))
      }
      await ui.wait(3000); out.close = await windowOf().evaluate((sessionId) => window.api.runtime.close({ sessionId }).then(() => 'closed', (e) => String(e).slice(0, 160)), ui.conv.closed); await ui.wait(2000)
      out.cut = [cut('b'), cut('c')]; await until('b is noticed as away', async () => { await open('open'); await ui.wait(500); return /Disconnected/.test(await windowOf().locator('main').first().innerText()) }, 60)
      out.stops = {}
      for (const name of Object.keys(givers)) { await open(`child-${name}`); await until('a Stop button', async () => (await visible('interrupt-session').count()) > 0, 15).catch(() => {}); out.stops[name] = await ui.press(byId('interrupt-session')); if (out.stops[name] !== 'ok') throw new Error(`no Stop button in the agent of ${name}`); await ui.wait(2500) }
      await shot('1-stopped'); await ui.wait(35000); out.whileAway = {}; for (const name of Object.keys(givers)) out.whileAway[name] = await told(name)
      out.join = [join('b'), join('c')]; await ui.wait(75000); out.back = {}; for (const name of Object.keys(givers)) { out.back[name] = await told(name); await shot(`2-${name}`) }
      await ui.wait(40000); out.later = {}; for (const name of Object.keys(givers)) out.later[name] = (await told(name)).times
      return out
    })
    throw new Error('only the notice was asked for')
  }
  if (process.env.WALK_MODE === 'upgrade') {
    // A server set up under the older version, one conversation idle and one at work there as the person changes to this version.
    await configure('a')
    for (const name of ['idle', 'worker']) { await begin(name, 'a', `${provider}-old-${name}`); await verifyAnswer('a', name, `${provider}-old-${name}`) }
    await shot('1-old-version')
    await runCase('upgrade', async () => {
      const out = { old: results.builtApp }, long = `${provider}-long-over`; await send('worker', long, 45); await until('the long turn', () => seenOnServer(long, 'a', 'started'), 30)
      await app.close(); app = undefined; await ui.wait(2000); build = repo; const from = now(); await launch(); out.now = results.builtApp
      out.connections = (await checkpoint()).map(({ name }) => name)
      const say = `${provider}-idle-goes-on`; await send('idle', say); out.idle = await verifyAnswer('a', 'idle', say); out.idleAnswerAfterSeconds = ((now() - from) / 1000).toFixed(1); await shot('2-idle-goes-on')
      await until('the long turn has ended', () => seenOnServer(long, 'a', 'answer'), 90); out.worker = await verifyAnswer('a', 'worker', long); await shot('3-worker')
      const more = `${provider}-worker-goes-on`; await send('worker', more); out.workerNext = await verifyAnswer('a', 'worker', more)
      await begin('fresh', 'a', `${provider}-fresh`); out.fresh = await verifyAnswer('a', 'fresh', `${provider}-fresh`)
      const tags = [`${provider}-old-idle`, `${provider}-old-worker`, long, say, more, `${provider}-fresh`]; await ui.wait(3000); out.startsPerMessage = Object.fromEntries(tags.map((tag) => [tag, receipts().filter((one) => one.marker === tag && one.stage === 'started').length]))
      await showServer('a'); await ui.wait(1500); out.serverRow = words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel('a') }).first().textContent().catch(() => '')).slice(-160); await shot('4-server-row'); return out
    })
    throw new Error('only the upgrade was asked for')
  }
  if (process.env.WALK_MODE === 'final') {
    // What a person does one after the other with agents on one server (a); b only holds the one that gives work.
    const inside = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const T = (name) => `${provider}-${name}`, stages = (tag, where = 'a') => receipts().filter((one) => one.marker === tag && one.server === where).map((one) => one.stage)
    const talk = async (name) => { await open(name); await ui.wait(1000); return (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)') }
    const say = () => windowOf().evaluate(() => { const shown = (q) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent !== null).map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean); return { header: shown('[data-cy=session-header]')[0]?.replace(/DO64\([^)]*\)/g, '').slice(-170), errors: [...new Set(shown('[data-cy=session-error], [data-cy=notice-error], [data-cy=toast], [role=alertdialog], [data-cy=notice-warn]'))].filter((one) => !/Reconnecting|WebSockets/.test(one)).map((one) => one.slice(0, 260)).slice(-6), box: shown('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in]').map((one) => one.slice(0, 400)), blocked: shown('[data-cy=send-blocked]'), waiting: shown('[data-cy=queued-message]').length } })
    const start = async (name, where = 'a') => { const tag = T(`warm-${name}`); await ui.begin(name, provider, serverLabel(where), scriptFor(tag), { folder: '/home/walk/shelf', answered: 0, picture: false, mode: 'auto' }); if (!ui.conv[name]) throw new Error(`${name} has no row`); await verifyAnswer(where, name, tag) }
    /** Writes as a person does: Send, or Queue while it works; says what became of it. */
    const write = async (name, tag, steps, seconds = 12) => {
      await open(name); const from = now(), text = scripted(tag, steps ?? `say ${finalFor(tag)}`); let did = 'none'
      while (now() - from < seconds * 1000) { await visible('prompt-input').first().fill(text).catch(() => {}); await ui.wait(250); for (const cy of ['send-prompt', 'queue-prompt']) { did = await ui.press(`[data-cy=composer-band] ${byId(cy)}`); if (did === 'ok') { await ui.wait(700); return `${cy} after ${((now() - from) / 1000).toFixed(1)} s` } } await ui.wait(500) }
      const one = await say(); return { notTaken: one.blocked, header: one.header }
    }
    const away = async (name, reopen) => { const out = { cut: silentCut('a') }; if (reopen) { await app.close(); app = undefined; await ui.wait(2000); await launch(); await ui.wait(2000) } else { await open(name); out.noticed = await until('Disconnected', async () => /Disconnected/.test(await ui.header()), 100).then((one) => one.ms, (error) => error.message) } return out }
    const answered = (tag, seconds = 200, where = 'a') => until(`answer to ${tag}`, () => stages(tag, where).includes('answer'), seconds).then((one) => (one.ms / 1000).toFixed(1), (error) => error.message)
    /** How often its model was asked, how often it answered, how often the answer stands in the window. */
    const tally = async (name, tags, where = 'a') => { const text = await talk(name); return Object.fromEntries(tags.map((tag) => { const all = stages(tag, where); return [tag, { asked: all.filter((one) => one === 'started').length, answered: all.filter((one) => one === 'answer').length, shown: text.split(finalFor(tag)).length - 1 }] })) }
    const appLog = () => { try { return readFileSync(join(root, provider, 'data', 'logs', 'brocrew.log'), 'utf8').split('\n').filter((line) => /warn|error/i.test(line)).map((line) => line.replace(/^\S+\s*/, '').replace(/sess_[\w-]+|[0-9a-f]{8}-[\w-]+/g, '…').slice(0, 170)) } catch (error) { return [String(error).slice(0, 80)] } }
    const counted = (lines) => Object.entries(lines.reduce((all, one) => ({ ...all, [one]: (all[one] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 25)
    await configure('a'); if (process.env.WALK_ONLY_CASES !== '11') await configure('b')

    const emergency = async (name, reopen) => {
      const out = {}, old = T(`${name}-old`), next = T(`${name}-next`); await start(name)
      await write(name, old, `run sleep 333 ;; say ${finalFor(old)}`); await until('its command runs', () => Number(inside('a', 'pgrep -c -u walk -x sleep || true')) > 0, 60); await ui.wait(1500)
      Object.assign(out, await away(name, reopen)); await open(name); await ui.wait(1500); out.before = await say(); await shot(`${name}-1-away`)
      out.menu = await ui.press(byId('pause-more')); await ui.wait(500); out.emergency = [await ui.press(byId('emergency-stop')), (await ui.wait(500), await ui.words(byId('emergency-stop'))), await ui.press(byId('emergency-stop'))]; await ui.wait(2500); out.after = await say(); out.button = await ui.words(byId('pause')); await shot(`${name}-2-emergency`)
      out.resume = await ui.press(byId('pause')); await ui.wait(2500); out.resumed = await say(); out.wrote = await write(name, next); await ui.wait(1500); out.whileAway = await say(); await shot(`${name}-3-written`)
      out.commandWhileAway = inside('a', 'pgrep -c -u walk -x sleep || true'); out.join = silentJoin('a').slice(0, 5); const back = now()
      if (typeof out.wrote !== 'string') out.wroteAfter = await write(name, next, undefined, 90)
      out.answeredAfter = await answered(next); out.sinceBack = ((now() - back) / 1000).toFixed(1); out.commandsLeft = await until('the command is gone', () => Number(inside('a', 'pgrep -c -u walk -x sleep || true')) === 0, 60).then((one) => `gone after ${(one.ms / 1000).toFixed(1)} s more`, (error) => error.message)
      await ui.wait(8000); out.old = stages(old); out.tally = await tally(name, [old, next]); out.end = (await talk(name)).slice(-900); out.last = await say(); await shot(`${name}-4-end`); return out
    }
    const only = (process.env.WALK_ONLY_CASES ?? '').split(' ').filter(Boolean), one = async (label, run) => { if (only.length && !only.includes(label.split('-')[0])) return; if (/Paused/.test(await ui.words(byId('pause')))) { await ui.press(byId('pause')); await ui.wait(1500) } await runCase(label, run); if (Object.keys(dropped).length && results.cases[label]?.error) try { silentJoin('a') } catch {} }
    if (process.env.WALK_PART !== 'hour') {
      await one('1-emergency-stop-while-away', () => emergency('halt', false))
      await one('1b-the-same-with-BroCrew-reopened', () => emergency('haltagain', true))
      // The quick way: everything is pressed and written before BroCrew has noticed that the link is dead.
      await one('1c-quick-before-the-link-is-noticed', async () => {
        const out = {}, name = 'quick', old = T('quick-old'), next = T('quick-next'), more = T('quick-more'); await start(name)
        await write(name, old, `run sleep 333 ;; say ${finalFor(old)}`); await until('its command runs', () => Number(inside('a', 'pgrep -c -u walk -x sleep || true')) > 0, 60); await ui.wait(1500); await open(name)
        out.cut = silentCut('a'); const from = now(), at = () => ((now() - from) / 1000).toFixed(1); await ui.press(byId('pause-more')); await ui.wait(400); out.emergency = [await ui.press(byId('emergency-stop')), (await ui.wait(400), await ui.press(byId('emergency-stop'))), at()]; await ui.wait(1500); out.button = await ui.words(byId('pause')); out.afterEmergency = await say()
        out.paused = await until('Paused', async () => /Paused/.test(await ui.words(byId('pause'))), 40).then(() => at(), (error) => error.message); out.resume = [await ui.press(byId('pause')), at()]; await ui.wait(700); out.wrote = [await write(name, next), at()]; await shot('quick-1-written'); out.seen = []; let last = ''
        while (now() - from < 100000) { const one = await say(), row = (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)').slice(-420), flat = JSON.stringify([one, row.replace(/\d+s/g, '')]); if (flat !== last) out.seen.push([at(), one, row]); last = flat; await ui.wait(1000) }
        await shot('quick-2-away'); out.join = [silentJoin('a').slice(0, 5), at()]; out.answered = await answered(next, 120); await ui.wait(5000); out.stages = [stages(old), stages(next)]; out.back = await say(); out.page = (await talk(name)).slice(-900); await shot('quick-3-back')
        out.commandsLeft = inside('a', 'pgrep -c -u walk -x sleep || true'); out.more = await write(name, more, undefined, 60); out.moreAnswered = await answered(more, 120); await ui.wait(6000); out.tally = await tally(name, [old, next, more]); out.end = (await talk(name)).slice(-900); await shot('quick-4-end'); return out
      })
      await one('2-two-messages-around-a-quit', async () => {
        const out = {}, name = 'order', turn = T('order-turn'), first = T('order-first'), second = T('order-second'); await start(name)
        await write(name, turn, `wait 100 ;; say ${finalFor(turn)}`); await until('the turn', () => stages(turn).includes('started'), 30); out.first = await write(name, first); await ui.wait(1000)
        Object.assign(out, await away(name, true)); await open(name); await ui.wait(2000); out.shows = await say(); await shot('order-1-reopened'); out.second = await write(name, second); await ui.wait(1000); await shot('order-2-written')
        out.join = silentJoin('a').slice(0, 5); if (typeof out.second !== 'string') out.secondAfter = await write(name, second, undefined, 90)
        for (const tag of [turn, first, second]) out[`answered ${tag}`] = await answered(tag)
        await ui.wait(8000); out.order = receipts().filter((one) => [turn, first, second].includes(one.marker) && one.stage === 'started').map((one) => one.marker); const text = await talk(name); out.inTheWindow = [turn, first, second].map((tag) => [tag, text.indexOf(finalFor(tag))]).sort((a, b) => a[1] - b[1]).map(([tag]) => tag)
        out.tally = await tally(name, [turn, first, second]); out.last = await say(); await shot('order-3-end'); return out
      })
      await one('3-the-sign-in-runs-out-in-a-turn', async () => {
        const out = {}, name = 'signin', turn = T('signin-turn'), during = T('signin-during'), later = T('signin-later'), beside = T('signin-beside'); await start(name); await start('beside')
        await write(name, turn, `run echo one >> /home/walk/shelf/${turn} ;; wait 8 ;; run echo two >> /home/walk/shelf/${turn} ;; say ${finalFor(turn)}`)
        // Only whether and when it was saved, and whether the program there says somebody is signed in.
        const saved = () => inside('a', `stat -c '%s bytes, changed %y' /home/walk/${provider === 'claude' ? '.claude/.credentials.json' : '.brocrew/codex-home/auth.json'} 2>/dev/null || echo 'no file'`) + (provider === 'claude' ? ', ' + inside('a', `runuser -u walk -- env HOME=/home/walk /home/walk/.local/bin/claude --setting-sources= auth status 2>&1 | grep -o '"loggedIn": *[a-z]*'`) : ''); out.savedBefore = saved()
        await until('its first command', () => inside('a', `cat /home/walk/shelf/${turn} 2>/dev/null`) === 'one', 60); inside('a', `echo 2 > /var/lib/walk/valid-${provider}`); const ended = now()
        await until('something is said', async () => { await open(name); const one = await say(); return one.box.length > 0 || one.errors.length > 0 }, 200).then((one) => { out.saidAfter = (one.ms / 1000).toFixed(1) }, (error) => { out.saidAfter = error.message }); await ui.wait(15000)
        out.says = await say(); out.talk = (await talk(name)).slice(-700); await shot('signin-1-refused'); await showServer('a'); await ui.wait(4000); out.row = words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel('a') }).first().textContent().catch(() => '')).slice(-90); out.settings = [await ui.words(byId('server-line')), await ui.words(byId('server-command'))]; await shot('signin-2-settings')
        out.savedAfterRefusal = saved()
        out.during = await write(name, during); await ui.wait(12000); out.saysDuring = await say(); await shot('signin-3-written'); out.refusals = inside('a', `grep -c 'REFUSED ${provider}' /var/log/walk-model.log || true`)
        out.signedIn = inside('a', `bash /opt/walk/sign-in-made-up.sh ${provider} 2`); const good = now(), requests = () => receipts().filter((one) => one.server === 'a' && one.stage === 'started').length; const before = requests()
        await showServer('a'); out.check = await ui.pressWords('Check again', ui.card(provider)); await ui.wait(8000); out.rowAfter = words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel('a') }).first().textContent().catch(() => '')).slice(-90)
        await ui.wait(45000); out.byItself = { requests: requests() - before, turn: stages(turn), during: stages(during) }; await open(name); out.saysAfter = await say(); await shot('signin-4-signed-in')
        out.later = await write(name, later, undefined, 60); out.laterAnswered = await answered(later); out.beside = await write('beside', beside, undefined, 60); out.besideAnswered = await answered(beside); await ui.wait(10000)
        out.commands = inside('a', `cat /home/walk/shelf/${turn}`).split('\n'); out.tally = { ...(await tally(name, [turn, during, later])), ...(await tally('beside', [beside])) }; out.refusalsInAll = inside('a', `grep -c 'REFUSED ${provider}' /var/log/walk-model.log || true`); out.afterSignIn = inside('a', `grep 'REFUSED ${provider}' /var/log/walk-model.log | tail -3`); out.last = await say(); out.end = (await talk(name)).slice(-900); out.seconds = [((good - ended) / 1000).toFixed(0)]; await shot('signin-5-end'); return out
      })
      await one('4-given-work-stopped-while-away', async () => {
        const out = {}, title = `Count ${provider}`, give = T('give'), child = T('child'), a = (await checkpoint()).find((one) => one.name === serverLabel('a')); await start('giver', 'b')
        await write('giver', give, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`wait 500 ;; say ${finalFor(child)}`)}`, definition_of_done: 'It is counted.', folder: '/home/walk/shelf', connectionId: a.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(give)}`)
        await until('the agent has begun', () => stages(child).includes('started'), 90); out.gave = await answered(give, 40, 'b'); const known = new Set(Object.values(ui.conv)), rows = windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: title })
        ui.conv.child = (await rows.evaluateAll((all) => all.map((one) => one.dataset.cy.slice('open-session-'.length)))).find((id) => !known.has(id)); if (!ui.conv.child) throw new Error('the agent has no row')
        const heard = async () => (await talk('giver')).split('\n').filter((line) => line.includes(title) && /not being worked on|couldn't run|cut off|stopped/.test(line) && !/^Answer/.test(line.trim())).map((line) => line.slice(0, 300))
        Object.assign(out, await away('child', false)); await open('child'); out.stop = await ui.press(byId('interrupt-session')); await ui.wait(2500); out.stopped = await say(); await ui.wait(15000); out.heardWhileAway = await heard(); out.join = silentJoin('a').slice(0, 5)
        await ui.wait(60000); out.heard = await heard(); await ui.wait(40000); out.heardLater = await heard(); out.child = stages(child); out.childSays = (await talk('child')).slice(-300); await shot('given-1-child'); await open('giver'); await shot('given-2-giver'); return out
      })
      await one('8-a-message-waits-for-its-sign-in', async () => {
        const out = {}, name = 'waits', first = T('waits-first'), later = T('waits-later'), file = `/home/walk/${provider === 'claude' ? '.claude/.credentials.json' : '.brocrew/codex-home/auth.json'}`, box = byId('pane-server-sign-in'); await start(name)
        // BroCrew is closed; the server begins anew and nobody is signed in there any more.
        await app.close(); app = undefined; await ui.wait(2000); out.ended = inside('a', `rm -f ${file}; echo 8 > /var/lib/walk/valid-${provider}; pkill -9 -u walk; sleep 2; ps -u walk -o comm= | sort | uniq -c | tr '\\n' ';'`); await launch(); await ui.wait(4000)
        await open(name); await ui.wait(4000); out.opened = await say(); out.first = await write(name, first); await ui.wait(25000); out.says = await say(); out.box = await ui.words(box); out.talk = (await talk(name)).slice(-600); await shot('waits-1-written')
        await ui.providers(provider); await ui.wait(3000); await open(name); await ui.wait(6000); out.cameBack = { ...(await say()), box: await ui.words(box) }; out.tooEarly = [await ui.pressWords('Check again', box), (await ui.wait(10000), await ui.words(box)), stages(first)]
        out.signedIn = inside('a', `bash /opt/walk/sign-in-made-up.sh ${provider} 8`); out.check = await ui.pressWords('Check again', box); const from = now(); out.byItself = await answered(first, 90); out.after = ((now() - from) / 1000).toFixed(1); await ui.wait(12000); out.afterCheck = { ...(await say()), box: await ui.words(box) }; out.talkAfter = (await talk(name)).slice(-600); await shot('waits-2-gone')
        out.later = await write(name, later, undefined, 60); out.laterAnswered = await answered(later, 90); await ui.wait(8000); out.tally = await tally(name, [first, later]); out.last = await say(); out.end = (await talk(name)).slice(-700); await shot('waits-3-end'); return out
      })
      await one('9-another-agents-message-waits', async () => {
        const out = {}, name = 'waits', first = T('waits-first'), later = T('waits-later'), tell = T('tell'), file = `/home/walk/${provider === 'claude' ? '.claude/.credentials.json' : '.brocrew/codex-home/auth.json'}`, box = byId('pane-server-sign-in'); await start(name); await open(name); const address = /Conversation (W[\d.]+)/.exec(await ui.header())?.[1]; out.address = address; await start('teller', 'b')
        await app.close(); app = undefined; await ui.wait(2000); out.ended = inside('a', `rm -f ${file}; echo 9 > /var/lib/walk/valid-${provider}; pkill -9 -u walk; sleep 2; ps -u walk -o comm= | sort | uniq -c | tr '\\n' ';'`); await launch(); await ui.wait(5000)
        out.told = await write('teller', tell, `call message_agent ${JSON.stringify({ agent: address, text: scriptFor(first) })} ;; say ${finalFor(tell)}`); out.tellerAnswered = await answered(tell, 90, 'b'); out.tellerSays = (await talk('teller')).slice(-500); await ui.wait(15000)
        await open(name); await ui.wait(8000); out.says = await say(); out.box = await ui.words(box); out.talk = (await talk(name)).slice(-700); await shot('told-1-waits'); out.tooEarly = [await ui.pressWords('Check again', box), (await ui.wait(10000), (await ui.words(box)).slice(0, 60)), stages(first)]
        out.signedIn = inside('a', `bash /opt/walk/sign-in-made-up.sh ${provider} 9`); out.check = await ui.pressWords('Check again', box); const from = now(); out.byItself = await answered(first, 90); out.after = ((now() - from) / 1000).toFixed(1); await ui.wait(12000); out.afterCheck = { ...(await say()), box: await ui.words(box) }; out.talkAfter = (await talk(name)).slice(-700); await shot('told-2-gone')
        out.later = await write(name, later, undefined, 60); out.laterAnswered = await answered(later, 90); await ui.wait(8000); out.tally = await tally(name, [first, later]); out.last = await say(); await shot('told-3-end'); return out
      })
      await one('11-one-server-sign-in-instruction', async () => {
        const out = {}, name = 'one-sign-in', turn = T('one-sign-in-cut')
        const file = `/home/walk/${provider === 'claude' ? '.claude/.credentials.json' : '.brocrew/codex-home/auth.json'}`
        await start(name)
        await write(name, turn, `run echo staged > /home/walk/shelf/${turn} && sleep 10 ;; say ${finalFor(turn)}`)
        await until('the first command in the turn', () => inside('a', `cat /home/walk/shelf/${turn} 2>/dev/null`) === 'staged', 60)
        inside('a', `echo 2 > /var/lib/walk/valid-${provider}`)
        await until('a refused turn', async () => {
          await open(name)
          const seen = await say()
          return seen.box.length > 0 || seen.errors.some(line => /sign-in.*refused/i.test(line))
        }, 95)
        out.firstRefusal = await say()
        await shot('one-sign-in-initial-refusal')
        if (out.firstRefusal.box.length === 0) {
          // Both programs can retain a rejected sign-in locally. Stage an absent sign-in separately.
          inside('a', `rm -f ${file}`)
          await showServer('a')
          await ui.press(byId('server-check'))
          await until('provider settings show a server sign-in command', async () =>
            /ssh -t/.test(await ui.words(byId('server-command'))), 65)
          await open(name)
        }
        await until('the conversation offers the same command', async () =>
          (await say()).box.length > 0, 65)
        out.afterRefusal = await say()
        out.conversation = await talk(name)
        const pane = windowOf().locator(byId('pane-server-sign-in'))
        out.boxLine = await pane.locator(byId('server-line')).textContent()
        out.boxCommands = await pane.locator(byId('server-command')).count()
        await shot('one-sign-in-conversation')
        await showServer('a')
        await ui.wait(2000)
        out.afterRefusalSettings = [await ui.words(byId('server-line')), await ui.words(byId('server-command'))]
        await shot('one-sign-in-settings')
        const turnsBefore = receipts().filter(one => one.server === 'a' && one.stage === 'started').length
        out.signedIn = inside('a', `bash /opt/walk/sign-in-made-up.sh ${provider} 2`)
        out.checkSignedIn = await ui.press(byId('server-check'))
        await until('the replacement sign-in is ready', async () => {
          out.afterSignIn = await ui.words(row)
          return /\bReady\b/.test(out.afterSignIn)
        }, 65)
        inside('a', `rm -f ${file}`)
        out.checkSignedOut = await ui.press(byId('server-check'))
        await until('the signed-out server supplies a command', async () =>
          /sign|refus/i.test(await ui.words(byId('server-line'))), 40)
        out.afterSignOut = [await ui.words(byId('server-line')), await ui.words(byId('server-command'))]
        out.turnsBetween = receipts().filter(one => one.server === 'a' && one.stage === 'started').length - turnsBefore
        await shot('one-sign-in-after-sign-out')
        const absent = provider === 'claude'
          ? 'Not signed in on this server.'
          : 'Not signed in for BroCrew on this server.'
        if (!(out.boxLine === absent || out.boxLine === 'The sign-in on this server was refused.') ||
            out.boxCommands !== 1 || out.conversation.includes('Settings → Providers shows how to sign in.') ||
            out.afterSignOut[0] !== absent || out.turnsBetween !== 0) {
          out.failure = 'The sign-in presentation or the no-turn condition differed.'
        }
        return out
      })
      await one('7-nobody-is-signed-in', async () => {
        const out = {}, name = 'nobody', first = T('nobody-first'), later = T('nobody-later'), file = `/home/walk/${provider === 'claude' ? '.claude/.credentials.json' : '.brocrew/codex-home/auth.json'}`, box = byId('pane-server-sign-in'); await start(name); await start('nobodytwo')
        inside('a', `rm -f ${file}; echo 7 > /var/lib/walk/valid-${provider}`); out.file = inside('a', `ls ${file} 2>/dev/null || echo 'no file'`); await ui.wait(1500)
        out.first = await write(name, first); await ui.wait(20000); out.says = await say(); out.box = await ui.words(box); out.field = (await visible('prompt-input').first().inputValue().catch(() => '')).slice(0, 40); out.talk = (await talk(name)).slice(-500); await shot('nobody-1-written')
        await showServer('a'); await ui.wait(5000); out.settings = [await ui.words(byId('server-line')), await ui.words(byId('server-command'))]; await shot('nobody-2-settings'); await open('nobodytwo'); await ui.wait(6000); out.untouched = await say(); await open(name); await ui.wait(6000); out.cameBack = { ...(await say()), box: await ui.words(box) }; await shot('nobody-3-came-back')
        const early = await ui.pressWords('Check again', box); await ui.wait(9000); out.checkedTooEarly = [early, await ui.words(box)]
        out.signedIn = inside('a', `bash /opt/walk/sign-in-made-up.sh ${provider} 7`); out.check = await ui.pressWords('Check again', box); await ui.wait(30000); out.byItself = stages(first); out.afterCheck = { ...(await say()), box: await ui.words(box) }; await shot('nobody-4-checked')
        out.later = await write(name, later, undefined, 60); out.laterAnswered = await answered(later, 90); await ui.wait(10000); out.tally = await tally(name, [first, later]); out.last = { ...(await say()), box: await ui.words(box) }; out.end = (await talk(name)).slice(-900); await shot('nobody-5-end'); return out
      })
      // A message pressed in the minute before a silent cut is noticed, in a conversation that is idle.
      await one('6-sent-into-a-dead-link', async () => {
        const out = {}, name = 'deadlink', tag = T('deadlink-first'), again = T('deadlink-again'); await start(name); out.cut = silentCut('a'); const from = now(), at = () => ((now() - from) / 1000).toFixed(1); await ui.wait(1500)
        await open(name); await visible('prompt-input').first().fill(scriptFor(tag)); out.sent = [await ui.press(`[data-cy=composer-band] ${byId('send-prompt')}`), at()]; out.seen = []; let last = ''
        while (now() - from < 95000) { const box = (await visible('prompt-input').first().inputValue().catch(() => '')).slice(0, 40), text = (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)').slice(-160), seen = { ...(await say()), box_now: box, text }, flat = JSON.stringify(seen); if (flat !== last) out.seen.push([at(), seen]); last = flat; await ui.wait(1000) }
        await shot('dead-1-away'); out.join = silentJoin('a').slice(0, 5); await ui.wait(45000); out.back = { ...(await say()), box: (await visible('prompt-input').first().inputValue().catch(() => '')).slice(0, 40) }; await shot('dead-2-back'); out.byItself = stages(tag)
        if (!out.byItself.length) { out.pressedAgain = await ui.press(`[data-cy=composer-band] ${byId('send-prompt')}`); out.answered = await answered(tag, 60) } out.again = await write(name, again, undefined, 40); await answered(again, 60); await ui.wait(5000); out.tally = await tally(name, [tag, again]); await shot('dead-3-end'); return out
      })
      results.appLog = counted(appLog()); throw new Error('only these cases were asked for')
    }
    await runCase('5-half-an-hour', async () => {
      const out = { odd: [], blocked: [] }, minutes = Number(process.env.WALK_MINUTES ?? 30), names = ['one', 'two', 'three', 'four'], tags = Object.fromEntries(names.map((name) => [name, []])); for (const name of names) await start(name)
      const from = now(), at = () => Number(((now() - from) / 60000).toFixed(1)), memory = () => { try { return execFileSync('bash', ['-c', "ps -eo rss=,comm= | awk '/electron/{s+=$1}END{print int(s/1024)}'"], { encoding: 'utf8' }).trim() } catch { return '?' } }; let n = 0, cut = null, joined = null, last = ''; out.memory = [memory()]
      const kinds = [(tag) => `say ${finalFor(tag)}`, (tag) => `run echo ${tag} >> /home/walk/shelf/all ;; say ${finalFor(tag)}`, (tag) => `wait 25 ;; run echo ${tag} >> /home/walk/shelf/all ;; say ${finalFor(tag)}`, (tag) => `run sleep 20 ;; wait 10 ;; say ${finalFor(tag)}`]
      while (at() < minutes) {
        if (cut === null && at() >= minutes / 3) { silentCut('a'); cut = at() } if (cut !== null && joined === null && at() >= cut + 4) { silentJoin('a'); joined = at() }
        const name = names[n % names.length], kind = n % kinds.length, tag = T(`hour-${name}-${n}`), did = await write(name, tag, kinds[(kind + Math.floor(n / 4)) % 4](tag), 6); n += 1
        if (typeof did === 'string') tags[name].push(tag); else out.blocked.push([at(), name, did.notTaken])
        const one = await say(), flat = JSON.stringify([name, one.errors, one.box]); if ((one.errors.length || one.box.length) && flat !== last) { out.odd.push([at(), name, one.errors, one.box]); if (out.odd.length < 12) await shot(`hour-odd-${out.odd.length}`) } last = flat
        if (n % 20 === 0) out.memory.push(memory()); await ui.wait(9000)
      }
      if (joined === null) { silentJoin('a'); joined = at() }
      out.cut = cut; out.joined = joined; out.sent = Object.fromEntries(names.map((name) => [name, tags[name].length])); out.waited = []
      for (const name of names) for (const tag of tags[name]) if (!stages(tag).includes('answer')) out.waited.push([tag, await answered(tag, 180)])
      await ui.wait(10000); out.wrong = []; for (const name of names) { const all = await tally(name, tags[name]); out.wrong.push(...Object.entries(all).filter(([, one]) => one.answered !== 1 || one.shown !== 1).map(([tag, one]) => [tag, one])); const order = receipts().filter((one) => tags[name].includes(one.marker) && one.stage === 'answer').map((one) => one.marker); if (JSON.stringify(order) !== JSON.stringify(tags[name])) out.wrong.push([name, 'another order', order.filter((tag, i) => tag !== tags[name][i]).slice(0, 5)]) ; await shot(`hour-${name}`) }
      const lines = inside('a', 'cat /home/walk/shelf/all').split('\n'); out.commandsTwice = lines.filter((line, i) => lines.indexOf(line) !== i); out.commandsRun = lines.length; out.programs = inside('a', 'ps -u walk -o comm= | sort | uniq -c | tr "\\n" ";"'); out.memory.push(memory()); out.minutes = at(); return out
    })
    results.appLog = counted(appLog()); throw new Error('only the half hour was asked for')
  }
  if (process.env.WALK_MODE === 'stops') {
    const inside = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const page = async (name) => { await open(name); await ui.wait(900); return (await windowOf().locator('main').first().innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)') }
    const said = async () => (await windowOf().evaluate(() => [...document.querySelectorAll('[role=alert], [role=status], [data-cy*=toast], [data-cy*=error], [data-cy*=notice]')].filter((e) => e.offsetParent && e.innerText.trim()).map((e) => `${e.dataset.cy ?? e.getAttribute('role')}: ${e.innerText.replace(/\s+/g, ' ').trim().slice(0, 240)}`)))
    const stages = (tag, where) => receipts().filter((one) => one.marker === tag && one.server === where).map((one) => one.stage)
    await configure('a'); await configure('b')
    // 1. A message that says stop waits behind a turn; BroCrew is reopened while the server is away, and "Stop now" is pressed under it.
    if (!process.env.WALK_REOPEN) await runCase('1-stop-under-a-waiting-message', async () => {
      const out = {}, tag = `${provider}-held-long`; await begin('held', 'b', `${provider}-warm-held`); await verifyAnswer('b', 'held', `${provider}-warm-held`)
      await send('held', tag, 0, scripted(tag, `wait 170 ;; run echo went-on ;; say ${finalFor(tag)}`)); await until('the long turn', () => seenOnServer(tag, 'b', 'started'), 30)
      await visible('prompt-input').first().fill('stop'); await ui.wait(300); out.queued = await ui.press(byId('queue-prompt')); await until('the message waits', async () => (await visible('stop-queued').count()) > 0, 20); await shot('1-waits')
      out.cut = silentCut('b'); await app.close(); app = undefined; await ui.wait(2000); await launch(); await open('held'); await until('its row is there', async () => (await visible('stop-queued').count()) > 0, 40); await ui.wait(1500); await shot('1-reopened')
      out.before = (await page('held')).slice(-500); out.pressed = await ui.press(byId('stop-queued')); out.says = []; let last = ''
      for (let n = 0; n < 20; n++) { const now_ = JSON.stringify(await said()); if (now_ !== last) out.says.push([n / 2, JSON.parse(now_)]); last = now_; if (n === 3) await shot('1-pressed'); await ui.wait(500) }
      out.header = await ui.header(); out.after = (await page('held')).slice(-700)
      out.join = silentJoin('b'); await ui.wait(60000); out.stagesAfterAMinute = stages(tag, 'b'); out.headerBack = await ui.header(); await until('the turn is over', () => stages(tag, 'b').some((one) => one === 'answer' || one === 'caller-left'), 200).catch((error) => { out.over = error.message })
      await ui.wait(6000); out.stages = stages(tag, 'b'); out.end = (await page('held')).slice(-700); await shot('1-end'); return out
    })
    // 2. A person stops an agent whose server is away, and that server loses the turn: what does the one that gave the work read?
    await runCase('2-stopped-then-lost', async () => {
      const out = {}, title = `Count ${provider}`, give = `${provider}-give`, child = `${provider}-child`, b = (await checkpoint()).find((one) => one.name === serverLabel('b'))
      await begin('giver', 'a', `${provider}-warm-giver`); await verifyAnswer('a', 'giver', `${provider}-warm-giver`)
      await send('giver', give, 0, scripted(give, `call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title, conversation_title: title, brief: `[case:${child}] ${code(`wait 500 ;; say ${finalFor(child)}`)}`, definition_of_done: 'It is counted.', folder: '/home/walk/shelf', connectionId: b.id, model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra' })} ;; say ${finalFor(give)}`))
      await until('the agent has begun', () => seenOnServer(child, 'b', 'started'), 75); await until('the giver is done', () => seenOnServer(give, 'a', 'answer'), 40)
      const known = new Set(Object.values(ui.conv)), rows = windowOf().locator('[data-cy^="open-session-"]').filter({ hasText: title })
      ui.conv.child = (await rows.evaluateAll((all) => all.map((one) => one.dataset.cy.slice('open-session-'.length)))).find((id) => !known.has(id)); if (!ui.conv.child) throw new Error('the agent has no row')
      out.cut = silentCut('b'); if (process.env.WALK_REOPEN) { await app.close(); app = undefined; await ui.wait(2000); await launch() }
      await open('child'); out.noticed = await until('Disconnected', async () => /Disconnected/.test(await ui.header()), 100).then((one) => one.ms)
      out.stop = await ui.press(byId('interrupt-session')); await ui.wait(2500); out.headerStopped = await ui.header(); await shot('2-stopped'); out.giverWhileAway = (await page('giver')).slice(-500)
      out.lost = inside('b', `pkill -9 -u walk -x ${provider}; pkill -9 -u walk -f 'server.mjs [s]erve'; sleep 3; pgrep -u walk -f 'server.mjs [s]erve' | wc -l`)
      out.join = silentJoin('b'); out.giver = []; let last = ''; const from = now()
      while (now() - from < 90000) { const text = (await page('giver')).split('\n').filter((line) => line.includes(title) || /stopped|unexpectedly|not being worked on/.test(line)).map((line) => line.slice(0, 400)); if (JSON.stringify(text) !== last) out.giver.push([Math.round((now() - from) / 1000), text]); last = JSON.stringify(text); await ui.wait(4000) }
      out.giverEnd = (await page('giver')).slice(-1500); await shot('2-giver'); out.child = (await page('child')).slice(-700); await shot('2-child'); return out
    })
    throw new Error('only the stops were asked for')
  }
  if (process.env.WALK_MODE === 'away-words') {
    // What a conversation says of itself while its server is away: one idle, one at work as the link went. First after BroCrew was reopened, then with BroCrew open.
    await configure('a')
    for (const name of ['idle', 'worker']) { await begin(name, 'a', `${provider}-old-${name}`); await verifyAnswer('a', name, `${provider}-old-${name}`) }
    const look = () => windowOf().evaluate(() => {
      const shown = (cy) => [...document.querySelectorAll(`[data-cy^="${cy}"]`)].find((e) => e.offsetParent !== null), flat = (e) => e?.innerText.replace(/\s+/g, ' ').trim() ?? ''
      const header = flat(shown('session-header')).replace(/^.*Task W[\d.]+/, ''), stop = shown('interrupt-session')
      return { header, box: shown('prompt-input')?.placeholder ?? '', blocked: flat(shown('send-blocked')), stop: Boolean(stop && !stop.disabled), panel: flat(shown('agent-state') ?? shown('agent-word')) }
    })
    const watch = async (seconds, stage) => {
      const from = now(), last = {}, seen = { idle: [], worker: [] }
      while (now() - from < seconds * 1000) for (const name of ['idle', 'worker']) {
        await open(name); await ui.wait(900); const one = await look(), flat = JSON.stringify(one)
        if (flat !== last[name]) { seen[name].push([((now() - from) / 1000).toFixed(1), one]); if (seen[name].length < 4) await shot(`${stage}-${name}-${seen[name].length}`) }
        last[name] = flat
      }
      return seen
    }
    const round = async (stage, again) => {
      const out = {}, long = `${provider}-long-${stage}`; await send('worker', long, 150); await until('the long turn', () => seenOnServer(long, 'a', 'started'), 30); await open('idle')
      out.cut = silentCut('a')
      if (again) { await app.close(); app = undefined; await ui.wait(2000); await launch() } else {
        out.noticed = await until('Disconnected', async () => /Disconnected/.test(await ui.header()), 80).then((one) => one.ms, (error) => error.message)
        out.wall = wall('-S').split('\n').filter((line) => /DROP/.test(line)); out.links = execFileSync('bash', ['-c', "ss -Htno state established '( dport = :22 or sport = :22 )'; ps -eo pid,etimes,comm | grep ' ssh$'; true"], { encoding: 'utf8' }).split('\n')
      }
      out.seen = await watch(75, stage); out.join = silentJoin('a'); out.back = await watch(20, `${stage}-back`)
      await until('the long turn has ended', () => seenOnServer(long, 'a', 'answer'), 150); out.long = (await verifyAnswer('a', 'worker', long)).displayed
      const more = `${provider}-idle-${stage}`; await send('idle', more); out.idle = (await verifyAnswer('a', 'idle', more)).displayed; out.asked = [long, more].map((tag) => receipts().filter((one) => one.marker === tag && one.stage === 'started').length); return out
    }
    if (!process.env.WALK_REOPENED_FIRST) await runCase('open', () => round('open', false))
    await runCase('reopened', () => round('reopened', true))
    await runCase('open-again', () => round('again', false))
    throw new Error('only the words were asked for')
  }
  if (process.env.WALK_MODE === 'three') {
    // Three servers set up under an older version, then this version is started on the same data: every server gets its new program.
    // WALK_ARM: plain (an agent at work on each), hard (the same; b is slow and c is away until later), quiet (nobody at work).
    const arm = process.env.WALK_ARM, first = provider, both = process.env.WALK_BOTH === '1'
    const people = (both ? ['claude', 'codex'] : [first]).flatMap((p) => servers.map((where) => ({ p, where })))
    const as = async (p, run) => { provider = p; try { return await run() } finally { provider = first } }
    const kinds = ['idle', 'worker'], nameOf = (one, kind) => `${one.p}-${kind}-${one.where}`, tagOf = (one, what) => `${one.p}-${what}-${one.where}`
    const watcher = `last=x; while :; do s=""; for p in $(pgrep -u walk -f 'server.mjs [s]erve'); do f=$(tr '\\0' '\\n' < /proc/$p/cmdline 2>/dev/null | grep 'server.mjs$' | head -1); [ -n "$f" ] || continue; d=$(dirname "$f"); s="$s $(basename "$d" | tail -c 7):$p:$(sha256sum "$f" 2>/dev/null | cut -c1-8)"; done; [ "$s" = "$last" ] || echo "$(date +%s%3N)$s"; last=$s; sleep 0.4; done`
    for (const where of servers) docker('exec', '-d', serverName(where), 'bash', '-c', `(${watcher}) > /var/log/programs.log 2>&1`)
    let from = now(); const at = (time = now()) => Number(((time - from) / 1000).toFixed(1))
    const programs = () => Object.fromEntries(servers.map((where) => [where, docker('exec', serverName(where), 'cat', '/var/log/programs.log').trim().split('\n').map((line) => { const [time, ...rest] = line.split(' '); return [at(Number(time)), rest.join(' ') || 'none running'] })]))
    const look = () => windowOf().evaluate(() => {
      const shown = (cy) => [...document.querySelectorAll(`[data-cy=${cy}]`)].find((e) => e.offsetParent !== null), send = shown('send-prompt') ?? shown('queue-prompt')
      return { off: /Disconnected/.test(document.querySelector('main').innerText), blocked: shown('send-blocked')?.innerText ?? '', send: Boolean(send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') }
    })
    const page = () => windowOf().locator(byId('transcript')).innerText()
    /** Writes until Send takes it, and says when it was pressed and when the answer was in the window. */
    const goOn = async (one, kind, what, seconds = 200) => {
      const name = nameOf(one, kind), tag = tagOf(one, what), began = now()
      await open(name); await visible('prompt-input').first().fill(scriptFor(tag), { timeout: 10000 })
      await until(`Send in ${name}`, async () => { const did = await ui.press(byId('send-prompt')); if (did === 'ok') return true; await visible('prompt-input').first().fill(scriptFor(tag)).catch(() => {}); return false }, seconds)
      const pressed = now(); await until(`answer in ${name}`, async () => (await page()).includes(finalFor(tag)), seconds)
      return { sendTakenAfter: Number(((pressed - began) / 1000).toFixed(1)), pressedAt: at(pressed), answeredAt: at() }
    }
    const tryIt = async (run) => { try { return await run() } catch (error) { return { failed: cleanText(error.message).slice(0, 200) } } }
    const watchAll = async (seconds, note) => {
      // Goes through all conversations again and again, as a person may, and keeps what changed.
      const end = now() + seconds * 1000, last = {}
      while (now() < end) for (const one of people) for (const kind of kinds) {
        const name = nameOf(one, kind); await tryIt(() => open(name)); await ui.wait(700)
        const said = JSON.stringify(await look().catch((error) => ({ failed: String(error).slice(0, 80) })))
        if (said !== last[name]) note.push([at(), name, JSON.parse(said)]); last[name] = said
      }
    }
    for (const one of people) await as(one.p, async () => { await configure(one.where); for (const kind of kinds) { await begin(nameOf(one, kind), one.where, tagOf(one, `old-${kind}`)); await verifyAnswer(one.where, nameOf(one, kind), tagOf(one, `old-${kind}`)) } })
    await shot('1-old-version')
    await runCase(`${arm}`, async () => {
      const out = { old: results.builtApp, arm }, note = out.changes = []
      if (arm === 'hard') {
        docker('update', '--cpus', '0.5', serverName('b')); out.slow = docker('exec', serverName('b'), 'bash', '-c', 'tc qdisc add dev eth0 root netem delay 250ms rate 20mbit 2>&1; tc qdisc show dev eth0').trim()
        const asked = now(); execFileSync('ssh', ['-o', 'BatchMode=yes', 'shelf-b', 'true'], { timeout: 60000 }); out.slowSshSeconds = (now() - asked) / 1000
      }
      if (arm !== 'quiet') {
        for (const one of people) await as(one.p, () => send(nameOf(one, 'worker'), tagOf(one, 'long'), 80))
        for (const one of people) await as(one.p, () => until(`the long turn on ${one.where}`, () => seenOnServer(tagOf(one, 'long'), one.where, 'started'), 45))
      }
      if (arm === 'hard') out.cut = silentCut('c')
      await app.close(); app = undefined; await ui.wait(2000); build = repo; from = now(); await launch(); out.now = results.builtApp; out.openedAt = at(); await shot('2-new-version')
      out.connections = []; for (const p of new Set(people.map((one) => one.p))) out.connections.push(...await as(p, async () => (await checkpoint()).map((c) => `${c.provider} ${c.name}`)))
      out.idle = {}; const there = people.filter((one) => !(arm === 'hard' && one.where === 'c'))
      for (const one of there) out.idle[`${one.p} ${one.where}`] = await tryIt(() => goOn(one, 'idle', 'goes-on'))
      if (arm === 'hard') {
        await watchAll(Math.max(10, 120 - at()), note); await tryIt(async () => { await open(nameOf(people.find((one) => one.where === 'c'), 'idle')); await shot('3-c-is-away') })
        out.join = silentJoin('c'); out.joinedAt = at(); for (const one of people.filter((o) => o.where === 'c')) out.idle[`${one.p} c`] = await tryIt(() => goOn(one, 'idle', 'goes-on'))
      }
      if (arm !== 'quiet') { out.long = {}; for (const one of people) out.long[`${one.p} ${one.where}`] = await tryIt(async () => { await open(nameOf(one, 'worker')); await until('the long answer', async () => (await page()).includes(finalFor(tagOf(one, 'long'))), 200); return { shownAt: at() } }) }
      await watchAll(60, note); out.programsBeforeAsking = programs()
      // All servers are asked for their state in one go, with conversations open there: what is still old is replaced now.
      out.askedAt = at(); out.pressed = []
      for (const one of people) await as(one.p, async () => { await showServer(one.where); out.pressed.push([at(), one.p, one.where, await ui.pressWords('Check again', ui.card(one.p))]) })
      await shot('4-asked-all')
      await watchAll(Number(process.env.WALK_WATCH ?? 240), note); out.watchedUntil = at()
      out.after = {}; for (const one of people) for (const kind of kinds) out.after[nameOf(one, kind)] = await tryIt(() => goOn(one, kind, `after-${kind}`))
      out.fresh = {}; for (const one of people) out.fresh[`${one.p} ${one.where}`] = await as(one.p, () => tryIt(async () => { const began = now(); await begin(nameOf(one, 'fresh'), one.where, tagOf(one, 'fresh')); await verifyAnswer(one.where, nameOf(one, 'fresh'), tagOf(one, 'fresh')); return Number(((now() - began) / 1000).toFixed(1)) }))
      await watchAll(30, note)
      // Every message: how often its server's model was asked, and how often its answer stands in the window.
      out.messages = {}
      for (const one of people) await as(one.p, async () => { const all = receipts(); for (const kind of [...kinds, 'fresh']) {
        const tags = kind === 'fresh' ? ['fresh'] : [`old-${kind}`, ...(kind === 'idle' ? ['goes-on'] : arm === 'quiet' ? [] : ['long']), `after-${kind}`]
        await tryIt(() => open(nameOf(one, kind))); await ui.wait(1200); const text = await page().catch(() => '')
        for (const what of tags) out.messages[`${nameOf(one, kind)} ${what}`] = [all.filter((r) => r.marker === tagOf(one, what) && r.stage === 'started').length, text.split(finalFor(tagOf(one, what))).length - 1]
      } })
      out.notOnce = Object.entries(out.messages).filter(([, [asked, shown]]) => asked !== 1 || shown !== 1)
      out.programs = programs(); out.rows = {}
      for (const one of people) await as(one.p, async () => { await showServer(one.where); await ui.wait(1200); out.rows[`${one.p} ${one.where}`] = words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel(one.where) }).first().textContent().catch(() => '')).slice(-120) })
      await shot('5-server-rows'); const calls = sshCalls().filter((c) => c.at >= from); out.sshPerMinute = {}
      for (const c of calls) { const key = c.host, minute = Math.floor(at(c.at) / 60); (out.sshPerMinute[key] ??= [])[minute] = (out.sshPerMinute[key][minute] ?? 0) + 1 }
      out.endedAt = at(); out.load = loadavg()[0].toFixed(1); return out
    })
    throw new Error('only the update with three servers was asked for')
  }
  if (process.env.WALK_MODE === 'list') {
    // Two steps of a list for a person: an agent works while the link is gone for minutes; a server gets an address that doesn't exist.
    await configure('a'); await begin('one', 'a', `${provider}-warm-one`); await verifyAnswer('a', 'one', `${provider}-warm-one`)
    await runCase('works-while-the-link-is-gone', async () => {
      const out = {}, tag = `${provider}-few-minutes`, parts = [1, 2, 3, 4, 5, 6], words = (n) => `Shelf ${n} of ${tag} is counted.`
      await send('one', tag, 0, scripted(tag, [...parts.flatMap((n) => [`run echo made-${n}`, 'wait 25']), `say ${parts.map(words).join(' ')} ${finalFor(tag)}`].join(' ;; ')))
      await until('it has begun', () => seenOnServer(tag, 'a', 'started'), 30); await ui.wait(20000); await shot('1-at-work')
      out.cut = silentCut('a'); const gone = now(); out.disconnectedShown = await until('Disconnected', async () => /Disconnected/.test(await ui.header()), 90).catch((e) => e.message); await shot('2-link-gone')
      await ui.wait(Math.max(0, 180000 - (now() - gone))); out.goneSeconds = Math.round((now() - gone) / 1000); out.join = silentJoin('a'); const back = now()
      out.finishedWhileAway = Boolean(seenOnServer(tag, 'a', 'answer'))
      await until('its answer is shown', async () => (await windowOf().locator(byId('transcript')).innerText()).includes(finalFor(tag)), 120); out.shownAfterSeconds = ((now() - back) / 1000).toFixed(1)
      const page = await windowOf().locator(byId('transcript')).innerText(); out.answerShown = page.split(finalFor(tag)).length - 1; out.header = await ui.header(); out.page = page.slice(-1500); await shot('3-back')
      for (const group of await windowOf().locator(byId('transcript')).locator('[aria-expanded="false"]').all()) await group.click({ timeout: 3000 }).catch(() => {})
      await ui.wait(1500); const open = await windowOf().locator(byId('transcript')).innerText(); out.commandsShown = parts.map((n) => open.split(`made-${n}`).length - 1); await shot('4-commands-open'); return out
    })
    await runCase('an-address-that-does-not-exist', async () => {
      const out = {}; await showServer('a'); await ui.wait(1500); out.button = (await visible('connection-edit').first().innerText()).trim(); await button('connection-edit'); await shot('5-editor')
      out.before = await visible('connection-field-host').last().inputValue(); await visible('connection-field-host').last().fill('no-such-server.invalid'); await windowOf().getByRole('button', { name: 'Save', exact: true }).last().click({ timeout: 8000 }); const from = now()
      await visible('connection-not-reached').first().waitFor({ timeout: 90000 }); out.saysAfterSeconds = ((now() - from) / 1000).toFixed(1); out.says = await visible('connection-not-reached').first().innerText(); await shot('6-not-reached')
      await button('connection-cancel'); await ui.wait(1500); out.editorGone = (await visible('connection-editor').count()) === 0; await button('connection-edit'); out.addressAfter = await visible('connection-field-host').last().inputValue(); await button('connection-cancel')
      const tag = `${provider}-after-edit`; await send('one', tag); out.stillWorks = await verifyAnswer('a', 'one', tag); await shot('7-still-works'); return out
    })
    throw new Error('only the two steps were asked for')
  }
  if (process.env.WALK_MODE === 'launch') {
    // Only: does the app start hidden in its own folders, can it be driven, quit, and started again?
    const files = () => execFileSync('/bin/bash', ['-c', `lsof -a -p "$(cat '${root}/${provider}/app.pid')" -Fn | cut -c2- | grep -E '^/Users|^/private/var' | grep -v node_modules | sort -u`], { encoding: 'utf8' }).split('\n').filter(Boolean)
    await runCase('launch', async () => {
      const out = { first: results.builtApp, openFiles: files().slice(0, 40), front: execFileSync('/usr/bin/lsappinfo', ['front'], { encoding: 'utf8' }).trim(), dock: execFileSync('/bin/bash', ['-c', `lsappinfo info -only bundleid -only name -only ApplicationType "$(cat '${root}/${provider}/app.pid')"`], { encoding: 'utf8' }).trim() }
      // What the app says of Claude's sign-in on this computer. States and reasons only; anything like a sign-in is taken out.
      const clean = (value) => JSON.stringify(value, (key, one) => (/token|secret|credential|key$/i.test(key) ? '(left out)' : typeof one === 'string' ? one.replace(/walk-made-up\S*/g, '(left out)') : one))
      await ui.providers(provider); await ui.wait(8000); await shot('providers'); out.card = (await ui.words(ui.card(provider))).replace(/walk-made-up\S*/g, '(left out)').slice(0, 500)
      out.said = await windowOf().evaluate(async () => { const found = [], look = (one, path) => { if (!one || typeof one !== 'object') return; if (typeof one.state === 'string' && ('reason' in one || 'login' in one || 'plan' in one || 'why' in one)) found.push([path, one.state, one.why ?? null, one.reason ?? null, one.login ?? null, one.plan ?? null]); for (const [k, v] of Object.entries(one)) look(v, `${path}.${k}`) }; for (const name of ['providerSetup', 'providerCatalogue', 'providerUsage']) { const ask = window.api.runtime[name]; try { look(typeof ask === 'function' ? await ask() : await ask?.read?.(), name) } catch (error) { found.push([name, 'failed', String(error).slice(0, 80)]) } } return found }).then(clean)
      // Does ordinary work still go on behind the wall? ssh is started and its answer read: a server that isn't there.
      await configure('a', true); let line = ''; for (let n = 0; n < 60; n++) { line = words(await windowOf().locator(row).and(windowOf().locator(':visible')).filter({ hasText: serverLabel('a') }).first().textContent().catch(() => '')); if (line && !/Checking|Setting up/i.test(line)) break; await ui.wait(1000) }
      out.serverRow = line.slice(-120); out.serverSays = (await ui.words(ui.card(provider) + byId('server-line'))).slice(0, 200); await shot('server-row')
      const pid = readFileSync(join(root, provider, 'app.pid'), 'utf8').trim(); await app.close(); app = undefined
      out.gone = (() => { try { process.kill(Number(pid), 0); return false } catch { return true } })()
      await launch(); out.again = results.builtApp; return out
    })
    throw new Error('only the launch was asked for')
  }
  if (process.env.WALK_MODE === 'removed') {
    // What a person reads who writes to a conversation whose server was removed: at once, and after a while.
    for (const where of ['b', 'c']) {
      await configure(where)
      await begin(where, where, tagFor('warm', where))
      await verifyAnswer(where, where, tagFor('warm', where))
    }
    const removeIt = async (where) => {
      await showServer(where)
      await button('server-remove')
      await button('server-remove-confirm')
      await until(`${where} removed from Settings`, async () => !(await checkpoint()).some((one) => one.name === serverLabel(where)), 70)
    }
    const says = async () => [await ui.header(), ...(await ui.all('[data-cy=send-blocked]')), ...(await windowOf().locator('main').innerText()).split('\n').filter((line) => /connection|removed|Check again|working|Disconnected|unavailable|anybody|stopped|lost/i.test(line))].map((line) => line.replace(/^.*Task W\S+ /, '').trim()).filter((line, k, all) => all.indexOf(line) === k)
    const watch = async (name, seconds) => {
      const seen = []
      const from = now()
      let last = ''
      while (now() - from < seconds * 1000) {
        const line = JSON.stringify(await says())
        if (line !== last) { seen.push([Math.round((now() - from) / 1000), JSON.parse(line)]); await shot(`${name}-${Math.round((now() - from) / 1000)}s`) }
        last = line
        await ui.wait(1000)
      }
      return seen
    }
    await runCase('07-at-once', async () => {
      await removeIt('b')
      await open('b')
      await visible('prompt-input').first().fill('Is anybody there?', { timeout: 8000 }).catch(() => {})
      const sent = await ui.press(byId('send-prompt'))
      const seen = await watch('at-once', 50)
      if ((await visible('prompt-input').first().inputValue().catch(() => '')) === '') await visible('prompt-input').first().fill('And now?').catch(() => {})
      const again = await ui.press(byId('send-prompt'))
      seen.push(['sent again', [again]], ...(await watch('sent-again', 25)))
      const box = await visible('prompt-input').first().inputValue().catch(() => null)
      return { sent, seen, box }
    })
    await runCase('07-after-a-while', async () => {
      await removeIt('c')
      await open('b')
      await ui.wait(75000)
      await open('c')
      return await writeToRemoved()
    })
    throw new Error('only the removed server was asked for')
  }
  for (const where of servers) await configure(where)
  results.connections = await checkpoint()
  await beginAll()
  await runCase('01-concurrent', concurrent)
  await runCase('02-away', away)
  await runCase('03-give', give)
  await runCase('04-restart', restart)
  await runCase('05-remove', remove)
  await runCase('06-turn-counts', collect)
  await runCase('07-write-to-removed', writeToRemoved)
} catch (error) {
  results.setupError = cleanText(error.stack)
  if (ui.page && !ui.page.isClosed()) await shot('00-setup-issue')
} finally {
  if (process.env.WALK_MODE === 'final') try { results.serverLog = docker('exec', serverName('a'), 'bash', '-c', "grep -vE 'WALK_RECEIPT|holding|answered$' /var/log/walk-model.log | cut -c1-230 | tail -80").split('\n') } catch {}
  results.screenshots = [...shotsMade]
  write('results.json', results)
  if (app) await app.close()
}
console.log(JSON.stringify({ provider, setup: results.setup, cases: results.cases, setupError: results.setupError }))
if ((results.setupError && !['removed', 'comesback', 'given', 'update', 'held', 'ten', 'notice', 'launch', 'upgrade', 'list', 'three', 'away-words', 'stops', 'final'].includes(process.env.WALK_MODE)) || Object.values(results.cases).some((entry) => entry?.error)) process.exitCode = 1
