import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, statfs, symlink, truncate } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { addLinuxEntries, checkFolder, checkLinuxEntries, seedFolder } from './walk-fixture.mjs'

if (process.argv[2] === '--check-fixture') process.exit(0)

const env = process.env
assert.equal(env.GITHUB_ACTIONS, 'true')
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
const { GITHUB_WORKSPACE: repo, WALK_ROOT: root, WALK_PROOF: proof, WALK_TARGET: target } = env
assert.ok(repo && root && proof && target)
const nativeWindows = process.platform === 'win32'
const home = join(root, 'app-home')
const data = join(root, 'data')
const roaming = join(home, 'AppData', 'Roaming')
const localAppData = join(home, 'AppData', 'Local')
const appDir = join(repo, 'apps/desktop')
const evidence = join(proof, 'folder-results.json')
const connection = 'Folder walk'
const guestCwd = env.WALK_FOLDER_CWD ?? '/home/walk/shelf'
const serverAlias = env.WALK_FOLDER_SERVER
const require = createRequire(join(appDir, 'package.json'))
const { chromium } = require('playwright')
mkdirSync(proof, { recursive: true })
for (const path of [home, data, roaming, localAppData])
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

async function relay(route, body) {
  const response = await fetch(`http://${env.WALK_RELAY_HOST ?? '127.0.0.1'}:2300/${route}`, body
    ? { method: 'POST', body: JSON.stringify({ where: 'a', ...body }) }
    : undefined)
  assert.equal(response.ok, true)
  return (await response.json()).a
}

async function dropDuring(direction, action) {
  const before = (await relay('state')).cuts.length
  await relay('set', { up: true, cut: { direction, at: 4 * 1024 ** 2, mode: 'noticed' } })
  try {
    await action()
    await waitFor(`${direction} relay cut`, async () => (await relay('state')).cuts.length > before)
    const cut = (await relay('state')).cuts[before]
    assert.equal(cut.direction, direction)
    assert.ok(cut.bytes >= 4 * 1024 ** 2)
    result.cases[`${direction}Cut`] = cut
    await waitFor(`${direction} retry notice`, async () =>
      /Connection lost\. Try again\.|Folder didn’t copy\. Try again\./.test(await ui.words()))
  } finally {
    await relay('set', { up: true, cut: null })
  }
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
  const reply = q('assistant-message').filter({ hasText: path }).last()
  const copy = reply.getByRole('button', { name: 'Open a copy', exact: true })
  await copy.waitFor({ timeout: 90000 })
  await reply.locator(select('folder-copy-size')).waitFor({ timeout: 90000 })
  return copy
}

const documents = () => ui.page.evaluate(async () =>
  (await window.api.runtime.documents()).filter((entry) => entry.server === null && entry.form === 'folder'),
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
  await q('rail-settings').click()
  await q('settings-tab-providers').click()
  await q('provider-tile-claude').click()
  const providerCard = q('provider-card').and(ui.page.locator('[data-provider="claude"]'))
  const addServer = providerCard.locator(select('connection-add-claude-server'))
  if (!await addServer.isVisible()) await providerCard.locator(select('connection-add')).click()
  await addServer.click({ timeout: 90000 })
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
  await q('new-conversation').first().click()
  const picker = q('model-picker-panel')
  if (!await picker.isVisible()) await q('model-picker-face').first().click()
  await picker.waitFor()
  const provider = picker.locator(select('model-picker-choose-claude'))
  if (await provider.count()) await provider.check()
  const remote = picker.locator(select('model-picker-connection')).filter({ hasText: connection })
  await remote.locator('input').check({ timeout: 90000 })
  const choice = picker.locator(`${select('model-picker-row')}[data-model*="haiku" i] input:enabled`).first()
  await choice.check({ timeout: 90000 })
  await picker.locator(select('model-picker-take')).click()
  await q('server-folder').fill(guestCwd)
  await q('choose-auto').first().click()
  await send('ready', heading)
  await q('assistant-message').getByText(heading, { exact: false }).first().waitFor({ timeout: 90000 })
}

