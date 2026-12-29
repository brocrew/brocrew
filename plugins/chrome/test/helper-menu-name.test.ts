import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserContext } from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import { startAgentChrome } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { HELPER_FILES } from '../src/browser/brocrewHelper.js'
import { HELPER_ID } from '../src/extensions.js'
import { createChromeBrowser } from '../src/index.js'
import { silentLogger } from '../src/logger.js'
import { createProfileStore } from '../src/profiles/store.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
/** A fictional Chrome whose helper worker records the jobs it is asked to run. */
class Chrome extends EventEmitter {
  jobs: unknown[] = []
  workers: EventEmitter[] = []
  pages() {
    return []
  }
  serviceWorkers() {
    return this.workers
  }
  browser() {
    return {
      on() {},
      isConnected: () => true,
      newBrowserCDPSession: async () => ({
        on() {},
        detach: async () => {},
        send: async (method: string) => {
          if (method === 'Extensions.getExtensions') return { extensions: [] }
          if (method !== 'Extensions.loadUnpacked') return {}
          const worker = Object.assign(new EventEmitter(), {
            url: () => `chrome-extension://${HELPER_ID}/${HELPER_FILES[1]!.name}`,
            // A job carries its input; the protocol check carries nothing.
            evaluate: async (_: unknown, job?: unknown) => {
              if (job === undefined) return 1
              this.jobs.push(job)
              return { ok: true }
            },
          })
          setTimeout(() => {
            this.workers.push(worker)
            this.emit('serviceworker', worker)
          })
          return { id: HELPER_ID }
        },
      }),
    }
  }
  async close() {
    this.emit('close')
  }
}

it('names an opened profile in its helper menu and follows a rename from Settings', async () => {
  const home = fs.mkdtempSync(
    path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'fictional-menu-name-'),
  )
  cleanup.push(() => removeTempHome(home))
  const adminToken = 'fictional-person-'.repeat(8)
  const auth = path.join(home, 'fictional-auth.json')
  fs.writeFileSync(auth, JSON.stringify({ mcpToken: 'fictional-mcp-'.repeat(8), adminToken }), {
    mode: 0o600,
  })
  const config = loadConfig({ BROCREW_CHROME_DATA: home, BROCREW_CHROME_AUTH: auth })
  const store = createProfileStore({ home })
  const chrome = new Chrome()
  const browser = createChromeBrowser(store, silentLogger, undefined, {
    downloadsRoot: path.join(home, 'downloads'),
    lockHeld: async () => false,
    helperSource: fileURLToPath(new URL('../helper/', import.meta.url)),
    launchContext: async () => chrome as unknown as BrowserContext,
  })
  const server = await startAgentChrome(config, { store, browser, logger: silentLogger })
  cleanup.push(() => server.close())
  store.create('fern', 'panel')
  await browser.ensure('fern')
  await vi.waitFor(() => expect(chrome.jobs).toEqual([['profile-name', { name: 'fern' }]]))
  const url = 'http://127.0.0.1:' + (server.httpServer.address() as { port: number }).port
  const response = await fetch(url + '/v1/profiles/fern/rename', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + adminToken, 'content-type': 'application/json' },
    body: JSON.stringify({ newName: 'Fern & Cedar' }),
  })
  expect(response.status).toBe(200)
  await vi.waitFor(() =>
    expect(chrome.jobs.at(-1)).toEqual(['profile-name', { name: 'Fern & Cedar' }]),
  )
  await browser.closeAll()
})
