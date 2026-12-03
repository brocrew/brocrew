import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { silentLogger } from '../src/logger.js'

const enabled = process.platform === 'win32' && process.env.BROCREW_CHROME_DISCOVERY_TEST === '1'
afterEach(() => vi.unstubAllEnvs())

/** The waits between tries of the temporary home's removal: about two seconds in all. */
const REMOVAL_WAITS_MS = [100, 200, 300, 400, 500, 500]

/**
 * Removes the temporary home. On Windows a scanner can hold a file for a moment, so a refused removal is tried
 * again, for about two seconds in all. It still throws the last error when the folder cannot be removed by then.
 */
async function removeHome(home: string): Promise<void> {
  let firstRefusal = ''
  for (let tries = 1; ; tries++) {
    try {
      fs.rmSync(home, { recursive: true, force: true })
    } catch (error) {
      const wait = REMOVAL_WAITS_MS[tries - 1]
      if (wait === undefined) throw error
      firstRefusal ||= codeOf(error)
      await new Promise((resolve) => setTimeout(resolve, wait))
      continue
    }
    // The folder is gone. Saying so is best effort and can never turn this into a failure or another try.
    if (tries > 1) {
      try {
        console.error(
          `The temporary home was removed on try ${tries} after a refusal (${firstRefusal}).`,
        )
      } catch {
        // Evidence only.
      }
    }
    return
  }
}

/** A short error code from an error, never its text. */
function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 24)
    : ''
}

/**
 * Read-only evidence for a failed removal of the temporary home: the names left under it, an unscoped snapshot of the
 * Chrome programs on the machine, and the processes whose command line names it (process id, parent, program name
 * and start time only; never the arguments). Nothing is changed or deleted. It never throws and stops reading when
 * its time is up. The caller keeps the removal error apart from it and rethrows that.
 */
async function whatHoldsIt(home: string, budgetMs: number): Promise<string> {
  const lines = ['Evidence for the temporary home that could not be removed:']
  let stop = false
  const names = async () => {
    const left: string[] = []
    // Level by level, so the first 60 names spread over the folders instead of filling from one.
    const queue: [string, number][] = [[home, 0]]
    for (let next = queue.shift(); next && !stop && left.length < 60; next = queue.shift()) {
      const handle = await fs.promises.opendir(next[0])
      for await (const entry of handle) {
        if (stop || left.length >= 60) break
        const full = path.join(next[0], entry.name)
        left.push(full.slice(home.length))
        if (entry.isDirectory() && next[1] < 4) queue.push([full, next[1] + 1])
      }
    }
    lines.push(
      `names left under it (${left.length}${left.length >= 60 ? ', first 60' : ''}):`,
      ...left,
    )
  }
  const chromeNow = async () => {
    const found: string[] = []
    for (const image of ['chrome.exe', 'crashpad_handler.exe']) {
      const { stdout } = await promisify(execFile)(
        'tasklist',
        ['/fo', 'csv', '/nh', '/fi', `imagename eq ${image}`],
        { encoding: 'utf8', timeout: Math.min(3000, budgetMs), windowsHide: true },
      )
      for (const line of stdout.split(/\r?\n/)) {
        const match = /^"([A-Za-z0-9_. -]{1,40})","(\d{1,10})"/.exec(line)
        if (match) found.push(`${match[1]} pid ${match[2]}`)
      }
    }
    lines.push(
      `unscoped snapshot of every chrome.exe and crashpad_handler.exe on the machine when this was read (${found.length}; not tied to this folder):`,
      ...found.slice(0, 20),
    )
  }
  const processes = async () => {
    const script =
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { $cl = $_.CommandLine; $names = [bool]($cl -and $cl.Contains($env:BROCREW_DISCOVERY_HOME)); if ($names -or $_.Name -match '^(chrome|crashpad_handler)\\.exe$') { $kind = if (-not $cl) { 'unknown' } elseif ($cl -match '(^|\\s)--type=(renderer|gpu-process|utility|crashpad-handler|broker|ppapi|zygote)(\\s|$)') { $Matches[2] } elseif ($cl -match '(^|\\s)--type=') { 'other' } else { 'main' }; $assoc = if (-not $cl) { 'no-command-line' } elseif ($names) { 'names-folder' } else { 'not-naming-folder' }; '{0} parent {1} {2} {3} {4} started {5}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $kind, $assoc, $_.CreationDate.ToString('o') } }"
    const { stdout } = await promisify(execFile)(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        encoding: 'utf8',
        timeout: Math.max(500, budgetMs - 500),
        windowsHide: true,
        env: { ...process.env, BROCREW_DISCOVERY_HOME: home },
      },
    )
    const kept = stdout
      .split(/\r?\n/)
      .filter((line) =>
        /^\d{1,10} parent \d{1,10} [A-Za-z0-9_. -]{1,60} (renderer|gpu-process|utility|crashpad-handler|broker|ppapi|zygote|other|main|unknown) (names-folder|not-naming-folder|no-command-line) started [0-9T:.+Z-]{1,40}$/.test(
          line,
        ),
      )
    lines.push(
      `chrome and crashpad processes, and any process whose command line names the folder (${kept.length}; process id, parent, program, a fixed Chrome role or main, other or unknown, whether its command line names the folder or is missing, start time; a match is not proof of an open handle):`,
      ...kept.slice(0, 40),
    )
  }
  const attempt = async (label: string, work: () => Promise<void>) => {
    const began = Date.now()
    try {
      await work()
    } catch (error) {
      // A child stopped at its time limit is told apart from one that failed on its own.
      const stopped =
        typeof error === 'object' && error !== null && 'killed' in error && error.killed
      // Any other failure says only a short error code, never the error's own text.
      const code = codeOf(error)
      lines.push(
        stopped
          ? `${label} did not finish in ${Date.now() - began} ms`
          : `${label} could not be read${code ? ` (${code})` : ''}`,
      )
    }
  }
  let timer: NodeJS.Timeout | undefined
  const gaveUp = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      lines.push(`the evidence was cut off after ${budgetMs} ms`)
      resolve()
    }, budgetMs)
    timer.unref()
  })
  await Promise.race([
    Promise.all([
      attempt('the names', names),
      attempt('the Chrome program list', chromeNow),
      attempt('the process list', processes),
    ]),
    gaveUp,
  ])
  stop = true
  clearTimeout(timer)
  return lines.join('\n')
}

