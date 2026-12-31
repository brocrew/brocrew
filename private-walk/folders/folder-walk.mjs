import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chromium } from 'playwright-core'
import { networkInterfaces } from 'node:os'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkFolder, seedFolder } from './walk-fixture.mjs'

const env = process.env
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
const { GITHUB_WORKSPACE: repo, WALK_ROOT: root, WALK_PROOF: proof, WALK_TARGET: target } = env
assert.ok(repo && root && proof && target)
const nativeWindows = process.platform === 'win32'
const home = join(root, 'app-home')
const data = join(root, 'data')
const evidence = join(proof, 'folder-results.json')
const connection = 'Folder walk'
const guestCwd = env.WALK_FOLDER_CWD ?? '/home/walk/shelf'
const serverAlias = env.WALK_FOLDER_SERVER
mkdirSync(proof, { recursive: true })
for (const path of [home, data, join(home, 'Roaming'), join(home, 'Local')])
  mkdirSync(path, { recursive: true })
const result = { target, platform: process.platform, cases: {} }

env.REPO = repo
env.SHOTS = proof
const ui = await import('./ui.mjs')
const select = (name) => `[data-cy="${name}"]`
const q = (name) => ui.page.locator(select(name)).and(ui.page.locator(':visible'))
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
const heading = 'Folder walk ready.'
const scripted = (label, words) =>
  `Walk ${label} DO64(${Buffer.from('say ' + words).toString('base64')})`

function guest(command, { input } = {}) {
  if (nativeWindows) {
    const [program, ...args] = JSON.parse(env.WALK_CONTROL)
    return execFileSync(program, [
      ...args, 'docker', 'exec', '-i', '--user', 'walk', `${env.WALK_PREFIX}-a`,
      'env', 'HOME=/home/walk', 'bash', '-lc', command,
    ], { encoding: 'utf8', input, timeout: 300000, maxBuffer: 1024 ** 2 }).trim()
  }
  return execFileSync('ssh', [env.FOLDER_WALK_CONTROL, command], {
    encoding: 'utf8', input, timeout: 300000, maxBuffer: 1024 ** 2,
  }).trim()
}

async function waitFor(label, check, seconds = 40) {
  const started = Date.now()
  const waited = await ui.until(check, seconds)
  assert.ok(!waited.startsWith('NOT'), `${label} timed out after ${Date.now() - started} ms`)
}

