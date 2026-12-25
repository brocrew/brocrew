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

async function launch(whose = '') {
  const home = join(root, provider, `home${whose}`)
  mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 })
  cpSync(join(root, 'ssh', 'config'), join(home, '.ssh', 'config'))
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      join(repo, 'apps/desktop'),
      `--user-data-dir=${join(root, provider, `data${whose}`)}`,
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
    if (provider === 'codex' && !signed && /sign in|login|not signed/i.test(status + prompt)) {
      const said = docker('exec', '--user', 'walk', serverName(where),
        'env', 'HOME=/home/walk', 'bash', '/opt/walk/sign-in-codex.sh')
      signed = true
      results.setup.push({ where, signIn: cleanText(said.trim()) })
    }
    await ui.pressWords('Check again', scope)
    nextCheck = now() + 4500
    return false
  }, 180)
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
    const cut = (where) => on(where, 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
    const join = (where) => on(where, 'systemctl start ssh.service; systemctl is-active ssh.service')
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
      out.told = await watchTold(work.far.title, 90); await shot('3-giver'); out.nearStill = await told(work.near.title); out.finishedThere = Boolean(seenOnServer(work.far.child, 'c', 'answer')); return out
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
  if (process.env.WALK_MODE === 'ends') {
    const { BEAT, whatEnds } = await import('./ends.mjs')
    const on = (command, ...as) => { try { return docker('exec', ...as, serverName('b'), 'bash', '-c', command) } catch (error) { return 'FAILED ' + String(error.message).slice(0, 200) } }
    await configure('b')
    on(`echo ${Buffer.from(BEAT).toString('base64')} | base64 -d > /home/walk/shelf/beat.sh`, '--user', 'walk')
    const connectionId = (await checkpoint())[0].id
    const m = {
      beats: () => { const at = Date.now() / 1000, said = on('cd /home/walk/shelf/beats 2>/dev/null && date +%s && for f in *; do case $f in *.ended|*.stop) continue;; esac; if [ -e "$f.ended" ]; then echo "$f ended"; else echo "$f $(stat -c %Y "$f")"; fi; done').trim().split('\n'), there = Number(said[0]) || at; return Object.fromEntries(said.slice(1).map((l) => l.split(' ')).map(([name, x]) => [name, x === 'ended' ? x : Math.round(there - Number(x))])) },
      asked: () => on('cat /var/log/walk-model.log').split('\n'),
      end: (name) => on(`touch /home/walk/shelf/beats/${name}.stop`, '--user', 'walk'),
      tidy: () => on(`pkill -f "bash [b]eat.sh ${provider}-"; true`),
      // As when the network goes: nobody on the server is told.
      goes: () => on('ip link set eth0 down; echo gone').trim(), // Lost: the old connection doesn't survive, as when a computer comes back on another network.
      comes: (lost) => (lost ? on("ss -K state established '( sport = :22 )' | wc -l").trim() + ' ' : '') + on('ip link set eth0 up; ip route replace default via $(ip -4 -o addr show eth0 | sed -E "s/.* inet ([0-9]+\\.[0-9]+\\.[0-9]+)\\..*/\\1.1/"); echo here').trim(),
    }
    if (process.env.OTHER) { // a second BroCrew with its own data, on the same server and account: its agent's work is not the first one's to end
      const first = app, its = windowOf(); await launch('-other'); const second = app; await configure('b'); const theirs = (await checkpoint())[0].id
      const made = await windowOf().evaluate(([provider, connectionId, model]) => window.api.runtime.createSession({ provider, connectionId, cwd: '/home/walk/shelf', approvalMode: 'auto', model, ...(provider === 'codex' ? { reasoningEffort: 'low' } : {}) }), [provider, theirs, provider === 'claude' ? 'haiku' : 'gpt-6.3-astra'])
      await windowOf().evaluate(([sessionId, text]) => window.api.runtime.send({ sessionId, text }), [made.sessionId, scripted(`other-${provider}`, `back bash beat.sh other-${provider}.background 3500 ;; run bash beat.sh other-${provider}.command 3500 ;; say Done.`)])
      m.other = async () => Object.fromEntries(Object.entries(m.beats()).filter(([name]) => name.startsWith('other-')))
      await ui.wait(15000); console.log('OTHER', JSON.stringify(await m.other()))
      app = first; ui.pointAt(its); m.leave = () => second.close()
    }
    results.ends = await whatEnds({ page: windowOf(), m, provider, connectionId, cwd: '/home/walk/shelf', model: provider === 'claude' ? 'haiku' : 'gpt-6.3-astra', out: join(proof, provider), cases: process.env.CASES.split(' '), reopen: async () => { await app.close(); app = undefined; await launch(); return windowOf() } })
    write('ends.json', results.ends)
    await m.leave?.()
    throw new Error('only what a stop ends was asked for')
  }
  if (process.env.WALK_MODE === 'stops') {
    // An agent is in a turn on b, b goes away, BroCrew is opened again, a person presses a stop, b comes back: does it work on?
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const goes = { cut: () => on('b', 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut'), frozen: () => docker('pause', serverName('b')).trim() }
    const comes = { cut: () => on('b', 'systemctl start ssh.service; systemctl is-active ssh.service'), frozen: () => docker('unpause', serverName('b')).trim() }
    const page = async (name) => { await open(name); await ui.wait(700); return words((await windowOf().locator('main').first().innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)')) }
    const twice = async (name) => { await ui.press(byId('pause-more')); await ui.wait(400); await ui.press(byId(name)); await ui.wait(400); const did = await ui.press(byId(name)); await ui.wait(600); return did }
    const presses = { 'one-stop': async () => { await open('b'); await ui.wait(500); return ui.press(byId('interrupt-session')) }, 'stop-now': () => twice('stop-now'), 'emergency-stop': () => twice('emergency-stop'), pause: pauseIt }
    // Frozen, its log can't be read: only what was seen before counts then.
    const seen = (tag, away) => { if (away === 'frozen') challenged = 'b'; try { return receipts().filter((one) => one.marker === tag).map((one) => ({ stage: one.stage, at: one.at })) } finally { challenged = undefined } }
    await configure('b')
    await begin('b', 'b', tagFor('warm', 'b')); await verifyAnswer('b', 'b', tagFor('warm', 'b'))
    for (const round of (process.env.WALK_ROUNDS ?? 'one-stop/cut stop-now/cut emergency-stop/cut pause/cut stop-now/frozen emergency-stop/frozen').split(' ')) {
      const [stop, away] = round.split('/'), label = `${stop}-${away}`, tag = `${provider}-${label}`
      await runCase(label, async () => {
        const out = {}
        await send('b', tag, 0, scripted(tag, `wait 100 ;; run echo still at work ;; wait 8 ;; say ${finalFor(tag)}`))
        await until('the turn on b', () => seenOnServer(tag, 'b', 'started'), 35)
        const began = now(), after = () => Number(((now() - began) / 1000).toFixed(0))
        await ui.wait(1500); out.went = goes[away](); if (away === 'frozen') challenged = 'b'
        await app.close(); app = undefined; await launch(); out.openedAfter = after()
        await open('b'); await ui.wait(4000); out.saysAway = (await page('b')).slice(-260)
        out.pressed = await presses[stop](); out.pressedAfter = after(); await ui.wait(1500); out.saysPressed = (await page('b')).slice(-320); await shot(`${label}-1-pressed`)
        challenged = undefined; out.came = comes[away](); out.backAfter = after(); const back = now()
        // Its first request ends at 100 s: a second one means that it worked on.
        while (after() < 122) { const all = seen(tag); if (all.some((one) => one.stage === 'caller-left') || all.filter((one) => one.stage === 'started').length > 1) break; await ui.wait(1000) }
        await ui.wait(4000); const all = seen(tag)
        out.stages = all.map((one) => `${one.stage} ${((one.at - began) / 1000).toFixed(0)}`); out.secondsToTheStop = all.some((one) => one.stage === 'caller-left') ? ((all.find((one) => one.stage === 'caller-left').at - back) / 1000).toFixed(1) : null
        out.workedOn = all.filter((one) => one.stage === 'started').length > 1
        await until('its turn is over', () => seen(tag).some((one) => ['caller-left', 'answer'].includes(one.stage)), 40).catch(() => { out.notOver = true })
        await ui.wait(3000); out.saysAfter = (await page('b')).slice(-420); await shot(`${label}-2-back`)
        out.isPaused = /Paused/.test(await windowOf().locator(byId('pause')).first().innerText()); if (out.isPaused) { out.resume = await resumeIt(); await ui.wait(8000) }
        out.saysResumed = (await page('b')).slice(-420); out.startedAtTheEnd = seen(tag).filter((one) => one.stage === 'started').length; await shot(`${label}-3-resumed`)
        // It can be written to again.
        const next = `${tag}-next`; await send('b', next); out.next = await verifyAnswer('b', 'b', next).then(() => 'answered', (error) => cleanText(error.message)); return out
      })
    }
    throw new Error('only the stops were asked for')
  }
  if (process.env.WALK_MODE === 'held') {
    // What idle conversations on b hold while b is away: does it go by itself, once, when b is back? On c the same under Pause.
    const on = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
    const cut = (where) => on(where, 'systemctl stop ssh.service ssh.socket; pkill -u walk sshd; pkill -f "sshd: [w]alk"; echo cut')
    const join = (where) => on(where, 'systemctl start ssh.service; systemctl is-active ssh.service')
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
      out.joinB = join('b'); const from = now(), at = {}; results.backAt = from
      while (now() - from < 75000) { for (const name of ['person', 'agent', 'stopped']) if (!at[name] && times(tags[name])) at[name] = ((now() - from) / 1000).toFixed(1); await ui.wait(800) }
      out.wentAfterSeconds = at; out.after = await counts(); out.stillWaiting = {}; for (const name of ['person', 'agent', 'reply', 'empty', 'stopped']) out.stillWaiting[name] = await waits(name)
      out.replyPage = (await text('reply')).slice(-500); await open('person'); await shot('3-person-after'); await open('reply'); await shot('3-reply-after')
      await ui.wait(35000); out.later = await counts(); return out
    })
    // What the app itself wrote down around the server's return, conversation by conversation.
    try {
      const { DatabaseSync } = await import('node:sqlite'), { readdirSync } = await import('node:fs')
      const data = join(root, provider, 'data'), copy = join(root, provider, 'copy.sqlite'), file = readdirSync(data, { recursive: true }).map(String).find((one) => one.endsWith('brobot2.sqlite'))
      await app.close(); app = undefined; cpSync(join(data, file), copy); for (const end of ['-wal', '-shm']) try { cpSync(join(data, file + end), copy + end) } catch {}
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
  results.screenshots = [...shotsMade]
  write('results.json', results)
  if (app) await app.close()
}
console.log(JSON.stringify({ provider, setup: results.setup, cases: results.cases, setupError: results.setupError }))
if ((results.setupError && !['removed', 'comesback', 'given', 'update', 'held', 'ten', 'stops', 'ends'].includes(process.env.WALK_MODE)) || Object.values(results.cases).some((entry) => entry?.error)) process.exitCode = 1
