import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, cy, data, fakeClaude, install, note, out, page, quit, shot, sleep, start } from './desktop.mjs'

const inRail = () => page.locator('[data-session-id][data-active="true"]:visible').first()
const sessionRow = (id) => page.locator('[data-cy="open-session-' + id + '"]:visible').first()
const asExpected = (ok, message) => { if (!ok) throw new Error(message) }

async function openSession(id) {
  asExpected(!!id, 'No recorded conversation id.')
  const row = sessionRow(id)
  if (!(await row.isVisible())) {
    const more = cy('rail-show-more')
    if (await more.isVisible()) await more.click()
  }
  await row.click()
  await cy('transcript').waitFor()
}

async function sendNew(text, { at, reply } = {}) {
  await cy('new-conversation').click()
  await cy('prompt-input').fill(text)
  if (await cy('choose-auto').isVisible()) await cy('choose-auto').click()
  const face = cy('model-picker-face')
  const textOnFace = await face.innerText().catch(() => '')
  const haveLocal = /haiku/i.test(textOnFace) && !/Garden server/i.test(textOnFace)
  if (at || !haveLocal) {
    if (!(await cy('model-picker-panel').isVisible())) await face.click()
    const provider = cy('model-picker-choose-claude')
    if (await provider.isVisible()) await provider.click()
    const matches = page.locator('[data-cy="model-picker-connection"]:visible').filter({
      hasText: at === 'server' ? /Garden server/i : /API key/i,
    })
    if (await matches.first().isVisible()) await matches.first().locator('input').click()
    else if (at) throw new Error('Garden server is absent from the model picker.')
    const model = page.locator('[data-cy="model-picker-row"]:visible').filter({ hasText: /Haiku/i }).first().locator('input')
    const visible = await model.waitFor({ timeout: at ? 90000 : 20000 }).then(() => true, () => false)
    if (!visible && at === 'server') {
      await shot('old-server-models-before-manual-choice')
      await cy('model-picker-add-open').click()
      await cy('model-picker-add-name').fill('claude-haiku-5-5')
      await cy('model-picker-add').click()
      note('Used the app’s manual Claude model entry on the fictional server.')
    }
    await model.click({ timeout: 30000 })
    await cy('model-picker-take').click()
  }
  try {
    await cy('send-prompt').click({ timeout: 120000 })
  } catch (error) {
    await shot('first-send-readiness')
    throw error
  }
  await page.getByText(text, { exact: true }).first().waitFor({ timeout: 60000 })
  const active = inRail()
  await active.waitFor({ timeout: 45000 })
  const id = await active.getAttribute('data-session-id')
  if (reply) await page.getByText(reply).first().waitFor({ timeout: 120000 })
  return id
}

function ssh(command) {
  return execFileSync('ssh', ['-o', 'ConnectTimeout=6', 'garden-server', command], {
    encoding: 'utf8', timeout: 35000, maxBuffer: 524288,
  }).trim()
}

function serverReceipt(stage) {
  const receipt = ssh('uname -sm; systemctl --user list-units --all "brocrew*" --no-legend; for unit in $(systemctl --user list-units --all "brocrew*" --no-legend | cut -d " " -f 1); do systemctl --user show "$unit" -p Id -p MainPID -p ActiveState; done; find "$HOME/.brocrew/c" -maxdepth 4 -type f -name "*.mjs" -exec sha256sum {} \\; 2>/dev/null | sort; tail -n 24 "$HOME/model.log" 2>/dev/null || true')
  writeFileSync(join(out, stage + '-remote.txt'), receipt + '\n')
  return receipt
}

async function addServer() {
  await cy('rail-settings').click()
  await page.getByRole('tab', { name: 'Providers', exact: true }).click()
  await cy('provider-tile-claude').click()
  if (await cy('connection-add').isVisible()) await cy('connection-add').click()
  const remote = cy('connection-add-claude-server')
  if (await remote.count()) await remote.click()
  else await page.getByText('Remote server', { exact: true }).first().click()
  await cy('connection-new-name').fill('Garden server')
  await cy('connection-field-host').fill('garden-server')
  await cy('connection-key-save').click()
  await page.getByText('Garden server', { exact: true }).first().waitFor({ timeout: 180000 })
  await shot('old-garden-server-added')
  const checkAgain = cy('server-check')
  if (await checkAgain.isVisible()) await checkAgain.click()
  const readyCard = page.locator('[data-cy="connection-row"]:visible').filter({ hasText: /Garden server/ }).first()
  await readyCard.getByText(/Ready/i).first().waitFor({ timeout: 400000 })
  await shot('old-garden-server-ready')
}

