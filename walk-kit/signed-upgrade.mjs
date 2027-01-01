import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, compose, cy, data, fakeClaude, install, out, page, shot, sleep, start } from './desktop.mjs'
import { verifyVersion } from './release-checks.mjs'

const command = process.argv[2]
const seedReceipt = join(out, 'seeded-workspace.json')
const questions = ['Which day should the garden workshop run?', 'How many chairs should we bring?']
const reminder = 'Water the seedlings'

async function createConversation(prompt, expected) {
  await compose(prompt, 'auto')
  await cy('send-prompt').click({ timeout: 60000 })
  await cy('transcript').getByText(expected).first().waitFor({ timeout: 90000 })
  const selected = page.locator('[data-session-id][data-active="true"]:visible').first()
  await selected.waitFor()
  return { id: await selected.getAttribute('data-session-id'), prompt }
}

async function seed() {
  try {
    await install('public')
    await start()
    await verifyVersion('0.2.94', 'before-signed-upgrade')
    await fakeClaude()
    const conversations = []
    for (let number = 1; number <= 22; number++) {
      conversations.push(await createConversation(`Please file garden note ${number}. WORDS-garden-${number}`, /Stand-in answer:/))
    }
    conversations.push(await createConversation('Which day works for the garden workshop? Please ask me.', 'The workshop question is ready.'))
    conversations.push(await createConversation('Please ask how many chairs to bring.', 'The chair count is waiting for you.'))
    conversations.push(await createConversation("Keep a reminder for tomorrow's watering.", 'I set a reminder to water the seedlings.'))
    if (new Set(conversations.map(({ id }) => id)).size !== 25) throw new Error('Expected 25 seeded conversations.')
    await cy('rail-waiting').click()
    for (const question of questions) await page.getByText(question, { exact: false }).first().waitFor()
    await shot('before-signed-upgrade-questions')
    await cy('rail-scheduled').click()
    await page.getByText(reminder, { exact: true }).first().waitFor()
    await shot('before-signed-upgrade-reminder')
    writeFileSync(seedReceipt, JSON.stringify({ path: data, conversations, questions, reminder }, null, 2))
  } finally {
    await cleanup()
  }
}

async function verifySignedWorkspace() {
  const seed = JSON.parse(readFileSync(seedReceipt, 'utf8'))
  let browser
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 2500 }).catch(() => null)
      if (browser) break
      await sleep(1000)
    }
    if (!browser) throw new Error('The signed upgraded desktop did not open a renderer.')
    let desktop
    for (let attempt = 0; attempt < 30; attempt++) {
      desktop = browser.contexts()[0]?.pages().find((tab) => tab.url().startsWith('file:'))
      if (desktop) break
      await sleep(1000)
    }
    if (!desktop) throw new Error('The signed upgraded desktop has no app window.')
    const control = (id) => desktop.locator(`[data-cy="${id}"]:visible`).first()
    await control('new-conversation').waitFor({ timeout: 90000 })
    const info = await desktop.evaluate(() => window.api.getAppInfo())
    const shown = await control('rail-version').getAttribute('aria-label')
    writeFileSync(join(out, 'signed-upgrade-build.json'), JSON.stringify({
      version: info.version, shown, build: info.build, workspace: info.workspace, testDataPath: seed.path,
    }, null, 2))
    await desktop.screenshot({ path: join(out, 'signed-upgrade-first-window.png') })
    if (info.version !== '0.2.106' || !shown?.split(/[^0-9.]+/).includes('0.2.106') ||
        info.build?.commit !== process.env.EXPECTED_RELEASE_COMMIT) {
      throw new Error('The upgraded app did not show the signed 0.2.106 build.')
    }
    const samples = seed.conversations.slice(-3)
    for (const { id, prompt } of samples) {
      await control('open-session-' + id).click({ timeout: 30000 })
      await control('transcript').getByText(prompt, { exact: true }).first().waitFor({ timeout: 30000 })
    }
    await desktop.screenshot({ path: join(out, 'signed-upgrade-saved-conversation.png') })
    await control('rail-waiting').click()
    for (const question of seed.questions) await desktop.getByText(question, { exact: false }).first().waitFor()
    await desktop.screenshot({ path: join(out, 'signed-upgrade-open-questions.png') })
    await control('rail-scheduled').click()
    await desktop.getByText(seed.reminder, { exact: true }).first().waitFor()
    await desktop.screenshot({ path: join(out, 'signed-upgrade-reminder.png') })
    writeFileSync(join(out, 'signed-upgrade-workspace.json'), JSON.stringify({
      from: '0.2.94', to: info.version, seededCount: seed.conversations.length,
      savedConversationsChecked: samples.length, questions: seed.questions, reminder: seed.reminder,
    }, null, 2))
  } finally {
    if (browser) await browser.close()
  }
}

if (!['seed', 'verify'].includes(command)) throw new Error('Pass seed or verify.')
await (command === 'seed' ? seed() : verifySignedWorkspace())