async function attach(path) {
  const box = await q('prompt-input').first().boundingBox()
  assert.ok(box)
  const cdp = await ui.page.context().newCDPSession(ui.page)
  try {
    const data = { items: [], files: [path], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', { type, x: box.x + 35, y: box.y + 12, data })
  } finally {
    await cdp.detach()
  }
  await q('attached-directory').filter({ hasText: basename(path) }).first().waitFor()
  await q('folder-size').first().waitFor()
}

async function send(label, words) {
  await q('prompt-input').first().fill(scripted(label, words))
  await q('send-prompt').first().click()
}

async function announce(path, label) {
  await send(label, `Open folder: \`${path}/\``)
  const copy = q('message-path').filter({ hasText: 'Open a copy' }).last()
  await copy.waitFor({ timeout: 90000 })
  await q('folder-copy-size').last().waitFor({ timeout: 90000 })
  return copy
}

const documents = () => ui.page.evaluate(async () =>
  (await window.api.runtime.documents()).filter((entry) => entry.server === null),
)
const sentFolders = (name) => guest(
  `find "$HOME/.brocrew/c" -path '*/files/*/*' -type d -name ${quote(name)} -print`,
).split('\n').filter(Boolean)
let guestNode
const guestHome = guest('printf "%s" "$HOME"')
const fixtureSource = readFileSync(new URL('./walk-fixture.mjs', import.meta.url), 'utf8')
async function fixturesInGuest() {
  guestNode = env.WALK_REMOTE_NODE ?? guest("find ~/.brocrew/node -path '*/bin/node' -type f -print -quit")
  guest('cat > "$HOME/folder-walk-fixture.mjs"', { input: fixtureSource })
}
function inGuestFixture(code) {
  return guest(`${quote(guestNode || '/usr/bin/node')} --input-type=module -e ${quote(
    `import { seedFolder, checkFolder, addLinuxEntries } from ${JSON.stringify(`file://${guestHome}/folder-walk-fixture.mjs`)}; ` + code,
  )}`)
}

async function configure() {
  await ui.providers('claude')
  const scope = ui.card('claude')
  const add = ui.page.locator(scope + select('connection-add-claude-server')).first()
  await waitFor('Add server', async () => {
    if (await add.isVisible()) return true
    await ui.press(scope + select('connection-add'))
    return false
  })
  await add.click()
  await q('connection-new-name').fill(connection)
  await q('connection-field-host').fill(serverAlias)
  await q('connection-key-save').click()
  await waitFor('Ready Linux server', async () => {
    const row = q('connection-row').filter({ hasText: connection }).first()
    if (!await row.isVisible()) return false
    if ((await row.innerText()).includes('Ready')) return true
    await row.click()
    return false
  }, 180)
  await ui.begin('transfer', 'claude', connection, scripted('ready', heading), {
    folder: guestCwd, mode: 'auto', answered: 0, picture: false,
  })
  await q('assistant-message').getByText(heading, { exact: false }).first().waitFor({ timeout: 90000 })
}

async function walk() {
  await configure()
  await fixturesInGuest()
  const local = join(root, 'Projects')
  await seedFolder(local, { marker: 'first' })
  await attach(local)
  await ui.shot('upload-before')
  await send('upload-first', 'The harbour folder arrived.')
  await q('assistant-message').getByText('The harbour folder arrived.').first().waitFor({ timeout: 90000 })
  const sent = sentFolders('Projects')
  assert.equal(sent.length, 1)
  inGuestFixture(`await checkFolder(${JSON.stringify(sent[0])}, { marker: 'first', executable: ${!nativeWindows} })`)
  result.cases.upload = true

  const remoteFolder = `${guestCwd}/Server project`
  const remoteFile = `${guestCwd}/harbour-note.md`
  inGuestFixture(`await seedFolder(${JSON.stringify(remoteFolder)})`)
  guest(`cat > ${quote(remoteFile)}`, { input: '# Harbour note\n\nThe last ferry is at six.\n' })
  const arabic = 'المرسى واجد، والقارب هنا.'
  const french = 'Le prochain départ est à six heures.'
  await send('phone-and-desktop', [
    'Here is the harbour report.', arabic, french, `Open the note: \`${remoteFile}\``, `Open the folder: \`${remoteFolder}/\``,
  ].join('\n\n'))
  const copy = q('message-path').filter({ hasText: 'Open a copy' }).last()
  await copy.waitFor({ timeout: 90000 })
  await q('folder-copy-size').last().waitFor({ timeout: 90000 })
  await ui.shot('file-and-folder-in-the-desktop-conversation')
  const note = ui.page.locator('.message-path-text', { hasText: 'harbour-note.md' }).last()
  await note.click()
  const noteCopy = () => ui.page.evaluate(async (conversation) => {
    const kept = await window.api.runtime.filesKept({ scope: 'tree', conversation })
    const note = kept.ok && kept.files.find((entry) => entry.name === 'harbour-note.md')
    return note ? window.api.runtime.readResource({ resourceId: note.resourceId }) : null
  }, ui.conv.transfer)
  await waitFor('the server file was saved on the computer', async () => (await noteCopy())?.ok, 70)
  const file = await noteCopy()
  assert.equal(readFileSync(file.path, 'utf8'), '# Harbour note\n\nThe last ferry is at six.\n')
  await ui.shot('server-file-copy-on-the-computer')
  result.cases.desktopFile = true
  await copy.click()
  await waitFor('completed copy in Files', async () =>
    (await documents()).some((entry) => entry.title === 'Server project'), 90)
  const saved = (await documents()).find((entry) => entry.title === 'Server project')
  await checkFolder(saved.path, { executable: !nativeWindows })
  result.cases.desktopFolder = true

  const session = ui.conv.transfer
  const phoneIssues = []
  await ui.press(select('rail-settings'))
  await ui.press(select('settings-tab-general'))
  await q('phone-access-button').click({ timeout: 15000 })
  const paired = async () => ui.page.evaluate(() => window.api.phoneAccess.read())
  await waitFor('the phone QR appears', async () => (await paired()).on, 40)
  const link = new URL((await paired()).link)
  const addresses = Object.values(networkInterfaces()).flat().map((entry) => entry.address)
  assert.ok(link.protocol === 'http:' && addresses.includes(link.hostname), 'the test phone uses this runner’s own address')
  const mobile = await chromium.launch({ headless: true })
  try {
    const context = await mobile.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await context.route('**/*', (request) => {
      const uri = new URL(request.request().url())
      return uri.origin === link.origin || uri.protocol === 'data:' || uri.protocol === 'blob:'
        ? request.continue() : request.abort()
    })
    const phone = await context.newPage()
    await phone.goto(link.href)
    await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
    if (session && await phone.locator(`[data-cy="open-session-${session}"]`).count())
      await phone.locator(`[data-cy="open-session-${session}"]`).click()
    else {
      const row = phone.locator('[data-cy^="open-session-"]').filter({ visible: true })
      assert.equal(await row.count(), 1, 'one ordinary conversation in the synthetic workspace')
      await row.first().click()
    }
    const message = phone.locator('[data-cy="assistant-message"]').filter({ hasText: arabic }).last()
    await message.waitFor({ timeout: 30000 })
    const directions = await message.locator('p').evaluateAll((paragraphs) => paragraphs.map((item) =>
      ({ text: item.textContent, direction: getComputedStyle(item).direction })))
    assert.ok(directions.some((item) => item.text === arabic && item.direction === 'rtl'))
    assert.ok(directions.some((item) => item.text === french && item.direction === 'ltr'))
    result.cases.phoneArabic = directions
    await phone.screenshot({ path: join(proof, 'phone-conversation.png') })
    const nextTab = context.waitForEvent('page')
    await phone.locator('.message-path-text', { hasText: 'harbour-note.md' }).last().tap()
    const report = await nextTab
    await report.getByRole('heading', { name: 'Harbour note' }).waitFor({ timeout: 30000 })
    await report.getByText('The last ferry is at six.', { exact: true }).waitFor()
    await report.screenshot({ path: join(proof, 'phone-server-file.png') })
    await report.close()
    result.cases.phoneFile = true
    const folder = phone.locator('.message-path-text', { hasText: 'Server project' }).last()
    if (await folder.count() && await folder.evaluate((element) => !!element.closest('button, a, [role=button]'))) {
      await folder.tap()
      const fallback = phone.getByText(/open this file on your computer/i).last()
      if (!await fallback.waitFor({ timeout: 10000 }).then(() => true, () => false))
        phoneIssues.push('The directory had a link but no computer-only explanation.')
      else result.cases.phoneFolder = 'Computer-only explanation shown.'
    } else {
      await phone.getByText('Server project', { exact: false }).last().waitFor()
      result.cases.phoneFolder = 'Directory name shown without a phone file link.'
    }
    await phone.screenshot({ path: join(proof, 'phone-server-folder.png') })
    assert.deepEqual(phoneIssues, [])
  } finally {
    await mobile.close()
    await ui.page.evaluate(() => window.api.phoneAccess.stop()).catch(() => {})
  }
}

const electron = env.APP_EXE
assert.ok(electron && serverAlias)

const log = openSync(join(proof, 'app.log'), 'a')
const child = spawn(electron, [
  `--user-data-dir=${data}`,
  '--brobot-hidden', '--use-mock-keychain', '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=18767',
], {
  stdio: ['ignore', log, log],
  env: {
    ...(nativeWindows ? {
      SystemRoot: env.SystemRoot, WINDIR: env.WINDIR, USERPROFILE: env.USERPROFILE, HOME: env.HOME,
      APPDATA: env.APPDATA, LOCALAPPDATA: env.LOCALAPPDATA, TEMP: env.TEMP, TMP: env.TMP,
      COMSPEC: env.COMSPEC, PATHEXT: env.PATHEXT,
    } : { HOME: home, CFFIXED_USER_HOME: home }),
    PATH: env.PATH,
    BROCREW_SKIP_UPDATE_CHECK: '1',
  },
})
closeSync(log)
let browser
try {
  await waitFor('built app debugging port', async () =>
    (await fetch('http://127.0.0.1:18767/json/version').catch(() => null))?.ok, 90)
  browser = await chromium.connectOverCDP('http://127.0.0.1:18767')
  await waitFor('built app window', async () => {
    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      if (await page.evaluate(() => window.api?.runtime !== undefined).catch(() => false)) {
        ui.pointAt(page)
        return true
      }
    }
    return false
  })
  const app = await ui.page.evaluate(() => window.api.getAppInfo())
  assert.equal(app.build.commit, target)
  await walk()
} catch (error) {
  result.failure = String(error)
  if (ui.page) await ui.shot('failure')
  throw error
} finally {
  writeFileSync(evidence, JSON.stringify(result, null, 2))
  if (nativeWindows && child.exitCode === null) {
    const { askTheAppToClose } = await import(pathToFileURL(join(repo, 'scripts/lib/windows-close.mjs')).href)
    askTheAppToClose(child.pid)
    await waitFor('built app quit', () => child.exitCode !== null, 20).catch(() => {})
  }
  if (child.exitCode === null) child.kill()
  await browser?.close().catch(() => {})
}
