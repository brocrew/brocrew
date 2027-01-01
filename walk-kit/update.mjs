import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, browser, cleanup, cy, data, desktopPid, fakeClaude, home, install, nativeShot, note, out, page, powershell, quit, shot, sleep, start, windows } from './desktop.mjs'
import { setSystemNotice, watchReminder } from './attention.mjs'

import { verifyCodexAnswer, verifyVersion } from './release-checks.mjs'

const stageResults = []
const publicVersion = process.env.PUBLIC_VERSION
const pluginNames = ['Chrome', 'ElevenLabs']
const walkLog = join(out, 'walk.txt')
const inRail = () => page.locator('[data-session-id][data-active="true"]:visible').first()
const sessionRow = (id) => page.locator('[data-cy="open-session-' + id + '"]:visible').first()
const asExpected = (ok, message) => { if (!ok) throw new Error(message) }

async function check(label, fn) {
  try {
    note('Begin ' + label)
    const receipt = await fn()
    stageResults.push({ label, ok: true, receipt })
    return receipt
  } catch (error) {
    stageResults.push({ label, ok: false, error: error.message.slice(0, 850) })
    note('Incomplete ' + label + ': ' + error.message.split('\n')[0])
    if (page) await shot('incomplete-' + stageResults.length).catch(() => {})
    throw error
  } finally {
    writeFileSync(join(out, 'checks.json'), JSON.stringify(stageResults, null, 2))
  }
}

async function optionalCheck(label, fn) {
  return check(label, fn).catch(() => null)
}

async function verifySavedWorkspace(tag, seed, questions, activeTurns) {
  await openSession(seed)
  await cy('transcript').getByText(/WORDS-garden-1$/).first().waitFor()
  await shot(tag + '-saved-conversation')
  await cy('rail-waiting').click()
  for (const title of questions) await page.getByText(title, { exact: false }).first().waitFor()
  await shot(tag + '-open-questions')
  await cy('rail-scheduled').click()
  await page.getByText('Water the seedlings', { exact: true }).first().waitFor()
  await shot(tag + '-scheduled-reminder')
  if (activeTurns) {
    for (const id of activeTurns) {
      await openSession(id)
      await cy('transcript').getByText(/I have started collecting the details/).first().waitFor()
      await shot(tag + '-interrupted-' + activeTurns.indexOf(id))
    }
  }
}

async function offlinePluginList() {
  const gate = join('certs', 'offline')
  writeFileSync(gate, '')
  try {
    const curl = windows ? 'curl.exe' : 'curl'
    const probe = execFileSync(curl, ['--noproxy', '', '--proxy', 'http://127.0.0.1:8765', '--max-time', '8',
      '--silent', '--show-error', '--head', 'http://github.com'], { encoding: 'utf8' })
    asExpected(probe.includes('502'), 'The test proxy did not block nonlocal traffic.')
    const before = readFileSync(join(out, 'standin.log'), 'utf8').length
    await quit()
    await start()
    await goToPlugins()
    const states = {}
    for (const name of pluginNames) {
      const card = plugin(name)
      states[name] = await card.innerText({ timeout: 15000 }).catch(() => null)
    }
    const network = readFileSync(join(out, 'standin.log'), 'utf8').slice(before)
    const blockedCatalogue = network.includes('offline denied CONNECT raw.githubusercontent.com')
    const notice = await cy('plugins-refresh-notice').innerText({ timeout: 5000 }).catch(() => null)
    writeFileSync(join(out, 'offline-plugins.json'), JSON.stringify({ states, blockedCatalogue, notice }, null, 2))
    await shot('new-plugins-offline')
    asExpected(blockedCatalogue, 'The app catalogue request did not show up at the blocking proxy.')
    for (const name of pluginNames) {
      asExpected(!!states[name], name + ' was absent when reopening the Plugins list with network traffic blocked at the fixture proxy.')
    }
    return { states, blockedCatalogue, notice }
  } finally {
    rmSync(gate, { force: true })
  }
}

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
    if (at) await matches.first().waitFor({ timeout: 105000 })
    if (await matches.first().isVisible()) await matches.first().locator('input').click()
    const model = page.locator('[data-cy="model-picker-row"]:visible').filter({ hasText: /Haiku/i }).first().locator('input')
    let visible = await model.waitFor({ timeout: at ? 65000 : 20000 }).then(() => true, () => false)
    const retry = cy('model-picker-retry')
    if (!visible && at === 'server' && await retry.isVisible()) {
      await shot('server-model-picker-before-retry')
      await retry.click()
      visible = await model.waitFor({ timeout: 90000 }).then(() => true, () => false)
    }
    if (!visible && at === 'server') {
      await shot('old-server-models-before-manual-choice')
      await cy('model-picker-add-open').click()
      await cy('model-picker-add-name').fill('claude-haiku-5-5')
      await cy('model-picker-add').click()
      await model.waitFor({ timeout: 65000 })
      const cancelAdd = cy('model-picker-add-cancel')
      if (await cancelAdd.isVisible()) await cancelAdd.click()
    }
    await model.click({ timeout: 30000 })
    await cy('model-picker-take').click()
  }
  await cy('send-prompt').click()
  await page.getByText(text, { exact: true }).first().waitFor({ timeout: 60000 })
  const active = inRail()
  await active.waitFor({ timeout: 45000 })
  const id = await active.getAttribute('data-session-id')
  if (reply) await page.getByText(reply).first().waitFor({ timeout: 120000 })
  return id
}

