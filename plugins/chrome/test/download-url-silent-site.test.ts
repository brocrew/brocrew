import fs from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { harness } from './fakes.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

const endings: Array<() => unknown> = []
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const end of endings.splice(0)) await end()
})

async function downloadFrom(answer: RequestListener) {
  const site = createServer(answer)
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready))
  const h = harness()
  h.profile('fern')
  endings.push(
    () => site.closeAllConnections(),
    () => site.close(),
    () => removeTempHomes([h.home, path.dirname(h.downloads), h.uploadRoot]),
  )
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/report.txt`
  const { tabId } = (await h.call('open_tab', { profile: 'fern', url })).json as { tabId: string }
  return h.call('download_url', { tabId, url, timeoutMs: 1000 })
}

it('gives up on a site that never begins to answer, and says how to allow longer', async () => {
  await expect(downloadFrom(() => {})).rejects.toThrow(
    'the site did not begin to answer within 1 s; timeoutMs can be up to 300000 for a site that needs longer',
  )
})

it('does not cut off a file that takes longer than the limit to arrive', async () => {
  const saved = await downloadFrom((_request, response) => {
    response.write('first half, ')
    setTimeout(() => response.end('second half'), 1500)
  })
  expect(fs.readFileSync((saved.json as { path: string }).path, 'utf8')).toBe(
    'first half, second half',
  )
})

it('shows a sign of life while it waits, so that BroCrew keeps the call, and stops with the answer', async () => {
  const h = harness()
  h.profile('fern')
  endings.push(() => removeTempHomes([h.home, path.dirname(h.downloads), h.uploadRoot]))
  const url = 'https://fictional.invalid/report.txt'
  const { tabId } = (await h.call('open_tab', { profile: 'fern', url })).json as { tabId: string }
  const asked = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', () => (asked.resolve(), answer.promise))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  const activity = vi.fn()
  const signs = () => activity.mock.calls.filter(([stage]) => stage === 'waiting-for-site').length
  const tool = createAgentChromeTools(h.deps).find((t) => t.definition.name === 'download_url')!
  const saving = tool.execute({ tabId, url, timeoutMs: 120_000 }, { activity })
  await asked.promise
  vi.advanceTimersByTime(90_000)
  expect(signs()).toBe(4)
  answer.resolve(new Response('a late report'))
  await saving
  vi.advanceTimersByTime(90_000)
  expect(signs()).toBe(4)
})
