import { execFileSync } from 'node:child_process'
import { appendFile, rename } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('Use the hosted Apple silicon lane')

const root = process.argv[2]
const desktop = resolve('apps/desktop')
const electron = join(desktop, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const { _electron } = createRequire(join(desktop, 'package.json'))('playwright')
const data = join(root, 'data')
const home = join(root, 'home')
const resultFile = join(root, 'results/results.jsonl')
let activeBuild

async function use(build) {
  if (activeBuild === build) return
  const output = join(desktop, 'out')
  if (activeBuild !== undefined) await rename(output, join(root, activeBuild + '-out'))
  await rename(join(root, build + '-out'), output)
  activeBuild = build
}

async function start(build, condition, round, choose = false) {
  if (condition === 'cold') {
    execFileSync('sync')
    execFileSync('sudo', ['/usr/sbin/purge'])
  }
  const launchAt = Date.now()
  let app
  let ownedProcess
  const row = { build, condition, round }
  try {
    app = await _electron.launch({
      executablePath: electron,
      args: [
        desktop, '--user-data-dir=' + data, '--use-mock-keychain', '--brobot-claude-code=/usr/bin/false',
      ],
      env: {
        HOME: home,
        CFFIXED_USER_HOME: home,
        TMPDIR: process.env.RUNNER_TEMP,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        BROCREW_SKIP_UPDATE_CHECK: '1',
      },
      timeout: 120_000,
    })
    ownedProcess = app.process()
    const page = await app.firstWindow({ timeout: 120_000 })
    row.window = Date.now() - launchAt

    if (choose) {
      const first = page.locator('[data-cy^="open-session-"]').first()
      await first.waitFor({ state: 'visible', timeout: 120_000 })
      await page.locator('[data-cy=setup-close]').first().click({ timeout: 2_000 }).catch(() => {})
      await first.click({ timeout: 20_000 })
    }
    const measured = await page.waitForFunction(() => {
      const times = (window.startupComparison ??= {})
      const now = Date.now()
      if (document.querySelector('[data-cy^="open-session-"]')) times.list ??= now
      const transcript = document.querySelector('[data-cy=transcript]')
      if (transcript?.innerText.includes('fictional conversation checks a recorded implementation')) {
        times.words ??= now
        if (!transcript.closest('[data-cy=linked-history]')) times.full ??= now
      }
      return times.list && times.words && times.full ? times : null
    }, undefined, { timeout: 150_000 })
    const times = await measured.jsonValue()
    for (const [key, at] of Object.entries(times)) row[key] = at - launchAt
    if (condition === 'prime') await sleep(3_000)
  } catch (error) {
    row.error = String(error).slice(0, 700)
  } finally {
    const closed = await Promise.race([
      app?.close().then(() => true).catch(() => false) ?? true,
      sleep(20_000, false, { ref: false }),
    ])
    if (!closed && ownedProcess?.exitCode === null && ownedProcess.signalCode === null) {
      ownedProcess.kill('SIGKILL')
      row.error ??= 'The app did not close before the next trial'
    }
    console.log(JSON.stringify(row))
    await appendFile(resultFile, JSON.stringify(row) + '\n')
  }
  if (row.error !== undefined) throw new Error(row.error)
}

for (let round = 1; round <= 5; round += 1) {
  const order = round % 2 === 1 ? ['main', 'preview'] : ['preview', 'main']
  for (const build of order) {
    await use(build)
    await start(build, 'prime', round, round === 1 && build === 'main')
    await start(build, 'cold', round)
    await start(build, 'warm', round)
  }
}
