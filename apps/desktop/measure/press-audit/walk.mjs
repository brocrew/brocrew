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
  page.on('console', message => faults.push(message.text()))
  await page.waitForURL(/index\.html$/, {timeout: 10000})
  const find = name => page.locator(`[data-cy="${name}"]`)
  let desktopReady = true
  try { await find('rail-conversations').waitFor({ timeout: 10000 }) }
  catch (error) { desktopReady = false; faults.push(error.message) }
  if (desktopReady) for (const [name,press] of [
    ['answer-cancel', async () => {
      const row = page.getByText('Fictional inventory',{exact:true}).first()
      await row.click({timeout:12000})
      await find('conversation-pane').waitFor({timeout:15000})
      const answer = find('answered-question')
      await answer.locator('[data-cy="exchange-toggle"]').click()
      const cancel = answer.locator('[data-cy="cancel-queued"]')
      await cancel.screenshot({path:join(out,'answer-cancel-button.png'),timeout:6000})
      const before = await page.evaluate(() => window.pressEvidence.calls())
      await cancel.click()
      await page.waitForTimeout(300)
      const after = await page.evaluate(() => window.pressEvidence.calls())
      const stillQueued = await cancel.isVisible()
      const text = await answer.innerText()
      const control = find('cancel-queued').and(page.locator(':visible')).last()
      await control.click({timeout:3000})
      return {before,after,stillQueued,text,control:await page.evaluate(() => window.pressEvidence.calls())}
    }],
    ['archived-moved-from', async () => {
      await find('rail-sessions').click({timeout:8000})
      await page.getByText('Archived fictional inventory',{exact:true}).first().click({timeout:12000})
      const button = find('linked-history').locator('[data-cy="moved-from"]')
      await button.screenshot({path:join(out,'archived-moved-from-button.png'),timeout:6000})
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
  try {
    let recovery = app.windows().find(w => w.url().endsWith('/recovery.html'))
    if (!recovery) recovery = app.windows().find(w => w !== page) ?? await app.waitForEvent('window', {timeout:10000})
    await recovery.waitForURL(/recovery\.html$/, {timeout:10000})
    await recovery.locator('[data-cy="recovery-conversation"]').getByText('Archived fictional inventory').click({timeout:15000})
    const link = recovery.locator('[data-cy="moved-from"]')
    await link.screenshot({path:join(out,'recovery-moved-from-button.png'),timeout:6000})
    const before = await recovery.evaluate(() => window.pressEvidence.calls())
    await link.click()
    await recovery.waitForTimeout(300)
    const after = await recovery.evaluate(() => window.pressEvidence.calls())
    await writeFile(join(out,'recovery-moved-from.json'),JSON.stringify({
      before,after,title:await recovery.locator('[data-cy="recovery-reader-title"]').innerText(),
    },null,2))
    await recovery.screenshot({path:join(out,'recovery-moved-from-after.png')})
  } catch (error) {
    await writeFile(join(out,'recovery-moved-from.json'),JSON.stringify({error:error.message},null,2))
  }
} finally {
  if (page) {
    await writeFile(join(out,'diagnostics.json'),JSON.stringify({faults,...await page.evaluate(() => ({url: location.href, scripts: [...document.scripts].map(script => script.src), body: document.body.innerText, bridge: Object.keys(window.api ?? {})}))},null,2))
    await page.screenshot({path:join(out,'window.png')})
  }
  await app.close()
}
