import { _electron } from 'playwright'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const out = join(process.env.RUNNER_TEMP, 'press-evidence')
const data = await mkdtemp(join(process.env.RUNNER_TEMP,'press-app-'))
await mkdir(join(data,'home'))
const app = await _electron.launch({
  args:['--no-sandbox', fileURLToPath(new URL('./window.cjs',import.meta.url))],
  env:{...process.env,PRESS_DATA:data,HOME:join(data,'home'),XDG_CONFIG_HOME:join(data,'home'),BROCREW_SKIP_UPDATE_CHECK:'1'},
})
let page
const faults = []
try {
  page = await app.firstWindow()
  page.on('pageerror',(error) => faults.push(error.message))
  const find = name => page.locator(`[data-cy="${name}"]`)
  await find('rail-conversations').waitFor({timeout:20000})
  for (const [name,press] of [
    ['answer-cancel', async () => {
      const row = page.getByText('Fictional inventory',{exact:true}).first()
      await row.click({timeout:12000})
      await find('conversation-pane').waitFor({timeout:15000})
      const answer = find('answered-question')
      await answer.locator('[data-cy="exchange-toggle"]').click()
      const cancel = answer.locator('[data-cy="cancel-queued"]')
      await cancel.screenshot({path:join(out,'answer-cancel-button.png')})
      const before = await page.evaluate(() => window.pressEvidence.calls())
      await cancel.click()
      await page.waitForTimeout(300)
      const after = await page.evaluate(() => window.pressEvidence.calls())
      return {before,after,stillQueued:await cancel.isVisible(),text:await answer.innerText()}
    }],
    ['archived-moved-from', async () => {
      await find('rail-sessions').click({timeout:8000})
      await page.getByText('Archived fictional inventory',{exact:true}).first().click({timeout:12000})
      const button = find('linked-history').locator('[data-cy="moved-from"]')
      await button.screenshot({path:join(out,'archived-moved-from-button.png')})
      const before = await page.evaluate(() => window.pressEvidence.calls())
      await button.click()
      await page.waitForTimeout(300)
      const after = await page.evaluate(() => window.pressEvidence.calls())
      return {before,after,stillInArchived:await find('linked-history').isVisible(),text:await button.innerText()}
    }],
  ]) {
    try {
      await writeFile(join(out,name+'.json'),JSON.stringify(await press(),null,2))
    } catch (error) {
      await writeFile(join(out,name+'.json'),JSON.stringify({error:error.message},null,2))
    }
    await page.screenshot({path:join(out,name+'-after.png')})
  }
} finally {
  if (page) {
    await writeFile(join(out,'diagnostics.json'),JSON.stringify({faults,body:await page.locator('body').innerText()},null,2))
    await page.screenshot({path:join(out,'window.png')})
  }
  await app.close()
}
