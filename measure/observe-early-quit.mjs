import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('Use a disposable hosted Apple silicon runner')

const root = process.argv[2]
let current = 'after'
const results = join(root, 'results')
const desktop = resolve('apps/desktop')
const { _electron } = createRequire(join(desktop, 'package.json'))('playwright')
const electron = join(desktop, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const data = join(root, 'data')
const log = join(data, 'logs', 'brocrew.log')
const home = join(root, 'home')
const db = join(data, 'brobot2.sqlite')
const sentOwner = 'fictional-scale-0'
const banner = 'fictional conversation checks a recorded implementation'

async function use(build) {
  if (current === build) return
  await rename(join(desktop, 'out'), join(root, current + '-out'))
  await rename(join(root, build + '-out'), join(desktop, 'out'))
  current = build
}

function sql(statement, read = false) {
  if (!read) {
    execFileSync('/usr/bin/sqlite3', [db, statement])
    return
  }
  // Opening in write mode lets SQLite recreate its WAL sidecars after a clean Quit.
  const connection = new DatabaseSync(db)
  try {
    connection.exec('PRAGMA query_only = ON')
    return connection.prepare(statement).all()
  } finally {
    connection.close()
  }
}

const snapshot = (id) => ({
  drafts: sql(`SELECT slot, json_extract(entry,'$.text') AS text FROM draft
    WHERE slot='session:${sentOwner}' OR instr(entry,'Fictional quit probe ' || '${id}')>0`, true),
  words: sql(`WITH marked AS (
      SELECT json_extract(payload, '$.messageId') AS message_id FROM events
      WHERE session_id='${sentOwner}' AND type='message_queued'
      AND instr(payload,'Fictional quit probe ' || '${id}')>0
    )
    SELECT session_id AS owner,type,ordinal,payload FROM events
    WHERE session_id='${sentOwner}' AND
    (instr(payload,'Fictional quit probe ' || '${id}')>0
      OR json_extract(payload,'$.messageId') IN (SELECT message_id FROM marked)
      OR json_extract(payload,'$.messageIds[0]') IN (SELECT message_id FROM marked))
    ORDER BY session_id,ordinal`, true),
})

async function launch(id, cold) {
  if (cold) {
    execFileSync('sync')
    execFileSync('sudo', ['/usr/sbin/purge'])
  }
  const at = Date.now()
  const app = await _electron.launch({
    executablePath: electron,
    args: [desktop, '--user-data-dir=' + data, '--use-mock-keychain', '--brobot-claude-code=/usr/bin/false'],
    env: {
      HOME: home, CFFIXED_USER_HOME: home, TMPDIR: process.env.RUNNER_TEMP,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin', BROCREW_SKIP_UPDATE_CHECK: '1',
    },
    timeout: 120_000,
  })
  const owned = app.process()
  const ended = new Promise((accept) => owned.once('exit',
    (code, signal) => accept({ at: Date.now(), code, signal })))
  const page = await app.firstWindow({ timeout: 120_000 })
  return { app, owned, ended, at, page, id }
}

async function afterListing(run) {
  try {
    await run.page.locator('[data-cy=command-palette]').first().waitFor({ state: 'visible', timeout: 120_000 })
    await run.page.locator('[data-cy=conversations-loading]').first().waitFor({
      state: 'hidden', timeout: 140_000,
    })
    return true
  } catch {
    return false
  }
}

function ui(run) {
  return run.page.evaluate((words) => ({
    transcript: document.querySelector('[data-cy=transcript]')?.innerText.includes(words) ?? false,
    composer: document.querySelector('[data-cy=prompt-input]')?.value ?? null,
    listingPending: !!document.querySelector('[data-cy=conversations-loading]'),
    shade: document.querySelector('[data-cy=closing-shade]')?.innerText ?? null,
    text: document.body.innerText.slice(-650),
  }), banner)
}

async function screenshot(run, phase) {
  try {
    await run.page.screenshot({path: join(results, run.id + '-' + phase + '.png'), timeout: 2_500})
    return true
  } catch {
    return false
  }
}

async function quit(run, capture = true) {
  const { app, page, ended, id } = run
  const request = () => app.evaluate(({ app }) => { setImmediate(() => app.quit()) }).catch(() => {})
  const at = Date.now()
  const first = request()
  const shade = capture ? (async () => {
    try {
      const visible = page.locator('[data-cy=closing-shade]')
      await visible.waitFor({state: 'visible', timeout: 8_000})
      const elapsed = Date.now() - at
      const text = await visible.innerText({timeout: 2_000})
      const pictured = await screenshot(run, 'closing')
      return {elapsed, text, pictured}
    } catch {
      return null
    }
  })() : Promise.resolve(null)
  const result = await Promise.race([ended, sleep(130_000, null, { ref: false })])
  if (result === null && run.owned.exitCode === null && run.owned.signalCode === null)
    run.owned.kill('SIGKILL')
  await first
  if (result === null) await ended
  const logText = await readFile(log, 'utf8').catch(() => '')
  await rename(log, join(results, id + '-app.log')).catch(() => {})
  return {
    id, commandAt: at - run.at,
    exit: result === null ? null : { ...result, afterCommand: result.at - at },
    shade: await shade,
    lifecycle: logText.split('\n')
      .filter((line) => /quit|closing|close its sessions|keep its unsent drafts/i.test(line))
      .slice(-70),
  }
}

async function receipts(id) {
  try {
    return (await readFile(join(results, 'provider-receipts.jsonl'), 'utf8')).split('\n')
      .filter((line) => line.includes('Fictional quit probe ' + id))
      .map(JSON.parse)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    return []
  }
}

async function interactive(build) {
  const id = build + '-live'
  const run = await launch(id, true)
  let lastWrittenAt
  const input = run.page.locator('[data-cy=prompt-input]').first()
  const send = run.page.locator('[data-cy=send-prompt]').first()
  let stage
  let issue
  try {
    await run.page.waitForFunction((phrase) =>
      document.querySelector('[data-cy=transcript]')?.innerText.includes(phrase),
      banner, {timeout: 120_000})
    const draft = 'Fictional quit probe ' + id + ' unsent'
    await input.fill('Fictional quit probe ' + id + ' sent', {timeout: 8_000})
    await send.click({timeout: 6_000})
    for (const until = Date.now() + 10_000; Date.now() < until && !(await receipts(id)).length;)
      await sleep(100)
    if ((await receipts(id)).length !== 1) throw new Error('The local provider did not receive one send')
    await input.fill('Fictional quit probe ' + id + ' waiting', {timeout: 6_000})
    await run.page.locator('[data-cy=queue-prompt]').first().click({timeout: 6_000})
    await input.fill(draft, {timeout: 6_000})
    lastWrittenAt = Date.now()
    stage = { elapsed: Date.now() - run.at, beforeQuit: await ui(run), receipts: await receipts(id) }
  } catch (e) {
    issue = String(e)
  }
  const listAnsweredAtQuit = !(await ui(run).catch(() => ({}))).listingPending
  const ending = await quit(run)
  console.log(JSON.stringify({build, live: true, issue, listAnsweredAtQuit, ending}))
  const afterQuit = snapshot(id)
  const next = await launch(id + '-reopen', false)
  await afterListing(next)
  if (stage !== undefined) {
    for (const until = Date.now() + 15_000; Date.now() < until;) {
      const arrived = (await receipts(id)).flatMap((entry) => entry.texts)
      if (arrived.some((line) => line.includes(id + ' waiting'))) break
      await sleep(200)
    }
  }
  await next.page.waitForFunction((phrase) =>
    document.querySelector('[data-cy=transcript]')?.innerText.includes(phrase),
    banner, {timeout: 120_000}).catch(() => {})
  const reopened = await ui(next).catch(() => null)
  await screenshot(next, 'reopened')
  const afterReopen = snapshot(id)
  await quit(next, false)
  const received = await receipts(id)
  await writeFile(join(results, id + '.json'), JSON.stringify({
    stage, issue, listAnsweredAtQuit, ending, lastWrittenAt: lastWrittenAt ? lastWrittenAt - run.at : null, reopened, afterQuit, afterReopen, received,
  }))
  if (issue !== undefined || stage === undefined) throw new Error('Interactive fixture did not complete: ' + issue)
  const words = received.flatMap(({ texts }) => texts)
  const sends = words.filter((word) => word.includes(id + ' sent')).length
  const queues = words.filter((word) => word.includes(id + ' waiting')).length
  if (sends !== 1 || queues !== 1 || reopened?.composer !== 'Fictional quit probe ' + id + ' unsent')
    throw new Error('Check the live send, queue and last draft receipt immediately')
}

const draftProbe = 'Fictional quit probe last-second words'

async function fixed(build, round) {
  const id = build + '-single-' + round
  await use(build)
  const run = await launch(id, true)
  await sleep(Math.max(0, run.at + 24_850 - Date.now()))
  const state = await Promise.race([ui(run).catch(() => null), sleep(350, null, {ref:false})])
  const text = draftProbe + ' ' + id
  let writtenAt = null
  let issue = null
  const input = run.page.locator('[data-cy=prompt-input]:visible:enabled').first()
  try {
    await input.fill(text, {timeout: 850})
    writtenAt = Date.now()
  } catch (error) {
    issue = String(error)
  }
  const ending = await quit(run)
  const drafts = sql("SELECT slot, json_extract(entry,'$.text') AS text FROM draft", true)
  const exactDraft = drafts.find((one) => one.text === text) ?? null
  const item = {build, round, state, issue, ending, typedAt: writtenAt === null ? null : writtenAt - run.at, exactDraft}
  console.log(JSON.stringify(item))
  await writeFile(join(results, id + '.json'), JSON.stringify(item))
  if (writtenAt !== null && exactDraft === null)
    throw new Error('The words just typed could not be found after Quit: ' + id)
}

async function primeFixture(build) {
  sql(`UPDATE provider_session
    SET external_ref=json_object('provider','codex','sessionId','fictional-quit-thread','cwd',cwd,'rotation',0),
        connection_id='codex:sign-in', model='gpt-5', reasoning_effort='medium',
        model_or_effort_set_by_a_person_at=1000
    WHERE id='${sentOwner}';`)
  // A fabricated account identifier only. There is no access or refresh token.
  const account = join(data, 'provider-homes', 'codex-sign-ins', 'workspace')
  await mkdir(account, { recursive: true })
  await writeFile(join(account, 'auth.json'), JSON.stringify({
    auth_mode: 'chatgpt', tokens: { account_id: 'fictional-quit-account' },
  }))
  const prime = await launch(build + '-prime', false)
  const row = prime.page.locator('[data-cy="open-session-fictional-scale-0"]').first()
  await row.click({timeout: 120_000})
  await prime.page.waitForFunction((phrase) =>
    document.querySelector('[data-cy=transcript]')?.innerText.includes(phrase),
    banner, {timeout: 120_000})
  await afterListing(prime)
  await quit(prime, false)
}

await writeFile(join(data, 'logging.json'), '{"debug":true}\n')
await rename(join(root, 'after-out'), join(desktop, 'out'))
try {
  await primeFixture('prime')
  for (let round = 1; round <= 8; round++) {
    for (const build of (round % 2 === 1 ? ['before', 'after'] : ['after', 'before'])) {
      await fixed(build, round)
    }
  }
  await use('after')
  await interactive('after')
} finally {
  await rename(join(desktop, 'out'), join(root, current + '-out'))
}
