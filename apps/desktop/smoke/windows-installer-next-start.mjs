import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { _electron as electron } from 'playwright'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HIDDEN_LAUNCH_ARG } from '../../../scripts/lib/hidden-launch.mjs'
import { removeOnceFree } from '../../../scripts/lib/windows-owned-launch.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const directory = resolve(process.argv[2])
const home = mkdtempSync(join(tmpdir(), 'installer-next-start-'))
const roaming = join(home, 'AppData', 'Roaming')
const local = join(home, 'AppData', 'Local')
for (const folder of [roaming, local]) mkdirSync(folder, { recursive: true })
let app
try {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(root, 'scripts/test/windows-installer-codex.ps1'),
      '-InstalledAppDirectory',
      directory,
    ],
    { stdio: 'inherit', timeout: 300_000, windowsHide: true },
  )
  app = await electron.launch({
    executablePath: join(directory, 'BroCrew.exe'),
    args: [`--user-data-dir=${join(home, 'workspace')}`, HIDDEN_LAUNCH_ARG],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      HOME: home,
      USERPROFILE: home,
      APPDATA: roaming,
      LOCALAPPDATA: local,
      CODEX_HOME: join(home, 'codex'),
      CLAUDE_CONFIG_DIR: join(home, 'claude'),
    },
    timeout: 60_000,
  })
  const page = await app.firstWindow()
  await page.locator('[data-cy="rail-settings"]').click()
  await page.locator('[data-cy="settings-tab-providers"]').click()
  await page.locator('[data-cy="provider-tile-codex"]').click()
  const card = page.locator('[data-cy="provider-card"][data-provider="codex"]')
  await card.locator('[data-cy="provider-details"]').click()
  const sheet = page.locator('[data-cy="provider-details-sheet"]')
  const message = sheet.locator(
    '[data-cy="provider-version-said"][data-standing="unreadable"]',
  )
  await message.waitFor({ state: 'visible' })
  assert.equal(
    await message.textContent().then((text) => text.trim()),
    "Codex's program file looks incomplete. Reinstall BroCrew.",
  )
  assert.equal(await message.getAttribute('data-standing'), 'unreadable')
  const evidence = join(process.env.RUNNER_TEMP ?? home, 'installer-next-start-evidence')
  mkdirSync(evidence, { recursive: true })
  await page.screenshot({ path: join(evidence, 'next-start.png') })
  console.log('PASS: next packaged app start displays the incomplete Codex message, unreadable.')
} finally {
  if (app) await app.close()
  removeOnceFree(home)
}
