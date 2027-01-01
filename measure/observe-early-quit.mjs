import { execFileSync } from 'node:child_process'
import { access, readFile, rename, writeFile } from 'node:fs/promises'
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
const data = join(root, 'data')
const home = join(root, 'home')
const db = join(data, 'brobot2.sqlite')
const sentOwner = 'fictional-scale-0'
const heldOwner = 'fictional-scale-17'
const oldDraft = 'Fictional quit probe saved draft'
const banner = 'fictional conversation checks a recorded implementation'
let current = 'after'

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

function stagedMessages(id) {
  const now = Date.now()
  const prefix = 'Fictional quit probe ' + id
  sql(`
    BEGIN;
    INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
      SELECT '${id}-sent', '${sentOwner}', 0, max(ordinal)+1, 'user_turn',
        json_object('type','user_turn','text','${prefix} sent','sent','${prefix} sent'), ${now}
      FROM events WHERE session_id='${sentOwner}' AND generation=0;
    INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
      SELECT '${id}-held', '${heldOwner}', 0, max(ordinal)+1, 'message_queued',
        '{"type":"message_queued","messageId":"${id}-held","text":"${prefix} waiting","kind":"work","forItsNextStart":true}', ${now}
      FROM events WHERE session_id='${heldOwner}' AND generation=0;
    INSERT INTO draft (slot,entry) VALUES ('session:${sentOwner}',
      json_object('slot','session:${sentOwner}','text','${oldDraft}','attached',json('[]')))
      ON CONFLICT(slot) DO UPDATE SET entry=excluded.entry;
    COMMIT;`)
}

