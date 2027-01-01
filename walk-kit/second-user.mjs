import { chromium } from 'playwright-core'
import { writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

const port = Number(process.argv[2])
let browser
try {
  for (let attempt = 0; attempt < 30; attempt++) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 2500 }).catch(() => null)
    if (browser) break
    await wait(1000)
  }
  if (!browser) throw new Error('No renderer in the Standard user session.')
  const page = browser.contexts()[0].pages().find(p => p.url().startsWith('file:'))
  const cy = (key) => page.locator('[data-cy="' + key + '"]:visible').first()
  await cy('new-conversation').waitFor({ timeout: 60000 })
  const info = await page.evaluate(() => window.api.getAppInfo())
  const conversations = await page.locator('[data-cy^="open-session-"]:visible').count()
  writeFileSync('out/second-user-workspace.json', JSON.stringify({ version: info.version, workspace: info.workspace, conversations }, null, 2))
  await page.screenshot({ path: 'out/07-empty-desktop-copy.png' })
  if (info.version !== '0.2.106' || conversations !== 0) throw new Error('First workspace was not empty on 0.2.106.')
  await cy('rail-settings').click()
  await page.getByRole('tab', { name: 'Providers', exact: true }).click()
  await cy('provider-tile-claude').click()
  await page.screenshot({ path: 'out/08-claude-provider.png' })
  const install = page.locator('[data-cy="provider-install"]:visible button').first()
  if (await install.isVisible()) {
    await install.click()
    await page.screenshot({ path: 'out/09-install-claude.png' })
  }
  const add = cy('connection-add')
  const key = cy('connection-add-api-key')
  await add.or(key).first().waitFor({ timeout: 120000 })
  if (await add.isVisible()) await add.click()
  await page.screenshot({ path: 'out/10-provider-sign-in-choice.png' })
  await key.click()
  await page.locator('input[type="password"]:visible').fill('sk-ant-made-up-good-walk')
  await page.keyboard.press('Enter')
  await page.getByText(/^Ready$/i).first().waitFor({ timeout: 75000 })
  await page.screenshot({ path: 'out/11-fictional-connection-ready.png' })
} finally {
  if (browser) await browser.close()
}