async function goToPlugins() {
  await cy('rail-settings').click()
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click()
}

const plugin = (name) => page.locator('[data-cy="plugin-card"]:visible').filter({
  has: page.getByText(name, { exact: true }),
}).first()

async function plugins(stage, shouldInstall = false) {
  await goToPlugins()
  const result = {}
  const problems = []
  for (const name of pluginNames) {
    try {
      const card = plugin(name)
      await card.waitFor({ timeout: 75000 })
      const installButton = card.getByRole('button', { name: 'Install', exact: true })
      if (shouldInstall && await installButton.isVisible()) {
        await installButton.click()
        const confirm = cy('plugin-review-confirm')
        await confirm.waitFor({ timeout: 15000 })
        await confirm.click()
        const done = cy('plugin-close')
        await Promise.any([
          done.waitFor({ timeout: 110000 }),
          card.locator('[data-cy="plugin-version"]').waitFor({ timeout: 110000 }),
        ])
        if (await done.isVisible()) {
          await shot(stage + '-' + name.toLowerCase() + '-configuration')
          await done.click()
        }
      }
      const version = card.locator('[data-cy="plugin-version"]')
      const appeared = await version.waitFor({ timeout: 100000 }).then(() => true, () => false)
      if (appeared) await card.locator('[data-cy="plugin-state"]').waitFor({ timeout: 20000 })
      const state = await card.locator('[data-cy="plugin-state"]').innerText({ timeout: 5000 }).catch(() => '')
      result[name] = {
        state,
        version: appeared ? (await version.innerText()).trim() : null,
        words: (await card.innerText()).replace(/\s+/g, ' '),
        offersInstall: await installButton.isVisible(),
      }
      if (!appeared || result[name].offersInstall) problems.push(name + ' did not report an installed version.')
      else if (!/^running$/i.test(state.trim())) problems.push(name + ' reported ' + (state || 'no state') + ' instead of Running.')
    } catch (error) {
      problems.push(name + ': ' + error.message.split('\n')[0])
    }
  }
  writeFileSync(join(out, stage + '-plugin-states.json'), JSON.stringify(result, null, 2))
  await shot(stage + '-plugins')
  asExpected(!problems.length, problems.join(' '))
  return result
}