async function walk() {
  await configure()
  await fixturesInGuest()
  const local = join(root, 'Projects')
  const large = join(root, 'Large project')
  const interrupted = join(root, 'Interrupted upload')
  await seedFolder(local, { marker: 'first' })
  await attach(local)
  await ui.shot('upload-before')
  await send('upload-first', 'First folder received.')
  await q('assistant-message').getByText('First folder received.').first().waitFor({ timeout: 90000 })
  const [first] = sentFolders('Projects')
  assert.ok(first)
  inGuestFixture(`await checkFolder(${JSON.stringify(first)}, { marker: 'first', executable: ${!nativeWindows} })`)
  await import('node:fs/promises').then((fs) => fs.writeFile(join(local, 'copy marker'), 'second'))
  await attach(local)
  await send('upload-second', 'Second folder received.')
  await q('assistant-message').getByText('Second folder received.').first().waitFor({ timeout: 90000 })
  const copies = sentFolders('Projects')
  assert.equal(copies.length, 2)
  assert.ok(copies.includes(first))
  inGuestFixture(`await checkFolder(${JSON.stringify(first)}, { marker: 'first' }); await checkFolder(${JSON.stringify(copies.find(p => p !== first))}, { marker: 'second' })`)
  result.cases.sameNameUpload = true

  const fromServer = `${guestCwd}/Server project`
  inGuestFixture(`await seedFolder(${JSON.stringify(fromServer)}); await addLinuxEntries(${JSON.stringify(fromServer)})`)
  const open = await announce(fromServer, 'download-first')
  await ui.shot('download-before')
  await open.click()
  await waitFor('completed copy in Files', async () => (await documents()).some((one) => one.title === 'Server project'), 90)
  const now = (await documents()).find((one) => one.title === 'Server project')
  assert.ok(now.about?.includes('a pipe'))
  await checkFolder(now.path, { executable: !nativeWindows })
  const caseSensitive = !existsSync(join(now.path, 'AN EMPTY FOLDER'))
  let internalLinks = true
  if (nativeWindows) {
    const probe = join(root, 'directory-link-permission')
    try {
      await symlink(data, probe, 'dir')
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'ENOSYS') throw error
      internalLinks = false
    }
  }
  await checkLinuxEntries(now.path, { caseSensitive, internalLinks })
  const skipped = 1 + Number(!caseSensitive) + (nativeWindows ? 2 : 0) + (internalLinks ? 0 : 2)
  result.cases.directoryLinkChain = internalLinks ? 'copied as directory links' : 'reported as omitted'
  assert.ok(now.about?.startsWith(`Skipped ${skipped} `), 'The folder copy reported the wrong omission count')
  await open.click()
  await waitFor('second local copy', async () => (await documents()).filter((one) => one.title === now.title).length === 2, 90)
  assert.ok((await documents()).some((one) => one.path === now.path))
  result.cases.sameNameDownload = true

  await seedFolder(interrupted)
  await truncate(join(interrupted, 'run me.sh'), 24 * 1024 ** 2)
  await attach(interrupted)
  await dropDuring('upload', () => send('upload-cut', 'Upload finished after retry.'))
  assert.deepEqual(sentFolders('Interrupted upload'), [])
  await waitFor('send is available after reconnect', () => q('send-prompt').first().isEnabled(), 90)
  await q('send-prompt').first().click()
  await q('assistant-message').getByText('Upload finished after retry.').first().waitFor({ timeout: 90000 })
  assert.equal(sentFolders('Interrupted upload').length, 1)
  result.cases.uploadRetry = true
  assert.equal(guest(`find "$HOME/.brocrew/c" -path '*/folder-staging/*/folder.tar' -print`), '')

  const delayed = `${guestCwd}/Interrupted download`
  inGuestFixture(`await seedFolder(${JSON.stringify(delayed)})`)
  guest(`truncate -s 24M ${quote(`${delayed}/run me.sh`)}`)
  const recovery = await announce(delayed, 'download-cut')
  await dropDuring('download', () => recovery.click())
  assert.ok(!(await documents()).some((one) => one.title === 'Interrupted download'))
  await recovery.click({ timeout: 90000 })
  await waitFor('download retry', async () => (await documents()).some((one) => one.title === 'Interrupted download'), 90)
  result.cases.downloadRetry = true
  assert.equal(guest(`find "$HOME/.brocrew/c" -path '*/folder-staging/*/folder.tar' -print`), '')

  await seedFolder(large, { large: true })
  const free = (await statfs(root)).bavail * (await statfs(root)).bsize
  const guestSpace = guest('df -k "$HOME"')
  const started = Date.now()
  await attach(large)
  await send('upload-large', 'Large folder received.')
  await q('assistant-message').getByText('Large folder received.').first().waitFor({ timeout: 600000 })
  const [largeCopy] = sentFolders('Large project')
  assert.ok(largeCopy)
  inGuestFixture(`await checkFolder(${JSON.stringify(largeCopy)}, { large: true, executable: ${!nativeWindows} })`)
  result.cases.largeUpload = { elapsedMs: Date.now() - started, freeAtStart: free, guestSpace }
  const returned = await announce(largeCopy, 'download-large')
  const receiveStarted = Date.now()
  await returned.click()
  await waitFor('large folder in Files', async () => (await documents()).some((one) => one.title === 'Large project'), 600)
  const finished = (await documents()).find((one) => one.title === 'Large project')
  await checkFolder(finished.path, { large: true, original: large })
  const room = await statfs(root)
  result.cases.largeDownload = { elapsedMs: Date.now() - receiveStarted, freeAtEnd: room.bavail * room.bsize }
}

