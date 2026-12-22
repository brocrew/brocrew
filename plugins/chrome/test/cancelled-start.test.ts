import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { expect, it } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

it.each(['while Chrome starts', 'while its downloads are set up'])(
  'leaves no download folder behind when an open is cancelled %s',
  async (when) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-cancelled-start-'))
    const downloads = path.join(home, 'downloads')
    const cancel = new AbortController()
    let closed = false
    const reached = (step: string) => {
      if (step === when) cancel.abort(new Error('the call was cancelled'))
    }
    const context = Object.assign(new EventEmitter(), {
      pages: () => [],
      browser: () =>
        Object.assign(new EventEmitter(), {
          isConnected: () => !closed,
          newBrowserCDPSession: async () => reached('while its downloads are set up'),
        }),
      close: async () => {
        closed = true
        context.emit('close')
      },
    })
    const browser = new ChromeBrowser({
      dirOf: () => path.join(home, 'fern'),
      downloadsRoot: downloads,
      lockHeld: async () => false,
      killChrome: async () => {
        throw new Error('No process should be killed')
      },
      launchContext: async () => {
        expect(fs.readdirSync(downloads)).toHaveLength(1)
        reached('while Chrome starts')
        return context as unknown as BrowserContext
      },
    })
    try {
      fs.mkdirSync(path.join(home, 'fern'))
      await expect(browser.ensure('fern', cancel.signal)).rejects.toThrow('the call was cancelled')
      expect(closed).toBe(true)
      expect(fs.readdirSync(downloads)).toEqual([])
    } finally {
      await browser.closeAll()
      await removeTempHome(home)
    }
  },
)