function ssh(command) {
  const sshApp = windows ? join(process.env.WINDIR, 'System32', 'OpenSSH', 'ssh.exe') : 'ssh'
  return execFileSync(sshApp, ['-o', 'ConnectTimeout=6', 'garden-server', command], {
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

function appProcesses() {
  const output = windows
    ? execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(import.meta.dirname, 'windows-ui.ps1'), '-Mode', 'owners',
    ], { encoding: 'utf8', timeout: 12000 }).trim()
    : execFileSync('pgrep', ['-x', 'BroCrew'], { encoding: 'utf8', timeout: 12000 }).trim()
  const observed = output.split(/[,\s]+/).filter((value) => /^\d+$/.test(value)).map(Number)
  return [...new Set([desktopPid(), ...observed].filter(Boolean))]
}

let secondaryPid
async function startAnotherWindow() {
  const before = new Set(appProcesses())
  await cy('rail-workspace').click()
  await cy('workspace-more').click()
  await cy('workspace-new').click()
  await cy('workspace-new-name').fill('Garden scrapbook')
  const second = join(home, 'Garden scrapbook')
  await cy('workspace-new-path').fill(second)
  await cy('workspace-new-make').click()
  const end = Date.now() + 55000
  let pids
  while (Date.now() < end) {
    pids = appProcesses()
    secondaryPid = pids.find((pid) => !before.has(pid))
    if (secondaryPid && existsSync(second)) break
    await sleep(1500)
  }
  nativeShot('new-two-windows')
  if (!(await cy('workspaces').isVisible())) await cy('rail-workspace').click()
  const openRow = page.locator('[data-cy="workspace-row"][data-state="open"]:visible').filter({ hasText: 'Garden scrapbook' }).first()
  const secondWindowOpen = await openRow.waitFor({ timeout: 15000 }).then(() => true, () => false)
  await shot('new-two-workspaces-open')
  if (await cy('workspaces').isVisible()) await cy('rail-workspace').click()
  note('Second workspace=' + second + ' pid=' + secondaryPid + ' visible processes=' + pids?.join(','))
  return { secondaryPid, secondWindowOpen, originalStillOpen: !page.isClosed() }
}

async function closeSecondWindow() {
  asExpected(!!secondaryPid, 'No distinct second workspace process was observed.')
  if (windows) powershell('close', secondaryPid, out)
  else process.kill(secondaryPid, 'SIGTERM')
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      process.kill(secondaryPid, 0)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
      note('Second workspace process ' + secondaryPid + ' exited; first app PID=' + desktopPid())
      return
    }
    await sleep(1000)
  }
  throw new Error('The second fiction-only workspace has not closed.')
}

async function reminder(plan, title, shotName, noticeMode) {
  let modeReadBack
  if (noticeMode) modeReadBack = await setSystemNotice(noticeMode)
  await page.bringToFront()
  const hasFocus = await page.evaluate(() => document.hasFocus())
  if (!hasFocus && noticeMode === 'on') {
    note('Could not confirm app focus reset. Letting the five-minute notice cooldown expire.')
    await sleep(305000)
  }
  await sendNew(plan, { reply: /reminder is set/i })
  const unfocused = await watchReminder(shotName, 24500)
  await cy('rail-scheduled').click()
  const due = page.locator('[data-cy="scheduled-due"]:visible')
  await due.getByText(title, { exact: true }).first().waitFor({ timeout: 60000 })
  const count = await due.getByText(title, { exact: true }).count()
  await shot(shotName + '-in-app')
  asExpected(count === 1, 'Found ' + count + ' rows for one due reminder.')
  return { dueRows: count, appWasUnfocused: unfocused, modeReadBack }
}

async function openJobs() {
  if (!(await cy('session-drawer').isVisible())) await cy('toggle-session-panel').click()
  const tab = cy('drawer-tab-agent')
  if (await tab.isVisible() && await tab.getAttribute('aria-selected') !== 'true') await tab.click()
  else {
    const byName = page.getByRole('tab', { name: 'Agent', exact: true }).first()
    if (await byName.isVisible() && await byName.getAttribute('aria-selected') !== 'true') await byName.click()
  }
  const jobRows = cy('running-now-rows')
  if (!(await jobRows.isVisible())) await cy('running-now-title').click()
  await jobRows.waitFor()
}

async function closeRunDialog() {
  const dialog = page.getByRole('dialog', { name: /^(Run|Past runs)$/ }).last()
  if (await dialog.isVisible()) {
    const close = dialog.getByRole('button', { name: /^close/i }).first()
    if (await close.isVisible()) await close.click()
    else await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 12000 })
  }
}