describe.skipIf(!enabled)('packaged Windows browser discovery in a disposable profile', () => {
  it.each([false, true])(
    'launches the package with executable injection=%s',
    async (injected) => {
      const started = Date.now()
      const artifact = process.env.BROCREW_CHROME_DISCOVERY_ARTIFACT
      expect(artifact).toBeTruthy()
      const built = await import(pathToFileURL(path.join(artifact!, 'server.mjs')).href)
      const manifest = JSON.parse(fs.readFileSync(path.join(artifact!, 'plugin.json'), 'utf8'))
      expect(manifest.platforms).toEqual([{ os: 'win32', cpu: process.arch }])
      const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brocrew-discovery-')))
      let browser: ChromeBrowser | undefined
      let removalFailure: unknown
      try {
        const auth = path.join(home, 'auth.json')
        fs.writeFileSync(
          auth,
          JSON.stringify({ mcpToken: 'm'.repeat(64), adminToken: 'a'.repeat(64) }),
        )
        for (const [name, value] of Object.entries({
          HOME: home,
          USERPROFILE: home,
          APPDATA: path.join(home, 'AppData', 'Roaming'),
          LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
          BROCREW_CHROME_DATA: home,
          BROCREW_CHROME_AUTH: auth,
        }))
          vi.stubEnv(name, value)
        for (const name of [
          'BROCREW_CHROME_EXECUTABLE',
          'ProgramFiles',
          'ProgramW6432',
          'ProgramFiles(x86)',
        ])
          vi.stubEnv(name, undefined)
        const discovered = built.loadConfig(process.env)
        expect(discovered.home).toBe(home)
        expect(discovered.browser.executablePath).toBeTruthy()
        expect(fs.statSync(discovered.browser.executablePath).isFile()).toBe(true)
        if (injected) vi.stubEnv('BROCREW_CHROME_EXECUTABLE', discovered.browser.executablePath)
        const config = built.loadConfig(process.env)
        expect(config.browser).toEqual(discovered.browser)
        const store = built.createProfileStore({ home })
        store.create('fern', 'panel')
        store.setFlags('fern', { enabled: true })
        browser = built.createChromeBrowser(store, silentLogger, config.browser)
        await browser!.ensure('fern')
        const page = await browser!.newPage('fern', { newWindow: false })
        await page.goto('data:text/html,<title>Fictional discovery</title>')
        expect(await page.title()).toBe('Fictional discovery')
        expect(process.env.USERPROFILE).toBe(home)
        expect(config.home).toBe(home)
        await browser!.close('fern')
        expect(browser!.state('fern')).toBeNull()
      } finally {
        try {
          await browser?.closeAll()
        } finally {
          try {
            await removeHome(home)
          } catch (error) {
            // The removal still fails the test with its own error. It is saved and printed before any evidence
            // is read, and the evidence gets only what is left of this test's 60 seconds.
            removalFailure = error
            const budget = Math.min(25000, 55000 - (Date.now() - started))
            try {
              console.error(
                `The temporary home could not be removed after ${REMOVAL_WAITS_MS.length + 1} tries: ${String(error)}`,
              )
              if (budget >= 1000) console.error(await whatHoldsIt(home, budget))
              else console.error('No time was left to read evidence for it.')
            } catch {
              // Evidence only; the removal error above is what fails the test.
            }
          }
        }
      }
      if (removalFailure) throw removalFailure
    },
    60000,
  )
})
