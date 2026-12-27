import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { freePort } from '../lib/free-port.mjs'
import { createOwnedProcessLifecycle } from '../lib/owned-process.mjs'
import { descendantsOf } from '../lib/owned-teardown.mjs'
import {
  createWindowsLifecycle,
  parseProcessTable,
  whoHoldsPortOnWindows,
} from '../lib/windows-owned-launch.mjs'
import { RendererCdp } from '../lib/renderer-cdp.mjs'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
  throw new Error('This walk only runs on a hosted runner.')

const windows = process.platform === 'win32'
const desktop = resolve('apps/desktop')
const require = createRequire(join(desktop, 'package.json'))
const program = require('electron')
const Database = require('better-sqlite3')
const evidence = resolve(process.env.SCRATCH_EVIDENCE)
mkdirSync(evidence, { recursive: true })

async function until(probe, maxMs, description) {
  const deadline = Date.now() + maxMs
  while (Date.now() < deadline) {
    const answer = probe()
    if (answer !== null && answer !== undefined && answer !== false) return answer
    await pause(40)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

function windowsProcessTable() {
  const ask = [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,@{n='Created';e={$_.CreationDate.ToFileTimeUtc()}} | ConvertTo-Json -Compress",
  ]
  const r = spawnSync('powershell.exe', ask, {
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true,
  })
  if (r.status !== 0) throw new Error(r.stderr ?? String(r.error))
  return parseProcessTable(r.stdout)
}

async function launch(root, data, control, mode, log) {
  mkdirSync(control, { recursive: true })
  const home = join(root, 'home')
  const appData = join(home, 'appdata')
  const local = join(home, 'localdata')
  for (const folder of [home, appData, local]) mkdirSync(folder, { recursive: true })
  const env = {
    ...process.env,
    HOME: home,
    CFFIXED_USER_HOME: home,
    USERPROFILE: home,
    APPDATA: appData,
    LOCALAPPDATA: local,
    XDG_CONFIG_HOME: appData,
    XDG_DATA_HOME: local,
    BROCREW_SKIP_UPDATE_CHECK: '1',
    SCRATCH_QUIT_WALK: control,
    SCRATCH_QUIT_MODE: mode,
  }
  delete env.ELECTRON_RUN_AS_NODE
  const port = await freePort()
  const child = spawn(
    program,
    [
      `--user-data-dir=${data}`,
      `--remote-debugging-port=${port}`,
      '--brobot-hidden',
      '--use-mock-keychain',
      '--enable-logging=stderr',
      '.',
    ],
    { cwd: desktop, env, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let outcome = null
  const exited = new Promise((done) => {
    child.once('exit', (code, signal) => {
      outcome = { at: Date.now(), code, signal }
      done(outcome)
    })
    child.once('error', (error) => {
      outcome = { at: Date.now(), error: error.message }
      done(outcome)
    })
  })
  let output = ''
  for (const channel of [child.stdout, child.stderr])
    channel.on('data', (chunk) => {
      output += chunk
      appendFileSync(log, chunk)
    })
  let life
  try {
    life = await until(
      () => {
        if (outcome)
          throw new Error(`App exited while taking ownership: ${JSON.stringify(outcome)}`)
        try {
          return windows
            ? createWindowsLifecycle({
                launcherPid: child.pid,
                readTable: windowsProcessTable,
                attempts: 4,
              })
            : createOwnedProcessLifecycle({
                launcherPid: child.pid,
                discoverDescendants: descendantsOf,
              })
        } catch {
          return null
        }
      },
      6_000,
      'a verified launched pid',
    )
  } catch (error) {
    writeFileSync(log, output)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    throw error
  }
  return {
    pid: child.pid,
    port,
    exited,
    outcome: () => outcome,
    output: () => output,
    reap: () => {
      writeFileSync(log, output)
      return life.kill9()
    },
    refresh: () => life.refreshDescendants(),
    owns: (pids) => pids.every((pid) => life.identities.some((item) => item.pid === pid)),
  }
}

function ledger(data) {
  const db = new Database(join(data, 'brobot2.sqlite'), { readonly: true, fileMustExist: true })
  try {
    const history = createHash('sha256')
    let rows = 0
    for (const { payload } of db
      .prepare("SELECT payload FROM events WHERE session_id='quit-walk-history' ORDER BY ordinal")
      .iterate()) {
      history.update(payload)
      rows++
    }
    return {
      integrity: db.pragma('integrity_check', { simple: true }),
      rows,
      history: history.digest('hex'),
      sessions: db.prepare('SELECT count(*) AS count FROM provider_session').get().count,
      held: db
        .prepare(
          `
        SELECT s.id, s.closed_by_the_quit_at AS quit, e.type, e.payload
        FROM provider_session AS s LEFT JOIN events AS e ON e.session_id=s.id
        WHERE s.id IN ('quit-walk-held','quit-walk-marked')
        AND (e.type IN ('message_queued','message_unqueued','user_turn') OR e.type IS NULL)
        ORDER BY s.id,e.ordinal
      `,
        )
        .all()
        .map(({ payload, ...row }) => ({ ...row, event: payload ? JSON.parse(payload) : null })),
      draft:
        db.prepare("SELECT entry FROM draft WHERE slot='session:quit-walk-held'").get()?.entry ??
        null,
    }
  } finally {
    db.close()
  }
}

function marker(folder, name) {
  const file = join(folder, name + '.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

async function picture(cdp, folder, name) {
  try {
    const view = await cdp.evaluateExpression('document.body.innerText.slice(0, 30000)')
    writeFileSync(join(folder, name + '.txt'), view)
    const result = await cdp.call('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(folder, name + '.png'), Buffer.from(result.data, 'base64'))
  } catch (error) {
    writeFileSync(join(folder, name + '-capture-error.txt'), String(error))
  }
}

function desktopPicture(folder, name) {
  const file = join(folder, name + '.png')
  if (!windows) {
    const r = spawnSync('/usr/sbin/screencapture', ['-x', file], {
      encoding: 'utf8',
      timeout: 5_000,
    })
    if (r.status !== 0) writeFileSync(join(folder, name + '.txt'), r.stderr ?? String(r.error))
    return
  }
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$b=[Windows.Forms.SystemInformation]::VirtualScreen',
        '$i=[Drawing.Bitmap]::new($b.Width,$b.Height)',
        '$g=[Drawing.Graphics]::FromImage($i)',
        '$g.CopyFromScreen($b.Left,$b.Top,0,0,$i.Size)',
        '$i.Save($env:SCRATCH_SCREEN,[Drawing.Imaging.ImageFormat]::Png)',
      ].join('; '),
    ],
    { env: { ...process.env, SCRATCH_SCREEN: file }, encoding: 'utf8', timeout: 5_000 },
  )
  if (!existsSync(file)) writeFileSync(join(folder, name + '.txt'), r.stderr ?? String(r.error))
}

async function renderer(app) {
  const untilAt = Date.now() + 30_000
  while (Date.now() < untilAt) {
    if (app.outcome())
      throw new Error(`App exited before its renderer opened: ${JSON.stringify(app.outcome())}`)
    let target
    try {
      const response = await fetch(`http://127.0.0.1:${app.port}/json/list`, {
        signal: AbortSignal.timeout(1_000),
      })
      const targets = await response.json()
      target = targets.find(
        (item) => item.type === 'page' && item.url && item.url !== 'about:blank',
      )
    } catch {}
    if (target?.webSocketDebuggerUrl) {
      app.refresh()
      const port = whoHoldsPortOnWindows(app.port)
      if (port.state !== 'held' || !app.owns(port.pids))
        throw new Error('The renderer port is not owned by this launch.')
      const cdp = await RendererCdp.connect(target.webSocketDebuggerUrl, { boundMs: 3_000 })
      await pause(1_500)
      return cdp
    }
    await pause(200)
  }
  throw new Error('Renderer did not open within 30 seconds')
}

for (const mode of ['idle', 'long', 'reader-stall', 'database-stall', 'reader-boundary']) {
  const scenario = mode
  const root = mkdtempSync(join(tmpdir(), 'bbqt-'))
  const data = join(root, 'd')
  const first = join(root, 'initial')
  const reopen = join(root, 'reopen')
  const folder = join(evidence, scenario)
  mkdirSync(folder, { recursive: true })
  const row = { scenario }
  console.log('Starting ' + scenario)
  let firstApp
  let nextApp
  try {
    firstApp = await launch(root, data, first, mode, join(folder, 'initial.log'))
    const cdp = await renderer(firstApp)
    await picture(cdp, folder, 'before-quit')
    row.seed = marker(first, 'seeded')
    writeFileSync(join(first, 'begin'), '')
    row.began = await until(() => marker(first, 'begun'), 20_000, 'committed fixture messages')
    if (mode !== 'idle') {
      row.reading = await until(() => marker(first, 'reading'), 20_000, 'the SQLite transaction')
    }
    writeFileSync(join(first, 'first-quit'), '')
    row.first = await until(() => marker(first, 'first-quit'), 4_000, 'the first quit request')
    if (mode === 'reader-boundary' || mode === 'reader-stall') {
      await pause(mode === 'reader-stall' ? 22_000 : 300)
      row.aliveAfterOneQuit = firstApp.outcome() === null
      if (row.aliveAfterOneQuit) {
        await Promise.race([picture(cdp, folder, 'first-quit-still-waiting'), pause(1_500)])
        writeFileSync(join(first, 'repeat-quit'), '')
        row.repeat = await until(
          () => marker(first, 'repeat-quit'),
          4_000,
          'the repeated quit request',
        )
      }
    }
    cdp.close()
    row.exit = await until(firstApp.outcome, 35_000, 'the built app to exit')
    row.readResult = marker(first, 'read-result')
    row.forcedEnter = marker(first, 'forced-enter')
    row.fatal = firstApp.output().match(/FATAL ERROR: .+/g) ?? []
    row.quitPhases = firstApp
      .output()
      .split(/\r?\n/)
      .filter((line) =>
        /did not finish shutting|BroCrew shut down in|Electron's (will-quit|quit)|Scratch walk|is being stopped now/.test(
          line,
        ),
      )
    desktopPicture(folder, 'desktop-after-exit')
    await pause(2_000)
    desktopPicture(folder, 'desktop-after-exit-later')
    row.firstReap = firstApp.reap()
    firstApp = null
    row.beforeReopen = ledger(data)
    nextApp = await launch(root, data, reopen, 'reopen', join(folder, 'reopen.log'))
    const next = await renderer(nextApp)
    await pause(2_000)
    await picture(next, folder, 'after-reopen')
    row.afterReopen = ledger(data)
    await next.evaluateExpression(`(() => { const later = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Later.')
      later?.click()
      return true })()`)
    await pause(500)
    row.openedHeld =
      await next.evaluateExpression(`(() => { const row = document.querySelector('[data-cy="open-session-quit-walk-held"], [data-cy="open-starred-quit-walk-held"]')
      row?.click()
      return Boolean(row) })()`)
    await pause(1_000)
    await picture(next, folder, 'held-after-reopen')

    next.close()
    writeFileSync(join(reopen, 'first-quit'), '')
    row.reopenExit = await until(nextApp.outcome, 20_000, 'the reopened app to quit')
  } catch (error) {
    row.failure = error.stack ?? String(error)
    process.exitCode = 1
  } finally {
    const firstCleanup = firstApp?.reap()
    const nextCleanup = nextApp?.reap()
    row.cleanup = [firstCleanup, nextCleanup].filter(Boolean)
    writeFileSync(join(folder, 'report.json'), JSON.stringify(row, null, 2))
    console.log(
      JSON.stringify({
        scenario,
        failure: row.failure,
        exit: row.exit,
        fatal: row.fatal,
        seed: row.seed,
        readResult: row.readResult,
        aliveAfterOneQuit: row.aliveAfterOneQuit,
        before: row.beforeReopen?.integrity,
        after: row.afterReopen?.integrity,
      }),
    )
    if ([row.firstReap, ...row.cleanup].filter(Boolean).every((result) => result.complete))
      rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  }
}
