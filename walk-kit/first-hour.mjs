import { verifyVersion } from './release-checks.mjs'
import { cleanup, compose, cy, fakeClaude, install, nativeShot, note, page, quit, shot, start, words } from './desktop.mjs'

const prompt = 'Please make a picnic checklist for four friends and save it so I can find it tomorrow.'
const finish = 'The picnic checklist is ready. I saved it here so you can open it again.'
const file = 'Picnic checklist'
const line = 'Bring a blue blanket'
let stage = 'installer'

try {
  try {
    await install('candidate', true)
  } catch (error) {
    if (process.platform !== 'win32') throw error
    note('Visible installer did not finish: ' + String(error.stderr ?? error.message).trim().slice(0, 650))
    await install('candidate')
  }
  stage = 'first start'
  await start()
  await shot('01-first-start')
  await verifyVersion('0.2.106', 'fresh')
  nativeShot('01-native-app')
  const firstDate = await page.evaluate(() => new Date().toLocaleDateString('en-CA'))
  await cy('new-conversation').click()
  await shot('02-first-conversation-without-connection')

  stage = 'connect a fictional account'
  await fakeClaude()

  stage = 'first agent and message'
  await compose(prompt)
  await shot('07-ready-to-send')
  await cy('send-prompt').click()
  await page.getByText(prompt, { exact: true }).first().waitFor({ timeout: 60000 })

  stage = 'approval'
  await cy('permission-allow').waitFor({ timeout: 120000 })
  await shot('08-approval')
  await cy('permission-allow').click()

  stage = 'finished work and file'
  await words(finish).waitFor({ timeout: 120000 })
  await cy('shown-file-open').waitFor({ timeout: 45000 })
  await shot('09-answer-with-file')
  await cy('shown-file-open').click()
  await words(line).waitFor({ timeout: 45000 })
  await shot('10-first-file-opened')
  await page.keyboard.press('Escape')
  stage = 'check the finished task'
  await cy('main-tab-tasks').click()
  const root = cy('task-tree-root')
  await root.waitFor()
  if (await root.getAttribute('aria-expanded') === 'false') await root.click()
  const completed = cy('task-tree-ended')
  await completed.waitFor()
  if (await completed.getAttribute('aria-expanded') === 'false') await completed.click()
  const task = page.locator('[data-cy^="task-tree-row-"].ended:visible').filter({ hasText: 'Make the picnic checklist' }).first()
  await task.locator('[data-cy="work-report-outcome"]').getByText('Done', { exact: true }).waitFor()
  await shot('10b-task-marked-done')
  await quit()

  stage = 'find the file after reopen'
  const nextDayZone = await (async () => {
    const now = new Date()
    const candidates = ['Pacific/Kiritimati', 'Etc/GMT-12', 'Pacific/Apia']
    return candidates.find((zone) =>
      now.toLocaleDateString('en-CA', { timeZone: zone }) !== firstDate)
  })()
  await start({ timezone: nextDayZone })
  const reopenDate = await page.evaluate(() => ({
    day: new Date().toLocaleDateString('en-CA'),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }))
  note('First calendar date ' + firstDate + '; reopened ' + JSON.stringify(reopenDate) + '. Elapsed time is a normal short quit and reopen.')
  await cy('rail-files').click()
  await cy('files-page').waitFor()
  await words(file).waitFor({ timeout: 45000 })
  await shot('11-file-found-in-files')
  const row = page.locator('[data-cy="documents-list"]').locator('[data-cy="shown-file-open"]:visible').first()
  if (await row.isVisible()) await row.click()
  else await words(file).click()
  await words(line).waitFor({ timeout: 45000 })
  await shot('12-file-reopened')
  note('PASS first start, connection, first message, approval, finished file, and rediscovery after reopen.')
} catch (error) {
  note('STOPPED at ' + stage + ': ' + error.message.slice(0, 800))
  if (page) await shot('stopped').catch(() => {})
  nativeShot('stopped-native')
  process.exitCode = 1
} finally {
  await cleanup()
}
