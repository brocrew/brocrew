import { execFileSync } from 'node:child_process'
import { access, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('The benchmark needs a disposable hosted Apple silicon runner')

const root = process.argv[2]
const results = join(root, 'results')
const desktop = resolve('apps/desktop')
const electron = join(desktop, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const { _electron } = createRequire(join(desktop, 'package.json'))('playwright')
const data = join(root, 'data')
const home = join(root, 'home')

async function listingAnswered(path) {
  try {
    await access(path + '.listing-complete')
    return true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    return false
  }
}

async function start(build, round, prime = false) {
  const run = build + '-' + round
  const trace = join(results, run + '-main.json')
  if (!prime) {
    execFileSync('sync')
    execFileSync('sudo', ['/usr/sbin/purge'])
  }
  const at = Date.now()
  const app = await _electron.launch({
    executablePath: electron,
    args: [
      desktop, '--user-data-dir=' + data, '--use-mock-keychain', '--brobot-claude-code=/usr/bin/false',
    ],
    env: {
      HOME: home, CFFIXED_USER_HOME: home, TMPDIR: process.env.RUNNER_TEMP,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin', BROCREW_SKIP_UPDATE_CHECK: '1',
      STARTUP_TIMING_TRACE: trace,
    },
    timeout: 120_000,
  })
  const processOwned = app.process()
  const observations = []
  const images = []
  let pageAt
  try {
    const page = await app.firstWindow({ timeout: 120_000 })
    await page.locator('[data-cy=setup-close]').first().click({ timeout: 1_000 }).catch(() => {})
    await page.locator('[data-cy=rail-waiting]').waitFor({ state: 'visible', timeout: 90_000 })
    if (prime) {
      await page.locator('[data-cy^=open-session-]').first().waitFor({ state: 'visible', timeout: 180_000 })
    } else {
      pageAt = Date.now() - at
      await page.locator('[data-cy=rail-waiting]').click({ timeout: 30_000 })
      await page.locator('[data-cy=waiting-on-you]').waitFor({ state: 'visible', timeout: 30_000 })
    }
    let last = ''
    let fullFootage = false
    let finalSlack
    while (Date.now() - at < 165_000) {
      const fullListing = await listingAnswered(trace)
      const state = await page.evaluate(() => {
        const content = (element) => element?.textContent?.trim() ?? null
        const scope = document.querySelector('[data-cy=waiting-on-you]')
        const rail = document.querySelector('[data-cy=rail-waiting]')
        const pill = [...(scope?.querySelectorAll('[data-cy^=waiting-pill-count-]') ?? [])]
          .map((el) => [el.getAttribute('data-cy'), content(el)])
        const section = [...document.querySelectorAll('[data-cy^=rail-count-], [data-cy=rail-needs-you]')]
          .map((el) => [el.getAttribute('data-cy'), content(el)])
        const messages = [...(scope?.querySelectorAll('.none, .reading, [role=status]') ?? [])]
          .filter((el) => el.getClientRects().length > 0).map(content)
        return {
          visible: Boolean(scope), railCount: content(rail?.querySelector('[data-cy=waiting-badge]')),
          railCountTitle: rail?.querySelector('[data-cy=waiting-badge]')?.getAttribute('title') ?? null,
          railDescription: rail?.getAttribute('aria-description') ?? null,
          pill, section, messages,
          rendered: [...document.querySelectorAll('[data-cy^=open-session-]')].length,
          page: scope?.innerText.slice(0, 900) ?? null,
        }
      })
      const elapsed = Date.now() - at
      const now = JSON.stringify({ fullListing, ...state })
      if (now !== last) {
        observations.push({ elapsed, fullListing, ...state })
        last = now
      }
      const counts = Object.fromEntries(state.pill)
      const hasQuestions = Number(counts['waiting-pill-count-questions']) >= 2
      const hasApprovals = Number(counts['waiting-pill-count-permissions'] ?? counts['waiting-pill-count-approvals']) >= 2
      const reachedComplete = fullListing && hasQuestions && hasApprovals
      if (!prime) {
        const sample = images.length === 0 ? 'page-open' :
          !fullListing && elapsed >= 25_000 && !images.includes('during-list') ? 'during-list' :
          fullListing && !fullFootage ? 'list-answered' :
          reachedComplete && !images.includes('cards-ready') ? 'cards-ready' : null
        if (sample) {
          await page.screenshot({ path: join(results, run + '-' + sample + '.png'), timeout: 12_000 })
          images.push(sample)
          if (fullListing) fullFootage = true
        }
      }
      if (fullListing && (prime || reachedComplete)) {
        finalSlack ??= Date.now()
        if (Date.now() - finalSlack >= 2_000) break
      }
      await sleep(230)
    }
  } finally {
    await writeFile(join(results, run + '-ui.json'), JSON.stringify({ at, pageAt, observations, images }))
    const closed = await Promise.race([
      app.close().then(() => true).catch(() => false),
      sleep(60_000, false, { ref: false }),
    ])
    if (!closed) {
      if (processOwned.exitCode === null && processOwned.signalCode === null) processOwned.kill('SIGKILL')
      throw new Error('The owned test process did not close after waiting-page observation')
    }
  }
}

await rename(join(root, 'after-out'), join(desktop, 'out'))
await start('after', 'prime', true)
let current = 'after'
for (const [i, build] of ['before', 'after', 'after', 'before'].entries()) {
  if (build !== current) {
    await rename(join(desktop, 'out'), join(root, current + '-out'))
    await rename(join(root, build + '-out'), join(desktop, 'out'))
    current = build
  }
  await start(build, i + 1)
}
