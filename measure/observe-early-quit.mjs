import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import { access, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('Use a disposable hosted Apple silicon runner')

const root = process.argv[2]
const results = join(root, 'results')
const desktop = resolve('apps/desktop')
const { _electron } = createRequire(join(desktop, 'package.json'))('playwright')
const electron = join(desktop, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const dataFor = (build) => join(root, build === 'before' ? 'data' : 'data-after')
const homeFor = (build) => join(root, build === 'before' ? 'home' : 'home-after')
const databaseFor = (build) => join(dataFor(build), 'brobot2.sqlite')
const sentOwner = 'fictional-scale-0'
const banner = 'fictional conversation checks a recorded implementation'
let current = 'after'

function sql(statement, read = false) {
  const db = databaseFor(current)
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

async function use(build) {
  if (current === build) return
  await rename(join(desktop, 'out'), join(root, current + '-out'))
  await rename(join(root, build + '-out'), join(desktop, 'out'))
  current = build
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    return false
  }
}

async function launch(id, cold) {
  const trace = join(results, id + '-main.json')
  const data = dataFor(current)
  const home = homeFor(current)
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
      STARTUP_TIMING_TRACE: trace,
    },
    timeout: 120_000,
  })
  const owned = app.process()
  const ended = new Promise((accept) => owned.once('exit',
    (code, signal) => accept({ at: Date.now(), code, signal })))
  const page = await app.firstWindow({ timeout: 120_000 })
  return { app, owned, ended, trace, at, page, id, data }
}

async function afterListing(run) {
  for (const until = Date.now() + 140_000; Date.now() < until;) {
    if (await exists(run.trace + '.listing-complete')) return true
    await sleep(250)
  }
  return false
}

function ui(run) {
  return run.page.evaluate((words) => ({
    transcript: document.querySelector('[data-cy=transcript]')?.innerText.includes(words) ?? false,
    composer: document.querySelector('[data-cy=prompt-input]')?.value ?? null,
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
  const { app, page, ended, id, data } = run
  const log = join(data, 'logs', 'brocrew.log')
  const logBefore = await readFile(log, 'utf8').catch(() => '')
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
  return {
    id, commandAt: at - run.at,
    exit: result === null ? null : { ...result, afterCommand: result.at - at },
    shade: await shade,
    lifecycle: (await readFile(log, 'utf8').catch(() => '')).slice(logBefore.length).split('\n')
      .filter((line) => /quit|closing|close its sessions|keep its unsent drafts/i.test(line))
      .slice(0, 70),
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
  await use(build)
  const run = await launch(id, true)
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
    stage = { elapsed: Date.now() - run.at, beforeQuit: await ui(run), receipts: await receipts(id) }
  } catch (e) {
    issue = String(e)
  }
  const listAnsweredAtQuit = await exists(run.trace + '.listing-complete')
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
  const reopened = await ui(next).catch(() => null)
  await screenshot(next, 'reopened')
  const afterReopen = snapshot(id)
  await quit(next, false)
  const received = await receipts(id)
  await writeFile(join(results, id + '.json'), JSON.stringify({
    stage, issue, listAnsweredAtQuit, ending, reopened, afterQuit, afterReopen, received,
  }))
  return issue === undefined && stage !== undefined
}

async function primeFixture(build) {
  await use(build)
  sql(`UPDATE provider_session
    SET external_ref=json_object('provider','codex','sessionId','fictional-quit-thread','cwd',cwd,'rotation',0),
        connection_id='codex:sign-in', model='gpt-5', reasoning_effort='medium',
        model_or_effort_set_by_a_person_at=1000
    WHERE id='${sentOwner}';`)
  // A fabricated account identifier only. There is no access or refresh token.
  const account = join(dataFor(build), 'provider-homes', 'codex-sign-ins', 'workspace')
  await mkdir(account, { recursive: true })
  await mkdir(homeFor(build), { recursive: true })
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

// Use independent app homes, so the old build's resumed queue cannot be running in the new one.
await mkdir(dataFor('after'), { recursive: true })
await copyFile(databaseFor('before'), databaseFor('after'), constants.COPYFILE_FICLONE_FORCE)
await rename(join(root, 'after-out'), join(desktop, 'out'))
let complete = true
for (const build of ['before','after']) {
  await primeFixture(build)
  const exercised = await interactive(build)
  complete &&= exercised
}
await rename(join(desktop, 'out'), join(root, current + '-out'))
if (!complete) process.exitCode = 1