async function jobs() {
  await sendNew('Please check the picnic packing list in the background.', { reply: 'I started checking the packing list.' })
  const runDialog = page.getByRole('dialog', { name: 'Run', exact: true }).first()
  try {
    await openJobs()
    const makeRun = (region) => region.locator('[data-cy="panel-row"]:visible').filter({
      hasText: /packing list|sleep 65/i,
    }).first()
    const running = makeRun(cy('running-now-rows'))
    await running.waitFor({ timeout: 35000 })
    await shot('jobs-current-before-opening')
    await running.click()
    await runDialog.waitFor()
    await runDialog.getByText('still running', { exact: true }).first().waitFor()
    await shot('jobs-current-opened')
    await closeRunDialog()
    await openJobs()
    await running.waitFor({ state: 'hidden', timeout: 90000 })
    await openJobs()
    await cy('past-runs-open').click()
    const history = cy('past-runs-dialog')
    await history.waitFor()
    await shot('jobs-past-list')
    const earlier = makeRun(history)
    await earlier.waitFor({ timeout: 15000 })
    await earlier.click()
    await runDialog.waitFor()
    await runDialog.getByText(/completed \(exit code 0\)/i).first().waitFor({ timeout: 25000 })
    await shot('jobs-past-opened')
    return 'The same run opened while active and again from Past runs and showed the completion receipt.'
  } finally {
    await closeRunDialog()
  }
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

const serverAnswers = (prompt) => cy('transcript').getByText(/Answer \d+\. I see/).filter({ hasText: prompt })

async function sendOnServer(id, prompt, tag) {
  await openSession(id)
  await cy('prompt-input').fill(prompt)
  note(tag + ': pressing Send')
  await cy('send-prompt').click()
  const personRow = cy('transcript').getByText(prompt, { exact: true }).first()
  const answer = serverAnswers(prompt).first()
  const refused = page.getByText(/Its server can't be reached just now|The server didn't answer in time/i).first()
  await answer.or(refused).first().waitFor({ timeout: 155000 }).catch(() => {})
  const inConversation = await personRow.isVisible()
  const returned = await answer.isVisible()
  const source = await remoteEvidence(tag).catch((error) => {
    note('Could not capture the guest at Send: ' + error.message.split('\n')[0])
    return ''
  })
  return { inConversation, returned, seenByModel: source.includes(prompt) }
}

async function waitForServerAnswer(prompt) {
  await serverAnswers(prompt).first().waitFor({ timeout: 95000 })
}

function recordBoundary(stage, id) {
  const processes = appProcesses()
  const appWindows = browser.contexts().flatMap((context) => context.pages()).filter((tab) => tab.url().startsWith('file:'))
  const resources = windows ? join(app, '..', 'resources') : join(app, '..', '..', 'Resources')
  const bytes = readFileSync(join(resources, 'brocrew-server', 'server.mjs'))
  const bundled = createHash('sha256').update(bytes).digest('hex')
  const guest = ssh(`set -eu
    unit=$(systemctl --user list-units --type=service --state=running --plain 'brocrew-server-*' --no-legend | awk '{print $1}')
    test -n "$unit"
    uname -sm
    systemctl --user show "$unit" -p MainPID -p ExecMainStartTimestampMonotonic
    find "$HOME/.brocrew/c" -maxdepth 4 -type f -name server.mjs -exec sha256sum {} +`)
  note(stage + ': conversation=' + id + ' workspace=' + data + ' desktop-pids=' + processes.join(',') +
    ' windows=' + appWindows.length + ' bundled=' + bundled + ' guest=' + guest.replace(/\n/g, ' | '))
  writeFileSync(join(out, stage + '-boundary.txt'), guest + '\n')
  asExpected(processes.length === 1 && appWindows.length === 1, 'Expected one BroCrew process at this boundary.')
}

async function verifyServerSend(id, prompt, tag) {
  const result = await sendOnServer(id, prompt, tag)
  return readServerSend(prompt, tag, result)
}

async function readServerSend(prompt, tag, result = {}) {
  const draft = await cy('prompt-input').inputValue()
  const submitted = await cy('transcript').getByText(prompt, { exact: true }).count()
  const answers = await serverAnswers(prompt).count()
  const requests = ssh('tail -n 120 "$HOME/model.log"')
    .split('\n')
    .filter((line) => line.includes('person messages: '))
    .map((line) => JSON.parse(line.split('person messages: ')[1]).at(-1))
    .filter((last) => last === prompt).length
  const receipt = { ...result, requests, submitted, answers, draft }
  note(tag + ': ' + JSON.stringify(receipt))
  writeFileSync(join(out, tag + '-counts.json'), JSON.stringify(receipt, null, 2))
  asExpected(requests === 1 && submitted === 1 && answers === 1 && !draft.trim(),
    'The follow-up did not produce one submitted message, one model request, one answer and a cleared draft.')
  return receipt
}

async function focusedServerWalk() {
  await install('public')
  await start()
  await verifyVersion(publicVersion, 'old')
  await fakeClaude()
  const seeds = []
  for (let near = 1; near <= 22; near++) {
    seeds.push(await sendNew('Please file note ' + near + ' in the garden notebook. WORDS-garden-' + near, { reply: /Stand-in answer:/ }))
  }
  asExpected(new Set(seeds).size === 22, 'Missing fictional seed conversations.')
  await sendNew('Which day works for the garden workshop? Please ask me.', { reply: 'The workshop question is ready.' })
  await sendNew('Please ask how many chairs to bring.', { reply: 'The chair count is waiting for you.' })
  await sendNew("Keep a reminder for tomorrow's watering.", { reply: 'I set a reminder to water the seedlings.' })
  const questions = ['Which day should the garden workshop run?', 'How many chairs should we bring?']
  await optionalCheck('plugins installed in the public version', () => plugins('old', true))
  const linuxReady = await optionalCheck('add the Linux server to the public version', async () => {
    await addServer()
    return true
  })

  const prompt = 'Please start the garden survey slowly and keep working while I update.'
  const initial = linuxReady ? await optionalCheck('send a live turn from the old app to Linux', () => sendNew(prompt, { at: 'server' })) : null
  const deadline = Date.now() + 65000
  while (initial && Date.now() < deadline && !serverReceipt('old-active').includes(prompt)) {
    await sleep(1500)
  }
  const activeTurns = [
    await sendNew('Please write the long garden survey.', { reply: /I have started collecting the details/ }),
    await sendNew('Please write the long shed inventory.', { reply: /I have started collecting the details/ }),
  ]
  await shot('old-local-work-active')
  if (initial) await optionalCheck('Linux turn still working when the desktop quits', async () => {
    const before = await remoteEvidence('old-server-turn-active')
    asExpected(before.includes(prompt) && before.includes('holding 120 s') && !/claude turn 1: answered/.test(before),
      'The original server turn was not observed still working before Quit.')
    recordBoundary('before-quitting-public', initial)
  })

  await quit()
  await install('candidate')
  await start()
  await verifyVersion('0.2.106', 'new')
  const recovered = initial && await optionalCheck('recover the first Linux answer after update', async () => {
    await openSession(initial)
    await waitForServerAnswer(prompt)
    recordBoundary('recovered-answer', initial)
    await remoteEvidence('new-server-original-turn-completed')
    asExpected(await serverAnswers(prompt).count() === 1, 'Expected the recovered answer once.')
    await shot('new-server-recovered')
    return true
  })
  if (recovered) await optionalCheck('send in the recovered server conversation', () =>
    verifyServerSend(initial, 'Please record the greenhouse door after the update.', 'new-server-follow-up'))
  await optionalCheck('saved workspace after update', () => verifySavedWorkspace('new', seeds[0], questions, activeTurns))
  await optionalCheck('plugins after updating', () => plugins('new'))
  await optionalCheck('Jobs opens an active and a completed run', jobs)
  await optionalCheck('a reminder comes due with computer notifications off', async () => {
    const result = await reminder('Remind me to collect the name cards soon.', 'Collect the name cards', 'notice-one', 'off')
    return result
  })
  await optionalCheck('a reminder comes due with another workspace window open', async () => {
    try {
      const second = await startAnotherWindow()
      asExpected(second.secondWindowOpen && second.originalStillOpen && second.secondaryPid,
        'The separate workspace was not shown open in a distinct process.')
      return { ...second, ...await reminder('Remind me to put out the rain gauge soon.', 'Put out the rain gauge', 'notice-two', 'on') }
    } finally {
      await closeSecondWindow()
    }
  })
  await optionalCheck('installed plugin cards with internet blocked', offlinePluginList)
  const codex = await optionalCheck('Codex answers after upgrade', verifyCodexAnswer)
  const nextPrompt = 'Please check the garden map slowly while I go back to the earlier version.'
  const rollbackTurn = recovered && await optionalCheck('start a Linux turn before going back', async () => {
    const id = await sendNew(nextPrompt, { at: 'server' })
    for (let i = 0; i < 12; i++) {
      if (serverReceipt('new-running-before-rollback').includes(nextPrompt)) {
        await shot('new-linux-turn-running-before-rollback')
        recordBoundary('before-going-back', id)
        return id
      }
      await sleep(2500)
    }
    throw new Error('The Linux model did not take the turn before returning to public.')
  })

  await quit()
  await install('public')
  await start()
  await verifyVersion(publicVersion, 'back')
  await optionalCheck('saved workspace after going back', () => verifySavedWorkspace('back', seeds[0], questions))
  await optionalCheck('plugins after going back', () => plugins('back'))
  if (rollbackTurn) await optionalCheck('the Linux turn finishes after going back', async () => {
    await openSession(rollbackTurn)
    await waitForServerAnswer(nextPrompt)
    await remoteEvidence('back-server-recovered-turn')
    await shot('back-server-recovered-turn')
    asExpected(await serverAnswers(nextPrompt).count() === 1, 'Expected one answer after going back.')
  })
  if (recovered) await optionalCheck('the Linux conversation answers on the older version again', () =>
    verifyServerSend(initial, 'Please record the garden tap after going back.', 'back-server-follow-up'))

  await quit()
  await install('candidate')
  await start()
  await verifyVersion('0.2.106', 'forward')
  await optionalCheck('saved workspace after moving forward again', () => verifySavedWorkspace('forward', seeds[0], questions))
  await optionalCheck('plugins after moving forward again', () => plugins('forward'))
  if (codex) await optionalCheck('the Codex conversation created during the update remains', async () => {
    await openSession(codex.conversationId)
    await cy('transcript').getByText(codex.prompt, { exact: true }).first().waitFor()
    await cy('transcript').getByText(codex.answer, { exact: true }).first().waitFor()
    await shot('forward-codex-conversation')
  })
  if (!recovered) return
  const forwardPrompt = 'Please record the garden gate after moving forward again.'
  const delivered = await optionalCheck('send once after moving forward again', () =>
    verifyServerSend(initial, forwardPrompt, 'forward-server-follow-up'))
  if (delivered) return
  await optionalCheck('retry the retained draft once after the connection settles', async () => {
    const file = join(out, 'forward-server-follow-up-counts.json')
    asExpected(existsSync(file), 'The first click did not produce a delivery receipt.')
    const first = JSON.parse(readFileSync(file, 'utf8'))
    asExpected(first.requests === 0 && first.submitted === 0 && first.answers === 0 && first.draft === forwardPrompt,
      'The first attempt was not known undelivered with its exact draft preserved.')
    await sleep(60000)
    const started = performance.now()
    const afterWait = await remoteEvidence('forward-before-retry')
    note('Direct SSH service and model-log check took ' + Math.round(performance.now() - started) + ' ms.')
    asExpected(!afterWait.includes(forwardPrompt) && !await serverAnswers(forwardPrompt).first().isVisible() &&
      (await cy('prompt-input').inputValue()) === forwardPrompt,
      'The first attempt made progress before the retry, or the draft changed.')
    await cy('send-forwardPrompt').click()
    await serverAnswers(forwardPrompt).first().waitFor({ timeout: 155000 }).catch(() => {})
    await remoteEvidence('forward-retry')
    return readServerSend(forwardPrompt, 'forward-retry')
  })
}

try {
  await focusedServerWalk()
} catch (error) {
  appendFileSync(walkLog, 'Walk stopped: ' + error.stack + '\n')
  if (page) await shot('update-stopped').catch(() => {})
  nativeShot('update-stopped-native')
  process.exitCode = 1
} finally {
  await cleanup()
  if (stageResults.some((result) => !result.ok)) process.exitCode = 1
}