const electron = env.APP_EXE || require('electron')
assert.ok(electron && serverAlias)

const windowsEnv = nativeWindows
  ? Object.fromEntries(Object.keys(env).filter((name) =>
      !/^path$|TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|^ACTIONS_|^GITHUB_|^ELECTRON_RUN_AS_NODE$|^NODE_OPTIONS$/i.test(name)
    ).map((name) => [name, env[name]]))
  : {}
if (nativeWindows) {
  const ssh = join(home, '.ssh')
  await mkdir(ssh, { recursive: true })
  await copyFile(join(root, 'ssh', 'config'), join(ssh, 'config'))
}
const cdpPort = nativeWindows ? 9223 : 18767
const cdpUrl = `http://127.0.0.1:${cdpPort}`
const log = openSync(join(proof, 'app.log'), 'a')
const child = spawn(electron, [
  ...(env.APP_EXE ? [] : [appDir]),
  `--user-data-dir=${data}`,
  '--brobot-hidden',
  ...(nativeWindows ? [] : ['--use-mock-keychain', '--remote-debugging-address=127.0.0.1']),
  `--remote-debugging-port=${cdpPort}`,
], {
  stdio: ['ignore', log, log],
  env: {
    ...windowsEnv,
    HOME: home, CFFIXED_USER_HOME: home, USERPROFILE: home,
    PATH: nativeWindows
      ? ['System32\\OpenSSH', 'System32', '', 'System32\\Wbem', 'System32\\WindowsPowerShell\\v1.0']
          .map((part) => join(env.SystemRoot ?? 'C:\\Windows', part)).join(';')
      : env.PATH,
    APPDATA: roaming, LOCALAPPDATA: localAppData,
    BROCREW_QA: '1',
    BROCREW_SKIP_UPDATE_CHECK: '1',
  },
})
closeSync(log)
let launchError
child.once('error', (error) => { launchError = error })
let browser
try {
  await waitFor('built app debugging port', async () => {
    if (launchError || child.exitCode !== null || child.signalCode !== null) return true
    browser = await chromium.connectOverCDP(cdpUrl, { timeout: 2000 }).catch(() => undefined)
    return browser !== undefined
  }, 90)
  if (launchError) throw launchError
  if (child.exitCode !== null || child.signalCode !== null)
    throw new Error(`The built app exited with ${child.exitCode ?? child.signalCode} before opening its debugging port`)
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
  else if (nativeWindows) {
    result.launch = { pid: child.pid, exitCode: child.exitCode, signal: child.signalCode }
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try {
        const { showsItsWindow } = await import(pathToFileURL(join(repo, 'scripts/lib/windows-screen.mjs')).href)
        result.launch.windowResponding = showsItsWindow(child.pid)
      } catch (diagnostic) {
        result.launch.diagnostic = String(diagnostic)
      }
    }
  }
  throw error
} finally {
  writeFileSync(evidence, JSON.stringify(result, null, 2))
  if (nativeWindows && child.pid && child.exitCode === null && child.signalCode === null) {
    const { askTheAppToClose } = await import(pathToFileURL(join(repo, 'scripts/lib/windows-close.mjs')).href)
    askTheAppToClose(child.pid)
    await waitFor('built app quit', () => child.exitCode !== null, 20).catch(() => {})
  }
  if (child.pid && child.exitCode === null && child.signalCode === null) child.kill()
  await browser?.close().catch(() => {})
}
