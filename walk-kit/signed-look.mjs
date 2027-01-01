import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  throw new Error('A disposable hosted runner is required.')
}
mkdirSync('out', { recursive: true })
let browser
try {
  for (let i = 0; i < 24; i++) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 2500 }).catch(() => null)
    if (browser) break
    await wait(2000)
  }
  if (!browser) throw new Error('No BroCrew renderer opened within the wait.')
  let page
  for (let i = 0; i < 24; i++) {
    page = browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith('file:'))
    if (page) break
    await wait(2000)
  }
  if (!page) throw new Error('No BroCrew window attached.')
  await page.locator('[data-cy="new-conversation"]:visible').first().waitFor({ timeout: 45000 })
  const info = await page.evaluate(() => window.api.getAppInfo())
  const version = page.locator('[data-cy="rail-version"]:visible').first()
  const label = await version.getAttribute('aria-label', { timeout: 10000 })
  const stage = process.env.LOOK_STAGE || 'first-open'
  const conversationCount = await page.locator('[data-cy^="open-session-"]:visible').count()
  writeFileSync('out/' + stage + '-about.json', JSON.stringify({
    version: info.version,
    build: info.build,
    label,
    conversationCount,
    workspace: info.workspace,
  }, null, 2))
  await page.screenshot({ path: 'out/' + stage + '-app.png' })
  if (process.env.CHECK_EMPTY_WORKSPACE === '1' && conversationCount !== 0) {
    throw new Error('The Desktop copy opened with visible existing conversations.')
  }
  if (info.version !== '0.2.106' || !label?.split(/[^0-9.]+/).includes('0.2.106')) {
    throw new Error('The open app did not show 0.2.106.')
  }
  if (process.env.EXPECTED_RELEASE_COMMIT && info.build?.commit !== process.env.EXPECTED_RELEASE_COMMIT) {
    throw new Error('The running app build does not identify the signed release source.')
  }
} finally {
  if (browser) await browser.close()
}