async function remoteEvidence(tag) {
  const modelReceipt = serverReceipt(tag)
  const internal = join(data, 'logs', 'brocrew.log')
  if (existsSync(internal)) copyFileSync(internal, join(out, tag + '-desktop-log.txt'))
  const diagnostic = 'for unit in $(systemctl --user list-units --all --plain "brocrew*" --no-legend | awk \'{print $1}\'); do systemctl --user show "$unit" -p Id -p MainPID -p ActiveState; journalctl --user -u "$unit" --no-pager -n 24; done; find "$HOME/.brocrew/c" -name server.sock -type s -print'
  writeFileSync(join(out, tag + '-service.txt'), ssh(diagnostic) + '\n')
  await shot(tag)
  return modelReceipt
}


function deliveries(prompt) {
  return ssh('cat "$HOME/model.log"').split('\n').filter((line) => {
    const messages = line.match(/streamed\): \d+ person messages: (\[.*\])$/)
    return messages && JSON.parse(messages[1]).at(-1) === prompt
  }).length
}

const transcriptAnswers = (messageCount, prompt) =>
  cy('transcript')
    .getByText(new RegExp('^Answer \\d+\\. I see ' + messageCount + ' messages from you:'))
    .filter({ hasText: prompt })

async function run() {
  asExpected(existsSync(join(out, 'linux-ready.txt')), 'The Linux guest did not reach Ready.')
  await install('public')
  await start()
  note('Walk setting up the fictional desktop provider.')
  await fakeClaude()
  note('Walk setting up the fictional saved server.')
  await addServer()
  note('Walk sending the first message on the starting app.')
  const first = 'Please check the greenhouse slowly so I can update while you work.'
  const next = 'Please record the greenhouse door after the update.'
  const fresh = 'Please record the seed labels in this new conversation.'
  const id = await sendNew(first, { at: 'server' })
  const beforeQuit = Date.now() + 45_000
  while (deliveries(first) === 0 && Date.now() < beforeQuit) await sleep(1000)
  asExpected(deliveries(first) === 1, 'The old app did not send exactly one in-flight prompt.')
  asExpected(!(await transcriptAnswers(1, first).first().isVisible()), 'The old answer arrived before Quit.')
  serverReceipt('before-quit')
  await quit()

  note('Walk confirmed the first message was in flight at Quit.')
  await install('candidate')
  await start()
  await openSession(id)
  await transcriptAnswers(1, first).first().waitFor({ timeout: 145_000 })
  const firstVisible = await transcriptAnswers(1, first).count()
  const pressed = Date.now()
  await cy('prompt-input').fill(next)
  await cy('send-prompt').click()
  const answered = await transcriptAnswers(2, next).first().waitFor({ timeout: 45_000 }).then(() => true, () => false)
  const evidence = {
    firstVisible,
    firstDeliveries: deliveries(first),
    followupAnswered: answered,
    followupDeliveries: deliveries(next),
    elapsedMs: Date.now() - pressed,
    draftStillPresent: (await cy('prompt-input').inputValue().catch(() => null)) === next,
  }
  writeFileSync(join(out, 'result.json'), JSON.stringify(evidence, null, 2))
  await remoteEvidence('same-conversation-follow-up')

  if (!answered) {
    // Try a new conversation before running any check or replacing the server program.
    await sendNew(fresh, { at: 'server' }).catch((error) => note(error.message.split('\n')[0]))
    evidence.freshAnswered = await transcriptAnswers(1, fresh).first().waitFor({ timeout: 45_000 }).then(() => true, () => false)
    evidence.freshDeliveries = deliveries(fresh)
    writeFileSync(join(out, 'result.json'), JSON.stringify(evidence, null, 2))
    await remoteEvidence('fresh-conversation-control')
  }

  asExpected(
    evidence.firstVisible === 1 && evidence.firstDeliveries === 1 && answered && evidence.followupDeliveries === 1,
    'The recovered conversation did not continue with exactly one new delivery and answer.',
  )
}

try {
  await run()
} catch (error) {
  note('Walk stopped: ' + error.message.split('\n')[0])
  if (page) await shot('stopped').catch(() => {})
  process.exitCode = 1
} finally {
  await cleanup()
}
