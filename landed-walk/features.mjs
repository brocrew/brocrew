import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const control = '[data-cy="prompt-input"]:visible'
const transcript = '[data-cy="assistant-message"]'
const fixtureMessage = (key, plan) => `Walk ${key} DO64(${Buffer.from(plan).toString('base64')})`
const answerMarker = (key) => `Filed ${key}.`

export async function walkFeatures({
  page, cy, pane, api, open, typeAndSend, wait, until, test, shot, awaitAnswer,
  ids, server, serverAlias, history, sent, answered, WALK_DISK, WALK_EVIDENCE,
}) {
  const file = join(WALK_DISK, 'desk-0', 'berth-plan.md')
  const second = join(WALK_DISK, 'desk-1', 'tide-table.md')
  const summary = '# Berth plan\n\nThe paper boat uses slip seven.\n'
  const keep = async (id, key, path, title, change) => {
    await typeAndSend(id, fixtureMessage(key, `call show_to_person ${JSON.stringify({ target: path, title, ...(change ? { what_changed: change } : {}) })} ;; say ${answerMarker(key)}`))
    await awaitAnswer(id, key)
    await until(async () => (await api('documents')).some((entry) => entry.title === title), `${title} was shown`)
  }
  async function files() {
    const nav = cy('rail-files').or(page.getByRole('button', { name: 'Files', exact: true })).first()
    await nav.click({ timeout: 12000 })
    await cy('files-page').waitFor()
  }
  const row = (name) => page.locator('[data-cy="files-page"] [data-cy="document-row"]').filter({ hasText: name }).first()
  const mark = (name) => row(name).locator('[data-cy="document-mark"]').allTextContents()
  async function yesterday() {
    // Move only the fresh disposable workspace's Files visit, as though its first visit was yesterday.
    return page.evaluate(() => {
      const preference = Object.keys(localStorage).filter((key) => key.startsWith('brocrew:files-attention:'))
      if (preference.length !== 1) return false
      const state = JSON.parse(localStorage.getItem(preference[0]))
      const date = new Date(state.seenAt)
      date.setDate(date.getDate() - 1)
      state.day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
      state.seenAt = date.getTime()
      localStorage.setItem(preference[0], JSON.stringify(state))
      return true
    })
  }

  await test('right-panel-and-preview', async () => {
    writeFileSync(file, summary)
    await keep(ids[0], 'berth-shown', file, 'Berth plan')
    const holder = page.locator(pane).first()
    if (!await cy('session-drawer', pane).isVisible()) await cy('toggle-session-panel', pane).click()
    await cy('drawer-tab-changes', pane).click()
    const listed = holder.locator('[data-cy="session-files"] li').filter({ hasText: /Berth plan|berth-plan\.md/i }).first()
    await listed.getByRole('button').first().click({ timeout: 12000 })
    await until(() => holder.locator('[data-cy="doc-rendered"]:visible').getByText('The paper boat uses slip seven.').isVisible(), 'the Markdown preview draws beside the conversation')
    await holder.locator(control).first().fill('An unsent note stays beside the preview.')
    await holder.locator(control).first().clear()
    await shot('preview-beside-conversation')
    const whole = cy('drawer-whole', pane)
    if (await whole.isVisible()) {
      await whole.click()
      await shot('preview-full-width')
      await whole.click()
    }
    return { shownFile: true, renderedMarkdown: true, conversationBoxUsable: true }
  })
  await test('website-beside-conversation', async () => {
    const site = createServer((request, response) => {
      const next = request.url === '/next'
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(next
        ? '<title>Harbour two</title><h1>Second harbour page</h1>'
        : '<title>Harbour one</title><h1>First harbour page</h1><a href="/next">Next page</a>')
    })
    await new Promise((resolve, reject) => {
      site.once('error', reject)
      site.listen(0, '127.0.0.1', resolve)
    })
    try {
      const url = `http://127.0.0.1:${site.address().port}/`
      await typeAndSend(ids[0], fixtureMessage('a-website', `say ${answerMarker('a-website')} [Harbour noticeboard](${url})`))
      await awaitAnswer(ids[0], 'a-website')
      const words = page.locator(`${pane} ${transcript}`).filter({ hasText: 'Harbour noticeboard' }).last()
      const beside = words.locator('[data-cy="message-link-beside"]:visible').last()
      await beside.click({ timeout: 15000 })
      const webview = cy('website-page', pane)
      await webview.waitFor({ timeout: 15000 })
      const contents = () => webview.evaluate((element) => element.executeJavaScript('document.querySelector("h1")?.textContent'))
      await until(async () => await contents() === 'First harbour page', 'the first website page rendered')
      const linkPoint = await webview.evaluate((element) => element.executeJavaScript(`(() => {
        const anchor = document.querySelector('a')
        anchor.addEventListener('click', event => { window.name = event.isTrusted ? 'trusted press' : 'script press' })
        const box = anchor.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })()`))
      await webview.evaluate(async (element, point) => {
        element.focus()
        const coordinates = { x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1 }
        await element.sendInputEvent({ type: 'mouseDown', ...coordinates })
        await element.sendInputEvent({ type: 'mouseUp', ...coordinates })
      }, linkPoint)
      await until(async () => await contents() === 'Second harbour page', 'a pointer press follows the website link')
      const back = cy('website-back', pane)
      const history = await webview.evaluate(async (element) => ({
        guest: await element.executeJavaScript('({ entries: history.length, press: window.name })'),
        canGoBack: element.canGoBack(),
      }))
      writeFileSync(join(WALK_EVIDENCE, 'website-navigation.json'), JSON.stringify({ ...history, backEnabled: await back.isEnabled() }))
      await back.click({ timeout: 5000 })
      await until(async () => await contents() === 'First harbour page', 'Back restores the first page')
      await cy('prompt-input', pane).fill(fixtureMessage('beside-the-website', `say ${answerMarker('beside-the-website')}`))
      await cy('send-prompt', pane).click()
      await awaitAnswer(ids[0], 'beside-the-website')
      assert.equal(await contents(), 'First harbour page')
      await shot('website-and-answer-together')
      return { firstPage: true, followsLink: true, back: true, conversationAnswered: true }
    } finally { site.closeAllConnections(); site.close() }
  })
  await test('files-marks-and-filter', async () => {
    await files()
    assert.ok(await yesterday(), 'exactly one disposable preference was aged')
    await page.reload()
    await until(() => page.evaluate(() => Boolean(window.api?.runtime)), 'app window after simulating a new day')
    await files()
    writeFileSync(second, '# Tide table\n\nLow tide is after lunch.\n')
    await keep(ids[1], 'tides-shown', second, 'Tide table')
    await files()
    await row('Berth plan').waitFor({ timeout: 12000 })
    await row('Tide table').waitFor({ timeout: 12000 })
    await until(async () => (await mark('Tide table')).includes('New'), 'the newly shown file is marked New')
    const oldMark = await mark('Tide table')
    await shot('files-new-mark')
    await row('Tide table').locator('.file-title').click()
    await page.getByText('Low tide is after lunch.', { exact: true }).waitFor({ timeout: 12000 })
    if (await cy('close-overlay').isVisible()) await cy('close-overlay').click()
    await until(async () => !(await mark('Tide table')).includes('New'), 'opening clears the new mark')
    await wait(1050)
    writeFileSync(second, '# Tide table\n\nLow tide is before lunch.\n')
    await keep(ids[1], 'tides-revised', second, 'Tide table', 'The low-tide time moved to before lunch.')
    await files()
    await until(async () => (await mark('Tide table')).includes('Updated'), 'the changed file is marked Updated')
    await shot('files-new-and-updated')
    return { first: oldMark, clearedByOpen: true, afterChange: 'Updated', priorDaySimulated: true }
  })
  await test('files-conversation-filter', async () => {
    await files()
    await cy('documents-heading').click()
    await page.locator(`[data-cy="documents-from-one"][data-conversation="${ids[1]}"]`).click()
    await row('Tide table').waitFor()
    assert.equal(await row('Berth plan').count(), 0, 'a different conversation disappears from the list')
    await cy('documents-search').fill('not on this shelf')
    await cy('documents-no-match').waitFor()
    await cy('documents-search').clear()
    await row('Tide table').waitFor()
    await shot('files-filtered-to-one-conversation')
    return { conversationFilter: true, search: true }
  })
  if (process.env.WALK_FEATURES === 'local-retry') return
  await test('individual-files-to-and-from-server', async () => {
    assert.ok(server, 'server setup did not reach a conversation')
    const address = process.env.WALK_FOLDER_CONTROL ?? process.env.FOLDER_WALK_CONTROL ?? serverAlias
    const native = process.platform === 'win32' ? 'ssh.exe' : 'ssh'
    const guest = (cmd, input) => execFileSync(native, ['-o', 'BatchMode=yes', address, cmd], {
      input, timeout: 30_000, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    })
    const local = join(WALK_DISK, 'desk-0', 'landed-upload.txt')
    const upBytes = 'Fictional signal flags: green and white.\n'
    writeFileSync(local, upBytes)
    await open(server)
    const prompt = page.locator(`${pane} ${control}`).first()
    const box = await prompt.boundingBox()
    assert.ok(box)
    const drag = await page.context().newCDPSession(page)
    try {
      const data = { items: [], files: [local], dragOperationsMask: 1 }
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await drag.send('Input.dispatchDragEvent', { type, x: box.x + 24, y: box.y + 10, data })
      }
    } finally { await drag.detach() }
    await page.locator(`${pane} [data-cy="attached-file"]`).filter({ hasText: 'landed-upload.txt' }).first().waitFor()
    await prompt.fill(fixtureMessage('file-out', `say ${answerMarker('file-out')}`))
    await cy('send-prompt', pane).click()
    await awaitAnswer(server, 'file-out')
    const upload = guest('find "$HOME/.brocrew/c" -type f -name landed-upload.txt -exec cat {} \\;')
    assert.equal(upload, upBytes, 'the individual upload arrived once with exact contents')
    const remote = `${process.env.WALK_FOLDER_CWD ?? '/home/walk/shelf'}/landed-download.md`
    const downBytes = '# A message from the shelf\n\nThere is a spare ladder.\n'
    guest(`cat > "${remote}"`, downBytes)
    await typeAndSend(server, fixtureMessage('file-in', `say ${answerMarker('file-in')} Open this: \`${remote}\``))
    await awaitAnswer(server, 'file-in')
    const file = page.locator(`${pane} [data-cy="message-path"][data-opens="true"]`).last()
    await file.click({ timeout: 15000 })
    const copy = await until(async () => {
      const kept = await api('filesKept', { scope: 'tree', conversation: server })
      const entry = kept.ok && kept.files.find((item) => item.name === 'landed-download.md')
      const opened = entry && await api('readResource', { resourceId: entry.resourceId })
      return opened?.ok && opened
    }, 'the downloaded copy is kept on this computer', 45_000)
    assert.equal(readFileSync(copy.path, 'utf8'), downBytes)
    await shot('file-copied-from-server')
    return { uploadBytesEqual: true, downloadBytesEqual: true, item: 'individual files' }
  })
  await test('phone-conversation-on-main', async () => {
    await cy('rail-settings').click()
    await cy('settings-tab-general').click()
    await cy('phone-access-button').click()
    const state = await until(async () => {
      const access = await page.evaluate(() => window.api.phoneAccess.read())
      if (access.on && access.link) return access
    }, 'phone access is ready')
    const url = new URL(state.link)
    const addresses = Object.values(networkInterfaces()).flat().map((entry) => entry.address)
    assert.ok(url.protocol === 'http:' && addresses.includes(url.hostname), 'phone must use this runner')
    const mobile = await chromium.launch({ headless: true, ...(process.platform === 'linux' ? { args: ['--no-sandbox'] } : {}) })
    try {
      const context = await mobile.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      await context.route('**/*', (route) => {
        const request = new URL(route.request().url())
        return request.origin === url.origin || ['data:', 'blob:'].includes(request.protocol) ? route.continue() : route.abort()
      })
      const phone = await context.newPage()
      await phone.goto(url.href, { waitUntil: 'domcontentloaded' }).catch(() => {})
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click({ timeout: 15000 })
      await phone.locator(`[data-cy="open-session-${ids[0]}"]:visible`).first().tap({ timeout: 15000 })
      const key = 'sent-by-phone'
      const words = fixtureMessage(key, `say ${answerMarker(key)}`)
      await phone.locator(control).first().fill(words)
      await phone.locator('[data-cy="send-prompt"]:visible').first().tap()
      await phone.locator(transcript).getByText(answerMarker(key), { exact: false }).first().waitFor({ timeout: 75000 })
      await open(ids[0])
      await awaitAnswer(ids[0], key)
      const events = await history(ids[0])
      assert.equal(sent(events, words), 1)
      assert.equal(answered(events, answerMarker(key)), 1)
      await phone.screenshot({ path: join(WALK_EVIDENCE, 'phone-conversation-and-answer.png') })
      await shot('answer-on-desktop-too')
      return { pairing: true, messages: 1, answers: 1, bothViews: true, browser: 'mobile Chromium' }
    } finally {
      await mobile.close()
      await cy('rail-settings').click().catch(() => {})
      await cy('settings-tab-general').click().catch(() => {})
      if (await cy('phone-access-button').isVisible()) await cy('phone-access-button').click().catch(() => {})
    }
  })
}
