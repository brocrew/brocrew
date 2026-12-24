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
  await find('rail-conversations').waitFor({timeout:15000})
  const pane = find('conversation-pane')
  if (!(await pane.isVisible())) {
    await find('rail-conversations').getByText(/Fictional inventory/).first().click({timeout:12000})
  }
  await pane.waitFor({timeout:15000})
  const answer = find('answered-question')
  await answer.locator('[data-cy="exchange-toggle"]').click({timeout:8000})
  const cancel = answer.locator('[data-cy="cancel-queued"]')
  await cancel.screenshot({path:join(out,'answer-cancel-button.png'),timeout:6000})
  const before = await page.evaluate(() => window.pressEvidence.calls())
  await cancel.click({timeout:6000})
  await page.waitForTimeout(300)
  const after = await page.evaluate(() => window.pressEvidence.calls())
  const stillQueued = await cancel.isVisible()
  const text = await answer.innerText()
  await page.screenshot({path:join(out,'answer-cancel-after.png')})
  const ordinary = find('cancel-queued').and(page.locator(':visible')).last()
  let control
  try {
    await ordinary.click({timeout:4000})
    control = await page.evaluate(() => window.pressEvidence.calls())
  } catch (error) {
    control = {error:error.message}
  }
  await writeFile(join(out,'answer-cancel.json'),JSON.stringify({before,after,stillQueued,text,control},null,2))
} finally {
  if (page) {
    await writeFile(join(out,'diagnostics.json'),JSON.stringify({faults,...await page.evaluate(() => ({url: location.href, scripts: [...document.scripts].map(script => script.src), body: document.body.innerText, bridge: Object.keys(window.api ?? {})}))},null,2))
    await page.screenshot({path:join(out,'window.png')})
  }
  await app.close()
}
