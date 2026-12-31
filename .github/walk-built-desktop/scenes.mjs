import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as app from './lib.mjs'

const { OUT, cy, check, providers, addKey, newConversation, results } = app
const website = 'http://127.0.0.1:9472/field-guide'
let websiteOpened = false
const server = createServer((request, response) => {
  if (request.url !== '/field-guide') {
    response.writeHead(404).end()
    return
  }
  websiteOpened = true
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end('<!doctype html><title>Garden field guide</title><h1>Garden field guide</h1><p>This page is made up for the walk.</p>')
})

function visible(cyName) {
  return app.page.locator(`[data-cy="${cyName}"]:visible`).first()
}
async function photo(name) {
  await app.page.screenshot({ path: join(OUT, `${name}.png`), timeout: 10_000 })
}
async function label(name, within = app.page) {
  const button = within.getByRole('button', { name, exact: true }).first()
  await button.click()
}
const side = () => app.page.locator('.rail-destinations')
async function openConversation() {
  await cy('rail-conversations').click()
  await app.page.locator('[data-cy^="open-session-"]:visible').first().click()
  await visible('transcript').waitFor()
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(9472, '127.0.0.1', resolve)
  })
  await app.start()
  await providers()
  await cy('provider-tile-claude').click()
  const install = app.page.locator('[data-cy="provider-install"]:visible button').first()
  if (await install.count()) {
    await install.click()
    await app.page.locator('[data-cy="connection-add-api-key"]:visible:not([disabled])').first()
      .waitFor({ timeout: 300_000 })
  }
  await addKey('sk-ant-made-up-good-walk')
  await check('The menu and the mode choice', async () => {
    await cy('new-conversation').click()
    await visible('choose-ask').waitFor()
    await visible('choose-auto').waitFor()
    await visible('rail-waiting').waitFor()
    await photo('01-new-conversation')
    return 'Ask, Auto and Waiting on you were visible.'
  })
  await newConversation('Plan a small garden and show me the result.')
  await app.page.getByText('The garden plan is ready.', { exact: false }).first().waitFor({ timeout: 90_000 })
  await check('The result opens beside the conversation', async () => {
    await photo('02-conversation')
    await visible('shown-file-open').click()
    await visible('saved-page').waitFor()
    return 'Opened the saved-page frame from the conversation.'
  })
  await check('Saved page renders and accepts typing', async () => {
    try {
      const frame = app.page.frameLocator('[data-cy="saved-page"]:visible')
      await frame.getByRole('heading', { name: 'Garden plan', exact: true }).waitFor({ timeout: 15_000 })
      const field = frame.getByRole('textbox', { name: 'Seedlings', exact: true })
      await field.pressSequentially('Four', { timeout: 10_000 })
      assert.equal(await field.inputValue(), 'Four')
      return 'The Garden plan heading rendered and the Seedlings field accepted typing.'
    } finally {
      await photo('03-saved-page')
    }
  })
  await check('Website globe', async () => {
    await visible('message-link-beside').click()
    await visible('website-address').waitFor()
    assert.equal(await visible('website-address').inputValue(), website)
    await app.page.waitForFunction(() => !!document.querySelector('[data-cy="website-page"]'))
    for (let attempt = 0; !websiteOpened && attempt < 30; attempt++) await app.sleep(250)
    assert(websiteOpened, 'The made-up website did not receive a request.')
    await photo('04-website')
    return 'The globe opened the made-up website in the panel.'
  })
  await check('Waiting on you', async () => {
    await cy('rail-waiting').click()
    await app.page.getByText('How many seedlings shall we order?', { exact: false }).first().waitFor()
    await photo('05-waiting')
    return 'The made-up question was listed under Waiting on you.'
  })
  await check('Files and Sort', async () => {
    await label('Files', side())
    await visible('files-page').waitFor()
    await app.page.getByText('Garden plan', { exact: true }).first().waitFor()
    const sort = visible('files-order')
    await sort.selectOption('name')
    assert.equal(await sort.inputValue(), 'name')
    await photo('06-files')
    return 'The shown file appeared in Files and the Name order could be selected.'
  })
  await check('Tasks and Graph', async () => {
    await openConversation()
    await visible('main-tab-tasks').click()
    await visible('conversation-tasks').waitFor()
    await photo('07-tasks')
    await visible('main-tab-graph').click()
    await visible('conversation-graph').waitFor()
    await photo('08-graph')
    return 'Both views opened. This step does not check task expansion, card order or resize.'
  })
  if (results.some((one) => !one.ok)) process.exitCode = 1
} catch (error) {
  await writeFile(join(OUT, 'walk-error.txt'), String(error.stack ?? error))
  process.exitCode = 1
} finally {
  try { await app.quit() } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}