const snapshot = (id) => ({
  drafts: sql(`SELECT slot, json_extract(entry,'$.text') AS text FROM draft
    WHERE slot='session:${sentOwner}' OR instr(entry,'Fictional quit probe ' || '${id}')>0`, true),
  words: sql(`WITH marked AS (
      SELECT json_extract(payload, '$.messageId') AS message_id FROM events
      WHERE session_id IN ('${sentOwner}','${heldOwner}') AND type='message_queued'
      AND instr(payload,'Fictional quit probe ' || '${id}')>0
    )
    SELECT session_id AS owner,type,ordinal,payload FROM events
    WHERE session_id IN ('${sentOwner}','${heldOwner}') AND
    (instr(payload,'Fictional quit probe ' || '${id}')>0 OR instr(payload,'"${id}-held"')>0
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
  return { app, owned, ended, trace, at, page, id }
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

async function quit(run, repeat, capture = true) {
  const { app, page, ended, id } = run
  const log = join(data, 'logs', 'brocrew.log')
  const logBefore = await readFile(log, 'utf8').catch(() => '')
  const request = () => app.evaluate(({ app }) => { setImmediate(() => app.quit()) }).catch(() => {})
  const at = Date.now()
  const first = request()
  let secondAt
  const repeatClock = repeat ? (async () => {
    const alreadyFinished = await Promise.race([ended.then(() => true), sleep(1000, false, { ref: false })])
    if (!alreadyFinished) {
      secondAt = Date.now()
      await request()
    }
  })() : undefined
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
  await Promise.allSettled([first, repeatClock])
  if (result === null) await ended
  return {
    id, commandAt: at - run.at,
    secondCommandAt: secondAt === undefined ? null : secondAt - at,
    exit: result === null ? null : { ...result, afterCommand: result.at - at },
    shade: await shade,
    closeSpans: (await readFile(run.trace + '.close-spans', 'utf8').catch(() => ''))
      .trim().split('\n').filter(Boolean).map(JSON.parse),
    quitState: (await readFile(run.trace + '.quit-state', 'utf8').catch(() => ''))
      .trim().split('\n').filter(Boolean).map(JSON.parse),
    lifecycle: (await readFile(log, 'utf8').catch(() => '')).slice(logBefore.length).split('\n')
      .filter((line) => /quit|closing|close its sessions|keep its unsent drafts/i.test(line))
      .slice(0, 70),
  }
}

async function fixed(build, repeat, round) {
  const id = build + (repeat ? '-repeat-' : '-single-') + round
  await use(build)
  stagedMessages(id)
  const before = snapshot(id)
  const run = await launch(id, true)
  await sleep(Math.max(0, run.at + 22_000 - Date.now()))
  const picture = screenshot(run, 'before-quit')
  const beforeQuit = Promise.race([ui(run).catch(() => null), sleep(2500, null, { ref: false })])
  await sleep(Math.max(0, run.at + 25_000 - Date.now()))
  const listAnsweredAtQuit = await exists(run.trace + '.listing-complete')
  const ending = await quit(run, repeat)
  console.log(JSON.stringify({build, repeat, listAnsweredAtQuit, ending}))
  const afterQuit = snapshot(id)
  const next = await launch(id + '-reopen', false)
  const fullListingOnReopen = await afterListing(next)
  const reopened = await ui(next).catch(() => null)
  await screenshot(next, 'reopened')
  const afterReopen = snapshot(id)
  await quit(next, false, false)
  await writeFile(join(results, id + '.json'), JSON.stringify({
    build, repeat, beforeQuit: await beforeQuit, picturedBeforeQuit: await picture,
    listAnsweredAtQuit, ending, before, afterQuit, fullListingOnReopen, reopened, afterReopen,
  }))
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
    await input.fill('Fictional quit probe ' + id + ' waiting', {timeout: 6_000})
    await run.page.locator('[data-cy=queue-prompt]').first().click({timeout: 6_000})
    await input.fill(draft, {timeout: 6_000})
    stage = { elapsed: Date.now() - run.at, beforeQuit: await ui(run), receipts: await receipts(id) }
  } catch (e) {
    issue = String(e)
  }
  const listAnsweredAtQuit = await exists(run.trace + '.listing-complete')
  const ending = await quit(run, false)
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
  await quit(next, false, false)
  const received = await receipts(id)
  await writeFile(join(results, id + '.json'), JSON.stringify({
    stage, issue, listAnsweredAtQuit, ending, reopened, afterQuit, afterReopen, received,
  }))
}

// Give the measured conversation one resumable thread on the credential-free local provider.
sql(`UPDATE provider_session
  SET external_ref=json_object('provider','codex','sessionId','fictional-quit-thread','cwd',cwd,'rotation',0),
      connection_id='codex:sign-in', model='gpt-5', reasoning_effort='medium',
      model_or_effort_set_by_a_person_at=1000
  WHERE id='${sentOwner}';`)
await rename(join(root, 'after-out'), join(desktop, 'out'))
const prime = await launch('prime', false)
await prime.page.locator('[data-cy=setup-close]').first().click({timeout: 1500}).catch(() => {})
const row = prime.page.locator('[data-cy="open-session-fictional-scale-0"]').first()
await row.click({timeout: 120_000})
await prime.page.waitForFunction((phrase) =>
  document.querySelector('[data-cy=transcript]')?.innerText.includes(phrase),
  banner, {timeout: 120_000})
await afterListing(prime)
await quit(prime, false, false)
async function palette(build) {
  await use(build)
  const run = await launch(build + '-palette', true)
  const transitions = []
  let issue = null
  try {
    await run.page.locator('[data-cy=command-palette]').click({ timeout: 45_000 })
    const search = run.page.locator('[data-cy=palette-search]')
    await search.waitFor({state: 'visible', timeout: 5000})
    await search.fill('blueindigoprobefiction')
    const typedAt = Date.now()
    for (const until = typedAt + 115000; Date.now() < until;) {
      const view = await run.page.evaluate(() => ({
        miss: document.querySelector('[data-cy=palette-no-match] strong')?.textContent?.trim() ?? null,
        hit: document.querySelector('[data-cy=palette-row-open-fictional-scale-1959]')?.textContent?.trim() ?? null,
        note: document.querySelector('[data-cy=palette-searched]')?.textContent?.trim() ?? null,
      }))
      const listed = await exists(run.trace + '.listing-complete')
      const previous = transitions.at(-1)
      if (!previous || previous.miss !== view.miss || previous.hit !== view.hit ||
        previous.note !== view.note || previous.listed !== listed) {
        transitions.push({ sinceLaunch: Date.now() - run.at, sinceTyping: Date.now() - typedAt, listed, ...view })
        if (view.miss?.startsWith('Nothing matches') && !listed)
          await screenshot(run, 'pending-match')
      }
      if (listed && view.hit) {
        await screenshot(run, 'match-found')
        break
      }
      await sleep(200)
    }
  } catch (error) {
    issue = String(error)
  }
  await afterListing(run)
  await quit(run, false, false)
  const result = {build, palette: true, issue, transitions}
  console.log(JSON.stringify(result))
  await writeFile(join(results, run.id + '.json'), JSON.stringify(result))
}

sql(`INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
  SELECT 'palette-result', 'fictional-scale-1959', 0, max(ordinal)+1, 'titled',
    '{"type":"titled","title":"blueindigoprobefiction","author":{"kind":"person"}}', 65000
  FROM events WHERE session_id='fictional-scale-1959' AND generation=0;`)
for (const build of ['after','before']) await palette(build)

for (const [build, twice, round] of [
  ['before',false,1],['beforeFirst',false,1],['beforeSecond',false,1],['after',false,1],
  ['after',false,2],['beforeSecond',false,2],['beforeFirst',false,2],['before',false,2],
  ['before',true,1],['after',true,1],
]) await fixed(build, twice, round)
